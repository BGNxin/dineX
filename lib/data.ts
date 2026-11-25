export type Role = 'superadmin' | 'admin' | 'manager' | 'staff';

export const money = (value: number) =>
  `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;

export const nav = [
  { href: '/dashboard', label: 'Dashboard', icon: 'LayoutDashboard' },
  { href: '/hospitals', label: 'Hospitals', icon: 'Hospital' },
  { href: '/canteen', label: 'Canteen', icon: 'HeartPulse' },
  { href: '/catering', label: 'Catering', icon: 'CalendarDays' },
  { href: '/cloud-kitchen', label: 'Cloud Kitchen', icon: 'ShoppingBag' },
  { href: '/orders', label: 'All Orders', icon: 'ClipboardList' },
  { href: '/billing', label: 'New Bill', icon: 'ReceiptText' },
  { href: '/udhaar', label: 'Udhaar', icon: 'HandCoins' },
  { href: '/purchases', label: 'Purchases', icon: 'PackageCheck' },
  { href: '/payments', label: 'Payments', icon: 'Wallet' },
  { href: '/cashbook', label: 'Cashbook', icon: 'ArrowLeftRight' },
  { href: '/dishes', label: 'Dishes & Prices', icon: 'UtensilsCrossed' },
  { href: '/menu', label: "Today's Menu", icon: 'BookOpen' },
  { href: '/reports', label: 'Reports', icon: 'ChartColumnIncreasing' },
  { href: '/users', label: 'Staff Users & Permissions', icon: 'UsersRound' },
  { href: '/settings', label: 'Settings', icon: 'Settings' },
];
