import { currentUser, db } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { cashbookEvents } from '@/lib/server/cashbook-events';
import { validDate } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

export async function GET(request: Request) {
  const actor = await currentUser().catch(() => null);
  if (!actor || (!hasPermission(actor, 'dashboard.view') && !hasPermission(actor, 'reports.view'))) {
    return jsonError('Dashboard or reports permission required.', 403);
  }

  try {
    const pool = db();
    const dateParam = new URL(request.url).searchParams.get('date');
    let today: string;
    try { today = dateParam ? validDate(dateParam, 'Date') : (await pool.query('SELECT CURRENT_DATE::text AS date')).rows[0].date as string; }
    catch (error) { return jsonError(error instanceof Error ? error.message : 'A valid date is required.', 400); }
    const result: Record<string, unknown> = { asOfDate: today };
    const reportAccess = hasPermission(actor, 'reports.view');

    if (reportAccess || hasPermission(actor, 'hospitals.view') || hasPermission(actor, 'catering.view')) {
      const { rows } = await pool.query(`SELECT count(DISTINCT o.id)::int AS orders,
        COALESCE(sum(l.requested_quantity),0)::int AS requested,
        COALESCE(sum(l.confirmed_quantity),0)::int AS confirmed,
        COALESCE(sum(l.fulfilled_quantity),0)::int AS fulfilled,
        count(*) FILTER(WHERE o.status='draft')::int AS draft_orders,
        count(*) FILTER(WHERE o.status='confirmed')::int AS confirmed_orders,
        count(*) FILTER(WHERE o.status='fulfilled')::int AS fulfilled_orders
        FROM dinex_hospital_service_orders o LEFT JOIN dinex_hospital_service_order_lines l ON l.order_id=o.id
        WHERE o.service_date=$1`, [today]);
      result.hospitalOperations = rows[0];
    }

    if (reportAccess || hasPermission(actor, 'catering.view')) {
      const { rows } = await pool.query(`SELECT count(*)::int AS bookings,
        count(*) FILTER(WHERE status='requested')::int AS requested,
        count(*) FILTER(WHERE status='confirmed')::int AS confirmed,
        count(*) FILTER(WHERE status='completed')::int AS completed,
        count(*) FILTER(WHERE status='cancelled')::int AS cancelled,
        COALESCE(sum(guest_count) FILTER(WHERE status IN ('requested','confirmed')),0)::int AS guests
        FROM dinex_catering_bookings WHERE event_date=$1`, [today]);
      result.cateringBookings = rows[0];
    }

    if (reportAccess || hasPermission(actor, 'orders.view') || hasPermission(actor, 'kitchen.view')) {
      const { rows } = await pool.query(`SELECT count(*)::int AS orders,
        count(*) FILTER(WHERE status IN ('New','Accepted','Preparing','Ready','Dispatched'))::int AS active,
        count(*) FILTER(WHERE status='Delivered')::int AS delivered,
        COALESCE(sum(subtotal),0)::float8 AS order_value
        FROM dinex_individual_orders WHERE service_date=$1 AND archived_at IS NULL`, [today]);
      result.individualOrders = rows[0];
    }

    if (reportAccess || hasPermission(actor, 'billing.view')) {
      const [hospital, individual] = await Promise.all([
        pool.query(`SELECT count(*)::int AS invoices,COALESCE(sum(i.total),0)::float8 AS invoiced,
          COALESCE(sum(paid.amount),0)::float8 AS collected,
          COALESCE(sum(i.total-COALESCE(paid.amount,0)),0)::float8 AS outstanding
          FROM dinex_hospital_invoices i LEFT JOIN LATERAL(
            SELECT sum(a.amount) AS amount FROM dinex_hospital_payment_allocations a
            JOIN dinex_hospital_payments p ON p.id=a.payment_id
            WHERE a.invoice_id=i.id AND NOT EXISTS(SELECT 1 FROM dinex_hospital_payment_reversals r WHERE r.payment_id=p.id)
          ) paid ON true WHERE i.status='issued'`),
        pool.query(`SELECT count(*)::int AS invoices,
          COALESCE(sum(i.total-COALESCE(credits.amount,0)),0)::float8 AS invoiced,
          COALESCE(sum(paid.amount),0)::float8 AS collected,
          COALESCE(sum(i.total-COALESCE(credits.amount,0)-COALESCE(paid.amount,0)),0)::float8 AS outstanding
          FROM dinex_individual_order_invoices i JOIN dinex_individual_orders o ON o.id=i.order_id
          LEFT JOIN LATERAL(SELECT sum(a.amount) AS amount FROM dinex_individual_payment_allocations a
            JOIN dinex_individual_payments p ON p.id=a.payment_id WHERE a.invoice_id=i.id
            AND p.status='posted' AND NOT EXISTS(SELECT 1 FROM dinex_individual_payment_reversals r WHERE r.payment_id=p.id)) paid ON true
          LEFT JOIN LATERAL(SELECT sum(c.amount) AS amount FROM dinex_individual_invoice_credit_notes c WHERE c.invoice_id=i.id) credits ON true`),
      ]);
      result.billing = { hospitals: hospital.rows[0], individual: individual.rows[0] };
    } else if (reportAccess || hasPermission(actor, 'payments.view')) {
      const { rows } = await pool.query(`SELECT count(*)::int AS invoices,
        COALESCE(sum(i.total-COALESCE(credits.amount,0)),0)::float8 AS invoiced,
        COALESCE(sum(paid.amount),0)::float8 AS collected,
        COALESCE(sum(i.total-COALESCE(credits.amount,0)-COALESCE(paid.amount,0)),0)::float8 AS outstanding
        FROM dinex_individual_order_invoices i
        LEFT JOIN LATERAL(SELECT sum(a.amount) AS amount FROM dinex_individual_payment_allocations a
          JOIN dinex_individual_payments p ON p.id=a.payment_id WHERE a.invoice_id=i.id AND p.status='posted'
          AND NOT EXISTS(SELECT 1 FROM dinex_individual_payment_reversals r WHERE r.payment_id=p.id)) paid ON true
        LEFT JOIN LATERAL(SELECT sum(c.amount) AS amount FROM dinex_individual_invoice_credit_notes c WHERE c.invoice_id=i.id) credits ON true`);
      result.billing = { individual: rows[0] };
    }

    if (reportAccess || hasPermission(actor, 'billing.view') || hasPermission(actor, 'payments.view')) {
      const { rows } = await pool.query(`WITH invoice_values AS (
          SELECT i.id,i.total-COALESCE(credit.amount,0) AS net_total,
            GREATEST(i.total-COALESCE(credit.amount,0)-COALESCE(allocated.amount,0)+COALESCE(refund.amount,0),0) AS outstanding
          FROM dinex_catering_invoices i
          LEFT JOIN LATERAL(SELECT sum(c.amount) AS amount FROM dinex_catering_credit_notes c WHERE c.invoice_id=i.id) credit ON true
          LEFT JOIN LATERAL(SELECT sum(a.amount) AS amount FROM dinex_catering_payment_allocations a JOIN dinex_catering_payments p ON p.id=a.payment_id WHERE a.invoice_id=i.id AND p.status='posted') allocated ON true
          LEFT JOIN LATERAL(SELECT sum(r.amount) AS amount FROM dinex_catering_refunds r WHERE r.invoice_id=i.id) refund ON true
        ), payment_values AS (
          SELECT p.id,p.amount-COALESCE(refund.amount,0) AS amount,
            COALESCE(allocation.amount,0)-COALESCE(allocated_refund.amount,0) AS allocated,
            p.amount-COALESCE(allocation.amount,0)-COALESCE(advance_refund.amount,0) AS advances
          FROM dinex_catering_payments p
          LEFT JOIN LATERAL(SELECT sum(a.amount) AS amount FROM dinex_catering_payment_allocations a WHERE a.payment_id=p.id) allocation ON true
          LEFT JOIN LATERAL(SELECT sum(r.amount) AS amount FROM dinex_catering_refunds r WHERE r.payment_id=p.id) refund ON true
          LEFT JOIN LATERAL(SELECT sum(r.amount) AS amount FROM dinex_catering_refunds r WHERE r.payment_id=p.id AND r.invoice_id IS NOT NULL) allocated_refund ON true
          LEFT JOIN LATERAL(SELECT sum(r.amount) AS amount FROM dinex_catering_refunds r WHERE r.payment_id=p.id AND r.invoice_id IS NULL) advance_refund ON true
          WHERE p.status='posted'
        )
        SELECT (SELECT count(*)::int FROM invoice_values) AS invoices,
          COALESCE((SELECT sum(net_total) FROM invoice_values),0)::text AS invoiced,
          COALESCE((SELECT sum(i.total) FROM dinex_catering_invoices i),0)::text AS grossInvoiced,
          COALESCE((SELECT sum(c.amount) FROM dinex_catering_credit_notes c),0)::text AS credits,
          COALESCE((SELECT sum(amount) FROM payment_values),0)::text AS collected,
          COALESCE((SELECT sum(allocated) FROM payment_values),0)::text AS allocated,
          COALESCE((SELECT sum(advances) FROM payment_values),0)::text AS advances,
          COALESCE((SELECT sum(outstanding) FROM invoice_values),0)::text AS outstanding`);
      result.cateringFinance = rows[0];
    }

    if (reportAccess || hasPermission(actor, 'purchases.view')) {
      const { rows } = await pool.query(`SELECT count(*) FILTER(WHERE po.status='posted')::int AS purchases,
        COALESCE(sum(po.subtotal) FILTER(WHERE po.status='posted'),0)::float8 AS purchased,
        COALESCE(sum(paid.amount),0)::float8 AS paid,
        COALESCE(sum(po.subtotal-COALESCE(paid.amount,0)) FILTER(WHERE po.status='posted'),0)::float8 AS outstanding
        FROM dinex_supplier_purchases po LEFT JOIN LATERAL(
          SELECT sum(a.amount) AS amount FROM dinex_supplier_payment_allocations a
          JOIN dinex_supplier_payments p ON p.id=a.payment_id WHERE a.purchase_id=po.id AND p.status='posted'
        ) paid ON true`);
      result.procurement = rows[0];
    }

    if (reportAccess || hasPermission(actor, 'cashbook.view')) {
      const { rows } = await pool.query(`${cashbookEvents}
        SELECT count(*)::int AS entries,
          COALESCE(sum(amount) FILTER(WHERE direction='in'),0)::float8 AS inflow,
          COALESCE(sum(amount) FILTER(WHERE direction='out'),0)::float8 AS outflow,
          COALESCE(sum(CASE WHEN direction='in' THEN amount ELSE -amount END),0)::float8 AS balance
        FROM events`);
      result.cashbook = rows[0];
      const expense = await pool.query(`SELECT count(*) FILTER(WHERE r.id IS NULL)::int AS entries,
        COALESCE(sum(e.amount) FILTER(WHERE r.id IS NULL),0)::float8 AS total
        FROM dinex_expenses e LEFT JOIN dinex_expense_reversals r ON r.expense_id=e.id`);
      result.expenses = expense.rows[0];
    }

    return jsonOk(result);
  } catch (error) {
    console.error('Operational overview failed:', error);
    return jsonError('Could not load database-backed operations summary.', 503);
  }
}
