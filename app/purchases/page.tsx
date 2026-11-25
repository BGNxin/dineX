'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Download, PackageCheck, Plus, RotateCcw, Search, Truck, Wallet } from 'lucide-react';
import { Badge, Button, Card, Empty, Field, PageHeader, SectionTitle, Stat } from '@/components/ui';
import { LoadingState } from '@/components/loading-state';
import { hasUserPermission } from '@/lib/permissions';
import { money } from '@/lib/data';
import { useStore } from '@/lib/store';

type Supplier = { id: string; name: string; contact: string | null; phone: string | null; address: string | null; active: boolean; outstandingBalance: number };
type PurchaseLine = { id: string; description: string; quantity: number; unit: string; unitRate: number; lineTotal: number };
type Purchase = { id: string; purchaseNumber: number; supplierId: string; supplierName: string; purchasedOn: string; status: 'posted' | 'reversed'; total: number; paid: number; outstanding: number; note: string | null; lines: PurchaseLine[] };
type SupplierPayment = { id: string; paymentNumber: number; supplierId: string; supplierName: string; amount: number; method: string; status: string; reference: string | null; note: string | null; createdAt: string; reversalReason: string | null; allocations: { purchaseId: string; amount: number }[] };
type CashbookAccount = { id:string;name:string;active:boolean;accountType:'cash'|'bank' };
type LineDraft = { description: string; quantity: string; unit: string; unitRate: string };
const emptyLine: LineDraft = { description: '', quantity: '1', unit: 'kg', unitRate: '' };

async function readJson(response: Response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Request failed.');
  return body;
}

function localToday() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export default function Purchases() {
  const { sessionUser } = useStore();
  const canCreate = hasUserPermission(sessionUser, 'purchases.create');
  const canCorrect = hasUserPermission(sessionUser, 'purchases.update');
  const canPay = hasUserPermission(sessionUser, 'payments.record');
  const canReversePayment = hasUserPermission(sessionUser, 'payments.reverse');
  const canManageSuppliers = hasUserPermission(sessionUser, 'suppliers.create');
  const canEditSuppliers = hasUserPermission(sessionUser, 'suppliers.update');
  const canDeactivateSuppliers = hasUserPermission(sessionUser, 'suppliers.delete');
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [payments, setPayments] = useState<SupplierPayment[]>([]);
  const [cashbookAccounts,setCashbookAccounts]=useState<CashbookAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [showSupplierForm, setShowSupplierForm] = useState(false);
  const [showPurchaseForm, setShowPurchaseForm] = useState(false);
  const [supplierName, setSupplierName] = useState('');
  const [supplierContact, setSupplierContact] = useState('');
  const [supplierPhone, setSupplierPhone] = useState('');
  const [editingSupplier, setEditingSupplier] = useState<string | null>(null);
  const [selectedSupplier, setSelectedSupplier] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(localToday);
  const [purchaseNote, setPurchaseNote] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([{ ...emptyLine }]);
  const [paymentPurchase, setPaymentPurchase] = useState<Purchase | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [paymentAccountId,setPaymentAccountId]=useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentNote, setPaymentNote] = useState('');

  const load = useCallback(async () => {
    const params = new URLSearchParams({ q: query.trim() });
    const [supplierBody, purchaseBody, paymentBody,accountBody] = await Promise.all([
      readJson(await fetch('/api/suppliers', { cache: 'no-store' })),
      readJson(await fetch(`/api/purchases?${params}`, { cache: 'no-store' })),
      readJson(await fetch('/api/supplier-payments', { cache: 'no-store' })),
      readJson(await fetch('/api/cashbook/accounts',{cache:'no-store'})),
    ]);
    setSuppliers(supplierBody.suppliers);
    setPurchases(purchaseBody.purchases);
    setPayments(paymentBody.payments);
    const activeAccounts=accountBody.accounts.filter((account:CashbookAccount)=>account.active);setCashbookAccounts(activeAccounts);setPaymentAccountId((current:string)=>activeAccounts.some((account:CashbookAccount)=>account.id===current)?current:activeAccounts[0]?.id||'');
    setSelectedSupplier((current) => current || supplierBody.suppliers[0]?.id || '');
  }, [query]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void load().catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Could not load supplier purchases.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [load]);

  async function refresh() {
    setError('');
    await load();
  }

  async function createSupplier(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const body = await readJson(await fetch('/api/suppliers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: supplierName, contact: supplierContact || undefined, phone: supplierPhone || undefined }) }));
      setSupplierName(''); setSupplierContact(''); setSupplierPhone(''); setShowSupplierForm(false); setSelectedSupplier(body.supplier.id);
      setNotice('Supplier saved to PostgreSQL.'); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save supplier.'); }
    finally { setBusy(false); }
  }

  async function saveSupplier(event: FormEvent<HTMLFormElement>) {
    if (!editingSupplier) return createSupplier(event);
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      await readJson(await fetch(`/api/suppliers/${editingSupplier}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: supplierName, contact: supplierContact || null, phone: supplierPhone || null }) }));
      setEditingSupplier(null); setSupplierName(''); setSupplierContact(''); setSupplierPhone(''); setShowSupplierForm(false);
      setNotice('Supplier details updated.'); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update supplier.'); }
    finally { setBusy(false); }
  }

  function editSupplier(supplier: Supplier) {
    setEditingSupplier(supplier.id); setSupplierName(supplier.name); setSupplierContact(supplier.contact || ''); setSupplierPhone(supplier.phone || ''); setShowSupplierForm(true);
  }

  async function deactivateSupplier(supplier: Supplier) {
    if (!window.confirm(`Deactivate ${supplier.name}? Existing purchase history will remain.`)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await readJson(await fetch(`/api/suppliers/${supplier.id}`, { method: 'DELETE' }));
      setNotice('Supplier deactivated. Existing history remains available.'); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not deactivate supplier.'); }
    finally { setBusy(false); }
  }

  async function createPurchase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const body = await readJson(await fetch('/api/purchases', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        supplierId: selectedSupplier, purchasedOn: purchaseDate, note: purchaseNote || undefined,
        idempotencyKey: crypto.randomUUID(),
        lines: lines.map((line) => ({ description: line.description, quantity: line.quantity, unit: line.unit, unitRate: line.unitRate })),
      }) }));
      setShowPurchaseForm(false); setPurchaseNote(''); setLines([{ ...emptyLine }]);
      setNotice(`Purchase #${body.purchase.purchaseNumber} recorded. Total ${money(body.purchase.total)}.`); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not record purchase.'); }
    finally { setBusy(false); }
  }

  async function recordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!paymentPurchase) return; setBusy(true); setError(''); setNotice('');
    try {
      await readJson(await fetch('/api/supplier-payments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        supplierId: paymentPurchase.supplierId, accountId:paymentAccountId, amount: paymentAmount, method: paymentMethod,
        reference: paymentReference || undefined, note: paymentNote || undefined, idempotencyKey: crypto.randomUUID(),
        allocations: [{ purchaseId: paymentPurchase.id, amount: paymentAmount }],
      }) }));
      setPaymentPurchase(null); setPaymentAmount(''); setPaymentReference(''); setPaymentNote('');
      setNotice('Supplier payment recorded and allocated.'); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not record supplier payment.'); }
    finally { setBusy(false); }
  }

  async function reverse(path: string, label: string) {
    const reason = window.prompt(`Reason for ${label} (at least 5 characters):`);
    if (reason == null) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await readJson(await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) }));
      setNotice(`${label} recorded with audit history.`); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : `Could not ${label.toLowerCase()}.`); }
    finally { setBusy(false); }
  }

  const outstanding = suppliers.reduce((total, supplier) => total + Number(supplier.outstandingBalance), 0);
  const paid = purchases.reduce((total, purchase) => total + Number(purchase.paid), 0);

  return <>
    <PageHeader title="Purchases & Suppliers" subtitle="Record purchases, supplier balances and allocated payments from the PostgreSQL ledger." actions={<div className="button-row"><a className="btn secondary" href="/api/export/purchases"><Download size={16}/> Download CSV</a>{canManageSuppliers && <Button variant="secondary" onClick={() => setShowSupplierForm((value) => !value)}><Truck size={16}/> Add supplier</Button>}{canCreate && <Button onClick={() => setShowPurchaseForm((value) => !value)} disabled={!suppliers.length}><Plus size={17}/> Record purchase</Button>}</div>} />
    {error && <p className="error-note" role="alert">{error}</p>}{notice && <p className="notice" role="status">{notice}</p>}
    {loading && <LoadingState label="Loading supplier balances and purchase history…" variant="menu" count={4}/>}
    <div className="stats-grid compact"><Stat label="Supplier outstanding" value={money(outstanding)} icon={Wallet} tone="amber"/><Stat label="Purchases on this page" value={String(purchases.length)} icon={PackageCheck}/><Stat label="Payments on this page" value={money(paid)} icon={Truck} tone="blue"/></div>
    {showSupplierForm && <Card className="editor"><SectionTitle title={editingSupplier ? 'Edit supplier' : 'Add supplier'}/><form onSubmit={saveSupplier}><div className="form-grid"><Field label="Supplier name *"><input required minLength={2} maxLength={160} value={supplierName} onChange={(event) => setSupplierName(event.target.value)}/></Field><Field label="Contact person"><input maxLength={120} value={supplierContact} onChange={(event) => setSupplierContact(event.target.value)}/></Field><Field label="Phone"><input type="tel" maxLength={30} value={supplierPhone} onChange={(event) => setSupplierPhone(event.target.value)}/></Field></div><div className="button-row"><Button type="button" variant="secondary" disabled={busy} onClick={() => { setShowSupplierForm(false); setEditingSupplier(null); }}>Cancel</Button><Button type="submit" disabled={busy || !supplierName.trim()}>{editingSupplier ? 'Update supplier' : 'Save supplier'}</Button></div></form></Card>}
    {showPurchaseForm && <Card className="editor"><SectionTitle title="Record a completed purchase"/><p className="muted small">This records goods or services already purchased and creates the amount payable. It does not create an order or inventory receipt.</p><form onSubmit={createPurchase}><div className="form-grid"><Field label="Supplier *"><select required value={selectedSupplier} onChange={(event) => setSelectedSupplier(event.target.value)}><option value="">Choose supplier</option>{suppliers.filter((supplier) => supplier.active).map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></Field><Field label="Purchase date *"><input type="date" required value={purchaseDate} onChange={(event) => setPurchaseDate(event.target.value)}/></Field><Field label="Reference note"><input maxLength={500} value={purchaseNote} onChange={(event) => setPurchaseNote(event.target.value)}/></Field></div><div className="stack">{lines.map((line, index) => <div className="form-grid" key={index}><Field label={`Item ${index + 1} *`}><input required maxLength={240} value={line.description} onChange={(event) => setLines((rows) => rows.map((row, i) => i === index ? { ...row, description: event.target.value } : row))}/></Field><Field label="Quantity *"><input required type="number" min="0.001" step="0.001" value={line.quantity} onChange={(event) => setLines((rows) => rows.map((row, i) => i === index ? { ...row, quantity: event.target.value } : row))}/></Field><Field label="Unit *"><input required maxLength={32} value={line.unit} onChange={(event) => setLines((rows) => rows.map((row, i) => i === index ? { ...row, unit: event.target.value } : row))}/></Field><Field label="Rate per unit (₹) *"><input required type="number" min="0" step="0.01" value={line.unitRate} onChange={(event) => setLines((rows) => rows.map((row, i) => i === index ? { ...row, unitRate: event.target.value } : row))}/></Field>{lines.length > 1 && <Button type="button" variant="danger" onClick={() => setLines((rows) => rows.filter((_, i) => i !== index))}>Remove line</Button>}</div>)}</div><div className="button-row"><Button type="button" variant="secondary" onClick={() => setLines((rows) => [...rows, { ...emptyLine }])}><Plus size={16}/> Add item</Button><Button type="button" variant="secondary" disabled={busy} onClick={() => setShowPurchaseForm(false)}>Cancel</Button><Button type="submit" disabled={busy || !selectedSupplier || lines.some((line) => !line.description.trim() || !line.unit.trim() || Number(line.quantity) <= 0 || Number(line.unitRate) < 0)}>Save purchase</Button></div></form></Card>}
    {paymentPurchase && <Card className="editor"><SectionTitle title={`Record payment for purchase #${paymentPurchase.purchaseNumber}`}/><p>Outstanding: <b>{money(paymentPurchase.outstanding)}</b></p><form onSubmit={recordPayment}><div className="form-grid"><Field label="Amount (₹) *"><input required type="number" min="0.01" max={paymentPurchase.outstanding} step="0.01" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)}/></Field><Field label="Method *"><select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank transfer</option><option value="other">Other</option></select></Field><Field label="Paid from account *"><select required value={paymentAccountId} onChange={event=>setPaymentAccountId(event.target.value)}><option value="">Choose account</option>{cashbookAccounts.map(account=><option key={account.id} value={account.id}>{account.name}</option>)}</select></Field><Field label="Reference"><input maxLength={160} value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)}/></Field><Field label="Description"><input maxLength={500} value={paymentNote} onChange={(event) => setPaymentNote(event.target.value)}/></Field></div>{!cashbookAccounts.length&&<p className="muted small">Create an account in Cashbook before recording supplier payment.</p>}<div className="button-row"><Button type="button" variant="secondary" disabled={busy} onClick={() => setPaymentPurchase(null)}>Cancel</Button><Button type="submit" disabled={busy || !paymentAccountId || !paymentAmount || Number(paymentAmount) <= 0 || Number(paymentAmount) > paymentPurchase.outstanding}>Record allocated payment</Button></div></form></Card>}
    {!loading && <>
      <Card><SectionTitle title="Supplier balances"/><div className="record-grid">{suppliers.map((supplier) => <div className="record-card" key={supplier.id}><div className="record-top"><span className="module-icon"><Truck size={19}/></span><div><b>{supplier.name}</b><small>{supplier.contact || 'Supplier'}{supplier.phone ? ` · ${supplier.phone}` : ''}</small></div><Badge tone={supplier.active ? 'success' : 'neutral'}>{supplier.active ? 'Active' : 'Inactive'}</Badge></div><div className="record-finance"><div><span className="muted small">Outstanding</span><b>{money(Number(supplier.outstandingBalance))}</b></div><div className="button-row">{canEditSuppliers && <Button variant="secondary" disabled={busy} onClick={() => editSupplier(supplier)}>Edit</Button>}{supplier.active && canDeactivateSuppliers && <Button variant="danger" disabled={busy} onClick={() => void deactivateSupplier(supplier)}>Deactivate</Button>}</div></div></div>)}</div>{!suppliers.length && <Empty title="No suppliers yet" description="Add a supplier before recording a purchase."/>}</Card>
      <Card><div className="toolbar"><SectionTitle title="Purchase history"/><div className="search-input"><Search size={18}/><input aria-label="Search purchases" placeholder="Search supplier or purchase number" value={query} onChange={(event) => setQuery(event.target.value)}/></div></div><div className="table-scroll"><table><thead><tr><th>Reference</th><th>Supplier</th><th>Date</th><th>Items</th><th>Total</th><th>Paid</th><th>Outstanding</th><th>Status</th><th>Actions</th></tr></thead><tbody>{purchases.map((purchase) => <tr key={purchase.id}><td className="strong">PUR-{String(purchase.purchaseNumber).padStart(6, '0')}</td><td>{purchase.supplierName}</td><td>{purchase.purchasedOn}</td><td>{purchase.lines.map((line) => `${line.description} (${line.quantity} ${line.unit})`).join(', ')}</td><td>{money(Number(purchase.total))}</td><td>{money(Number(purchase.paid))}</td><td>{money(Number(purchase.outstanding))}</td><td><Badge tone={purchase.status === 'posted' ? 'success' : 'neutral'}>{purchase.status}</Badge></td><td><div className="button-row">{purchase.status === 'posted' && canPay && purchase.outstanding > 0 && <Button variant="secondary" disabled={busy} onClick={() => { setPaymentPurchase(purchase); setPaymentAmount(String(purchase.outstanding)); }}>Record payment</Button>}{purchase.status === 'posted' && canCorrect && purchase.paid === 0 && <Button variant="danger" disabled={busy} onClick={() => void reverse(`/api/purchases/${purchase.id}/reversal`, 'Purchase reversal')}><RotateCcw size={15}/> Reverse</Button>}</div></td></tr>)}</tbody></table></div>{!purchases.length && <Empty title="No purchases found" description="Recorded purchases will appear here."/>}</Card>
      <Card><SectionTitle title="Supplier payment history"/><div className="table-scroll"><table><thead><tr><th>Payment</th><th>Supplier</th><th>Date</th><th>Method</th><th>Reference / note</th><th>Allocated</th><th>Status</th><th>Action</th></tr></thead><tbody>{payments.map((payment) => <tr key={payment.id}><td className="strong">SUP-PAY-{String(payment.paymentNumber).padStart(6, '0')}</td><td>{payment.supplierName}</td><td>{new Date(payment.createdAt).toLocaleDateString('en-IN')}</td><td>{payment.method.toUpperCase()}</td><td>{payment.reference || payment.note || '—'}</td><td>{money(payment.allocations.reduce((sum, allocation) => sum + Number(allocation.amount), 0))}</td><td><Badge tone={payment.status === 'posted' ? 'success' : 'neutral'}>{payment.status}</Badge></td><td>{payment.status === 'posted' && canReversePayment && <Button variant="danger" disabled={busy} onClick={() => void reverse(`/api/supplier-payments/${payment.id}/reversal`, 'Payment reversal')}><RotateCcw size={15}/> Reverse</Button>}</td></tr>)}</tbody></table></div>{!payments.length && <Empty title="No supplier payments" description="Payments will appear here after allocation to purchases."/>}</Card>
    </>}
    <p className="demo-note">Balances come from posted purchases less allocations from non-reversed payments. Corrections are recorded as reversals and retain the original history.</p>
  </>;
}
