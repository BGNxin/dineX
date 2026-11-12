import { db, currentUser, jsonBody, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { jsonError, jsonOk } from '@/lib/server/http';

const PAGE_SIZE = 50;

export async function GET(request: Request) {
  try {
    const actor = await currentUser().catch(() => null);
    if (!actor || !hasPermission(actor, 'customers.view')) return jsonError('Customer access required.', 403);
    const url = new URL(request.url);
    const query = url.searchParams.get('q')?.trim().slice(0, 100) ?? '';
    const requestedOffset = Number(url.searchParams.get('offset') ?? 0);
    const offset = Number.isSafeInteger(requestedOffset) && requestedOffset > 0 ? Math.min(requestedOffset, 100000) : 0;
    const values: unknown[] = [];
    const where = query ? `WHERE display_name ILIKE $1 ESCAPE '\\' OR phone ILIKE $1 ESCAPE '\\'` : '';
    if (query) values.push(`%${query.replace(/[\\%_]/g, '\\$&')}%`);
    values.push(PAGE_SIZE + 1, offset);
    const { rows } = await db().query(`SELECT id,display_name AS name,phone FROM dinex_mess_customers ${where}
      ORDER BY display_name,id LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
    return jsonOk({ customers: rows.slice(0, PAGE_SIZE), hasMore: rows.length > PAGE_SIZE, nextOffset: offset + PAGE_SIZE });
  } catch (error) {
    console.error('Customer lookup failed:', error);
    return jsonError('Could not load mess customers.', 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'customers.create')) return jsonError('Customer creation permission required.', 403);
  const body = await jsonBody(request);
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
  const digits = phone.replace(/\D/g, '');
  if (name.length < 2 || name.length > 120 || phone.length > 30 || (phone && (!/^\+?[0-9 ()-]{7,30}$/.test(phone) || digits.length < 7 || digits.length > 15))) {
    return jsonError('Enter a valid customer name and optional contact number.', 400);
  }
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const normalizedName = name.replace(/\s+/g, ' ').trim();
    const lockKeys = [`name:${normalizedName.toLowerCase()}`];
    if (digits) lockKeys.push(`phone:${digits}`);
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended(lock_key,0))
      FROM unnest($1::text[]) AS keys(lock_key) ORDER BY lock_key`, [lockKeys]);
    const matches = await client.query(`SELECT id,display_name AS name,phone FROM dinex_mess_customers
        WHERE ($1<>'' AND regexp_replace(COALESCE(phone,''),'[^0-9]','','g')=$1)
          OR ($2<>'' AND lower(regexp_replace(trim(display_name),'[[:space:]]+',' ','g'))=lower($2))
        ORDER BY display_name,id LIMIT 10`, [digits, normalizedName]);
    if (matches.rows.length) {
      const basis = digits && matches.rows.some((match) => (match.phone ?? '').replace(/\D/g, '') === digits) ? 'contact number' : 'similar name';
      const allowDuplicate = body?.confirmSeparateRecord === true;
      const duplicateOfId = typeof body?.duplicateOfId === 'string' ? body.duplicateOfId : '';
      if (!allowDuplicate) { await client.query('ROLLBACK'); return jsonError(`A customer already matches by ${basis}. Select the existing record or confirm that this is a different person.`, 409, { possibleMatches: matches.rows }); }
      if (!matches.rows.some((match) => match.id === duplicateOfId)) { await client.query('ROLLBACK'); return jsonError('Choose the possible matching record before creating a separate customer.', 400); }
      const { rows } = await client.query(`INSERT INTO dinex_mess_customers(display_name,phone,possible_duplicate_of)
        VALUES($1,$2,$3) RETURNING id,display_name AS name,phone`, [name, phone, duplicateOfId]);
      await client.query('COMMIT');
      return jsonOk({ customer: rows[0] }, 201);
    }
    const { rows } = await client.query(`INSERT INTO dinex_mess_customers(display_name,phone) VALUES($1,$2) RETURNING id,display_name AS name,phone`, [name, phone || null]);
    await client.query('COMMIT');
    return jsonOk({ customer: rows[0] }, 201);
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Customer create failed:', error);
    return jsonError('Could not save mess customer.', 500);
  } finally {
    client.release();
  }
}
