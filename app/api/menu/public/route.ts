import { db } from '@/lib/server/auth';
import { validDate } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

export async function GET(request: Request) {
  const value = new URL(request.url).searchParams.get('date');
  let date: string;
  try { date = validDate(value, 'Date'); } catch (error) { return jsonError(error instanceof Error ? error.message : 'A valid date is required.', 400); }
  const day = new Date(`${date}T00:00:00.000Z`);
  const weekday = day.getUTCDay() === 0 ? 7 : day.getUTCDay();
  const monday = new Date(day);
  monday.setUTCDate(day.getUTCDate() - (weekday - 1));
  const weekStart = monday.toISOString().slice(0, 10);
  try {
    const { rows } = await db().query(`SELECT m.week_start::text AS "weekStart",i.weekday,i.meal_slot AS "mealSlot",d.id AS "dishId",d.name,d.local_name AS "localName",d.category,i.is_special AS "isSpecial",
      COALESCE(i.price_override,d.unit_rate)::float8 AS price
      FROM dinex_weekly_menus m JOIN dinex_weekly_menu_items i ON i.weekly_menu_id=m.id
      JOIN dinex_dishes d ON d.id=i.dish_id
      WHERE m.week_start=$1 AND m.status='published' AND i.weekday=$2 AND i.available=true AND d.active=true
      ORDER BY array_position(ARRAY['tea','breakfast','lunch','eveningTea','dinner']::text[],i.meal_slot),d.name`, [weekStart, weekday]);
    return jsonOk({ date, weekday, menu: rows });
  } catch (error) {
    console.error('Public menu read failed:', error);
    return jsonError('Could not load the public menu.', 503);
  }
}
