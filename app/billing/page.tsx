'use client';
import {PageHeader} from '@/components/ui';
import {IndividualOrderBilling} from '@/components/individual-order-billing';
import {HospitalBilling} from '@/components/hospital-billing';
export default function Billing(){return <><PageHeader title="Billing" subtitle="Hospital invoices require staff-entered billed quantities and rates. Individual mess billing remains separate."/><HospitalBilling/><IndividualOrderBilling/></>}
