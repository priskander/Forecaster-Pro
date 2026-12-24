import type { PrivilegeKey, UserSession } from '../types/propertyReceipt';

export const ALL_PRIVILEGES: PrivilegeKey[] = [
  'receipt:create',
  'receipt:dispatch',
  'receipt:edit_data',
  'template:customize',
  'admin:manage_roles',
  'audit:view'
];

export const PRIVILEGE_METADATA: Record<
  PrivilegeKey,
  { label: string; category: 'Receipts' | 'Template' | 'Administration'; description: string }
> = {
  'receipt:create': {
    label: 'Create Receipts',
    category: 'Receipts',
    description: 'Log new rental or financial transactions and generate official bilingual receipts.'
  },
  'receipt:dispatch': {
    label: 'Dispatch Receipts',
    category: 'Receipts',
    description: 'Print, download PDF, or send receipts directly via WhatsApp or Email.'
  },
  'receipt:edit_data': {
    label: 'Edit & Delete Records',
    category: 'Receipts',
    description: 'Modify, correct, or delete saved receipts, property units, and financial figures.'
  },
  'template:customize': {
    label: 'Customize Receipt Template',
    category: 'Template',
    description: 'Add/remove custom fields, rename English/Arabic labels, and toggle VAT, Security Deposit & Utilities.'
  },
  'admin:manage_roles': {
    label: 'Manage Roles & Privileges',
    category: 'Administration',
    description: 'Access Admin Control Panel to provision users and assign roles, responsibilities, and privileges.'
  },
  'audit:view': {
    label: 'View Audit Logs',
    category: 'Administration',
    description: 'Inspect immutable system audit history inside the Admin Control Panel.'
  }
};

export interface RolePreset {
  id: string;
  name: string;
  roles: string[];
  responsibilities: string[];
  privileges: PrivilegeKey[];
}

export const ROLE_PRESETS: RolePreset[] = [
  {
    id: 'landlord_owner',
    name: 'Landlord Owner (Full Control)',
    roles: ['Landlord Owner'],
    responsibilities: [
      'Full governance over organization property portfolio and team access',
      'Assign roles, responsibilities, and privileges',
      'Inspect complete compliance audit trail',
      'Create, edit, delete, and dispatch bilingual receipts',
      'Customize English & Arabic receipt templates'
    ],
    privileges: [...ALL_PRIVILEGES]
  },
  {
    id: 'property_manager',
    name: 'Property Manager',
    roles: ['Property Manager'],
    responsibilities: [
      'Issue, edit, and dispatch tenant rental receipts',
      'Maintain bilingual receipt labels and fee modules',
      'Review operational audit log history'
    ],
    privileges: [
      'receipt:create',
      'receipt:dispatch',
      'receipt:edit_data',
      'template:customize',
      'audit:view'
    ]
  },
  {
    id: 'leasing_coordinator',
    name: 'Leasing & Collections Clerk',
    roles: ['Leasing Coordinator'],
    responsibilities: [
      'Log rent collections and generate official receipts',
      'Print, PDF export, and dispatch receipts to tenants'
    ],
    privileges: ['receipt:create', 'receipt:dispatch']
  },
  {
    id: 'compliance_auditor',
    name: 'External Auditor (Read & Audit)',
    roles: ['Compliance Auditor'],
    responsibilities: [
      'Inspect receipts and verify full system audit log trail'
    ],
    privileges: ['audit:view']
  },
  {
    id: 'viewer_only',
    name: 'Read-Only Viewer',
    roles: ['Viewer'],
    responsibilities: [
      'View portfolio units and previously issued receipts only'
    ],
    privileges: []
  }
];

const WORKSPACE_WRITE_PRIVILEGES: ReadonlySet<PrivilegeKey> = new Set([
  'receipt:create',
  'receipt:dispatch',
  'receipt:edit_data',
  'template:customize'
]);

// Supabase sessions use the verified platform role; local/demo sessions keep their own role field.
export function isStrictSuperAdminSession(
  user: Pick<UserSession, 'isDemo' | 'authProvider' | 'platformRole' | 'role'> | null | undefined
): boolean {
  if (!user || user.isDemo) return false;
  if (user.authProvider === 'supabase') return user.platformRole === 'super_admin';
  return String(user.role || '').trim().toLowerCase() === 'super_admin';
}

export function isReadOnlyViewerSession(
  user:
    | Pick<UserSession, 'isDemo' | 'authProvider' | 'workspaceRole' | 'hasWorkspaceMembership' | 'role'>
    | null
    | undefined
): boolean {
  if (!user) return true;
  if (user.authProvider === 'supabase' && !user.isDemo) {
    if (!user.hasWorkspaceMembership || !user.workspaceRole) return true;
    return user.workspaceRole === 'viewer';
  }
  return String(user.role || '').trim().toLowerCase() === 'viewer';
}

export function canWriteWorkspaceRecords(
  user:
    | Pick<UserSession, 'id' | 'isDemo' | 'authProvider' | 'workspaceRole' | 'hasWorkspaceMembership' | 'organizationId' | 'role'>
    | null
    | undefined
): boolean {
  if (!user || !user.id) return false;
  if (user.authProvider === 'supabase' && !user.isDemo) {
    return Boolean(
      user.hasWorkspaceMembership &&
        user.organizationId &&
        user.workspaceRole &&
        user.workspaceRole !== 'viewer'
    );
  }
  return String(user.role || '').trim().toLowerCase() !== 'viewer';
}

export function canSubmitWorkspaceChangeRequest(
  user:
    | Pick<UserSession, 'id' | 'isDemo' | 'authProvider' | 'workspaceRole' | 'hasWorkspaceMembership' | 'organizationId'>
    | null
    | undefined
): boolean {
  if (!user || !user.id || user.isDemo || user.authProvider !== 'supabase') return false;
  return Boolean(
    user.hasWorkspaceMembership &&
      user.organizationId &&
      (user.workspaceRole === 'viewer' || user.workspaceRole === 'contributor')
  );
}

/**
 * Dynamically evaluate whether the signed-in user holds a specific granular privilege.
 * Access is resolved exclusively from user.id, user.name, user.roles, and user.privileges
 * returned by the authenticated session — never from hardcoded email addresses.
 * Viewer and unverified Supabase workspace sessions never hold workspace write privileges.
 */
export function hasPrivilege(
  user:
    | Pick<
        UserSession,
        'id' | 'name' | 'roles' | 'privileges' | 'isDemo' | 'authProvider' | 'workspaceRole' | 'hasWorkspaceMembership' | 'role'
      >
    | null
    | undefined,
  privilege: PrivilegeKey
): boolean {
  if (!user || !user.id || !Array.isArray(user.privileges)) {
    return false;
  }
  if (WORKSPACE_WRITE_PRIVILEGES.has(privilege) && isReadOnlyViewerSession(user)) {
    return false;
  }
  return user.privileges.includes(privilege);
}

export function hasAnyPrivilege(
  user:
    | Pick<
        UserSession,
        'id' | 'name' | 'roles' | 'privileges' | 'isDemo' | 'authProvider' | 'workspaceRole' | 'hasWorkspaceMembership' | 'role'
      >
    | null
    | undefined,
  privileges: PrivilegeKey[]
): boolean {
  if (!user || !user.id || !Array.isArray(user.privileges)) {
    return false;
  }
  return privileges.some(priv => hasPrivilege(user, priv));
}

export function hasRole(
  user: Pick<UserSession, 'roles'> | null | undefined,
  roleName: string
): boolean {
  if (!user || !Array.isArray(user.roles)) return false;
  const target = roleName.trim().toLowerCase();
  return user.roles.some(r => String(r).trim().toLowerCase() === target);
}
