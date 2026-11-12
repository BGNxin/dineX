'use client';
import Link from 'next/link';
import {ClipboardList,Plus} from 'lucide-react';
import {useStore} from '@/lib/store';
import {money} from '@/lib/data';
import {PageHeader,Card,Badge,SectionTitle,Empty} from '@/components/ui';
import {IndividualOrders} from '@/components/individual-orders';

export default function Orders(){
  const {store}=useStore();
  return <>
    <PageHeader title="Orders & Invoices" subtitle="Manage individual mess orders alongside the existing hospital invoice workflow." actions={<Link className="btn primary" href="/billing"><Plus size={17}/> New Bill</Link>}/>
    <IndividualOrders/>
    <Card><SectionTitle title="Existing invoice history"/><div className="table-scroll"><table><thead><tr><th>Invoice</th><th>Customer</th><th>Business</th><th>Items</th><th>Total</th><th>Due</th><th>Status</th></tr></thead><tbody>{store.bills.map(b=><tr key={b.id}><td className="strong">{b.id}</td><td><b>{b.customer}</b><small className="table-sub">{b.phone||'No phone'}</small></td><td className="capitalize">{b.business}</td><td>{b.items.map(i=>i.qty+'× '+i.name).join(', ')}</td><td>{money(b.total)}</td><td>{money(b.total-b.paid)}</td><td><Badge tone={b.status==='void'?'neutral':b.paid>=b.total?'success':'warning'}>{b.status==='void'?'Void':b.paid>=b.total?'Paid':'UDHAAR / DUE'}</Badge></td></tr>)}</tbody></table></div>{!store.bills.length&&<Empty/>}</Card>
    <Card><SectionTitle title="Legacy cloud-kitchen sample orders"/><p className="muted small">These are pre-existing browser demo records. New staff and provider orders appear in the shared individual order queue above.</p><div className="table-scroll"><table><thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Amount</th><th>Status</th></tr></thead><tbody>{store.orders.map(o=><tr key={o.id}><td className="strong">{o.id}</td><td>{o.customer}</td><td>{o.items}</td><td>{money(o.total)}</td><td><Badge tone={o.status==='New'?'warning':'success'}>{o.status}</Badge></td></tr>)}</tbody></table></div></Card>
  </>;
}
