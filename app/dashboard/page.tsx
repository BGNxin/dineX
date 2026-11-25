'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import * as Icons from 'lucide-react';
import { LoadingState } from '@/components/loading-state';
import { Badge, Card, PageHeader, SectionTitle, Stat } from '@/components/ui';
import { money, nav } from '@/lib/data';
import { hasUserPermission, navPermissions } from '@/lib/permissions';
import { useStore } from '@/lib/store';

type Overview = {
  asOfDate: string;
  hospitalOperations?: { orders: number; requested: number; confirmed: number; fulfilled: number; draft_orders: number; confirmed_orders: number; fulfilled_orders: number };
  individualOrders?: { orders: number; active: number; delivered: number; order_value: number };
  billing?: { hospitals?: Finance; individual?: Finance };
  procurement?: { purchases: number; purchased: number; paid: number; outstanding: number };
  cashbook?: { entries: number; inflow: number; outflow: number; balance: number };
};
type Finance = { invoices: number; invoiced: number; collected: number; outstanding: number };

const icon = (name: string) => (Icons as unknown as Record<string, React.ElementType>)[name] || Icons.Circle;

async function getOverview() {
  const now = new Date();
  const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const response = await fetch(`/api/reports/overview?date=${localDate}`, { cache: 'no-store' });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Could not load the operations overview.');
  return body as Overview;
}

export default function Dashboard() {
  const { sessionUser } = useStore();
  const [greeting, setGreeting] = useState('day');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const can = (permission: string) => hasUserPermission(sessionUser, permission);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try { setOverview(await getOverview()); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load the operations overview.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(new Date()));
    setGreeting(hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'night');
    void refresh();
  }, [refresh]);

  const links = nav.filter((item) => item.href !== '/dashboard' && can(navPermissions[item.href]));
  const billing = overview?.billing;
  const invoiced = (billing?.hospitals?.invoiced ?? 0) + (billing?.individual?.invoiced ?? 0);
  const outstanding = (billing?.hospitals?.outstanding ?? 0) + (billing?.individual?.outstanding ?? 0);
  const stats = [
    ...(overview?.hospitalOperations ? [
      { label: 'Hospital meal orders today', value: String(overview.hospitalOperations.orders), icon: Icons.Hospital, hint: `${overview.hospitalOperations.confirmed_orders} confirmed · ${overview.hospitalOperations.fulfilled_orders} fulfilled` },
      { label: 'Hospital quantities fulfilled', value: String(overview.hospitalOperations.fulfilled), icon: Icons.PackageCheck, hint: `${overview.hospitalOperations.confirmed} confirmed of ${overview.hospitalOperations.requested} requested` },
    ] : []),
    ...(overview?.individualOrders ? [{ label: 'Individual orders today', value: String(overview.individualOrders.orders), icon: Icons.ClipboardList, hint: `${overview.individualOrders.active} active · ${overview.individualOrders.delivered} delivered` }] : []),
    ...(billing ? [
      { label: 'Issued invoices', value: money(invoiced), icon: Icons.ReceiptText, hint: `${(billing.hospitals?.invoices ?? 0) + (billing.individual?.invoices ?? 0)} active invoices` },
      { label: 'Outstanding balance', value: money(outstanding), icon: Icons.HandCoins, hint: 'Calculated from posted allocations and reversals' },
    ] : []),
    ...(overview?.procurement ? [{ label: 'Supplier outstanding', value: money(overview.procurement.outstanding), icon: Icons.Truck, hint: `${overview.procurement.purchases} posted purchases` }] : []),
    ...(overview?.cashbook ? [{ label: 'Cashbook balance', value: money(overview.cashbook.balance), icon: Icons.Wallet, hint: 'Includes persisted source transactions and reversals' }] : []),
  ];

  return <>
    <PageHeader title={`Good ${greeting}, welcome back 👋`} subtitle="Your DINEX operations workspace." actions={can('billing.create') && <Link className="btn primary" href="/billing"><Icons.Plus size={17}/> Create new bill</Link>}/>
    <div className="hero"><div><span className="eyebrow">YOUR BUSINESS AT A GLANCE</span><h2>One workspace for food operations.</h2><p>Open only the modules and actions assigned to your staff account.</p>{can('orders.view') && <Link className="hero-action" href="/orders">View orders <Icons.ArrowUpRight size={17}/></Link>}</div><div className="hero-art"><Icons.ChefHat size={94} strokeWidth={1.15}/><div className="art-orbit orbit-one"/><div className="art-orbit orbit-two"/><span className="art-spark spark-one">✦</span><span className="art-spark spark-two">✦</span></div></div>
    {loading ? <LoadingState label="Loading your current PostgreSQL operations…" variant="cards" count={3}/> : error ? <Card className="error-note" role="alert"><b>Could not load dashboard data.</b><p>{error}</p><button className="btn secondary" onClick={() => void refresh()}>Retry</button></Card> : stats.length > 0 ? <div className="stats-grid compact">{stats.map((stat) => <Stat key={stat.label} label={stat.label} value={stat.value} icon={stat.icon} hint={stat.hint}/>)}</div> : <Card className="empty">No operational data is available for your assigned permissions.</Card>}
    <SectionTitle title="Quick access" action={<span className="muted small">Assigned modules</span>}/>
    {links.length ? <div className="module-grid">{links.map((item) => { const Icon = icon(item.icon); return <Link href={item.href} className="module-card" key={item.href}><span className="module-icon"><Icon size={23}/></span><span>{item.label}</span><Icons.ArrowUpRight size={15} className="module-arrow"/></Link>; })}</div> : <Card className="empty">No modules are assigned yet. Ask an administrator to grant access.</Card>}
    {!loading && !error && overview && <Card><SectionTitle title="Data freshness"/><p className="muted small">Summary reflects persisted transactions as of {overview.asOfDate}. Use the module screens for current invoice, order and allocation details.</p><Badge tone="success">PostgreSQL source of truth</Badge></Card>}
  </>;
}
