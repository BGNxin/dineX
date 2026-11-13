import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, idempotencyKey, jsonBodyLimited, lineTotal, multiplyQuantityRate, offsetFrom, pageResult, parseLines, stableHash, validDate } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

const purchaseSelect = `SELECT p.id,p.purchase_number AS "purchaseNumber",p.supplier_id AS "supplierId",s.name AS "supplierName",p.purchased_on::text AS "purchasedOn",p.status,
  p.subtotal::float8 AS total,p.note,p.idempotency_key AS "idempotencyKey",p.created_at AS "createdAt",
  COALESCE((SELECT sum(a.amount) FROM dinex_supplier_payment_allocations a JOIN dinex_supplier_payments sp ON sp.id=a.payment_id AND sp.status='posted' WHERE a.purchase_id=p.id),0)::float8 AS paid,
  COALESCE(json_agg(json_build_object('id',l.id,'description',l.description,'quantity',l.quantity::float8,'unit',l.unit,'unitRate',l.unit_rate::float8,'lineTotal',l.line_total::float8) ORDER BY l.created_at,l.id) FILTER(WHERE l.id IS NOT NULL),'[]'::json) AS lines
  FROM dinex_supplier_purchases p JOIN dinex_suppliers s ON s.id=p.supplier_id LEFT JOIN dinex_supplier_purchase_lines l ON l.purchase_id=p.id`;

export async function GET(request: Request) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'purchases.view')) return jsonError('Purchase access required.', 403);
  const url = new URL(request.url);
  const offset = offsetFrom(url.searchParams.get('offset'));
  const values: unknown[] = [];
  const clauses: string[] = [];
  const supplierId = url.searchParams.get('supplierId');
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const q = url.searchParams.get('q')?.trim().slice(0, 100) ?? '';
  if (supplierId) { values.push(supplierId); clauses.push(`p.supplier_id=$${values.length}::uuid`); }
  for (const [key, op] of [['from','>='],['to','<=']] as const) {
    const value = key === 'from' ? from : to;
    if (value) {
      try { values.push(validDate(value, key === 'from' ? 'Start date' : 'End date')); } catch (error) { return jsonError(error instanceof Error ? error.message : 'Invalid date.', 400); }
      clauses.push(`p.purchased_on${op}$${values.length}`);
    }
  }
  if (q) { values.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`); clauses.push(`(s.name ILIKE $${values.length} ESCAPE '\\' OR p.purchase_number::text ILIKE $${values.length} ESCAPE '\\')`); }
  values.push(51, offset);
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  try {
    const { rows } = await db().query(`${purchaseSelect} ${where} GROUP BY p.id,s.name ORDER BY p.purchased_on DESC,p.purchase_number DESC LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
    const result = pageResult(rows, offset);
    return jsonOk({ purchases: result.rows.map((row) => ({ ...row, outstanding: Math.max(0, Number(row.total) - Number(row.paid)) })), hasMore: result.hasMore, nextOffset: result.nextOffset });
  } catch (error) {
    console.error('Purchase list failed:', error);
    return jsonError('Could not load purchases.', 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'purchases.create')) return jsonError('Purchase creation permission required.', 403);
  const client = await db().connect();
  let requestKey: string | null = null;
  let requestHash: string | null = null;
  try {
    const body = asRecord(await jsonBodyLimited(request));
    if (typeof body.supplierId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.supplierId)) return jsonError('Choose a valid supplier.', 400);
    const purchasedOn = validDate(body.purchasedOn, 'Purchase date');
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
    if (body.note !== undefined && typeof body.note !== 'string') return jsonError('Purchase note must be text.', 400);
    const key = idempotencyKey(body.idempotencyKey);
    requestKey = key;
    const lines = parseLines(body.lines);
    const total = lineTotal(lines);
    const hash = stableHash({ supplierId: body.supplierId, purchasedOn, note, lines: lines.map((line) => ({ ...line, quantity: line.quantity / 1000 })) });
    requestHash = hash;
    await client.query('BEGIN');
    const duplicate = await client.query('SELECT id,request_hash FROM dinex_supplier_purchases WHERE idempotency_key=$1 FOR UPDATE', [key]);
    if (duplicate.rows[0]) {
      if (duplicate.rows[0].request_hash !== hash) { await client.query('ROLLBACK'); return jsonError('This idempotency key was already used for a different purchase.', 409); }
      const { rows } = await client.query(`${purchaseSelect} WHERE p.id=$1 GROUP BY p.id,s.name`, [duplicate.rows[0].id]);
      await client.query('COMMIT');
      return jsonOk({ purchase: rows[0], duplicate: true });
    }
    const supplier = await client.query('SELECT id FROM dinex_suppliers WHERE id=$1 AND active=true FOR SHARE', [body.supplierId]);
    if (!supplier.rows[0]) { await client.query('ROLLBACK'); return jsonError('Active supplier not found.', 404); }
    const inserted = await client.query(`INSERT INTO dinex_supplier_purchases(supplier_id,purchased_on,subtotal,note,idempotency_key,request_hash,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [body.supplierId, purchasedOn, total, note, key, hash, actor.id]);
    const id = inserted.rows[0].id;
    for (const line of lines) await client.query(`INSERT INTO dinex_supplier_purchase_lines(purchase_id,description,quantity,unit,unit_rate,line_total) VALUES($1,$2,$3,$4,$5,$6)`, [id, line.description, line.quantity / 1000, line.unit, line.unitRate, multiplyQuantityRate(line.quantity, line.unitRate)]);
    await client.query(`INSERT INTO dinex_supplier_purchase_events(purchase_id,actor_user_id,action,reason) VALUES($1,$2,'posted','Supplier purchase recorded.')`, [id, actor.id]);
    const { rows } = await client.query(`${purchaseSelect} WHERE p.id=$1 GROUP BY p.id,s.name`, [id]);
    await client.query('COMMIT');
    return jsonOk({ purchase: rows[0], duplicate: false }, 201);
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    if ((error as { code?: string })?.code === '23505') {
      if (requestKey && requestHash) {
        const prior = await db().query('SELECT id,request_hash FROM dinex_supplier_purchases WHERE idempotency_key=$1', [requestKey]);
        if (prior.rows[0]) {
          if (prior.rows[0].request_hash !== requestHash) return jsonError('This idempotency key was already used for a different purchase.', 409);
          const { rows } = await db().query(`${purchaseSelect} WHERE p.id=$1 GROUP BY p.id,s.name`, [prior.rows[0].id]);
          return jsonOk({ purchase: rows[0], duplicate: true });
        }
      }
    }
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|YYYY|calendar|quantity|rate|idempotency|Line|lines|supported|JSON/i.test(message)) return jsonError(message, 400);
    if ((error as { code?: string })?.code === '23503') return jsonError('Supplier was not found.', 404);
    console.error('Purchase create failed:', error);
    return jsonError('Could not record purchase.', 500);
  } finally { client.release(); }
}
