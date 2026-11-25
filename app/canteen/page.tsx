'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Coffee, Sun, Sunset, Moon, UtensilsCrossed, ArrowRight, RefreshCw } from 'lucide-react';
import { PageHeader, Card, SectionTitle, Button, Empty } from '@/components/ui';
import { LoadingState } from '@/components/loading-state';

type MealKey = 'tea' | 'breakfast' | 'lunch' | 'eveningTea' | 'dinner';
type MenuDish = { mealSlot: MealKey; name: string };
type OrderLine = { requestedQuantity: number; confirmedQuantity: number | null; fulfilledQuantity: number | null };
type HospitalOrder = { id: string; hospitalName: string; mealSlot: MealKey; status: 'draft' | 'confirmed' | 'fulfilled' | 'cancelled'; lines: OrderLine[] };
type Meal = { key: MealKey; name: string; time: string; icon: typeof Coffee };

const meals: Meal[] = [
  { key: 'tea', name: 'Tea', time: 'Morning slot', icon: Coffee },
  { key: 'breakfast', name: 'Breakfast', time: 'Morning slot', icon: Coffee },
  { key: 'lunch', name: 'Lunch', time: 'Midday slot', icon: Sun },
  { key: 'eveningTea', name: 'Evening Tea', time: 'Evening slot', icon: Sunset },
  { key: 'dinner', name: 'Dinner', time: 'Evening slot', icon: Moon },
];

function localDateString(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export default function Canteen() {
  const [date, setDate] = useState('');
  const [menu, setMenu] = useState<MenuDish[]>([]);
  const [orders, setOrders] = useState<HospitalOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => setDate(localDateString(new Date())), []);
  const load = useCallback(async () => {
    if (!date) return;
    setLoading(true); setError('');
    try {
      const [menuResponse, ordersResponse] = await Promise.all([
        fetch(`/api/menu/public?date=${encodeURIComponent(date)}`, { cache: 'no-store' }),
        fetch(`/api/hospital-orders?serviceDate=${encodeURIComponent(date)}`, { cache: 'no-store' }),
      ]);
      const [menuBody, ordersBody] = await Promise.all([menuResponse.json(), ordersResponse.json()]) as [
        { menu?: MenuDish[]; error?: string }, { orders?: HospitalOrder[]; hasMore?: boolean; nextOffset?: number | null; error?: string },
      ];
      if (!menuResponse.ok) throw new Error(menuBody.error || 'Could not load today’s published menu.');
      if (!ordersResponse.ok) throw new Error(ordersBody.error || 'Could not load today’s hospital meal orders.');
      if (!Array.isArray(menuBody.menu) || !Array.isArray(ordersBody.orders)) throw new Error('Canteen data response was invalid.');
      const allOrders = [...ordersBody.orders];
      let nextOffset = ordersBody.nextOffset ?? null;
      let hasMore = Boolean(ordersBody.hasMore);
      for (let page = 1; hasMore && nextOffset !== null && page < 20; page += 1) {
        const pageResponse = await fetch(`/api/hospital-orders?serviceDate=${encodeURIComponent(date)}&offset=${nextOffset}`, { cache: 'no-store' });
        const pageBody = await pageResponse.json() as typeof ordersBody;
        if (!pageResponse.ok || !Array.isArray(pageBody.orders)) throw new Error(pageBody.error || 'Could not finish loading today’s hospital meal orders.');
        allOrders.push(...pageBody.orders);
        nextOffset = pageBody.nextOffset ?? null;
        hasMore = Boolean(pageBody.hasMore);
      }
      if (hasMore) throw new Error('There are too many hospital orders to summarize in one request. Narrow the list from Hospital Orders.');
      setMenu(menuBody.menu); setOrders(allOrders);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load canteen operations.'); }
    finally { setLoading(false); }
  }, [date]);

  useEffect(() => { void load(); }, [load, retry]);

  const orderCounts = (mealSlot: MealKey) => {
    const slotOrders = orders.filter(order => order.mealSlot === mealSlot && order.status !== 'cancelled');
    return slotOrders.reduce((totals, order) => {
      for (const line of order.lines) {
        totals.requested += line.requestedQuantity;
        totals.confirmed += line.confirmedQuantity ?? 0;
        totals.fulfilled += line.fulfilledQuantity ?? 0;
      }
      return totals;
    }, { orders: slotOrders.length, requested: 0, confirmed: 0, fulfilled: 0 });
  };
  const eligibleOrders = orders.filter(order => order.status === 'confirmed' || order.status === 'fulfilled').length;
  const requested = orders.filter(order => order.status !== 'cancelled').flatMap(order => order.lines).reduce((sum, line) => sum + line.requestedQuantity, 0);
  const fulfilled = orders.filter(order => order.status !== 'cancelled').flatMap(order => order.lines).reduce((sum, line) => sum + (line.fulfilledQuantity ?? 0), 0);

  return <>
    <PageHeader title="Hospital Canteen" subtitle={date ? `Published menu and hospital meal quantities for ${new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}.` : 'Loading today’s service.'} actions={<><Button variant="secondary" onClick={() => setRetry(value => value + 1)} disabled={loading}><RefreshCw size={16}/> Refresh</Button><Link className="btn primary" href="/hospitals">Hospital orders <ArrowRight size={16}/></Link></>} />
    {loading && <LoadingState label="Loading today’s menu and hospital service…" variant="cards" count={5} />}
    {!loading && error && <Card className="error-note" role="alert"><b>Could not load canteen data.</b><p>{error}</p><Button variant="secondary" onClick={() => setRetry(value => value + 1)}>Try again</Button></Card>}
    {!loading && !error && <>
      <div className="meal-grid">{meals.map(meal => {
        const Icon = meal.icon; const counts = orderCounts(meal.key); const dishes = menu.filter(dish => dish.mealSlot === meal.key);
        return <Link href="/menu" className="meal-card" key={meal.key}>
          <span className="meal-icon"><Icon size={25}/></span><h3>{meal.name}</h3><p>{meal.time}</p>
          <b>{dishes.length} published {dishes.length === 1 ? 'dish' : 'dishes'} <span>→</span></b>
          <small className="muted">{counts.confirmed} confirmed · {counts.fulfilled} fulfilled portions</small>
        </Link>;
      })}</div>
      <div className="dashboard-lower">
        <Card><SectionTitle title="Today’s hospital meal operations" action={<Link href="/hospitals" className="text-link">Manage orders →</Link>} />
          {orders.length ? <>
            <div className="technical-row"><UtensilsCrossed size={22}/><div><b>{orders.filter(order => order.status !== 'cancelled').length} active hospital slot orders</b><p>{requested} requested portions · {fulfilled} fulfilled portions</p></div></div>
            <div className="technical-row"><span className="step-number">✓</span><div><b>{eligibleOrders} orders eligible for billing review</b><p>Billing still requires manual quantity, rate and tax entry.</p></div></div>
          </> : <Empty title="No hospital orders for today" description="Daily hospital orders will appear here after staff records them."/>}
        </Card>
        <Card><SectionTitle title="Mess ordering"/><div className="feature-note"><UtensilsCrossed size={27}/><div><b>Staff-entered individual orders</b><p>Create and process mess orders from the PostgreSQL-backed order workflow. Online customer ordering remains with the external provider.</p><Link href="/orders" className="text-link">Open mess orders →</Link></div></div>
          <div className="feature-note"><Sun size={22}/><div><b>Published menu</b><p>{menu.length ? `${menu.length} dishes are published for today.` : 'No dishes have been published for today.'}</p><Link href="/menu" className="text-link">Open weekly menu →</Link></div></div>
        </Card>
      </div>
    </>}
  </>;
}
