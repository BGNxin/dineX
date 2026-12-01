import { db, currentUser, jsonBody, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { listInvoices, listPayments, postPayment } from '@/lib/server/individual-orders';
import { jsonError, jsonOk } from '@/lib/server/http';

export async function GET(request: Request) {
  try {
    const actor = await currentUser().catch(() => null);
    const allowed = actor && (hasPermission(actor, 'payments.view') || hasPermission(actor, 'billing.view'));
    if (!allowed) return jsonError('Billing or payment access required.', 403);
    const url = new URL(request.url);
    const pool = db();
    const [invoices, payments, summary] = await Promise.all([
      listInvoices(pool, { query: url.searchParams.get('q'), customerId: url.searchParams.get('customerId'), offset: Number(url.searchParams.get('offset') ?? 0) }),
      listPayments(pool, Number(url.searchParams.get('paymentsOffset') ?? 0)),
      pool.query(`SELECT count(*)::int AS invoices,
        COALESCE(sum(i.total-COALESCE(credits.amount,0)),0)::float8 AS invoiced,
        COALESCE(sum(paid.amount),0)::float8 AS collected,
        COALESCE(sum(i.total-COALESCE(credits.amount,0)-COALESCE(paid.amount,0)),0)::float8 AS outstanding
        FROM dinex_individual_order_invoices i
        LEFT JOIN LATERAL(SELECT sum(a.amount) AS amount FROM dinex_individual_payment_allocations a
          JOIN dinex_individual_payments p ON p.id=a.payment_id WHERE a.invoice_id=i.id AND p.status='posted'
          AND NOT EXISTS(SELECT 1 FROM dinex_individual_payment_reversals r WHERE r.payment_id=p.id)) paid ON true
        LEFT JOIN LATERAL(SELECT sum(c.amount) AS amount FROM dinex_individual_invoice_credit_notes c WHERE c.invoice_id=i.id) credits ON true`),
    ]);
    return jsonOk({ ...invoices, ...payments, summary: summary.rows[0] });
  } catch (error) {
    console.error('Invoice payment list failed:', error);
    return jsonError('Could not load individual invoices.', 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'payments.record')) return jsonError('Payment recording permission required.', 403);
  const body = await jsonBody(request);
  try {
    const result = await postPayment(db(), body, actor.id);
    return jsonOk(result, result.duplicate ? 200 : 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not post payment.';
    if (message === 'IDEMPOTENCY_CONFLICT') return jsonError('This idempotency key was already used for a different payment.', 409);
    if (/required|valid|greater than zero|allocate|amount must|invoice|exceeds|supported|customer|account|unallocated/i.test(message)) return jsonError(message, /exceeds|only be allocated|outstanding|not found|match every invoice/.test(message) ? 409 : 400);
    console.error('Individual payment failed:', error);
    return jsonError('Could not post payment.', 500);
  }
}
