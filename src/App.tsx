import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Users,
  X
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { LegalModal, type LegalTab } from './components/LegalModal';
import { MaskedValue, PrivacyProvider, usePrivacy } from './components/MaskedValue';
import { OnboardingPresetModal } from './components/OnboardingPresetModal';
import { ReceiptErrorBoundary } from './components/ReceiptErrorBoundary';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { SettingsAccordionMenu, type ThemeModePref } from './components/SettingsAccordionMenu';
import { UnifiedSettingsModal, type UnifiedSettingsTab } from './components/UnifiedSettingsModal';

const AdminControlPanel = lazy(() =>
  import('./components/AdminControlPanel').then(m => ({ default: m.AdminControlPanel }))
);
const ContractsTermsWorkspace = lazy(() =>
  import('./components/ContractsTermsWorkspace').then(m => ({ default: m.ContractsTermsWorkspace }))
);
const PortfolioOverview = lazy(() =>
  import('./components/PortfolioOverview').then(m => ({ default: m.PortfolioOverview }))
);
const ReceiptWorkspace = lazy(() =>
  import('./components/ReceiptWorkspace').then(m => ({ default: m.ReceiptWorkspace }))
);
const TemplateCustomizer = lazy(() =>
  import('./components/TemplateCustomizer').then(m => ({ default: m.TemplateCustomizer }))
);
const WorkspaceAccessControls = lazy(() =>
  import('./components/WorkspaceAccessControls').then(m => ({ default: m.WorkspaceAccessControls }))
);
import {
  resolveSubscriptionTier,
  supabase,
  verifySupabaseAccessFromServer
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
import { hasPrivilege, isStrictSuperAdminSession } from './utils/privileges';
import {
  normalizeLeaseContractRecord,
  normalizePropertyReceipt,
  normalizePropertyUnit,
  normalizePropertyWorkspace,
  normalizeReceiptTemplate
} from './utils/receiptNormalizer';
import {
  createSyntheticDemoSession,
  DEMO_MEMORY_TOKEN,
  purgeAllClientUserData,
  resetDemoMemoryWorkspace
} from './utils/storageSecurity';
import {
  hydrateLandlordWithPersonalId,
  mergeWorkspaceTenants,
  resolveLandlordRegistrationStatus,
  savePersonalRentalIdentity
} from './utils/personalIdStore';
import { mergeWorkspaceContracts } from './utils/contractStore';
import { mergeWorkspaceProperties } from './utils/propertyStore';
import { mergeWorkspaceReceipts } from './utils/receiptStore';
import {
  hasCompletedOnboarding,
  ONBOARDING_DONE_KEY,
  readWorkspacePreset,
  saveWorkspacePreset,
  WORKSPACE_PRESETS,
  type WorkspacePresetId
} from './utils/workspacePresets';

type ActiveTab = 'overview' | 'receipts' | 'contracts' | 'template' | 'workspace' | 'admin';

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
    const isSupa = baseUser.authProvider === 'supabase' && !baseUser.isDemo;
    try {
      const { data: sessData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      const sbSession = sessData?.session;
      if (!sbSession?.user || !sbSession?.access_token) {
        if (!isSupa) return baseUser;
        return {
          ...baseUser,
          role: undefined,
          supabaseRole: undefined,
          platformRole: null,
          workspaceRole: null,
          hasWorkspaceMembership: false,
          organizationId: null,
          vaultId: undefined,
          isPrimary: false,
          isMainAdmin: false,
          isSuperAdmin: false,
          isAdmin: false,
          roles: [],
          privileges: []
        };
      }
      if (isSupa && sbSession.user.id !== baseUser.id) {
        return {
          ...baseUser,
          role: undefined,
          supabaseRole: undefined,
          platformRole: null,
          workspaceRole: null,
          hasWorkspaceMembership: false,
          organizationId: null,
          vaultId: undefined,
          isPrimary: false,
          isMainAdmin: false,
          isSuperAdmin: false,
          isAdmin: false,
          roles: [],
          privileges: []
        };
      }

      // Prefer backend /api/auth/me JWT + RPC verification; fallback to verified Supabase client RPCs
      try {
        const res = await fetch('/api/auth/me', {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sbSession.access_token}`
          }
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.ok && data?.user && data.user.id === sbSession.user.id) {
          return data.user as UserSession;
        }
      } catch {
        // Fallback to direct Supabase RPC verification below
      }

      const { data: userRes } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
      const sbUser = userRes?.user || sbSession.user;
      if (isSupa && sbUser.id !== baseUser.id) {
        throw new Error('Supabase session mismatch.');
      }
      const verified = await verifySupabaseAccessFromServer(sbUser);
      return mapSupabaseUser(sbUser, verified);
    } catch {
      if (!isSupa) return baseUser;
      return {
        ...baseUser,
        role: undefined,
        supabaseRole: undefined,
        platformRole: null,
        workspaceRole: null,
        hasWorkspaceMembership: false,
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
    async (activeToken: string, userScope?: { id?: string; email?: string; isDemo?: boolean }) => {
      setLoadingWorkspace(true);
      try {
        const res = await propertyApi.fetchWorkspace(activeToken, userScope);
        const norm = normalizePropertyWorkspace(res.workspace);
        norm.landlord = hydrateLandlordWithPersonalId(
          norm.landlord,
          userScope?.id ?? user?.id,
          userScope?.email ?? user?.email,
          userScope?.isDemo ?? Boolean(user?.isDemo)
        );
        norm.tenants = mergeWorkspaceTenants(
          norm.tenants,
          userScope?.id ?? user?.id,
          userScope?.email ?? user?.email,
          userScope?.isDemo ?? Boolean(user?.isDemo)
        );
        norm.properties = mergeWorkspaceProperties(
          norm.properties,
          userScope?.id ?? user?.id,
          userScope?.email ?? user?.email,
          userScope?.isDemo ?? Boolean(user?.isDemo)
        );
        norm.contracts = mergeWorkspaceContracts(
          norm.contracts,
          userScope?.id ?? user?.id,
          userScope?.email ?? user?.email,
          userScope?.isDemo ?? Boolean(user?.isDemo)
        );
        norm.receipts = mergeWorkspaceReceipts(
          norm.receipts,
          userScope?.id ?? user?.id,
          userScope?.email ?? user?.email,
          userScope?.isDemo ?? Boolean(user?.isDemo)
        );
        setWorkspace(norm);
        setUser(prev => {
          if (!prev) return prev;
          if (prev.authProvider === 'supabase') {
            return prev;
          }
          return {
            ...prev,
            roles: res.rbac.roles,
            responsibilities: res.rbac.responsibilities,
            privileges: res.rbac.privileges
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
    [auditLogger, notify, user?.email, user?.id, user?.isDemo]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onWorkspaceRefresh = () => {
      setWorkspace(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          landlord: hydrateLandlordWithPersonalId(prev.landlord, user?.id, user?.email, Boolean(user?.isDemo)),
          tenants: mergeWorkspaceTenants(prev.tenants || [], user?.id, user?.email, Boolean(user?.isDemo)),
          properties: mergeWorkspaceProperties(prev.properties || [], user?.id, user?.email, Boolean(user?.isDemo)),
          contracts: mergeWorkspaceContracts(prev.contracts || [], user?.id, user?.email, Boolean(user?.isDemo)),
          receipts: mergeWorkspaceReceipts(prev.receipts || [], user?.id, user?.email, Boolean(user?.isDemo))
        };
      });
    };
    window.addEventListener('forecaster:rental-workspace-refresh', onWorkspaceRefresh);
    return () => window.removeEventListener('forecaster:rental-workspace-refresh', onWorkspaceRefresh);
  }, [user?.email, user?.id, user?.isDemo]);

  useEffect(() => {
    const { data } =
      supabase.auth.onAuthStateChange?.(event => {
        if (event === 'SIGNED_OUT') {
          purgeAllClientUserData();
          tokenRef.current = '';
          setToken('');
          setUser(null);
          setWorkspace(null);
          setActiveTab('overview');
        }
      }) || {};
    return () => {
      data?.subscription?.unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let storedToken = '';
      let explicitLogout = false;
      try {
        explicitLogout = window.localStorage.getItem('forecaster_explicit_logout') === 'true';
        storedToken = window.localStorage.getItem('forecaster_auth_token') || '';
      } catch {}

      if (explicitLogout) {
        purgeAllClientUserData();
        if (!cancelled) setCheckingSession(false);
        return;
      }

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
            } else {
              window.localStorage.removeItem('forecaster_cloud_vault_id');
            }
          } catch {}
          loadWorkspace(activeTok, {
            id: enrichedUser.id,
            email: enrichedUser.email,
            isDemo: Boolean(enrichedUser.isDemo)
          });
          if (!enrichedUser.isDemo && !hasCompletedOnboarding()) {
            setOnboardingOpen(true);
          }
        }
      } catch (err: any) {
        // Only clear cached auth tokens on explicit 401/403 rejection; preserve across transient network failures
        const status = Number(err?.status || 0);
        if (status === 401 || status === 403) {
          try {
            window.localStorage.removeItem('forecaster_auth_user');
            window.localStorage.removeItem('forecaster_auth_token');
            window.localStorage.removeItem('forecaster_is_demo');
            window.localStorage.removeItem('forecaster_cloud_vault_id');
          } catch {}
        }
      } finally {
        if (!cancelled) setCheckingSession(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadWorkspace, syncSupabaseAdminAndDirectory]);

  const handleAuthenticated = async (nextToken: string, nextUser: UserSession) => {
    resetDemoMemoryWorkspace();
    const resolvedTok = nextToken || '__cookie__';
    tokenRef.current = resolvedTok;
    setToken(resolvedTok);
    setUser(nextUser);
    const enrichedUser = await syncSupabaseAdminAndDirectory(nextUser);
    setUser(enrichedUser);
    if (!enrichedUser.isDemo) {
      try {
        window.localStorage.removeItem('forecaster_explicit_logout');
        window.localStorage.setItem('forecaster_auth_user', JSON.stringify(enrichedUser));
        window.localStorage.setItem('forecaster_is_demo', 'false');
        if (nextToken && nextToken !== '__cookie__') {
          window.localStorage.setItem('forecaster_auth_token', nextToken);
        }
        if (enrichedUser.vaultId) {
          window.localStorage.setItem('forecaster_cloud_vault_id', enrichedUser.vaultId);
        } else {
          window.localStorage.removeItem('forecaster_cloud_vault_id');
        }
      } catch {}
    }
    loadWorkspace(resolvedTok, {
      id: enrichedUser.id,
      email: enrichedUser.email,
      isDemo: Boolean(enrichedUser.isDemo)
    });
    if (!enrichedUser.isDemo && !hasCompletedOnboarding()) {
      setOnboardingOpen(true);
    }
  };

  const handleEnterDemo = () => {
    resetDemoMemoryWorkspace();
    const demoUser = createSyntheticDemoSession();
    tokenRef.current = DEMO_MEMORY_TOKEN;
    setToken(DEMO_MEMORY_TOKEN);
    setUser(demoUser);
    setActiveTab('overview');
    loadWorkspace(DEMO_MEMORY_TOKEN, { id: demoUser.id, email: demoUser.email, isDemo: true });
  };

  const handleLogout = async () => {
    if (token && token !== DEMO_MEMORY_TOKEN) {
      await propertyApi.logout(token).catch(() => {});
    }
    try {
      window.localStorage.setItem('forecaster_explicit_logout', 'true');
    } catch {}
    purgeAllClientUserData();
    tokenRef.current = '';
    setToken('');
    setUser(null);
    setWorkspace(null);
    setActiveTab('overview');
  };

  const handleSessionVerified = useCallback(
    (nextUser: UserSession) => {
      const prevOrgId = user?.organizationId || null;
      setUser(nextUser);
      try {
        window.localStorage.setItem('forecaster_auth_user', JSON.stringify(nextUser));
        if (nextUser.vaultId) {
          window.localStorage.setItem('forecaster_cloud_vault_id', nextUser.vaultId);
        } else {
          window.localStorage.removeItem('forecaster_cloud_vault_id');
        }
      } catch {}
      if (nextUser.organizationId && nextUser.organizationId !== prevOrgId) {
        loadWorkspace(tokenRef.current || '__cookie__', {
          id: nextUser.id,
          email: nextUser.email,
          isDemo: Boolean(nextUser.isDemo)
        });
      }
    },
    [loadWorkspace, user?.organizationId]
  );

  const handleClearStaleWorkspace = useCallback(() => {
    try {
      window.localStorage.removeItem('forecaster_cloud_vault_id');
    } catch {}
    setUser(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        organizationId: null,
        workspaceName: null,
        workspaceRole: null,
        hasWorkspaceMembership: false,
        isPrimary: false,
        vaultId: undefined
      };
    });
  }, []);

  const canCreateReceipt = hasPrivilege(user, 'receipt:create');
  const canCustomizeTemplate = hasPrivilege(user, 'template:customize');
  const isStrictPlatformAdmin = isStrictSuperAdminSession(user);
  const canAccessAdmin = isStrictPlatformAdmin;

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
    return (
      <AuthScreen
        demoModeEnabled={demoModeEnabled}
        onAuthenticated={handleAuthenticated}
        onEnterDemo={handleEnterDemo}
      />
    );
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
      id: 'workspace',
      label: 'Workspace & Members',
      icon: <Users className="w-4 h-4" />,
      visible: !user.isDemo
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
    const safeUnit = normalizePropertyUnit(unit);
    setWorkspace(prev =>
      prev
        ? { ...prev, properties: [safeUnit, ...(prev.properties || []).filter(p => p.id !== safeUnit.id)] }
        : prev
    );
  };

  const handlePropertyUpdated = (unit: PropertyUnit) => {
    const safeUnit = normalizePropertyUnit(unit);
    setWorkspace(prev =>
      prev
        ? { ...prev, properties: (prev.properties || []).map(p => (p.id === safeUnit.id ? safeUnit : p)) }
        : prev
    );
  };

  const handleReceiptCreated = (receipt: PropertyReceipt) => {
    const safeReceipt = normalizePropertyReceipt(receipt);
    setWorkspace(prev =>
      prev
        ? { ...prev, receipts: [safeReceipt, ...(prev.receipts || []).filter(r => r.id !== safeReceipt.id)] }
        : prev
    );
  };

  const handleReceiptUpdated = (receipt: PropertyReceipt) => {
    const safeReceipt = normalizePropertyReceipt(receipt);
    setWorkspace(prev =>
      prev
        ? { ...prev, receipts: (prev.receipts || []).map(r => (r.id === safeReceipt.id ? safeReceipt : r)) }
        : prev
    );
  };

  const handleReceiptDeleted = (id: string) => {
    setWorkspace(prev =>
      prev ? { ...prev, receipts: (prev.receipts || []).filter(r => r.id !== id) } : prev
    );
  };

  const handleTemplateSaved = (nextTemplate: ReceiptTemplateConfig) => {
    setWorkspace(prev => {
      if (!prev) return prev;
      const safeTpl = normalizeReceiptTemplate(nextTemplate, prev.landlord);
      return {
        ...prev,
        template: safeTpl,
        landlord: {
          ...prev.landlord,
          nameEN: safeTpl.landlordNameEN,
          nameAR: safeTpl.landlordNameAR
        }
      };
    });
  };

  const handleCurrentUserUpdated = (updated: RbacDirectoryUser) => {
    setUser(prev => {
      if (!prev) return prev;
      const next: UserSession = {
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
    savePersonalRentalIdentity(nextLandlord, user?.id, user?.email, Boolean(user?.isDemo));
    const normalized: LandlordProfile = {
      ...nextLandlord,
      status: resolveLandlordRegistrationStatus(nextLandlord)
    };
    setWorkspace(prev => (prev ? { ...prev, landlord: normalized } : prev));
  };

  const handleTenantAdded = (tenant: TenantProfile) => {
    setWorkspace(prev =>
      prev ? { ...prev, tenants: [tenant, ...(prev.tenants || []).filter(t => t.id !== tenant.id)] } : prev
    );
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
    const safeContract = normalizeLeaseContractRecord(contract);
    setWorkspace(prev =>
      prev ? { ...prev, contracts: [safeContract, ...(prev.contracts || []).filter(c => c.id !== safeContract.id)] } : prev
    );
  };

  const handleContractUpdated = (contract: LeaseContractRecord) => {
    const safeContract = normalizeLeaseContractRecord(contract);
    setWorkspace(prev =>
      prev
        ? { ...prev, contracts: (prev.contracts || []).map(c => (c.id === safeContract.id ? safeContract : c)) }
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
              {user.subscription_tier || user.tier || resolveSubscriptionTier(user.role || user.supabaseRole)}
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

            {user.authProvider === 'supabase' && !user.hasWorkspaceMembership ? (
              <button
                type="button"
                onClick={() => setActiveTab('workspace')}
                className="px-2.5 py-1 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                title="Platform role does not include active organization_members membership. Changes are saved locally only."
              >
                <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                <span>Cloud Sync Blocked (Local Saved)</span>
              </button>
            ) : user.isDemo ? (
              <div className="flex items-center gap-1.5">
                <span
                  data-testid="demo-mode-badge"
                  className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 text-[11px] font-semibold whitespace-nowrap shrink-0"
                  title="Synthetic Demo Mode runs strictly in memory with sample dummy records and never syncs or writes to your account."
                >
                  <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                  <span>Demo Mode · Synthetic Sample Data</span>
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="px-2.5 py-1 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Exit Demo
                </button>
              </div>
            ) : user.workspaceRole === 'viewer' ? (
              <button
                type="button"
                onClick={() => setActiveTab('workspace')}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-purple-200 dark:border-purple-800 bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer hover:bg-purple-100/80 dark:hover:bg-purple-900/50"
                title="Viewer accounts have read-only cloud access; click to submit a Change Request proposal."
              >
                <span className="w-2 h-2 rounded-full bg-purple-500 shrink-0" />
                <span>Read-Only (Propose Change)</span>
              </button>
            ) : null}

            <span className="hidden md:inline-flex px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold whitespace-nowrap shrink-0">
              {user.subscription_tier || user.tier || resolveSubscriptionTier(user.role || user.supabaseRole)}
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
          <Suspense
            fallback={
              <div className="space-y-4">
                <div className="h-28 rounded-2xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
                <div className="h-64 rounded-2xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
              </div>
            }
          >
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
              <ReceiptErrorBoundary
                resetKey={`${activeTab}:${workspace.vaultId}:${workspace.receipts?.length ?? 0}`}
                title="Bilingual Receipt Preview"
              >
                <ReceiptWorkspace
                  token={token}
                  user={user}
                  properties={workspace.properties || []}
                  contracts={workspace.contracts || []}
                  tenants={workspace.tenants || []}
                  receipts={workspace.receipts || []}
                  template={workspace.template}
                  preselectedProperty={preselectedProperty}
                  triggerCreateNonce={createReceiptNonce}
                  onReceiptCreated={handleReceiptCreated}
                  onReceiptUpdated={handleReceiptUpdated}
                  onReceiptDeleted={handleReceiptDeleted}
                  onNotify={notify}
                />
              </ReceiptErrorBoundary>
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
              <ReceiptErrorBoundary
                resetKey={`${activeTab}:${workspace.vaultId}`}
                title="Bilingual Template Customizer"
              >
                <TemplateCustomizer
                  token={token}
                  user={user}
                  template={workspace.template}
                  sampleReceipt={workspace.receipts?.[0]}
                  onTemplateSaved={handleTemplateSaved}
                  onNotify={notify}
                />
              </ReceiptErrorBoundary>
            ) : activeTab === 'workspace' && !user.isDemo ? (
              <WorkspaceAccessControls
                user={user}
                onSessionVerified={handleSessionVerified}
                onClearStaleWorkspace={handleClearStaleWorkspace}
                onNotify={notify}
              />
            ) : activeTab === 'admin' && canAccessAdmin ? (
              <AdminControlPanel
                token={token}
                user={user}
                auditLogger={auditLogger}
                onCurrentUserUpdated={handleCurrentUserUpdated}
                onNotify={notify}
              />
            ) : null}
          </Suspense>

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
        isStrictSuperAdmin={isStrictPlatformAdmin}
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
    <AppErrorBoundary>
      <PrivacyProvider>
        <AppShell />
      </PrivacyProvider>
    </AppErrorBoundary>
  );
}
