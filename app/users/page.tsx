'use client';

import { useEffect, useMemo, useState } from 'react';
import { KeyRound, LockKeyhole, ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import { useStore } from '@/lib/store';
import type { Role } from '@/lib/data';
import { hasUserPermission, ownerControlledPermissions, permissionGroups } from '@/lib/permissions';
import { Badge, Button, Card, Field, PageHeader, SectionTitle } from '@/components/ui';

type TeamUser = { id: string; username: string; name: string; role: Role; active: boolean; permissions: string[]; deletedAt?: string | null };
const roles: Role[] = ['superadmin', 'admin', 'manager', 'staff'];
const roleRank: Record<Role, number> = { staff: 1, manager: 2, admin: 3, superadmin: 4 };
const roleLabels: Record<Role, string> = { superadmin: 'Super Admin', admin: 'Admin', manager: 'Manager', staff: 'Staff' };

export default function Users() {
  const { sessionUser } = useStore();
  const [users, setUsers] = useState<TeamUser[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newRole, setNewRole] = useState<Role>('staff');
  const [newPermissions, setNewPermissions] = useState<string[]>([]);
  const [editName, setEditName] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const isSuper = sessionUser?.role === 'superadmin';
  const can = (permission: string) => hasUserPermission(sessionUser, permission);
  const canViewUsers = can('users.view');
  const selectedUser = users.find((user) => user.id === selectedId);
  const mayManageSelected = can('users.update') && !!selectedUser && selectedUser.id !== sessionUser?.id && (isSuper || roleRank[sessionUser!.role] > roleRank[selectedUser.role]);
  const assignableRoles = useMemo(() => roles.filter((role) => isSuper || roleRank[role] < roleRank[sessionUser?.role || 'staff']), [isSuper, sessionUser?.role]);

  const load = async () => {
    try {
      const response = await fetch('/api/users', { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not load staff users.');
      setUsers(body.users);
      setSelectedId((current) => body.users.some((user: TeamUser) => user.id === current) ? current : body.users[0]?.id || '');
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load staff users.');
    }
  };

  useEffect(() => { if (canViewUsers) void load(); }, [canViewUsers, sessionUser?.id]);
  useEffect(() => {
    if (selectedUser) {
      setEditName(selectedUser.name);
      setEditUsername(selectedUser.username);
    }
  }, [selectedUser?.id, selectedUser?.name, selectedUser?.username]);

  const create = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: newUsername, name: newName, role: newRole, permissions: newRole === 'superadmin' ? [] : newPermissions }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not create user.');
      setShowCreate(false); setNewName(''); setNewUsername(''); setNewRole('staff'); setNewPermissions([]);
      setNotice(`Created ${body.user.name}. Initial password: ${body.initialPassword}`);
      await load();
      setSelectedId(body.user.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create user.');
    } finally { setBusy(false); }
  };

  const patchSelected = async (changes: Record<string, unknown>) => {
    if (!selectedUser) return false;
    setError(''); setNotice('');
    try {
      const response = await fetch(`/api/users/${selectedUser.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(changes) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not update user.');
      setUsers((current) => current.map((user) => user.id === body.user.id ? body.user : user));
      setNotice('Staff account updated.');
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update user.');
      return false;
    }
  };

  const updateGrant = async (permission: string) => {
    if (!selectedUser) return;
    const permissions = selectedUser.permissions.includes(permission)
      ? selectedUser.permissions.filter((grant) => grant !== permission)
      : [...selectedUser.permissions, permission];
    await patchSelected({ permissions });
  };

  const removeSelected = async () => {
    if (!selectedUser || !window.confirm(`Remove sign-in access for ${selectedUser.name}? Their audit and financial history will be retained.`)) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/users/${selectedUser.id}`, { method: 'DELETE' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not remove user.');
      setUsers((current) => current.map((user) => user.id === selectedUser.id ? { ...user, active: false, deletedAt: new Date().toISOString() } : user));
      setNotice('Sign-in access removed. Historical records retain this account identity.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not remove user.');
    } finally { setBusy(false); }
  };

  const resetPassword = async () => {
    if (!selectedUser || newPassword.length < 8 || newPassword !== confirmPassword) { setError(newPassword !== confirmPassword ? 'New passwords do not match.' : 'Password must be at least 8 characters.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(`/api/users/${selectedUser.id}/password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ newPassword }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not reset password.');
      setNewPassword(''); setConfirmPassword(''); setNotice('Password reset. All active sessions for this user have been signed out.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not reset password.');
    } finally { setBusy(false); }
  };

  const permissionEditor = (grants: string[], toggle: (permission: string) => void, disabled = false) => <div className="permission-groups">
    {permissionGroups.map((group) => <fieldset className="permission-group" key={group.module}>
      <legend>{group.module}</legend>
      <div>{group.permissions.map(([key, label]) => <label className="permission-item" key={key}>
        <span>{label}</span>
        <input type="checkbox" checked={grants.includes(key)} disabled={disabled || (!isSuper && ownerControlledPermissions.has(key))} onChange={() => toggle(key)}/>
      </label>)}</div>
    </fieldset>)}
  </div>;

  return <>
    <PageHeader title="Staff Users & Permissions" subtitle="Assign account roles and specific module actions. Customer checkout remains with the third-party provider." actions={can('users.create')&&<Button onClick={() => setShowCreate((value) => !value)}><UserPlus size={17}/> Add user</Button>}/>
    {showCreate&&can('users.create')&&<Card className="editor">
      <SectionTitle title="Create staff account"/>
      <div className="form-grid"><Field label="Display name"><input value={newName} onChange={(event) => setNewName(event.target.value)} maxLength={100}/></Field><Field label="Login username"><input value={newUsername} onChange={(event) => setNewUsername(event.target.value.toLowerCase())} autoComplete="off" maxLength={32}/></Field>
        {can('roles.manage')&&<Field label="Role"><select value={newRole} onChange={(event) => setNewRole(event.target.value as Role)}>{assignableRoles.map((role) => <option key={role} value={role}>{roleLabels[role]}</option>)}</select></Field>}
      </div>
      {newRole === 'superadmin' ? <p className="muted small">Super Admin has unrestricted access. Individual permissions are not required.</p> : <><p className="muted small">Select only the actions this account needs. Role controls account-management scope; it does not silently add module permissions.</p>{permissionEditor(newPermissions, (permission) => setNewPermissions((current) => current.includes(permission) ? current.filter((grant) => grant !== permission) : [...current, permission]))}</>}
      <p className="demo-note">Initial password: <b>demopsps@</b>. Share it privately and reset it after setup.</p>
      <div className="button-row"><Button variant="secondary" onClick={() => setShowCreate(false)}>Cancel</Button><Button disabled={busy || newName.trim().length < 2 || newUsername.trim().length < 3} onClick={() => void create()}>{busy ? 'Creating…' : 'Create account'}</Button></div>
    </Card>}
    {error&&<div className="error-note" role="alert">{error}</div>}{notice&&<div className="success-note" role="status">{notice}</div>}
    <div className="user-layout">
      <Card><SectionTitle title="Staff accounts"/><div className="user-list">{users.map((user) => <button key={user.id} className={'user-list-item ' + (selectedId === user.id ? 'selected' : '')} onClick={() => setSelectedId(user.id)}>
        <span className="avatar soft">{user.name.charAt(0)}</span><span><b>{user.name}</b><small>@{user.username}</small></span><Badge tone={user.deletedAt ? 'warning' : user.active ? 'success' : 'neutral'}>{user.deletedAt ? 'Removed' : user.active ? roleLabels[user.role] : 'Disabled'}</Badge>
      </button>)}</div>{!users.length&&<p className="muted small">No staff accounts are available to this account.</p>}</Card>
      <Card><SectionTitle title="Account details"/>{selectedUser&&<>
        <div className="profile-mini"><span className="avatar">{selectedUser.name.charAt(0)}</span><div><h3>{selectedUser.name}</h3><p>@{selectedUser.username} · {roleLabels[selectedUser.role]}</p></div></div>
        {mayManageSelected ? <>
          <div className="form-grid"><Field label="Display name"><input value={editName} onChange={(event) => setEditName(event.target.value)} maxLength={100}/></Field><Field label="Login username"><input value={editUsername} onChange={(event) => setEditUsername(event.target.value.toLowerCase())} maxLength={32}/></Field><Button variant="secondary" onClick={() => void patchSelected({ name: editName, username: editUsername })}>Save account details</Button></div>
          {can('roles.manage')&&<Field label="Role"><select value={selectedUser.role} onChange={(event) => void patchSelected({ role: event.target.value })}>{assignableRoles.map((role) => <option key={role} value={role}>{roleLabels[role]}</option>)}</select></Field>}
          {selectedUser.deletedAt ? <Button disabled={busy} onClick={() => void patchSelected({ active: true })}>Restore access</Button> : <>
            <label className="permission-item"><span>Account enabled</span><input type="checkbox" checked={selectedUser.active} onChange={(event) => void patchSelected({ active: event.target.checked })}/></label>
            {selectedUser.role === 'superadmin' ? <p className="muted small">Super Admin has unrestricted access to every module and action.</p> : <><p className="muted small">Only these explicitly assigned actions are allowed.</p>{permissionEditor(selectedUser.permissions, (permission) => void updateGrant(permission))}</>}
            <div className="password-reset"><h3><KeyRound size={16}/> Reset password</h3><p className="muted small">This signs the user out of every active session.</p><Field label="New password"><input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength={8} maxLength={128} autoComplete="new-password"/></Field><Field label="Confirm new password"><input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} minLength={8} maxLength={128} autoComplete="new-password"/></Field><Button disabled={busy || newPassword.length < 8 || newPassword !== confirmPassword} onClick={() => void resetPassword()}>Set new password</Button></div>
            {can('users.delete')&&<Button variant="danger" disabled={busy} onClick={() => void removeSelected()}><Trash2 size={16}/> Remove account access</Button>}
          </>}
        </> : <div className="feature-note"><LockKeyhole size={22}/><p>{selectedUser.id === sessionUser?.id ? 'You cannot change your own access here.' : 'Only an account with sufficient role and permissions can manage this user.'}</p></div>}
      </>}</Card>
    </div>
    <p className="demo-note"><ShieldCheck size={14}/> Role labels set account-management scope. Module actions are per-user grants checked by server APIs; Super Admin bypasses every grant check.</p>
  </>;
}
