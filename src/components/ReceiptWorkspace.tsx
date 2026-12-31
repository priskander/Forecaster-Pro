import { toLocalDateKey } from '../utils/localDate';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Edit3,
  Mail,
  MessageCircle,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import { propertyApi } from '../services/propertyApi';
import type {
  DispatchChannel,
  LandlordProfile,
  LeaseContractRecord,
  PropertyReceipt,
  PropertyUnit,
  ReceiptCoTenantRef,
  ReceiptTemplateConfig,
  TenantProfile,
  TenantWorkspaceScope,
  UserSession
} from '../types/propertyReceipt';
import {
  hydrateLandlordWithPersonalId,
  mergeWorkspaceTenants,
  syncTemplateWithLandlord
} from '../utils/personalIdStore';
import { canWriteWorkspaceRecords, hasPrivilege, isReadOnlyViewerSession } from '../utils/privileges';
import { mergeWorkspaceContracts } from '../utils/contractStore';
import { mergeWorkspaceProperties } from '../utils/propertyStore';
import { mergeWorkspaceReceipts } from '../utils/receiptStore';
import {
  extractCoverageYM,
  formatReceiptCoverageDetails,
  inferCoverageMode,
  normalizePropertyReceipt,
  normalizePropertyUnit,
  normalizeReceiptTemplate,
  normalizeRentalTermValue,
  safeFormatMoney,
  safeNumber,
  safeText,
  safeTrim,
  shiftYearMonth
} from '../utils/receiptNormalizer';
import { maskSensitiveId } from '../utils/storageSecurity';
import { MaskedValue, usePrivacy } from './MaskedValue';
import { ReceiptErrorBoundary } from './ReceiptErrorBoundary';
import { ReceiptPreviewSheet } from './ReceiptPreviewSheet';

interface ReceiptWorkspaceProps {
  token: string;
  user: UserSession;
  landlord?: LandlordProfile;
  properties: PropertyUnit[];
  contracts?: LeaseContractRecord[];
  tenants?: TenantProfile[];
  receipts: PropertyReceipt[];
  template: ReceiptTemplateConfig;
  preselectedProperty?: PropertyUnit | null;
  triggerCreateNonce?: number;
  filterContext?: {
    propertyId?: string;
    tenantName?: string;
    receiptId?: string;
    searchQuery?: string;
    nonce: number;
  } | null;
  onReceiptCreated: (receipt: PropertyReceipt) => void;
  onReceiptUpdated: (receipt: PropertyReceipt) => void;
  onReceiptDeleted: (id: string) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

function buildSanitizedWhatsAppUrl(phone: string, text: string): string | null {
  const digits = String(phone || '').replace(/[^\d]/g, '');
  if (!digits || digits.length < 7) return null;
  const url = new URL(`https://wa.me/${digits}`);
  url.searchParams.set('text', text);
  return url.toString();
}

function buildSanitizedMailtoUrl(email: string, subject: string, body: string): string | null {
  const cleanEmail = String(email || '').trim();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) return null;
  const params = new URLSearchParams({ subject, body });
  return `mailto:${cleanEmail}?${params.toString()}`;
}

export const ReceiptWorkspace: React.FC<ReceiptWorkspaceProps> = ({
  token,
  user,
  landlord,
  properties,
  contracts = [],
  tenants = [],
  receipts,
  template,
  preselectedProperty,
  triggerCreateNonce,
  filterContext,
  onReceiptCreated,
  onReceiptUpdated,
  onReceiptDeleted,
  onNotify
}) => {
  const { isPrivacyMasked } = usePrivacy();
  const isViewerReadOnly = isReadOnlyViewerSession(user);
  const canWrite = canWriteWorkspaceRecords(user);
  const canCreate = canWrite && hasPrivilege(user, 'receipt:create');
  const canEdit = canWrite && hasPrivilege(user, 'receipt:edit_data');
  const canDispatch = canWrite && hasPrivilege(user, 'receipt:dispatch');

  const [refreshTick, setRefreshTick] = useState(0);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onRefresh = () => setRefreshTick(t => t + 1);
    window.addEventListener('forecaster:rental-workspace-refresh', onRefresh);
    return () => window.removeEventListener('forecaster:rental-workspace-refresh', onRefresh);
  }, []);

  const safeProperties = useMemo(
    () =>
      mergeWorkspaceProperties(properties, user?.id, user?.email, user?.isDemo)
        .filter(Boolean)
        .map((p, idx) => normalizePropertyUnit(p, idx)),
    [properties, user?.id, user?.email, user?.isDemo, refreshTick]
  );
  const mergedTenants = useMemo(
    () => mergeWorkspaceTenants(tenants, user?.id, user?.email, user?.isDemo),
    [tenants, user?.id, user?.email, user?.isDemo, refreshTick]
  );
  const mergedContracts = useMemo(
    () => mergeWorkspaceContracts(contracts, user?.id, user?.email, user?.isDemo),
    [contracts, user?.id, user?.email, user?.isDemo, refreshTick]
  );
  const safeReceipts = useMemo(
    () =>
      mergeWorkspaceReceipts(receipts, user?.id, user?.email, user?.isDemo)
        .filter(Boolean)
        .map((r, idx) => normalizePropertyReceipt(r, idx)),
    [receipts, user?.id, user?.email, user?.isDemo, refreshTick]
  );
  const hydratedLandlord = useMemo(
    () =>
      hydrateLandlordWithPersonalId(
        landlord,
        user?.id,
        user?.email,
        user?.isDemo,
        user?.name || user?.email,
        mergedTenants
      ),
    [landlord, user?.id, user?.email, user?.isDemo, user?.name, mergedTenants, refreshTick]
  );
  const safeTemplate = useMemo(
    () =>
      syncTemplateWithLandlord(
        normalizeReceiptTemplate(template, hydratedLandlord),
        hydratedLandlord,
        user?.name || user?.email
      ),
    [template, hydratedLandlord, user?.name, user?.email]
  );

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | PropertyReceipt['status']>('ALL');
  const [scopeFilter, setScopeFilter] = useState<'ALL' | TenantWorkspaceScope>('ALL');
  const [syncingLedger, setSyncingLedger] = useState(false);
  const [selectedId, setSelectedId] = useState<string>(() => safeReceipts[0]?.id || '');

  // Form Modal State
  const [formOpen, setFormOpen] = useState(false);
  const [editingReceipt, setEditingReceipt] = useState<PropertyReceipt | null>(null);
  const [saving, setSaving] = useState(false);

  // Gemini Assist State
  const [smartPrompt, setSmartPrompt] = useState('');
  const [aiWorking, setAiWorking] = useState(false);

  // Dispatch / Confirm Modals
  const [dispatchReceipt, setDispatchReceipt] = useState<PropertyReceipt | null>(null);
  const [dispatchChannel, setDispatchChannel] = useState<DispatchChannel>('WhatsApp');
  const [dispatchRecipient, setDispatchRecipient] = useState('');
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<PropertyReceipt | null>(null);

  // Receipt Form Fields
  const [propertyId, setPropertyId] = useState('');
  const [tenantName, setTenantName] = useState('');
  const [tenantPhone, setTenantPhone] = useState('');
  const [tenantEmail, setTenantEmail] = useState('');
  const [linkedTenantIds, setLinkedTenantIds] = useState<string[]>([]);
  const [coTenants, setCoTenants] = useState<ReceiptCoTenantRef[]>([]);
  const [paymentDate, setPaymentDate] = useState(toLocalDateKey());
  const [billingPeriod, setBillingPeriod] = useState(toLocalDateKey().slice(0, 7));
  const [coverageEnd, setCoverageEnd] = useState('');
  const [coverageMode, setCoverageMode] = useState<'auto' | 'advance' | 'arrears'>('auto');
  const [rentalTerm, setRentalTerm] = useState('Monthly');
  const [previewLang, setPreviewLang] = useState<'both' | 'en' | 'ar'>('both');
  const [category, setCategory] = useState<PropertyReceipt['category']>('Monthly Rent');
  const [paymentMethod, setPaymentMethod] = useState<PropertyReceipt['paymentMethod']>('Bank Transfer');
  const [baseRent, setBaseRent] = useState('0');
  const [utilitiesAmount, setUtilitiesAmount] = useState('0');
  const [securityDepositAmount, setSecurityDepositAmount] = useState('0');
  const [vatRate, setVatRate] = useState(String(safeTemplate.showVatModule ? safeTemplate.defaultVatPercent : 0));
  const [currency, setCurrency] = useState<PropertyReceipt['currency']>('EGP');
  const [status, setStatus] = useState<PropertyReceipt['status']>('Paid');
  const [notesEN, setNotesEN] = useState('');
  const [notesAR, setNotesAR] = useState('');
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, string>>({});
  const [linkedAccountId, setLinkedAccountId] = useState('');
  const [tenantScope, setTenantScope] = useState<TenantWorkspaceScope>('external');
  const [sourceWorkspaceId, setSourceWorkspaceId] = useState('');
  const [sourceWorkspaceName, setSourceWorkspaceName] = useState('');
  const [externalTenantRef, setExternalTenantRef] = useState('');

  const availableAccounts = useMemo(() => {
    if (typeof window === 'undefined') return [] as Array<{ id: string; label: string; type?: string }>;
    const raw = (window as any).accounts;
    if (!Array.isArray(raw)) return [] as Array<{ id: string; label: string; type?: string }>;
    return raw
      .filter((a: any) => a && a.id)
      .map((a: any) => ({
        id: String(a.id),
        label: String(a.label || a.name || a.id),
        type: String(a.type || '')
      }));
  }, [refreshTick, formOpen]);

  const inferMethodFromAccount = (accId: string): PropertyReceipt['paymentMethod'] | null => {
    const acc = availableAccounts.find(a => a.id === accId);
    if (!acc) return null;
    const t = `${acc.type || ''} ${acc.label || ''}`.toLowerCase();
    if (/instapay/.test(t)) return 'Instapay';
    if (/cash|نقد|كاش/.test(t)) return 'Cash';
    if (/card|credit|debit|بطاقة|فيزا|ماستر/.test(t)) return 'Card';
    if (/cheque|check|شيك/.test(t)) return 'Cheque';
    if (/bank|بنك|account|حساب/.test(t)) return 'Bank Transfer';
    return null;
  };

  const manualEditsRef = useRef({
    baseRent: false,
    securityDepositAmount: false,
    vatRate: false,
    accountId: false,
    coverage: false
  });
  const deriveDefaultCoverageYM = (
    unitId: string,
    contract: LeaseContractRecord | null,
    payDateStr: string
  ): string => {
    const payYM = extractCoverageYM(payDateStr) || toLocalDateKey().slice(0, 7);
    const nextPayYM = extractCoverageYM(contract?.nextPaymentDate);
    const paidMonths = new Set(
      safeReceipts
        .filter(r =>
          (!unitId || r.propertyId === unitId) &&
          r.status === 'Paid' &&
          r.category !== 'Security Deposit'
        )
        .map(r => extractCoverageYM(r.coverageStart) || extractCoverageYM(r.billingPeriod))
        .filter(Boolean)
    );
    if (nextPayYM && (!paidMonths.has(nextPayYM) || nextPayYM >= payYM)) {
      return nextPayYM;
    }
    if (paidMonths.has(payYM)) {
      let cursor = shiftYearMonth(payYM, 1) || payYM;
      for (let i = 0; i < 24 && paidMonths.has(cursor); i++) {
        cursor = shiftYearMonth(cursor, 1) || cursor;
      }
      return cursor;
    }
    return payYM;
  };
  const lastAppliedKeyRef = useRef<{ contractKey: string; paymentKind: 'rent' | 'security_deposit' | 'other' }>({
    contractKey: '',
    paymentKind: 'rent'
  });

  const getPaymentKindFromCategory = (cat: PropertyReceipt['category']): 'rent' | 'security_deposit' | 'other' => {
    if (cat === 'Security Deposit') return 'security_deposit';
    if (cat === 'Monthly Rent' || cat === 'Contract Renewal') return 'rent';
    return 'other';
  };

  const findActiveContractForUnit = (unitId: string): LeaseContractRecord | null => {
    const cleanUnitId = safeTrim(unitId);
    if (!cleanUnitId) return null;
    const matching = mergedContracts.filter(c => safeTrim(c.propertyId) === cleanUnitId);
    return (
      matching.find(c => safeTrim(c.status).toLowerCase() === 'active') ||
      matching.find(c => safeTrim(c.status).toLowerCase() !== 'terminated') ||
      matching[0] ||
      null
    );
  };

  const resolveLinkedAccountFromRecords = (
    contract: LeaseContractRecord | null,
    unit: PropertyUnit | undefined
  ): string => {
    const pick = (obj: unknown) => {
      if (!obj || typeof obj !== 'object') return '';
      const rec = obj as Record<string, unknown>;
      return safeTrim(rec.accountId ?? rec.linkedAccountId ?? rec.defaultAccountId ?? rec.paymentMethodId, '');
    };
    return pick(contract) || pick(unit) || '';
  };

  const isDepositTaxableOnRecords = (
    contract: LeaseContractRecord | null,
    unit: PropertyUnit | undefined
  ): boolean => {
    const flagged = (obj: unknown) => {
      if (!obj || typeof obj !== 'object') return false;
      const rec = obj as Record<string, unknown>;
      return Boolean(rec.taxableDeposit || rec.depositTaxable || rec.applyTaxToDeposit);
    };
    return flagged(contract) || flagged(unit);
  };

  const activeFormUnit = useMemo(
    () => safeProperties.find(p => p.id === safeTrim(propertyId)) || undefined,
    [safeProperties, propertyId]
  );

  const activeFormContract = useMemo(
    () => findActiveContractForUnit(propertyId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [propertyId, mergedContracts]
  );

  useEffect(() => {
    if (!formOpen || editingReceipt) return;
    const contractKey = activeFormContract?.id || activeFormUnit?.id || '';
    const paymentKind = getPaymentKindFromCategory(category);
    const prev = lastAppliedKeyRef.current;
    const contractChanged = contractKey !== prev.contractKey;
    const typeChanged = paymentKind !== prev.paymentKind;
    if (!contractChanged && !typeChanged) return;

    manualEditsRef.current = {
      baseRent: false,
      securityDepositAmount: false,
      vatRate: false,
      accountId: contractChanged ? false : manualEditsRef.current.accountId,
      coverage: contractChanged ? false : manualEditsRef.current.coverage
    };

    const rentDefault = safeNumber(
      activeFormContract?.unitSnapshot?.monthlyRent ?? activeFormUnit?.monthlyRent,
      0
    );
    const depositDefault = safeNumber(
      activeFormContract?.unitSnapshot?.securityDeposit ??
        activeFormUnit?.defaultSecurityDeposit ??
        activeFormUnit?.monthlyRent,
      0
    );
    const depositTaxable = isDepositTaxableOnRecords(activeFormContract, activeFormUnit);
    const defaultTaxRate =
      paymentKind === 'security_deposit' && !depositTaxable
        ? 0
        : activeFormContract?.taxRate !== undefined
        ? safeNumber(activeFormContract.taxRate, 0)
        : safeTemplate.showVatModule
        ? safeNumber(safeTemplate.defaultVatPercent, 0)
        : 0;

    if (paymentKind === 'security_deposit') {
      setBaseRent('0');
      setSecurityDepositAmount(String(depositDefault));
    } else if (paymentKind === 'rent') {
      setBaseRent(String(rentDefault));
      setSecurityDepositAmount('0');
    }
    setVatRate(String(defaultTaxRate));
    if (contractChanged) {
      setCurrency(activeFormContract?.unitSnapshot?.currency || activeFormUnit?.currency || 'EGP');
      const nextLinkedAcc = resolveLinkedAccountFromRecords(activeFormContract, activeFormUnit);
      if (nextLinkedAcc) setLinkedAccountId(nextLinkedAcc);
      else setLinkedAccountId('');
    }
    lastAppliedKeyRef.current = { contractKey, paymentKind };
  }, [formOpen, editingReceipt, activeFormContract, activeFormUnit, category, safeTemplate.showVatModule, safeTemplate.defaultVatPercent]);

  useEffect(() => {
    if (safeReceipts.length > 0 && !safeReceipts.some(r => r.id === selectedId)) {
      setSelectedId(safeReceipts[0].id);
    }
  }, [safeReceipts, selectedId]);

  useEffect(() => {
    if (triggerCreateNonce && triggerCreateNonce > 0 && canCreate) {
      openCreateModal(preselectedProperty || undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [triggerCreateNonce]);

  useEffect(() => {
    if (!filterContext || !filterContext.nonce) return;
    if (filterContext.receiptId) {
      const exact = safeReceipts.find(r => r.id === filterContext.receiptId);
      if (exact) {
        setSelectedId(exact.id);
        setSearch('');
        return;
      }
    }
    const query = safeTrim(filterContext.searchQuery || filterContext.tenantName);
    if (query) {
      setSearch(query);
      const match = safeReceipts.find(
        r =>
          (filterContext.propertyId && r.propertyId === filterContext.propertyId) ||
          safeText(r.tenantName).toLowerCase().includes(query.toLowerCase())
      );
      if (match) setSelectedId(match.id);
    } else if (filterContext.propertyId) {
      const match = safeReceipts.find(r => r.propertyId === filterContext.propertyId);
      if (match) setSelectedId(match.id);
    }
  }, [filterContext, safeReceipts]);

  const selectedReceipt = useMemo(
    () => safeReceipts.find(r => r.id === selectedId) || safeReceipts[0] || null,
    [safeReceipts, selectedId]
  );

  const filteredReceipts = useMemo(() => {
    const q = safeTrim(search).toLowerCase();
    return safeReceipts.filter(r => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      const rScope: TenantWorkspaceScope =
        r.tenantScope === 'same_workspace' || r.tenantScope === 'another_workspace' || r.tenantScope === 'external'
          ? r.tenantScope
          : (r.sourceWorkspaceId ? 'another_workspace' : 'external');
      if (scopeFilter !== 'ALL' && rScope !== scopeFilter) return false;
      if (!q) return true;
      return `${safeText(r.receiptNumber)} ${safeText(r.tenantName)} ${safeText(r.propertyNameEN)} ${safeText(r.unitCode)} ${safeText(r.billingPeriod)} ${safeText(r.accountName)} ${safeText(r.paymentMethod)} ${safeText(r.sourceWorkspaceName)} ${safeText(r.sourceWorkspaceId)} ${safeText(r.externalTenantRef)} ${rScope}`
        .toLowerCase()
        .includes(q);
    });
  }, [safeReceipts, search, statusFilter, scopeFilter]);

  const handleSyncMissingReceipts = () => {
    if (typeof window === 'undefined') return;
    setSyncingLedger(true);
    try {
      const fn = (window as any).reconcileMissingRentalReceiptTransactions;
      if (typeof fn === 'function') {
        const res = fn({ receipts: safeReceipts, forceRender: true });
        const inserted = Number(res?.inserted || 0);
        const updated = Number(res?.updated || 0);
        if (inserted > 0 || updated > 0) {
          onNotify('success', `Synced ${inserted} missing and updated ${updated} linked receipt transaction(s).`);
        } else {
          onNotify('success', 'All saved rental receipts are already synced in Transactions & Ledger.');
        }
      } else {
        onNotify('error', 'Ledger reconciliation helper is not ready yet. Reload and try again.');
      }
    } finally {
      setSyncingLedger(false);
    }
  };

  const resolveLinkedCoTenants = (unitId: string) => {
    const cleanUnitId = safeTrim(unitId);
    const unit = safeProperties.find(p => p.id === cleanUnitId);
    const matchingContracts = mergedContracts.filter(
      c => safeTrim(c.propertyId) === cleanUnitId && cleanUnitId !== ''
    );
    const activeContract =
      matchingContracts.find(c => safeTrim(c.status).toLowerCase() === 'active') || matchingContracts[0];

    const list: ReceiptCoTenantRef[] = [];
    const seenKeys = new Set<string>();
    const tenantIdsOut: string[] = [];

    const pushRef = (ref: ReceiptCoTenantRef) => {
      const cleanName = safeTrim(ref.fullName);
      const cleanNid = safeTrim(ref.nationalId);
      if (!cleanName && !cleanNid) return;
      const tid = safeTrim(ref.id);
      const dedupeKey = tid || `${cleanName.toLowerCase()}::${cleanNid}`;
      if (seenKeys.has(dedupeKey)) return;
      seenKeys.add(dedupeKey);
      if (tid && !tenantIdsOut.includes(tid)) tenantIdsOut.push(tid);
      list.push({
        ...(tid ? { id: tid } : {}),
        fullName: cleanName || cleanNid,
        nationalId: cleanNid,
        phone: safeTrim(ref.phone),
        email: safeTrim(ref.email)
      });
    };

    if (activeContract) {
      const contractTenantIds =
        Array.isArray(activeContract.tenantIds) && activeContract.tenantIds.length > 0
          ? activeContract.tenantIds
          : activeContract.tenantId
          ? [activeContract.tenantId]
          : [];
      const snapshots =
        Array.isArray(activeContract.tenantSnapshots) && activeContract.tenantSnapshots.length > 0
          ? activeContract.tenantSnapshots
          : activeContract.tenantSnapshot?.nameAR || activeContract.tenantSnapshot?.nationalId
          ? [activeContract.tenantSnapshot]
          : [];

      snapshots.forEach((snap, idx) => {
        const refId = safeTrim(snap.id || contractTenantIds[idx]);
        const fromReg = refId ? mergedTenants.find(t => t.id === refId) : undefined;
        pushRef({
          id: refId || fromReg?.id,
          fullName: snap.nameAR || fromReg?.fullName || '',
          nationalId: snap.nationalId || fromReg?.nationalId || '',
          phone: snap.phone || fromReg?.phone || '',
          email: snap.email || fromReg?.email || ''
        });
      });

      contractTenantIds.forEach(cid => {
        const fromReg = mergedTenants.find(t => t.id === cid);
        if (fromReg) {
          pushRef({
            id: fromReg.id,
            fullName: fromReg.fullName,
            nationalId: fromReg.nationalId,
            phone: fromReg.phone,
            email: fromReg.email
          });
        }
      });
    }

    if (unit) {
      const unitTenantIds =
        Array.isArray(unit.tenantIds) && unit.tenantIds.length > 0
          ? unit.tenantIds
          : unit.tenantId
          ? [unit.tenantId]
          : [];
      unitTenantIds.forEach(uid => {
        const fromReg = mergedTenants.find(t => t.id === uid);
        if (fromReg) {
          pushRef({
            id: fromReg.id,
            fullName: fromReg.fullName,
            nationalId: fromReg.nationalId,
            phone: fromReg.phone,
            email: fromReg.email
          });
        }
      });
      if (list.length === 0 && (unit.tenantName || unit.tenantNationalId)) {
        pushRef({
          id: unit.tenantId,
          fullName: unit.tenantName,
          nationalId: unit.tenantNationalId,
          phone: unit.tenantPhone,
          email: unit.tenantEmail
        });
      }
    }

    return {
      coTenants: list,
      tenantIds: tenantIdsOut,
      displayName:
        list.length > 1
          ? list.map(c => c.fullName).filter(Boolean).join(' & ')
          : list[0]?.fullName || unit?.tenantName || '',
      primaryPhone: list[0]?.phone || unit?.tenantPhone || '',
      primaryEmail: list[0]?.email || unit?.tenantEmail || ''
    };
  };

  const applyPropertySelection = (unitId: string) => {
    setPropertyId(unitId);
    const match = safeProperties.find(p => p.id === unitId);
    const activeCtr = findActiveContractForUnit(unitId);
    const linked = resolveLinkedCoTenants(unitId);
    setCoTenants(linked.coTenants);
    setLinkedTenantIds(linked.tenantIds);
    if (!editingReceipt && (match || activeCtr)) {
      const paymentKind = getPaymentKindFromCategory(category);
      const rentVal = safeNumber(activeCtr?.unitSnapshot?.monthlyRent ?? match?.monthlyRent, 0);
      const depositVal = safeNumber(
        activeCtr?.unitSnapshot?.securityDeposit ?? match?.defaultSecurityDeposit ?? match?.monthlyRent,
        0
      );
      const depositTaxable = isDepositTaxableOnRecords(activeCtr, match);
      const taxVal =
        paymentKind === 'security_deposit' && !depositTaxable
          ? 0
          : activeCtr?.taxRate !== undefined
          ? safeNumber(activeCtr.taxRate, 0)
          : safeTemplate.showVatModule
          ? safeNumber(safeTemplate.defaultVatPercent, 0)
          : 0;

      manualEditsRef.current = {
        baseRent: false,
        securityDepositAmount: false,
        vatRate: false,
        accountId: false,
        coverage: false
      };
      const defaultCovYM = deriveDefaultCoverageYM(unitId, activeCtr, paymentDate);
      setBillingPeriod(defaultCovYM);
      setCoverageEnd('');
      setCoverageMode(activeCtr?.billingMode || 'auto');
      setRentalTerm(normalizeRentalTermValue(activeCtr?.frequency || 'Monthly'));
      setTenantName(linked.displayName || match?.tenantName || '');
      setTenantPhone(linked.primaryPhone || match?.tenantPhone || '');
      setTenantEmail(linked.primaryEmail || match?.tenantEmail || '');
      if (paymentKind === 'security_deposit') {
        setBaseRent('0');
        setSecurityDepositAmount(String(depositVal));
      } else {
        setBaseRent(String(rentVal));
        setSecurityDepositAmount('0');
      }
      setVatRate(String(taxVal));
      setCurrency(activeCtr?.unitSnapshot?.currency || match?.currency || 'EGP');
      setLinkedAccountId(resolveLinkedAccountFromRecords(activeCtr, match));
      lastAppliedKeyRef.current = {
        contractKey: activeCtr?.id || match?.id || '',
        paymentKind
      };
    }
  };

  const openCreateModal = (initialProperty?: PropertyUnit) => {
    const defaultUnit = initialProperty ? normalizePropertyUnit(initialProperty) : safeProperties[0];
    const activeCtr = defaultUnit ? findActiveContractForUnit(defaultUnit.id) : null;
    const linked = defaultUnit ? resolveLinkedCoTenants(defaultUnit.id) : { coTenants: [], tenantIds: [], displayName: '', primaryPhone: '', primaryEmail: '' };
    const defaultRent = safeNumber(activeCtr?.unitSnapshot?.monthlyRent ?? defaultUnit?.monthlyRent, 0);
    const defaultTaxRate =
      activeCtr?.taxRate !== undefined
        ? safeNumber(activeCtr.taxRate, 0)
        : safeTemplate.showVatModule
        ? safeNumber(safeTemplate.defaultVatPercent, 0)
        : 0;

    manualEditsRef.current = {
      baseRent: false,
      securityDepositAmount: false,
      vatRate: false,
      accountId: false,
      coverage: false
    };
    lastAppliedKeyRef.current = {
      contractKey: activeCtr?.id || defaultUnit?.id || '',
      paymentKind: 'rent'
    };

    const todayStr = toLocalDateKey();
    const defaultCovYM = deriveDefaultCoverageYM(defaultUnit?.id || '', activeCtr, todayStr);
    setEditingReceipt(null);
    setSmartPrompt('');
    setPropertyId(defaultUnit?.id || '');
    setCoTenants(linked.coTenants);
    setLinkedTenantIds(linked.tenantIds);
    setTenantName(linked.displayName || defaultUnit?.tenantName || '');
    setTenantPhone(linked.primaryPhone || defaultUnit?.tenantPhone || '');
    setTenantEmail(linked.primaryEmail || defaultUnit?.tenantEmail || '');
    setPaymentDate(todayStr);
    setBillingPeriod(defaultCovYM);
    setCoverageEnd('');
    setCoverageMode(activeCtr?.billingMode || 'auto');
    setRentalTerm(normalizeRentalTermValue(activeCtr?.frequency || 'Monthly'));
    setCategory('Monthly Rent');
    setPaymentMethod('Bank Transfer');
    setBaseRent(String(defaultRent));
    setUtilitiesAmount('0');
    setSecurityDepositAmount('0');
    setVatRate(String(defaultTaxRate));
    setCurrency(activeCtr?.unitSnapshot?.currency || defaultUnit?.currency || 'EGP');
    const resolvedAccId = resolveLinkedAccountFromRecords(activeCtr, defaultUnit);
    setLinkedAccountId(resolvedAccId);
    setTenantScope('external');
    setSourceWorkspaceId('');
    setSourceWorkspaceName('');
    setExternalTenantRef('');
    setStatus('Paid');
    setNotesEN('');
    setNotesAR('');
    setCustomFieldValues({});
    setFormOpen(true);
  };

  const openEditModal = (receipt: PropertyReceipt) => {
    const safeItem = normalizePropertyReceipt(receipt);
    const linked = resolveLinkedCoTenants(safeItem.propertyId);
    const activeCtr = findActiveContractForUnit(safeItem.propertyId);
    const savedRec = safeItem as PropertyReceipt & Record<string, unknown>;
    manualEditsRef.current = {
      baseRent: true,
      securityDepositAmount: true,
      vatRate: true,
      accountId: true,
      coverage: true
    };
    lastAppliedKeyRef.current = {
      contractKey: activeCtr?.id || safeItem.propertyId || '',
      paymentKind: getPaymentKindFromCategory(safeItem.category)
    };
    setEditingReceipt(safeItem);
    setSmartPrompt('');
    setPropertyId(safeItem.propertyId);
    setCoTenants(safeItem.coTenants && safeItem.coTenants.length > 0 ? safeItem.coTenants : linked.coTenants);
    setLinkedTenantIds(safeItem.tenantIds && safeItem.tenantIds.length > 0 ? safeItem.tenantIds : linked.tenantIds);
    setTenantName(safeItem.tenantName);
    setTenantPhone(safeItem.tenantPhone);
    setTenantEmail(safeItem.tenantEmail);
    setPaymentDate(safeItem.paymentDate);
    setBillingPeriod(extractCoverageYM(safeItem.coverageStart) || safeItem.billingPeriod);
    setCoverageEnd(extractCoverageYM(safeItem.coverageEnd) || '');
    setCoverageMode(safeItem.coverageMode || 'auto');
    setRentalTerm(normalizeRentalTermValue(safeItem.rentalTerm || activeCtr?.frequency || 'Monthly'));
    setCategory(safeItem.category);
    setPaymentMethod(safeItem.paymentMethod);
    setBaseRent(String(safeNumber(safeItem.baseRent, 0)));
    setUtilitiesAmount(String(safeNumber(safeItem.utilitiesAmount, 0)));
    setSecurityDepositAmount(String(safeNumber(safeItem.securityDepositAmount, 0)));
    setVatRate(String(safeNumber(safeItem.vatRate, 0)));
    setCurrency(safeItem.currency);
    setLinkedAccountId(safeTrim(savedRec.accountId ?? savedRec.paymentMethodId, ''));
    const existingScope = safeTrim(savedRec.tenantScope, '').toLowerCase();
    setTenantScope(
      existingScope === 'same_workspace' || existingScope === 'another_workspace' || existingScope === 'external'
        ? (existingScope as TenantWorkspaceScope)
        : (safeTrim(savedRec.sourceWorkspaceId) ? 'another_workspace' : 'external')
    );
    setSourceWorkspaceId(safeTrim(savedRec.sourceWorkspaceId, ''));
    setSourceWorkspaceName(safeTrim(savedRec.sourceWorkspaceName, ''));
    setExternalTenantRef(safeTrim(savedRec.externalTenantRef, ''));
    setStatus(safeItem.status);
    setNotesEN(safeItem.notesEN);
    setNotesAR(safeItem.notesAR);
    setCustomFieldValues({ ...(safeItem.customFieldValues || {}) });
    setFormOpen(true);
  };

  const livePreviewTotals = useMemo(() => {
    const b = safeNumber(baseRent, 0);
    const u = safeTemplate.showUtilitiesModule ? safeNumber(utilitiesAmount, 0) : 0;
    const s = safeTemplate.showSecurityDepositModule ? safeNumber(securityDepositAmount, 0) : 0;
    const isDeposit = category === 'Security Deposit';
    const depositTaxable = isDeposit && isDepositTaxableOnRecords(activeFormContract, activeFormUnit);
    const hasContractTaxCfg = Boolean(activeFormContract && activeFormContract.taxRate !== undefined);
    const canApplyTax = safeTemplate.showVatModule || hasContractTaxCfg;
    const vr = !canApplyTax
      ? 0
      : isDeposit && !depositTaxable && !manualEditsRef.current.vatRate
      ? 0
      : safeNumber(vatRate, 0);
    const taxableBase = isDeposit && depositTaxable ? s : isDeposit ? 0 : b + u;
    const vat = Math.round(taxableBase * (vr / 100) * 100) / 100;
    const taxPaidBy: 'landlord' | 'tenant' = activeFormContract?.taxPaidBy === 'tenant' ? 'tenant' : 'landlord';
    const role = activeFormContract?.contractRole || 'landlord';
    const taxAbsorbedByLandlord = Boolean(activeFormContract?.taxPaidBy === 'landlord');
    const landlordTax = taxPaidBy === 'landlord' ? vat : 0;
    const tenantTax = taxPaidBy === 'tenant' ? vat : 0;
    const total = taxAbsorbedByLandlord
      ? Math.round((b + u + s) * 100) / 100
      : Math.round((b + u + s + vat) * 100) / 100;
    const netLandlord = Math.max(0, Math.round((b + u - landlordTax) * 100) / 100);
    return {
      vat,
      total,
      taxRate: vr,
      taxPaidBy,
      role,
      landlordTax,
      tenantTax,
      netLandlord
    };
  }, [baseRent, utilitiesAmount, securityDepositAmount, vatRate, safeTemplate, category, activeFormContract, activeFormUnit]);

  const handleGeminiSmartParse = async () => {
    if (!smartPrompt.trim()) return;
    setAiWorking(true);
    try {
      const res = await propertyApi.geminiAssist<{
        propertyId?: string;
        tenantName?: string;
        baseRent?: number;
        utilitiesAmount?: number;
        securityDepositAmount?: number;
        vatRate?: number;
        paymentMethod?: PropertyReceipt['paymentMethod'];
        category?: PropertyReceipt['category'];
        billingPeriod?: string;
        currency?: PropertyReceipt['currency'];
        notesEN?: string;
        notesAR?: string;
      }>(token, 'parse_entry', smartPrompt.trim());

      const ext = res.extracted;
      if (ext) {
        if (ext.propertyId && safeProperties.some(p => p.id === ext.propertyId)) {
          const matched = safeProperties.find(p => p.id === ext.propertyId)!;
          setPropertyId(matched.id);
          setTenantPhone(matched.tenantPhone || tenantPhone);
          setTenantEmail(matched.tenantEmail || tenantEmail);
        }
        if (ext.tenantName) setTenantName(ext.tenantName);
        if (ext.baseRent !== undefined) setBaseRent(String(ext.baseRent));
        if (ext.utilitiesAmount !== undefined) setUtilitiesAmount(String(ext.utilitiesAmount));
        if (ext.securityDepositAmount !== undefined) setSecurityDepositAmount(String(ext.securityDepositAmount));
        if (ext.vatRate !== undefined) setVatRate(String(ext.vatRate));
        if (ext.paymentMethod && ['Bank Transfer', 'Instapay', 'Cash', 'Cheque', 'Card'].includes(ext.paymentMethod)) {
          setPaymentMethod(ext.paymentMethod);
        }
        if (
          ext.category &&
          ['Monthly Rent', 'Security Deposit', 'Utilities Settlement', 'Maintenance Fee', 'Contract Renewal'].includes(ext.category)
        ) {
          setCategory(ext.category);
        }
        if (ext.billingPeriod) setBillingPeriod(ext.billingPeriod);
        if (ext.currency && ['EGP', 'USD', 'SAR', 'EUR'].includes(ext.currency)) setCurrency(ext.currency);
        if (ext.notesEN) setNotesEN(ext.notesEN);
        if (ext.notesAR) setNotesAR(ext.notesAR);
        onNotify('success', 'Extracted receipt fields from natural language.');
      }
    } catch (err: any) {
      onNotify('error', err?.message || 'AI extraction failed.');
    } finally {
      setAiWorking(false);
    }
  };

  const handleGeminiDraftNotes = async () => {
    setAiWorking(true);
    try {
      const unit = safeProperties.find(p => p.id === propertyId);
      const summary = `Tenant: ${tenantName || 'Tenant'}, Property: ${unit?.nameEN || 'Unit'}, Period: ${billingPeriod}, Category: ${category}, Base Rent: ${baseRent} ${currency}, Utilities: ${utilitiesAmount}, Deposit: ${securityDepositAmount}`;
      const res = await propertyApi.geminiAssist<{ notesEN?: string; notesAR?: string }>(
        token,
        'bilingual_notes',
        summary
      );
      if (res.draft) {
        if (res.draft.notesEN) setNotesEN(res.draft.notesEN);
        if (res.draft.notesAR) setNotesAR(res.draft.notesAR);
        onNotify('success', 'Drafted formal English & Arabic clauses.');
      }
    } catch (err: any) {
      onNotify('error', err?.message || 'Unable to draft bilingual clauses.');
    } finally {
      setAiWorking(false);
    }
  };

  const handleSaveReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || (editingReceipt ? !canEdit : !canCreate)) {
      onNotify('error', 'Read-only viewer role cannot modify receipts directly. Submit a change request instead.');
      return;
    }
    setSaving(true);
    try {
      const matchedUnit = safeProperties.find(p => p.id === propertyId);
      const matchedContract = findActiveContractForUnit(propertyId);
      const baseRentVal = safeNumber(baseRent, 0);
      const utilitiesVal = safeTemplate.showUtilitiesModule ? safeNumber(utilitiesAmount, 0) : 0;
      const depositVal = safeTemplate.showSecurityDepositModule ? safeNumber(securityDepositAmount, 0) : 0;
      const isDeposit = category === 'Security Deposit';
      const depositTaxable = isDeposit && isDepositTaxableOnRecords(matchedContract, matchedUnit);
      const hasContractTaxCfg = Boolean(matchedContract && matchedContract.taxRate !== undefined);
      const vatRateVal =
        !safeTemplate.showVatModule && !hasContractTaxCfg
          ? 0
          : isDeposit && !depositTaxable && !manualEditsRef.current.vatRate
          ? 0
          : safeNumber(vatRate, 0);
      const taxableBaseVal = isDeposit && depositTaxable ? depositVal : isDeposit ? 0 : baseRentVal + utilitiesVal;
      const vatAmountVal = Math.round(taxableBaseVal * (vatRateVal / 100) * 100) / 100;
      const taxAbsorbedByLandlord = Boolean(matchedContract?.taxPaidBy === 'landlord');
      const totalAmountVal = taxAbsorbedByLandlord
        ? Math.round((baseRentVal + utilitiesVal + depositVal) * 100) / 100
        : Math.round((baseRentVal + utilitiesVal + depositVal + vatAmountVal) * 100) / 100;
      const userScope = { id: user?.id, email: user?.email, isDemo: Boolean(user?.isDemo) };

      const resolvedCovStart = extractCoverageYM(billingPeriod) || extractCoverageYM(paymentDate);
      const resolvedCovEnd = extractCoverageYM(coverageEnd);
      const effectiveCovEnd = resolvedCovEnd && resolvedCovStart && resolvedCovEnd >= resolvedCovStart ? resolvedCovEnd : '';
      const resolvedCovMode = inferCoverageMode(
        paymentDate,
        resolvedCovStart || billingPeriod,
        coverageMode === 'auto' ? undefined : coverageMode,
        matchedContract?.billingMode
      );
      const resolvedTerm = normalizeRentalTermValue(rentalTerm || matchedContract?.frequency || 'Monthly');
      const payload: Partial<PropertyReceipt> = {
        propertyId,
        ...(matchedUnit
          ? {
              propertyNameEN: matchedUnit.nameEN,
              propertyNameAR: matchedUnit.nameAR,
              unitCode: matchedUnit.code
            }
          : {}),
        tenantIds: linkedTenantIds,
        coTenants,
        tenantName,
        tenantPhone,
        tenantEmail,
        paymentDate,
        billingPeriod: resolvedCovStart || billingPeriod,
        ...(resolvedCovStart ? { coverageStart: resolvedCovStart } : {}),
        ...(effectiveCovEnd ? { coverageEnd: effectiveCovEnd } : {}),
        coverageMode: resolvedCovMode,
        rentalTerm: resolvedTerm,
        category,
        paymentMethod,
        baseRent: baseRentVal,
        utilitiesAmount: utilitiesVal,
        securityDepositAmount: depositVal,
        vatRate: vatRateVal,
        vatAmount: vatAmountVal,
        totalAmount: totalAmountVal,
        currency,
        status,
        notesEN,
        notesAR,
        customFieldValues,
        ...(linkedAccountId
          ? {
              accountId: linkedAccountId,
              paymentMethodId: linkedAccountId,
              accountName: availableAccounts.find(a => a.id === linkedAccountId)?.label || editingReceipt?.accountName || ''
            }
          : {}),
        tenantScope,
        ...(tenantScope === 'another_workspace'
          ? {
              sourceWorkspaceId: safeTrim(sourceWorkspaceId),
              sourceWorkspaceName: safeTrim(sourceWorkspaceName)
            }
          : {}),
        ...(tenantScope === 'external' && safeTrim(externalTenantRef)
          ? { externalTenantRef: safeTrim(externalTenantRef) }
          : {}),
        ...(matchedContract?.id ? { contractId: matchedContract.id } : (editingReceipt?.contractId ? { contractId: editingReceipt.contractId } : {})),
        taxPaidBy: matchedContract?.taxPaidBy || editingReceipt?.taxPaidBy || 'landlord',
        ...(editingReceipt?.sourceReceiptId ? { sourceReceiptId: editingReceipt.sourceReceiptId } : {}),
        createdBy: editingReceipt?.createdBy || user?.name || user?.email || 'Workspace User'
      } as Partial<PropertyReceipt>;

      if (editingReceipt) {
        const res = await propertyApi.updateReceipt(token, editingReceipt.id, payload, userScope);
        onReceiptUpdated(res.receipt);
        setSelectedId(res.receipt.id);
        onNotify('success', `Updated receipt ${res.receipt.receiptNumber}.`);
      } else {
        const res = await propertyApi.createReceipt(token, payload, userScope);
        onReceiptCreated(res.receipt);
        setSelectedId(res.receipt.id);
        onNotify('success', `Issued official receipt ${res.receipt.receiptNumber}.`);
      }
      setFormOpen(false);
    } catch (err: any) {
      onNotify('error', err?.message || 'Failed to save receipt.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteTarget) return;
    if (!canWrite || !canEdit) {
      onNotify('error', 'Read-only viewer role cannot delete receipts directly. Submit a change request instead.');
      return;
    }
    try {
      const userScope = { id: user?.id, email: user?.email, isDemo: Boolean(user?.isDemo) };
      await propertyApi.deleteReceipt(token, confirmDeleteTarget.id, userScope);
      onReceiptDeleted(confirmDeleteTarget.id);
      onNotify('success', `Deleted receipt ${confirmDeleteTarget.receiptNumber} and logged audit entry.`);
      setConfirmDeleteTarget(null);
    } catch (err: any) {
      onNotify('error', err?.message || 'Failed to delete receipt.');
    }
  };

  const handlePrintOrPdf = async (receipt: PropertyReceipt, channel: 'Print' | 'PDF') => {
    if (!canDispatch) {
      onNotify('error', 'Missing "receipt:dispatch" privilege.');
      return;
    }

    const RECEIPT_SHEET_IDS = ['printable-receipt-sheet', 'printable-rental-receipt-card'] as const;
    const COVERAGE_ROW_IDS = ['receipt-row-coverage', 'rrc-row-coverage'] as const;

    const findReceiptCaptureTarget = () => {
      for (const id of RECEIPT_SHEET_IDS) {
        const el = document.getElementById(id);
        if (el) {
          const printTarget = id === 'printable-rental-receipt-card' ? 'rental-receipt' : 'receipt';
          return { el, id, printTarget } as const;
        }
      }
      return null;
    };

    const findCoverageRow = (root: HTMLElement | null) => {
      for (const id of COVERAGE_ROW_IDS) {
        const el = (root?.querySelector(`#${id}`) as HTMLElement | null) || document.getElementById(id);
        if (el) return { el, id } as const;
      }
      return null;
    };

    const waitForCaptureFrames = async () => {
      try {
        if (document.fonts && document.fonts.ready) {
          await document.fonts.ready;
        }
      } catch {
        // Ignore font readiness rejections and continue to rAF frames.
      }
      await new Promise<void>(resolve => {
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
      });
    };

    const isCaptureNodeUsable = (el: HTMLElement | null) => {
      if (!el || !el.isConnected) return false;
      const style = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const hidden =
        el.classList.contains('hidden') ||
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number(style.opacity) === 0;
      return !hidden && rect.width > 0 && rect.height > 0;
    };

    const waitForReceiptTarget = async (timeoutMs = 1200) => {
      const deadline = performance.now() + timeoutMs;
      while (true) {
        const candidate = findReceiptCaptureTarget();
        if (candidate && isCaptureNodeUsable(candidate.el)) {
          return candidate;
        }
        if (performance.now() >= deadline) {
          return candidate;
        }
        await new Promise<void>(resolve => {
          window.requestAnimationFrame(() => resolve());
        });
      }
    };

    const validateCaptureNode = (el: HTMLElement | null, label: string) => {
      if (!el) {
        console.error(`[Receipt PDF Capture] Aborted: missing element #${label}`);
        return { ok: false, reason: 'missing' as const };
      }
      if (!el.isConnected) {
        console.error(`[Receipt PDF Capture] Aborted: detached element #${label}`);
        return { ok: false, reason: 'detached' as const };
      }
      const style = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const hidden =
        el.classList.contains('hidden') ||
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number(style.opacity) === 0;
      const zeroSize = rect.width <= 0 || rect.height <= 0;
      if (hidden || zeroSize) {
        console.error(`[Receipt PDF Capture] Aborted: #${label} is ${hidden ? 'hidden' : '0x0'}`, {
          width: rect.width,
          height: rect.height,
          display: style.display,
          visibility: style.visibility,
          opacity: style.opacity
        });
        return { ok: false, reason: hidden ? ('hidden' as const) : ('zero-size' as const) };
      }
      return { ok: true as const };
    };

    const sanitizeImagesForCapture = async (root: HTMLElement) => {
      const hiddenImgs: Array<{ el: HTMLImageElement; prevVisibility: string }> = [];
      const imgs = Array.from(root.querySelectorAll('img'));
      await Promise.all(
        imgs.map(async img => {
          if (!img.complete) {
            await new Promise<void>(resolve => {
              const done = () => {
                img.removeEventListener('load', done);
                img.removeEventListener('error', done);
                resolve();
              };
              img.addEventListener('load', done);
              img.addEventListener('error', done);
              window.setTimeout(done, 2000);
            });
          }
          if (!img.complete || img.naturalWidth === 0) {
            console.warn('[Receipt PDF Capture] Hiding unloaded image during capture:', img.getAttribute('src') || '(no src)');
            hiddenImgs.push({ el: img, prevVisibility: img.style.visibility });
            img.style.visibility = 'hidden';
            return;
          }
          try {
            const probe = document.createElement('canvas');
            probe.width = 1;
            probe.height = 1;
            const ctx = probe.getContext('2d');
            if (ctx) {
              ctx.drawImage(img, 0, 0, 1, 1);
              probe.toDataURL('image/png');
            }
          } catch (imgErr: any) {
            console.warn('[Receipt PDF Capture] Tainted cross-origin image skipped safely:', img.getAttribute('src') || '(no src)', imgErr?.name);
            hiddenImgs.push({ el: img, prevVisibility: img.style.visibility });
            img.style.visibility = 'hidden';
          }
        })
      );
      return () => {
        hiddenImgs.forEach(({ el, prevVisibility }) => {
          el.style.visibility = prevVisibility;
        });
      };
    };

    // Ensure the requested receipt preview is selected/mounted before checking.
    if (selectedId !== receipt.id) {
      setSelectedId(receipt.id);
    }
    const modalBackdrop = document.getElementById('rental-receipt-modal-backdrop');
    const fallbackCard = document.getElementById('printable-rental-receipt-card');
    let openedFallbackBackdrop = false;
    const prevBackdropHidden = Boolean(modalBackdrop?.classList.contains('hidden'));
    const prevBackdropDisplay = modalBackdrop?.style.display ?? '';
    const restoreFallbackBackdrop = () => {
      if (!openedFallbackBackdrop || !modalBackdrop) return;
      openedFallbackBackdrop = false;
      if (prevBackdropHidden) modalBackdrop.classList.add('hidden');
      modalBackdrop.style.display = prevBackdropDisplay;
    };
    if (
      !document.getElementById('printable-receipt-sheet') &&
      modalBackdrop &&
      fallbackCard &&
      modalBackdrop.classList.contains('hidden')
    ) {
      modalBackdrop.classList.remove('hidden');
      modalBackdrop.style.display = 'flex';
      openedFallbackBackdrop = true;
    }

    const preTarget = await waitForReceiptTarget(1200);
    if (!preTarget || !validateCaptureNode(preTarget.el, preTarget.id).ok) {
      restoreFallbackBackdrop();
      onNotify('error', `Unable to export ${channel}: receipt preview element is missing, hidden, or 0x0.`);
      return;
    }

    let cleanupPrint: (() => void) | null = null;
    try {
      const userScope = { id: user?.id, email: user?.email, isDemo: Boolean(user?.isDemo) };
      const res = await propertyApi.dispatchReceipt(token, receipt.id, channel, receipt.tenantName, userScope);
      onReceiptUpdated(res.receipt);

      const target = await waitForReceiptTarget(1200);
      if (!target) {
        restoreFallbackBackdrop();
        console.error('[Receipt PDF Capture] Aborted: #printable-receipt-sheet / #printable-rental-receipt-card unmounted before capture.');
        onNotify('error', `Unable to export ${channel}: receipt element is not mounted.`);
        return;
      }

      const sheet = target.el;
      const sheetId = target.id;
      const covMatch = findCoverageRow(sheet);
      const covRow = covMatch?.el || null;
      const covRowId = covMatch?.id || 'receipt-row-coverage';
      const isArOnly = previewLang === 'ar';
      const dir = isArOnly ? 'rtl' : 'ltr';
      const langCode = isArOnly ? 'ar' : 'en';

      const prevSheetStyles = {
        backgroundColor: sheet.style.backgroundColor,
        color: sheet.style.color,
        visibility: sheet.style.visibility,
        opacity: sheet.style.opacity,
        dir: sheet.getAttribute('dir'),
        lang: sheet.getAttribute('lang')
      };
      const prevCovStyles = covRow
        ? {
            display: covRow.style.display,
            visibility: covRow.style.visibility,
            backgroundColor: covRow.style.backgroundColor,
            color: covRow.style.color,
            dir: covRow.getAttribute('dir'),
            lang: covRow.getAttribute('lang')
          }
        : null;

      sheet.setAttribute('dir', dir);
      sheet.setAttribute('lang', langCode);
      sheet.style.backgroundColor = '#ffffff';
      sheet.style.color = '#0f172a';
      sheet.style.visibility = 'visible';
      sheet.style.opacity = '1';

      if (covRow) {
        covRow.classList.remove('hidden');
        covRow.setAttribute('dir', dir);
        covRow.setAttribute('lang', langCode);
        covRow.style.display = 'table-row';
        covRow.style.visibility = 'visible';
        covRow.style.backgroundColor = '#f8fafc';
        covRow.style.color = '#0f172a';
      }

      document.body.dataset.printTarget = target.printTarget;
      document.body.dataset.printLang = langCode;

      let cleaned = false;
      let restoreImages = () => {};
      let fallbackTimer: number | null = null;
      cleanupPrint = () => {
        if (cleaned) return;
        cleaned = true;
        if (fallbackTimer !== null) {
          window.clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        restoreImages();
        delete document.body.dataset.printTarget;
        delete document.body.dataset.printLang;
        sheet.style.backgroundColor = prevSheetStyles.backgroundColor;
        sheet.style.color = prevSheetStyles.color;
        sheet.style.visibility = prevSheetStyles.visibility;
        sheet.style.opacity = prevSheetStyles.opacity;
        if (prevSheetStyles.dir !== null) sheet.setAttribute('dir', prevSheetStyles.dir);
        else sheet.removeAttribute('dir');
        if (prevSheetStyles.lang !== null) sheet.setAttribute('lang', prevSheetStyles.lang);
        else sheet.removeAttribute('lang');
        if (covRow && prevCovStyles) {
          covRow.style.display = prevCovStyles.display;
          covRow.style.visibility = prevCovStyles.visibility;
          covRow.style.backgroundColor = prevCovStyles.backgroundColor;
          covRow.style.color = prevCovStyles.color;
          if (prevCovStyles.dir !== null) covRow.setAttribute('dir', prevCovStyles.dir);
          else covRow.removeAttribute('dir');
          if (prevCovStyles.lang !== null) covRow.setAttribute('lang', prevCovStyles.lang);
          else covRow.removeAttribute('lang');
        }
        restoreFallbackBackdrop();
      };

      restoreImages = await sanitizeImagesForCapture(sheet);
      await waitForCaptureFrames();

      if (!validateCaptureNode(sheet, sheetId).ok) {
        cleanupPrint();
        onNotify('error', `Unable to export ${channel}: receipt capture element is hidden or 0x0.`);
        return;
      }
      if (covRow && !validateCaptureNode(covRow, covRowId).ok) {
        cleanupPrint();
        onNotify('error', `Unable to export ${channel}: receipt coverage-period row is hidden or 0x0.`);
        return;
      }

      const onAfterPrint = () => {
        cleanupPrint?.();
        window.removeEventListener('afterprint', onAfterPrint);
      };
      window.addEventListener('afterprint', onAfterPrint);
      fallbackTimer = window.setTimeout(() => {
        window.removeEventListener('afterprint', onAfterPrint);
        cleanupPrint?.();
      }, 30000);

      window.print();
      onNotify('success', `${channel} dispatch recorded for ${receipt.receiptNumber}.`);
    } catch (err: any) {
      cleanupPrint?.();
      onNotify('error', err?.message || `Failed to log ${channel} dispatch.`);
    }
  };

  const openDispatchModal = (receipt: PropertyReceipt, channel: 'WhatsApp' | 'Email') => {
    const safeItem = normalizePropertyReceipt(receipt);
    setDispatchReceipt(safeItem);
    setDispatchChannel(channel);
    setDispatchRecipient(channel === 'WhatsApp' ? safeItem.tenantPhone : safeItem.tenantEmail);
    setCopiedMsg(false);
  };

  const dispatchMessageText = useMemo(() => {
    if (!dispatchReceipt) return '';
    const lang: 'en' | 'ar' = previewLang === 'ar' ? 'ar' : 'en';
    const cov = formatReceiptCoverageDetails(dispatchReceipt, lang);
    if (lang === 'ar') {
      return (
        `${safeTemplate.landlordNameAR}\n` +
        `${safeTemplate.headerTitleAR} — #${safeText(dispatchReceipt.receiptNumber)}\n` +
        `المستأجر: ${safeText(dispatchReceipt.tenantName)}\n` +
        `العقار / الوحدة: ${safeText(dispatchReceipt.propertyNameAR || dispatchReceipt.propertyNameEN)} (${safeText(dispatchReceipt.unitCode)})\n` +
        `تاريخ السداد / الإصدار: ${cov.paidDateLabel}\n` +
        `المدة الإيجارية / نمط السداد: ${cov.termModeLabel}\n` +
        `الفترة المغطاة / الشهر: ${cov.periodLabel}\n` +
        `${cov.coverageLine}\n` +
        `إجمالي المبلغ المستلم: ${safeFormatMoney(dispatchReceipt.totalAmount, dispatchReceipt.currency)}\n` +
        `الحالة: ${safeText(dispatchReceipt.status, 'Paid')}\n` +
        (safeTrim(dispatchReceipt.notesAR) ? `ملاحظات: ${safeTrim(dispatchReceipt.notesAR)}` : '')
      );
    }
    return (
      `${safeTemplate.landlordNameEN} / ${safeTemplate.landlordNameAR}\n` +
      `${safeTemplate.headerTitleEN} — #${safeText(dispatchReceipt.receiptNumber)}\n` +
      `Tenant: ${safeText(dispatchReceipt.tenantName)}\n` +
      `Unit: ${safeText(dispatchReceipt.propertyNameEN)} (${safeText(dispatchReceipt.unitCode)})\n` +
      `Payment Date: ${safeText(dispatchReceipt.paymentDate)}\n` +
      `Rental Term / Billing Mode: ${cov.termModeLabel}\n` +
      `Coverage Period: ${cov.periodLabel}\n` +
      `${cov.coverageLine}\n` +
      `Total Received: ${safeFormatMoney(dispatchReceipt.totalAmount, dispatchReceipt.currency)}\n` +
      `Status: ${safeText(dispatchReceipt.status, 'Paid')}\n` +
      (safeTrim(dispatchReceipt.notesAR) ? `ملاحظات: ${safeTrim(dispatchReceipt.notesAR)}` : '')
    );
  }, [dispatchReceipt, safeTemplate, previewLang]);

  const handleRecordExternalDispatch = async () => {
    if (!dispatchReceipt) return;
    if (!canWrite || !canDispatch) {
      onNotify('error', 'Read-only viewer role cannot dispatch receipts.');
      return;
    }
    try {
      const userScope = { id: user?.id, email: user?.email, isDemo: Boolean(user?.isDemo) };
      const res = await propertyApi.dispatchReceipt(
        token,
        dispatchReceipt.id,
        dispatchChannel,
        dispatchRecipient,
        userScope
      );
      onReceiptUpdated(res.receipt);
      onNotify('success', `Logged ${dispatchChannel} dispatch to ${dispatchRecipient || dispatchReceipt.tenantName}.`);
      setDispatchReceipt(null);
    } catch (err: any) {
      onNotify('error', err?.message || 'Dispatch logging failed.');
    }
  };

  const handleCopyDispatchMessage = async () => {
    try {
      await navigator.clipboard.writeText(dispatchMessageText);
      setCopiedMsg(true);
    } catch {
      onNotify('error', 'Clipboard access denied.');
    }
  };

  const waUrl = dispatchReceipt && dispatchChannel === 'WhatsApp'
    ? buildSanitizedWhatsAppUrl(dispatchRecipient, dispatchMessageText)
    : null;
  const mailtoUrl = dispatchReceipt && dispatchChannel === 'Email'
    ? buildSanitizedMailtoUrl(
        dispatchRecipient,
        `${safeTemplate.landlordNameEN} — Receipt ${safeText(dispatchReceipt.receiptNumber)}`,
        dispatchMessageText
      )
    : null;

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search receipt #, tenant, or unit..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl text-[11px] font-semibold">
            {(['ALL', 'Paid', 'Pending', 'Overdue'] as const).map(st => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                  statusFilter === st
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl text-[11px] font-semibold">
            {([
              { id: 'ALL', label: 'All Scopes' },
              { id: 'same_workspace', label: 'Same WS' },
              { id: 'another_workspace', label: 'Other WS' },
              { id: 'external', label: 'External' }
            ] as const).map(sc => (
              <button
                key={sc.id}
                type="button"
                onClick={() => setScopeFilter(sc.id)}
                className={`px-2 py-1 rounded-lg cursor-pointer transition-colors whitespace-nowrap ${
                  scopeFilter === sc.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {sc.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={syncingLedger}
            onClick={handleSyncMissingReceipts}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingLedger ? 'animate-spin' : ''}`} />
            <span>Sync Missing Receipt Transactions</span>
          </button>

          {canCreate && (
            <button
              type="button"
              onClick={() => openCreateModal()}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>New Transaction &amp; Receipt</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Split View: Ledger Table + Live Bilingual Receipt */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Receipts Ledger */}
        <div className="xl:col-span-5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Saved Receipts ({filteredReceipts.length})
            </h3>
            <span className="text-[11px] font-mono text-slate-500">
              {canEdit ? 'Edit Enabled' : isViewerReadOnly ? 'Read-Only' : 'Read / Append'}
            </span>
          </div>

          {filteredReceipts.length === 0 ? (
            <div className="p-8 text-center space-y-2.5">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">No matching receipts</p>
              <p className="text-xs text-slate-500">
                {canCreate
                  ? 'Log a rental or utility transaction to generate an official bilingual receipt. Saved entries are available for print, PDF, and JSON backup.'
                  : 'No receipts match the current filter.'}
              </p>
              {canCreate && (
                <button
                  type="button"
                  onClick={() => openCreateModal()}
                  className="px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold cursor-pointer"
                >
                  Log First Receipt
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[680px] overflow-y-auto">
              {filteredReceipts.map(item => {
                const isSelected = selectedReceipt?.id === item.id;
                return (
                  <div
                    key={item.id}
                    onClick={() => setSelectedId(item.id)}
                    className={`p-4 cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-blue-50/70 dark:bg-blue-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono font-bold text-slate-900 dark:text-white">
                            {item.receiptNumber}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${
                              item.status === 'Paid'
                                ? 'border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                                : item.status === 'Overdue'
                                ? 'border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
                                : 'border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {item.status}
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 mt-1">
                          {item.tenantName}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {item.unitCode} • {item.billingPeriod}
                        </p>
                        <div className="flex flex-wrap items-center gap-1 mt-1">
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700/70 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                            {item.paymentMethod}
                            {item.accountName ? ` · ${item.accountName}` : ''}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              item.tenantScope === 'same_workspace'
                                ? 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                                : item.tenantScope === 'another_workspace'
                                ? 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300'
                                : 'bg-slate-100 dark:bg-slate-700/60 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {item.tenantScope === 'same_workspace'
                              ? 'Same WS'
                              : item.tenantScope === 'another_workspace'
                              ? `Other WS${item.sourceWorkspaceName || item.sourceWorkspaceId ? `: ${item.sourceWorkspaceName || item.sourceWorkspaceId}` : ''}`
                              : 'External'}
                          </span>
                        </div>
                      </div>

                      <div className="text-right">
                        <p className="text-xs font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                          <MaskedValue
                            value={safeFormatMoney(item.totalAmount, item.currency)}
                          />
                        </p>
                        <p className="text-[11px] font-mono text-slate-400 mt-0.5">{item.paymentDate || '—'}</p>
                      </div>
                    </div>

                    {canEdit && (
                      <div
                        className="flex items-center justify-end gap-2 mt-3 pt-2.5 border-t border-slate-200/70 dark:border-slate-800"
                        onClick={e => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => openEditModal(item)}
                          className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteTarget(item)}
                          className="px-2 py-1 rounded-lg border border-red-200 dark:border-red-900 text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Live Bilingual Receipt Preview & Dispatch Bar */}
        <div className="xl:col-span-7 space-y-4">
          {selectedReceipt ? (
            <>
              <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                    Official Preview — {selectedReceipt.receiptNumber}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Dispatched {selectedReceipt.dispatchHistory?.length || 0} time(s)
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-0.5 p-0.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 text-[11px] font-semibold">
                    {(['both', 'en', 'ar'] as const).map(l => (
                      <button
                        key={l}
                        type="button"
                        onClick={() => setPreviewLang(l)}
                        className={`px-2 py-1 rounded-lg cursor-pointer transition-colors ${
                          previewLang === l
                            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {l === 'both' ? 'EN+AR' : l === 'ar' ? 'عربي' : 'EN'}
                      </button>
                    ))}
                  </div>
                  {canDispatch ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handlePrintOrPdf(selectedReceipt, 'Print')}
                        className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Print</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePrintOrPdf(selectedReceipt, 'PDF')}
                        className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Save PDF</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openDispatchModal(selectedReceipt, 'WhatsApp')}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>WhatsApp</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openDispatchModal(selectedReceipt, 'Email')}
                        className="px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        <span>Email</span>
                      </button>
                    </div>
                  ) : (
                    <span className="text-[11px] font-mono text-slate-500">
                      Dispatch requires receipt:dispatch privilege
                    </span>
                  )}
                </div>
              </div>

              <ReceiptErrorBoundary
                resetKey={selectedReceipt.id}
                title="Unable to render Bilingual Receipt preview"
              >
                <ReceiptPreviewSheet receipt={selectedReceipt} template={safeTemplate} lang={previewLang} />
              </ReceiptErrorBoundary>
            </>
          ) : (
            <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-10 text-center text-xs text-slate-500">
              Select a receipt from the ledger to inspect or dispatch it.
            </div>
          )}
        </div>
      </div>

      {/* Create / Edit Receipt Modal */}
      {formOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setFormOpen(false)}
        >
          <div
            className="w-full max-w-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-6 space-y-4 my-auto"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h4 className="text-base font-bold text-slate-900 dark:text-white">
                  {editingReceipt ? `Edit Receipt ${editingReceipt.receiptNumber}` : 'Log Rental Transaction & Receipt'}
                </h4>
                <p className="text-[11px] text-slate-500">
                  Landlord: {safeTemplate.landlordNameEN} ({safeTemplate.landlordNameAR})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Gemini AI Smart Fill */}
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Gemini Smart Fill (English or Arabic payment note)</span>
                </span>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={smartPrompt}
                  onChange={e => setSmartPrompt(e.target.value)}
                  placeholder="e.g. Received 24,000 EGP Instapay from Sample Tenant for Unit 4B rent + 850 utilities"
                  className="flex-1 px-3 py-2 text-xs rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                />
                <button
                  type="button"
                  disabled={aiWorking || !smartPrompt.trim()}
                  onClick={handleGeminiSmartParse}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {aiWorking ? 'Parsing...' : 'Auto-Fill Fields'}
                </button>
              </div>
            </div>

            <form onSubmit={handleSaveReceipt} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Property / Unit</label>
                  <select
                    value={propertyId}
                    onChange={e => applyPropertySelection(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  >
                    <option value="">-- Select Property / Unit --</option>
                    {safeProperties.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.code} — {p.nameEN}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Tenant Name</label>
                  <input
                    type="text"
                    required
                    value={tenantName}
                    onChange={e => setTenantName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
              </div>

              {coTenants.length > 0 && (
                <div
                  data-testid="receipt-linked-co-tenants"
                  className="p-3 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/40 dark:bg-blue-950/20 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                      Linked {coTenants.length > 1 ? `Co-Tenants (${coTenants.length})` : 'Registered Tenant'}
                    </span>
                    {coTenants.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setTenantName(coTenants.map(c => c.fullName).filter(Boolean).join(' & '));
                          if (coTenants[0]?.phone) setTenantPhone(coTenants[0].phone);
                          if (coTenants[0]?.email) setTenantEmail(coTenants[0].email);
                        }}
                        className="text-[10px] font-semibold px-2 py-0.5 rounded bg-blue-600 text-white cursor-pointer"
                      >
                        Apply All Co-Tenants
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {coTenants.map((ct, idx) => (
                      <button
                        key={`${ct.id || ct.fullName}_${idx}`}
                        type="button"
                        onClick={() => {
                          if (ct.phone) setTenantPhone(ct.phone);
                          if (ct.email) setTenantEmail(ct.email);
                        }}
                        className="text-left px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-blue-400 transition-colors cursor-pointer"
                      >
                        <p className="font-semibold text-[11px] text-slate-900 dark:text-white truncate">
                          {idx + 1}. {ct.fullName}
                        </p>
                        <p className="text-[10px] font-mono text-slate-500 truncate">
                          ID: {ct.nationalId ? (isPrivacyMasked ? '••••••••' : maskSensitiveId(ct.nationalId)) : '—'}
                          {ct.phone ? ` · ${ct.phone}` : ''}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Tenant WhatsApp / Phone</label>
                  <input
                    type="tel"
                    value={tenantPhone}
                    onChange={e => setTenantPhone(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Tenant Email</label>
                  <input
                    type="email"
                    value={tenantEmail}
                    onChange={e => setTenantEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Payment Date</label>
                  <input
                    type="date"
                    required
                    value={paymentDate}
                    onChange={e => setPaymentDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Coverage Month</label>
                  <input
                    type="text"
                    required
                    value={billingPeriod}
                    onChange={e => {
                      manualEditsRef.current.coverage = true;
                      setBillingPeriod(e.target.value);
                    }}
                    placeholder="YYYY-MM"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Method</label>
                  <select
                    value={paymentMethod}
                    onChange={e => setPaymentMethod(e.target.value as PropertyReceipt['paymentMethod'])}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  >
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Instapay">Instapay</option>
                    <option value="Cash">Cash</option>
                    <option value="Cheque">Cheque</option>
                    <option value="Card">Card</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Status</label>
                  <select
                    value={status}
                    onChange={e => setStatus(e.target.value as PropertyReceipt['status'])}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  >
                    <option value="Paid">Paid</option>
                    <option value="Pending">Pending</option>
                    <option value="Overdue">Overdue</option>
                    <option value="Refunded">Refunded</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Payment Account</label>
                  <select
                    value={linkedAccountId}
                    onChange={e => {
                      const nextId = e.target.value;
                      manualEditsRef.current.accountId = true;
                      setLinkedAccountId(nextId);
                      const inferred = inferMethodFromAccount(nextId);
                      if (inferred) setPaymentMethod(inferred);
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  >
                    <option value="">-- Unlinked / Default Account --</option>
                    {availableAccounts.map(acc => (
                      <option key={acc.id} value={acc.id}>
                        {acc.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Tenant Workspace Scope</label>
                  <select
                    value={tenantScope}
                    onChange={e => setTenantScope(e.target.value as TenantWorkspaceScope)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  >
                    <option value="external">External Tenant (Standalone Income)</option>
                    <option value="same_workspace">Same Workspace (Internal / No Double-Count)</option>
                    <option value="another_workspace">Another Workspace (Cross-Workspace)</option>
                  </select>
                </div>
              </div>

              {tenantScope === 'another_workspace' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl border border-purple-200 dark:border-purple-900 bg-purple-50/40 dark:bg-purple-950/20">
                  <div>
                    <label className="block font-semibold text-purple-700 dark:text-purple-300 mb-1">Source Workspace ID</label>
                    <input
                      type="text"
                      value={sourceWorkspaceId}
                      onChange={e => setSourceWorkspaceId(e.target.value)}
                      placeholder="e.g. ws_tenant_cairo"
                      className="w-full px-3 py-2 rounded-xl border border-purple-200 dark:border-purple-800 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-purple-700 dark:text-purple-300 mb-1">Source Workspace Name (Opt.)</label>
                    <input
                      type="text"
                      value={sourceWorkspaceName}
                      onChange={e => setSourceWorkspaceName(e.target.value)}
                      placeholder="e.g. Tenant Family Ledger"
                      className="w-full px-3 py-2 rounded-xl border border-purple-200 dark:border-purple-800 bg-white dark:bg-slate-900"
                    />
                  </div>
                </div>
              )}

              {tenantScope === 'external' && (
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">External Tenant Reference (Optional)</label>
                  <input
                    type="text"
                    value={externalTenantRef}
                    onChange={e => setExternalTenantRef(e.target.value)}
                    placeholder="e.g. Contract ref, phone, or national ID note"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Coverage End Month (optional)</label>
                  <input
                    type="month"
                    value={coverageEnd}
                    onChange={e => {
                      manualEditsRef.current.coverage = true;
                      setCoverageEnd(e.target.value);
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Billing Mode</label>
                  <select
                    value={coverageMode}
                    onChange={e => {
                      manualEditsRef.current.coverage = true;
                      setCoverageMode(e.target.value as 'auto' | 'advance' | 'arrears');
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  >
                    <option value="auto">Auto (Infer from dates)</option>
                    <option value="advance">Advance</option>
                    <option value="arrears">Arrears</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Rental Term</label>
                  <select
                    value={rentalTerm}
                    onChange={e => setRentalTerm(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  >
                    <option value="Monthly">Monthly</option>
                    <option value="Quarterly">Quarterly</option>
                    <option value="Semi-Annual">Semi-Annual</option>
                    <option value="Annual">Annual</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Base Rent ({currency})</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={baseRent}
                    onChange={e => {
                      manualEditsRef.current.baseRent = true;
                      setBaseRent(e.target.value);
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums"
                  />
                </div>
                {safeTemplate.showUtilitiesModule && (
                  <div>
                    <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Utilities ({currency})</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={utilitiesAmount}
                      onChange={e => setUtilitiesAmount(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums"
                    />
                  </div>
                )}
                {safeTemplate.showSecurityDepositModule && (
                  <div>
                    <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Security Deposit</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={securityDepositAmount}
                      onChange={e => {
                        manualEditsRef.current.securityDepositAmount = true;
                        setSecurityDepositAmount(e.target.value);
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums"
                    />
                  </div>
                )}
                {safeTemplate.showVatModule && (
                  <div>
                    <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">VAT (%)</label>
                    <input
                      type="number"
                      min="0"
                      max="50"
                      step="0.1"
                      value={vatRate}
                      onChange={e => {
                        manualEditsRef.current.vatRate = true;
                        setVatRate(e.target.value);
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums"
                    />
                  </div>
                )}
              </div>

              {/* Template Dynamic Custom Fields */}
              {(safeTemplate.customFields || []).filter(f => f && f.enabled).length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  {(safeTemplate.customFields || [])
                    .filter(f => f && f.enabled)
                    .map(field => (
                      <div key={field.id}>
                        <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                          {field.labelEN} / <span className="font-arabic">{field.labelAR}</span>
                        </label>
                        <input
                          type={field.type}
                          required={field.required}
                          value={customFieldValues[field.key] || ''}
                          onChange={e =>
                            setCustomFieldValues(prev => ({
                              ...prev,
                              [field.key]: e.target.value
                            }))
                          }
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                        />
                      </div>
                    ))}
                </div>
              )}

              {/* Bilingual Notes + AI Draft Button */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-600 dark:text-slate-400">Bilingual Notes (EN / AR)</span>
                  <button
                    type="button"
                    disabled={aiWorking}
                    onClick={handleGeminiDraftNotes}
                    className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>Draft with Gemini</span>
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <textarea
                    rows={2}
                    value={notesEN}
                    onChange={e => setNotesEN(e.target.value)}
                    placeholder="English remarks..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                  <textarea
                    dir="rtl"
                    rows={2}
                    value={notesAR}
                    onChange={e => setNotesAR(e.target.value)}
                    placeholder="الملاحظات باللغة العربية..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <div className="font-mono text-xs tabular-nums">
                  <span className="text-slate-500">
                    VAT: <MaskedValue value={livePreviewTotals.vat.toLocaleString('en-US', { minimumFractionDigits: 2 })} />
                  </span>
                  <span className="mx-2 text-slate-300">|</span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    Total:{' '}
                    <MaskedValue
                      value={`${livePreviewTotals.total.toLocaleString('en-US', { minimumFractionDigits: 2 })} ${currency}`}
                    />
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFormOpen(false)}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                  >
                    {saving ? 'Saving...' : editingReceipt ? 'Save Changes' : 'Issue Official Receipt'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* WhatsApp / Email Dispatch Modal */}
      {dispatchReceipt && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4"
          onClick={() => setDispatchReceipt(null)}
        >
          <div
            className="w-full max-w-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-6 space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-base font-bold text-slate-900 dark:text-white">
                Dispatch Receipt via {dispatchChannel}
              </h4>
              <button
                type="button"
                onClick={() => setDispatchReceipt(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  {dispatchChannel === 'WhatsApp' ? 'Recipient Phone (+Country Code)' : 'Recipient Email Address'}
                </label>
                <input
                  type={dispatchChannel === 'Email' ? 'email' : 'tel'}
                  value={dispatchRecipient}
                  onChange={e => setDispatchRecipient(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="font-semibold text-slate-600 dark:text-slate-400">Message Preview</span>
                  <button
                    type="button"
                    onClick={handleCopyDispatchMessage}
                    className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 flex items-center gap-1 cursor-pointer"
                  >
                    {copiedMsg ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedMsg ? 'Copied' : 'Copy Text'}</span>
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 whitespace-pre-wrap font-sans text-xs text-slate-700 dark:text-slate-300">
                  {dispatchMessageText}
                </pre>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs">
              {waUrl && (
                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={handleRecordExternalDispatch}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
                >
                  Send via WhatsApp &amp; Log
                </a>
              )}
              {mailtoUrl && (
                <a
                  href={mailtoUrl}
                  onClick={handleRecordExternalDispatch}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold cursor-pointer"
                >
                  Open Mail App
                </a>
              )}
              <button
                type="button"
                onClick={handleRecordExternalDispatch}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
              >
                {dispatchChannel === 'Email' ? 'Send Server Email & Log' : 'Record Dispatch in Audit Log'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-App Delete Confirmation Modal */}
      {confirmDeleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4"
          onClick={() => setConfirmDeleteTarget(null)}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-6 space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <h4 className="text-base font-bold text-slate-900 dark:text-white">
              Delete Receipt {confirmDeleteTarget.receiptNumber}?
            </h4>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              This removes receipt <span className="font-mono font-semibold">{confirmDeleteTarget.receiptNumber}</span> for{' '}
              <span className="font-semibold">{confirmDeleteTarget.tenantName}</span> and logs an immutable{' '}
              <span className="font-mono">RECEIPT_DELETED</span> audit entry.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 text-xs">
              <button
                type="button"
                onClick={() => setConfirmDeleteTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
