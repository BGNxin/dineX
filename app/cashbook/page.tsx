'use client';

import { useCallback, useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Plus, Wallet, RotateCcw, Search } from 'lucide-react';
import { PageHeader, Card, Stat, Field, Button, Badge, FlowIcon, Empty } from '@/components/ui';
import { LoadingState } from '@/components/loading-state';
import { money } from '@/lib/data';
import { useStore } from '@/lib/store';

type Entry = { id: string; source: string; sourceId: string; kind: 'in' | 'out'; category: string; amount: number; method: string; reference: string; note: string; date: string; createdAt: string; actorName: string | null; reversed: boolean };
type Summary = { balance: number; inflow: number; outflow: number; cash_balance: number };
type CashbookResponse = { summary: Summary; entries: Entry[]; hasMore: boolean; nextOffset: number | null };

export default function Cashbook() {
  const { sessionUser } = useStore();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [summary, setSummary] = useState<Summary>({ balance: 0, inflow: 0, outflow: 0, cash_balance: 0 });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [category, setCategory] = useState('Owner investment');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [date, setDate] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [note, setNote] = useState('');
  const [reversing, setReversing] = useState('');
  const [reason, setReason] = useState('');

  const load = useCallback(async (nextOffset = 0, append = false) => {
    setLoading(true); setError('');
    try {
      const params = new URLSearchParams({ offset: String(nextOffset) });
      if (filter) params.set('direction', filter);
      if (query) params.set('q', query);
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      const response = await fetch(`/api/cashbook?${params}`, { cache: 'no-store' });
      const body = await response.json() as Partial<CashbookResponse> & { error?: string };
      if (!response.ok) throw new Error(body.error || 'Could not load the cashbook.');
      if (!body.summary || !Array.isArray(body.entries)) throw new Error('Cashbook response was invalid.');
      setSummary(body.summary); setEntries(current => append ? [...current, ...body.entries!] : body.entries!);
      setOffset(body.nextOffset ?? 0); setHasMore(Boolean(body.hasMore));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load the cashbook.'); }
    finally { setLoading(false); }
  }, [filter, from, query, to]);

  useEffect(() => { void load(); }, [load]);

  async function createEntry(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const response = await fetch('/api/cashbook', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ direction: 'in', category, amount, method, occurredOn: date, note, idempotencyKey: crypto.randomUUID() }) });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || 'Could not save this entry.');
      setShowForm(false); setAmount(''); setNote(''); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save this entry.'); }
    finally { setSaving(false); }
  }

  async function reverse(entry: Entry) {
    if (!reason.trim()) return;
    setSaving(true); setError('');
    try {
      const endpoint = entry.source === 'manual' ? `/api/cashbook/${entry.sourceId}/reversal` : entry.source === 'expense' ? `/api/expenses/${entry.sourceId}/reversal` : entry.source === 'supplier-payment' ? `/api/supplier-payments/${entry.sourceId}/reversal` : entry.source === 'hospital-payment' ? `/api/hospital-payments/${entry.sourceId}/reversal` : entry.source === 'individual-payment' ? `/api/payments/${entry.sourceId}/reversal` : null;
      if (!endpoint) throw new Error('This source must be corrected in its own module.');
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || 'Could not reverse this transaction.');
      setReversing(''); setReason(''); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not reverse this transaction.'); }
    finally { setSaving(false); }
  }

  return <>
    <PageHeader title="Cashbook" subtitle="Review recorded business inflows and outflows." actions={sessionUser && (sessionUser.role === 'superadmin' || sessionUser.permissions.includes('cashbook.create')) ? <Button onClick={() => setShowForm(value => !value)}><Plus size={17} /> Record inflow</Button> : undefined} />
    <div className="stats-grid">
      <Stat label="Total inflow" value={money(summary.inflow)} icon={ArrowDownLeft} />
      <Stat label="Total outflow" value={money(summary.outflow)} icon={ArrowUpRight} tone="amber" />
      <Stat label="Cash balance" value={money(summary.cash_balance)} icon={Wallet} tone="blue" />
      <Stat label="Net balance" value={money(summary.balance)} icon={Wallet} tone="purple" />
    </div>

    {showForm && <Card className="editor"><form onSubmit={createEntry}>
      <h2>Record a manual inflow</h2><p className="muted small">Expenses and customer or supplier payments are recorded in their own workflows and appear here automatically.</p>
      <div className="form-grid">
        <Field label="Category"><select value={category} onChange={event => setCategory(event.target.value)}><option>Owner investment</option><option>Other income</option><option>Cash adjustment</option></select></Field>
        <Field label="Amount (₹)"><input required type="number" min="0.01" step="0.01" value={amount} onChange={event => setAmount(event.target.value)} /></Field>
        <Field label="Method"><select value={method} onChange={event => setMethod(event.target.value)}><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank transfer</option><option value="other">Other</option></select></Field>
        <Field label="Date"><input required type="date" value={date} onChange={event => setDate(event.target.value)} /></Field>
        <Field label="Description"><input required minLength={3} maxLength={500} value={note} onChange={event => setNote(event.target.value)} /></Field>
      </div>
      <div className="button-row"><Button type="button" variant="secondary" onClick={() => setShowForm(false)}>Cancel</Button><Button disabled={saving || !amount || Number(amount) <= 0}>{saving ? 'Saving…' : 'Record inflow'}</Button></div>
    </form></Card>}

    <Card>
      <div className="toolbar"><h2>Transaction ledger</h2><div className="tabs" role="group" aria-label="Filter transactions">
        {[['','All'],['in','Inflow'],['out','Outflow']].map(([value,label]) => <button type="button" className={filter === value ? 'active' : ''} onClick={() => setFilter(value)} key={value}>{label}</button>)}
      </div></div>
      <form className="toolbar" onSubmit={event => { event.preventDefault(); setQuery(search.trim()); }}>
        <label className="search-input"><Search size={16} /><input aria-label="Search transactions" placeholder="Search category, reference or description" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <Field label="From"><input type="date" value={from} onChange={event => setFrom(event.target.value)} /></Field>
        <Field label="To"><input type="date" value={to} onChange={event => setTo(event.target.value)} /></Field>
        <Button variant="secondary">Apply filters</Button>
      </form>
      {error && <p className="error-note" role="alert">{error}</p>}
      {loading && <LoadingState label="Loading cashbook transactions…" variant="rows" count={5} />}
      {!loading && !error && <>
        <div className="transaction-list">
          {entries.map(entry => <div className="transaction-row" key={entry.id}>
            <FlowIcon kind={entry.kind} />
            <div><b>{entry.category}</b><small>{entry.reference} · {entry.note} · {new Date(`${entry.date}T00:00:00`).toLocaleDateString('en-IN')} · {entry.actorName || 'Staff'}</small></div>
            <Badge tone={entry.reversed ? 'warning' : 'neutral'}>{entry.reversed ? 'Reversed' : entry.method.toUpperCase()}</Badge>
            <strong className={entry.kind === 'in' ? 'positive' : 'negative'}>{entry.kind === 'in' ? '+' : '−'}{money(entry.amount)}</strong>
            {!entry.reversed && !entry.source.endsWith('reversal') && ['manual','expense','supplier-payment','hospital-payment','individual-payment'].includes(entry.source) && sessionUser && (sessionUser.role === 'superadmin' || (['manual','expense'].includes(entry.source) ? sessionUser.permissions.includes('cashbook.update') : sessionUser.permissions.includes('payments.reverse'))) && <Button type="button" variant="ghost" aria-label={`Correct ${entry.reference}`} disabled={saving} onClick={() => { setReversing(entry.id); setReason(''); }}><RotateCcw size={15} /></Button>}
          </div>)}
        </div>
        {!entries.length && <Empty title="No cashbook transactions" description="Recorded collections, expenses, supplier payments and manual inflows will appear here." />}
        {reversing && <form className="editor" onSubmit={event => { event.preventDefault(); const entry = entries.find(item => item.id === reversing); if (entry) void reverse(entry); }}>
          <h2>Reverse transaction</h2><Field label="Reason for correction"><input required minLength={5} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></Field>
          <div className="button-row"><Button type="button" variant="secondary" onClick={() => setReversing('')}>Cancel</Button><Button variant="danger" disabled={saving || reason.trim().length < 5}>{saving ? 'Reversing…' : 'Confirm reversal'}</Button></div>
        </form>}
        {hasMore && <div className="button-row"><Button variant="secondary" disabled={loading} onClick={() => void load(offset, true)}>Load more</Button></div>}
      </>}
    </Card>
    <p className="demo-note">Cashbook is a ledger view of persisted transactions. Outflows must be recorded in Expenses; payments appear here from their source module.</p>
  </>;
}
