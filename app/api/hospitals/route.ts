import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, offsetFrom, optionalText, pageResult, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

export async function GET(request: Request) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'hospitals.view')) return jsonError('Hospital access required.', 403);
  try {
    const url = new URL(request.url);
    const offset = offsetFrom(url.searchParams.get('offset'));
    const query = url.searchParams.get('q')?.trim().slice(0, 100) ?? '';
    const includeInactive = url.searchParams.get('includeInactive') === 'true';
    if (includeInactive && !hasPermission(actor, 'hospitals.update')) return jsonError('Hospital update permission required to view inactive accounts.', 403);
    const values: unknown[] = [];
    const clauses: string[] = [];
    if (!includeInactive) clauses.push('active=true');
    if (query) { values.push(`%${query.replace(/[\\%_]/g, '\\$&')}%`); clauses.push(`(name ILIKE $${values.length} ESCAPE '\\' OR contact ILIKE $${values.length} ESCAPE '\\' OR location ILIKE $${values.length} ESCAPE '\\')`); }
    values.push(51, offset);
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const { rows } = await db().query(`SELECT id,name,contact,location,active,created_at,updated_at FROM dinex_hospitals ${where} ORDER BY name,id LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
    const result = pageResult(rows, offset);
    return jsonOk({ hospitals: result.rows, hasMore: result.hasMore, nextOffset: result.nextOffset });
  } catch (error) {
    console.error('Hospital list failed:', error);
    return jsonError('Could not load hospitals.', 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'hospitals.create')) return jsonError('Hospital creation permission required.', 403);
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const name = requiredText(body.name, 'Hospital name', 160, 2);
    const contact = optionalText(body.contact, 'Contact', 120);
    const location = optionalText(body.location, 'Location', 160);
    const { rows } = await db().query(`INSERT INTO dinex_hospitals(name,contact,location,created_by)
      VALUES($1,$2,$3,$4) RETURNING id,name,contact,location,active,created_at,updated_at`, [name, contact, location, actor.id]);
    return jsonOk({ hospital: rows[0] }, 201);
  } catch (error) {
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    if ((error as { code?: string })?.code === '23505') return jsonError('An active hospital already uses this name.', 409);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Hospital create failed:', error);
    return jsonError('Could not save hospital.', 500);
  }
}
