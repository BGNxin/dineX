'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { KeyRound } from 'lucide-react';
import { useStore } from '@/lib/store';
import { hasUserPermission } from '@/lib/permissions';
import { Button, Card, Field, PageHeader } from '@/components/ui';

export default function ChangePassword() {
  const { sessionUser } = useStore();
  const router = useRouter();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!hasUserPermission(sessionUser, 'account.password_change')) return <><PageHeader title="Change password"/><Card><p>Your account does not have permission to change its password here.</p></Card></>;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (next !== confirm) { setError('New passwords do not match.'); return; }
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/auth/change-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ currentPassword: current, newPassword: next }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not change password.');
      router.replace('/login?reason=password-updated');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not change password.');
    } finally { setBusy(false); }
  };

  return <><PageHeader title="Change password" subtitle="Changing your password signs out every session for this account."/><Card className="password-card"><form className="auth-form" onSubmit={submit}>
    <Field label="Current password"><input type="password" autoComplete="current-password" minLength={8} maxLength={128} required value={current} onChange={(event) => setCurrent(event.target.value)}/></Field>
    <Field label="New password"><input type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={next} onChange={(event) => setNext(event.target.value)}/></Field>
    <Field label="Confirm new password"><input type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={confirm} onChange={(event) => setConfirm(event.target.value)}/></Field>
    {error&&<div className="error-note">{error}</div>}<Button disabled={busy}><KeyRound size={16}/>{busy ? 'Updating…' : 'Update password'}</Button>
  </form></Card></>;
}
