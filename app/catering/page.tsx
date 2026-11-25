'use client';

import Link from 'next/link';
import { CalendarDays, CircleAlert } from 'lucide-react';
import { Card, PageHeader } from '@/components/ui';

export default function Catering() {
  return <>
    <PageHeader title="Catering" subtitle="Event catering bookings are not yet a PostgreSQL-backed DINEX workflow."/>
    <Card className="feature-note"><CircleAlert size={24}/><div><b>Booking entry is disabled</b><p>This screen previously stored sample enquiries only in browser state. It no longer displays or accepts demo bookings. DINEX has no catering booking schema or API, so quotations, guest counts, tax and advances cannot be safely persisted here.</p><p>Use the supported hospital and individual meal-order workflows for current operations.</p><div className="button-row"><Link className="btn secondary" href="/hospitals"><CalendarDays size={16}/> Hospital Operations</Link><Link className="btn secondary" href="/orders">Individual Orders</Link></div></div></Card>
  </>;
}
