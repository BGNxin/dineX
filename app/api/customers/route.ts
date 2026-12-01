import { db, currentUser, jsonBody, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { jsonError, jsonOk } from '@/lib/server/http';
import { customerPhoneSearchPrefix, customerSearchKind, normalizeMessCustomerPhone } from '@/lib/customer-phone';

const PAGE_SIZE = 50;
const SUGGESTION_LIMIT = 10;
const escapedPrefix = (value: string) => value.replace(/[\\%_]/g, '\\$&');

export async function GET(request: Request) {
  try {
    const actor = await currentUser().catch(() => null);
    if (!actor || (!hasPermission(actor, 'customers.view') && !hasPermission(actor, 'orders.create') && !hasPermission(actor, 'payments.view') && !hasPermission(actor, 'billing.view'))) return jsonError('Customer access required.', 403);
    const url = new URL(request.url);
    const query = url.searchParams.get('q')?.trim().slice(0, 100) ?? '';
    const requestedOffset = Number(url.searchParams.get('offset') ?? 0);
    const offset = Number.isSafeInteger(requestedOffset) && requestedOffset > 0 ? Math.min(requestedOffset, 100000) : 0;
    const values: unknown[] = [];
    let where = '';
    if (query && customerSearchKind(query) === 'phone') {
      const phonePrefix = customerPhoneSearchPrefix(query);
      if (!phonePrefix) return jsonOk({ customers: [], hasMore: false, nextOffset: 0 });
      values.push(`${escapedPrefix(phonePrefix)}%`);
      where = `WHERE phone_normalized LIKE $1 ESCAPE '\\'`;
    } else if (query) {
      if (query.length < 2) return jsonOk({ customers: [], hasMore: false, nextOffset: 0 });
      values.push(`${escapedPrefix(query)}%`);
      where = `WHERE lower(display_name) LIKE lower($1) ESCAPE '\\'`;
    }
    const limit = query ? SUGGESTION_LIMIT : PAGE_SIZE;
    values.push(limit + 1, offset);
    const { rows } = await db().query(`SELECT id,display_name AS name,phone FROM dinex_mess_customers ${where}
      ORDER BY lower(display_name),id LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
    return jsonOk({ customers: rows.slice(0, limit), hasMore: rows.length > limit, nextOffset: offset + limit });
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
  let phone: string | null;
  let phoneNormalized: string | null;
  try { ({ display: phone, normalized: phoneNormalized } = normalizeMessCustomerPhone(body?.phone)); }
  catch (error) { return jsonError(error instanceof Error ? error.message : 'Enter a valid customer phone number.', 400); }
  if (name.length < 2 || name.length > 120) return jsonError('Enter a valid customer name.', 400);
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const normalizedName = name.replace(/\s+/g, ' ').trim();
    const lockKeys = [`name:${normalizedName.toLowerCase()}`];
    if (phoneNormalized) lockKeys.push(`phone:${phoneNormalized}`);
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended(lock_key,0))
      FROM unnest($1::text[]) AS keys(lock_key) ORDER BY lock_key`, [lockKeys]);
    const matches = await client.query(`SELECT id,display_name AS name,phone,phone_normalized AS "phoneNormalized" FROM dinex_mess_customers
        WHERE ($1::text IS NOT NULL AND phone_normalized=$1)
          OR lower(regexp_replace(trim(display_name),'[[:space:]]+',' ','g'))=lower($2)
        ORDER BY display_name,id LIMIT 10`, [phoneNormalized, normalizedName]);
    if (matches.rows.length) {
      const phoneMatch = phoneNormalized && matches.rows.some((match) => match.phoneNormalized === phoneNormalized);
      if (phoneMatch) {
        await client.query('ROLLBACK');
        return jsonError('A customer already uses this phone number. Select that customer instead of creating a duplicate.', 409, { possibleMatches: matches.rows.map(({ id, name, phone }) => ({ id, name, phone })) });
      }
      const allowDuplicate = body?.confirmSeparateRecord === true;
      const duplicateOfId = typeof body?.duplicateOfId === 'string' ? body.duplicateOfId : '';
      if (!allowDuplicate) { await client.query('ROLLBACK'); return jsonError('A customer already has a similar name. Select the existing record or confirm this is a different person.', 409, { possibleMatches: matches.rows.map(({ id, name, phone }) => ({ id, name, phone })) }); }
      if (!matches.rows.some((match) => match.id === duplicateOfId)) { await client.query('ROLLBACK'); return jsonError('Choose the possible matching record before creating a separate customer.', 400); }
      const { rows } = await client.query(`INSERT INTO dinex_mess_customers(display_name,phone,possible_duplicate_of)
        VALUES($1,$2,$3) RETURNING id,display_name AS name,phone`, [name, phone, duplicateOfId]);
      await client.query('COMMIT');
      return jsonOk({ customer: rows[0] }, 201);
    }
    const { rows } = await client.query(`INSERT INTO dinex_mess_customers(display_name,phone) VALUES($1,$2) RETURNING id,display_name AS name,phone`, [name, phone]);
    await client.query('COMMIT');
    return jsonOk({ customer: rows[0] }, 201);
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string; constraint?: string })?.code === '23505' && (error as { constraint?: string }).constraint === 'dinex_mess_customers_phone_normalized_uidx') {
      return jsonError('A customer already uses this phone number. Select that customer instead of creating a duplicate.', 409);
    }
    console.error('Customer create failed:', error);
    return jsonError('Could not save mess customer.', 500);
  } finally {
    client.release();
  }
}
