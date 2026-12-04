/**
 * ============================================================================
 * FORECASTER PRO - SUPABASE AUTH, POSTGRES SYNC, WHATSAPP CHECKLIST & FEEDBACK
 * Browser-safe publishable key integration + Public Mobile Checklist Gate
 * ============================================================================
 */
(function () {
  'use strict';

  const SUPABASE_URL = 'https://uswuncpkqbxohvevrhyn.supabase.co';
  const SUPABASE_ANON_KEY = 'sb_publishable_qbq3QgRsGK1kIf3VdxTQ6Q_0eVMzlSn';
  const LOCAL_CHECKLISTS_KEY = 'forecaster_restock_checklists_v1';
  const LOCAL_FEEDBACK_KEY = 'forecaster_tester_feedback_v1';

  const FORECASTER_SUPABASE_SQL = `-- ============================================================================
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

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function disableOfflineMode() {
    if (typeof window === 'undefined') return;
    window.isOfflineMode = false;
    window.__forecasterSupabaseConnected = true;
    try {
      localStorage.removeItem('forecaster_offline_mode');
      localStorage.removeItem('pro_offline_mode');
    } catch (_) {}
    if (typeof document !== 'undefined') {
      const banner = document.getElementById('pwa-offline-indicator');
      if (banner) banner.classList.add('hidden');
    }
    if (window.ForecasterCloudSync) {
      window.ForecasterCloudSync._lastSyncError = null;
      if (typeof window.ForecasterCloudSync.updateUI === 'function') {
        window.ForecasterCloudSync.updateUI(false);
      }
    }
    if (typeof window.updateHeaderSyncStatusPill === 'function') {
      window.updateHeaderSyncStatusPill();
    }
  }

  let client = null;
  let authListenerBound = false;
  let authSubscription = null;

  function createClientSafe() {
    try {
      if (typeof window !== 'undefined' && window.supabase && typeof window.supabase.createClient === 'function') {
        const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true
          }
        });
        if (sb && !authListenerBound && sb.auth && typeof sb.auth.onAuthStateChange === 'function') {
          authListenerBound = true;
          authSubscription?.unsubscribe?.();
          const { data } =
            sb.auth.onAuthStateChange((event, session) => {
              if (session && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED')) {
                disableOfflineMode();
              } else if (event === 'SIGNED_OUT' && typeof window !== 'undefined') {
                window.__forecasterSupabaseConnected = false;
              }
            }) || {};
          authSubscription = data?.subscription || null;
        }
        return sb;
      }
    } catch (err) {
      console.warn('[ForecasterSupabase] Client initialization fallback:', err?.message || err);
    }
    return null;
  }

  function getClient() {
    if (!client) {
      client = createClientSafe();
      if (client && typeof window !== 'undefined' && window.ForecasterSupabase) {
        window.ForecasterSupabase.client = client;
      }
    }
    return client;
  }

  client = createClientSafe();

  function isAdminRole(sbRole) {
    const low = String(sbRole || '').trim().toLowerCase();
    return low === 'super_admin' || low === 'admin' || low === 'main_admin' || low === 'main admin';
  }

  function isSuperAdminRole(sbRole) {
    return String(sbRole || '').trim().toLowerCase() === 'super_admin';
  }

  function evaluateAdminFlags(profile, sbUser) {
    const profileRole = String(profile?.role || '').trim().toLowerCase();
    const metaRole = String(sbUser?.user_metadata?.role || '').trim().toLowerCase();
    const elevated = isAdminRole(profileRole) || isAdminRole(metaRole);

    let effectiveRole;
    if (profileRole === 'super_admin' || metaRole === 'super_admin') {
      effectiveRole = 'super_admin';
    } else if (profileRole === 'admin' || metaRole === 'admin') {
      effectiveRole = 'admin';
    } else if (profileRole === 'main_admin' || profileRole === 'main admin' || metaRole === 'main_admin' || metaRole === 'main admin') {
      effectiveRole = 'main_admin';
    } else {
      effectiveRole = normalizeRoleFromSupabase(profile?.role || sbUser?.user_metadata?.role || 'owner');
    }

    const strictSuperAdmin = effectiveRole === 'super_admin';
    return {
      isSuperAdmin: strictSuperAdmin,
      isAdmin: elevated,
      effectiveRole
    };
  }

  function resolveTierFromProfile(sbRole, rawTier) {
    const low = String(sbRole || '').trim().toLowerCase();
    if (low === 'super_admin' || low === 'main_admin' || low === 'main admin') return 'Enterprise Tier';
    const t = String(rawTier || '').trim();
    return t || 'Free Tier';
  }

  function normalizeRoleFromSupabase(sbRole) {
    const low = String(sbRole || '').trim().toLowerCase();
    if (low === 'super_admin') return 'super_admin';
    if (low === 'admin') return 'admin';
    if (low === 'main_admin' || low === 'main admin') return 'main_admin';
    if (low === 'owner') return 'owner';
    if (low === 'manager') return 'manager';
    if (low === 'member') return 'member';
    if (low === 'viewer') return 'viewer';
    return 'owner';
  }

  function toSupabaseRole(appRole) {
    const low = String(appRole || '').trim().toLowerCase();
    if (low === 'super_admin') return 'super_admin';
    if (low === 'admin') return 'admin';
    if (low === 'main_admin' || low === 'main admin') return 'main_admin';
    if (low === 'owner') return 'owner';
    if (low === 'manager') return 'manager';
    if (low === 'member') return 'member';
    if (low === 'viewer') return 'viewer';
    return 'owner';
  }

  function generateUuidV4() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function generateShareToken() {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(12);
      crypto.getRandomValues(bytes);
      return 'chk_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    }
    return 'chk_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  function readLocalChecklists() {
    try {
      const parsed = JSON.parse(localStorage.getItem(LOCAL_CHECKLISTS_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function writeLocalChecklists(list) {
    try {
      localStorage.setItem(LOCAL_CHECKLISTS_KEY, JSON.stringify(Array.isArray(list) ? list : []));
    } catch (_) {}
  }

  function readLocalFeedback() {
    try {
      const parsed = JSON.parse(localStorage.getItem(LOCAL_FEEDBACK_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function writeLocalFeedback(list) {
    try {
      localStorage.setItem(LOCAL_FEEDBACK_KEY, JSON.stringify(Array.isArray(list) ? list : []));
    } catch (_) {}
  }

  let _cachedProfile = null;

  function mapProfileToUser(sbUser, profile) {
    if (!sbUser) return null;
    const meta = sbUser.user_metadata || {};
    const { isSuperAdmin, isAdmin, effectiveRole } = evaluateAdminFlags(profile, sbUser);
    const isMainAdmin = isSuperAdmin || isAdmin;
    const role = effectiveRole;
    const rawRole = String(effectiveRole || profile?.role || meta.role || 'owner').trim();
    const resolvedTier = resolveTierFromProfile(rawRole, profile?.subscription_tier || meta.subscription_tier);
    const orgId = profile?.organization_id || meta.organization_id || sbUser.id;
    return {
      id: sbUser.id,
      name: profile?.full_name || meta.full_name || sbUser.email?.split('@')[0] || 'User',
      email: profile?.email || sbUser.email || '',
      role,
      supabaseRole: rawRole,
      subscription_tier: resolvedTier,
      tier: resolvedTier,
      isPrimary: role === 'owner' || isMainAdmin,
      isMainAdmin,
      isSuperAdmin,
      isAdmin,
      user_metadata: meta,
      isDemo: false,
      organizationId: orgId,
      vaultId: `org_${String(orgId).toLowerCase()}`,
      propertyRole: profile?.property_role || meta.property_role || 'tenant',
      avatarUrl: profile?.avatar_url || '',
      legal_accepted_at: profile?.legal_accepted_at || meta.legal_accepted_at || null,
      authProvider: 'supabase'
    };
  }

  function syncSubscriptionFromUser(mappedUser) {
    if (typeof window !== 'undefined' && window.ForecasterSubscription && typeof window.ForecasterSubscription.syncFromUser === 'function') {
      window.ForecasterSubscription.syncFromUser(mappedUser);
    }
  }

  async function fetchUserProfileWithStatus(userId) {
    const sbClient = getClient();
    if (!sbClient || !userId) return { data: null, error: null };
    try {
      const { data, error } = await sbClient
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .maybeSingle();
      if (error) {
        console.warn('[ForecasterSupabase] fetchUserProfile warning:', error.message);
        return { data: null, error };
      }
      if (data) _cachedProfile = data;
      return { data: data || null, error: null };
    } catch (err) {
      return { data: null, error: err };
    }
  }

  async function fetchUserProfile(userId) {
    const res = await fetchUserProfileWithStatus(userId);
    return res.data;
  }

  async function ensureUserProfile(sbUser, extras = {}) {
    const sbClient = getClient();
    if (!sbClient || !sbUser || !sbUser.id) return null;
    try {
      const { data: existing, error: fetchErr } = await fetchUserProfileWithStatus(sbUser.id);
      if (fetchErr) {
        return null;
      }

      const meta = sbUser.user_metadata || {};
      const resolvedName = String(
        extras.fullName || existing?.full_name || meta.full_name || sbUser.email?.split('@')[0] || 'User'
      ).trim();
      const resolvedPropRole = extras.propertyRole || existing?.property_role || meta.property_role || 'tenant';
      const resolvedLegalAcceptedAt = extras.legalAcceptedAt || existing?.legal_accepted_at || meta.legal_accepted_at || null;

      if (existing) {
        _cachedProfile = existing;
        const needsLegalSync = Boolean(resolvedLegalAcceptedAt && !existing.legal_accepted_at);
        const needsSync =
          (sbUser.email && existing.email !== sbUser.email) ||
          (extras.fullName && existing.full_name !== resolvedName) ||
          (extras.propertyRole && existing.property_role !== resolvedPropRole) ||
          needsLegalSync;
        if (needsSync) {
          const updatePayload = {
            email: sbUser.email || existing.email || '',
            full_name: resolvedName,
            property_role: resolvedPropRole,
            updated_at: new Date().toISOString()
          };
          if (needsLegalSync) updatePayload.legal_accepted_at = resolvedLegalAcceptedAt;
          let { data: updated, error: updateErr } = await sbClient
            .from('profiles')
            .update(updatePayload)
            .eq('id', sbUser.id)
            .select('*')
            .maybeSingle();
          if (updateErr && needsLegalSync && String(updateErr.message || '').includes('legal_accepted_at')) {
            delete updatePayload.legal_accepted_at;
            const retryRes = await sbClient
              .from('profiles')
              .update(updatePayload)
              .eq('id', sbUser.id)
              .select('*')
              .maybeSingle();
            updated = retryRes.data;
          }
          if (updated) {
            _cachedProfile = updated;
            return updated;
          }
        }
        return existing;
      }

      const orgId = meta.organization_id || generateUuidV4();
      const initialRole = String(meta.role || 'Owner').trim() || 'Owner';
      const initialTier = String(
        meta.subscription_tier || (isSuperAdminRole(initialRole) ? 'Enterprise Tier' : 'Free Tier')
      ).trim();
      const row = {
        id: sbUser.id,
        email: sbUser.email || '',
        full_name: resolvedName,
        property_role: resolvedPropRole,
        role: initialRole,
        subscription_tier: initialTier,
        organization_id: orgId
      };
      if (resolvedLegalAcceptedAt) row.legal_accepted_at = resolvedLegalAcceptedAt;
      let { data: upserted, error: upsertErr } = await sbClient
        .from('profiles')
        .upsert(row, { onConflict: 'id', ignoreDuplicates: true })
        .select('*')
        .maybeSingle();
      if (upsertErr && row.legal_accepted_at && String(upsertErr.message || '').includes('legal_accepted_at')) {
        delete row.legal_accepted_at;
        const retryRes = await sbClient
          .from('profiles')
          .upsert(row, { onConflict: 'id', ignoreDuplicates: true })
          .select('*')
          .maybeSingle();
        upserted = retryRes.data;
        upsertErr = retryRes.error;
      }
      if (upsertErr) {
        return (await fetchUserProfile(sbUser.id)) || row;
      }
      _cachedProfile = upserted || (await fetchUserProfile(sbUser.id)) || row;
      return _cachedProfile;
    } catch (_) {
      return null;
    }
  }
  const ensureProfileForUser = ensureUserProfile;

  async function fetchAllProfiles() {
    const sbClient = getClient();
    if (!sbClient) throw new Error('Supabase client not initialized.');
    let { data, error } = await sbClient
      .from('profiles')
      .select('*')
      .order('email', { ascending: true })
      .limit(500);
    if (error) {
      const fallback = await sbClient.from('profiles').select('*').limit(500);
      if (!fallback.error) {
        return Array.isArray(fallback.data) ? fallback.data : [];
      }
      throw new Error(error.message || 'Unable to fetch profiles from Supabase.');
    }
    return Array.isArray(data) ? data : [];
  }

  async function updateProfileRoleAndTier(userId, updates = {}) {
    const sbClient = getClient();
    if (!sbClient) throw new Error('Supabase client not initialized.');
    if (!userId) throw new Error('Target user ID is required.');
    const patch = { updated_at: new Date().toISOString() };
    if (updates.role !== undefined) {
      patch.role = normalizeRoleFromSupabase(updates.role);
    }
    const rawTier = updates.subscription_tier !== undefined ? updates.subscription_tier : updates.tier;
    if (rawTier !== undefined) {
      patch.subscription_tier = String(rawTier || '').trim() || 'Free Tier';
    }
    const { data, error } = await sbClient
      .from('profiles')
      .update(patch)
      .eq('id', String(userId))
      .select('*')
      .maybeSingle();
    if (error) {
      throw new Error(error.message || 'Failed to update user role/subscription tier in Supabase.');
    }
    if (!data) {
      throw new Error('Profile record not found or blocked by Row Level Security.');
    }
    if (_cachedProfile && _cachedProfile.id === data.id) {
      _cachedProfile = data;
    }
    return data;
  }

  function canApproveRestock() {
    if (window.ForecasterAuth && typeof window.ForecasterAuth.getRole === 'function') {
      const r = String(window.ForecasterAuth.getRole() || '').toLowerCase();
      return ['owner', 'manager', 'main_admin', 'super_admin', 'admin'].includes(r);
    }
    return false;
  }

  function getActiveOrganizationId() {
    if (_cachedProfile && _cachedProfile.organization_id) return _cachedProfile.organization_id;
    try {
      const u = JSON.parse(localStorage.getItem('forecaster_auth_user') || 'null');
      if (u && u.organizationId) return u.organizationId;
      if (u && u.vaultId && u.vaultId.startsWith('org_')) return u.vaultId.slice(4);
      if (u && u.id) return u.id;
    } catch (_) {}
    return null;
  }

  async function safeUpsertTable(tableName, rows) {
    const sbClient = getClient();
    if (!sbClient || !Array.isArray(rows) || rows.length === 0) return { ok: true, count: 0 };
    try {
      const { error } = await sbClient.from(tableName).upsert(rows, { onConflict: 'id' });
      if (error) return { ok: false, error: error.message };
      return { ok: true, count: rows.length };
    } catch (err) {
      return { ok: false, error: err?.message || 'Upsert failed' };
    }
  }

  async function safeDeleteByOrg(tableName, orgId) {
    const sbClient = getClient();
    if (!sbClient || !orgId) return;
    try {
      await sbClient.from(tableName).delete().eq('organization_id', orgId);
    } catch (_) {}
  }

  function buildOrgRow(item, orgId, userId, mapper) {
    const id = String(item?.id || generateUuidV4());
    return {
      id,
      organization_id: orgId,
      ...(userId ? { user_id: userId } : {}),
      ...mapper(item, id),
      data: item || {},
      updated_at: new Date().toISOString()
    };
  }

  function resolveStockItemType(item, explicitKind) {
    if (explicitKind === 'pharmacy' || explicitKind === 'spare_part' || explicitKind === 'inventory') {
      return explicitKind;
    }
    if (
      item?.itemType === 'vehicle-spare-part' ||
      item?.itemType === 'residential-spare-part' ||
      item?.item_type === 'spare_part' ||
      item?.category === 'Spare Parts' ||
      String(item?.id || '').startsWith('part_')
    ) {
      return 'spare_part';
    }
    if (
      item?.item_type === 'pharmacy' ||
      item?.itemType === 'pharmacy' ||
      item?.category === 'Medical' ||
      item?.dosage ||
      Array.isArray(item?.schedules) ||
      String(item?.id || '').startsWith('med_') ||
      String(item?.id || '').startsWith('phm_')
    ) {
      return 'pharmacy';
    }
    return 'inventory';
  }

  function toStockItemRow(item, explicitKind, orgId, uid) {
    const id = String(item?.id || generateUuidV4());
    const itemType = resolveStockItemType(item, explicitKind);
    const qty = Number(item?.quantity ?? item?.currentStock ?? 0);
    const price = Number(item?.price ?? item?.unitPrice ?? 0);
    const threshold = Number(item?.threshold ?? item?.minStock ?? 0);
    const payload = { ...(item || {}), id, quantity: qty, price, threshold };
    if (itemType === 'pharmacy') payload.item_type = 'pharmacy';
    return {
      id,
      organization_id: orgId,
      ...(uid ? { user_id: uid } : {}),
      item_type: itemType,
      name: String(item?.name || 'Item'),
      category: item?.category || (itemType === 'pharmacy' ? 'Medical' : (itemType === 'spare_part' ? 'Spare Parts' : null)),
      target_vehicle_or_unit: item?.targetVehicleOrUnit || null,
      quantity: qty,
      unit: item?.unit || 'units',
      price,
      threshold,
      lifespan: item?.lifespan ? Number(item.lifespan) : null,
      exp_date: item?.expDate || null,
      is_hidden: Boolean(item?.isHidden),
      data: payload,
      updated_at: new Date().toISOString()
    };
  }

  function sanitizeAccountPayloadForDb(acc) {
    if (!acc || typeof acc !== 'object') return {};
    if (typeof window !== 'undefined' && typeof window.sanitizeAccountRecordPci === 'function') {
      try {
        const res = window.sanitizeAccountRecordPci(acc);
        if (res) return res;
      } catch (_) {}
    }
    const blocked = new Set([
      'cvv', 'cvc', 'cvv2', 'cid', 'cav2', 'securitycode', 'pin', 'pinblock',
      'track1', 'track2', 'trackdata', 'magneticstripe', 'emvdata', 'chipdata',
      'fullpan', 'cardnumber', 'pan', 'ibanfull', 'password', 'secret'
    ]);
    const redactPan = (v) => String(v || '').replace(/(?:\d[\s-]?){13,19}/g, (m) => {
      const d = m.replace(/[\s-]/g, '');
      return (d.length >= 13 && d.length <= 19) ? `•••• ${d.slice(-4)}` : m;
    });
    const out = {};
    Object.keys(acc).forEach((k) => {
      if (!blocked.has(k.toLowerCase().replace(/[^a-z0-9]/g, '')) && acc[k] !== undefined) {
        out[k] = acc[k];
      }
    });
    ['label', 'nickname', 'bank', 'provider', 'accountSubtype'].forEach((f) => {
      if (typeof out[f] === 'string') out[f] = redactPan(out[f]);
    });
    if (out.last4 !== undefined && out.last4 !== null) {
      const d = String(out.last4).replace(/\D/g, '');
      if (/^\d{4}$/.test(d)) out.last4 = d;
      else if (d.length > 4) out.last4 = d.slice(-4);
      else delete out.last4;
    }
    out.pciCompliant = true;
    out.pciStandard = 'PCI-DSS-v4.0';
    return out;
  }

  function toPaymentAccountRow(a, orgId, uid) {
    const safe = sanitizeAccountPayloadForDb(a);
    const id = String(safe.id || generateUuidV4());
    const nowIso = new Date().toISOString();
    // Use only baseline columns at top level so existing Supabase schemas never fail with PGRST204;
    // extended PCI fields (last4, network, mode, expiry, provider) are persisted cleanly inside `data`.
    return {
      id,
      organization_id: orgId,
      ...(uid ? { user_id: uid } : {}),
      type: String(safe.type || 'general'),
      label: String(safe.label || 'Account'),
      nickname: safe.nickname || null,
      bank: safe.bank || safe.provider || null,
      account_subtype: safe.accountSubtype || null,
      initial_balance: Number(safe.initialBalance || 0),
      data: { ...safe, id },
      updated_at: safe.updatedAt || nowIso
    };
  }

  function toTransactionRow(t, orgId, uid) {
    const id = String(t?.id || generateUuidV4());
    return {
      id,
      organization_id: orgId,
      ...(uid ? { user_id: uid } : {}),
      date: String(t?.date || ''),
      category: String(t?.category || 'Others'),
      subcategory: t?.subcategory || null,
      description: t?.description || '',
      type: String(t?.type || 'expense'),
      amount: Number(t?.amount || 0),
      account_id: t?.accountId || null,
      data: { ...(t || {}), id },
      updated_at: new Date().toISOString()
    };
  }

  function toVehicleRow(v, orgId, uid) {
    const id = String(v?.id || generateUuidV4());
    return {
      id,
      organization_id: orgId,
      ...(uid ? { user_id: uid } : {}),
      make: v?.make || null,
      model: v?.model || null,
      year: v?.year ? Number(v.year) : null,
      plate: v?.plate || null,
      odometer: Number(v?.odometer || 0),
      data: { ...(v || {}), id },
      updated_at: new Date().toISOString()
    };
  }

  function toRentalContractRow(c, orgId) {
    const id = String(c?.id || generateUuidV4());
    return {
      id,
      organization_id: orgId,
      property_id: c?.propertyId || c?.property || null,
      tenant_id: c?.tenantId || c?.tenantName || null,
      start_date: c?.startDate || null,
      end_date: c?.endDate || null,
      rent_amount: Number(c?.rentAmount || 0),
      status: c?.status || null,
      data: { ...(c || {}), id },
      updated_at: new Date().toISOString()
    };
  }

  async function getSupabaseContext() {
    const sbClient = getClient();
    if (!sbClient) return null;
    try {
      const { data, error } = await sbClient.auth.getSession();
      if (error || !data?.session?.user) return null;
      const user = data.session.user;
      let profile = _cachedProfile && _cachedProfile.id === user.id ? _cachedProfile : null;
      if (!profile) {
        profile = await ensureUserProfile(user);
      }
      const orgId = profile?.organization_id || getActiveOrganizationId() || user.id;
      return { sbClient, session: data.session, userId: user.id, orgId, profile };
    } catch (_) {
      return null;
    }
  }

  window.ForecasterSupabase = {
    URL: SUPABASE_URL,
    ANON_KEY: SUPABASE_ANON_KEY,
    client,
    FORECASTER_SUPABASE_SQL,
    normalizeRoleFromSupabase,
    toSupabaseRole,
    _pendingApprovals: [],
    _lastChecklistShareUrl: '',
    _lastChecklistWhatsAppUrl: '',

    isConfigured: function () {
      return Boolean(getClient());
    },

    getClient: function () {
      return getClient();
    },

    isConnected: function () {
      return Boolean(typeof window !== 'undefined' && window.__forecasterSupabaseConnected);
    },

    disableOfflineMode: function () {
      disableOfflineMode();
    },

    getSession: async function () {
      const sbClient = getClient();
      if (!sbClient) return null;
      try {
        const { data, error } = await sbClient.auth.getSession();
        if (error) return null;
        if (data?.session) {
          disableOfflineMode();
        }
        return data?.session || null;
      } catch (_) {
        return null;
      }
    },

    fetchUserProfile: fetchUserProfile,
    ensureUserProfile: ensureUserProfile,
    fetchAllProfiles: fetchAllProfiles,
    updateProfileRoleAndTier: updateProfileRoleAndTier,
    isAdminRole: isAdminRole,
    isSuperAdminRole: isSuperAdminRole,
    evaluateAdminFlags: evaluateAdminFlags,
    isSuperAdmin: function (profile, sbUser) {
      return evaluateAdminFlags(profile, sbUser).isSuperAdmin;
    },
    isAdmin: function (profile, sbUser) {
      return evaluateAdminFlags(profile, sbUser).isAdmin;
    },
    mapProfileToUser: mapProfileToUser,

    restoreSession: async function () {
      const sbClient = getClient();
      if (!sbClient) return null;
      const session = await this.getSession();
      if (!session || !session.user) return null;
      disableOfflineMode();
      const profile = await ensureProfileForUser(session.user);
      const mapped = mapProfileToUser(session.user, profile);
      syncSubscriptionFromUser(mapped);
      return { session, user: mapped, profile, token: session.access_token };
    },

    signUp: async function (name, email, password, propertyRole = 'tenant', legalAcceptedAt = '') {
      const sbClient = getClient();
      if (!sbClient) throw new Error('Supabase SDK not loaded.');
      const orgId = generateUuidV4();
      const acceptedAt = legalAcceptedAt || new Date().toISOString();
      const { data, error } = await sbClient.auth.signUp({
        email: String(email || '').trim().toLowerCase(),
        password: String(password || ''),
        options: {
          data: {
            full_name: String(name || '').trim(),
            property_role: propertyRole || 'tenant',
            organization_id: orgId,
            legal_accepted_at: acceptedAt
          }
        }
      });
      if (error) throw new Error(error.message);
      if (!data?.user) throw new Error('Registration did not return a user.');

      const profile = await ensureUserProfile(data.user, {
        fullName: name,
        propertyRole,
        legalAcceptedAt: acceptedAt
      });
      disableOfflineMode();
      const mappedUser = mapProfileToUser(data.user, profile || {
        full_name: name,
        email: data.user.email,
        role: 'Owner',
        subscription_tier: 'Free Tier',
        organization_id: orgId,
        property_role: propertyRole,
        legal_accepted_at: acceptedAt
      });
      syncSubscriptionFromUser(mappedUser);
      return {
        ok: true,
        requiresEmailConfirmation: !data.session,
        session: data.session || null,
        token: data.session?.access_token || '',
        user: mappedUser,
        profile
      };
    },

    signIn: async function (email, password) {
      const sbClient = getClient();
      if (!sbClient) throw new Error('Supabase SDK not loaded.');
      const { data, error } = await sbClient.auth.signInWithPassword({
        email: String(email || '').trim().toLowerCase(),
        password: String(password || '')
      });
      if (error) throw new Error(error.message);
      if (!data?.user || !data?.session) throw new Error('Unable to establish Supabase session.');

      const profile = await ensureUserProfile(data.user);
      disableOfflineMode();
      const mappedUser = mapProfileToUser(data.user, profile);
      syncSubscriptionFromUser(mappedUser);
      return {
        ok: true,
        session: data.session,
        token: data.session.access_token,
        user: mappedUser,
        profile
      };
    },

    signOut: async function () {
      const sbClient = getClient();
      _cachedProfile = null;
      if (typeof window !== 'undefined') {
        window.__forecasterSupabaseConnected = false;
      }
      if (!sbClient) return;
      try {
        await sbClient.auth.signOut();
      } catch (_) {}
    },

    resetPassword: async function (email) {
      const sbClient = getClient();
      if (!sbClient) throw new Error('Supabase SDK not loaded.');
      const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
      const { error } = await sbClient.auth.resetPasswordForEmail(
        String(email || '').trim().toLowerCase(),
        redirectTo ? { redirectTo } : undefined
      );
      if (error) throw new Error(error.message);
      return { ok: true };
    },

    /* -----------------------------------------------------------------------
     * DIRECT SUPABASE CRUD OPERATIONS
     * (payment_accounts, accounts, transactions, stock_items, vehicles, rental_contracts, restock_checklist)
     * ----------------------------------------------------------------------- */
    upsertPaymentAccount: async function (acc) {
      if (!acc || typeof acc !== 'object') return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const row = toPaymentAccountRow(acc, ctx.orgId, ctx.userId);
      const [payRes, accRes] = await Promise.all([
        ctx.sbClient.from('payment_accounts').upsert(row, { onConflict: 'id' }),
        ctx.sbClient.from('accounts').upsert(row, { onConflict: 'id' })
      ]);
      if (payRes.error && accRes.error) {
        console.warn('[ForecasterSupabase] upsertPaymentAccount warning:', payRes.error.message, accRes.error.message);
        return { ok: false, error: payRes.error.message || accRes.error.message };
      }
      return { ok: true, id: row.id };
    },

    deletePaymentAccount: async function (id) {
      if (!id) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const [payRes, accRes] = await Promise.all([
        ctx.sbClient.from('payment_accounts').delete().eq('id', String(id)).eq('organization_id', ctx.orgId),
        ctx.sbClient.from('accounts').delete().eq('id', String(id)).eq('organization_id', ctx.orgId)
      ]);
      if (payRes.error && accRes.error) {
        console.warn('[ForecasterSupabase] deletePaymentAccount warning:', payRes.error.message, accRes.error.message);
        return { ok: false, error: payRes.error.message || accRes.error.message };
      }
      return { ok: true, deletedId: String(id) };
    },

    upsertTransaction: async function (txn) {
      if (!txn || typeof txn !== 'object') return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const row = toTransactionRow(txn, ctx.orgId, ctx.userId);
      const { error } = await ctx.sbClient.from('transactions').upsert(row, { onConflict: 'id' });
      if (error) {
        console.warn('[ForecasterSupabase] upsertTransaction warning:', error.message);
        return { ok: false, error: error.message };
      }
      return { ok: true, id: row.id };
    },

    upsertTransactions: async function (txns) {
      if (!Array.isArray(txns) || txns.length === 0) return { ok: true, count: 0 };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const rows = txns.map((t) => toTransactionRow(t, ctx.orgId, ctx.userId));
      return safeUpsertTable('transactions', rows);
    },

    deleteTransaction: async function (id) {
      if (!id) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const { error } = await ctx.sbClient
        .from('transactions')
        .delete()
        .eq('id', String(id))
        .eq('organization_id', ctx.orgId);
      if (error) {
        console.warn('[ForecasterSupabase] deleteTransaction warning:', error.message);
        return { ok: false, error: error.message };
      }
      return { ok: true, deletedId: String(id) };
    },

    upsertStockItem: async function (item, explicitKind = null) {
      if (!item || typeof item !== 'object') return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const row = toStockItemRow(item, explicitKind, ctx.orgId, ctx.userId);
      const { error } = await ctx.sbClient.from('stock_items').upsert(row, { onConflict: 'id' });
      if (error) {
        console.warn('[ForecasterSupabase] upsertStockItem warning:', error.message);
        return { ok: false, error: error.message };
      }
      return { ok: true, id: row.id, item_type: row.item_type };
    },

    upsertStockItems: async function (items, explicitKind = null) {
      if (!Array.isArray(items) || items.length === 0) return { ok: true, count: 0 };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const rows = items.filter(Boolean).map((it) => toStockItemRow(it, explicitKind, ctx.orgId, ctx.userId));
      return safeUpsertTable('stock_items', rows);
    },

    deleteStockItem: async function (id) {
      if (!id) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const { error } = await ctx.sbClient
        .from('stock_items')
        .delete()
        .eq('id', String(id))
        .eq('organization_id', ctx.orgId);
      if (error) {
        console.warn('[ForecasterSupabase] deleteStockItem warning:', error.message);
        return { ok: false, error: error.message };
      }
      return { ok: true, deletedId: String(id) };
    },

    incrementStockItemQuantity: async function (itemOrSpec, deltaQty, extra = {}) {
      const qtyDelta = Number(deltaQty || 0);
      if (!itemOrSpec || !(qtyDelta > 0)) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };

      const targetId = itemOrSpec.stockItemId || itemOrSpec.itemId || itemOrSpec.id || null;
      const targetName = String(itemOrSpec.name || '').trim();
      const itemType = resolveStockItemType(
        {
          ...itemOrSpec,
          item_type: extra.itemType || (itemOrSpec.sourceType === 'pharmacy' ? 'pharmacy' : undefined),
          itemType: extra.itemType || itemOrSpec.itemType
        },
        extra.itemType || (itemOrSpec.sourceType === 'pharmacy' ? 'pharmacy' : null)
      );

      let existing = null;
      if (targetId) {
        const { data: byId } = await ctx.sbClient
          .from('stock_items')
          .select('*')
          .eq('id', String(targetId))
          .eq('organization_id', ctx.orgId)
          .maybeSingle();
        if (byId) existing = byId;
      }
      if (!existing && targetName) {
        const { data: byName } = await ctx.sbClient
          .from('stock_items')
          .select('*')
          .eq('organization_id', ctx.orgId)
          .eq('item_type', itemType)
          .ilike('name', targetName)
          .limit(1)
          .maybeSingle();
        if (byName) existing = byName;
      }

      const nowIso = new Date().toISOString();
      if (existing) {
        const currentQty = Number(existing.quantity ?? existing.data?.quantity ?? 0);
        const nextQty = Number((currentQty + qtyDelta).toFixed(4));
        const unitPrice = extra.unitPrice !== undefined && extra.unitPrice > 0
          ? Number(extra.unitPrice.toFixed(2))
          : Number(existing.price || 0);
        const prevData = (existing.data && typeof existing.data === 'object') ? existing.data : {};
        const nextData = {
          ...prevData,
          quantity: nextQty,
          currentStock: nextQty,
          price: unitPrice,
          updatedAt: nowIso
        };
        const { data: updated, error } = await ctx.sbClient
          .from('stock_items')
          .update({
            quantity: nextQty,
            price: unitPrice,
            data: nextData,
            updated_at: nowIso
          })
          .eq('id', existing.id)
          .eq('organization_id', ctx.orgId)
          .select()
          .maybeSingle();
        if (error) {
          console.warn('[ForecasterSupabase] incrementStockItemQuantity update warning:', error.message);
          return { ok: false, error: error.message };
        }
        return { ok: true, id: existing.id, quantity: nextQty, item: updated };
      }

      const unitPrice = extra.unitPrice !== undefined ? Number(extra.unitPrice.toFixed(2)) : 0;
      const newObj = {
        id: targetId || ((itemType === 'pharmacy' ? 'phm_' : 'stk_') + Date.now() + '_' + Math.random().toString(36).slice(2, 5)),
        name: targetName || 'Restocked Item',
        category: extra.category || itemOrSpec.category || (itemType === 'pharmacy' ? 'Medical' : 'Groceries'),
        quantity: qtyDelta,
        currentStock: qtyDelta,
        minStock: 2,
        threshold: 2,
        unit: itemOrSpec.unit || 'units',
        price: unitPrice,
        consumptionLogs: [],
        createdAt: nowIso,
        updatedAt: nowIso
      };
      const row = toStockItemRow(newObj, itemType, ctx.orgId, ctx.userId);
      const { data: inserted, error: insertErr } = await ctx.sbClient
        .from('stock_items')
        .insert(row)
        .select()
        .maybeSingle();
      if (insertErr) {
        console.warn('[ForecasterSupabase] incrementStockItemQuantity insert warning:', insertErr.message);
        return { ok: false, error: insertErr.message };
      }
      return { ok: true, id: row.id, quantity: qtyDelta, item: inserted };
    },

    upsertVehicle: async function (vehicle) {
      if (!vehicle || typeof vehicle !== 'object') return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const row = toVehicleRow(vehicle, ctx.orgId, ctx.userId);
      const { error } = await ctx.sbClient.from('vehicles').upsert(row, { onConflict: 'id' });
      if (error) {
        console.warn('[ForecasterSupabase] upsertVehicle warning:', error.message);
        return { ok: false, error: error.message };
      }
      return { ok: true, id: row.id };
    },

    deleteVehicle: async function (id) {
      if (!id) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const { error } = await ctx.sbClient
        .from('vehicles')
        .delete()
        .eq('id', String(id))
        .eq('organization_id', ctx.orgId);
      if (error) {
        console.warn('[ForecasterSupabase] deleteVehicle warning:', error.message);
        return { ok: false, error: error.message };
      }
      return { ok: true, deletedId: String(id) };
    },

    upsertVehicleFuel: async function (f) {
      if (!f || typeof f !== 'object') return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const id = String(f.id || generateUuidV4());
      const { error } = await ctx.sbClient.from('vehicle_fuel').upsert({
        id,
        organization_id: ctx.orgId,
        vehicle_id: f.vehicleId || null,
        date_time: f.dateTime || null,
        odometer: Number(f.odometer || 0),
        liters: Number(f.liters || 0),
        cost: Number(f.cost || 0),
        data: { ...f, id },
        updated_at: new Date().toISOString()
      }, { onConflict: 'id' });
      if (error) return { ok: false, error: error.message };
      return { ok: true, id };
    },

    deleteVehicleFuel: async function (id) {
      if (!id) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const { error } = await ctx.sbClient.from('vehicle_fuel').delete().eq('id', String(id)).eq('organization_id', ctx.orgId);
      if (error) return { ok: false, error: error.message };
      return { ok: true, deletedId: String(id) };
    },

    upsertVehicleMaintenance: async function (m) {
      if (!m || typeof m !== 'object') return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const id = String(m.id || generateUuidV4());
      const { error } = await ctx.sbClient.from('vehicle_maintenance').upsert({
        id,
        organization_id: ctx.orgId,
        vehicle_id: m.vehicleId || null,
        date: m.date || null,
        odometer: Number(m.odometer || 0),
        total_cost: Number(m.totalCost || 0),
        description: m.description || '',
        data: { ...m, id },
        updated_at: new Date().toISOString()
      }, { onConflict: 'id' });
      if (error) return { ok: false, error: error.message };
      return { ok: true, id };
    },

    deleteVehicleMaintenance: async function (id) {
      if (!id) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const { error } = await ctx.sbClient.from('vehicle_maintenance').delete().eq('id', String(id)).eq('organization_id', ctx.orgId);
      if (error) return { ok: false, error: error.message };
      return { ok: true, deletedId: String(id) };
    },

    upsertRentalContract: async function (contract) {
      if (!contract || typeof contract !== 'object') return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const row = toRentalContractRow(contract, ctx.orgId);
      const { error } = await ctx.sbClient.from('rental_contracts').upsert(row, { onConflict: 'id' });
      if (error) {
        console.warn('[ForecasterSupabase] upsertRentalContract warning:', error.message);
        return { ok: false, error: error.message };
      }
      return { ok: true, id: row.id };
    },

    deleteRentalContract: async function (id) {
      if (!id) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const { error } = await ctx.sbClient
        .from('rental_contracts')
        .delete()
        .eq('id', String(id))
        .eq('organization_id', ctx.orgId);
      if (error) {
        console.warn('[ForecasterSupabase] deleteRentalContract warning:', error.message);
        return { ok: false, error: error.message };
      }
      return { ok: true, deletedId: String(id) };
    },

    deleteRestockChecklist: async function (shareToken) {
      if (!shareToken) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const { error } = await ctx.sbClient
        .from('restock_checklist')
        .delete()
        .eq('share_token', String(shareToken))
        .eq('organization_id', ctx.orgId);
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    },

    pullWorkspaceFromSupabase: async function () {
      const sbClient = getClient();
      if (!sbClient) return { ok: false, skipped: true };
      const session = await this.getSession();
      if (!session || !session.user) return { ok: false, skipped: true };
      disableOfflineMode();
      const profile = await ensureProfileForUser(session.user);
      const orgId = profile?.organization_id || getActiveOrganizationId();
      if (!orgId) return { ok: false, skipped: true };

      const readTable = async (tbl) => {
        try {
          const { data, error } = await sbClient.from(tbl).select('id, data').eq('organization_id', orgId);
          if (error || !Array.isArray(data)) return null;
          return data.map((row) => (row && row.data && typeof row.data === 'object' ? { ...row.data, id: row.data.id || row.id } : row)).filter(Boolean);
        } catch (_) {
          return null;
        }
      };

      const readUnifiedStockItems = async () => {
        try {
          const { data, error } = await sbClient.from('stock_items').select('*').eq('organization_id', orgId);
          if (error || !Array.isArray(data)) return null;
          const inv = [];
          const pharm = [];
          const parts = [];
          data.forEach((row) => {
            if (!row) return;
            const obj = (row.data && typeof row.data === 'object') ? { ...row.data } : {};
            obj.id = obj.id || row.id;
            obj.name = obj.name || row.name;
            obj.category = obj.category ?? row.category;
            obj.quantity = Number(row.quantity ?? obj.quantity ?? 0);
            obj.unit = obj.unit || row.unit || 'units';
            obj.price = Number(row.price ?? obj.price ?? 0);
            obj.threshold = Number(row.threshold ?? obj.threshold ?? 0);
            obj.isHidden = Boolean(row.is_hidden ?? obj.isHidden);
            if (row.target_vehicle_or_unit && !obj.targetVehicleOrUnit) obj.targetVehicleOrUnit = row.target_vehicle_or_unit;
            if (row.lifespan != null && obj.lifespan == null) obj.lifespan = Number(row.lifespan);
            if (row.exp_date && !obj.expDate) obj.expDate = row.exp_date;
            if (!Array.isArray(obj.consumptionLogs)) obj.consumptionLogs = [];

            if (row.item_type === 'pharmacy') {
              pharm.push(obj);
            } else if (row.item_type === 'spare_part') {
              if (!obj.itemType) obj.itemType = 'vehicle-spare-part';
              parts.push(obj);
              inv.push(obj);
            } else {
              inv.push(obj);
            }
          });
          return { inv, pharm, parts };
        } catch (_) {
          return null;
        }
      };

      const [
        payAccounts, accounts, transactions, transfers, unifiedStock,
        legacyStock, legacyPharm, legacyParts, hiddenItems,
        vehicles, fuels, maint,
        rentalProperties, rentalContracts, rentalTenants, rentalReceipts, depositDeductions
      ] = await Promise.all([
        readTable('payment_accounts'),
        readTable('accounts'),
        readTable('transactions'),
        readTable('transfers'),
        readUnifiedStockItems(),
        readTable('inventory_stock'),
        readTable('pharmacy_meds'),
        readTable('spare_parts'),
        readTable('hidden_items'),
        readTable('vehicles'),
        readTable('vehicle_fuel'),
        readTable('vehicle_maintenance'),
        readTable('rental_properties'),
        readTable('rental_contracts'),
        readTable('rental_tenants'),
        readTable('rental_receipts'),
        readTable('deposit_deductions')
      ]);

      const mergeItems = (primary, secondary) => {
        const map = new Map();
        [...(Array.isArray(secondary) ? secondary : []), ...(Array.isArray(primary) ? primary : [])].forEach((it) => {
          if (it && it.id) map.set(it.id, it);
        });
        return Array.from(map.values());
      };

      const finalAccounts = (payAccounts === null && accounts === null)
        ? null
        : mergeItems(payAccounts, accounts).map(sanitizeAccountPayloadForDb);

      const finalStockData = unifiedStock
        ? (unifiedStock.inv.length > 0 ? unifiedStock.inv : mergeItems(unifiedStock.inv, [...(legacyStock || []), ...(legacyParts || [])]))
        : mergeItems(legacyStock, legacyParts);
      const finalPharmacyData = unifiedStock
        ? (unifiedStock.pharm.length > 0 ? unifiedStock.pharm : (legacyPharm || []))
        : (legacyPharm || []);
      const finalSpareParts = unifiedStock
        ? (unifiedStock.parts.length > 0 ? unifiedStock.parts : (legacyParts || []))
        : (legacyParts || []);

      return {
        ok: true,
        vault: {
          ...(Array.isArray(finalAccounts) ? { accounts: finalAccounts } : {}),
          ...(Array.isArray(transactions) ? { transactions } : {}),
          ...(Array.isArray(transfers) ? { accountTransfers: transfers } : {}),
          ...(Array.isArray(finalStockData) ? { stockData: finalStockData } : {}),
          ...(Array.isArray(finalPharmacyData) ? { pharmacyData: finalPharmacyData } : {}),
          ...(Array.isArray(finalSpareParts) ? { spareParts: finalSpareParts } : {}),
          ...(Array.isArray(hiddenItems) ? { hiddenItems } : {}),
          ...(Array.isArray(vehicles) ? { vehicles } : {}),
          ...(Array.isArray(fuels) ? { fuels } : {}),
          ...(Array.isArray(maint) ? { maint } : {}),
          ...(Array.isArray(rentalProperties) ? { rentalProperties } : {}),
          ...(Array.isArray(rentalContracts) ? { rentalContracts } : {}),
          ...(Array.isArray(rentalTenants) ? { rentalTenants } : {}),
          ...(Array.isArray(rentalReceipts) ? { rentalReceipts } : {}),
          ...(Array.isArray(depositDeductions) ? { rentalDepositDeductions: depositDeductions } : {})
        }
      };
    },

    syncWorkspaceToSupabase: async function (overrideData = null) {
      const sbClient = getClient();
      if (!sbClient) return { ok: false, skipped: true };
      const session = await this.getSession();
      if (!session || !session.user) return { ok: false, skipped: true };
      disableOfflineMode();
      const profile = await ensureProfileForUser(session.user);
      const orgId = profile?.organization_id || getActiveOrganizationId();
      if (!orgId) return { ok: false, skipped: true };

      const getArr = (k, mem) => {
        if (Array.isArray(mem)) return mem;
        try { const v = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return []; }
      };

      const dataSrc = overrideData || {
        accounts: getArr('pro_accounts', window.accounts),
        transactions: getArr('pro_transactions', window.transactions),
        transfers: getArr('pro_account_transfers', window.accountTransfers),
        stockData: getArr('pro_stock', window.stockData),
        pharmacyData: getArr('pro_pharmacy', window.pharmacyData),
        spareParts: getArr('pro_spare_parts'),
        hiddenItems: getArr('pro_hidden_items'),
        vehicles: getArr('pro_vehicles', window.vehicles),
        fuels: getArr('pro_vehicle_fuel', window.fuels),
        maint: getArr('pro_vehicle_maintenance', window.maint),
        rentalProperties: getArr('pro_rental_properties_v1'),
        rentalContracts: getArr('pro_rental_contracts_v1'),
        rentalTenants: getArr('pro_rental_tenants_v1'),
        rentalReceipts: getArr('pro_rental_receipts_v1'),
        depositDeductions: getArr('pro_rental_deposit_deductions_v1')
      };

      const uid = session.user.id;
      const unifiedStockRows = [];
      const seenStockIds = new Set();
      const pushUnifiedStock = (item, kindHint) => {
        if (!item || typeof item !== 'object') return;
        const row = toStockItemRow(item, kindHint, orgId, uid);
        if (!seenStockIds.has(row.id)) {
          seenStockIds.add(row.id);
          unifiedStockRows.push(row);
        }
      };
      (dataSrc.stockData || []).forEach((s) => pushUnifiedStock(s, null));
      (dataSrc.pharmacyData || []).forEach((m) => pushUnifiedStock(m, 'pharmacy'));
      (dataSrc.spareParts || []).forEach((p) => pushUnifiedStock(p, 'spare_part'));

      const accountRows = (dataSrc.accounts || []).map((a) => toPaymentAccountRow(a, orgId, uid));
      const txnRows = (dataSrc.transactions || []).map((t) => toTransactionRow(t, orgId, uid));

      const [payAccRes, legacyAccRes, txnRes] = await Promise.all([
        safeUpsertTable('payment_accounts', accountRows),
        safeUpsertTable('accounts', accountRows),
        safeUpsertTable('transactions', txnRows)
      ]);

      const secondaryTasks = [
        safeUpsertTable('transfers', (dataSrc.transfers || []).map((tr) => buildOrgRow(tr, orgId, uid, () => ({
          date: tr.date || '',
          from_account_id: tr.fromId || tr.fromAccountId || null,
          to_account_id: tr.toId || tr.toAccountId || null,
          amount: Number(tr.amount || 0),
          fee: Number(tr.fee || 0),
          method: tr.method || null,
          notes: tr.notes || null
        })))),
        safeUpsertTable('stock_items', unifiedStockRows),
        safeUpsertTable('hidden_items', (dataSrc.hiddenItems || []).map((h) => buildOrgRow(h, orgId, uid, () => ({
          item_type: h.itemType || null,
          name: h.name || null
        })))),
        safeUpsertTable('vehicles', (dataSrc.vehicles || []).map((v) => toVehicleRow(v, orgId, uid))),
        safeUpsertTable('vehicle_fuel', (dataSrc.fuels || []).map((f) => ({
          id: String(f.id || generateUuidV4()),
          organization_id: orgId,
          vehicle_id: f.vehicleId || null,
          date_time: f.dateTime || null,
          odometer: Number(f.odometer || 0),
          liters: Number(f.liters || 0),
          cost: Number(f.cost || 0),
          data: f,
          updated_at: new Date().toISOString()
        }))),
        safeUpsertTable('vehicle_maintenance', (dataSrc.maint || []).map((m) => ({
          id: String(m.id || generateUuidV4()),
          organization_id: orgId,
          vehicle_id: m.vehicleId || null,
          date: m.date || null,
          odometer: Number(m.odometer || 0),
          total_cost: Number(m.totalCost || 0),
          description: m.description || '',
          data: m,
          updated_at: new Date().toISOString()
        }))),
        safeUpsertTable('rental_properties', (dataSrc.rentalProperties || []).map((p) => ({
          id: String(p.id || generateUuidV4()),
          organization_id: orgId,
          code: p.code || null,
          name: p.name || null,
          unit_type: p.unitType || null,
          monthly_rent: Number(p.monthlyRent || 0),
          status: p.status || null,
          data: p,
          updated_at: new Date().toISOString()
        }))),
        safeUpsertTable('rental_contracts', (dataSrc.rentalContracts || []).map((c) => toRentalContractRow(c, orgId))),
        safeUpsertTable('rental_tenants', (dataSrc.rentalTenants || []).map((t) => ({
          id: String(t.id || generateUuidV4()),
          organization_id: orgId,
          full_name: t.fullName || t.name || null,
          national_id: t.nationalId || null,
          phone: t.phone || null,
          data: t,
          updated_at: new Date().toISOString()
        }))),
        safeUpsertTable('rental_receipts', (dataSrc.rentalReceipts || []).map((r) => ({
          id: String(r.id || generateUuidV4()),
          organization_id: orgId,
          contract_id: r.contractId || null,
          property_id: r.propertyId || null,
          receipt_number: r.receiptNumber || null,
          amount: Number(r.amount || 0),
          status: r.status || null,
          data: r,
          updated_at: new Date().toISOString()
        }))),
        safeUpsertTable('deposit_deductions', (dataSrc.depositDeductions || []).map((d) => ({
          id: String(d.id || generateUuidV4()),
          organization_id: orgId,
          contract_id: d.contractId || null,
          amount: Number(d.amount || 0),
          reason: d.reason || null,
          data: d,
          updated_at: new Date().toISOString()
        })))
      ];

      await Promise.allSettled(secondaryTasks);

      const criticalErrors = [];
      if (accountRows.length > 0 && !payAccRes.ok && !legacyAccRes.ok) {
        criticalErrors.push(payAccRes.error || legacyAccRes.error || 'Payment accounts sync failed');
      }
      if (txnRows.length > 0 && !txnRes.ok) {
        criticalErrors.push(txnRes.error || 'Transactions sync failed');
      }
      if (criticalErrors.length > 0) {
        console.warn('[ForecasterSupabase] syncWorkspaceToSupabase partial failure:', criticalErrors.join('; '));
        return { ok: false, error: criticalErrors.join('; ') };
      }
      return { ok: true };
    },

    restoreBackupToSupabase: async function (backupData, mode = 'merge', selectedModules = ['all']) {
      const sbClient = getClient();
      if (!sbClient || !backupData || typeof backupData !== 'object') return { ok: false, skipped: true };
      const session = await this.getSession();
      if (!session || !session.user) return { ok: false, skipped: true };
      const profile = await ensureProfileForUser(session.user);
      const orgId = profile?.organization_id || getActiveOrganizationId();
      if (!orgId) return { ok: false, skipped: true };

      const mods = backupData.modules || {};
      const sel = new Set((Array.isArray(selectedModules) ? selectedModules : ['all']).map((s) => String(s).toLowerCase()));
      const hasMod = (k) => sel.has('all') || sel.has(k);

      if (mode === 'replace') {
        const toClear = [];
        if (hasMod('financial')) toClear.push('accounts', 'transactions', 'transfers');
        if (hasMod('inventory')) toClear.push('stock_items', 'inventory_stock', 'pharmacy_meds', 'spare_parts', 'hidden_items');
        if (hasMod('fleet')) toClear.push('vehicles', 'vehicle_fuel', 'vehicle_maintenance');
        if (hasMod('rentals')) toClear.push('rental_properties', 'rental_contracts', 'rental_tenants', 'rental_receipts', 'deposit_deductions');
        await Promise.allSettled(toClear.map((t) => safeDeleteByOrg(t, orgId)));
      }

      const fin = mods.financial || {};
      const inv = mods.inventory || {};
      const flt = mods.fleet || {};
      const rnt = mods.rentals || {};

      return this.syncWorkspaceToSupabase({
        accounts: hasMod('financial') ? (fin.accounts || backupData.accounts || []) : [],
        transactions: hasMod('financial') ? (fin.transactions || backupData.transactions || []) : [],
        transfers: hasMod('financial') ? (fin.transfers || backupData.accountTransfers || []) : [],
        stockData: hasMod('inventory') ? (inv.stockData || backupData.stockData || []) : [],
        pharmacyData: hasMod('inventory') ? (inv.pharmacyData || backupData.pharmacyData || []) : [],
        spareParts: hasMod('inventory') ? (inv.spareParts || backupData.spareParts || []) : [],
        hiddenItems: hasMod('inventory') ? (inv.hiddenItems || backupData.hiddenItems || []) : [],
        vehicles: hasMod('fleet') ? (flt.vehicles || backupData.vehicles || []) : [],
        fuels: hasMod('fleet') ? (flt.fuels || backupData.fuels || []) : [],
        maint: hasMod('fleet') ? (flt.maint || backupData.maint || []) : [],
        rentalProperties: hasMod('rentals') ? (rnt.properties || backupData.rentalProperties || []) : [],
        rentalContracts: hasMod('rentals') ? (rnt.contracts || backupData.rentalContracts || []) : [],
        rentalTenants: hasMod('rentals') ? (rnt.tenants || backupData.rentalTenants || []) : [],
        rentalReceipts: hasMod('rentals') ? (rnt.receipts || backupData.rentalReceipts || []) : [],
        depositDeductions: hasMod('rentals') ? (rnt.depositDeductions || backupData.rentalDepositDeductions || []) : []
      });
    },

    /* -----------------------------------------------------------------------
     * 100% FREE WHATSAPP INTERACTIVE RESTOCK CHECKLIST + APPROVAL GATE
     * ----------------------------------------------------------------------- */
    collectRestockDeficitItems: function () {
      if (Array.isArray(window._lastShoppingDeficits) && window._lastShoppingDeficits.length > 0) {
        return window._lastShoppingDeficits.map((d, idx) => ({
          id: d.id || `item_${idx}_${Date.now()}`,
          name: String(d.name || 'Item'),
          unit: String(d.unit || 'units'),
          category: d.type === 'pharmacy' ? 'Medical' : (d.category || 'Groceries'),
          sourceType: d.type || 'asset',
          requestedQty: Math.max(1, Math.ceil(Number(d.deficit || 1))),
          purchasedQty: Math.max(1, Math.ceil(Number(d.deficit || 1))),
          estimatedPriceEgp: Number((Number(d.estimatedCost || 0)).toFixed(2)),
          actualPriceEgp: Number((Number(d.estimatedCost || 0)).toFixed(2)),
          checked: false,
          approved: false
        }));
      }

      const items = [];
      const mergeList = [
        ...(Array.isArray(window.stockData) ? window.stockData : []).map((s) => ({ ...s, _src: 'asset' })),
        ...(Array.isArray(window.pharmacyData) ? window.pharmacyData : []).map((m) => ({ ...m, _src: 'pharmacy' }))
      ];

      mergeList.forEach((entry, idx) => {
        if (!entry || entry.isHidden) return;
        const qty = Number(entry.quantity ?? entry.currentStock ?? 0);
        const minTarget = Math.max(Number(entry.threshold ?? entry.minStock ?? 0), 3.5);
        const deficit = Math.max(0, minTarget - qty);
        if (deficit > 0.01) {
          const unitPrice = Number(entry.price ?? entry.unitPrice ?? 0);
          const reqQty = Math.max(1, Math.ceil(deficit));
          const estTotal = Number((reqQty * unitPrice).toFixed(2));
          items.push({
            id: entry.id || `chk_item_${idx}_${Date.now()}`,
            name: String(entry.name || 'Restock Item'),
            unit: String(entry.unit || 'units'),
            category: entry._src === 'pharmacy' ? 'Medical' : (entry.category || 'Groceries'),
            sourceType: entry._src,
            requestedQty: reqQty,
            purchasedQty: reqQty,
            estimatedPriceEgp: estTotal,
            actualPriceEgp: estTotal,
            checked: false,
            approved: false
          });
        }
      });

      return items;
    },

    sendChecklistViaWhatsApp: async function () {
      const items = this.collectRestockDeficitItems();
      if (!items.length) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('All inventory & medications currently meet safety buffer targets (0 deficit items).', 'info');
        }
        return false;
      }

      const shareToken = generateShareToken();
      const orgId = getActiveOrganizationId() || generateUuidV4();
      const nowIso = new Date().toISOString();
      const expiresIso = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

      let savedChecklist = {
        id: generateUuidV4(),
        organization_id: orgId,
        share_token: shareToken,
        items,
        status: 'open',
        expires_at: expiresIso,
        created_at: nowIso,
        updated_at: nowIso
      };

      // Cache locally for immediate multi-tab / fallback rendering
      const localLists = readLocalChecklists();
      localLists.unshift(savedChecklist);
      writeLocalChecklists(localLists.slice(0, 40));

      // Save directly to Supabase restock_checklist if authenticated
      const sbClient = getClient();
      if (sbClient) {
        try {
          const session = await this.getSession();
          if (session?.user) {
            const prof = await ensureProfileForUser(session.user);
            const resolvedOrg = prof?.organization_id || orgId;
            const { data, error } = await sbClient
              .from('restock_checklist')
              .insert({
                organization_id: resolvedOrg,
                created_by: session.user.id,
                share_token: shareToken,
                items,
                status: 'open',
                expires_at: expiresIso
              })
              .select()
              .single();
            if (!error && data) {
              savedChecklist = data;
              const updatedLocal = readLocalChecklists().map((c) => (c.share_token === shareToken ? data : c));
              writeLocalChecklists(updatedLocal);
            }
          }
        } catch (err) {
          console.warn('[ForecasterSupabase] Checklist cloud save notice:', err?.message || err);
        }
      }

      const baseUrl = window.location.origin + window.location.pathname;
      const publicUrl = `${baseUrl}?checklist=${encodeURIComponent(shareToken)}`;
      const totalEst = items.reduce((s, i) => s + Number(i.estimatedPriceEgp || 0), 0);

      const lines = [
        'Forecaster Pro — Restock Shopping Checklist',
        `Items Needed (${items.length}):`,
        ...items.slice(0, 15).map((i, idx) => `${idx + 1}. ${i.name} — ${i.requestedQty} ${i.unit} (Est. EGP ${Number(i.estimatedPriceEgp || 0).toFixed(2)})`),
        items.length > 15 ? `...and ${items.length - 15} more item(s)` : '',
        `Estimated Total: EGP ${totalEst.toFixed(2)}`,
        '',
        'Tap this link to check off items & enter paid EGP prices:',
        publicUrl
      ].filter(Boolean);

      const summaryText = lines.join('\n');
      const waUrl = `https://wa.me/?text=${encodeURIComponent(summaryText)}`;

      this._lastChecklistShareUrl = publicUrl;
      this._lastChecklistWhatsAppUrl = waUrl;

      this.openWhatsAppChecklistModal(publicUrl, waUrl, summaryText);

      // Avoid window.open inside restricted frames; launch safe anchor link if allowed
      try {
        const a = document.createElement('a');
        a.href = waUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        a.remove();
      } catch (_) {}

      return savedChecklist;
    },

    openWhatsAppChecklistModal: function (publicUrl, waUrl, summaryText) {
      const modal = document.getElementById('whatsapp-checklist-fallback-modal');
      if (!modal) return;
      const linkInput = document.getElementById('wa-checklist-share-url');
      const previewEl = document.getElementById('wa-checklist-summary-preview');
      const launchAnchor = document.getElementById('wa-checklist-launch-link');
      if (linkInput) linkInput.value = publicUrl;
      if (previewEl) previewEl.textContent = summaryText;
      if (launchAnchor) launchAnchor.href = waUrl;
      modal.classList.remove('hidden');
      modal.style.display = 'flex';
    },

    closeWhatsAppChecklistModal: function () {
      const modal = document.getElementById('whatsapp-checklist-fallback-modal');
      if (modal) {
        modal.classList.add('hidden');
        modal.style.display = 'none';
      }
    },

    copyChecklistShareUrl: async function () {
      const val = document.getElementById('wa-checklist-share-url')?.value || this._lastChecklistShareUrl;
      if (!val) return;
      try {
        await navigator.clipboard.writeText(val);
        if (typeof window.triggerToast === 'function') window.triggerToast('Checklist link copied to clipboard.', 'success');
      } catch (_) {
        const input = document.getElementById('wa-checklist-share-url');
        if (input) { input.select(); document.execCommand('copy'); }
      }
    },

    checkAndRenderPublicChecklist: async function () {
      if (typeof window === 'undefined' || !window.location) return false;
      const params = new URLSearchParams(window.location.search);
      const token = (params.get('checklist') || '').trim();
      if (!token) return false;

      const appShell = document.getElementById('app-main-shell');
      const publicShell = document.getElementById('public-checklist-shell');
      if (!publicShell) return false;

      if (appShell) appShell.classList.add('hidden');
      document.querySelectorAll('header, nav, footer').forEach((el) => {
        if (!publicShell.contains(el)) el.classList.add('hidden');
      });
      publicShell.classList.remove('hidden');

      const bodyEl = document.getElementById('public-checklist-items');
      const statusEl = document.getElementById('public-checklist-status');
      const noteEl = document.getElementById('public-checklist-note');
      if (bodyEl) bodyEl.innerHTML = '<div class="py-10 text-center text-sm text-slate-500">Loading shopping checklist...</div>';

      let checklist = null;
      const sbClient = getClient();
      if (sbClient) {
        try {
          const { data, error } = await sbClient.rpc('get_restock_checklist_by_token', { p_token: token });
          if (!error && Array.isArray(data) && data.length > 0) {
            checklist = data[0];
          }
        } catch (err) {
          console.warn('[ForecasterSupabase] Public checklist RPC notice:', err?.message || err);
        }
      }

      if (!checklist) {
        checklist = readLocalChecklists().find((c) => c.share_token === token) || null;
      }

      if (!checklist) {
        if (bodyEl) {
          bodyEl.innerHTML = '<div class="p-6 text-center rounded-2xl bg-rose-50 text-rose-700 border border-rose-200 text-sm font-semibold">Checklist link was not found or has expired.</div>';
        }
        return true;
      }

      this._activePublicChecklist = checklist;
      if (statusEl) {
        statusEl.textContent = checklist.status === 'pending_approval'
          ? 'Submitted — Waiting for Owner Approval'
          : (checklist.status === 'approved' ? 'Approved & Logged' : 'Active Shopping List');
      }
      if (noteEl && checklist.shopper_note) {
        noteEl.value = checklist.shopper_note;
      }

      this.renderPublicChecklistItems();
      return true;
    },

    renderPublicChecklistItems: function () {
      const bodyEl = document.getElementById('public-checklist-items');
      const totalEl = document.getElementById('public-checklist-total');
      const submitBtn = document.getElementById('public-checklist-submit-btn');
      const checklist = this._activePublicChecklist;
      if (!bodyEl || !checklist) return;

      const items = Array.isArray(checklist.items) ? checklist.items : [];
      const isLocked = checklist.status === 'approved';
      if (submitBtn) {
        submitBtn.disabled = isLocked;
        submitBtn.textContent = isLocked ? 'Already Approved by Owner' : 'Submit Check-Off for Owner Approval';
      }

      if (items.length === 0) {
        bodyEl.innerHTML = '<div class="py-8 text-center text-sm text-slate-500">No items in this checklist.</div>';
        if (totalEl) totalEl.textContent = 'EGP 0.00';
        return;
      }

      let checkedTotal = 0;
      bodyEl.innerHTML = items.map((item, idx) => {
        const checked = Boolean(item.checked);
        const qty = Number(item.purchasedQty ?? item.requestedQty ?? 1);
        const price = Number(item.actualPriceEgp ?? item.estimatedPriceEgp ?? 0);
        if (checked) checkedTotal += price;

        return `
          <div class="p-4 rounded-2xl border ${checked ? 'border-emerald-300 bg-emerald-50/40 dark:bg-emerald-950/20' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800'} space-y-3">
            <label class="flex items-start gap-3 cursor-pointer min-h-[44px]">
              <input type="checkbox" data-pub-idx="${idx}" ${checked ? 'checked' : ''} ${isLocked ? 'disabled' : ''}
                class="w-6 h-6 mt-0.5 rounded-lg border-slate-300 text-emerald-600 focus:ring-emerald-500 shrink-0" />
              <div class="min-w-0 flex-1">
                <div class="text-sm font-bold text-slate-900 dark:text-white">${esc(item.name)}</div>
                <div class="text-xs text-slate-500 dark:text-slate-400">Requested: <span class="tabular-nums font-semibold">${Number(item.requestedQty || 1)} ${esc(item.unit || 'units')}</span> • Est. <span class="tabular-nums">EGP ${Number(item.estimatedPriceEgp || 0).toFixed(2)}</span></div>
              </div>
            </label>
            <div class="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label class="block text-[11px] font-bold text-slate-500 mb-1">Purchased Qty (${esc(item.unit || 'units')})</label>
                <input type="number" step="0.01" min="0" data-pub-qty="${idx}" value="${qty}" ${isLocked ? 'disabled' : ''}
                  class="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-bold tabular-nums text-slate-900 dark:text-white" />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-slate-500 mb-1">Actual Paid (EGP)</label>
                <input type="number" step="0.01" min="0" data-pub-price="${idx}" value="${price}" ${isLocked ? 'disabled' : ''}
                  class="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-bold tabular-nums text-slate-900 dark:text-white" />
              </div>
            </div>
          </div>
        `;
      }).join('');

      if (totalEl) totalEl.textContent = `EGP ${checkedTotal.toFixed(2)}`;

      const syncTotalsFromDom = () => {
        let sum = 0;
        items.forEach((it, idx) => {
          const cb = bodyEl.querySelector(`input[data-pub-idx="${idx}"]`);
          const qIn = bodyEl.querySelector(`input[data-pub-qty="${idx}"]`);
          const pIn = bodyEl.querySelector(`input[data-pub-price="${idx}"]`);
          it.checked = Boolean(cb?.checked);
          it.purchasedQty = Math.max(0, Number(qIn?.value || 0));
          it.actualPriceEgp = Math.max(0, Number(pIn?.value || 0));
          if (it.checked) sum += it.actualPriceEgp;
        });
        if (totalEl) totalEl.textContent = `EGP ${sum.toFixed(2)}`;
      };

      bodyEl.querySelectorAll('input').forEach((inp) => {
        inp.addEventListener('change', syncTotalsFromDom);
        inp.addEventListener('input', syncTotalsFromDom);
      });
    },

    submitPublicChecklist: async function () {
      const checklist = this._activePublicChecklist;
      if (!checklist) return;
      const bodyEl = document.getElementById('public-checklist-items');
      const noteEl = document.getElementById('public-checklist-note');
      const statusEl = document.getElementById('public-checklist-status');
      const submitBtn = document.getElementById('public-checklist-submit-btn');

      const items = Array.isArray(checklist.items) ? checklist.items : [];
      items.forEach((it, idx) => {
        const cb = bodyEl?.querySelector(`input[data-pub-idx="${idx}"]`);
        const qIn = bodyEl?.querySelector(`input[data-pub-qty="${idx}"]`);
        const pIn = bodyEl?.querySelector(`input[data-pub-price="${idx}"]`);
        it.checked = Boolean(cb?.checked);
        it.purchasedQty = Math.max(0, Number(qIn?.value || 0));
        it.actualPriceEgp = Math.max(0, Number(pIn?.value || 0));
      });

      const shopperNote = (noteEl?.value || '').trim();
      if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Submitting...'; }

      let rpcSuccess = false;
      const sbClient = getClient();
      if (sbClient) {
        try {
          const { data, error } = await sbClient.rpc('submit_restock_checkoff', {
            p_token: checklist.share_token,
            p_items: items,
            p_note: shopperNote || null
          });
          if (!error && data && data.ok) {
            rpcSuccess = true;
          }
        } catch (err) {
          console.warn('[ForecasterSupabase] RPC submit notice:', err?.message || err);
        }
      }

      // Sync local fallback copy cleanly
      checklist.status = 'pending_approval';
      checklist.items = items;
      checklist.shopper_note = shopperNote;
      checklist.submitted_at = new Date().toISOString();
      const updated = readLocalChecklists().map((c) => (c.share_token === checklist.share_token ? checklist : c));
      if (!updated.some((c) => c.share_token === checklist.share_token)) updated.unshift(checklist);
      writeLocalChecklists(updated);

      if (statusEl) {
        statusEl.textContent = rpcSuccess
          ? 'Submitted! Pending Owner verification & expense approval.'
          : 'Submitted locally! Pending Owner verification & expense approval.';
      }
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Submitted — Update Check-Off';
      }
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Check-off sent for Owner approval! No expense logged until approved.', 'success');
      }
    },

    fetchPendingRestockApprovals: async function () {
      const hasRemainingUnapproved = (row) =>
        row &&
        Array.isArray(row.items) &&
        row.items.some((it) => it && it.checked && !it.approved);

      const localPending = readLocalChecklists().filter(
        (c) => c && (c.status === 'pending_approval' || (c.status === 'approved' && hasRemainingUnapproved(c)))
      );
      let remotePending = [];
      const sbClient = getClient();
      if (sbClient) {
        try {
          const session = await this.getSession();
          if (session?.user) {
            const { data, error } = await sbClient
              .from('restock_checklist')
              .select('*')
              .in('status', ['pending_approval', 'approved'])
              .order('submitted_at', { ascending: false })
              .limit(30);
            if (!error && Array.isArray(data)) {
              remotePending = data.filter(
                (c) => c.status === 'pending_approval' || hasRemainingUnapproved(c)
              );
            }
          }
        } catch (_) {}
      }

      const byToken = new Map();
      [...localPending, ...remotePending].forEach((row) => {
        if (row && row.share_token) byToken.set(row.share_token, row);
      });
      this._pendingApprovals = Array.from(byToken.values());
      this.renderPendingRestockApprovals();
      return this._pendingApprovals;
    },

    renderPendingRestockApprovals: function () {
      const list = Array.isArray(this._pendingApprovals) ? this._pendingApprovals : [];
      const canApprove = canApproveRestock();
      const plannerContainer = document.getElementById('pending-restock-approvals-planner');
      const notifContainer = document.getElementById('notification-pending-approvals');

      const accounts = Array.isArray(window.accounts) ? window.accounts : [];
      const accountOptionsHtml = accounts.length > 0
        ? accounts.map((a) => `<option value="${esc(a.id)}">${esc(a.label || a.name || a.id)}</option>`).join('')
        : '<option value="">Unassigned Account</option>';

      const categories = ['Groceries', 'Medical', 'Spare Parts', 'Utilities', 'Transportation', 'Pet Supplies', 'Others'];

      const buildCardHtml = (chk, compact = false) => {
        const checkedItems = (Array.isArray(chk.items) ? chk.items : [])
          .map((item, idx) => ({ item, idx }))
          .filter((entry) => entry.item && entry.item.checked && !entry.item.approved);

        if (checkedItems.length === 0) return '';

        return `
          <div class="p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-2.5">
            <div class="flex items-center justify-between gap-2">
              <div>
                <p class="text-xs font-extrabold text-amber-900 dark:text-amber-200">Pending Restock Approval (${checkedItems.length} purchased item${checkedItems.length === 1 ? '' : 's'})</p>
                <p class="text-[11px] text-amber-700 dark:text-amber-300">${chk.shopper_note ? 'Note: ' + esc(chk.shopper_note) : 'Submitted via mobile WhatsApp checklist'}</p>
              </div>
              ${canApprove ? `<button type="button" onclick="window.ForecasterSupabase.rejectRestockChecklist('${esc(chk.share_token)}')" class="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer">Dismiss</button>` : ''}
            </div>
            <div class="space-y-2">
              ${checkedItems.map(({ item, idx }) => {
                const uid = `${chk.share_token}_${idx}`;
                return `
                  <div class="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2">
                    <div class="flex items-center justify-between gap-2 text-xs">
                      <span class="font-bold text-slate-900 dark:text-white">${esc(item.name)}</span>
                      <span class="tabular-nums font-bold text-emerald-700 dark:text-emerald-300">EGP ${Number(item.actualPriceEgp || 0).toFixed(2)}</span>
                    </div>
                    ${canApprove ? `
                      <div class="grid ${compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-5'} gap-2 text-[11px]">
                        <div>
                          <label class="block text-[10px] font-bold text-slate-500">Category</label>
                          <select id="apr-cat-${esc(uid)}" class="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-1.5 font-semibold text-slate-900 dark:text-white">
                            ${categories.map((c) => `<option value="${esc(c)}" ${c === item.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}
                          </select>
                        </div>
                        <div>
                          <label class="block text-[10px] font-bold text-slate-500">Subcategory</label>
                          <input type="text" id="apr-sub-${esc(uid)}" value="${esc(item.subcategory || (item.sourceType === 'pharmacy' ? 'OTC & Supplements' : 'Restock Purchase'))}" class="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-1.5 font-semibold text-slate-900 dark:text-white" />
                        </div>
                        <div>
                          <label class="block text-[10px] font-bold text-slate-500">Payment Account</label>
                          <select id="apr-acc-${esc(uid)}" class="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-1.5 font-semibold text-slate-900 dark:text-white">
                            ${accountOptionsHtml}
                          </select>
                        </div>
                        <div>
                          <label class="block text-[10px] font-bold text-slate-500">Qty (${esc(item.unit || 'u')})</label>
                          <input type="number" step="0.01" min="0.01" id="apr-qty-${esc(uid)}" value="${Number(item.purchasedQty || 1)}" class="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-1.5 font-bold tabular-nums text-slate-900 dark:text-white" />
                        </div>
                        <div>
                          <label class="block text-[10px] font-bold text-slate-500">Amount (EGP)</label>
                          <input type="number" step="0.01" min="0" id="apr-amt-${esc(uid)}" value="${Number(item.actualPriceEgp || 0)}" class="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-1.5 font-bold tabular-nums text-slate-900 dark:text-white" />
                        </div>
                      </div>
                      <div class="flex justify-end">
                        <button type="button" onclick="window.ForecasterSupabase.approveRestockChecklistItem('${esc(chk.share_token)}', ${idx})" class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold transition cursor-pointer">
                          Approve &amp; Log Expense
                        </button>
                      </div>
                    ` : `
                      <div class="text-[11px] text-slate-500 font-semibold">Pending Owner/Manager verification (${Number(item.purchasedQty || 1)} ${esc(item.unit || 'units')} • EGP ${Number(item.actualPriceEgp || 0).toFixed(2)})</div>
                    `}
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `;
      };

      const fullCards = list.map((c) => buildCardHtml(c, false)).filter(Boolean).join('');
      const compactCards = list.map((c) => buildCardHtml(c, true)).filter(Boolean).join('');

      if (plannerContainer) {
        plannerContainer.innerHTML = fullCards;
        plannerContainer.classList.toggle('hidden', !fullCards);
      }
      if (notifContainer) {
        notifContainer.innerHTML = compactCards;
        notifContainer.classList.toggle('hidden', !compactCards);
      }
    },

    approveRestockChecklistItem: async function (shareToken, itemIdx) {
      if (!canApproveRestock()) {
        if (typeof window.triggerToast === 'function') window.triggerToast('Only Owner or Manager can approve restock expenses.', 'error');
        return false;
      }

      const checklist = (this._pendingApprovals || []).find((c) => c.share_token === shareToken) ||
        readLocalChecklists().find((c) => c.share_token === shareToken);
      if (!checklist || !Array.isArray(checklist.items) || !checklist.items[itemIdx]) return false;

      const item = checklist.items[itemIdx];
      const uid = `${shareToken}_${itemIdx}`;
      const category = document.getElementById(`apr-cat-${uid}`)?.value || item.category || 'Groceries';
      const subcategory = document.getElementById(`apr-sub-${uid}`)?.value?.trim() || '';
      const accountId = document.getElementById(`apr-acc-${uid}`)?.value || '';
      const qty = Math.max(0.01, parseFloat(document.getElementById(`apr-qty-${uid}`)?.value || item.purchasedQty || 1));
      const amount = Math.max(0, parseFloat(document.getElementById(`apr-amt-${uid}`)?.value || item.actualPriceEgp || 0));

      // 1. Replenish Stock or Pharmacy Inventory in memory + direct increment in public.stock_items
      const unitPrice = qty > 0 && amount > 0 ? Number((amount / qty).toFixed(2)) : 0;
      let targetStockRecord = null;
      if (item.sourceType === 'pharmacy') {
        if (!Array.isArray(window.pharmacyData)) window.pharmacyData = [];
        const match = window.pharmacyData.find(
          (m) => m && ((item.id && m.id === item.id) || (m.name && m.name.toLowerCase() === item.name.toLowerCase()))
        );
        if (match) {
          match.quantity = Number(match.quantity || 0) + qty;
          match.currentStock = Number(match.quantity);
          if (unitPrice > 0) match.price = unitPrice;
          targetStockRecord = match;
        } else {
          targetStockRecord = {
            id: item.id || ('phm_' + Date.now()),
            name: item.name,
            category: 'Medical',
            quantity: qty,
            currentStock: qty,
            minStock: 2,
            threshold: 2,
            unit: item.unit || 'units',
            price: unitPrice,
            consumptionLogs: []
          };
          window.pharmacyData.push(targetStockRecord);
        }
        localStorage.setItem('pro_pharmacy', JSON.stringify(window.pharmacyData));
      } else {
        if (!Array.isArray(window.stockData)) window.stockData = [];
        const match = window.stockData.find(
          (s) => s && ((item.id && s.id === item.id) || (s.name && s.name.toLowerCase() === item.name.toLowerCase()))
        );
        if (match) {
          match.quantity = Number(match.quantity || 0) + qty;
          match.currentStock = Number(match.quantity);
          if (unitPrice > 0) match.price = unitPrice;
          targetStockRecord = match;
        } else {
          targetStockRecord = {
            id: item.id || ('stk_' + Date.now()),
            name: item.name,
            category,
            quantity: qty,
            currentStock: qty,
            minStock: 2,
            threshold: 2,
            unit: item.unit || 'units',
            price: unitPrice,
            consumptionLogs: []
          };
          window.stockData.push(targetStockRecord);
        }
        localStorage.setItem('pro_stock', JSON.stringify(window.stockData));
      }

      // 2. Log Verified Expense Transaction
      if (!Array.isArray(window.transactions)) window.transactions = [];
      const txn = {
        id: 'tx_restock_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        date: new Date().toISOString().slice(0, 10),
        category,
        subcategory,
        icon: category === 'Medical' ? '💊' : (category === 'Spare Parts' ? '🔧' : '🛒'),
        amount: Number(amount.toFixed(2)),
        description: `Verified Restock: ${item.name} (${qty} ${item.unit || 'units'})`,
        type: 'expense',
        accountId
      };
      window.transactions.unshift(txn);
      localStorage.setItem('pro_transactions', JSON.stringify(window.transactions));

      // 3. Mark item & restock_checklist row status as 'approved'
      const nowIso = new Date().toISOString();
      item.approved = true;
      item.status = 'approved';
      item.approvedAt = nowIso;
      checklist.status = 'approved';
      checklist.approved_at = nowIso;

      const updatedLocal = readLocalChecklists().map((c) => (c.share_token === shareToken ? checklist : c));
      writeLocalChecklists(updatedLocal);

      // 4. Persist directly to Supabase tables (restock_checklist, stock_items, transactions)
      const sbClient = getClient();
      if (sbClient) {
        try {
          const session = await this.getSession();
          if (session?.user) {
            await sbClient
              .from('restock_checklist')
              .update({
                items: checklist.items,
                status: 'approved',
                approved_at: nowIso,
                approved_by: session.user.id,
                updated_at: nowIso
              })
              .eq('share_token', shareToken);

            const stockType = item.sourceType === 'pharmacy'
              ? 'pharmacy'
              : (category === 'Spare Parts' ? 'spare_part' : 'inventory');
            await this.incrementStockItemQuantity(
              { ...item, id: targetStockRecord?.id || item.id },
              qty,
              { itemType: stockType, category, unitPrice }
            );
            await this.upsertTransaction(txn);
          }
        } catch (err) {
          console.warn('[ForecasterSupabase] approveRestockChecklistItem warning:', err?.message || err);
        }
      }

      await this.fetchPendingRestockApprovals();
      if (typeof window.renderAllViews === 'function') window.renderAllViews();
      if (typeof window.triggerToast === 'function') {
        window.triggerToast(`Approved restock for ${item.name} (+${qty} ${item.unit || 'units'}) and logged EGP ${amount.toFixed(2)} expense.`, 'success');
      }
      return true;
    },

    rejectRestockChecklist: async function (shareToken) {
      if (!canApproveRestock()) return false;
      const updated = readLocalChecklists().map((c) => (c.share_token === shareToken ? { ...c, status: 'rejected' } : c));
      writeLocalChecklists(updated);
      const sbClient = getClient();
      if (sbClient) {
        try {
          await sbClient.from('restock_checklist').update({ status: 'rejected', updated_at: new Date().toISOString() }).eq('share_token', shareToken);
        } catch (_) {}
      }
      await this.fetchPendingRestockApprovals();
      return true;
    },

    /* -----------------------------------------------------------------------
     * COPYABLE SQL SETUP SCRIPT MODAL & TESTER FEEDBACK MODAL
     * ----------------------------------------------------------------------- */
    openSqlSetupModal: function () {
      const isSuperAdmin = !!(typeof window !== 'undefined' && window.ForecasterAuth && typeof window.ForecasterAuth.isSuperAdmin === 'function' && window.ForecasterAuth.isSuperAdmin());
      if (!isSuperAdmin) {
        if (typeof window.triggerToast === 'function') window.triggerToast('Restricted: Super Admin privileges required.', 'error');
        return;
      }
      const modal = document.getElementById('supabase-sql-setup-modal');
      const pre = document.getElementById('supabase-sql-script-text');
      if (pre) pre.value = FORECASTER_SUPABASE_SQL;
      if (modal) {
        modal.classList.remove('hidden');
        modal.style.display = 'flex';
      }
    },

    closeSqlSetupModal: function () {
      const modal = document.getElementById('supabase-sql-setup-modal');
      if (modal) {
        modal.classList.add('hidden');
        modal.style.display = 'none';
      }
    },

    copySqlSetupScript: async function () {
      const isSuperAdmin = !!(typeof window !== 'undefined' && window.ForecasterAuth && typeof window.ForecasterAuth.isSuperAdmin === 'function' && window.ForecasterAuth.isSuperAdmin());
      if (!isSuperAdmin) {
        if (typeof window.triggerToast === 'function') window.triggerToast('Restricted: Super Admin privileges required.', 'error');
        return;
      }
      const text = document.getElementById('supabase-sql-script-text')?.value || FORECASTER_SUPABASE_SQL;
      try {
        await navigator.clipboard.writeText(text);
        if (typeof window.triggerToast === 'function') window.triggerToast('Supabase SQL setup script copied to clipboard.', 'success');
      } catch (_) {
        const el = document.getElementById('supabase-sql-script-text');
        if (el) { el.select(); document.execCommand('copy'); }
      }
    },

    verifySchemaHealth: async function () {
      const isSuperAdmin = !!(typeof window !== 'undefined' && window.ForecasterAuth && typeof window.ForecasterAuth.isSuperAdmin === 'function' && window.ForecasterAuth.isSuperAdmin());
      if (!isSuperAdmin) {
        if (typeof window.triggerToast === 'function') window.triggerToast('Restricted: Super Admin privileges required.', 'error');
        return null;
      }
      const outEl = document.getElementById('supabase-schema-health-output');
      const sbClient = getClient();
      if (!sbClient) {
        if (outEl) {
          outEl.classList.remove('hidden');
          outEl.innerHTML = '<div class="text-rose-600 font-bold">Supabase client is not initialized yet.</div>';
        }
        return null;
      }
      if (outEl) {
        outEl.classList.remove('hidden');
        outEl.innerHTML = '<div class="text-slate-500 font-semibold">Checking PostgreSQL schema status across 9 core tables...</div>';
      }
      const tables = [
        'organizations',
        'profiles',
        'payment_accounts',
        'transactions',
        'inventory_items',
        'rental_contracts',
        'vehicles',
        'whatsapp_checklists',
        'tester_feedback'
      ];
      const checks = await Promise.all(
        tables.map(async (tbl) => {
          try {
            const { error } = await sbClient.from(tbl).select('id').limit(1);
            if (!error) return { table: tbl, status: 'ready', detail: 'Active & RLS ready' };
            const msg = String(error.message || '');
            const code = String(error.code || '');
            if (code === '42501' || msg.toLowerCase().includes('permission denied')) {
              return { table: tbl, status: 'restricted', detail: 'Exists (RLS active)' };
            }
            if (code === '42P01' || code === 'PGRST205' || msg.toLowerCase().includes('schema cache') || msg.toLowerCase().includes('does not exist')) {
              return { table: tbl, status: 'missing', detail: 'Missing — run SQL script' };
            }
            return { table: tbl, status: 'missing', detail: msg || 'Unavailable' };
          } catch (err) {
            return { table: tbl, status: 'missing', detail: err?.message || 'Check failed' };
          }
        })
      );
      const readyCount = checks.filter((c) => c.status !== 'missing').length;
      if (outEl) {
        const badgeClass = (st) => st === 'ready'
          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
          : (st === 'restricted' ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300');
        outEl.innerHTML = `
          <div class="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-200 dark:border-slate-800">
            <span class="font-bold text-slate-800 dark:text-slate-100">Schema Health: ${readyCount}/${checks.length} tables provisioned</span>
            <span class="text-[10px] text-slate-400">${esc(new Date().toLocaleTimeString())}</span>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
            ${checks.map((c) => `
              <div class="px-2 py-1 rounded-lg flex items-center justify-between gap-1.5 ${badgeClass(c.status)}">
                <span class="font-bold truncate">${esc(c.table)}</span>
                <span class="text-[10px] shrink-0">${c.status === 'missing' ? 'Missing' : 'OK'}</span>
              </div>
            `).join('')}
          </div>
        `;
      }
      return { readyCount, totalCount: checks.length, checks };
    },

    openFeedbackModal: function () {
      const modal = document.getElementById('tester-feedback-modal');
      if (modal) {
        modal.classList.remove('hidden');
        modal.style.display = 'flex';
      }
    },

    closeFeedbackModal: function () {
      const modal = document.getElementById('tester-feedback-modal');
      if (modal) {
        modal.classList.add('hidden');
        modal.style.display = 'none';
      }
    },

    submitTesterFeedbackForm: async function (event) {
      if (event) event.preventDefault();
      const type = document.getElementById('tester-feedback-type')?.value || 'bug';
      const title = (document.getElementById('tester-feedback-title')?.value || '').trim();
      const description = (document.getElementById('tester-feedback-description')?.value || '').trim();
      if (!title || !description) {
        if (typeof window.triggerToast === 'function') window.triggerToast('Please enter a title and description.', 'error');
        return;
      }

      const authUser = (() => {
        try { return JSON.parse(localStorage.getItem('forecaster_auth_user') || 'null'); } catch (_) { return null; }
      })();

      const entry = {
        id: generateUuidV4(),
        organization_id: getActiveOrganizationId(),
        user_id: authUser?.id || null,
        user_email: authUser?.email || null,
        feedback_type: type,
        title,
        description,
        page_context: window.location.pathname + window.location.hash,
        status: 'open',
        created_at: new Date().toISOString()
      };

      const localFb = readLocalFeedback();
      localFb.unshift(entry);
      writeLocalFeedback(localFb.slice(0, 100));

      const sbClient = getClient();
      if (sbClient) {
        try {
          const session = await this.getSession();
          if (session?.user) {
            await sbClient.from('tester_feedback').insert({
              organization_id: entry.organization_id,
              user_id: session.user.id,
              user_email: session.user.email,
              feedback_type: type,
              title,
              description,
              page_context: entry.page_context,
              status: 'open'
            });
          }
        } catch (err) {
          console.warn('[ForecasterSupabase] Feedback cloud save notice:', err?.message || err);
        }
      }

      document.getElementById('tester-feedback-form')?.reset();
      this.closeFeedbackModal();
      this.renderAdminFeedbackList();
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Thank you! Bug/feature report submitted for review.', 'success');
      }
    },

    renderAdminFeedbackList: async function () {
      const box = document.getElementById('admin-tester-feedback-list');
      if (!box) return;
      const hasAdminAccess = !!(
        typeof window !== 'undefined' &&
        window.ForecasterAuth &&
        (typeof window.ForecasterAuth.hasAdminPanelAccess === 'function'
          ? window.ForecasterAuth.hasAdminPanelAccess()
          : (typeof window.ForecasterAuth.isAdmin === 'function' && window.ForecasterAuth.isAdmin()))
      );
      if (!hasAdminAccess) {
        box.innerHTML = '';
        return;
      }
      let items = readLocalFeedback();
      const sbClient = getClient();
      if (sbClient) {
        try {
          const { data, error } = await sbClient
            .from('tester_feedback')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(100);
          if (!error && Array.isArray(data)) {
            const seen = new Map();
            [...data, ...items].forEach((r) => { if (r && r.id) seen.set(r.id, r); });
            items = Array.from(seen.values());
          }
        } catch (_) {}
      }

      if (!items.length) {
        box.innerHTML = '<div class="p-6 text-center text-xs text-slate-500">No tester bug reports or feature requests recorded yet.</div>';
        return;
      }

      box.innerHTML = items.map((fb) => `
        <div class="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-extrabold text-slate-900 dark:text-white">${esc(fb.title)}</span>
            <span class="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${fb.feedback_type === 'bug' ? 'bg-rose-100 text-rose-700' : 'bg-blue-100 text-blue-700'}">${esc(fb.feedback_type || 'bug')}</span>
          </div>
          <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">${esc(fb.description)}</p>
          <div class="text-[10px] text-slate-400 flex items-center justify-between">
            <span>${esc(fb.user_email || 'Workspace User')}</span>
            <span>${fb.created_at ? new Date(fb.created_at).toLocaleString() : ''}</span>
          </div>
        </div>
      `).join('');
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('DOMContentLoaded', () => {
      window.ForecasterSupabase.checkAndRenderPublicChecklist();
      window.ForecasterSupabase.fetchPendingRestockApprovals();
    });
  }
})();
