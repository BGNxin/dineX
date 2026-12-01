'use client';

import { useEffect, useId, useState } from 'react';
import styles from './customer-picker.module.css';

export type CustomerOption = { id: string; name: string; phone: string | null };

type Props = {
  selected: CustomerOption | null;
  onSelect: (customer: CustomerOption | null) => void;
  label: string;
  placeholder?: string;
};

async function readCustomers(response: Response): Promise<{ customers: CustomerOption[] }> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not search customers.');
  return body;
}

export function CustomerPicker({ selected, onSelect, label, placeholder = 'Enter customer name or phone' }: Props) {
  const listId = useId();
  const [query, setQuery] = useState('');
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const trimmed = query.trim();
  const digits = trimmed.replace(/\D/g, '');
  const phoneSearch = /^\+?[0-9 ()-]+$/.test(trimmed);
  const ready = selected === null && (phoneSearch ? digits.length >= 5 : trimmed.length >= 2);

  useEffect(() => {
    if (!ready) {
      setCustomers([]);
      setLoading(false);
      setError('');
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      setError('');
      void fetch(`/api/customers?q=${encodeURIComponent(trimmed)}`, { cache: 'no-store', signal: controller.signal })
        .then(readCustomers)
        .then((result) => { setCustomers(result.customers); setActiveIndex(0); })
        .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not search customers.'); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 220);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [ready, trimmed]);

  function choose(customer: CustomerOption) {
    onSelect(customer);
    setQuery('');
    setCustomers([]);
    setError('');
  }

  return <div className={styles.root}>
    <label className={styles.label} htmlFor={`${listId}-input`}>{label}</label>
    {selected ? <div className={styles.selected}>
      <span className={styles.avatar} aria-hidden="true">{selected.name.trim().slice(0, 1).toUpperCase()}</span>
      <span className={styles.selectedText}><b>{selected.name}</b><small>{selected.phone || 'No phone recorded'}</small></span>
      <button className={styles.change} type="button" onClick={() => onSelect(null)}>Change</button>
    </div> : <>
      <input
        id={`${listId}-input`}
        className={styles.input}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={ready && (loading || customers.length > 0 || Boolean(error))}
        aria-controls={listId}
        aria-activedescendant={customers[activeIndex] ? `${listId}-${activeIndex}` : undefined}
        autoComplete="off"
        value={query}
        placeholder={placeholder}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && customers.length) { event.preventDefault(); setActiveIndex((index) => (index + 1) % customers.length); }
          if (event.key === 'ArrowUp' && customers.length) { event.preventDefault(); setActiveIndex((index) => (index - 1 + customers.length) % customers.length); }
          if (event.key === 'Enter' && customers[activeIndex]) { event.preventDefault(); choose(customers[activeIndex]); }
          if (event.key === 'Escape') setCustomers([]);
        }}
      />
      {ready && <div className={styles.suggestions}>
        {loading ? <p className={styles.message} role="status">Searching customers…</p> : error ? <p className={styles.error} role="alert">{error}</p> : customers.length ? <ul id={listId} role="listbox" aria-label="Matching customers">
          {customers.map((customer, index) => <li key={customer.id}>
            <button id={`${listId}-${index}`} type="button" role="option" aria-selected={index === activeIndex} className={styles.option} onMouseEnter={() => setActiveIndex(index)} onClick={() => choose(customer)}>
              <span className={styles.avatar} aria-hidden="true">{customer.name.trim().slice(0, 1).toUpperCase()}</span>
              <span className={styles.optionText}><b>{customer.name}</b><small>{customer.phone || 'No phone recorded'}</small></span>
            </button>
          </li>)}
        </ul> : <p className={styles.message}>{phoneSearch && digits.length < 5 ? 'Enter at least 5 digits to search by phone.' : 'No matching customer. Check the name or create a new customer.'}</p>}
      </div>}
      {(!trimmed || (phoneSearch && digits.length < 5)) && <p className={styles.hint}>{trimmed ? 'Enter at least 5 digits to search by phone.' : 'Suggestions appear after 2 name characters or 5 phone digits.'}</p>}
    </>}
  </div>;
}
