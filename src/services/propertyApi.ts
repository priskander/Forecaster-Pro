import type { User } from '@supabase/supabase-js';
import {
  disableOfflineMode,
  fetchUserProfile,
  NO_AUTHORIZATION,
  resolveAuthorization,
  resolveSubscriptionTier,
  supabase,
  supabaseSignInWithPassword,
  supabaseSignUp,
  type AuthorizationContext,
  type SupabaseProfileRow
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
  profile?: Partial<SupabaseProfileRow> | null,
  fallbackName?: string,
  authorization: AuthorizationContext = NO_AUTHORIZATION
): UserSession {
  const meta = (sbUser.user_metadata || {}) as Record<string, any>;
  const { platformRole, organizationRole, organizationId } = authorization;
  const isSuperAdmin = platformRole === 'super_admin';
  const isAdmin = platformRole !== null;
  const resolvedTier = resolveSubscriptionTier(profile?.subscription_tier);

  const privileges: PrivilegeKey[] =
    isAdmin || organizationRole === 'owner'
      ? ALL_OWNER_PRIVILEGES
      : organizationRole === 'manager'
        ? ['receipt:create', 'receipt:dispatch', 'receipt:edit_data', 'template:customize', 'audit:view']
        : organizationRole === 'contributor'
          ? ['receipt:create', 'receipt:dispatch']
          : [];

  const platformLabels = isSuperAdmin ? ['super_admin', 'Main Admin'] : isAdmin ? ['admin', 'Admin'] : [];

  return {
    id: sbUser.id,
    name: String(profile?.full_name || meta.full_name || fallbackName || sbUser.email?.split('@')[0] || 'User'),
    email: profile?.email || sbUser.email || '',
    role: organizationRole || undefined,
    supabaseRole: organizationRole || undefined,
    platformRole,
    organizationRole,
    subscription_tier: resolvedTier,
    tier: resolvedTier,
    organizationId,
    vaultId: organizationId ? `org_${organizationId.toLowerCase()}` : undefined,
    isPrimary: organizationRole === 'owner',
    isMainAdmin: isAdmin,
    isSuperAdmin,
    isAdmin,
    user_metadata: meta,
    isDemo: false,
    authProvider: 'supabase',
    roles: organizationRole ? [...platformLabels, organizationRole] : platformLabels,
    responsibilities: isAdmin
      ? ['Super Admin Enterprise Governance', 'Property & Receipt Governance']
      : organizationRole === 'viewer'
        ? ['Read-Only Portfolio Oversight']
        : organizationRole
          ? ['Property & Receipt Governance']
          : [],
    privileges
  };
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined)
  };
  if (token && token !== '__cookie__') {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `Request failed (${res.status})`);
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
    return {
      ok: true,
      token: data.session.access_token,
      user: mapSupabaseUser(data.user, data.profile, undefined, await resolveAuthorization(data.user.id))
    };
  },

  async register(name: string, email: string, password: string) {
    const data = await supabaseSignUp(name, email, password, 'landlord');
    disableOfflineMode();
    const user = mapSupabaseUser(data.user!, data.profile, name, await resolveAuthorization(data.user!.id));
    if (!data.session) {
      return {
        ok: true,
        requiresEmailConfirmation: true,
        token: '',
        user,
        message: 'Account created! Please confirm your email from your inbox, then sign in.'
      };
    }
    return {
      ok: true,
      requiresEmailConfirmation: false,
      token: data.session.access_token,
      user
    };
  },

  demoLogin() {
    return requestJson<{ ok: boolean; token: string; user: UserSession }>(
      '/api/auth/demo-login',
      { method: 'POST', body: JSON.stringify({}) }
    );
  },

  async fetchCurrentUser(token: string) {
    try {
      const { data } = await supabase.auth.getSession();
      if (data?.session?.user) {
        disableOfflineMode();
        const profile = await fetchUserProfile(data.session.user.id);
        return {
          ok: true,
          user: mapSupabaseUser(data.session.user, profile, undefined, await resolveAuthorization(data.session.user.id))
        };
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
    try {
      return await requestJson<{
        ok: boolean;
        workspace: PropertyWorkspace;
        rbac: { roles: string[]; responsibilities: string[]; privileges: PrivilegeKey[] };
      }>('/api/property-suite/workspace', { method: 'GET' }, token);
    } catch (err) {
      const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      if (data?.session?.user) {
        disableOfflineMode();
        const profile = await fetchUserProfile(data.session.user.id);
        const u = mapSupabaseUser(data.session.user, profile, undefined, await resolveAuthorization(data.session.user.id));
        if (!u.organizationId || !u.organizationRole || !u.vaultId) {
          throw new Error('Workspace access denied: this account has no verified organization_members membership for its active profile workspace.');
        }
        const now = new Date().toISOString();
        return {
          ok: true,
          workspace: {
            vaultId: u.vaultId,
            landlord: {
              nameEN: u.name,
              nameAR: '',
              taxRegNo: '',
              contactPhone: '',
              contactEmail: u.email
            },
            tenants: [],
            properties: [],
            receipts: [],
            contracts: [],
            template: {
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
              labels: {},
              customFields: [],
              updatedAt: now
            },
            updatedAt: now
          },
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

  updateLandlord(token: string, payload: Partial<LandlordProfile>) {
    return requestJson<{ ok: boolean; landlord: LandlordProfile }>(
      '/api/property-suite/landlord',
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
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
