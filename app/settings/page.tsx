'use client';

import { useCallback, useEffect, useState } from 'react';
import { Database, LockKeyhole, PlugZap, ShieldCheck, Store } from 'lucide-react';
import { Badge, Button, Card, Field, Guard, PageHeader, SectionTitle } from '@/components/ui';
import { LoadingState } from '@/components/loading-state';
import { hasUserPermission } from '@/lib/permissions';
import { useStore } from '@/lib/store';

type BusinessProfile = { businessName: string; updatedAt: string };
async function readJson(response: Response) { const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(body.error || 'The request could not be completed.'); return body; }

export default function Settings() {
  const { sessionUser } = useStore();
  const allowed = hasUserPermission(sessionUser, 'settings.view');
  const canUpdate = hasUserPermission(sessionUser, 'settings.update');
  const [profile, setProfile] = useState<BusinessProfile | null>(null);
  const [businessName, setBusinessName] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    if (!allowed) { setLoading(false); return; }
    setLoading(true); setError('');
    try {
      const body = await readJson(await fetch('/api/business-profile', { cache: 'no-store' }));
      setProfile(body.profile); setBusinessName(body.profile.businessName);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load the business profile.'); }
    finally { setLoading(false); }
  }, [allowed]);
  useEffect(() => { void refresh(); }, [refresh]);

  const save = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const body = await readJson(await fetch('/api/business-profile', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ businessName }) }));
      setProfile(body.profile); setBusinessName(body.profile.businessName); setNotice('Business name saved to PostgreSQL.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save the business profile.'); }
    finally { setBusy(false); }
  };

  return <>
    <PageHeader title="Settings" subtitle="Business identity and platform configuration."/>
    <Guard allowed={allowed}>
      {loading ? <LoadingState label="Loading the business profile from PostgreSQL…" variant="cards" count={2}/> : error && !profile ? <Card className="error-note" role="alert"><b>Business settings are unavailable.</b><p>{error}</p><button className="btn secondary" onClick={() => void refresh()}>Retry</button></Card> : profile && <div className="settings-layout">
        <div className="stack">
          <Card><SectionTitle title="Business profile"/><p className="muted small">Only the business name is currently part of the PostgreSQL profile schema.</p><div className="logo-upload"><div className="logo-preview"><Store size={40}/></div><div><b>DINEX business identity</b><p className="muted small">Logo, phone, email, address, GSTIN and invoice footer are not persisted or displayed as saved settings.</p></div></div><Field label="Business name *"><input maxLength={120} value={businessName} disabled={!canUpdate||busy} onChange={(event) => { setBusinessName(event.target.value); setNotice(''); }}/></Field>{error && <p className="error-note" role="alert">{error}</p>}{notice && <Badge tone="success">{notice}</Badge>}<Button onClick={() => void save()} disabled={!canUpdate||busy||!businessName.trim()||businessName===profile.businessName}>{busy?'Saving…':'Save business name'}</Button><p className="muted tiny">Last updated: {new Date(profile.updatedAt).toLocaleString('en-IN')}</p></Card>
          <Card><SectionTitle title="Platform connections"/><div className="technical-row"><PlugZap size={20}/><div><b>Payment provider</b><p>Not configured in this local prototype.</p></div><Badge>Not connected</Badge></div><div className="technical-row"><ShieldCheck size={20}/><div><b>Access policies</b><p>Staff roles and permission grants are enforced by the server.</p></div><Badge tone="success">PostgreSQL-backed</Badge></div><div className="technical-row"><Database size={20}/><div><b>Database backups</b><p>Backups are managed by local development operations, not from this page.</p></div><Badge>Local operation</Badge></div><p className="muted tiny">Secrets are never entered or stored in browser state.</p></Card>
        </div>
        <div className="stack"><Card><SectionTitle title="Business profile preview"/><div className="invoice-preview"><div className="invoice-brand"><Store size={30}/><div><b>{businessName||'Business name'}</b><small>DINEX</small></div></div><div className="invoice-divider"/><b>PROFILE PREVIEW</b><p className="muted small">The business name above is the persisted profile field. Invoice line items and tax are taken from each issued invoice.</p></div></Card><Card className="muted small">Additional settings will be enabled when their persistence contract and business rules are defined.</Card></div>
      </div>}
    </Guard>
  </>;
}
