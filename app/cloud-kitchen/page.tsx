'use client';

import Link from 'next/link';
import { BellRing, Store } from 'lucide-react';
import { Card, PageHeader } from '@/components/ui';
import { HospitalKitchenBoard } from '@/components/hospital-kitchen-board';
import { IndividualKitchenQueue } from '@/components/individual-kitchen-queue';
import { CateringKitchenQueue } from '@/components/catering-kitchen-queue';

export default function CloudKitchen() {
  return <>
    <PageHeader title="Kitchen Operations" subtitle="Process individual mess orders together, regardless of entry channel." actions={<Link className="btn secondary" href="/menu"><Store size={17}/> Manage Public Menu</Link>}/>
    <HospitalKitchenBoard/>
    <IndividualKitchenQueue/>
    <CateringKitchenQueue/>
    <div className="feature-note standalone"><BellRing size={22}/><div><b>Provider notifications</b><p>Live delivery notifications require a configured provider integration and contract.</p></div></div>
    <Card className="muted small">Hospital quantities can be assigned and tracked by cooking centre. Individual order routing remains centre-neutral. Manage hospital requests in <Link href="/hospitals">Hospital Operations</Link>.</Card>
  </>;
}
