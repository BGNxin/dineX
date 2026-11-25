'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  Coffee,
  Grid2X2,
  Moon,
  RotateCw,
  Sparkles,
  Sun,
  Sunset,
  UtensilsCrossed,
} from 'lucide-react';
import styles from './public-menu.module.css';
import { LoadingState } from '@/components/loading-state';

const meals = [
  { key: 'tea', label: 'Tea', icon: Coffee },
  { key: 'breakfast', label: 'Breakfast', icon: Sun },
  { key: 'lunch', label: 'Lunch', icon: UtensilsCrossed },
  { key: 'eveningTea', label: 'Evening Tea', icon: Sunset },
  { key: 'dinner', label: 'Dinner', icon: Moon },
] as const;

const filters = [
  { key: 'all', label: 'All Meals', icon: Grid2X2 },
  ...meals,
] as const;

type MealKey = (typeof meals)[number]['key'];
type FilterKey = 'all' | MealKey;
type MenuDish = {
  dishId: string;
  name: string;
  localName: string;
  mealSlot: MealKey;
  price: number | null;
  isSpecial: boolean;
};
type MenuResponse = { date: string; weekday: number; menu: MenuDish[] };
type RelativeDay = { label: 'Yesterday' | 'Today' | 'Tomorrow'; date: string };

function localDateString(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function offsetLocalDate(date: string, offset: number) {
  const [year, month, day] = date.split('-').map(Number);
  return localDateString(new Date(year, month - 1, day + offset));
}

function formatMenuDate(date: string, options: Intl.DateTimeFormatOptions) {
  const [year, month, day] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('en-IN', options).format(new Date(year, month - 1, day));
}

function formatPrice(price: number) {
  return `₹${Number(price).toFixed(2)}`;
}

export default function PublicMenu() {
  const [today, setToday] = useState('');
  const [date, setDate] = useState('');
  const [menu, setMenu] = useState<MenuDish[]>([]);
  const [activeFilter, setActiveFilter] = useState<FilterKey>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const currentDate = localDateString(new Date());
    setToday(currentDate);
    setDate(currentDate);
  }, []);

  useEffect(() => {
    if (!date) return;
    let active = true;
    setLoading(true);
    setError('');
    setMenu([]);

    void fetch(`/api/menu/public?date=${encodeURIComponent(date)}`, { cache: 'no-store' })
      .then(async (response) => {
        const body = await response.json() as MenuResponse & { error?: string };
        if (!response.ok) throw new Error(body.error || 'Could not load the published menu.');
        if (!Array.isArray(body.menu)) throw new Error('The published menu response was invalid.');
        if (active) setMenu(body.menu);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load the published menu.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [date, retry]);

  const relativeDays = useMemo<RelativeDay[]>(() => today ? [
    { label: 'Yesterday', date: offsetLocalDate(today, -1) },
    { label: 'Today', date: today },
    { label: 'Tomorrow', date: offsetLocalDate(today, 1) },
  ] : [], [today]);
  const selectedDay = relativeDays.find((day) => day.date === date);
  const specialDish = menu.find((dish) => dish.isSpecial);
  const visibleSpecial = activeFilter === 'all' || specialDish?.mealSlot === activeFilter ? specialDish : undefined;
  const visibleMeals = activeFilter === 'all' ? meals : meals.filter((meal) => meal.key === activeFilter);
  const noSpecialMessage = selectedDay?.label === 'Today'
    ? "Check tomorrow's menu for a new highlight."
    : selectedDay?.label === 'Yesterday'
      ? "Check today's menu for a new highlight."
      : 'Check back when the next menu is published.';

  function selectDay(nextDate: string) {
    setDate(nextDate);
    setActiveFilter('all');
  }

  return <main className={styles.page}>
    <section className={styles.topSection} aria-label="DINEX daily menu">
      <div className={styles.hero}>
        <span className={styles.eyebrow}>{selectedDay?.label.toUpperCase() || 'TODAY'} AT DINEX</span>
        <h1>Fresh meals,<br/><em>made with care.</em></h1>
        <p>Browse the published menu from our kitchen.</p>
      </div>

      <div className={styles.highlights}>
        <div className={styles.datePanel}>
          <div className={styles.dateOptions} role="group" aria-label="Choose menu date">
            {relativeDays.map((day) => <button
              className={`${styles.dateOption}${day.date === date ? ` ${styles.dateOptionActive}` : ''}`}
              key={day.date}
              type="button"
              aria-pressed={day.date === date}
              onClick={() => selectDay(day.date)}
            >
              <span>{day.label}</span>
              <small>{formatMenuDate(day.date, { weekday: 'short', day: 'numeric', month: 'short' })}</small>
            </button>)}
          </div>
          {date && <div className={styles.selectedDate}>
            <CalendarDays size={18} aria-hidden="true"/>
            <time dateTime={date}>{formatMenuDate(date, { weekday: 'long', day: 'numeric', month: 'long' })}</time>
          </div>}
        </div>

        {loading && <LoadingState label="Loading the special dish…" variant="special" count={1}/>}
        {!loading && !error && visibleSpecial && <aside className={styles.specialCard} aria-label="Special dish of the day">
          <span className={styles.specialIcon}><Sparkles size={23} aria-hidden="true"/></span>
          <div className={styles.specialCopy}>
            <span className={styles.specialEyebrow}><Sparkles size={14} aria-hidden="true"/> Special Dish of the Day</span>
            <h2>{visibleSpecial.name}</h2>
            {visibleSpecial.localName && <p lang="hi">{visibleSpecial.localName}</p>}
            <span className={styles.specialMeal}>{meals.find((meal) => meal.key === visibleSpecial.mealSlot)?.label}</span>
          </div>
          {visibleSpecial.price != null && <strong className={styles.specialPrice}>{formatPrice(visibleSpecial.price)}</strong>}
        </aside>}
        {!loading && !error && !specialDish && <aside className={`${styles.specialCard} ${styles.specialEmpty}`} aria-label="Special dish of the day">
          <span className={styles.specialIcon}><Sparkles size={22} aria-hidden="true"/></span>
          <div className={styles.specialCopy}>
            <span className={styles.specialEyebrow}><Sparkles size={14} aria-hidden="true"/> Special Dish of the Day</span>
            <h2>No special dish {selectedDay?.label.toLowerCase() || 'today'}</h2>
            <p>{noSpecialMessage}</p>
          </div>
        </aside>}
      </div>
    </section>

    <section className={styles.menuSection} aria-label="Published meals">
      <div className={styles.filterBar} role="group" aria-label="Filter meals">
        {filters.map((filter) => {
          const Icon = filter.icon;
          const active = activeFilter === filter.key;
          return <button
            key={filter.key}
            className={`${styles.filterButton}${active ? ` ${styles.filterButtonActive}` : ''}`}
            type="button"
            aria-pressed={active}
            onClick={() => setActiveFilter(filter.key)}
          ><Icon size={17} aria-hidden="true"/><span>{filter.label}</span></button>;
        })}
      </div>

      {loading && <LoadingState label="Loading the published menu…" variant="menu" count={4}/>}
      {!loading && error && <div className={styles.emptyState} role="alert">
        <b>Menu unavailable</b><span>{error}</span>
        <button className={styles.retryButton} type="button" onClick={() => setRetry((value) => value + 1)}><RotateCw size={15}/> Try again</button>
      </div>}
      {!loading && !error && date && menu.length === 0 && <div className={styles.emptyState} role="status">
        <b>No published menu for this day</b>
        <span>There are no published dishes for {formatMenuDate(date, { weekday: 'long', day: 'numeric', month: 'long' })}.</span>
      </div>}

      {!loading && !error && menu.length > 0 && <div className={styles.mealGrid}>
        {visibleMeals.map((meal) => {
          const Icon = meal.icon;
          const dishes = menu.filter((dish) => dish.mealSlot === meal.key);
          return <article className={styles.mealCard} key={meal.key}>
            <header className={styles.mealHeader}>
              <span className={styles.mealIcon}><Icon size={20} aria-hidden="true"/></span>
              <div className={styles.mealHeading}>
                <h2>{meal.label}</h2>
                <small>{dishes.length} {dishes.length === 1 ? 'dish' : 'dishes'}</small>
              </div>
              <span className={`${styles.publishStatus}${dishes.length ? ` ${styles.published}` : ''}`}>{dishes.length ? 'Published' : 'No dishes'}</span>
            </header>
            {dishes.length ? <ul className={styles.dishList}>
              {dishes.map((dish) => <li className={`${styles.dishRow}${dish.isSpecial ? ` ${styles.dishSpecial}` : ''}`} key={dish.dishId}>
                <div className={styles.dishName}>
                  <span>{dish.isSpecial && <Sparkles size={14} aria-label="Special dish"/>}{dish.name}</span>
                  {dish.localName && <small lang="hi">{dish.localName}</small>}
                </div>
                {dish.price != null && <strong>{formatPrice(dish.price)}</strong>}
              </li>)}
            </ul> : <p className={styles.noDishes}>No dishes published for {meal.label} on this date.</p>}
          </article>;
        })}
      </div>}
      <p className={styles.providerNote}>Online ordering and customer accounts are managed by the configured third-party provider.</p>
    </section>
  </main>;
}
