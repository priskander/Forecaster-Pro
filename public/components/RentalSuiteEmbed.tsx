import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  ShieldCheck,
  Users,
  X
} from 'lucide-react';
import { AppErrorBoundary } from './AppErrorBoundary';
import { PrivacyProvider, usePrivacy } from './MaskedValue';
import { ReceiptErrorBoundary } from './ReceiptErrorBoundary';

const AdminControlPanel = lazy(() => import('./AdminControlPanel').then(m => ({ default: m.AdminControlPanel })));
const ContractsTermsWorkspace = lazy(() =>
  import('./ContractsTermsWorkspace').then(m => ({ default: m.ContractsTermsWorkspace }))
);
const PortfolioOverview = lazy(() => import('./PortfolioOverview').then(m => ({ default: m.PortfolioOverview })));
const ReceiptWorkspace = lazy(() => import('./ReceiptWorkspace').then(m => ({ default: m.ReceiptWorkspace })));
const TemplateCustomizer = lazy(() => import('./TemplateCustomizer').then(m => ({ default: m.TemplateCustomizer })));
const WorkspaceAccessControls = lazy(() =>
  import('./WorkspaceAccessControls').then(m => ({ default: m.WorkspaceAccessControls }))
);
import {
  supabase,
  verifySupabaseAccessFromServer
} from '../lib/supabaseClient';
import { AuditLoggerService } from '../services/auditLogger';
import { mapSupabaseUser, propertyApi } from '../services/propertyApi';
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
} from '../types/propertyReceipt';
import { createDefaultContractTemplate } from '../utils/contractTemplate';
import { hasPrivilege, isStrictSuperAdminSession } from '../utils/privileges';
import { mergeWorkspaceContracts } from '../utils/contractStore';
import {
  normalizeLeaseContractRecord,
  normalizePropertyReceipt,
  normalizePropertyUnit,
  normalizePropertyWorkspace,
  normalizeReceiptTemplate
} from '../utils/receiptNormalizer';
import {
  createSyntheticDemoSession,
  DEMO_MEMORY_TOKEN,
  getDemoMemoryWorkspace,
  resetDemoMemoryWorkspace
} from '../utils/storageSecurity';
import {
  hydrateLandlordWithPersonalId,
  mergeWorkspaceTenants,
  resolveLandlordRegistrationStatus,
  savePersonalRentalIdentity,
  syncTemplateWithLandlord
} from '../utils/personalIdStore';
import { mergeWorkspaceProperties } from '../utils/propertyStore';
import {
  dispatchReceiptWorkspaceRefresh,
  mergeWorkspaceReceipts,
  upsertLocalReceipt
} from '../utils/receiptStore';

export type EmbeddedRentalTab =
  | 'overview'
  | 'receipts'
  | 'contracts'
  | 'parties'
  | 'terms'
  | 'template'
  | 'workspace'
  | 'admin';

export interface RentalReceiptFilterContext {
  propertyId?: string;
  tenantName?: string;
  receiptId?: string;
  searchQuery?: string;
  nonce: number;
}

export interface RentalContractFocusContext {
  id?: string;
  tenantName?: string;
  propertyId?: string;
  nonce: number;
}

export interface RentalContractDraftContext {
  contractId?: string;
  tenantName?: string;
  tenantPhone?: string;
  tenantEmail?: string;
  propertyId?: string;
  propertyName?: string;
  startDate?: string;
  endDate?: string;
  monthlyRent?: number;
  securityDeposit?: number;
  nonce: number;
}

export interface RentalEmbedNavigateDetail {
  tab?: EmbeddedRentalTab;
  receiptFilter?: Omit<RentalReceiptFilterContext, 'nonce'>;
  contractFocus?: Omit<RentalContractFocusContext, 'nonce'>;
  contractDraft?: Omit<RentalContractDraftContext, 'nonce'>;
  createReceipt?: boolean;
  createContract?: boolean;
}

declare global {
  interface Window {
    __forecasterClientDemoMode?: boolean;
    __forecasterClientDemoUser?: Record<string, unknown> | null;
    __forecasterPendingRentalEmbed?: RentalEmbedNavigateDetail | null;
    __forecasterRentalEmbed?: {
      openTab: (tab: EmbeddedRentalTab, detail?: RentalEmbedNavigateDetail) => void;
      refresh: () => Promise<void>;
      addDemoReceipt: (receipt: Partial<PropertyReceipt>) => PropertyReceipt;
      notify: (type: 'success' | 'error', message: string) => void;
    };
    openRentalSubTab?: (tab: string, detail?: Record<string, unknown>) => void;
    openRentalPaymentModalForUnit?: (unitId: string) => void;
    openRentalPaymentModalFromSuite?: (payload: Record<string, unknown>) => void;
    ForecasterAuth?: {
      openAuthModal?: (mode?: string) => void;
      enterDemoMode?: () => void;
      getUser?: () => Record<string, unknown> | null;
    };
    renderRentalTabButtons?: (activeTab: string) => void;
  }
}

const VALID_EMBED_TABS = new Set<EmbeddedRentalTab>([
  'overview',
  'receipts',
  'contracts',
  'parties',
  'terms',
  'template',
  'workspace',
  'admin'
]);

function normalizeEmbedTab(tab?: string | null): EmbeddedRentalTab {
  const clean = String(tab || '').trim().toLowerCase() as EmbeddedRentalTab;
  return VALID_EMBED_TABS.has(clean) ? clean : 'overview';
}

function readInitialEmbedTabFromUrl(): EmbeddedRentalTab {
  if (typeof window === 'undefined') return 'overview';
  try {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    if (tab && tab !== 'register') {
      return normalizeEmbedTab(tab);
    }
  } catch {}
  return 'overview';
}

function RentalSuiteEmbedInner() {
  const { isPrivacyMasked, togglePrivacyMask } = usePrivacy();
  const [token, setToken] = useState<string>('');
  const tokenRef = useRef<string>('');
  const [user, setUser] = useState<UserSession | null>(null);
  const [checkingSession, setCheckingSession] = useState<boolean>(true);
  const [workspace, setWorkspace] = useState<PropertyWorkspace | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<EmbeddedRentalTab>(() => readInitialEmbedTabFromUrl());
  const activeTabRef = useRef<EmbeddedRentalTab>(activeTab);
  activeTabRef.current = activeTab;
  const resolveInFlightRef = useRef<Promise<void> | null>(null);
  const initialCheckDoneRef = useRef<boolean>(false);

  const [workspaceLoadError, setWorkspaceLoadError] = useState<string>('');
  const [preselectedProperty, setPreselectedProperty] = useState<PropertyUnit | null>(null);
  const [createReceiptNonce, setCreateReceiptNonce] = useState(0);
  const [createContractNonce, setCreateContractNonce] = useState(0);

  const [receiptFilterContext, setReceiptFilterContext] = useState<RentalReceiptFilterContext | null>(null);
  const [requestedContractSubTab, setRequestedContractSubTab] = useState<{
    subTab: 'contracts' | 'parties' | 'terms';
    nonce: number;
  } | null>(null);
  const [focusContractContext, setFocusContractContext] = useState<RentalContractFocusContext | null>(null);
  const [draftContractContext, setDraftContractContext] = useState<RentalContractDraftContext | null>(null);

  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const userRef = useRef<UserSession | null>(user);
  userRef.current = user;

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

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

  const loadWorkspace = useCallback(
    async (activeToken: string, userScope?: { id?: string; email?: string; name?: string; isDemo?: boolean }) => {
      if (!activeToken) return;
      setLoadingWorkspace(true);
      setWorkspaceLoadError('');
      try {
        const scopeId = userScope?.id ?? user?.id;
        const scopeEmail = userScope?.email ?? user?.email;
        const scopeDemo = userScope?.isDemo ?? Boolean(user?.isDemo);
        const accountName = userScope?.name ?? user?.name ?? user?.email;
        const res = await propertyApi.fetchWorkspace(activeToken, {
          id: scopeId,
          email: scopeEmail,
          isDemo: scopeDemo
        });
        const norm = normalizePropertyWorkspace(res.workspace);
        norm.tenants = mergeWorkspaceTenants(norm.tenants, scopeId, scopeEmail, scopeDemo);
        norm.landlord = hydrateLandlordWithPersonalId(
          norm.landlord,
          scopeId,
          scopeEmail,
          scopeDemo,
          accountName,
          norm.tenants
        );
        norm.template = syncTemplateWithLandlord(norm.template, norm.landlord, accountName);
        norm.properties = mergeWorkspaceProperties(norm.properties, scopeId, scopeEmail, scopeDemo);
        norm.contracts = mergeWorkspaceContracts(norm.contracts, scopeId, scopeEmail, scopeDemo);
        norm.receipts = mergeWorkspaceReceipts(norm.receipts, scopeId, scopeEmail, scopeDemo);
        setWorkspace(norm);
        auditLogger.flushOfflineQueue().catch(() => {});
      } catch (err: any) {
        const msg = err?.message || 'Unable to load landlord workspace.';
        setWorkspaceLoadError(msg);
        notify('error', msg);
      } finally {
        setLoadingWorkspace(false);
      }
    },
    [auditLogger, notify, user?.email, user?.id, user?.isDemo, user?.name]
  );

  const resolveSessionAndWorkspace = useCallback(async () => {
    if (resolveInFlightRef.current) {
      return resolveInFlightRef.current;
    }

    const task = (async () => {
      if (!initialCheckDoneRef.current) {
        setCheckingSession(true);
      }
      setWorkspaceLoadError('');
      try {
        if (typeof window !== 'undefined' && window.__forecasterClientDemoMode === true) {
          const demoUser = createSyntheticDemoSession();
          tokenRef.current = DEMO_MEMORY_TOKEN;
          setToken(DEMO_MEMORY_TOKEN);
          setUser(demoUser);
          const demoWs = normalizePropertyWorkspace(getDemoMemoryWorkspace());
          demoWs.tenants = mergeWorkspaceTenants(demoWs.tenants, demoUser.id, demoUser.email, true);
          demoWs.landlord = hydrateLandlordWithPersonalId(
            demoWs.landlord,
            demoUser.id,
            demoUser.email,
            true,
            demoUser.name,
            demoWs.tenants
          );
          demoWs.template = syncTemplateWithLandlord(demoWs.template, demoWs.landlord, demoUser.name);
          demoWs.properties = mergeWorkspaceProperties(demoWs.properties, demoUser.id, demoUser.email, true);
          demoWs.contracts = mergeWorkspaceContracts(demoWs.contracts, demoUser.id, demoUser.email, true);
          demoWs.receipts = mergeWorkspaceReceipts(demoWs.receipts, demoUser.id, demoUser.email, true);
          setWorkspace(demoWs);
          return;
        }

        let explicitLogout = false;
        let storedToken = '';
        try {
          explicitLogout = window.localStorage.getItem('forecaster_explicit_logout') === 'true';
          storedToken = window.localStorage.getItem('forecaster_auth_token') || '';
        } catch {}

        if (explicitLogout) {
          tokenRef.current = '';
          setToken('');
          setUser(null);
          setWorkspace(null);
          return;
        }

        const { data: sessData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
        const sbSession = sessData?.session;

        if (sbSession?.access_token && sbSession?.user) {
          const activeTok = sbSession.access_token;
          let resolvedUser: UserSession | null = null;
          try {
            const me = await propertyApi.fetchCurrentUser(activeTok);
            if (me?.ok && me.user) {
              resolvedUser = me.user;
            }
          } catch {}
          if (!resolvedUser) {
            const verified = await verifySupabaseAccessFromServer(sbSession.user);
            resolvedUser = mapSupabaseUser(sbSession.user, verified);
          }
          tokenRef.current = activeTok;
          setToken(activeTok);
          setUser(resolvedUser);
          await loadWorkspace(activeTok, {
            id: resolvedUser.id,
            email: resolvedUser.email,
            name: resolvedUser.name,
            isDemo: Boolean(resolvedUser.isDemo)
          });
          return;
        }

        // Fallback to cookie / stored token session if backend session exists
        const fallbackTok = storedToken || '__cookie__';
        try {
          const res = await propertyApi.fetchCurrentUser(fallbackTok);
          if (res?.ok && res.user && !res.user.isDemo) {
            tokenRef.current = fallbackTok;
            setToken(fallbackTok);
            setUser(res.user);
            await loadWorkspace(fallbackTok, {
              id: res.user.id,
              email: res.user.email,
              name: res.user.name,
              isDemo: Boolean(res.user.isDemo)
            });
            return;
          }
        } catch {}

        tokenRef.current = '';
        setToken('');
        setUser(null);
        setWorkspace(null);
      } finally {
        initialCheckDoneRef.current = true;
        setCheckingSession(false);
        resolveInFlightRef.current = null;
      }
    })();

    resolveInFlightRef.current = task;
    return task;
  }, [loadWorkspace]);

  const applyNavigateDetail = useCallback((detail?: RentalEmbedNavigateDetail | null) => {
    if (!detail) return;
    const nonce = Date.now();
    const targetTab = normalizeEmbedTab(detail.tab || activeTabRef.current);
    setActiveTab(targetTab);

    if (targetTab === 'contracts' || targetTab === 'parties' || targetTab === 'terms') {
      setRequestedContractSubTab({
        subTab: targetTab,
        nonce
      });
    }

    if (detail.receiptFilter) {
      setReceiptFilterContext({
        ...detail.receiptFilter,
        nonce
      });
    }
    if (detail.contractFocus) {
      setFocusContractContext({
        ...detail.contractFocus,
        nonce
      });
    }
    if (detail.contractDraft) {
      setDraftContractContext({
        ...detail.contractDraft,
        nonce
      });
    }
    if (detail.createReceipt) {
      setCreateReceiptNonce(n => n + 1);
    }
    if (detail.createContract) {
      setCreateContractNonce(n => n + 1);
    }
  }, []);

  const resolveRef = useRef(resolveSessionAndWorkspace);
  resolveRef.current = resolveSessionAndWorkspace;
  const loadWorkspaceRef = useRef(loadWorkspace);
  loadWorkspaceRef.current = loadWorkspace;

  useEffect(() => {
    void resolveRef.current();

    if (typeof window !== 'undefined' && window.__forecasterPendingRentalEmbed) {
      const pending = window.__forecasterPendingRentalEmbed;
      window.__forecasterPendingRentalEmbed = null;
      applyNavigateDetail(pending);
    }

    const { data } =
      supabase.auth.onAuthStateChange?.(event => {
        if (event === 'SIGNED_OUT') {
          resetDemoMemoryWorkspace();
          tokenRef.current = '';
          setToken('');
          setUser(null);
          setWorkspace(null);
          setWorkspaceLoadError('');
          setActiveTab('overview');
        } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
          void resolveRef.current();
        }
      }) || {};

    const onAuthChanged = () => {
      void resolveRef.current();
    };
    const onWorkspaceRefresh = () => {
      if (typeof window !== 'undefined' && window.__forecasterClientDemoMode === true) {
        const demoUser = createSyntheticDemoSession();
        const demoWs = normalizePropertyWorkspace(getDemoMemoryWorkspace());
        demoWs.tenants = mergeWorkspaceTenants(demoWs.tenants, demoUser.id, demoUser.email, true);
        demoWs.landlord = hydrateLandlordWithPersonalId(
          demoWs.landlord,
          demoUser.id,
          demoUser.email,
          true,
          demoUser.name,
          demoWs.tenants
        );
        demoWs.template = syncTemplateWithLandlord(demoWs.template, demoWs.landlord, demoUser.name);
        demoWs.properties = mergeWorkspaceProperties(demoWs.properties, demoUser.id, demoUser.email, true);
        demoWs.contracts = mergeWorkspaceContracts(demoWs.contracts, demoUser.id, demoUser.email, true);
        demoWs.receipts = mergeWorkspaceReceipts(demoWs.receipts, demoUser.id, demoUser.email, true);
        setWorkspace(demoWs);
      } else {
        const curUser = userRef.current;
        setWorkspace(prev => {
          if (!prev) return prev;
          const nextTenants = mergeWorkspaceTenants(prev.tenants || [], curUser?.id, curUser?.email, Boolean(curUser?.isDemo));
          const accountName = curUser?.name || curUser?.email;
          const nextLandlord = hydrateLandlordWithPersonalId(
            prev.landlord,
            curUser?.id,
            curUser?.email,
            Boolean(curUser?.isDemo),
            accountName,
            nextTenants
          );
          return {
            ...prev,
            landlord: nextLandlord,
            template: syncTemplateWithLandlord(prev.template, nextLandlord, accountName),
            properties: mergeWorkspaceProperties(prev.properties || [], curUser?.id, curUser?.email, Boolean(curUser?.isDemo)),
            tenants: nextTenants,
            contracts: mergeWorkspaceContracts(prev.contracts || [], curUser?.id, curUser?.email, Boolean(curUser?.isDemo)),
            receipts: mergeWorkspaceReceipts(prev.receipts || [], curUser?.id, curUser?.email, Boolean(curUser?.isDemo))
          };
        });
        if (tokenRef.current) {
          void loadWorkspaceRef.current(tokenRef.current, curUser ? {
            id: curUser.id,
            email: curUser.email,
            name: curUser.name,
            isDemo: Boolean(curUser.isDemo)
          } : undefined);
        } else {
          void resolveRef.current();
        }
      }
    };
    const onEmbedNavigate = (ev: Event) => {
      const custom = ev as CustomEvent<RentalEmbedNavigateDetail>;
      applyNavigateDetail(custom.detail);
    };
    const onLogout = () => {
      resetDemoMemoryWorkspace();
      tokenRef.current = '';
      setToken('');
      setUser(null);
      setWorkspace(null);
      setWorkspaceLoadError('');
    };

    window.addEventListener('forecaster:auth-changed', onAuthChanged);
    window.addEventListener('forecaster:rental-workspace-refresh', onWorkspaceRefresh);
    window.addEventListener('forecaster:rental-embed-navigate', onEmbedNavigate as EventListener);
    window.addEventListener('forecaster:logout', onLogout);

    return () => {
      data?.subscription?.unsubscribe?.();
      window.removeEventListener('forecaster:auth-changed', onAuthChanged);
      window.removeEventListener('forecaster:rental-workspace-refresh', onWorkspaceRefresh);
      window.removeEventListener('forecaster:rental-embed-navigate', onEmbedNavigate as EventListener);
      window.removeEventListener('forecaster:logout', onLogout);
    };
  }, [applyNavigateDetail]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.__forecasterRentalEmbed = {
      openTab(tab, detail) {
        applyNavigateDetail({ ...(detail || {}), tab });
      },
      async refresh() {
        await resolveRef.current();
      },
      addDemoReceipt(receiptInput) {
        const ws = getDemoMemoryWorkspace();
        const now = new Date().toISOString();
        const safeReceipt = normalizePropertyReceipt({
          id: receiptInput.id || `rcp_demo_${Date.now()}`,
          receiptNumber: receiptInput.receiptNumber || `PI-DEMO-${(ws.receipts?.length || 0) + 1}`,
          propertyId: receiptInput.propertyId || '',
          propertyNameEN: receiptInput.propertyNameEN || 'Sample Unit',
          propertyNameAR: receiptInput.propertyNameAR || '',
          unitCode: receiptInput.unitCode || 'DEMO',
          tenantName: receiptInput.tenantName || '',
          tenantPhone: receiptInput.tenantPhone || '',
          tenantEmail: receiptInput.tenantEmail || '',
          paymentDate: receiptInput.paymentDate || now.slice(0, 10),
          billingPeriod: receiptInput.billingPeriod || now.slice(0, 7),
          category: receiptInput.category || 'Monthly Rent',
          paymentMethod: receiptInput.paymentMethod || 'Instapay',
          baseRent: Number(receiptInput.baseRent || 0),
          utilitiesAmount: Number(receiptInput.utilitiesAmount || 0),
          securityDepositAmount: Number(receiptInput.securityDepositAmount || 0),
          vatRate: Number(receiptInput.vatRate || 0),
          vatAmount: Number(receiptInput.vatAmount || 0),
          totalAmount: Number(receiptInput.totalAmount || receiptInput.baseRent || 0),
          currency: receiptInput.currency || 'EGP',
          status: receiptInput.status || 'Paid',
          notesEN: receiptInput.notesEN || '',
          notesAR: receiptInput.notesAR || '',
          customFieldValues: receiptInput.customFieldValues || {},
          dispatchHistory: receiptInput.dispatchHistory || [],
          createdAt: now,
          createdBy: 'Demo Sandbox',
          updatedAt: now
        });
        const persisted = upsertLocalReceipt(safeReceipt, 'demo_local_session', 'demo@example.invalid', true);
        ws.receipts = [persisted, ...(ws.receipts || []).filter(r => r.id !== persisted.id)];
        ws.updatedAt = now;
        setWorkspace(normalizePropertyWorkspace(ws));
        dispatchReceiptWorkspaceRefresh();
        return persisted;
      },
      notify
    };
  }, [applyNavigateDetail, notify]);

  const canCreateReceipt = hasPrivilege(user, 'receipt:create');
  const canCustomizeTemplate = hasPrivilege(user, 'template:customize');
  const canAccessAdmin = isStrictSuperAdminSession(user);

  useEffect(() => {
    if (!user) return;
    if (activeTab === 'template' && !canCustomizeTemplate) {
      setActiveTab('overview');
    } else if (activeTab === 'admin' && !canAccessAdmin) {
      setActiveTab('overview');
    } else if (activeTab === 'workspace' && user.isDemo) {
      setActiveTab('overview');
    }
  }, [activeTab, canAccessAdmin, canCustomizeTemplate, user]);

  useEffect(() => {
    if (typeof window !== 'undefined' && typeof window.renderRentalTabButtons === 'function') {
      window.renderRentalTabButtons(activeTab);
    }
  }, [activeTab]);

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

  const handleQuickIssueFromProperty = (unit: PropertyUnit) => {
    setPreselectedProperty(unit);
    setActiveTab('receipts');
    setCreateReceiptNonce(n => n + 1);
  };

  const handleQuickDraftContractFromProperty = (unit: PropertyUnit) => {
    setPreselectedProperty(unit);
    setActiveTab('contracts');
    setRequestedContractSubTab({ subTab: 'contracts', nonce: Date.now() });
    setCreateContractNonce(n => n + 1);
  };

  const handleLandlordUpdated = (nextLandlord: LandlordProfile) => {
    savePersonalRentalIdentity(nextLandlord, user?.id, user?.email, Boolean(user?.isDemo));
    const normalized: LandlordProfile = {
      ...nextLandlord,
      status: resolveLandlordRegistrationStatus(nextLandlord)
    };
    setWorkspace(prev =>
      prev
        ? {
            ...prev,
            landlord: normalized,
            template: syncTemplateWithLandlord(prev.template, normalized, user?.name || user?.email)
          }
        : prev
    );
    dispatchReceiptWorkspaceRefresh();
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
      prev
        ? { ...prev, contracts: [safeContract, ...(prev.contracts || []).filter(c => c.id !== safeContract.id)] }
        : prev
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

  const handleCurrentUserUpdated = (updated: RbacDirectoryUser) => {
    setUser(prev => {
      if (!prev) return prev;
      return {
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
    });
  };

  const handleSessionVerified = useCallback(
    (nextUser: UserSession) => {
      const prevOrgId = user?.organizationId || null;
      setUser(nextUser);
      if (nextUser.organizationId && nextUser.organizationId !== prevOrgId) {
        loadWorkspace(tokenRef.current || '__cookie__');
      }
    },
    [loadWorkspace, user?.organizationId]
  );

  const handleClearStaleWorkspace = useCallback(() => {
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

  if (checkingSession) {
    return (
      <div className="space-y-3 p-4">
        <div className="h-12 rounded-xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
        <div className="h-48 rounded-2xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
      </div>
    );
  }

  if (!user || !token) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm p-6 sm:p-8 text-center space-y-4">
        <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
          <Building2 className="w-5 h-5" />
        </div>
        <div className="space-y-1 max-w-md mx-auto">
          <h4 className="text-base font-bold text-slate-900 dark:text-white">
            Sign in to access Property &amp; Bilingual Receipt Suite
          </h4>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            No workspace records are loaded while signed out. Sign in with your account or launch Demo Mode to preview sample units, leases, and bilingual receipts in memory.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => window.ForecasterAuth?.openAuthModal?.('login')}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => window.ForecasterAuth?.enterDemoMode?.()}
            className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Try Demo Mode
          </button>
        </div>
      </div>
    );
  }

  const activeSectionMeta: Record<EmbeddedRentalTab, { title: string; subtitle: string }> = {
    overview: {
      title: 'Portfolio & Units Overview',
      subtitle: 'Unit occupancy, rent metrics, and quick receipt or contract drafting'
    },
    receipts: {
      title: 'Bilingual Receipts & Ledger',
      subtitle: 'Issue, preview, print, or dispatch EN/AR payment receipts'
    },
    contracts: {
      title: 'Bilingual Lease Contracts',
      subtitle: 'Auto-filled Egyptian EN/AR lease agreements linked to registered units'
    },
    parties: {
      title: 'Tenant & Landlord National ID Registry',
      subtitle: 'Manage first and second party identity records for automated contract fill'
    },
    terms: {
      title: 'Standard Contract Terms & Clauses',
      subtitle: 'Customize standard bilingual clauses included across generated leases'
    },
    template: {
      title: 'Bilingual Receipt Template',
      subtitle: 'Configure landlord header branding, logo, and visible receipt modules'
    },
    workspace: {
      title: 'Workspace Access & RBAC Controls',
      subtitle: 'Manage workspace members, roles, and viewer change requests'
    },
    admin: {
      title: 'Platform Super Admin Controls',
      subtitle: 'Organization governance, tier controls, and audit administration'
    }
  };

  const selectSubTab = (tabId: EmbeddedRentalTab) => {
    setActiveTab(tabId);
    if (tabId === 'contracts' || tabId === 'parties' || tabId === 'terms') {
      setRequestedContractSubTab({ subTab: tabId, nonce: Date.now() });
    }
  };

  const currentMeta = activeSectionMeta[activeTab] || activeSectionMeta.receipts;

  return (
    <div className="space-y-4 text-slate-900 dark:text-slate-100">
      {/* Compact Embedded Utility Bar (matches Forecaster Pro card styling without duplicating sub-tabs) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-3.5 shadow-sm">
        <div className="flex flex-wrap items-center gap-2.5">
          <div>
            <p className="text-xs font-bold text-slate-900 dark:text-white">{currentMeta.title}</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">{currentMeta.subtitle}</p>
          </div>
          {!user.isDemo && (
            <button
              type="button"
              data-rental-embed-tab="workspace"
              onClick={() => selectSubTab(activeTab === 'workspace' ? 'receipts' : 'workspace')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                activeTab === 'workspace'
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-600'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Workspace &amp; RBAC</span>
            </button>
          )}
          {canAccessAdmin && (
            <button
              type="button"
              data-rental-embed-tab="admin"
              onClick={() => selectSubTab(activeTab === 'admin' ? 'receipts' : 'admin')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                activeTab === 'admin'
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-600'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Admin Panel</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {user.isDemo ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 text-[11px] font-semibold">
              <span className="w-2 h-2 rounded-full bg-amber-500" />
              Demo Sandbox (In-Memory)
            </span>
          ) : user.workspaceRole === 'viewer' ? (
            <button
              type="button"
              onClick={() => selectSubTab('workspace')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-purple-200 dark:border-purple-800 bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 text-[11px] font-semibold cursor-pointer"
            >
              Read-Only (Propose Change)
            </button>
          ) : null}

          <button
            type="button"
            onClick={togglePrivacyMask}
            title="Toggle Privacy Mask"
            aria-pressed={isPrivacyMasked}
            className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1 cursor-pointer ${
              isPrivacyMasked
                ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            {isPrivacyMasked ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span>{isPrivacyMasked ? 'Masked' : 'Privacy'}</span>
          </button>

          <button
            type="button"
            onClick={() => resolveSessionAndWorkspace()}
            title="Refresh workspace data"
            className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          {canCreateReceipt && (
            <button
              type="button"
              onClick={() => {
                setPreselectedProperty(null);
                setActiveTab('receipts');
                setCreateReceiptNonce(n => n + 1);
              }}
              className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Receipt</span>
            </button>
          )}
        </div>
      </div>

      {/* Non-blocking Toast Banner */}
      {toast && (
        <div
          className={`no-print p-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-3 ${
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
      )}

      {/* Active Workspace Pane */}
      <Suspense
        fallback={
          <div className="space-y-4">
            <div className="h-28 rounded-2xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
            <div className="h-64 rounded-2xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
          </div>
        }
      >
        {loadingWorkspace && !workspace ? (
          <div className="space-y-4">
            <div className="h-28 rounded-2xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
            <div className="h-64 rounded-2xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
          </div>
        ) : workspaceLoadError || !workspace ? (
          <div className="rounded-2xl border border-red-200 dark:border-red-900 bg-white dark:bg-slate-800 shadow-sm p-6 text-center space-y-3">
            <p className="text-sm font-bold text-slate-900 dark:text-white">
              Unable to load Property &amp; Bilingual Receipt workspace
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {workspaceLoadError || 'No active workspace data could be retrieved.'}
            </p>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void resolveRef.current()}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
              >
                Retry
              </button>
            </div>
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
              landlord={workspace.landlord}
              properties={workspace.properties || []}
              contracts={workspace.contracts || []}
              tenants={workspace.tenants || []}
              receipts={workspace.receipts || []}
              template={workspace.template}
              preselectedProperty={preselectedProperty}
              triggerCreateNonce={createReceiptNonce}
              filterContext={receiptFilterContext}
              onReceiptCreated={handleReceiptCreated}
              onReceiptUpdated={handleReceiptUpdated}
              onReceiptDeleted={handleReceiptDeleted}
              onNotify={notify}
            />
          </ReceiptErrorBoundary>
        ) : activeTab === 'contracts' || activeTab === 'parties' || activeTab === 'terms' ? (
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
            requestedSubTab={requestedContractSubTab}
            focusContractId={focusContractContext}
            draftFromMainContract={draftContractContext}
            embeddedInRentals={true}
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
    </div>
  );
}

export function RentalSuiteEmbed() {
  return (
    <AppErrorBoundary>
      <PrivacyProvider>
        <RentalSuiteEmbedInner />
      </PrivacyProvider>
    </AppErrorBoundary>
  );
}

export default RentalSuiteEmbed;
