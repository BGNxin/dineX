'use client';

import { useEffect, useState } from 'react';
import { Archive, Download, Pencil, Plus, RotateCcw, Search, Upload, UtensilsCrossed } from 'lucide-react';
import { Badge, Button, Card, Empty, Field, PageHeader, SectionTitle } from '@/components/ui';
import { LoadingState } from '@/components/loading-state';

type Dish = { id: string; name: string; localName: string; category: string; unitRate: number | null; active: boolean };
type PreviewRow = { name: string; localName: string; category: string; unitRate: number | null; action: 'create' | 'update'; duplicate: string | null };
type DishForm = { name: string; localName: string; category: string; unitRate: string };
const emptyForm: DishForm = { name: '', localName: '', category: 'Lunch', unitRate: '' };
const defaultCategories = ['Breakfast', 'Lunch', 'Dinner', 'Snacks', 'Beverages'];

async function readJson(response: Response) {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Request failed.');
  return body;
}

export default function Dishes() {
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All');
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState<DishForm>(emptyForm);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewRow[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const body = await readJson(await fetch('/api/dishes?includeInactive=true', { cache: 'no-store' }));
      setDishes(body.dishes);
    } finally { setLoading(false); }
  };

  useEffect(() => { void load().catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load dishes.')); }, []);

  const edit = (dish?: Dish) => {
    setEditing(dish?.id ?? 'new');
    setForm(dish ? { name: dish.name, localName: dish.localName || '', category: dish.category || 'Lunch', unitRate: dish.unitRate == null ? '' : String(dish.unitRate) } : emptyForm);
  };

  const save = async () => {
    setBusy(true); setError('');
    try {
      await readJson(await fetch(editing && editing !== 'new' ? `/api/dishes/${editing}` : '/api/dishes', {
        method: editing && editing !== 'new' ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, unitRate: form.unitRate || null }),
      }));
      setEditing(null); setForm(emptyForm); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save dish.'); }
    finally { setBusy(false); }
  };

  const setActive = async (dish: Dish) => {
    setBusy(true); setError('');
    try {
      await readJson(await fetch(`/api/dishes/${dish.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active: !dish.active }) }));
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update dish status.'); }
    finally { setBusy(false); }
  };

  const prepareImport = async () => {
    if (!file) return;
    setBusy(true); setError('');
    try {
      const csv = await file.text();
      const body = await readJson(await fetch('/api/dishes/import?preview=true', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv, preview: true }) }));
      setPreview(body.dishes);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not validate CSV.'); }
    finally { setBusy(false); }
  };

  const importCsv = async () => {
    if (!file) return;
    setBusy(true); setError('');
    try {
      const body = await readJson(await fetch('/api/dishes/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv: await file.text() }) }));
      setNotice(`${body.count} dishes imported or updated.`); setPreview(null); setFile(null); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not import CSV.'); }
    finally { setBusy(false); }
  };

  const categories = [...new Set([...defaultCategories, ...dishes.map((dish) => dish.category).filter(Boolean)])];
  const filtered = dishes.filter((dish) => (dish.name + ' ' + dish.localName).toLocaleLowerCase().includes(query.toLocaleLowerCase()) && (category === 'All' || dish.category === category));

  return <>
    <PageHeader title="Dishes & Prices" subtitle="Your master dish catalogue. Menu schedules use these shared PostgreSQL dish records." actions={<div className="button-row"><a className="btn secondary" href="/api/export/dishes"><Download size={16}/> Download CSV</a><Button onClick={() => edit()}><Plus size={17}/> Add Dish</Button></div>} />
    {error && <p className="error-note" role="alert">{error}</p>}{notice && <p className="notice" role="status">{notice}</p>}
    <div className="stats-grid compact"><Card><b className="metric">{dishes.length}</b><span className="muted small">Total dishes</span></Card><Card><b className="metric">{dishes.filter((dish) => dish.active).length}</b><span className="muted small">Available</span></Card><Card><b className="metric">{dishes.filter((dish) => !dish.active).length}</b><span className="muted small">Archived</span></Card></div>
    <Card><SectionTitle title="Import dish catalogue"/><p className="muted small">CSV columns: name (required), local_name, category, unit_rate. Preview detects matching names; importing updates the existing dish and keeps its ID.</p><input type="file" accept=".csv,text/csv" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setPreview(null); }} /><div className="button-row"><Button variant="secondary" disabled={!file || busy} onClick={() => void prepareImport()}><Search size={16}/> Validate and preview</Button>{preview && <Button disabled={busy} onClick={() => void importCsv()}><Upload size={16}/> Import {preview.length} rows</Button>}</div>{preview && <div className="muted small" role="status">{preview.length} rows · {preview.filter((row) => row.action === 'create').length} new · {preview.filter((row) => row.action === 'update').length} matched existing.{preview.slice(0, 8).map((row, index) => <div key={`${row.name}-${index}`}>{row.name} — {row.action}{row.duplicate ? ` existing: ${row.duplicate}` : ''}</div>)}</div>}</Card>
    {editing && <Card className="editor"><SectionTitle title={editing === 'new' ? 'Add new dish' : 'Edit dish'} /><div className="form-grid"><Field label="Dish name *"><input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })}/></Field><Field label="Local name"><input value={form.localName} onChange={(event) => setForm({ ...form, localName: event.target.value })}/></Field><Field label="Reference rate (₹)"><input type="number" min="0" step="0.01" value={form.unitRate} onChange={(event) => setForm({ ...form, unitRate: event.target.value })}/></Field><Field label="Category"><select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}>{[...new Set([...categories, form.category])].filter(Boolean).map((item) => <option key={item}>{item}</option>)}</select></Field></div><div className="button-row"><Button variant="secondary" disabled={busy} onClick={() => setEditing(null)}>Cancel</Button><Button disabled={!form.name.trim() || busy} onClick={() => void save()}>Save Dish</Button></div></Card>}
    <Card><div className="toolbar"><div className="search-input"><Search size={18}/><input aria-label="Search dishes" placeholder="Search by dish name or local name..." value={query} onChange={(event) => setQuery(event.target.value)}/></div><select aria-label="Filter by category" value={category} onChange={(event) => setCategory(event.target.value)}><option>All</option>{categories.map((item) => <option key={item}>{item}</option>)}</select></div>{loading ? <LoadingState label="Loading dish catalogue…" variant="cards" count={4}/> : <><div className="dish-grid">{filtered.map((dish) => <div className="dish-card" key={dish.id}><span className="dish-symbol"><UtensilsCrossed size={22}/></span><div className="dish-details"><b>{dish.name}</b><small>{dish.localName || dish.category}</small><Badge tone={dish.active ? 'success' : 'neutral'}>{dish.active ? 'Available' : 'Archived'}</Badge></div><div className="dish-right"><strong>{dish.unitRate == null ? '—' : `₹${Number(dish.unitRate).toFixed(2)}`}</strong><div className="icon-actions"><button title="Edit" aria-label={`Edit ${dish.name}`} disabled={busy} onClick={() => edit(dish)}><Pencil size={17}/></button><button title={dish.active ? 'Archive' : 'Restore'} aria-label={`${dish.active ? 'Archive' : 'Restore'} ${dish.name}`} disabled={busy} onClick={() => void setActive(dish)}>{dish.active ? <Archive size={17}/> : <RotateCcw size={17}/>}</button></div></div></div>)}</div>{!filtered.length && <Empty title="No matching dishes" description="Import a catalogue or add the first dish."/>}</>}</Card>
    <p className="demo-note">Archiving removes dishes from future menu selection while retaining their historical references.</p>
  </>;
}
