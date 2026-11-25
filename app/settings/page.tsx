'use client';

import { useCallback, useEffect, useState } from 'react';
import { Database, LockKeyhole, PlugZap, ShieldCheck, Store } from 'lucide-react';
import { Badge, Button, Card, Field, Guard, PageHeader, SectionTitle } from '@/components/ui';
import { LoadingState } from '@/components/loading-state';
import { hasUserPermission } from '@/lib/permissions';
import { useStore } from '@/lib/store';

type BusinessProfile = { businessName: string; contactPhone: string; contactEmail: string; businessAddress: string; taxRegistrationId: string; invoiceTaxNote: string; updatedAt: string };
async function readJson(response: Response) { const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(body.error || 'The request could not be completed.'); return body; }

export default function Settings() {
  const { sessionUser } = useStore();
  const allowed = hasUserPermission(sessionUser, 'settings.view');
  const canUpdate = hasUserPermission(sessionUser, 'settings.update');
  const [profile, setProfile] = useState<BusinessProfile | null>(null);
  const [businessName, setBusinessName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [businessAddress, setBusinessAddress] = useState('');
  const [taxRegistrationId, setTaxRegistrationId] = useState('');
  const [invoiceTaxNote, setInvoiceTaxNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    if (!allowed) { setLoading(false); return; }
    setLoading(true); setError('');
    try {
      const body = await readJson(await fetch('/api/business-profile', { cache: 'no-store' }));
      setProfile(body.profile); setBusinessName(body.profile.businessName); setContactPhone(body.profile.contactPhone); setContactEmail(body.profile.contactEmail); setBusinessAddress(body.profile.businessAddress); setTaxRegistrationId(body.profile.taxRegistrationId); setInvoiceTaxNote(body.profile.invoiceTaxNote);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load the business profile.'); }
    finally { setLoading(false); }
  }, [allowed]);
  useEffect(() => { void refresh(); }, [refresh]);

  const save = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const body = await readJson(await fetch('/api/business-profile', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ businessName,contactPhone,contactEmail,businessAddress,taxRegistrationId,invoiceTaxNote }) }));
      setProfile(body.profile); setBusinessName(body.profile.businessName); setContactPhone(body.profile.contactPhone); setContactEmail(body.profile.contactEmail); setBusinessAddress(body.profile.businessAddress); setTaxRegistrationId(body.profile.taxRegistrationId); setInvoiceTaxNote(body.profile.invoiceTaxNote); setNotice('Business profile saved to PostgreSQL.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save the business profile.'); }
    finally { setBusy(false); }
  };

  return <>
    <PageHeader title="Settings" subtitle="Business identity and platform configuration."/>
    <Guard allowed={allowed}>
      {loading ? <LoadingState label="Loading the business profile from PostgreSQL…" variant="cards" count={2}/> : error && !profile ? <Card className="error-note" role="alert"><b>Business settings are unavailable.</b><p>{error}</p><button className="btn secondary" onClick={() => void refresh()}>Retry</button></Card> : profile && <div className="settings-layout">
        <div className="stack">
          <Card><SectionTitle title="Business profile"/><p className="muted small">Business identity and client-provided tax registration details are stored in PostgreSQL. These settings do not calculate tax.</p><div className="logo-upload"><div className="logo-preview"><Store size={40}/></div><div><b>DINEX business identity</b><p className="muted small">No tax rate, GST treatment or tax amount is assumed by these fields.</p></div></div><Field label="Business name *"><input maxLength={120} value={businessName} disabled={!canUpdate||busy} onChange={(event) => { setBusinessName(event.target.value); setNotice(''); }}/></Field><Field label="Contact phone"><input maxLength={40} value={contactPhone} disabled={!canUpdate||busy} onChange={(event) => setContactPhone(event.target.value)}/></Field><Field label="Contact email"><input type="email" maxLength={254} value={contactEmail} disabled={!canUpdate||busy} onChange={(event) => setContactEmail(event.target.value)}/></Field><Field label="Business address"><textarea maxLength={500} rows={3} value={businessAddress} disabled={!canUpdate||busy} onChange={(event) => setBusinessAddress(event.target.value)}/></Field><Field label="Tax registration ID (optional)"><input maxLength={32} value={taxRegistrationId} disabled={!canUpdate||busy} onChange={(event)=>setTaxRegistrationId(event.target.value.toUpperCase())} placeholder="Enter the client-confirmed registration ID"/></Field><Field label="Invoice tax note (optional)"><textarea maxLength={500} rows={2} value={invoiceTaxNote} disabled={!canUpdate||busy} onChange={(event)=>setInvoiceTaxNote(event.target.value)} placeholder="Printed as supplied; does not calculate tax"/></Field>{error && <p className="error-note" role="alert">{error}</p>}{notice && <Badge tone="success">{notice}</Badge>}<Button onClick={() => void save()} disabled={!canUpdate||busy||!businessName.trim()||(businessName===profile.businessName&&contactPhone===profile.contactPhone&&contactEmail===profile.contactEmail&&businessAddress===profile.businessAddress&&taxRegistrationId===profile.taxRegistrationId&&invoiceTaxNote===profile.invoiceTaxNote)}>{busy?'Saving…':'Save business profile'}</Button><p className="muted tiny">Last updated: {new Date(profile.updatedAt).toLocaleString('en-IN')}</p></Card>
          <Card><SectionTitle title="Platform connections"/><div className="technical-row"><PlugZap size={20}/><div><b>Payment provider</b><p>Not configured in this local prototype.</p></div><Badge>Not connected</Badge></div><div className="technical-row"><ShieldCheck size={20}/><div><b>Access policies</b><p>Staff roles and permission grants are enforced by the server.</p></div><Badge tone="success">PostgreSQL-backed</Badge></div><div className="technical-row"><Database size={20}/><div><b>Database backups</b><p>Backups are managed by local development operations, not from this page.</p></div><Badge>Local operation</Badge></div><p className="muted tiny">Secrets are never entered or stored in browser state.</p></Card>
        </div>
        <div className="stack"><Card><SectionTitle title="Business profile preview"/><div className="invoice-preview"><div className="invoice-brand"><Store size={30}/><div><b>{businessName||'Business name'}</b><small>DINEX</small></div></div><div className="invoice-divider"/><b>CONTACT DETAILS</b><p className="muted small">{contactPhone||'Phone not provided'}{contactEmail?` · ${contactEmail}`:''}</p>{businessAddress&&<p className="muted small">{businessAddress}</p>}{taxRegistrationId&&<p className="muted small">Tax registration: {taxRegistrationId}</p>}{invoiceTaxNote&&<p className="muted small">{invoiceTaxNote}</p>}<p className="muted small">Invoice quantities, rates and tax amounts are manually confirmed when an invoice is issued. Profile fields never calculate tax.</p></div></Card><Card className="muted small">Logo upload and payment-provider integration remain unconfigured.</Card></div>
      </div>}
    </Guard>
  </>;
}
