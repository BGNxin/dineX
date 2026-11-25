'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ClipboardCheck, Plus, RefreshCw, Send, Truck } from 'lucide-react';
import { Badge, Button, Card, Empty, Field, SectionTitle } from '@/components/ui';
import { LoadingState } from '@/components/loading-state';
import { useStore } from '@/lib/store';
import { hasUserPermission } from '@/lib/permissions';
import styles from './hospital-kitchen-board.module.css';

type Centre = { id: string; name: string; active: boolean; activeAssignments: number };
type Allocation = { id: string; centreId: string; centreName: string; assignedQuantity: number; preparedQuantity: number | null; dispatchedQuantity: number | null; acceptedQuantity: number | null };
type Line = { id: string; description: string; confirmedQuantity: number; fulfilledQuantity: number | null; allocations: Allocation[] };
type History = { id: string; action: string; reason: string; actorName: string | null; centreName: string | null; createdAt: string };
type KitchenOrder = { id: string; hospitalName: string; serviceDate: string; mealSlot: string; status: 'confirmed' | 'fulfilled'; note: string; lines: Line[]; history: History[] };
type AllocationDraft = { lineId: string; centreId: string; quantity: string };
type Stage = 'prepared' | 'dispatched' | 'accepted';

async function responseJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'The request could not be completed.');
  return body as T;
}

function today() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const stageLabel: Record<Stage, string> = { prepared: 'Prepared', dispatched: 'Dispatched', accepted: 'Accepted' };

export function HospitalKitchenBoard() {
  const { sessionUser } = useStore();
  const canUpdate = hasUserPermission(sessionUser, 'kitchen.update');
  const [centres, setCentres] = useState<Centre[]>([]);
  const [orders, setOrders] = useState<KitchenOrder[]>([]);
  const [serviceDate, setServiceDate] = useState('');
  const [status, setStatus] = useState<'confirmed' | 'fulfilled'>('confirmed');
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [centreError, setCentreError] = useState('');
  const [notice, setNotice] = useState('');
  const [centreName, setCentreName] = useState('');
  const [assignment, setAssignment] = useState<{ order: KitchenOrder; lines: AllocationDraft[]; reason: string } | null>(null);
  const [stage, setStage] = useState<{ allocation: Allocation; action: Stage; orderId: string; quantity: string; reason: string } | null>(null);

  const loadCentres = useCallback(async () => {
    const result = await fetch('/api/kitchen/centres', { cache: 'no-store' }).then(responseJson<{ centres: Centre[] }>);
    setCentres(result.centres);
    setCentreError('');
  }, []);

  const loadOrders = useCallback(async (nextOffset = 0, append = false) => {
    if (!serviceDate) return;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ serviceDate, status, offset: String(nextOffset) });
      const result = await fetch(`/api/kitchen/hospital-orders?${params}`, { cache: 'no-store' }).then(responseJson<{ orders: KitchenOrder[]; hasMore: boolean; nextOffset: number }>);
      setOrders((current) => append ? [...current, ...result.orders] : result.orders);
      setHasMore(result.hasMore);
      setOffset(result.nextOffset);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load hospital kitchen orders.');
    } finally { setLoading(false); }
  }, [serviceDate, status]);

  useEffect(() => { setServiceDate(today()); }, []);
  useEffect(() => { void loadCentres().catch((cause) => setCentreError(cause instanceof Error ? cause.message : 'Could not load kitchen centres.')); }, [loadCentres]);
  useEffect(() => { void loadOrders(); }, [loadOrders]);

  async function retry() {
    setError('');
    try { await loadCentres(); await loadOrders(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load kitchen data.'); }
  }

  async function createCentre(event: FormEvent) {
    event.preventDefault(); setBusy('centre'); setError(''); setNotice('');
    try {
      await fetch('/api/kitchen/centres', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: centreName }) }).then(responseJson);
      setCentreName(''); await loadCentres(); setNotice('Cooking centre added.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not add cooking centre.'); }
    finally { setBusy(''); }
  }

  async function toggleCentre(centre: Centre) {
    setBusy(`centre:${centre.id}`); setCentreError(''); setNotice('');
    try {
      await fetch(`/api/kitchen/centres/${centre.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active: !centre.active }) }).then(responseJson);
      await loadCentres(); setNotice(`${centre.name} ${centre.active ? 'deactivated' : 'reactivated'}.`);
    } catch (cause) { setCentreError(cause instanceof Error ? cause.message : 'Could not update cooking centre.'); }
    finally { setBusy(''); }
  }

  function openAssignment(order: KitchenOrder) {
    setAssignment({ order, reason: '', lines: order.lines.flatMap((line) => line.allocations.map((allocation) => ({ lineId: line.id, centreId: allocation.centreId, quantity: String(allocation.assignedQuantity) }))) });
  }

  function addCentreLine(lineId: string) {
    const first = centres.find((centre) => centre.active && !assignment?.lines.some((item) => item.lineId === lineId && item.centreId === centre.id));
    if (!first || !assignment) return;
    setAssignment({ ...assignment, lines: [...assignment.lines, { lineId, centreId: first.id, quantity: '' }] });
  }

  async function saveAssignment(event: FormEvent) {
    event.preventDefault(); if (!assignment) return;
    setBusy(assignment.order.id); setError(''); setNotice('');
    try {
      const lines = assignment.order.lines.map((line) => ({ lineId: line.id, centres: assignment.lines.filter((item) => item.lineId === line.id && item.centreId && Number(item.quantity) > 0).map((item) => ({ centreId: item.centreId, quantity: Number(item.quantity) })) }));
      await fetch(`/api/kitchen/hospital-orders/${assignment.order.id}/assignments`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: assignment.reason, lines }) }).then(responseJson);
      setAssignment(null); await loadOrders(); setNotice('Centre quantities saved with an audit entry.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save kitchen assignments.'); }
    finally { setBusy(''); }
  }

  async function saveStage(event: FormEvent) {
    event.preventDefault(); if (!stage) return;
    setBusy(stage.allocation.id); setError(''); setNotice('');
    try {
      const result = await fetch(`/api/kitchen/allocations/${stage.allocation.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stage: stage.action, quantity: Number(stage.quantity), reason: stage.reason }) }).then(responseJson<{ orderStatus: string }>);
      setStage(null); await loadOrders();
      setNotice(result.orderStatus === 'fulfilled' ? 'All centre quantities were accepted. The hospital order is fulfilled; invoice quantities and rates remain a separate manual billing decision.' : `${stageLabel[stage.action]} quantity recorded.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not record kitchen quantity.'); }
    finally { setBusy(''); }
  }

  const activeCentres = centres.filter((centre) => centre.active);

  return <Card className={styles.board}>
    <SectionTitle title="Hospital kitchen flow" action={<Badge tone={status === 'confirmed' ? 'warning' : 'success'}>{status === 'confirmed' ? 'In progress' : 'Fulfilled'}</Badge>}/>
    <p className={styles.help}>Assign each confirmed line across cooking centres, then record prepared, dispatched and accepted quantities. Individual mess orders remain in the shared centre-neutral queue below.</p>
    {error && <div className="error-note" role="alert"><span>{error}</span><Button type="button" variant="secondary" onClick={() => void retry()}><RefreshCw size={15}/> Retry</Button></div>}
    {centreError && <div className="error-note" role="alert"><span>{centreError}</span><Button type="button" variant="secondary" onClick={() => void loadCentres().catch((cause) => setCentreError(cause instanceof Error ? cause.message : 'Could not load cooking centres.'))}><RefreshCw size={15}/> Retry</Button></div>}
    {notice && <div className={styles.notice} role="status">{notice}</div>}

    <div className={styles.setup}>
      <div><b>Cooking centres</b>{!centres.length ? <span>Add a centre to assign hospital meal quantities.</span> : <div className={styles.centreList}>{centres.map((centre) => <span key={centre.id} className={!centre.active ? styles.inactiveCentre : ''}>{centre.name}{centre.activeAssignments ? ` · ${centre.activeAssignments} active` : ''}{canUpdate && <Button type="button" variant="ghost" disabled={Boolean(busy)} onClick={() => void toggleCentre(centre)}>{busy === `centre:${centre.id}` ? 'Saving…' : centre.active ? 'Deactivate' : 'Reactivate'}</Button>}</span>)}</div>}</div>
      {canUpdate && <form onSubmit={(event) => void createCentre(event)}><Field label="Add centre"><input value={centreName} onChange={(event) => setCentreName(event.target.value)} minLength={2} maxLength={100} required placeholder="Centre name"/></Field><Button type="submit" disabled={busy === 'centre' || !centreName.trim()}>{busy === 'centre' ? 'Saving…' : <><Plus size={15}/> Add</>}</Button></form>}
    </div>

    <div className={styles.filters}>
      <Field label="Service date"><input type="date" value={serviceDate} onChange={(event) => { setServiceDate(event.target.value); setOrders([]); setOffset(0); }}/></Field>
      <Field label="Show"><select value={status} onChange={(event) => { setStatus(event.target.value as 'confirmed' | 'fulfilled'); setOrders([]); setOffset(0); }}><option value="confirmed">Orders in progress</option><option value="fulfilled">Fulfilled orders</option></select></Field>
      <Button type="button" variant="secondary" onClick={() => void retry()} disabled={loading}><RefreshCw size={15}/> Refresh</Button>
    </div>

    {loading && !orders.length ? <LoadingState label="Loading hospital kitchen orders"/> : !orders.length ? <Empty title={status === 'confirmed' ? 'No confirmed hospital orders for this date' : 'No fulfilled hospital orders for this date'} description="Choose another service date or review hospital quantity confirmation."/> : <div className={styles.orders}>
      {orders.map((order) => <article className={styles.order} key={order.id}>
        <header><div><h3>{order.hospitalName}</h3><span>{order.serviceDate} · {order.mealSlot}</span></div><Badge tone={order.status === 'fulfilled' ? 'success' : 'warning'}>{order.status}</Badge></header>
        {order.note && <p className={styles.note}>{order.note}</p>}
        {order.lines.map((line) => {
          const assigned = line.allocations.reduce((sum, allocation) => sum + allocation.assignedQuantity, 0);
          const prepared = line.allocations.reduce((sum, allocation) => sum + (allocation.preparedQuantity ?? 0), 0);
          const dispatched = line.allocations.reduce((sum, allocation) => sum + (allocation.dispatchedQuantity ?? 0), 0);
          const accepted = line.allocations.reduce((sum, allocation) => sum + (allocation.acceptedQuantity ?? 0), 0);
          return <section className={styles.line} key={line.id}>
            <div className={styles.lineHeader}><b>{line.description}</b><span>Confirmed {line.confirmedQuantity} · Assigned {assigned} · Prepared {prepared} · Dispatched {dispatched} · Accepted {accepted}</span></div>
            {!line.allocations.length && <p className="muted small">Not assigned yet.</p>}
            {line.allocations.map((allocation) => {
              const action: Stage | null = allocation.preparedQuantity === null ? 'prepared' : allocation.dispatchedQuantity === null ? 'dispatched' : allocation.acceptedQuantity === null ? 'accepted' : null;
              const quantity = allocation.preparedQuantity === null ? allocation.assignedQuantity : allocation.dispatchedQuantity === null ? allocation.preparedQuantity : allocation.dispatchedQuantity;
              return <div className={styles.allocation} key={allocation.id}>
                <div><b>{allocation.centreName}</b><span>Assigned {allocation.assignedQuantity} · Prepared {allocation.preparedQuantity ?? '—'} · Dispatched {allocation.dispatchedQuantity ?? '—'} · Accepted {allocation.acceptedQuantity ?? '—'}</span></div>
                {canUpdate && order.status === 'confirmed' && action && <Button type="button" variant="secondary" onClick={() => setStage({ allocation, action, orderId: order.id, quantity: String(quantity), reason: '' })}>{action === 'prepared' ? <ClipboardCheck size={15}/> : action === 'dispatched' ? <Send size={15}/> : <Truck size={15}/>} Record {stageLabel[action].toLowerCase()}</Button>}
              </div>;
            })}
          </section>;
        })}
        {canUpdate && order.status === 'confirmed' && <div className={styles.actions}><Button type="button" variant="secondary" disabled={!activeCentres.length} onClick={() => openAssignment(order)}><Plus size={15}/> {order.lines.some((line) => line.allocations.length) ? 'Edit centre allocation' : 'Assign cooking centres'}</Button></div>}
        {!!order.history.length && <details className={styles.history}><summary>Kitchen audit history ({order.history.length})</summary>{order.history.map((event) => <div key={event.id}><b>{event.action}{event.centreName ? ` · ${event.centreName}` : ''}</b><span>{event.actorName || 'Former staff'} · {new Date(event.createdAt).toLocaleString()}</span><p>{event.reason}</p></div>)}</details>}
      </article>)}
      {hasMore && <Button type="button" variant="secondary" disabled={loading} onClick={() => void loadOrders(offset, true)}>Load more orders</Button>}
    </div>}

    {assignment && <form className={styles.dialog} onSubmit={(event) => void saveAssignment(event)}>
      <h3>Assign {assignment.order.hospitalName} · {assignment.order.mealSlot}</h3>
      {assignment.order.lines.map((line) => <div className={styles.assignLine} key={line.id}><b>{line.description}<small>Confirmed total: {line.confirmedQuantity} · Assigned now: {assignment.lines.filter((item) => item.lineId === line.id).reduce((sum, item) => sum + (Number(item.quantity) || 0), 0)}</small></b>
        {assignment.lines.filter((item) => item.lineId === line.id).map((item) => <div className={styles.assignInput} key={`${item.lineId}:${item.centreId}`}><Field label="Cooking centre"><select value={item.centreId} onChange={(event) => setAssignment({ ...assignment, lines: assignment.lines.map((value) => value === item ? { ...value, centreId: event.target.value } : value) })}><option value="">Choose centre</option>{activeCentres.map((centre) => <option key={centre.id} value={centre.id}>{centre.name}</option>)}</select></Field><Field label="Quantity"><input type="number" min="1" max="100000" step="1" value={item.quantity} onChange={(event) => setAssignment({ ...assignment, lines: assignment.lines.map((value) => value === item ? { ...value, quantity: event.target.value } : value) })}/></Field><Button type="button" variant="ghost" onClick={() => setAssignment({ ...assignment, lines: assignment.lines.filter((value) => value !== item) })}>Remove</Button></div>)}
        <Button type="button" variant="ghost" disabled={!activeCentres.some((centre) => !assignment.lines.some((item) => item.lineId === line.id && item.centreId === centre.id))} onClick={() => addCentreLine(line.id)}><Plus size={14}/> Split to another centre</Button>
      </div>)}
      <Field label="Assignment reason"><textarea value={assignment.reason} minLength={5} maxLength={500} required onChange={(event) => setAssignment({ ...assignment, reason: event.target.value })}/></Field>
      <div className={styles.actions}><Button type="button" variant="secondary" onClick={() => setAssignment(null)}>Cancel</Button><Button type="submit" disabled={busy === assignment.order.id}>{busy === assignment.order.id ? 'Saving…' : 'Save assignments'}</Button></div>
    </form>}

    {stage && <form className={styles.dialog} onSubmit={(event) => void saveStage(event)}>
      <h3>Record {stageLabel[stage.action].toLowerCase()} quantity</h3><p className="muted small">{stage.allocation.centreName} · Assigned {stage.allocation.assignedQuantity}</p>
      <Field label={`${stageLabel[stage.action]} quantity`}><input type="number" min="0" max={stage.action === 'prepared' ? stage.allocation.assignedQuantity : stage.action === 'dispatched' ? (stage.allocation.preparedQuantity ?? 0) : (stage.allocation.dispatchedQuantity ?? 0)} step="1" required value={stage.quantity} onChange={(event) => setStage({ ...stage, quantity: event.target.value })}/></Field>
      <Field label="Reason / note"><textarea minLength={5} maxLength={500} required value={stage.reason} onChange={(event) => setStage({ ...stage, reason: event.target.value })}/></Field>
      <div className={styles.actions}><Button type="button" variant="secondary" onClick={() => setStage(null)}>Cancel</Button><Button type="submit" disabled={busy === stage.allocation.id}>{busy === stage.allocation.id ? 'Saving…' : `Record ${stageLabel[stage.action].toLowerCase()}`}</Button></div>
    </form>}
  </Card>;
}
