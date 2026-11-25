'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Role } from './data';

export type SessionUser = {
  id: string;
  username: string;
  name: string;
  role: Role;
  active: boolean;
  permissions: string[];
  businessName: string;
};

type Context = {
  ready: boolean;
  sessionUser: SessionUser | null;
  sessionEnded: boolean;
  authError: string;
  refreshSession: () => Promise<boolean>;
};

const C = createContext<Context | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);
  const [sessionEnded, setSessionEnded] = useState(false);
  const [authError, setAuthError] = useState('');
  const refreshId = useRef(0);

  const refreshSession = useCallback(async () => {
    const requestId = ++refreshId.current;
    try {
      const response = await fetch('/api/auth/me', { cache: 'no-store' });
      const body = await response.json().catch(() => ({}));
      if (requestId !== refreshId.current) return false;

      if (response.status === 401) {
        setSessionEnded(body.sessionEnded === true);
        setSessionUser(null);
        setAuthError('');
        return false;
      }
      if (!response.ok) throw new Error(body.error || 'Could not reach the authentication service.');

      setSessionEnded(false);
      setSessionUser(body.user);
      setAuthError('');
      return true;
    } catch (error) {
      if (requestId !== refreshId.current) return false;
      setAuthError(error instanceof Error ? error.message : 'Authentication service unavailable.');
      return false;
    }
  }, []);

  useEffect(() => {
    void refreshSession().finally(() => setReady(true));
    const timer = window.setInterval(() => void refreshSession(), 15_000);
    return () => {
      window.clearInterval(timer);
      refreshId.current += 1;
    };
  }, [refreshSession]);

  return <C.Provider value={{ ready, sessionUser, sessionEnded, authError, refreshSession }}>{children}</C.Provider>;
}

export function useStore() {
  const context = useContext(C);
  if (!context) throw new Error('StoreProvider missing');
  return context;
}
