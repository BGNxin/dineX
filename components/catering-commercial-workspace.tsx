'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Badge, Button, Card, Empty, Field, SectionTitle } from '@/components/ui';
import { LoadingState } from '@/components/loading-state';
import { hasUserPermission } from '@/lib/permissions';
import { useStore } from '@/lib/store';

type Booking = { id: string; reference: string; partyName: string; mealSlot: string; mealSlots: string[]; eventDate: string; guestCount: number; status: string };
type Dish = { id: string; name: string; localName: string; unitRate: number | null };
type QuoteLine = { id: string; lineNumber: number; dishId: string | null; mealSlot: string; itemName: string; localName: string; quantity: number; unitRate: string; taxAmount: string; lineTotal: string };
type Quote = { id: string; reference: string; revision: number; status: string; subtotal: string; taxAmount: string; total: string; taxNote: string; terms: string; createdAt: string; decisionReason: string | null; lines: QuoteLine[] };
type InvoiceLine = { quoteLineId: string; mealSlot: string; itemName: string; quantity: number; unitRate: string; taxAmount: string; lineTotal: string };
type Invoice = { id: string; reference: string; quoteId: string; quoteRevision: number; subtotal: string; taxAmount: string; total: string; credited: string; paid: string; outstanding: string; issuedAt: string; lines: InvoiceLine[]; creditNotes: { id: string; reference: string; amount: string; reason: string }[] };
type Payment = { id: string; reference: string; amount: string; method: string; occurredOn: string; note: string; status: string; allocatedAmount: string; availableAdvance: string; reversed: boolean; allocations: { id: string; invoiceReference: string; amount: string }[] };
type CashAccount = { id: string; name: string; accountType: 'cash' | 'bank'; active: boolean };
type QuoteDraft = { dishId: string; itemName: string; localName: string; mealSlot: string; quantity: string; unitRate: string; taxAmount: string };
const emptyLine = (slot: string): QuoteDraft => ({ dishId: '', itemName: '', localName: '', mealSlot: slot, quantity: '', unitRate: '', taxAmount: '' });
const slotLabels: Record<string, string> = { tea: 'Tea', breakfast: 'Breakfast', lunch: 'Lunch', eveningTea: 'Evening tea', dinner: 'Dinner' };
const money = (amount: string | number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(amount) || 0);
async function readJson<T = Record<string, any>>(response: Response): Promise<T> { const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(body.error || 'The request could not be completed.'); return body as T; }
function key(prefix: string) { return `${prefix}-${crypto.randomUUID()}`; }

export function CateringCommercialWorkspace({ booking, onClose, onChanged }: { booking: Booking; onClose: () => void; onChanged: () => void }) {
  const { sessionUser } = useStore();
  const canUpdate = hasUserPermission(sessionUser, 'catering.update');
  const canIssue = hasUserPermission(sessionUser, 'billing.create');
  const canBillView = hasUserPermission(sessionUser, 'billing.view');
  const canPay = hasUserPermission(sessionUser, 'payments.record');
  const canPayView = hasUserPermission(sessionUser, 'payments.view');
  const canMenuView = hasUserPermission(sessionUser, 'menu.view');
  const canReverse = hasUserPermission(sessionUser, 'payments.reverse');
  const canCredit = hasUserPermission(sessionUser, 'billing.credit_note');
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [balanceSummary, setBalanceSummary] = useState<{ invoiced: string; outstanding: string; collected: string; advance: string } | null>(null);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [accounts, setAccounts] = useState<CashAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lines, setLines] = useState<QuoteDraft[]>([emptyLine(booking.mealSlots?.[0] || booking.mealSlot)]);
  const [taxNote, setTaxNote] = useState('');
  const [terms, setTerms] = useState('');
  const [quoteReason, setQuoteReason] = useState('');
  const [decision, setDecision] = useState<{ quote: Quote; value: 'accepted' | 'rejected' | 'withdrawn' } | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [invoiceQuote, setInvoiceQuote] = useState<Quote | null>(null);
  const [invoiceLines, setInvoiceLines] = useState<Record<string, { include: boolean; quantity: string; unitRate: string; taxAmount: string }>>({});
  const [invoiceConfirmed, setInvoiceConfirmed] = useState(false);
  const [invoiceReason, setInvoiceReason] = useState('');
  const [invoiceTaxNote, setInvoiceTaxNote] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [paymentAccount, setPaymentAccount] = useState('');
  const [paymentDate, setPaymentDate] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentNote, setPaymentNote] = useState('');
  const [allocationDraft, setAllocationDraft] = useState<{ payment: Payment; invoiceId: string } | null>(null);
  const [allocationAmount, setAllocationAmount] = useState('');
  const [allocationReason, setAllocationReason] = useState('');
  const [reversal, setReversal] = useState<Payment | null>(null);
  const [reversalReason, setReversalReason] = useState('');
  const [creditInvoice, setCreditInvoice] = useState<Invoice | null>(null);
  const [creditAmount, setCreditAmount] = useState('');
  const [creditReason, setCreditReason] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const requests: Promise<any>[] = [fetch(`/api/catering/${booking.id}/quotes`, { cache: 'no-store' }).then(readJson)];
      if (canBillView || canIssue) requests.push(fetch(`/api/catering/${booking.id}/invoices`, { cache: 'no-store' }).then(readJson)); else requests.push(Promise.resolve({ invoices: [] }));
      if (canPayView || canPay) requests.push(fetch(`/api/catering/${booking.id}/payments`, { cache: 'no-store' }).then(readJson)); else requests.push(Promise.resolve({ payments: [], balances: { collected: '0', advance: '0', outstanding: '0' } }));
      if (canUpdate && canMenuView) requests.push(fetch('/api/dishes?offset=0', { cache: 'no-store' }).then(readJson)); else requests.push(Promise.resolve({ dishes: [] }));
      if (canPay) requests.push(fetch('/api/cashbook/accounts', { cache: 'no-store' }).then(readJson)); else requests.push(Promise.resolve({ accounts: [] }));
      const [quoteResult, invoiceResult, paymentResult, dishResult, accountResult] = await Promise.all(requests);
      setQuotes(quoteResult.quotes); setInvoices(invoiceResult.invoices); setPayments(paymentResult.payments); setBalanceSummary(paymentResult.balances); setDishes(dishResult.dishes); setAccounts(accountResult.accounts.filter((account: CashAccount) => account.active));
      if (!paymentAccount && accountResult.accounts.length) setPaymentAccount(accountResult.accounts.find((account: CashAccount) => account.active)?.id || '');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load catering commercial records.'); }
    finally { setLoading(false); }
  }, [booking.id, canBillView, canIssue, canMenuView, canPay, canPayView, canUpdate, paymentAccount]);

  useEffect(() => { void refresh(); }, [refresh]);

  function updateQuoteLine(index: number, patch: Partial<QuoteDraft>) { setLines((current) => current.map((line, row) => row === index ? { ...line, ...patch } : line)); }
  function chooseDish(index: number, dishId: string) {
    const dish = dishes.find((item) => item.id === dishId);
    updateQuoteLine(index, dish ? { dishId, itemName: dish.name, localName: dish.localName } : { dishId: '', itemName: '', localName: '' });
  }

  async function createQuote(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(''); setNotice('');
    try {
      const body = await readJson<{ quote: Quote }>(await fetch(`/api/catering/${booking.id}/quotes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lines, taxNote, terms, reason: quoteReason, idempotencyKey: key('catering-quote') }) }));
      setNotice(`${body.quote.reference} saved as an offered quote. The staff action records that it was shared with the client.`); setLines([emptyLine(booking.mealSlots?.[0] || booking.mealSlot)]); setTaxNote(''); setTerms(''); setQuoteReason(''); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not issue catering quote.'); }
    finally { setSaving(false); }
  }

  async function recordDecision(event: FormEvent) {
    event.preventDefault(); if (!decision) return; setSaving(true); setError('');
    try { await readJson(await fetch(`/api/catering/${booking.id}/quotes/${decision.quote.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision: decision.value, reason: decisionReason }) })); setNotice(`Client ${decision.value} recorded for ${decision.quote.reference}.`); setDecision(null); setDecisionReason(''); await refresh(); onChanged(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not record quote decision.'); }
    finally { setSaving(false); }
  }

  function openInvoice(quote: Quote) {
    setInvoiceQuote(quote); setInvoiceConfirmed(false); setInvoiceReason(''); setInvoiceTaxNote(quote.taxNote);
    setInvoiceLines(Object.fromEntries(quote.lines.map((line) => [line.id, { include: true, quantity: '', unitRate: '', taxAmount: '' }])));
  }

  async function issueInvoice(event: FormEvent) {
    event.preventDefault(); if (!invoiceQuote) return; setSaving(true); setError('');
    try {
      const linesToBill = invoiceQuote.lines.filter((line) => invoiceLines[line.id]?.include).map((line) => ({ quoteLineId: line.id, quantity: Number(invoiceLines[line.id].quantity), unitRate: invoiceLines[line.id].unitRate, taxAmount: invoiceLines[line.id].taxAmount }));
      const body = await readJson<{ invoice: Invoice }>(await fetch(`/api/catering/${booking.id}/invoices`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quoteId: invoiceQuote.id, lines: linesToBill, manuallyConfirmed: invoiceConfirmed, confirmationReason: invoiceReason, taxNote: invoiceTaxNote, idempotencyKey: key('catering-invoice') }) }));
      setNotice(`${body.invoice.reference} issued with staff-confirmed billed quantities, rates and tax amounts.`); setInvoiceQuote(null); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not issue catering invoice.'); }
    finally { setSaving(false); }
  }

  async function postPayment(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError('');
    try { const body = await readJson<{ payment: Payment }>(await fetch(`/api/catering/${booking.id}/payments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: paymentAmount, method: paymentMethod, accountId: paymentAccount, occurredOn: paymentDate, reference: paymentReference, note: paymentNote, idempotencyKey: key('catering-payment') }) })); setNotice(`${body.payment.reference} posted. Any unallocated amount remains a customer advance.`); setPaymentAmount(''); setPaymentReference(''); setPaymentNote(''); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not record catering payment.'); }
    finally { setSaving(false); }
  }

  async function allocatePayment(event: FormEvent) {
    event.preventDefault(); if (!allocationDraft) return; setSaving(true); setError('');
    try { await readJson(await fetch(`/api/catering/payments/${allocationDraft.payment.id}/allocations`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ allocations: [{ invoiceId: allocationDraft.invoiceId, amount: allocationAmount }], reason: allocationReason, idempotencyKey: key('catering-allocation') }) })); setNotice('Advance/payment allocated to the invoice.'); setAllocationDraft(null); setAllocationAmount(''); setAllocationReason(''); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not allocate payment.'); }
    finally { setSaving(false); }
  }

  async function reversePayment(event: FormEvent) {
    event.preventDefault(); if (!reversal) return; setSaving(true); setError('');
    try { await readJson(await fetch(`/api/catering/payments/${reversal.id}/reversal`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: reversalReason }) })); setNotice(`${reversal.reference} reversed. Its allocations no longer reduce invoice balances.`); setReversal(null); setReversalReason(''); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not reverse payment.'); }
    finally { setSaving(false); }
  }

  async function issueCreditNote(event: FormEvent) {
    event.preventDefault(); if (!creditInvoice) return; setSaving(true); setError('');
    try { await readJson(await fetch(`/api/catering/invoices/${creditInvoice.id}/credit-notes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: creditAmount, reason: creditReason, idempotencyKey: key('catering-credit') }) })); setNotice(`Credit note recorded against ${creditInvoice.reference}.`); setCreditInvoice(null); setCreditAmount(''); setCreditReason(''); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not issue credit note.'); }
    finally { setSaving(false); }
  }

  const invoicedQuoteIds = new Set(invoices.map((invoice) => invoice.quoteId));
  const balances = balanceSummary;
  return <Card className="catering-commercial-workspace">
    <SectionTitle title={`${booking.reference} · quotes, billing & payments`} action={<Button variant="secondary" onClick={onClose}>Close</Button>}/>
    <p className="muted small">{booking.partyName} · {new Date(`${booking.eventDate}T00:00:00`).toLocaleDateString('en-IN')} · {booking.guestCount} guests · {(booking.mealSlots || [booking.mealSlot]).map((slot) => slotLabels[slot] || slot).join(', ')}</p>
    {error && <div className="error-note" role="alert"><b>Commercial records unavailable.</b><p>{error}</p><Button variant="secondary" onClick={() => void refresh()}>Retry</Button></div>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {loading ? <LoadingState label="Loading catering quote and financial records…" variant="rows" count={3}/> : <>
      <div className="stats-grid">{canBillView && <div className="stat"><span className="muted small">Invoiced</span><strong>{money(invoices.reduce((sum, item) => sum + Number(item.total), 0))}</strong></div>}{canPayView && <div className="stat"><span className="muted small">Collected</span><strong>{money(payments.filter((item) => !item.reversed).reduce((sum, item) => sum + Number(item.amount), 0))}</strong></div>}{canPayView && balances && <div className="stat"><span className="muted small">Invoice outstanding</span><strong>{money(balances.outstanding)}</strong><span className="muted tiny">Unallocated advances {money(balances.advance)}</span></div>}</div>
      {canUpdate && !['cancelled','completed'].includes(booking.status) && <details className="editor"><summary><b>Create a quote revision</b></summary><p className="muted small">Choose canonical dishes or enter an event-specific item. Enter every line rate and tax amount explicitly; use 0 only when confirmed. No GST rate is assumed.</p><form onSubmit={(event) => void createQuote(event)}>
        {lines.map((line, index) => <div className="form-grid" key={index}>
          <Field label={`Dish ${index + 1}`}><select value={line.dishId} onChange={(event) => chooseDish(index, event.target.value)}><option value="">Custom event item</option>{dishes.map((dish) => <option key={dish.id} value={dish.id}>{dish.name}{dish.localName ? ` · ${dish.localName}` : ''}</option>)}</select></Field>
          {!line.dishId && <Field label="Item description *"><input required maxLength={160} value={line.itemName} onChange={(event) => updateQuoteLine(index, { itemName: event.target.value })}/></Field>}
          <Field label="Meal slot *"><select value={line.mealSlot} onChange={(event) => updateQuoteLine(index, { mealSlot: event.target.value })}>{(booking.mealSlots || [booking.mealSlot]).map((slot) => <option key={slot} value={slot}>{slotLabels[slot] || slot}</option>)}</select></Field>
          <Field label="Servings / quantity *"><input type="number" min="1" max="100000" step="1" required value={line.quantity} onChange={(event) => updateQuoteLine(index, { quantity: event.target.value })}/></Field>
          <Field label="Unit rate ₹ *"><input type="number" min="0" step="0.01" required value={line.unitRate} onChange={(event) => updateQuoteLine(index, { unitRate: event.target.value })}/></Field>
          <Field label="Line tax amount ₹ *"><input type="number" min="0" step="0.01" required value={line.taxAmount} onChange={(event) => updateQuoteLine(index, { taxAmount: event.target.value })}/></Field>
          <Button type="button" variant="ghost" disabled={lines.length === 1} onClick={() => setLines((current) => current.filter((_, row) => row !== index))}>Remove line</Button>
        </div>)}
        <div className="button-row"><Button type="button" variant="secondary" disabled={lines.length >= 100} onClick={() => setLines((current) => [...current, emptyLine(booking.mealSlots?.[0] || booking.mealSlot)])}>Add quote line</Button></div>
        <div className="form-grid"><Field label="Tax note (optional)"><input maxLength={500} value={taxNote} onChange={(event) => setTaxNote(event.target.value)} placeholder="Client-confirmed treatment only"/></Field><Field label="Terms (optional)"><textarea maxLength={2000} value={terms} onChange={(event) => setTerms(event.target.value)}/></Field><Field label="Reason for issue / revision *"><input required minLength={5} maxLength={500} value={quoteReason} onChange={(event) => setQuoteReason(event.target.value)}/></Field></div>
        <Button disabled={saving}>{saving ? 'Saving quote…' : 'Issue quote revision'}</Button>
      </form></details>}
      <section className="stack"><SectionTitle title="Quote history"/>{!quotes.length ? <Empty title="No quote issued" description="Prepare a line-by-line quote from selected slots and canonical dishes."/> : quotes.map((quote) => <Card key={quote.id}><div className="summary-line"><b>{quote.reference} · revision {quote.revision}</b><Badge tone={quote.status === 'accepted' ? 'success' : quote.status === 'rejected' || quote.status === 'superseded' ? 'warning' : 'neutral'}>{quote.status}</Badge></div><div className="table-wrap"><table><thead><tr><th>Slot / item</th><th>Qty</th><th>Rate</th><th>Tax (entered)</th><th>Total</th></tr></thead><tbody>{quote.lines.map((line) => <tr key={line.id}><td>{slotLabels[line.mealSlot]} · {line.itemName}{line.localName && <small className="table-sub">{line.localName}</small>}</td><td>{line.quantity}</td><td>{money(line.unitRate)}</td><td>{money(line.taxAmount)}</td><td>{money(line.lineTotal)}</td></tr>)}</tbody></table></div><p className="muted small">Subtotal {money(quote.subtotal)} · entered tax {money(quote.taxAmount)} · <b>{money(quote.total)}</b>{quote.taxNote && ` · ${quote.taxNote}`}</p>{quote.terms && <p className="muted small">Terms: {quote.terms}</p>}{quote.decisionReason && <p className="muted small">Decision: {quote.decisionReason}</p>}{canUpdate && quote.status === 'offered' && <div className="button-row"><Button variant="secondary" onClick={() => { setDecision({ quote, value: 'accepted' }); setDecisionReason(''); }}>Record client acceptance</Button><Button variant="secondary" onClick={() => { setDecision({ quote, value: 'rejected' }); setDecisionReason(''); }}>Record rejection</Button><Button variant="ghost" onClick={() => { setDecision({ quote, value: 'withdrawn' }); setDecisionReason(''); }}>Withdraw offer</Button></div>}</Card>)}</section>
      {decision && <Card className="editor"><form onSubmit={(event) => void recordDecision(event)}><SectionTitle title={`${decision.value[0].toUpperCase()}${decision.value.slice(1)} ${decision.quote.reference}`}/><p className="muted small">Record the client's response as reported by staff. DINEX does not send this quote externally.</p><Field label="Client response / reason *"><textarea required minLength={5} maxLength={500} value={decisionReason} onChange={(event) => setDecisionReason(event.target.value)}/></Field><div className="button-row"><Button type="button" variant="secondary" onClick={() => setDecision(null)}>Keep quote offered</Button><Button disabled={saving}>{saving ? 'Saving…' : `Record ${decision.value}`}</Button></div></form></Card>}
      {(canBillView||canIssue) && <section className="stack"><SectionTitle title="Issued invoices"/>{!invoices.length ? <Empty title="No invoice issued" description="Only owner-authorized staff can issue an invoice from an accepted quote after manually confirming every billed quantity, rate and tax amount."/> : invoices.map((invoice) => <Card key={invoice.id}><div className="summary-line"><b>{invoice.reference} · quote revision {invoice.quoteRevision}</b><Badge tone={Number(invoice.outstanding) === 0 ? 'success' : 'warning'}>{Number(invoice.outstanding) === 0 ? 'Settled' : 'Due'}</Badge></div><div className="table-wrap"><table><thead><tr><th>Slot / item</th><th>Billed qty</th><th>Confirmed rate</th><th>Tax entered</th><th>Line total</th></tr></thead><tbody>{invoice.lines.map((line) => <tr key={line.quoteLineId}><td>{slotLabels[line.mealSlot]} · {line.itemName}</td><td>{line.quantity}</td><td>{money(line.unitRate)}</td><td>{money(line.taxAmount)}</td><td>{money(line.lineTotal)}</td></tr>)}</tbody></table></div><p className="muted small">Invoice {money(invoice.total)} · credited {money(invoice.credited)} · allocated payments {money(invoice.paid)} · outstanding {money(invoice.outstanding)}</p>{invoice.creditNotes.map((note) => <p className="muted tiny" key={note.id}>{note.reference}: {money(note.amount)} · {note.reason}</p>)}{canCredit && Number(invoice.outstanding) > 0 && <Button variant="secondary" onClick={() => { setCreditInvoice(invoice); setCreditAmount(''); setCreditReason(''); }}>Issue credit note</Button>}</Card>)}</section>}
      {canIssue && quotes.some((quote) => quote.status === 'accepted' && !invoicedQuoteIds.has(quote.id)) && <section className="stack"><SectionTitle title="Issue owner-authorized invoice"/>{quotes.filter((quote) => quote.status === 'accepted' && !invoicedQuoteIds.has(quote.id)).map((quote) => <Card key={quote.id}><div className="summary-line"><b>{quote.reference} · accepted total {money(quote.total)}</b><Button onClick={() => openInvoice(quote)}>Prepare invoice</Button></div><p className="muted small">Billed quantities, rates and tax amounts start blank. Enter them for this invoice; nothing is copied from the booking or quote automatically.</p></Card>)}</section>}
      {invoiceQuote && <Card className="editor"><form onSubmit={(event) => void issueInvoice(event)}><SectionTitle title={`Manual invoice confirmation · ${invoiceQuote.reference}`}/>{invoiceQuote.lines.map((line) => <div className="form-grid" key={line.id}><label className="field"><span><input type="checkbox" checked={invoiceLines[line.id].include} onChange={(event) => setInvoiceLines((current) => ({ ...current, [line.id]: { ...current[line.id], include: event.target.checked } }))}/> Include {line.itemName} · max {line.quantity}</span></label>{invoiceLines[line.id].include && <><Field label="Billed quantity *"><input type="number" required min="1" max={line.quantity} step="1" value={invoiceLines[line.id].quantity} onChange={(event) => setInvoiceLines((current) => ({ ...current, [line.id]: { ...current[line.id], quantity: event.target.value } }))}/></Field><Field label="Confirmed unit rate ₹ *"><input type="number" required min="0" step="0.01" value={invoiceLines[line.id].unitRate} onChange={(event) => setInvoiceLines((current) => ({ ...current, [line.id]: { ...current[line.id], unitRate: event.target.value } }))}/></Field><Field label="Confirmed tax amount ₹ *"><input type="number" required min="0" step="0.01" value={invoiceLines[line.id].taxAmount} onChange={(event) => setInvoiceLines((current) => ({ ...current, [line.id]: { ...current[line.id], taxAmount: event.target.value } }))}/></Field></>}</div>)}<Field label="Invoice tax note (optional)"><input maxLength={500} value={invoiceTaxNote} onChange={(event) => setInvoiceTaxNote(event.target.value)}/></Field><Field label="Manual billing confirmation reason *"><textarea required minLength={5} maxLength={500} value={invoiceReason} onChange={(event) => setInvoiceReason(event.target.value)}/></Field><label className="field"><span><input type="checkbox" checked={invoiceConfirmed} onChange={(event) => setInvoiceConfirmed(event.target.checked)}/> I confirmed every included billed quantity, rate and tax amount.</span></label><div className="button-row"><Button type="button" variant="secondary" onClick={() => setInvoiceQuote(null)}>Cancel</Button><Button disabled={saving || !invoiceConfirmed || !invoiceReason.trim()}>{saving ? 'Issuing…' : 'Issue immutable invoice'}</Button></div></form></Card>}
      {(canPayView||canPay) && <section className="stack"><SectionTitle title="Collections and deposits"/>{!payments.length ? <Empty title="No payment posted" description="Record a deposit or collection against this confirmed booking."/> : payments.map((payment) => <Card key={payment.id}><div className="summary-line"><b>{payment.reference} · {money(payment.amount)}</b><Badge tone={payment.reversed ? 'warning' : 'success'}>{payment.reversed ? 'Reversed' : payment.status}</Badge></div><p className="muted small">{payment.occurredOn} · {payment.method} · allocated {money(payment.allocatedAmount)} · unallocated advance {money(payment.availableAdvance)} · {payment.note}</p>{payment.allocations.map((allocation) => <p className="muted tiny" key={allocation.id}>{allocation.invoiceReference}: {money(allocation.amount)} allocated</p>)}{payment.reversed && <p className="muted small">Reversal history retained; invoice outstanding is recalculated from active postings.</p>}{!payment.reversed && Number(payment.availableAdvance) > 0 && invoices.some((invoice) => Number(invoice.outstanding) > 0) && canPay && <Button variant="secondary" onClick={() => { setAllocationDraft({ payment, invoiceId: '' }); setAllocationAmount(''); setAllocationReason(''); }}>Allocate advance</Button>}{!payment.reversed && canReverse && <Button variant="danger" onClick={() => { setReversal(payment); setReversalReason(''); }}>Reverse payment</Button>}</Card>)}</section>}
      {canPay && ['confirmed','completed'].includes(booking.status) ? <Card><SectionTitle title="Record deposit or collection"/><p className="muted small">Payments are separate from invoices. Any amount not allocated to an invoice remains an advance and appears in cashbook inflows.</p>{accounts.length === 0 ? <Empty title="No active cashbook account" description="Create an account in Cashbook before posting a catering receipt."/> : <form onSubmit={(event) => void postPayment(event)}><div className="form-grid"><Field label="Amount ₹ *"><input required type="number" min="0.01" step="0.01" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)}/></Field><Field label="Payment date *"><input required type="date" value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)}/></Field><Field label="Method *"><select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank</option><option value="other">Other</option></select></Field><Field label="Cashbook account *"><select required value={paymentAccount} onChange={(event) => setPaymentAccount(event.target.value)}><option value="">Choose account</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.accountType}</option>)}</select></Field><Field label="External reference"><input maxLength={160} value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)}/></Field><Field label="Description *"><input required minLength={3} maxLength={500} value={paymentNote} onChange={(event) => setPaymentNote(event.target.value)}/></Field></div><Button disabled={saving || !paymentAccount}>{saving ? 'Posting…' : 'Post payment / deposit'}</Button></form>}</Card> : null}
      {allocationDraft && <Card className="editor"><form onSubmit={(event) => void allocatePayment(event)}><SectionTitle title={`Allocate advance · ${allocationDraft.payment.reference}`}/><div className="form-grid"><Field label="Invoice *"><select required value={allocationDraft.invoiceId} onChange={(event) => setAllocationDraft({ ...allocationDraft, invoiceId: event.target.value })}><option value="">Choose outstanding invoice</option>{invoices.filter((invoice) => Number(invoice.outstanding) > 0).map((invoice) => <option key={invoice.id} value={invoice.id}>{invoice.reference} · due {money(invoice.outstanding)}</option>)}</select></Field><Field label="Allocation amount ₹ *"><input required type="number" min="0.01" step="0.01" max={allocationDraft.payment.availableAdvance} value={allocationAmount} onChange={(event) => setAllocationAmount(event.target.value)}/></Field><Field label="Reason *"><input required minLength={5} maxLength={500} value={allocationReason} onChange={(event) => setAllocationReason(event.target.value)}/></Field></div><div className="button-row"><Button type="button" variant="secondary" onClick={() => setAllocationDraft(null)}>Cancel</Button><Button disabled={saving}>{saving ? 'Allocating…' : 'Allocate payment'}</Button></div></form></Card>}
      {reversal && <Card className="editor"><form onSubmit={(event) => void reversePayment(event)}><SectionTitle title={`Reverse ${reversal.reference}`}/><p className="muted small">The original payment and allocations remain in history; outstanding amounts will be recalculated.</p><Field label="Reversal reason *"><textarea required minLength={5} maxLength={500} value={reversalReason} onChange={(event) => setReversalReason(event.target.value)}/></Field><div className="button-row"><Button type="button" variant="secondary" onClick={() => setReversal(null)}>Cancel</Button><Button variant="danger" disabled={saving}>{saving ? 'Reversing…' : 'Reverse payment'}</Button></div></form></Card>}
      {creditInvoice && <Card className="editor"><form onSubmit={(event) => void issueCreditNote(event)}><SectionTitle title={`Credit note · ${creditInvoice.reference}`}/><Field label="Credit amount ₹ *"><input required type="number" min="0.01" step="0.01" max={creditInvoice.outstanding} value={creditAmount} onChange={(event) => setCreditAmount(event.target.value)}/></Field><Field label="Correction reason *"><textarea required minLength={5} maxLength={500} value={creditReason} onChange={(event) => setCreditReason(event.target.value)}/></Field><div className="button-row"><Button type="button" variant="secondary" onClick={() => setCreditInvoice(null)}>Cancel</Button><Button disabled={saving}>{saving ? 'Issuing…' : 'Issue credit note'}</Button></div></form></Card>}
      {canBillView && canPayView && <p className="muted tiny">Balances are calculated on the server from issued invoices, credit notes and non-reversed payment allocations. Quote totals and unallocated advances are shown separately.</p>}
    </>}
  </Card>;
}
