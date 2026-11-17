'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import * as Icons from 'lucide-react';
import styles from './shell.module.css';
import { nav, type Role } from '@/lib/data';
import { hasUserPermission, navPermissions } from '@/lib/permissions';
import { useStore } from '@/lib/store';

const iconFor = (name: string) => {
  const icons = Icons as unknown as Record<string, React.ElementType>;
  return icons[name] || Icons.Circle;
};
const roleName = (role: Role) => ({ superadmin: 'Super Admin', admin: 'Admin', manager: 'Manager', staff: 'Staff' })[role];
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();

function PublicHeader({ staff, onSignOut, businessName }: { staff: boolean; onSignOut: () => void; businessName?: string }) {
  return <header className="public-topbar">
    <Link className="public-brand" href="/"><span className="brand-mark"><Icons.ChefHat size={22}/></span><span><b>DINEX Menu</b><small>{businessName || 'by BGNx'}</small></span></Link>
    <nav>{staff ? <><Link className="btn secondary" href="/dashboard">Dashboard</Link><button className="btn" onClick={onSignOut}>Sign out</button></> : <Link className="text-link" href="/login">Staff sign in <Icons.ArrowRight size={16}/></Link>}</nav>
  </header>;
}

export default function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [today, setToday] = useState('');
  const [signOutError, setSignOutError] = useState('');
  const { store, update, ready, sessionUser, sessionEnded, authError, refreshSession } = useStore();
  const isStaff = !!sessionUser && store.sessionType === 'staff';
  const can = (permission: string) => hasUserPermission(sessionUser, permission);
  const signOut = async () => {
    setSignOutError('');
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' });
      if (!response.ok) throw new Error('The server did not confirm sign-out. Try again.');
      update((current) => ({ ...current, sessionType: 'guest', activeUserId: null }));
      await refreshSession();
      router.push('/');
    } catch (error) {
      setSignOutError(error instanceof Error ? error.message : 'Could not sign out. Try again.');
    }
  };

  useEffect(() => {
    setToday(new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date()));
  }, []);
  useEffect(() => {
    if (ready && !isStaff && !authError && pathname !== '/' && pathname !== '/login') {
      router.replace(sessionEnded ? '/login?reason=session-ended' : '/login');
    }
  }, [ready, isStaff, sessionEnded, authError, pathname, router]);

  if (pathname === '/' || pathname === '/login') return <div className="public-layout"><PublicHeader staff={isStaff} onSignOut={signOut} businessName={sessionUser?.businessName}/>{signOutError&&<p className="error-note">{signOutError}</p>}{children}</div>;
  if (!ready || !isStaff) return <div className="public-layout"><PublicHeader staff={false} onSignOut={signOut}/><main className="public-gate"><span className="public-kicker">DINEX STAFF WORKSPACE</span><h1>Sign in to continue</h1><p>{authError || 'This area is for DINEX team members. The public menu is available to everyone.'}</p><Link className="btn primary" href="/login">Staff sign in <Icons.ArrowRight size={17}/></Link></main></div>;

  const visibleNav = nav.filter((item) => hasUserPermission(sessionUser, navPermissions[item.href]));
  const currentPermission = navPermissions[nav.find((item) => pathname === item.href || pathname.startsWith(item.href + '/'))?.href || ''];
  const accessDenied = !!currentPermission && !can(currentPermission);
  const mobileLinks = ['/dashboard', '/orders', '/billing', '/udhaar', '/dishes']
    .map((href) => nav.find((item) => item.href === href))
    .filter((item): item is typeof nav[number] => !!item && can(navPermissions[item.href]));

  const profile = <>
    <div className={styles.profile}><span className="avatar">{initials(sessionUser.name) || 'U'}</span><div className={styles.profileInfo}><b>{sessionUser.name}</b><small>{roleName(sessionUser.role)} · {sessionUser.businessName}</small></div><button className={styles.profileSignout} onClick={signOut} aria-label="Sign out" title="Sign out"><Icons.LogOut size={17}/></button></div>
    {signOutError&&<p className={styles.signOutError} role="alert">{signOutError}</p>}
  </>;

  return <div className="app-shell">
    <aside className={'sidebar ' + (open ? 'open' : '')}>
      <div className="brand"><span className="brand-mark"><Icons.ChefHat size={25}/></span><div><b>DINEX<span className="brand-dot">.</span></b><small>by BGNx</small></div><button className="close-mobile" onClick={() => setOpen(false)} aria-label="Close navigation"><Icons.X size={20}/></button></div>
      <div className="workspace-tag"><span className="live-dot"/> FOOD OPERATIONS</div>
      <nav className="side-nav">{visibleNav.map((item) => { const Icon = iconFor(item.icon); const active = pathname === item.href || pathname.startsWith(item.href + '/'); return <Link onClick={() => setOpen(false)} key={item.href} className={'nav-link ' + (active ? 'active' : '')} href={item.href}><Icon size={18}/><span>{item.label}</span>{active&&<span className="active-pip"/>}</Link>; })}</nav>
      <div className="sidebar-bottom"><div className="help-box"><Icons.Sparkles size={18}/><b>Everything in one place</b><p>One workspace for your food operations.</p></div>{profile}</div>
    </aside>
    {open&&<button className="scrim" onClick={() => setOpen(false)} aria-label="Close navigation"/>}
    <div className="main-shell">
      <header className="topbar"><button className="menu-toggle" onClick={() => setOpen(true)} aria-label="Open navigation"><Icons.Menu size={22}/></button><div className="breadcrumb"><span>Workspace</span><Icons.ChevronRight size={14}/><b>{nav.find((item) => item.href === pathname)?.label || 'DINEX'}</b></div><div className="top-actions"><span className="top-date">{today}</span>{can('account.password_change')&&<Link className="text-link" href="/account/password">Change password</Link>}<button className="btn signout-small" onClick={signOut}>Sign out</button></div></header>
      <main className={'content ' + styles.content}>{accessDenied?<div className="blocked" role="alert"><Icons.LockKeyhole size={34}/><h2>Access not assigned</h2><p>Your account does not have permission to open this module. Ask an administrator to assign the required access.</p></div>:children}</main>
    </div>
    <div className={styles.mobileNavigation}>
      <section className={styles.mobileSession} aria-label="Signed-in account"><span className="avatar">{initials(sessionUser.name) || 'U'}</span><div className={styles.mobileInfo}><b>{sessionUser.name}</b><small>{roleName(sessionUser.role)} · {sessionUser.businessName}</small></div><button onClick={signOut} aria-label="Sign out"><Icons.LogOut size={17}/><span>Sign out</span></button></section>
      {signOutError&&<p className={styles.mobileError} role="alert">{signOutError}</p>}
      <nav className={'mobile-bottom ' + styles.mobileLinks}>{mobileLinks.map((item) => { const Icon = iconFor(item.icon); return <Link key={item.href} href={item.href} className={pathname === item.href ? 'selected' : ''}><Icon size={20}/><span>{item.label}</span></Link>; })}</nav>
    </div>
  </div>;
}
