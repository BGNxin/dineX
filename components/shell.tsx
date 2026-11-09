'use client';
import React,{useEffect,useState} from 'react';
import Link from 'next/link';import {usePathname,useRouter} from 'next/navigation';
import * as Icons from 'lucide-react';
import {nav} from '@/lib/data';import {useStore} from '@/lib/store';
const ico=(name:string)=>{const map=Icons as unknown as Record<string,React.ElementType>;return map[name]||Icons.Circle};
function PublicHeader({staff,onSignOut}:{staff:boolean;onSignOut:()=>void}){return <header className="public-topbar"><Link className="public-brand" href="/"><span className="brand-mark"><Icons.ChefHat size={22}/></span><span><b>DINEX Menu</b><small>by BGNx</small></span></Link><nav>{staff?<><Link className="btn secondary" href="/dashboard">Dashboard</Link><button className="btn" onClick={onSignOut}>Sign out</button></>:<Link className="text-link" href="/login">Staff sign in <Icons.ArrowRight size={16}/></Link>}</nav></header>}
export default function Shell({children}:{children:React.ReactNode}){
 const pathname=usePathname();const router=useRouter();const [open,setOpen]=useState(false);const [today,setToday]=useState('');const {store,update,ready,sessionUser,authError}=useStore();
 const signOut=async()=>{await fetch('/api/auth/logout',{method:'POST'}).catch(()=>{});update(s=>({...s,sessionType:'guest',activeUserId:null}));router.push('/')};
 useEffect(()=>{setToday(new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric'}).format(new Date()))},[]);
 useEffect(()=>{if(ready&&store.sessionType!=='staff'&&pathname!=='/'&&pathname!=='/login')router.replace('/login?reason=session-ended')},[ready,store.sessionType,pathname,router]);
 useEffect(()=>{if(ready&&store.sessionType!=='staff'&&pathname!=='/'&&pathname!=='/login')router.replace('/login?reason=session-ended')},[ready,store.sessionType,pathname,router]);
 if(pathname==='/'||pathname==='/login')return <div className="public-layout"><PublicHeader staff={store.sessionType==='staff'} onSignOut={signOut}/>{children}</div>;
 if(!ready||store.sessionType!=='staff')return <div className="public-layout"><PublicHeader staff={false} onSignOut={signOut}/><main className="public-gate"><span className="public-kicker">DINEX STAFF WORKSPACE</span><h1>Sign in to continue</h1><p>{authError||'This area is for DINEX team members. The public menu is available to everyone.'}</p><Link className="btn primary" href="/login">Staff sign in <Icons.ArrowRight size={17}/></Link></main></div>;
 const visible=nav.filter(n=>!(n.href==='/users'&&store.role==='staff')&&!(store.role==='staff'&&['/settings','/reports','/cashbook'].includes(n.href)));
 return <div className="app-shell"><aside className={'sidebar '+(open?'open':'')}>
  <div className="brand"><span className="brand-mark"><Icons.ChefHat size={25}/></span><div><b>DINEX<span className="brand-dot">.</span></b><small>by BGNx</small></div><button className="close-mobile" onClick={()=>setOpen(false)}><Icons.X size={20}/></button></div>
  <div className="workspace-tag"><span className="live-dot"/> FOOD OPERATIONS <span className="workspace-pill">DEMO</span></div>
  <nav className="side-nav">{visible.map(n=>{const Icon=ico(n.icon);const active=pathname===n.href||pathname.startsWith(n.href+'/');return <Link onClick={()=>setOpen(false)} key={n.href} className={'nav-link '+(active?'active':'')} href={n.href}><Icon size={18}/><span>{n.label}</span>{active&&<span className="active-pip"/>}</Link>})}</nav>
  <div className="sidebar-bottom"><div className="help-box"><Icons.Sparkles size={18}/><b>Everything in one place</b><p>One workspace for all your food businesses.</p></div><div className="sidebar-user"><span className="avatar">FH</span><div><b>{sessionUser?.name||'Staff member'}</b><small>{store.role}</small></div></div></div>
 </aside>{open&&<button className="scrim" onClick={()=>setOpen(false)} aria-label="Close navigation"/>}
 <div className="main-shell"><header className="topbar"><button className="menu-toggle" onClick={()=>setOpen(true)} aria-label="Open navigation"><Icons.Menu size={22}/></button><div className="breadcrumb"><span>Workspace</span><Icons.ChevronRight size={14}/><b>{nav.find(n=>n.href===pathname)?.label||'DINEX'}</b></div><div className="top-actions"><span className="top-date">{today}</span>{['superadmin','admin','manager'].includes(store.role)&&<Link className="text-link" href="/account/password">Change password</Link>}<button className="btn signout-small" onClick={signOut}>Sign out</button></div></header><main className="content">{children}</main></div>
 <nav className="mobile-bottom">{[{href:'/dashboard',icon:Icons.House,label:'Home'},{href:'/orders',icon:Icons.ClipboardList,label:'Orders'},{href:'/billing',icon:Icons.ReceiptText,label:'New Bill'},{href:'/udhaar',icon:Icons.HandCoins,label:'Udhaar'},{href:'/dishes',icon:Icons.UtensilsCrossed,label:'Dishes'}].map(n=><Link key={n.href} href={n.href} className={pathname===n.href?'selected':''}><n.icon size={20}/><span>{n.label}</span></Link>)}</nav>
 </div>
}
