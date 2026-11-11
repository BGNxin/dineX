'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import * as Icons from 'lucide-react';
import { useStore } from '@/lib/store';
import { money, nav } from '@/lib/data';
import { hasUserPermission, navPermissions } from '@/lib/permissions';
import { Badge, Card, PageHeader, SectionTitle, Stat } from '@/components/ui';

const icon = (name: string) => (Icons as unknown as Record<string, React.ElementType>)[name] || Icons.Circle;

export default function Dashboard() {
  const { store, sessionUser } = useStore();
  const [greeting, setGreeting] = useState('day');
  const can = (permission: string) => hasUserPermission(sessionUser, permission);
  useEffect(() => {
    const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(new Date()));
    setGreeting(hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'night');
  }, []);

  const bills = store.bills.filter((bill) => bill.status === 'active');
  const due = bills.reduce((sum, bill) => sum + bill.total - bill.paid, 0);
  const revenue = bills.reduce((sum, bill) => sum + bill.total, 0);
  const cashIn = store.entries.filter((entry) => entry.kind === 'in' && entry.method === 'cash').reduce((sum, entry) => sum + entry.amount, 0) + bills.filter((bill) => bill.paymentMode === 'cash').reduce((sum, bill) => sum + bill.paid, 0);
  const cashOut = store.entries.filter((entry) => entry.kind === 'out' && entry.method === 'cash').reduce((sum, entry) => sum + entry.amount, 0);
  const links = nav.filter((item) => item.href !== '/dashboard' && can(navPermissions[item.href]));
  const statCount = Number(can('billing.view')) + Number(can('payments.view')) * 2 + Number(can('cashbook.view'));

  return <>
    <PageHeader title={`Good ${greeting}, welcome back 👋`} subtitle="Your DINEX operations workspace." actions={can('billing.create')&&<Link className="btn primary" href="/billing"><Icons.Plus size={17}/> Create new bill</Link>}/>
    <div className="hero"><div><span className="eyebrow">YOUR BUSINESS AT A GLANCE</span><h2>One workspace for food operations.</h2><p>Open only the modules and actions assigned to your staff account.</p>{can('orders.view')&&<Link className="hero-action" href="/orders">View orders <Icons.ArrowUpRight size={17}/></Link>}</div><div className="hero-art"><Icons.ChefHat size={94} strokeWidth={1.15}/><div className="art-orbit orbit-one"/><div className="art-orbit orbit-two"/><span className="art-spark spark-one">✦</span><span className="art-spark spark-two">✦</span></div></div>
    {statCount>0&&<div className="stats-grid compact">
      {can('billing.view')&&<Stat label="Total invoiced · demo data" value={money(revenue)} icon={Icons.IndianRupee} hint="Browser-local bills only"/>}
      {can('payments.view')&&<Stat label="Money to collect · demo data" value={money(due)} icon={Icons.HandCoins} tone="amber" hint="Browser-local bills only"/>}
      {can('payments.view')&&<Stat label="Open local bills" value={String(bills.filter((bill) => bill.total > bill.paid).length)} icon={Icons.ClipboardList} tone="purple" hint="Not the PostgreSQL ledger"/>}
      {can('cashbook.view')&&<Stat label="Cashbook · demo data" value={money(cashIn - cashOut)} icon={Icons.Wallet} tone="blue" hint="Stored in this browser"/>}
    </div>}
    <SectionTitle title="Quick access" action={<span className="muted small">Assigned modules</span>}/>
    {links.length ? <div className="module-grid">{links.map((item) => { const Icon = icon(item.icon); return <Link href={item.href} className="module-card" key={item.href}><span className="module-icon"><Icon size={23}/></span><span>{item.label}</span><Icons.ArrowUpRight size={15} className="module-arrow"/></Link>; })}</div> : <Card className="empty">No modules are assigned yet. Ask an administrator to grant access.</Card>}
    {can('billing.view')&&<Card><SectionTitle title="Recent local bills" action={<Link href="/billing" className="text-link">Open billing</Link>}/><div className="table-scroll"><table><thead><tr><th>Bill</th><th>Customer</th><th>Amount</th><th>Status</th></tr></thead><tbody>{bills.slice(0,5).map((bill) => <tr key={bill.id}><td className="strong">{bill.id}</td><td>{bill.customer}</td><td>{money(bill.total)}</td><td><Badge tone={bill.paid >= bill.total ? 'success' : 'warning'}>{bill.paid >= bill.total ? 'Paid' : 'Due'}</Badge></td></tr>)}</tbody></table></div></Card>}
    <p className="demo-note"><Icons.Info size={15}/> Dashboard figures marked demo data are browser-local examples. The individual-order ledger is shown in its PostgreSQL-backed module.</p>
  </>;
}
