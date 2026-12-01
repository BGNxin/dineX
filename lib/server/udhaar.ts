import type { Pool } from 'pg';

const PAGE_SIZE = 50;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function offset(value: string | null) {
  const parsed = Number(value ?? 0);
  return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(parsed, 100000) : 0;
}

function searchPattern(value: string) {
  return `%${value.trim().slice(0, 100)}%`;
}

const invoiceBalanceCte = `WITH invoice_balances AS (
  SELECT i.id AS invoice_id,i.invoice_number,i.order_id,i.total::numeric AS total,i.created_at AS invoice_date,
    i.created_by AS actor_id,u.display_name AS actor_name,o.customer_id,c.display_name AS customer_name,c.phone,
    o.service_date::text AS service_date,o.meal_slot,o.order_number,
    COALESCE(paid.amount,0)::numeric AS paid,COALESCE(credits.amount,0)::numeric AS credited,
    (i.total-COALESCE(paid.amount,0)-COALESCE(credits.amount,0))::numeric AS balance
  FROM dinex_individual_order_invoices i
  JOIN dinex_individual_orders o ON o.id=i.order_id
  JOIN dinex_mess_customers c ON c.id=o.customer_id
  LEFT JOIN dinex_users u ON u.id=i.created_by
  LEFT JOIN LATERAL (
    SELECT sum(a.amount) AS amount FROM dinex_individual_payment_allocations a
      JOIN dinex_individual_payments p ON p.id=a.payment_id AND p.status='posted'
    WHERE a.invoice_id=i.id
  ) paid ON true
  LEFT JOIN LATERAL (
    SELECT sum(n.amount) AS amount FROM dinex_individual_invoice_credit_notes n WHERE n.invoice_id=i.id
  ) credits ON true
  WHERE i.status='issued'
)`;

export async function getUdhaar(pool: Pool, input: { query?: string | null; invoiceOffset?: string | null; transactionOffset?: string | null; customerId?: string | null }) {
  const query = input.query?.trim().slice(0, 100) ?? '';
  const search = query ? searchPattern(query) : null;
  const requestedCustomerId = input.customerId?.trim() || null;
  if (requestedCustomerId && !uuidPattern.test(requestedCustomerId)) throw new Error('Choose a valid mess customer.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const summary = await client.query(`${invoiceBalanceCte}
      SELECT COALESCE(sum(balance) FILTER (WHERE balance>0),0)::float8 AS outstanding,
        count(*) FILTER (WHERE balance>0)::int AS "outstandingInvoices",
        count(DISTINCT customer_id) FILTER (WHERE balance>0)::int AS "customersWithDues",
        COALESCE((CASE WHEN $1::uuid IS NULL THEN (SELECT sum(p.amount) FROM dinex_individual_payments p WHERE p.status='posted')
          ELSE (SELECT sum(a.amount) FROM dinex_individual_payment_allocations a
            JOIN dinex_individual_payments p ON p.id=a.payment_id AND p.status='posted'
            JOIN dinex_individual_order_invoices i ON i.id=a.invoice_id
            JOIN dinex_individual_orders o ON o.id=i.order_id WHERE o.customer_id=$1
              AND NOT EXISTS(SELECT 1 FROM dinex_individual_payment_reversals r WHERE r.payment_id=p.id))
            + (SELECT sum(p.amount-COALESCE(allocated.amount,0)) FROM dinex_individual_payments p
              LEFT JOIN LATERAL(SELECT sum(a.amount) AS amount FROM dinex_individual_payment_allocations a WHERE a.payment_id=p.id) allocated ON true
              WHERE p.customer_id=$1 AND p.status='posted'
                AND NOT EXISTS(SELECT 1 FROM dinex_individual_payment_reversals r WHERE r.payment_id=p.id))
          END),0)::float8 AS "collectionsRecorded"
      FROM invoice_balances
      WHERE ($1::uuid IS NULL OR customer_id=$1)`, [requestedCustomerId]);
    const invoices = await client.query(`${invoiceBalanceCte}
      SELECT invoice_id AS id,'DM-INV-' || lpad(invoice_number::text,6,'0') AS reference,
        order_id AS "orderId",customer_id AS "customerId",customer_name AS customer,phone,
        order_number AS "orderNumber",service_date AS "serviceDate",meal_slot AS "mealSlot",
        total::float8 AS total,paid::float8 AS paid,credited::float8 AS credited,balance::float8 AS balance,
        invoice_date AS "createdAt",actor_name AS "actorName"
      FROM invoice_balances
      WHERE balance>0
        AND ($1::text IS NULL OR customer_name ILIKE $1 OR COALESCE(phone,'') ILIKE $1 OR ('DM-INV-' || lpad(invoice_number::text,6,'0')) ILIKE $1)
        AND ($2::uuid IS NULL OR customer_id=$2)
      ORDER BY invoice_date,invoice_number LIMIT $3 OFFSET $4`, [search, requestedCustomerId, PAGE_SIZE + 1, offset(input.invoiceOffset ?? null)]);
    const transactions = await client.query(`${invoiceBalanceCte}, payment_parts AS (
        SELECT p.id AS payment_id,p.payment_number,p.amount::numeric AS amount,p.method,p.reference,p.note,
          p.created_at,p.posted_by AS actor_id,p.customer_id,c.display_name AS customer_name,p.status
        FROM dinex_individual_payments p JOIN dinex_mess_customers c ON c.id=p.customer_id
        UNION ALL
        SELECT p.id,p.payment_number,sum(a.amount)::numeric,p.method,p.reference,p.note,p.created_at,
          p.posted_by,o.customer_id,c.display_name,p.status
        FROM dinex_individual_payments p
        JOIN dinex_individual_payment_allocations a ON a.payment_id=p.id
        JOIN dinex_individual_order_invoices i ON i.id=a.invoice_id
        JOIN dinex_individual_orders o ON o.id=i.order_id
        JOIN dinex_mess_customers c ON c.id=o.customer_id
        WHERE p.customer_id IS NULL
        GROUP BY p.id,p.payment_number,p.amount,p.method,p.reference,p.note,p.created_at,p.posted_by,p.status,o.customer_id,c.display_name
      ), events AS (
        SELECT 'invoice:' || b.invoice_id::text AS id,b.invoice_id::text AS "sourceId",b.customer_id AS "customerId",b.customer_name AS customer,
          'debit'::text AS direction,'invoice'::text AS kind,b.total::float8 AS amount,
          'DM-INV-' || lpad(b.invoice_number::text,6,'0') AS reference,
          ('Invoice for ' || b.meal_slot || ' order on ' || b.service_date) AS description,
          b.invoice_date AS "createdAt",b.actor_name AS "actorName",false AS reversed,b.invoice_number AS sort_number
        FROM invoice_balances b
        UNION ALL
        SELECT 'payment:' || p.payment_id::text || ':' || p.customer_id::text,p.payment_id::text,p.customer_id,p.customer_name,
          'credit','collection',p.amount::float8,
          COALESCE(NULLIF(p.reference,''),'DM-PAY-' || lpad(p.payment_number::text,6,'0')),
          COALESCE(NULLIF(p.note,''),'Collection received via ' || p.method),p.created_at,u.display_name,(p.status='reversed'),p.payment_number
        FROM payment_parts p LEFT JOIN dinex_users u ON u.id=p.actor_id
        UNION ALL
        SELECT 'reversal:' || r.id,r.id::text,p.customer_id,p.customer_name,'debit','reversal',p.amount::float8,
          'DM-PAY-' || lpad(p.payment_number::text,6,'0') || '-REV','Payment reversal: ' || r.reason,
          r.created_at,u.display_name,true,p.payment_number
        FROM payment_parts p
        JOIN dinex_individual_payment_reversals r ON r.payment_id=p.payment_id
        JOIN dinex_users u ON u.id=r.actor_user_id
        UNION ALL
        SELECT 'credit-note:' || n.id,n.id::text,b.customer_id,b.customer_name,'credit','credit-note',n.amount::float8,
          'DM-CN-' || lpad(n.credit_note_number::text,6,'0'),'Invoice correction: ' || n.reason,
          n.created_at,u.display_name,false,n.credit_note_number
        FROM dinex_individual_invoice_credit_notes n
        JOIN invoice_balances b ON b.invoice_id=n.invoice_id
        JOIN dinex_users u ON u.id=n.actor_user_id
      )
      SELECT id,"sourceId","customerId",customer,direction,kind,amount,reference,description,"createdAt",COALESCE("actorName",'Legacy / actor unavailable') AS "actorName",reversed
      FROM events
      WHERE ($1::uuid IS NULL OR "customerId"=$1)
        AND ($2::text IS NULL OR customer ILIKE $2 OR reference ILIKE $2 OR description ILIKE $2)
      ORDER BY "createdAt" DESC,sort_number DESC,id DESC LIMIT $3 OFFSET $4`, [requestedCustomerId, search, PAGE_SIZE + 1, offset(input.transactionOffset ?? null)]);

    await client.query('COMMIT');
    const invoiceOffset = offset(input.invoiceOffset ?? null);
    const transactionOffset = offset(input.transactionOffset ?? null);
    return {
      summary: summary.rows[0],
      invoices: invoices.rows.slice(0, PAGE_SIZE),
      invoiceHasMore: invoices.rows.length > PAGE_SIZE,
      nextInvoiceOffset: invoiceOffset + PAGE_SIZE,
      transactions: transactions.rows.slice(0, PAGE_SIZE),
      transactionHasMore: transactions.rows.length > PAGE_SIZE,
      nextTransactionOffset: transactionOffset + PAGE_SIZE,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
