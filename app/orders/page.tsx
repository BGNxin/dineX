'use client';

import Link from 'next/link';
import { Plus } from 'lucide-react';
import { PageHeader } from '@/components/ui';
import { IndividualOrders } from '@/components/individual-orders';

export default function Orders() {
  return <>
    <PageHeader title="Individual Mess Orders" subtitle="Staff-entered and provider-originated orders share the same PostgreSQL lifecycle." actions={<Link className="btn primary" href="/billing"><Plus size={17}/> Open Billing</Link>}/>
    <IndividualOrders/>
  </>;
}
