'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Badge, Button, Card, Empty, Field, SectionTitle } from '@/components/ui';
import { LoadingState } from '@/components/loading-state';
import { useStore } from '@/lib/store';
import { hasUserPermission } from '@/lib/permissions';

type CateringAssignment = { assignmentId: string; centreId: string; centreName: string; plannedQuantity: number; preparedQuantity: number | null; dispatchedQuantity: number | null; acceptedQuantity: number | null };
type CateringLine = { fulfillmentId: string; bookingReference: string; bookingId: string; partyName: string; eventDate: string; quoteRevision: number; itemName: string; mealSlot: string; plannedQuantity: number; preparedQuantity: number | null; dispatchedQuantity: number | null; acceptedQuantity: number | null; assignments: CateringAssignment[]; history: { id: string; action: string; reason: string; actorName: string | null; createdAt: string }[] };
type Centre = { id: string; name: string };
async function responseJson<T>(response: Response): Promise<T> { const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(body.error || 'The request could not be completed.'); return body as T; }
const labels: Record<string, string> = { tea: 'Tea', breakfast: 'Breakfast', lunch: 'Lunch', eveningTea: 'Evening tea', dinner: 'Dinner' };
function localToday() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }

export function CateringKitchenQueue() {
  const { sessionUser } = useStore();
  const canUpdate = hasUserPermission(sessionUser, 'kitchen.update');
  const [items, setItems] = useState<CateringLine[]>([]);
  const [centres, setCentres] = useState<Centre[]>([]);
  const [eventDate, setEventDate] = useState(localToday);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [edit, setEdit] = useState<{ line: CateringLine; stage: 'prepared'|'dispatched'|'accepted'; quantity: string; reason: string } | null>(null);
  const [routing, setRouting] = useState<{ line: CateringLine; assignments: { centreId: string; quantity: string }[]; reason: string } | null>(null);
  const refresh = useCallback(async () => {
    setLoading(true); setError('');
    try { const query = eventDate ? `?eventDate=${encodeURIComponent(eventDate)}` : ''; const body = await fetch(`/api/catering/kitchen${query}`, { cache: 'no-store' }).then(responseJson<{items:CateringLine[];centres:Centre[]}>); setItems(body.items);setCentres(body.centres); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load catering kitchen work.'); }
    finally { setLoading(false); }
  }, [eventDate]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function save(event: FormEvent) {
    event.preventDefault(); if (!edit) return; setSaving(edit.line.fulfillmentId); setError(''); setNotice('');
    try { await fetch(`/api/catering/fulfillment/${edit.line.fulfillmentId}`, { method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({stage:edit.stage,quantity:Number(edit.quantity),reason:edit.reason}) }).then(responseJson); setNotice(`${edit.stage} quantity saved with actor and reason history.`); setEdit(null); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update catering kitchen quantities.'); }
    finally { setSaving(''); }
  }

  async function saveRouting(event: FormEvent) {
    event.preventDefault();if(!routing)return;setSaving(routing.line.fulfillmentId);setError('');setNotice('');
    try { const assignments=routing.assignments.filter(item=>item.centreId&&item.quantity).map(item=>({centreId:item.centreId,quantity:Number(item.quantity)}));const result=await fetch(`/api/catering/fulfillment/${routing.line.fulfillmentId}/assignments`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({assignments,reason:routing.reason})}).then(responseJson<{unassignedQuantity:number}>);setNotice(`Kitchen centres assigned. ${result.unassignedQuantity} servings remain unassigned.`);setRouting(null);await refresh(); }
    catch(cause){setError(cause instanceof Error?cause.message:'Could not assign kitchen centres.');}
    finally{setSaving('');}
  }

  return <Card>
    <SectionTitle title="Event catering kitchen queue" action={<Badge tone="neutral">Centre routing</Badge>}/>
    <p className="muted small">Accepted quote lines appear as planned servings. Assign each plan across active cooking centres before work starts. Prepared, dispatched and accepted quantities remain separate and never become invoice quantities automatically.</p>
    <div className="toolbar"><Field label="Event date"><input type="date" value={eventDate} onChange={(event)=>setEventDate(event.target.value)}/></Field><Button variant="secondary" disabled={loading} onClick={()=>void refresh()}>Refresh</Button></div>
    {notice && <p className="notice" role="status">{notice}</p>}{error && <div className="error-note" role="alert"><p>{error}</p><Button variant="secondary" onClick={()=>void refresh()}>Retry</Button></div>}
    {loading ? <LoadingState label="Loading catering kitchen queue…" variant="rows" count={3}/> : !items.length ? <Empty title="No accepted catering quotes for this date" description="When staff record a client's quote acceptance, its menu lines appear here as kitchen plans."/> : <div className="table-wrap"><table><thead><tr><th>Event / slot</th><th>Dish</th><th>Plan</th><th>Prepared</th><th>Dispatched</th><th>Accepted</th><th>Assigned centres</th><th>Action</th></tr></thead><tbody>{items.map((line)=>{const stage=line.preparedQuantity===null?'prepared':line.dispatchedQuantity===null?'dispatched':'accepted';const assigned=line.assignments.reduce((sum,row)=>sum+row.plannedQuantity,0);return <tr key={line.fulfillmentId}><td><b>{line.bookingReference} · {line.partyName}</b><small className="table-sub">{new Date(`${line.eventDate}T00:00:00`).toLocaleDateString('en-IN')} · {labels[line.mealSlot]} · quote rev {line.quoteRevision}</small></td><td>{line.itemName}</td><td>{line.plannedQuantity}</td><td>{line.preparedQuantity??'—'}</td><td>{line.dispatchedQuantity??'—'}</td><td>{line.acceptedQuantity??'—'}</td><td>{line.assignments.length?line.assignments.map(row=><small key={row.assignmentId} className="table-sub">{row.centreName}: {row.plannedQuantity}</small>):<Badge tone="warning">Unassigned</Badge>}{assigned<line.plannedQuantity&&<small className="table-sub">Unassigned {line.plannedQuantity-assigned}</small>}</td><td>{canUpdate&&<div className="button-row"><Button variant="secondary" disabled={Boolean(saving)} onClick={()=>setEdit({line,stage,quantity:'',reason:''})}>{line.acceptedQuantity===line.plannedQuantity?'Correct history':'Record '+stage}</Button><Button variant="ghost" disabled={Boolean(saving)||!centres.length||line.preparedQuantity!==null} onClick={()=>setRouting({line,assignments:line.assignments.map(row=>({centreId:row.centreId,quantity:String(row.plannedQuantity)})),reason:''})}>Assign centres</Button></div>}</td></tr>;})}</tbody></table></div>}
    {edit&&<form className="editor" onSubmit={(event)=>void save(event)}><SectionTitle title={`${edit.stage[0].toUpperCase()}${edit.stage.slice(1)} · ${edit.line.itemName}`}/><p className="muted small">Planned {edit.line.plannedQuantity}; set this stage count explicitly. Later stages cannot exceed their prior stage.</p><div className="form-grid"><Field label={`${edit.stage} quantity *`}><input type="number" min="0" max={edit.line.plannedQuantity} step="1" required value={edit.quantity} onChange={(event)=>setEdit({...edit,quantity:event.target.value})}/></Field><Field label="Actor note / correction reason *"><input minLength={5} maxLength={500} required value={edit.reason} onChange={(event)=>setEdit({...edit,reason:event.target.value})}/></Field></div><div className="button-row"><Button type="button" variant="secondary" onClick={()=>setEdit(null)}>Cancel</Button><Button disabled={saving===edit.line.fulfillmentId}>{saving?'Saving…':'Save quantity'}</Button></div></form>}
    {routing&&<form className="editor" onSubmit={event=>void saveRouting(event)}><SectionTitle title={`Assign centres · ${routing.line.itemName}`}/><p className="muted small">Accepted plan: {routing.line.plannedQuantity}. Active assignments may sum to less than the plan; the remainder stays explicitly unassigned. Routing locks once kitchen progress is recorded.</p>{routing.assignments.map((assignment,index)=><div className="form-grid" key={index}><Field label="Cooking centre *"><select required value={assignment.centreId} onChange={event=>setRouting({...routing,assignments:routing.assignments.map((row,i)=>i===index?{...row,centreId:event.target.value}:row)})}><option value="">Choose centre</option>{centres.map(centre=><option key={centre.id} value={centre.id}>{centre.name}</option>)}</select></Field><Field label="Planned servings *"><input type="number" min="1" max={routing.line.plannedQuantity} step="1" required value={assignment.quantity} onChange={event=>setRouting({...routing,assignments:routing.assignments.map((row,i)=>i===index?{...row,quantity:event.target.value}:row)})}/></Field><Button type="button" variant="ghost" onClick={()=>setRouting({...routing,assignments:routing.assignments.filter((_,i)=>i!==index)})}>Remove</Button></div>)}<div className="button-row"><Button type="button" variant="secondary" disabled={routing.assignments.length>=centres.length} onClick={()=>setRouting({...routing,assignments:[...routing.assignments,{centreId:'',quantity:''}]})}>Add centre</Button><Field label="Assignment reason *"><input minLength={5} maxLength={500} required value={routing.reason} onChange={event=>setRouting({...routing,reason:event.target.value})}/></Field><Button type="button" variant="secondary" onClick={()=>setRouting(null)}>Cancel</Button><Button disabled={Boolean(saving)}>{saving?'Saving…':'Save centre routing'}</Button></div></form>}
  </Card>;
}
