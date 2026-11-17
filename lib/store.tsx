'use client';

import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { initial, Store } from './data';

export type SessionUser = {
  id: string;
  username: string;
  name: string;
  role: Store['role'];
  active: boolean;
  permissions: string[];
  businessName: string;
};

type Context = {
  store: Store;
  update: (fn: (store: Store) => Store) => void;
  ready: boolean;
  reset: () => void;
  sessionUser: SessionUser | null;
  sessionEnded: boolean;
  authError: string;
  refreshSession: () => Promise<boolean>;
};

const C = createContext<Context | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [store, setStore] = useState<Store>(initial);
  const [ready, setReady] = useState(false);
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);
  const [sessionEnded, setSessionEnded] = useState(false);
  const [authError, setAuthError] = useState('');
  const refreshId = useRef(0);

  const refreshSession = async () => {
    const requestId = ++refreshId.current;
    try {
      const response = await fetch('/api/auth/me', { cache: 'no-store' });
      const body = await response.json().catch(() => ({}));
      if (requestId !== refreshId.current) return false;

      if (response.status === 401) {
        setSessionEnded(body.sessionEnded === true);
        setSessionUser(null);
        setStore((current) => ({ ...current, sessionType: 'guest', activeUserId: null, role: initial.role }));
        setAuthError('');
        return false;
      }
      if (!response.ok) throw new Error(body.error || 'Could not reach the authentication service.');

      setSessionEnded(false);
      setSessionUser(body.user);
      setStore((current) => ({ ...current, sessionType: 'staff', activeUserId: body.user.id, role: body.user.role }));
      setAuthError('');
      return true;
    } catch (error) {
      if (requestId !== refreshId.current) return false;
      setAuthError(error instanceof Error ? error.message : 'Authentication service unavailable.');
      return false;
    }
  };

  useEffect(() => {
    try {
      const saved = localStorage.getItem('foodhub-demo-v1');
      if (saved) {
        const restored = { ...initial, ...JSON.parse(saved) } as Store;
        setStore({ ...restored, sessionType: 'guest', activeUserId: null, role: initial.role });
      }
    } catch {
      // Ignore malformed legacy demo data; authenticated identity always comes from the server.
    }

    void refreshSession().finally(() => setReady(true));
    const timer = window.setInterval(() => void refreshSession(), 15_000);
    return () => {
      window.clearInterval(timer);
      refreshId.current += 1;
    };
  }, []);

  useEffect(() => {
    if (ready) {
      const { sessionType: _session, activeUserId: _id, role: _role, ...demoData } = store;
      localStorage.setItem('foodhub-demo-v1', JSON.stringify(demoData));
    }
  }, [store, ready]);

  const update = (fn: (store: Store) => Store) => setStore((current) => fn(current));
  const reset = () => setStore(initial);

  return <C.Provider value={{ store, update, ready, reset, sessionUser, sessionEnded, authError, refreshSession }}>{children}</C.Provider>;
}

export function useStore() {
  const context = useContext(C);
  if (!context) throw new Error('StoreProvider missing');
  return context;
}
