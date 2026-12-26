export const PERMISSIONS = [
  'sell', 'hold', 'receipt.reprint', 'price.view', 'stock.view', 'promotion.apply', 'shift.own',
  'cost.view', 'customer.basic', 'customer.manage', 'customer.export', 'credit.use', 'credit.manage',
  'price.override', 'discount.override', 'return.post', 'approve',
  'catalog.edit', 'import', 'stock.adjust', 'purchasing', 'shift.any', 'expenses',
  'reports', 'export', 'staff', 'settings', 'audit', 'backup', 'location.any',
] as const;
export type Permission = (typeof PERMISSIONS)[number];
export const ROLES = ['CASHIER', 'ADMIN'] as const;
export type Role = (typeof ROLES)[number];
const cashier: Permission[] = ['sell', 'hold', 'receipt.reprint', 'price.view', 'stock.view', 'promotion.apply', 'shift.own', 'customer.basic', 'credit.use'];
export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  CASHIER: new Set(cashier),
  ADMIN: new Set(PERMISSIONS),
};
export const can = (role: Role, p: Permission) => ROLE_PERMISSIONS[role].has(p);
