'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, ChartColumnIncreasing, HandCoins, ReceiptText, Truck, Wallet } from 'lucide-react';
import { Card, Field, PageHeader, SectionTitle, Stat } from '@/components/ui';
import { LoadingState } from '@/components/loading-state';
import { IndividualOrderReport } from '@/components/individual-order-report';
import { money } from '@/lib/data';

type Finance = { invoices: number; invoiced: number; collected: number; outstanding: number };
type Overview = {
  asOfDate?: string;
  cateringBookings?: { bookings: number; requested: number; confirmed: number; completed: number; cancelled: number; guests: number };
  cateringFinance?: { invoices: number; invoiced: string; grossInvoiced: string; credits: string; collected: string; allocated: string; advances: string; outstanding: string };
  billing?: { hospitals?: Finance; individual?: Finance };
  procurement?: { purchases: number; purchased: number; paid: number; outstanding: number };
  cashbook?: { entries: number; inflow: number; outflow: number; balance: number };
  expenses?: { entries: number; total: number };
};

export default function Reports() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [asOfDate,setAsOfDate]=useState(()=>new Date().toLocaleDateString('en-CA'));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const response = await fetch(`/api/reports/overview?date=${encodeURIComponent(asOfDate)}`, { cache: 'no-store' });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Could not load database-backed reports.');
      setOverview(body);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load database-backed reports.'); }
    finally { setLoading(false); }
  }, [asOfDate]);
  useEffect(() => { void refresh(); }, [refresh]);

  const hospital = overview?.billing?.hospitals;
  const individual = overview?.billing?.individual;
  const cateringFinance = overview?.cateringFinance;
  const stats = [
    ...(overview?.cateringBookings ? [{ label: 'Event catering', value: String(overview.cateringBookings.bookings), icon: CalendarDays, hint: `${overview.cateringBookings.guests} guests requested · ${overview.cateringBookings.confirmed} confirmed` }] : []),
    ...(hospital ? [{ label: 'Hospital invoiced', value: money(hospital.invoiced), icon: ReceiptText, hint: `${hospital.invoices} issued invoices` }] : []),
    ...(individual ? [{ label: 'Individual invoiced', value: money(individual.invoiced), icon: ChartColumnIncreasing, hint: `${individual.invoices} issued invoices after credit notes` }] : []),
    ...(cateringFinance ? [{ label: 'Catering invoiced', value: money(Number(cateringFinance.invoiced)), icon: ReceiptText, hint: `${cateringFinance.invoices} invoices after credit notes` }] : []),
    ...((hospital || individual) ? [{ label: 'Customer outstanding', value: money((hospital?.outstanding ?? 0) + (individual?.outstanding ?? 0)), icon: HandCoins, hint: 'Derived from posted payments and credit notes' }] : []),
    ...(overview?.procurement ? [{ label: 'Supplier payable', value: money(overview.procurement.outstanding), icon: Truck, hint: `${overview.procurement.purchases} posted purchases` }] : []),
    ...(overview?.expenses ? [{ label: 'Posted expenses', value: money(overview.expenses.total), icon: Wallet, hint: `${overview.expenses.entries} unreversed expenses` }] : []),
  ];

  return <>
    <PageHeader title="Reports & Analytics" subtitle="Daily operational activity and persisted financial summaries from PostgreSQL." actions={<Field label="Operations date"><input type="date" value={asOfDate} onChange={event=>setAsOfDate(event.target.value)}/></Field>}/>
    <IndividualOrderReport/>
    {loading ? <LoadingState label="Loading persisted financial summaries…" variant="cards" count={3}/> : error ? <Card className="error-note" role="alert"><b>Reports are unavailable.</b><p>{error}</p><button className="btn secondary" onClick={() => void refresh()}>Retry</button></Card> : <>
      <div className="stats-grid">{stats.map((stat) => <Stat key={stat.label} label={stat.label} value={stat.value} icon={stat.icon} hint={stat.hint}/>)}</div>
      {overview?.billing && <div className="dashboard-lower"><Card><SectionTitle title="Invoice summary"/>{hospital && <div className="summary-line"><span>Hospitals</span><b>{money(hospital.invoiced)} invoiced · {money(hospital.collected)} collected · {money(hospital.outstanding)} due</b></div>}{individual && <div className="summary-line"><span>Individual mess</span><b>{money(individual.invoiced)} invoiced · {money(individual.collected)} collected · {money(individual.outstanding)} due</b></div>}{cateringFinance&&<div className="summary-line"><span>Event catering</span><b>{money(Number(cateringFinance.invoiced))} net invoiced · {money(Number(cateringFinance.collected))} collected · {money(Number(cateringFinance.outstanding))} due</b></div>}</Card>{overview.procurement && <Card><SectionTitle title="Supplier purchases"/><div className="summary-line"><span>Posted purchases</span><b>{money(overview.procurement.purchased)}</b></div><div className="summary-line"><span>Allocated supplier payments</span><b>{money(overview.procurement.paid)}</b></div><div className="summary-line"><span>Outstanding payable</span><b>{money(overview.procurement.outstanding)}</b></div></Card>}</div>}
      {cateringFinance&&<Card><SectionTitle title="Catering invoice reconciliation"/><div className="summary-line"><span>Gross issued invoices</span><b>{money(Number(cateringFinance.grossInvoiced))}</b></div><div className="summary-line"><span>Credit notes</span><b>{money(Number(cateringFinance.credits))}</b></div><div className="summary-line"><span>Net invoices</span><b>{money(Number(cateringFinance.invoiced))}</b></div><div className="summary-line"><span>Posted collections</span><b>{money(Number(cateringFinance.collected))} · allocated {money(Number(cateringFinance.allocated))}</b></div><div className="summary-line"><span>Outstanding invoices</span><b>{money(Number(cateringFinance.outstanding))}</b></div><div className="summary-line"><span>Unallocated deposits / advances</span><b>{money(Number(cateringFinance.advances))}</b></div><p className="muted small">Current all-time totals. Outstanding is net issued invoices less credit notes and posted allocations. Advances remain separate; reversed receipts are excluded. This does not reconcile bank statements.</p></Card>}
      {overview?.cashbook && <Card><SectionTitle title="Cashbook snapshot"/><div className="summary-line"><span>Persisted entries</span><b>{overview.cashbook.entries}</b></div><div className="summary-line"><span>Inflow / outflow</span><b>{money(overview.cashbook.inflow)} / {money(overview.cashbook.outflow)}</b></div><div className="summary-line"><span>Net balance</span><b>{money(overview.cashbook.balance)}</b></div><p className="muted small">This is an all-time operational balance, not a reconciled accounting statement.</p></Card>}
      <p className="muted small">Hospital and individual order activity is filtered to {new Date(`${overview?.asOfDate||asOfDate}T00:00:00`).toLocaleDateString('en-IN')}. Invoice, supplier and cashbook cards show current persisted totals.</p>
    </>}
  </>;
}
