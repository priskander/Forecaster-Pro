import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  ChevronDown,
  Eye,
  EyeOff,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  ScrollText,
  Settings,
  Settings2,
  ShieldCheck,
  X
} from 'lucide-react';
import { AdminControlPanel } from './components/AdminControlPanel';
import { WorkspaceAccessControls } from './components/WorkspaceAccessControls';
import { AuthScreen } from './components/AuthScreen';
import { ContractsTermsWorkspace } from './components/ContractsTermsWorkspace';
import { LegalModal, type LegalTab } from './components/LegalModal';
import { MaskedValue, PrivacyProvider, usePrivacy } from './components/MaskedValue';
import { OnboardingPresetModal } from './components/OnboardingPresetModal';
import { PortfolioOverview } from './components/PortfolioOverview';
import { ReceiptWorkspace } from './components/ReceiptWorkspace';
import { SettingsAccordionMenu, type ThemeModePref } from './components/SettingsAccordionMenu';
import { TemplateCustomizer } from './components/TemplateCustomizer';
import { UnifiedSettingsModal, type UnifiedSettingsTab } from './components/UnifiedSettingsModal';
import {
  fetchAllProfiles,
  fetchUserProfile,
  normalizeAppRole,
  resolveAuthorization,
  resolveSubscriptionTier,
  supabase,
  type AuthorizationContext,
  type SupabaseProfileRow
} from './lib/supabaseClient';
import { AuditLoggerService } from './services/auditLogger';
import { mapSupabaseUser, propertyApi } from './services/propertyApi';
import type {
  LandlordProfile,
  LeaseContractRecord,
  LeaseContractTemplate,
  PropertyReceipt,
  PropertyUnit,
  PropertyWorkspace,
  RbacDirectoryUser,
  ReceiptTemplateConfig,
  TenantProfile,
  UserSession
} from './types/propertyReceipt';
import { createDefaultContractTemplate } from './utils/contractTemplate';
import { ALL_PRIVILEGES, hasPrivilege, isStrictSuperAdminSession } from './utils/privileges';
import {
  hasCompletedOnboarding,
  ONBOARDING_DONE_KEY,
  readWorkspacePreset,
  saveWorkspacePreset,
  WORKSPACE_PRESETS,
  type WorkspacePresetId
} from './utils/workspacePresets';

type ActiveTab = 'overview' | 'receipts' | 'contracts' | 'template' | 'admin';

function AppShell() {
  const { isPrivacyMasked, togglePrivacyMask } = usePrivacy();
  const [token, setToken] = useState<string>('');
  const tokenRef = useRef<string>('');
  const [user, setUser] = useState<UserSession | null>(null);
  const [checkingSession, setCheckingSession] = useState<boolean>(true);
  const [demoModeEnabled, setDemoModeEnabled] = useState(false);

  const [workspace, setWorkspace] = useState<PropertyWorkspace | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [preselectedProperty, setPreselectedProperty] = useState<PropertyUnit | null>(null);
  const [createReceiptNonce, setCreateReceiptNonce] = useState(0);
  const [createContractNonce, setCreateContractNonce] = useState(0);

  const [themeMode, setThemeMode] = useState<ThemeModePref>(() => {
    try {
      const saved = window.localStorage.getItem('pro_theme');
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    } catch {}
    return 'system';
  });
  const [darkMode, setDarkMode] = useState<boolean>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  );
  const [appLang, setAppLang] = useState<'en' | 'ar'>(() => {
    try {
      return window.localStorage.getItem('forecaster_lang') === 'ar' ? 'ar' : 'en';
    } catch {
      return 'en';
    }
  });

  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [supabaseProfiles, setSupabaseProfiles] = useState<SupabaseProfileRow[]>([]);
  const [loadingDirectory, setLoadingDirectory] = useState(false);
  const [legalModalOpen, setLegalModalOpen] = useState(false);
  const [legalModalTab, setLegalModalTab] = useState<LegalTab>('terms');
  const [workspacePreset, setWorkspacePreset] = useState<WorkspacePresetId>(() => readWorkspacePreset());
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsModalTab, setSettingsModalTab] = useState<UnifiedSettingsTab>('presets');
  const settingsMenuRef = useRef<HTMLDivElement | null>(null);

  const openLegalModal = useCallback((tab: LegalTab) => {
    setLegalModalTab(tab);
    setLegalModalOpen(true);
  }, []);

  const openUnifiedSettings = useCallback((tab: UnifiedSettingsTab = 'presets') => {
    setSettingsMenuOpen(false);
    setSettingsModalTab(tab);
    setSettingsModalOpen(true);
  }, []);

  useEffect(() => {
    if (!settingsMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (settingsMenuRef.current && !settingsMenuRef.current.contains(e.target as Node)) {
        setSettingsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [settingsMenuOpen]);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  useEffect(() => {
    propertyApi
      .getSystemStatus()
      .then(s => setDemoModeEnabled(Boolean(s.demoModeEnabled)))
      .catch(() => {});
  }, []);

  const handleChangeThemeMode = useCallback((mode: ThemeModePref) => {
    setThemeMode(mode);
    try {
      window.localStorage.setItem('pro_theme', mode);
    } catch {}
    const prefersDark =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    setDarkMode(mode === 'dark' || (mode === 'system' && prefersDark));
  }, []);

  const handleChangeLang = useCallback((nextLang: 'en' | 'ar') => {
    setAppLang(nextLang);
    try {
      window.localStorage.setItem('forecaster_lang', nextLang);
    } catch {}
    if (typeof document !== 'undefined') {
      document.documentElement.lang = nextLang;
      document.documentElement.dir = nextLang === 'ar' ? 'rtl' : 'ltr';
    }
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = appLang;
    document.documentElement.dir = appLang === 'ar' ? 'rtl' : 'ltr';
  }, [appLang]);

  const notify = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    window.setTimeout(() => {
      setToast(current => (current?.message === message ? null : current));
    }, 4500);
  }, []);

  const auditLogger = useMemo(
    () =>
      new AuditLoggerService({
        endpoint: '/api/audit-logs',
        getToken: () => tokenRef.current
      }),
    []
  );

  const syncSupabaseAdminAndDirectory = useCallback(async (baseUser: UserSession): Promise<UserSession> => {
    try {
      const { data: sessData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      const sbUser = sessData?.session?.user || null;
      if (!sbUser || sbUser.id !== baseUser.id) {
        setSupabaseProfiles([]);
        // Local/demo sessions keep their own roles. A Supabase user without a matching session gets none.
        if (baseUser.authProvider !== 'supabase') return baseUser;
        return {
          ...baseUser,
          role: undefined,
          supabaseRole: undefined,
          platformRole: null,
          organizationRole: null,
          isPrimary: false,
          isMainAdmin: false,
          isSuperAdmin: false,
          isAdmin: false,
          roles: [],
          privileges: []
        };
      }

      const [profile, authorization] = await Promise.all([fetchUserProfile(sbUser.id), resolveAuthorization(sbUser.id)]);
      const enrichedUser = mapSupabaseUser(sbUser, profile, baseUser.name, authorization);

      if (enrichedUser.isSuperAdmin) {
        setLoadingDirectory(true);
        try {
          const profiles = await fetchAllProfiles();
          setSupabaseProfiles(profiles);
        } catch {
          // Directory fetch may be blocked when session is non-Supabase or offline
        } finally {
          setLoadingDirectory(false);
        }
      } else {
        setSupabaseProfiles([]);
      }

      return enrichedUser;
    } catch {
      setSupabaseProfiles([]);
      if (baseUser.authProvider !== 'supabase') return baseUser;
      // A failed authorization refresh must not preserve stale client-side privileges.
      return {
        ...baseUser,
        role: undefined,
        supabaseRole: undefined,
        platformRole: null,
        organizationRole: null,
        organizationId: null,
        vaultId: undefined,
        isPrimary: false,
        isMainAdmin: false,
        isSuperAdmin: false,
        isAdmin: false,
        roles: [],
        responsibilities: [],
        privileges: []
      };
    }
  }, []);

  const loadWorkspace = useCallback(
    async (activeToken: string) => {
      setLoadingWorkspace(true);
      try {
        const res = await propertyApi.fetchWorkspace(activeToken);
        setWorkspace(res.workspace);
        setUser(prev => {
          if (!prev) return prev;
          // Supabase privileges come from verified roles, not from the workspace API response.
          if (prev.authProvider === 'supabase') return prev;
          const keepAdmin = Boolean(prev.isSuperAdmin || prev.isAdmin || prev.isMainAdmin);
          return {
            ...prev,
            roles: keepAdmin
              ? Array.from(new Set([...(prev.roles || []), ...(res.rbac.roles || [])]))
              : res.rbac.roles,
            responsibilities: res.rbac.responsibilities,
            privileges: keepAdmin
              ? Array.from(new Set([...(res.rbac.privileges || []), ...ALL_PRIVILEGES]))
              : res.rbac.privileges
          };
        });
        // Attempt background sync of any queued offline audit events
        auditLogger.flushOfflineQueue().catch(() => {});
      } catch (err: any) {
        notify('error', err?.message || 'Unable to load landlord workspace.');
      } finally {
        setLoadingWorkspace(false);
      }
    },
    [auditLogger, notify]
  );

  const handleWorkspaceChanged = useCallback(async (profile: SupabaseProfileRow, authorization: AuthorizationContext) => {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    const sbUser = sessionData?.session?.user || null;
    if (sessionError || !sbUser || sbUser.id !== profile.id ||
        authorization.organizationId !== profile.organization_id ||
        !authorization.organizationRole) {
      setWorkspace(null);
      throw new Error('Workspace switch rejected: refreshed profile and verified membership did not agree.');
    }
    const refreshedUser = mapSupabaseUser(sbUser, profile, user?.name, authorization);
    setUser(refreshedUser);
    setWorkspace(null);
    setActiveTab('overview');
    await loadWorkspace(tokenRef.current || '__cookie__');
  }, [loadWorkspace, notify, user?.name]);

  const handleWorkspaceBlocked = useCallback(() => {
    setWorkspace(null);
    setUser(prev => prev?.authProvider === 'supabase' ? {
      ...prev,
      role: undefined,
      supabaseRole: undefined,
      organizationRole: null,
      organizationId: null,
      vaultId: undefined,
      isPrimary: false
    } : prev);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let storedToken = '';
      try {
        storedToken = window.localStorage.getItem('forecaster_auth_token') || '';
      } catch {}

      try {
        let res: { ok: boolean; user: UserSession } | null = null;
        let activeTok = storedToken || '__cookie__';
        try {
          res = await propertyApi.fetchCurrentUser(activeTok);
        } catch {
          if (storedToken) {
            res = await propertyApi.fetchCurrentUser('__cookie__');
            activeTok = '__cookie__';
          }
        }
        if (!cancelled && res?.ok && res.user) {
          tokenRef.current = activeTok;
          setToken(activeTok);
          const enrichedUser = await syncSupabaseAdminAndDirectory(res.user);
          if (cancelled) return;
          setUser(enrichedUser);
          try {
            window.localStorage.setItem('forecaster_auth_user', JSON.stringify(enrichedUser));
            window.localStorage.setItem('forecaster_is_demo', enrichedUser.isDemo ? 'true' : 'false');
            window.localStorage.removeItem('forecaster_explicit_logout');
            if (enrichedUser.vaultId) {
              window.localStorage.setItem('forecaster_cloud_vault_id', enrichedUser.vaultId);
            }
          } catch {}
          loadWorkspace(activeTok);
          if (!enrichedUser.isDemo && !hasCompletedOnboarding()) {
            setOnboardingOpen(true);
          }
        }
      } catch {
        // Not signed in yet or session expired
        try {
          window.localStorage.removeItem('forecaster_auth_user');
          window.localStorage.removeItem('forecaster_auth_token');
          window.localStorage.removeItem('forecaster_is_demo');
        } catch {}
      } finally {
        if (!cancelled) setCheckingSession(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadWorkspace, syncSupabaseAdminAndDirectory]);

  const handleAuthenticated = async (nextToken: string, nextUser: UserSession) => {
    const resolvedTok = nextToken || '__cookie__';
    tokenRef.current = resolvedTok;
    setToken(resolvedTok);
    setUser(nextUser);
    const enrichedUser = await syncSupabaseAdminAndDirectory(nextUser);
    setUser(enrichedUser);
    try {
      window.localStorage.removeItem('forecaster_explicit_logout');
      window.localStorage.setItem('forecaster_auth_user', JSON.stringify(enrichedUser));
      window.localStorage.setItem('forecaster_is_demo', enrichedUser.isDemo ? 'true' : 'false');
      if (nextToken && nextToken !== '__cookie__') {
        window.localStorage.setItem('forecaster_auth_token', nextToken);
      }
      if (enrichedUser.vaultId) {
        window.localStorage.setItem('forecaster_cloud_vault_id', enrichedUser.vaultId);
      }
    } catch {}
    loadWorkspace(resolvedTok);
    if (!enrichedUser.isDemo && !hasCompletedOnboarding()) {
      setOnboardingOpen(true);
    }
  };

  const handleLogout = async () => {
    if (token) {
      await propertyApi.logout(token).catch(() => {});
    }
    try {
      window.localStorage.setItem('forecaster_explicit_logout', 'true');
      window.localStorage.removeItem('forecaster_auth_user');
      window.localStorage.removeItem('forecaster_auth_token');
      window.localStorage.removeItem('forecaster_is_demo');
    } catch {}
    tokenRef.current = '';
    setToken('');
    setUser(null);
    setSupabaseProfiles([]);
    setWorkspace(null);
    setActiveTab('overview');
  };

  const canCreateReceipt = hasPrivilege(user, 'receipt:create');
  const canCustomizeTemplate = hasPrivilege(user, 'template:customize');
  const isStrictSuperAdmin = isStrictSuperAdminSession(user);
  const canAccessAdmin = isStrictSuperAdmin;

  // Keep active tab valid if user's own privileges change dynamically
  useEffect(() => {
    if (!user) return;
    if (activeTab === 'template' && !canCustomizeTemplate) {
      setActiveTab('overview');
    } else if (activeTab === 'admin' && !canAccessAdmin) {
      setActiveTab('overview');
    }
  }, [activeTab, canCustomizeTemplate, canAccessAdmin, user]);

  if (checkingSession) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-md space-y-3">
          <div className="h-8 rounded-xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
          <div className="h-24 rounded-2xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
        </div>
      </div>
    );
  }

  if (!user || !token) {
    return <AuthScreen demoModeEnabled={demoModeEnabled} onAuthenticated={handleAuthenticated} />;
  }

  const navItems: { id: ActiveTab; label: string; icon: React.ReactNode; visible: boolean }[] = [
    { id: 'overview', label: 'Portfolio & Units', icon: <LayoutDashboard className="w-4 h-4" />, visible: true },
    { id: 'receipts', label: 'Receipts & Ledger', icon: <FileText className="w-4 h-4" />, visible: true },
    { id: 'contracts', label: 'Contracts & Terms', icon: <ScrollText className="w-4 h-4" />, visible: true },
    {
      id: 'template',
      label: 'Template Customizer',
      icon: <Settings2 className="w-4 h-4" />,
      visible: canCustomizeTemplate
    },
    {
      id: 'admin',
      label: 'Admin Control Panel',
      icon: <ShieldCheck className="w-4 h-4" />,
      visible: canAccessAdmin
    }
  ];

  const activeNavLabel = navItems.find(n => n.id === activeTab)?.label || 'Overview';

  const handlePropertyAdded = (unit: PropertyUnit) => {
    setWorkspace(prev => (prev ? { ...prev, properties: [unit, ...prev.properties] } : prev));
  };

  const handlePropertyUpdated = (unit: PropertyUnit) => {
    setWorkspace(prev =>
      prev
        ? { ...prev, properties: prev.properties.map(p => (p.id === unit.id ? unit : p)) }
        : prev
    );
  };

  const handleReceiptCreated = (receipt: PropertyReceipt) => {
    setWorkspace(prev => (prev ? { ...prev, receipts: [receipt, ...prev.receipts] } : prev));
  };

  const handleReceiptUpdated = (receipt: PropertyReceipt) => {
    setWorkspace(prev =>
      prev
        ? { ...prev, receipts: prev.receipts.map(r => (r.id === receipt.id ? receipt : r)) }
        : prev
    );
  };

  const handleReceiptDeleted = (id: string) => {
    setWorkspace(prev =>
      prev ? { ...prev, receipts: prev.receipts.filter(r => r.id !== id) } : prev
    );
  };

  const handleTemplateSaved = (nextTemplate: ReceiptTemplateConfig) => {
    setWorkspace(prev =>
      prev
        ? {
            ...prev,
            template: nextTemplate,
            landlord: {
              ...prev.landlord,
              nameEN: nextTemplate.landlordNameEN,
              nameAR: nextTemplate.landlordNameAR
            }
          }
        : prev
    );
  };

  const handleCurrentUserUpdated = (updated: RbacDirectoryUser) => {
    setUser(prev => {
      if (!prev) return prev;
      // A directory edit never changes a Supabase user's authority; only the tier labels are copied.
      const next: UserSession = prev.authProvider === 'supabase' ? {
        ...prev,
        subscription_tier: updated.subscription_tier || prev.subscription_tier,
        tier: updated.tier || updated.subscription_tier || prev.tier
      } : {
        ...prev,
        role: updated.role || updated.baseRole || prev.role,
        supabaseRole: updated.supabaseRole || updated.role || updated.baseRole || prev.supabaseRole,
        subscription_tier: updated.subscription_tier || prev.subscription_tier,
        tier: updated.tier || updated.subscription_tier || prev.tier,
        isPrimary: typeof updated.isPrimary === 'boolean' ? updated.isPrimary : prev.isPrimary,
        isMainAdmin: typeof updated.isMainAdmin === 'boolean' ? updated.isMainAdmin : prev.isMainAdmin,
        isSuperAdmin: typeof updated.isSuperAdmin === 'boolean' ? updated.isSuperAdmin : prev.isSuperAdmin,
        isAdmin: typeof updated.isAdmin === 'boolean' ? updated.isAdmin : prev.isAdmin,
        roles: updated.roles,
        responsibilities: updated.responsibilities,
        privileges: updated.privileges
      };
      try {
        window.localStorage.setItem('forecaster_auth_user', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const handleQuickIssueFromProperty = (unit: PropertyUnit) => {
    setPreselectedProperty(unit);
    setActiveTab('receipts');
    setCreateReceiptNonce(n => n + 1);
  };

  const handleQuickDraftContractFromProperty = (unit: PropertyUnit) => {
    setPreselectedProperty(unit);
    setActiveTab('contracts');
    setCreateContractNonce(n => n + 1);
  };

  const handleLandlordUpdated = (nextLandlord: LandlordProfile) => {
    setWorkspace(prev => (prev ? { ...prev, landlord: nextLandlord } : prev));
  };

  const handleTenantAdded = (tenant: TenantProfile) => {
    setWorkspace(prev => (prev ? { ...prev, tenants: [tenant, ...(prev.tenants || [])] } : prev));
  };

  const handleTenantUpdated = (tenant: TenantProfile) => {
    setWorkspace(prev =>
      prev
        ? { ...prev, tenants: (prev.tenants || []).map(t => (t.id === tenant.id ? tenant : t)) }
        : prev
    );
  };

  const handleTenantDeleted = (id: string) => {
    setWorkspace(prev =>
      prev ? { ...prev, tenants: (prev.tenants || []).filter(t => t.id !== id) } : prev
    );
  };

  const handleContractTemplateSaved = (nextTpl: LeaseContractTemplate) => {
    setWorkspace(prev => (prev ? { ...prev, contractTemplate: nextTpl } : prev));
  };

  const handleContractCreated = (contract: LeaseContractRecord) => {
    setWorkspace(prev =>
      prev ? { ...prev, contracts: [contract, ...(prev.contracts || [])] } : prev
    );
  };

  const handleContractUpdated = (contract: LeaseContractRecord) => {
    setWorkspace(prev =>
      prev
        ? { ...prev, contracts: (prev.contracts || []).map(c => (c.id === contract.id ? contract : c)) }
        : prev
    );
  };

  const handleContractDeleted = (id: string) => {
    setWorkspace(prev =>
      prev ? { ...prev, contracts: (prev.contracts || []).filter(c => c.id !== id) } : prev
    );
  };

  const handleApplyWorkspacePreset = (presetId: WorkspacePresetId) => {
    saveWorkspacePreset(presetId);
    setWorkspacePreset(presetId);
    setOnboardingOpen(false);
    const def = WORKSPACE_PRESETS.find(p => p.id === presetId);
    if (def) {
      setActiveTab(def.defaultPropertyTab);
      notify('success', `Applied "${def.name}" workspace preset.`);
    }
  };

  const handleSkipOnboarding = () => {
    try {
      window.localStorage.setItem(ONBOARDING_DONE_KEY, 'true');
    } catch {}
    setOnboardingOpen(false);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full justify-between p-4 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
      <div className="space-y-6">
        {/* Landlord Brand */}
        <div className="flex items-center justify-between gap-2 px-2 pt-1">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-slate-900 dark:bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                {workspace?.landlord?.nameEN || 'Property Owner'}
              </p>
              <p dir="rtl" className="font-arabic text-[11px] text-slate-500 truncate text-left">
                {workspace?.landlord?.nameAR || 'مالك العقار'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="space-y-1">
          {navItems
            .filter(item => item.visible)
            .map(item => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-slate-900 dark:bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
        </nav>

        {/* Active Privileges Readout */}
        <div className="mx-1 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-2 text-xs">
          <p className="font-semibold text-slate-800 dark:text-slate-200">Connected Account</p>
          <p className="text-[11px] text-slate-500">
            Role: <span className="font-semibold text-slate-800 dark:text-slate-200">{user.roles.join(', ')}</span>
          </p>
          <p className="text-[11px] text-slate-500 flex items-center justify-between gap-2">
            <span>Tier:</span>
            <span className="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 font-semibold text-indigo-700 dark:text-indigo-300">
              {user.subscription_tier || user.tier || resolveSubscriptionTier()}
            </span>
          </p>
          {user.vaultId && (
            <p className="text-[10px] font-mono text-slate-500 truncate">
              Vault: <MaskedValue value={user.vaultId} maskText="••••-••••" />
            </p>
          )}
          <div className="pt-1 space-y-1">
            <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
              Granted Privileges ({user.privileges.length})
            </p>
            {user.privileges.length === 0 ? (
              <p className="text-[11px] text-slate-500">Read-only session</p>
            ) : (
              <ul className="space-y-0.5 font-mono text-[10px] text-slate-600 dark:text-slate-400">
                {user.privileges.map(p => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* Footer Account Info */}
      <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2 px-1">
        <div className="text-xs">
          <p className="font-semibold text-slate-900 dark:text-white truncate">{user.name}</p>
          <p className="text-[11px] font-mono text-slate-500 truncate">
            <MaskedValue value={user.email} maskText="•••••@••••" />
          </p>
        </div>
        <a
          href="/"
          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center justify-center gap-1.5"
        >
          <span>Main Ledger App</span>
        </a>
        <button
          type="button"
          onClick={handleLogout}
          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:block w-[260px] shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Slide-Over Sidebar */}
      {mobileMenuOpen && (
        <div
          className="no-print fixed inset-0 z-50 lg:hidden bg-slate-950/60 flex"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div className="w-[270px] h-full" onClick={e => e.stopPropagation()}>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract */}
        <header className="no-print sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2 text-xs truncate">
              <a href="/" className="text-slate-500 hover:text-slate-900 dark:hover:text-white hidden sm:inline">
                Forecaster Pro
              </a>
              <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300/80 dark:border-amber-700/70">
                BETA
              </span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="text-slate-400 hidden md:inline">Property Portfolio</span>
              <span className="text-slate-300 hidden md:inline">/</span>
              <span className="font-bold text-sm text-slate-900 dark:text-white truncate">
                {activeNavLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={togglePrivacyMask}
              title="Toggle Privacy Mask (Alt + H)"
              aria-pressed={isPrivacyMasked}
              className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                isPrivacyMasked
                  ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {isPrivacyMasked ? (
                <>
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>🙈 Privacy On</span>
                </>
              ) : (
                <>
                  <Eye className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">👁</span>
                </>
              )}
            </button>

            <div className="relative" ref={settingsMenuRef}>
              <button
                type="button"
                onClick={() => setSettingsMenuOpen(open => !open)}
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                aria-expanded={settingsMenuOpen}
                aria-label="Workspace settings menu"
              >
                <Settings className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{appLang === 'ar' ? 'الإعدادات' : 'Settings'}</span>
                <ChevronDown className="w-3 h-3 opacity-70" />
              </button>

              <SettingsAccordionMenu
                open={settingsMenuOpen}
                onClose={() => setSettingsMenuOpen(false)}
                themeMode={themeMode}
                onChangeThemeMode={handleChangeThemeMode}
                lang={appLang}
                onChangeLang={handleChangeLang}
                currentPreset={workspacePreset}
                onSelectPreset={presetId => {
                  saveWorkspacePreset(presetId);
                  setWorkspacePreset(presetId);
                  notify('success', `Workspace preset updated to ${presetId}.`);
                }}
                canCustomizeTemplate={canCustomizeTemplate}
                isStrictSuperAdmin={canAccessAdmin}
                onOpenTemplateTab={() => setActiveTab('template')}
                onOpenUnifiedSettings={openUnifiedSettings}
                onOpenLegal={openLegalModal}
                onOpenAdminTab={() => setActiveTab('admin')}
              />
            </div>

            <span className="hidden md:inline-flex px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold whitespace-nowrap shrink-0">
              {user.subscription_tier || user.tier || resolveSubscriptionTier()}
            </span>

            {canAccessAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className="px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Admin Panel</span>
              </button>
            )}

            {canCreateReceipt && (
              <button
                type="button"
                onClick={() => {
                  setPreselectedProperty(null);
                  setActiveTab('receipts');
                  setCreateReceiptNonce(n => n + 1);
                }}
                className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Receipt</span>
              </button>
            )}
          </div>
        </header>

        {/* Non-blocking Toast Banner */}
        {toast && (
          <div className="no-print px-4 sm:px-6 pt-4">
            <div
              className={`p-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-3 ${
                toast.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
              }`}
            >
              <span>{toast.message}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="p-1 rounded hover:bg-black/5 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Workspace Content */}
        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          {loadingWorkspace || !workspace ? (
            <div className="space-y-4">
              <div className="h-28 rounded-2xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
              <div className="h-64 rounded-2xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
            </div>
          ) : activeTab === 'overview' ? (
            <PortfolioOverview
              token={token}
              user={user}
              properties={workspace.properties}
              tenants={workspace.tenants || []}
              receipts={workspace.receipts}
              onPropertyAdded={handlePropertyAdded}
              onPropertyUpdated={handlePropertyUpdated}
              onCreateReceiptForProperty={handleQuickIssueFromProperty}
              onCreateContractForProperty={handleQuickDraftContractFromProperty}
              onNotify={notify}
            />
          ) : activeTab === 'receipts' ? (
            <ReceiptWorkspace
              token={token}
              user={user}
              properties={workspace.properties}
              receipts={workspace.receipts}
              template={workspace.template}
              preselectedProperty={preselectedProperty}
              triggerCreateNonce={createReceiptNonce}
              onReceiptCreated={handleReceiptCreated}
              onReceiptUpdated={handleReceiptUpdated}
              onReceiptDeleted={handleReceiptDeleted}
              onNotify={notify}
            />
          ) : activeTab === 'contracts' ? (
            <ContractsTermsWorkspace
              token={token}
              user={user}
              landlord={workspace.landlord}
              tenants={workspace.tenants || []}
              properties={workspace.properties}
              contractTemplate={workspace.contractTemplate || createDefaultContractTemplate()}
              contracts={workspace.contracts || []}
              preselectedProperty={preselectedProperty}
              triggerCreateNonce={createContractNonce}
              onLandlordUpdated={handleLandlordUpdated}
              onTenantAdded={handleTenantAdded}
              onTenantUpdated={handleTenantUpdated}
              onTenantDeleted={handleTenantDeleted}
              onContractTemplateSaved={handleContractTemplateSaved}
              onContractCreated={handleContractCreated}
              onContractUpdated={handleContractUpdated}
              onContractDeleted={handleContractDeleted}
              onNotify={notify}
            />
          ) : activeTab === 'template' && canCustomizeTemplate ? (
            <TemplateCustomizer
              token={token}
              template={workspace.template}
              sampleReceipt={workspace.receipts[0]}
              onTemplateSaved={handleTemplateSaved}
              onNotify={notify}
            />
          ) : activeTab === 'admin' && canAccessAdmin ? (
            <div className="space-y-6">
              {supabaseProfiles.length > 0 && (
                <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        User Directory ({supabaseProfiles.length})
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Manage Supabase profile roles and subscription tiers across accounts.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={loadingDirectory}
                      onClick={() => {
                        setLoadingDirectory(true);
                        fetchAllProfiles()
                          .then(setSupabaseProfiles)
                          .catch((err: any) => notify('error', err?.message || 'Unable to refresh User Directory.'))
                          .finally(() => setLoadingDirectory(false));
                      }}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer"
                    >
                      {loadingDirectory ? 'Refreshing...' : 'Refresh Directory'}
                    </button>
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[360px] overflow-y-auto">
                    {supabaseProfiles.map(prof => {
                      const normRole = normalizeAppRole(prof.role);
                      const tierLabel = resolveSubscriptionTier(prof.subscription_tier);
                      return (
                        <div
                          key={prof.id}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-slate-900 dark:text-white truncate">
                                {prof.full_name || prof.email?.split('@')[0] || 'User'}
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
                                {tierLabel}
                              </span>
                            </div>
                            <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                              {prof.email || prof.id}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
            {user?.authProvider === 'supabase' && (
              <WorkspaceAccessControls
                user={user}
                onWorkspaceChanged={handleWorkspaceChanged}
                onWorkspaceBlocked={handleWorkspaceBlocked}
                onNotify={notify}
              />
            )}

                            <select
                              aria-label={`Legacy profile role (read-only) for ${prof.email || prof.id}`}
                              value={normRole === 'main_admin' ? 'super_admin' : normRole || ''}
                              disabled
                              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white cursor-pointer"
                            >
                              {!normRole && <option value="" disabled>unrecognized</option>}
                              <option value="super_admin">super_admin</option>
                              <option value="admin">admin</option>
                              <option value="owner">owner</option>
                              <option value="manager">manager</option>
                              <option value="contributor">contributor</option>
                              <option value="member">member</option>
                              <option value="viewer">viewer</option>
                            </select>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
              <AdminControlPanel
                token={token}
                user={user}
                auditLogger={auditLogger}
                onCurrentUserUpdated={handleCurrentUserUpdated}
                onNotify={notify}
              />
            </div>
          ) : null}

          <footer className="mt-10 pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
            <p className="tabular-nums">&copy; 2026 Forecaster Pro. All rights reserved.</p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => openLegalModal('terms')}
                className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors cursor-pointer"
              >
                Terms of Service
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => openLegalModal('privacy')}
                className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors cursor-pointer"
              >
                Privacy Policy
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => openLegalModal('disclaimers')}
                className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors cursor-pointer"
              >
                Disclaimers
              </button>
            </div>
          </footer>
        </main>
      </div>
      <LegalModal open={legalModalOpen} initialTab={legalModalTab} onClose={() => setLegalModalOpen(false)} />
      <UnifiedSettingsModal
        open={settingsModalOpen}
        initialTab={settingsModalTab}
        onClose={() => setSettingsModalOpen(false)}
        currentPreset={workspacePreset}
        onSelectPreset={handleApplyWorkspacePreset}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode(d => !d)}
        canCustomizeTemplate={canCustomizeTemplate}
        isStrictSuperAdmin={isStrictSuperAdmin}
        onOpenTemplateCustomizer={() => setActiveTab('template')}
        onOpenLegal={openLegalModal}
        onOpenAdminPanel={() => setActiveTab('admin')}
      />
      <OnboardingPresetModal
        open={onboardingOpen}
        initialPreset={workspacePreset}
        onApplyPreset={handleApplyWorkspacePreset}
        onSkip={handleSkipOnboarding}
      />
    </div>
  );
}

export default function App() {
  return (
    <PrivacyProvider>
      <AppShell />
    </PrivacyProvider>
  );
}
