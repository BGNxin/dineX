import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };
const menuSelect = `SELECT m.id,m.week_start::text AS "weekStart",m.status,m.published_at AS "publishedAt",m.created_at AS "createdAt",m.updated_at AS "updatedAt",
  COALESCE(json_agg(json_build_object('id',i.id,'weekday',i.weekday,'mealSlot',i.meal_slot,'dishId',d.id,'dishName',d.name,'localName',d.local_name,'category',d.category,'available',i.available,'isSpecial',i.is_special,'price',COALESCE(i.price_override,d.unit_rate)) ORDER BY i.weekday,i.meal_slot,d.name) FILTER(WHERE i.id IS NOT NULL),'[]'::json) AS items
  FROM dinex_weekly_menus m LEFT JOIN dinex_weekly_menu_items i ON i.weekly_menu_id=m.id LEFT JOIN dinex_dishes d ON d.id=i.dish_id`;

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'menu.publish')) return jsonError('Menu publish permission required.', 403);
  const { id } = await params;
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const menu = await client.query('SELECT id,week_start,status FROM dinex_weekly_menus WHERE id=$1 FOR UPDATE', [id]);
    if (!menu.rows[0]) { await client.query('ROLLBACK'); return jsonError('Weekly menu not found.', 404); }
    if (menu.rows[0].status !== 'draft') { await client.query('ROLLBACK'); return jsonError('Only draft weekly menus can be published.', 409); }
    const ready = await client.query(`SELECT count(*)::int AS count FROM dinex_weekly_menu_items i JOIN dinex_dishes d ON d.id=i.dish_id WHERE i.weekly_menu_id=$1 AND i.available=true AND d.active=true`, [id]);
    if (!ready.rows[0].count) { await client.query('ROLLBACK'); return jsonError('Add at least one available active dish before publishing.', 409); }
    const prior = await client.query(`UPDATE dinex_weekly_menus SET status='superseded',updated_at=now() WHERE week_start=$1 AND status='published' RETURNING id`, [menu.rows[0].week_start]);
    for (const old of prior.rows) await client.query(`INSERT INTO dinex_weekly_menu_events(weekly_menu_id,actor_user_id,action,reason) VALUES($1,$2,'superseded','Replaced by a newly published schedule for this week.')`, [old.id, actor.id]);
    await client.query(`UPDATE dinex_weekly_menus SET status='published',published_at=now(),published_by=$2,updated_at=now() WHERE id=$1`, [id, actor.id]);
    await client.query(`INSERT INTO dinex_weekly_menu_events(weekly_menu_id,actor_user_id,action,reason) VALUES($1,$2,'published','Authorized menu publication.')`, [id, actor.id]);
    const { rows } = await client.query(`${menuSelect} WHERE m.id=$1 GROUP BY m.id`, [id]);
    await client.query('COMMIT');
    return jsonOk({ schedule: rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string })?.code === '23505') return jsonError('Another weekly menu was published for this week. Reload the schedule and retry.', 409);
    console.error('Weekly menu publication failed:', error);
    return jsonError('Could not publish weekly menu.', 500);
  } finally { client.release(); }
}
