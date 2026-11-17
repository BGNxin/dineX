'use client';
import React from 'react';
import {Search,Plus,ArrowUpRight,ArrowDownLeft,CheckCircle2,AlertTriangle} from 'lucide-react';
export function Card({children,className='',...props}:React.HTMLAttributes<HTMLDivElement>){return <div className={'card '+className} {...props}>{children}</div>}
export function PageHeader({title,subtitle,actions}:{title:string;subtitle?:string;actions?:React.ReactNode}){return <div className="page-header"><div><h1>{title}</h1>{subtitle&&<p>{subtitle}</p>}</div><div className="page-actions">{actions}</div></div>}
export function Stat({label,value,icon:Icon,tone='mint',hint}:{label:string;value:string;icon:React.ElementType;tone?:string;hint?:string}){return <Card className="stat"><div className={'stat-icon '+tone}><Icon size={21}/></div><span className="muted small">{label}</span><strong>{value}</strong>{hint&&<span className="muted tiny">{hint}</span>}</Card>}
export function Empty({title='Nothing here yet',description='New records will appear here.'}:{title?:string;description?:string}){return <div className="empty"><Search size={26}/><b>{title}</b><span>{description}</span></div>}
export function Badge({children,tone='neutral'}:{children:React.ReactNode;tone?:string}){return <span className={'badge '+tone}>{children}</span>}
export function Field({label,children}:{label:string;children:React.ReactNode}){return <label className="field"><span>{label}</span>{children}</label>}
export function Button({children,variant='primary',className,...props}:React.ButtonHTMLAttributes<HTMLButtonElement>&{variant?:'primary'|'secondary'|'danger'|'ghost'}){return <button className={['btn',variant,className].filter(Boolean).join(' ')} {...props}>{children}</button>}
export function SectionTitle({title,action}:{title:string;action?:React.ReactNode}){return <div className="section-title"><h2>{title}</h2>{action}</div>}
export function Notice({children}:{children:React.ReactNode}){return <div className="notice"><CheckCircle2 size={18}/>{children}</div>}
export function Guard({allowed,children}:{allowed:boolean;children:React.ReactNode}){return allowed?<>{children}</>:<Card className="blocked"><AlertTriangle size={32}/><h2>Access restricted</h2><p>Your role does not have permission to view this page.</p></Card>}
export function FlowIcon({kind}:{kind:'in'|'out'}){return <span className={'flow-icon '+kind}>{kind==='in'?<ArrowDownLeft size={18}/>:<ArrowUpRight size={18}/>}</span>}
export function AddIcon(){return <Plus size={17}/>}
