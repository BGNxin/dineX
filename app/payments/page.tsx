'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { HandCoins, ReceiptText, Wallet } from 'lucide-react';
import { Badge, Card, Empty, PageHeader, SectionTitle, Stat } from '@/components/ui';
import { LoadingState } from '@/components/loading-state';
import { money } from '@/lib/data';
import { hasUserPermission } from '@/lib/permissions';
import { useStore } from '@/lib/store';

type Invoice = { id: string; invoiceNumber: number; number?: string; hospitalName?: string; customer?: string; total: number; paid: number; balance?: number; credited?: number; status: string };
type Payment = { id: string; paymentNumber?: number; number?: string; amount: number; method: string; status?: string; reversed?: boolean; customerName?: string; hospitalName?: string; reference?: string; allocations?: Array<{ invoiceNumber?: string; amount: number }> };
type FinanceSummary = { invoices: number; invoiced: number; collected: number; outstanding: number };
type FinanceData = { invoices: Invoice[]; payments: Payment[]; summary?: FinanceSummary; hasMore?: boolean; nextOffset?: number; hasMorePayments?: boolean; nextPaymentsOffset?: number; hasMoreInvoices?: boolean; nextInvoicesOffset?: number };
async function readJson(response: Response) { const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(body.error || 'Could not load financial records.'); return body; }

export default function Payments() {
  const { sessionUser } = useStore();
  const canIndividual = hasUserPermission(sessionUser, 'payments.view') || hasUserPermission(sessionUser, 'billing.view');
  const canHospital = hasUserPermission(sessionUser, 'billing.view');
  const [individual, setIndividual] = useState<FinanceData>({ invoices: [], payments: [] });
  const [hospital, setHospital] = useState<FinanceData>({ invoices: [], payments: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pagination, setPagination] = useState({ individualOffset: 0, individualPaymentsOffset: 0, hospitalOffset: 0, hospitalPaymentsOffset: 0 });

  const refresh = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [individualData, hospitalData] = await Promise.all([
        canIndividual ? fetch('/api/payments?offset=0&paymentsOffset=0', { cache: 'no-store' }).then(readJson) : Promise.resolve({ invoices: [], payments: [] }),
        canHospital ? fetch('/api/hospital-invoices', { cache: 'no-store' }).then(readJson) : Promise.resolve({ invoices: [], payments: [] }),
      ]);
      setIndividual(individualData); setHospital(hospitalData);
      setPagination({ individualOffset: individualData.nextOffset ?? 0, individualPaymentsOffset: individualData.nextPaymentsOffset ?? 0,
        hospitalOffset: hospitalData.nextInvoicesOffset ?? 0, hospitalPaymentsOffset: hospitalData.nextPaymentsOffset ?? 0 });
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load financial records.'); }
    finally { setLoading(false); }
  }, [canIndividual, canHospital]);

  useEffect(() => { void refresh(); }, [refresh]);

  const loadMore = async () => {
    setError('');
    try {
      const [individualData, hospitalData] = await Promise.all([
        canIndividual && (individual.hasMore || individual.hasMorePayments)
          ? fetch(`/api/payments?offset=${pagination.individualOffset}&paymentsOffset=${pagination.individualPaymentsOffset}`, { cache: 'no-store' }).then(readJson)
          : Promise.resolve(null),
        canHospital && (hospital.hasMoreInvoices || hospital.hasMorePayments)
          ? fetch(`/api/hospital-invoices?offset=${pagination.hospitalOffset}&paymentsOffset=${pagination.hospitalPaymentsOffset}`, { cache: 'no-store' }).then(readJson)
          : Promise.resolve(null),
      ]);
      if (individualData) {
        setIndividual((current) => ({ ...individualData, invoices: [...current.invoices, ...individualData.invoices], payments: [...current.payments, ...individualData.payments] }));
        setPagination((current) => ({ ...current, individualOffset: individualData.nextOffset, individualPaymentsOffset: individualData.nextPaymentsOffset }));
      }
      if (hospitalData) {
        setHospital((current) => ({ ...hospitalData, invoices: [...current.invoices, ...hospitalData.invoices], payments: [...current.payments, ...hospitalData.payments] }));
        setPagination((current) => ({ ...current, hospitalOffset: hospitalData.nextInvoicesOffset, hospitalPaymentsOffset: hospitalData.nextPaymentsOffset }));
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load more financial history.'); }
  };

  const invoices = [...individual.invoices.map((item) => ({ ...item, source: 'Individual order', label: item.number || `Invoice ${item.invoiceNumber}`, party: item.customer, amountDue: item.balance ?? item.total - item.paid })),
    ...hospital.invoices.map((item) => ({ ...item, source: 'Hospital', label: `HOSP-${String(item.invoiceNumber).padStart(6, '0')}`, party: item.hospitalName || 'Hospital', amountDue: item.balance ?? item.total - item.paid }))];
  const payments = [...individual.payments.map((item) => ({ ...item, source: 'Individual order', party: item.customerName || 'Customer', label: item.number || `Payment ${item.paymentNumber}` })),
    ...hospital.payments.map((item) => ({ ...item, source: 'Hospital', party: item.hospitalName || 'Hospital', label: `HOSP-PAY-${String(item.paymentNumber).padStart(6, '0')}`, status: item.reversed ? 'reversed' : 'posted' }))];
  const invoiced = Number(individual.summary?.invoiced ?? individual.invoices.reduce((sum, invoice) => sum + Number(invoice.total), 0)) + Number(hospital.summary?.invoiced ?? hospital.invoices.reduce((sum, invoice) => sum + Number(invoice.total), 0));
  const received = Number(individual.summary?.collected ?? individual.invoices.reduce((sum, invoice) => sum + Number(invoice.paid), 0)) + Number(hospital.summary?.collected ?? hospital.invoices.reduce((sum, invoice) => sum + Number(invoice.paid), 0));
  const outstanding = Number(individual.summary?.outstanding ?? individual.invoices.reduce((sum, invoice) => sum + Number(invoice.balance ?? invoice.total - invoice.paid), 0)) + Number(hospital.summary?.outstanding ?? hospital.invoices.reduce((sum, invoice) => sum + Number(invoice.balance ?? invoice.total - invoice.paid), 0));

  return <>
    <PageHeader title="Payments" subtitle="Invoices, collections and outstanding balances from persisted billing records." actions={<div className="button-row"><Link className="btn secondary" href="/udhaar">Customer collections</Link><Link className="btn primary" href="/billing">Open Billing</Link></div>}/>
    {loading ? <LoadingState label="Loading invoice balances and posted payments…" variant="rows" count={4}/> : error ? <Card className="error-note" role="alert"><b>Financial records are unavailable.</b><p>{error}</p><button className="btn secondary" onClick={() => void refresh()}>Retry</button></Card> : <>
      <div className="stats-grid"><Stat label="Issued invoices" value={money(invoiced)} icon={ReceiptText} hint={`${invoices.length} persisted invoices`}/><Stat label="Allocated receipts" value={money(received)} icon={Wallet} hint="Posted payment allocations only"/><Stat label="Outstanding balance" value={money(outstanding)} icon={HandCoins} tone="amber" hint="Derived from invoice balances and posted allocations"/></div>
      <Card><SectionTitle title="Invoice balances"/><div className="table-scroll"><table><thead><tr><th>Invoice</th><th>Party</th><th>Channel</th><th>Total</th><th>Received</th><th>Outstanding</th><th>Status</th></tr></thead><tbody>{invoices.map((invoice) => <tr key={`${invoice.source}-${invoice.id}`}><td className="strong">{invoice.label}</td><td>{invoice.party}</td><td>{invoice.source}</td><td>{money(Number(invoice.total))}</td><td>{money(Number(invoice.paid))}</td><td>{money(Number(invoice.amountDue))}</td><td><Badge tone={invoice.amountDue <= 0 ? 'success' : 'warning'}>{invoice.amountDue <= 0 ? 'Settled' : invoice.paid > 0 ? 'Part paid' : 'Due'}</Badge></td></tr>)}</tbody></table></div>{!invoices.length && <Empty title="No invoices found" description="Invoices will appear here after an authorized billing user issues them."/>}</Card>
      <Card><SectionTitle title="Payment history"/><div className="table-scroll"><table><thead><tr><th>Payment</th><th>Party</th><th>Channel</th><th>Method</th><th>Reference</th><th>Amount</th><th>Status</th></tr></thead><tbody>{payments.map((payment) => <tr key={`${payment.source}-${payment.id}`}><td className="strong">{payment.label}</td><td>{payment.party}</td><td>{payment.source}</td><td>{payment.method.toUpperCase()}</td><td>{payment.reference || '—'}</td><td>{money(Number(payment.amount))}</td><td><Badge tone={payment.status === 'reversed' || payment.reversed ? 'danger' : 'success'}>{payment.status || 'posted'}</Badge></td></tr>)}</tbody></table></div>{!payments.length && <Empty title="No posted payments" description="Posted receipts and their reversals will appear here."/>}</Card>
      {(individual.hasMore || individual.hasMorePayments || hospital.hasMoreInvoices || hospital.hasMorePayments) && <button className="btn secondary" onClick={() => void loadMore()}>Load more financial history</button>}
    </>}
  </>;
}
