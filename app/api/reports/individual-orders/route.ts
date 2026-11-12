import { db, currentUser } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { jsonError, jsonOk } from '@/lib/server/http';

export async function GET() {
  try {
    const actor = await currentUser().catch(() => null);
    if (!actor || !hasPermission(actor, 'reports.view')) return jsonError('Reports permission required.', 403);
    const { rows } = await db().query(`SELECT o.source,count(*)::int AS order_count,
      count(*) FILTER (WHERE o.status IN ('Cancelled','Rejected'))::int AS closed_without_delivery_count,
      COALESCE(sum(o.subtotal),0)::float8 AS order_value,
      count(i.id)::int AS invoiced_count,
      COALESCE(sum(i.total),0)::float8 AS invoiced_value,
      COALESCE(sum(paid.amount),0)::float8 AS payments_allocated,
      COALESCE(sum(credits.amount),0)::float8 AS credited,
      COALESCE(sum(i.total-COALESCE(paid.amount,0)-COALESCE(credits.amount,0)),0)::float8 AS outstanding
      FROM dinex_individual_orders o
      LEFT JOIN dinex_individual_order_invoices i ON i.order_id=o.id
      LEFT JOIN LATERAL (SELECT sum(a.amount) AS amount FROM dinex_individual_payment_allocations a
        JOIN dinex_individual_payments p ON p.id=a.payment_id
        WHERE a.invoice_id=i.id AND NOT EXISTS (SELECT 1 FROM dinex_individual_payment_reversals r WHERE r.payment_id=p.id)) paid ON true
      LEFT JOIN LATERAL (SELECT sum(c.amount) AS amount FROM dinex_individual_invoice_credit_notes c WHERE c.invoice_id=i.id) credits ON true
      GROUP BY o.source ORDER BY o.source`);
    return jsonOk({ bySource: rows });
  } catch (error) {
    console.error('Individual order report failed:', error);
    return jsonError('Could not load individual order report.', 503);
  }
}
