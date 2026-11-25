'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card, Empty, Field, SectionTitle } from '@/components/ui';
import { LoadingState } from '@/components/loading-state';
import { money } from '@/lib/data';
import { useStore } from '@/lib/store';
import { hasUserPermission } from '@/lib/permissions';

type Customer = { id: string; name: string; phone: string | null };
type CanonicalDish = { id: string; name: string; localName: string; category: string; unitRate: number | null; active: boolean };
type Line = { dishId: string; description: string; quantity: number; unitRate: number };
type IndividualOrder = {
  id:string;order_number:string;customer_id:string;customer_name:string;phone:string|null;source:'staff'|'provider';provider:string|null;provider_order_id:string|null;archived_at:string|null;
  service_date:string;meal_slot:string;status:string;subtotal:number;
  lines:Array<{id:string;dishId:string|null;description:string;quantity:number;unitRate:number;lineTotal:number}>;
  invoice:null|{number:string;total:number;balance:number;paid:number;credited:number;status:string};
};
const mealSlots = [['tea','Tea'],['breakfast','Breakfast'],['lunch','Lunch'],['eveningTea','Evening tea'],['dinner','Dinner']];
const statuses=['New','Accepted','Preparing','Ready','Dispatched','Delivered','Rejected','Cancelled'];
const PAGE=50;
async function responseJson(response:Response){const body=await response.json().catch(()=>({}));if(!response.ok)throw new Error(body.error||'The request could not be completed.');return body;}

function localDate(){const now=new Date();return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;}

export function IndividualOrders(){
  const {sessionUser}=useStore();
  const [dishes,setDishes]=useState<CanonicalDish[]>([]);const [dishError,setDishError]=useState('');
  const [customers,setCustomers]=useState<Customer[]>([]);const [customerQuery,setCustomerQuery]=useState('');const [customersMore,setCustomersMore]=useState(false);const [customersOffset,setCustomersOffset]=useState(0);
  const [orders,setOrders]=useState<IndividualOrder[]>([]);const [ordersMore,setOrdersMore]=useState(false);const [ordersOffset,setOrdersOffset]=useState(0);
  const [ordersLoading,setOrdersLoading]=useState(true);
  const [customerId,setCustomerId]=useState('');const [serviceDate,setServiceDate]=useState(localDate);const [mealSlot,setMealSlot]=useState('lunch');
  const [lines,setLines]=useState<Line[]>([{dishId:'',description:'',quantity:1,unitRate:0}]);const [editingId,setEditingId]=useState('');const [editReason,setEditReason]=useState('');
  const [newCustomer,setNewCustomer]=useState(false);const [customerName,setCustomerName]=useState('');const [phone,setPhone]=useState('');const [possibleMatches,setPossibleMatches]=useState<Customer[]>([]);const [duplicateConfirmed,setDuplicateConfirmed]=useState('');
  const [cancelOrder,setCancelOrder]=useState<IndividualOrder|null>(null);const [cancelReason,setCancelReason]=useState('');
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [notice,setNotice]=useState('');
  const [sourceFilter,setSourceFilter]=useState('');const [statusFilter,setStatusFilter]=useState('');const [dateFilter,setDateFilter]=useState('');const [mealSlotFilter,setMealSlotFilter]=useState('');const [orderQuery,setOrderQuery]=useState('');const [showArchived,setShowArchived]=useState(false);
  const can=(permission:string)=>hasUserPermission(sessionUser,permission);
  const canCreate=can('orders.create');const canUpdate=can('orders.update');const canCancel=can('orders.cancel');const canArchive=can('orders.delete');
  const canBrowseDishes=can('menu.view');

  useEffect(()=>{
    if(!canCreate||!canBrowseDishes)return;
    let active=true;
    void fetch('/api/dishes',{cache:'no-store'}).then(responseJson).then((data)=>{
      if(active)setDishes(data.dishes.filter((dish:CanonicalDish)=>dish.active));
    }).catch((reason)=>{if(active)setDishError(reason instanceof Error?reason.message:'Could not load the dish catalogue.');});
    return()=>{active=false;};
  },[canCreate,canBrowseDishes]);

  const loadCustomers=useCallback(async(query:string,offset=0,append=false)=>{
    const data=await fetch(`/api/customers?q=${encodeURIComponent(query)}&offset=${offset}`,{cache:'no-store'}).then(responseJson);
    setCustomers((current)=>append?[...current,...data.customers]:data.customers);setCustomersMore(data.hasMore);setCustomersOffset(data.nextOffset);
  },[]);
  const loadOrders=useCallback(async(offset=0,append=false)=>{
    const params=new URLSearchParams({offset:String(offset)});if(showArchived)params.set('includeArchived','true');if(sourceFilter)params.set('source',sourceFilter);if(statusFilter)params.set('status',statusFilter);if(dateFilter)params.set('serviceDate',dateFilter);if(mealSlotFilter)params.set('mealSlot',mealSlotFilter);if(orderQuery.trim())params.set('q',orderQuery.trim());
    setOrdersLoading(true);
    try { const data=await fetch(`/api/orders?${params}`,{cache:'no-store'}).then(responseJson);
      setOrders((current)=>append?[...current,...data.orders]:data.orders);setOrdersMore(data.hasMore);setOrdersOffset(data.nextOffset);
    } finally { setOrdersLoading(false); }
  },[sourceFilter,statusFilter,dateFilter,mealSlotFilter,orderQuery,showArchived]);
  useEffect(()=>{if(!canCreate)return;const timer=setTimeout(()=>{void loadCustomers(customerQuery,0).catch((reason)=>setError(reason.message));},250);return()=>clearTimeout(timer);},[customerQuery,loadCustomers,canCreate]);
  useEffect(()=>{const timer=setTimeout(()=>{void loadOrders(0).catch((reason)=>setError(reason.message));},150);return()=>clearTimeout(timer);},[loadOrders]);

  const subtotal=useMemo(()=>lines.reduce((sum,line)=>sum+(Number.isInteger(line.quantity)?line.quantity:0)*(Number.isFinite(line.unitRate)?line.unitRate:0),0),[lines]);
  const dishFor=(id:string):CanonicalDish|undefined=>dishes.find((dish)=>dish.id===id&&dish.active);
  const chooseDish=(index:number,id:string)=>{const dish=dishFor(id);setLines((current)=>current.map((line,i)=>i===index?{...line,dishId:id,description:dish?.name??'',unitRate:dish?.unitRate??0}:line));};
  const updateLine=(index:number,patch:Partial<Line>)=>setLines((current)=>current.map((line,i)=>i===index?{...line,...patch}:line));

  const createCustomer=async(confirmSeparate=false,duplicateOfId='')=>{
    setBusy(true);setError('');setNotice('');
    try{
      const response=await fetch('/api/customers',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:customerName,phone,...(confirmSeparate?{confirmSeparateRecord:true,duplicateOfId}:{})})});
      const body=await response.json().catch(()=>({}));
      if(response.status===409&&Array.isArray(body.possibleMatches)){setPossibleMatches(body.possibleMatches);setDuplicateConfirmed('');return;}
      if(!response.ok)throw new Error(body.error||'Could not save customer.');
      await loadCustomers(customerQuery);setCustomerId(body.customer.id);setCustomerName('');setPhone('');setPossibleMatches([]);setDuplicateConfirmed('');setNewCustomer(false);setNotice('Customer saved for staff order selection.');
    }catch(reason){setError(reason instanceof Error?reason.message:'Could not save customer.');}finally{setBusy(false);}
  };

  const editOrder=(order:IndividualOrder)=>{setEditingId(order.id);setCustomerId(order.customer_id);setServiceDate(order.service_date);setMealSlot(order.meal_slot);setLines(order.lines.map((line)=>({dishId:line.dishId??'',description:line.description,quantity:line.quantity,unitRate:line.unitRate})));setEditReason('');setError('');setNotice('');window.scrollTo({top:0,behavior:'smooth'});};
  const cancelEdit=()=>{setEditingId('');setEditReason('');setLines([{dishId:'',description:'',quantity:1,unitRate:0}]);};
  const saveOrder=async(event:React.FormEvent)=>{
    event.preventDefault();setBusy(true);setError('');setNotice('');
    try{
      if(!customerId)throw new Error('Select a mess customer.');
      const payload={customerId,serviceDate,mealSlot,lines:lines.map((line)=>({dishId:line.dishId||null,description:line.description,quantity:Number(line.quantity),unitRate:Number(line.unitRate)})),...(editingId?{reason:editReason}:{})};
      await fetch(editingId?`/api/orders/${editingId}`:'/api/orders',{method:editingId?'PATCH':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}).then(responseJson);
      cancelEdit();setNotice(editingId?'Order correction saved with an audit record.':'Order saved. It is in the shared kitchen queue.');await loadOrders(0);
    }catch(reason){setError(reason instanceof Error?reason.message:'Could not save order.');}finally{setBusy(false);}
  };
  const confirmCancellation=async()=>{if(!cancelOrder)return;setBusy(true);setError('');try{await fetch(`/api/orders/${cancelOrder.id}/status`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:'Cancelled',reason:cancelReason})}).then(responseJson);setNotice(`${cancelOrder.order_number} cancelled with an audit reason.`);setCancelOrder(null);setCancelReason('');await loadOrders(0);}catch(reason){setError(reason instanceof Error?reason.message:'Could not cancel order.');}finally{setBusy(false);}};
  const archiveOrder=async(order:IndividualOrder)=>{const reason=window.prompt(`Reason for archiving ${order.order_number}?`);if(reason===null)return;if(reason.trim().length<5){setError('Enter an archive reason of at least 5 characters.');return;}try{await fetch(`/api/orders/${order.id}`,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({reason})}).then(responseJson);setNotice(`${order.order_number} archived. Its audit history is retained.`);await loadOrders(0);}catch(cause){setError(cause instanceof Error?cause.message:'Could not archive order.');}};
  const restoreOrder=async(order:IndividualOrder)=>{const reason=window.prompt(`Reason for restoring ${order.order_number}?`);if(reason===null)return;if(reason.trim().length<5){setError('Enter a restore reason of at least 5 characters.');return;}try{await fetch(`/api/orders/${order.id}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reason})}).then(responseJson);setNotice(`${order.order_number} restored.`);await loadOrders(0);}catch(cause){setError(cause instanceof Error?cause.message:'Could not restore order.');}};

  return <div className="stack individual-orders">
    {canCreate&&<Card><SectionTitle title={editingId?'Correct individual mess order':'New individual mess order'} action={<Button type="button" variant="secondary" onClick={()=>{setNewCustomer((current)=>!current);setPossibleMatches([]);}}>{newCustomer?'Choose existing customer':'Add customer'}</Button>}/>
      {newCustomer?<div className="form-grid customer-quick-add"><Field label="Customer name *"><input value={customerName} maxLength={120} onChange={(event)=>setCustomerName(event.target.value)}/></Field><Field label="Contact number (optional)"><input value={phone} maxLength={30} onChange={(event)=>setPhone(event.target.value)}/></Field><div className="button-row"><Button type="button" disabled={busy||customerName.trim().length<2} onClick={()=>void createCustomer()}>Check and save customer</Button></div>
        {possibleMatches.length>0&&<div className="customer-duplicate-warning" role="alert"><b>Possible duplicate customer</b><p>DINEX will not merge records automatically. Select an existing person, or confirm that this is a different person with a similar name or contact number.</p>{possibleMatches.map((match)=><div className="button-row" key={match.id}><span>{match.name} · {match.phone||'No phone'}</span><Button type="button" variant="secondary" onClick={()=>{setCustomerId(match.id);setCustomerName('');setPhone('');setPossibleMatches([]);setNewCustomer(false);}}>Use this customer</Button><Button type="button" variant="ghost" onClick={()=>setDuplicateConfirmed(match.id)}>This is a different person</Button></div>)}{duplicateConfirmed&&<Button type="button" disabled={busy} onClick={()=>void createCustomer(true,duplicateConfirmed)}>Create separate customer record</Button>}</div>}
      </div>:<form onSubmit={saveOrder}>
        <div className="form-grid"><Field label="Search customers"><input value={customerQuery} onChange={(event)=>setCustomerQuery(event.target.value)} placeholder="Name or phone"/></Field><Field label="Customer *"><select required value={customerId} onChange={(event)=>setCustomerId(event.target.value)}><option value="">Select customer</option>{customers.map((customer)=><option value={customer.id} key={customer.id}>{customer.name}{customer.phone?` · ${customer.phone}`:''}</option>)}</select>{customersMore&&<Button type="button" variant="ghost" onClick={()=>void loadCustomers(customerQuery,customersOffset,true)}>Load more customers</Button>}</Field><Field label="Meal date *"><input type="date" required value={serviceDate} onChange={(event)=>setServiceDate(event.target.value)}/></Field><Field label="Meal slot *"><select value={mealSlot} onChange={(event)=>setMealSlot(event.target.value)}>{mealSlots.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></Field></div>
        <div className="order-line-editor"><div className="order-line-heading"><b>Menu items or custom dishes</b><Button type="button" variant="secondary" onClick={()=>setLines((current)=>[...current,{dishId:'',description:'',quantity:1,unitRate:0}])}>Add line</Button></div>
          {dishError&&<p className="error-note" role="alert">The PostgreSQL dish catalogue could not be loaded: {dishError}</p>}
          {canBrowseDishes&&!dishes.length&&!dishError&&<p className="muted small">No active dishes are in the PostgreSQL catalogue yet. You can enter a custom dish below.</p>}
          {!canBrowseDishes&&canCreate&&<p className="muted small">Your role does not have dish catalogue access; enter a custom dish and rate.</p>}
          {lines.map((line,index)=><div className="order-line-row" key={index}><Field label="Menu item"><select value={line.dishId} onChange={(event)=>chooseDish(index,event.target.value)}><option value="">Custom dish</option>{dishes.map((dish)=><option value={dish.id} key={dish.id}>{dish.name}{dish.unitRate===null?'':` · ₹${Number(dish.unitRate).toFixed(2)}`}</option>)}</select></Field><Field label="Dish name *"><input required maxLength={120} value={line.description} onChange={(event)=>updateLine(index,{description:event.target.value})}/></Field><Field label="Quantity *"><input type="number" min="1" max="10000" step="1" required value={line.quantity} onChange={(event)=>updateLine(index,{quantity:Number(event.target.value)})}/></Field><Field label="Rate each (₹) *"><input type="number" min="0.01" max="1000000" step="0.01" required value={line.unitRate||''} onChange={(event)=>updateLine(index,{unitRate:Number(event.target.value)})}/></Field>{lines.length>1&&<Button type="button" variant="ghost" aria-label="Remove dish line" onClick={()=>setLines((current)=>current.filter((_,i)=>i!==index))}>Remove</Button>}</div>)}
        </div>
        {editingId&&<Field label="Correction reason *"><input required minLength={5} maxLength={500} value={editReason} onChange={(event)=>setEditReason(event.target.value)}/></Field>}
        <div className="order-submit-row"><span>Order subtotal <b>{money(subtotal)}</b></span><div className="button-row">{editingId&&<Button type="button" variant="secondary" onClick={cancelEdit}>Stop correcting</Button>}<Button disabled={busy||!customerId||!lines.length}>{busy?'Saving…':editingId?'Save correction':'Save individual order'}</Button></div></div>
      </form>}
    </Card>}
    {error&&<div className="error-note" role="alert">{error}</div>}{notice&&<div className="notice" role="status">{notice}</div>}
    <Card><SectionTitle title="Individual order queue" action={<div className="order-filters"><input aria-label="Search orders" placeholder="Search customer or order" value={orderQuery} onChange={(event)=>setOrderQuery(event.target.value)}/><input aria-label="Filter service date" type="date" value={dateFilter} onChange={(event)=>setDateFilter(event.target.value)}/><select aria-label="Filter meal slot" value={mealSlotFilter} onChange={(event)=>setMealSlotFilter(event.target.value)}><option value="">All meal slots</option>{mealSlots.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select><select aria-label="Filter order source" value={sourceFilter} onChange={(event)=>setSourceFilter(event.target.value)}><option value="">All sources</option><option value="staff">Staff entered</option><option value="provider">External provider</option></select><select aria-label="Filter order status" value={statusFilter} onChange={(event)=>setStatusFilter(event.target.value)}><option value="">All statuses</option>{statuses.map((status)=><option key={status}>{status}</option>)}</select>{canArchive&&<label className="permission-item"><span>Include archived</span><input type="checkbox" checked={showArchived} onChange={(event)=>setShowArchived(event.target.checked)}/></label>}</div>}/>
      {ordersLoading&&!orders.length?<LoadingState label="Loading staff and provider orders…" variant="rows" count={4}/>:!orders.length?<Empty title="No individual orders found" description="Staff-entered and provider orders appear together here."/>:<div className="table-scroll"><table><thead><tr><th>Order</th><th>Customer</th><th>Service</th><th>Items</th><th>Source</th><th>Order status</th><th>Order value</th><th>Invoice balance</th><th>Actions</th></tr></thead><tbody>{orders.map((order)=><tr key={order.id}>
        <td className="strong">{order.order_number}</td><td><b>{order.customer_name}</b><small className="table-sub">{order.phone||'No contact number'}</small></td><td>{order.service_date}<small className="table-sub">{mealSlots.find(([key])=>key===order.meal_slot)?.[1]??order.meal_slot}</small></td><td>{order.lines.map((line)=>`${line.quantity} × ${line.description}`).join(', ')}</td><td><Badge tone={order.source==='provider'?'blue':'neutral'}>{order.source==='provider'?`Provider · ${order.provider}`:'Staff entered'}</Badge>{order.provider_order_id&&<small className="table-sub">Ref {order.provider_order_id}</small>}</td><td><Badge tone={order.archived_at?'neutral':['Delivered','Ready'].includes(order.status)?'success':['Rejected','Cancelled'].includes(order.status)?'danger':'warning'}>{order.archived_at?'Archived':order.status}</Badge></td><td>{money(order.subtotal)}</td><td>{order.invoice?money(order.invoice.balance):'Not invoiced'}</td><td><div className="button-row">{order.archived_at&&canArchive&&<Button type="button" variant="secondary" onClick={()=>void restoreOrder(order)}>Restore</Button>}{!order.archived_at&&canUpdate&&['New','Accepted'].includes(order.status)&&!order.invoice&&<Button type="button" variant="secondary" onClick={()=>editOrder(order)}>Correct</Button>}{!order.archived_at&&canCancel&&['New','Accepted'].includes(order.status)&&(!order.invoice||(order.invoice.paid===0&&order.invoice.credited>=order.invoice.total))&&<Button type="button" variant="danger" onClick={()=>{setCancelOrder(order);setCancelReason('');}}>Cancel</Button>}{!order.archived_at&&canArchive&&['New','Accepted'].includes(order.status)&&!order.invoice&&<Button type="button" variant="danger" onClick={()=>void archiveOrder(order)}>Archive</Button>}</div></td>
      </tr>)}</tbody></table></div>}
      {ordersMore&&<Button type="button" variant="secondary" onClick={()=>void loadOrders(ordersOffset,true)}>Load more orders</Button>}
      {cancelOrder&&<div className="invoice-confirm"><h3>Cancel {cancelOrder.order_number}?</h3><p>This will close the order and append an audit event. Invoiced or prepared orders need a separate owner review.</p><Field label="Reason *"><input value={cancelReason} minLength={5} maxLength={500} onChange={(event)=>setCancelReason(event.target.value)}/></Field><div className="button-row"><Button type="button" variant="secondary" onClick={()=>setCancelOrder(null)}>Keep order</Button><Button type="button" variant="danger" disabled={busy||cancelReason.trim().length<5} onClick={()=>void confirmCancellation()}>Confirm cancellation</Button></div></div>}
    </Card>
  </div>;
}
