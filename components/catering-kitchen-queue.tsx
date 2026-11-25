'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Badge, Button, Card, Empty, Field, SectionTitle } from '@/components/ui';
import { LoadingState } from '@/components/loading-state';
import { useStore } from '@/lib/store';
import { hasUserPermission } from '@/lib/permissions';

type CateringLine = { fulfillmentId: string; bookingReference: string; bookingId: string; partyName: string; eventDate: string; quoteRevision: number; itemName: string; mealSlot: string; plannedQuantity: number; preparedQuantity: number | null; dispatchedQuantity: number | null; acceptedQuantity: number | null; history: { id: string; action: string; reason: string; actorName: string | null; createdAt: string }[] };
async function responseJson<T>(response: Response): Promise<T> { const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(body.error || 'The request could not be completed.'); return body as T; }
const labels: Record<string, string> = { tea: 'Tea', breakfast: 'Breakfast', lunch: 'Lunch', eveningTea: 'Evening tea', dinner: 'Dinner' };
function localToday() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }

export function CateringKitchenQueue() {
  const { sessionUser } = useStore();
  const canUpdate = hasUserPermission(sessionUser, 'kitchen.update');
  const [items, setItems] = useState<CateringLine[]>([]);
  const [eventDate, setEventDate] = useState(localToday);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [edit, setEdit] = useState<{ line: CateringLine; stage: 'prepared'|'dispatched'|'accepted'; quantity: string; reason: string } | null>(null);
  const refresh = useCallback(async () => {
    setLoading(true); setError('');
    try { const query = eventDate ? `?eventDate=${encodeURIComponent(eventDate)}` : ''; const body = await fetch(`/api/catering/kitchen${query}`, { cache: 'no-store' }).then(responseJson<{items:CateringLine[]}>); setItems(body.items); }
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

  return <Card>
    <SectionTitle title="Event catering kitchen queue" action={<Badge tone="neutral">Slot-aware · no centre assigned</Badge>}/>
    <p className="muted small">Accepted quote lines appear here as planned servings. Prepared, dispatched and accepted quantities are recorded independently; they never become invoice quantities automatically.</p>
    <div className="toolbar"><Field label="Event date"><input type="date" value={eventDate} onChange={(event)=>setEventDate(event.target.value)}/></Field><Button variant="secondary" disabled={loading} onClick={()=>void refresh()}>Refresh</Button></div>
    {notice && <p className="notice" role="status">{notice}</p>}{error && <div className="error-note" role="alert"><p>{error}</p><Button variant="secondary" onClick={()=>void refresh()}>Retry</Button></div>}
    {loading ? <LoadingState label="Loading catering kitchen queue…" variant="rows" count={3}/> : !items.length ? <Empty title="No accepted catering quotes for this date" description="When staff record a client's quote acceptance, its menu lines appear here as kitchen plans."/> : <div className="table-wrap"><table><thead><tr><th>Event / slot</th><th>Dish</th><th>Plan</th><th>Prepared</th><th>Dispatched</th><th>Accepted</th><th>Action</th></tr></thead><tbody>{items.map((line)=>{const stage=line.preparedQuantity===null?'prepared':line.dispatchedQuantity===null?'dispatched':'accepted';return <tr key={line.fulfillmentId}><td><b>{line.bookingReference} · {line.partyName}</b><small className="table-sub">{new Date(`${line.eventDate}T00:00:00`).toLocaleDateString('en-IN')} · {labels[line.mealSlot]} · quote rev {line.quoteRevision}</small></td><td>{line.itemName}</td><td>{line.plannedQuantity}</td><td>{line.preparedQuantity??'—'}</td><td>{line.dispatchedQuantity??'—'}</td><td>{line.acceptedQuantity??'—'}</td><td>{canUpdate&&<Button variant="secondary" disabled={Boolean(saving)} onClick={()=>setEdit({line,stage,quantity:'',reason:''})}>{line.acceptedQuantity===line.plannedQuantity?'Correct history':'Record '+stage}</Button>}</td></tr>;})}</tbody></table></div>}
    {edit&&<form className="editor" onSubmit={(event)=>void save(event)}><SectionTitle title={`${edit.stage[0].toUpperCase()}${edit.stage.slice(1)} · ${edit.line.itemName}`}/><p className="muted small">Planned {edit.line.plannedQuantity}; set this stage count explicitly. Later stages cannot exceed their prior stage.</p><div className="form-grid"><Field label={`${edit.stage} quantity *`}><input type="number" min="0" max={edit.line.plannedQuantity} step="1" required value={edit.quantity} onChange={(event)=>setEdit({...edit,quantity:event.target.value})}/></Field><Field label="Actor note / correction reason *"><input minLength={5} maxLength={500} required value={edit.reason} onChange={(event)=>setEdit({...edit,reason:event.target.value})}/></Field></div><div className="button-row"><Button type="button" variant="secondary" onClick={()=>setEdit(null)}>Cancel</Button><Button disabled={saving===edit.line.fulfillmentId}>{saving?'Saving…':'Save quantity'}</Button></div></form>}
  </Card>;
}
