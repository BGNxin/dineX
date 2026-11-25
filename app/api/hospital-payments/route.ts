import { createHash } from 'node:crypto';
import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, validMoney } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';
import { lockCashbookAccount } from '@/lib/server/cashbook-account';

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'payments.record')) return jsonError('Payment recording permission required.', 403);
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    if (typeof body.accountId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.accountId)) return jsonError('Choose an active cashbook account for this payment.', 400);
    const amount = validMoney(body.amount, 'Payment amount');
    if (typeof body.method !== 'string' || !['cash', 'upi', 'bank', 'other'].includes(body.method)) return jsonError('Choose a supported payment method.', 400);
    if (typeof body.idempotencyKey !== 'string' || !/^[-A-Za-z0-9._:]{8,128}$/.test(body.idempotencyKey) || !Array.isArray(body.allocations) || !body.allocations.length || body.allocations.length > 100) return jsonError('Provide an idempotency key and invoice allocations.', 400);
    const allocations = body.allocations.map((item) => {
      if (!item || typeof item.invoiceId !== 'string') throw new Error('Choose valid invoices.');
      return { invoiceId: item.invoiceId, amount: validMoney(item.amount, 'Allocation amount') };
    });
    if (new Set(allocations.map((item) => item.invoiceId)).size !== allocations.length) return jsonError('Each invoice can only appear once.', 400);
    const sum = allocations.reduce((total, item) => total + Math.round(item.amount * 100), 0);
    if (sum !== Math.round(amount * 100)) return jsonError('Payment must be fully allocated across the selected invoices.', 400);
    const requestHash = createHash('sha256').update(JSON.stringify({ accountId: body.accountId, amount, method: body.method, allocations: allocations.slice().sort((a, b) => a.invoiceId.localeCompare(b.invoiceId)) })).digest('hex');
    await client.query('BEGIN');
    const old = await client.query('SELECT id,request_hash FROM dinex_hospital_payments WHERE idempotency_key=$1 FOR UPDATE', [body.idempotencyKey]);
    if (old.rows[0]) {
      if (old.rows[0].request_hash !== requestHash) { await client.query('ROLLBACK'); return jsonError('Idempotency key conflict.', 409); }
      await client.query('COMMIT');
      return jsonOk({ paymentId: old.rows[0].id, duplicate: true }, 200);
    }
    await lockCashbookAccount(client, body.accountId, body.method);
    const invoiceIds = allocations.map((item) => item.invoiceId).sort();
    const invoices = await client.query(`SELECT i.id,i.hospital_id,i.total,COALESCE((SELECT sum(a.amount) FROM dinex_hospital_payment_allocations a JOIN dinex_hospital_payments p ON p.id=a.payment_id WHERE a.invoice_id=i.id AND NOT EXISTS(SELECT 1 FROM dinex_hospital_payment_reversals r WHERE r.payment_id=p.id)),0) paid
      FROM dinex_hospital_invoices i WHERE i.id=ANY($1::uuid[]) AND i.status='issued' ORDER BY i.id FOR UPDATE`, [invoiceIds]);
    if (invoices.rowCount !== invoiceIds.length) { await client.query('ROLLBACK'); return jsonError('Select existing issued invoices.', 409); }
    const hospitalId = invoices.rows[0].hospital_id;
    for (const allocation of allocations) {
      const invoice = invoices.rows.find((row) => row.id === allocation.invoiceId);
      if (!invoice || invoice.hospital_id !== hospitalId) { await client.query('ROLLBACK'); return jsonError('One receipt cannot cover different hospitals.', 409); }
      if (Math.round(allocation.amount * 100) > Math.round((Number(invoice.total) - Number(invoice.paid)) * 100)) { await client.query('ROLLBACK'); return jsonError('Allocation exceeds invoice outstanding.', 409); }
    }
    const payment = await client.query(`INSERT INTO dinex_hospital_payments(hospital_id,amount,method,account_id,reference,idempotency_key,request_hash,posted_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [hospitalId, amount, body.method, body.accountId, typeof body.reference === 'string' ? body.reference.slice(0, 160) : null, body.idempotencyKey, requestHash, actor.id]);
    for (const allocation of allocations) await client.query('INSERT INTO dinex_hospital_payment_allocations(payment_id,invoice_id,amount) VALUES($1,$2,$3)', [payment.rows[0].id, allocation.invoiceId, allocation.amount]);
    await client.query('COMMIT');
    return jsonOk({ paymentId: payment.rows[0].id, duplicate: false }, 201);
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/allocation|outstanding|hospitals|Idempotency/.test(message)) return jsonError(message, 409);
    if (/amount|supported|invoice|key|Provide|valid|account|JSON/.test(message)) return jsonError(message, 400);
    console.error('Hospital payment failed:', error);
    return jsonError('Could not post hospital payment.', 500);
  } finally { client.release(); }
}
