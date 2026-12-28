/**
 * ============================================================================
 * FORECASTER PRO - SUPABASE AUTH, POSTGRES SYNC, WHATSAPP CHECKLIST & FEEDBACK
 * Browser-safe publishable key integration + Public Mobile Checklist Gate
 * ============================================================================
 */
// Calendar date (YYYY-MM-DD) in the device's local time zone. toISOString() reports the UTC day.
function fpLocalDateKey(date) {
  const d = date || new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

(function () {
  'use strict';

  const SUPABASE_URL = 'https://uswuncpkqbxohvevrhyn.supabase.co';
  const SUPABASE_ANON_KEY = 'sb_publishable_qbq3QgRsGK1kIf3VdxTQ6Q_0eVMzlSn';
  const LOCAL_CHECKLISTS_KEY = 'forecaster_restock_checklists_v1';
  const LOCAL_FEEDBACK_KEY = 'forecaster_tester_feedback_v1';

  // Legacy inline setup SQL removed.

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatFriendlyAuthError(err, fallback) {
    const raw = String(err?.message || err || '').trim();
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
      return 'Unable to reach the authentication service right now. Check your internet connection or try again in a moment — your local browser workspace remains available offline.';
    }
    return raw || fallback || 'Authentication request failed.';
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
      if (typeof window.ForecasterCloudSync.updateUI === 'function') {
        window.ForecasterCloudSync.updateUI(false);
      }
    }
    if (typeof window.updateHeaderSyncStatusPill === 'function') {
      window.updateHeaderSyncStatusPill();
    }
  }

  const SAFE_UI_PREF_KEYS = new Set(['pro_theme', 'forecaster_lang', 'forecaster_explicit_logout']);
  const SAFE_SESSION_KEYS = new Set(['fp_sw_refresh_done_20261130']);
  const SENSITIVE_STORAGE_FIELDS = new Set([
    'nationalid',
    'tenantnationalid',
    'deednumber',
    'contractreference',
    'chassisnumber',
    'enginenumber',
    'compulsoryinsurancenumber',
    'vin'
  ]);

  function normalizeFieldKey(key) {
    return String(key || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  function scrubSensitiveForStorage(value) {
    if (Array.isArray(value)) {
      return value.map(scrubSensitiveForStorage);
    }
    if (value && typeof value === 'object') {
      const out = {};
      Object.keys(value).forEach((k) => {
        if (SENSITIVE_STORAGE_FIELDS.has(normalizeFieldKey(k))) return;
        const v = value[k];
        if (v !== undefined) {
          out[k] = scrubSensitiveForStorage(v);
        }
      });
      return out;
    }
    return value;
  }

  function maskSensitiveValue(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (raw.length <= 4) return '••••';
    return `••••${raw.slice(-4)}`;
  }

  function isStorageSecurityDemoMode() {
    if (typeof window === 'undefined') return false;
    if (window.__forecasterClientDemoMode === true) return true;
    try {
      if (typeof window.isDemoUser === 'function' && window.isDemoUser()) return true;
    } catch (_) {}
    return false;
  }

  function hasActiveStorageSession() {
    if (typeof window === 'undefined') return false;
    if (window.__forecasterClientDemoMode === true) return true;
    try {
      if (window.ForecasterAuth && typeof window.ForecasterAuth.isLoggedIn === 'function') {
        return Boolean(window.ForecasterAuth.isLoggedIn() || isStorageSecurityDemoMode());
      }
      if (localStorage.getItem('forecaster_explicit_logout') === 'true') {
        return false;
      }
      const rawUser = localStorage.getItem('forecaster_auth_user');
      const rawToken = localStorage.getItem('forecaster_auth_token');
      if (rawUser && (rawToken || window.__forecasterSupabaseConnected)) {
        return true;
      }
      if (typeof localStorage.length === 'number' && typeof localStorage.key === 'function') {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && /^sb-.*-auth-token$/i.test(k) && localStorage.getItem(k)) {
            return true;
          }
        }
      }
    } catch (_) {}
    return false;
  }

  function clearIndexedDbBestEffort() {
    if (typeof window === 'undefined' || !window.indexedDB) return;
    const knownNames = ['forecaster_pro', 'forecaster_db', 'forecaster-pro', 'firebaseLocalStorageDb', 'keyval-store', 'forecaster_attachment_stage_v1'];
    try {
      if (typeof window.indexedDB.databases === 'function') {
        window.indexedDB.databases().then((dbs) => {
          (Array.isArray(dbs) ? dbs : []).forEach((db) => {
            if (db && db.name) {
              try { window.indexedDB.deleteDatabase(db.name); } catch (_) {}
            }
          });
        }).catch(() => {});
      }
    } catch (_) {}
    knownNames.forEach((name) => {
      try { window.indexedDB.deleteDatabase(name); } catch (_) {}
    });
  }

  function purgeAllUserCaches(options = {}) {
    const resetMemory = options?.resetMemory !== false;
    if (typeof window === 'undefined') return;
    window.__forecasterClientDemoMode = false;
    window.__forecasterClientDemoUser = null;
    window.__forecasterSupabaseConnected = false;

    const KNOWN_USER_CACHE_KEYS = [
      'forecaster_auth_user',
      'forecaster_auth_token',
      'forecaster_is_demo',
      'forecaster_profile_user',
      'forecaster_subscription_tier_v1',
      'forecaster_active_vault_id',
      'forecaster_cloud_vault_id',
      'forecaster_cloud_last_sync_time',
      'forecaster_cloud_pending_changes',
      'forecaster_cloud_autosync_enabled',
      'forecaster_cloud_upload_error',
      'forecaster_pre_pull_local_snapshot_v1',
      'forecaster_pre_pull_local_snapshot_staging_v1',
      'forecaster_pre_pull_local_snapshot_prev_v1',
      'forecaster_restock_checklists_v1',
      'forecaster_tester_feedback_v1',
      'forecaster_offline_mode',
      'forecaster_sync_queue_v1',
      'pro_offline_mode',
      'pro_transactions',
      'pro_expenses',
      'pro_income',
      'pro_accounts',
      'pro_account_transfers',
      'pro_budget_limits',
      'pro_allocations_mode',
      'pro_allocations_month',
      'pro_custom_categories',
      'pro_custom_subcategories',
      'pro_installment_plans_v1',
      'pro_category_icon_overrides_v1',
      'pro_stock',
      'pro_pharmacy',
      'pro_medical_cases_v1',
      'pro_medical_deduction_logs_v1',
      'pro_family_members_v1',
      'pro_spare_parts',
      'pro_hidden_items',
      'pro_vehicles',
      'pro_vehicle_fuel',
      'pro_vehicle_maintenance',
      'pro_rental_properties_v1',
      'pro_registered_properties_v1',
      'pro_rental_contracts_v1',
      'pro_registered_contracts_v1',
      'pro_rental_tenants_v1',
      'pro_registered_tenants_v1',
      'pro_personal_rental_id_v1',
      'pro_rental_receipts_v1',
      'pro_registered_receipts_v1',
      'pro_rental_deposit_deductions_v1',
      'pro_rental_notifications_v1',
      'pro_rental_notification_config_v1',
      'pro_rental_suite_config_v1',
      'pro_notification_read_signatures_v2',
      'pro_notification_read_signatures',
      'pro_privacy_mask_v1'
    ];

    try {
      if (typeof localStorage !== 'undefined') {
        const toDelete = new Set(KNOWN_USER_CACHE_KEYS);
        if (typeof localStorage.length === 'number' && typeof localStorage.key === 'function') {
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && !SAFE_UI_PREF_KEYS.has(k)) toDelete.add(k);
          }
        }
        toDelete.forEach((k) => {
          if (!SAFE_UI_PREF_KEYS.has(k)) {
            try { localStorage.removeItem(k); } catch (_) {}
          }
        });
      }
    } catch (_) {}

    try {
      if (typeof sessionStorage !== 'undefined') {
        const sessDelete = [];
        if (typeof sessionStorage.length === 'number' && typeof sessionStorage.key === 'function') {
          for (let i = 0; i < sessionStorage.length; i++) {
            const k = sessionStorage.key(i);
            if (k && !SAFE_SESSION_KEYS.has(k)) sessDelete.push(k);
          }
        }
        sessDelete.forEach((k) => {
          try { sessionStorage.removeItem(k); } catch (_) {}
        });
      }
    } catch (_) {}

    clearIndexedDbBestEffort();

    if (resetMemory) {
      window.transactions = [];
      window.accounts = [];
      window.accountTransfers = [];
      window.installmentPlans = [];
      window.categoryIconOverrides = {};
      window.budgetLimits = { income: 0, expense: 0 };
      window.stockData = [];
      window.pharmacyData = [];
      window.medicalCases = [];
      window.medicalDeductionLogs = [];
      window.medicalFamilyMembers = [];
      window.vehicles = [];
      window.fuels = [];
      window.maint = [];
      try { if (typeof window.resetRentalInMemory === 'function') window.resetRentalInMemory(); } catch (_) {}
      try { if (typeof window.rpmReset === 'function') window.rpmReset(); } catch (_) {}
      try { if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects(); } catch (_) {}
      try { if (typeof window.renderVehicleManagement === 'function') window.renderVehicleManagement(); } catch (_) {}
      try { if (typeof window.renderRentalManagement === 'function') window.renderRentalManagement(); } catch (_) {}
      try { if (typeof window.rpmRenderDropdown === 'function') window.rpmRenderDropdown(); } catch (_) {}
      try { if (typeof window.renderAllViews === 'function') window.renderAllViews(); } catch (_) {}
    }
  }

  if (typeof window !== 'undefined') {
    window.ForecasterStorageSecurity = {
      SAFE_UI_PREF_KEYS,
      SAFE_SESSION_KEYS,
      SENSITIVE_STORAGE_FIELDS,
      isDemoMode: isStorageSecurityDemoMode,
      hasActiveSession: hasActiveStorageSession,
      scrubSensitiveForStorage,
      maskSensitiveValue,
      purgeAllUserCaches
    };
  }

  const UPLOAD_ERROR_KEY = 'forecaster_cloud_upload_error';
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
                purgeAllUserCaches({ resetMemory: true });
                if (window.ForecasterAuth && typeof window.ForecasterAuth.updateUI === 'function') {
                  window.ForecasterAuth.updateUI();
                }
              }
            }) || {};
          authSubscription = data?.subscription || null;
        }
        return sb;
      }
    } catch (err) {
      console.warn('[ForecasterSupabase] Client initialization fallback:', err?.code || err?.name || 'SUPABASE_INIT_FALLBACK');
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

  const SAFE_PROFILE_COLUMNS = 'id, email, full_name, organization_id, subscription_tier, property_role, avatar_url, legal_accepted_at';

  function normalizeWorkspaceRole(rawRole) {
    const low = String(rawRole || '').trim().toLowerCase();
    if (low === 'owner') return 'owner';
    if (low === 'manager') return 'manager';
    if (low === 'contributor' || low === 'member') return 'contributor';
    if (low === 'viewer') return 'viewer';
    return null;
  }

  function isAdminRole(verifiedOrRole) {
    if (verifiedOrRole && typeof verifiedOrRole === 'object') {
      return Boolean(
        verifiedOrRole.isSuperAdmin === true ||
        verifiedOrRole.isAppAdmin === true ||
        verifiedOrRole.platformRole === 'super_admin' ||
        verifiedOrRole.platformRole === 'app_admin'
      );
    }
    const low = String(verifiedOrRole || '').trim().toLowerCase();
    return low === 'super_admin' || low === 'app_admin' || low === 'admin' || low === 'main_admin';
  }

  function isSuperAdminRole(verifiedOrRole) {
    if (verifiedOrRole && typeof verifiedOrRole === 'object') {
      return Boolean(verifiedOrRole.isSuperAdmin === true || verifiedOrRole.platformRole === 'super_admin');
    }
    return String(verifiedOrRole || '').trim().toLowerCase() === 'super_admin';
  }

  // Fail-closed: platform admin flags come strictly from server RPC verification, never profiles.role or user_metadata
  function evaluateAdminFlags(verifiedState) {
    if (!verifiedState || typeof verifiedState !== 'object') {
      return {
        isSuperAdmin: false,
        isAppAdmin: false,
        isAdmin: false,
        platformRole: null,
        effectiveRole: 'viewer'
      };
    }
    const isSuperAdmin = verifiedState.isSuperAdmin === true || verifiedState.platformRole === 'super_admin';
    const isAppAdmin = verifiedState.isAppAdmin === true || verifiedState.platformRole === 'app_admin' || isSuperAdmin;
    const platformRole = isSuperAdmin ? 'super_admin' : (isAppAdmin ? 'app_admin' : null);
    const workspaceRole = normalizeWorkspaceRole(verifiedState.workspaceRole);
    const hasWorkspaceMembership = Boolean(verifiedState.hasWorkspaceMembership && workspaceRole);
    const effectiveRole = hasWorkspaceMembership
      ? (workspaceRole === 'contributor' ? 'contributor' : workspaceRole)
      : (isSuperAdmin ? 'super_admin' : (isAppAdmin ? 'admin' : 'viewer'));
    return {
      isSuperAdmin,
      isAppAdmin,
      isAdmin: isSuperAdmin || isAppAdmin,
      platformRole,
      effectiveRole
    };
  }

  function resolveTierFromProfile(verifiedOrRole, rawTier) {
    const t = String(rawTier || '').trim();
    if (t) return t;
    if (isSuperAdminRole(verifiedOrRole)) return 'Enterprise Tier';
    return 'Free Tier';
  }

  function normalizeRoleFromSupabase(sbRole) {
    const ws = normalizeWorkspaceRole(sbRole);
    if (ws) return ws;
    const low = String(sbRole || '').trim().toLowerCase();
    if (low === 'super_admin') return 'super_admin';
    if (low === 'app_admin' || low === 'admin') return 'admin';
    return 'viewer';
  }

  function toSupabaseRole(appRole) {
    const low = String(appRole || '').trim().toLowerCase();
    if (low === 'owner' || low === 'manager' || low === 'contributor' || low === 'viewer') return low;
    if (low === 'member') return 'contributor';
    return 'viewer';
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
  let _cachedVerifiedAccess = null;

  async function fetchWorkspaceMemberships(userId) {
    const sbClient = getClient();
    if (!sbClient || !userId) return { memberships: [], error: null };
    try {
      const { data: rows, error } = await sbClient
        .from('organization_members')
        .select('organization_id, role')
        .eq('user_id', userId);
      if (error) {
        return { memberships: [], error: error.message || 'Unable to verify organization_members.' };
      }
      const normalized = [];
      for (const r of (Array.isArray(rows) ? rows : [])) {
        const orgId = r && r.organization_id ? String(r.organization_id).trim() : '';
        const wsRole = normalizeWorkspaceRole(r && r.role);
        if (orgId && wsRole) {
          normalized.push({ organizationId: orgId, role: wsRole, organizationName: null });
        }
      }
      if (normalized.length > 0) {
        try {
          const orgIds = Array.from(new Set(normalized.map((m) => m.organizationId)));
          const { data: orgRows } = await sbClient
            .from('organizations')
            .select('id, name')
            .in('id', orgIds);
          if (Array.isArray(orgRows)) {
            const nameMap = new Map(orgRows.map((o) => [String(o.id), o.name ? String(o.name) : null]));
            normalized.forEach((m) => {
              m.organizationName = nameMap.get(m.organizationId) || null;
            });
          }
        } catch (_) {}
      }
      return { memberships: normalized, error: null };
    } catch (err) {
      return { memberships: [], error: err?.message || 'Unable to verify organization_members.' };
    }
  }

  async function verifyWorkspaceMembership(userId, orgId) {
    const sbClient = getClient();
    if (!sbClient || !userId || !orgId) {
      return { isMember: false, role: null, error: 'Missing user or organization ID.' };
    }
    try {
      const { data, error } = await sbClient
        .from('organization_members')
        .select('organization_id, role')
        .eq('user_id', userId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (error) {
        return { isMember: false, role: null, error: error.message || 'Membership query failed.' };
      }
      const role = data ? normalizeWorkspaceRole(data.role) : null;
      return { isMember: Boolean(data && role), role, error: null };
    } catch (err) {
      return { isMember: false, role: null, error: err?.message || 'Membership check failed.' };
    }
  }

  async function verifySupabaseAccessFromServer(sbUser, prefetchedProfile = null) {
    const sbClient = getClient();
    if (!sbClient || !sbUser || !sbUser.id) {
      return {
        platformRole: null,
        isSuperAdmin: false,
        isAppAdmin: false,
        workspaceRole: null,
        hasWorkspaceMembership: false,
        organizationId: null,
        profileOrganizationId: null,
        workspaceName: null,
        memberships: [],
        profile: null
      };
    }

    const [superRes, appRes, profileRes, membershipsRes] = await Promise.all([
      Promise.resolve(sbClient.rpc('is_super_admin')).catch((err) => ({ data: false, error: err })),
      Promise.resolve(sbClient.rpc('is_app_admin')).catch((err) => ({ data: false, error: err })),
      prefetchedProfile ? Promise.resolve({ data: prefetchedProfile, error: null }) : fetchUserProfileWithStatus(sbUser.id),
      fetchWorkspaceMemberships(sbUser.id)
    ]);

    const isSuperAdmin = Boolean(!superRes?.error && superRes?.data === true);
    const isAppAdmin = Boolean(!appRes?.error && appRes?.data === true);
    const platformRole = isSuperAdmin ? 'super_admin' : (isAppAdmin ? 'app_admin' : null);

    const profile = profileRes?.data || null;
    if (profile) _cachedProfile = profile;
    const profileOrganizationId = profile?.organization_id ? String(profile.organization_id).trim() : null;
    const memberships = Array.isArray(membershipsRes?.memberships) ? membershipsRes.memberships : [];

    const activeMembership = profileOrganizationId
      ? memberships.find((m) => m.organizationId === profileOrganizationId) || null
      : null;

    const workspaceRole = activeMembership ? activeMembership.role : null;
    const hasWorkspaceMembership = Boolean(activeMembership && workspaceRole && profileOrganizationId);
    const verificationFailed = Boolean(superRes?.error || appRes?.error || profileRes?.error || membershipsRes?.error);
    const verified = {
      verificationFailed,
      platformRole,
      isSuperAdmin,
      isAppAdmin,
      workspaceRole,
      hasWorkspaceMembership,
      organizationId: hasWorkspaceMembership ? profileOrganizationId : null,
      profileOrganizationId,
      workspaceName: activeMembership?.organizationName || null,
      memberships,
      profile
    };
    _cachedVerifiedAccess = verificationFailed ? null : verified;
    return verified;
  }

  function mapProfileToUser(sbUser, verifiedOrProfile) {
    if (!sbUser) return null;
    const isVerifiedObj = Boolean(
      verifiedOrProfile &&
      typeof verifiedOrProfile === 'object' &&
      ('hasWorkspaceMembership' in verifiedOrProfile || 'platformRole' in verifiedOrProfile || 'isAppAdmin' in verifiedOrProfile)
    );
    const verified = isVerifiedObj
      ? verifiedOrProfile
      : {
          platformRole: null,
          isSuperAdmin: false,
          isAppAdmin: false,
          workspaceRole: null,
          hasWorkspaceMembership: false,
          organizationId: null,
          profileOrganizationId: verifiedOrProfile?.organization_id || null,
          workspaceName: null,
          memberships: [],
          profile: verifiedOrProfile || null
        };
    const profile = verified.profile || null;
    const meta = sbUser.user_metadata || {};
    const { isSuperAdmin, isAppAdmin, isAdmin, platformRole, effectiveRole } = evaluateAdminFlags(verified);
    const hasWorkspaceMembership = Boolean(verified.hasWorkspaceMembership && verified.workspaceRole && verified.organizationId);
    const workspaceRole = hasWorkspaceMembership ? verified.workspaceRole : null;
    const orgId = hasWorkspaceMembership ? verified.organizationId : null;
    const resolvedTier = resolveTierFromProfile(verified, profile?.subscription_tier);

    return {
      id: sbUser.id,
      name: profile?.full_name || meta.full_name || sbUser.email?.split('@')[0] || 'User',
      email: profile?.email || sbUser.email || '',
      role: effectiveRole,
      platformRole,
      workspaceRole,
      workspaceName: hasWorkspaceMembership ? (verified.workspaceName || null) : null,
      hasWorkspaceMembership,
      memberships: Array.isArray(verified.memberships) ? verified.memberships : [],
      supabaseRole: platformRole || workspaceRole || 'none',
      subscription_tier: resolvedTier,
      tier: resolvedTier,
      isPrimary: Boolean(hasWorkspaceMembership && workspaceRole === 'owner'),
      isMainAdmin: isAdmin,
      isSuperAdmin,
      isAppAdmin,
      isAdmin,
      isDemo: false,
      organizationId: orgId,
      vaultId: orgId ? `org_${String(orgId).toLowerCase()}` : '',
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
        .select(SAFE_PROFILE_COLUMNS)
        .eq('id', userId)
        .maybeSingle();
      if (error) {
        console.warn('[ForecasterSupabase] fetchUserProfile warning:', error?.code || error?.name || 'SUPABASE_WARN');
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
            .select(SAFE_PROFILE_COLUMNS)
            .maybeSingle();
          if (updateErr && needsLegalSync && String(updateErr.message || '').includes('legal_accepted_at')) {
            delete updatePayload.legal_accepted_at;
            const retryRes = await sbClient
              .from('profiles')
              .update(updatePayload)
              .eq('id', sbUser.id)
              .select(SAFE_PROFILE_COLUMNS)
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

      const row = {
        id: sbUser.id,
        email: sbUser.email || '',
        full_name: resolvedName,
        property_role: resolvedPropRole,
        subscription_tier: 'Free Tier'
      };
      if (meta.organization_id) row.organization_id = meta.organization_id;
      if (resolvedLegalAcceptedAt) row.legal_accepted_at = resolvedLegalAcceptedAt;
      let { data: upserted, error: upsertErr } = await sbClient
        .from('profiles')
        .upsert(row, { onConflict: 'id', ignoreDuplicates: true })
        .select(SAFE_PROFILE_COLUMNS)
        .maybeSingle();
      if (upsertErr && row.legal_accepted_at && String(upsertErr.message || '').includes('legal_accepted_at')) {
        delete row.legal_accepted_at;
        const retryRes = await sbClient
          .from('profiles')
          .upsert(row, { onConflict: 'id', ignoreDuplicates: true })
          .select(SAFE_PROFILE_COLUMNS)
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
    const verifiedAdmin = _cachedVerifiedAccess && isAdminRole(_cachedVerifiedAccess);
    if (!verifiedAdmin) {
      const [superRes, appRes] = await Promise.all([
        Promise.resolve(sbClient.rpc('is_super_admin')).catch(() => ({ data: false })),
        Promise.resolve(sbClient.rpc('is_app_admin')).catch(() => ({ data: false }))
      ]);
      if (superRes?.data !== true && appRes?.data !== true) {
        throw new Error('Platform admin verification failed (RPC).');
      }
    }
    let { data, error } = await sbClient
      .from('profiles')
      .select(SAFE_PROFILE_COLUMNS)
      .order('email', { ascending: true })
      .limit(500);
    if (error) {
      const fallback = await sbClient.from('profiles').select(SAFE_PROFILE_COLUMNS).limit(500);
      if (!fallback.error) {
        return Array.isArray(fallback.data) ? fallback.data : [];
      }
      throw new Error(error.message || 'Unable to fetch profiles from Supabase.');
    }
    return Array.isArray(data) ? data : [];
  }

  async function switchActiveWorkspace(targetOrgId) {
    const sbClient = getClient();
    if (!sbClient) return { ok: false, error: 'Supabase client unavailable.' };
    const orgId = String(targetOrgId || '').trim();
    if (!orgId) return { ok: false, error: 'Target workspace organization ID is required.' };
    const { data: sessData } = await sbClient.auth.getSession();
    const sbUser = sessData?.session?.user;
    if (!sbUser?.id) return { ok: false, error: 'Active Supabase session required.' };

    const preCheck = await verifyWorkspaceMembership(sbUser.id, orgId);
    if (!preCheck.isMember) {
      return { ok: false, error: preCheck.error || 'Access denied: You are not a verified member of that workspace.' };
    }

    const { error: rpcError } = await sbClient.rpc('set_active_workspace', { p_org: orgId });
    if (rpcError) {
      return { ok: false, error: rpcError.message || 'Workspace switch failed on server.' };
    }

    _cachedProfile = null;
    const verified = await verifySupabaseAccessFromServer(sbUser);
    if (!verified.hasWorkspaceMembership || verified.organizationId !== orgId) {
      return { ok: false, error: 'Workspace switch verification failed: active organization membership did not match.' };
    }
    const mappedUser = mapProfileToUser(sbUser, verified);
    syncSubscriptionFromUser(mappedUser);
    try {
      localStorage.setItem('forecaster_auth_user', JSON.stringify(mappedUser));
    } catch (_) {}
    if (typeof window !== 'undefined' && window.ForecasterCloudSync && mappedUser.vaultId) {
      window.ForecasterCloudSync.setVaultId(mappedUser.vaultId, false);
      if (localStorage.getItem('forecaster_cloud_pending_changes') !== 'true' && typeof window.ForecasterCloudSync.pullVault === 'function') {
        try {
          await window.ForecasterCloudSync.pullVault(mappedUser.vaultId, false);
        } catch (_) {}
      } else if (typeof window.ForecasterCloudSync.updateUI === 'function') {
        window.ForecasterCloudSync.updateUI(false);
      }
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('forecaster:auth-changed', { detail: { user: mappedUser } }));
    }
    if (typeof window !== 'undefined' && window.ForecasterAuth && typeof window.ForecasterAuth.updateUI === 'function') {
      window.ForecasterAuth.updateUI();
    }
    return { ok: true, user: mappedUser, verified };
  }

  async function fetchOrganizationMembersForOwner(orgId) {
    const sbClient = getClient();
    if (!sbClient || !orgId) return { members: [], error: 'Organization ID required.' };
    try {
      const { data: rows, error } = await sbClient
        .from('organization_members')
        .select('user_id, organization_id, role')
        .eq('organization_id', orgId);
      if (error) return { members: [], error: error.message || 'Unable to load workspace members.' };
      const list = Array.isArray(rows) ? rows : [];
      const userIds = Array.from(new Set(list.map((r) => r.user_id).filter(Boolean)));
      const profileMap = new Map();
      if (userIds.length > 0) {
        try {
          const { data: profs } = await sbClient
            .from('profiles')
            .select('id, email, full_name')
            .in('id', userIds);
          if (Array.isArray(profs)) {
            profs.forEach((p) => profileMap.set(String(p.id), p));
          }
        } catch (_) {}
      }
      const members = list.map((r) => {
        const prof = profileMap.get(String(r.user_id));
        return {
          userId: String(r.user_id),
          organizationId: String(r.organization_id),
          role: normalizeWorkspaceRole(r.role) || 'viewer',
          email: prof?.email || null,
          fullName: prof?.full_name || null
        };
      });
      return { members, error: null };
    } catch (err) {
      return { members: [], error: err?.message || 'Unable to load workspace members.' };
    }
  }

  async function inviteWorkspaceMemberByEmail(orgId, targetEmail, role) {
    const sbClient = getClient();
    if (!sbClient) return { ok: false, error: 'Supabase client unavailable.' };
    const cleanEmail = String(targetEmail || '').trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { ok: false, error: 'Please enter a valid member email address.' };
    }
    if (!['manager', 'contributor', 'viewer'].includes(role)) {
      return { ok: false, error: 'Invalid role. Only manager, contributor, or viewer can be assigned.' };
    }
    const { data: sessData } = await sbClient.auth.getSession();
    const callerId = sessData?.session?.user?.id;
    if (!callerId || !orgId) {
      return { ok: false, error: 'Active session and workspace required.' };
    }

    const ownerCheck = await verifyWorkspaceMembership(callerId, orgId);
    if (!ownerCheck.isMember || ownerCheck.role !== 'owner') {
      return { ok: false, error: 'Access denied: Only verified workspace owners may invite members.' };
    }

    const beforeRoster = await fetchOrganizationMembersForOwner(orgId);
    if (beforeRoster.error) {
      return { ok: false, error: beforeRoster.error };
    }
    const existingPre = beforeRoster.members.filter(
      (m) => m.email && m.email.toLowerCase() === cleanEmail
    );
    if (existingPre.length > 0) {
      return { ok: false, error: `Member "${cleanEmail}" already belongs to this workspace (role: ${existingPre[0].role}).` };
    }

    const { error: rpcError } = await sbClient.rpc('add_member_by_email', {
      p_org: orgId,
      p_email: cleanEmail,
      p_role: role
    });
    if (rpcError) {
      const msg = String(rpcError.message || '');
      if (/duplicate|already/i.test(msg)) {
        return { ok: false, error: `Member "${cleanEmail}" already belongs to this workspace.` };
      }
      if (/not found|no user|does not exist|unconfirmed|not confirmed|confirm/i.test(msg)) {
        return { ok: false, error: `No confirmed account found for "${cleanEmail}". Ask them to register and confirm their email first.` };
      }
      return { ok: false, error: formatFriendlyAuthError(rpcError, 'Member invitation failed.') };
    }

    const afterRoster = await fetchOrganizationMembersForOwner(orgId);
    if (afterRoster.error) {
      return { ok: false, error: 'Invitation RPC succeeded, but membership verification query failed.' };
    }
    const matchedAfter = afterRoster.members.filter(
      (m) => m.email && m.email.toLowerCase() === cleanEmail
    );
    if (matchedAfter.length > 1) {
      return { ok: false, error: `Duplicate membership detected for "${cleanEmail}". Please contact workspace support.` };
    }
    return {
      ok: true,
      members: afterRoster.members,
      message: `Added ${cleanEmail} as ${role}.`
    };
  }

  function canApproveRestock() {
    if (window.ForecasterAuth && typeof window.ForecasterAuth.getUser === 'function') {
      const u = window.ForecasterAuth.getUser();
      if (u && u.authProvider === 'supabase') {
        return Boolean(u.hasWorkspaceMembership && (u.workspaceRole === 'owner' || u.workspaceRole === 'manager'));
      }
    }
    if (window.ForecasterAuth && typeof window.ForecasterAuth.getRole === 'function') {
      const r = String(window.ForecasterAuth.getRole() || '').toLowerCase();
      return ['owner', 'manager', 'main_admin', 'super_admin', 'admin'].includes(r);
    }
    return false;
  }

  function getActiveOrganizationId() {
    if (_cachedVerifiedAccess && _cachedVerifiedAccess.hasWorkspaceMembership && _cachedVerifiedAccess.organizationId) {
      return _cachedVerifiedAccess.organizationId;
    }
    try {
      const u = JSON.parse(localStorage.getItem('forecaster_auth_user') || 'null');
      if (u && u.authProvider === 'supabase') {
        return (u.hasWorkspaceMembership && u.organizationId) ? u.organizationId : null;
      }
      if (u && u.organizationId) return u.organizationId;
      if (u && u.vaultId && u.vaultId.startsWith('org_')) return u.vaultId.slice(4);
    } catch (_) {}
    return null;
  }

  async function safeUpsertTable(tableName, rows) {
    const sbClient = getClient();
    if (!sbClient || !Array.isArray(rows) || rows.length === 0) return { ok: true, count: 0 };
    try {
      const { error } = await sbClient.from(tableName).upsert(rows, { onConflict: 'id' });
      if (error) return { ok: false, error: `${tableName}: ${error.message}` };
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
      // Live public.accounts has no user_id / account_subtype columns; accountSubtype stays inside `data`.
      ...(uid ? { created_by: uid } : {}),
      type: String(safe.type || 'general'),
      label: String(safe.label || 'Account'),
      nickname: safe.nickname || null,
      bank: safe.bank || safe.provider || null,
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
      ...(uid ? { user_id: uid, created_by: uid } : {}),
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

  function scrubPersonalRentalIdDeep(val) {
    if (Array.isArray(val)) return val.map(scrubPersonalRentalIdDeep);
    if (!val || typeof val !== 'object') return val;
    const out = {};
    Object.keys(val).forEach((k) => {
      if (String(k).toLowerCase().replace(/[^a-z0-9]/g, '') === 'personalrentalid') return;
      if (val[k] !== undefined) out[k] = scrubPersonalRentalIdDeep(val[k]);
    });
    return out;
  }

  function toRentalContractRow(c, orgId) {
    const clean = scrubPersonalRentalIdDeep({ ...(c || {}) });
    const id = String(clean.id || generateUuidV4());
    clean.id = id;
    clean.syncPending = false;
    const rent = Number(clean.unitSnapshot?.monthlyRent ?? clean.rentAmount ?? 0);
    return {
      id,
      organization_id: orgId,
      property_id: clean.propertyId || clean.property || null,
      tenant_id: clean.tenantId || (Array.isArray(clean.tenantIds) ? clean.tenantIds[0] : null) || clean.tenantSnapshot?.nameAR || clean.tenantName || null,
      start_date: toDateOnly(clean.startDate) || null,
      end_date: toDateOnly(clean.endDate) || null,
      rent_amount: Number.isFinite(rent) ? rent : 0,
      status: clean.status || null,
      data: clean,
      updated_at: new Date().toISOString()
    };
  }

  // ---- Row builders matched to the live public schema (only existing columns are sent) ----
  function toDateOnly(v) {
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v || ''));
    return m ? m[1] : null;
  }

  function toTransferRow(tr, orgId, uid) {
    const id = String(tr?.id || generateUuidV4());
    return {
      id,
      organization_id: orgId,
      ...(uid ? { created_by: uid } : {}),
      date: toDateOnly(tr?.date),
      from_id: tr?.fromId || tr?.fromAccountId || null,
      to_id: tr?.toId || tr?.toAccountId || null,
      amount: Number(tr?.amount || 0),
      fee: Number(tr?.fee || 0),
      method: tr?.method || null,
      notes: tr?.notes || null,
      data: { ...(tr || {}), id }
    };
  }

  function toHiddenItemRow(h, orgId, uid) {
    const id = String(h?.id || generateUuidV4());
    return {
      id,
      organization_id: orgId,
      ...(uid ? { created_by: uid } : {}),
      item_type: h?.itemType || null,
      data: { ...(h || {}), id }
    };
  }

  function toRentalPropertyRow(p, orgId, uid) {
    const clean = scrubPersonalRentalIdDeep({ ...(p || {}) });
    const id = String(clean.id || generateUuidV4());
    clean.id = id;
    clean.syncPending = false;
    return {
      id,
      organization_id: orgId,
      ...(uid ? { created_by: uid } : {}),
      name: clean.nameEN || clean.nameAR || clean.name || clean.propertyName || null,
      unit_number: clean.unitNumber || clean.code || null,
      electricity_meter: clean.electricityMeter || null,
      water_meter: clean.waterMeter || null,
      gas_meter: clean.gasMeter || null,
      data: clean,
      updated_at: new Date().toISOString()
    };
  }

  function toRentalTenantRow(t, orgId, uid) {
    const clean = scrubPersonalRentalIdDeep({ ...(t || {}) });
    const id = String(clean.id || generateUuidV4());
    clean.id = id;
    clean.syncPending = false;
    return {
      id,
      organization_id: orgId,
      ...(uid ? { created_by: uid } : {}),
      full_name: clean.fullName || clean.name || null,
      phone: clean.phone || null,
      data: clean,
      updated_at: new Date().toISOString()
    };
  }

  function toRentalReceiptRow(r, orgId, uid) {
    const clean = scrubPersonalRentalIdDeep({ ...(r || {}) });
    const id = String(clean.id || generateUuidV4());
    clean.id = id;
    clean.syncPending = false;
    const amt = Number(clean.totalAmount ?? clean.amount ?? clean.baseRent ?? 0);
    return {
      id,
      organization_id: orgId,
      ...(uid ? { created_by: uid } : {}),
      contract_id: clean.contractId || null,
      receipt_number: clean.receiptNumber || clean.receiptSerial || null,
      amount: Number.isFinite(amt) ? amt : 0,
      payment_date: toDateOnly(clean.paymentDate || clean.issueDate || clean.date),
      data: clean
    };
  }

  // deposit_deductions has no `data` column, so every field is stored in its own column.
  function toDepositDeductionRow(d, orgId, uid) {
    const id = String(d?.id || generateUuidV4());
    return {
      id,
      organization_id: orgId,
      ...(uid ? { created_by: uid } : {}),
      contract_id: d?.contractId || null,
      date: toDateOnly(d?.date),
      reason_en: d?.reasonEn || d?.reason || d?.description || null,
      reason_ar: d?.reasonAr || null,
      amount: Number(d?.amount || 0),
      linked_part_id: d?.linkedPartId || null
    };
  }

  function fromDepositDeductionRow(row) {
    return {
      id: row.id,
      contractId: row.contract_id || '',
      date: row.date || '',
      reason: row.reason_en || '',
      reasonAr: row.reason_ar || '',
      amount: Number(row.amount || 0),
      linkedPartId: row.linked_part_id || ''
    };
  }

  function toVehicleFuelRow(f, orgId, uid) {
    const id = String(f?.id || generateUuidV4());
    return {
      id,
      organization_id: orgId,
      ...(uid ? { created_by: uid } : {}),
      vehicle_id: f?.vehicleId || null,
      date: toDateOnly(f?.dateTime || f?.date),
      odometer: Number(f?.odometer || 0),
      liters: Number(f?.liters || 0),
      cost: Number(f?.cost || 0),
      data: { ...(f || {}), id }
    };
  }

  function toVehicleMaintenanceRow(m, orgId, uid) {
    const id = String(m?.id || generateUuidV4());
    const labor = Number(m?.laborCost || 0);
    const parts = m?.partsCost != null ? Number(m.partsCost || 0) : Math.max(0, Number(m?.totalCost || 0) - labor);
    return {
      id,
      organization_id: orgId,
      ...(uid ? { created_by: uid } : {}),
      vehicle_id: m?.vehicleId || null,
      date: toDateOnly(m?.date),
      odometer: Number(m?.odometer || 0),
      labor_cost: labor,
      parts_cost: parts,
      data: { ...(m || {}), id }
    };
  }

  // tester_feedback live columns: id, organization_id, user_id, category, message, status, created_at
  function toFeedbackRow(entry) {
    return {
      id: entry.id,
      organization_id: entry.organization_id,
      user_id: entry.user_id,
      category: entry.feedback_type || 'bug',
      message: `${entry.title}\n\n${entry.description}\n\n---\nPage: ${entry.page_context || ''}\nFrom: ${entry.user_email || ''}`,
      status: entry.status || 'open'
    };
  }

  function fromFeedbackRow(r) {
    if (!r || r.title || !r.message) return r;
    const [body, meta = ''] = String(r.message).split('\n\n---\n');
    const idx = body.indexOf('\n\n');
    return {
      ...r,
      feedback_type: r.feedback_type || r.category,
      title: idx >= 0 ? body.slice(0, idx) : body,
      description: idx >= 0 ? body.slice(idx + 2) : '',
      page_context: (/^Page: (.*)$/m.exec(meta) || [])[1] || '',
      user_email: (/^From: (.*)$/m.exec(meta) || [])[1] || ''
    };
  }

  async function getSupabaseContext() {
    if (typeof window !== 'undefined' && isStorageSecurityDemoMode()) return null;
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
      const orgId = profile?.organization_id ? String(profile.organization_id).trim() : null;
      if (!orgId) return null;
      const membership = await verifyWorkspaceMembership(user.id, orgId);
      if (!membership.isMember || !membership.role) return null;
      return { sbClient, session: data.session, userId: user.id, orgId, workspaceRole: membership.role, profile };
    } catch (_) {
      return null;
    }
  }

  window.ForecasterSupabase = {
    URL: SUPABASE_URL,
    ANON_KEY: SUPABASE_ANON_KEY,
    client,
    normalizeRoleFromSupabase,
    normalizeWorkspaceRole,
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
    updateOwnProfile: async function (fields) {
      const sbClient = getClient();
      if (!sbClient || !fields || typeof fields !== 'object') return { data: null, error: null };
      try {
        const session = await this.getSession();
        const userId = session?.user?.id;
        if (!userId) return { data: null, error: new Error('Not signed in') };
        const payload = {};
        if (typeof fields.full_name === 'string' && fields.full_name.trim()) {
          payload.full_name = fields.full_name.trim();
        }
        if (typeof fields.property_role === 'string' && ['tenant', 'landlord', 'both'].includes(fields.property_role)) {
          payload.property_role = fields.property_role;
        }
        if (typeof fields.avatar_url === 'string') {
          const trimmed = fields.avatar_url.trim();
          const isPreset = /^preset:avatar_(purple|emerald|amber|cyan)$/.test(trimmed);
          const isDataImg = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed) && trimmed.length <= 512 * 1024;
          if (trimmed === '' || isPreset || isDataImg) {
            payload.avatar_url = trimmed;
          }
        }
        if (typeof fields.subscription_tier === 'string' && fields.subscription_tier.trim()) {
          payload.subscription_tier = fields.subscription_tier.trim();
        }
        if (Object.keys(payload).length === 0) return { data: null, error: null };
        payload.updated_at = new Date().toISOString();
        const { data, error } = await sbClient
          .from('profiles')
          .update(payload)
          .eq('id', userId)
          .select(SAFE_PROFILE_COLUMNS)
          .maybeSingle();
        if (data) _cachedProfile = data;
        return { data: data || null, error: error || null };
      } catch (err) {
        return { data: null, error: err };
      }
    },
    fetchAllProfiles: fetchAllProfiles,
    fetchWorkspaceMemberships: fetchWorkspaceMemberships,
    verifyWorkspaceMembership: verifyWorkspaceMembership,
    verifySupabaseAccessFromServer: verifySupabaseAccessFromServer,
    switchActiveWorkspace: switchActiveWorkspace,
    fetchOrganizationMembersForOwner: fetchOrganizationMembersForOwner,
    inviteWorkspaceMemberByEmail: inviteWorkspaceMemberByEmail,
    isAdminRole: isAdminRole,
    isSuperAdminRole: isSuperAdminRole,
    evaluateAdminFlags: evaluateAdminFlags,
    isSuperAdmin: function (verifiedState) {
      return evaluateAdminFlags(verifiedState).isSuperAdmin;
    },
    isAdmin: function (verifiedState) {
      return evaluateAdminFlags(verifiedState).isAdmin;
    },
    mapProfileToUser: mapProfileToUser,

    restoreSession: async function () {
      const sbClient = getClient();
      if (!sbClient) return null;
      const session = await this.getSession();
      if (!session || !session.user) return null;
      disableOfflineMode();
      const profile = await ensureProfileForUser(session.user);
      let verified = await verifySupabaseAccessFromServer(session.user, profile);
      if (verified.verificationFailed) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        verified = await verifySupabaseAccessFromServer(session.user);
      }
      if (verified.verificationFailed) {
        return { session, user: null, verificationFailed: true };
      }
      const mapped = mapProfileToUser(session.user, verified);
      syncSubscriptionFromUser(mapped);
      return { session, user: mapped, profile: verified.profile || profile, verified, token: session.access_token };
    },

    signUp: async function (name, email, password, propertyRole = 'tenant', legalAcceptedAt = '') {
      const sbClient = getClient();
      if (!sbClient) throw new Error('Supabase SDK not loaded.');
      const orgId = generateUuidV4();
      const acceptedAt = legalAcceptedAt || new Date().toISOString();
      let data, error;
      try {
        ({ data, error } = await sbClient.auth.signUp({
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
        }));
      } catch (fetchErr) {
        throw new Error(formatFriendlyAuthError(fetchErr, 'Registration request failed.'));
      }
      if (error) throw new Error(formatFriendlyAuthError(error, 'Registration failed.'));
      if (!data?.user) throw new Error('Registration did not return a user.');

      const profile = await ensureUserProfile(data.user, {
        fullName: name,
        propertyRole,
        legalAcceptedAt: acceptedAt
      });
      disableOfflineMode();
      const verified = data.session
        ? await verifySupabaseAccessFromServer(data.user, profile)
        : {
            platformRole: null,
            isSuperAdmin: false,
            isAppAdmin: false,
            workspaceRole: null,
            hasWorkspaceMembership: false,
            organizationId: null,
            profileOrganizationId: profile?.organization_id || orgId,
            workspaceName: null,
            memberships: [],
            profile
          };
      const mappedUser = mapProfileToUser(data.user, verified);
      syncSubscriptionFromUser(mappedUser);
      return {
        ok: true,
        requiresEmailConfirmation: !data.session,
        session: data.session || null,
        token: data.session?.access_token || '',
        user: mappedUser,
        profile: verified.profile || profile,
        verified
      };
    },

    signIn: async function (email, password) {
      const sbClient = getClient();
      if (!sbClient) throw new Error('Supabase SDK not loaded.');
      let data, error;
      try {
        ({ data, error } = await sbClient.auth.signInWithPassword({
          email: String(email || '').trim().toLowerCase(),
          password: String(password || '')
        }));
      } catch (fetchErr) {
        throw new Error(formatFriendlyAuthError(fetchErr, 'Sign-in request failed.'));
      }
      if (error) throw new Error(formatFriendlyAuthError(error, 'Invalid email or password.'));
      if (!data?.user || !data?.session) throw new Error('Unable to establish Supabase session.');

      const profile = await ensureUserProfile(data.user);
      disableOfflineMode();
      const verified = await verifySupabaseAccessFromServer(data.user, profile);
      const mappedUser = mapProfileToUser(data.user, verified);
      syncSubscriptionFromUser(mappedUser);
      return {
        ok: true,
        session: data.session,
        token: data.session.access_token,
        user: mappedUser,
        profile: verified.profile || profile,
        verified
      };
    },

    signOut: async function () {
      const sbClient = getClient();
      _cachedProfile = null;
      _cachedVerifiedAccess = null;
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
      let error;
      try {
        ({ error } = await sbClient.auth.resetPasswordForEmail(
          String(email || '').trim().toLowerCase(),
          redirectTo ? { redirectTo } : undefined
        ));
      } catch (fetchErr) {
        throw new Error(formatFriendlyAuthError(fetchErr, 'Password reset request failed.'));
      }
      if (error) throw new Error(formatFriendlyAuthError(error, 'Password reset request failed.'));
      return { ok: true };
    },

    /* -----------------------------------------------------------------------
     * DIRECT SUPABASE CRUD OPERATIONS
     * (accounts, transactions, stock_items, vehicles, rental_contracts, restock_checklist)
     * ----------------------------------------------------------------------- */
    upsertPaymentAccount: async function (acc) {
      if (!acc || typeof acc !== 'object') return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const row = toPaymentAccountRow(acc, ctx.orgId, ctx.userId);
      const { error } = await ctx.sbClient.from('accounts').upsert(row, { onConflict: 'id' });
      if (error) {
        console.warn('[ForecasterSupabase] upsertPaymentAccount warning:', error?.code || error?.name || 'SUPABASE_WARN');
        return { ok: false, error: `accounts: ${error.message}` };
      }
      return { ok: true, id: row.id };
    },

    deletePaymentAccount: async function (id) {
      if (!id) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const { error } = await ctx.sbClient.from('accounts').delete().eq('id', String(id)).eq('organization_id', ctx.orgId);
      if (error) {
        console.warn('[ForecasterSupabase] deletePaymentAccount warning:', error?.code || error?.name || 'SUPABASE_WARN');
        return { ok: false, error: `accounts: ${error.message}` };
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
        console.warn('[ForecasterSupabase] upsertTransaction warning:', error?.code || error?.name || 'SUPABASE_WARN');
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
        console.warn('[ForecasterSupabase] deleteTransaction warning:', error?.code || error?.name || 'SUPABASE_WARN');
        return { ok: false, error: error.message };
      }
      return { ok: true, deletedId: String(id) };
    },

    deleteTransfer: async function (id) {
      if (!id) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const { error } = await ctx.sbClient
        .from('transfers')
        .delete()
        .eq('id', String(id))
        .eq('organization_id', ctx.orgId);
      if (error) {
        console.warn('[ForecasterSupabase] deleteTransfer warning:', error?.code || error?.name || 'SUPABASE_WARN');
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
        console.warn('[ForecasterSupabase] upsertStockItem warning:', error?.code || error?.name || 'SUPABASE_WARN');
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
        console.warn('[ForecasterSupabase] deleteStockItem warning:', error?.code || error?.name || 'SUPABASE_WARN');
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
          console.warn('[ForecasterSupabase] incrementStockItemQuantity update warning:', error?.code || error?.name || 'SUPABASE_WARN');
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
        console.warn('[ForecasterSupabase] incrementStockItemQuantity insert warning:', insertErr?.code || insertErr?.name || 'SUPABASE_WARN');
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
        console.warn('[ForecasterSupabase] upsertVehicle warning:', error?.code || error?.name || 'SUPABASE_WARN');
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
        console.warn('[ForecasterSupabase] deleteVehicle warning:', error?.code || error?.name || 'SUPABASE_WARN');
        return { ok: false, error: error.message };
      }
      return { ok: true, deletedId: String(id) };
    },

    upsertVehicleFuel: async function (f) {
      if (!f || typeof f !== 'object') return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx) return { ok: false, skipped: true };
      const row = toVehicleFuelRow(f, ctx.orgId, ctx.userId);
      const id = row.id;
      const { error } = await ctx.sbClient.from('vehicle_fuel').upsert(row, { onConflict: 'id' });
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
      const row = toVehicleMaintenanceRow(m, ctx.orgId, ctx.userId);
      const id = row.id;
      const { error } = await ctx.sbClient.from('vehicle_maintenance').upsert(row, { onConflict: 'id' });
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

    upsertRentalProperty: async function (property) {
      if (!property || typeof property !== 'object' || isStorageSecurityDemoMode()) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx || !ctx.orgId) return { ok: false, skipped: true };
      if (ctx.workspaceRole === 'viewer') return { ok: false, skipped: true, reason: 'viewer_read_only' };
      const row = toRentalPropertyRow(property, ctx.orgId, ctx.session?.user?.id);
      const { error } = await ctx.sbClient.from('rental_properties').upsert(row, { onConflict: 'id' });
      if (error) {
        console.warn('[ForecasterSupabase] upsertRentalProperty warning:', error?.code || error?.name || 'SUPABASE_WARN');
        return { ok: false, error: error.message };
      }
      return { ok: true, id: row.id };
    },

    deleteRentalProperty: async function (id) {
      if (!id || isStorageSecurityDemoMode()) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx || !ctx.orgId) return { ok: false, skipped: true };
      if (ctx.workspaceRole === 'viewer') return { ok: false, skipped: true, reason: 'viewer_read_only' };
      const { error } = await ctx.sbClient
        .from('rental_properties')
        .delete()
        .eq('id', String(id))
        .eq('organization_id', ctx.orgId);
      if (error) {
        console.warn('[ForecasterSupabase] deleteRentalProperty warning:', error?.code || error?.name || 'SUPABASE_WARN');
        return { ok: false, error: error.message };
      }
      return { ok: true, deletedId: String(id) };
    },

    upsertRentalTenant: async function (tenant) {
      if (!tenant || typeof tenant !== 'object' || isStorageSecurityDemoMode()) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx || !ctx.orgId) return { ok: false, skipped: true };
      if (ctx.workspaceRole === 'viewer') return { ok: false, skipped: true, reason: 'viewer_read_only' };
      const row = toRentalTenantRow(tenant, ctx.orgId, ctx.session?.user?.id);
      const { error } = await ctx.sbClient.from('rental_tenants').upsert(row, { onConflict: 'id' });
      if (error) {
        console.warn('[ForecasterSupabase] upsertRentalTenant warning:', error?.code || error?.name || 'SUPABASE_WARN');
        return { ok: false, error: error.message };
      }
      return { ok: true, id: row.id };
    },

    deleteRentalTenant: async function (id) {
      if (!id || isStorageSecurityDemoMode()) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx || !ctx.orgId) return { ok: false, skipped: true };
      if (ctx.workspaceRole === 'viewer') return { ok: false, skipped: true, reason: 'viewer_read_only' };
      const { error } = await ctx.sbClient
        .from('rental_tenants')
        .delete()
        .eq('id', String(id))
        .eq('organization_id', ctx.orgId);
      if (error) {
        console.warn('[ForecasterSupabase] deleteRentalTenant warning:', error?.code || error?.name || 'SUPABASE_WARN');
        return { ok: false, error: error.message };
      }
      return { ok: true, deletedId: String(id) };
    },

    upsertRentalContract: async function (contract) {
      if (!contract || typeof contract !== 'object' || isStorageSecurityDemoMode()) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx || !ctx.orgId) return { ok: false, skipped: true };
      if (ctx.workspaceRole === 'viewer') return { ok: false, skipped: true, reason: 'viewer_read_only' };
      const row = toRentalContractRow(contract, ctx.orgId);
      const { error } = await ctx.sbClient.from('rental_contracts').upsert(row, { onConflict: 'id' });
      if (error) {
        console.warn('[ForecasterSupabase] upsertRentalContract warning:', error?.code || error?.name || 'SUPABASE_WARN');
        return { ok: false, error: error.message };
      }
      return { ok: true, id: row.id };
    },

    deleteRentalContract: async function (id) {
      if (!id || isStorageSecurityDemoMode()) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx || !ctx.orgId) return { ok: false, skipped: true };
      if (ctx.workspaceRole === 'viewer') return { ok: false, skipped: true, reason: 'viewer_read_only' };
      const { error } = await ctx.sbClient
        .from('rental_contracts')
        .delete()
        .eq('id', String(id))
        .eq('organization_id', ctx.orgId);
      if (error) {
        console.warn('[ForecasterSupabase] deleteRentalContract warning:', error?.code || error?.name || 'SUPABASE_WARN');
        return { ok: false, error: error.message };
      }
      return { ok: true, deletedId: String(id) };
    },

    upsertRentalReceipt: async function (receipt) {
      if (!receipt || typeof receipt !== 'object' || isStorageSecurityDemoMode()) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx || !ctx.orgId) return { ok: false, skipped: true };
      if (ctx.workspaceRole === 'viewer') return { ok: false, skipped: true, reason: 'viewer_read_only' };
      const row = toRentalReceiptRow(receipt, ctx.orgId, ctx.session?.user?.id);
      const { error } = await ctx.sbClient.from('rental_receipts').upsert(row, { onConflict: 'id' });
      if (error) {
        console.warn('[ForecasterSupabase] upsertRentalReceipt warning:', error?.code || error?.name || 'SUPABASE_WARN');
        return { ok: false, error: error.message };
      }
      return { ok: true, id: row.id };
    },

    deleteRentalReceipt: async function (id) {
      if (!id || isStorageSecurityDemoMode()) return { ok: false, skipped: true };
      const ctx = await getSupabaseContext();
      if (!ctx || !ctx.orgId) return { ok: false, skipped: true };
      if (ctx.workspaceRole === 'viewer') return { ok: false, skipped: true, reason: 'viewer_read_only' };
      const { error } = await ctx.sbClient
        .from('rental_receipts')
        .delete()
        .eq('id', String(id))
        .eq('organization_id', ctx.orgId);
      if (error) {
        console.warn('[ForecasterSupabase] deleteRentalReceipt warning:', error?.code || error?.name || 'SUPABASE_WARN');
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
      if (!sbClient) return { ok: false, skipped: true, error: 'Supabase client unavailable.' };
      const ctx = await getSupabaseContext();
      if (!ctx || !ctx.orgId) {
        return {
          ok: false,
          skipped: true,
          reason: 'no_workspace_membership',
          error: 'Cloud Sync Blocked (Local Saved): Active account has no verified organization_members membership.'
        };
      }
      const orgId = ctx.orgId;
      disableOfflineMode();

      const readErrors = [];
      const legacyOptional = new Set(['inventory_stock', 'pharmacy_meds', 'spare_parts']);
      const readTable = async (tbl) => {
        try {
          const { data, error } = await sbClient.from(tbl).select('id, data').eq('organization_id', orgId);
          if (error && !legacyOptional.has(tbl)) readErrors.push(`${tbl}: ${error.message}`);
          if (error || !Array.isArray(data)) return null;
          return data.map((row) => (row && row.data && typeof row.data === 'object' ? { ...row.data, id: row.data.id || row.id } : row)).filter(Boolean);
        } catch (_) {
          return null;
        }
      };

      const readDepositDeductions = async () => {
        try {
          const { data, error } = await sbClient.from('deposit_deductions').select('*').eq('organization_id', orgId);
          if (error) readErrors.push(`deposit_deductions: ${error.message}`);
          if (error || !Array.isArray(data)) return null;
          return data.filter(Boolean).map(fromDepositDeductionRow);
        } catch (_) {
          return null;
        }
      };

      const readUnifiedStockItems = async () => {
        try {
          const { data, error } = await sbClient.from('stock_items').select('*').eq('organization_id', orgId);
          if (error) readErrors.push(`stock_items: ${error.message}`);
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
        accounts, transactions, transfers, unifiedStock,
        legacyStock, legacyPharm, legacyParts, hiddenItems,
        vehicles, fuels, maint,
        rentalProperties, rentalContracts, rentalTenants, rentalReceipts, depositDeductions
      ] = await Promise.all([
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
        readDepositDeductions()
      ]);

      const mergeItems = (primary, secondary) => {
        const map = new Map();
        [...(Array.isArray(secondary) ? secondary : []), ...(Array.isArray(primary) ? primary : [])].forEach((it) => {
          if (it && it.id) map.set(it.id, it);
        });
        return Array.from(map.values());
      };

      const allQueriesFailed =
        accounts === null &&
        transactions === null &&
        transfers === null &&
        unifiedStock === null &&
        legacyStock === null &&
        legacyPharm === null &&
        legacyParts === null &&
        hiddenItems === null &&
        vehicles === null &&
        fuels === null &&
        maint === null &&
        rentalProperties === null &&
        rentalContracts === null &&
        rentalTenants === null &&
        rentalReceipts === null &&
        depositDeductions === null;

      if (allQueriesFailed) {
        return { ok: false, error: 'Unable to read workspace tables from Supabase.' };
      }

      const finalAccounts = accounts === null ? null : accounts.map(sanitizeAccountPayloadForDb);

      const finalStockData = unifiedStock
        ? (unifiedStock.inv.length > 0 ? unifiedStock.inv : mergeItems(unifiedStock.inv, [...(legacyStock || []), ...(legacyParts || [])]))
        : (legacyStock === null && legacyParts === null ? null : mergeItems(legacyStock, legacyParts));
      const finalPharmacyData = unifiedStock
        ? (unifiedStock.pharm.length > 0 ? unifiedStock.pharm : (legacyPharm || []))
        : legacyPharm;
      const finalSpareParts = unifiedStock
        ? (unifiedStock.parts.length > 0 ? unifiedStock.parts : (legacyParts || []))
        : legacyParts;

      const deletedTxnSet = (window.ForecasterStorageLifecycle && typeof window.ForecasterStorageLifecycle.getDeletedIds === 'function')
        ? window.ForecasterStorageLifecycle.getDeletedIds('txn')
        : new Set();
      const deletedTransferSet = (window.ForecasterStorageLifecycle && typeof window.ForecasterStorageLifecycle.getDeletedIds === 'function')
        ? window.ForecasterStorageLifecycle.getDeletedIds('transfer')
        : new Set();
      const filteredTxns = Array.isArray(transactions)
        ? transactions.filter((t) => !(t && t.id && deletedTxnSet.has(String(t.id))))
        : null;
      const filteredTransfers = Array.isArray(transfers)
        ? transfers.filter((tr) => !(tr && tr.id && deletedTransferSet.has(String(tr.id))))
        : null;

      return {
        ok: true,
        readErrors,
        vault: {
          ...(Array.isArray(finalAccounts) ? { accounts: finalAccounts } : {}),
          ...(Array.isArray(filteredTxns) ? { transactions: filteredTxns } : {}),
          ...(Array.isArray(filteredTransfers) ? { accountTransfers: filteredTransfers } : {}),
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
      if (!sbClient) return { ok: false, skipped: true, error: 'Supabase client unavailable.' };
      const ctx = await getSupabaseContext();
      if (!ctx || !ctx.orgId) {
        return {
          ok: false,
          skipped: true,
          reason: 'no_workspace_membership',
          error: 'Cloud Sync Blocked (Local Saved): Platform authority does not grant active workspace membership.'
        };
      }
      if (ctx.workspaceRole === 'viewer') {
        return {
          ok: false,
          skipped: true,
          reason: 'viewer_read_only',
          error: 'Cloud Sync Blocked (Local Saved): Viewer role has read-only access.'
        };
      }
      const session = ctx.session;
      const orgId = ctx.orgId;
      disableOfflineMode();

      const getArr = (k, mem) => {
        if (Array.isArray(mem)) return mem;
        try { const v = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return []; }
      };

      const getScopedRegistered = (storageKey) => {
        if (isStorageSecurityDemoMode() || typeof localStorage === 'undefined') return { items: [], deletedSet: new Set() };
        try {
          const rawMap = localStorage.getItem(storageKey);
          if (!rawMap) return { items: [], deletedSet: new Set() };
          const parsedMap = JSON.parse(rawMap);
          if (!parsedMap || typeof parsedMap !== 'object' || Array.isArray(parsedMap)) return { items: [], deletedSet: new Set() };
          let scopeKey = 'default';
          try {
            const u = JSON.parse(localStorage.getItem('forecaster_auth_user') || 'null');
            if (u && typeof u === 'object') {
              if (u.isDemo) return { items: [], deletedSet: new Set() };
              scopeKey = String(u.id || (u.email ? String(u.email).toLowerCase() : '') || 'default').trim() || 'default';
            }
          } catch (_) {}
          const keys = scopeKey === 'default' ? ['default'] : [scopeKey, 'default'];
          const items = [];
          const seen = new Set();
          const deletedSet = new Set();
          keys.forEach((k) => {
            if (!k || k === 'demo') return;
            const bucket = parsedMap[k];
            if (!bucket || typeof bucket !== 'object') return;
            if (Array.isArray(bucket.deletedIds)) {
              bucket.deletedIds.forEach((d) => { const s = String(d || '').trim(); if (s) deletedSet.add(s); });
            }
            if (Array.isArray(bucket.items)) {
              bucket.items.forEach((it) => {
                if (!it || typeof it !== 'object') return;
                const id = String(it.id || '').trim();
                if (!id || deletedSet.has(id) || seen.has(id)) return;
                seen.add(id);
                items.push(it);
              });
            }
          });
          return { items, deletedSet };
        } catch (_) {
          return { items: [], deletedSet: new Set() };
        }
      };

      const mergeRentalList = (legacyList, regBucket) => {
        const map = new Map();
        const delSet = regBucket.deletedSet || new Set();
        (Array.isArray(legacyList) ? legacyList : []).forEach((it) => {
          if (!it || typeof it !== 'object') return;
          const id = String(it.id || '').trim();
          if (id && delSet.has(id)) return;
          const key = id || (it.name ? `name:${String(it.name).trim().toLowerCase()}` : '');
          if (!key) return;
          map.set(key, it);
        });
        (Array.isArray(regBucket.items) ? regBucket.items : []).forEach((it) => {
          if (!it || typeof it !== 'object') return;
          const id = String(it.id || '').trim();
          if (!id || delSet.has(id)) return;
          const prev = map.get(id) || {};
          map.set(id, { ...prev, ...it, id });
        });
        return Array.from(map.values());
      };

      const rentalMem = (typeof window.getRentalInMemoryState === 'function') ? window.getRentalInMemoryState() : null;
      const rpmPropsMem = (typeof window.rpmGetProperties === 'function') ? window.rpmGetProperties() : null;
      const regProps = getScopedRegistered('pro_registered_properties_v1');
      const regContracts = getScopedRegistered('pro_registered_contracts_v1');
      const regTenants = getScopedRegistered('pro_registered_tenants_v1');
      const regReceipts = getScopedRegistered('pro_registered_receipts_v1');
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
        rentalProperties: mergeRentalList(getArr('pro_rental_properties_v1', rpmPropsMem), regProps),
        rentalContracts: mergeRentalList(getArr('pro_rental_contracts_v1', rentalMem && rentalMem.rentalContracts), regContracts),
        rentalTenants: mergeRentalList(getArr('pro_rental_tenants_v1'), regTenants),
        rentalReceipts: mergeRentalList(getArr('pro_rental_receipts_v1'), regReceipts),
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

      const deletedTxnSet = (window.ForecasterStorageLifecycle && typeof window.ForecasterStorageLifecycle.getDeletedIds === 'function')
        ? window.ForecasterStorageLifecycle.getDeletedIds('txn')
        : new Set();
      const deletedTransferSet = (window.ForecasterStorageLifecycle && typeof window.ForecasterStorageLifecycle.getDeletedIds === 'function')
        ? window.ForecasterStorageLifecycle.getDeletedIds('transfer')
        : new Set();

      const filteredTxns = (dataSrc.transactions || []).filter((t) => !(t && t.id && deletedTxnSet.has(String(t.id))));
      const filteredTransfers = (dataSrc.transfers || []).filter((tr) => !(tr && tr.id && deletedTransferSet.has(String(tr.id))));

      const accountRows = (dataSrc.accounts || []).map((a) => toPaymentAccountRow(a, orgId, uid));
      const txnRows = filteredTxns.map((t) => toTransactionRow(t, orgId, uid));

      const deleteByTombstone = async (tableName, idSet) => {
        if (!idSet || idSet.size === 0 || overrideData) return { ok: true };
        const ids = Array.from(idSet);
        const { error } = await ctx.sbClient
          .from(tableName)
          .delete()
          .in('id', ids)
          .eq('organization_id', orgId);
        if (error) {
          console.warn(`[ForecasterSupabase] deleteByTombstone (${tableName}) warning:`, error?.code || error?.name || 'SUPABASE_WARN');
          return { ok: false, error: error.message };
        }
        return { ok: true };
      };

      const primaryResults = await Promise.all([
        safeUpsertTable('accounts', accountRows),
        safeUpsertTable('transactions', txnRows),
        deleteByTombstone('transactions', deletedTxnSet)
      ]);

      const secondaryTasks = [
        safeUpsertTable('transfers', filteredTransfers.map((tr) => toTransferRow(tr, orgId, uid))),
        deleteByTombstone('transfers', deletedTransferSet),
        safeUpsertTable('stock_items', unifiedStockRows),
        safeUpsertTable('hidden_items', (dataSrc.hiddenItems || []).map((h) => toHiddenItemRow(h, orgId, uid))),
        safeUpsertTable('vehicles', (dataSrc.vehicles || []).map((v) => toVehicleRow(v, orgId, uid))),
        safeUpsertTable('vehicle_fuel', (dataSrc.fuels || []).map((f) => toVehicleFuelRow(f, orgId, uid))),
        safeUpsertTable('vehicle_maintenance', (dataSrc.maint || []).map((m) => toVehicleMaintenanceRow(m, orgId, uid))),
        safeUpsertTable('rental_properties', (dataSrc.rentalProperties || []).map((p) => toRentalPropertyRow(p, orgId, uid))),
        safeUpsertTable('rental_contracts', (dataSrc.rentalContracts || []).map((c) => toRentalContractRow(c, orgId))),
        safeUpsertTable('rental_tenants', (dataSrc.rentalTenants || []).map((t) => toRentalTenantRow(t, orgId, uid))),
        safeUpsertTable('rental_receipts', (dataSrc.rentalReceipts || []).map((r) => toRentalReceiptRow(r, orgId, uid))),
        safeUpsertTable('deposit_deductions', (dataSrc.depositDeductions || []).map((d) => toDepositDeductionRow(d, orgId, uid)))
      ];

      const secondaryResults = await Promise.all(secondaryTasks);

      const failures = [...primaryResults, ...secondaryResults].filter((r) => !r.ok).map((r) => r.error);
      try {
        if (failures.length > 0) {
          localStorage.setItem(UPLOAD_ERROR_KEY, JSON.stringify({ orgId, message: failures.join('; ') }));
          // Keep local changes marked as pending so a later pull cannot treat them as uploaded
          localStorage.setItem('forecaster_cloud_pending_changes', 'true');
        } else {
          localStorage.removeItem(UPLOAD_ERROR_KEY);
        }
      } catch (_) {}
      if (failures.length > 0) {
        console.warn('[ForecasterSupabase] syncWorkspaceToSupabase partial failure:', `TABLES_FAILED:${failures.length}`);
        return { ok: false, error: failures.join('; ') };
      }
      return { ok: true };
    },

    restoreBackupToSupabase: async function (backupData, mode = 'merge', selectedModules = ['all']) {
      const sbClient = getClient();
      if (!sbClient || !backupData || typeof backupData !== 'object') {
        return { ok: false, skipped: true, error: 'Invalid backup payload or Supabase client unavailable.' };
      }
      const ctx = await getSupabaseContext();
      if (!ctx || !ctx.orgId) {
        return {
          ok: false,
          skipped: true,
          reason: 'no_workspace_membership',
          error: 'Cloud Sync Blocked (Local Saved): Active workspace membership required before cloud restore.'
        };
      }
      if (ctx.workspaceRole === 'viewer') {
        return {
          ok: false,
          skipped: true,
          reason: 'viewer_read_only',
          error: 'Cloud Sync Blocked (Local Saved): Viewer role cannot modify cloud workspace data.'
        };
      }
      const orgId = ctx.orgId;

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
      if (Array.isArray(window._lastWhatsAppChecklistGroups) && window._lastWhatsAppChecklistGroups.length > 0) {
        const checklistItems = [];
        window._lastWhatsAppChecklistGroups.forEach((grp, gIdx) => {
          const parentName = String(grp.parentName || grp.name || 'Item');
          const cat = grp.type === 'pharmacy' ? 'Medical' : (grp.category || 'Groceries');
          const subList = Array.isArray(grp.deficientSubItems)
            ? grp.deficientSubItems.filter((s) => s && s.needsReorder !== false && Number(s.recommendedReorderQty ?? s.deficit ?? 0) > 0)
            : [];
          if (grp.hasDistinctSubItems && subList.length > 0) {
            subList.forEach((sub, sIdx) => {
              const reqQty = Math.max(1, Math.ceil(Number(sub.recommendedReorderQty ?? sub.deficit ?? 1) || 1));
              const unitCost = Number(sub.effectiveUnitCost ?? grp.price ?? 0);
              const estTotal = Number((Number(sub.estimatedReorderCost) > 0
                ? Number(sub.estimatedReorderCost)
                : reqQty * (Number.isFinite(unitCost) && unitCost > 0 ? unitCost : 0)).toFixed(2));
              checklistItems.push({
                id: `${grp.id || `item_${gIdx}`}_sub_${sIdx}_${Date.now()}`,
                parentId: grp.id || `item_${gIdx}`,
                parentName,
                subItemName: String(sub.subItemName || parentName),
                name: `${parentName} — ${String(sub.subItemName || parentName)}`,
                unit: String(sub.unit || grp.unit || 'units'),
                category: cat,
                sourceType: grp.type || 'asset',
                preferredStore: String(sub.preferredStore || grp.preferredStore || ''),
                requestedQty: reqQty,
                purchasedQty: reqQty,
                estimatedPriceEgp: estTotal,
                actualPriceEgp: estTotal,
                checked: false,
                approved: false
              });
            });
          } else {
            const def = Number(grp.deficit || 0);
            if (def > 0.01) {
              const reqQty = Math.max(1, Math.ceil(def));
              const estTotal = Number((Number(grp.estimatedCost || 0)).toFixed(2));
              checklistItems.push({
                id: grp.id || `item_${gIdx}_${Date.now()}`,
                parentName,
                name: parentName,
                unit: String(grp.unit || 'units'),
                category: cat,
                sourceType: grp.type || 'asset',
                preferredStore: String(grp.preferredStore || ''),
                requestedQty: reqQty,
                purchasedQty: reqQty,
                estimatedPriceEgp: estTotal,
                actualPriceEgp: estTotal,
                checked: false,
                approved: false
              });
            }
          }
        });
        return checklistItems;
      }

      if (Array.isArray(window._lastShoppingDeficits) && window._lastShoppingDeficits.length > 0) {
        const itemsFromDeficits = [];
        window._lastShoppingDeficits.forEach((d, idx) => {
          const parentName = String(d.name || 'Item');
          const cat = d.type === 'pharmacy' ? 'Medical' : (d.category || 'Groceries');
          const subList = Array.isArray(d.deficientSubItems)
            ? d.deficientSubItems.filter((s) => s && s.needsReorder !== false && Number(s.recommendedReorderQty ?? s.deficit ?? 0) > 0)
            : [];
          if (d.hasDistinctSubItems && subList.length > 0) {
            subList.forEach((sub, sIdx) => {
              const reqQty = Math.max(1, Math.ceil(Number(sub.recommendedReorderQty ?? sub.deficit ?? 1) || 1));
              const unitCost = Number(sub.effectiveUnitCost ?? d.price ?? 0);
              const estTotal = Number((Number(sub.estimatedReorderCost) > 0
                ? Number(sub.estimatedReorderCost)
                : reqQty * (Number.isFinite(unitCost) && unitCost > 0 ? unitCost : 0)).toFixed(2));
              itemsFromDeficits.push({
                id: `${d.id || `item_${idx}`}_sub_${sIdx}_${Date.now()}`,
                parentId: d.id || `item_${idx}`,
                parentName,
                subItemName: String(sub.subItemName || parentName),
                name: `${parentName} — ${String(sub.subItemName || parentName)}`,
                unit: String(sub.unit || d.unit || 'units'),
                category: cat,
                sourceType: d.type || 'asset',
                preferredStore: String(sub.preferredStore || d.preferredStore || ''),
                requestedQty: reqQty,
                purchasedQty: reqQty,
                estimatedPriceEgp: estTotal,
                actualPriceEgp: estTotal,
                checked: false,
                approved: false
              });
            });
          } else {
            itemsFromDeficits.push({
              id: d.id || `item_${idx}_${Date.now()}`,
              parentName,
              name: parentName,
              unit: String(d.unit || 'units'),
              category: cat,
              sourceType: d.type || 'asset',
              preferredStore: String(d.preferredStore || ''),
              requestedQty: Math.max(1, Math.ceil(Number(d.deficit || 1))),
              purchasedQty: Math.max(1, Math.ceil(Number(d.deficit || 1))),
              estimatedPriceEgp: Number((Number(d.estimatedCost || 0)).toFixed(2)),
              actualPriceEgp: Number((Number(d.estimatedCost || 0)).toFixed(2)),
              checked: false,
              approved: false
            });
          }
        });
        return itemsFromDeficits;
      }

      const items = [];
      const mergeList = [
        ...(Array.isArray(window.stockData) ? window.stockData : []).map((s) => ({ ...s, _src: 'asset' })),
        ...(Array.isArray(window.pharmacyData) ? window.pharmacyData : []).map((m) => ({ ...m, _src: 'pharmacy' }))
      ];

      mergeList.forEach((entry, idx) => {
        if (!entry || entry.isHidden) return;
        const qty = Number(entry.quantity ?? entry.currentStock ?? 0);
        const minTarget = Math.max(Number(entry.bufferLimit ?? entry.threshold ?? entry.minStock ?? 0), 3.5);
        const deficit = Math.max(0, minTarget - qty);
        if (deficit > 0.01) {
          const unitPrice = Number(entry.wac ?? entry.price ?? entry.unitPrice ?? 0);
          const reqQty = Math.max(1, Math.ceil(deficit));
          const estTotal = Number((reqQty * unitPrice).toFixed(2));
          items.push({
            id: entry.id || `chk_item_${idx}_${Date.now()}`,
            parentName: String(entry.name || 'Restock Item'),
            name: String(entry.name || 'Restock Item'),
            unit: String(entry.unit || 'units'),
            category: entry._src === 'pharmacy' ? 'Medical' : (entry.category || 'Groceries'),
            sourceType: entry._src,
            preferredStore: String(entry.preferredStore || entry.storeName || ''),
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
          console.warn('[ForecasterSupabase] Checklist cloud save notice:', err?.code || err?.name || 'SUPABASE_WARN');
        }
      }

      const baseUrl = window.location.origin + window.location.pathname;
      const publicUrl = `${baseUrl}?checklist=${encodeURIComponent(shareToken)}`;
      const totalEst = items.reduce((s, i) => s + Number(i.estimatedPriceEgp || 0), 0);

      const checklistGroups = (Array.isArray(window._lastWhatsAppChecklistGroups) && window._lastWhatsAppChecklistGroups.length > 0)
        ? window._lastWhatsAppChecklistGroups
        : (Array.isArray(window._lastShoppingDeficits) && window._lastShoppingDeficits.length > 0 ? window._lastShoppingDeficits : items);

      let summaryText = '';
      if (typeof window.buildWhatsAppShoppingChecklistText === 'function') {
        summaryText = window.buildWhatsAppShoppingChecklistText(checklistGroups, { publicUrl, maxItems: 30 });
      }
      if (!summaryText) {
        const cleanWa = (v) => String(v ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
        const lines = [
          'Forecaster Pro — Restock Shopping Checklist',
          `Items Needed (${items.length}):`,
          ...items.slice(0, 15).map((i, idx) => {
            const storeSuffix = i.preferredStore ? ` (Best: ${cleanWa(i.preferredStore)})` : '';
            const cleanUnit = cleanWa(i.unit);
            const qtyPart = cleanUnit && cleanUnit.toLowerCase() !== 'units' ? `${i.requestedQty} ${cleanUnit}` : `${i.requestedQty}`;
            return `${idx + 1}. ${cleanWa(i.name)} — ${qtyPart} (Est. EGP ${Number(i.estimatedPriceEgp || 0).toFixed(2)})${storeSuffix}`;
          }),
          items.length > 15 ? `...and ${items.length - 15} more item(s)` : '',
          `Estimated Total: EGP ${totalEst.toFixed(2)}`,
          '',
          'Tap this link to check off items & enter paid EGP prices:',
          publicUrl
        ].filter(Boolean);
        summaryText = lines.join('\n');
      }

      const waUrl = `https://wa.me/?text=${encodeURIComponent(summaryText)}`;
      this._lastChecklistSummaryText = summaryText;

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

    copyChecklistSummaryText: async function () {
      const text = document.getElementById('wa-checklist-summary-preview')?.textContent || this._lastChecklistSummaryText || '';
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        if (typeof window.triggerToast === 'function') window.triggerToast('WhatsApp checklist text copied to clipboard.', 'success');
      } catch (_) {
        if (typeof window.triggerToast === 'function') window.triggerToast('Please select and copy the preview text manually.', 'info');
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
          console.warn('[ForecasterSupabase] Public checklist RPC notice:', err?.code || err?.name || 'SUPABASE_WARN');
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
          console.warn('[ForecasterSupabase] RPC submit notice:', err?.code || err?.name || 'SUPABASE_WARN');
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

      const baseCategories = ['Groceries', 'Household Supplies', 'Personal Care', 'Medical', 'Spare Parts', 'Utilities', 'Transportation', 'Pet Supplies', 'Shopping & Clothing', 'Fees & Taxes', 'Others'];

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
                const itemCategories = (item.category && !baseCategories.includes(item.category))
                  ? [item.category, ...baseCategories]
                  : baseCategories;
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
                            ${itemCategories.map((c) => `<option value="${esc(c)}" ${c === item.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}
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
        if (typeof window.safePersistLocalKey === 'function') {
          window.safePersistLocalKey('pro_pharmacy', JSON.stringify(window.pharmacyData));
        } else {
          try { localStorage.setItem('pro_pharmacy', JSON.stringify(window.pharmacyData)); } catch (_) {}
        }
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
        if (typeof window.safePersistLocalKey === 'function') {
          window.safePersistLocalKey('pro_stock', JSON.stringify(window.stockData));
        } else {
          try { localStorage.setItem('pro_stock', JSON.stringify(window.stockData)); } catch (_) {}
        }
      }

      // 2. Log Verified Expense Transaction
      if (!Array.isArray(window.transactions)) window.transactions = [];
      const txn = {
        id: 'tx_restock_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        date: fpLocalDateKey(),
        category,
        subcategory,
        icon: category === 'Medical' ? '💊' : (category === 'Spare Parts' ? '🔧' : '🛒'),
        amount: Number(amount.toFixed(2)),
        description: `Verified Restock: ${item.name} (${qty} ${item.unit || 'units'})`,
        type: 'expense',
        accountId
      };
      window.transactions.unshift(txn);
      if (typeof window.safePersistLocalKey === 'function') {
        window.safePersistLocalKey('pro_transactions', JSON.stringify(window.transactions));
      } else {
        try { localStorage.setItem('pro_transactions', JSON.stringify(window.transactions)); } catch (_) {}
      }

      // 3. Mark item & restock_checklist row status as 'approved'
      const nowIso = new Date().toISOString();
      item.approved = true;
      item.status = 'approved';
      item.approvedAt = nowIso;
      checklist.status = 'approved';
      checklist.approved_at = nowIso;

      const updatedLocal = readLocalChecklists().map((c) => (c.share_token === shareToken ? checklist : c));
      writeLocalChecklists(updatedLocal);

      if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
        window.ForecasterCloudSync.notifyDataChanged();
      }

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
          console.warn('[ForecasterSupabase] approveRestockChecklistItem warning:', err?.code || err?.name || 'SUPABASE_WARN');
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
     * TESTER FEEDBACK MODAL
     * ----------------------------------------------------------------------- */
    openFeedbackModal: function () {
      if (typeof window !== 'undefined' && window.ForecasterAuth) {
        if (typeof window.ForecasterAuth.isDemoMode === 'function' && window.ForecasterAuth.isDemoMode()) {
          if (typeof window.triggerToast === 'function') {
            window.triggerToast('Beta feedback is disabled in Demo Mode. Sign in with your workspace or beta account to submit feedback.', 'info');
          }
          return;
        }
        try { window.ForecasterAuth.closeProfileDropdown?.(); } catch (_) {}
      }
      try { window.toggleMobileDrawer?.(false); } catch (_) {}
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
        page_context: window.location.pathname,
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
            await sbClient.from('tester_feedback').insert(
              toFeedbackRow({ ...entry, user_id: session.user.id, user_email: session.user.email })
            );
          }
        } catch (err) {
          console.warn('[ForecasterSupabase] Feedback cloud save notice:', err?.code || err?.name || 'SUPABASE_WARN');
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
            [...data.map(fromFeedbackRow), ...items].forEach((r) => { if (r && r.id) seen.set(r.id, r); });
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
