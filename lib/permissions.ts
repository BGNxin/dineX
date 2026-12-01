export const permissionGroups = [
  { module: 'Workspace', permissions: [
    ['dashboard.view', 'View dashboard'],
  ] },
  { module: 'Hospitals', permissions: [
    ['hospitals.view', 'View hospitals'], ['hospitals.create', 'Create hospitals'], ['hospitals.update', 'Edit hospitals'], ['hospitals.delete', 'Remove hospitals'],
  ] },
  { module: 'Catering', permissions: [
    ['catering.view', 'View catering jobs'], ['catering.create', 'Create catering jobs'], ['catering.update', 'Edit catering jobs'], ['catering.cancel', 'Cancel catering jobs'],
  ] },
  { module: 'Orders', permissions: [
    ['orders.view', 'View orders'], ['orders.create', 'Create orders'], ['orders.update', 'Correct orders'], ['orders.cancel', 'Cancel orders'], ['orders.delete', 'Archive orders'],
  ] },
  { module: 'Kitchen', permissions: [
    ['kitchen.view', 'View kitchen queue'], ['kitchen.update', 'Update preparation status'],
  ] },
  { module: 'Operational customers', permissions: [
    ['customers.view', 'View customer records'], ['customers.create', 'Create customer records'], ['customers.update', 'Edit customer records'], ['customers.delete', 'Remove customer records'],
  ] },
  { module: 'Billing', permissions: [
    ['billing.view', 'View invoices'], ['billing.create', 'Issue invoices'], ['billing.credit_note', 'Issue credit notes'],
  ] },
  { module: 'Payments and ledgers', permissions: [
    ['payments.view', 'View payments and balances'], ['payments.record', 'Record payments'], ['payments.reverse', 'Reverse payments'], ['payments.refund', 'Refund catering collections'],
  ] },
  { module: 'Cashbook', permissions: [
    ['cashbook.view', 'View cashbook'], ['cashbook.create', 'Record cashbook entries'], ['cashbook.update', 'Correct cashbook entries'],
  ] },
  { module: 'Menu and dishes', permissions: [
    ['menu.view', 'View menus and dishes'], ['menu.edit', 'Edit dishes and menus'], ['menu.publish', 'Publish menus'],
  ] },
  { module: 'Suppliers and purchases', permissions: [
    ['suppliers.view', 'View suppliers'], ['suppliers.create', 'Create suppliers'], ['suppliers.update', 'Edit suppliers'], ['suppliers.delete', 'Remove suppliers'],
    ['purchases.view', 'View purchases'], ['purchases.create', 'Create purchases'], ['purchases.update', 'Edit purchases'], ['purchases.receive', 'Record goods received'],
  ] },
  { module: 'Inventory', permissions: [
    ['inventory.view', 'View inventory'], ['inventory.adjust', 'Adjust inventory'], ['inventory.transfer', 'Transfer inventory'],
  ] },
  { module: 'Reports', permissions: [
    ['reports.view', 'View reports'], ['reports.export', 'Export reports'],
  ] },
  { module: 'User and role administration', permissions: [
    ['users.view', 'View staff accounts'], ['users.create', 'Create staff accounts'], ['users.update', 'Edit staff accounts'], ['users.delete', 'Remove staff access'], ['roles.manage', 'Assign account roles'],
  ] },
  { module: 'Account security', permissions: [ ['account.password_change', 'Change your own password'] ] },
  { module: 'Settings', permissions: [
    ['settings.view', 'View settings'], ['settings.update', 'Edit settings'],
  ] },
] as const;

export type Permission = typeof permissionGroups[number]['permissions'][number][0];
export const allPermissions = new Set<string>(permissionGroups.flatMap((group) => group.permissions.map(([key]) => key)));
export const ownerControlledPermissions = new Set<string>(['billing.create', 'billing.credit_note', 'payments.reverse', 'payments.refund']);
export const navPermissions: Record<string, Permission> = {
  '/dashboard': 'dashboard.view', '/hospitals': 'hospitals.view', '/canteen': 'hospitals.view', '/catering': 'catering.view',
  '/cloud-kitchen': 'kitchen.view', '/orders': 'orders.view', '/billing': 'billing.view', '/udhaar': 'payments.view',
  '/payments': 'payments.view', '/purchases': 'purchases.view', '/cashbook': 'cashbook.view', '/dishes': 'menu.view', '/menu': 'menu.view',
  '/reports': 'reports.view', '/users': 'users.view', '/settings': 'settings.view',
};

export function hasUserPermission(user: { role: string; permissions: string[] } | null | undefined, permission: string) {
  if (!user) return false;
  if (user.role === 'superadmin') return true;
  return allPermissions.has(permission) && user.permissions.includes(permission);
}
