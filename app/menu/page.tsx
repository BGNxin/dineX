'use client';

import { useEffect, useState } from 'react';
import { Download, Save, Send, Sparkles } from 'lucide-react';
import { Badge, Button, Card, Empty, Field, PageHeader, SectionTitle } from '@/components/ui';
import { LoadingState } from '@/components/loading-state';

type Dish = { id: string; name: string; localName: string; unitRate: number | null };
type Entry = { weekday: number; mealSlot: string; dishId: string; available: boolean; isSpecial: boolean; priceOverride: number | null };
type Schedule = { id: string; weekStart: string; status: string; items: Entry[] };

const slots = [['tea', 'Tea'], ['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['eveningTea', 'Evening tea'], ['dinner', 'Dinner']];
const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

async function json(response: Response) {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Request failed.');
  return body;
}

function currentMonday() {
  const date = new Date();
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export default function Menu() {
  const [week, setWeek] = useState(currentMonday);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const [dishResponse, menuResponse] = await Promise.all([
        json(await fetch('/api/dishes', { cache: 'no-store' })),
        json(await fetch(`/api/menu/weekly?weekStart=${week}`, { cache: 'no-store' })),
      ]);
      setDishes(dishResponse.dishes);
      const current = menuResponse.schedules.find((item: Schedule) => item.status === 'draft') || menuResponse.schedules[0] || null;
      setSchedule(current);
      setEntries(current?.items.map((item: Entry) => ({ ...item, isSpecial: item.isSpecial === true })) || []);
    } finally { setLoading(false); }
  }

  useEffect(() => { void load().catch((cause) => setError(cause.message)); }, [week]);

  if (loading) return <><PageHeader title="Weekly Menu" subtitle="Build recurring menus from the shared dish catalogue." actions={<a className="btn secondary" href="/api/export/menus"><Download size={16}/> Download CSV</a>}/><LoadingState label="Loading the weekly menu and dish catalogue…" variant="menu" count={4}/></>;

  async function save() {
    setBusy(true);
    setError('');
    try {
      if (schedule?.status === 'draft') {
        await json(await fetch(`/api/menu/weekly/${schedule.id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'Staff menu schedule update', items: entries }),
        }));
      } else {
        const response = await json(await fetch('/api/menu/weekly', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ weekStart: week, items: entries }),
        }));
        setSchedule(response.schedule);
      }
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save menu.');
    } finally { setBusy(false); }
  }

  async function publish() {
    if (!schedule) return;
    setBusy(true);
    setError('');
    try {
      await json(await fetch(`/api/menu/weekly/${schedule.id}/publish`, { method: 'POST' }));
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not publish menu.');
    } finally { setBusy(false); }
  }

  function add(weekday: number, mealSlot: string, dishId: string) {
    if (!dishId || entries.some((entry) => entry.weekday === weekday && entry.mealSlot === mealSlot && entry.dishId === dishId)) return;
    setEntries([...entries, { weekday, mealSlot, dishId, available: true, isSpecial: false, priceOverride: null }]);
  }

  function setSpecial(target: Entry, enabled: boolean) {
    setEntries(entries.map((entry) => entry.weekday !== target.weekday
      ? entry
      : { ...entry, isSpecial: enabled && entry.dishId === target.dishId && entry.mealSlot === target.mealSlot }));
  }

  return <>
    <PageHeader title="Weekly Menu" subtitle="Build recurring menus from the shared dish catalogue." actions={<a className="btn secondary" href="/api/export/menus"><Download size={16}/> Download CSV</a>}/>
    {error && <p className="error-note" role="alert">{error}</p>}
    <Card>
      <div className="toolbar"><Field label="Week starting Monday"><input type="date" value={week} onChange={(event) => setWeek(event.target.value)}/></Field><Badge>{schedule?.status || 'New draft'}</Badge></div>
      <p className="muted small">Dish choices use catalogue IDs; editing a dish updates its name consistently. Menu price overrides remain optional. Highlight one special dish per day.</p>
    </Card>
    {days.map((day, index) => <Card key={day}>
      <SectionTitle title={day}/>
      {slots.map(([slot, label]) => <div key={slot} className="menu-items">
        <b>{label}</b>
        {entries.filter((entry) => entry.weekday === index + 1 && entry.mealSlot === slot).map((entry) => {
          const dish = dishes.find((item) => item.id === entry.dishId);
          return <div className="menu-item" key={entry.dishId}>
            <span>{dish?.name || 'Dish unavailable'}</span>
            <label className="weekly-special-toggle">
              <input type="checkbox" checked={entry.isSpecial} onChange={(event) => setSpecial(entry, event.target.checked)}/>
              <Sparkles size={14}/> Special dish of the day
            </label>
            <button type="button" className="icon-button" onClick={() => setEntries(entries.filter((item) => item !== entry))}>Remove</button>
          </div>;
        })}
        <select aria-label={`Add ${label} dish to ${day}`} value="" onChange={(event) => add(index + 1, slot, event.target.value)}>
          <option value="">Add dish from catalogue…</option>
          {dishes.filter((dish) => !entries.some((entry) => entry.weekday === index + 1 && entry.mealSlot === slot && entry.dishId === dish.id)).map((dish) => <option key={dish.id} value={dish.id}>{dish.name}</option>)}
        </select>
      </div>)}
    </Card>)}
    {!dishes.length && <Empty title="Add dishes first" description="Import or create dishes in the catalogue before scheduling menus."/>}
    <div className="button-row"><Button disabled={busy || !dishes.length} onClick={() => void save()}><Save size={16}/> Save draft</Button><Button variant="secondary" disabled={busy || !schedule || schedule.status !== 'draft'} onClick={() => void publish()}><Send size={16}/> Publish week</Button></div>
  </>;
}
