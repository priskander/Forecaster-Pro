import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { purgeAllClientUserData } from '../utils/storageSecurity';

function isPublicSupabaseKey(key: string): boolean {
  if (!key) return false;
  if (key.startsWith('sb_publishable_')) return true;
  try {
    // Legacy JWT keys: accept only the "anon" role
    const payload = key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(payload)).role === 'anon';
  } catch {
    return false;
  }
}

function getRuntimeBridge(): { client: SupabaseClient | null; url: string; anonKey: string } {
  if (typeof window === 'undefined') {
    return { client: null, url: '', anonKey: '' };
  }
  const bridge = (window as any).ForecasterSupabase;
  if (!bridge) {
    return { client: null, url: '', anonKey: '' };
  }
  const bridgeClient = typeof bridge.getClient === 'function' ? bridge.getClient() : bridge.client;
  return {
    client:
      bridgeClient && typeof bridgeClient.from === 'function' && bridgeClient.auth
        ? (bridgeClient as SupabaseClient)
        : null,
    url: String(bridge.URL || '').trim(),
    anonKey: String(bridge.ANON_KEY || '').trim()
  };
}

const _envSupabaseUrl: string = String((import.meta as any).env?.VITE_SUPABASE_URL || '').trim();
const _envSupabaseAnonKey: string = String((import.meta as any).env?.VITE_SUPABASE_ANON_KEY || '').trim();
const _initialBridge = getRuntimeBridge();

// Public browser configuration only. Fail loudly when neither Vite env vars nor runtime bridge are present.
export const SUPABASE_URL: string = _envSupabaseUrl || _initialBridge.url;

export const SUPABASE_ANON_KEY: string = _envSupabaseAnonKey || _initialBridge.anonKey;

if (!_initialBridge.client && (!SUPABASE_URL || !isPublicSupabaseKey(SUPABASE_ANON_KEY))) {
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
  const bridge = getRuntimeBridge();
  if (bridge.client) {
    return bridge.client;
  }
  if (!_client) {
    const url = SUPABASE_URL || bridge.url;
    const key = SUPABASE_ANON_KEY || bridge.anonKey;
    _client = createClient(url, key, {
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
            purgeAllClientUserData();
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

export const SUPABASE_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const SUPABASE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidUuid(value: unknown): boolean {
  return SUPABASE_UUID_REGEX.test(String(value || '').trim());
}

export async function verifyActiveSupabaseSessionUser(expectedUserId: string): Promise<User> {
  const cleanUserId = String(expectedUserId || '').trim();
  if (!cleanUserId) {
    throw new Error('Authenticated user ID is required.');
  }
  const { data: sessionRes, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) {
    throw new Error(sessionError.message || 'Unable to verify the signed-in Supabase session.');
  }
  const sbUser = sessionRes?.session?.user || null;
  if (!sbUser) {
    throw new Error('Active Supabase session not found.');
  }
  if (sbUser.id !== cleanUserId) {
    throw new Error('The active Supabase session does not match this user.');
  }
  return sbUser;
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

export async function verifyEmailMembership(
  targetEmail: string,
  orgId: string
): Promise<{ userId: string; role: WorkspaceMemberRole | null } | null> {
  const cleanEmail = String(targetEmail || '').trim().toLowerCase();
  const cleanOrg = String(orgId || '').trim();
  if (!cleanEmail || !isValidUuid(cleanOrg)) return null;

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, email')
    .eq('email', cleanEmail)
    .maybeSingle();
  if (profileError) {
    throw new Error(profileError.message || 'Unable to verify the member profile.');
  }
  if (!profile?.id) return null;

  const { data: membership, error: membershipError } = await supabase
    .from('organization_members')
    .select('role')
    .eq('organization_id', cleanOrg)
    .eq('user_id', profile.id)
    .maybeSingle();
  if (membershipError) {
    throw new Error(membershipError.message || 'Unable to verify the member workspace membership.');
  }
  return membership
    ? { userId: String(profile.id), role: normalizeWorkspaceRole((membership as any).role) }
    : null;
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
  if (!isValidUuid(cleanOrg)) {
    throw new Error('Select a valid workspace UUID before switching.');
  }

  // 0. Ensure active Supabase session matches caller
  await verifyActiveSupabaseSessionUser(userId);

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

  // 3. Re-fetch user, profile.organization_id, organization_members, and RPC roles before updating UI
  const { data: userRes, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userRes?.user || userRes.user.id !== userId) {
    throw new Error('Unable to re-verify Supabase session after workspace switch.');
  }

  const [{ data: profileRow, error: profileErr }, postMembership, verified] = await Promise.all([
    supabase.from('profiles').select('organization_id').eq('id', userId).maybeSingle(),
    verifyWorkspaceMembership(userId, cleanOrg),
    verifySupabaseAccessFromServer(userRes.user)
  ]);

  if (profileErr) {
    throw new Error(profileErr.message || 'Unable to re-fetch active profile workspace.');
  }
  if (!profileRow || profileRow.organization_id !== cleanOrg) {
    throw new Error('Switch could not be verified against profiles.organization_id.');
  }
  if (!postMembership.isMember || !postMembership.role) {
    throw new Error('Switch blocked: no valid organization_members membership exists for the selected workspace.');
  }
  if (
    !verified.hasWorkspaceMembership ||
    verified.organizationId !== cleanOrg ||
    verified.workspaceRole !== postMembership.role
  ) {
    throw new Error('Switch blocked: refreshed authorization does not match the selected workspace membership.');
  }
  return verified;
}

export async function fetchOrganizationMembersForOwner(orgId: string): Promise<OrganizationMembershipItem[]> {
  if (!orgId || !isValidUuid(orgId)) return [];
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
): Promise<{ ok: true; members: OrganizationMembershipItem[]; verifiedRole: WorkspaceMemberRole; notice: string }> {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanOrg = String(orgId || '').trim();
  if (!callerUserId || !isValidUuid(cleanOrg)) {
    throw new Error('Active verified workspace is required.');
  }
  if (!SUPABASE_EMAIL_REGEX.test(cleanEmail) || cleanEmail.length > 254) {
    throw new Error('Enter a valid member email address (maximum 254 characters).');
  }
  if (!['manager', 'contributor', 'viewer'].includes(role)) {
    throw new Error('Invalid invite role. Allowed roles: manager, contributor, viewer.');
  }

  // 0. Ensure active Supabase session matches caller
  await verifyActiveSupabaseSessionUser(callerUserId);

  // 1. Caller must hold verified owner membership in organization_members for active org
  const callerMembership = await verifyWorkspaceMembership(callerUserId, cleanOrg);
  if (!callerMembership.isMember || callerMembership.role !== 'owner') {
    throw new Error('Access denied: only a verified workspace owner can invite members.');
  }

  // 2. Pre-check duplicate membership across profiles + organization_members
  const before = await verifyEmailMembership(cleanEmail, cleanOrg);
  if (before?.role) {
    throw new Error(`Already a workspace member with role: ${before.role}.`);
  }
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
    const afterError = await verifyEmailMembership(cleanEmail, cleanOrg).catch(() => null);
    if (afterError?.role) {
      throw new Error(`Already a workspace member with role: ${afterError.role}.`);
    }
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

  // 4. Post-RPC verification against organization_members
  const [membersAfter, after] = await Promise.all([
    fetchOrganizationMembersForOwner(cleanOrg).catch(() => existingBefore),
    verifyEmailMembership(cleanEmail, cleanOrg).catch(() => null)
  ]);

  const rosterMatch = membersAfter.find(
    m => String(m.email || '').trim().toLowerCase() === cleanEmail || (after?.userId && m.user_id === after.userId)
  );
  const verifiedRole = after?.role || rosterMatch?.role || null;

  if (!verifiedRole) {
    throw new Error(
      'The RPC completed, but this client could not verify a matching profile and organization_members row. No success is claimed.'
    );
  }
  if (verifiedRole !== role) {
    throw new Error(`Already a workspace member with role: ${verifiedRole}. No role change was assumed.`);
  }

  return {
    ok: true,
    members: membersAfter,
    verifiedRole,
    notice: `Added ${cleanEmail} as ${verifiedRole}.`
  };
}

export type ChangeRequestAction = 'create' | 'update' | 'delete';
export type ChangeRequestStatus = 'pending' | 'approved' | 'rejected';

export interface WorkspaceChangeRequest {
  id: string;
  organization_id: string;
  requested_by?: string | null;
  created_by?: string | null;
  action: ChangeRequestAction | string;
  target_table: string;
  target_id?: string | null;
  payload?: Record<string, any> | null;
  reason?: string | null;
  status: ChangeRequestStatus | string;
  created_at?: string | null;
}

export interface SubmitChangeRequestInput {
  organizationId: string;
  action: ChangeRequestAction;
  targetTable: string;
  targetId?: string | null;
  reason: string;
  payload?: Record<string, any>;
}

const ALLOWED_CHANGE_REQUEST_ACTIONS: ReadonlySet<ChangeRequestAction> = new Set(['create', 'update', 'delete']);
const ALLOWED_CHANGE_REQUEST_TABLES: ReadonlySet<string> = new Set([
  'transactions',
  'accounts',
  'stock_items',
  'inventory_stock',
  'vehicles',
  'rental_properties',
  'rental_receipts',
  'rental_contracts'
]);

function normalizeChangeRequestRow(row: any): WorkspaceChangeRequest {
  const payload = row?.payload && typeof row.payload === 'object' ? row.payload : row?.proposed_data && typeof row.proposed_data === 'object' ? row.proposed_data : null;
  return {
    id: String(row?.id || ''),
    organization_id: String(row?.organization_id || ''),
    requested_by: row?.requested_by || row?.user_id || row?.created_by || null,
    created_by: row?.created_by || row?.requested_by || row?.user_id || null,
    action: String(row?.action || row?.operation || row?.request_type || payload?.action || 'create'),
    target_table: String(row?.target_table || row?.table_name || row?.entity_type || payload?.target_table || 'transactions'),
    target_id: row?.target_id || row?.entity_id || null,
    payload,
    reason: row?.reason || row?.notes || row?.summary || payload?.summary || payload?.reason || null,
    status: String(row?.status || 'pending'),
    created_at: row?.created_at || null
  };
}

export async function fetchWorkspaceChangeRequestsForCaller(
  callerUserId: string,
  orgId: string
): Promise<WorkspaceChangeRequest[]> {
  const cleanOrg = String(orgId || '').trim();
  if (!callerUserId || !isValidUuid(cleanOrg)) return [];

  const sbUser = await verifyActiveSupabaseSessionUser(callerUserId);
  const membership = await verifyWorkspaceMembership(sbUser.id, cleanOrg);
  if (!membership.isMember || !membership.role) {
    throw new Error('Verified workspace membership is required to load change requests.');
  }

  const { data, error } = await supabase
    .from('change_requests')
    .select('*')
    .eq('organization_id', cleanOrg)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) {
    throw new Error(formatFriendlySupabaseError(error, 'Unable to load workspace change requests.'));
  }

  const rows = (Array.isArray(data) ? data : []).map(normalizeChangeRequestRow);
  // Viewers see only their own submitted proposals; never expose admin/approval queues to viewers.
  if (membership.role === 'viewer') {
    return rows.filter(r => !r.requested_by || r.requested_by === sbUser.id || r.created_by === sbUser.id);
  }
  return rows;
}

export async function submitWorkspaceChangeRequest(
  callerUserId: string,
  input: SubmitChangeRequestInput
): Promise<WorkspaceChangeRequest> {
  const cleanOrg = String(input.organizationId || '').trim();
  const cleanTable = String(input.targetTable || '').trim();
  const cleanReason = String(input.reason || '').trim();
  const cleanTargetId = String(input.targetId || '').trim() || null;

  if (!callerUserId || !isValidUuid(cleanOrg)) {
    throw new Error('Active verified workspace organization ID is required.');
  }
  if (!ALLOWED_CHANGE_REQUEST_ACTIONS.has(input.action)) {
    throw new Error('Invalid change request action. Allowed actions: create, update, delete.');
  }
  if (!ALLOWED_CHANGE_REQUEST_TABLES.has(cleanTable)) {
    throw new Error('Unsupported target workspace table for change request.');
  }
  if (!cleanReason || cleanReason.length > 1000) {
    throw new Error('Provide a concise proposal description (1 to 1000 characters).');
  }

  const sbUser = await verifyActiveSupabaseSessionUser(callerUserId);
  const [{ data: profileRow, error: profileErr }, membership] = await Promise.all([
    supabase.from('profiles').select('organization_id').eq('id', sbUser.id).maybeSingle(),
    verifyWorkspaceMembership(sbUser.id, cleanOrg)
  ]);

  if (profileErr) {
    throw new Error(profileErr.message || 'Unable to verify active profile workspace.');
  }
  if (!profileRow || profileRow.organization_id !== cleanOrg) {
    throw new Error('Active profile organization does not match the selected workspace.');
  }
  if (!membership.isMember || !membership.role) {
    throw new Error('Access denied: verified organization_members membership is required to submit change requests.');
  }

  const proposalPayload: Record<string, any> = {
    ...(input.payload || {}),
    action: input.action,
    target_table: cleanTable,
    summary: cleanReason,
    submitted_role: membership.role
  };

  const baseRow: Record<string, any> = {
    organization_id: cleanOrg,
    requested_by: sbUser.id,
    action: input.action,
    target_table: cleanTable,
    target_id: cleanTargetId,
    payload: proposalPayload,
    reason: cleanReason,
    status: 'pending'
  };

  let candidate: Record<string, any> = { ...baseRow };
  let lastError: any = null;

  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, error } = await supabase
      .from('change_requests')
      .insert(candidate)
      .select()
      .single();

    if (!error && data) {
      return normalizeChangeRequestRow(data);
    }

    lastError = error;
    const code = String((error as any)?.code || '');
    const msg = String(error?.message || '');

    // Never bypass RLS or authorization failures
    if (code === '42501' || /permission denied|row-level security/i.test(msg)) {
      throw new Error(formatFriendlySupabaseError(error, 'Database RLS rejected the change request submission.'));
    }

    // Adapt only if PostgREST / Postgres reports a schema column name mismatch
    if (code === 'PGRST204' || code === '42703' || /column .* does not exist|could not find the .* column/i.test(msg)) {
      const next = { ...candidate };
      let adapted = false;
      if (/requested_by/i.test(msg) && 'requested_by' in next) {
        delete next.requested_by;
        next.created_by = sbUser.id;
        adapted = true;
      } else if (/created_by/i.test(msg) && 'created_by' in next) {
        delete next.created_by;
        adapted = true;
      } else if (/reason/i.test(msg) && 'reason' in next) {
        delete next.reason;
        adapted = true;
      } else if (/target_table/i.test(msg) && 'target_table' in next) {
        delete next.target_table;
        next.table_name = cleanTable;
        adapted = true;
      } else if (/table_name/i.test(msg) && 'table_name' in next) {
        delete next.table_name;
        next.entity_type = cleanTable;
        adapted = true;
      } else if (/entity_type/i.test(msg) && 'entity_type' in next) {
        delete next.entity_type;
        adapted = true;
      } else if (/target_id/i.test(msg) && 'target_id' in next) {
        delete next.target_id;
        adapted = true;
      } else if (/\baction\b/i.test(msg) && 'action' in next) {
        delete next.action;
        next.operation = input.action;
        adapted = true;
      } else if (/operation/i.test(msg) && 'operation' in next) {
        delete next.operation;
        adapted = true;
      } else if (/payload/i.test(msg) && 'payload' in next) {
        delete next.payload;
        next.proposed_data = proposalPayload;
        adapted = true;
      }
      if (adapted) {
        candidate = next;
        continue;
      }
    }
    break;
  }

  throw new Error(formatFriendlySupabaseError(lastError, 'Unable to submit change request to public.change_requests.'));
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
  'accounts',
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
