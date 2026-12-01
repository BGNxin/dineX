'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ClipboardList, FilePenLine, HandCoins, Phone, RotateCcw, Users } from 'lucide-react';
import { Badge, Button, Card, Empty, Field, FlowIcon, PageHeader, Stat } from '@/components/ui';
import { LoadingState } from '@/components/loading-state';
import { CustomerPicker, type CustomerOption } from '@/components/customer-picker';
import { hasUserPermission } from '@/lib/permissions';
import { money } from '@/lib/data';
import { useStore } from '@/lib/store';
import styles from './udhaar.module.css';

type Invoice = {
  id: string;
  reference: string;
  orderId: string;
  customerId: string;
  customer: string;
  phone: string | null;
  orderNumber: number;
  serviceDate: string;
  mealSlot: string;
  total: number;
  paid: number;
  credited: number;
  balance: number;
  createdAt: string;
  actorName: string | null;
};

type Transaction = {
  id: string;
  sourceId: string;
  customerId: string;
  customer: string;
  direction: 'debit' | 'credit';
  kind: 'invoice' | 'collection' | 'reversal' | 'credit-note';
  amount: number;
  reference: string;
  description: string;
  createdAt: string;
  actorName: string;
  reversed: boolean;
};
type CashbookAccount = { id: string; name: string; accountType: 'cash'|'bank'; active: boolean };

type UdhaarData = {
  summary: { outstanding: number; outstandingInvoices: number; customersWithDues: number; collectionsRecorded: number };
  invoices: Invoice[];
  invoiceHasMore: boolean;
  nextInvoiceOffset: number;
  transactions: Transaction[];
  transactionHasMore: boolean;
  nextTransactionOffset: number;
};

function displayDate(value: string) {
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value));
}

function displaySlot(value: string) {
  return ({ tea: 'Tea', breakfast: 'Breakfast', lunch: 'Lunch', eveningTea: 'Evening tea', dinner: 'Dinner' } as Record<string, string>)[value] ?? value;
}

async function responseError(response: Response) {
  const body = await response.json().catch(() => ({}));
  return typeof body.error === 'string' ? body.error : 'The request could not be completed.';
}

export default function Udhaar() {
  const { sessionUser } = useStore();
  const [data, setData] = useState<UdhaarData | null>(null);
  const [query, setQuery] = useState('');
  const [customer, setCustomer] = useState<CustomerOption | null>(null);
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [activeInvoice, setActiveInvoice] = useState<Invoice | null>(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [cashbookAccounts, setCashbookAccounts] = useState<CashbookAccount[]>([]);
  const [paymentAccountId, setPaymentAccountId] = useState('');
  const [reference, setReference] = useState('');
  const [description, setDescription] = useState('');
  const [creditInvoice, setCreditInvoice] = useState<Invoice | null>(null);
  const [creditAmount, setCreditAmount] = useState('');
  const [creditReason, setCreditReason] = useState('');
  const [reversal, setReversal] = useState<Transaction | null>(null);
  const [reversalReason, setReversalReason] = useState('');
  const [busy, setBusy] = useState(false);
  const requestId = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ invoiceOffset: String(offset), transactionOffset: String(offset) });
    if (query.trim()) params.set('q', query.trim());
    if (customer) params.set('customerId', customer.id);
    void fetch(`/api/udhaar?${params}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseError(response));
        return response.json() as Promise<UdhaarData>;
      })
      .then((result) => {
        if (currentRequest !== requestId.current) return;
        setData((current) => offset === 0 || !current ? result : {
          ...result,
          invoices: [...current.invoices, ...result.invoices],
          transactions: [...current.transactions, ...result.transactions],
        });
      })
      .catch((cause) => {
        if (!controller.signal.aborted && currentRequest === requestId.current) setError(cause instanceof Error ? cause.message : 'Could not load customer balances.');
      })
      .finally(() => { if (currentRequest === requestId.current) setLoading(false); });
    return () => controller.abort();
  }, [offset, query, customer, reload]);

  const canRecord = hasUserPermission(sessionUser, 'payments.record');
  const canReverse = hasUserPermission(sessionUser, 'payments.reverse');
  const canCorrectInvoice = hasUserPermission(sessionUser, 'billing.credit_note');

  useEffect(() => {
    if (!canRecord) return;
    const controller = new AbortController();
    void fetch('/api/cashbook/accounts', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => { if (!response.ok) throw new Error(await responseError(response)); return response.json(); })
      .then((result: { accounts: CashbookAccount[] }) => {
        const activeAccounts = result.accounts.filter((account) => account.active);
        setCashbookAccounts(activeAccounts);
        setPaymentAccountId((current) => activeAccounts.some((account) => account.id === current) ? current : activeAccounts[0]?.id || '');
      })
      .catch((cause) => { if (!controller.signal.aborted) setActionError(cause instanceof Error ? cause.message : 'Could not load cashbook accounts.'); });
    return () => controller.abort();
  }, [canRecord]);

  function refresh() {
    setOffset(0);
    setData(null);
    setActiveInvoice(null);
    setCreditInvoice(null);
    setReversal(null);
    setReload((value) => value + 1);
  }

  async function collect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeInvoice) return;
    setBusy(true);
    setActionError('');
    try {
      const response = await fetch('/api/udhaar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: activeInvoice.customerId,
          accountId: paymentAccountId,
          amount,
          method,
          reference: reference.trim() || undefined,
          note: description,
          idempotencyKey: crypto.randomUUID(),
          allocations: [{ invoiceId: activeInvoice.id, amount }],
        }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      setDescription('');
      setReference('');
      refresh();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not record collection.');
    } finally { setBusy(false); }
  }

  async function issueCreditNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!creditInvoice) return;
    if (!window.confirm(`Issue a ${money(Number(creditAmount))} credit note for ${creditInvoice.reference}? This correction will be permanent and audited.`)) return;
    setBusy(true);
    setActionError('');
    try {
      const response = await fetch(`/api/invoices/${creditInvoice.id}/credit-notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: creditAmount, reason: creditReason, idempotencyKey: crypto.randomUUID() }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      setCreditReason('');
      refresh();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not correct the invoice.');
    } finally { setBusy(false); }
  }

  async function reverseCollection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reversal) return;
    if (!window.confirm(`Reverse collection ${reversal.reference} for ${money(reversal.amount)}? The reversal will be recorded in the ledger.`)) return;
    setBusy(true);
    setActionError('');
    try {
      const response = await fetch(`/api/payments/${reversal.sourceId}/reversal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reversalReason }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      setReversalReason('');
      refresh();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not reverse collection.');
    } finally { setBusy(false); }
  }

  return <>
    <PageHeader title="Udhaar Management" subtitle="Review customer credit balances, record collections and trace every ledger entry."/>
    {data && <div className="stats-grid">
      <Stat label="Money to collect" value={money(data.summary.outstanding)} icon={HandCoins} tone="amber"/>
      <Stat label="Outstanding invoices" value={String(data.summary.outstandingInvoices)} icon={ClipboardList} tone="purple"/>
      <Stat label="Customers with dues" value={String(data.summary.customersWithDues)} icon={Users}/>
      <Stat label="Collections recorded" value={money(data.summary.collectionsRecorded)} icon={HandCoins} tone="blue"/>
    </div>}

    {actionError && <p className="error-note" role="alert">{actionError}</p>}
    {error && <Card role="alert"><p className="error-note">{error}</p><Button variant="secondary" onClick={() => setReload((value) => value + 1)}>Try again</Button></Card>}

    <Card>
      <div className="toolbar"><h2>Pending collections</h2><div className="form-grid"><CustomerPicker label="Filter by customer" selected={customer} onSelect={(value) => { setCustomer(value); setOffset(0); setData(null); }} placeholder="Find customer by name or phone"/><input className="search-standalone" aria-label="Search invoice or ledger description" placeholder="Search invoice or description..." value={query} onChange={(event) => { setQuery(event.target.value); setOffset(0); setData(null); }}/></div></div>
      {loading && !data && <LoadingState label="Loading customer balances and ledger history…" variant="menu" count={3}/>}
      {!loading && !error && data?.invoices.length === 0 && <Empty title="No outstanding invoices" description="Issued invoices with an unpaid balance will appear here."/>}
      <div className="record-grid">
        {data?.invoices.map((invoice) => <div className="record-card" key={invoice.id}>
          <div className="record-top"><span className="avatar soft">{invoice.customer.charAt(0)}</span><div><b>{invoice.customer}</b><small>{invoice.phone || 'No contact number'} · {invoice.reference}</small><small>{displaySlot(invoice.mealSlot)} · service {displayDate(invoice.serviceDate)} · recorded {displayDate(invoice.createdAt)}</small></div><Badge tone="warning">UDHAAR</Badge></div>
          <div className="record-finance"><div><span className="muted small">Invoice total</span><b>{money(invoice.total)}</b></div><div><span className="muted small">Applied</span><b>{money(invoice.paid + invoice.credited)}</b></div><div><span className="muted small">Outstanding</span><strong>{money(invoice.balance)}</strong></div></div>
          {invoice.phone && <a className="phone-link" href={`tel:${invoice.phone}`}><Phone size={15}/> Call customer</a>}
          <div className="button-row">
            {canRecord && <Button variant="secondary" onClick={() => { setActiveInvoice(invoice); setAmount(invoice.balance.toFixed(2)); setMethod('cash'); setDescription(''); setReference(''); setActionError(''); }}><HandCoins size={16}/> Collect payment</Button>}
            {canCorrectInvoice && <Button variant="ghost" onClick={() => { setCreditInvoice(invoice); setCreditAmount(invoice.balance.toFixed(2)); setCreditReason(''); setActionError(''); }}><FilePenLine size={16}/> Correct invoice</Button>}
          </div>
          {activeInvoice?.id === invoice.id && <form className="collect-form" onSubmit={collect}>
            <h3>Record collection · {invoice.reference}</h3>
            <div className="form-grid">
              <Field label="Amount received (₹)"><input type="number" min="0.01" max={invoice.balance} step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} required/></Field>
              <Field label="Received via"><select value={method} onChange={(event) => setMethod(event.target.value)}><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank Transfer</option><option value="other">Other</option></select></Field>
              <Field label="Cash/bank account"><select value={paymentAccountId} onChange={(event) => setPaymentAccountId(event.target.value)} required><option value="">Choose account</option>{cashbookAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></Field>
              <Field label="Reference (optional)"><input maxLength={160} value={reference} onChange={(event) => setReference(event.target.value)} placeholder="Receipt or transfer reference"/></Field>
              <Field label="Description"><input maxLength={500} minLength={3} value={description} onChange={(event) => setDescription(event.target.value)} required placeholder="For example: cash received at counter"/></Field>
            </div>
            <p className="muted small">Recorded date and responsible staff account are saved by the server. The collection is allocated to this invoice.</p>
            {!cashbookAccounts.length && <p className="muted small">Create an account in Cashbook before recording a collection.</p>}<div className="button-row"><Button type="button" variant="secondary" onClick={() => setActiveInvoice(null)}>Cancel</Button><Button disabled={busy || !paymentAccountId}>{busy ? 'Saving…' : 'Record payment'}</Button></div>
          </form>}
          {creditInvoice?.id === invoice.id && <form className="collect-form" onSubmit={issueCreditNote}>
            <h3>Correct invoice · {invoice.reference}</h3>
            <div className="form-grid">
              <Field label="Credit amount (₹)"><input type="number" min="0.01" max={invoice.balance} step="0.01" value={creditAmount} onChange={(event) => setCreditAmount(event.target.value)} required/></Field>
              <Field label="Correction reason"><input minLength={5} maxLength={500} value={creditReason} onChange={(event) => setCreditReason(event.target.value)} required/></Field>
            </div>
            <p className="muted small">A credit note preserves the original invoice and appends an audited correction.</p>
            <div className="button-row"><Button type="button" variant="secondary" onClick={() => setCreditInvoice(null)}>Cancel</Button><Button variant="danger" disabled={busy}>{busy ? 'Saving…' : 'Issue credit note'}</Button></div>
          </form>}
        </div>)}
      </div>
    </Card>

    <Card className="editor">
      <div className="toolbar"><h2>Customer ledger history</h2><span className="muted small">Debits, collections, invoice credits and reversals from PostgreSQL</span></div>
      {data && data.transactions.length === 0 && <Empty title="No ledger activity" description="Invoices and collection history will appear here."/>}
      <div className="transaction-list">
        {data?.transactions.map((entry) => <div className="transaction-row" key={entry.id}>
          <FlowIcon kind={entry.direction === 'credit' ? 'in' : 'out'}/>
          <div><b>{entry.customer} · {entry.description}</b><small>{entry.reference} · {displayDate(entry.createdAt)} · by {entry.actorName || 'Legacy / actor unavailable'}</small></div>
          <Badge tone={entry.kind === 'reversal' ? 'warning' : 'neutral'}>{entry.kind === 'credit-note' ? 'CREDIT NOTE' : entry.kind.toUpperCase()}</Badge>
          <strong className={entry.direction === 'credit' ? 'positive' : 'negative'}>{entry.direction === 'credit' ? '−' : '+'}{money(entry.amount)}</strong>
          {canReverse && entry.kind === 'collection' && !entry.reversed && <Button variant="ghost" aria-label={`Reverse ${entry.reference}`} onClick={() => { setReversal(entry); setReversalReason(''); setActionError(''); }}><RotateCcw size={16}/> Reverse</Button>}
          {reversal?.sourceId === entry.sourceId && entry.kind === 'collection' && <form className={styles.ledgerActionForm} onSubmit={reverseCollection}>
            <Field label="Reason for reversal"><input minLength={5} maxLength={500} value={reversalReason} onChange={(event) => setReversalReason(event.target.value)} required/></Field>
            <p className="muted small">This reverses the full receipt, including allocations to any other invoices.</p>
            <div className={styles.buttonRow}><Button type="button" variant="secondary" onClick={() => setReversal(null)}>Cancel</Button><Button variant="danger" disabled={busy}>{busy ? 'Saving…' : 'Confirm reversal'}</Button></div>
          </form>}
        </div>)}
      </div>
    </Card>
    {(data?.invoiceHasMore || data?.transactionHasMore) && <div className="button-row"><Button variant="secondary" onClick={() => setOffset(data.nextInvoiceOffset)}>Load more invoices and ledger activity</Button></div>}
    <p className="demo-note">Customer balances are derived from issued invoices, posted payment allocations, credit notes and reversals. This screen does not use browser-stored transactions.</p>
  </>;
}
