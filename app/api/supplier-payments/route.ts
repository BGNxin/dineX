import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, idempotencyKey, jsonBodyLimited, offsetFrom, pageResult, stableHash, validMoney, requiredText } from '@/lib/server/operations';
import { decimalToMinor } from '@/lib/order-domain';
import { jsonError, jsonOk } from '@/lib/server/http';
import { lockCashbookAccount } from '@/lib/server/cashbook-account';

export async function GET(request: Request) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'purchases.view')) return jsonError('Supplier payment access required.', 403);
  const url = new URL(request.url);
  const offset = offsetFrom(url.searchParams.get('offset'));
  const values: unknown[] = [];
  const clauses: string[] = [];
  const supplierId = url.searchParams.get('supplierId');
  if (supplierId) { values.push(supplierId); clauses.push(`p.supplier_id=$${values.length}::uuid`); }
  values.push(51, offset);
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  try {
    const { rows } = await db().query(`SELECT p.id,p.payment_number AS "paymentNumber",p.supplier_id AS "supplierId",s.name AS "supplierName",p.amount::float8 AS amount,p.method,p.status,p.reference,p.note,p.created_at AS "createdAt",
      r.reason AS "reversalReason",COALESCE(json_agg(json_build_object('purchaseId',a.purchase_id,'amount',a.amount::float8)) FILTER(WHERE a.id IS NOT NULL),'[]'::json) AS allocations
      FROM dinex_supplier_payments p JOIN dinex_suppliers s ON s.id=p.supplier_id LEFT JOIN dinex_supplier_payment_reversals r ON r.payment_id=p.id LEFT JOIN dinex_supplier_payment_allocations a ON a.payment_id=p.id
      ${where} GROUP BY p.id,s.name,r.reason ORDER BY p.created_at DESC,p.id LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
    const result = pageResult(rows, offset);
    return jsonOk({ payments: result.rows, hasMore: result.hasMore, nextOffset: result.nextOffset });
  } catch (error) {
    console.error('Supplier payment list failed:', error);
    return jsonError('Could not load supplier payments.', 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'payments.record')) return jsonError('Supplier payment permission required.', 403);
  const client = await db().connect();
  let requestKey: string | null = null;
  let requestHash: string | null = null;
  try {
    const body = asRecord(await jsonBodyLimited(request));
    if (typeof body.supplierId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.supplierId)) return jsonError('Choose a valid supplier.', 400);
    if (typeof body.accountId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.accountId)) return jsonError('Choose an active cashbook account for this payment.', 400);
    const amount = validMoney(body.amount, 'Payment amount');
    if (typeof body.method !== 'string' || !['cash','upi','bank','other'].includes(body.method)) return jsonError('Choose a supported payment method.', 400);
    const key = idempotencyKey(body.idempotencyKey); requestKey = key;
    const reference = typeof body.reference === 'string' ? body.reference.trim().slice(0, 160) : '';
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
    if ((body.reference !== undefined && typeof body.reference !== 'string') || (body.note !== undefined && typeof body.note !== 'string')) return jsonError('Reference and note must be text.', 400);
    if (!Array.isArray(body.allocations) || body.allocations.length < 1 || body.allocations.length > 100) return jsonError('Allocate the payment to between 1 and 100 purchases.', 400);
    const allocations = body.allocations.map((entry, index) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`Allocation ${index + 1} is invalid.`);
      const item = entry as Record<string, unknown>;
      if (typeof item.purchaseId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.purchaseId)) throw new Error(`Allocation ${index + 1} needs a valid purchase.`);
      return { purchaseId: item.purchaseId, amount: validMoney(item.amount, `Allocation ${index + 1} amount`) };
    });
    if (new Set(allocations.map((item) => item.purchaseId)).size !== allocations.length) return jsonError('A purchase may appear only once in an allocation.', 400);
    const allocatedPaise = allocations.reduce((total, allocation) => total + decimalToMinor(allocation.amount, 'Allocation amount', 100000000000), 0);
    if (allocatedPaise !== decimalToMinor(amount, 'Payment amount', 100000000000)) return jsonError('Allocation amounts must equal the payment amount.', 400);
    const hash = stableHash({ supplierId: body.supplierId, accountId: body.accountId, amount, method: body.method, reference, note, allocations: allocations.slice().sort((a,b)=>a.purchaseId.localeCompare(b.purchaseId)) });
    requestHash = hash;
    await client.query('BEGIN');
    const duplicate = await client.query('SELECT id,request_hash FROM dinex_supplier_payments WHERE idempotency_key=$1 FOR UPDATE', [key]);
    if (duplicate.rows[0]) {
      if (duplicate.rows[0].request_hash !== hash) { await client.query('ROLLBACK'); return jsonError('This idempotency key was used for a different supplier payment.', 409); }
      await client.query('COMMIT');
      return jsonOk({ paymentId: duplicate.rows[0].id, duplicate: true });
    }
    await lockCashbookAccount(client, body.accountId, body.method);
    const purchaseIds = allocations.map((item) => item.purchaseId).sort();
    const purchases = await client.query(`SELECT id,supplier_id,status,subtotal::float8 AS total FROM dinex_supplier_purchases WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [purchaseIds]);
    if (purchases.rowCount !== purchaseIds.length) { await client.query('ROLLBACK'); return jsonError('One or more purchases were not found.', 404); }
    for (const purchase of purchases.rows) {
      if (purchase.supplier_id !== body.supplierId || purchase.status !== 'posted') { await client.query('ROLLBACK'); return jsonError('Payments can only be allocated to posted purchases for the selected supplier.', 409); }
    }
    const dueRows = await client.query(`SELECT p.id,p.subtotal::float8 AS total,COALESCE(sum(a.amount) FILTER(WHERE sp.status='posted'),0)::float8 AS paid
      FROM dinex_supplier_purchases p LEFT JOIN dinex_supplier_payment_allocations a ON a.purchase_id=p.id LEFT JOIN dinex_supplier_payments sp ON sp.id=a.payment_id
      WHERE p.id=ANY($1::uuid[]) GROUP BY p.id`, [purchaseIds]);
    const due = new Map(dueRows.rows.map((row) => [row.id, decimalToMinor(row.total, 'Purchase total', 100000000000) - decimalToMinor(row.paid, 'Paid amount', 100000000000)]));
    for (const allocation of allocations) if (decimalToMinor(allocation.amount, 'Allocation', 100000000000) > (due.get(allocation.purchaseId) ?? 0)) { await client.query('ROLLBACK'); return jsonError('An allocation exceeds a purchase outstanding balance.', 409); }
    const inserted = await client.query(`INSERT INTO dinex_supplier_payments(supplier_id,amount,method,account_id,reference,note,idempotency_key,request_hash,posted_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [body.supplierId,amount,body.method,body.accountId,reference||null,note||null,key,hash,actor.id]);
    for (const allocation of allocations) await client.query('INSERT INTO dinex_supplier_payment_allocations(payment_id,purchase_id,amount) VALUES($1,$2,$3)', [inserted.rows[0].id,allocation.purchaseId,allocation.amount]);
    await client.query('COMMIT');
    return jsonOk({ paymentId: inserted.rows[0].id, duplicate: false }, 201);
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    if ((error as { code?: string })?.code === '23505' && requestKey && requestHash) {
      const prior = await db().query('SELECT id,request_hash FROM dinex_supplier_payments WHERE idempotency_key=$1', [requestKey]);
      if (prior.rows[0]) return prior.rows[0].request_hash === requestHash ? jsonOk({ paymentId: prior.rows[0].id, duplicate: true }) : jsonError('This idempotency key was used for a different supplier payment.', 409);
    }
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|account|greater than|allocate|allocation|idempotency|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Supplier payment create failed:', error);
    return jsonError('Could not post supplier payment.', 500);
  } finally { client.release(); }
}
