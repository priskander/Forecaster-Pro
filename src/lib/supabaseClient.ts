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
  role: string;
  subscription_tier: string;
  organization_id: string | null;
  property_role?: 'landlord' | 'tenant' | 'both';
  avatar_url?: string | null;
  legal_accepted_at?: string | null;
}

export type PlatformRole = 'super_admin' | 'admin' | null;

export type OrganizationRole = 'owner' | 'manager' | 'contributor' | 'viewer' | null;

export interface AuthorizationContext {
  platformRole: PlatformRole;
  organizationRole: OrganizationRole;
  organizationId: string | null;
}

export const NO_AUTHORIZATION: AuthorizationContext = Object.freeze({
  platformRole: null,
  organizationRole: null,
  organizationId: null
});

export function normalizeOrganizationRole(role: unknown): OrganizationRole {
  return role === 'owner' || role === 'manager' || role === 'contributor' || role === 'viewer' ? role : null;
}

export type NormalizedAppRole =
  | 'super_admin'
  | 'admin'
  | 'main_admin'
  | 'owner'
  | 'manager'
  | 'contributor'
  | 'member'
  | 'viewer';

// Labels profiles.role strings for the directory UI only. Never use the result for authorization.
export function normalizeAppRole(role: unknown): NormalizedAppRole | null {
  const normalized = String(role || '').trim().toLowerCase();
  if (normalized === 'super_admin') return 'super_admin';
  if (normalized === 'admin') return 'admin';
  if (normalized === 'main_admin' || normalized === 'main admin') return 'main_admin';
  if (normalized === 'owner') return 'owner';
  if (normalized === 'manager') return 'manager';
  if (normalized === 'contributor') return 'contributor';
  if (normalized === 'member') return 'member';
  if (normalized === 'viewer') return 'viewer';
  return null;
}

export function isAdminRole(role: unknown): boolean {
  const normalized = String(role || '').trim().toLowerCase();
  return normalized === 'super_admin' || normalized === 'admin' || normalized === 'main_admin' || normalized === 'main admin';
}

export function isSuperAdminRole(role: unknown): boolean {
  return String(role || '').trim().toLowerCase() === 'super_admin';
}

type RpcResult = { data?: unknown; error?: unknown } | null | undefined;

export function evaluateAdminFlags(
  superAdminResult?: RpcResult,
  appAdminResult?: RpcResult
): { platformRole: PlatformRole; isSuperAdmin: boolean; isAdmin: boolean } {
  const granted = (res: RpcResult) => Boolean(res && !res.error && res.data === true);
  const platformRole: PlatformRole = granted(superAdminResult) ? 'super_admin' : granted(appAdminResult) ? 'admin' : null;
  return {
    platformRole,
    isSuperAdmin: platformRole === 'super_admin',
    isAdmin: platformRole !== null
  };
}

// Resolves roles for the signed-in user from the database. Every failure resolves to null.
export async function resolveAuthorization(userId: string): Promise<AuthorizationContext> {
  if (!userId) return NO_AUTHORIZATION;
  try {
    // The RPCs answer for auth.uid(), so the session must belong to this user.
    const { data } = await supabase.auth.getSession();
    if (data?.session?.user?.id !== userId) return NO_AUTHORIZATION;
  } catch {
    return NO_AUTHORIZATION;
  }

  const callRpc = async (name: string): Promise<RpcResult> => {
    try {
      return await supabase.rpc(name);
    } catch (error) {
      return { data: null, error };
    }
  };
  const [superAdminResult, appAdminResult] = await Promise.all([callRpc('is_super_admin'), callRpc('is_app_admin')]);
  const { platformRole } = evaluateAdminFlags(superAdminResult, appAdminResult);

  let organizationId: string | null = null;
  let organizationRole: OrganizationRole = null;
  try {
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('organization_id')
      .eq('id', userId)
      .maybeSingle();
    if (!profileError && typeof profile?.organization_id === 'string' && profile.organization_id) {
      organizationId = profile.organization_id;
      const { data: membership, error: membershipError } = await supabase
        .from('organization_members')
        .select('role')
        .eq('organization_id', organizationId)
        .eq('user_id', userId)
        .maybeSingle();
      if (!membershipError) organizationRole = normalizeOrganizationRole(membership?.role);
    }
  } catch {}

  return { platformRole, organizationRole, organizationId };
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
    .select('*')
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
        .select('*')
        .maybeSingle();
      if (updateErr && needsLegalSync && String(updateErr.message || '').includes('legal_accepted_at')) {
        delete updatePayload.legal_accepted_at;
        const retryRes = await supabase
          .from('profiles')
          .update(updatePayload)
          .eq('id', user.id)
          .select('*')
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

  const initialRole = String(meta.role || 'Owner').trim() || 'Owner';
  const initialTier = String(
    meta.subscription_tier || (isSuperAdminRole(initialRole) ? 'Enterprise Tier' : 'Free Tier')
  ).trim();
  const profileRow: Record<string, any> = {
    id: user.id,
    email: user.email || '',
    full_name: fullName,
    property_role: propertyRole,
    role: initialRole,
    subscription_tier: initialTier,
    ...(meta.organization_id ? { organization_id: meta.organization_id } : {}),
    ...(legalAcceptedAt ? { legal_accepted_at: legalAcceptedAt } : {})
  };
  let { data, error } = await supabase
    .from('profiles')
    .upsert(profileRow, { onConflict: 'id', ignoreDuplicates: true })
    .select('*')
    .maybeSingle();
  if (error && profileRow.legal_accepted_at && String(error.message || '').includes('legal_accepted_at')) {
    delete profileRow.legal_accepted_at;
    const retryRes = await supabase
      .from('profiles')
      .upsert(profileRow, { onConflict: 'id', ignoreDuplicates: true })
      .select('*')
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
    .select('*')
    .order('email', { ascending: true })
    .limit(500);
  if (error) {
    const fallback = await supabase.from('profiles').select('*').limit(500);
    if (!fallback.error) {
      return (fallback.data as SupabaseProfileRow[]) || [];
    }
    throw new Error(error.message || 'Unable to load public.profiles directory.');
  }
  return (data as SupabaseProfileRow[]) || [];
}

export async function updateProfileRoleAndTier(
  userId: string,
  updates: { role?: string; subscription_tier?: string }
): Promise<SupabaseProfileRow> {
  if (!userId) throw new Error('User ID is required.');
  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString()
  };
  if (updates.role !== undefined) {
    const cleanRole = normalizeAppRole(updates.role);
    if (!cleanRole) throw new Error('Unrecognized role.');
    patch.role = cleanRole;
  }
  if (updates.subscription_tier !== undefined) {
    const cleanTier = String(updates.subscription_tier || '').trim() || 'Free Tier';
    patch.subscription_tier = cleanTier;
  }

  const { data, error } = await supabase
    .from('profiles')
    .update(patch)
    .eq('id', userId)
    .select('*')
    .maybeSingle();

  if (error) {
    throw new Error(error.message || 'Failed to update profile role or subscription tier.');
  }
  if (!data) {
    throw new Error('Profile record not found or update blocked by Row Level Security.');
  }
  return data as SupabaseProfileRow;
}

export async function supabaseSignInWithPassword(email: string, password: string) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password
  });
  if (error) throw new Error(error.message);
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

  const { data, error } = await supabase.auth.signUp({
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
  });
  if (error) throw new Error(error.message);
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
