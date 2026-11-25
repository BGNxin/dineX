'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, Empty, Field, SectionTitle } from '@/components/ui';
import { LoadingState } from '@/components/loading-state';

type Hospital = { id: string; name: string };
type Line = { id: string; description: string; requestedQuantity: number; confirmedQuantity: number | null; fulfilledQuantity: number | null };
type Order = { id: string; hospitalId: string; hospitalName: string; serviceDate: string; mealSlot: string; status: string; lines: Line[] };
type Invoice = { id: string; invoiceNumber: number; hospitalName: string; periodStart: string; periodEnd: string; total: number; paid: number; balance: number; lines: { quantity: number; unitRate: number; description: string }[] };
type Payment = { id: string; paymentNumber: number; amount: number; method: string; reversed: boolean };
type CashbookAccount = { id: string; name: string; accountType: 'cash' | 'bank'; active: boolean };
async function read(response: Response) { const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(body.error || 'Request failed.'); return body; }

export function HospitalBilling() {
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [cashbookAccounts, setCashbookAccounts] = useState<CashbookAccount[]>([]);
  const [hospital, setHospital] = useState('');
  const [lines, setLines] = useState<Record<string, { quantity: string; rate: string; orderId: string }>>({});
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [tax, setTax] = useState('');
  const [payInvoice, setPayInvoice] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [method, setMethod] = useState('bank');
  const [paymentAccountId, setPaymentAccountId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [hospitalOffset, setHospitalOffset] = useState(0);
  const [hospitalMore, setHospitalMore] = useState(false);
  const [orderOffset, setOrderOffset] = useState(0);
  const [orderMore, setOrderMore] = useState(false);
  const [invoiceOffset, setInvoiceOffset] = useState(0);
  const [invoiceMore, setInvoiceMore] = useState(false);
  const [paymentOffset, setPaymentOffset] = useState(0);
  const [paymentMore, setPaymentMore] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [hospitalData, orderData, financeData, accountData] = await Promise.all([
        read(await fetch('/api/hospitals?offset=0', { cache: 'no-store' })),
        read(await fetch('/api/hospital-orders?status=eligible&offset=0', { cache: 'no-store' })),
        read(await fetch('/api/hospital-invoices?offset=0&paymentsOffset=0', { cache: 'no-store' })),
        read(await fetch('/api/cashbook/accounts', { cache: 'no-store' })),
      ]);
      setHospitals(hospitalData.hospitals); setHospitalMore(hospitalData.hasMore); setHospitalOffset(hospitalData.nextOffset);
      setOrders(orderData.orders); setOrderMore(orderData.hasMore); setOrderOffset(orderData.nextOffset);
      setInvoices(financeData.invoices); setPayments(financeData.payments);
      setCashbookAccounts(accountData.accounts.filter((account: CashbookAccount) => account.active));
      setPaymentAccountId((current) => accountData.accounts.some((account: CashbookAccount) => account.id === current && account.active) ? current : accountData.accounts.find((account: CashbookAccount) => account.active)?.id || '');
      setInvoiceMore(financeData.hasMoreInvoices); setInvoiceOffset(financeData.nextInvoicesOffset);
      setPaymentMore(financeData.hasMorePayments); setPaymentOffset(financeData.nextPaymentsOffset);
      setHospital((current) => current || hospitalData.hospitals[0]?.id || '');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load hospital billing records.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const loadMoreHospitals = async () => {
    try {
      const data = await read(await fetch(`/api/hospitals?offset=${hospitalOffset}`, { cache: 'no-store' }));
      setHospitals((current) => [...current, ...data.hospitals]); setHospitalMore(data.hasMore); setHospitalOffset(data.nextOffset);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load more hospitals.'); }
  };
  const loadMoreOrders = async () => {
    try {
      const data = await read(await fetch(`/api/hospital-orders?status=eligible&offset=${orderOffset}`, { cache: 'no-store' }));
      setOrders((current) => [...current, ...data.orders]); setOrderMore(data.hasMore); setOrderOffset(data.nextOffset);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load more eligible orders.'); }
  };
  const loadMoreFinance = async () => {
    try {
      const data = await read(await fetch(`/api/hospital-invoices?offset=${invoiceOffset}&paymentsOffset=${paymentOffset}`, { cache: 'no-store' }));
      setInvoices((current) => [...current, ...data.invoices]); setPayments((current) => [...current, ...data.payments]);
      setInvoiceMore(data.hasMoreInvoices); setInvoiceOffset(data.nextInvoicesOffset);
      setPaymentMore(data.hasMorePayments); setPaymentOffset(data.nextPaymentsOffset);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load more invoices and payments.'); }
  };

  const eligible = orders.filter((order) => order.hospitalId === hospital);
  const makeInvoice = async () => {
    setBusy(true); setError('');
    try {
      const invoiceLines = eligible.flatMap((order) => order.lines.filter((line) => lines[line.id]?.quantity && lines[line.id]?.rate !== '')
        .map((line) => ({ orderId: order.id, orderLineId: line.id, quantity: Number(lines[line.id].quantity), unitRate: Number(lines[line.id].rate) })));
      if (!invoiceLines.length) throw new Error('Enter a billed quantity and rate for at least one confirmed or fulfilled order line.');
      if (!periodStart || !periodEnd || tax === '') throw new Error('Enter the billing period and an explicit tax rate (enter 0 when not applicable).');
      await read(await fetch('/api/hospital-invoices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hospitalId: hospital, periodStart, periodEnd, taxRate: Number(tax), idempotencyKey: crypto.randomUUID(), lines: invoiceLines }) }));
      setLines({}); await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not issue invoice.'); }
    finally { setBusy(false); }
  };
  const postPayment = async () => {
    setBusy(true); setError('');
    try {
      if (!payInvoice || !payAmount) throw new Error('Choose an invoice and enter the payment amount.');
      if (!paymentAccountId) throw new Error('Create or select an active cashbook account first.');
      await read(await fetch('/api/hospital-payments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountId: paymentAccountId, amount: Number(payAmount), method, idempotencyKey: crypto.randomUUID(), allocations: [{ invoiceId: payInvoice, amount: Number(payAmount) }] }) }));
      setPayAmount(''); await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not record payment.'); }
    finally { setBusy(false); }
  };
  const reverse = async (payment: Payment) => {
    const reason = window.prompt('Reason for reversing this payment (at least 5 characters):');
    if (!reason) return;
    try {
      await read(await fetch(`/api/hospital-payments/${payment.id}/reversal`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) }));
      await refresh();
    } catch (reasonError) { setError(reasonError instanceof Error ? reasonError.message : 'Could not reverse payment.'); }
  };

  return <section className="stack">
    {error && <p className="error-note" role="alert">{error} <button className="btn secondary" onClick={() => void refresh()}>Retry</button></p>}
    {loading ? <LoadingState label="Loading confirmed hospital orders and invoice balances…" variant="rows" count={4}/> : <>
      <Card><SectionTitle title="Hospital billing"/><p className="muted small">Every billed quantity and rate must be entered by staff. Requested, confirmed and fulfilled quantities are references only.</p>
        <Field label="Hospital"><select value={hospital} onChange={(event) => setHospital(event.target.value)}><option value="">Choose hospital</option>{hospitals.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
        {hospitalMore && <Button type="button" variant="ghost" onClick={() => void loadMoreHospitals()}>Load more hospitals</Button>}
        <div className="form-grid"><Field label="Period start"><input type="date" value={periodStart} onChange={(event) => setPeriodStart(event.target.value)}/></Field><Field label="Period end"><input type="date" value={periodEnd} onChange={(event) => setPeriodEnd(event.target.value)}/></Field><Field label="Tax % (explicit; enter 0 if none)"><input type="number" min="0" max="100" step="0.01" value={tax} onChange={(event) => setTax(event.target.value)}/></Field></div>
        {eligible.map((order) => <div className="card" key={order.id}><b>{order.serviceDate} · {order.mealSlot} · {order.hospitalName}</b>{order.lines.map((line) => <div className="form-grid" key={line.id}><span>{line.description}<small className="muted"> Requested {line.requestedQuantity} · meal-confirmed {line.confirmedQuantity ?? '—'} · fulfilled {line.fulfilledQuantity ?? '—'}</small></span><Field label="Billed quantity"><input type="number" min="1" value={lines[line.id]?.quantity || ''} onChange={(event) => setLines((current) => ({ ...current, [line.id]: { ...current[line.id], orderId: order.id, quantity: event.target.value } }))}/></Field><Field label="Confirmed rate ₹"><input type="number" min="0" step="0.01" value={lines[line.id]?.rate || ''} onChange={(event) => setLines((current) => ({ ...current, [line.id]: { ...current[line.id], orderId: order.id, rate: event.target.value } }))}/></Field></div>)}</div>)}
        {!eligible.length && !orderMore && <Empty title="No billable orders found" description="Confirmed or fulfilled hospital meal orders appear here for manual billing."/>}
        {orderMore && <Button type="button" variant="secondary" onClick={() => void loadMoreOrders()}>Load more eligible orders</Button>}
        <Button disabled={busy || !hospital} onClick={() => void makeInvoice()}>{busy ? 'Processing…' : 'Issue invoice from entered lines'}</Button>
      </Card>
      <Card><SectionTitle title="Invoices and balances" action={<a className="btn secondary" href="/api/export/hospital_invoices">Download CSV</a>}/>{invoices.filter((item) => !hospital || hospitals.find((entry) => entry.id === hospital)?.name === item.hospitalName).map((invoice) => <div className="summary-line" key={invoice.id}><span>{invoice.hospitalName} · #{invoice.invoiceNumber} · {invoice.periodStart}—{invoice.periodEnd}</span><b>Total ₹{invoice.total.toFixed(2)} · Paid ₹{invoice.paid.toFixed(2)} · Due ₹{invoice.balance.toFixed(2)}</b></div>)}{!invoices.length && <Empty title="No hospital invoices" description="Issued hospital invoices and their balances will appear here."/>}</Card>
      <Card><SectionTitle title="Record a partial payment"/><div className="form-grid"><Field label="Invoice"><select value={payInvoice} onChange={(event) => setPayInvoice(event.target.value)}><option value="">Choose invoice</option>{invoices.filter((item) => item.balance > 0).map((item) => <option key={item.id} value={item.id}>#{item.invoiceNumber} · {item.hospitalName} · due ₹{item.balance.toFixed(2)}</option>)}</select></Field><Field label="Amount ₹"><input type="number" min="0.01" step="0.01" value={payAmount} onChange={(event) => setPayAmount(event.target.value)}/></Field><Field label="Method"><select value={method} onChange={(event) => setMethod(event.target.value)}>{['cash', 'upi', 'bank', 'other'].map((value) => <option key={value}>{value}</option>)}</select></Field><Field label="Cash/bank account"><select value={paymentAccountId} onChange={(event) => setPaymentAccountId(event.target.value)}><option value="">Choose account</option>{cashbookAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></Field></div>{!cashbookAccounts.length && <p className="muted small">Create an account in Cashbook before recording a payment.</p>}<Button disabled={busy || !paymentAccountId} onClick={() => void postPayment()}>{busy ? 'Processing…' : 'Record payment'}</Button></Card>
      <Card><SectionTitle title="Payment history"/>{payments.map((payment) => <div className="summary-line" key={payment.id}><span>#{payment.paymentNumber} · {payment.method} · ₹{payment.amount.toFixed(2)}</span>{payment.reversed ? <Badge>Reversed</Badge> : <Button variant="danger" onClick={() => void reverse(payment)}>Reverse</Button>}</div>)}{!payments.length && <Empty title="No hospital payments" description="Receipts and reversals will appear here."/>}</Card>
      {(invoiceMore || paymentMore) && <Button variant="secondary" onClick={() => void loadMoreFinance()}>Load more invoices and payments</Button>}
    </>}
  </section>;
}
