'use client';

import Link from 'next/link';
import { ArrowRight, BellRing, Check, ShoppingBag, Store } from 'lucide-react';
import { useStore } from '@/lib/store';
import { money } from '@/lib/data';
import { PageHeader, Card, Button, Badge, SectionTitle } from '@/components/ui';
import { IndividualKitchenQueue } from '@/components/individual-kitchen-queue';

export default function CloudKitchen(){
  const {store,update}=useStore();
  const move=(id:string,status:string)=>update((s)=>({...s,orders:s.orders.map((order)=>order.id===id?{...order,status}:order)}));
  return <>
    <PageHeader title="Kitchen Operations" subtitle="Process individual mess orders together, regardless of entry channel." actions={<Link className="btn secondary" href="/menu"><Store size={17}/> Manage Public Menu</Link>}/>
    <IndividualKitchenQueue/>
    <div className="stats-grid compact"><Card><span className="muted small">Legacy demo new orders</span><b className="metric">{store.orders.filter((order)=>order.status==='New').length}</b></Card><Card><span className="muted small">Legacy demo preparing</span><b className="metric">{store.orders.filter((order)=>order.status==='Preparing').length}</b></Card><Card><span className="muted small">Legacy demo orders</span><b className="metric">{store.orders.length}</b></Card></div>
    <Card><SectionTitle title="Legacy browser demo orders"/><p className="muted small">These original sample records remain local to this browser. New staff and provider orders use the shared database-backed queue above.</p><div className="record-grid">{store.orders.map((order)=><div className="record-card" key={order.id}><div className="record-top"><span className="module-icon"><ShoppingBag size={22}/></span><div><b>{order.id} · {order.customer}</b><small>{order.items}</small></div><Badge tone={order.status==='New'?'warning':order.status==='Rejected'?'danger':'success'}>{order.status}</Badge></div><div className="record-finance"><div><span className="muted small">Order total</span><b>{money(order.total)}</b></div></div><div className="button-row">{order.status==='New'?<><Button variant="danger" onClick={()=>move(order.id,'Rejected')}>Reject</Button><Button onClick={()=>move(order.id,'Accepted')}><Check size={15}/> Accept</Button></>:order.status==='Accepted'?<Button onClick={()=>move(order.id,'Preparing')}>Start Preparing <ArrowRight size={15}/></Button>:order.status==='Preparing'?<Button onClick={()=>move(order.id,'Ready')}>Mark Ready</Button>:order.status==='Ready'?<Button onClick={()=>move(order.id,'Dispatched')}>Dispatch</Button>:order.status==='Dispatched'?<Button onClick={()=>move(order.id,'Delivered')}>Mark Delivered</Button>:null}</div></div>)}</div></Card>
    <div className="feature-note standalone"><BellRing size={22}/><div><b>Order notifications</b><p>Real-time push notifications and external delivery integrations require the selected provider and its contract.</p></div></div>
  </>;
}
