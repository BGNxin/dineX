import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { calculateIndividualInvoice, decimalToMinor, fromMinor, normalizeIndividualOrder, normalizePayment, normalizePaymentAllocations, nextOrderStatus, validateReason, type OrderSource } from '../order-domain.ts';
import { lockCashbookAccount } from './cashbook-account';

const PAGE_SIZE = 50;
const orderSelect = `
  SELECT o.id, 'DM-' || lpad(o.order_number::text, 6, '0') AS order_number,o.archived_at,
    o.customer_id, o.customer_name_snapshot AS customer_name, o.customer_phone_snapshot AS phone,
    o.source, o.provider, o.provider_order_id, o.provider_customer_ref,
    o.service_date::text AS service_date, o.meal_slot, o.status,
    o.subtotal::float8 AS subtotal, o.created_at,
    COALESCE((SELECT json_agg(json_build_object('id', l.id, 'dishId', l.dish_id, 'description', l.description,
      'quantity', l.quantity, 'unitRate', l.unit_rate::float8, 'lineTotal', l.line_total::float8) ORDER BY l.created_at, l.id)
      FROM dinex_individual_order_lines l WHERE l.order_id=o.id), '[]'::json) AS lines,
    (SELECT json_build_object('id', i.id, 'number', 'DM-INV-' || lpad(i.invoice_number::text, 6, '0'),
      'status', i.status, 'subtotal', i.subtotal::float8, 'discountAmount', i.discount_amount::float8,
      'taxRate', i.tax_rate::float8, 'taxAmount', i.tax_amount::float8, 'total', i.total::float8,
      'paid', COALESCE((SELECT sum(a.amount) FROM dinex_individual_payment_allocations a
          JOIN dinex_individual_payments p ON p.id=a.payment_id AND NOT EXISTS
            (SELECT 1 FROM dinex_individual_payment_reversals r WHERE r.payment_id=p.id)
          WHERE a.invoice_id=i.id),0),
      'credited', COALESCE((SELECT sum(c.amount) FROM dinex_individual_invoice_credit_notes c WHERE c.invoice_id=i.id),0),
      'balance', i.total
        - COALESCE((SELECT sum(a.amount) FROM dinex_individual_payment_allocations a
          JOIN dinex_individual_payments p ON p.id=a.payment_id AND NOT EXISTS
            (SELECT 1 FROM dinex_individual_payment_reversals r WHERE r.payment_id=p.id)
          WHERE a.invoice_id=i.id),0)
        - COALESCE((SELECT sum(c.amount) FROM dinex_individual_invoice_credit_notes c WHERE c.invoice_id=i.id),0), 'createdAt', i.created_at)
      FROM dinex_individual_order_invoices i WHERE i.order_id=o.id) AS invoice
  FROM dinex_individual_orders o`;

const requestHash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const paise = (value: unknown) => decimalToMinor(value, 'Amount', 100000000000);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function findOrder(client: Pool | PoolClient, id: string) {
  const { rows } = await client.query(`${orderSelect} WHERE o.id=$1`, [id]);
  return rows[0] ?? null;
}

export async function listOrders(pool: Pool, filters: { source?: string | null; status?: string | null; serviceDate?: string | null; mealSlot?: string | null; query?: string | null; activeOnly?: boolean; includeArchived?: boolean; offset?: number }) {
  const values: unknown[] = [];
  const clauses: string[] = [];
  if (!filters.includeArchived) clauses.push('o.archived_at IS NULL');
  if (filters.source && ['staff', 'provider'].includes(filters.source)) { values.push(filters.source); clauses.push(`o.source=$${values.length}`); }
  if (filters.status && ['New', 'Accepted', 'Preparing', 'Ready', 'Dispatched', 'Delivered', 'Rejected', 'Cancelled'].includes(filters.status)) { values.push(filters.status); clauses.push(`o.status=$${values.length}`); }
  if (filters.serviceDate && /^\d{4}-\d{2}-\d{2}$/.test(filters.serviceDate)) { values.push(filters.serviceDate); clauses.push(`o.service_date=$${values.length}`); }
  if (filters.mealSlot && ['tea', 'breakfast', 'lunch', 'eveningTea', 'dinner'].includes(filters.mealSlot)) { values.push(filters.mealSlot); clauses.push(`o.meal_slot=$${values.length}`); }
  if (filters.activeOnly) clauses.push(`o.status NOT IN ('Delivered','Rejected','Cancelled')`);
  const query = filters.query?.trim().slice(0, 100);
  if (query) { values.push(`%${query.replace(/[\\%_]/g, '\\$&')}%`); clauses.push(`(o.customer_name_snapshot ILIKE $${values.length} ESCAPE '\\' OR o.order_number::text ILIKE $${values.length} ESCAPE '\\')`); }
  const offset = Number.isSafeInteger(filters.offset) && (filters.offset ?? 0) > 0 ? Math.min(filters.offset!, 100000) : 0;
  values.push(PAGE_SIZE + 1, offset);
  const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
  const sort = filters.activeOnly ? 'o.service_date ASC,o.meal_slot,o.created_at ASC' : 'o.service_date DESC,o.created_at DESC';
  const { rows } = await pool.query(`${orderSelect}${where} ORDER BY ${sort} LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
  return { orders: rows.slice(0, PAGE_SIZE), hasMore: rows.length > PAGE_SIZE, nextOffset: offset + PAGE_SIZE };
}

export async function listInvoices(pool: Pool, filters: { query?: string | null; customerId?: string | null; offset?: number }) {
  const values: unknown[] = [];
  const query = filters.query?.trim().slice(0, 100);
  const clauses: string[] = [];
  if (query) { values.push(`%${query.replace(/[\\%_]/g, '\\$&')}%`); clauses.push(`(o.customer_name_snapshot ILIKE $${values.length} ESCAPE '\\' OR o.order_number::text ILIKE $${values.length} ESCAPE '\\')`); }
  if (filters.customerId) {
    if (!uuidPattern.test(filters.customerId)) throw new Error('Choose a valid mess customer.');
    values.push(filters.customerId);
    clauses.push(`o.customer_id=$${values.length}::uuid`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const offset = Number.isSafeInteger(filters.offset) && (filters.offset ?? 0) > 0 ? Math.min(filters.offset!, 100000) : 0;
  values.push(PAGE_SIZE + 1, offset);
  const { rows } = await pool.query(`SELECT i.id,i.invoice_number,'DM-INV-' || lpad(i.invoice_number::text,6,'0') AS number,
    i.status,i.total::float8 AS total,o.customer_name_snapshot AS customer,o.service_date::text AS service_date,
    o.source,COALESCE(credits.amount,0)::float8 AS credited,
    COALESCE(payments.amount,0)::float8 AS paid,
    (i.total-COALESCE(credits.amount,0)-COALESCE(payments.amount,0))::float8 AS balance
    FROM dinex_individual_order_invoices i JOIN dinex_individual_orders o ON o.id=i.order_id
    LEFT JOIN LATERAL (SELECT sum(c.amount) AS amount FROM dinex_individual_invoice_credit_notes c WHERE c.invoice_id=i.id) credits ON true
    LEFT JOIN LATERAL (SELECT sum(a.amount) AS amount FROM dinex_individual_payment_allocations a
      JOIN dinex_individual_payments p ON p.id=a.payment_id
      WHERE a.invoice_id=i.id AND NOT EXISTS (SELECT 1 FROM dinex_individual_payment_reversals r WHERE r.payment_id=p.id)) payments ON true
    ${where} ORDER BY i.created_at DESC,i.id LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
  return { invoices: rows.slice(0, PAGE_SIZE), hasMore: rows.length > PAGE_SIZE, nextOffset: offset + PAGE_SIZE };
}

export async function listPayments(pool: Pool, offsetValue = 0) {
  const offset = Number.isSafeInteger(offsetValue) && offsetValue > 0 ? Math.min(offsetValue, 100000) : 0;
  const { rows } = await pool.query(`SELECT p.id,p.payment_number,'DM-PAY-' || lpad(p.payment_number::text,6,'0') AS number,
    p.amount::float8 AS amount,p.method,p.status,p.customer_id AS "customerId",c.display_name AS "customerName",p.reference,p.note,p.created_at,
    CASE WHEN p.status='posted' THEN (p.amount-COALESCE((SELECT sum(a.amount) FROM dinex_individual_payment_allocations a WHERE a.payment_id=p.id),0))::float8 ELSE 0::float8 END AS "unallocatedAmount",
    r.reason AS reversal_reason,
    COALESCE((SELECT json_agg(json_build_object('invoiceId',by_invoice.invoice_id,'invoiceNumber','DM-INV-' || lpad(by_invoice.invoice_number::text,6,'0'),'amount',by_invoice.amount::float8) ORDER BY by_invoice.invoice_number)
      FROM (SELECT a.invoice_id,i.invoice_number,sum(a.amount) AS amount FROM dinex_individual_payment_allocations a
        JOIN dinex_individual_order_invoices i ON i.id=a.invoice_id WHERE a.payment_id=p.id GROUP BY a.invoice_id,i.invoice_number) by_invoice),'[]') AS allocations
    FROM dinex_individual_payments p
    LEFT JOIN dinex_individual_payment_reversals r ON r.payment_id=p.id
    LEFT JOIN dinex_mess_customers c ON c.id=p.customer_id
    GROUP BY p.id,r.reason,c.display_name ORDER BY p.created_at DESC,p.id LIMIT $1 OFFSET $2`, [PAGE_SIZE + 1, offset]);
  return { payments: rows.slice(0, PAGE_SIZE), hasMorePayments: rows.length > PAGE_SIZE, nextPaymentsOffset: offset + PAGE_SIZE };
}

export async function createOrder(pool: Pool, input: unknown, source: OrderSource, actorId?: string, configuredProvider?: string) {
  const order = normalizeIndividualOrder(input, source, configuredProvider);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (source === 'provider') {
      const prior = await client.query(`SELECT id FROM dinex_individual_orders WHERE provider=$1 AND provider_order_id=$2 FOR UPDATE`, [order.provider, order.providerOrderId]);
      if (prior.rows[0]) {
        const saved = await findOrder(client, prior.rows[0].id);
        await client.query('COMMIT');
        return { order: saved, duplicate: true };
      }
    }

    let customerId: string | null;
    let customerName: string;
    let phone: string | null;
    if (source === 'staff') {
      const customer = await client.query('SELECT id,display_name,phone FROM dinex_mess_customers WHERE id=$1', [order.customerId]);
      if (!customer.rows[0]) throw new Error('The selected mess customer was not found.');
      customerId = customer.rows[0].id;
      customerName = customer.rows[0].display_name;
      phone = customer.rows[0].phone;
    } else {
      const customer = await client.query(`INSERT INTO dinex_mess_customers(display_name,phone,provider,provider_customer_ref)
        VALUES($1,$2,$3,$4) ON CONFLICT(provider,provider_customer_ref) DO UPDATE
        SET display_name=EXCLUDED.display_name,phone=COALESCE(EXCLUDED.phone,dinex_mess_customers.phone),updated_at=now()
        RETURNING id,display_name,phone`, [order.customerName, order.phone, order.provider, order.providerCustomerRef]);
      customerId = customer.rows[0].id;
      customerName = customer.rows[0].display_name;
      phone = customer.rows[0].phone;
    }
    const inserted = await client.query(`INSERT INTO dinex_individual_orders
      (customer_id,customer_name_snapshot,customer_phone_snapshot,source,provider,provider_order_id,provider_customer_ref,service_date,meal_slot,status,subtotal,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, [customerId, customerName, phone, source,
      order.provider, order.providerOrderId, order.providerCustomerRef, order.serviceDate, order.mealSlot,
      source === 'staff' ? 'Accepted' : 'New', order.subtotal, actorId ?? null]);
    for (const line of order.lines) {
      await client.query(`INSERT INTO dinex_individual_order_lines(order_id,dish_id,description,quantity,unit_rate,line_total)
        VALUES($1,$2,$3,$4,$5,$6)`, [inserted.rows[0].id, line.dishId, line.description, line.quantity, line.unitRate, line.lineTotal]);
    }
    await client.query(`INSERT INTO dinex_individual_order_status_history(order_id,from_status,to_status,actor_user_id,source,event_type)
      VALUES($1,NULL,$2,$3,$4,'created')`, [inserted.rows[0].id, source === 'staff' ? 'Accepted' : 'New', actorId ?? null, source]);
    const saved = await findOrder(client, inserted.rows[0].id);
    await client.query('COMMIT');
    return { order: saved, duplicate: false };
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string })?.code === '23505' && source === 'provider') {
      const existing = await pool.query(`SELECT id FROM dinex_individual_orders WHERE provider=$1 AND provider_order_id=$2`, [order.provider, order.providerOrderId]);
      if (existing.rows[0]) return { order: await findOrder(pool, existing.rows[0].id), duplicate: true };
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function changeOrderStatus(pool: Pool, id: string, requestedStatus: unknown, actorId: string, reasonValue?: unknown) {
  const status = requestedStatus;
  const reason = status === 'Cancelled' ? validateReason(reasonValue) : typeof reasonValue === 'string' ? reasonValue.trim().slice(0, 500) : null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT status,source,archived_at FROM dinex_individual_orders WHERE id=$1 FOR UPDATE', [id]);
    if (!rows[0]) { await client.query('ROLLBACK'); return null; }
    if (rows[0].archived_at) throw new Error('Archived orders must be restored before changing their status.');
    const nextStatus = nextOrderStatus(rows[0].status, status);
    if (nextStatus === 'Cancelled') {
      const invoice = await client.query(`SELECT i.total::float8 AS total,
        COALESCE((SELECT sum(a.amount) FROM dinex_individual_payment_allocations a JOIN dinex_individual_payments p ON p.id=a.payment_id
          WHERE a.invoice_id=i.id AND NOT EXISTS(SELECT 1 FROM dinex_individual_payment_reversals r WHERE r.payment_id=p.id)),0)::float8 AS paid,
        COALESCE((SELECT sum(c.amount) FROM dinex_individual_invoice_credit_notes c WHERE c.invoice_id=i.id),0)::float8 AS credited
        FROM dinex_individual_order_invoices i WHERE i.order_id=$1`, [id]);
      if (invoice.rows[0] && (paise(invoice.rows[0].paid) > 0 || paise(invoice.rows[0].credited) !== paise(invoice.rows[0].total))) throw new Error('Reverse receipts and fully credit the invoice before cancelling the order.');
    }
    await client.query('UPDATE dinex_individual_orders SET status=$2,updated_at=now() WHERE id=$1', [id, nextStatus]);
    await client.query(`INSERT INTO dinex_individual_order_status_history(order_id,from_status,to_status,actor_user_id,source,event_type,reason)
      VALUES($1,$2,$3,$4,'staff',$5,$6)`, [id, rows[0].status, nextStatus, actorId, nextStatus === 'Cancelled' ? 'cancelled' : 'status', reason]);
    const saved = await findOrder(client, id);
    await client.query('COMMIT');
    return saved;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function correctOrder(pool: Pool, id: string, input: unknown, actorId: string) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Order correction details are required.');
  const body = input as Record<string, unknown>;
  const reason = validateReason(body.reason);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(`SELECT o.*,c.display_name,c.phone FROM dinex_individual_orders o
      JOIN dinex_mess_customers c ON c.id=o.customer_id WHERE o.id=$1 FOR UPDATE OF o`, [id]);
    const existing = rows[0];
    if (!existing) { await client.query('ROLLBACK'); return null; }
    if (existing.archived_at) throw new Error('Archived orders must be restored before correction.');
    if (!['New', 'Accepted'].includes(existing.status)) throw new Error('Orders may only be corrected before preparation starts.');
    const invoice = await client.query('SELECT 1 FROM dinex_individual_order_invoices WHERE order_id=$1', [id]);
    if (invoice.rowCount) throw new Error('An invoiced order cannot be edited; issue a credit note for financial corrections.');
    const normalized = normalizeIndividualOrder({ ...body, customerId: body.customerId ?? existing.customer_id }, 'staff');
    const customerResult = await client.query('SELECT id,display_name,phone FROM dinex_mess_customers WHERE id=$1', [normalized.customerId]);
    if (!customerResult.rows[0]) throw new Error('The selected mess customer was not found.');
    const oldLines = await client.query(`SELECT dish_id,description,quantity,unit_rate::float8 AS unit_rate,line_total::float8 AS line_total
      FROM dinex_individual_order_lines WHERE order_id=$1 ORDER BY created_at,id`, [id]);
    const changes = { before: { customerId: existing.customer_id, serviceDate: existing.service_date, mealSlot: existing.meal_slot, lines: oldLines.rows }, after: { customerId: normalized.customerId, serviceDate: normalized.serviceDate, mealSlot: normalized.mealSlot, lines: normalized.lines } };
    await client.query(`UPDATE dinex_individual_orders SET customer_id=$2,customer_name_snapshot=$3,customer_phone_snapshot=$4,
      service_date=$5,meal_slot=$6,subtotal=$7,updated_at=now() WHERE id=$1`, [id, customerResult.rows[0].id, customerResult.rows[0].display_name, customerResult.rows[0].phone, normalized.serviceDate, normalized.mealSlot, normalized.subtotal]);
    await client.query('DELETE FROM dinex_individual_order_lines WHERE order_id=$1', [id]);
    for (const line of normalized.lines) await client.query(`INSERT INTO dinex_individual_order_lines(order_id,dish_id,description,quantity,unit_rate,line_total) VALUES($1,$2,$3,$4,$5,$6)`, [id, line.dishId, line.description, line.quantity, line.unitRate, line.lineTotal]);
    await client.query(`INSERT INTO dinex_individual_order_status_history(order_id,from_status,to_status,actor_user_id,source,event_type,reason,changes)
      VALUES($1,$2,$2,$3,'staff','corrected',$4,$5::jsonb)`, [id, existing.status, actorId, reason, JSON.stringify(changes)]);
    const saved = await findOrder(client, id);
    await client.query('COMMIT');
    return saved;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function createInvoice(pool: Pool, id: string, input: unknown, actorId: string) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(`SELECT o.subtotal::float8 AS subtotal,o.status,o.archived_at,i.id AS invoice_id
      FROM dinex_individual_orders o LEFT JOIN dinex_individual_order_invoices i ON i.order_id=o.id WHERE o.id=$1 FOR UPDATE OF o`, [id]);
    if (!rows[0]) { await client.query('ROLLBACK'); return { missing: true as const }; }
    if (rows[0].invoice_id) {
      const existing = await findOrder(client, id);
      await client.query('COMMIT');
      return { invoice: existing.invoice, duplicate: true as const };
    }
    if (rows[0].archived_at) throw new Error('Archived orders cannot be invoiced. Restore the order first.');
    if (['New', 'Cancelled', 'Rejected'].includes(rows[0].status)) throw new Error('Accept the order before issuing an invoice; cancelled or rejected orders cannot be invoiced.');
    const lineCheck = await client.query(`SELECT count(*)::int AS count,COALESCE(sum(line_total),0)::float8 AS subtotal FROM dinex_individual_order_lines WHERE order_id=$1`, [id]);
    if (lineCheck.rows[0].count < 1 || paise(lineCheck.rows[0].subtotal) !== paise(rows[0].subtotal)) throw new Error('The order lines are incomplete or do not match the order total.');
    const invoice = calculateIndividualInvoice(rows[0].subtotal, input);
    await client.query(`INSERT INTO dinex_individual_order_invoices
      (order_id,subtotal,discount_amount,tax_rate,tax_amount,total,amount_paid,payment_method,created_by,status)
      VALUES($1,$2,$3,$4,$5,$6,0,'credit',$7,'issued')`, [id, invoice.subtotal, invoice.discountAmount, invoice.taxRate, invoice.taxAmount, invoice.total, actorId]);
    const order = await findOrder(client, id);
    await client.query('COMMIT');
    return { invoice: order.invoice, duplicate: false as const };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function archiveOrder(pool: Pool, id: string, reasonValue: unknown, actorId: string, restore = false) {
  const reason = validateReason(reasonValue);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT status,source,archived_at FROM dinex_individual_orders WHERE id=$1 FOR UPDATE', [id]);
    const order = rows[0];
    if (!order) { await client.query('ROLLBACK'); return null; }
    if (restore ? !order.archived_at : !!order.archived_at) throw new Error(restore ? 'Order is not archived.' : 'Order is already archived.');
    if (!restore && !['New', 'Accepted'].includes(order.status)) throw new Error('Only unprepared orders can be archived; cancel orders that have entered fulfillment.');
    if (!restore) {
      const invoice = await client.query('SELECT 1 FROM dinex_individual_order_invoices WHERE order_id=$1', [id]);
      if (invoice.rowCount) throw new Error('An invoiced order cannot be archived; reverse receipts and issue a credit note before cancellation.');
    }
    await client.query('UPDATE dinex_individual_orders SET archived_at=CASE WHEN $2 THEN NULL ELSE now() END,updated_at=now() WHERE id=$1', [id, restore]);
    await client.query(`INSERT INTO dinex_individual_order_status_history(order_id,from_status,to_status,actor_user_id,source,event_type,reason)
      VALUES($1,$2,$2,$3,'staff',$4,$5)`, [id, order.status, actorId, restore ? 'restored' : 'archived', reason]);
    const saved = await findOrder(client, id);
    await client.query('COMMIT');
    return saved;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

async function findPayment(client: Pool | PoolClient, id: string) {
  const { rows } = await client.query(`SELECT p.id,p.payment_number,p.amount::float8 AS amount,p.method,p.source,p.status,p.customer_id AS "customerId",c.display_name AS "customerName",p.reference,p.note,p.created_at,
    COALESCE((SELECT json_agg(json_build_object('invoiceId',by_invoice.invoice_id,'amount',by_invoice.amount::float8) ORDER BY by_invoice.invoice_id)
      FROM (SELECT a.invoice_id,sum(a.amount) AS amount FROM dinex_individual_payment_allocations a WHERE a.payment_id=p.id GROUP BY a.invoice_id) by_invoice),'[]') AS allocations,
    CASE WHEN p.status='posted' THEN (p.amount-COALESCE((SELECT sum(a.amount) FROM dinex_individual_payment_allocations a WHERE a.payment_id=p.id),0))::float8 ELSE 0::float8 END AS "unallocatedAmount",
    EXISTS(SELECT 1 FROM dinex_individual_payment_reversals r WHERE r.payment_id=p.id) AS reversed
    FROM dinex_individual_payments p LEFT JOIN dinex_mess_customers c ON c.id=p.customer_id WHERE p.id=$1`, [id]);
  return rows[0] ?? null;
}

export async function postPayment(pool: Pool, input: unknown, actorId: string) {
  const payment = normalizePayment(input);
  const body = input as Record<string, unknown>;
  const requestedCustomerId = body.customerId === undefined || body.customerId === null || body.customerId === '' ? null : body.customerId;
  if (requestedCustomerId !== null && (typeof requestedCustomerId !== 'string' || !uuidPattern.test(requestedCustomerId))) throw new Error('Choose a valid mess customer for this payment.');
  const accountId = body.accountId;
  if (typeof accountId !== 'string' || !uuidPattern.test(accountId)) throw new Error('Choose an active cashbook account for this payment.');
  if (payment.unallocatedPaise > 0 && !requestedCustomerId) throw new Error('Choose the customer receiving the unallocated advance.');
  const reference = typeof body.reference === 'string' ? body.reference.trim().slice(0, 160) || null : null;
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) || null : null;
  if ((body.reference !== undefined && typeof body.reference !== 'string') || (body.note !== undefined && typeof body.note !== 'string')) throw new Error('Payment reference and note must be text.');
  const hash = requestHash({ customerId: requestedCustomerId, accountId, amount: payment.amount, method: payment.method, reference, note, allocations: payment.allocations.map(({ invoiceId, amount }) => ({ invoiceId, amount })).sort((a, b) => a.invoiceId.localeCompare(b.invoiceId)) });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const duplicate = await client.query('SELECT id,request_hash FROM dinex_individual_payments WHERE idempotency_key=$1 FOR UPDATE', [payment.idempotencyKey]);
    if (duplicate.rows[0]) {
      if (duplicate.rows[0].request_hash !== hash) throw new Error('IDEMPOTENCY_CONFLICT');
      const saved = await findPayment(client, duplicate.rows[0].id);
      await client.query('COMMIT');
      return { payment: saved, duplicate: true };
    }
    await lockCashbookAccount(client, accountId, payment.method);
    let customerId: string | null;
    const invoiceIds = payment.allocations.map((allocation) => allocation.invoiceId).sort();
    if (invoiceIds.length) {
      const locked = await client.query(`SELECT id FROM dinex_individual_order_invoices WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [invoiceIds]);
      if (locked.rowCount !== invoiceIds.length) throw new Error('One or more invoices were not found.');
    }
    const balances = invoiceIds.length ? await client.query(`SELECT i.id,i.status,i.total::float8 AS total,o.customer_id AS "customerId",
      COALESCE((SELECT sum(a.amount) FROM dinex_individual_payment_allocations a JOIN dinex_individual_payments p ON p.id=a.payment_id
        WHERE a.invoice_id=i.id AND NOT EXISTS(SELECT 1 FROM dinex_individual_payment_reversals r WHERE r.payment_id=p.id)),0)::float8 AS paid,
      COALESCE((SELECT sum(c.amount) FROM dinex_individual_invoice_credit_notes c WHERE c.invoice_id=i.id),0)::float8 AS credited
      FROM dinex_individual_order_invoices i JOIN dinex_individual_orders o ON o.id=i.order_id WHERE i.id=ANY($1::uuid[])`, [invoiceIds]) : { rows: [] };
    const balanceById = new Map(balances.rows.map((row) => [row.id, row]));
    const invoiceCustomers = new Set<string>();
    for (const allocation of payment.allocations) {
      const invoice = balanceById.get(allocation.invoiceId);
      if (!invoice || invoice.status !== 'issued') throw new Error('Payments may only be allocated to issued invoices.');
      invoiceCustomers.add(invoice.customerId);
      const duePaise = paise(invoice.total) - paise(invoice.paid) - paise(invoice.credited);
      if (allocation.amountPaise > duePaise) throw new Error('An allocation exceeds the invoice outstanding balance.');
    }
    if (requestedCustomerId && [...invoiceCustomers].some((id) => id !== requestedCustomerId)) throw new Error('The selected advance customer must match every invoice allocation.');
    customerId = requestedCustomerId ?? (invoiceCustomers.size === 1 ? invoiceCustomers.values().next().value ?? null : null);
    if (payment.unallocatedPaise > 0 && !customerId) throw new Error('Choose the customer receiving the unallocated advance.');
    if (customerId) {
      const customer = await client.query('SELECT id FROM dinex_mess_customers WHERE id=$1 FOR SHARE', [customerId]);
      if (!customer.rows[0]) throw new Error('Mess customer was not found.');
    }
    const inserted = await client.query(`INSERT INTO dinex_individual_payments(amount,method,customer_id,account_id,reference,note,idempotency_key,request_hash,posted_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [payment.amount, payment.method, customerId, accountId, reference, note, payment.idempotencyKey, hash, actorId]);
    if (payment.allocations.length) {
      const initialHash = requestHash({ paymentId: inserted.rows[0].id, allocations: payment.allocations.map(({ invoiceId, amount }) => ({ invoiceId, amount })).sort((a, b) => a.invoiceId.localeCompare(b.invoiceId)) });
      const batch = await client.query(`INSERT INTO dinex_individual_payment_allocation_batches(payment_id,idempotency_key,request_hash,actor_user_id)
        VALUES($1,$2,$3,$4) RETURNING id`, [inserted.rows[0].id, `initial-${inserted.rows[0].id}`, initialHash, actorId]);
      for (const allocation of payment.allocations) await client.query(`INSERT INTO dinex_individual_payment_allocations(payment_id,invoice_id,allocation_batch_id,amount) VALUES($1,$2,$3,$4)`, [inserted.rows[0].id, allocation.invoiceId, batch.rows[0].id, allocation.amount]);
    }
    const saved = await findPayment(client, inserted.rows[0].id);
    await client.query('COMMIT');
    return { payment: saved, duplicate: false };
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string })?.code === '23505') {
      const prior = await pool.query('SELECT id,request_hash FROM dinex_individual_payments WHERE idempotency_key=$1', [payment.idempotencyKey]);
      if (prior.rows[0]) {
        if (prior.rows[0].request_hash !== hash) throw new Error('IDEMPOTENCY_CONFLICT');
        return { payment: await findPayment(pool, prior.rows[0].id), duplicate: true };
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function allocatePayment(pool: Pool, paymentId: string, input: unknown, actorId: string) {
  const allocationRequest = normalizePaymentAllocations(input);
  const allocations = allocationRequest.allocations;
  const hash = requestHash({ paymentId, allocations: allocations.map(({ invoiceId, amount }) => ({ invoiceId, amount })).sort((a, b) => a.invoiceId.localeCompare(b.invoiceId)) });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const prior = await client.query('SELECT id,payment_id,request_hash FROM dinex_individual_payment_allocation_batches WHERE idempotency_key=$1 FOR UPDATE', [allocationRequest.idempotencyKey]);
    if (prior.rows[0]) {
      if (prior.rows[0].payment_id !== paymentId || prior.rows[0].request_hash !== hash) throw new Error('IDEMPOTENCY_CONFLICT');
      const saved = await findPayment(client, paymentId);
      await client.query('COMMIT');
      return { payment: saved, duplicate: true };
    }
    const paymentResult = await client.query(`SELECT id,amount::float8 AS amount,status,customer_id AS "customerId"
      FROM dinex_individual_payments WHERE id=$1 FOR UPDATE`, [paymentId]);
    const payment = paymentResult.rows[0];
    if (!payment) { await client.query('ROLLBACK'); return null; }
    const reversed = await client.query('SELECT 1 FROM dinex_individual_payment_reversals WHERE payment_id=$1', [paymentId]);
    if (payment.status !== 'posted' || reversed.rowCount) throw new Error('Only posted payments may receive additional invoice allocations.');
    const existingCustomers = await client.query(`SELECT DISTINCT o.customer_id AS id FROM dinex_individual_payment_allocations a
      JOIN dinex_individual_order_invoices i ON i.id=a.invoice_id JOIN dinex_individual_orders o ON o.id=i.order_id WHERE a.payment_id=$1`, [paymentId]);
    if (existingCustomers.rows.length > 1) throw new Error('A payment already allocated across multiple customer accounts cannot receive additional allocations.');
    const invoiceIds = allocations.map((item) => item.invoiceId).sort();
    const lockedInvoices = await client.query('SELECT id FROM dinex_individual_order_invoices WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [invoiceIds]);
    if (lockedInvoices.rowCount !== invoiceIds.length) throw new Error('One or more invoices were not found.');
    const currentAllocated = await client.query(`SELECT COALESCE(sum(amount),0)::float8 AS amount FROM dinex_individual_payment_allocations WHERE payment_id=$1`, [paymentId]);
    const unallocatedPaise = paise(payment.amount) - paise(currentAllocated.rows[0].amount);
    if (allocationRequest.totalPaise > unallocatedPaise) throw new Error('The allocation exceeds this payment’s unallocated balance.');
    const balances = await client.query(`SELECT i.id,i.status,i.total::float8 AS total,o.customer_id AS "customerId",
      COALESCE((SELECT sum(a.amount) FROM dinex_individual_payment_allocations a JOIN dinex_individual_payments p ON p.id=a.payment_id
        WHERE a.invoice_id=i.id AND NOT EXISTS(SELECT 1 FROM dinex_individual_payment_reversals r WHERE r.payment_id=p.id)),0)::float8 AS paid,
      COALESCE((SELECT sum(c.amount) FROM dinex_individual_invoice_credit_notes c WHERE c.invoice_id=i.id),0)::float8 AS credited
      FROM dinex_individual_order_invoices i JOIN dinex_individual_orders o ON o.id=i.order_id WHERE i.id=ANY($1::uuid[])`, [invoiceIds]);
    const balanceById = new Map(balances.rows.map((row) => [row.id, row]));
    let customerId: string | null = payment.customerId ?? existingCustomers.rows[0]?.id ?? null;
    for (const allocation of allocations) {
      const invoice = balanceById.get(allocation.invoiceId);
      if (!invoice || invoice.status !== 'issued') throw new Error('Payments may only be allocated to issued invoices.');
      if (customerId && customerId !== invoice.customerId) throw new Error('A customer payment can only be allocated to that customer’s invoices.');
      customerId = invoice.customerId;
      const duePaise = paise(invoice.total) - paise(invoice.paid) - paise(invoice.credited);
      if (allocation.amountPaise > duePaise) throw new Error('An allocation exceeds the invoice outstanding balance.');
    }
    if (!customerId) throw new Error('The payment has no customer account for invoice allocation.');
    const normalizedRequestHash = hash;
    const batch = await client.query(`INSERT INTO dinex_individual_payment_allocation_batches(payment_id,idempotency_key,request_hash,actor_user_id)
      VALUES($1,$2,$3,$4) RETURNING id`, [paymentId, allocationRequest.idempotencyKey, normalizedRequestHash, actorId]);
    for (const allocation of allocations) await client.query(`INSERT INTO dinex_individual_payment_allocations(payment_id,invoice_id,allocation_batch_id,amount) VALUES($1,$2,$3,$4)`, [paymentId, allocation.invoiceId, batch.rows[0].id, allocation.amount]);
    if (!payment.customerId) await client.query('UPDATE dinex_individual_payments SET customer_id=$2 WHERE id=$1', [paymentId, customerId]);
    const saved = await findPayment(client, paymentId);
    await client.query('COMMIT');
    return { payment: saved, duplicate: false };
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string })?.code === '23505') {
      const prior = await pool.query('SELECT payment_id,request_hash FROM dinex_individual_payment_allocation_batches WHERE idempotency_key=$1', [allocationRequest.idempotencyKey]);
      if (prior.rows[0]) {
        if (prior.rows[0].payment_id !== paymentId || prior.rows[0].request_hash !== hash) throw new Error('IDEMPOTENCY_CONFLICT');
        return { payment: await findPayment(pool, paymentId), duplicate: true };
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function reversePayment(pool: Pool, id: string, reasonValue: unknown, actorId: string) {
  const reason = validateReason(reasonValue);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const payment = await client.query('SELECT id,status FROM dinex_individual_payments WHERE id=$1 FOR UPDATE', [id]);
    if (!payment.rows[0]) { await client.query('ROLLBACK'); return null; }
    const existing = await client.query('SELECT id FROM dinex_individual_payment_reversals WHERE payment_id=$1', [id]);
    if (existing.rows[0]) {
      const saved = await findPayment(client, id);
      await client.query('COMMIT');
      return { payment: saved, duplicate: true };
    }
    if (payment.rows[0].status !== 'posted') throw new Error('Payment state is inconsistent; an owner must review it.');
    await client.query(`SELECT i.id FROM dinex_individual_order_invoices i
      JOIN dinex_individual_payment_allocations a ON a.invoice_id=i.id WHERE a.payment_id=$1 ORDER BY i.id FOR UPDATE OF i`, [id]);
    await client.query(`INSERT INTO dinex_individual_payment_reversals(payment_id,actor_user_id,reason) VALUES($1,$2,$3)`, [id, actorId, reason]);
    await client.query(`UPDATE dinex_individual_payments SET status='reversed' WHERE id=$1`, [id]);
    const saved = await findPayment(client, id);
    await client.query('COMMIT');
    return { payment: saved, duplicate: false };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function createCreditNote(pool: Pool, invoiceId: string, input: unknown, actorId: string) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Credit note details are required.');
  const body = input as Record<string, unknown>;
  const amount = fromMinor(decimalToMinor(body.amount, 'Credit note amount', 100000000000));
  if (amount <= 0) throw new Error('Credit note amount must be greater than zero.');
  const reason = validateReason(body.reason);
  const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) throw new Error('A valid idempotency key is required.');
  const hash = requestHash({ invoiceId, amount, reason });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const prior = await client.query('SELECT id,invoice_id,amount::float8 AS amount,request_hash FROM dinex_individual_invoice_credit_notes WHERE idempotency_key=$1 FOR UPDATE', [idempotencyKey]);
    if (prior.rows[0]) {
      if (prior.rows[0].request_hash !== hash || prior.rows[0].invoice_id !== invoiceId) throw new Error('IDEMPOTENCY_CONFLICT');
      await client.query('COMMIT');
      return { creditNote: prior.rows[0], duplicate: true };
    }
    const locked = await client.query(`SELECT id,total::float8 AS total,status FROM dinex_individual_order_invoices WHERE id=$1 FOR UPDATE`, [invoiceId]);
    if (!locked.rows[0]) { await client.query('ROLLBACK'); return null; }
    if (locked.rows[0].status !== 'issued') throw new Error('Credit notes can only be applied to issued invoices.');
    const balance = await client.query(`SELECT
      COALESCE((SELECT sum(a.amount) FROM dinex_individual_payment_allocations a JOIN dinex_individual_payments p ON p.id=a.payment_id
        WHERE a.invoice_id=$1 AND NOT EXISTS(SELECT 1 FROM dinex_individual_payment_reversals r WHERE r.payment_id=p.id)),0)::float8 AS paid,
      COALESCE((SELECT sum(c.amount) FROM dinex_individual_invoice_credit_notes c WHERE c.invoice_id=$1),0)::float8 AS credited`, [invoiceId]);
    const due = paise(locked.rows[0].total) - paise(balance.rows[0].paid) - paise(balance.rows[0].credited);
    if (paise(amount) > due) throw new Error('Credit note cannot exceed the invoice outstanding balance. Reverse payments first if money must be refunded.');
    const created = await client.query(`INSERT INTO dinex_individual_invoice_credit_notes(invoice_id,amount,idempotency_key,request_hash,actor_user_id,reason)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING id,credit_note_number,invoice_id,amount::float8 AS amount,reason,created_at`, [invoiceId, amount, idempotencyKey, hash, actorId, reason]);
    await client.query('COMMIT');
    return { creditNote: created.rows[0], duplicate: false };
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string })?.code === '23505') {
      const prior = await pool.query('SELECT id,invoice_id,amount::float8 AS amount,request_hash FROM dinex_individual_invoice_credit_notes WHERE idempotency_key=$1', [idempotencyKey]);
      if (prior.rows[0]) {
        if (prior.rows[0].request_hash !== hash || prior.rows[0].invoice_id !== invoiceId) throw new Error('IDEMPOTENCY_CONFLICT');
        return { creditNote: prior.rows[0], duplicate: true };
      }
    }
    throw error;
  } finally {
    client.release();
  }
}
