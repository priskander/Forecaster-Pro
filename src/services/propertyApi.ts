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
import {
  hydrateLandlordWithPersonalId,
  mergeWorkspaceTenants,
  normalizeTenantProfile,
  removeLocalTenant,
  resolveLandlordRegistrationStatus,
  resolveTenantRegistrationStatus,
  savePersonalRentalIdentity,
  upsertLocalTenant
} from '../utils/personalIdStore';
import {
  dispatchPropertyWorkspaceRefresh,
  mergeWorkspaceProperties,
  normalizeStoredPropertyUnit,
  removeLocalProperty,
  upsertLocalProperty
} from '../utils/propertyStore';
import {
  dispatchContractWorkspaceRefresh,
  generateContractNumber,
  loadLocalContracts,
  mergeWorkspaceContracts,
  normalizeStoredLeaseContract,
  removeLocalContract,
  restoreLocalContractSnapshot,
  upsertLocalContract
} from '../utils/contractStore';
import {
  dispatchReceiptWorkspaceRefresh,
  generateReceiptNumber,
  loadLocalReceipts,
  mergeWorkspaceReceipts,
  normalizeStoredPropertyReceipt,
  removeLocalReceipt,
  restoreLocalReceiptSnapshot,
  upsertLocalReceipt
} from '../utils/receiptStore';

function syncReceiptToLedgerWindow(receipt: PropertyReceipt | { id: string }, removeOnly = false) {
  if (typeof window === 'undefined') return;
  const win = window as any;
  try {
    if (typeof win.upsertTransactionForRentalReceipt === 'function') {
      win.upsertTransactionForRentalReceipt(receipt, { removeOnly, triggerRender: true });
      return;
    }
    if (typeof win.reconcileMissingRentalReceiptTransactions === 'function' && !removeOnly) {
      win.reconcileMissingRentalReceiptTransactions({ silent: true, receipts: [receipt] });
    }
  } catch (err) {
    console.warn('[propertyApi] Ledger receipt sync skipped:', err);
  }
}

interface UserScopeContext {
  id?: string;
  email?: string;
  isDemo?: boolean;
}

function resolveUserScopeContext(scope?: UserScopeContext): UserScopeContext {
  if (scope && (scope.id || scope.email || scope.isDemo !== undefined)) {
    return scope;
  }
  if (typeof window !== 'undefined') {
    try {
      if ((window as any).__forecasterClientDemoMode === true) {
        return { id: 'demo_local_session', email: 'demo@example.invalid', isDemo: true };
      }
      const raw = window.localStorage.getItem('forecaster_auth_user');
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === 'object') {
        return { id: parsed.id, email: parsed.email, isDemo: Boolean(parsed.isDemo) };
      }
    } catch {
      // ignore storage errors
    }
  }
  return {};
}

function shouldFallbackOffline(err: unknown): boolean {
  const status = Number((err as any)?.status || 0);
  // 401 occurs for Supabase JWT or offline cookie misses against local session routes;
  // 0 / network errors happen when disconnected or server unreachable.
  // Explicit 400 validation or 403 viewer forbidden errors must still propagate.
  if (status === 400 || status === 403 || status === 404) {
    return false;
  }
  if (status === 401 || status === 0 || status >= 500) {
    return true;
  }
  return true;
}

function getSupabaseBridge(): any {
  if (typeof window === 'undefined') return null;
  return (window as any).ForecasterSupabase || null;
}

function notifyCloudSyncDirty(): void {
  if (typeof window === 'undefined') return;
  try {
    const sync = (window as any).ForecasterCloudSync;
    if (sync && !sync._isApplyingRemote && typeof sync.notifyDataChanged === 'function') {
      sync.notifyDataChanged();
    }
  } catch {
    // ignore sync notification errors
  }
}

async function trySupabaseUpsert(
  method: 'upsertRentalProperty' | 'upsertRentalTenant' | 'upsertRentalContract' | 'upsertRentalReceipt',
  record: unknown
): Promise<boolean> {
  const bridge = getSupabaseBridge();
  if (!bridge || typeof bridge[method] !== 'function') return false;
  try {
    const res = await bridge[method](record);
    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}

async function trySupabaseDelete(
  method: 'deleteRentalProperty' | 'deleteRentalTenant' | 'deleteRentalContract' | 'deleteRentalReceipt',
  id: string
): Promise<boolean> {
  const bridge = getSupabaseBridge();
  if (!bridge || typeof bridge[method] !== 'function') return false;
  try {
    const res = await bridge[method](id);
    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}

async function isSupabaseSessionActive(): Promise<boolean> {
  try {
    const { data } = await supabase.auth.getSession();
    return Boolean(data?.session?.user);
  } catch {
    return false;
  }
}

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

  async fetchWorkspace(token: string, userScope?: UserScopeContext) {
    const scope = resolveUserScopeContext(userScope);
    if (token === DEMO_MEMORY_TOKEN) {
      const demoRes = handleDemoPropertyApiRequest<{
        ok: boolean;
        workspace: PropertyWorkspace;
        rbac: { roles: string[]; responsibilities: string[]; privileges: PrivilegeKey[] };
      }>('/api/property-suite/workspace', { method: 'GET' });
      const normDemo = normalizePropertyWorkspace(demoRes.workspace);
      normDemo.landlord = hydrateLandlordWithPersonalId(normDemo.landlord, scope.id || 'demo_local_session', scope.email, true);
      normDemo.tenants = mergeWorkspaceTenants(normDemo.tenants, scope.id || 'demo_local_session', scope.email, true);
      normDemo.properties = mergeWorkspaceProperties(normDemo.properties, scope.id || 'demo_local_session', scope.email, true);
      normDemo.contracts = mergeWorkspaceContracts(normDemo.contracts, scope.id || 'demo_local_session', scope.email, true);
      normDemo.receipts = mergeWorkspaceReceipts(normDemo.receipts, scope.id || 'demo_local_session', scope.email, true);
      return {
        ...demoRes,
        workspace: normDemo
      };
    }
    try {
      const res = await requestJson<{
        ok: boolean;
        workspace: PropertyWorkspace;
        rbac: { roles: string[]; responsibilities: string[]; privileges: PrivilegeKey[] };
      }>('/api/property-suite/workspace', { method: 'GET' }, token);
      const normWs = normalizePropertyWorkspace(res.workspace);
      normWs.landlord = hydrateLandlordWithPersonalId(normWs.landlord, scope.id, scope.email, scope.isDemo);
      normWs.tenants = mergeWorkspaceTenants(normWs.tenants, scope.id, scope.email, scope.isDemo);
      normWs.properties = mergeWorkspaceProperties(normWs.properties, scope.id, scope.email, scope.isDemo);
      normWs.contracts = mergeWorkspaceContracts(normWs.contracts, scope.id, scope.email, scope.isDemo);
      normWs.receipts = mergeWorkspaceReceipts(normWs.receipts, scope.id, scope.email, scope.isDemo);
      return {
        ...res,
        workspace: normWs
      };
    } catch (err) {
      const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      if (data?.session?.user) {
        disableOfflineMode();
        const verified = await verifySupabaseAccessFromServer(data.session.user).catch(() => null);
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
        let remoteTenants: TenantProfile[] = [];
        let remoteProperties: PropertyUnit[] = [];
        let remoteContracts: LeaseContractRecord[] = [];
        let remoteReceipts: PropertyReceipt[] = [];
        const bridge = getSupabaseBridge();
        if (bridge && typeof bridge.pullWorkspaceFromSupabase === 'function') {
          try {
            const pulled = await bridge.pullWorkspaceFromSupabase();
            if (pulled?.ok && pulled.vault) {
              if (Array.isArray(pulled.vault.rentalTenants)) remoteTenants = pulled.vault.rentalTenants;
              if (Array.isArray(pulled.vault.rentalProperties)) remoteProperties = pulled.vault.rentalProperties;
              if (Array.isArray(pulled.vault.rentalContracts)) remoteContracts = pulled.vault.rentalContracts;
              if (Array.isArray(pulled.vault.rentalReceipts)) remoteReceipts = pulled.vault.rentalReceipts;
            }
          } catch {
            // keep local merged fallback
          }
        }
        return {
          ok: true,
          workspace: normalizePropertyWorkspace({
            vaultId: u.vaultId || 'org_default',
            landlord: hydratedLandlord,
            tenants: mergeWorkspaceTenants(remoteTenants, u.id, u.email, u.isDemo),
            properties: mergeWorkspaceProperties(remoteProperties, u.id, u.email, u.isDemo),
            receipts: mergeWorkspaceReceipts(remoteReceipts, u.id, u.email, u.isDemo),
            contracts: mergeWorkspaceContracts(remoteContracts, u.id, u.email, u.isDemo),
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
      // Pure offline fallback for cached authenticated local sessions
      if (shouldFallbackOffline(err) && typeof window !== 'undefined') {
        try {
          const cachedRaw = window.localStorage.getItem('forecaster_auth_user');
          const cachedUser = cachedRaw ? (JSON.parse(cachedRaw) as UserSession) : null;
          if (cachedUser?.id) {
            const now = new Date().toISOString();
            const hydratedLandlord = hydrateLandlordWithPersonalId(
              {
                nameEN: cachedUser.name,
                nameAR: '',
                taxRegNo: '',
                contactPhone: '',
                contactEmail: cachedUser.email
              },
              cachedUser.id,
              cachedUser.email,
              Boolean(cachedUser.isDemo)
            );
            return {
              ok: true,
              workspace: normalizePropertyWorkspace({
                vaultId: cachedUser.vaultId || 'org_default',
                landlord: hydratedLandlord,
                tenants: mergeWorkspaceTenants([], cachedUser.id, cachedUser.email, Boolean(cachedUser.isDemo)),
                properties: mergeWorkspaceProperties([], cachedUser.id, cachedUser.email, Boolean(cachedUser.isDemo)),
                receipts: mergeWorkspaceReceipts([], cachedUser.id, cachedUser.email, Boolean(cachedUser.isDemo)),
                contracts: mergeWorkspaceContracts([], cachedUser.id, cachedUser.email, Boolean(cachedUser.isDemo)),
                template: createDefaultReceiptTemplate({
                  landlordNameEN: cachedUser.name,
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
                roles: Array.isArray(cachedUser.roles) ? cachedUser.roles : [],
                responsibilities: Array.isArray(cachedUser.responsibilities) ? cachedUser.responsibilities : [],
                privileges: Array.isArray(cachedUser.privileges) ? cachedUser.privileges : []
              }
            };
          }
        } catch {}
      }
      throw err;
    }
  },

  async updateLandlord(token: string, payload: Partial<LandlordProfile>, userScope?: UserScopeContext) {
    const scope = resolveUserScopeContext(userScope);
    if (token === DEMO_MEMORY_TOKEN) {
      const demoRes = handleDemoPropertyApiRequest<{ ok: boolean; landlord: LandlordProfile }>(
        '/api/property-suite/landlord',
        { method: 'PUT', body: JSON.stringify(payload) }
      );
      savePersonalRentalIdentity(demoRes.landlord, scope.id || 'demo_local_session', scope.email, true);
      const nextLandlord = hydrateLandlordWithPersonalId(demoRes.landlord, scope.id || 'demo_local_session', scope.email, true);
      return { ok: true, landlord: nextLandlord, synced: true };
    }

    // 1. Atomic offline-first local persistence FIRST (marks status 'active' when National ID is present)
    const savedPersonal = savePersonalRentalIdentity(
      {
        ...payload,
        status: resolveLandlordRegistrationStatus(payload),
        syncPending: true
      },
      scope.id,
      scope.email,
      scope.isDemo
    );
    const localLandlord: LandlordProfile = {
      ...hydrateLandlordWithPersonalId(payload, scope.id, scope.email, scope.isDemo),
      nameEN: savedPersonal.nameEN || payload.nameEN || 'Property Owner',
      nameAR: savedPersonal.nameAR || payload.nameAR || 'المالك / المؤجر',
      nationalId: savedPersonal.nationalId,
      nationalityAR: savedPersonal.nationalityAR,
      religionAR: savedPersonal.religionAR,
      addressAR: savedPersonal.addressAR,
      instapayPhone: savedPersonal.instapayPhone,
      taxRegNo: payload.taxRegNo || '',
      contactPhone: savedPersonal.contactPhone,
      contactEmail: savedPersonal.contactEmail,
      status: resolveLandlordRegistrationStatus(savedPersonal),
      syncPending: true
    };

    // 2. Best-effort cloud/server sync without blocking local activation
    try {
      const res = await requestJson<{ ok: boolean; landlord: LandlordProfile }>(
        '/api/property-suite/landlord',
        { method: 'PUT', body: JSON.stringify(payload) },
        token
      );
      if (res?.landlord) {
        const reconciledPersonal = savePersonalRentalIdentity(
          {
            ...res.landlord,
            status: resolveLandlordRegistrationStatus(res.landlord),
            syncPending: false
          },
          scope.id,
          scope.email,
          scope.isDemo
        );
        const syncedLandlord = hydrateLandlordWithPersonalId(
          { ...res.landlord, status: reconciledPersonal.status, syncPending: false },
          scope.id,
          scope.email,
          scope.isDemo
        );
        return { ok: true, landlord: syncedLandlord, synced: true };
      }
    } catch (err) {
      if (!shouldFallbackOffline(err)) {
        throw err;
      }
    }

    return { ok: true, landlord: localLandlord, synced: false, offlineSaved: true };
  },

  async createTenant(token: string, payload: Partial<TenantProfile>, userScope?: UserScopeContext) {
    const scope = resolveUserScopeContext(userScope);
    const cleanName = String(payload.fullName || '').trim();
    if (!cleanName) {
      throw new Error('Tenant full name is required.');
    }

    if (token === DEMO_MEMORY_TOKEN) {
      const demoRes = handleDemoPropertyApiRequest<{ ok: boolean; tenant: TenantProfile }>(
        '/api/property-suite/tenants',
        { method: 'POST', body: JSON.stringify(payload) }
      );
      const savedDemo = upsertLocalTenant(
        { ...demoRes.tenant, status: resolveTenantRegistrationStatus(demoRes.tenant), syncPending: false },
        scope.id || 'demo_local_session',
        scope.email,
        true
      );
      return { ok: true, tenant: savedDemo, synced: true };
    }

    // 1. Atomic offline-first local registration FIRST so status becomes 'active' immediately
    const now = new Date().toISOString();
    const tempId = payload.id || `ten_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const localTenant = upsertLocalTenant(
      {
        ...payload,
        id: tempId,
        fullName: cleanName,
        status: resolveTenantRegistrationStatus({ ...payload, fullName: cleanName }),
        syncPending: true,
        updatedAt: now
      },
      scope.id,
      scope.email,
      scope.isDemo
    );

    // 2. Direct Supabase persistence when a Supabase session is active
    if (await isSupabaseSessionActive()) {
      const sbOk = await trySupabaseUpsert('upsertRentalTenant', localTenant);
      if (sbOk) {
        const reconciled = upsertLocalTenant(
          { ...localTenant, syncPending: false },
          scope.id,
          scope.email,
          scope.isDemo
        );
        return { ok: true, tenant: reconciled, synced: true };
      }
      notifyCloudSyncDirty();
      return { ok: true, tenant: localTenant, synced: false, offlineSaved: true };
    }

    // 3. Best-effort Express server sync; offline/401 keeps local active registration intact
    try {
      const res = await requestJson<{ ok: boolean; tenant: TenantProfile }>(
        '/api/property-suite/tenants',
        { method: 'POST', body: JSON.stringify({ ...payload, id: localTenant.id }) },
        token
      );
      if (res?.tenant) {
        const reconciled = upsertLocalTenant(
          {
            ...localTenant,
            ...res.tenant,
            status: resolveTenantRegistrationStatus(res.tenant),
            syncPending: false
          },
          scope.id,
          scope.email,
          scope.isDemo,
          localTenant.id
        );
        return { ok: true, tenant: reconciled, synced: true };
      }
    } catch (err) {
      if (!shouldFallbackOffline(err)) {
        removeLocalTenant(localTenant.id, scope.id, scope.email, scope.isDemo);
        throw err;
      }
    }

    notifyCloudSyncDirty();
    return { ok: true, tenant: localTenant, synced: false, offlineSaved: true };
  },

  async updateTenant(token: string, id: string, payload: Partial<TenantProfile>, userScope?: UserScopeContext) {
    const scope = resolveUserScopeContext(userScope);
    const now = new Date().toISOString();

    if (token === DEMO_MEMORY_TOKEN) {
      const demoRes = handleDemoPropertyApiRequest<{ ok: boolean; tenant: TenantProfile }>(
        `/api/property-suite/tenants/${encodeURIComponent(id)}`,
        { method: 'PUT', body: JSON.stringify(payload) }
      );
      const savedDemo = upsertLocalTenant(
        { ...demoRes.tenant, status: resolveTenantRegistrationStatus(demoRes.tenant), syncPending: false },
        scope.id || 'demo_local_session',
        scope.email,
        true
      );
      return { ok: true, tenant: savedDemo, synced: true };
    }

    // 1. Atomic offline-first update FIRST
    const localTenant = upsertLocalTenant(
      {
        ...payload,
        id,
        status: resolveTenantRegistrationStatus({ ...payload, id }),
        syncPending: true,
        updatedAt: now
      },
      scope.id,
      scope.email,
      scope.isDemo
    );

    // 2. Direct Supabase persistence when a Supabase session is active
    if (await isSupabaseSessionActive()) {
      const sbOk = await trySupabaseUpsert('upsertRentalTenant', localTenant);
      if (sbOk) {
        const reconciled = upsertLocalTenant(
          { ...localTenant, syncPending: false },
          scope.id,
          scope.email,
          scope.isDemo
        );
        return { ok: true, tenant: reconciled, synced: true };
      }
      notifyCloudSyncDirty();
      return { ok: true, tenant: normalizeTenantProfile(localTenant), synced: false, offlineSaved: true };
    }

    // 3. Best-effort server sync (if 404 because record was created offline/pending locally, promote via POST)
    try {
      const res = await requestJson<{ ok: boolean; tenant: TenantProfile }>(
        `/api/property-suite/tenants/${encodeURIComponent(id)}`,
        { method: 'PUT', body: JSON.stringify(payload) },
        token
      );
      if (res?.tenant) {
        const reconciled = upsertLocalTenant(
          {
            ...localTenant,
            ...res.tenant,
            status: resolveTenantRegistrationStatus(res.tenant),
            syncPending: false
          },
          scope.id,
          scope.email,
          scope.isDemo
        );
        return { ok: true, tenant: reconciled, synced: true };
      }
    } catch (err) {
      if (Number((err as any)?.status || 0) === 404) {
        try {
          const promoted = await requestJson<{ ok: boolean; tenant: TenantProfile }>(
            '/api/property-suite/tenants',
            { method: 'POST', body: JSON.stringify({ ...localTenant, ...payload, id }) },
            token
          );
          if (promoted?.tenant) {
            const reconciled = upsertLocalTenant(
              {
                ...localTenant,
                ...promoted.tenant,
                status: resolveTenantRegistrationStatus(promoted.tenant),
                syncPending: false
              },
              scope.id,
              scope.email,
              scope.isDemo,
              id
            );
            return { ok: true, tenant: reconciled, synced: true };
          }
        } catch (postErr) {
          if (!shouldFallbackOffline(postErr)) {
            throw postErr;
          }
        }
      } else if (!shouldFallbackOffline(err)) {
        throw err;
      }
    }

    notifyCloudSyncDirty();
    return { ok: true, tenant: normalizeTenantProfile(localTenant), synced: false, offlineSaved: true };
  },

  async deleteTenant(token: string, id: string, userScope?: UserScopeContext) {
    const scope = resolveUserScopeContext(userScope);
    if (token === DEMO_MEMORY_TOKEN) {
      const demoRes = handleDemoPropertyApiRequest<{ ok: boolean; deletedId: string }>(
        `/api/property-suite/tenants/${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );
      removeLocalTenant(id, scope.id || 'demo_local_session', scope.email, true);
      return demoRes;
    }

    removeLocalTenant(id, scope.id, scope.email, scope.isDemo);
    if (await isSupabaseSessionActive()) {
      const sbOk = await trySupabaseDelete('deleteRentalTenant', id);
      if (!sbOk) notifyCloudSyncDirty();
      return { ok: true, deletedId: id, synced: sbOk, ...(sbOk ? {} : { offlineSaved: true }) };
    }
    try {
      return await requestJson<{ ok: boolean; deletedId: string }>(
        `/api/property-suite/tenants/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
        token
      );
    } catch (err) {
      if (!shouldFallbackOffline(err) && Number((err as any)?.status || 0) !== 404) {
        throw err;
      }
      notifyCloudSyncDirty();
      return { ok: true, deletedId: id, synced: false, offlineSaved: true };
    }
  },

  updateContractTemplate(token: string, payload: Partial<LeaseContractTemplate>) {
    return requestJson<{ ok: boolean; contractTemplate: LeaseContractTemplate; auditEvent?: AuditEventPayload }>(
      '/api/property-suite/contract-template',
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  async createContract(token: string, payload: Partial<LeaseContractRecord>, userScope?: UserScopeContext) {
    const scope = resolveUserScopeContext(userScope);
    const now = new Date().toISOString();

    if (token === DEMO_MEMORY_TOKEN) {
      const demoRes = handleDemoPropertyApiRequest<{ ok: boolean; contract: LeaseContractRecord }>(
        '/api/property-suite/contracts',
        { method: 'POST', body: JSON.stringify(payload) }
      );
      const savedDemo = upsertLocalContract(
        { ...demoRes.contract, syncPending: false },
        scope.id || 'demo_local_session',
        scope.email,
        true
      );
      dispatchContractWorkspaceRefresh();
      return { ok: true, contract: savedDemo, synced: true };
    }

    const existingLocal = loadLocalContracts(scope.id, scope.email, scope.isDemo);
    const tempId = payload.id || `ctr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const contractNumber = String(payload.contractNumber || '').trim() || generateContractNumber(existingLocal.length);
    const localContract = upsertLocalContract(
      {
        ...payload,
        id: tempId,
        contractNumber,
        createdAt: payload.createdAt || now,
        createdBy: payload.createdBy || scope.email || 'Local Workspace',
        syncPending: true,
        updatedAt: now
      },
      scope.id,
      scope.email,
      scope.isDemo
    );
    dispatchContractWorkspaceRefresh();

    if (await isSupabaseSessionActive()) {
      const sbOk = await trySupabaseUpsert('upsertRentalContract', localContract);
      if (sbOk) {
        const reconciled = upsertLocalContract(
          { ...localContract, syncPending: false },
          scope.id,
          scope.email,
          scope.isDemo
        );
        dispatchContractWorkspaceRefresh();
        return { ok: true, contract: reconciled, synced: true };
      }
      notifyCloudSyncDirty();
      return { ok: true, contract: localContract, synced: false, offlineSaved: true };
    }

    try {
      const res = await requestJson<{ ok: boolean; contract: LeaseContractRecord; auditEvent?: AuditEventPayload }>(
        '/api/property-suite/contracts',
        { method: 'POST', body: JSON.stringify({ ...payload, id: localContract.id, contractNumber: localContract.contractNumber }) },
        token
      );
      if (res?.contract) {
        const reconciled = upsertLocalContract(
          { ...localContract, ...res.contract, syncPending: false },
          scope.id,
          scope.email,
          scope.isDemo,
          localContract.id
        );
        dispatchContractWorkspaceRefresh();
        return { ok: true, contract: reconciled, auditEvent: res.auditEvent, synced: true };
      }
    } catch (err) {
      if (!shouldFallbackOffline(err)) {
        removeLocalContract(localContract.id, scope.id, scope.email, scope.isDemo);
        dispatchContractWorkspaceRefresh();
        throw err;
      }
    }

    notifyCloudSyncDirty();
    return { ok: true, contract: localContract, synced: false, offlineSaved: true };
  },

  async updateContract(token: string, id: string, payload: Partial<LeaseContractRecord>, userScope?: UserScopeContext) {
    const scope = resolveUserScopeContext(userScope);
    const now = new Date().toISOString();

    if (token === DEMO_MEMORY_TOKEN) {
      const demoRes = handleDemoPropertyApiRequest<{ ok: boolean; contract: LeaseContractRecord }>(
        `/api/property-suite/contracts/${encodeURIComponent(id)}`,
        { method: 'PUT', body: JSON.stringify(payload) }
      );
      const savedDemo = upsertLocalContract(
        { ...demoRes.contract, syncPending: false },
        scope.id || 'demo_local_session',
        scope.email,
        true
      );
      dispatchContractWorkspaceRefresh();
      return { ok: true, contract: savedDemo, synced: true };
    }

    const prevLocal = loadLocalContracts(scope.id, scope.email, scope.isDemo).find(c => c.id === id);
    const localContract = upsertLocalContract(
      { ...(prevLocal || {}), ...payload, id, syncPending: true, updatedAt: now },
      scope.id,
      scope.email,
      scope.isDemo
    );
    dispatchContractWorkspaceRefresh();

    if (await isSupabaseSessionActive()) {
      const sbOk = await trySupabaseUpsert('upsertRentalContract', localContract);
      if (sbOk) {
        const reconciled = upsertLocalContract(
          { ...localContract, syncPending: false },
          scope.id,
          scope.email,
          scope.isDemo
        );
        dispatchContractWorkspaceRefresh();
        return { ok: true, contract: reconciled, synced: true };
      }
      notifyCloudSyncDirty();
      return { ok: true, contract: normalizeStoredLeaseContract(localContract), synced: false, offlineSaved: true };
    }

    try {
      const res = await requestJson<{ ok: boolean; contract: LeaseContractRecord; auditEvent?: AuditEventPayload }>(
        `/api/property-suite/contracts/${encodeURIComponent(id)}`,
        { method: 'PUT', body: JSON.stringify(payload) },
        token
      );
      if (res?.contract) {
        const reconciled = upsertLocalContract(
          { ...localContract, ...res.contract, syncPending: false },
          scope.id,
          scope.email,
          scope.isDemo
        );
        dispatchContractWorkspaceRefresh();
        return { ok: true, contract: reconciled, auditEvent: res.auditEvent, synced: true };
      }
    } catch (err) {
      if (Number((err as any)?.status || 0) === 404) {
        try {
          const promoted = await requestJson<{ ok: boolean; contract: LeaseContractRecord; auditEvent?: AuditEventPayload }>(
            '/api/property-suite/contracts',
            { method: 'POST', body: JSON.stringify({ ...localContract, ...payload, id }) },
            token
          );
          if (promoted?.contract) {
            const reconciled = upsertLocalContract(
              { ...localContract, ...promoted.contract, syncPending: false },
              scope.id,
              scope.email,
              scope.isDemo,
              id
            );
            dispatchContractWorkspaceRefresh();
            return { ok: true, contract: reconciled, auditEvent: promoted.auditEvent, synced: true };
          }
        } catch (postErr) {
          if (!shouldFallbackOffline(postErr)) {
            if (prevLocal) {
              restoreLocalContractSnapshot(prevLocal, scope.id, scope.email, scope.isDemo);
            } else {
              removeLocalContract(id, scope.id, scope.email, scope.isDemo);
            }
            dispatchContractWorkspaceRefresh();
            throw postErr;
          }
        }
      } else if (!shouldFallbackOffline(err)) {
        if (prevLocal) {
          restoreLocalContractSnapshot(prevLocal, scope.id, scope.email, scope.isDemo);
        } else {
          removeLocalContract(id, scope.id, scope.email, scope.isDemo);
        }
        dispatchContractWorkspaceRefresh();
        throw err;
      }
    }

    notifyCloudSyncDirty();
    return { ok: true, contract: normalizeStoredLeaseContract(localContract), synced: false, offlineSaved: true };
  },

  async deleteContract(token: string, id: string, userScope?: UserScopeContext) {
    const scope = resolveUserScopeContext(userScope);

    if (token === DEMO_MEMORY_TOKEN) {
      const demoRes = handleDemoPropertyApiRequest<{ ok: boolean; deletedId: string }>(
        `/api/property-suite/contracts/${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );
      removeLocalContract(id, scope.id || 'demo_local_session', scope.email, true);
      dispatchContractWorkspaceRefresh();
      return { ok: true, deletedId: demoRes.deletedId || id, synced: true };
    }

    const prevLocal = loadLocalContracts(scope.id, scope.email, scope.isDemo).find(c => c.id === id);
    removeLocalContract(id, scope.id, scope.email, scope.isDemo);
    dispatchContractWorkspaceRefresh();

    if (await isSupabaseSessionActive()) {
      const sbOk = await trySupabaseDelete('deleteRentalContract', id);
      if (!sbOk) notifyCloudSyncDirty();
      return { ok: true, deletedId: id, synced: sbOk, ...(sbOk ? {} : { offlineSaved: true }) };
    }

    try {
      const res = await requestJson<{ ok: boolean; deletedId: string; auditEvent?: AuditEventPayload }>(
        `/api/property-suite/contracts/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
        token
      );
      return { ok: true, deletedId: res?.deletedId || id, auditEvent: res?.auditEvent, synced: true };
    } catch (err) {
      const status = Number((err as any)?.status || 0);
      if (status !== 404 && !shouldFallbackOffline(err)) {
        if (prevLocal) {
          restoreLocalContractSnapshot(prevLocal, scope.id, scope.email, scope.isDemo);
          dispatchContractWorkspaceRefresh();
        }
        throw err;
      }
    }

    notifyCloudSyncDirty();
    return { ok: true, deletedId: id, synced: false, offlineSaved: true };
  },

  async createProperty(token: string, payload: Partial<PropertyUnit>, userScope?: UserScopeContext) {
    const scope = resolveUserScopeContext(userScope);
    const cleanNameEN = String(payload.nameEN || (payload as any).name || '').trim();
    if (!cleanNameEN) {
      throw new Error('Property English name is required.');
    }

    if (token === DEMO_MEMORY_TOKEN) {
      const demoRes = handleDemoPropertyApiRequest<{ ok: boolean; property: PropertyUnit }>(
        '/api/property-suite/properties',
        { method: 'POST', body: JSON.stringify({ ...payload, nameEN: cleanNameEN }) }
      );
      const savedDemo = upsertLocalProperty(
        { ...demoRes.property, syncPending: false },
        scope.id || 'demo_local_session',
        scope.email,
        true
      );
      dispatchPropertyWorkspaceRefresh();
      return { ok: true, property: savedDemo, synced: true };
    }

    const now = new Date().toISOString();
    const tempId = payload.id || `prop_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const localProperty = upsertLocalProperty(
      {
        ...payload,
        id: tempId,
        nameEN: cleanNameEN,
        nameAR: payload.nameAR || cleanNameEN,
        syncPending: true,
        updatedAt: now
      },
      scope.id,
      scope.email,
      scope.isDemo
    );
    dispatchPropertyWorkspaceRefresh();

    if (await isSupabaseSessionActive()) {
      const sbOk = await trySupabaseUpsert('upsertRentalProperty', localProperty);
      if (sbOk) {
        const reconciled = upsertLocalProperty(
          { ...localProperty, syncPending: false },
          scope.id,
          scope.email,
          scope.isDemo
        );
        dispatchPropertyWorkspaceRefresh();
        return { ok: true, property: reconciled, synced: true };
      }
      notifyCloudSyncDirty();
      return { ok: true, property: localProperty, synced: false, offlineSaved: true };
    }

    try {
      const res = await requestJson<{ ok: boolean; property: PropertyUnit }>(
        '/api/property-suite/properties',
        { method: 'POST', body: JSON.stringify({ ...payload, id: localProperty.id, nameEN: cleanNameEN }) },
        token
      );
      if (res?.property) {
        const reconciled = upsertLocalProperty(
          { ...localProperty, ...res.property, syncPending: false },
          scope.id,
          scope.email,
          scope.isDemo,
          localProperty.id
        );
        dispatchPropertyWorkspaceRefresh();
        return { ok: true, property: reconciled, synced: true };
      }
    } catch (err) {
      if (!shouldFallbackOffline(err)) {
        removeLocalProperty(localProperty.id, scope.id, scope.email, scope.isDemo);
        dispatchPropertyWorkspaceRefresh();
        throw err;
      }
    }

    notifyCloudSyncDirty();
    return { ok: true, property: localProperty, synced: false, offlineSaved: true };
  },

  async updateProperty(token: string, id: string, payload: Partial<PropertyUnit>, userScope?: UserScopeContext) {
    const scope = resolveUserScopeContext(userScope);
    const now = new Date().toISOString();

    if (token === DEMO_MEMORY_TOKEN) {
      const demoRes = handleDemoPropertyApiRequest<{ ok: boolean; property: PropertyUnit }>(
        `/api/property-suite/properties/${encodeURIComponent(id)}`,
        { method: 'PUT', body: JSON.stringify(payload) }
      );
      const savedDemo = upsertLocalProperty(
        { ...demoRes.property, syncPending: false },
        scope.id || 'demo_local_session',
        scope.email,
        true
      );
      dispatchPropertyWorkspaceRefresh();
      return { ok: true, property: savedDemo, synced: true };
    }

    const localProperty = upsertLocalProperty(
      { ...payload, id, syncPending: true, updatedAt: now },
      scope.id,
      scope.email,
      scope.isDemo
    );
    dispatchPropertyWorkspaceRefresh();

    if (await isSupabaseSessionActive()) {
      const sbOk = await trySupabaseUpsert('upsertRentalProperty', localProperty);
      if (sbOk) {
        const reconciled = upsertLocalProperty(
          { ...localProperty, syncPending: false },
          scope.id,
          scope.email,
          scope.isDemo
        );
        dispatchPropertyWorkspaceRefresh();
        return { ok: true, property: reconciled, synced: true };
      }
      notifyCloudSyncDirty();
      return { ok: true, property: normalizeStoredPropertyUnit(localProperty), synced: false, offlineSaved: true };
    }

    try {
      const res = await requestJson<{ ok: boolean; property: PropertyUnit }>(
        `/api/property-suite/properties/${encodeURIComponent(id)}`,
        { method: 'PUT', body: JSON.stringify(payload) },
        token
      );
      if (res?.property) {
        const reconciled = upsertLocalProperty(
          { ...localProperty, ...res.property, syncPending: false },
          scope.id,
          scope.email,
          scope.isDemo
        );
        dispatchPropertyWorkspaceRefresh();
        return { ok: true, property: reconciled, synced: true };
      }
    } catch (err) {
      if (Number((err as any)?.status || 0) === 404) {
        try {
          const promoted = await requestJson<{ ok: boolean; property: PropertyUnit }>(
            '/api/property-suite/properties',
            { method: 'POST', body: JSON.stringify({ ...localProperty, ...payload, id }) },
            token
          );
          if (promoted?.property) {
            const reconciled = upsertLocalProperty(
              { ...localProperty, ...promoted.property, syncPending: false },
              scope.id,
              scope.email,
              scope.isDemo,
              id
            );
            dispatchPropertyWorkspaceRefresh();
            return { ok: true, property: reconciled, synced: true };
          }
        } catch (postErr) {
          if (!shouldFallbackOffline(postErr)) {
            throw postErr;
          }
        }
      } else if (!shouldFallbackOffline(err)) {
        throw err;
      }
    }

    notifyCloudSyncDirty();
    return { ok: true, property: normalizeStoredPropertyUnit(localProperty), synced: false, offlineSaved: true };
  },

  async createReceipt(token: string, payload: Partial<PropertyReceipt>, userScope?: UserScopeContext) {
    const scope = resolveUserScopeContext(userScope);
    const now = new Date().toISOString();

    if (token === DEMO_MEMORY_TOKEN) {
      const demoRes = handleDemoPropertyApiRequest<{ ok: boolean; receipt: PropertyReceipt; auditEvent?: AuditEventPayload }>(
        '/api/property-suite/receipts',
        { method: 'POST', body: JSON.stringify(payload) }
      );
      const savedDemo = upsertLocalReceipt(
        { ...demoRes.receipt, syncPending: false },
        scope.id || 'demo_local_session',
        scope.email,
        true
      );
      dispatchReceiptWorkspaceRefresh();
      syncReceiptToLedgerWindow(savedDemo, false);
      return { ok: true, receipt: savedDemo, auditEvent: demoRes.auditEvent, synced: true };
    }

    const existingLocal = loadLocalReceipts(scope.id, scope.email, scope.isDemo);
    const tempId =
      typeof payload.id === 'string' && payload.id.trim()
        ? payload.id.trim()
        : `rcp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const receiptNumber = String(payload.receiptNumber || '').trim() || generateReceiptNumber(existingLocal.length);
    const localReceipt = upsertLocalReceipt(
      {
        ...payload,
        id: tempId,
        receiptNumber,
        createdAt: payload.createdAt || now,
        createdBy: payload.createdBy || scope.email || 'Local Workspace',
        syncPending: true,
        updatedAt: now
      },
      scope.id,
      scope.email,
      scope.isDemo
    );
    dispatchReceiptWorkspaceRefresh();
    syncReceiptToLedgerWindow(localReceipt, false);

    if (await isSupabaseSessionActive()) {
      const sbOk = await trySupabaseUpsert('upsertRentalReceipt', localReceipt);
      if (sbOk) {
        const reconciled = upsertLocalReceipt(
          { ...localReceipt, syncPending: false },
          scope.id,
          scope.email,
          scope.isDemo
        );
        dispatchReceiptWorkspaceRefresh();
        syncReceiptToLedgerWindow(reconciled, false);
        return { ok: true, receipt: reconciled, synced: true };
      }
      notifyCloudSyncDirty();
      return { ok: true, receipt: localReceipt, synced: false, offlineSaved: true };
    }

    try {
      const res = await requestJson<{ ok: boolean; receipt: PropertyReceipt; auditEvent?: AuditEventPayload }>(
        '/api/property-suite/receipts',
        {
          method: 'POST',
          body: JSON.stringify({
            ...payload,
            id: localReceipt.id,
            receiptNumber: localReceipt.receiptNumber
          })
        },
        token
      );
      if (res?.receipt) {
        const reconciled = upsertLocalReceipt(
          { ...localReceipt, ...res.receipt, syncPending: false },
          scope.id,
          scope.email,
          scope.isDemo,
          localReceipt.id
        );
        dispatchReceiptWorkspaceRefresh();
        syncReceiptToLedgerWindow(reconciled, false);
        return { ok: true, receipt: reconciled, auditEvent: res.auditEvent, synced: true };
      }
    } catch (err) {
      if (!shouldFallbackOffline(err)) {
        removeLocalReceipt(localReceipt.id, scope.id, scope.email, scope.isDemo);
        syncReceiptToLedgerWindow({ id: localReceipt.id }, true);
        dispatchReceiptWorkspaceRefresh();
        throw err;
      }
    }

    notifyCloudSyncDirty();
    return { ok: true, receipt: localReceipt, synced: false, offlineSaved: true };
  },

  async updateReceipt(token: string, id: string, payload: Partial<PropertyReceipt>, userScope?: UserScopeContext) {
    const scope = resolveUserScopeContext(userScope);
    const now = new Date().toISOString();

    if (token === DEMO_MEMORY_TOKEN) {
      const demoRes = handleDemoPropertyApiRequest<{ ok: boolean; receipt: PropertyReceipt; auditEvent?: AuditEventPayload }>(
        `/api/property-suite/receipts/${encodeURIComponent(id)}`,
        { method: 'PUT', body: JSON.stringify(payload) }
      );
      const savedDemo = upsertLocalReceipt(
        { ...demoRes.receipt, syncPending: false },
        scope.id || 'demo_local_session',
        scope.email,
        true
      );
      dispatchReceiptWorkspaceRefresh();
      syncReceiptToLedgerWindow(savedDemo, false);
      return { ok: true, receipt: savedDemo, auditEvent: demoRes.auditEvent, synced: true };
    }

    const prevLocal = loadLocalReceipts(scope.id, scope.email, scope.isDemo).find(r => r.id === id);
    const localReceipt = upsertLocalReceipt(
      { ...(prevLocal || {}), ...payload, id, syncPending: true, updatedAt: now },
      scope.id,
      scope.email,
      scope.isDemo
    );
    dispatchReceiptWorkspaceRefresh();
    syncReceiptToLedgerWindow(localReceipt, false);

    if (await isSupabaseSessionActive()) {
      const sbOk = await trySupabaseUpsert('upsertRentalReceipt', localReceipt);
      if (sbOk) {
        const reconciled = upsertLocalReceipt(
          { ...localReceipt, syncPending: false },
          scope.id,
          scope.email,
          scope.isDemo
        );
        dispatchReceiptWorkspaceRefresh();
        syncReceiptToLedgerWindow(reconciled, false);
        return { ok: true, receipt: reconciled, synced: true };
      }
      notifyCloudSyncDirty();
      return { ok: true, receipt: normalizeStoredPropertyReceipt(localReceipt), synced: false, offlineSaved: true };
    }

    try {
      const res = await requestJson<{ ok: boolean; receipt: PropertyReceipt; auditEvent?: AuditEventPayload }>(
        `/api/property-suite/receipts/${encodeURIComponent(id)}`,
        { method: 'PUT', body: JSON.stringify(payload) },
        token
      );
      if (res?.receipt) {
        const reconciled = upsertLocalReceipt(
          { ...localReceipt, ...res.receipt, syncPending: false },
          scope.id,
          scope.email,
          scope.isDemo
        );
        dispatchReceiptWorkspaceRefresh();
        syncReceiptToLedgerWindow(reconciled, false);
        return { ok: true, receipt: reconciled, auditEvent: res.auditEvent, synced: true };
      }
    } catch (err) {
      if (Number((err as any)?.status || 0) === 404) {
        try {
          const promoted = await requestJson<{ ok: boolean; receipt: PropertyReceipt; auditEvent?: AuditEventPayload }>(
            '/api/property-suite/receipts',
            { method: 'POST', body: JSON.stringify({ ...localReceipt, ...payload, id }) },
            token
          );
          if (promoted?.receipt) {
            const reconciled = upsertLocalReceipt(
              { ...localReceipt, ...promoted.receipt, syncPending: false },
              scope.id,
              scope.email,
              scope.isDemo,
              id
            );
            dispatchReceiptWorkspaceRefresh();
            syncReceiptToLedgerWindow(reconciled, false);
            return { ok: true, receipt: reconciled, auditEvent: promoted.auditEvent, synced: true };
          }
        } catch (postErr) {
          if (!shouldFallbackOffline(postErr)) {
            if (prevLocal) {
              restoreLocalReceiptSnapshot(prevLocal, scope.id, scope.email, scope.isDemo);
              syncReceiptToLedgerWindow(prevLocal, false);
            } else {
              removeLocalReceipt(id, scope.id, scope.email, scope.isDemo);
              syncReceiptToLedgerWindow({ id }, true);
            }
            dispatchReceiptWorkspaceRefresh();
            throw postErr;
          }
        }
      } else if (!shouldFallbackOffline(err)) {
        if (prevLocal) {
          restoreLocalReceiptSnapshot(prevLocal, scope.id, scope.email, scope.isDemo);
          syncReceiptToLedgerWindow(prevLocal, false);
        } else {
          removeLocalReceipt(id, scope.id, scope.email, scope.isDemo);
          syncReceiptToLedgerWindow({ id }, true);
        }
        dispatchReceiptWorkspaceRefresh();
        throw err;
      }
    }

    notifyCloudSyncDirty();
    return { ok: true, receipt: normalizeStoredPropertyReceipt(localReceipt), synced: false, offlineSaved: true };
  },

  async deleteReceipt(token: string, id: string, userScope?: UserScopeContext) {
    const scope = resolveUserScopeContext(userScope);

    if (token === DEMO_MEMORY_TOKEN) {
      const demoRes = handleDemoPropertyApiRequest<{ ok: boolean; deletedId: string; auditEvent?: AuditEventPayload }>(
        `/api/property-suite/receipts/${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );
      removeLocalReceipt(id, scope.id || 'demo_local_session', scope.email, true);
      syncReceiptToLedgerWindow({ id }, true);
      dispatchReceiptWorkspaceRefresh();
      return { ok: true, deletedId: demoRes.deletedId || id, auditEvent: demoRes.auditEvent, synced: true };
    }

    const prevLocal = loadLocalReceipts(scope.id, scope.email, scope.isDemo).find(r => r.id === id);
    removeLocalReceipt(id, scope.id, scope.email, scope.isDemo);
    syncReceiptToLedgerWindow(prevLocal || { id }, true);
    dispatchReceiptWorkspaceRefresh();

    if (await isSupabaseSessionActive()) {
      const sbOk = await trySupabaseDelete('deleteRentalReceipt', id);
      if (!sbOk) notifyCloudSyncDirty();
      return { ok: true, deletedId: id, synced: sbOk, ...(sbOk ? {} : { offlineSaved: true }) };
    }

    try {
      const res = await requestJson<{ ok: boolean; deletedId: string; auditEvent?: AuditEventPayload }>(
        `/api/property-suite/receipts/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
        token
      );
      return { ok: true, deletedId: res?.deletedId || id, auditEvent: res?.auditEvent, synced: true };
    } catch (err) {
      const status = Number((err as any)?.status || 0);
      if (status !== 404 && !shouldFallbackOffline(err)) {
        if (prevLocal) {
          restoreLocalReceiptSnapshot(prevLocal, scope.id, scope.email, scope.isDemo);
          syncReceiptToLedgerWindow(prevLocal, false);
          dispatchReceiptWorkspaceRefresh();
        }
        throw err;
      }
    }

    notifyCloudSyncDirty();
    return { ok: true, deletedId: id, synced: false, offlineSaved: true };
  },

  async dispatchReceipt(
    token: string,
    id: string,
    channel: DispatchChannel,
    recipient?: string,
    userScope?: UserScopeContext
  ) {
    const scope = resolveUserScopeContext(userScope);
    const now = new Date().toISOString();

    if (token === DEMO_MEMORY_TOKEN) {
      const demoRes = handleDemoPropertyApiRequest<{
        ok: boolean;
        receipt: PropertyReceipt;
        auditEvent?: AuditEventPayload;
      }>(
        `/api/property-suite/receipts/${encodeURIComponent(id)}/dispatch`,
        { method: 'POST', body: JSON.stringify({ channel, recipient }) }
      );
      if (demoRes?.receipt) {
        const savedDemo = upsertLocalReceipt(
          { ...demoRes.receipt, syncPending: false },
          scope.id || 'demo_local_session',
          scope.email,
          true
        );
        dispatchReceiptWorkspaceRefresh();
        return { ok: true, receipt: savedDemo, auditEvent: demoRes.auditEvent, synced: true };
      }
      return demoRes;
    }

    const prevLocal = loadLocalReceipts(scope.id, scope.email, scope.isDemo).find(r => r.id === id);
    const localUpdated = prevLocal
      ? upsertLocalReceipt(
          {
            ...prevLocal,
            dispatchHistory: [
              {
                id: `dsp_local_${Date.now()}`,
                channel,
                recipient: String(recipient || prevLocal.tenantEmail || prevLocal.tenantPhone || prevLocal.tenantName || ''),
                dispatchedAt: now,
                dispatchedBy: scope.email || 'Local Workspace',
                deliveryStatus: 'recorded_offline'
              },
              ...(prevLocal.dispatchHistory || [])
            ],
            syncPending: true,
            updatedAt: now
          },
          scope.id,
          scope.email,
          scope.isDemo
        )
      : null;
    if (localUpdated) {
      dispatchReceiptWorkspaceRefresh();
      if (await isSupabaseSessionActive()) {
        const sbOk = await trySupabaseUpsert('upsertRentalReceipt', localUpdated);
        if (sbOk) {
          const reconciled = upsertLocalReceipt(
            { ...localUpdated, syncPending: false },
            scope.id,
            scope.email,
            scope.isDemo
          );
          dispatchReceiptWorkspaceRefresh();
          return { ok: true, receipt: reconciled, synced: true };
        }
        notifyCloudSyncDirty();
        return { ok: true, receipt: localUpdated, synced: false, offlineSaved: true };
      }
    }

    try {
      const res = await requestJson<{
        ok: boolean;
        receipt: PropertyReceipt;
        auditEvent?: AuditEventPayload;
      }>(
        `/api/property-suite/receipts/${encodeURIComponent(id)}/dispatch`,
        { method: 'POST', body: JSON.stringify({ channel, recipient }) },
        token
      );
      if (res?.receipt) {
        const reconciled = upsertLocalReceipt(
          { ...res.receipt, syncPending: false },
          scope.id,
          scope.email,
          scope.isDemo
        );
        dispatchReceiptWorkspaceRefresh();
        return { ok: true, receipt: reconciled, auditEvent: res.auditEvent, synced: true };
      }
      return res;
    } catch (err) {
      if (!shouldFallbackOffline(err) || !localUpdated) {
        if (prevLocal) {
          restoreLocalReceiptSnapshot(prevLocal, scope.id, scope.email, scope.isDemo);
          dispatchReceiptWorkspaceRefresh();
        }
        throw err;
      }
      return { ok: true, receipt: localUpdated, synced: false, offlineSaved: true };
    }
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
