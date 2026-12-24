/**
 * ============================================================================
 * FORECASTER PRO - AUTHENTICATION, MULTI-ROLE & SUB-USER CONTROLLER
 * Handles secure user Sign Up, Login, Session Management, Role-Based Access
 * Control (Owner/Primary, Manager, Member, Viewer), Sub-User Provisioning,
 * Automated Email Dispatching, and Mandatory First-Login Password Changes.
 * ============================================================================
 */
// Calendar date (YYYY-MM-DD) in the device's local time zone. toISOString() reports the UTC day.
function fpLocalDateKey(date) {
  const d = date || new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

(function() {
  'use strict';

  const AUTH_USER_KEY = 'forecaster_auth_user';
  const AUTH_TOKEN_KEY = 'forecaster_auth_token';
  const SUPABASE_URL = 'https://uswuncpkqbxohvevrhyn.supabase.co';
  const SUPABASE_ANON_KEY = 'sb_publishable_qbq3QgRsGK1kIf3VdxTQ6Q_0eVMzlSn';
  let _directSupabaseClient = null;

  function getSupabaseAuthClient() {
    if (typeof window !== 'undefined' && window.ForecasterSupabase && typeof window.ForecasterSupabase.getClient === 'function') {
      const bridgeClient = window.ForecasterSupabase.getClient();
      if (bridgeClient) return bridgeClient;
    }
    if (typeof window !== 'undefined' && window.ForecasterSupabase && window.ForecasterSupabase.client) {
      return window.ForecasterSupabase.client;
    }
    if (!_directSupabaseClient && typeof window !== 'undefined' && window.supabase && typeof window.supabase.createClient === 'function') {
      _directSupabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      });
    }
    return _directSupabaseClient;
  }

  function disableOfflineMode() {
    if (typeof window !== 'undefined') {
      window.isOfflineMode = false;
      window.__forecasterSupabaseConnected = true;
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.disableOfflineMode === 'function') {
        window.ForecasterSupabase.disableOfflineMode();
      }
      if (window.ForecasterCloudSync) {
        if (typeof window.ForecasterCloudSync.updateUI === 'function') {
          window.ForecasterCloudSync.updateUI(false);
        }
      }
    }
    try {
      localStorage.removeItem('forecaster_offline_mode');
      localStorage.removeItem('pro_offline_mode');
    } catch (_) {}
    if (typeof document !== 'undefined') {
      const offlineBanner = document.getElementById('pwa-offline-indicator');
      if (offlineBanner) offlineBanner.classList.add('hidden');
    }
    if (typeof window !== 'undefined' && typeof window.updateHeaderSyncStatusPill === 'function') {
      window.updateHeaderSyncStatusPill();
    }
  }

  function isNetworkFetchErrorMessage(rawMsg) {
    const low = String(rawMsg || '').trim().toLowerCase();
    return (
      (typeof navigator !== 'undefined' && navigator.onLine === false) ||
      low.includes('failed to fetch') ||
      low.includes('load failed') ||
      low.includes('networkerror') ||
      low.includes('network request failed') ||
      low.includes('authretryablefetcherror') ||
      low.includes('err_connection') ||
      low.includes('fetch failed') ||
      low.includes('unable to reach the authentication service') ||
      low.includes('local offline mode')
    );
  }

  function formatFriendlyAuthError(err, fallback) {
    const raw = String(err?.message || err || '').trim();
    if (isNetworkFetchErrorMessage(raw)) {
      return 'Unable to reach the authentication service right now. Check your internet connection or preview server and try again — your local browser workspace stays available offline.';
    }
    return raw || fallback || 'Request failed. Please try again.';
  }

  const SAFE_PROFILE_COLS = 'id, email, full_name, organization_id, subscription_tier, property_role, avatar_url, legal_accepted_at';

  function normalizeWsRole(raw) {
    const low = String(raw || '').trim().toLowerCase();
    if (low === 'owner') return 'owner';
    if (low === 'manager') return 'manager';
    if (low === 'contributor' || low === 'member') return 'contributor';
    if (low === 'viewer') return 'viewer';
    return null;
  }

  async function fetchSupabaseProfileRow(sbClient, userId) {
    if (!sbClient || !userId || typeof sbClient.from !== 'function') return null;
    try {
      const { data, error } = await sbClient
        .from('profiles')
        .select(SAFE_PROFILE_COLS)
        .eq('id', userId)
        .maybeSingle();
      if (error) return null;
      return data || null;
    } catch (_) {
      return null;
    }
  }

  async function ensureSupabaseProfileRow(sbClient, sbUser, fallbackName = '', fallbackPropRole = 'tenant', fallbackOrgId = '', legalAcceptedAt = '') {
    if (!sbClient || !sbUser || !sbUser.id || typeof sbClient.from !== 'function') return null;
    try {
      const { data: existing, error: fetchError } = await sbClient
        .from('profiles')
        .select(SAFE_PROFILE_COLS)
        .eq('id', sbUser.id)
        .maybeSingle();
      if (fetchError) return null;
      const meta = sbUser.user_metadata || {};
      const resolvedLegalAcceptedAt = legalAcceptedAt || existing?.legal_accepted_at || meta.legal_accepted_at || null;
      if (existing) {
        if (resolvedLegalAcceptedAt && !existing.legal_accepted_at) {
          try {
            const { data: updated } = await sbClient
              .from('profiles')
              .update({ legal_accepted_at: resolvedLegalAcceptedAt, updated_at: new Date().toISOString() })
              .eq('id', sbUser.id)
              .select(SAFE_PROFILE_COLS)
              .maybeSingle();
            if (updated) return updated;
          } catch (_) {}
        }
        return existing;
      }

      const defaultRow = {
        id: sbUser.id,
        email: sbUser.email || '',
        full_name: fallbackName || meta.full_name || sbUser.email?.split('@')[0] || 'User',
        property_role: fallbackPropRole || meta.property_role || 'tenant',
        subscription_tier: 'Free Tier'
      };
      const candidateOrg = meta.organization_id || fallbackOrgId || '';
      if (candidateOrg) defaultRow.organization_id = candidateOrg;
      if (resolvedLegalAcceptedAt) defaultRow.legal_accepted_at = resolvedLegalAcceptedAt;
      let { data: upserted, error: upsertErr } = await sbClient
        .from('profiles')
        .upsert(defaultRow, { onConflict: 'id', ignoreDuplicates: true })
        .select(SAFE_PROFILE_COLS)
        .maybeSingle();
      if (upsertErr && defaultRow.legal_accepted_at && String(upsertErr.message || '').includes('legal_accepted_at')) {
        delete defaultRow.legal_accepted_at;
        const retryRes = await sbClient
          .from('profiles')
          .upsert(defaultRow, { onConflict: 'id', ignoreDuplicates: true })
          .select(SAFE_PROFILE_COLS)
          .maybeSingle();
        upserted = retryRes.data;
      }
      return upserted || (await fetchSupabaseProfileRow(sbClient, sbUser.id)) || defaultRow;
    } catch (_) {
      return null;
    }
  }

  async function verifyFallbackSupabaseAccess(sbClient, sbUser, prefetchedProfile = null) {
    if (typeof window !== 'undefined' && window.ForecasterSupabase && typeof window.ForecasterSupabase.verifySupabaseAccessFromServer === 'function') {
      return window.ForecasterSupabase.verifySupabaseAccessFromServer(sbUser, prefetchedProfile);
    }
    if (!sbClient || !sbUser?.id) {
      return {
        platformRole: null,
        isSuperAdmin: false,
        isAppAdmin: false,
        workspaceRole: null,
        hasWorkspaceMembership: false,
        organizationId: null,
        workspaceName: null,
        memberships: [],
        profile: prefetchedProfile
      };
    }
    const [superRes, appRes, prof, membRes] = await Promise.all([
      Promise.resolve(sbClient.rpc('is_super_admin')).catch(() => ({ data: false, error: true })),
      Promise.resolve(sbClient.rpc('is_app_admin')).catch(() => ({ data: false, error: true })),
      prefetchedProfile ? Promise.resolve(prefetchedProfile) : fetchSupabaseProfileRow(sbClient, sbUser.id),
      Promise.resolve(sbClient.from('organization_members').select('organization_id, role').eq('user_id', sbUser.id)).catch(() => ({ data: [], error: true }))
    ]);
    const isSuperAdmin = Boolean(!superRes?.error && superRes?.data === true);
    const isAppAdmin = Boolean(!appRes?.error && appRes?.data === true);
    const platformRole = isSuperAdmin ? 'super_admin' : (isAppAdmin ? 'app_admin' : null);
    const profileOrgId = prof?.organization_id ? String(prof.organization_id).trim() : null;
    const memberships = (!membRes?.error && Array.isArray(membRes?.data))
      ? membRes.data
          .map((m) => ({ organizationId: String(m.organization_id || '').trim(), role: normalizeWsRole(m.role), organizationName: null }))
          .filter((m) => m.organizationId && m.role)
      : [];
    const active = profileOrgId ? memberships.find((m) => m.organizationId === profileOrgId) || null : null;
    const hasWorkspaceMembership = Boolean(active && active.role && profileOrgId);
    return {
      platformRole,
      isSuperAdmin,
      isAppAdmin,
      workspaceRole: active ? active.role : null,
      hasWorkspaceMembership,
      organizationId: hasWorkspaceMembership ? profileOrgId : null,
      workspaceName: active?.organizationName || null,
      memberships,
      profile: prof
    };
  }

  function isElevatedRoleValue(val) {
    const low = String(val || '').trim().toLowerCase();
    return low === 'super_admin' || low === 'app_admin' || low === 'admin' || low === 'main_admin';
  }

  function mapSupabaseSessionUser(sbUser, verifiedOrProfile, fallbackName = '', fallbackPropRole = 'tenant') {
    const isVerified = Boolean(
      verifiedOrProfile &&
      typeof verifiedOrProfile === 'object' &&
      ('hasWorkspaceMembership' in verifiedOrProfile || 'platformRole' in verifiedOrProfile || 'isAppAdmin' in verifiedOrProfile)
    );
    const verified = isVerified
      ? verifiedOrProfile
      : {
          platformRole: null,
          isSuperAdmin: false,
          isAppAdmin: false,
          workspaceRole: null,
          hasWorkspaceMembership: false,
          organizationId: null,
          workspaceName: null,
          memberships: [],
          profile: verifiedOrProfile || null
        };
    const profile = verified.profile || null;
    const meta = sbUser?.user_metadata || {};
    const isSuperAdmin = Boolean(verified.isSuperAdmin === true || verified.platformRole === 'super_admin');
    const isAppAdmin = Boolean(verified.isAppAdmin === true || verified.platformRole === 'app_admin' || isSuperAdmin);
    const platformRole = isSuperAdmin ? 'super_admin' : (isAppAdmin ? 'app_admin' : null);
    const isAdmin = isSuperAdmin || isAppAdmin;
    const hasWorkspaceMembership = Boolean(verified.hasWorkspaceMembership && verified.workspaceRole && verified.organizationId);
    const workspaceRole = hasWorkspaceMembership ? verified.workspaceRole : null;
    const orgId = hasWorkspaceMembership ? verified.organizationId : null;
    const appRole = workspaceRole || (isSuperAdmin ? 'super_admin' : (isAppAdmin ? 'app_admin' : 'viewer'));
    const tier = profile?.subscription_tier || (isSuperAdmin ? 'Enterprise Tier' : 'Free Tier');

    return {
      id: sbUser.id,
      name: profile?.full_name || meta.full_name || fallbackName || sbUser.email?.split('@')[0] || 'User',
      email: profile?.email || sbUser.email || '',
      role: appRole,
      platformRole,
      workspaceRole,
      workspaceName: hasWorkspaceMembership ? (verified.workspaceName || null) : null,
      hasWorkspaceMembership,
      memberships: Array.isArray(verified.memberships) ? verified.memberships : [],
      supabaseRole: platformRole || workspaceRole || 'none',
      subscription_tier: tier,
      tier,
      isPrimary: Boolean(hasWorkspaceMembership && workspaceRole === 'owner'),
      isMainAdmin: isAdmin,
      isSuperAdmin,
      isAppAdmin,
      isAdmin,
      isDemo: false,
      organizationId: orgId,
      vaultId: orgId ? `org_${String(orgId).toLowerCase()}` : '',
      propertyRole: profile?.property_role || meta.property_role || fallbackPropRole || 'tenant',
      avatarUrl: profile?.avatar_url || '',
      legal_accepted_at: profile?.legal_accepted_at || meta.legal_accepted_at || null,
      authProvider: 'supabase'
    };
  }

  function syncSubscriptionState(userObj) {
    if (typeof window !== 'undefined' && window.ForecasterSubscription && typeof window.ForecasterSubscription.syncFromUser === 'function') {
      window.ForecasterSubscription.syncFromUser(userObj);
    }
  }

  function getStoredUser() {
    try {
      const u = localStorage.getItem(AUTH_USER_KEY);
      return u ? JSON.parse(u) : null;
    } catch (e) {
      return null;
    }
  }

  function getStoredToken() {
    try {
      return localStorage.getItem(AUTH_TOKEN_KEY) || '';
    } catch (e) {
      return '';
    }
  }

  function getInitials(name) {
    if (!name) return 'U';
    const parts = name.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function escapeHtml(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeAvatarUrl(avatarUrl) {
    if (typeof avatarUrl !== 'string') return '';
    const trimmed = avatarUrl.trim();
    if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed) && trimmed.length <= 512 * 1024) {
      return trimmed;
    }
    return '';
  }

  function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  const ROLE_CONFIG = {
    super_admin: {
      label: 'Super Admin',
      badgeClass: 'bg-purple-50 dark:bg-purple-950/70 text-purple-700 dark:text-purple-300 border-purple-300 dark:border-purple-800 shadow-xs font-black',
      icon: '🛡️',
      tagline: 'Platform Administrator & System Governance',
      description: 'Platform authority across the Master Admin Suite, user directory role & subscription tier governance, and multi-tenant system controls.',
      permissions: [
        { label: 'Master Admin Suite & User Directory', allowed: true },
        { label: 'Assign Roles & Subscription Tiers', allowed: true },
        { label: 'Approve Restock Checklists & Expenses', allowed: true },
        { label: 'Transactions, Inventory & Fleet Full Control', allowed: true },
        { label: 'System Audit Logs & Tester Feedback', allowed: true }
      ]
    },
    admin: {
      label: 'App Admin',
      badgeClass: 'bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border-indigo-300 dark:border-indigo-800 shadow-xs font-black',
      icon: '🛡️',
      tagline: 'Platform Admin Suite & Platform Governance',
      description: 'Platform-level access verified via is_app_admin(). Workspace access requires separate membership in organization_members.',
      permissions: [
        { label: 'Master Admin Suite & Directory Read', allowed: true },
        { label: 'Platform Feature & Governance Controls', allowed: true },
        { label: 'Workspace Access', allowed: false, note: 'Requires organization_members' }
      ]
    },
    app_admin: {
      label: 'App Admin',
      badgeClass: 'bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border-indigo-300 dark:border-indigo-800 shadow-xs font-black',
      icon: '🛡️',
      tagline: 'Platform Admin Suite & Platform Governance',
      description: 'Platform-level access verified via is_app_admin(). Workspace access requires separate membership in organization_members.',
      permissions: [
        { label: 'Master Admin Suite & Directory Read', allowed: true },
        { label: 'Platform Feature & Governance Controls', allowed: true },
        { label: 'Workspace Access', allowed: false, note: 'Requires organization_members' }
      ]
    },
    main_admin: {
      label: 'Main Admin',
      badgeClass: 'bg-purple-50 dark:bg-purple-950/70 text-purple-700 dark:text-purple-300 border-purple-300 dark:border-purple-800 shadow-xs font-black',
      icon: '🛡️',
      tagline: 'Master App Owner & System Administrator',
      description: 'Full authority across Website, Desktop & Mobile deployments, live version bumps, feature flags, user directories, and multi-tenant databases.',
      permissions: [
        { label: 'Master App Control Panel & Updates', allowed: true },
        { label: 'Website, Desktop & Mobile Releases', allowed: true },
        { label: 'Global Platform Feature Flags', allowed: true },
        { label: 'Create & Manage Sub-Users & Roles', allowed: true },
        { label: 'All Users & Database Vaults Access', allowed: true },
        { label: 'Maintenance Mode & Global Broadcasts', allowed: true },
        { label: 'System Audit Logs & Security Telemetry', allowed: true }
      ]
    },
    owner: {
      label: 'Primary Owner',
      badgeClass: 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
      icon: '👑',
      tagline: 'Full administrative ownership & workspace control',
      description: 'Can create sub-users, manage roles, configure payment accounts, sync cloud ledger, and manage databases.',
      permissions: [
        { label: 'Create & Manage Sub-Users', allowed: true },
        { label: 'Cloud Vault Database Sync', allowed: true },
        { label: 'Transactions (Expense, Income, Transfer)', allowed: true },
        { label: 'Payment Accounts Manager', allowed: true },
        { label: 'Inventory & Stock Management', allowed: true },
        { label: 'Vehicle Fleet Management', allowed: true },
        { label: 'Database Purge & Sandbox Reset', allowed: true }
      ]
    },
    manager: {
      label: 'Manager',
      badgeClass: 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800',
      icon: '👔',
      tagline: 'Operational & financial management access',
      description: 'Can record & edit transactions, stock, inventory, vehicles, rentals, and trigger cloud sync. Cannot manage sub-users or wipe database.',
      permissions: [
        { label: 'Create & Manage Sub-Users', allowed: false, note: 'Primary Owner only' },
        { label: 'Cloud Vault Database Sync', allowed: true },
        { label: 'Transactions (Expense, Income, Transfer)', allowed: true },
        { label: 'Payment Accounts Usage', allowed: true },
        { label: 'Inventory & Stock Management', allowed: true },
        { label: 'Vehicle Fleet Management', allowed: true },
        { label: 'Database Purge & Sandbox Reset', allowed: false, note: 'Restricted' }
      ]
    },
    contributor: {
      label: 'Contributor',
      badgeClass: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
      icon: '👤',
      tagline: 'Standard day-to-day operational data entry',
      description: 'Can record daily income, expenses, transfers, vehicle fuel & maintenance, and inventory updates.',
      permissions: [
        { label: 'Invite Workspace Members', allowed: false, note: 'Workspace Owner only' },
        { label: 'Cloud Vault Database Sync', allowed: true },
        { label: 'Transactions (Expense, Income, Transfer)', allowed: true },
        { label: 'Payment Accounts Usage', allowed: true },
        { label: 'Inventory & Stock Management', allowed: true },
        { label: 'Vehicle Fleet Management', allowed: true },
        { label: 'Database Purge & Sandbox Reset', allowed: false, note: 'Restricted' }
      ]
    },
    member: {
      label: 'Contributor',
      badgeClass: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
      icon: '👤',
      tagline: 'Standard day-to-day operational data entry',
      description: 'Can record daily income, expenses, transfers, vehicle fuel & maintenance, and inventory updates.',
      permissions: [
        { label: 'Create & Manage Sub-Users', allowed: false, note: 'Primary Owner only' },
        { label: 'Cloud Vault Database Sync', allowed: false, note: 'Managed automatically' },
        { label: 'Transactions (Expense, Income, Transfer)', allowed: true },
        { label: 'Payment Accounts Usage', allowed: true },
        { label: 'Inventory & Stock Management', allowed: true },
        { label: 'Vehicle Fleet Management', allowed: true },
        { label: 'Database Purge & Sandbox Reset', allowed: false, note: 'Restricted' }
      ]
    },
    viewer: {
      label: 'Viewer (Read-Only)',
      badgeClass: 'bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800',
      icon: '👁️',
      tagline: 'Read-only financial and reporting oversight',
      description: 'Read-only access. Can inspect analytics, dashboards, accounts, reports, and transaction logs without modifying ledger data.',
      permissions: [
        { label: 'Create & Manage Sub-Users', allowed: false, note: 'Restricted' },
        { label: 'Cloud Vault Database Sync', allowed: false, note: 'Restricted' },
        { label: 'Transactions (Expense, Income, Transfer)', allowed: false, note: 'Read-only' },
        { label: 'Payment Accounts Modification', allowed: false, note: 'Read-only' },
        { label: 'Inventory & Stock Editing', allowed: false, note: 'Read-only' },
        { label: 'Vehicle Fleet Editing', allowed: false, note: 'Read-only' },
        { label: 'Database Purge & Sandbox Reset', allowed: false, note: 'Restricted' }
      ]
    }
  };

  window.ForecasterAuth = {
    currentSubUserRole: 'member',
    activeSubUsersTab: 'create',

    getUser: function() {
      if (typeof window !== 'undefined' && window.__forecasterClientDemoMode === true && window.__forecasterClientDemoUser) {
        return window.__forecasterClientDemoUser;
      }
      return getStoredUser();
    },

    getToken: function() {
      if (typeof window !== 'undefined' && window.__forecasterClientDemoMode === true) {
        return '';
      }
      return getStoredToken();
    },

    _cookieSessionActive: false,

    isDemoMode: function() {
      if (typeof window !== 'undefined' && window.__forecasterClientDemoMode === true) return true;
      const u = this.getUser();
      return Boolean(u && u.isDemo === true);
    },

    isLoggedIn: function() {
      if (typeof window !== 'undefined' && window.__forecasterClientDemoMode === true && window.__forecasterClientDemoUser) {
        return true;
      }
      return !!(this.getUser() && (this.getToken() || this._cookieSessionActive || (typeof window !== 'undefined' && window.__forecasterSupabaseConnected)));
    },

    isSuperAdmin: function() {
      if (!this.isLoggedIn()) return false;
      const user = this.getUser();
      if (!user || user.isDemo) return false;
      if (user.authProvider === 'supabase') {
        return Boolean(user.isSuperAdmin === true || user.platformRole === 'super_admin');
      }
      return String(user.role || '').trim().toLowerCase() === 'super_admin';
    },

    hasAdminPanelAccess: function() {
      if (!this.isLoggedIn()) return false;
      const user = this.getUser();
      if (!user || user.isDemo) return false;
      if (user.authProvider === 'supabase') {
        return Boolean(
          user.isSuperAdmin === true ||
          user.isAppAdmin === true ||
          user.platformRole === 'super_admin' ||
          user.platformRole === 'app_admin' ||
          user.platformRole === 'admin'
        );
      }
      const r = String(user.role || '').trim().toLowerCase();
      return r === 'super_admin' || r === 'admin' || r === 'main_admin' || r === 'main admin';
    },

    isAdmin: function() {
      return this.hasAdminPanelAccess();
    },

    isMainAdmin: function() {
      return this.isSuperAdmin();
    },

    isEligibleBetaUser: function() {
      if (!this.isLoggedIn()) return false;
      const user = this.getUser();
      if (!user || this.isDemoMode() || user.isDemo === true) return false;
      const hasExplicitBetaFlag = Boolean(
        user.isBeta === true ||
        user.is_beta === true ||
        user.isBetaUser === true ||
        user.betaTester === true ||
        user.beta_tester === true ||
        (typeof window !== 'undefined' && window.__forecasterBetaFlags && window.__forecasterBetaFlags.enabled === true)
      );
      if (user.authProvider === 'supabase') {
        const hasPlatformRole = Boolean(
          this.isSuperAdmin() ||
          user.isAppAdmin === true ||
          user.platformRole === 'super_admin' ||
          user.platformRole === 'app_admin'
        );
        const hasVerifiedWorkspaceRole = Boolean(user.hasWorkspaceMembership && user.workspaceRole);
        return Boolean(hasPlatformRole || hasVerifiedWorkspaceRole || hasExplicitBetaFlag);
      }
      return Boolean(user.id || user.role || hasExplicitBetaFlag);
    },

    syncBetaFeedbackButtons: function() {
      if (typeof document === 'undefined') return;
      const showBeta = this.isEligibleBetaUser();
      const headerBtn = document.getElementById('header-beta-feedback-btn');
      if (headerBtn) {
        headerBtn.classList.add('hidden');
        headerBtn.classList.toggle('sm:flex', showBeta);
      }
      const mobileBtn = document.getElementById('mobile-beta-feedback-btn');
      if (mobileBtn) {
        mobileBtn.classList.toggle('hidden', !showBeta);
        mobileBtn.classList.toggle('flex', showBeta);
        mobileBtn.classList.toggle('sm:hidden', showBeta);
      }
      const profileMenuBtn = document.getElementById('profile-menu-feedback-btn');
      if (profileMenuBtn) {
        profileMenuBtn.classList.toggle('hidden', !showBeta);
      }
      const drawerBtn = document.getElementById('drawer-beta-feedback-btn');
      if (drawerBtn) {
        drawerBtn.classList.toggle('hidden', !showBeta);
      }
    },

    isPrimaryUser: function() {
      const user = this.getUser();
      if (!user) return false;
      if (user.authProvider === 'supabase') {
        return Boolean(user.hasWorkspaceMembership && user.workspaceRole === 'owner');
      }
      const r = String(user.role || '').trim().toLowerCase();
      return user.isPrimary === true || r === 'owner' || this.isSuperAdmin() || this.isAdmin();
    },

    getRole: function() {
      const user = this.getUser();
      if (!user) return null;
      if (user.authProvider === 'supabase') {
        if (user.hasWorkspaceMembership && user.workspaceRole) {
          return String(user.workspaceRole).trim().toLowerCase();
        }
        if (user.isSuperAdmin) return 'super_admin';
        if (user.isAppAdmin) return 'app_admin';
        return 'viewer';
      }
      return String(user.role || (user.isPrimary ? 'owner' : 'member')).trim().toLowerCase();
    },

    canEdit: function() {
      const user = this.getUser();
      if (user && user.authProvider === 'supabase') {
        return Boolean(user.hasWorkspaceMembership && user.workspaceRole && user.workspaceRole !== 'viewer');
      }
      const role = this.getRole();
      return role !== 'viewer';
    },

    canApproveRestock: function() {
      const user = this.getUser();
      if (user && user.authProvider === 'supabase') {
        return Boolean(user.hasWorkspaceMembership && (user.workspaceRole === 'owner' || user.workspaceRole === 'manager'));
      }
      const role = this.getRole();
      return ['super_admin', 'admin', 'main_admin', 'owner', 'manager'].includes(String(role || '').toLowerCase());
    },

    canManageAccountsAndBudgets: function() {
      const user = this.getUser();
      if (user && user.authProvider === 'supabase') {
        return Boolean(user.hasWorkspaceMembership && (user.workspaceRole === 'owner' || user.workspaceRole === 'manager'));
      }
      const role = this.getRole();
      if (!role) return true;
      return ['super_admin', 'admin', 'main_admin', 'owner', 'manager'].includes(role);
    },

    canDeleteOrRestore: function() {
      const user = this.getUser();
      if (user && user.authProvider === 'supabase') {
        return Boolean(user.hasWorkspaceMembership && (user.workspaceRole === 'owner' || user.workspaceRole === 'manager'));
      }
      const role = this.getRole();
      if (!role) return true;
      return ['super_admin', 'admin', 'main_admin', 'owner', 'manager'].includes(role);
    },

    canManageSubUsers: function() {
      return this.isPrimaryUser();
    },

    isDemoQueryEnabled: function() {
      try {
        if (typeof window === 'undefined' || !window.location || typeof window.location.search !== 'string') return false;
        const params = new URLSearchParams(window.location.search);
        return params.get('demo') === 'true';
      } catch (_) {
        return false;
      }
    },

    syncDemoLoginButtonVisibility: function() {
      const wrap = document.getElementById('auth-demo-login-wrap');
      if (!wrap) return;
      const show = !this.isLoggedIn() || this.isDemoQueryEnabled() || this.isSuperAdmin();
      wrap.classList.toggle('hidden', !show);
    },

    openAuthModal: function(tab = 'login') {
      const modal = document.getElementById('auth-modal');
      if (!modal) return;
      this.toggleAuthTab(tab);
      this.syncDemoLoginButtonVisibility();
      this.clearAuthErrors();
      modal.classList.remove('hidden');
      if (modal.style) modal.style.display = 'flex';
    },

    closeAuthModal: function() {
      const modal = document.getElementById('auth-modal');
      if (modal) {
        modal.classList.add('hidden');
        if (modal.style) modal.style.display = 'none';
      }
      this.clearAuthErrors();
    },

    clearAuthErrors: function() {
      const errEl = document.getElementById('auth-error-banner');
      if (errEl) {
        errEl.classList.add('hidden');
        errEl.classList.remove('bg-emerald-50', 'dark:bg-emerald-950/50', 'border-emerald-200', 'dark:border-emerald-800', 'text-emerald-700', 'dark:text-emerald-300');
        errEl.classList.add('bg-rose-50', 'dark:bg-rose-950/50', 'border-rose-200', 'dark:border-rose-800', 'text-rose-700', 'dark:text-rose-300');
        errEl.textContent = '';
      }
    },

    showAuthError: function(msg) {
      const friendlyMsg = formatFriendlyAuthError(msg);
      const errEl = document.getElementById('auth-error-banner');
      if (errEl) {
        errEl.classList.remove('bg-emerald-50', 'dark:bg-emerald-950/50', 'border-emerald-200', 'dark:border-emerald-800', 'text-emerald-700', 'dark:text-emerald-300');
        errEl.classList.add('bg-rose-50', 'dark:bg-rose-950/50', 'border-rose-200', 'dark:border-rose-800', 'text-rose-700', 'dark:text-rose-300');
        errEl.textContent = friendlyMsg;
        if (isNetworkFetchErrorMessage(friendlyMsg) && typeof document !== 'undefined') {
          const actionWrap = makeEl('div', 'mt-2 flex flex-wrap items-center gap-2');
          const offlineBtn = makeEl(
            'button',
            'px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-700 text-[11px] font-bold text-rose-700 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-900/40 cursor-pointer',
            'Continue Offline (Local Saved)'
          );
          offlineBtn.type = 'button';
          offlineBtn.onclick = () => this.closeAuthModal();
          actionWrap.appendChild(offlineBtn);
          errEl.appendChild(actionWrap);
        }
        errEl.classList.remove('hidden');
      } else if (typeof window.triggerToast === 'function') {
        window.triggerToast(friendlyMsg, 'error');
      }
    },

    showAuthNotice: function(msg) {
      const errEl = document.getElementById('auth-error-banner');
      if (errEl) {
        errEl.classList.remove('bg-rose-50', 'dark:bg-rose-950/50', 'border-rose-200', 'dark:border-rose-800', 'text-rose-700', 'dark:text-rose-300');
        errEl.classList.add('bg-emerald-50', 'dark:bg-emerald-950/50', 'border-emerald-200', 'dark:border-emerald-800', 'text-emerald-700', 'dark:text-emerald-300');
        errEl.textContent = msg;
        errEl.classList.remove('hidden');
      } else if (typeof window.triggerToast === 'function') {
        window.triggerToast(msg, 'info');
      }
    },

    syncRegisterSubmitState: function() {
      const consentEl = document.getElementById('register-legal-consent');
      const submitBtn = document.getElementById('auth-register-submit-btn');
      if (submitBtn) {
        submitBtn.disabled = consentEl ? !consentEl.checked : false;
      }
    },

    toggleAuthTab: function(tab) {
      const loginTabBtn = document.getElementById('auth-tab-login');
      const registerTabBtn = document.getElementById('auth-tab-register');
      const forgotTabBtn = document.getElementById('auth-tab-forgot');
      const loginForm = document.getElementById('auth-form-login');
      const registerForm = document.getElementById('auth-form-register');
      const forgotForm = document.getElementById('auth-form-forgot');
      const titleEl = document.getElementById('auth-modal-title');
      const subtitleEl = document.getElementById('auth-modal-subtitle');

      this.clearAuthErrors();
      this.syncDemoLoginButtonVisibility();

      const activeTabStyle = 'flex-1 py-2.5 text-xs font-bold border-b-2 border-blue-600 text-blue-600 dark:text-blue-400';
      const inactiveTabStyle = 'flex-1 py-2.5 text-xs font-semibold text-slate-500 hover:text-slate-700 dark:hover:text-slate-300';

      if (tab === 'register') {
        if (loginTabBtn) loginTabBtn.className = inactiveTabStyle;
        if (registerTabBtn) registerTabBtn.className = activeTabStyle;
        if (forgotTabBtn) forgotTabBtn.className = inactiveTabStyle;
        if (loginForm) loginForm.classList.add('hidden');
        if (registerForm) registerForm.classList.remove('hidden');
        if (forgotForm) forgotForm.classList.add('hidden');
        if (titleEl) titleEl.textContent = 'Create Workspace Account';
        if (subtitleEl) subtitleEl.textContent = 'Create your private workspace and invite team members after sign-up';
        this.syncRegisterSubmitState();
      } else if (tab === 'forgot') {
        if (loginTabBtn) loginTabBtn.className = inactiveTabStyle;
        if (registerTabBtn) registerTabBtn.className = inactiveTabStyle;
        if (forgotTabBtn) forgotTabBtn.className = activeTabStyle;
        if (loginForm) loginForm.classList.add('hidden');
        if (registerForm) registerForm.classList.add('hidden');
        if (forgotForm) forgotForm.classList.remove('hidden');
        if (titleEl) titleEl.textContent = 'Reset Password & Account Access';
        if (subtitleEl) subtitleEl.textContent = 'Generate an instant temporary access code to recover your account';
        const forgotEmail = document.getElementById('forgot-email');
        const loginEmail = document.getElementById('login-email');
        if (forgotEmail && loginEmail && loginEmail.value) {
          forgotEmail.value = loginEmail.value;
        }
      } else {
        if (loginTabBtn) loginTabBtn.className = activeTabStyle;
        if (registerTabBtn) registerTabBtn.className = inactiveTabStyle;
        if (forgotTabBtn) forgotTabBtn.className = inactiveTabStyle;
        if (loginForm) loginForm.classList.remove('hidden');
        if (registerForm) registerForm.classList.add('hidden');
        if (forgotForm) forgotForm.classList.add('hidden');
        if (titleEl) titleEl.textContent = 'Sign in to Forecaster Pro';
        if (subtitleEl) subtitleEl.textContent = 'Access your persistent financial workspace from any device';
      }
    },

    requestPasswordReset: async function(email) {
      try {
        this.clearAuthErrors();
        const cleanEmail = (email || '').trim().toLowerCase();
        if (!cleanEmail) {
          throw new Error('Please enter your registered account email.');
        }

        if (typeof window !== 'undefined' && window.ForecasterSupabase && window.ForecasterSupabase.isConfigured()) {
          try {
            await window.ForecasterSupabase.resetPassword(cleanEmail);
          } catch (_) {}
        }

        const res = await fetch('/api/auth/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: cleanEmail })
        });

        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Password reset request failed.');
        }

        this._lastResetEmail = cleanEmail;

        const card = document.getElementById('forgot-result-card');
        const statusEl = document.getElementById('forgot-generic-status');
        if (statusEl) {
          statusEl.textContent = data.message || 'If an account is registered with that email address, recovery instructions have been dispatched.';
        }
        if (card) {
          card.classList.remove('hidden');
          if (data.emailConfigured === false) {
            card.classList.remove('bg-emerald-50', 'dark:bg-emerald-950/50', 'border-emerald-200', 'dark:border-emerald-800');
            card.classList.add('bg-amber-50', 'dark:bg-amber-950/40', 'border-amber-200', 'dark:border-amber-800');
          } else {
            card.classList.remove('bg-amber-50', 'dark:bg-amber-950/40', 'border-amber-200', 'dark:border-amber-800');
            card.classList.add('bg-emerald-50', 'dark:bg-emerald-950/50', 'border-emerald-200', 'dark:border-emerald-800');
          }
        }

        if (typeof window.triggerToast === 'function') {
          window.triggerToast(
            data.message || 'Recovery request submitted.',
            data.emailConfigured === false ? 'warning' : 'info'
          );
        }
      } catch (err) {
        this.showAuthError(formatFriendlyAuthError(err, 'Password reset request failed.'));
      }
    },

    completePasswordReset: async function() {
      try {
        this.clearAuthErrors();
        const email = (document.getElementById('forgot-email')?.value || this._lastResetEmail || '').trim().toLowerCase();
        const temporaryPassword = document.getElementById('reset-temp-code')?.value || '';
        const newPassword = document.getElementById('reset-new-password')?.value || '';

        if (!email || !temporaryPassword || !newPassword) {
          throw new Error('Email, recovery code, and new password are required.');
        }

        const strength = this.evaluatePasswordStrength(newPassword);
        if (!strength.meetsMinimum) {
          throw new Error(strength.requirementMessage);
        }

        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, temporaryPassword, newPassword })
        });

        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Password reset failed.');
        }

        if (data.token && data.user) {
          this._cookieSessionActive = true;
          localStorage.setItem(AUTH_USER_KEY, JSON.stringify(data.user));
          localStorage.setItem(AUTH_TOKEN_KEY, data.token);
          localStorage.setItem('forecaster_is_demo', 'false');
          localStorage.removeItem('forecaster_explicit_logout');
          if (window.ForecasterCloudSync && data.user.vaultId) {
            window.ForecasterCloudSync.setVaultId(data.user.vaultId, false);
            await window.ForecasterCloudSync.pullVault(data.user.vaultId, true);
          }
          this.closeAuthModal();
          this.updateUI();
        }

        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Password reset successfully!', 'success');
        }
      } catch (err) {
        this.showAuthError(formatFriendlyAuthError(err, 'Password reset failed.'));
      }
    },

    toggleComplexityTooltip: function(tooltipId) {
      const tip = document.getElementById(tooltipId);
      if (!tip) return;
      tip.classList.toggle('hidden');
    },

    evaluatePasswordStrength: function(password) {
      const pwd = String(password || '');
      const hasLen8 = pwd.length >= 8;
      const hasLen12 = pwd.length >= 12;
      const hasUpper = /[A-Z]/.test(pwd);
      const hasLower = /[a-z]/.test(pwd);
      const hasDigit = /[0-9]/.test(pwd);
      const hasSymbol = /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/.test(pwd);

      const meetsMinimum = hasLen8 && hasUpper && hasLower && hasDigit && hasSymbol;

      let score = 0;
      if (pwd.length > 0) {
        let checks = 0;
        if (hasLen8) checks++;
        if (hasUpper && hasLower) checks++;
        if (hasDigit) checks++;
        if (hasSymbol) checks++;

        if (checks <= 1 || !hasLen8) score = 1;
        else if (checks === 2 || checks === 3) score = 2;
        else if (checks === 4 && !hasLen12) score = 3;
        else if (checks === 4 && hasLen12) score = 4;
      }

      const missing = [];
      if (!hasLen8) missing.push('8+ chars');
      if (!hasUpper) missing.push('uppercase');
      if (!hasLower) missing.push('lowercase');
      if (!hasDigit) missing.push('number');
      if (!hasSymbol) missing.push('symbol');

      return {
        score,
        meetsMinimum,
        missing,
        hasLen12,
        requirementMessage: missing.length > 0
          ? `Password requires: ${missing.join(', ')}.`
          : 'Password meets complexity requirements.'
      };
    },

    updatePasswordStrength: function(inputId, prefix) {
      const input = document.getElementById(inputId);
      const meter = document.getElementById(`${prefix}-meter`);
      const labelEl = document.getElementById(`${prefix}-label`);
      const hintEl = document.getElementById(`${prefix}-hint`);
      if (!input) return;

      const pwd = input.value || '';
      const evalRes = this.evaluatePasswordStrength(pwd);
      const score = evalRes.score;

      const palette = {
        0: { bar: 'bg-slate-200 dark:bg-slate-700', text: 'text-slate-400', label: 'Strength: Not entered', hint: 'Aim for high entropy' },
        1: { bar: 'bg-rose-500', text: 'text-rose-600 dark:text-rose-400', label: 'Strength: Weak', hint: `Add ${evalRes.missing.slice(0, 2).join(', ') || 'more length'}` },
        2: { bar: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400', label: 'Strength: Fair', hint: evalRes.missing.length ? `Missing: ${evalRes.missing.join(', ')}` : 'Add symbols or length' },
        3: { bar: 'bg-blue-500', text: 'text-blue-600 dark:text-blue-400', label: 'Strength: Good', hint: 'Use 12+ chars for max entropy' },
        4: { bar: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400', label: 'Strength: Strong (High Entropy)', hint: 'All security criteria met' }
      };

      const cfg = palette[score] || palette[0];

      for (let i = 1; i <= 4; i++) {
        const bar = document.getElementById(`${prefix}-bar-${i}`);
        if (!bar) continue;
        bar.className = `rounded-full transition-colors duration-200 ${i <= score ? cfg.bar : 'bg-slate-200 dark:bg-slate-700'}`;
      }

      if (meter) meter.setAttribute('aria-valuenow', String(score));
      if (labelEl) {
        labelEl.className = `font-bold ${cfg.text}`;
        labelEl.textContent = cfg.label;
      }
      if (hintEl) {
        hintEl.textContent = cfg.hint;
      }
    },

    togglePasswordVisibility: function(inputId, btnEl) {
      const input = document.getElementById(inputId);
      if (!input) return;
      if (input.type === 'password') {
        input.type = 'text';
        if (btnEl) btnEl.textContent = '🙈';
      } else {
        input.type = 'password';
        if (btnEl) btnEl.textContent = '👁️';
      }
    },

    login: async function(email, password) {
      try {
        this.clearAuthErrors();
        const prevUser = this.getUser();
        const cleanEmail = String(email || '').trim().toLowerCase();
        const rawPassword = String(password || '');
        if (!cleanEmail || !rawPassword) {
          throw new Error('Email and password are required.');
        }

        let data = null;
        const sbBridge = (typeof window !== 'undefined' && window.ForecasterSupabase) ? window.ForecasterSupabase : null;
        const sbClient = getSupabaseAuthClient();

        if (sbBridge && sbBridge.isConfigured()) {
          const sbRes = await sbBridge.signIn(cleanEmail, rawPassword);
          if (!sbRes || !sbRes.ok || !sbRes.user) {
            throw new Error('Unable to sign in with Supabase.');
          }
          disableOfflineMode();
          data = { ok: true, user: sbRes.user, token: sbRes.token };
        } else if (sbClient && sbClient.auth && typeof sbClient.auth.signInWithPassword === 'function') {
          const { data: sbData, error: sbError } = await sbClient.auth.signInWithPassword({
            email: cleanEmail,
            password: rawPassword
          });
          if (sbError) {
            throw new Error(sbError.message || 'Invalid email or password.');
          }
          if (!sbData?.user || !sbData?.session) {
            throw new Error('Unable to establish Supabase session.');
          }
          disableOfflineMode();
          const profile = await ensureSupabaseProfileRow(sbClient, sbData.user);
          const verified = await verifyFallbackSupabaseAccess(sbClient, sbData.user, profile);
          const mappedUser = mapSupabaseSessionUser(sbData.user, verified);
          syncSubscriptionState(mappedUser);
          data = {
            ok: true,
            token: sbData.session.access_token || '',
            user: mappedUser
          };
        } else {
          const res = await fetch('/api/auth/login', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: cleanEmail, password: rawPassword })
          });

          data = await res.json();
          if (!res.ok || !data.ok) {
            throw new Error(data.error || 'Login failed. Please check your credentials.');
          }
        }

        // Reset isolated demo state cleanly before activating real user session
        if (typeof window !== 'undefined') {
          window.__forecasterClientDemoMode = false;
          window.__forecasterClientDemoUser = null;
          window.transactions = [];
          window.accounts = [];
          window.accountTransfers = [];
          window.stockData = [];
          window.pharmacyData = [];
          window.vehicles = [];
          window.fuels = [];
          window.maint = [];
          window.budgetLimits = { income: 0, expense: 0 };
          if (typeof window.resetRentalInMemory === 'function') window.resetRentalInMemory();
          if (typeof window.rpmReset === 'function') window.rpmReset();
        }

        // Prevent cross-account snapshot leakage on shared browsers when switching accounts
        if (prevUser && prevUser.id && data.user && data.user.id !== prevUser.id) {
          localStorage.removeItem('forecaster_pre_pull_local_snapshot_v1');
          localStorage.removeItem('forecaster_pre_pull_local_snapshot_staging_v1');
          localStorage.removeItem('forecaster_pre_pull_local_snapshot_prev_v1');
        }

        this._cookieSessionActive = true;
        localStorage.setItem(AUTH_USER_KEY, JSON.stringify(data.user));
        localStorage.setItem(AUTH_TOKEN_KEY, data.token || '');
        localStorage.setItem('forecaster_is_demo', data.user.isDemo ? 'true' : 'false');
        localStorage.removeItem('forecaster_explicit_logout');

        if (!data.user.isDemo && typeof window.cleanDemoDataIfNonDemo === 'function') {
          window.cleanDemoDataIfNonDemo();
        }

        try {
          const prof = JSON.parse(localStorage.getItem('forecaster_profile_user') || '{}');
          prof.name = data.user.name;
          prof.email = data.user.email;
          prof.propertyRole = data.user.propertyRole || 'tenant';
          localStorage.setItem('forecaster_profile_user', JSON.stringify(prof));
        } catch (e) {}

        if (typeof window.applyPropertyRoleToBudgetBlueprints === 'function') {
          window.applyPropertyRoleToBudgetBlueprints();
        }
        if (typeof window.refreshRentCategoryForPropertyRole === 'function') {
          window.refreshRentCategoryForPropertyRole();
        }

        if (data.user && data.user.authProvider === 'supabase') {
          disableOfflineMode();
        }
        syncSubscriptionState(data.user);

        // Hydrate authorized local workspace data for this authenticated user
        if (typeof window.loadIntegratedDatabases === 'function') window.loadIntegratedDatabases();
        if (typeof window.loadVehicleDatabase === 'function') window.loadVehicleDatabase();
        if (typeof window.loadRentalDatabase === 'function') window.loadRentalDatabase();
        if (typeof window.rpmLoad === 'function') window.rpmLoad();
        if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
        if (typeof window.renderVehicleManagement === 'function') window.renderVehicleManagement();
        if (typeof window.renderRentalManagement === 'function') window.renderRentalManagement();
        if (typeof window.rpmRenderDropdown === 'function') window.rpmRenderDropdown();
        if (typeof window.renderAllViews === 'function') window.renderAllViews();

        // Update active user UI immediately before background cloud sync
        this.closeAuthModal();
        this.updateUI();
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
          window.dispatchEvent(new CustomEvent('forecaster:auth-changed', { detail: { user: data.user } }));
        }

        if (data.user && data.user.authProvider === 'supabase') {
          if (window.ForecasterCloudSync && data.user.hasWorkspaceMembership && data.user.vaultId) {
            window.ForecasterCloudSync.setVaultId(data.user.vaultId, false);
            await window.ForecasterCloudSync.pullVault(data.user.vaultId, false);
          } else if (window.ForecasterCloudSync) {
            window.ForecasterCloudSync.updateUI(false);
          }
          if (sbBridge && typeof sbBridge.fetchPendingRestockApprovals === 'function') {
            sbBridge.fetchPendingRestockApprovals();
          }
        } else if (window.ForecasterCloudSync && data.user && data.user.vaultId) {
          window.ForecasterCloudSync.setVaultId(data.user.vaultId, false);
          await window.ForecasterCloudSync.pullVault(data.user.vaultId, true);
        }

        if (data.mustChangePassword) {
          this.openChangePasswordModal(password);
          if (typeof window.triggerToast === 'function') {
            window.triggerToast('First-time login detected. Please change your temporary password.', 'warning');
          }
        } else {
          if (typeof window.triggerToast === 'function') {
            window.triggerToast(`Welcome back, ${data.user.name}! (${data.user.role || 'Member'})`, 'success');
          }
        }
      } catch (err) {
        this.showAuthError(formatFriendlyAuthError(err, 'Sign in failed. Please check your credentials.'));
      }
    },

    register: async function(name, email, password, confirmPassword, propertyRole = 'tenant', legalAcceptedAt = '') {
      try {
        this.clearAuthErrors();
        const cleanName = String(name || '').trim();
        const cleanEmail = String(email || '').trim().toLowerCase();
        const rawPassword = String(password || '');

        const consentEl = typeof document !== 'undefined' ? document.getElementById('register-legal-consent') : null;
        if (consentEl && !consentEl.checked && !legalAcceptedAt) {
          throw new Error('Please read and agree to the Terms of Service, Privacy Policy, and Medical & Financial Disclaimers.');
        }
        const acceptedAt = legalAcceptedAt || new Date().toISOString();

        const strength = this.evaluatePasswordStrength(rawPassword);
        if (!strength.meetsMinimum) {
          throw new Error(strength.requirementMessage);
        }

        if (rawPassword !== String(confirmPassword || '')) {
          throw new Error('Passwords do not match. Please re-enter.');
        }

        let data = null;
        const sbBridge = (typeof window !== 'undefined' && window.ForecasterSupabase) ? window.ForecasterSupabase : null;
        const sbClient = getSupabaseAuthClient();

        if (sbBridge && sbBridge.isConfigured()) {
          const sbRes = await sbBridge.signUp(cleanName, cleanEmail, rawPassword, propertyRole, acceptedAt);
          disableOfflineMode();
          if (sbRes && sbRes.requiresEmailConfirmation) {
            this.showAuthNotice('Account created! Please confirm your email from your inbox, then sign in.');
            if (typeof window.triggerToast === 'function') {
              window.triggerToast('Confirmation email sent! Verify your inbox then sign in.', 'info');
            }
            return;
          }
          if (!sbRes || !sbRes.ok || !sbRes.user) {
            throw new Error('Unable to register account with Supabase.');
          }
          data = { ok: true, user: sbRes.user, token: sbRes.token };
        } else if (sbClient && sbClient.auth && typeof sbClient.auth.signUp === 'function') {
          const orgId = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
            ? crypto.randomUUID()
            : `org-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
          const { data: sbData, error: sbError } = await sbClient.auth.signUp({
            email: cleanEmail,
            password: rawPassword,
            options: {
              data: {
                full_name: cleanName,
                property_role: propertyRole || 'tenant',
                organization_id: orgId,
                legal_accepted_at: acceptedAt
              }
            }
          });
          if (sbError) {
            throw new Error(sbError.message || 'Registration failed.');
          }
          if (!sbData?.user) {
            throw new Error('Registration did not return a user.');
          }
          disableOfflineMode();
          if (!sbData.session) {
            this.showAuthNotice('Account created! Please confirm your email from your inbox, then sign in.');
            if (typeof window.triggerToast === 'function') {
              window.triggerToast('Confirmation email sent! Verify your inbox then sign in.', 'info');
            }
            return;
          }
          const profile = await ensureSupabaseProfileRow(sbClient, sbData.user, cleanName, propertyRole, orgId, acceptedAt);
          const verified = await verifyFallbackSupabaseAccess(sbClient, sbData.user, profile);
          const mappedUser = mapSupabaseSessionUser(sbData.user, verified, cleanName, propertyRole);
          mappedUser.legal_accepted_at = mappedUser.legal_accepted_at || acceptedAt;
          syncSubscriptionState(mappedUser);
          data = {
            ok: true,
            token: sbData.session.access_token || '',
            user: mappedUser
          };
        } else {
          const res = await fetch('/api/auth/register', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: cleanName,
              email: cleanEmail,
              password: rawPassword,
              propertyRole,
              legal_accepted_at: acceptedAt
            })
          });

          data = await res.json();
          if (!res.ok || !data.ok) {
            throw new Error(data.error || 'Registration failed.');
          }
        }

        if (data?.user && !data.user.legal_accepted_at) {
          data.user.legal_accepted_at = acceptedAt;
        }

        if (typeof window !== 'undefined') {
          window.__forecasterClientDemoMode = false;
          window.__forecasterClientDemoUser = null;
          if (typeof window.resetRentalInMemory === 'function') window.resetRentalInMemory();
          if (typeof window.rpmReset === 'function') window.rpmReset();
        }

        localStorage.removeItem('forecaster_pre_pull_local_snapshot_v1');
        localStorage.removeItem('forecaster_pre_pull_local_snapshot_staging_v1');
        localStorage.removeItem('forecaster_pre_pull_local_snapshot_prev_v1');

        this._cookieSessionActive = true;
        localStorage.removeItem('forecaster_explicit_logout');
        localStorage.setItem(AUTH_USER_KEY, JSON.stringify(data.user));
        localStorage.setItem(AUTH_TOKEN_KEY, data.token || '');

        try {
          const prof = JSON.parse(localStorage.getItem('forecaster_profile_user') || '{}');
          prof.name = data.user.name;
          prof.email = data.user.email;
          prof.propertyRole = data.user.propertyRole || propertyRole;
          prof.legal_accepted_at = data.user.legal_accepted_at || acceptedAt;
          localStorage.setItem('forecaster_profile_user', JSON.stringify(prof));
        } catch (e) {}

        if (typeof window.applyPropertyRoleToBudgetBlueprints === 'function') {
          window.applyPropertyRoleToBudgetBlueprints();
        }
        if (typeof window.refreshRentCategoryForPropertyRole === 'function') {
          window.refreshRentCategoryForPropertyRole();
        }

        // Every newly registered user workspace starts 100% empty (0 accounts, 0 transactions, 0 properties, 0 vehicles, 0 inventory)
        window.transactions = [];
        window.accounts = [];
        window.accountTransfers = [];
        window.budgetLimits = {};
        window.stockData = [];
        window.pharmacyData = [];
        window.medicalCases = [];
        window.medicalDeductionLogs = [];
        window.medicalFamilyMembers = [];
        window.vehicles = [];
        window.fuels = [];
        window.maint = [];
        localStorage.setItem('pro_transactions', JSON.stringify([]));
        localStorage.setItem('pro_accounts', JSON.stringify([]));
        localStorage.setItem('pro_account_transfers', JSON.stringify([]));
        localStorage.setItem('pro_budget_limits', JSON.stringify({}));
        localStorage.setItem('pro_stock', JSON.stringify([]));
        localStorage.setItem('pro_pharmacy', JSON.stringify([]));
        localStorage.setItem('pro_medical_cases_v1', JSON.stringify([]));
        localStorage.setItem('pro_medical_deduction_logs_v1', JSON.stringify([]));
        localStorage.setItem('pro_family_members_v1', JSON.stringify([]));
        localStorage.setItem('pro_vehicles', JSON.stringify([]));
        localStorage.setItem('pro_vehicle_fuel', JSON.stringify([]));
        localStorage.setItem('pro_vehicle_maintenance', JSON.stringify([]));
        localStorage.setItem('pro_rental_properties_v1', JSON.stringify([]));
        localStorage.setItem('pro_rental_contracts_v1', JSON.stringify([]));
        localStorage.setItem('forecaster_is_demo', 'false');

        if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
        if (typeof window.renderAllViews === 'function') window.renderAllViews();

        // Update active user UI immediately before background cloud sync
        this.closeAuthModal();
        this.updateUI();
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
          window.dispatchEvent(new CustomEvent('forecaster:auth-changed', { detail: { user: data.user } }));
        }

        if (window.ForecasterCloudSync && data.user && data.user.vaultId && data.user.authProvider !== 'supabase') {
          window.ForecasterCloudSync.setVaultId(data.user.vaultId, false);
          await window.ForecasterCloudSync.pullVault(data.user.vaultId, true);
        } else if (window.ForecasterCloudSync && data.user && data.user.vaultId && data.user.authProvider === 'supabase') {
          window.ForecasterCloudSync.setVaultId(data.user.vaultId, false);
          disableOfflineMode();
        }

        if (typeof window.triggerToast === 'function') {
          window.triggerToast(data.message || `Account created! Your clean private workspace is ready.`, 'success');
        }
        if (window.ForecasterPresets && typeof window.ForecasterPresets.maybePromptAfterSignup === 'function') {
          window.ForecasterPresets.maybePromptAfterSignup(data.user);
        }
      } catch (err) {
        this.showAuthError(formatFriendlyAuthError(err, 'Registration failed. Please try again.'));
      }
    },

    enterDemoMode: function() {
      try {
        this.clearAuthErrors();
        if (typeof window !== 'undefined') {
          window.__forecasterClientDemoMode = true;
          let demoProfileOverrides = {};
          try {
            if (typeof sessionStorage !== 'undefined') {
              const rawDemoProf = sessionStorage.getItem('forecaster_demo_profile_v1');
              if (rawDemoProf) {
                const parsed = JSON.parse(rawDemoProf);
                if (parsed && typeof parsed === 'object') demoProfileOverrides = parsed;
              }
            }
          } catch (_) {}
          window.__forecasterClientDemoUser = {
            id: 'demo_explorer',
            name: demoProfileOverrides.name || 'Demo Explorer',
            email: 'demo@example.invalid',
            role: 'owner',
            isPrimary: true,
            isDemo: true,
            vaultId: 'demo-memory-sandbox',
            authProvider: 'local',
            propertyRole: ['tenant', 'landlord', 'both'].includes(demoProfileOverrides.propertyRole) ? demoProfileOverrides.propertyRole : 'both',
            avatarUrl: typeof demoProfileOverrides.avatarUrl === 'string' ? demoProfileOverrides.avatarUrl : '',
            subscription_tier: demoProfileOverrides.subscription_tier || 'Demo Sandbox'
          };
          window.transactions = [];
          window.accounts = [];
          window.accountTransfers = [];
          window.stockData = [];
          window.pharmacyData = [];
          window.medicalCases = [];
          window.medicalDeductionLogs = [];
          window.medicalFamilyMembers = [];
          window.vehicles = [];
          window.fuels = [];
          window.maint = [];
          window.budgetLimits = { income: 4500, expense: 2500 };

          if (typeof window.loadIntegratedDatabases === 'function') window.loadIntegratedDatabases();
          if (typeof window.loadSyntheticDemoVehicles === 'function') window.loadSyntheticDemoVehicles();
          if (typeof window.loadSyntheticDemoRentals === 'function') window.loadSyntheticDemoRentals();
          if (typeof window.rpmSeedDemo === 'function') window.rpmSeedDemo();
          if (typeof window.applyPropertyRoleToBudgetBlueprints === 'function') {
            window.applyPropertyRoleToBudgetBlueprints();
          }
        }

        this.closeAuthModal();
        this.updateUI();
        if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.updateUI === 'function') {
          window.ForecasterCloudSync.updateUI(false);
        }
        if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
        if (typeof window.renderRentalManagement === 'function') window.renderRentalManagement();
        if (typeof window.rpmRenderDropdown === 'function') window.rpmRenderDropdown();
        if (typeof window.renderVehicleManagement === 'function') window.renderVehicleManagement();
        if (typeof window.refreshRentCategoryForPropertyRole === 'function') {
          window.refreshRentCategoryForPropertyRole();
        } else if (typeof window.renderAllViews === 'function') {
          window.renderAllViews();
        }

        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Demo Mode active — exploring isolated synthetic sample data in memory only.', 'info');
        }
      } catch (err) {
        this.showAuthError(formatFriendlyAuthError(err, 'Unable to start Demo Mode.'));
      }
    },

    exitDemoMode: function() {
      if (typeof window !== 'undefined') {
        window.__forecasterClientDemoMode = false;
        window.__forecasterClientDemoUser = null;
        window.transactions = [];
        window.accounts = [];
        window.accountTransfers = [];
        window.budgetLimits = { income: 0, expense: 0 };
        window.stockData = [];
        window.pharmacyData = [];
        window.medicalCases = [];
        window.medicalDeductionLogs = [];
        window.medicalFamilyMembers = [];
        window.vehicles = [];
        window.fuels = [];
        window.maint = [];
        if (typeof window.resetRentalInMemory === 'function') window.resetRentalInMemory();
        if (typeof window.rpmReset === 'function') window.rpmReset();
        if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
        if (typeof window.renderVehicleManagement === 'function') window.renderVehicleManagement();
        if (typeof window.renderRentalManagement === 'function') window.renderRentalManagement();
        if (typeof window.rpmRenderDropdown === 'function') window.rpmRenderDropdown();
        if (typeof window.renderAllViews === 'function') window.renderAllViews();
      }
      this.closeProfileDropdown();
      this.updateUI();
      if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.updateUI === 'function') {
        window.ForecasterCloudSync.updateUI(false);
      }
    },

    loginDemoAccount: async function() {
      this.enterDemoMode();
    },

    logout: async function() {
      const wasDemoOnly = Boolean(typeof window !== 'undefined' && window.__forecasterClientDemoMode === true);
      if (wasDemoOnly) {
        this.exitDemoMode();
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Exited Demo Mode. All sample data cleared from memory.', 'info');
        }
        return;
      }

      try {
        const token = this.getToken();
        const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
        await fetch('/api/auth/logout', {
          method: 'POST',
          keepalive: true,
          credentials: 'same-origin',
          headers
        }).catch(() => {});
      } catch (e) {}
      this._cookieSessionActive = false;

      if (typeof window !== 'undefined' && window.ForecasterSupabase && typeof window.ForecasterSupabase.signOut === 'function') {
        try { await window.ForecasterSupabase.signOut(); } catch (_) {}
      }

      localStorage.setItem('forecaster_explicit_logout', 'true');

      if (typeof window !== 'undefined' && window.ForecasterStorageSecurity && typeof window.ForecasterStorageSecurity.purgeAllUserCaches === 'function') {
        window.ForecasterStorageSecurity.purgeAllUserCaches({ resetMemory: true });
      } else if (typeof window !== 'undefined') {
        const safeUiKeys = new Set(['pro_theme', 'forecaster_lang', 'forecaster_explicit_logout']);
        const knownKeys = [
          AUTH_USER_KEY, AUTH_TOKEN_KEY, 'forecaster_is_demo', 'forecaster_profile_user', 'forecaster_subscription_tier_v1',
          'forecaster_active_vault_id', 'forecaster_cloud_vault_id', 'forecaster_cloud_last_sync_time',
          'forecaster_cloud_pending_changes', 'forecaster_cloud_autosync_enabled', 'forecaster_cloud_upload_error',
          'forecaster_pre_pull_local_snapshot_v1', 'forecaster_pre_pull_local_snapshot_staging_v1',
          'forecaster_pre_pull_local_snapshot_prev_v1', 'forecaster_restock_checklists_v1',
          'forecaster_tester_feedback_v1', 'forecaster_offline_mode', 'forecaster_sync_queue_v1', 'forecaster_deleted_tombstones_v1', 'pro_offline_mode',
          'pro_transactions', 'pro_expenses', 'pro_income', 'pro_accounts', 'pro_account_transfers',
          'pro_budget_limits', 'pro_allocations_mode', 'pro_allocations_month',
          'pro_custom_categories', 'pro_custom_subcategories', 'pro_installment_plans_v1', 'pro_category_icon_overrides_v1', 'pro_stock', 'pro_pharmacy',
          'pro_medical_cases_v1', 'pro_medical_deduction_logs_v1', 'pro_family_members_v1',
          'pro_spare_parts', 'pro_hidden_items', 'pro_vehicles', 'pro_vehicle_fuel', 'pro_vehicle_maintenance',
          'pro_rental_properties_v1', 'pro_registered_properties_v1', 'pro_rental_contracts_v1', 'pro_registered_contracts_v1', 'pro_rental_tenants_v1', 'pro_registered_tenants_v1', 'pro_personal_rental_id_v1',
          'pro_rental_receipts_v1', 'pro_registered_receipts_v1', 'pro_rental_deposit_deductions_v1', 'pro_rental_notifications_v1',
          'pro_rental_notification_config_v1', 'pro_rental_suite_config_v1',
          'pro_notification_read_signatures_v2', 'pro_notification_read_signatures', 'pro_privacy_mask_v1'
        ];
        const toRemove = new Set(knownKeys);
        try {
          if (typeof localStorage.length === 'number' && typeof localStorage.key === 'function') {
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i);
              if (k && !safeUiKeys.has(k)) toRemove.add(k);
            }
          }
          toRemove.forEach((k) => {
            if (!safeUiKeys.has(k)) {
              try { localStorage.removeItem(k); } catch (_) {}
            }
          });
        } catch (_) {}

        try {
          if (typeof sessionStorage !== 'undefined') {
            const safeSess = new Set(['fp_sw_refresh_done_20261130']);
            const sessRemove = [];
            if (typeof sessionStorage.length === 'number' && typeof sessionStorage.key === 'function') {
              for (let i = 0; i < sessionStorage.length; i++) {
                const k = sessionStorage.key(i);
                if (k && !safeSess.has(k)) sessRemove.push(k);
              }
            }
            sessRemove.forEach((k) => { try { sessionStorage.removeItem(k); } catch (_) {} });
          }
        } catch (_) {}

        window.__forecasterClientDemoMode = false;
        window.__forecasterClientDemoUser = null;
        window.__forecasterSupabaseConnected = false;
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
        if (typeof window.resetRentalInMemory === 'function') window.resetRentalInMemory();
        if (typeof window.rpmReset === 'function') window.rpmReset();
      }

      localStorage.setItem('forecaster_explicit_logout', 'true');

      if (window.ForecasterGitHubSync && typeof window.ForecasterGitHubSync.clearCredentials === 'function') {
        try {
          window.ForecasterGitHubSync.clearCredentials({ silent: true });
        } catch (e) {}
      }

      this.closeProfileDropdown();
      this.closeChangePasswordModal();
      this.closeSubUsersModal();
      this.updateUI();
      if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.updateUI === 'function') {
        window.ForecasterCloudSync._lastSyncError = null;
        window.ForecasterCloudSync.updateUI(false);
      }

      if (typeof window.triggerToast === 'function') {
        window.triggerToast('You have been signed out and cached session data has been cleared from this browser.', 'info');
      }
    },

    syncProfileMenuActiveState: function(activeViewOverride) {
      if (typeof document === 'undefined') return;
      const profileMenu = document.getElementById('profile-dropdown-menu');
      if (!profileMenu) return;

      let activeKey = '';
      const isModalOpen = (id) => {
        const el = document.getElementById(id);
        return !!(el && !el.classList.contains('hidden') && el.style?.display !== 'none');
      };

      if (isModalOpen('main-admin-panel-modal')) {
        activeKey = 'admin';
      } else if (isModalOpen('unified-settings-modal')) {
        activeKey = 'settings';
      } else if (isModalOpen('saas-subscription-modal')) {
        activeKey = 'subscription';
      } else {
        let currentView = activeViewOverride ? String(activeViewOverride).replace(/^view-/, '') : '';
        if (!currentView) {
          const activeSection = document.querySelector('.view-section.active');
          if (activeSection && activeSection.id) {
            currentView = activeSection.id.replace(/^view-/, '');
          }
        }
        if (currentView === 'accounts') activeKey = 'accounts';
        else if (currentView === 'stock') activeKey = 'stock';
      }

      profileMenu.querySelectorAll('[data-profile-menu-item]').forEach(btn => {
        const key = btn.getAttribute('data-profile-menu-item');
        const isActive = Boolean(activeKey && key === activeKey);
        const indicator = btn.querySelector('[data-active-indicator]');
        btn.setAttribute('aria-current', isActive ? 'true' : 'false');
        if (key === 'admin') {
          btn.classList.toggle('ring-2', isActive);
          btn.classList.toggle('ring-purple-500/40', isActive);
        } else {
          btn.classList.toggle('bg-blue-50', isActive);
          btn.classList.toggle('dark:bg-blue-950/50', isActive);
          btn.classList.toggle('text-blue-700', isActive);
          btn.classList.toggle('dark:text-blue-300', isActive);
          btn.classList.toggle('ring-1', isActive);
          btn.classList.toggle('ring-blue-200', isActive);
          btn.classList.toggle('dark:ring-blue-800/70', isActive);
        }
        if (indicator) {
          indicator.classList.toggle('hidden', !isActive);
        }
      });
    },

    toggleProfileDropdown: function(event, source) {
      if (event) {
        event.preventDefault();
        event.stopPropagation();
      }
      const menu = document.getElementById('profile-dropdown-menu');
      const mobileBtn = document.getElementById('mobile-nav-profile-btn');
      const desktopBtn = document.getElementById('desktop-nav-profile-btn');
      const backdrop = document.getElementById('profile-menu-backdrop');
      if (!menu) return;

      const isHidden = menu.classList.contains('hidden') || menu.style.display === 'none' || menu.getAttribute('data-open') !== 'true';

      if (isHidden) {
        const notif = document.getElementById('notification-dropdown');
        const bell = document.getElementById('notification-bell-btn');
        if (notif) notif.classList.add('hidden');
        if (bell) bell.setAttribute('aria-expanded', 'false');
        if (typeof window !== 'undefined' && typeof window.toggleMobileDrawer === 'function') {
          try { window.toggleMobileDrawer(false); } catch (_) {}
        }

        const useDesktopAnchor = source === 'desktop' && (typeof window === 'undefined' || typeof window.innerWidth !== 'number' || window.innerWidth >= 768);
        menu.setAttribute('data-anchor', useDesktopAnchor ? 'desktop-nav' : 'mobile-bottom');
        menu.setAttribute('data-open', 'true');
        if (menu.style) {
          menu.style.top = '';
          if (useDesktopAnchor && desktopBtn && typeof desktopBtn.getBoundingClientRect === 'function') {
            try {
              const rect = desktopBtn.getBoundingClientRect();
              if (rect && rect.height > 0 && rect.bottom > 0) {
                const maxVh = (typeof window !== 'undefined' && typeof window.innerHeight === 'number') ? window.innerHeight : 800;
                const clampedTop = Math.max(8, Math.min(Math.max(8, maxVh - 180), Math.round(rect.bottom + 8)));
                menu.style.top = `${clampedTop}px`;
              }
            } catch (_) {}
          }
        }

        if (backdrop) {
          backdrop.setAttribute('data-open', 'true');
          backdrop.classList.remove('hidden');
          if (backdrop.style) backdrop.style.display = 'block';
        }

        this.syncProfileMenuActiveState();
        menu.classList.remove('hidden');
        if (menu.style) menu.style.display = 'block';

        if (mobileBtn) {
          mobileBtn.setAttribute('aria-expanded', 'true');
          mobileBtn.classList.remove('text-slate-600', 'dark:text-slate-300', 'text-slate-500', 'dark:text-slate-400');
          mobileBtn.classList.add('text-blue-600', 'dark:text-blue-400');
        }
        if (desktopBtn) {
          desktopBtn.setAttribute('aria-expanded', 'true');
          desktopBtn.classList.add('ring-2', 'ring-blue-500/30', 'text-blue-600', 'dark:text-blue-400');
        }
      } else {
        this.closeProfileDropdown();
      }
    },

    closeProfileDropdown: function() {
      const menu = document.getElementById('profile-dropdown-menu');
      const mobileBtn = document.getElementById('mobile-nav-profile-btn');
      const desktopBtn = document.getElementById('desktop-nav-profile-btn');
      const backdrop = document.getElementById('profile-menu-backdrop');
      if (menu) {
        menu.classList.add('hidden');
        if (menu.style) {
          menu.style.display = 'none';
          menu.style.top = '';
        }
        if (typeof menu.removeAttribute === 'function') {
          menu.removeAttribute('data-anchor');
          menu.removeAttribute('data-open');
        }
      }
      if (backdrop) {
        backdrop.classList.add('hidden');
        if (backdrop.style) backdrop.style.display = 'none';
        if (typeof backdrop.removeAttribute === 'function') {
          backdrop.removeAttribute('data-open');
        }
      }
      if (mobileBtn) {
        mobileBtn.setAttribute('aria-expanded', 'false');
        mobileBtn.classList.remove('text-blue-600', 'dark:text-blue-400', 'text-slate-500', 'dark:text-slate-400');
        mobileBtn.classList.add('text-slate-600', 'dark:text-slate-300');
      }
      if (desktopBtn) {
        desktopBtn.setAttribute('aria-expanded', 'false');
        desktopBtn.classList.remove('ring-2', 'ring-blue-500/30', 'text-blue-600', 'dark:text-blue-400');
      }
    },

    /* -------------------------------------------------------------------------
     * USER PROFILE & PROPERTY ROLE CONTROLLER (Tenant / Landlord / Both)
     * ------------------------------------------------------------------------- */
    selectRegisterPropertyRole: function(role) {
      const roles = ['tenant', 'landlord', 'both'];
      roles.forEach(r => {
        const lbl = document.getElementById(`reg-role-${r}-lbl`);
        const radio = document.querySelector(`input[name="register-property-role"][value="${r}"]`);
        if (lbl) {
          if (r === role) {
            lbl.className = 'cursor-pointer border-2 border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 shadow-xs ring-2 ring-blue-500/20 rounded-xl p-2.5 text-center flex flex-col items-center gap-1 transition';
            if (radio) radio.checked = true;
          } else {
            lbl.className = 'cursor-pointer border-2 border-slate-200 dark:border-slate-700 hover:border-blue-500 rounded-xl p-2.5 text-center flex flex-col items-center gap-1 transition';
          }
        }
      });
    },

    selectEditPropertyRole: function(role) {
      const roles = ['tenant', 'landlord', 'both'];
      roles.forEach(r => {
        const lbl = document.getElementById(`edit-role-${r}-lbl`);
        const radio = document.querySelector(`input[name="edit-property-role"][value="${r}"]`);
        if (lbl) {
          if (r === role) {
            lbl.className = 'cursor-pointer border-2 border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 shadow-xs ring-2 ring-blue-500/20 rounded-xl p-2.5 text-center flex flex-col items-center gap-1 transition';
            if (radio) radio.checked = true;
          } else {
            lbl.className = 'cursor-pointer border-2 border-slate-200 dark:border-slate-700 hover:border-blue-500 rounded-xl p-2.5 text-center flex flex-col items-center gap-1 transition';
          }
        }
      });
    },

    quickSetPropertyRole: async function(role) {
      const normalized = ['tenant', 'landlord', 'both'].includes(String(role || '').toLowerCase())
        ? String(role).toLowerCase()
        : 'tenant';
      try { localStorage.setItem('pro_property_role', normalized); } catch (_) {}

      const currentUser = this.getUser() || {};
      if (currentUser && typeof currentUser === 'object' && Object.keys(currentUser).length > 0) {
        currentUser.propertyRole = normalized;
        try { localStorage.setItem(AUTH_USER_KEY, JSON.stringify(currentUser)); } catch (_) {}
      }
      try {
        const prof = JSON.parse(localStorage.getItem('forecaster_profile_user') || '{}');
        prof.propertyRole = normalized;
        if (!prof.personalRentalId && currentUser.personalRentalId) {
          prof.personalRentalId = currentUser.personalRentalId;
        }
        localStorage.setItem('forecaster_profile_user', JSON.stringify(prof));
      } catch (_) {}

      if (typeof window.applyPropertyRoleToBudgetBlueprints === 'function') {
        window.applyPropertyRoleToBudgetBlueprints();
      }
      if (typeof window.refreshRentCategoryForPropertyRole === 'function') {
        window.refreshRentCategoryForPropertyRole();
      }
      if (window.ForecasterSettings && typeof window.ForecasterSettings.syncPropertyRolePills === 'function') {
        window.ForecasterSettings.syncPropertyRolePills();
      }
      try {
        window.dispatchEvent(new CustomEvent('forecaster:property-role-changed', { detail: { role: normalized } }));
      } catch (_) {}

      if (this.isLoggedIn() && !currentUser.isDemo) {
        try {
          const token = this.getToken() || '';
          const res = await fetch('/api/auth/profile', {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': token ? `Bearer ${token}` : '',
              'X-User-Email': currentUser.email || ''
            },
            body: JSON.stringify({
              name: currentUser.name || 'User',
              propertyRole: normalized,
              email: currentUser.email || '',
              avatarUrl: currentUser.avatarUrl || '',
              ...(currentUser.personalRentalId ? { personalRentalId: currentUser.personalRentalId } : {})
            })
          });
          if (res.ok) {
            const data = await res.json();
            if (data && data.ok && data.user) {
              if (!data.user.personalRentalId && currentUser.personalRentalId) {
                data.user.personalRentalId = currentUser.personalRentalId;
              }
              if (data.token) localStorage.setItem(AUTH_TOKEN_KEY, data.token);
              localStorage.setItem(AUTH_USER_KEY, JSON.stringify(data.user));
            }
          }
        } catch (_) {}
      }

      if (typeof window.triggerToast === 'function') {
        window.triggerToast(`Property role set to ${normalized.toUpperCase()}.`, 'success');
      }
    },

    _pendingAvatarUrl: null,

    openEditProfileModal: function() {
      this.closeProfileDropdown();
      const modal = document.getElementById('edit-profile-modal');
      if (!modal) return;

      const user = this.getUser() || {};
      const nameInput = document.getElementById('edit-profile-name');
      const emailInput = document.getElementById('edit-profile-email');
      const errEl = document.getElementById('edit-profile-error-banner');

      if (errEl) {
        errEl.textContent = '';
        errEl.classList.add('hidden');
      }

      if (nameInput) nameInput.value = user.name || '';
      if (emailInput) emailInput.value = user.email || '';

      this._pendingAvatarUrl = user.avatarUrl || null;
      this.updateAvatarPreview(this._pendingAvatarUrl, user.name || 'U');

      const currentRole = user.propertyRole || (typeof window.getPropertyRole === 'function' ? window.getPropertyRole() : 'tenant');
      this.selectEditPropertyRole(currentRole);

      modal.classList.remove('hidden');
      modal.style.display = 'flex';
      document.body.classList.add('overflow-hidden');
    },

    highlightSelectedPresetAvatar: function(avatarUrl) {
      if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
      const activeKey = (typeof avatarUrl === 'string' && avatarUrl.startsWith('preset:'))
        ? avatarUrl.slice('preset:'.length)
        : '';
      document.querySelectorAll('[data-preset-avatar]').forEach((btn) => {
        const isActive = Boolean(activeKey && btn.getAttribute('data-preset-avatar') === activeKey);
        btn.classList.toggle('ring-2', isActive);
        btn.classList.toggle('ring-blue-600', isActive);
        btn.classList.toggle('ring-offset-1', isActive);
        btn.classList.toggle('dark:ring-offset-slate-800', isActive);
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      });
    },

    updateAvatarPreview: function(avatarUrl, name) {
      const preview = document.getElementById('edit-profile-avatar-preview');
      if (!preview) return;

      const safeDataImage = sanitizeAvatarUrl(avatarUrl);
      if (safeDataImage) {
        preview.className = 'relative w-16 h-16 rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-800 text-white font-black text-xl flex items-center justify-center shadow-md shrink-0 border-2 border-white dark:border-slate-800';
        const img = makeEl('img', 'w-full h-full object-cover');
        img.src = safeDataImage;
        img.alt = 'Avatar';
        preview.replaceChildren(img);
      } else if (typeof avatarUrl === 'string' && avatarUrl.startsWith('preset:')) {
        const presetType = avatarUrl.replace('preset:', '');
        const presetGradients = {
          avatar_purple: 'from-purple-500 to-pink-500',
          avatar_emerald: 'from-emerald-500 to-teal-500',
          avatar_amber: 'from-amber-500 to-orange-500',
          avatar_cyan: 'from-cyan-500 to-blue-600'
        };
        const presetIcons = {
          avatar_purple: '✨',
          avatar_emerald: '🌿',
          avatar_amber: '⚡',
          avatar_cyan: '🌊'
        };
        const grad = presetGradients[presetType] || 'from-blue-600 to-indigo-600';
        const icon = presetIcons[presetType] || '👤';
        preview.className = `relative w-16 h-16 rounded-2xl overflow-hidden bg-gradient-to-tr ${grad} text-white font-black text-2xl flex items-center justify-center shadow-md shrink-0 border-2 border-white dark:border-slate-800`;
        preview.replaceChildren(makeEl('span', '', icon));
      } else {
        const initials = getInitials(name || 'User');
        preview.className = 'relative w-16 h-16 rounded-2xl overflow-hidden bg-gradient-to-tr from-blue-600 to-indigo-600 text-white font-black text-xl flex items-center justify-center shadow-md shrink-0 border-2 border-white dark:border-slate-800';
        preview.textContent = initials;
      }
      this.highlightSelectedPresetAvatar(avatarUrl);
    },

    handleAvatarFileUpload: function(event) {
      const fileInput = event && event.target ? event.target : null;
      const file = fileInput && fileInput.files && fileInput.files[0];
      if (!file) return;

      const errEl = document.getElementById('edit-profile-error-banner');
      const showUploadError = (msg) => {
        if (errEl) {
          errEl.textContent = msg;
          errEl.classList.remove('hidden');
        }
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(msg, 'error');
        }
        if (fileInput) fileInput.value = '';
      };

      const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);
      const MAX_FILE_BYTES = 5 * 1024 * 1024;
      const TARGET_MAX_DATA_URL_LEN = 180 * 1024;
      const fileType = String(file.type || '').toLowerCase();

      if (!ALLOWED_TYPES.has(fileType)) {
        showUploadError('Please upload a PNG, JPG, WebP, or GIF image (SVG is not supported).');
        return;
      }
      if (typeof file.size === 'number' && file.size > MAX_FILE_BYTES) {
        const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
        showUploadError(`Image is too large (${sizeMb} MB). Maximum allowed size is 5.00 MB.`);
        return;
      }
      if (errEl) {
        errEl.textContent = '';
        errEl.classList.add('hidden');
      }

      const reader = new FileReader();
      reader.onerror = () => {
        showUploadError('Could not read the selected image file.');
      };
      reader.onload = (e) => {
        const img = new Image();
        img.onerror = () => {
          showUploadError('The selected file could not be loaded as a valid image.');
        };
        img.onload = () => {
          try {
            const renderCompressed = (maxDim, quality) => {
              const canvas = document.createElement('canvas');
              let width = img.width || maxDim;
              let height = img.height || maxDim;
              if (width > height) {
                if (width > maxDim) {
                  height = Math.max(1, Math.round((height * maxDim) / width));
                  width = maxDim;
                }
              } else if (height > maxDim) {
                width = Math.max(1, Math.round((width * maxDim) / height));
                height = maxDim;
              }
              canvas.width = width;
              canvas.height = height;
              const ctx = canvas.getContext('2d');
              if (!ctx) return '';
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, width, height);
              ctx.drawImage(img, 0, 0, width, height);
              return canvas.toDataURL('image/jpeg', quality);
            };

            let dataUrl = renderCompressed(256, 0.84);
            if (dataUrl.length > TARGET_MAX_DATA_URL_LEN) {
              dataUrl = renderCompressed(224, 0.72);
            }
            if (dataUrl.length > TARGET_MAX_DATA_URL_LEN) {
              dataUrl = renderCompressed(160, 0.6);
            }
            const safeUrl = sanitizeAvatarUrl(dataUrl);
            if (!safeUrl) {
              showUploadError('Image compression failed or exceeded storage limits. Please choose a smaller image.');
              return;
            }
            this._pendingAvatarUrl = safeUrl;
            this.updateAvatarPreview(safeUrl);
          } catch (_) {
            showUploadError('Failed to process the selected image. Please try another file.');
          }
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
    },

    selectPresetAvatar: function(presetKey) {
      if (!/^avatar_(purple|emerald|amber|cyan)$/.test(String(presetKey || ''))) return;
      this._pendingAvatarUrl = `preset:${presetKey}`;
      this.updateAvatarPreview(this._pendingAvatarUrl);
    },

    removeProfileAvatar: function() {
      this._pendingAvatarUrl = '';
      const user = this.getUser() || {};
      this.updateAvatarPreview('', user.name || 'U');
      const fileInput = document.getElementById('edit-profile-avatar-file');
      if (fileInput) fileInput.value = '';
    },

    closeEditProfileModal: function() {
      const modal = document.getElementById('edit-profile-modal');
      if (modal) {
        modal.classList.add('hidden');
        modal.style.display = 'none';
      }
      document.body.classList.remove('overflow-hidden');
    },

    handleEditProfileSubmit: async function(e) {
      e.preventDefault();
      const nameInput = document.getElementById('edit-profile-name');
      const errEl = document.getElementById('edit-profile-error-banner');
      const name = nameInput?.value?.trim() || '';
      const propertyRole = document.querySelector('input[name="edit-property-role"]:checked')?.value || 'tenant';
      const currentUser = this.getUser() || {};
      const email = currentUser.email || '';

      if (errEl) errEl.classList.add('hidden');

      if (!name) {
        if (errEl) {
          errEl.textContent = 'Please enter your full name.';
          errEl.classList.remove('hidden');
        }
        return;
      }

      const rawAvatar = this._pendingAvatarUrl !== null ? this._pendingAvatarUrl : (currentUser.avatarUrl || '');
      const trimmedAvatar = typeof rawAvatar === 'string' ? rawAvatar.trim() : '';
      const isPresetAvatar = /^preset:avatar_(purple|emerald|amber|cyan)$/.test(trimmedAvatar);
      const safeDataAvatar = sanitizeAvatarUrl(trimmedAvatar);
      const nextAvatarUrl = trimmedAvatar === '' ? '' : (isPresetAvatar ? trimmedAvatar : safeDataAvatar);

      if (trimmedAvatar !== '' && !isPresetAvatar && !safeDataAvatar) {
        if (errEl) {
          errEl.textContent = 'Invalid avatar image format. Please choose a preset or upload a PNG/JPG/WebP/GIF image.';
          errEl.classList.remove('hidden');
        }
        return;
      }

      const notifyPropertyRoleChange = () => {
        if (typeof window.applyPropertyRoleToBudgetBlueprints === 'function') {
          window.applyPropertyRoleToBudgetBlueprints();
        }
        if (typeof window.refreshRentCategoryForPropertyRole === 'function') {
          window.refreshRentCategoryForPropertyRole();
        }
        try {
          window.dispatchEvent(new CustomEvent('forecaster:property-role-changed', { detail: { role: propertyRole } }));
        } catch (_) {}
      };

      // Demo Mode: strictly sessionStorage only (zero localStorage writes, zero network calls)
      if (this.isDemoMode()) {
        if (typeof window !== 'undefined' && window.__forecasterClientDemoUser && typeof window.__forecasterClientDemoUser === 'object') {
          window.__forecasterClientDemoUser = {
            ...window.__forecasterClientDemoUser,
            name,
            propertyRole,
            avatarUrl: nextAvatarUrl
          };
        }
        try {
          if (typeof sessionStorage !== 'undefined') {
            const prev = JSON.parse(sessionStorage.getItem('forecaster_demo_profile_v1') || '{}');
            prev.name = name;
            prev.propertyRole = propertyRole;
            prev.avatarUrl = nextAvatarUrl;
            sessionStorage.setItem('forecaster_demo_profile_v1', JSON.stringify(prev));
          }
        } catch (_) {}
        notifyPropertyRoleChange();
        this.closeEditProfileModal();
        this.updateUI();
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Demo profile updated for this session.', 'success');
        }
        return;
      }

      // Normal Mode: offline-first persistence to localStorage first
      const localUpdatedUser = {
        ...currentUser,
        name,
        propertyRole,
        avatarUrl: nextAvatarUrl
      };
      try {
        localStorage.setItem(AUTH_USER_KEY, JSON.stringify(localUpdatedUser));
      } catch (storageErr) {
        if (errEl) {
          errEl.textContent = 'Browser storage is full. Please try a smaller profile image or remove the photo.';
          errEl.classList.remove('hidden');
        }
        return;
      }
      try {
        const prof = JSON.parse(localStorage.getItem('forecaster_profile_user') || '{}');
        prof.name = name;
        prof.propertyRole = propertyRole;
        prof.avatarUrl = nextAvatarUrl;
        if (localUpdatedUser.subscription_tier) prof.subscription_tier = localUpdatedUser.subscription_tier;
        if (localUpdatedUser.personalRentalId) prof.personalRentalId = localUpdatedUser.personalRentalId;
        localStorage.setItem('forecaster_profile_user', JSON.stringify(prof));
      } catch (_) {}

      let syncedRemote = false;

      // Best-effort Supabase profile sync when signed in via Supabase
      if (
        currentUser.authProvider === 'supabase' &&
        typeof window !== 'undefined' &&
        window.ForecasterSupabase &&
        typeof window.ForecasterSupabase.updateOwnProfile === 'function'
      ) {
        try {
          const sbRes = await window.ForecasterSupabase.updateOwnProfile({
            full_name: name,
            property_role: propertyRole,
            avatar_url: nextAvatarUrl
          });
          if (sbRes && !sbRes.error && sbRes.data) {
            syncedRemote = true;
          }
        } catch (_) {}
      }

      // Best-effort local server sync when a local server auth token exists
      const token = this.getToken() || '';
      if (token) {
        try {
          const payload = {
            name,
            propertyRole,
            email,
            avatarUrl: nextAvatarUrl,
            ...(currentUser.subscription_tier ? { tier: currentUser.subscription_tier } : {}),
            ...(currentUser.personalRentalId ? { personalRentalId: currentUser.personalRentalId } : {})
          };

          const res = await fetch('/api/auth/profile', {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`,
              'X-User-Email': email
            },
            body: JSON.stringify(payload)
          });

          const data = await res.json().catch(() => ({}));
          if (res.ok && data && data.ok && data.user) {
            syncedRemote = true;
            if (data.token) {
              localStorage.setItem(AUTH_TOKEN_KEY, data.token);
            }
            if (!data.user.personalRentalId && currentUser.personalRentalId) {
              data.user.personalRentalId = currentUser.personalRentalId;
            }
            const mergedUser = {
              ...localUpdatedUser,
              ...data.user,
              avatarUrl: data.user.avatarUrl !== undefined ? data.user.avatarUrl : nextAvatarUrl,
              subscription_tier: data.user.tier || localUpdatedUser.subscription_tier || 'Free Tier'
            };
            localStorage.setItem(AUTH_USER_KEY, JSON.stringify(mergedUser));
            try {
              const prof = JSON.parse(localStorage.getItem('forecaster_profile_user') || '{}');
              prof.name = mergedUser.name;
              prof.propertyRole = mergedUser.propertyRole;
              prof.avatarUrl = mergedUser.avatarUrl || '';
              if (mergedUser.personalRentalId) prof.personalRentalId = mergedUser.personalRentalId;
              localStorage.setItem('forecaster_profile_user', JSON.stringify(prof));
            } catch (_) {}
          }
        } catch (_) {}
      }

      notifyPropertyRoleChange();
      this.closeEditProfileModal();
      this.updateUI();

      if (typeof window.triggerToast === 'function') {
        window.triggerToast(
          syncedRemote
            ? `Account updated & synced! Property role set to ${propertyRole.toUpperCase()}.`
            : `Profile saved locally! Property role set to ${propertyRole.toUpperCase()}.`,
          'success'
        );
      }
    },

    /* -------------------------------------------------------------------------
     * MANDATORY FIRST-LOGIN PASSWORD CHANGE CONTROLLER
     * ------------------------------------------------------------------------- */
    /* -------------------------------------------------------------------------
     * MANDATORY FIRST-LOGIN PASSWORD CHANGE CONTROLLER
     * ------------------------------------------------------------------------- */
    openChangePasswordModal: function(currentPassword = '') {
      this.ensureModalsInjected();
      const modal = document.getElementById('first-login-change-password-modal');
      if (!modal) return;

      const currentInput = document.getElementById('change-pass-current');
      if (currentInput) {
        if (currentPassword) {
          currentInput.value = currentPassword;
        } else {
          currentInput.value = '';
        }
      }

      const newInput = document.getElementById('change-pass-new');
      const confirmInput = document.getElementById('change-pass-confirm');
      if (newInput) newInput.value = '';
      if (confirmInput) confirmInput.value = '';
      this.updatePasswordStrength('change-pass-new', 'change-strength');

      const errEl = document.getElementById('change-pass-error-banner');
      if (errEl) {
        errEl.classList.add('hidden');
        errEl.textContent = '';
      }

      modal.classList.remove('hidden');
      modal.style.display = 'flex';
      document.body.classList.add('overflow-hidden');
    },

    closeChangePasswordModal: function() {
      const modal = document.getElementById('first-login-change-password-modal');
      if (modal) {
        modal.classList.add('hidden');
        modal.style.display = 'none';
      }
      document.body.classList.remove('overflow-hidden');
    },

    handleChangePasswordSubmit: async function(e) {
      e.preventDefault();
      const currentPassword = document.getElementById('change-pass-current')?.value || '';
      const newPassword = document.getElementById('change-pass-new')?.value || '';
      const confirmPassword = document.getElementById('change-pass-confirm')?.value || '';
      const errEl = document.getElementById('change-pass-error-banner');

      if (errEl) errEl.classList.add('hidden');

      const strength = this.evaluatePasswordStrength(newPassword);
      if (!strength.meetsMinimum) {
        if (errEl) {
          errEl.textContent = strength.requirementMessage;
          errEl.classList.remove('hidden');
        }
        return;
      }

      if (newPassword !== confirmPassword) {
        if (errEl) {
          errEl.textContent = 'Passwords do not match. Please re-enter.';
          errEl.classList.remove('hidden');
        }
        return;
      }

      try {
        const token = this.getToken();
        const user = this.getUser();
        const email = user?.email || '';
        const res = await fetch('/api/auth/change-password', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({ currentPassword, newPassword, email })
        });

        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Failed to update password.');
        }

        // Update local session & fresh token
        if (data.token) {
          localStorage.setItem(AUTH_TOKEN_KEY, data.token);
        }
        localStorage.setItem(AUTH_USER_KEY, JSON.stringify(data.user));
        this.closeChangePasswordModal();
        this.updateUI();

        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Password permanently updated! Welcome to Forecaster Pro.', 'success');
        }
      } catch (err) {
        if (errEl) {
          errEl.textContent = err.message;
          errEl.classList.remove('hidden');
        }
      }
    },

    /* -------------------------------------------------------------------------
     * WORKSPACE TEAM & RBAC ACCESS MODAL (Supabase Verified RBAC)
     * ------------------------------------------------------------------------- */
    openSubUsersModal: function(initialTab = 'access') {
      const user = this.getUser();
      const isSupabase = Boolean(user && user.authProvider === 'supabase' && !user.isDemo);
      if (!this.isLoggedIn() || (!isSupabase && !this.isPrimaryUser())) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Sign in to manage workspace access and team members.', 'error');
        }
        return;
      }

      this.closeProfileDropdown();
      if (typeof window.toggleMobileDrawer === 'function') {
        window.toggleMobileDrawer(false);
      }

      this.ensureModalsInjected();
      const modal = document.getElementById('sub-users-modal');
      if (!modal) return;

      modal.classList.remove('hidden');
      modal.style.display = 'flex';
      document.body.classList.add('overflow-hidden');

      const safeTab = initialTab === 'list' ? 'list' : 'access';
      this.switchSubUsersTab(safeTab);
      this.renderWorkspaceAccessControls();
      this.loadSubUsers();
    },

    closeSubUsersModal: function() {
      const modal = document.getElementById('sub-users-modal');
      if (modal) {
        modal.classList.add('hidden');
        modal.style.display = 'none';
      }
      document.body.classList.remove('overflow-hidden');
    },

    switchSubUsersTab: function(tab) {
      const safeTab = tab === 'list' ? 'list' : 'access';
      this.activeSubUsersTab = safeTab;

      const tabs = ['access', 'list'];
      tabs.forEach(t => {
        const pane = document.getElementById(`sub-users-tab-pane-${t}`);
        const btn = document.getElementById(`sub-users-tab-btn-${t}`);
        if (pane) pane.classList.toggle('hidden', t !== safeTab);
        if (btn) {
          if (t === safeTab) {
            btn.className = 'px-2 sm:px-4 py-2 text-xs font-bold rounded-xl bg-blue-600 text-white shadow-xs flex items-center justify-center gap-1.5 transition cursor-pointer text-center whitespace-nowrap min-w-0';
          } else {
            btn.className = 'px-2 sm:px-4 py-2 text-xs font-semibold rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 flex items-center justify-center gap-1.5 transition cursor-pointer text-center whitespace-nowrap min-w-0';
          }
        }
      });

      if (safeTab === 'list') {
        this.loadSubUsers();
      } else {
        this.renderWorkspaceAccessControls();
      }
    },

    loadSubUsers: async function() {
      const listEl = document.getElementById('sub-users-list');
      const countBadge = document.getElementById('sub-users-count-badge');
      if (!listEl) return;

      const user = this.getUser();
      const sbBridge = (typeof window !== 'undefined' && window.ForecasterSupabase) ? window.ForecasterSupabase : null;

      if (!user || user.authProvider !== 'supabase' || !sbBridge || !sbBridge.isConfigured()) {
        if (countBadge) countBadge.textContent = '0';
        const infoCard = makeEl('div', 'text-center py-8 px-4 border border-dashed border-slate-200 dark:border-slate-700 rounded-2xl bg-slate-50/50 dark:bg-slate-900/20');
        infoCard.appendChild(makeEl('p', 'text-xs font-bold text-slate-700 dark:text-slate-200', 'Supabase Session Required'));
        infoCard.appendChild(makeEl('p', 'text-[11px] text-slate-500 dark:text-slate-400 mt-1', 'Verified workspace team rosters are loaded directly from organization_members.'));
        listEl.replaceChildren(infoCard);
        return;
      }

      const verifiedOrgId = user.hasWorkspaceMembership ? String(user.organizationId || user.vaultId || '').trim() : '';
      if (!verifiedOrgId) {
        if (countBadge) countBadge.textContent = '0';
        const blocked = makeEl('div', 'p-4 rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold', 'Cloud Sync Blocked (Local Saved): No active organization_members membership found for your workspace.');
        listEl.replaceChildren(blocked);
        return;
      }

      listEl.replaceChildren(makeEl('div', 'text-center py-8 text-xs text-slate-400', 'Loading verified workspace members...'));

      try {
        const res = await sbBridge.fetchOrganizationMembersForOwner(verifiedOrgId);
        if (res && res.error) {
          throw new Error(res.error);
        }
        const members = Array.isArray(res?.members) ? res.members : [];
        if (countBadge) countBadge.textContent = String(members.length);

        if (members.length === 0) {
          const emptyCard = makeEl('div', 'text-center py-8 px-4 border border-dashed border-slate-200 dark:border-slate-700 rounded-2xl bg-slate-50/50 dark:bg-slate-900/20');
          emptyCard.appendChild(makeEl('span', 'text-2xl block mb-1.5', '👥'));
          emptyCard.appendChild(makeEl('p', 'text-xs font-extrabold text-slate-800 dark:text-slate-200', 'No verified workspace members found'));
          listEl.replaceChildren(emptyCard);
          return;
        }

        const container = makeEl('div', 'space-y-2');
        members.forEach((m) => {
          const roleKey = String(m.role || 'viewer').toLowerCase();
          const roleCfg = ROLE_CONFIG[roleKey] || ROLE_CONFIG.viewer;
          const displayName = m.fullName || m.email || m.userId || 'Member';
          const row = makeEl('div', 'p-3.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200/90 dark:border-slate-700/80 rounded-2xl flex items-center justify-between gap-3');

          const leftWrap = makeEl('div', 'flex items-center gap-3 min-w-0');
          const avatarDiv = makeEl('div', 'w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white font-extrabold text-xs flex items-center justify-center shrink-0', getInitials(displayName));
          const infoWrap = makeEl('div', 'min-w-0');
          infoWrap.appendChild(makeEl('p', 'text-xs font-extrabold text-slate-900 dark:text-white truncate', displayName));
          if (m.email) {
            infoWrap.appendChild(makeEl('p', 'text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate', m.email));
          }
          leftWrap.append(avatarDiv, infoWrap);

          const roleBadge = makeEl(
            'span',
            `inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap shrink-0 ${roleCfg.badgeClass}`,
            `${roleCfg.icon} ${roleKey}`
          );

          row.append(leftWrap, roleBadge);
          container.appendChild(row);
        });

        listEl.replaceChildren(container);
      } catch (err) {
        if (countBadge) countBadge.textContent = '0';
        const isNonOwner = user.workspaceRole !== 'owner';
        listEl.replaceChildren(
          makeEl(
            'div',
            isNonOwner
              ? 'p-4 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/40 border border-slate-200 dark:border-slate-700 rounded-xl font-medium'
              : 'p-3 text-xs text-rose-600 bg-rose-50 dark:bg-rose-950/40 rounded-xl font-semibold',
            isNonOwner
              ? 'Workspace member directory details are visible to verified workspace owners only.'
              : (err?.message || 'Failed to load verified workspace members')
          )
        );
      }
    },

    /* -------------------------------------------------------------------------
     * MASTER MAIN ADMIN SUITE & CONTROL PANEL
     * Centralized cross-platform releases, live system updates, feature flags,
     * user account governance, database vault resets, telemetry, and audit logs.
     * ------------------------------------------------------------------------- */
    openMainAdminPanel: function(tab = 'overview') {
      if (!this.hasAdminPanelAccess()) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Access restricted: Admin or Super Admin privileges required.', 'error');
        }
        return;
      }

      this.closeProfileDropdown();
      if (typeof window.toggleMobileDrawer === 'function') {
        window.toggleMobileDrawer(false);
      }

      const modal = document.getElementById('main-admin-panel-modal');
      if (!modal) return;

      modal.classList.remove('hidden');
      modal.style.display = 'flex';
      document.body.classList.add('overflow-hidden');

      this.switchAdminTab(tab);
      this.loadAdminDashboard();
      this.syncProfileMenuActiveState();
    },

    closeMainAdminPanel: function() {
      const modal = document.getElementById('main-admin-panel-modal');
      if (modal) {
        modal.classList.add('hidden');
        modal.style.display = 'none';
      }
      document.body.classList.remove('overflow-hidden');
      this.syncProfileMenuActiveState();
    },

    switchAdminTab: function(tab) {
      if (!this.hasAdminPanelAccess()) {
        this.closeMainAdminPanel();
        return;
      }
      this.activeAdminTab = tab;
      const tabs = ['overview', 'releases', 'features', 'sync', 'users', 'audit', 'feedback'];

      tabs.forEach(t => {
        const pane = document.getElementById(`admin-tab-pane-${t}`);
        const btn = document.getElementById(`admin-tab-btn-${t}`);
        if (pane) pane.classList.toggle('hidden', t !== tab);
        if (btn) {
          if (t === tab) {
            btn.className = 'px-2.5 sm:px-3 py-2 text-xs font-bold rounded-xl bg-purple-600 text-white shadow-xs flex items-center justify-center gap-1.5 transition cursor-pointer text-center';
          } else {
            btn.className = 'px-2.5 sm:px-3 py-2 text-xs font-semibold rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 flex items-center justify-center gap-1.5 transition cursor-pointer text-center';
          }
        }
      });

      if (tab === 'sync') {
        if (window.ForecasterSettings && typeof window.ForecasterSettings.mountSharedSyncPanel === 'function') {
          window.ForecasterSettings.mountSharedSyncPanel('admin');
        }
        if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.updateUI === 'function') {
          window.ForecasterCloudSync.updateUI(false);
        }
        if (window.ForecasterGitHubSync && typeof window.ForecasterGitHubSync.populateForm === 'function') {
          window.ForecasterGitHubSync.populateForm();
        }
      }

      if (tab === 'overview' || tab === 'sync') {
        if (window.ForecasterStorageUI && typeof window.ForecasterStorageUI.render === 'function') {
          window.ForecasterStorageUI.render();
        }
      }

      if (tab === 'feedback' && typeof window !== 'undefined' && window.ForecasterSupabase && typeof window.ForecasterSupabase.renderAdminFeedbackList === 'function') {
        window.ForecasterSupabase.renderAdminFeedbackList();
      }

      if (tab === 'overview' || tab === 'releases' || tab === 'sync' || tab === 'users' || tab === 'audit') {
        if (!this._adminDashboardLoaded) {
          this.loadAdminDashboard();
        }
      }
    },

    loadAdminDashboard: async function() {
      if (!this.hasAdminPanelAccess()) return;
      try {
        const activeUser = this.getUser();
        const token = this.getToken();
        let data = null;

        if (activeUser && (activeUser.authProvider === 'supabase' || !token) && this.hasAdminPanelAccess()) {
          const sbClient = getSupabaseAuthClient();
          const sbBridge = (typeof window !== 'undefined' && window.ForecasterSupabase) ? window.ForecasterSupabase : null;
          if (!sbClient) throw new Error('Supabase client unavailable.');
          const [profRows, txnRes, auditRes] = await Promise.all([
            sbBridge && typeof sbBridge.fetchAllProfiles === 'function'
              ? sbBridge.fetchAllProfiles()
              : sbClient.from('profiles').select(SAFE_PROFILE_COLS).limit(500).then(r => { if (r.error) throw new Error(r.error.message); return r.data || []; }),
            Promise.resolve(sbClient.from('transactions').select('id', { count: 'exact', head: true })).catch(() => ({ count: 0 })),
            Promise.resolve(sbClient.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(100)).catch(() => ({ data: [] }))
          ]);

          const profileRows = Array.isArray(profRows) ? profRows : [];
          const orgSet = new Set(profileRows.map(p => p.organization_id).filter(Boolean));
          const mappedUsers = profileRows.map(p => ({
            id: p.id,
            name: p.full_name || p.email?.split('@')[0] || 'User',
            email: p.email || '',
            role: 'member',
            tier: p.subscription_tier || 'Free Tier',
            subscription_tier: p.subscription_tier || 'Free Tier',
            isMainAdmin: false,
            isSupabaseProfile: true,
            status: 'active',
            vaultId: p.organization_id ? `org_${String(p.organization_id).toLowerCase()}` : 'No Active Workspace',
            transactionCount: 0,
            accountCount: 0,
            activeSessionsCount: 0
          }));

          const auditRows = Array.isArray(auditRes?.data) ? auditRes.data.map(a => ({
            id: a.id,
            action: a.action || 'EVENT',
            actor: a.actor_email || a.actor_id || 'System',
            details: typeof a.details === 'string' ? a.details : JSON.stringify(a.details || {}),
            timestamp: a.created_at || new Date().toISOString()
          })) : [];

          data = {
            ok: true,
            telemetry: {
              totalUsers: mappedUsers.length,
              totalVaults: orgSet.size,
              totalTransactions: Number(txnRes?.count || 0),
              uptimeSeconds: 0,
              dbSizeBytes: 0,
              activeTokensCount: 1,
              outboxCount: 0,
              memoryRssMb: 0
            },
            environmentStatus: {
              emailConfigured: true,
              registrationsAllowed: true,
              maintenanceActive: false,
              demoModeEnabled: false
            },
            systemConfig: {
              platforms: {
                web: { version: '2.5.0', minSupportedVersion: '2.0.0', channel: 'supabase' },
                desktop: { version: '2.5.0', minSupportedVersion: '2.0.0', channel: 'supabase' },
                mobile: { version: '2.5.0', minSupportedVersion: '2.0.0', channel: 'supabase' }
              }
            },
            users: mappedUsers,
            auditLogs: auditRows,
            outbox: []
          };
        } else {
          if (!token) return;

          const res = await fetch('/api/admin/dashboard', {
            headers: { 'Authorization': `Bearer ${token}` }
          });

          if (!res.ok) {
            if (res.status === 403) {
              throw new Error('Access forbidden: Master Main Admin privileges required.');
            }
            throw new Error('Failed to load admin telemetry dashboard.');
          }

          data = await res.json();
          if (!data || !data.ok) throw new Error(data?.error || 'Failed to load admin data');
        }

        this._adminDashboardLoaded = true;
        this._adminData = data;
        this._adminUsers = data.users || [];
        this._adminAuditLogs = data.auditLogs || [];
        this._adminOutbox = data.outbox || [];

        // 1. Populate Overview KPIs
        const kpiUsers = document.getElementById('admin-kpi-users');
        const kpiVaults = document.getElementById('admin-kpi-vaults');
        const kpiTxns = document.getElementById('admin-kpi-txns');
        const kpiUptime = document.getElementById('admin-kpi-uptime');
        const kpiDbSize = document.getElementById('admin-kpi-dbsize');
        const kpiTokens = document.getElementById('admin-kpi-tokens');
        const kpiOutbox = document.getElementById('admin-kpi-outbox');
        const kpiMemory = document.getElementById('admin-kpi-memory');

        if (kpiUsers) kpiUsers.textContent = (data.telemetry?.totalUsers || 0).toLocaleString();
        if (kpiVaults) kpiVaults.textContent = (data.telemetry?.totalVaults || 0).toLocaleString();
        if (kpiTxns) kpiTxns.textContent = (data.telemetry?.totalTransactions || 0).toLocaleString();
        
        if (kpiUptime) {
          const upSec = data.telemetry?.uptimeSeconds || 0;
          const h = Math.floor(upSec / 3600);
          const m = Math.floor((upSec % 3600) / 60);
          kpiUptime.textContent = `${h}h ${m}m`;
        }

        if (kpiDbSize) {
          const bytes = data.telemetry?.dbSizeBytes || 0;
          kpiDbSize.textContent = bytes > 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : `${Math.round(bytes / 1024)} KB`;
        }

        if (kpiTokens) kpiTokens.textContent = (data.telemetry?.activeTokensCount || 0).toString();
        if (kpiOutbox) kpiOutbox.textContent = (data.telemetry?.outboxCount || 0).toString();
        if (kpiMemory) kpiMemory.textContent = `${data.telemetry?.memoryRssMb || 0} MB`;

        if (window.ForecasterStorageUI) {
          if (typeof window.ForecasterStorageUI.setServerTelemetry === 'function') {
            window.ForecasterStorageUI.setServerTelemetry(data.telemetry || {});
          }
          if (typeof window.ForecasterStorageUI.render === 'function') {
            window.ForecasterStorageUI.render();
          }
        }

        // 1b. Security Readiness Strip
        const envSt = data.environmentStatus || {};
        const envEmailEl = document.getElementById('admin-env-email');
        const envSmtpBtn = document.getElementById('admin-env-smtp-btn');
        const envRegEl = document.getElementById('admin-env-registrations');
        const envMaintEl = document.getElementById('admin-env-maintenance');
        const envDemoEl = document.getElementById('admin-env-demo');

        if (envEmailEl) {
          if (envSt.emailConfigured) {
            envEmailEl.textContent = '✓ Configured';
            envEmailEl.className = 'text-xs font-extrabold text-emerald-600 dark:text-emerald-400 truncate';
          } else {
            envEmailEl.textContent = '⚠ Not Configured';
            envEmailEl.className = 'text-xs font-extrabold text-amber-600 dark:text-amber-400 truncate';
          }
        }
        if (envSmtpBtn) {
          envSmtpBtn.textContent = envSt.emailConfigured ? 'Edit SMTP →' : 'Configure →';
        }
        if (envRegEl) {
          const open = envSt.registrationsAllowed !== false;
          envRegEl.textContent = open ? '✓ Public Open' : '🔒 Invite Only';
          envRegEl.className = open ? 'text-xs font-extrabold text-emerald-600 dark:text-emerald-400' : 'text-xs font-extrabold text-amber-600 dark:text-amber-400';
        }
        if (envMaintEl) {
          envMaintEl.textContent = envSt.maintenanceActive ? '🚧 Maintenance On' : '✓ Live Online';
          envMaintEl.className = envSt.maintenanceActive ? 'text-xs font-extrabold text-amber-600 dark:text-amber-400' : 'text-xs font-extrabold text-emerald-600 dark:text-emerald-400';
        }
        if (envDemoEl) {
          envDemoEl.textContent = envSt.demoModeEnabled ? 'Enabled' : 'Disabled';
          envDemoEl.className = envSt.demoModeEnabled ? 'text-xs font-extrabold text-blue-600 dark:text-blue-400' : 'text-xs font-extrabold text-slate-600 dark:text-slate-300';
        }

        // 2. Platform Status Cards
        const platforms = data.systemConfig?.platforms || {};
        ['web', 'desktop', 'mobile'].forEach(p => {
          const cfg = platforms[p] || {};
          const verEl = document.getElementById(`admin-platform-${p}-ver`);
          const minEl = document.getElementById(`admin-platform-${p}-min`);
          const chanEl = document.getElementById(`admin-platform-${p}-channel`);
          const timeEl = document.getElementById(`admin-platform-${p}-time`);

          if (verEl) verEl.textContent = `v${cfg.version || '2.5.0'}`;
          if (minEl) minEl.textContent = `v${cfg.minSupportedVersion || '2.0.0'}`;
          if (chanEl) {
            chanEl.textContent = (cfg.channel || 'production').toUpperCase();
          }
          if (timeEl && cfg.lastReleasedAt) {
            timeEl.textContent = 'Updated ' + new Date(cfg.lastReleasedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
          }
        });

        // 3. Maintenance & Broadcast Forms
        const maintToggle = document.getElementById('admin-maint-toggle');
        const maintMsg = document.getElementById('admin-maint-message');
        if (maintToggle) maintToggle.checked = !!data.systemConfig?.maintenanceMode?.enabled;
        if (maintMsg && data.systemConfig?.maintenanceMode?.message) {
          maintMsg.value = data.systemConfig.maintenanceMode.message;
        }

        const bcastToggle = document.getElementById('admin-broadcast-toggle');
        const bcastType = document.getElementById('admin-broadcast-type');
        const bcastMsg = document.getElementById('admin-broadcast-message');
        const bcastLink = document.getElementById('admin-broadcast-link');
        if (bcastToggle) bcastToggle.checked = !!data.systemConfig?.broadcastNotice?.enabled;
        if (bcastType) bcastType.value = data.systemConfig?.broadcastNotice?.type || 'info';
        if (bcastMsg) bcastMsg.value = data.systemConfig?.broadcastNotice?.message || '';
        if (bcastLink) bcastLink.value = data.systemConfig?.broadcastNotice?.linkUrl || '';

        // 4. Feature Flags Checkboxes
        const flags = data.systemConfig?.featureFlags || {};
        Object.keys(flags).forEach(key => {
          const el = document.getElementById(`flag-${key}`);
          if (el) el.checked = !!flags[key];
        });

        // 4b. Outbound SMTP Email Delivery Status (non-secret metadata only)
        this.populateAdminSmtpForm(data.emailStatus);

        // 5. Users List & Count
        const badgeCount = document.getElementById('admin-users-badge-count');
        if (badgeCount) badgeCount.textContent = (this._adminUsers.length).toString();
        const searchInput = document.getElementById('admin-user-search-input');
        if (searchInput && searchInput.value.trim()) {
          this.filterAdminUsersList(searchInput.value);
        } else {
          this.renderAdminUsersList(this._adminUsers);
        }

        // 6. Audit Logs & Outbox
        this.filterAuditLogs(this._activeAuditFilter || 'all');
        this.renderAdminOutbox(this._adminOutbox);

        // 7. Refresh Cloud Sync & GitHub Sync panels inside Admin Suite
        if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.updateUI === 'function') {
          window.ForecasterCloudSync.updateUI(false);
        }
        if (window.ForecasterGitHubSync && typeof window.ForecasterGitHubSync.populateForm === 'function') {
          window.ForecasterGitHubSync.populateForm();
        }

      } catch (err) {
        console.error('[Admin Dashboard Error]', err?.name || 'ADMIN_DASHBOARD_ERROR');
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(err.message, 'error');
        }
      }
    },

    focusSmtpSettings: function() {
      if (!this.hasAdminPanelAccess()) return;
      this.switchAdminTab('releases');
      setTimeout(() => {
        const hostInput = document.getElementById('admin-smtp-host');
        if (hostInput) {
          hostInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
          hostInput.focus();
        }
      }, 60);
    },

    showAdminConfirm: function(title, message, okLabel = 'Confirm', isDanger = true, options = {}) {
      return new Promise((resolve) => {
        const modal = document.getElementById('admin-confirm-modal');
        const titleEl = document.getElementById('admin-confirm-title');
        const msgEl = document.getElementById('admin-confirm-message');
        const phraseWrap = document.getElementById('admin-confirm-phrase-wrap');
        const phraseInput = document.getElementById('admin-confirm-phrase-input');
        const okBtn = document.getElementById('admin-confirm-ok-btn');
        const cancelBtn = document.getElementById('admin-confirm-cancel-btn');

        if (!modal || !okBtn || !cancelBtn) {
          resolve(false);
          return;
        }

        const requiredPhrase = options && typeof options.requireConfirmText === 'string'
          ? options.requireConfirmText.trim()
          : '';

        if (titleEl) titleEl.textContent = title;
        if (msgEl) msgEl.textContent = message;
        okBtn.textContent = okLabel;
        okBtn.className = isDanger
          ? 'px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-45 disabled:cursor-not-allowed text-xs font-extrabold text-white shadow-xs cursor-pointer'
          : 'px-4 py-2 rounded-xl bg-purple-700 hover:bg-purple-800 disabled:opacity-45 disabled:cursor-not-allowed text-xs font-extrabold text-white shadow-xs cursor-pointer';

        let onPhraseInput = null;
        if (requiredPhrase && phraseWrap && phraseInput) {
          phraseWrap.classList.remove('hidden');
          phraseInput.value = '';
          phraseInput.placeholder = `Type ${requiredPhrase}`;
          okBtn.disabled = true;
          onPhraseInput = () => {
            okBtn.disabled = phraseInput.value.trim() !== requiredPhrase;
          };
          phraseInput.addEventListener('input', onPhraseInput);
          setTimeout(() => phraseInput.focus(), 40);
        } else {
          if (phraseWrap) phraseWrap.classList.add('hidden');
          if (phraseInput) phraseInput.value = '';
          okBtn.disabled = false;
        }

        const cleanup = (result) => {
          modal.classList.add('hidden');
          modal.style.display = 'none';
          if (phraseInput && onPhraseInput) {
            phraseInput.removeEventListener('input', onPhraseInput);
          }
          if (phraseWrap) phraseWrap.classList.add('hidden');
          if (phraseInput) phraseInput.value = '';
          okBtn.disabled = false;
          okBtn.onclick = null;
          cancelBtn.onclick = null;
          modal.onclick = null;
          resolve(result);
        };

        okBtn.onclick = () => {
          if (requiredPhrase && (!phraseInput || phraseInput.value.trim() !== requiredPhrase)) return;
          cleanup(true);
        };
        cancelBtn.onclick = () => cleanup(false);
        modal.onclick = (e) => { if (e.target === modal) cleanup(false); };

        modal.classList.remove('hidden');
        modal.style.display = 'flex';
      });
    },

    prepareReleaseModal: function(platform) {
      if (!this.hasAdminPanelAccess()) return;
      const selectEl = document.getElementById('admin-release-platform');
      if (selectEl) selectEl.value = platform;
      this.switchAdminTab('releases');
      const verInput = document.getElementById('admin-release-version');
      if (verInput) verInput.focus();
    },

    handleDeployReleaseSubmit: async function(event) {
      if (event) event.preventDefault();
      if (!this.isSuperAdmin()) return;

      const platformEl = document.getElementById('admin-release-platform');
      const versionEl = document.getElementById('admin-release-version');
      const minVerEl = document.getElementById('admin-release-min-version');
      const urlEl = document.getElementById('admin-release-url');
      const channelEl = document.getElementById('admin-release-channel');
      const notesEl = document.getElementById('admin-release-notes');
      const forceEl = document.getElementById('admin-release-force');
      const broadcastEl = document.getElementById('admin-release-broadcast');

      const targetPlatform = platformEl?.value || 'all';
      const version = versionEl?.value?.trim() || '';
      const minSupportedVersion = minVerEl?.value?.trim() || '';
      const downloadUrl = urlEl?.value?.trim() || '';
      const channel = channelEl?.value || 'production';
      const releaseNotes = notesEl?.value || '';
      const forceUpdateRequired = !!forceEl?.checked;
      const broadcastUpdate = !!broadcastEl?.checked;

      if (!version) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Please provide a valid release version (e.g. 2.5.1).', 'error');
        }
        return;
      }

      try {
        const token = this.getToken();
        const res = await fetch('/api/admin/release', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({
            targetPlatform,
            version,
            minSupportedVersion: minSupportedVersion || undefined,
            downloadUrl: downloadUrl || undefined,
            channel,
            releaseNotes,
            forceUpdateRequired,
            broadcastUpdate
          })
        });

        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Failed to deploy release.');
        }

        if (typeof window.triggerToast === 'function') {
          window.triggerToast(`🚀 Version v${version} deployed successfully to ${targetPlatform.toUpperCase()}!`, 'success');
        }

        if (versionEl) versionEl.value = '';
        if (minVerEl) minVerEl.value = '';
        if (urlEl) urlEl.value = '';

        await this.loadAdminDashboard();
        this.checkSystemStatusBanner();
        this.switchAdminTab('overview');
      } catch (err) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(err.message, 'error');
        }
      }
    },

    handleMaintenanceToggleChange: function() {
      if (!this.isSuperAdmin()) return;
      const toggle = document.getElementById('admin-maint-toggle');
      if (toggle && toggle.checked) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Maintenance Mode marked active. Click "Save Settings" to enforce globally.', 'info');
        }
      }
    },

    saveMaintenanceAndBroadcastSettings: async function() {
      if (!this.isSuperAdmin()) return;
      const maintToggle = document.getElementById('admin-maint-toggle');
      const maintMsg = document.getElementById('admin-maint-message');
      const bcastToggle = document.getElementById('admin-broadcast-toggle');
      const bcastType = document.getElementById('admin-broadcast-type');
      const bcastMsg = document.getElementById('admin-broadcast-message');
      const bcastLink = document.getElementById('admin-broadcast-link');

      const maintenanceMode = {
        enabled: !!maintToggle?.checked,
        message: maintMsg?.value?.trim() || 'Forecaster Pro is undergoing planned infrastructure updates.',
        allowAdminBypass: true,
        affectedPlatforms: ['web', 'desktop', 'mobile']
      };

      const broadcastNotice = {
        enabled: !!bcastToggle?.checked,
        type: bcastType?.value || 'info',
        message: bcastMsg?.value?.trim() || '',
        linkUrl: bcastLink?.value?.trim() || ''
      };

      try {
        const token = this.getToken();
        const res = await fetch('/api/admin/config', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({ maintenanceMode, broadcastNotice })
        });

        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to update system config.');

        if (typeof window.triggerToast === 'function') {
          window.triggerToast('System Maintenance & Broadcast configuration saved!', 'success');
        }

        this.checkSystemStatusBanner();
        this.loadAdminDashboard();
      } catch (err) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(err.message, 'error');
        }
      }
    },

    populateAdminSmtpForm: function(emailStatus) {
      const badge = document.getElementById('admin-smtp-status-badge');
      const hostEl = document.getElementById('admin-smtp-host');
      const portEl = document.getElementById('admin-smtp-port');
      const userEl = document.getElementById('admin-smtp-user');
      const passEl = document.getElementById('admin-smtp-pass');
      const fromEl = document.getElementById('admin-smtp-from');

      const st = emailStatus || {};
      if (badge) {
        if (st.configured) {
          badge.textContent = st.source === 'env'
            ? `Active (${String(st.provider || 'smtp').toUpperCase()} Secrets)`
            : 'Active (Encrypted Admin Config)';
          badge.className = 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800';
        } else {
          badge.textContent = 'Not Configured';
          badge.className = 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800';
        }
      }

      if (hostEl && st.host) hostEl.value = st.host;
      if (portEl && st.port) portEl.value = String(st.port === 587 ? 587 : 465);
      if (userEl && st.user) userEl.value = st.user;
      if (fromEl && st.from) fromEl.value = st.from;
      if (passEl) {
        passEl.value = '';
        passEl.placeholder = st.hasPassword
          ? '•••••••••••• (saved encrypted — leave blank to keep)'
          : 'Enter 16-char Gmail App Password';
      }
    },

    saveAdminSmtpConfig: async function(sendTest) {
      if (!this.isSuperAdmin()) return;
      const host = (document.getElementById('admin-smtp-host')?.value || '').trim();
      const port = parseInt(document.getElementById('admin-smtp-port')?.value || '465', 10) || 465;
      const secure = port === 465;
      const user = (document.getElementById('admin-smtp-user')?.value || '').trim();
      const pass = document.getElementById('admin-smtp-pass')?.value || '';
      const from = (document.getElementById('admin-smtp-from')?.value || '').trim();
      const resultEl = document.getElementById('admin-smtp-result');

      const showResult = (ok, msg) => {
        if (!resultEl) return;
        resultEl.classList.remove(
          'hidden',
          'bg-emerald-50', 'dark:bg-emerald-950/40', 'border-emerald-200', 'dark:border-emerald-800', 'text-emerald-800', 'dark:text-emerald-200',
          'bg-red-50', 'dark:bg-red-950/40', 'border-red-200', 'dark:border-red-800', 'text-red-800', 'dark:text-red-200',
          'bg-blue-50', 'dark:bg-blue-950/40', 'border-blue-200', 'dark:border-blue-800', 'text-blue-800', 'dark:text-blue-200'
        );
        if (ok === true) {
          resultEl.classList.add('bg-emerald-50', 'dark:bg-emerald-950/40', 'border-emerald-200', 'dark:border-emerald-800', 'text-emerald-800', 'dark:text-emerald-200');
        } else if (ok === false) {
          resultEl.classList.add('bg-red-50', 'dark:bg-red-950/40', 'border-red-200', 'dark:border-red-800', 'text-red-800', 'dark:text-red-200');
        } else {
          resultEl.classList.add('bg-blue-50', 'dark:bg-blue-950/40', 'border-blue-200', 'dark:border-blue-800', 'text-blue-800', 'dark:text-blue-200');
        }
        resultEl.textContent = msg;
      };

      try {
        const token = this.getToken();
        if (!token) throw new Error('Main Admin session required.');

        showResult(null, sendTest ? 'Saving encrypted SMTP settings & verifying connection...' : 'Saving encrypted SMTP settings...');

        const saveRes = await fetch('/api/admin/email/config', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({ host, port, secure, user, pass, from, enabled: true })
        });
        const saveData = await saveRes.json();
        if (!saveRes.ok || !saveData.ok) {
          throw new Error(saveData.error || 'Failed to save SMTP configuration.');
        }

        if (saveData.emailStatus) {
          this.populateAdminSmtpForm(saveData.emailStatus);
        }

        if (sendTest) {
          const verifyRes = await fetch('/api/admin/email/verify', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ sendTest: true })
          });
          const verifyData = await verifyRes.json();
          if (!verifyRes.ok || !verifyData.ok) {
            throw new Error(verifyData.error || 'SMTP connection or authentication test failed.');
          }
          const successMsg = `SMTP verified (${verifyData.host}:${verifyData.port}) and test email sent to your admin inbox!`;
          showResult(true, successMsg);
          if (typeof window.triggerToast === 'function') {
            window.triggerToast(successMsg, 'success');
          }
        } else {
          const savedMsg = 'SMTP settings encrypted and saved cleanly.';
          showResult(true, savedMsg);
          if (typeof window.triggerToast === 'function') {
            window.triggerToast(savedMsg, 'success');
          }
        }

        this.loadAdminDashboard();
      } catch (err) {
        const errMsg = err?.message || 'Unable to configure SMTP.';
        showResult(false, errMsg);
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(errMsg, 'error');
        }
      }
    },

    saveFeatureFlags: async function() {
      if (!this.isSuperAdmin()) return;
      const container = document.getElementById('admin-feature-flags-grid');
      if (!container) return;

      const checkboxes = container.querySelectorAll('input[type="checkbox"][id^="flag-"]');
      const featureFlags = {};
      checkboxes.forEach(cb => {
        const flagKey = cb.id.replace(/^flag-/, '');
        featureFlags[flagKey] = cb.checked;
      });

      try {
        const token = this.getToken();
        const res = await fetch('/api/admin/config', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({ featureFlags })
        });

        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to apply feature flags.');

        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Live feature flags updated across all clients!', 'success');
        }

        this.loadAdminDashboard();
      } catch (err) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(err.message, 'error');
        }
      }
    },

    revokeAllOtherSessions: async function() {
      if (!this.isSuperAdmin()) return;
      const confirmed = await this.showAdminConfirm(
        'Force Sign-Out All Users',
        'Revoke every active session token across all Web, Desktop, and Mobile clients except your current Master Admin session? All users will need to log in again.',
        'Revoke All Sessions',
        true
      );
      if (!confirmed) return;

      try {
        const token = this.getToken();
        const res = await fetch('/api/admin/sessions/revoke-all', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to revoke sessions.');

        if (typeof window.triggerToast === 'function') {
          window.triggerToast(data.message || 'Active sessions revoked.', 'success');
        }
        this.loadAdminDashboard();
      } catch (err) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(err.message, 'error');
        }
      }
    },

    downloadSystemExport: async function() {
      if (!this.isSuperAdmin()) return;
      try {
        const token = this.getToken();
        const res = await fetch('/api/admin/system-export', {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || 'Failed to generate sanitized system export.');
        }
        const jsonText = await res.text();
        const blob = new Blob([jsonText], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `forecaster_system_export_${fpLocalDateKey()}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);

        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Sanitized system backup downloaded.', 'success');
        }
        this.loadAdminDashboard();
      } catch (err) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(err.message, 'error');
        }
      }
    },

    renderAdminUsersList: function(users) {
      const tableBody = document.getElementById('admin-users-table-body');
      if (!tableBody) return;

      if (!users || users.length === 0) {
        tableBody.replaceChildren(makeEl('div', 'p-8 text-center text-xs text-slate-400', 'No users found matching query.'));
        return;
      }

      const frag = document.createDocumentFragment();
      users.forEach(u => {
        const roleLow = String(u.role || 'member').trim().toLowerCase();
        const isMaster = !u.isDemo && (u.isMainAdmin || roleLow === 'super_admin' || roleLow === 'admin' || roleLow === 'main_admin');
        const row = makeEl('div', 'p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition');

        const leftWrap = makeEl('div', 'flex items-center gap-3 min-w-0');
        const av = makeEl('div', `w-9 h-9 rounded-xl ${isMaster ? 'bg-gradient-to-tr from-purple-700 to-indigo-600' : 'bg-gradient-to-tr from-blue-600 to-indigo-600'} text-white font-black text-xs flex items-center justify-center shrink-0`, getInitials(u.name));
        const info = makeEl('div', 'min-w-0');

        const badgesRow = makeEl('div', 'flex items-center gap-1.5 flex-wrap');
        badgesRow.appendChild(makeEl('span', 'text-xs font-bold text-slate-900 dark:text-white truncate', u.name || 'Unnamed User'));

        if (roleLow === 'super_admin' || roleLow === 'main_admin') {
          badgesRow.appendChild(makeEl('span', 'px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 border border-purple-300 dark:border-purple-800', roleLow === 'super_admin' ? 'Super Admin' : 'Main Admin'));
        } else if (roleLow === 'admin') {
          badgesRow.appendChild(makeEl('span', 'px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-800', 'Admin'));
        } else {
          const roleClass = roleLow === 'owner'
            ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
            : roleLow === 'manager'
              ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
              : roleLow === 'viewer'
                ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                : 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300';
          badgesRow.appendChild(makeEl('span', `px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${roleClass}`, roleLow || 'member'));
        }

        const isSuspended = u.status === 'suspended';
        badgesRow.appendChild(makeEl(
          'span',
          isSuspended
            ? 'px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
            : 'px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
          isSuspended ? 'Suspended' : 'Active'
        ));
        if (u.isDemo) badgesRow.appendChild(makeEl('span', 'px-1.5 py-0.5 rounded text-[9px] font-bold bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300', 'Demo'));
        if (u.isLocked) badgesRow.appendChild(makeEl('span', 'px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300', '🔒 Locked'));
        if (u.mustChangePassword) badgesRow.appendChild(makeEl('span', 'px-1.5 py-0.5 rounded text-[9px] font-bold bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300', 'PW Reset Req'));
        if ((u.activeSessionsCount || 0) > 0) {
          badgesRow.appendChild(makeEl('span', 'px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300', `${u.activeSessionsCount} session${u.activeSessionsCount === 1 ? '' : 's'}`));
        }

        const metaRow = makeEl('div', 'flex items-center gap-2 text-[11px] text-slate-500 flex-wrap mt-0.5');
        metaRow.appendChild(makeEl('span', 'truncate', u.email || ''));
        metaRow.appendChild(makeEl('span', '', '·'));
        metaRow.appendChild(makeEl('span', '', u.subscription_tier || u.tier || 'Free Tier'));
        metaRow.appendChild(makeEl('span', '', '·'));
        metaRow.appendChild(makeEl('span', 'font-mono text-[10px] bg-slate-100 dark:bg-slate-800 px-1 rounded', u.vaultId || 'No Vault'));
        metaRow.appendChild(makeEl('span', '', '·'));
        metaRow.appendChild(makeEl('span', 'tabular-nums font-mono', `${u.transactionCount || 0} txns`));
        metaRow.appendChild(makeEl('span', '', '·'));
        metaRow.appendChild(makeEl('span', 'tabular-nums font-mono', `${u.accountCount || 0} accs`));

        info.appendChild(badgesRow);
        info.appendChild(metaRow);
        leftWrap.appendChild(av);
        leftWrap.appendChild(info);

        const actions = makeEl('div', 'flex items-center gap-1.5 flex-wrap shrink-0 self-end sm:self-center');
        if (u.isSupabaseProfile) {
          const roTag = makeEl('span', 'px-2.5 py-1 text-[10px] font-bold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700', 'Read-Only (org_members)');
          actions.appendChild(roTag);
        } else if (!isMaster) {
          if (u.isLocked) {
            const unlockBtn = makeEl('button', 'px-2.5 py-1 text-[11px] font-bold rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 text-amber-800 dark:text-amber-300 transition cursor-pointer', '🔓 Unlock');
            unlockBtn.type = 'button';
            unlockBtn.addEventListener('click', () => this.quickUnlockUser(u.id));
            actions.appendChild(unlockBtn);
          }
          const editBtn = makeEl('button', 'px-2.5 py-1 text-[11px] font-bold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 transition cursor-pointer', 'Edit');
          editBtn.type = 'button';
          editBtn.addEventListener('click', () => this.openEditUserModal(u.id));
          actions.appendChild(editBtn);

          const resetBtn = makeEl('button', 'px-2.5 py-1 text-[11px] font-bold rounded-lg border border-amber-200 dark:border-amber-900/60 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-amber-700 dark:text-amber-400 transition cursor-pointer', 'Reset Vault');
          resetBtn.type = 'button';
          resetBtn.addEventListener('click', () => this.resetUserVault(u.id));
          actions.appendChild(resetBtn);

          const delBtn = makeEl('button', 'px-2.5 py-1 text-[11px] font-bold rounded-lg border border-rose-200 dark:border-rose-900/60 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 transition cursor-pointer', 'Delete');
          delBtn.type = 'button';
          delBtn.addEventListener('click', () => this.deleteUserAccount(u.id));
          actions.appendChild(delBtn);
        } else {
          const masterTag = makeEl('span', 'text-[10px] font-extrabold text-purple-600 dark:text-purple-400 flex items-center gap-1');
          masterTag.appendChild(makeEl('span', '', '👑'));
          masterTag.appendChild(document.createTextNode(' Master Admin'));
          actions.appendChild(masterTag);
        }

        row.appendChild(leftWrap);
        row.appendChild(actions);
        frag.appendChild(row);
      });
      tableBody.replaceChildren(frag);
    },

    filterAdminUsersList: function(query) {
      if (!this._adminUsers) return;
      const q = (query || '').toLowerCase().trim();
      if (!q) {
        this.renderAdminUsersList(this._adminUsers);
        return;
      }
      const filtered = this._adminUsers.filter(u => 
        (u.name && u.name.toLowerCase().includes(q)) ||
        (u.email && u.email.toLowerCase().includes(q)) ||
        (u.role && u.role.toLowerCase().includes(q)) ||
        (u.tier && u.tier.toLowerCase().includes(q)) ||
        (u.status && u.status.toLowerCase().includes(q)) ||
        (u.vaultId && u.vaultId.toLowerCase().includes(q))
      );
      this.renderAdminUsersList(filtered);
    },

    openEditUserModal: function(userId) {
      if (!this.hasAdminPanelAccess()) return;
      const user = (this._adminUsers || []).find(u => u.id === userId);
      if (!user) return;

      const modal = document.getElementById('admin-edit-user-modal');
      const idEl = document.getElementById('admin-edit-user-id');
      const identityEl = document.getElementById('admin-edit-user-identity');
      const roleEl = document.getElementById('admin-edit-user-role');
      const tierEl = document.getElementById('admin-edit-user-tier');
      const statusEl = document.getElementById('admin-edit-user-status');
      const passEl = document.getElementById('admin-edit-user-password');
      const unlockEl = document.getElementById('admin-edit-user-unlock');
      const forcePwEl = document.getElementById('admin-edit-user-force-pw');
      const revokeEl = document.getElementById('admin-edit-user-revoke');
      const errEl = document.getElementById('admin-edit-user-error');

      if (!modal) return;
      if (idEl) idEl.value = user.id;
      if (identityEl) identityEl.textContent = `${user.name} (${user.email})`;
      if (roleEl) {
        const ownerOpt = roleEl.querySelector('option[value="owner"]');
        if (ownerOpt) ownerOpt.disabled = !!user.isDemo;
        const normalizedRole = user.role === 'main_admin' ? 'super_admin' : String(user.role || 'member').toLowerCase();
        roleEl.value = ['super_admin', 'admin', 'owner', 'manager', 'member', 'viewer'].includes(normalizedRole)
          ? normalizedRole
          : 'member';
      }
      if (tierEl) tierEl.value = user.subscription_tier || user.tier || 'Free Tier';
      if (statusEl) {
        statusEl.value = user.status === 'suspended' ? 'suspended' : 'active';
        statusEl.disabled = !!user.isSupabaseProfile;
      }
      if (passEl) {
        passEl.value = '';
        passEl.disabled = !!user.isSupabaseProfile;
      }
      if (unlockEl) {
        unlockEl.checked = !!user.isLocked;
        unlockEl.disabled = !!user.isSupabaseProfile;
      }
      if (forcePwEl) {
        forcePwEl.checked = !!user.mustChangePassword;
        forcePwEl.disabled = !!user.isSupabaseProfile;
      }
      if (revokeEl) {
        revokeEl.checked = false;
        revokeEl.disabled = !!user.isSupabaseProfile;
      }
      if (errEl) {
        errEl.textContent = '';
        errEl.classList.add('hidden');
      }

      modal.classList.remove('hidden');
      modal.style.display = 'flex';
    },

    closeEditUserModal: function() {
      const modal = document.getElementById('admin-edit-user-modal');
      if (modal) {
        modal.classList.add('hidden');
        modal.style.display = 'none';
      }
    },

    submitAdminEditUserModal: async function(event) {
      if (event) event.preventDefault();
      if (!this.hasAdminPanelAccess()) return;
      const userId = document.getElementById('admin-edit-user-id')?.value || '';
      const role = document.getElementById('admin-edit-user-role')?.value || 'member';
      const tier = document.getElementById('admin-edit-user-tier')?.value || 'Free Tier';
      const status = document.getElementById('admin-edit-user-status')?.value || 'active';
      const newPassword = document.getElementById('admin-edit-user-password')?.value || '';
      const unlockAccount = !!document.getElementById('admin-edit-user-unlock')?.checked;
      const forcePasswordChange = !!document.getElementById('admin-edit-user-force-pw')?.checked;
      const revokeSessions = !!document.getElementById('admin-edit-user-revoke')?.checked;
      const errEl = document.getElementById('admin-edit-user-error');

      const showModalError = (msg) => {
        if (!errEl) return;
        errEl.textContent = msg;
        errEl.classList.remove('hidden');
      };

      if (newPassword) {
        const check = this.evaluatePasswordStrength(newPassword);
        if (!check.meetsMinimum) {
          showModalError(check.requirementMessage);
          return;
        }
      }

      const ok = await this.submitUserAccountUpdate(userId, {
        role,
        tier,
        status,
        newPassword: newPassword || undefined,
        unlockAccount,
        forcePasswordChange,
        revokeSessions
      }, showModalError);

      if (ok) {
        this.closeEditUserModal();
      }
    },

    submitUserAccountUpdate: async function(userId, updates, onError) {
      if (!this.hasAdminPanelAccess()) return false;
      try {
        const activeUser = this.getUser();
        const targetUser = (this._adminUsers || []).find(u => u.id === userId);
        const token = this.getToken();
        const payload = typeof updates === 'object' && updates !== null ? updates : {};

        if (activeUser && activeUser.authProvider === 'supabase' && (targetUser?.isSupabaseProfile || !token)) {
          throw new Error('Workspace roles are governed strictly by organization_members via add_member_by_email. Direct profiles.role edits are disabled.');
        }

        const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/update`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify(payload)
        });

        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to update user.');

        if (typeof window.triggerToast === 'function') {
          window.triggerToast(data.message || 'User account successfully updated!', 'success');
        }

        await this.loadAdminDashboard();
        return true;
      } catch (err) {
        if (typeof onError === 'function') onError(err.message);
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(err.message, 'error');
        }
        return false;
      }
    },

    quickUnlockUser: async function(userId) {
      if (!this.isSuperAdmin()) return;
      const user = (this._adminUsers || []).find(u => u.id === userId);
      const label = user ? `${user.name} (${user.email})` : userId;
      const confirmed = await this.showAdminConfirm(
        'Unlock Account',
        `Clear brute-force lockout and reset failed login attempts for ${label}?`,
        'Unlock User',
        false
      );
      if (!confirmed) return;
      await this.submitUserAccountUpdate(userId, { unlockAccount: true });
    },

    deleteUserAccount: async function(userId) {
      if (!this.isSuperAdmin()) return;
      const user = (this._adminUsers || []).find(u => u.id === userId);
      const label = user ? `${user.name} (${user.email})` : userId;
      const confirmed = await this.showAdminConfirm(
        'Delete User Account',
        `Permanently remove user ${label} and revoke all active sessions? If the user's vault is not shared with any other user, it will also be cleaned up.`,
        'Delete Account',
        true
      );
      if (!confirmed) return;

      try {
        const token = this.getToken();
        const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}?deleteVault=true`, {
          method: 'DELETE',
          headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to delete user.');

        if (typeof window.triggerToast === 'function') {
          window.triggerToast(data.message || 'User deleted.', 'success');
        }
        this.loadAdminDashboard();
      } catch (err) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(err.message, 'error');
        }
      }
    },

    resetUserVault: async function(userId) {
      if (!this.isSuperAdmin()) return;
      const user = (this._adminUsers || []).find(u => u.id === userId);
      const label = user ? `${user.name} (${user.email})` : userId;
      const confirmed = await this.showAdminConfirm(
        'Reset User Vault Transactions',
        `Clear all transactions and transfers in the private database vault for ${label}? This action cannot be undone.`,
        'Reset Vault',
        true
      );
      if (!confirmed) return;

      try {
        const token = this.getToken();
        const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/reset-vault`, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${token}` }
        });

        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to reset vault.');

        if (typeof window.triggerToast === 'function') {
          window.triggerToast(`Vault reset for ${label}! Clean database active.`, 'success');
        }

        this.loadAdminDashboard();
      } catch (err) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(err.message, 'error');
        }
      }
    },

    assignDemoTrainingData: async function(targetVaultId = null) {
      if (!this.isMainAdmin()) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Only the Main Admin can assign demo training & marketing data.', 'error');
        }
        return;
      }

      const sure = await this.showAdminConfirm(
        'Assign Demo Training Dataset',
        'Load sample payment accounts, transactions, stock items, and pharmacy telemetry into the active vault for training & marketing demonstrations?',
        'Assign Demo Data',
        false
      );
      if (!sure) return;

      try {
        const token = this.getToken();
        const res = await fetch('/api/admin/assign-demo-data', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': token ? `Bearer ${token}` : ''
          },
          body: JSON.stringify({ targetVaultId })
        });
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || 'Failed to assign demo data.');

        if (data.vault) {
          window.transactions = data.vault.transactions || [];
          window.accounts = data.vault.accounts || [];
          window.stockData = data.vault.stockData || [];
          window.pharmacyData = data.vault.pharmacyData || [];
          window.medicalCases = data.vault.medicalCases || [];
          window.medicalDeductionLogs = data.vault.medicalDeductionLogs || [];
          window.medicalFamilyMembers = data.vault.medicalFamilyMembers || [];
          if (data.vault.budgetLimits) window.budgetLimits = data.vault.budgetLimits;

          localStorage.setItem('pro_transactions', JSON.stringify(window.transactions));
          localStorage.setItem('pro_accounts', JSON.stringify(window.accounts));
          localStorage.setItem('pro_stock', JSON.stringify(window.stockData));
          localStorage.setItem('pro_pharmacy', JSON.stringify(window.pharmacyData));
          localStorage.setItem('pro_medical_cases_v1', (window.ForecasterAttachmentStaging && window.ForecasterAttachmentStaging.casesToLocalJson) ? window.ForecasterAttachmentStaging.casesToLocalJson(window.medicalCases) : JSON.stringify(window.medicalCases));
          localStorage.setItem('pro_medical_deduction_logs_v1', JSON.stringify(window.medicalDeductionLogs));
          localStorage.setItem('pro_family_members_v1', JSON.stringify(window.medicalFamilyMembers));
          localStorage.setItem('pro_budget_limits', JSON.stringify(window.budgetLimits));
        }

        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Demo training & marketing data assigned successfully!', 'success');
        }

        if (typeof window.renderAllViews === 'function') window.renderAllViews();
        if (typeof window.renderAccountsView === 'function') window.renderAccountsView();
        if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
        this.loadAdminDashboard();
      } catch (err) {
        console.error('assignDemoTrainingData error:', err?.name || 'DEMO_ASSIGN_ERROR');
        if (typeof window.triggerToast === 'function') window.triggerToast(err.message, 'error');
      }
    },

    clearToCleanSlate: async function(targetVaultId = null) {
      if (!this.isMainAdmin()) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Only the Main Admin can reset the account to a clean slate.', 'error');
        }
        return;
      }

      const sure = await this.showAdminConfirm(
        'Clear All Demo & Training Data',
        'Remove all transactions, accounts, stock, and pharmacy records from this workspace and return to a 100% clean slate?',
        'Clear All Data',
        true
      );
      if (!sure) return;

      try {
        const token = this.getToken();
        const res = await fetch('/api/admin/clear-demo-data', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': token ? `Bearer ${token}` : ''
          },
          body: JSON.stringify({ targetVaultId })
        });
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || 'Failed to clear data.');

        window.transactions = [];
        window.accounts = [];
        window.accountTransfers = [];
        window.stockData = [];
        window.pharmacyData = [];
        window.medicalCases = [];
        window.medicalDeductionLogs = [];
        window.medicalFamilyMembers = [];
        window.budgetLimits = { income: 0, expense: 0 };

        localStorage.setItem('pro_transactions', JSON.stringify([]));
        localStorage.setItem('pro_accounts', JSON.stringify([]));
        localStorage.setItem('pro_account_transfers', JSON.stringify([]));
        localStorage.setItem('pro_stock', JSON.stringify([]));
        localStorage.setItem('pro_pharmacy', JSON.stringify([]));
        localStorage.setItem('pro_medical_cases_v1', JSON.stringify([]));
        localStorage.setItem('pro_medical_deduction_logs_v1', JSON.stringify([]));
        localStorage.setItem('pro_family_members_v1', JSON.stringify([]));
        localStorage.setItem('pro_budget_limits', JSON.stringify(window.budgetLimits));

        if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
          window.ForecasterCloudSync.notifyDataChanged();
        }

        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Account reset to a 100% clear and clean slate.', 'info');
        }

        if (typeof window.renderAllViews === 'function') window.renderAllViews();
        if (typeof window.renderAccountsView === 'function') window.renderAccountsView();
        if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
        this.loadAdminDashboard();
      } catch (err) {
        console.error('clearToCleanSlate error:', err?.name || 'CLEAN_SLATE_ERROR');
        if (typeof window.triggerToast === 'function') window.triggerToast(err.message, 'error');
      }
    },

    renderAdminAuditLogs: function(logs) {
      const listEl = document.getElementById('admin-audit-logs-list');
      if (!listEl) return;

      if (!logs || logs.length === 0) {
        listEl.innerHTML = '<div class="p-6 text-center text-xs text-slate-400 font-sans">No audit events logged.</div>';
        return;
      }

      listEl.innerHTML = logs.map(l => {
        const categoryColors = {
          platform_release: 'text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-950/60 border-purple-200 dark:border-purple-800',
          feature_flag: 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800',
          maintenance: 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800',
          user_management: 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800',
          security: 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800'
        };

        const badgeClass = categoryColors[l.category] || 'text-slate-600 bg-slate-100 border-slate-200';
        const formattedTime = new Date(l.timestamp).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + ' ' + new Date(l.timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        const safeCat = escapeHtml((l.category || '').replace('_', ' '));
        const safeAction = escapeHtml(l.action || '');
        const safeEmail = escapeHtml(l.adminEmail || '');
        const safeDetails = escapeHtml(l.details || '');

        return `
          <div class="p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2 hover:bg-slate-100/60 dark:hover:bg-slate-800/60 transition">
            <div class="space-y-1 min-w-0">
              <div class="flex items-center gap-2 flex-wrap font-sans">
                <span class="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border ${badgeClass}">${safeCat}</span>
                <span class="font-bold text-xs text-slate-900 dark:text-white">${safeAction}</span>
                <span class="text-[10px] text-slate-400">by ${safeEmail}</span>
              </div>
              <p class="text-slate-700 dark:text-slate-300 font-mono text-[11px] break-words">${safeDetails}</p>
            </div>
            <div class="text-[10px] text-slate-400 tabular-nums shrink-0 font-mono self-start sm:self-center">
              ${escapeHtml(formattedTime)}
            </div>
          </div>
        `;
      }).join('');
    },

    filterAuditLogs: function(category) {
      this._activeAuditFilter = category || 'all';
      const filterBtns = document.querySelectorAll('[data-audit-filter]');
      filterBtns.forEach(btn => {
        const isActive = btn.getAttribute('data-audit-filter') === this._activeAuditFilter;
        btn.className = isActive
          ? 'px-2.5 py-1 text-[11px] font-bold rounded-lg bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300 cursor-pointer'
          : 'px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 cursor-pointer';
      });

      if (!this._adminAuditLogs) return;
      if (this._activeAuditFilter === 'all') {
        this.renderAdminAuditLogs(this._adminAuditLogs);
        return;
      }
      const filtered = this._adminAuditLogs.filter(l => l.category === this._activeAuditFilter);
      this.renderAdminAuditLogs(filtered);
    },

    exportAuditLogsJson: function() {
      if (!this.isSuperAdmin()) return;
      const logs = this._adminAuditLogs || [];
      const blob = new Blob([JSON.stringify(logs, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `forecaster_audit_logs_${fpLocalDateKey()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    },

    renderAdminOutbox: function(items) {
      const outboxEl = document.getElementById('admin-outbox-list');
      if (!outboxEl) return;

      if (!items || items.length === 0) {
        outboxEl.replaceChildren(makeEl('div', 'p-6 text-center text-xs text-slate-400', 'No outbound email records found.'));
        return;
      }

      const frag = document.createDocumentFragment();
      items.forEach(item => {
        const st = item.status || 'pending_transport';
        const statusClass = st === 'delivered'
          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
          : st === 'failed'
            ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 border-rose-200 dark:border-rose-800'
            : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border-amber-200 dark:border-amber-800';
        const sentTime = item.sentAt ? new Date(item.sentAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

        const row = makeEl('div', 'p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-100/60 dark:hover:bg-slate-800/60 transition');
        const info = makeEl('div', 'min-w-0 space-y-0.5');

        const titleLine = makeEl('div', 'flex items-center gap-2 flex-wrap');
        titleLine.appendChild(makeEl('span', `px-1.5 py-0.5 rounded text-[10px] font-bold uppercase border ${statusClass}`, st));
        titleLine.appendChild(makeEl('span', 'font-bold text-xs text-slate-900 dark:text-white truncate', item.subject || 'System Email'));
        info.appendChild(titleLine);

        const metaLine = makeEl('div', 'text-[11px] text-slate-500 flex items-center gap-2 flex-wrap');
        const toSpan = makeEl('span');
        toSpan.appendChild(document.createTextNode('To: '));
        toSpan.appendChild(makeEl('strong', '', item.to || ''));
        metaLine.appendChild(toSpan);
        metaLine.appendChild(makeEl('span', '', '·'));
        metaLine.appendChild(makeEl('span', '', `Kind: ${item.kind || 'general'}`));
        if (item.deliveryProvider) {
          metaLine.appendChild(makeEl('span', '', '·'));
          metaLine.appendChild(makeEl('span', '', `Via: ${item.deliveryProvider}`));
        }
        info.appendChild(metaLine);

        if (item.deliveryError) {
          info.appendChild(makeEl('div', 'text-[11px] text-rose-600 dark:text-rose-400 font-mono break-words', item.deliveryError));
        }

        row.appendChild(info);
        row.appendChild(makeEl('div', 'text-[10px] text-slate-400 font-mono shrink-0', sentTime));
        frag.appendChild(row);
      });
      outboxEl.replaceChildren(frag);
    },

    checkSystemStatusBanner: async function() {
      try {
        const res = await fetch('/api/public/system-status');
        if (!res.ok) return;
        const data = await res.json();
        if (!data || !data.ok) return;

        const banner = document.getElementById('system-broadcast-banner');
        const msgEl = document.getElementById('system-broadcast-message');
        const linkEl = document.getElementById('system-broadcast-link');
        const iconEl = document.getElementById('system-broadcast-icon');

        const baseBanner = 'w-full px-4 py-2 text-white text-xs font-bold shadow-md z-40 relative';
        const typeStyles = {
          info: 'bg-gradient-to-r from-purple-700 via-indigo-700 to-blue-700',
          success: 'bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700',
          warning: 'bg-gradient-to-r from-amber-600 via-orange-600 to-amber-700',
          urgent: 'bg-gradient-to-r from-rose-700 via-red-600 to-rose-700'
        };
        const typeIcons = { info: '📢', success: '✅', warning: '⚠️', urgent: '🚨' };

        if (data.broadcast && data.broadcast.enabled && data.broadcast.message) {
          const bType = typeStyles[data.broadcast.type] ? data.broadcast.type : 'info';
          if (msgEl) msgEl.textContent = data.broadcast.message;
          if (iconEl) iconEl.textContent = typeIcons[bType] || '📢';
          if (linkEl) {
            if (data.broadcast.linkUrl) {
              linkEl.href = data.broadcast.linkUrl;
              linkEl.classList.remove('hidden');
            } else {
              linkEl.classList.add('hidden');
            }
          }
          if (banner) {
            banner.className = `${baseBanner} ${typeStyles[bType]}`;
          }
        } else if (data.maintenance && data.maintenance.enabled) {
          if (msgEl) msgEl.textContent = data.maintenance.message || 'Forecaster Pro is currently in Maintenance Mode.';
          if (iconEl) iconEl.textContent = '🚧';
          if (linkEl) linkEl.classList.add('hidden');
          if (banner) {
            banner.className = `${baseBanner} ${typeStyles.warning}`;
          }
        } else if (banner) {
          banner.classList.add('hidden');
        }
      } catch (e) {
        // Silent public check
      }
    },

    /* -------------------------------------------------------------------------
     * DYNAMIC MODAL INJECTION & UI MOUNTING
     * Appends modals directly to document.body for true full viewport
     * responsiveness across mobile phones, tablets, laptops, and desktops.
     * ------------------------------------------------------------------------- */
    ensureModalsInjected: function() {
      // Remove any outdated or trapped modal instances
      const oldModals = document.getElementById('forecaster-auth-dynamic-modals');
      if (oldModals && oldModals.parentNode !== document.body) {
        oldModals.remove();
      }

      if (document.getElementById('sub-users-modal')) return;

      const modalsHTML = `
        <!-- =================== WORKSPACE TEAM & RBAC ACCESS MODAL =================== -->
        <div id="sub-users-modal" class="hidden fixed inset-0 z-[100] overflow-y-auto bg-slate-950/80 backdrop-blur-md p-3 sm:p-6 flex items-center justify-center transition-all duration-200" style="position: fixed; inset: 0; z-index: 100; overflow-y: auto; display: none;" onclick="if (event.target === this) window.ForecasterAuth.closeSubUsersModal()" role="dialog" aria-modal="true" aria-labelledby="sub-users-modal-title">
          <div class="relative w-full max-w-2xl bg-white dark:bg-slate-800 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-700 flex flex-col my-auto max-h-[92vh] sm:max-h-[88vh] min-h-0 overflow-hidden animate-in fade-in zoom-in-95 duration-150" style="margin: auto;" onclick="event.stopPropagation()">
            
            <!-- Modal Fixed Header -->
            <div class="p-4 sm:p-6 pb-3 border-b border-slate-100 dark:border-slate-700/80 shrink-0 bg-white/95 dark:bg-slate-800/95 backdrop-blur-sm z-10">
              <div class="flex items-start justify-between gap-3 sm:gap-4">
                <div class="flex items-center gap-3 min-w-0">
                  <div class="w-10 h-10 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center text-lg font-black shadow-md shadow-blue-500/25 shrink-0">
                    👥
                  </div>
                  <div class="min-w-0">
                    <h3 id="sub-users-modal-title" class="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate">Workspace Team &amp; Access</h3>
                    <p class="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Switch verified workspaces and manage member access with Manager, Contributor, or Viewer roles.
                    </p>
                  </div>
                </div>
                <button type="button" aria-label="Close modal" class="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-700/80 dark:hover:bg-slate-700 text-slate-500 hover:text-slate-800 dark:text-slate-300 dark:hover:text-white text-xl leading-none flex items-center justify-center cursor-pointer shrink-0 transition" onclick="window.ForecasterAuth.closeSubUsersModal()">&times;</button>
              </div>

              <!-- Responsive Segmented Tabs Navigation -->
              <div class="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 dark:bg-slate-900/60 rounded-2xl mt-3 sm:mt-4 border border-slate-200/60 dark:border-slate-700/50">
                <button type="button" id="sub-users-tab-btn-access" class="px-2 sm:px-4 py-2 text-xs font-bold rounded-xl bg-blue-600 text-white shadow-xs flex items-center justify-center gap-1.5 transition cursor-pointer text-center whitespace-nowrap min-w-0" onclick="window.ForecasterAuth.switchSubUsersTab('access')">
                  <span class="shrink-0">🛡️</span>
                  <span class="truncate">Workspace &amp; Invite</span>
                </button>
                <button type="button" id="sub-users-tab-btn-list" class="px-2 sm:px-4 py-2 text-xs font-semibold rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 flex items-center justify-center gap-1.5 transition cursor-pointer text-center whitespace-nowrap min-w-0" onclick="window.ForecasterAuth.switchSubUsersTab('list')">
                  <span class="shrink-0">👥</span>
                  <span class="whitespace-nowrap">Team (<span id="sub-users-count-badge">0</span>)</span>
                </button>
              </div>
            </div>

            <!-- Modal Scrollable Body -->
            <div class="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4 sm:p-6 space-y-4">
              
              <!-- PANE 1: VERIFIED SUPABASE WORKSPACE ACCESS & OWNER INVITATION -->
              <div id="sub-users-tab-pane-access" class="space-y-4 min-w-0">
                <div id="vanilla-subusers-workspace-root" class="empty:hidden min-w-0"></div>
              </div>

              <!-- PANE 2: VERIFIED WORKSPACE TEAM LIST -->
              <div id="sub-users-tab-pane-list" class="hidden space-y-3 min-w-0">
                <div class="flex items-center justify-between gap-2 pb-1">
                  <p class="text-xs text-slate-500 dark:text-slate-400">Verified members in your active organization workspace.</p>
                  <button type="button" class="text-xs font-bold text-blue-600 hover:underline cursor-pointer flex items-center gap-1 whitespace-nowrap shrink-0" onclick="window.ForecasterAuth.loadSubUsers()">
                    <span>🔄</span> Refresh
                  </button>
                </div>
                <div id="sub-users-list"></div>
              </div>

            </div>
          </div>
        </div>

        <!-- =================== MANDATORY FIRST-LOGIN PASSWORD CHANGE POP-UP MODAL =================== -->
        <div id="first-login-change-password-modal" class="hidden fixed inset-0 z-[100] overflow-y-auto bg-slate-950/80 backdrop-blur-md p-4 flex items-center justify-center transition-all duration-200" style="position: fixed; inset: 0; z-index: 100; overflow-y: auto; display: none;" role="dialog" aria-modal="true">
          <div class="relative w-full max-w-md rounded-3xl bg-white dark:bg-slate-800 p-6 sm:p-7 shadow-2xl border-2 border-amber-400 dark:border-amber-600 space-y-4 animate-in fade-in zoom-in-95 duration-200 my-auto" style="margin: auto;" onclick="event.stopPropagation()">
            
            <div class="flex items-start gap-3">
              <div class="w-10 h-10 rounded-2xl bg-amber-500 text-white flex items-center justify-center text-lg font-black shrink-0 shadow-md shadow-amber-500/25">
                🔐
              </div>
              <div>
                <h3 class="text-base font-extrabold text-slate-900 dark:text-white">Mandatory Password Change</h3>
                <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Welcome to Forecaster Pro! You logged in with a temporary password sent via email. For your security, please create your permanent password.
                </p>
              </div>
            </div>

            <div id="change-pass-error-banner" class="hidden p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold"></div>

            <form class="space-y-3.5" onsubmit="window.ForecasterAuth.handleChangePasswordSubmit(event)">
              <div>
                <label class="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Temporary Password (from Email)</label>
                <div class="relative">
                  <input type="password" id="change-pass-current" required class="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 pr-10 text-xs font-semibold text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none" placeholder="Enter temporary password"/>
                  <button type="button" class="absolute right-3 top-3 text-slate-400 hover:text-slate-600 text-sm" onclick="window.ForecasterAuth.togglePasswordVisibility('change-pass-current', this)">👁️</button>
                </div>
              </div>

              <div>
                <div class="flex items-center justify-between mb-1">
                  <label for="change-pass-new" class="block text-xs font-bold text-slate-600 dark:text-slate-300">New Permanent Password (min 8 characters)</label>
                  <div class="relative inline-block group">
                    <button type="button" aria-label="Password complexity requirements" aria-describedby="change-pass-tooltip" class="inline-flex items-center justify-center w-4 h-4 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 text-[10px] font-black cursor-pointer hover:bg-blue-200 focus:outline-none focus:ring-2 focus:ring-blue-500" onclick="window.ForecasterAuth.toggleComplexityTooltip('change-pass-tooltip')" title="Min 8 chars, uppercase, lowercase, numeric digit, and special symbol">i</button>
                    <div id="change-pass-tooltip" role="tooltip" class="hidden group-hover:block group-focus-within:block absolute right-0 bottom-6 z-50 w-60 p-3 rounded-xl bg-slate-900 text-white text-[10.5px] leading-relaxed shadow-xl border border-slate-700">
                      <div class="font-bold text-blue-300 mb-1">Password Complexity Requirements</div>
                      <ul class="list-disc pl-3.5 space-y-0.5 text-slate-200">
                        <li>Minimum 8 characters (12+ for high entropy)</li>
                        <li>At least 1 uppercase letter (A-Z)</li>
                        <li>At least 1 lowercase letter (a-z)</li>
                        <li>At least 1 numeric digit (0-9)</li>
                        <li>At least 1 special symbol (!@#$%^&amp;*)</li>
                      </ul>
                    </div>
                  </div>
                </div>
                <div class="relative">
                  <input type="password" id="change-pass-new" required minlength="8" oninput="window.ForecasterAuth.updatePasswordStrength('change-pass-new', 'change-strength')" class="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 pr-10 text-xs font-semibold text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none" placeholder="Min 8 chars: upper, lower, digit, symbol"/>
                  <button type="button" class="absolute right-3 top-3 text-slate-400 hover:text-slate-600 text-sm" onclick="window.ForecasterAuth.togglePasswordVisibility('change-pass-new', this)">👁️</button>
                </div>
                <div id="change-strength-container" class="mt-2 space-y-1">
                  <div class="grid grid-cols-4 gap-1.5 h-1.5" role="progressbar" aria-label="Password strength" aria-valuemin="0" aria-valuemax="4" aria-valuenow="0" id="change-strength-meter">
                    <div id="change-strength-bar-1" class="rounded-full bg-slate-200 dark:bg-slate-700 transition-colors duration-200"></div>
                    <div id="change-strength-bar-2" class="rounded-full bg-slate-200 dark:bg-slate-700 transition-colors duration-200"></div>
                    <div id="change-strength-bar-3" class="rounded-full bg-slate-200 dark:bg-slate-700 transition-colors duration-200"></div>
                    <div id="change-strength-bar-4" class="rounded-full bg-slate-200 dark:bg-slate-700 transition-colors duration-200"></div>
                  </div>
                  <div class="flex items-center justify-between text-[10.5px]">
                    <span id="change-strength-label" class="font-bold text-slate-400">Strength: Not entered</span>
                    <span id="change-strength-hint" class="text-slate-400">Aim for high entropy</span>
                  </div>
                </div>
              </div>

              <div>
                <label class="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Confirm Permanent Password</label>
                <input type="password" id="change-pass-confirm" required minlength="8" class="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 text-xs font-semibold text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none" placeholder="Repeat your new password"/>
              </div>

              <button type="submit" class="w-full py-3.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white rounded-xl text-xs font-bold transition shadow-md shadow-blue-500/25 flex items-center justify-center gap-1.5 cursor-pointer">
                <span>🛡️</span> Set Permanent Password &amp; Continue
              </button>

              <div class="text-center pt-1">
                <button type="button" class="text-xs text-rose-500 hover:underline cursor-pointer" onclick="window.ForecasterAuth.logout()">
                  Sign out instead
                </button>
              </div>
            </form>
          </div>
        </div>
      `;

      const div = document.createElement('div');
      div.id = 'forecaster-auth-dynamic-modals';
      div.innerHTML = modalsHTML;
      document.body.appendChild(div);
    },

    updateUI: function() {
      const user = this.getUser();
      const isLoggedIn = this.isLoggedIn();
      const isPrimary = this.isPrimaryUser();
      const role = this.getRole();
      const roleCfg = (role && ROLE_CONFIG[role]) ? ROLE_CONFIG[role] : ROLE_CONFIG.member;

      const loginBtn = document.getElementById('header-login-btn');
      const dropdownName = document.getElementById('dropdown-user-name');
      const dropdownEmail = document.getElementById('dropdown-user-email');
      const dropdownTier = document.getElementById('dropdown-user-tier');
      const dropdownAvatar = document.getElementById('dropdown-user-avatar');
      const subuserHint = document.getElementById('auth-register-subuser-hint');

      const isChecklistRoute = (() => {
        try {
          return typeof window !== 'undefined' && typeof window.location !== 'undefined' && new URLSearchParams(window.location.search || '').has('checklist');
        } catch (_) {
          return false;
        }
      })();
      const isAuthedOrDemo = Boolean(isLoggedIn && user);
      const isDemoSession = Boolean(this.isDemoMode());

      const landingGateEl = document.getElementById('public-unauth-landing-gate');
      const primaryNavEl = document.getElementById('app-primary-nav');
      const mainShellEl = document.getElementById('app-main-shell');
      const mobileBottomNavEl = document.getElementById('mobile-bottom-nav');
      const demoBannerEl = document.getElementById('demo-mode-banner');

      if (landingGateEl) {
        landingGateEl.classList.toggle('hidden', isAuthedOrDemo || isChecklistRoute);
      }
      if (primaryNavEl) {
        primaryNavEl.setAttribute('data-signed-in', isAuthedOrDemo ? 'true' : 'false');
        primaryNavEl.classList.add('hidden', 'md:flex');
        if (typeof primaryNavEl.querySelectorAll === 'function') {
          primaryNavEl.querySelectorAll('[data-desktop-auth-nav="true"], .nav-link').forEach((navLink) => {
            navLink.classList.toggle('hidden', !isAuthedOrDemo);
          });
        }
      }
      const desktopProfileBtnEl = document.getElementById('desktop-nav-profile-btn');
      if (desktopProfileBtnEl) {
        desktopProfileBtnEl.classList.remove('hidden');
        desktopProfileBtnEl.classList.add('inline-flex');
      }
      if (mainShellEl) {
        mainShellEl.classList.toggle('hidden', !isAuthedOrDemo);
      }
      if (mobileBottomNavEl) {
        mobileBottomNavEl.classList.remove('hidden');
        if (typeof mobileBottomNavEl.querySelectorAll === 'function') {
          mobileBottomNavEl.querySelectorAll('[data-mobile-auth-nav="true"]').forEach((navBtn) => {
            navBtn.classList.toggle('hidden', !isAuthedOrDemo);
          });
        }
        const mobileProfileBtnEl = document.getElementById('mobile-nav-profile-btn');
        if (mobileProfileBtnEl) {
          mobileProfileBtnEl.classList.remove('hidden');
          if (mobileProfileBtnEl.style) mobileProfileBtnEl.style.display = 'flex';
        }
        if (typeof window !== 'undefined' && window.ForecasterModules && typeof window.ForecasterModules.applyModuleVisibility === 'function') {
          try { window.ForecasterModules.applyModuleVisibility(); } catch (_) {}
        }
      }
      if (demoBannerEl) {
        demoBannerEl.classList.toggle('hidden', !(isAuthedOrDemo && isDemoSession));
      }

      const buildFallbackUserIcon = (sizeClass) => {
        if (typeof document !== 'undefined' && typeof document.createElementNS === 'function') {
          const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          svg.setAttribute('class', `${sizeClass || 'w-3.5 h-3.5'} pointer-events-none`);
          svg.setAttribute('fill', 'none');
          svg.setAttribute('stroke', 'currentColor');
          svg.setAttribute('stroke-width', '2.2');
          svg.setAttribute('viewBox', '0 0 24 24');
          svg.setAttribute('aria-hidden', 'true');
          const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          path.setAttribute('stroke-linecap', 'round');
          path.setAttribute('stroke-linejoin', 'round');
          path.setAttribute('d', 'M20 21a8 8 0 0 0-16 0');
          const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          circle.setAttribute('cx', '12');
          circle.setAttribute('cy', '7');
          circle.setAttribute('r', '4');
          circle.setAttribute('stroke-linecap', 'round');
          circle.setAttribute('stroke-linejoin', 'round');
          svg.appendChild(path);
          svg.appendChild(circle);
          return svg;
        }
        return makeEl('span', '', '👤');
      };

      const isArLang = typeof window !== 'undefined' && window.ForecasterI18n && typeof window.ForecasterI18n.isRtl === 'function' && window.ForecasterI18n.isRtl();
      const syncWorkspaceMenuItems = (showWorkspaceItems) => {
        [
          'profile-menu-accounts-btn',
          'profile-menu-inventory-btn',
          'dropdown-user-role',
          'dropdown-user-tier',
          'dropdown-cloud-sync-badge'
        ].forEach((id) => {
          const el = document.getElementById(id);
          if (el) el.classList.toggle('hidden', !showWorkspaceItems);
        });
        const signBtn = document.getElementById('profile-menu-signout-btn');
        const signIcon = document.getElementById('profile-menu-signout-icon');
        const signLabel = document.getElementById('profile-menu-signout-label');
        const signSub = document.getElementById('profile-menu-signout-sub');
        if (signBtn) {
          signBtn.className = showWorkspaceItems
            ? 'w-full min-h-[44px] text-start px-3 py-2 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition flex items-center justify-between cursor-pointer'
            : 'w-full min-h-[44px] text-start px-3 py-2 rounded-xl text-xs font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition flex items-center justify-between cursor-pointer';
        }
        if (signIcon) signIcon.textContent = showWorkspaceItems ? '🚪' : '🔓';
        if (signLabel) {
          signLabel.textContent = showWorkspaceItems
            ? (isArLang ? 'تسجيل الخروج' : 'Sign Out')
            : (isArLang ? 'تسجيل الدخول / إنشاء حساب' : 'Sign In / Register');
        }
        if (signSub) {
          signSub.textContent = showWorkspaceItems
            ? (isArLang ? 'تبديل الحساب' : 'Switch account')
            : (isArLang ? 'الوصول لمساحة العمل' : 'Access workspace');
        }
        const settingsSignBtn = document.getElementById('settings-signout-fallback-btn');
        const settingsSignIcon = document.getElementById('settings-signout-fallback-icon');
        const settingsSignLabel = document.getElementById('settings-signout-fallback-label');
        const settingsStatusEl = document.getElementById('settings-auth-session-status');
        if (settingsSignBtn) {
          settingsSignBtn.className = showWorkspaceItems
            ? 'px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shrink-0'
            : 'px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shrink-0';
        }
        if (settingsSignIcon) settingsSignIcon.textContent = showWorkspaceItems ? '🚪' : '🔓';
        if (settingsSignLabel) {
          settingsSignLabel.textContent = showWorkspaceItems
            ? (isDemoSession ? (isArLang ? 'إنهاء العرض التجريبي' : 'Exit Demo') : (isArLang ? 'تسجيل الخروج' : 'Sign Out'))
            : (isArLang ? 'تسجيل الدخول / إنشاء حساب' : 'Sign In / Register');
        }
        if (settingsStatusEl) {
          settingsStatusEl.textContent = showWorkspaceItems && user
            ? (isArLang ? `الحساب: ${user.name || user.email || ''}` : `Signed in as ${user.name || user.email || 'Member'}`)
            : (isArLang ? 'غير مسجل الدخول' : 'Not signed in');
        }
      };
      this.syncAuthFallbackUI = () => syncWorkspaceMenuItems(Boolean(this.isLoggedIn() && this.getUser()));
      syncWorkspaceMenuItems(isAuthedOrDemo);

      this.ensureModalsInjected();

      if (isLoggedIn && user) {
        if (loginBtn) loginBtn.classList.add('hidden');
        if (subuserHint) subuserHint.classList.toggle('hidden', !isPrimary);

        const initials = getInitials(user.name);
        const avatarUrl = user.avatarUrl || '';
        const safeDataImage = sanitizeAvatarUrl(avatarUrl);

        const renderDropdownAvatarInto = (el) => {
          if (!el) return;
          if (safeDataImage) {
            el.className = 'w-11 h-11 rounded-2xl overflow-hidden shadow-md shrink-0 border border-slate-200 dark:border-slate-700 hover:ring-2 hover:ring-blue-500/50 transition cursor-pointer';
            const img = makeEl('img', 'w-full h-full object-cover');
            img.src = safeDataImage;
            img.alt = 'Profile';
            el.replaceChildren(img);
          } else if (typeof avatarUrl === 'string' && avatarUrl.startsWith('preset:')) {
            const p = avatarUrl.replace('preset:', '');
            const grads = { avatar_purple: 'from-purple-500 to-pink-500', avatar_emerald: 'from-emerald-500 to-teal-500', avatar_amber: 'from-amber-500 to-orange-500', avatar_cyan: 'from-cyan-500 to-blue-600' };
            const icons = { avatar_purple: '✨', avatar_emerald: '🌿', avatar_amber: '⚡', avatar_cyan: '🌊' };
            el.className = `w-11 h-11 rounded-2xl bg-gradient-to-tr ${grads[p] || 'from-blue-600 to-indigo-600'} text-white font-black text-xl flex items-center justify-center shadow-md shadow-blue-500/20 shrink-0 hover:ring-2 hover:ring-blue-500/50 transition cursor-pointer overflow-hidden`;
            el.replaceChildren(makeEl('span', '', icons[p] || '👤'));
          } else {
            el.className = 'w-11 h-11 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white font-black text-sm flex items-center justify-center shadow-md shadow-blue-500/20 shrink-0 hover:ring-2 hover:ring-blue-500/50 transition cursor-pointer overflow-hidden';
            el.textContent = initials;
          }
        };

        const mobileProfileAvatar = document.getElementById('mobile-nav-profile-avatar');
        const desktopProfileAvatar = document.getElementById('desktop-nav-profile-avatar');
        const renderCompactAvatarInto = (el) => {
          if (!el) return;
          if (safeDataImage) {
            el.className = 'w-5 h-5 rounded-full overflow-hidden shadow-xs shrink-0';
            const img = makeEl('img', 'w-full h-full object-cover');
            img.src = safeDataImage;
            img.alt = 'Profile';
            el.replaceChildren(img);
          } else if (typeof avatarUrl === 'string' && avatarUrl.startsWith('preset:')) {
            const p = avatarUrl.replace('preset:', '');
            const grads = { avatar_purple: 'from-purple-500 to-pink-500', avatar_emerald: 'from-emerald-500 to-teal-500', avatar_amber: 'from-amber-500 to-orange-500', avatar_cyan: 'from-cyan-500 to-blue-600' };
            const icons = { avatar_purple: '✨', avatar_emerald: '🌿', avatar_amber: '⚡', avatar_cyan: '🌊' };
            el.className = `w-5 h-5 rounded-full bg-gradient-to-tr ${grads[p] || 'from-blue-600 to-indigo-600'} text-white font-black text-[10px] leading-none flex items-center justify-center shadow-xs shrink-0 overflow-hidden`;
            el.replaceChildren(makeEl('span', '', icons[p] || '👤'));
          } else {
            el.className = 'w-5 h-5 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 text-white font-black text-[9px] leading-none flex items-center justify-center shadow-xs shrink-0 overflow-hidden';
            el.textContent = initials;
          }
        };
        renderDropdownAvatarInto(dropdownAvatar);
        renderCompactAvatarInto(mobileProfileAvatar);
        renderCompactAvatarInto(desktopProfileAvatar);

        if (dropdownName) dropdownName.textContent = user.name || 'Member';
        if (dropdownEmail) {
          if (window.ForecasterPrivacy && typeof window.ForecasterPrivacy.setElementText === 'function') {
            window.ForecasterPrivacy.setElementText(dropdownEmail, user.email || '', '•••••@••••');
          } else {
            dropdownEmail.textContent = user.email || '';
          }
        }
        
        // Show distinct Platform vs Workspace badges in profile dropdown
        const dropdownRole = document.getElementById('dropdown-user-role');
        let dropdownWsRole = document.getElementById('dropdown-user-workspace-role');
        if (dropdownRole) {
          if (user.authProvider === 'supabase') {
            const pLabel = user.isSuperAdmin
              ? 'Platform: Super Admin'
              : (user.isAppAdmin ? 'Platform: App Admin' : 'Platform: Standard');
            dropdownRole.className = `inline-flex px-2 py-0.5 rounded-md text-[10px] font-bold border ${
              user.isSuperAdmin || user.isAppAdmin
                ? 'bg-purple-50 dark:bg-purple-950/70 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`;
            dropdownRole.textContent = pLabel;

            if (!dropdownWsRole && dropdownRole.parentElement) {
              dropdownWsRole = makeEl('span', '');
              dropdownWsRole.id = 'dropdown-user-workspace-role';
              dropdownRole.parentElement.insertBefore(dropdownWsRole, dropdownRole.nextSibling);
            }
            if (dropdownWsRole) {
              const verifiedWs = user.hasWorkspaceMembership && user.workspaceRole ? String(user.workspaceRole).toLowerCase() : null;
              const wsCfg = verifiedWs ? (ROLE_CONFIG[verifiedWs] || ROLE_CONFIG.viewer) : null;
              dropdownWsRole.className = `inline-flex px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                wsCfg
                  ? wsCfg.badgeClass
                  : 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
              }`;
              dropdownWsRole.textContent = verifiedWs ? `Workspace: ${verifiedWs}` : 'No Workspace';
            }
          } else {
            dropdownRole.className = `inline-flex px-2 py-0.5 rounded-md text-[10px] font-bold border ${roleCfg.badgeClass}`;
            dropdownRole.textContent = `${roleCfg.icon} ${roleCfg.label}`;
            if (dropdownWsRole) dropdownWsRole.remove();
          }
        }
        if (typeof window.ForecasterSubscription !== 'undefined') {
          if (typeof window.ForecasterSubscription.syncFromUser === 'function') {
            window.ForecasterSubscription.syncFromUser(user);
          } else if (typeof window.ForecasterSubscription.updateBadge === 'function') {
            window.ForecasterSubscription.updateBadge();
          }
        }

        // Strict Super Admin vs Admin Panel access gates
        const isSuperAdmin = this.isSuperAdmin();
        const hasAdminAccess = this.hasAdminPanelAccess();
        const adminUsersTabBtn = document.getElementById('admin-tab-btn-users');
        if (adminUsersTabBtn) {
          adminUsersTabBtn.classList.toggle('hidden', !hasAdminAccess);
        }
        const sampleDataBtn = document.getElementById('btn-load-sample-data');
        if (sampleDataBtn) {
          sampleDataBtn.classList.toggle('hidden', !(isLoggedIn && isSuperAdmin));
        }
        const refreshSandboxBtn = document.getElementById('menu-refresh-sandbox-btn');
        if (refreshSandboxBtn) {
          refreshSandboxBtn.classList.toggle('hidden', !(isLoggedIn && isSuperAdmin));
        }
        const resetWorkspaceLabel = document.getElementById('menu-reset-workspace-label');
        if (resetWorkspaceLabel) {
          resetWorkspaceLabel.textContent = isSuperAdmin ? 'Delete All Database Input' : 'Reset My Workspace Data';
        }
        if (!hasAdminAccess) {
          this.closeMainAdminPanel();
        }
        this.syncDemoLoginButtonVisibility();

        // Sync Mobile Drawer Team button (strictly workspace owner, separate from platform super_admin)
        this.syncSubUserMenuButton(isPrimary);

        // Conditionally render Admin Panel inside profile dropdown & mobile drawer exclusively for Admin / Super Admin
        this.syncMainAdminMenuButton(hasAdminAccess);

        // Check if user still needs to change temporary password
        if (user.mustChangePassword) {
          this.openChangePasswordModal();
        }

        // Apply role constraints (e.g. read-only mode for Viewer)
        this.applyRoleRestrictions(role);
      } else {
        if (loginBtn) loginBtn.classList.remove('hidden');
        if (subuserHint) subuserHint.classList.add('hidden');
        if (dropdownAvatar) {
          dropdownAvatar.className = 'w-11 h-11 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white font-black text-sm flex items-center justify-center shadow-md shadow-blue-500/20 shrink-0 hover:ring-2 hover:ring-blue-500/50 transition cursor-pointer overflow-hidden';
          dropdownAvatar.replaceChildren(buildFallbackUserIcon('w-5 h-5'));
        }
        const mobileProfileAvatar = document.getElementById('mobile-nav-profile-avatar');
        const desktopProfileAvatar = document.getElementById('desktop-nav-profile-avatar');
        [mobileProfileAvatar, desktopProfileAvatar].forEach((av) => {
          if (av) {
            av.className = 'w-5 h-5 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 text-white font-black text-[9px] leading-none flex items-center justify-center shadow-xs shrink-0 overflow-hidden';
            av.replaceChildren(buildFallbackUserIcon('w-3.5 h-3.5'));
          }
        });
        if (dropdownName) dropdownName.textContent = isArLang ? 'غير مسجل الدخول' : 'Not signed in';
        if (dropdownEmail) dropdownEmail.textContent = isArLang ? 'سجل الدخول لمزامنة مساحة عملك' : 'Sign in to sync your workspace';
        const sampleDataBtn = document.getElementById('btn-load-sample-data');
        if (sampleDataBtn) sampleDataBtn.classList.add('hidden');
        const refreshSandboxBtn = document.getElementById('menu-refresh-sandbox-btn');
        if (refreshSandboxBtn) refreshSandboxBtn.classList.add('hidden');
        const resetWorkspaceLabel = document.getElementById('menu-reset-workspace-label');
        if (resetWorkspaceLabel) resetWorkspaceLabel.textContent = 'Reset My Workspace Data';
        this.closeMainAdminPanel();
        this.syncDemoLoginButtonVisibility();
        this.syncSubUserMenuButton(false);
        this.syncMainAdminMenuButton(false);
        this.applyRoleRestrictions(null);
      }
      this.syncBetaFeedbackButtons();
      if (typeof window !== 'undefined' && typeof window.updateHeaderSyncStatusPill === 'function') {
        window.updateHeaderSyncStatusPill();
      }
      if (typeof window !== 'undefined' && window.ForecasterSettings) {
        if (typeof window.ForecasterSettings.syncRoleVisibility === 'function') {
          window.ForecasterSettings.syncRoleVisibility();
        }
        if (typeof window.ForecasterSettings.renderAccordion === 'function') {
          window.ForecasterSettings.renderAccordion();
        }
      }
      if (typeof window !== 'undefined' && window.ForecasterPrivacy && typeof window.ForecasterPrivacy.applyMasking === 'function') {
        window.ForecasterPrivacy.applyMasking();
      }
      this.syncProfileMenuActiveState();
      this.renderWorkspaceAccessControls();
    },

    syncSubUserMenuButton: function(isPrimary) {
      // Remove any legacy Team button id cleanly
      const legacyTeamBtn = document.getElementById('profile-menu-sub-users-btn');
      if (legacyTeamBtn) legacyTeamBtn.remove();

      const isAr = typeof window !== 'undefined' && window.ForecasterI18n && typeof window.ForecasterI18n.isRtl === 'function' && window.ForecasterI18n.isRtl();
      const teamTitle = isAr ? 'فريق مساحة العمل والوصول' : 'Workspace Team & Access';
      const teamSub = isAr ? 'تبديل مساحة العمل ودعوة الأعضاء' : 'organization_members & invites';
      const teamBadge = isAr ? 'المالك' : 'Owner';

      // Inside Consolidated Profile Dropdown (exclusively for verified organization_members owner / primary owner)
      const profileMenu = document.getElementById('profile-dropdown-menu');
      if (profileMenu) {
        let teamWrap = document.getElementById('profile-menu-team-wrap');
        if (isPrimary) {
          if (!teamWrap) {
            teamWrap = document.createElement('div');
            teamWrap.id = 'profile-menu-team-wrap';
            teamWrap.className = 'p-2';

            const teamBtn = document.createElement('button');
            teamBtn.id = 'profile-menu-team-btn';
            teamBtn.type = 'button';
            teamBtn.setAttribute('role', 'menuitem');
            teamBtn.setAttribute('data-profile-menu-item', 'team');
            teamBtn.className = 'w-full min-h-[44px] text-start px-3 py-2 rounded-xl bg-blue-50/70 hover:bg-blue-100/80 dark:bg-blue-950/35 dark:hover:bg-blue-900/50 text-blue-900 dark:text-blue-200 transition flex items-center justify-between gap-2 cursor-pointer border border-blue-200/80 dark:border-blue-800/60';
            teamBtn.onclick = () => {
              window.ForecasterAuth.closeProfileDropdown();
              window.ForecasterAuth.openSubUsersModal('access');
            };

            const left = document.createElement('span');
            left.className = 'flex items-center gap-2.5 min-w-0';
            const icon = document.createElement('span');
            icon.className = 'text-base shrink-0';
            icon.textContent = '👥';
            const textWrap = document.createElement('span');
            textWrap.className = 'min-w-0';
            const titleEl = document.createElement('span');
            titleEl.id = 'profile-menu-team-title';
            titleEl.className = 'block font-bold text-xs text-blue-800 dark:text-blue-200 truncate';
            titleEl.textContent = teamTitle;
            const subEl = document.createElement('span');
            subEl.id = 'profile-menu-team-sub';
            subEl.className = 'block text-[10px] text-blue-700/80 dark:text-blue-300/80 truncate';
            subEl.textContent = teamSub;
            textWrap.appendChild(titleEl);
            textWrap.appendChild(subEl);
            left.appendChild(icon);
            left.appendChild(textWrap);

            const badge = document.createElement('span');
            badge.id = 'profile-menu-team-badge';
            badge.className = 'text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/70 text-emerald-800 dark:text-emerald-200 shrink-0';
            badge.textContent = teamBadge;

            teamBtn.appendChild(left);
            teamBtn.appendChild(badge);
            teamWrap.appendChild(teamBtn);

            const adminWrap = document.getElementById('profile-menu-admin-wrap');
            const signOutBtn = document.getElementById('profile-menu-signout-btn');
            const signOutWrap = signOutBtn ? signOutBtn.closest('div') : null;
            const insertAnchor = (adminWrap && adminWrap.parentElement === profileMenu) ? adminWrap : signOutWrap;
            if (insertAnchor && insertAnchor.parentElement === profileMenu) {
              profileMenu.insertBefore(teamWrap, insertAnchor);
            } else {
              profileMenu.appendChild(teamWrap);
            }
          } else {
            const titleEl = document.getElementById('profile-menu-team-title');
            const subEl = document.getElementById('profile-menu-team-sub');
            const badge = document.getElementById('profile-menu-team-badge');
            if (titleEl) titleEl.textContent = teamTitle;
            if (subEl) subEl.textContent = teamSub;
            if (badge) badge.textContent = teamBadge;
          }
        } else if (teamWrap) {
          teamWrap.remove();
        }
      }

      // In Mobile More Drawer
      const mobileDrawer = document.getElementById('mobile-more-drawer');
      if (mobileDrawer) {
        let drawerTeamBtn = document.getElementById('drawer-sub-users-btn');
        if (isPrimary) {
          if (!drawerTeamBtn) {
            drawerTeamBtn = document.createElement('button');
            drawerTeamBtn.id = 'drawer-sub-users-btn';
            drawerTeamBtn.type = 'button';
            drawerTeamBtn.className = 'w-full p-2.5 bg-gradient-to-r from-blue-50 to-indigo-50 dark:from-blue-950/40 dark:to-indigo-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer';
            drawerTeamBtn.onclick = () => window.ForecasterAuth.openSubUsersModal('access');
            drawerTeamBtn.innerHTML = `
              <span class="flex items-center gap-2"><span>👥</span> Workspace Team &amp; Access</span>
              <span class="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">Workspace Owner</span>
            `;
            const toolsSection = mobileDrawer.querySelector('.pt-2.border-t');
            if (toolsSection) {
              toolsSection.insertBefore(drawerTeamBtn, toolsSection.firstChild);
            }
          }
        } else if (drawerTeamBtn) {
          drawerTeamBtn.remove();
        }
      }
    },

    syncMainAdminMenuButton: function(hasAdminAccess) {
      const isSuperAdmin = this.isSuperAdmin();
      const isAr = typeof window !== 'undefined' && window.ForecasterI18n && typeof window.ForecasterI18n.isRtl === 'function' && window.ForecasterI18n.isRtl();
      const roleLabel = isSuperAdmin ? (isAr ? 'مشرف أعلى' : 'Super Admin') : (isAr ? 'مدير' : 'Admin');
      const adminTitleText = isAr ? 'لوحة الإدارة' : 'Admin Panel';
      const adminSubText = isAr ? 'المستخدمون والحوكمة وضوابط المنصة' : 'Users, governance & platform controls';
      const activeText = isAr ? 'نشط' : 'Active';

      // In Consolidated Profile Dropdown (strictly gated & separated before Sign Out)
      const profileMenu = document.getElementById('profile-dropdown-menu');
      if (profileMenu) {
        let adminWrap = document.getElementById('profile-menu-admin-wrap');
        if (hasAdminAccess) {
          if (!adminWrap) {
            adminWrap = document.createElement('div');
            adminWrap.id = 'profile-menu-admin-wrap';
            adminWrap.className = 'p-2';

            const adminBtn = document.createElement('button');
            adminBtn.id = 'profile-menu-main-admin-btn';
            adminBtn.type = 'button';
            adminBtn.setAttribute('role', 'menuitem');
            adminBtn.setAttribute('data-profile-menu-item', 'admin');
            adminBtn.className = 'w-full min-h-[44px] text-start px-3 py-2 rounded-xl bg-purple-50 hover:bg-purple-100/80 dark:bg-purple-950/40 dark:hover:bg-purple-900/50 text-purple-900 dark:text-purple-200 transition flex items-center justify-between gap-2 cursor-pointer border border-purple-200/80 dark:border-purple-800/60 shadow-xs';
            adminBtn.onclick = () => {
              window.ForecasterAuth.openMainAdminPanel();
              window.ForecasterAuth.closeProfileDropdown();
            };

            const left = document.createElement('span');
            left.className = 'flex items-center gap-2.5 min-w-0';
            const icon = document.createElement('span');
            icon.className = 'text-base shrink-0';
            icon.textContent = '🛡️';
            const textWrap = document.createElement('span');
            textWrap.className = 'min-w-0';
            const titleEl = document.createElement('span');
            titleEl.id = 'profile-menu-admin-title';
            titleEl.className = 'block font-extrabold text-xs text-purple-700 dark:text-purple-300 truncate';
            titleEl.textContent = adminTitleText;
            const subEl = document.createElement('span');
            subEl.id = 'profile-menu-admin-sub';
            subEl.className = 'block text-[10px] text-purple-600/80 dark:text-purple-400 truncate';
            subEl.textContent = adminSubText;
            textWrap.appendChild(titleEl);
            textWrap.appendChild(subEl);
            left.appendChild(icon);
            left.appendChild(textWrap);

            const right = document.createElement('span');
            right.className = 'flex items-center gap-1 shrink-0';
            const roleBadge = document.createElement('span');
            roleBadge.id = 'profile-menu-admin-role-badge';
            roleBadge.className = 'text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-purple-200 dark:bg-purple-800 text-purple-900 dark:text-purple-100';
            roleBadge.textContent = roleLabel;
            const activePill = document.createElement('span');
            activePill.setAttribute('data-active-indicator', '');
            activePill.className = 'hidden px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase bg-purple-600 text-white';
            activePill.textContent = activeText;
            right.appendChild(roleBadge);
            right.appendChild(activePill);

            adminBtn.appendChild(left);
            adminBtn.appendChild(right);
            adminWrap.appendChild(adminBtn);

            const signOutBtn = document.getElementById('profile-menu-signout-btn');
            const signOutWrap = signOutBtn ? signOutBtn.closest('div') : null;
            if (signOutWrap && signOutWrap.parentElement === profileMenu) {
              profileMenu.insertBefore(adminWrap, signOutWrap);
            } else {
              profileMenu.appendChild(adminWrap);
            }
          } else {
            const titleEl = document.getElementById('profile-menu-admin-title');
            const subEl = document.getElementById('profile-menu-admin-sub');
            const roleBadge = document.getElementById('profile-menu-admin-role-badge');
            if (titleEl) titleEl.textContent = adminTitleText;
            if (subEl) subEl.textContent = adminSubText;
            if (roleBadge) roleBadge.textContent = roleLabel;
          }
        } else {
          if (adminWrap) adminWrap.remove();
          const strayAdminBtn = document.getElementById('profile-menu-main-admin-btn');
          if (strayAdminBtn) strayAdminBtn.remove();
        }
      }

      // In Mobile More Drawer
      const mobileDrawer = document.getElementById('mobile-more-drawer');
      if (mobileDrawer) {
        let drawerAdminBtn = document.getElementById('drawer-main-admin-btn');
        if (hasAdminAccess) {
          if (!drawerAdminBtn) {
            drawerAdminBtn = document.createElement('button');
            drawerAdminBtn.id = 'drawer-main-admin-btn';
            drawerAdminBtn.type = 'button';
            drawerAdminBtn.className = 'w-full p-2.5 bg-gradient-to-r from-purple-100 to-indigo-100 dark:from-purple-950/60 dark:to-indigo-950/60 text-purple-900 dark:text-purple-200 border border-purple-300 dark:border-purple-800 rounded-xl text-xs font-black flex items-center justify-between cursor-pointer shadow-xs mb-2';
            drawerAdminBtn.onclick = () => window.ForecasterAuth.openMainAdminPanel();
            drawerAdminBtn.innerHTML = `
              <span class="flex items-center gap-2"><span>🛡️</span> Admin Panel</span>
              <span class="text-[10px] font-extrabold text-purple-700 dark:text-purple-300">${roleLabel}</span>
            `;
            const toolsSection = mobileDrawer.querySelector('.pt-2.border-t');
            if (toolsSection) {
              toolsSection.insertBefore(drawerAdminBtn, toolsSection.firstChild);
            }
          }
        } else if (drawerAdminBtn) {
          drawerAdminBtn.remove();
        }
      }
    },

    applyRoleRestrictions: function(role) {
      const r = String(role || '').trim().toLowerCase();

      document.querySelectorAll('[data-rbac-locked="true"]').forEach(el => {
        if ('disabled' in el) el.disabled = false;
        el.classList.remove('opacity-50', 'cursor-not-allowed', 'pointer-events-none');
        el.removeAttribute('data-rbac-locked');
        el.removeAttribute('data-rbac-msg');
        if (el.getAttribute('data-rbac-title-added') === 'true') {
          el.removeAttribute('title');
          el.removeAttribute('data-rbac-title-added');
        }
      });

      const lockSelectors = (selectors, msg) => {
        selectors.forEach(sel => {
          document.querySelectorAll(sel).forEach(el => {
            if ('disabled' in el) el.disabled = true;
            el.setAttribute('data-rbac-locked', 'true');
            el.setAttribute('data-rbac-msg', msg);
            if (!el.getAttribute('title')) {
              el.setAttribute('title', msg);
              el.setAttribute('data-rbac-title-added', 'true');
            }
            el.classList.add('opacity-50', 'cursor-not-allowed');
            if (el.tagName === 'INPUT' && el.type === 'file') {
              el.classList.add('pointer-events-none');
            }
          });
        });
      };

      if (r === 'viewer') {
        lockSelectors([
          '#unified-txn-form input, #unified-txn-form select, #unified-txn-form textarea, #unified-txn-form button[type="submit"]',
          '#txn-form button[type="submit"]',
          '#stock-form input, #stock-form select, #stock-form button[type="submit"]',
          '#pharmacy-form input, #pharmacy-form select, #pharmacy-form button[type="submit"]',
          '#spareparts-form input, #spareparts-form select, #spareparts-form button[type="submit"]',
          '#rental-contract-form input, #rental-contract-form select, #rental-contract-form textarea, #rental-contract-form button[type="submit"]',
          '#vehicle-registration-form input, #vehicle-registration-form select, #vehicle-registration-form button[type="submit"]',
          '#vehicle-fuel-form input, #vehicle-fuel-form select, #vehicle-fuel-form button[type="submit"]',
          '#vehicle-maintenance-form input, #vehicle-maintenance-form select, #vehicle-maintenance-form button[type="submit"]',
          '#vehicle-form button[type="submit"]',
          '#account-form input, #account-form select, #account-form button[type="submit"]',
          '#budget-income-input, #budget-expense-input, #btn-auto-calc-allocations',
          '#bk-confirm-restore-btn, #import-json-file, #upload-accounts-backup-file',
          'button[onclick*="sendChecklistViaWhatsApp"]',
          'button[onclick*="loadGenericSampleData"]',
          'button[onclick*="approveRestockChecklistItem"]',
          'button[onclick*="rejectRestockChecklist"]'
        ], 'Read-only access: Viewer role cannot modify workspace records.');
      } else if (r === 'member' || r === 'contributor') {
        lockSelectors([
          '#account-form input, #account-form select, #account-form button[type="submit"]',
          '#budget-income-input, #budget-expense-input, #btn-auto-calc-allocations',
          '#bk-confirm-restore-btn, #import-json-file, #upload-accounts-backup-file',
          'button[onclick*="approveRestockChecklistItem"]',
          'button[onclick*="rejectRestockChecklist"]'
        ], 'Restricted: Owner or Manager role required for accounts, budgets, restores, and approvals.');
      }

      if (typeof window !== 'undefined' && window.ForecasterSupabase && typeof window.ForecasterSupabase.renderPendingRestockApprovals === 'function') {
        window.ForecasterSupabase.renderPendingRestockApprovals();
      }
    },

    init: async function() {
      this.ensureModalsInjected();
      // Hydrate header/profile UI synchronously from persisted localStorage before async verification
      this.updateUI();

      const applyAuthenticatedSession = async (userObj, activeToken) => {
        this._cookieSessionActive = true;
        localStorage.removeItem('forecaster_explicit_logout');
        localStorage.setItem(AUTH_USER_KEY, JSON.stringify(userObj));
        if (activeToken) {
          localStorage.setItem(AUTH_TOKEN_KEY, activeToken);
        }
        localStorage.setItem('forecaster_is_demo', userObj.isDemo ? 'true' : 'false');
        try {
          const prof = JSON.parse(localStorage.getItem('forecaster_profile_user') || '{}');
          prof.name = userObj.name || prof.name;
          prof.email = userObj.email || prof.email;
          prof.propertyRole = userObj.propertyRole || 'tenant';
          if (userObj.avatarUrl) {
            prof.avatarUrl = userObj.avatarUrl;
          } else if (prof.avatarUrl) {
            userObj.avatarUrl = prof.avatarUrl;
            localStorage.setItem(AUTH_USER_KEY, JSON.stringify(userObj));
          }
          if (userObj.subscription_tier || userObj.tier) {
            prof.subscription_tier = userObj.subscription_tier || userObj.tier;
          }
          localStorage.setItem('forecaster_profile_user', JSON.stringify(prof));
        } catch (e) {}
        if (typeof window.refreshRentCategoryForPropertyRole === 'function') {
          window.refreshRentCategoryForPropertyRole();
        } else if (typeof window.applyPropertyRoleToBudgetBlueprints === 'function') {
          window.applyPropertyRoleToBudgetBlueprints();
        }
        if (typeof window !== 'undefined') {
          syncSubscriptionState(userObj);
        }
        if (window.ForecasterCloudSync && userObj.vaultId) {
          const currentVault = window.ForecasterCloudSync.getVaultId();
          const hasPendingLocal = localStorage.getItem('forecaster_cloud_pending_changes') === 'true';
          window.ForecasterCloudSync.setVaultId(userObj.vaultId, false);
          if (hasPendingLocal && currentVault === userObj.vaultId) {
            await window.ForecasterCloudSync.syncNow(false);
          } else if (currentVault !== userObj.vaultId || (userObj.authProvider === 'supabase' && !hasPendingLocal)) {
            await window.ForecasterCloudSync.pullVault(userObj.vaultId, userObj.authProvider !== 'supabase' && !hasPendingLocal);
          }
        }
        if (typeof window.loadIntegratedDatabases === 'function') window.loadIntegratedDatabases();
        if (typeof window.loadVehicleDatabase === 'function') window.loadVehicleDatabase();
        if (typeof window.loadRentalDatabase === 'function') window.loadRentalDatabase();
        if (typeof window.rpmLoad === 'function') window.rpmLoad();
        if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
        if (typeof window.renderVehicleManagement === 'function') window.renderVehicleManagement();
        if (typeof window.renderRentalManagement === 'function') window.renderRentalManagement();
        if (typeof window.rpmRenderDropdown === 'function') window.rpmRenderDropdown();
        if (typeof window.renderAllViews === 'function') window.renderAllViews();
        if (userObj.mustChangePassword) {
          this.openChangePasswordModal();
        }
      };

      let supabaseRestored = false;
      const sbBridge = (typeof window !== 'undefined' && window.ForecasterSupabase) ? window.ForecasterSupabase : null;
      const sbClient = getSupabaseAuthClient();

      if (sbBridge && sbBridge.isConfigured() && localStorage.getItem('forecaster_explicit_logout') !== 'true') {
        try {
          const sbSession = await sbBridge.restoreSession();
          if (sbSession && sbSession.verificationFailed) {
            // Unverified is not "no role": keep the cached identity and retry. Cloud writes still re-verify membership.
            supabaseRestored = true;
            this._cookieSessionActive = true;
            if (window.ForecasterCloudSync) {
              window.ForecasterCloudSync._lastSyncError = 'Could not verify access (saved locally). Retrying when the connection returns.';
            }
            let retrying = false;
            let recovered = false;
            const retry = async () => {
              if (retrying || recovered || localStorage.getItem('forecaster_explicit_logout') === 'true') return;
              retrying = true;
              const next = await sbBridge.restoreSession().catch(() => null);
              retrying = false;
              if (!next || !next.user) return;
              recovered = true;
              window.removeEventListener('online', retry);
              document.removeEventListener('visibilitychange', retry);
              if (window.ForecasterCloudSync) window.ForecasterCloudSync._lastSyncError = null;
              await applyAuthenticatedSession(next.user, next.token || '');
              this.updateUI();
            };
            window.addEventListener('online', retry);
            document.addEventListener('visibilitychange', retry);
            [5000, 15000, 45000].forEach((delay) => setTimeout(retry, delay));
          } else if (sbSession && sbSession.user) {
            disableOfflineMode();
            await applyAuthenticatedSession(sbSession.user, sbSession.token || '');
            supabaseRestored = true;
          }
        } catch (_) {}
      } else if (sbClient && sbClient.auth && typeof sbClient.auth.getSession === 'function' && localStorage.getItem('forecaster_explicit_logout') !== 'true') {
        try {
          const { data: sbSessData } = await sbClient.auth.getSession();
          const sbSession = sbSessData?.session || null;
          if (sbSession && sbSession.user) {
            disableOfflineMode();
            const profile = await ensureSupabaseProfileRow(sbClient, sbSession.user);
            const verified = await verifyFallbackSupabaseAccess(sbClient, sbSession.user, profile);
            const mappedUser = mapSupabaseSessionUser(sbSession.user, verified);
            await applyAuthenticatedSession(mappedUser, sbSession.access_token || '');
            supabaseRestored = true;
          }
        } catch (_) {}
      }

      const token = this.getToken();
      const cachedUser = this.getUser();
      if (!supabaseRestored && token && !(cachedUser && cachedUser.authProvider === 'supabase')) {
        try {
          const res = await fetch('/api/auth/me', {
            credentials: 'same-origin',
            headers: { 'Authorization': `Bearer ${token}` }
          });
          if (res.ok) {
            const data = await res.json();
            if (data && data.ok && data.user) {
              await applyAuthenticatedSession(data.user, token);
              fetch('/api/auth/establish-session-cookie', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Authorization': `Bearer ${token}` }
              }).catch(() => {});
            }
          } else if (res.status === 401) {
            // Bearer token expired or revoked: check same-origin cookie fallback once before clearing persisted auth
            let recoveredFromCookie = false;
            try {
              const cookieFallbackRes = await fetch('/api/auth/me', { credentials: 'same-origin' });
              if (cookieFallbackRes.ok) {
                const fallbackData = await cookieFallbackRes.json();
                if (fallbackData && fallbackData.ok && fallbackData.user) {
                  localStorage.removeItem(AUTH_TOKEN_KEY);
                  await applyAuthenticatedSession(fallbackData.user, '');
                  recoveredFromCookie = true;
                }
              }
            } catch (_) {}
            if (!recoveredFromCookie) {
              this._cookieSessionActive = false;
              localStorage.removeItem(AUTH_USER_KEY);
              localStorage.removeItem(AUTH_TOKEN_KEY);
              localStorage.removeItem('forecaster_is_demo');
            }
          }
        } catch (e) {
          // Preserve cached localStorage auth session when offline/reloading without network
        }
      } else if (!supabaseRestored && !token && !(cachedUser && cachedUser.authProvider === 'supabase')) {
        try {
          const cookieRes = await fetch('/api/auth/me', { credentials: 'same-origin' });
          if (cookieRes.ok) {
            const cookieData = await cookieRes.json();
            if (cookieData && cookieData.ok && cookieData.user) {
              await applyAuthenticatedSession(cookieData.user, '');
            }
          } else if (cookieRes.status === 401) {
            this._cookieSessionActive = false;
            localStorage.removeItem(AUTH_USER_KEY);
            localStorage.removeItem('forecaster_is_demo');
          }
        } catch (e) {}
      } else if (!supabaseRestored && cachedUser && cachedUser.authProvider === 'supabase' && (sbBridge?.isConfigured() || sbClient)
        && !(sbClient && (await sbClient.auth.getSession().catch((error) => ({ error })))?.error)) {
        this._cookieSessionActive = false;
        localStorage.removeItem(AUTH_USER_KEY);
        localStorage.removeItem(AUTH_TOKEN_KEY);
        localStorage.removeItem('forecaster_is_demo');
      }

      if (!this.isLoggedIn() && !this.isDemoMode()) {
        if (typeof window !== 'undefined' && window.ForecasterStorageSecurity && typeof window.ForecasterStorageSecurity.purgeAllUserCaches === 'function') {
          window.ForecasterStorageSecurity.purgeAllUserCaches({ resetMemory: true });
        } else if (typeof window !== 'undefined') {
          window.transactions = [];
          window.accounts = [];
          window.accountTransfers = [];
          window.budgetLimits = { income: 0, expense: 0 };
          window.stockData = [];
          window.pharmacyData = [];
          window.medicalCases = [];
          window.medicalDeductionLogs = [];
          window.medicalFamilyMembers = [];
          window.vehicles = [];
          window.fuels = [];
          window.maint = [];
          if (typeof window.resetRentalInMemory === 'function') window.resetRentalInMemory();
          if (typeof window.rpmReset === 'function') window.rpmReset();
        }
      }

      if (typeof window.applyPropertyRoleToBudgetBlueprints === 'function') {
        window.applyPropertyRoleToBudgetBlueprints();
      }
      this.updateUI();
      if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.updateUI === 'function') {
        window.ForecasterCloudSync.updateUI(false);
      }
      this.checkSystemStatusBanner();

      if (!this._statusPollTimer) {
        this._statusPollTimer = setInterval(() => {
          if (document.visibilityState === 'visible') {
            window.ForecasterAuth.checkSystemStatusBanner();
          }
        }, 35000);
      }
    },

    renderWorkspaceAccessControls: async function() {
      if (typeof document === 'undefined') return;
      const targets = [
        document.getElementById('vanilla-workspace-access-root'),
        document.getElementById('vanilla-subusers-workspace-root')
      ].filter(Boolean);
      if (targets.length === 0) return;

      const user = this.getUser();
      const sbBridge = (typeof window !== 'undefined' && window.ForecasterSupabase) ? window.ForecasterSupabase : null;
      if (!user || user.authProvider !== 'supabase' || !sbBridge || !sbBridge.isConfigured()) {
        targets.forEach((el) => el.replaceChildren());
        return;
      }

      const seq = (this._wsRenderSeq = (this._wsRenderSeq || 0) + 1);
      let memberships = [];
      let membershipErr = null;
      try {
        const res = await sbBridge.fetchWorkspaceMemberships(user.id);
        memberships = Array.isArray(res?.memberships) ? res.memberships : [];
        membershipErr = res?.error || null;
      } catch (err) {
        membershipErr = err?.message || 'Unable to verify workspace memberships.';
      }
      if (seq !== this._wsRenderSeq) return;

      const verifiedOrgId = user.hasWorkspaceMembership ? String(user.organizationId || user.vaultId || '').trim() : '';
      const verifiedRole = user.hasWorkspaceMembership && user.workspaceRole ? String(user.workspaceRole).toLowerCase() : null;
      const isVerifiedOwner = Boolean(verifiedOrgId && verifiedRole === 'owner');
      const platformLabel = user.isSuperAdmin
        ? 'Super Admin'
        : (user.isAppAdmin ? 'App Admin' : 'Standard');

      let ownerMembers = [];
      let ownerMembersErr = null;
      if (isVerifiedOwner && typeof sbBridge.fetchOrganizationMembersForOwner === 'function') {
        try {
          const mRes = await sbBridge.fetchOrganizationMembersForOwner(verifiedOrgId);
          ownerMembers = Array.isArray(mRes?.members) ? mRes.members : [];
          ownerMembersErr = mRes?.error || null;
        } catch (err) {
          ownerMembersErr = err?.message || 'Unable to load workspace members.';
        }
      }
      if (seq !== this._wsRenderSeq) return;

      const self = this;
      const countBadge = document.getElementById('sub-users-count-badge');
      if (countBadge && isVerifiedOwner) {
        countBadge.textContent = String(ownerMembers.length);
      }

      targets.forEach((container) => {
        const card = makeEl('div', 'p-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-3 text-xs min-w-0 overflow-hidden');

        const headerRow = makeEl('div', 'flex flex-wrap items-center justify-between gap-2 min-w-0');
        const titleWrap = makeEl('div', 'min-w-0');
        const title = makeEl('h5', 'font-extrabold text-sm text-slate-900 dark:text-white truncate', 'Workspace Access & RBAC');
        const sub = makeEl('p', 'text-[11px] text-slate-500 dark:text-slate-400', 'Platform Role stays separate from verified organization_members authority.');
        titleWrap.append(title, sub);

        const badgesWrap = makeEl('div', 'flex flex-wrap items-center gap-1.5 shrink-0');
        const pBadge = makeEl(
          'span',
          'px-2 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ' + (user.isSuperAdmin || user.isAppAdmin
            ? 'bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800'
            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'),
          `Platform: ${platformLabel}`
        );
        const wBadge = makeEl(
          'span',
          'px-2 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ' + (verifiedRole
            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
            : 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'),
          verifiedRole ? `Workspace: ${verifiedRole}` : 'No Workspace Membership'
        );
        badgesWrap.append(pBadge, wBadge);
        headerRow.append(titleWrap, badgesWrap);
        card.appendChild(headerRow);

        if (!user.hasWorkspaceMembership) {
          const blockedBox = makeEl(
            'div',
            'p-3 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-[11px] font-semibold',
            'Cloud Sync Blocked (Local Saved): You are not a member of an active workspace in organization_members. Local changes remain safely stored on this device.'
          );
          card.appendChild(blockedBox);
        }

        const feedbackBox = makeEl('div', 'hidden p-2.5 rounded-xl text-[11px] font-semibold');
        const showFeedback = (msg, isErr) => {
          feedbackBox.textContent = String(msg || '');
          feedbackBox.className = 'p-2.5 rounded-xl text-[11px] font-semibold ' + (isErr
            ? 'bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
            : 'bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300');
        };

        if (membershipErr) {
          const mErrEl = makeEl('div', 'p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-[11px]', membershipErr);
          card.appendChild(mErrEl);
        } else if (memberships.length > 0) {
          const switchWrap = makeEl('div', 'flex flex-col sm:flex-row sm:items-center gap-2 min-w-0');
          const selectEl = makeEl('select', 'w-full sm:flex-1 min-w-0 max-w-full truncate overflow-hidden text-ellipsis bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white');
          memberships.forEach((m) => {
            const opt = makeEl('option', '', `${m.organizationName || m.organizationId} (${m.role})`);
            opt.value = m.organizationId;
            if (m.organizationId === verifiedOrgId) opt.selected = true;
            selectEl.appendChild(opt);
          });
          const switchBtn = makeEl('button', 'w-full sm:w-auto px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs whitespace-nowrap shrink-0 cursor-pointer', 'Switch Workspace');
          switchBtn.type = 'button';
          switchBtn.onclick = async () => {
            const targetOrg = selectEl.value;
            if (!targetOrg) return;
            switchBtn.disabled = true;
            switchBtn.textContent = 'Switching...';
            try {
              const res = await sbBridge.switchActiveWorkspace(targetOrg);
              if (!res || !res.ok) {
                try {
                  const u = self.getUser();
                  if (u && u.authProvider === 'supabase') {
                    u.hasWorkspaceMembership = false;
                    u.workspaceRole = null;
                    u.organizationId = null;
                    u.vaultId = null;
                    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(u));
                  }
                } catch (_) {}
                self.updateUI();
                showFeedback(res?.error || 'Workspace switch denied.', true);
              } else {
                showFeedback('Switched workspace and refreshed verified access.', false);
                self.renderWorkspaceAccessControls();
                self.loadSubUsers();
              }
            } finally {
              switchBtn.disabled = false;
              switchBtn.textContent = 'Switch Workspace';
            }
          };
          switchWrap.append(selectEl, switchBtn);
          card.appendChild(switchWrap);
        }

        if (isVerifiedOwner) {
          const inviteSection = makeEl('div', 'pt-3 border-t border-slate-200 dark:border-slate-700 space-y-2.5 min-w-0');
          const inviteTitle = makeEl('h6', 'font-extrabold text-xs text-slate-900 dark:text-white', 'Owner Member Invitation (add_member_by_email)');
          const inviteForm = makeEl('form', 'grid grid-cols-1 sm:grid-cols-12 gap-2 items-center min-w-0');
          const emailInput = makeEl('input', 'sm:col-span-6 w-full min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white');
          emailInput.type = 'email';
          emailInput.required = true;
          emailInput.placeholder = 'member@company.com';

          const roleSelect = makeEl('select', 'sm:col-span-3 w-full min-w-0 truncate bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white');
          ['manager', 'contributor', 'viewer'].forEach((r) => {
            const opt = makeEl('option', '', r.charAt(0).toUpperCase() + r.slice(1));
            opt.value = r;
            roleSelect.appendChild(opt);
          });

          const inviteBtn = makeEl('button', 'sm:col-span-3 w-full px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs whitespace-nowrap cursor-pointer', 'Invite Member');
          inviteBtn.type = 'submit';
          inviteForm.append(emailInput, roleSelect, inviteBtn);

          inviteForm.onsubmit = async (ev) => {
            ev.preventDefault();
            inviteBtn.disabled = true;
            inviteBtn.textContent = 'Inviting...';
            try {
              const res = await sbBridge.inviteWorkspaceMemberByEmail(verifiedOrgId, emailInput.value, roleSelect.value);
              if (!res || !res.ok) {
                showFeedback(res?.error || 'Member invitation failed.', true);
              } else {
                emailInput.value = '';
                showFeedback(res.message || 'Member invited successfully.', false);
                self.renderWorkspaceAccessControls();
                self.loadSubUsers();
              }
            } finally {
              inviteBtn.disabled = false;
              inviteBtn.textContent = 'Invite Member';
            }
          };

          inviteSection.append(inviteTitle, inviteForm);
          if (ownerMembersErr) {
            inviteSection.appendChild(makeEl('p', 'text-[11px] text-amber-600 dark:text-amber-400', ownerMembersErr));
          } else if (ownerMembers.length > 0) {
            const rosterWrap = makeEl('div', 'flex flex-wrap gap-1.5 pt-1 min-w-0');
            ownerMembers.forEach((m) => {
              rosterWrap.appendChild(
                makeEl('span', 'max-w-full truncate px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[10.5px] font-semibold text-slate-700 dark:text-slate-300', `${m.email || m.fullName || m.userId} · ${m.role}`)
              );
            });
            inviteSection.appendChild(rosterWrap);
          }
          card.appendChild(inviteSection);
        }

        card.appendChild(feedbackBox);
        container.replaceChildren(card);
      });
    }
  };

  // Close profile bottom-sheet menu when clicking or tapping outside
  function handleOutsideProfileInteraction(event) {
    const menu = document.getElementById('profile-dropdown-menu');
    const mobileProfileBtn = document.getElementById('mobile-nav-profile-btn');
    const desktopProfileBtn = document.getElementById('desktop-nav-profile-btn');
    if (!menu || (menu.classList.contains('hidden') && menu.getAttribute('data-open') !== 'true')) return;

    if (
      !menu.contains(event.target) &&
      !(mobileProfileBtn && mobileProfileBtn.contains(event.target)) &&
      !(desktopProfileBtn && desktopProfileBtn.contains(event.target))
    ) {
      window.ForecasterAuth.closeProfileDropdown();
    }
  }

  document.addEventListener('click', handleOutsideProfileInteraction);

  // Close on Escape key
  document.addEventListener('keydown', function(event) {
    if (event.key === 'Escape') {
      window.ForecasterAuth.closeProfileDropdown();
      window.ForecasterAuth.closeAuthModal();
      window.ForecasterAuth.closeSubUsersModal();
      window.ForecasterAuth.closeMainAdminPanel();
    }
  });

  // Handle form submissions for public login / register
  window.handleAuthLoginSubmit = async function(e) {
    e.preventDefault();
    const form = e.target;
    const submitBtn = form?.querySelector('button[type="submit"]');
    const email = document.getElementById('login-email')?.value;
    const password = document.getElementById('login-password')?.value;
    if (submitBtn) submitBtn.disabled = true;
    try {
      await window.ForecasterAuth.login(email, password);
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  };

  window.handleAuthRegisterSubmit = async function(e) {
    e.preventDefault();
    const form = e.target;
    const submitBtn = form?.querySelector('button[type="submit"]');
    const name = document.getElementById('register-name')?.value;
    const email = document.getElementById('register-email')?.value;
    const password = document.getElementById('register-password')?.value;
    const confirmPass = document.getElementById('register-confirm-password')?.value;
    const propertyRole = document.querySelector('input[name="register-property-role"]:checked')?.value || 'tenant';
    const consentEl = document.getElementById('register-legal-consent');
    if (consentEl && !consentEl.checked) {
      window.ForecasterAuth.showAuthError('Please read and agree to the Terms of Service, Privacy Policy, and Medical & Financial Disclaimers.');
      window.ForecasterAuth.syncRegisterSubmitState();
      return;
    }
    const legalAcceptedAt = new Date().toISOString();
    if (submitBtn) submitBtn.disabled = true;
    try {
      await window.ForecasterAuth.register(name, email, password, confirmPass, propertyRole, legalAcceptedAt);
    } finally {
      window.ForecasterAuth.syncRegisterSubmitState();
    }
  };

  window.handleAuthForgotSubmit = function(e) {
    e.preventDefault();
    const email = document.getElementById('forgot-email')?.value;
    window.ForecasterAuth.requestPasswordReset(email);
  };

  window.updateHeaderSyncStatusPill = function(syncingOverride) {
    if (typeof document === 'undefined') return;
    const pill = document.getElementById('header-sync-status-pill');
    const textEl = document.getElementById('header-sync-status-text');
    const dropdownBadge = document.getElementById('dropdown-cloud-sync-badge');

    const loggedIn = !!(
      typeof window !== 'undefined' &&
      window.ForecasterAuth &&
      typeof window.ForecasterAuth.isLoggedIn === 'function' &&
      window.ForecasterAuth.isLoggedIn()
    );
    const role = (typeof window !== 'undefined' && window.ForecasterAuth && typeof window.ForecasterAuth.getRole === 'function')
      ? window.ForecasterAuth.getRole()
      : null;
    const cloudSync = typeof window !== 'undefined' ? window.ForecasterCloudSync : null;
    const isSyncingNow = typeof syncingOverride === 'boolean' ? syncingOverride : Boolean(cloudSync && cloudSync._isSyncing);
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false || Boolean(window.__forecasterSupabaseConnected);
    const syncError = String(cloudSync?.getSyncError?.() || '');
    let hasPending = false;
    let lastSyncIso = '';
    try {
      hasPending = localStorage.getItem('forecaster_cloud_pending_changes') === 'true';
      lastSyncIso = localStorage.getItem('forecaster_cloud_last_sync_time') || '';
    } catch (_) {}

    let state = {
      label: 'Local Mode',
      shortLabel: 'Local',
      dropdownLabel: '💾 Local Mode',
      title: 'Working locally on this browser — sign in to sync',
      pillClass: 'hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/90 text-slate-600 dark:text-slate-300 transition-colors whitespace-nowrap',
      badgeTone: 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/90 text-slate-600 dark:text-slate-300',
      lineTone: 'text-slate-500 dark:text-slate-400',
      dotClass: 'bg-slate-400'
    };

    const activeAuthUser = (typeof window !== 'undefined' && window.ForecasterAuth && typeof window.ForecasterAuth.getUser === 'function')
      ? window.ForecasterAuth.getUser()
      : null;
    const isWorkspaceBlocked = Boolean(
      loggedIn &&
      activeAuthUser &&
      activeAuthUser.authProvider === 'supabase' &&
      activeAuthUser.hasWorkspaceMembership === false
    );

    if (isSyncingNow) {
      state = {
        label: 'Syncing...',
        shortLabel: 'Syncing',
        dropdownLabel: '🔄 Syncing...',
        title: 'Synchronizing workspace with cloud database...',
        pillClass: 'hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border border-blue-200/80 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 transition-colors whitespace-nowrap',
        badgeTone: 'border-blue-200/80 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300',
        lineTone: 'text-blue-600 dark:text-blue-400',
        dotClass: 'bg-blue-500 animate-ping'
      };
    } else if (!loggedIn) {
      // Keep default Local Mode state
    } else if (!isOnline) {
      state = {
        label: 'Local (Offline)',
        shortLabel: 'Offline',
        dropdownLabel: '📴 Offline (Local)',
        title: 'Offline — changes saved locally and will sync when back online',
        pillClass: 'hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border border-amber-200/80 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 transition-colors whitespace-nowrap',
        badgeTone: 'border-amber-200/80 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300',
        lineTone: 'text-amber-600 dark:text-amber-400',
        dotClass: 'bg-amber-500'
      };
    } else if (isWorkspaceBlocked || syncError) {
      const blockedMsg = isWorkspaceBlocked
        ? 'Cloud Sync Blocked (Local Saved): Platform authority has no active organization_members membership.'
        : syncError;
      state = {
        label: isWorkspaceBlocked ? 'Cloud Sync Blocked' : 'Sync Issue',
        shortLabel: 'Blocked',
        dropdownLabel: isWorkspaceBlocked ? '⚠️ Cloud Sync Blocked (Local Saved)' : '⚠️ Sync Issue (tap for reason)',
        title: blockedMsg,
        pillClass: 'hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border border-rose-200/80 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 transition-colors whitespace-nowrap',
        badgeTone: 'border-rose-200/80 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300',
        lineTone: 'text-rose-600 dark:text-rose-400',
        dotClass: 'bg-rose-500'
      };
    } else if (role === 'viewer') {
      state = {
        label: 'Read-Only Sync',
        shortLabel: 'Read-Only',
        dropdownLabel: '👁️ Read-Only Sync',
        title: 'Read-only Viewer account synced from cloud',
        pillClass: 'hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border border-purple-200/80 dark:border-purple-800/70 bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 transition-colors whitespace-nowrap',
        badgeTone: 'border-purple-200/80 dark:border-purple-800/70 bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300',
        lineTone: 'text-purple-600 dark:text-purple-400',
        dotClass: 'bg-purple-500'
      };
    } else if (hasPending || !lastSyncIso) {
      state = {
        label: 'Sync Pending',
        shortLabel: 'Pending',
        dropdownLabel: '⏳ Sync Pending',
        title: 'Local changes queued for cloud sync',
        pillClass: 'hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border border-amber-200/80 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 transition-colors whitespace-nowrap',
        badgeTone: 'border-amber-200/80 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300',
        lineTone: 'text-amber-600 dark:text-amber-400',
        dotClass: 'bg-amber-500 animate-pulse'
      };
    } else {
      const syncedTitle = lastSyncIso
        ? `Cloud Synced (${new Date(lastSyncIso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`
        : 'Signed in — workspace synced to cloud';
      state = {
        label: 'Cloud Synced',
        shortLabel: 'Synced',
        dropdownLabel: '☁️ Cloud Synced',
        title: syncedTitle,
        pillClass: 'hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border border-emerald-200/80 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 transition-colors whitespace-nowrap',
        badgeTone: 'border-emerald-200/80 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300',
        lineTone: 'text-emerald-600 dark:text-emerald-400',
        dotClass: 'bg-emerald-500'
      };
    }

    if (pill && textEl) {
      textEl.textContent = state.label;
      pill.className = state.pillClass;
      pill.title = state.title;
    }

    if (dropdownBadge) {
      if (!dropdownBadge.dataset.reasonBound) {
        dropdownBadge.dataset.reasonBound = '1';
        dropdownBadge.addEventListener('click', () => {
          const reason = window.ForecasterCloudSync?.getSyncError?.();
          if (reason && typeof window.triggerToast === 'function') window.triggerToast(reason, 'info');
        });
      }
      dropdownBadge.className = `inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border hover:opacity-90 transition cursor-pointer ${state.badgeTone}`;
      dropdownBadge.title = `${state.title} — Click to manage Sync & Backups`;
      const txtEl = dropdownBadge.querySelector('[data-sync-text]');
      const dotEl = dropdownBadge.querySelector('[data-sync-dot]');
      if (txtEl) txtEl.textContent = state.dropdownLabel;
      if (dotEl) dotEl.className = `w-1.5 h-1.5 rounded-full ${state.dotClass}`;
    }
  };

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('online', () => window.updateHeaderSyncStatusPill?.());
    window.addEventListener('offline', () => window.updateHeaderSyncStatusPill?.());
  }

  if (typeof document !== 'undefined' && (!document.readyState || document.readyState === 'loading')) {
    window.addEventListener('DOMContentLoaded', () => {
      window.ForecasterAuth.init();
    });
  } else {
    window.ForecasterAuth.init();
  }
})();
