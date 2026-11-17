'use client';

import { useEffect, useState } from 'react';
import { Card, Empty, SectionTitle } from '@/components/ui';
import { money } from '@/lib/data';

type Summary={source:'staff'|'provider';order_count:number;closed_without_delivery_count:number;order_value:number;invoiced_count:number;invoiced_value:number;payments_allocated:number;credited:number;outstanding:number};

export function IndividualOrderReport(){
  const [rows,setRows]=useState<Summary[]>([]);const [error,setError]=useState('');
  useEffect(()=>{void fetch('/api/reports/individual-orders',{cache:'no-store'}).then(async(response)=>{const body=await response.json();if(!response.ok)throw new Error(body.error||'Could not load order report.');setRows(body.bySource);}).catch((reason)=>setError(reason instanceof Error?reason.message:'Could not load order report.'));},[]);
  return <Card><SectionTitle title="Individual mess orders by source"/>{error?<div className="error-note" role="alert">{error}</div>:!rows.length?<Empty title="No individual orders reported yet" description="Order totals and invoices will appear here, split by staff and provider source."/>:<div className="table-scroll"><table><thead><tr><th>Order source</th><th>Orders</th><th>Cancelled/rejected</th><th>Order value</th><th>Invoices issued</th><th>Invoiced</th><th>Allocated payments</th><th>Credited</th><th>Outstanding</th></tr></thead><tbody>{rows.map((row)=><tr key={row.source}><td>{row.source==='staff'?'Staff entered':'External provider'}</td><td>{row.order_count}</td><td>{row.closed_without_delivery_count}</td><td>{money(row.order_value)}</td><td>{row.invoiced_count}</td><td>{money(row.invoiced_value)}</td><td>{money(row.payments_allocated)}</td><td>{money(row.credited)}</td><td>{money(row.outstanding)}</td></tr>)}</tbody></table></div>}<p className="muted small">All-time PostgreSQL totals. Order value, issued invoices, allocated payments and credit notes are reported as separate values. Hospital invoice totals are shown in the separate billing summary.</p></Card>;
}
