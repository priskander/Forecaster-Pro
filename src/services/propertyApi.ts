import type { User } from '@supabase/supabase-js';
import {
  disableOfflineMode,
  evaluateAdminFlags,
  formatFriendlySupabaseError,
  resolveSubscriptionTier,
  supabase,
  supabaseSignInWithPassword,
  supabaseSignUp,
  verifySupabaseAccessFromServer
} from '../lib/supabaseClient';
import type {
  AuditEventPayload,
  DispatchChannel,
  LandlordProfile,
  LeaseContractRecord,
  LeaseContractTemplate,
  PrivilegeKey,
  PropertyReceipt,
  PropertyUnit,
  PropertyWorkspace,
  RbacDirectoryUser,
  ReceiptTemplateConfig,
  TenantProfile,
  UserSession
} from '../types/propertyReceipt';
import { DEMO_MEMORY_TOKEN, handleDemoPropertyApiRequest } from '../utils/storageSecurity';
import { createDefaultReceiptTemplate, normalizePropertyWorkspace } from '../utils/receiptNormalizer';
import { hydrateLandlordWithPersonalId, savePersonalRentalIdentity } from '../utils/personalIdStore';

const ALL_OWNER_PRIVILEGES: PrivilegeKey[] = [
  'receipt:create',
  'receipt:dispatch',
  'receipt:edit_data',
  'template:customize',
  'admin:manage_roles',
  'audit:view'
];

export function mapSupabaseUser(
  sbUser: User,
  verified?: {
    fullName?: string;
    email?: string;
    platformRole?: 'super_admin' | 'app_admin' | null;
    isSuperAdmin?: boolean;
    isAppAdmin?: boolean;
    organizationId?: string | null;
    workspaceName?: string | null;
    workspaceRole?: 'owner' | 'manager' | 'contributor' | 'member' | 'viewer' | null;
    hasWorkspaceMembership?: boolean;
    subscriptionTier?: string;
    propertyRole?: 'landlord' | 'tenant' | 'both';
  } | null,
  fallbackName?: string
): UserSession {
  const { isSuperAdmin, isAppAdmin, isAdmin, effectiveRole } = evaluateAdminFlags(verified, sbUser);
  const wsRole = verified?.hasWorkspaceMembership ? verified.workspaceRole || null : null;
  const orgId = verified?.hasWorkspaceMembership && verified.organizationId ? verified.organizationId : null;
  const resolvedTier = resolveSubscriptionTier(
    verified?.platformRole || wsRole || 'viewer',
    verified?.subscriptionTier
  );

  // Strict separation: workspace receipt/template privileges derive ONLY from verified organization_members role.
  // Platform roles grant ONLY platform admin/audit governance unless user also holds workspace membership.
  const privSet = new Set<PrivilegeKey>();
  if (wsRole === 'owner') {
    ALL_OWNER_PRIVILEGES.forEach(p => privSet.add(p));
  } else if (wsRole === 'manager') {
    ['receipt:create', 'receipt:dispatch', 'receipt:edit_data', 'template:customize', 'audit:view'].forEach(p =>
      privSet.add(p as PrivilegeKey)
    );
  } else if (wsRole === 'contributor' || wsRole === 'member') {
    privSet.add('receipt:create');
    privSet.add('receipt:dispatch');
  }
  if (isSuperAdmin || isAppAdmin) {
    privSet.add('admin:manage_roles');
    privSet.add('audit:view');
  }

  const displayRoles: string[] = [];
  if (isSuperAdmin) displayRoles.push('Super Admin');
  else if (isAppAdmin) displayRoles.push('App Admin');
  if (wsRole) {
    displayRoles.push(
      wsRole === 'owner'
        ? 'Workspace Owner'
        : wsRole === 'manager'
          ? 'Workspace Manager'
          : wsRole === 'contributor' || wsRole === 'member'
            ? 'Workspace Contributor'
            : 'Workspace Viewer'
    );
  } else if (!isSuperAdmin && !isAppAdmin) {
    displayRoles.push('No Workspace Membership');
  }

  return {
    id: sbUser.id,
    name: String(
      verified?.fullName || (sbUser.user_metadata as any)?.full_name || fallbackName || sbUser.email?.split('@')[0] || 'User'
    ),
    email: verified?.email || sbUser.email || '',
    role: effectiveRole,
    supabaseRole: wsRole || (isSuperAdmin ? 'super_admin' : isAppAdmin ? 'app_admin' : 'viewer'),
    platformRole: verified?.platformRole || (isSuperAdmin ? 'super_admin' : isAppAdmin ? 'app_admin' : null),
    workspaceRole: wsRole,
    workspaceName: verified?.workspaceName || null,
    hasWorkspaceMembership: Boolean(verified?.hasWorkspaceMembership && orgId && wsRole),
    isAppAdmin,
    authProvider: 'supabase',
    subscription_tier: resolvedTier,
    tier: resolvedTier,
    organizationId: orgId,
    vaultId: orgId ? `org_${orgId.toLowerCase()}` : undefined,
    isPrimary: wsRole === 'owner',
    isMainAdmin: isSuperAdmin,
    isSuperAdmin,
    isAdmin,
    isDemo: false,
    roles: displayRoles,
    responsibilities: [
      ...(isSuperAdmin || isAppAdmin ? ['Platform Governance (Separated from Workspace Data)'] : []),
      ...(wsRole
        ? [wsRole === 'viewer' ? 'Read-Only Portfolio Oversight' : 'Verified Workspace Member Governance']
        : ['No Active Organization Membership'])
    ],
    privileges: Array.from(privSet)
  };
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string
): Promise<T> {
  if (token === DEMO_MEMORY_TOKEN) {
    return handleDemoPropertyApiRequest<T>(url, options);
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined)
  };
  if (token && token !== '__cookie__') {
    headers.Authorization = `Bearer ${token}`;
  }

  let res: Response;
  try {
    res = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers
    });
  } catch (err) {
    throw new Error(formatFriendlySupabaseError(err, 'Unable to reach workspace server.'));
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) {
    const err = new Error(data?.error || `Request failed (${res.status})`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export const propertyApi = {
  getSystemStatus() {
    return requestJson<{ ok: boolean; demoModeEnabled: boolean; emailConfigured: boolean }>(
      '/api/public/system-status'
    );
  },

  async login(email: string, password: string) {
    const data = await supabaseSignInWithPassword(email, password);
    disableOfflineMode();
    const accessToken = data.session.access_token;
    try {
      const me = await requestJson<{ ok: boolean; user: UserSession }>(
        '/api/auth/me',
        { method: 'GET' },
        accessToken
      );
      if (me?.ok && me.user) {
        return { ok: true, token: accessToken, user: me.user };
      }
    } catch {
      // Fallback to verified client RPCs if backend route unavailable
    }
    const verified = await verifySupabaseAccessFromServer(data.user);
    return {
      ok: true,
      token: accessToken,
      user: mapSupabaseUser(data.user, verified)
    };
  },

  async register(name: string, email: string, password: string, legalAcceptedAt?: string) {
    const data = await supabaseSignUp(name, email, password, 'landlord', legalAcceptedAt);
    disableOfflineMode();
    if (!data.session) {
      return {
        ok: true,
        requiresEmailConfirmation: true,
        token: '',
        user: mapSupabaseUser(data.user!, null, name),
        message: 'Account created! Please confirm your email from your inbox, then sign in.'
      };
    }
    const accessToken = data.session.access_token;
    try {
      const me = await requestJson<{ ok: boolean; user: UserSession }>(
        '/api/auth/me',
        { method: 'GET' },
        accessToken
      );
      if (me?.ok && me.user) {
        return { ok: true, requiresEmailConfirmation: false, token: accessToken, user: me.user };
      }
    } catch {}
    const verified = await verifySupabaseAccessFromServer(data.user!);
    return {
      ok: true,
      requiresEmailConfirmation: false,
      token: accessToken,
      user: mapSupabaseUser(data.user!, verified, name)
    };
  },

  demoLogin() {
    return requestJson<{ ok: boolean; token: string; user: UserSession }>(
      '/api/auth/demo-login',
      { method: 'POST', body: JSON.stringify({}) }
    );
  },

  async fetchCurrentUser(token: string) {
    if (token === DEMO_MEMORY_TOKEN) {
      return handleDemoPropertyApiRequest<{ ok: boolean; user: UserSession }>('/api/auth/me', { method: 'GET' });
    }
    try {
      const { data } = await supabase.auth.getSession();
      if (data?.session?.access_token && data.session.user) {
        disableOfflineMode();
        try {
          const me = await requestJson<{ ok: boolean; user: UserSession }>(
            '/api/auth/me',
            { method: 'GET' },
            data.session.access_token
          );
          if (me?.ok && me.user) {
            return me;
          }
        } catch {
          const verified = await verifySupabaseAccessFromServer(data.session.user);
          return {
            ok: true,
            user: mapSupabaseUser(data.session.user, verified)
          };
        }
      }
    } catch {}
    return requestJson<{ ok: boolean; user: UserSession }>(
      '/api/auth/me',
      { method: 'GET' },
      token
    );
  },

  async logout(token: string) {
    try {
      await supabase.auth.signOut();
    } catch {}
    return requestJson<{ ok: boolean }>(
      '/api/auth/logout',
      { method: 'POST', body: JSON.stringify({}) },
      token
    ).catch(() => ({ ok: true }));
  },

  async fetchWorkspace(token: string) {
    if (token === DEMO_MEMORY_TOKEN) {
      const demoRes = handleDemoPropertyApiRequest<{
        ok: boolean;
        workspace: PropertyWorkspace;
        rbac: { roles: string[]; responsibilities: string[]; privileges: PrivilegeKey[] };
      }>('/api/property-suite/workspace', { method: 'GET' });
      return {
        ...demoRes,
        workspace: normalizePropertyWorkspace(demoRes.workspace)
      };
    }
    try {
      const res = await requestJson<{
        ok: boolean;
        workspace: PropertyWorkspace;
        rbac: { roles: string[]; responsibilities: string[]; privileges: PrivilegeKey[] };
      }>('/api/property-suite/workspace', { method: 'GET' }, token);
      const normWs = normalizePropertyWorkspace(res.workspace);
      normWs.landlord = hydrateLandlordWithPersonalId(normWs.landlord);
      return {
        ...res,
        workspace: normWs
      };
    } catch (err) {
      const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      if (data?.session?.user) {
        disableOfflineMode();
        const verified = await verifySupabaseAccessFromServer(data.session.user);
        const u = mapSupabaseUser(data.session.user, verified);
        const now = new Date().toISOString();
        const hydratedLandlord = hydrateLandlordWithPersonalId(
          {
            nameEN: u.name,
            nameAR: '',
            taxRegNo: '',
            contactPhone: '',
            contactEmail: u.email
          },
          u.id,
          u.email,
          u.isDemo
        );
        return {
          ok: true,
          workspace: normalizePropertyWorkspace({
            vaultId: u.vaultId || 'org_default',
            landlord: hydratedLandlord,
            tenants: [],
            properties: [],
            receipts: [],
            contracts: [],
            template: createDefaultReceiptTemplate({
              landlordNameEN: u.name,
              landlordNameAR: '',
              portfolioTitleEN: 'Property Portfolio',
              portfolioTitleAR: 'محفظة العقارات',
              headerTitleEN: 'Rent & Payment Receipt',
              headerTitleAR: 'إيصال سداد إيجار',
              taxIdLabel: 'Tax ID',
              showVatModule: false,
              defaultVatPercent: 0,
              showSecurityDepositModule: true,
              showUtilitiesModule: true,
              footerNoteEN: '',
              footerNoteAR: '',
              updatedAt: now
            }),
            updatedAt: now
          }),
          rbac: {
            roles: u.roles,
            responsibilities: u.responsibilities,
            privileges: u.privileges
          }
        };
      }
      throw err;
    }
  },

  async updateLandlord(token: string, payload: Partial<LandlordProfile>) {
    const res = await requestJson<{ ok: boolean; landlord: LandlordProfile }>(
      '/api/property-suite/landlord',
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
    if (res?.landlord && token !== DEMO_MEMORY_TOKEN) {
      savePersonalRentalIdentity(res.landlord);
    }
    return res;
  },

  createTenant(token: string, payload: Partial<TenantProfile>) {
    return requestJson<{ ok: boolean; tenant: TenantProfile }>(
      '/api/property-suite/tenants',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateTenant(token: string, id: string, payload: Partial<TenantProfile>) {
    return requestJson<{ ok: boolean; tenant: TenantProfile }>(
      `/api/property-suite/tenants/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  deleteTenant(token: string, id: string) {
    return requestJson<{ ok: boolean; deletedId: string }>(
      `/api/property-suite/tenants/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    );
  },

  updateContractTemplate(token: string, payload: Partial<LeaseContractTemplate>) {
    return requestJson<{ ok: boolean; contractTemplate: LeaseContractTemplate; auditEvent?: AuditEventPayload }>(
      '/api/property-suite/contract-template',
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  createContract(token: string, payload: Partial<LeaseContractRecord>) {
    return requestJson<{ ok: boolean; contract: LeaseContractRecord; auditEvent?: AuditEventPayload }>(
      '/api/property-suite/contracts',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateContract(token: string, id: string, payload: Partial<LeaseContractRecord>) {
    return requestJson<{ ok: boolean; contract: LeaseContractRecord; auditEvent?: AuditEventPayload }>(
      `/api/property-suite/contracts/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  deleteContract(token: string, id: string) {
    return requestJson<{ ok: boolean; deletedId: string; auditEvent?: AuditEventPayload }>(
      `/api/property-suite/contracts/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    );
  },

  createProperty(token: string, payload: Partial<PropertyUnit>) {
    return requestJson<{ ok: boolean; property: PropertyUnit }>(
      '/api/property-suite/properties',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateProperty(token: string, id: string, payload: Partial<PropertyUnit>) {
    return requestJson<{ ok: boolean; property: PropertyUnit }>(
      `/api/property-suite/properties/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  createReceipt(token: string, payload: Partial<PropertyReceipt>) {
    return requestJson<{ ok: boolean; receipt: PropertyReceipt; auditEvent?: AuditEventPayload }>(
      '/api/property-suite/receipts',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateReceipt(token: string, id: string, payload: Partial<PropertyReceipt>) {
    return requestJson<{ ok: boolean; receipt: PropertyReceipt; auditEvent?: AuditEventPayload }>(
      `/api/property-suite/receipts/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  deleteReceipt(token: string, id: string) {
    return requestJson<{ ok: boolean; deletedId: string; auditEvent?: AuditEventPayload }>(
      `/api/property-suite/receipts/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    );
  },

  dispatchReceipt(token: string, id: string, channel: DispatchChannel, recipient?: string) {
    return requestJson<{
      ok: boolean;
      receipt: PropertyReceipt;
      auditEvent?: AuditEventPayload;
    }>(
      `/api/property-suite/receipts/${encodeURIComponent(id)}/dispatch`,
      { method: 'POST', body: JSON.stringify({ channel, recipient }) },
      token
    );
  },

  updateTemplate(token: string, template: ReceiptTemplateConfig) {
    return requestJson<{ ok: boolean; template: ReceiptTemplateConfig; auditEvent?: AuditEventPayload }>(
      '/api/property-suite/template',
      { method: 'PUT', body: JSON.stringify(template) },
      token
    );
  },

  fetchRbacUsers(token: string) {
    return requestJson<{ ok: boolean; users: RbacDirectoryUser[] }>(
      '/api/property-suite/rbac/users',
      { method: 'GET' },
      token
    );
  },

  createRbacUser(
    token: string,
    payload: {
      name: string;
      email: string;
      password: string;
      roles: string[];
      responsibilities: string[];
      privileges: PrivilegeKey[];
    }
  ) {
    return requestJson<{ ok: boolean; user: RbacDirectoryUser; auditEvent?: AuditEventPayload }>(
      '/api/property-suite/rbac/users',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateUserRbac(
    token: string,
    userId: string,
    payload: {
      roles: string[];
      responsibilities: string[];
      privileges: PrivilegeKey[];
    }
  ) {
    return requestJson<{ ok: boolean; user: RbacDirectoryUser; auditEvent?: AuditEventPayload }>(
      `/api/property-suite/rbac/users/${encodeURIComponent(userId)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  geminiAssist<T = Record<string, unknown>>(
    token: string,
    mode: 'parse_entry' | 'bilingual_notes' | 'portfolio_brief',
    prompt?: string
  ) {
    return requestJson<{
      ok: boolean;
      mode: string;
      extracted?: T;
      draft?: T;
      brief?: string;
    }>(
      '/api/gemini/receipt-assist',
      { method: 'POST', body: JSON.stringify({ mode, prompt }) },
      token
    );
  }
};
