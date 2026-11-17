'use client';

import { FormEvent, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { useStore } from '@/lib/store';
import { PageHeader, Card, Button, Field } from '@/components/ui';
import styles from './login.module.css';

export default function StaffLogin() {
  const { authError, refreshSession } = useStore();
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => setReason(new URLSearchParams(window.location.search).get('reason') || ''), []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not sign in.');
      if (!await refreshSession()) throw new Error('Sign-in succeeded, but DINEX could not verify your session. Please try again.');
      router.replace('/dashboard');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  };

  return <main className="login-page">
    <PageHeader title="Staff sign in" subtitle="Sign in to the DINEX operations workspace."/>
    <Card>
      <div className="feature-note"><ShieldCheck size={22}/><div><b>Staff access</b><p>Use your DINEX username and password. Customer accounts and online orders remain with the third-party provider.</p></div></div>
      {reason === 'password-updated'&&<div className="success-note">Your password was updated. Sign in again with the new password.</div>}
      {reason === 'session-ended'&&<div className="warning-note">Your previous session is no longer valid. Please sign in again.</div>}
      <form onSubmit={submit} className="auth-form">
        <Field label="Username"><input required autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)}/></Field>
        <Field label="Password"><input required type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)}/></Field>
        {(error || authError)&&<div className="error-note">{error || authError}</div>}
        <Button disabled={busy || !username || !password} className={'wide ' + styles.submitButton}>{busy ? 'Signing in…' : 'Sign in'} <ArrowRight size={17}/></Button>
      </form>
    </Card>
  </main>;
}
