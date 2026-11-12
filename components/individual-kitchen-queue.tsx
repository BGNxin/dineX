'use client';

import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { Badge, Button, Card, Empty, SectionTitle } from '@/components/ui';
import { money } from '@/lib/data';
import { useStore } from '@/lib/store';
import { hasUserPermission } from '@/lib/permissions';

type QueueOrder={id:string;order_number:string;customer_name:string;source:'staff'|'provider';provider:string|null;service_date:string;meal_slot:string;status:string;subtotal:number;lines:Array<{quantity:number;description:string}>};
const next:Record<string,{status:string;label:string}[]>={New:[{status:'Rejected',label:'Reject'},{status:'Accepted',label:'Accept'}],Accepted:[{status:'Preparing',label:'Start preparing'}],Preparing:[{status:'Ready',label:'Mark ready'}],Ready:[{status:'Dispatched',label:'Dispatch'}],Dispatched:[{status:'Delivered',label:'Mark delivered'}]};
async function responseJson(response:Response){const body=await response.json().catch(()=>({}));if(!response.ok)throw new Error(body.error||'The request could not be completed.');return body;}

export function IndividualKitchenQueue(){
  const {store,sessionUser}=useStore();const [orders,setOrders]=useState<QueueOrder[]>([]);const [error,setError]=useState('');const [busy,setBusy]=useState('');const [hasMore,setHasMore]=useState(false);const [offset,setOffset]=useState(0);
  const canChangeStatus=(status:string)=>hasUserPermission(sessionUser,['Preparing','Ready','Dispatched','Delivered'].includes(status)?'kitchen.update':'orders.update');
  const refresh=useCallback(async(nextOffset=0,append=false)=>{const data=await fetch(`/api/orders?activeOnly=true&offset=${nextOffset}`,{cache:'no-store'}).then(responseJson);setOrders((current)=>append?[...current,...data.orders]:data.orders);setHasMore(data.hasMore);setOffset(data.nextOffset);},[]);
  useEffect(()=>{void refresh().catch((e)=>setError(e.message));},[refresh]);
  const change=async(order:QueueOrder,status:string)=>{setBusy(order.id);setError('');try{await fetch(`/api/orders/${order.id}/status`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({status})}).then(responseJson);await refresh();}catch(e){setError(e instanceof Error?e.message:'Could not update the order.');}finally{setBusy('');}};
  return <Card className="individual-kitchen-queue"><SectionTitle title="Shared individual mess queue" action={<Badge>{orders.length}{hasMore?'+':''} active</Badge>}/>
    <p className="muted small">Kitchen-centre assignment is deferred; this is a shared operational queue with no centre ownership.</p>
    {error&&<div className="error-note" role="alert">{error}</div>}
    {!orders.length?<Empty title="No individual orders in the queue" description="Staff-entered and provider-originated orders use this same kitchen status flow."/>:<div className="record-grid">{orders.map((order)=><div className="record-card" key={order.id}>
      <div className="record-top"><div><b>{order.order_number} · {order.customer_name}</b><small>{order.service_date} · {order.meal_slot}</small></div><Badge tone={order.status==='Ready'?'success':'warning'}>{order.status}</Badge></div>
      <div className="record-top"><Badge tone={order.source==='provider'?'blue':'neutral'}>{order.source==='provider'?`Provider · ${order.provider}`:'Staff entered'}</Badge></div>
      <p>{order.lines.map((line)=>`${line.quantity} × ${line.description}`).join(', ')}</p><div className="record-finance"><div><span className="muted small">Order value</span><b>{money(order.subtotal)}</b></div></div>
      {next[order.status]?.some((action)=>canChangeStatus(action.status))&&<div className="button-row">{next[order.status].filter((action)=>canChangeStatus(action.status)).map((action)=><Button key={action.status} type="button" disabled={busy===order.id} variant={action.status==='Rejected'?'danger':'primary'} onClick={()=>void change(order,action.status)}>{action.status==='Accepted'&&<Check size={15}/>} {action.label}{['Preparing','Ready','Dispatched','Delivered'].includes(action.status)&&<ArrowRight size={15}/>}</Button>)}</div>}
    </div>)}</div>}{hasMore&&<Button type="button" variant="secondary" onClick={()=>void refresh(offset,true)}>Load more active orders</Button>}
  </Card>;
}
