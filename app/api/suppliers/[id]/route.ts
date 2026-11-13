import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, offsetFrom, optionalText, pageResult, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'purchases.view')) return jsonError('Supplier payable access required.', 403);
  const { id } = await params;
  try {
    const supplier = await db().query(`SELECT id,name,contact,phone,address,active FROM dinex_suppliers WHERE id=$1`, [id]);
    if (!supplier.rows[0]) return jsonError('Supplier not found.', 404);
    const offset = offsetFrom(new URL(request.url).searchParams.get('offset'));
    const { rows } = await db().query(`SELECT p.id,p.purchase_number AS "purchaseNumber",p.purchased_on::text AS "purchasedOn",p.status,p.subtotal::float8 AS total,
      COALESCE(paid.amount,0)::float8 AS paid,(p.subtotal-COALESCE(paid.amount,0))::float8 AS outstanding,
      COALESCE(json_agg(json_build_object('id',l.id,'description',l.description,'quantity',l.quantity::float8,'unit',l.unit,'unitRate',l.unit_rate::float8,'lineTotal',l.line_total::float8) ORDER BY l.created_at,l.id) FILTER(WHERE l.id IS NOT NULL),'[]'::json) AS lines
      FROM dinex_supplier_purchases p LEFT JOIN LATERAL (SELECT sum(a.amount) AS amount FROM dinex_supplier_payment_allocations a JOIN dinex_supplier_payments sp ON sp.id=a.payment_id AND sp.status='posted' WHERE a.purchase_id=p.id) paid ON true
      LEFT JOIN dinex_supplier_purchase_lines l ON l.purchase_id=p.id WHERE p.supplier_id=$1 GROUP BY p.id,paid.amount ORDER BY p.purchased_on DESC,p.purchase_number DESC LIMIT 51 OFFSET $2`, [id, offset]);
    const result = pageResult(rows, offset);
    const totalsResult = await db().query(`SELECT COALESCE(sum(p.subtotal),0)::float8 AS purchased,
      COALESCE(sum(paid.amount),0)::float8 AS paid,
      COALESCE(sum(p.subtotal-COALESCE(paid.amount,0)),0)::float8 AS outstanding
      FROM dinex_supplier_purchases p LEFT JOIN LATERAL (SELECT sum(a.amount) AS amount FROM dinex_supplier_payment_allocations a JOIN dinex_supplier_payments sp ON sp.id=a.payment_id AND sp.status='posted' WHERE a.purchase_id=p.id) paid ON true
      WHERE p.supplier_id=$1 AND p.status='posted'`, [id]);
    return jsonOk({ supplier: supplier.rows[0], purchases: result.rows, hasMore: result.hasMore, nextOffset: result.nextOffset, totals: totalsResult.rows[0] });
  } catch (error) {
    console.error('Supplier ledger read failed:', error);
    return jsonError('Could not load supplier payable ledger.', 503);
  }
}

export async function PATCH(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'suppliers.update')) return jsonError('Supplier update permission required.', 403);
  const { id } = await params;
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const sets: string[] = [];
    const values: unknown[] = [];
    if (body.name !== undefined) sets.push(`name=$${values.push(requiredText(body.name, 'Supplier name', 160, 2))}`);
    if (body.contact !== undefined) sets.push(`contact=$${values.push(optionalText(body.contact, 'Contact', 120))}`);
    if (body.phone !== undefined) {
      const phone = optionalText(body.phone, 'Phone', 30);
      if (phone && !/^\+?[0-9 ()-]{7,30}$/.test(phone)) return jsonError('Enter a valid supplier phone number.', 400);
      sets.push(`phone=$${values.push(phone)}`);
    }
    if (body.address !== undefined) sets.push(`address=$${values.push(optionalText(body.address, 'Address', 500))}`);
    if (body.active !== undefined) {
      if (typeof body.active !== 'boolean') return jsonError('Active must be true or false.', 400);
      sets.push(`active=$${values.push(body.active)}`);
    }
    if (!sets.length) return jsonError('Provide at least one supplier field to update.', 400);
    values.push(id);
    const { rows } = await db().query(`UPDATE dinex_suppliers SET ${sets.join(',')},updated_at=now() WHERE id=$${values.length} RETURNING id,name,contact,phone,address,active,created_at AS "createdAt",updated_at AS "updatedAt"`, values);
    if (!rows[0]) return jsonError('Supplier not found.', 404);
    return jsonOk({ supplier: rows[0] });
  } catch (error) {
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    if ((error as { code?: string })?.code === '23505') return jsonError('An active supplier already uses this name.', 409);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Supplier update failed:', error);
    return jsonError('Could not update supplier.', 500);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'suppliers.delete')) return jsonError('Supplier removal permission required.', 403);
  const { id } = await params;
  try {
    const { rows } = await db().query('UPDATE dinex_suppliers SET active=false,updated_at=now() WHERE id=$1 AND active=true RETURNING id', [id]);
    if (!rows[0]) return jsonError('Active supplier not found.', 404);
    return jsonOk({ deactivated: true, retainedForAudit: true });
  } catch (error) {
    console.error('Supplier removal failed:', error);
    return jsonError('Could not deactivate supplier.', 500);
  }
}
