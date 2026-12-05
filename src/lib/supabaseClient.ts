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

export type NormalizedAppRole =
  | 'super_admin'
  | 'admin'
  | 'main_admin'
  | 'owner'
  | 'manager'
  | 'member'
  | 'viewer';

export function normalizeAppRole(role: unknown): NormalizedAppRole {
  const normalized = String(role || '').trim().toLowerCase();
  if (normalized === 'super_admin') return 'super_admin';
  if (normalized === 'admin') return 'admin';
  if (normalized === 'main_admin' || normalized === 'main admin') return 'main_admin';
  if (normalized === 'owner') return 'owner';
  if (normalized === 'manager') return 'manager';
  if (normalized === 'member') return 'member';
  if (normalized === 'viewer') return 'viewer';
  return 'owner';
}

export function isAdminRole(role: unknown): boolean {
  const normalized = String(role || '').trim().toLowerCase();
  return normalized === 'super_admin' || normalized === 'admin' || normalized === 'main_admin' || normalized === 'main admin';
}

export function isSuperAdminRole(role: unknown): boolean {
  return String(role || '').trim().toLowerCase() === 'super_admin';
}

export function evaluateAdminFlags(
  profile?: Partial<SupabaseProfileRow> | null,
  user?: { user_metadata?: Record<string, any> | null } | null
): { isSuperAdmin: boolean; isAdmin: boolean; effectiveRole: NormalizedAppRole } {
  const profileRole = String(profile?.role || '').trim().toLowerCase();
  const metaRole = String(user?.user_metadata?.role || '').trim().toLowerCase();
  const hasAdmin = isAdminRole(profileRole) || isAdminRole(metaRole);

  let effectiveRole: NormalizedAppRole;
  if (profileRole === 'super_admin' || metaRole === 'super_admin') {
    effectiveRole = 'super_admin';
  } else if (profileRole === 'admin' || metaRole === 'admin') {
    effectiveRole = 'admin';
  } else if (profileRole === 'main_admin' || profileRole === 'main admin' || metaRole === 'main_admin' || metaRole === 'main admin') {
    effectiveRole = 'main_admin';
  } else {
    effectiveRole = normalizeAppRole(profile?.role || user?.user_metadata?.role || 'owner');
  }

  return {
    isSuperAdmin: effectiveRole === 'super_admin',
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

/**
 * Complete idempotent Supabase PostgreSQL schema + Strict Multi-Tenant RLS + Public Restock Checklist RPCs.
 * Zero hardcoded emails — super_admin privileges strictly depend on profiles.role = 'super_admin'.
 */
export const SUPABASE_SETUP_SQL = `-- ============================================================================
-- FORECASTER PRO — MASTER ADMIN SUPABASE POSTGRESQL SCHEMA, RLS & TRIGGERS
-- Copy & run this entire script inside your Supabase Dashboard -> SQL Editor.
-- Idempotent: safe to re-run without destroying existing data.
-- ============================================================================

create extension if not exists pgcrypto;

-- 0. SHARED UPDATED_AT TRIGGER HELPER
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. ORGANIZATIONS & PROFILES
create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Personal Workspace',
  owner_id uuid references auth.users(id) on delete set null,
  plan_tier text not null default 'Free Tier',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  role text not null default 'owner' check (lower(role) in ('super_admin', 'admin', 'main_admin', 'owner', 'manager', 'member', 'viewer')),
  subscription_tier text not null default 'Free Tier',
  organization_id uuid not null default gen_random_uuid(),
  property_role text not null default 'tenant' check (property_role in ('landlord', 'tenant', 'both')),
  avatar_url text,
  legal_accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles add column if not exists legal_accepted_at timestamptz;
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (lower(role) in ('super_admin', 'admin', 'main_admin', 'owner', 'manager', 'member', 'viewer'));

-- 2. FINANCIAL LEDGER & PAYMENT ACCOUNTS (PCI-DSS Compatible Metadata Only)
create table if not exists public.payment_accounts (
  id text primary key,
  organization_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  type text not null default 'general',
  label text not null,
  nickname text,
  bank text,
  account_subtype text,
  last4 text check (last4 is null or last4 ~ '^[0-9]{4}$'),
  card_network text,
  pci_mode text default 'masked_last4',
  initial_balance numeric not null default 0,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.payment_accounts add column if not exists last4 text;
alter table public.payment_accounts add column if not exists card_network text;
alter table public.payment_accounts add column if not exists pci_mode text default 'masked_last4';

create table if not exists public.accounts (
  id text primary key,
  organization_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  type text not null default 'general',
  label text not null,
  nickname text,
  bank text,
  account_subtype text,
  last4 text check (last4 is null or last4 ~ '^[0-9]{4}$'),
  card_network text,
  pci_mode text default 'masked_last4',
  initial_balance numeric not null default 0,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.accounts add column if not exists last4 text;
alter table public.accounts add column if not exists card_network text;
alter table public.accounts add column if not exists pci_mode text default 'masked_last4';

create table if not exists public.transactions (
  id text primary key,
  organization_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  date text not null,
  category text not null,
  subcategory text,
  description text,
  type text not null,
  amount numeric not null default 0,
  account_id text,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.transfers (
  id text primary key,
  organization_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  date text,
  from_account_id text,
  to_account_id text,
  amount numeric not null default 0,
  fee numeric not null default 0,
  method text,
  notes text,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.budgets (
  id text primary key,
  organization_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  limits jsonb not null default '{}'::jsonb,
  allocations_mode text,
  allocations_month text,
  custom_categories jsonb not null default '[]'::jsonb,
  custom_subcategories jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. UNIFIED INVENTORY ITEMS (HOUSEHOLD, PHARMACY, SPARE PARTS) + LEGACY COMPATIBILITY TABLES
create table if not exists public.inventory_items (
  id text primary key,
  organization_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  item_type text not null default 'inventory' check (item_type in ('inventory', 'pharmacy', 'spare_part')),
  name text not null,
  category text,
  target_vehicle_or_unit text,
  quantity numeric not null default 0,
  unit text,
  price numeric not null default 0,
  threshold numeric not null default 0,
  lifespan numeric,
  exp_date text,
  is_hidden boolean not null default false,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.stock_items (
  id text primary key,
  organization_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  item_type text not null default 'inventory' check (item_type in ('inventory', 'pharmacy', 'spare_part')),
  name text not null,
  category text,
  target_vehicle_or_unit text,
  quantity numeric not null default 0,
  unit text,
  price numeric not null default 0,
  threshold numeric not null default 0,
  lifespan numeric,
  exp_date text,
  is_hidden boolean not null default false,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.inventory_stock (
  id text primary key,
  organization_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  name text not null,
  category text,
  quantity numeric not null default 0,
  unit text,
  price numeric not null default 0,
  threshold numeric not null default 0,
  is_hidden boolean not null default false,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.pharmacy_meds (
  id text primary key,
  organization_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  name text not null,
  category text,
  quantity numeric not null default 0,
  unit text,
  price numeric not null default 0,
  threshold numeric not null default 0,
  exp_date text,
  is_hidden boolean not null default false,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.spare_parts (
  id text primary key,
  organization_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  name text not null,
  target_vehicle_or_unit text,
  quantity numeric not null default 0,
  unit text,
  price numeric not null default 0,
  threshold numeric not null default 0,
  lifespan numeric,
  is_hidden boolean not null default false,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.hidden_items (
  id text primary key,
  organization_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  item_type text,
  name text,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 4. FLEET MANAGEMENT
create table if not exists public.vehicles (
  id text primary key,
  organization_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  make text,
  model text,
  year integer,
  plate text,
  odometer numeric,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.vehicles add column if not exists created_at timestamptz not null default now();

create table if not exists public.vehicle_fuel (
  id text primary key,
  organization_id uuid not null,
  vehicle_id text,
  date_time text,
  odometer numeric,
  liters numeric,
  cost numeric,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.vehicle_maintenance (
  id text primary key,
  organization_id uuid not null,
  vehicle_id text,
  date text,
  odometer numeric,
  total_cost numeric,
  description text,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 5. PROPERTY & RENTAL SUITE
create table if not exists public.rental_properties (
  id text primary key,
  organization_id uuid not null,
  code text,
  name text,
  unit_type text,
  monthly_rent numeric,
  status text,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.rental_contracts (
  id text primary key,
  organization_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  property_id text,
  tenant_id text,
  start_date text,
  end_date text,
  rent_amount numeric,
  status text,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.rental_contracts add column if not exists user_id uuid references auth.users(id) on delete set null;
alter table public.rental_contracts add column if not exists created_at timestamptz not null default now();

create table if not exists public.rental_tenants (
  id text primary key,
  organization_id uuid not null,
  full_name text,
  national_id text,
  phone text,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.rental_receipts (
  id text primary key,
  organization_id uuid not null,
  contract_id text,
  property_id text,
  receipt_number text,
  amount numeric,
  status text,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.deposit_deductions (
  id text primary key,
  organization_id uuid not null,
  contract_id text,
  amount numeric,
  reason text,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 6. GOVERNANCE, FEEDBACK & INTERACTIVE WHATSAPP CHECKLISTS
create table if not exists public.audit_logs (
  id text primary key,
  organization_id uuid,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_email text,
  action text not null,
  category text,
  details text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.tester_feedback (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid,
  user_id uuid references auth.users(id) on delete set null,
  user_email text,
  feedback_type text not null default 'bug' check (feedback_type in ('bug', 'feature', 'ux', 'other')),
  title text not null,
  description text not null,
  page_context text,
  status text not null default 'open' check (status in ('open', 'in_review', 'resolved', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.tester_feedback add column if not exists updated_at timestamptz not null default now();

create table if not exists public.whatsapp_checklists (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  created_by uuid references auth.users(id) on delete set null,
  share_token text unique not null,
  items jsonb not null default '[]'::jsonb,
  status text not null default 'open' check (status in ('open', 'pending_approval', 'approved', 'rejected', 'expired')),
  shopper_note text,
  expires_at timestamptz not null default (now() + interval '7 days'),
  submitted_at timestamptz,
  approved_at timestamptz,
  approved_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.restock_checklist (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  created_by uuid references auth.users(id) on delete set null,
  share_token text unique not null,
  items jsonb not null default '[]'::jsonb,
  status text not null default 'open' check (status in ('open', 'pending_approval', 'approved', 'rejected', 'expired')),
  shopper_note text,
  expires_at timestamptz not null default (now() + interval '7 days'),
  submitted_at timestamptz,
  approved_at timestamptz,
  approved_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 7. PERFORMANCE & MULTI-TENANT INDEXES
create index if not exists idx_orgs_owner on public.organizations(owner_id);
create index if not exists idx_profiles_org on public.profiles(organization_id);
create index if not exists idx_pay_acc_org on public.payment_accounts(organization_id);
create index if not exists idx_pay_acc_user on public.payment_accounts(user_id);
create index if not exists idx_acc_org on public.accounts(organization_id);
create index if not exists idx_tx_org on public.transactions(organization_id);
create index if not exists idx_tx_user_created on public.transactions(user_id, created_at desc);
create index if not exists idx_inv_items_org_type on public.inventory_items(organization_id, item_type);
create index if not exists idx_stock_items_org_type on public.stock_items(organization_id, item_type);
create index if not exists idx_rental_contracts_org on public.rental_contracts(organization_id);
create index if not exists idx_vehicles_org on public.vehicles(organization_id);
create index if not exists idx_wa_checklist_token on public.whatsapp_checklists(share_token);
create index if not exists idx_wa_checklist_org_status on public.whatsapp_checklists(organization_id, status);
create index if not exists idx_checklist_token on public.restock_checklist(share_token);
create index if not exists idx_checklist_org_status on public.restock_checklist(organization_id, status);
create index if not exists idx_feedback_created on public.tester_feedback(created_at desc);

-- 8. SECURITY DEFINER HELPERS (NO HARDCODED PERSONAL EMAILS)
create or replace function public.current_user_org_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select organization_id from public.profiles where id = auth.uid() limit 1;
$$;

create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid() limit 1;
$$;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and lower(role) in ('super_admin', 'admin', 'main_admin')
  );
$$;

-- Auto-create organization & profile for newly registered Supabase users
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  requested_org uuid;
  resolved_org uuid;
  requested_prop_role text;
  requested_legal_ts timestamptz;
  resolved_name text;
begin
  begin
    requested_org := nullif(new.raw_user_meta_data->>'organization_id', '')::uuid;
  exception when others then
    requested_org := null;
  end;
  resolved_org := coalesce(requested_org, gen_random_uuid());

  begin
    requested_legal_ts := nullif(new.raw_user_meta_data->>'legal_accepted_at', '')::timestamptz;
  exception when others then
    requested_legal_ts := null;
  end;

  requested_prop_role := coalesce(new.raw_user_meta_data->>'property_role', 'tenant');
  if requested_prop_role not in ('landlord', 'tenant', 'both') then
    requested_prop_role := 'tenant';
  end if;

  resolved_name := coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), split_part(coalesce(new.email, 'User'), '@', 1));

  insert into public.organizations (id, name, owner_id, plan_tier)
  values (resolved_org, resolved_name || ' Workspace', new.id, 'Free Tier')
  on conflict (id) do nothing;

  insert into public.profiles (id, email, full_name, role, subscription_tier, organization_id, property_role, legal_accepted_at)
  values (
    new.id,
    new.email,
    resolved_name,
    'owner',
    'Free Tier',
    resolved_org,
    requested_prop_role,
    requested_legal_ts
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(nullif(excluded.full_name, ''), public.profiles.full_name),
        legal_accepted_at = coalesce(public.profiles.legal_accepted_at, excluded.legal_accepted_at),
        updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- Attach updated_at triggers idempotently across tables
do $$
declare
  tbl text;
  ts_tables text[] := array[
    'organizations', 'profiles', 'payment_accounts', 'accounts', 'transactions', 'transfers', 'budgets',
    'inventory_items', 'stock_items', 'inventory_stock', 'pharmacy_meds', 'spare_parts', 'hidden_items',
    'vehicles', 'vehicle_fuel', 'vehicle_maintenance',
    'rental_properties', 'rental_contracts', 'rental_tenants', 'rental_receipts', 'deposit_deductions',
    'tester_feedback', 'whatsapp_checklists', 'restock_checklist'
  ];
begin
  foreach tbl in array ts_tables loop
    execute format('drop trigger if exists trg_%1$s_updated_at on public.%1$s;', tbl);
    execute format(
      'create trigger trg_%1$s_updated_at before update on public.%1$s for each row execute procedure public.set_updated_at();',
      tbl
    );
  end loop;
end $$;

-- 9. ENABLE ROW LEVEL SECURITY ON EVERY TABLE
alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
alter table public.payment_accounts enable row level security;
alter table public.accounts enable row level security;
alter table public.transactions enable row level security;
alter table public.transfers enable row level security;
alter table public.budgets enable row level security;
alter table public.inventory_items enable row level security;
alter table public.stock_items enable row level security;
alter table public.inventory_stock enable row level security;
alter table public.pharmacy_meds enable row level security;
alter table public.spare_parts enable row level security;
alter table public.hidden_items enable row level security;
alter table public.vehicles enable row level security;
alter table public.vehicle_fuel enable row level security;
alter table public.vehicle_maintenance enable row level security;
alter table public.rental_properties enable row level security;
alter table public.rental_contracts enable row level security;
alter table public.rental_tenants enable row level security;
alter table public.rental_receipts enable row level security;
alter table public.deposit_deductions enable row level security;
alter table public.audit_logs enable row level security;
alter table public.tester_feedback enable row level security;
alter table public.whatsapp_checklists enable row level security;
alter table public.restock_checklist enable row level security;

-- Organizations Policies
drop policy if exists "organizations_select" on public.organizations;
create policy "organizations_select" on public.organizations
  for select using (
    owner_id = auth.uid()
    or id = public.current_user_org_id()
    or public.is_super_admin()
  );

drop policy if exists "organizations_insert" on public.organizations;
create policy "organizations_insert" on public.organizations
  for insert with check (auth.uid() is not null);

drop policy if exists "organizations_update" on public.organizations;
create policy "organizations_update" on public.organizations
  for update using (
    owner_id = auth.uid()
    or (id = public.current_user_org_id() and lower(public.current_user_role()) in ('super_admin', 'admin', 'main_admin', 'owner'))
    or public.is_super_admin()
  );

-- Profiles Policies
drop policy if exists "profiles_select_org" on public.profiles;
create policy "profiles_select_org" on public.profiles
  for select using (
    id = auth.uid()
    or organization_id = public.current_user_org_id()
    or public.is_super_admin()
  );

drop policy if exists "profiles_insert_self" on public.profiles;
create policy "profiles_insert_self" on public.profiles
  for insert with check (id = auth.uid() and lower(role) = 'owner');

drop policy if exists "profiles_update_self_or_admin" on public.profiles;
create policy "profiles_update_self_or_admin" on public.profiles
  for update using (id = auth.uid() or public.is_super_admin())
  with check (
    public.is_super_admin()
    or (id = auth.uid() and role = (select p.role from public.profiles p where p.id = auth.uid()))
  );

-- Organization-Isolated Tenant Policies Helper Loop
do $$
declare
  tbl text;
  all_org_tables text[] := array[
    'payment_accounts', 'accounts', 'transactions', 'transfers', 'budgets',
    'inventory_items', 'stock_items', 'inventory_stock', 'pharmacy_meds', 'spare_parts', 'hidden_items',
    'vehicles', 'vehicle_fuel', 'vehicle_maintenance',
    'rental_properties', 'rental_contracts', 'rental_tenants', 'rental_receipts', 'deposit_deductions'
  ];
begin
  foreach tbl in array all_org_tables loop
    execute format('drop policy if exists "%1$s_org_select" on public.%1$s;', tbl);
    execute format('drop policy if exists "%1$s_org_insert" on public.%1$s;', tbl);
    execute format('drop policy if exists "%1$s_org_update" on public.%1$s;', tbl);
    execute format('drop policy if exists "%1$s_org_delete" on public.%1$s;', tbl);

    execute format(
      'create policy "%1$s_org_select" on public.%1$s for select using (organization_id = public.current_user_org_id() or public.is_super_admin());',
      tbl
    );
    execute format(
      'create policy "%1$s_org_insert" on public.%1$s for insert with check ((organization_id = public.current_user_org_id() and lower(public.current_user_role()) in (''super_admin'',''admin'',''main_admin'',''owner'',''manager'',''member'')) or public.is_super_admin());',
      tbl
    );
    execute format(
      'create policy "%1$s_org_update" on public.%1$s for update using ((organization_id = public.current_user_org_id() and lower(public.current_user_role()) in (''super_admin'',''admin'',''main_admin'',''owner'',''manager'')) or public.is_super_admin()) with check ((organization_id = public.current_user_org_id() and lower(public.current_user_role()) in (''super_admin'',''admin'',''main_admin'',''owner'',''manager'')) or public.is_super_admin());',
      tbl
    );
    execute format(
      'create policy "%1$s_org_delete" on public.%1$s for delete using ((organization_id = public.current_user_org_id() and lower(public.current_user_role()) in (''super_admin'',''admin'',''main_admin'',''owner'',''manager'')) or public.is_super_admin());',
      tbl
    );
  end loop;
end $$;

-- Audit Logs Policies
drop policy if exists "audit_logs_select" on public.audit_logs;
create policy "audit_logs_select" on public.audit_logs
  for select using (
    (organization_id = public.current_user_org_id() and lower(public.current_user_role()) in ('super_admin', 'admin', 'main_admin', 'owner', 'manager'))
    or public.is_super_admin()
  );

drop policy if exists "audit_logs_insert" on public.audit_logs;
create policy "audit_logs_insert" on public.audit_logs
  for insert with check (
    organization_id = public.current_user_org_id()
    or public.is_super_admin()
  );

-- Tester Feedback Policies
drop policy if exists "tester_feedback_select" on public.tester_feedback;
create policy "tester_feedback_select" on public.tester_feedback
  for select using (user_id = auth.uid() or public.is_super_admin());

drop policy if exists "tester_feedback_insert" on public.tester_feedback;
create policy "tester_feedback_insert" on public.tester_feedback
  for insert with check (auth.uid() is not null and (user_id is null or user_id = auth.uid()));

drop policy if exists "tester_feedback_update" on public.tester_feedback;
create policy "tester_feedback_update" on public.tester_feedback
  for update using (public.is_super_admin());

-- WhatsApp Checklists & Restock Checklist Policies (Public Shoppers use SECURITY DEFINER RPCs)
drop policy if exists "whatsapp_checklists_select" on public.whatsapp_checklists;
create policy "whatsapp_checklists_select" on public.whatsapp_checklists
  for select using (organization_id = public.current_user_org_id() or public.is_super_admin());

drop policy if exists "whatsapp_checklists_insert" on public.whatsapp_checklists;
create policy "whatsapp_checklists_insert" on public.whatsapp_checklists
  for insert with check (
    (organization_id = public.current_user_org_id() and lower(public.current_user_role()) in ('super_admin', 'admin', 'main_admin', 'owner', 'manager', 'member'))
    or public.is_super_admin()
  );

drop policy if exists "whatsapp_checklists_update" on public.whatsapp_checklists;
create policy "whatsapp_checklists_update" on public.whatsapp_checklists
  for update using (
    (organization_id = public.current_user_org_id() and lower(public.current_user_role()) in ('super_admin', 'admin', 'main_admin', 'owner', 'manager'))
    or public.is_super_admin()
  );

drop policy if exists "whatsapp_checklists_delete" on public.whatsapp_checklists;
create policy "whatsapp_checklists_delete" on public.whatsapp_checklists
  for delete using (
    (organization_id = public.current_user_org_id() and lower(public.current_user_role()) in ('super_admin', 'admin', 'main_admin', 'owner', 'manager'))
    or public.is_super_admin()
  );

drop policy if exists "restock_checklist_select" on public.restock_checklist;
create policy "restock_checklist_select" on public.restock_checklist
  for select using (
    organization_id = public.current_user_org_id()
    or public.is_super_admin()
  );

drop policy if exists "restock_checklist_insert" on public.restock_checklist;
create policy "restock_checklist_insert" on public.restock_checklist
  for insert with check (
    (organization_id = public.current_user_org_id() and lower(public.current_user_role()) in ('super_admin', 'admin', 'main_admin', 'owner', 'manager', 'member'))
    or public.is_super_admin()
  );

drop policy if exists "restock_checklist_update" on public.restock_checklist;
create policy "restock_checklist_update" on public.restock_checklist
  for update using (
    (organization_id = public.current_user_org_id() and lower(public.current_user_role()) in ('super_admin', 'admin', 'main_admin', 'owner', 'manager'))
    or public.is_super_admin()
  );

drop policy if exists "restock_checklist_delete" on public.restock_checklist;
create policy "restock_checklist_delete" on public.restock_checklist
  for delete using (
    (organization_id = public.current_user_org_id() and lower(public.current_user_role()) in ('super_admin', 'admin', 'main_admin', 'owner', 'manager'))
    or public.is_super_admin()
  );

-- 10. PUBLIC MOBILE WHATSAPP RESTOCK CHECKLIST RPCs (NO LOGIN REQUIRED)
create or replace function public.get_restock_checklist_by_token(p_token text)
returns table (
  id uuid,
  share_token text,
  items jsonb,
  status text,
  shopper_note text,
  expires_at timestamptz,
  submitted_at timestamptz,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  select
    rc.id,
    rc.share_token,
    rc.items,
    rc.status,
    rc.shopper_note,
    rc.expires_at,
    rc.submitted_at,
    rc.created_at
  from public.restock_checklist rc
  where rc.share_token = p_token
    and rc.expires_at > now()
  limit 1;
end;
$$;

create or replace function public.submit_restock_checkoff(
  p_token text,
  p_items jsonb,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.restock_checklist%rowtype;
begin
  if p_token is null or length(trim(p_token)) < 8 then
    raise exception 'Invalid checklist token.';
  end if;

  if jsonb_typeof(p_items) <> 'array' then
    raise exception 'Items payload must be a JSON array.';
  end if;

  select * into v_row
  from public.restock_checklist
  where share_token = trim(p_token)
  limit 1;

  if not found then
    raise exception 'Restock checklist not found.';
  end if;

  if v_row.expires_at <= now() then
    raise exception 'This restock checklist link has expired.';
  end if;

  if v_row.status = 'approved' then
    raise exception 'This checklist has already been approved by the workspace owner.';
  end if;

  update public.restock_checklist
  set
    items = p_items,
    shopper_note = coalesce(nullif(trim(p_note), ''), shopper_note),
    status = 'pending_approval',
    submitted_at = now(),
    updated_at = now()
  where id = v_row.id
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'id', v_row.id,
    'status', v_row.status,
    'submitted_at', v_row.submitted_at
  );
end;
$$;

grant execute on function public.get_restock_checklist_by_token(text) to anon, authenticated;
grant execute on function public.submit_restock_checkoff(text, jsonb, text) to anon, authenticated;
`;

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
