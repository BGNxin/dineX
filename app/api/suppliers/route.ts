import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, offsetFrom, optionalText, pageResult, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

export async function GET(request: Request) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'suppliers.view')) return jsonError('Supplier access required.', 403);
  const url = new URL(request.url);
  const offset = offsetFrom(url.searchParams.get('offset'));
  const query = url.searchParams.get('q')?.trim().slice(0, 100) ?? '';
  const includeInactive = url.searchParams.get('includeInactive') === 'true';
  if (includeInactive && !hasPermission(actor, 'suppliers.update')) return jsonError('Supplier update permission required to view inactive accounts.', 403);
  const values: unknown[] = [];
  const clauses: string[] = [];
  if (!includeInactive) clauses.push('s.active=true');
  if (query) { values.push(`%${query.replace(/[\\%_]/g, '\\$&')}%`); clauses.push(`(s.name ILIKE $${values.length} ESCAPE '\\' OR s.contact ILIKE $${values.length} ESCAPE '\\' OR s.phone ILIKE $${values.length} ESCAPE '\\')`); }
  values.push(51, offset);
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  try {
    const { rows } = await db().query(`SELECT s.id,s.name,s.contact,s.phone,s.address,s.active,s.created_at AS "createdAt",s.updated_at AS "updatedAt",
      COALESCE(purchases.balance,0)::float8 AS "outstandingBalance"
      FROM dinex_suppliers s LEFT JOIN LATERAL (
        SELECT sum(p.subtotal-COALESCE(paid.amount,0)) AS balance FROM dinex_supplier_purchases p
        LEFT JOIN LATERAL (SELECT sum(a.amount) AS amount FROM dinex_supplier_payment_allocations a JOIN dinex_supplier_payments sp ON sp.id=a.payment_id AND sp.status='posted'
          WHERE a.purchase_id=p.id) paid ON true
        WHERE p.supplier_id=s.id AND p.status='posted'
      ) purchases ON true ${where} ORDER BY s.name,s.id LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
    const result = pageResult(rows, offset);
    return jsonOk({ suppliers: result.rows, hasMore: result.hasMore, nextOffset: result.nextOffset });
  } catch (error) {
    console.error('Supplier list failed:', error);
    return jsonError('Could not load suppliers.', 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'suppliers.create')) return jsonError('Supplier creation permission required.', 403);
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const name = requiredText(body.name, 'Supplier name', 160, 2);
    const contact = optionalText(body.contact, 'Contact', 120);
    const phone = optionalText(body.phone, 'Phone', 30);
    if (phone && !/^\+?[0-9 ()-]{7,30}$/.test(phone)) return jsonError('Enter a valid supplier phone number.', 400);
    const address = optionalText(body.address, 'Address', 500);
    const { rows } = await db().query(`INSERT INTO dinex_suppliers(name,contact,phone,address,created_by) VALUES($1,$2,$3,$4,$5)
      RETURNING id,name,contact,phone,address,active,created_at AS "createdAt",updated_at AS "updatedAt"`, [name, contact, phone, address, actor.id]);
    return jsonOk({ supplier: rows[0] }, 201);
  } catch (error) {
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    if ((error as { code?: string })?.code === '23505') return jsonError('An active supplier already uses this name.', 409);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Supplier create failed:', error);
    return jsonError('Could not save supplier.', 500);
  }
}
