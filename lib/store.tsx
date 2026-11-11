'use client';
import React,{createContext,useContext,useEffect,useState} from 'react';
import {initial,Store} from './data';
export type SessionUser={id:string;username:string;name:string;role:Store['role'];active:boolean;permissions:string[];businessName:string};
type Context={store:Store;update:(fn:(s:Store)=>Store)=>void;ready:boolean;reset:()=>void;sessionUser:SessionUser|null;authError:string;refreshSession:()=>Promise<void>};
const C=createContext<Context|null>(null);
export function StoreProvider({children}:{children:React.ReactNode}){
 const [store,setStore]=useState<Store>(initial);const [ready,setReady]=useState(false);const [sessionUser,setSessionUser]=useState<SessionUser|null>(null);const [authError,setAuthError]=useState('');
 const refreshSession=async()=>{try{const r=await fetch('/api/auth/me',{cache:'no-store'});if(r.status===401){setSessionUser(null);setStore(s=>({...s,sessionType:'guest',activeUserId:null,role:initial.role}));setAuthError('');return}const body=await r.json();if(!r.ok)throw new Error(body.error||'Could not reach the authentication service.');setSessionUser(body.user);setStore(s=>({...s,sessionType:'staff',activeUserId:body.user.id,role:body.user.role}));setAuthError('')}catch(e){setSessionUser(null);setStore(s=>({...s,sessionType:'guest',activeUserId:null,role:initial.role}));setAuthError(e instanceof Error?e.message:'Authentication service unavailable.')}};
 useEffect(()=>{try{const v=localStorage.getItem('foodhub-demo-v1');if(v){const saved={...initial,...JSON.parse(v)} as Store;setStore({...saved,sessionType:'guest',activeUserId:null,role:initial.role})}}catch{}void refreshSession().finally(()=>setReady(true));const timer=window.setInterval(()=>void refreshSession(),15000);return()=>window.clearInterval(timer)},[]);
 useEffect(()=>{if(ready){const {sessionType:_session,activeUserId:_id,role:_role,...demoData}=store;localStorage.setItem('foodhub-demo-v1',JSON.stringify(demoData))}},[store,ready]);
 const update=(fn:(s:Store)=>Store)=>setStore(s=>fn(s));const reset=()=>setStore(initial);
 return <C.Provider value={{store,update,ready,reset,sessionUser,authError,refreshSession}}>{children}</C.Provider>;
}
export function useStore(){const c=useContext(C);if(!c)throw Error('StoreProvider missing');return c}
