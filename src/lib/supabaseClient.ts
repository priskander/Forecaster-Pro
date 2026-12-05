import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

// Public browser configuration only. No fallbacks: a missing value must fail loudly.
export const SUPABASE_URL: string = String((import.meta as any).env.VITE_SUPABASE_URL || '').trim();

export const SUPABASE_ANON_KEY: string = String((import.meta as any).env.VITE_SUPABASE_ANON_KEY || '').trim();

function isPublicSupabaseKey(key: string): boolean {
  if (key.startsWith('sb_publishable_')) return true;
  try {
    // Legacy JWT keys: accept only the "anon" role
    const payload = key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(payload)).role === 'anon';
  } catch {
    return false;
  }
}

if (!SUPABASE_URL || !isPublicSupabaseKey(SUPABASE_ANON_KEY)) {
  throw new Error('Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (anon or sb_publishable_ key only).');
}

export function formatFriendlySupabaseError(err: unknown, fallback = 'Request failed.'): string {
  const raw = String((err as any)?.message || err || '').trim();
  const low = raw.toLowerCase();
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (
    isOffline ||
    low.includes('failed to fetch') ||
    low.includes('load failed') ||
    low.includes('networkerror') ||
    low.includes('network request failed') ||
    low.includes('authretryablefetcherror') ||
    low.includes('err_connection') ||
    low.includes('fetch failed')
  ) {
    return 'Unable to reach the authentication service right now. Check your internet connection or try again — local offline ledger access remains available on Ledger Home.';
  }
  return raw || fallback;
}

export function disableOfflineMode(): void {
  if (typeof window === 'undefined') return;
  (window as any).isOfflineMode = false;
  (window as any).__forecasterSupabaseConnected = true;
  try {
    window.localStorage.removeItem('forecaster_offline_mode');
    window.localStorage.removeItem('pro_offline_mode');
  } catch {}
  if (typeof document !== 'undefined') {
    const banner = document.getElementById('pwa-offline-indicator');
    if (banner) banner.classList.add('hidden');
  }
}

let _client: SupabaseClient | null = null;
let _authListenerBound = false;
let _authSubscription: { unsubscribe?: () => void } | null = null;

export function getSupabaseClient(): SupabaseClient {
  if (!_client) {
    _client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });
    if (!_authListenerBound && typeof window !== 'undefined' && _client?.auth?.onAuthStateChange) {
      _authListenerBound = true;
      _authSubscription?.unsubscribe?.();
      const { data } =
        _client.auth.onAuthStateChange((event, session) => {
          if (session && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED')) {
            disableOfflineMode();
          } else if (event === 'SIGNED_OUT') {
            (window as any).__forecasterSupabaseConnected = false;
          }
        }) ?? {};
      _authSubscription = data?.subscription ?? null;
    }
  }
  return _client;
}

export function cleanupAuthListener(): void {
  _authSubscription?.unsubscribe?.();
  _authSubscription = null;
  _authListenerBound = false;
}

export const supabase = getSupabaseClient();

export interface SupabaseProfileRow {
  id: string;
  email: string | null;
  full_name: string | null;
  role?: string | null;
  subscription_tier: string;
  organization_id: string | null;
  property_role?: 'landlord' | 'tenant' | 'both';
  avatar_url?: string | null;
  legal_accepted_at?: string | null;
}

export type PlatformRole = 'super_admin' | 'app_admin' | null;
export type WorkspaceMemberRole = 'owner' | 'manager' | 'contributor' | 'member' | 'viewer';
export type InvitableWorkspaceRole = 'manager' | 'contributor' | 'viewer';

export type NormalizedAppRole =
  | 'super_admin'
  | 'app_admin'
  | 'admin'
  | 'main_admin'
  | 'owner'
  | 'manager'
  | 'contributor'
  | 'member'
  | 'viewer';

export interface OrganizationMembershipItem {
  organization_id: string;
  role: WorkspaceMemberRole;
  organization_name?: string | null;
  user_id?: string;
  email?: string | null;
  full_name?: string | null;
  created_at?: string | null;
}

export interface VerifiedSupabaseAccessState {
  userId: string;
  email: string;
  fullName: string;
  propertyRole: 'landlord' | 'tenant' | 'both';
  platformRole: PlatformRole;
  isSuperAdmin: boolean;
  isAppAdmin: boolean;
  organizationId: string | null;
  workspaceName: string | null;
  workspaceRole: WorkspaceMemberRole | null;
  hasWorkspaceMembership: boolean;
  memberships: OrganizationMembershipItem[];
  subscriptionTier: string;
}

export function normalizeAppRole(role: unknown): NormalizedAppRole {
  const normalized = String(role || '').trim().toLowerCase();
  if (normalized === 'super_admin') return 'super_admin';
  if (normalized === 'app_admin') return 'app_admin';
  if (normalized === 'admin') return 'admin';
  if (normalized === 'main_admin' || normalized === 'main admin') return 'main_admin';
  if (normalized === 'owner') return 'owner';
  if (normalized === 'manager') return 'manager';
  if (normalized === 'contributor') return 'contributor';
  if (normalized === 'member') return 'member';
  if (normalized === 'viewer') return 'viewer';
  return 'viewer';
}

export function normalizeWorkspaceRole(role: unknown): WorkspaceMemberRole | null {
  const normalized = String(role || '').trim().toLowerCase();
  if (normalized === 'owner') return 'owner';
  if (normalized === 'manager') return 'manager';
  if (normalized === 'contributor') return 'contributor';
  if (normalized === 'member') return 'member';
  if (normalized === 'viewer') return 'viewer';
  return null;
}

export function isAdminRole(role: unknown): boolean {
  const normalized = String(role || '').trim().toLowerCase();
  return normalized === 'super_admin' || normalized === 'app_admin' || normalized === 'main_admin' || normalized === 'main admin';
}

export function isSuperAdminRole(role: unknown): boolean {
  return String(role || '').trim().toLowerCase() === 'super_admin';
}

export function evaluateAdminFlags(
  verified?: {
    isSuperAdmin?: boolean;
    isAppAdmin?: boolean;
    platformRole?: PlatformRole;
    workspaceRole?: WorkspaceMemberRole | null;
    hasWorkspaceMembership?: boolean;
  } | null,
  _user?: { user_metadata?: Record<string, any> | null } | null
): { isSuperAdmin: boolean; isAppAdmin: boolean; isAdmin: boolean; effectiveRole: NormalizedAppRole } {
  const isSuperAdmin = Boolean(verified?.isSuperAdmin || verified?.platformRole === 'super_admin');
  const isAppAdmin = Boolean(verified?.isAppAdmin || verified?.platformRole === 'app_admin');
  const hasAdmin = isSuperAdmin || isAppAdmin;

  const wsRole = verified?.hasWorkspaceMembership ? normalizeWorkspaceRole(verified?.workspaceRole) : null;
  let effectiveRole: NormalizedAppRole = wsRole || 'viewer';
  if (isSuperAdmin && !wsRole) {
    effectiveRole = 'super_admin';
  } else if (isAppAdmin && !wsRole) {
    effectiveRole = 'app_admin';
  }

  return {
    isSuperAdmin,
    isAppAdmin,
    isAdmin: hasAdmin,
    effectiveRole
  };
}

export function resolveSubscriptionTier(role: unknown, rawTier?: unknown): string {
  const normalized = String(role || '').trim().toLowerCase();
  if (normalized === 'super_admin' || normalized === 'main_admin' || normalized === 'main admin') return 'Enterprise Tier';
  const tier = String(rawTier || '').trim();
  return tier || 'Free Tier';
}

async function fetchUserProfileWithStatus(userId: string): Promise<{ data: SupabaseProfileRow | null; error: any }> {
  if (!userId) return { data: null, error: null };
  const { data, error } = await supabase
    .from('profiles')
    .select('id, email, full_name, organization_id, subscription_tier, property_role, avatar_url, legal_accepted_at')
    .eq('id', userId)
    .maybeSingle();
  if (error) {
    console.warn('[supabaseClient] fetchUserProfile warning:', error.message);
    return { data: null, error };
  }
  return { data: (data as SupabaseProfileRow | null) || null, error: null };
}

export async function fetchUserProfile(userId: string): Promise<SupabaseProfileRow | null> {
  const res = await fetchUserProfileWithStatus(userId);
  return res.data;
}

export async function ensureUserProfile(
  user: User,
  overrides: { full_name?: string; property_role?: 'landlord' | 'tenant' | 'both'; legal_accepted_at?: string } = {}
): Promise<SupabaseProfileRow | null> {
  if (!user?.id) return null;
  const meta = (user.user_metadata || {}) as Record<string, any>;
  const { data: existing, error: fetchError } = await fetchUserProfileWithStatus(user.id);
  if (fetchError) {
    // Do not overwrite existing DB profile if lookup failed transiently or due to RLS
    return null;
  }

  const fullName = String(
    overrides.full_name || existing?.full_name || meta.full_name || user.email?.split('@')[0] || 'User'
  ).trim();
  const propertyRole = (overrides.property_role || existing?.property_role || meta.property_role || 'tenant') as
    | 'landlord'
    | 'tenant'
    | 'both';
  const legalAcceptedAt = overrides.legal_accepted_at || existing?.legal_accepted_at || meta.legal_accepted_at || null;

  if (existing) {
    const needsLegalSync = Boolean(legalAcceptedAt && !existing.legal_accepted_at);
    const needsSync =
      (user.email && existing.email !== user.email) ||
      (overrides.full_name && existing.full_name !== fullName) ||
      (overrides.property_role && existing.property_role !== propertyRole) ||
      needsLegalSync;

    if (needsSync) {
      const updatePayload: Record<string, any> = {
        email: user.email || existing.email || '',
        full_name: fullName,
        property_role: propertyRole,
        updated_at: new Date().toISOString()
      };
      if (needsLegalSync) updatePayload.legal_accepted_at = legalAcceptedAt;
      let { data: updated, error: updateErr } = await supabase
        .from('profiles')
        .update(updatePayload)
        .eq('id', user.id)
        .select('id, email, full_name, organization_id, subscription_tier, property_role, avatar_url, legal_accepted_at')
        .maybeSingle();
      if (updateErr && needsLegalSync && String(updateErr.message || '').includes('legal_accepted_at')) {
        delete updatePayload.legal_accepted_at;
        const retryRes = await supabase
          .from('profiles')
          .update(updatePayload)
          .eq('id', user.id)
          .select('id, email, full_name, organization_id, subscription_tier, property_role, avatar_url, legal_accepted_at')
          .maybeSingle();
        updated = retryRes.data;
        updateErr = retryRes.error;
      }
      if (!updateErr && updated) {
        return updated as SupabaseProfileRow;
      }
    }
    return existing;
  }

  const profileRow: Record<string, any> = {
    id: user.id,
    email: user.email || '',
    full_name: fullName,
    property_role: propertyRole,
    subscription_tier: 'Free Tier',
    ...(meta.organization_id ? { organization_id: meta.organization_id } : {}),
    ...(legalAcceptedAt ? { legal_accepted_at: legalAcceptedAt } : {})
  };
  let { data, error } = await supabase
    .from('profiles')
    .upsert(profileRow, { onConflict: 'id', ignoreDuplicates: true })
    .select('id, email, full_name, organization_id, subscription_tier, property_role, avatar_url, legal_accepted_at')
    .maybeSingle();
  if (error && profileRow.legal_accepted_at && String(error.message || '').includes('legal_accepted_at')) {
    delete profileRow.legal_accepted_at;
    const retryRes = await supabase
      .from('profiles')
      .upsert(profileRow, { onConflict: 'id', ignoreDuplicates: true })
      .select('id, email, full_name, organization_id, subscription_tier, property_role, avatar_url, legal_accepted_at')
      .maybeSingle();
    data = retryRes.data;
    error = retryRes.error;
  }
  if (error) {
    console.warn('[supabaseClient] ensureUserProfile warning:', error.message);
    return (await fetchUserProfile(user.id)) || (profileRow as unknown as SupabaseProfileRow);
  }
  return (data as SupabaseProfileRow) || (await fetchUserProfile(user.id)) || (profileRow as unknown as SupabaseProfileRow);
}

export async function fetchAllProfiles(): Promise<SupabaseProfileRow[]> {
  let { data, error } = await supabase
    .from('profiles')
    .select('id, email, full_name, organization_id, subscription_tier, property_role, avatar_url, legal_accepted_at')
    .order('email', { ascending: true })
    .limit(500);
  if (error) {
    const fallback = await supabase
      .from('profiles')
      .select('id, email, full_name, organization_id, subscription_tier, property_role, avatar_url, legal_accepted_at')
      .limit(500);
    if (!fallback.error) {
      return (fallback.data as SupabaseProfileRow[]) || [];
    }
    throw new Error(error.message || 'Unable to load public.profiles directory.');
  }
  return (data as SupabaseProfileRow[]) || [];
}

export async function fetchWorkspaceMemberships(userId: string): Promise<OrganizationMembershipItem[]> {
  if (!userId) return [];
  const { data, error } = await supabase
    .from('organization_members')
    .select('organization_id, role, created_at')
    .eq('user_id', userId);
  if (error) {
    throw new Error(error.message || 'Unable to verify organization_members memberships.');
  }
  const rows = Array.isArray(data) ? data : [];
  const memberships: OrganizationMembershipItem[] = rows
    .map(r => {
      const role = normalizeWorkspaceRole((r as any).role);
      const orgId = String((r as any).organization_id || '').trim();
      if (!orgId || !role) return null;
      return {
        organization_id: orgId,
        role,
        created_at: (r as any).created_at || null
      } as OrganizationMembershipItem;
    })
    .filter((item): item is OrganizationMembershipItem => Boolean(item));

  if (memberships.length > 0) {
    try {
      const orgIds = Array.from(new Set(memberships.map(m => m.organization_id)));
      const { data: orgRows } = await supabase
        .from('organizations')
        .select('id, name')
        .in('id', orgIds);
      if (Array.isArray(orgRows)) {
        const nameMap = new Map<string, string>();
        orgRows.forEach((o: any) => {
          if (o?.id && o?.name) nameMap.set(String(o.id), String(o.name));
        });
        memberships.forEach(m => {
          m.organization_name = nameMap.get(m.organization_id) || null;
        });
      }
    } catch {
      // Optional organization display name lookup
    }
  }
  return memberships;
}

export async function verifyWorkspaceMembership(
  userId: string,
  organizationId: string
): Promise<{ isMember: boolean; role: WorkspaceMemberRole | null }> {
  if (!userId || !organizationId) return { isMember: false, role: null };
  const { data, error } = await supabase
    .from('organization_members')
    .select('organization_id, role')
    .eq('user_id', userId)
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (error || !data) {
    return { isMember: false, role: null };
  }
  const role = normalizeWorkspaceRole((data as any).role);
  return { isMember: Boolean(role), role };
}

export async function verifySupabaseAccessFromServer(user: User): Promise<VerifiedSupabaseAccessState> {
  if (!user?.id) {
    throw new Error('Authenticated Supabase user is required.');
  }
  const [superRes, appRes, profileRes, memberships] = await Promise.all([
    supabase.rpc('is_super_admin'),
    supabase.rpc('is_app_admin'),
    fetchUserProfileWithStatus(user.id),
    fetchWorkspaceMemberships(user.id).catch(() => [] as OrganizationMembershipItem[])
  ]);

  const isSuperAdmin = !superRes.error && superRes.data === true;
  const isAppAdmin = !appRes.error && appRes.data === true;
  const platformRole: PlatformRole = isSuperAdmin ? 'super_admin' : isAppAdmin ? 'app_admin' : null;

  const profile = profileRes.data;
  const activeOrgId = profile?.organization_id ? String(profile.organization_id) : null;
  const activeMembership = activeOrgId
    ? memberships.find(m => m.organization_id === activeOrgId) || null
    : null;

  const workspaceRole: WorkspaceMemberRole | null = activeMembership ? activeMembership.role : null;
  const hasWorkspaceMembership = Boolean(activeMembership && workspaceRole);

  return {
    userId: user.id,
    email: profile?.email || user.email || '',
    fullName:
      profile?.full_name ||
      (user.user_metadata as any)?.full_name ||
      user.email?.split('@')[0] ||
      'User',
    propertyRole: (profile?.property_role || 'tenant') as 'landlord' | 'tenant' | 'both',
    platformRole,
    isSuperAdmin,
    isAppAdmin,
    organizationId: hasWorkspaceMembership ? activeOrgId : null,
    workspaceName: activeMembership?.organization_name || null,
    workspaceRole,
    hasWorkspaceMembership,
    memberships,
    subscriptionTier: resolveSubscriptionTier(
      platformRole || workspaceRole || 'viewer',
      profile?.subscription_tier
    )
  };
}

export async function switchActiveWorkspace(
  userId: string,
  targetOrgId: string
): Promise<VerifiedSupabaseAccessState> {
  const cleanOrg = String(targetOrgId || '').trim();
  if (!userId || !cleanOrg) {
    throw new Error('Target workspace organization ID is required.');
  }

  // 1. Fail-closed pre-check: caller must hold verified organization_members membership
  const membership = await verifyWorkspaceMembership(userId, cleanOrg);
  if (!membership.isMember || !membership.role) {
    throw new Error('Access denied: you do not have verified organization_members membership for that workspace.');
  }

  // 2. Execute RPC set_active_workspace({ p_org })
  const { data: rpcData, error: rpcErr } = await supabase.rpc('set_active_workspace', { p_org: cleanOrg });
  if (rpcErr) {
    throw new Error(rpcErr.message || 'Unable to switch active workspace.');
  }
  if (rpcData && typeof rpcData === 'object' && (rpcData as any).ok === false) {
    throw new Error((rpcData as any).error || 'Workspace switch rejected by database.');
  }

  // 3. Re-fetch verified user + profile + membership + RPC roles before updating UI
  const { data: userRes, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userRes?.user) {
    throw new Error('Unable to re-verify Supabase session after workspace switch.');
  }
  const verified = await verifySupabaseAccessFromServer(userRes.user);
  if (!verified.hasWorkspaceMembership || verified.organizationId !== cleanOrg) {
    throw new Error('Workspace switch could not be verified in organization_members.');
  }
  return verified;
}

export async function fetchOrganizationMembersForOwner(orgId: string): Promise<OrganizationMembershipItem[]> {
  if (!orgId) return [];
  const { data, error } = await supabase
    .from('organization_members')
    .select('organization_id, user_id, role, created_at')
    .eq('organization_id', orgId);
  if (error) {
    throw new Error(error.message || 'Unable to load workspace members.');
  }
  const rows = Array.isArray(data) ? data : [];
  const userIds = Array.from(new Set(rows.map((r: any) => String(r.user_id || '')).filter(Boolean)));
  const profMap = new Map<string, { email?: string | null; full_name?: string | null }>();
  if (userIds.length > 0) {
    try {
      const { data: profRows } = await supabase
        .from('profiles')
        .select('id, email, full_name')
        .in('id', userIds);
      if (Array.isArray(profRows)) {
        profRows.forEach((p: any) => {
          if (p?.id) profMap.set(String(p.id), { email: p.email || null, full_name: p.full_name || null });
        });
      }
    } catch {
      // Directory enrichment optional
    }
  }
  return rows
    .map((r: any) => {
      const role = normalizeWorkspaceRole(r.role);
      if (!role) return null;
      const uid = r.user_id ? String(r.user_id) : undefined;
      const p = uid ? profMap.get(uid) : undefined;
      return {
        organization_id: String(r.organization_id || orgId),
        user_id: uid,
        role,
        email: p?.email || null,
        full_name: p?.full_name || null,
        created_at: r.created_at || null
      } as OrganizationMembershipItem;
    })
    .filter((item): item is OrganizationMembershipItem => Boolean(item));
}

export async function inviteWorkspaceMemberByEmail(
  callerUserId: string,
  orgId: string,
  email: string,
  role: InvitableWorkspaceRole
): Promise<{ ok: true; members: OrganizationMembershipItem[] }> {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanOrg = String(orgId || '').trim();
  if (!callerUserId || !cleanOrg) {
    throw new Error('Active verified workspace is required.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Please enter a valid member email address.');
  }
  if (!['manager', 'contributor', 'viewer'].includes(role)) {
    throw new Error('Invalid invite role. Allowed roles: manager, contributor, viewer.');
  }

  // 1. Caller must hold verified owner membership in organization_members
  const callerMembership = await verifyWorkspaceMembership(callerUserId, cleanOrg);
  if (!callerMembership.isMember || callerMembership.role !== 'owner') {
    throw new Error('Access denied: only a verified workspace owner can invite members.');
  }

  // 2. Pre-check duplicate membership across org members
  const existingBefore = await fetchOrganizationMembersForOwner(cleanOrg).catch(() => [] as OrganizationMembershipItem[]);
  if (existingBefore.some(m => String(m.email || '').trim().toLowerCase() === cleanEmail)) {
    throw new Error(`${cleanEmail} is already a member of this workspace.`);
  }

  // 3. Call add_member_by_email({ p_org, p_email, p_role })
  const { data: rpcData, error: rpcErr } = await supabase.rpc('add_member_by_email', {
    p_org: cleanOrg,
    p_email: cleanEmail,
    p_role: role
  });
  if (rpcErr) {
    const msg = String(rpcErr.message || '');
    if (/duplicate|already/i.test(msg)) {
      throw new Error(`${cleanEmail} is already a member of this workspace.`);
    }
    if (/not found|no user|does not exist|unconfirmed|not confirmed|confirm/i.test(msg)) {
      throw new Error(`No confirmed account found for "${cleanEmail}". Ask them to register and confirm their email first.`);
    }
    throw new Error(formatFriendlySupabaseError(rpcErr, 'Unable to invite member to workspace.'));
  }
  if (rpcData && typeof rpcData === 'object' && (rpcData as any).ok === false) {
    throw new Error((rpcData as any).error || 'Member invitation rejected.');
  }

  // 4. Post-check re-fetch of organization_members
  const membersAfter = await fetchOrganizationMembersForOwner(cleanOrg).catch(() => existingBefore);
  return { ok: true, members: membersAfter };
}

export async function supabaseSignInWithPassword(email: string, password: string) {
  let data: any, error: any;
  try {
    ({ data, error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password
    }));
  } catch (err) {
    throw new Error(formatFriendlySupabaseError(err, 'Unable to reach sign-in service.'));
  }
  if (error) throw new Error(formatFriendlySupabaseError(error, 'Invalid email or password.'));
  if (!data?.user || !data?.session) {
    throw new Error('Unable to establish Supabase session.');
  }
  const profile = await ensureUserProfile(data.user);
  disableOfflineMode();
  return { ...data, profile };
}

export async function supabaseSignUp(
  name: string,
  email: string,
  password: string,
  propertyRole: 'landlord' | 'tenant' | 'both' = 'landlord',
  legalAcceptedAt?: string
) {
  const orgId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `org-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const acceptedAt = legalAcceptedAt || new Date().toISOString();

  let data: any, error: any;
  try {
    ({ data, error } = await supabase.auth.signUp({
      email: email.trim().toLowerCase(),
      password,
      options: {
        data: {
          full_name: name.trim(),
          property_role: propertyRole,
          organization_id: orgId,
          legal_accepted_at: acceptedAt
        }
      }
    }));
  } catch (err) {
    throw new Error(formatFriendlySupabaseError(err, 'Unable to reach registration service.'));
  }
  if (error) throw new Error(formatFriendlySupabaseError(error, 'Registration failed.'));
  if (!data?.user) {
    throw new Error('Registration did not return a user.');
  }
  const profile = await ensureUserProfile(data.user, {
    full_name: name.trim(),
    property_role: propertyRole,
    legal_accepted_at: acceptedAt
  });
  disableOfflineMode();
  return { ...data, organizationId: profile?.organization_id || orgId, profile };
}

// Legacy SQL setup script intentionally removed; schema, RLS, and RPCs are server-managed.

export const CORE_SCHEMA_TABLES = [
  'organizations',
  'profiles',
  'payment_accounts',
  'transactions',
  'inventory_items',
  'rental_contracts',
  'vehicles',
  'whatsapp_checklists',
  'tester_feedback'
] as const;

export interface SchemaTableCheckResult {
  table: string;
  status: 'ready' | 'missing' | 'restricted';
  detail: string;
}

export async function verifySupabaseSchemaHealth(): Promise<{
  checkedAt: string;
  readyCount: number;
  totalCount: number;
  results: SchemaTableCheckResult[];
}> {
  const results = await Promise.all(
    CORE_SCHEMA_TABLES.map(async (tableName): Promise<SchemaTableCheckResult> => {
      try {
        const { error } = await supabase.from(tableName).select('id').limit(1);
        if (!error) {
          return { table: tableName, status: 'ready', detail: 'Active & reachable' };
        }
        const msg = String(error.message || '');
        const code = String((error as any).code || '');
        if (code === '42501' || msg.toLowerCase().includes('permission denied')) {
          return { table: tableName, status: 'restricted', detail: 'Exists (RLS protected)' };
        }
        if (
          code === '42P01' ||
          code === 'PGRST205' ||
          msg.toLowerCase().includes('schema cache') ||
          msg.toLowerCase().includes('does not exist')
        ) {
          return { table: tableName, status: 'missing', detail: 'Not provisioned yet' };
        }
        return { table: tableName, status: 'missing', detail: msg || 'Unavailable' };
      } catch (err: any) {
        return { table: tableName, status: 'missing', detail: err?.message || 'Check failed' };
      }
    })
  );

  return {
    checkedAt: new Date().toISOString(),
    readyCount: results.filter(r => r.status !== 'missing').length,
    totalCount: results.length,
    results
  };
}

export interface TesterFeedbackInput {
  feedbackType: 'bug' | 'feature' | 'ux' | 'other';
  title: string;
  description: string;
  pageContext?: string;
}

export async function submitTesterFeedback(input: TesterFeedbackInput) {
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData?.session?.user || null;
  let orgId: string | null = null;
  if (user?.id) {
    const { data: prof } = await supabase
      .from('profiles')
      .select('organization_id')
      .eq('id', user.id)
      .maybeSingle();
    orgId = prof?.organization_id || null;
  }

  const { data, error } = await supabase
    .from('tester_feedback')
    .insert({
      organization_id: orgId,
      user_id: user?.id || null,
      user_email: user?.email || null,
      feedback_type: input.feedbackType,
      title: input.title.trim(),
      description: input.description.trim(),
      page_context: input.pageContext || (typeof window !== 'undefined' ? window.location.pathname : '/'),
      status: 'open'
    })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function fetchTesterFeedback() {
  const { data, error } = await supabase
    .from('tester_feedback')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return data || [];
}
