export const PERMISSIONS = {
  VIEW_DASHBOARD: 'view_dashboard',
  MANAGE_ORDERS: 'manage_orders',
  MANAGE_MENU: 'manage_menu',
  MANAGE_INVENTORY: 'manage_inventory',
  MANAGE_STAFF: 'manage_staff',
  MANAGE_SETTINGS: 'manage_settings',
  VIEW_REPORTS: 'view_reports',
  MANAGE_BILLING: 'manage_billing',
  MANAGE_ATTENDANCE: 'manage_attendance',
  MANAGE_PAYROLL: 'manage_payroll',
  // Not an access right: turns on the two-step staff login for this role.
  REQUIRE_TWO_STEP_LOGIN: 'require_two_step_login',
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const PERMISSION_DEFINITIONS = [
  {
    code: PERMISSIONS.VIEW_DASHBOARD,
    label: 'Lihat Dashboard',
    description: 'Akses ringkasan dan statistik utama.',
  },
  {
    code: PERMISSIONS.MANAGE_ORDERS,
    label: 'Kelola Order',
    description: 'Buat, proses, dan ubah status order (termasuk meja).',
  },
  {
    code: PERMISSIONS.MANAGE_MENU,
    label: 'Kelola Menu',
    description: 'Tambah dan ubah menu serta kategori.',
  },
  {
    code: PERMISSIONS.MANAGE_INVENTORY,
    label: 'Kelola Inventori',
    description: 'Atur stok bahan atau barang.',
  },
  {
    code: PERMISSIONS.MANAGE_STAFF,
    label: 'Kelola Karyawan',
    description: 'Tambah, edit, dan atur akses karyawan.',
  },
  {
    code: PERMISSIONS.MANAGE_SETTINGS,
    label: 'Kelola Pengaturan',
    description: 'Ubah pengaturan restoran dan tampilan.',
  },
  {
    code: PERMISSIONS.VIEW_REPORTS,
    label: 'Lihat Laporan',
    description: 'Akses laporan dan data transaksi.',
  },
  {
    code: PERMISSIONS.MANAGE_BILLING,
    label: 'Kelola Billing',
    description: 'Kelola paket dan tagihan.',
  },
  {
    code: PERMISSIONS.MANAGE_ATTENDANCE,
    label: 'Kelola Absensi',
    description: 'Catat dan kelola kehadiran karyawan.',
  },
  {
    code: PERMISSIONS.MANAGE_PAYROLL,
    label: 'Kelola Penggajian',
    description: 'Buat dan kelola slip gaji karyawan.',
  },
  {
    code: PERMISSIONS.REQUIRE_TWO_STEP_LOGIN,
    label: 'Wajib Login 2 Lapis',
    description: 'Login harus memakai PIN restoran, lalu email dan PIN karyawan. Tanpa ini cukup PIN karyawan.',
  },
] as const;

// Permissions that are security settings rather than access rights: never
// granted automatically (legacy roles, "select all" defaults).
export const LOGIN_POLICY_PERMISSION_CODES: PermissionCode[] = [PERMISSIONS.REQUIRE_TWO_STEP_LOGIN];

export const DEFAULT_PERMISSION_CODES: PermissionCode[] = PERMISSION_DEFINITIONS.map(
  (permission) => permission.code
).filter((code) => !LOGIN_POLICY_PERMISSION_CODES.includes(code));

const LEGACY_ROLE_PERMISSIONS: Record<string, PermissionCode[]> = {
  admin: DEFAULT_PERMISSION_CODES,
  manager: [
    PERMISSIONS.VIEW_DASHBOARD,
    PERMISSIONS.MANAGE_ORDERS,
    PERMISSIONS.MANAGE_MENU,
    PERMISSIONS.MANAGE_INVENTORY,
    PERMISSIONS.VIEW_REPORTS,
    PERMISSIONS.MANAGE_ATTENDANCE,
    PERMISSIONS.MANAGE_PAYROLL,
  ],
  cashier: [
    PERMISSIONS.VIEW_DASHBOARD,
    PERMISSIONS.MANAGE_ORDERS,
    PERMISSIONS.VIEW_REPORTS,
  ],
  waiter: [PERMISSIONS.VIEW_DASHBOARD, PERMISSIONS.MANAGE_ORDERS],
  kitchen: [PERMISSIONS.VIEW_DASHBOARD, PERMISSIONS.MANAGE_ORDERS],
};

export function getLegacyRolePermissions(role?: string | null): PermissionCode[] {
  if (!role) return [];
  return LEGACY_ROLE_PERMISSIONS[role] ?? [];
}

export function normalizePermissions(
  permissions: Array<string | null | undefined> | undefined
): string[] {
  const set = new Set<string>();
  (permissions || []).forEach((permission) => {
    if (permission) set.add(permission);
  });
  return Array.from(set);
}

export function mergePermissions(
  ...permissionLists: Array<Array<string | null | undefined> | undefined>
): string[] {
  const set = new Set<string>();
  permissionLists.forEach((list) => {
    (list || []).forEach((permission) => {
      if (permission) set.add(permission);
    });
  });
  return Array.from(set);
}

export function hasPermission(userPermissions: string[] | undefined, required: PermissionCode): boolean {
  if (!required) return true;
  if (!userPermissions) return false;
  if (userPermissions.includes('*')) return true;
  return userPermissions.includes(required);
}

export const DASHBOARD_ROUTE_PERMISSIONS: Array<{ prefix: string; permission: PermissionCode }> = [
  { prefix: '/dashboard/settings', permission: PERMISSIONS.MANAGE_SETTINGS },
  { prefix: '/dashboard/employees', permission: PERMISSIONS.MANAGE_STAFF },
  { prefix: '/dashboard/inventory', permission: PERMISSIONS.MANAGE_INVENTORY },
  { prefix: '/dashboard/menu', permission: PERMISSIONS.MANAGE_MENU },
  { prefix: '/dashboard/public-orders', permission: PERMISSIONS.MANAGE_ORDERS },
  { prefix: '/dashboard/orders', permission: PERMISSIONS.MANAGE_ORDERS },
  { prefix: '/dashboard/tables', permission: PERMISSIONS.MANAGE_ORDERS },
  { prefix: '/dashboard/transactions', permission: PERMISSIONS.VIEW_REPORTS },
  { prefix: '/dashboard/analytics', permission: PERMISSIONS.VIEW_REPORTS },
  { prefix: '/dashboard/billing', permission: PERMISSIONS.MANAGE_BILLING },
  { prefix: '/dashboard/attendance', permission: PERMISSIONS.MANAGE_ATTENDANCE },
  { prefix: '/dashboard/payroll', permission: PERMISSIONS.MANAGE_PAYROLL },
  { prefix: '/dashboard', permission: PERMISSIONS.VIEW_DASHBOARD },
];

export function getRequiredPermissionForPath(pathname: string): PermissionCode | null {
  const match = DASHBOARD_ROUTE_PERMISSIONS.find((entry) => pathname.startsWith(entry.prefix));
  return match?.permission ?? null;
}
