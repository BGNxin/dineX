'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Hospital as HospitalIcon, MapPin, Plus, Search, Pencil, Power, ClipboardCheck, History, X } from 'lucide-react';
import { Badge, Button, Card, Empty, Field, PageHeader, SectionTitle } from '@/components/ui';
import { LoadingState } from '@/components/loading-state';
import { hasUserPermission } from '@/lib/permissions';
import { useStore } from '@/lib/store';
import styles from './hospital-operations.module.css';

type Hospital = { id: string; name: string; contact: string; location: string; active: boolean; createdAt?: string; updatedAt?: string };
type OrderLine = { id: string; dishId: string | null; description: string; requestedQuantity: number; confirmedQuantity: number | null; fulfilledQuantity: number | null };
type Order = { id: string; hospitalId: string; hospitalName: string; serviceDate: string; mealSlot: string; status: 'draft' | 'confirmed' | 'fulfilled' | 'cancelled'; note: string; confirmedAt: string | null; fulfilledAt: string | null; lines: OrderLine[] };
type Dish = { id: string; name: string };
type Event = { id: string; action: string; reason: string; actorName: string | null; createdAt: string; changes: Record<string, unknown> };
type MealLineInput = { lineId?: string; dishId: string; description: string; requestedQuantity: string; confirmedQuantity: string; fulfilledQuantity: string };
type ActionState = { order: Order; action: 'edit' | 'confirm' | 'correct' | 'fulfill' | 'cancel'; reason: string; note: string; lines: MealLineInput[] };

const slots = [
  ['tea', 'Tea'], ['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['eveningTea', 'Evening Tea'], ['dinner', 'Dinner'],
] as const;

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Request failed.');
  return body as T;
}

function localToday() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function statusTone(status: Order['status']) {
  return status === 'fulfilled' ? 'success' : status === 'confirmed' ? 'warning' : status === 'cancelled' ? 'danger' : 'neutral';
}

function statusLabel(status: Order['status']) {
  return status[0].toUpperCase() + status.slice(1);
}

export default function HospitalOperations() {
  const { sessionUser } = useStore();
  const can = (permission: string) => hasUserPermission(sessionUser, permission);
  const canCreateHospital = can('hospitals.create');
  const canUpdateHospital = can('hospitals.update');
  const canCreateOrder = can('catering.create');
  const canUpdateOrder = can('catering.update');
  const canCancelOrder = can('catering.cancel');
  const canViewDishes = can('menu.view');

  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [hospitalQuery, setHospitalQuery] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [hospitalOffset, setHospitalOffset] = useState(0);
  const [hospitalHasMore, setHospitalHasMore] = useState(false);
  const [search, setSearch] = useState('');
  const [form, setForm] = useState({ id: '', name: '', contact: '', location: '' });
  const [showHospitalForm, setShowHospitalForm] = useState(false);
  const [selectedHospital, setSelectedHospital] = useState('');
  const [serviceDate, setServiceDate] = useState('');
  const [orders, setOrders] = useState<Order[]>([]);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [newOrder, setNewOrder] = useState<{ mealSlot: string; note: string; lines: MealLineInput[] } | null>(null);
  const [action, setAction] = useState<ActionState | null>(null);
  const [history, setHistory] = useState<Record<string, Event[]>>({});
  const [expandedHistory, setExpandedHistory] = useState<string | null>(null);
  const [loadingHospitals, setLoadingHospitals] = useState(true);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadHospitals = useCallback(async (offset = 0, append = false, q = hospitalQuery, inactive = includeInactive) => {
    setLoadingHospitals(true);
    setError('');
    try {
      const params = new URLSearchParams({ offset: String(offset) });
      if (q.trim()) params.set('q', q.trim());
      if (inactive && canUpdateHospital) params.set('includeInactive', 'true');
      const result = await readJson<{ hospitals: Hospital[]; hasMore: boolean; nextOffset: number }>(await fetch(`/api/hospitals?${params}`, { cache: 'no-store' }));
      setHospitals((previous) => append ? [...previous, ...result.hospitals] : result.hospitals);
      setHospitalHasMore(result.hasMore);
      setHospitalOffset(offset);
      if (!append && offset === 0 && !result.hospitals.some((hospital) => hospital.id === selectedHospital && hospital.active)) {
        setSelectedHospital(result.hospitals.find((hospital) => hospital.active)?.id || '');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load hospitals.');
    } finally {
      setLoadingHospitals(false);
    }
  }, [canUpdateHospital, hospitalQuery, includeInactive, selectedHospital]);

  useEffect(() => { setServiceDate(localToday()); }, []);
  useEffect(() => { void loadHospitals(); }, [loadHospitals]);

  useEffect(() => {
    if (!canViewDishes) return;
    let alive = true;
    void fetch('/api/dishes', { cache: 'no-store' }).then(readJson<{ dishes: Dish[] }>).then((result) => { if (alive) setDishes(result.dishes); }).catch(() => { if (alive) setDishes([]); });
    return () => { alive = false; };
  }, [canViewDishes]);

  const refreshOrders = useCallback(async () => {
    if (!selectedHospital || !serviceDate) { setOrders([]); return; }
    setLoadingOrders(true);
    try {
      const params = new URLSearchParams({ hospitalId: selectedHospital, serviceDate });
      const result = await readJson<{ orders: Order[] }>(await fetch(`/api/hospital-orders?${params}`, { cache: 'no-store' }));
      setOrders(result.orders);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load hospital meal orders.');
    } finally {
      setLoadingOrders(false);
    }
  }, [selectedHospital, serviceDate]);

  useEffect(() => { void refreshOrders(); }, [refreshOrders]);

  const activeHospitals = useMemo(() => hospitals.filter((hospital) => hospital.active), [hospitals]);
  const orderBySlot = useMemo(() => new Map(orders.map((order) => [order.mealSlot, order])), [orders]);

  function startHospitalEdit(hospital: Hospital) {
    setForm({ id: hospital.id, name: hospital.name, contact: hospital.contact, location: hospital.location });
    setShowHospitalForm(true);
  }

  async function saveHospital(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(''); setNotice('');
    try {
      const editing = Boolean(form.id);
      const response = await fetch(editing ? `/api/hospitals/${form.id}` : '/api/hospitals', {
        method: editing ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.name, contact: form.contact, location: form.location }),
      });
      await readJson(response);
      setForm({ id: '', name: '', contact: '', location: '' }); setShowHospitalForm(false);
      setNotice(editing ? 'Hospital details updated.' : 'Hospital registered.');
      await loadHospitals(0, false, hospitalQuery, includeInactive);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save hospital.'); }
    finally { setBusy(false); }
  }

  async function toggleHospital(hospital: Hospital) {
    setBusy(true); setError(''); setNotice('');
    try {
      await readJson(await fetch(`/api/hospitals/${hospital.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active: !hospital.active }) }));
      setNotice(hospital.active ? 'Hospital deactivated. Existing order history is retained.' : 'Hospital reactivated.');
      await loadHospitals(0, false, hospitalQuery, includeInactive);
      if (hospital.active && selectedHospital === hospital.id) setSelectedHospital('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update hospital status.'); }
    finally { setBusy(false); }
  }

  function openNewOrder(mealSlot: string) {
    setAction(null);
    setNewOrder({ mealSlot, note: '', lines: [{ dishId: '', description: '', requestedQuantity: '', confirmedQuantity: '', fulfilledQuantity: '' }] });
  }

  function openOrderAction(order: Order, nextAction: ActionState['action']) {
    const lines = order.lines.map((line) => ({
      lineId: line.id, dishId: line.dishId || '', description: line.description,
      requestedQuantity: nextAction === 'confirm' ? '' : String(line.requestedQuantity),
      confirmedQuantity: nextAction === 'confirm' ? '' : line.confirmedQuantity === null ? '' : String(line.confirmedQuantity),
      fulfilledQuantity: '',
    }));
    setNewOrder(null);
    setAction({ order, action: nextAction, reason: '', note: order.note, lines });
  }

  async function createDailyOrder(event: FormEvent) {
    event.preventDefault();
    if (!newOrder || !selectedHospital) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const lines = newOrder.lines.map((line) => ({ dishId: line.dishId || null, description: line.description || dishes.find((dish) => dish.id === line.dishId)?.name || '', requestedQuantity: Number(line.requestedQuantity) }));
      await readJson(await fetch('/api/hospital-orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hospitalId: selectedHospital, serviceDate, mealSlot: newOrder.mealSlot, note: newOrder.note, lines }) }));
      setNewOrder(null); setNotice(`${slots.find(([key]) => key === newOrder.mealSlot)?.[1] || newOrder.mealSlot} order recorded.`);
      await refreshOrders();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not create meal order.'); }
    finally { setBusy(false); }
  }

  async function saveOrderAction(event: FormEvent) {
    event.preventDefault();
    if (!action) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const { order, action: kind } = action;
      let url = `/api/hospital-orders/${order.id}`;
      let method = 'PATCH';
      let body: Record<string, unknown>;
      if (kind === 'edit') body = { reason: action.reason, note: action.note, lines: action.lines.map((line) => ({ dishId: line.dishId || null, description: line.description, requestedQuantity: Number(line.requestedQuantity) })) };
      else if (kind === 'confirm') { url += '/confirm'; method = 'POST'; body = { reason: action.reason, lines: action.lines.map((line) => ({ lineId: line.lineId, confirmedQuantity: Number(line.confirmedQuantity) })) }; }
      else if (kind === 'correct') { url += '/quantities'; body = { reason: action.reason, lines: action.lines.map((line) => ({ lineId: line.lineId, requestedQuantity: Number(line.requestedQuantity), confirmedQuantity: Number(line.confirmedQuantity) })) }; }
      else if (kind === 'fulfill') { url += '/fulfill'; method = 'POST'; body = { reason: action.reason, lines: action.lines.map((line) => ({ lineId: line.lineId, fulfilledQuantity: Number(line.fulfilledQuantity) })) }; }
      else { url += '/cancel'; method = 'POST'; body = { reason: action.reason }; }
      await readJson(await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
      setNotice(kind === 'cancel' ? 'Order cancelled; its history has been retained.' : kind === 'fulfill' ? 'Fulfilled quantities recorded.' : kind === 'correct' ? 'Quantity correction saved with an audit entry.' : kind === 'confirm' ? 'Confirmed quantities recorded.' : 'Draft order updated.');
      setAction(null);
      await refreshOrders();
      if (expandedHistory === order.id) await loadOrderHistory(order.id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update hospital order.'); }
    finally { setBusy(false); }
  }

  async function loadOrderHistory(orderId: string) {
    try {
      const result = await readJson<{ history: Event[] }>(await fetch(`/api/hospital-orders/${orderId}`, { cache: 'no-store' }));
      setHistory((previous) => ({ ...previous, [orderId]: result.history }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load order history.'); }
  }

  async function toggleHistory(orderId: string) {
    if (expandedHistory === orderId) { setExpandedHistory(null); return; }
    setExpandedHistory(orderId);
    await loadOrderHistory(orderId);
  }

  const actionTitle = action?.action === 'edit' ? 'Edit draft order' : action?.action === 'confirm' ? 'Confirm quantities' : action?.action === 'correct' ? 'Correct confirmed quantities' : action?.action === 'fulfill' ? 'Record fulfilled quantities' : 'Cancel order';

  return <>
    <PageHeader title="Hospitals" subtitle="Manage hospital records and daily meal-slot orders." actions={canCreateHospital ? <Button onClick={() => { setForm({ id: '', name: '', contact: '', location: '' }); setShowHospitalForm((value) => !value); }}> <Plus size={17}/> Add Hospital</Button> : undefined}/>
    {error && <p className="error-note" role="alert">{error}</p>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}

    {showHospitalForm && <Card className="editor">
      <SectionTitle title={form.id ? 'Edit hospital' : 'Register hospital'} action={<Button variant="ghost" aria-label="Close hospital form" onClick={() => setShowHospitalForm(false)}><X size={17}/></Button>}/>
      <form onSubmit={(event) => void saveHospital(event)}>
        <div className="form-grid">
          <Field label="Hospital name *"><input required minLength={2} maxLength={160} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })}/></Field>
          <Field label="Contact number"><input maxLength={120} value={form.contact} onChange={(event) => setForm({ ...form, contact: event.target.value })}/></Field>
          <Field label="Location"><input maxLength={160} value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })}/></Field>
        </div>
        <div className="button-row"><Button type="button" variant="secondary" onClick={() => setShowHospitalForm(false)}>Cancel</Button><Button type="submit" disabled={busy || !form.name.trim()}>{busy ? 'Saving…' : form.id ? 'Save changes' : 'Save Hospital'}</Button></div>
      </form>
    </Card>}

    <Card>
      <div className="toolbar">
        <h2>Hospital locations</h2>
        <form className={styles.search} onSubmit={(event) => { event.preventDefault(); setHospitalQuery(search); void loadHospitals(0, false, search, includeInactive); }}>
          <label className="search-input"><Search size={16}/><input aria-label="Search hospitals" placeholder="Search hospitals" value={search} onChange={(event) => setSearch(event.target.value)}/></label>
          <Button type="submit" variant="secondary">Search</Button>
        </form>
      </div>
      {canUpdateHospital && <label className={styles.inactiveToggle}><input type="checkbox" checked={includeInactive} onChange={(event) => { setIncludeInactive(event.target.checked); void loadHospitals(0, false, hospitalQuery, event.target.checked); }}/> Include inactive hospitals</label>}
      {loadingHospitals && !hospitals.length ? <LoadingState label="Loading hospital records…" variant="cards" count={3}/> : !hospitals.length ? <Empty title="No hospitals found" description={hospitalQuery ? 'Try a different search.' : 'Register a hospital to begin recording daily meal orders.'}/> : <div className="record-grid">
        {hospitals.map((hospital) => <div className="record-card" key={hospital.id}>
          <div className="record-top"><span className="module-icon"><HospitalIcon size={23}/></span><div><b>{hospital.name}</b><small><MapPin size={12}/> {hospital.location || 'Location not set'}</small><small>{hospital.contact || 'No contact recorded'}</small></div><Badge tone={hospital.active ? 'success' : 'neutral'}>{hospital.active ? 'Active' : 'Inactive'}</Badge></div>
          <div className={styles.hospitalActions}>{canUpdateHospital && <Button variant="secondary" onClick={() => startHospitalEdit(hospital)}><Pencil size={15}/> Edit</Button>}{canUpdateHospital && <Button variant={hospital.active ? 'danger' : 'secondary'} disabled={busy} onClick={() => void toggleHospital(hospital)}><Power size={15}/>{hospital.active ? 'Deactivate' : 'Reactivate'}</Button>}<Link className="btn secondary" href="/billing">Hospital billing</Link></div>
        </div>)}
      </div>}
      {hospitalHasMore && <div className={styles.loadMore}><Button variant="secondary" disabled={loadingHospitals} onClick={() => void loadHospitals(hospitalOffset + 50, true)}>{loadingHospitals ? 'Loading…' : 'Load more hospitals'}</Button></div>}
    </Card>

    <Card>
      <SectionTitle title="Daily meal orders"/>
      <p className="muted small">Requested, confirmed and fulfilled quantities stay separate. Each hospital has at most one order per meal slot and service date.</p>
      <div className="form-grid">
        <Field label="Hospital"><select value={selectedHospital} onChange={(event) => setSelectedHospital(event.target.value)}><option value="">Choose active hospital</option>{activeHospitals.map((hospital) => <option key={hospital.id} value={hospital.id}>{hospital.name}</option>)}</select></Field>
        <Field label="Service date"><input type="date" value={serviceDate} onChange={(event) => setServiceDate(event.target.value)}/></Field>
      </div>
      {!activeHospitals.length && <Empty title="No active hospital" description="Add or reactivate a hospital before recording meal orders."/>}
      {loadingOrders && <LoadingState label="Loading daily meal orders…" variant="rows" count={3}/>}
      {selectedHospital && serviceDate && <div className={styles.slotList}>
        {slots.map(([key, label]) => {
          const order = orderBySlot.get(key);
          return <section className={styles.slot} key={key}>
            <div className={styles.slotHeading}><div><b>{label}</b><small>{order ? order.hospitalName : 'No order recorded for this slot'}</small></div>{order ? <Badge tone={statusTone(order.status)}>{statusLabel(order.status)}</Badge> : canCreateOrder && <Button variant="secondary" disabled={!selectedHospital || !serviceDate} onClick={() => openNewOrder(key)}><Plus size={15}/> Record order</Button>}</div>
            {order && <>
              {order.note && <p className="muted small">{order.note}</p>}
              <div className={styles.lines}>{order.lines.map((line) => <div className={styles.line} key={line.id}><b>{line.description}</b><span>Requested <strong>{line.requestedQuantity}</strong></span><span>Confirmed <strong>{line.confirmedQuantity ?? '—'}</strong></span><span>Fulfilled <strong>{line.fulfilledQuantity ?? '—'}</strong></span></div>)}</div>
              <div className={styles.orderActions}>
                {order.status === 'draft' && canUpdateOrder && <><Button variant="secondary" onClick={() => openOrderAction(order, 'edit')}><Pencil size={15}/> Edit draft</Button><Button onClick={() => openOrderAction(order, 'confirm')}><ClipboardCheck size={15}/> Confirm quantities</Button></>}
                {order.status === 'confirmed' && canUpdateOrder && <><Button variant="secondary" onClick={() => openOrderAction(order, 'correct')}><Pencil size={15}/> Correct quantities</Button><Button onClick={() => openOrderAction(order, 'fulfill')}><ClipboardCheck size={15}/> Record fulfillment</Button></>}
                {(order.status === 'draft' || order.status === 'confirmed') && canCancelOrder && <Button variant="danger" onClick={() => openOrderAction(order, 'cancel')}>Cancel order</Button>}
                <Button variant="ghost" onClick={() => void toggleHistory(order.id)}><History size={15}/>{expandedHistory === order.id ? 'Hide history' : 'Order history'}</Button>
              </div>
              {expandedHistory === order.id && <div className={styles.history}>
                {!history[order.id]?.length ? <p className="muted small">No history entries.</p> : history[order.id].map((entry) => <article key={entry.id}><b>{entry.action.replaceAll('_', ' ')}</b><span>{entry.actorName || 'Former staff'} · <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString()}</time></span><p>{entry.reason}</p>{Object.keys(entry.changes || {}).length > 0 && <details><summary>Changed values</summary><pre>{JSON.stringify(entry.changes, null, 2)}</pre></details>}</article>)}
              </div>}
              {action?.order.id === order.id && <form className={styles.actionForm} onSubmit={(event) => void saveOrderAction(event)}>
                <SectionTitle title={actionTitle || 'Update order'} action={<Button variant="ghost" aria-label="Close order action" onClick={() => setAction(null)}><X size={16}/></Button>}/>
                {action.action !== 'cancel' && action.lines.map((line, index) => <div className={styles.actionLine} key={line.lineId}>
                  <b>{line.description}</b>
                  {action.action === 'edit' && <><Field label="Requested quantity"><input type="number" min="1" max="100000" required value={line.requestedQuantity} onChange={(event) => setAction({ ...action, lines: action.lines.map((item, position) => position === index ? { ...item, requestedQuantity: event.target.value } : item) })}/></Field></>}
                  {(action.action === 'confirm' || action.action === 'correct') && <><Field label="Requested quantity"><input type="number" min="1" max="100000" required value={line.requestedQuantity} onChange={(event) => setAction({ ...action, lines: action.lines.map((item, position) => position === index ? { ...item, requestedQuantity: event.target.value } : item) })}/></Field><Field label="Confirmed quantity"><input type="number" min="0" max="100000" required value={line.confirmedQuantity} onChange={(event) => setAction({ ...action, lines: action.lines.map((item, position) => position === index ? { ...item, confirmedQuantity: event.target.value } : item) })}/></Field></>}
                  {action.action === 'fulfill' && <Field label="Fulfilled quantity"><input type="number" min="0" max="100000" required value={line.fulfilledQuantity} onChange={(event) => setAction({ ...action, lines: action.lines.map((item, position) => position === index ? { ...item, fulfilledQuantity: event.target.value } : item) })}/></Field>}
                </div>)}
                {action.action === 'edit' && <><Field label="Order note"><textarea maxLength={1000} value={action.note} onChange={(event) => setAction({ ...action, note: event.target.value })}/></Field></>}
                <Field label={action.action === 'fulfill' ? 'Fulfilment note / reason *' : action.action === 'cancel' ? 'Cancellation reason *' : action.action === 'confirm' ? 'Confirmation reason *' : 'Correction reason *'}><textarea minLength={5} maxLength={500} required value={action.reason} onChange={(event) => setAction({ ...action, reason: event.target.value })}/></Field>
                <div className="button-row"><Button type="button" variant="secondary" onClick={() => setAction(null)}>Close</Button><Button type="submit" variant={action.action === 'cancel' ? 'danger' : 'primary'} disabled={busy}>{busy ? 'Saving…' : action.action === 'cancel' ? 'Confirm cancellation' : 'Save update'}</Button></div>
              </form>}
            </>}
          </section>;
        })}
      </div>}
      {newOrder && <form className={styles.actionForm} onSubmit={(event) => void createDailyOrder(event)}>
        <SectionTitle title={`Record ${slots.find(([key]) => key === newOrder.mealSlot)?.[1]} order`} action={<Button variant="ghost" aria-label="Close new order form" onClick={() => setNewOrder(null)}><X size={16}/></Button>}/>
        <Field label="Order note"><textarea maxLength={1000} value={newOrder.note} onChange={(event) => setNewOrder({ ...newOrder, note: event.target.value })}/></Field>
        {newOrder.lines.map((line, index) => <div className={styles.actionLine} key={index}>
          {canViewDishes && dishes.length > 0 && <Field label="Catalogue dish (optional)"><select value={line.dishId} onChange={(event) => { const dish = dishes.find((item) => item.id === event.target.value); setNewOrder({ ...newOrder, lines: newOrder.lines.map((item, position) => position === index ? { ...item, dishId: event.target.value, description: dish?.name || '' } : item) }); }}><option value="">Custom dish</option>{dishes.map((dish) => <option key={dish.id} value={dish.id}>{dish.name}</option>)}</select></Field>}
          <Field label={line.dishId ? 'Dish' : 'Meal description *'}><input required maxLength={120} value={line.description} readOnly={Boolean(line.dishId)} onChange={(event) => setNewOrder({ ...newOrder, lines: newOrder.lines.map((item, position) => position === index ? { ...item, description: event.target.value } : item) })}/></Field>
          <Field label="Requested quantity"><input required type="number" min="1" max="100000" step="1" value={line.requestedQuantity} onChange={(event) => setNewOrder({ ...newOrder, lines: newOrder.lines.map((item, position) => position === index ? { ...item, requestedQuantity: event.target.value } : item) })}/></Field>
          {newOrder.lines.length > 1 && <Button type="button" variant="ghost" onClick={() => setNewOrder({ ...newOrder, lines: newOrder.lines.filter((_, position) => position !== index) })}>Remove line</Button>}
        </div>)}
        <div className={styles.orderActions}><Button type="button" variant="secondary" onClick={() => setNewOrder({ ...newOrder, lines: [...newOrder.lines, { dishId: '', description: '', requestedQuantity: '', confirmedQuantity: '', fulfilledQuantity: '' }] })}><Plus size={15}/> Add meal line</Button><Button type="button" variant="secondary" onClick={() => setNewOrder(null)}>Close</Button><Button type="submit" disabled={busy || !selectedHospital || !serviceDate}>{busy ? 'Saving…' : 'Record requested quantities'}</Button></div>
      </form>}
    </Card>
  </>;
}
