import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, offsetFrom, pageResult, parseWeeklyMenuItems, validDate } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

const menuSelect = `SELECT m.id,m.week_start::text AS "weekStart",m.status,m.published_at AS "publishedAt",m.created_at AS "createdAt",m.updated_at AS "updatedAt",
  COALESCE(json_agg(json_build_object('id',i.id,'weekday',i.weekday,'mealSlot',i.meal_slot,'dishId',d.id,'dishName',d.name,'localName',d.local_name,'category',d.category,'available',i.available,'isSpecial',i.is_special,'price',COALESCE(i.price_override,d.unit_rate)) ORDER BY i.weekday,i.meal_slot,d.name) FILTER(WHERE i.id IS NOT NULL),'[]'::json) AS items
  FROM dinex_weekly_menus m LEFT JOIN dinex_weekly_menu_items i ON i.weekly_menu_id=m.id LEFT JOIN dinex_dishes d ON d.id=i.dish_id`;

export async function GET(request: Request) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'menu.view')) return jsonError('Menu access required.', 403);
  const url = new URL(request.url);
  const offset = offsetFrom(url.searchParams.get('offset'));
  const weekStart = url.searchParams.get('weekStart');
  const values: unknown[] = [];
  let where = '';
  if (weekStart) {
    try { values.push(validDate(weekStart, 'Week start')); } catch (error) { return jsonError(error instanceof Error ? error.message : 'Invalid week start.', 400); }
    if (new Date(`${weekStart}T00:00:00Z`).getUTCDay() !== 1) return jsonError('Week start must be a Monday.', 400);
    where = 'WHERE m.week_start=$1';
  }
  values.push(51, offset);
  try {
    const { rows } = await db().query(`${menuSelect} ${where} GROUP BY m.id ORDER BY m.week_start DESC,m.created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
    const result = pageResult(rows, offset);
    return jsonOk({ schedules: result.rows, hasMore: result.hasMore, nextOffset: result.nextOffset });
  } catch (error) {
    console.error('Weekly menu list failed:', error);
    return jsonError('Could not load weekly menus.', 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'menu.edit')) return jsonError('Menu edit permission required.', 403);
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const weekStart = validDate(body.weekStart, 'Week start');
    if (new Date(`${weekStart}T00:00:00Z`).getUTCDay() !== 1) return jsonError('Week start must be a Monday.', 400);
    const items = parseWeeklyMenuItems(body.items);
    await client.query('BEGIN');
    if (items.length) {
      const dishes = await client.query('SELECT id FROM dinex_dishes WHERE id=ANY($1::uuid[]) AND active=true', [items.map((item) => item.dishId)]);
      if (dishes.rowCount !== new Set(items.map((item) => item.dishId)).size) { await client.query('ROLLBACK'); return jsonError('Every menu dish must exist and be active.', 409); }
    }
    const created = await client.query('INSERT INTO dinex_weekly_menus(week_start,created_by) VALUES($1,$2) RETURNING id', [weekStart, actor.id]);
    const menuId = created.rows[0].id;
    for (const item of items) await client.query(`INSERT INTO dinex_weekly_menu_items(weekly_menu_id,weekday,meal_slot,dish_id,available,price_override,is_special) VALUES($1,$2,$3,$4,$5,$6,$7)`, [menuId, item.weekday, item.mealSlot, item.dishId, item.available, item.priceOverride, item.isSpecial]);
    await client.query(`INSERT INTO dinex_weekly_menu_events(weekly_menu_id,actor_user_id,action,reason,changes) VALUES($1,$2,'created',$3,$4::jsonb)`, [menuId, actor.id, 'Draft created.', JSON.stringify({ itemCount: items.length })]);
    const { rows } = await client.query(`${menuSelect} WHERE m.id=$1 GROUP BY m.id`, [menuId]);
    await client.query('COMMIT');
    return jsonOk({ schedule: rows[0] }, 201);
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    if ((error as { code?: string })?.code === '23505') return jsonError('A weekly schedule already exists for that Monday.', 409);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|weekday|meal slot|valid dish|availability|special|price|Monday|YYYY|calendar|JSON|Menu items|only once/i.test(message)) return jsonError(message, 400);
    console.error('Weekly menu create failed:', error);
    return jsonError('Could not create weekly menu.', 500);
  } finally { client.release(); }
}
