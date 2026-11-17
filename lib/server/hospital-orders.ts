import type { Pool, PoolClient } from 'pg';

export const hospitalOrderSelect = `SELECT o.id,o.hospital_id AS "hospitalId",h.name AS "hospitalName",o.service_date::text AS "serviceDate",o.meal_slot AS "mealSlot",o.status,o.note,
  o.confirmed_at AS "confirmedAt",o.fulfilled_at AS "fulfilledAt",o.created_at AS "createdAt",o.updated_at AS "updatedAt",
  COALESCE(json_agg(json_build_object('id',l.id,'dishId',l.dish_id,'description',l.description,'requestedQuantity',l.requested_quantity,'confirmedQuantity',l.confirmed_quantity,'fulfilledQuantity',l.fulfilled_quantity) ORDER BY l.created_at,l.id) FILTER(WHERE l.id IS NOT NULL),'[]'::json) AS lines
  FROM dinex_hospital_service_orders o JOIN dinex_hospitals h ON h.id=o.hospital_id LEFT JOIN dinex_hospital_service_order_lines l ON l.order_id=o.id`;

export async function hospitalOrderHistory(client: Pool | PoolClient, orderId: string) {
  const { rows } = await client.query(`SELECT e.id,e.event_type AS action,e.reason,e.changes,e.created_at AS "createdAt",u.display_name AS "actorName"
    FROM dinex_hospital_order_events e LEFT JOIN dinex_users u ON u.id=e.actor_user_id WHERE e.order_id=$1 ORDER BY e.created_at,e.id`, [orderId]);
  return rows;
}
