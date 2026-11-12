import type {Metadata} from 'next';import './globals.css';import './individual-orders.css';import {StoreProvider} from '@/lib/store';import Shell from '@/components/shell';
export const metadata:Metadata={title:'DINEX | Hospital Meals & Food Operations',description:'DINEX public meal menu and food operations workspace'};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="en"><body><StoreProvider><Shell>{children}</Shell></StoreProvider></body></html>}
