import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, offsetFrom, optionalText, pageResult, requiredText, validMoney } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

export async function GET(request: Request) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'menu.view')) return jsonError('Menu access required.', 403);
  try {
    const url = new URL(request.url);
    const offset = offsetFrom(url.searchParams.get('offset'));
    const query = url.searchParams.get('q')?.trim().slice(0, 100) ?? '';
    const includeInactive = url.searchParams.get('includeInactive') === 'true';
    if (includeInactive && !hasPermission(actor, 'menu.edit')) return jsonError('Menu edit permission required.', 403);
    const values: unknown[] = [];
    const clauses: string[] = [];
    if (!includeInactive) clauses.push('active=true');
    if (query) { values.push(`%${query.replace(/[\\%_]/g, '\\$&')}%`); clauses.push(`(name ILIKE $${values.length} ESCAPE '\\' OR local_name ILIKE $${values.length} ESCAPE '\\' OR category ILIKE $${values.length} ESCAPE '\\')`); }
    values.push(51, offset);
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const { rows } = await db().query(`SELECT id,name,local_name AS "localName",category,unit_rate::float8 AS "unitRate",active,created_at,updated_at FROM dinex_dishes ${where} ORDER BY name,id LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
    const result = pageResult(rows, offset);
    return jsonOk({ dishes: result.rows, hasMore: result.hasMore, nextOffset: result.nextOffset });
  } catch (error) {
    console.error('Dish list failed:', error);
    return jsonError('Could not load dishes.', 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'menu.edit')) return jsonError('Menu edit permission required.', 403);
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const name = requiredText(body.name, 'Dish name', 120);
    const localName = optionalText(body.localName, 'Local dish name', 120);
    const category = optionalText(body.category, 'Category', 80);
    const unitRate = body.unitRate === null || body.unitRate === undefined || body.unitRate === '' ? null : validMoney(body.unitRate, 'Unit rate', true);
    const client = await db().connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended(lower(trim($1)),0))', [name]);
      const duplicate = await client.query('SELECT id FROM dinex_dishes WHERE lower(trim(name))=lower(trim($1)) FOR UPDATE', [name]);
      if (duplicate.rows[0]) { await client.query('ROLLBACK'); return jsonError('A dish with this normalized name already exists.', 409); }
      const { rows } = await client.query(`INSERT INTO dinex_dishes(name,local_name,category,unit_rate,created_by) VALUES($1,$2,$3,$4,$5)
        RETURNING id,name,local_name AS "localName",category,unit_rate::float8 AS "unitRate",active,created_at,updated_at`, [name, localName, category, unitRate, actor.id]);
      await client.query('COMMIT');
      return jsonOk({ dish: rows[0] }, 201);
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  } catch (error) {
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    if ((error as { code?: string })?.code === '23505') return jsonError('A dish with this name already exists.', 409);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|greater than|zero or greater|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Dish create failed:', error);
    return jsonError('Could not save dish.', 500);
  }
}
