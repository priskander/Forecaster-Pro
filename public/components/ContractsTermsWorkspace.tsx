import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Edit3,
  FileSignature,
  IdCard,
  Menu,
  Plus,
  Printer,
  RotateCcw,
  Save,
  ScrollText,
  Trash2,
  UserCheck,
  X
} from 'lucide-react';
import { propertyApi } from '../services/propertyApi';
import type {
  ContractClauseItem,
  ContractTenantSnapshot,
  LandlordProfile,
  LeaseContractRecord,
  LeaseContractTemplate,
  PropertyUnit,
  TenantProfile,
  UserSession
} from '../types/propertyReceipt';
import {
  CONTRACT_PLACEHOLDER_VARIABLES,
  STANDARD_FURNISHED_INVENTORY_ITEMS,
  computeLeaseDurationAR,
  createDefaultContractTemplate,
  getArabicWeekday,
  numberToArabicWords
} from '../utils/contractTemplate';
import {
  getActivePropertyRole,
  getAppLang,
  getCurrentUserScopeKey,
  hydrateLandlordWithPersonalId,
  loadPersonalRentalIdentity,
  mergeWorkspaceTenants,
  resolveLandlordRegistrationStatus,
  resolveTenantRegistrationStatus,
  savePersonalRentalIdentity,
  type ActivePropertyRole
} from '../utils/personalIdStore';
import { canWriteWorkspaceRecords, hasPrivilege } from '../utils/privileges';
import { mergeWorkspaceProperties } from '../utils/propertyStore';
import { maskSensitiveId } from '../utils/storageSecurity';
import { ContractDocumentSheet } from './ContractDocumentSheet';
import { MaskedValue, usePrivacy } from './MaskedValue';

type SubTab = 'contracts' | 'parties' | 'terms';

interface ContractsTermsWorkspaceProps {
  token: string;
  user: UserSession;
  landlord: LandlordProfile;
  tenants: TenantProfile[];
  properties: PropertyUnit[];
  contractTemplate: LeaseContractTemplate;
  contracts: LeaseContractRecord[];
  preselectedProperty?: PropertyUnit | null;
  triggerCreateNonce?: number;
  requestedSubTab?: { subTab: SubTab; nonce: number } | null;
  focusContractId?: { id?: string; tenantName?: string; propertyId?: string; nonce: number } | null;
  draftFromMainContract?: {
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
  } | null;
  embeddedInRentals?: boolean;
  onLandlordUpdated: (landlord: LandlordProfile) => void;
  onTenantAdded: (tenant: TenantProfile) => void;
  onTenantUpdated: (tenant: TenantProfile) => void;
  onTenantDeleted: (id: string) => void;
  onContractTemplateSaved: (tpl: LeaseContractTemplate) => void;
  onContractCreated: (contract: LeaseContractRecord) => void;
  onContractUpdated: (contract: LeaseContractRecord) => void;
  onContractDeleted: (id: string) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

function addOneYearMinusOneDay(startDateStr: string): string {
  const base = startDateStr ? new Date(`${startDateStr}T12:00:00`) : new Date();
  if (Number.isNaN(base.getTime())) return '';
  base.setFullYear(base.getFullYear() + 1);
  base.setDate(base.getDate() - 1);
  return base.toISOString().slice(0, 10);
}

function currencyToArabicWord(currency: string): string {
  if (currency === 'USD') return 'دولار';
  if (currency === 'SAR') return 'ريال';
  if (currency === 'EUR') return 'يورو';
  return 'جنيه';
}

export const ContractsTermsWorkspace: React.FC<ContractsTermsWorkspaceProps> = ({
  token,
  user,
  landlord,
  tenants: rawTenants,
  properties: rawProperties,
  contractTemplate,
  contracts,
  preselectedProperty,
  embeddedInRentals = false,
  triggerCreateNonce,
  requestedSubTab,
  focusContractId,
  draftFromMainContract,
  onLandlordUpdated,
  onTenantAdded,
  onTenantUpdated,
  onTenantDeleted,
  onContractTemplateSaved,
  onContractCreated,
  onContractUpdated,
  onContractDeleted,
  onNotify
}) => {
  const { isPrivacyMasked } = usePrivacy();
  const canWrite = canWriteWorkspaceRecords(user);
  const canCreate = canWrite && hasPrivilege(user, 'receipt:create');
  const canEdit = canWrite && hasPrivilege(user, 'receipt:edit_data');
  const canCustomize = canWrite && hasPrivilege(user, 'template:customize');
  const isExplicitViewer = Boolean(
    !user?.id ||
      (user.authProvider === 'supabase' && !user.isDemo
        ? user.workspaceRole === 'viewer'
        : String(user.role || '').trim().toLowerCase() === 'viewer')
  );
  const canSaveIdentityLocally = Boolean(user?.id && !isExplicitViewer);
  const canDeleteTenantLocally = Boolean(
    canEdit || (user?.id && user.authProvider === 'supabase' && !user.hasWorkspaceMembership && !isExplicitViewer)
  );

  const [propertyRole, setPropertyRole] = useState<ActivePropertyRole>(() => getActivePropertyRole());
  const [appLang, setAppLang] = useState<'en' | 'ar'>(() => getAppLang());
  const [mobileSubTabOpen, setMobileSubTabOpen] = useState(false);
  const [contractViewMode, setContractViewMode] = useState<'bilingual' | 'ar' | 'en'>('bilingual');
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onRefresh = () => setRefreshTick(t => t + 1);
    window.addEventListener('forecaster:rental-workspace-refresh', onRefresh);
    return () => window.removeEventListener('forecaster:rental-workspace-refresh', onRefresh);
  }, []);

  const tenants = useMemo(
    () => mergeWorkspaceTenants(rawTenants, user?.id, user?.email, user?.isDemo),
    [rawTenants, user?.id, user?.email, user?.isDemo, refreshTick]
  );

  const properties = useMemo(
    () => mergeWorkspaceProperties(rawProperties, user?.id, user?.email, user?.isDemo),
    [rawProperties, user?.id, user?.email, user?.isDemo, refreshTick]
  );

  const userScopeKey = getCurrentUserScopeKey(user?.id, user?.email, user?.isDemo);
  const draftStorageKey = `pro_contracts_workspace_draft_v1:${userScopeKey}`;

  const readWorkspaceDraft = () => {
    if (typeof window === 'undefined') return null;
    try {
      const storage = user?.isDemo ? window.sessionStorage : window.localStorage;
      const raw = storage.getItem(draftStorageKey);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  const initialDraft = useMemo(() => readWorkspaceDraft(), [draftStorageKey]);

  const [subTab, setSubTab] = useState<SubTab>(() => requestedSubTab?.subTab || 'contracts');
  const [selectedContractId, setSelectedContractId] = useState<string>(contracts[0]?.id || '');

  // Contract Builder / Editor Modal
  const [showBuilder, setShowBuilder] = useState<boolean>(() => Boolean(initialDraft?.contract?.wasOpen));
  const [editingContract, setEditingContract] = useState<LeaseContractRecord | null>(() => {
    const cid = initialDraft?.contract?.editingContractId;
    return cid ? (contracts.find(c => c.id === cid) || null) : null;
  });
  const [savingContract, setSavingContract] = useState(false);
  const [confirmDeleteContractId, setConfirmDeleteContractId] = useState<string | null>(null);

  // Builder state
  const cd = initialDraft?.contract || {};
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>(cd.selectedPropertyId || '');
  const [selectedTenantIds, setSelectedTenantIds] = useState<string[]>(() => {
    if (Array.isArray(cd.selectedTenantIds)) return cd.selectedTenantIds.filter(Boolean);
    return cd.selectedTenantId ? [cd.selectedTenantId] : [];
  });
  const selectedTenantId = selectedTenantIds[0] || '';
  const [coTenantSnapshots, setCoTenantSnapshots] = useState<ContractTenantSnapshot[]>(() =>
    Array.isArray(cd.coTenantSnapshots) ? cd.coTenantSnapshots : []
  );
  const [contractStatus, setContractStatus] = useState<LeaseContractRecord['status']>(cd.contractStatus || 'Active');
  const [contractDate, setContractDate] = useState<string>(() => cd.contractDate || new Date().toISOString().slice(0, 10));
  const [contractDay, setContractDay] = useState<string>(() => cd.contractDay || getArabicWeekday(cd.contractDate || new Date().toISOString().slice(0, 10)));
  const [contractTime, setContractTime] = useState<string>(cd.contractTime || '');
  const [notaryOffice, setNotaryOffice] = useState<string>(cd.notaryOffice || '');
  const [notaryOfficial, setNotaryOfficial] = useState<string>(cd.notaryOfficial || '');
  const [startDate, setStartDate] = useState<string>(() => cd.startDate || new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState<string>(() => cd.endDate || addOneYearMinusOneDay(cd.startDate || new Date().toISOString().slice(0, 10)));
  const [leaseDuration, setLeaseDuration] = useState<string>(cd.leaseDuration || 'سنة واحدة');
  const [terminationNoticePeriod, setTerminationNoticePeriod] = useState<string>(cd.terminationNoticePeriod || contractTemplate.terminationNoticePeriod || 'شهر');
  const [lateGracePeriod, setLateGracePeriod] = useState<string>(cd.lateGracePeriod || contractTemplate.lateGracePeriod || 'أسبوع');

  const hydratedLandlord = useMemo(
    () => hydrateLandlordWithPersonalId(landlord, user?.id, user?.email, user?.isDemo),
    [landlord, user?.id, user?.email, user?.isDemo, refreshTick]
  );

  // Auto-filled snapshot fields (editable)
  const [landlordNameAR, setLandlordNameAR] = useState<string>(cd.landlordNameAR ?? (hydratedLandlord.nameAR || hydratedLandlord.nameEN));
  const [landlordNationalId, setLandlordNationalId] = useState<string>(cd.landlordNationalId ?? (hydratedLandlord.nationalId || ''));
  const [landlordNationalityAR, setLandlordNationalityAR] = useState<string>(cd.landlordNationalityAR ?? (hydratedLandlord.nationalityAR || 'مصري الجنسية'));
  const [landlordReligionAR, setLandlordReligionAR] = useState<string>(cd.landlordReligionAR ?? (hydratedLandlord.religionAR || ''));
  const [landlordAddressAR, setLandlordAddressAR] = useState<string>(cd.landlordAddressAR ?? (hydratedLandlord.addressAR || ''));
  const [landlordInstapayPhone, setLandlordInstapayPhone] = useState<string>(cd.landlordInstapayPhone ?? (hydratedLandlord.instapayPhone || hydratedLandlord.contactPhone || ''));

  const [tenantNameAR, setTenantNameAR] = useState<string>(cd.tenantNameAR || '');
  const [tenantNationalId, setTenantNationalId] = useState<string>(cd.tenantNationalId || '');
  const [tenantIdIssuePlace, setTenantIdIssuePlace] = useState<string>(cd.tenantIdIssuePlace || '');
  const [tenantNationalityAR, setTenantNationalityAR] = useState<string>(cd.tenantNationalityAR || 'مصري الجنسية');
  const [tenantReligionAR, setTenantReligionAR] = useState<string>(cd.tenantReligionAR || '');
  const [tenantAddressAR, setTenantAddressAR] = useState<string>(cd.tenantAddressAR || '');
  const [tenantPhone, setTenantPhone] = useState<string>(cd.tenantPhone || '');
  const [tenantEmail, setTenantEmail] = useState<string>(cd.tenantEmail || '');

  const [unitCode, setUnitCode] = useState<string>(cd.unitCode || '');
  const [unitNumber, setUnitNumber] = useState<string>(cd.unitNumber || '');
  const [floorNumber, setFloorNumber] = useState<string>(cd.floorNumber || 'الأول');
  const [unitAddressAR, setUnitAddressAR] = useState<string>(cd.unitAddressAR || '');
  const [usagePurposeAR, setUsagePurposeAR] = useState<string>(cd.usagePurposeAR || 'كسكن عائلي');
  const [monthlyRent, setMonthlyRent] = useState<string>(cd.monthlyRent ?? '0');
  const [monthlyRentWords, setMonthlyRentWords] = useState<string>(cd.monthlyRentWords || '');
  const [securityDeposit, setSecurityDeposit] = useState<string>(cd.securityDeposit ?? '0');
  const [securityDepositWords, setSecurityDepositWords] = useState<string>(cd.securityDepositWords || '');
  const [currency, setCurrency] = useState<'EGP' | 'USD' | 'SAR' | 'EUR'>(cd.currency || 'EGP');
  const [taxRate, setTaxRate] = useState<string>(cd.taxRate ?? '0');
  const [taxPaidBy, setTaxPaidBy] = useState<'landlord' | 'tenant'>(cd.taxPaidBy === 'tenant' ? 'tenant' : 'landlord');
  const [contractRole, setContractRole] = useState<'landlord' | 'tenant' | ''>(
    cd.contractRole === 'landlord' || cd.contractRole === 'tenant' ? cd.contractRole : ''
  );
  const [frequency, setFrequency] = useState<'Monthly' | 'Quarterly' | 'Semi-Annual' | 'Annual'>(
    cd.frequency === 'Quarterly' || cd.frequency === 'Semi-Annual' || cd.frequency === 'Annual' ? cd.frequency : 'Monthly'
  );
  const [nextPaymentDate, setNextPaymentDate] = useState<string>(cd.nextPaymentDate || '');
  const [alertDays, setAlertDays] = useState<string>(cd.alertDays ?? '60');
  const [documentLink, setDocumentLink] = useState<string>(cd.documentLink || '');
  const [notes, setNotes] = useState<string>(cd.notes || '');
  const [inventoryText, setInventoryText] = useState<string>(cd.inventoryText || '');
  const [draftClauses, setDraftClauses] = useState<ContractClauseItem[]>(contractTemplate.clauses);
  const [showBuilderClauses, setShowBuilderClauses] = useState(false);

  // Landlord / Personal Profile Editor State (persists unsaved draft across sub-tabs & reloads)
  const hasStuckMatchingLandlordDraft = useMemo(() => {
    const d = initialDraft?.landlord;
    if (!d?.dirty || !d?.form) return false;
    const activeNid = String(hydratedLandlord.nationalId || '').trim();
    if (!activeNid) return false;
    return (
      String(d.form.nationalId || '').trim() === activeNid &&
      String(d.form.nameAR || '').trim() === String(hydratedLandlord.nameAR || '').trim() &&
      String(d.form.nameEN || '').trim() === String(hydratedLandlord.nameEN || '').trim()
    );
  }, [initialDraft, hydratedLandlord]);

  const [lpDirty, setLpDirty] = useState<boolean>(
    () => Boolean(initialDraft?.landlord?.dirty) && !hasStuckMatchingLandlordDraft
  );
  const [lpForm, setLpForm] = useState<LandlordProfile>(() =>
    initialDraft?.landlord?.dirty && !hasStuckMatchingLandlordDraft && initialDraft?.landlord?.form
      ? { ...hydratedLandlord, ...initialDraft.landlord.form }
      : hydratedLandlord
  );
  const [savingLandlord, setSavingLandlord] = useState(false);
  const [landlordError, setLandlordError] = useState<string>('');

  useEffect(() => {
    if (hasStuckMatchingLandlordDraft && typeof window !== 'undefined') {
      try {
        const storage = user?.isDemo ? window.sessionStorage : window.localStorage;
        const cur = readWorkspaceDraft() || {};
        if (cur.landlord) {
          delete cur.landlord;
          if (!cur.tenant && !cur.contract) storage.removeItem(draftStorageKey);
          else storage.setItem(draftStorageKey, JSON.stringify(cur));
        }
      } catch {}
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasStuckMatchingLandlordDraft]);

  useEffect(() => {
    if (!lpDirty) {
      setLpForm(hydratedLandlord);
    }
  }, [hydratedLandlord, lpDirty]);

  // Tenant Profile Editor State (auto-restores paused in-progress registration)
  const td = initialDraft?.tenant || {};
  const hasSavedTenantDraft = Boolean(
    td.fullName || td.nationalId || td.idIssuePlace || td.religionAR || td.addressAR || td.phone || td.email
  );
  const hasSavedContractDraft = Boolean(
    cd.hasEdits && (cd.wasOpen || cd.tenantNameAR || cd.tenantNationalId || cd.unitAddressAR || cd.monthlyRent !== '0')
  );

  const [editingTenant, setEditingTenant] = useState<TenantProfile | null>(() => {
    const tid = td.editingTenantId;
    return tid ? (tenants.find(t => t.id === tid) || null) : null;
  });
  const [showTenantForm, setShowTenantForm] = useState<boolean>(() => Boolean(td.wasOpen && hasSavedTenantDraft));
  const [savingTenant, setSavingTenant] = useState(false);
  const [tenantError, setTenantError] = useState<string>('');
  const [confirmDeleteTenantId, setConfirmDeleteTenantId] = useState<string | null>(null);
  const [tFullName, setTFullName] = useState<string>(td.fullName || '');
  const [tNationalId, setTNationalId] = useState<string>(td.nationalId || '');
  const [tIdIssuePlace, setTIdIssuePlace] = useState<string>(td.idIssuePlace || '');
  const [tNationalityAR, setTNationalityAR] = useState<string>(td.nationalityAR || 'مصري الجنسية');
  const [tReligionAR, setTReligionAR] = useState<string>(td.religionAR || '');
  const [tAddressAR, setTAddressAR] = useState<string>(td.addressAR || '');
  const [tPhone, setTPhone] = useState<string>(td.phone || '');
  const [tEmail, setTEmail] = useState<string>(td.email || '');
  const [contractDraftEdits, setContractDraftEdits] = useState<boolean>(() => Boolean(hasSavedContractDraft));

  // Sync propertyRole & language dynamically
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncRoleAndLang = () => {
      setPropertyRole(getActivePropertyRole());
      setAppLang(getAppLang());
    };
    window.addEventListener('forecaster:property-role-changed', syncRoleAndLang);
    window.addEventListener('forecaster:auth-changed', syncRoleAndLang);
    window.addEventListener('forecaster:lang-changed', syncRoleAndLang);
    window.addEventListener('storage', syncRoleAndLang);
    return () => {
      window.removeEventListener('forecaster:property-role-changed', syncRoleAndLang);
      window.removeEventListener('forecaster:auth-changed', syncRoleAndLang);
      window.removeEventListener('forecaster:lang-changed', syncRoleAndLang);
      window.removeEventListener('storage', syncRoleAndLang);
    };
  }, []);

  // Build snapshot & persist drafts (debounced + immediate flush on blur/unmount)
  const buildDraftPayload = () => {
    const hasTenantValues = Boolean(
      tFullName.trim() ||
        tNationalId.trim() ||
        tIdIssuePlace.trim() ||
        tReligionAR.trim() ||
        tAddressAR.trim() ||
        tPhone.trim() ||
        tEmail.trim()
    );
    return {
      tenant: hasTenantValues
        ? {
            wasOpen: showTenantForm,
            editingTenantId: editingTenant?.id || null,
            fullName: tFullName,
            nationalId: tNationalId,
            idIssuePlace: tIdIssuePlace,
            nationalityAR: tNationalityAR,
            religionAR: tReligionAR,
            addressAR: tAddressAR,
            phone: tPhone,
            email: tEmail,
            updatedAt: new Date().toISOString()
          }
        : null,
      landlord: lpDirty ? { dirty: true, form: lpForm, updatedAt: new Date().toISOString() } : null,
      contract:
        showBuilder || contractDraftEdits
          ? {
              hasEdits: true,
              wasOpen: showBuilder,
              editingContractId: editingContract?.id || null,
              selectedPropertyId,
              selectedTenantId,
              selectedTenantIds,
              coTenantSnapshots,
              contractStatus,
              contractDate,
              contractDay,
              contractTime,
              notaryOffice,
              notaryOfficial,
              startDate,
              endDate,
              leaseDuration,
              terminationNoticePeriod,
              lateGracePeriod,
              landlordNameAR,
              landlordNationalId,
              landlordNationalityAR,
              landlordReligionAR,
              landlordAddressAR,
              landlordInstapayPhone,
              tenantNameAR,
              tenantNationalId,
              tenantIdIssuePlace,
              tenantNationalityAR,
              tenantReligionAR,
              tenantAddressAR,
              tenantPhone,
              tenantEmail,
              unitCode,
              unitNumber,
              floorNumber,
              unitAddressAR,
              usagePurposeAR,
              monthlyRent,
              monthlyRentWords,
              securityDeposit,
              securityDepositWords,
              currency,
              taxRate,
              taxPaidBy,
              contractRole,
              frequency,
              nextPaymentDate,
              alertDays,
              documentLink,
              notes,
              inventoryText,
              updatedAt: new Date().toISOString()
            }
          : null
    };
  };

  const draftBuilderRef = useRef<() => ReturnType<typeof buildDraftPayload>>(buildDraftPayload);
  draftBuilderRef.current = buildDraftPayload;

  const persistWorkspaceDraftNow = () => {
    if (typeof window === 'undefined') return;
    try {
      const storage = user?.isDemo ? window.sessionStorage : window.localStorage;
      const next = draftBuilderRef.current();
      if (!next.tenant && !next.landlord && !next.contract) {
        storage.removeItem(draftStorageKey);
      } else {
        storage.setItem(draftStorageKey, JSON.stringify(next));
      }
    } catch {
      // ignore quota/storage errors
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      persistWorkspaceDraftNow();
    }, 220);
    return () => {
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    showTenantForm,
    editingTenant,
    tFullName,
    tNationalId,
    tIdIssuePlace,
    tNationalityAR,
    tReligionAR,
    tAddressAR,
    tPhone,
    tEmail,
    lpDirty,
    lpForm,
    showBuilder,
    contractDraftEdits,
    editingContract,
    selectedPropertyId,
    selectedTenantIds,
    coTenantSnapshots,
    contractStatus,
    contractDate,
    contractDay,
    contractTime,
    notaryOffice,
    notaryOfficial,
    startDate,
    endDate,
    leaseDuration,
    terminationNoticePeriod,
    lateGracePeriod,
    landlordNameAR,
    landlordNationalId,
    landlordNationalityAR,
    landlordReligionAR,
    landlordAddressAR,
    landlordInstapayPhone,
    tenantNameAR,
    tenantNationalId,
    tenantIdIssuePlace,
    tenantNationalityAR,
    tenantReligionAR,
    tenantAddressAR,
    tenantPhone,
    tenantEmail,
    unitCode,
    unitNumber,
    floorNumber,
    unitAddressAR,
    usagePurposeAR,
    monthlyRent,
    monthlyRentWords,
    securityDeposit,
    securityDepositWords,
    currency,
    taxRate,
    taxPaidBy,
    contractRole,
    frequency,
    nextPaymentDate,
    alertDays,
    documentLink,
    notes,
    inventoryText
  ]);

  // Flush synchronously before unmount (tab switch) or mobile pagehide
  useEffect(() => {
    const onPageHide = () => persistWorkspaceDraftNow();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      persistWorkspaceDraftNow();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftStorageKey]);

  const clearTenantDraft = () => {
    setEditingTenant(null);
    setTenantError('');
    setTFullName('');
    setTNationalId('');
    setTIdIssuePlace('');
    setTNationalityAR('مصري الجنسية');
    setTReligionAR('');
    setTAddressAR('');
    setTPhone('');
    setTEmail('');
    setShowTenantForm(false);
    if (typeof window !== 'undefined') {
      try {
        const storage = user?.isDemo ? window.sessionStorage : window.localStorage;
        const cur = readWorkspaceDraft() || {};
        delete cur.tenant;
        if (!cur.landlord && !cur.contract) storage.removeItem(draftStorageKey);
        else storage.setItem(draftStorageKey, JSON.stringify(cur));
      } catch {}
    }
  };

  const clearContractDraft = () => {
    setContractDraftEdits(false);
    setShowBuilder(false);
    if (typeof window !== 'undefined') {
      try {
        const storage = user?.isDemo ? window.sessionStorage : window.localStorage;
        const cur = readWorkspaceDraft() || {};
        delete cur.contract;
        if (!cur.tenant && !cur.landlord) storage.removeItem(draftStorageKey);
        else storage.setItem(draftStorageKey, JSON.stringify(cur));
      } catch {}
    }
  };

  // Master Terms & Conditions Editor State
  const [tplDraft, setTplDraft] = useState<LeaseContractTemplate>(contractTemplate);
  const [savingTpl, setSavingTpl] = useState(false);
  const [confirmResetTpl, setConfirmResetTpl] = useState(false);
  const [activeClauseId, setActiveClauseId] = useState<string>(contractTemplate.clauses[0]?.id || '');
  const clauseTextRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  useEffect(() => {
    setTplDraft(contractTemplate);
    if (!contractTemplate.clauses.some(c => c.id === activeClauseId)) {
      setActiveClauseId(contractTemplate.clauses[0]?.id || '');
    }
  }, [contractTemplate, activeClauseId]);

  useEffect(() => {
    if (!selectedContractId && contracts.length > 0) {
      setSelectedContractId(contracts[0].id);
    } else if (selectedContractId && !contracts.some(c => c.id === selectedContractId)) {
      setSelectedContractId(contracts[0]?.id || '');
    }
  }, [contracts, selectedContractId]);

  const applyLandlordDefaults = () => {
    const src = hydratedLandlord;
    setLandlordNameAR(src.nameAR || src.nameEN || '');
    setLandlordNationalId(src.nationalId || '');
    setLandlordNationalityAR(src.nationalityAR || 'مصري الجنسية');
    setLandlordReligionAR(src.religionAR || '');
    setLandlordAddressAR(src.addressAR || '');
    setLandlordInstapayPhone(src.instapayPhone || src.contactPhone || '');
  };

  const toTenantSnapshot = (t: TenantProfile): ContractTenantSnapshot => ({
    id: t.id,
    nameAR: t.fullName || '',
    nationalId: t.nationalId || '',
    idIssuePlace: t.idIssuePlace || '',
    nationalityAR: t.nationalityAR || 'مصري الجنسية',
    religionAR: t.religionAR || '',
    addressAR: t.addressAR || '',
    phone: t.phone || '',
    email: t.email || ''
  });

  const applyPersonalIdToTenantFields = () => {
    const personal = loadPersonalRentalIdentity(user?.id, user?.email, user?.isDemo) || lpForm;
    setSelectedTenantIds([]);
    setCoTenantSnapshots([]);
    setTenantNameAR(personal.nameAR || personal.nameEN || '');
    setTenantNationalId(personal.nationalId || '');
    setTenantIdIssuePlace((personal as any).idIssuePlace || '');
    setTenantNationalityAR(personal.nationalityAR || 'مصري الجنسية');
    setTenantReligionAR(personal.religionAR || '');
    setTenantAddressAR(personal.addressAR || '');
    setTenantPhone(personal.contactPhone || personal.instapayPhone || '');
    setTenantEmail(personal.contactEmail || user?.email || '');
  };

  const applyTenantSelectionList = (
    ids: string[],
    options?: { clearManualWhenEmpty?: boolean; overrideTenants?: TenantProfile[] }
  ) => {
    const sourceTenants = options?.overrideTenants || tenants;
    const seen = new Set<string>();
    const cleanIds = ids
      .map(id => String(id || '').trim())
      .filter(id => {
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      });
    setSelectedTenantIds(cleanIds);

    const nextSnapshots: ContractTenantSnapshot[] = [];
    cleanIds.forEach(id => {
      const found = sourceTenants.find(t => t.id === id);
      if (found) {
        nextSnapshots.push(toTenantSnapshot(found));
      } else {
        const existingSnap = coTenantSnapshots.find(s => s.id === id);
        if (existingSnap) nextSnapshots.push(existingSnap);
      }
    });
    setCoTenantSnapshots(nextSnapshots);

    const primary = nextSnapshots[0];
    if (primary) {
      setTenantNameAR(primary.nameAR || '');
      setTenantNationalId(primary.nationalId || '');
      setTenantIdIssuePlace(primary.idIssuePlace || '');
      setTenantNationalityAR(primary.nationalityAR || 'مصري الجنسية');
      setTenantReligionAR(primary.religionAR || '');
      setTenantAddressAR(primary.addressAR || '');
      setTenantPhone(primary.phone || '');
      setTenantEmail(primary.email || '');
    } else if (options?.clearManualWhenEmpty) {
      setTenantNameAR('');
      setTenantNationalId('');
      setTenantIdIssuePlace('');
      setTenantNationalityAR('مصري الجنسية');
      setTenantReligionAR('');
      setTenantAddressAR('');
      setTenantPhone('');
      setTenantEmail('');
    }
  };

  const applyTenantSelection = (t: TenantProfile | undefined) => {
    if (!t) {
      applyTenantSelectionList([], { clearManualWhenEmpty: true });
      return;
    }
    applyTenantSelectionList([t.id]);
  };

  const toggleTenantCheckbox = (t: TenantProfile) => {
    setContractDraftEdits(true);
    const exists = selectedTenantIds.includes(t.id);
    const nextIds = exists
      ? selectedTenantIds.filter(id => id !== t.id)
      : [...selectedTenantIds, t.id];
    applyTenantSelectionList(nextIds, { clearManualWhenEmpty: exists && nextIds.length === 0 });
  };

  const applyPropertySelection = (prop: PropertyUnit | undefined) => {
    if (!prop) {
      setSelectedPropertyId('');
      return;
    }
    setSelectedPropertyId(prop.id);
    setUnitCode(prop.code || '');
    setUnitNumber(prop.unitNumber || prop.code || '');
    setFloorNumber(prop.floorNumber || 'الأول');
    setUnitAddressAR(prop.addressAR || prop.addressEN || '');
    setUsagePurposeAR(prop.usagePurposeAR || 'كسكن عائلي');
    const rentVal = Number(prop.monthlyRent || 0);
    const depVal = prop.defaultSecurityDeposit !== undefined ? Number(prop.defaultSecurityDeposit) : rentVal;
    const curr = prop.currency || 'EGP';
    const currWord = currencyToArabicWord(curr);
    setCurrency(curr);
    setMonthlyRent(String(rentVal));
    setMonthlyRentWords(numberToArabicWords(rentVal, currWord));
    setSecurityDeposit(String(depVal));
    setSecurityDepositWords(numberToArabicWords(depVal, currWord));
    setInventoryText((prop.inventoryItems || []).join('\n'));

    const candidateIds = Array.isArray(prop.tenantIds) && prop.tenantIds.length > 0
      ? prop.tenantIds
      : (prop.tenantId ? [prop.tenantId] : []);
    const matchedTenants = candidateIds
      .map(id => tenants.find(t => t.id === id))
      .filter((t): t is TenantProfile => Boolean(t));

    if (matchedTenants.length > 0) {
      applyTenantSelectionList(matchedTenants.map(t => t.id));
    } else if (prop.tenantNationalId) {
      const matchedByNid = tenants.find(t => t.nationalId === prop.tenantNationalId);
      if (matchedByNid) {
        applyTenantSelectionList([matchedByNid.id]);
      } else {
        setSelectedTenantIds([]);
        setCoTenantSnapshots([]);
        setTenantNameAR(prop.tenantName || '');
        setTenantNationalId(prop.tenantNationalId || '');
        setTenantIdIssuePlace(prop.tenantIdIssuePlace || '');
        setTenantNationalityAR(prop.tenantNationalityAR || 'مصري الجنسية');
        setTenantReligionAR(prop.tenantReligionAR || '');
        setTenantAddressAR(prop.tenantAddressAR || '');
        setTenantPhone(prop.tenantPhone || '');
        setTenantEmail(prop.tenantEmail || '');
      }
    } else if (prop.tenantName) {
      setSelectedTenantIds([]);
      setCoTenantSnapshots([]);
      setTenantNameAR(prop.tenantName || '');
      setTenantNationalId(prop.tenantNationalId || '');
      setTenantIdIssuePlace(prop.tenantIdIssuePlace || '');
      setTenantNationalityAR(prop.tenantNationalityAR || 'مصري الجنسية');
      setTenantReligionAR(prop.tenantReligionAR || '');
      setTenantAddressAR(prop.tenantAddressAR || '');
      setTenantPhone(prop.tenantPhone || '');
      setTenantEmail(prop.tenantEmail || '');
    }
  };

  const openNewContractBuilder = (seedProperty?: PropertyUnit | null) => {
    const today = new Date().toISOString().slice(0, 10);
    const oneYearEnd = addOneYearMinusOneDay(today);
    setEditingContract(null);
    setContractDraftEdits(true);
    setContractStatus('Active');
    setContractDate(today);
    setContractDay(getArabicWeekday(today));
    setContractTime('');
    setNotaryOffice(contractTemplate.defaultNotaryOffice || '');
    setNotaryOfficial(contractTemplate.defaultNotaryOfficial || 'موثق العقود بالمكتب المذكور.');
    setStartDate(today);
    setEndDate(oneYearEnd);
    setLeaseDuration(computeLeaseDurationAR(today, oneYearEnd));
    setTerminationNoticePeriod(contractTemplate.terminationNoticePeriod || 'شهر');
    setLateGracePeriod(contractTemplate.lateGracePeriod || 'أسبوع');
    setTaxRate('0');
    setTaxPaidBy('landlord');
    setContractRole(propertyRole === 'tenant' ? 'tenant' : propertyRole === 'landlord' ? 'landlord' : '');
    setFrequency('Monthly');
    setNextPaymentDate('');
    setAlertDays('60');
    setDocumentLink('');
    setNotes('');
    setDraftClauses(JSON.parse(JSON.stringify(contractTemplate.clauses)));
    setShowBuilderClauses(false);
    if (propertyRole === 'tenant') {
      // Under Tenant mode, user's own personal ID fills Second Party (Tenant) while Landlord stays scoped to the lease record
      setLandlordNameAR('');
      setLandlordNationalId('');
      setLandlordNationalityAR('مصري الجنسية');
      setLandlordReligionAR('');
      setLandlordAddressAR('');
      setLandlordInstapayPhone('');
    } else {
      applyLandlordDefaults();
    }

    const targetProp = seedProperty || properties[0];
    if (targetProp) {
      applyPropertySelection(targetProp);
    } else {
      setSelectedPropertyId('');
      if (propertyRole === 'tenant') {
        applyPersonalIdToTenantFields();
      } else if (tenants[0]) {
        applyTenantSelection(tenants[0]);
      } else {
        applyTenantSelectionList([], { clearManualWhenEmpty: true });
      }
    }
    setSubTab('contracts');
    setShowBuilder(true);
  };

  useEffect(() => {
    if (triggerCreateNonce && triggerCreateNonce > 0) {
      openNewContractBuilder(preselectedProperty);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [triggerCreateNonce]);

  useEffect(() => {
    if (requestedSubTab && requestedSubTab.nonce > 0) {
      setSubTab(requestedSubTab.subTab);
    }
  }, [requestedSubTab]);

  useEffect(() => {
    if (!focusContractId || !focusContractId.nonce) return;
    setSubTab('contracts');
    const match =
      (focusContractId.id && contracts.find(c => c.id === focusContractId.id)) ||
      (focusContractId.propertyId && contracts.find(c => c.propertyId === focusContractId.propertyId)) ||
      (focusContractId.tenantName &&
        contracts.find(c =>
          String(c.tenantSnapshot?.nameAR || '')
            .toLowerCase()
            .includes(String(focusContractId.tenantName || '').toLowerCase())
        ));
    if (match) {
      setSelectedContractId(match.id);
    }
  }, [focusContractId, contracts]);

  useEffect(() => {
    if (!draftFromMainContract || !draftFromMainContract.nonce || !canCreate) return;
    const matchedProp =
      (draftFromMainContract.propertyId && properties.find(p => p.id === draftFromMainContract.propertyId)) ||
      (draftFromMainContract.propertyName &&
        properties.find(p =>
          String(p.nameEN || '')
            .toLowerCase()
            .includes(String(draftFromMainContract.propertyName || '').toLowerCase())
        )) ||
      null;
    openNewContractBuilder(matchedProp);
    if (draftFromMainContract.tenantName) setTenantNameAR(draftFromMainContract.tenantName);
    if (draftFromMainContract.tenantPhone) setTenantPhone(draftFromMainContract.tenantPhone);
    if (draftFromMainContract.tenantEmail) setTenantEmail(draftFromMainContract.tenantEmail);
    if (draftFromMainContract.propertyName && !matchedProp) {
      setUnitAddressAR(draftFromMainContract.propertyName);
      setUnitCode(draftFromMainContract.propertyName.slice(0, 12).toUpperCase());
    }
    if (draftFromMainContract.startDate) {
      setStartDate(draftFromMainContract.startDate);
      setContractDate(draftFromMainContract.startDate);
      setContractDay(getArabicWeekday(draftFromMainContract.startDate));
    }
    if (draftFromMainContract.endDate) {
      setEndDate(draftFromMainContract.endDate);
    }
    if (draftFromMainContract.startDate && draftFromMainContract.endDate) {
      setLeaseDuration(computeLeaseDurationAR(draftFromMainContract.startDate, draftFromMainContract.endDate));
    }
    if (typeof draftFromMainContract.monthlyRent === 'number' && draftFromMainContract.monthlyRent > 0) {
      setMonthlyRent(String(draftFromMainContract.monthlyRent));
      setMonthlyRentWords(numberToArabicWords(draftFromMainContract.monthlyRent, 'جنيه'));
    }
    if (typeof draftFromMainContract.securityDeposit === 'number' && draftFromMainContract.securityDeposit >= 0) {
      setSecurityDeposit(String(draftFromMainContract.securityDeposit));
      setSecurityDepositWords(numberToArabicWords(draftFromMainContract.securityDeposit, 'جنيه'));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftFromMainContract]);

  const openEditContractBuilder = (ctr: LeaseContractRecord) => {
    setEditingContract(ctr);
    setSelectedPropertyId(ctr.propertyId || '');
    const initTenantIds = Array.isArray(ctr.tenantIds) && ctr.tenantIds.length > 0
      ? ctr.tenantIds.filter(Boolean)
      : (ctr.tenantId ? [ctr.tenantId] : []);
    setSelectedTenantIds(initTenantIds);
    const initSnapshots: ContractTenantSnapshot[] =
      Array.isArray(ctr.tenantSnapshots) && ctr.tenantSnapshots.length > 0
        ? ctr.tenantSnapshots
        : initTenantIds.length > 0
        ? initTenantIds.map((id, idx) => {
            const matched = tenants.find(t => t.id === id);
            if (matched) return toTenantSnapshot(matched);
            return idx === 0
              ? { id, ...ctr.tenantSnapshot }
              : {
                  id,
                  nameAR: '',
                  nationalId: '',
                  idIssuePlace: '',
                  nationalityAR: 'مصري الجنسية',
                  religionAR: '',
                  addressAR: '',
                  phone: '',
                  email: ''
                };
          })
        : (ctr.tenantSnapshot?.nameAR || ctr.tenantSnapshot?.nationalId
            ? [{ ...ctr.tenantSnapshot }]
            : []);
    setCoTenantSnapshots(initSnapshots);
    setContractStatus(ctr.status);
    setContractDate(ctr.contractDate);
    setContractDay(ctr.contractDay);
    setContractTime(ctr.contractTime || '');
    setNotaryOffice(ctr.notaryOffice || '');
    setNotaryOfficial(ctr.notaryOfficial || '');
    setStartDate(ctr.startDate);
    setEndDate(ctr.endDate);
    setLeaseDuration(ctr.leaseDuration);
    setTerminationNoticePeriod(ctr.terminationNoticePeriod);
    setLateGracePeriod(ctr.lateGracePeriod);

    setLandlordNameAR(ctr.landlordSnapshot.nameAR);
    setLandlordNationalId(ctr.landlordSnapshot.nationalId);
    setLandlordNationalityAR(ctr.landlordSnapshot.nationalityAR);
    setLandlordReligionAR(ctr.landlordSnapshot.religionAR);
    setLandlordAddressAR(ctr.landlordSnapshot.addressAR);
    setLandlordInstapayPhone(ctr.landlordSnapshot.instapayPhone);

    const primarySnap = initSnapshots[0] || ctr.tenantSnapshot;
    setTenantNameAR(primarySnap.nameAR);
    setTenantNationalId(primarySnap.nationalId);
    setTenantIdIssuePlace(primarySnap.idIssuePlace);
    setTenantNationalityAR(primarySnap.nationalityAR);
    setTenantReligionAR(primarySnap.religionAR);
    setTenantAddressAR(primarySnap.addressAR);
    setTenantPhone(primarySnap.phone);
    setTenantEmail(primarySnap.email);

    setUnitCode(ctr.unitSnapshot.unitCode);
    setUnitNumber(ctr.unitSnapshot.unitNumber);
    setFloorNumber(ctr.unitSnapshot.floorNumber);
    setUnitAddressAR(ctr.unitSnapshot.addressAR);
    setUsagePurposeAR(ctr.unitSnapshot.usagePurposeAR);
    setMonthlyRent(String(ctr.unitSnapshot.monthlyRent));
    setMonthlyRentWords(ctr.unitSnapshot.monthlyRentWords);
    setSecurityDeposit(String(ctr.unitSnapshot.securityDeposit));
    setSecurityDepositWords(ctr.unitSnapshot.securityDepositWords);
    setCurrency(ctr.unitSnapshot.currency);
    setTaxRate(String(ctr.taxRate ?? 0));
    setTaxPaidBy(ctr.taxPaidBy === 'tenant' ? 'tenant' : 'landlord');
    setContractRole(ctr.contractRole === 'landlord' || ctr.contractRole === 'tenant' ? ctr.contractRole : '');
    setFrequency(
      ctr.frequency === 'Quarterly' || ctr.frequency === 'Semi-Annual' || ctr.frequency === 'Annual'
        ? ctr.frequency
        : 'Monthly'
    );
    setNextPaymentDate(ctr.nextPaymentDate || '');
    setAlertDays(String(ctr.alertDays ?? 60));
    setDocumentLink(ctr.documentLink || '');
    setNotes(ctr.notes || '');
    setInventoryText((ctr.inventoryItems || []).join('\n'));
    setDraftClauses(JSON.parse(JSON.stringify(ctr.clauses || contractTemplate.clauses)));
    setShowBuilderClauses(false);
    setShowBuilder(true);
  };

  const handleSaveContract = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingContract(true);
    try {
      const primarySnapshot: ContractTenantSnapshot = {
        ...(selectedTenantIds[0] ? { id: selectedTenantIds[0] } : {}),
        nameAR: tenantNameAR,
        nationalId: tenantNationalId,
        idIssuePlace: tenantIdIssuePlace,
        nationalityAR: tenantNationalityAR,
        religionAR: tenantReligionAR,
        addressAR: tenantAddressAR,
        phone: tenantPhone,
        email: tenantEmail
      };

      let finalTenantSnapshots: ContractTenantSnapshot[] = [];
      if (selectedTenantIds.length > 0) {
        finalTenantSnapshots = selectedTenantIds.map((id, idx) => {
          if (idx === 0) return { ...primarySnapshot, id };
          const fromRegistry = tenants.find(t => t.id === id);
          if (fromRegistry) return toTenantSnapshot(fromRegistry);
          const fromState = coTenantSnapshots.find(s => s.id === id);
          return (
            fromState || {
              id,
              nameAR: '',
              nationalId: '',
              idIssuePlace: '',
              nationalityAR: 'مصري الجنسية',
              religionAR: '',
              addressAR: '',
              phone: '',
              email: ''
            }
          );
        });
      } else if (tenantNameAR || tenantNationalId || tenantPhone) {
        finalTenantSnapshots = [primarySnapshot];
      }

      const payload: Partial<LeaseContractRecord> = {
        propertyId: selectedPropertyId,
        tenantId: selectedTenantIds[0] || selectedTenantId || '',
        tenantIds: selectedTenantIds,
        status: contractStatus,
        contractDay,
        contractDate,
        contractTime,
        notaryOffice,
        notaryOfficial,
        headerTitleAR: contractTemplate.headerTitleAR,
        headerSubtitleAR: contractTemplate.headerSubtitleAR,
        legalNoticeAR: contractTemplate.legalNoticeAR,
        lawReferenceAR: contractTemplate.lawReferenceAR,
        preambleAR: contractTemplate.preambleAR,
        landlordSnapshot: {
          nameAR: landlordNameAR,
          nationalId: landlordNationalId,
          nationalityAR: landlordNationalityAR,
          religionAR: landlordReligionAR,
          addressAR: landlordAddressAR,
          phone: landlord.contactPhone || landlordInstapayPhone,
          instapayPhone: landlordInstapayPhone
        },
        tenantSnapshot: primarySnapshot,
        tenantSnapshots: finalTenantSnapshots,
        unitSnapshot: {
          unitCode,
          unitNumber,
          floorNumber,
          addressAR: unitAddressAR,
          usagePurposeAR,
          monthlyRent: Number(monthlyRent) || 0,
          monthlyRentWords,
          securityDeposit: Number(securityDeposit) || 0,
          securityDepositWords,
          currency
        },
        startDate,
        endDate,
        leaseDuration,
        terminationNoticePeriod,
        lateGracePeriod,
        taxRate: Math.min(100, Math.max(0, Number(taxRate) || 0)),
        taxPaidBy,
        contractRole,
        frequency,
        nextPaymentDate: nextPaymentDate.trim() || undefined,
        alertDays: parseInt(alertDays, 10) || 60,
        documentLink: documentLink.trim() || undefined,
        notes: notes.trim() || undefined,
        renewalDecision: editingContract?.renewalDecision,
        inventoryItems: inventoryText
          .split('\n')
          .map(line => line.trim())
          .filter(Boolean),
        clauses: draftClauses
      };

      const userScope = user ? { id: user.id, email: user.email, isDemo: Boolean(user.isDemo) } : undefined;
      if (editingContract) {
        if (!canEdit) {
          onNotify('error', 'Read-only viewer role cannot update lease contracts directly. Submit a change request instead.');
          return;
        }
        const res = await propertyApi.updateContract(token, editingContract.id, payload, userScope);
        onContractUpdated(res.contract);
        setSelectedContractId(res.contract.id);
        onNotify('success', `Updated lease contract ${res.contract.contractNumber}.`);
      } else {
        if (!canCreate) {
          onNotify('error', 'Read-only viewer role cannot create lease contracts directly. Submit a change request instead.');
          return;
        }
        const res = await propertyApi.createContract(token, payload, userScope);
        onContractCreated(res.contract);
        setSelectedContractId(res.contract.id);
        onNotify('success', `Generated auto-filled contract ${res.contract.contractNumber}.`);
      }
      clearContractDraft();
    } catch (err: any) {
      onNotify('error', err?.message || 'Failed to save lease contract.');
    } finally {
      setSavingContract(false);
    }
  };

  const handleDeleteContract = async (id: string) => {
    if (!canEdit) {
      onNotify('error', 'Read-only viewer role cannot delete lease contracts directly.');
      return;
    }
    try {
      const userScope = user ? { id: user.id, email: user.email, isDemo: Boolean(user.isDemo) } : undefined;
      await propertyApi.deleteContract(token, id, userScope);
      onContractDeleted(id);
      setConfirmDeleteContractId(null);
      onNotify('success', 'Lease contract deleted.');
    } catch (err: any) {
      onNotify('error', err?.message || 'Unable to delete lease contract.');
    }
  };

  const handlePrintContract = () => {
    if (typeof document === 'undefined') return;
    document.body.dataset.printTarget = 'contract';
    const cleanup = () => {
      delete document.body.dataset.printTarget;
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    window.setTimeout(cleanup, 1500);
  };

  const handleSaveLandlordProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setLandlordError('');
    if (!canSaveIdentityLocally) {
      const msg =
        appLang === 'ar'
          ? 'صلاحية المشاهدة فقط لا تسمح بتعديل بيانات الهوية.'
          : 'Read-only viewer role cannot modify landlord profile directly.';
      setLandlordError(msg);
      onNotify('error', msg);
      return;
    }

    const cleanNameAR = String(lpForm.nameAR || '').trim();
    const cleanNameEN = String(lpForm.nameEN || '').trim();
    const cleanNationalId = String(lpForm.nationalId || '').trim();
    if (!cleanNameAR && !cleanNameEN) {
      const msg =
        appLang === 'ar'
          ? 'يرجى إدخال الاسم القانوني للمالك/المؤجر قبل الحفظ.'
          : 'Landlord Legal Name (AR or EN) is required before activating your ID.';
      setLandlordError(msg);
      onNotify('error', msg);
      return;
    }
    if (!cleanNationalId) {
      const msg =
        appLang === 'ar'
          ? 'الرقم القومي مطلوب لإتمام التسجيل وتفعيل الهوية.'
          : 'National ID is required to complete registration and mark the profile Active.';
      setLandlordError(msg);
      onNotify('error', msg);
      return;
    }

    const cleanPayload: LandlordProfile = {
      ...lpForm,
      nameAR: cleanNameAR || cleanNameEN,
      nameEN: cleanNameEN || cleanNameAR,
      nationalId: cleanNationalId,
      status: 'active'
    };

    setSavingLandlord(true);
    try {
      const scope = { id: user?.id, email: user?.email, isDemo: Boolean(user?.isDemo) };
      const res = await propertyApi.updateLandlord(token, cleanPayload, scope);
      const nextLandlord = hydrateLandlordWithPersonalId(
        {
          ...cleanPayload,
          ...res.landlord,
          nationalId: res.landlord?.nationalId || cleanNationalId,
          status: resolveLandlordRegistrationStatus({ ...cleanPayload, ...res.landlord })
        },
        user?.id,
        user?.email,
        user?.isDemo
      );
      const savedPersonal = savePersonalRentalIdentity(nextLandlord, user?.id, user?.email, user?.isDemo);

      // Update React in-memory state & clear draft immediately without waiting on network
      onLandlordUpdated({ ...nextLandlord, status: 'active' });
      setLpForm({ ...nextLandlord, status: 'active' });
      setLpDirty(false);
      setLandlordError('');

      if (typeof window !== 'undefined') {
        try {
          const storage = user?.isDemo ? window.sessionStorage : window.localStorage;
          const cur = readWorkspaceDraft() || {};
          delete cur.landlord;
          if (!cur.tenant && !cur.contract) storage.removeItem(draftStorageKey);
          else storage.setItem(draftStorageKey, JSON.stringify(cur));
        } catch {}
      }

      // Background mirror onto auth user profile (non-blocking)
      if (!user?.isDemo && token && token !== 'demo' && token !== '__demo_memory__') {
        fetch('/api/auth/profile', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-User-Email': user?.email || ''
          },
          body: JSON.stringify({ personalRentalId: savedPersonal })
        }).catch(() => {});
      }

      onNotify(
        'success',
        appLang === 'ar'
          ? 'تم حفظ الهوية الشخصية وتفعيل ملف المؤجر بنجاح.'
          : 'Saved Landlord National ID & personal profile (Active).'
      );
    } catch (err: any) {
      const msg = err?.message || 'Failed to save Landlord profile.';
      setLandlordError(msg);
      onNotify('error', msg);
    } finally {
      setSavingLandlord(false);
    }
  };

  const openAddTenant = () => {
    setTenantError('');
    const existing = readWorkspaceDraft()?.tenant;
    const isPausedNew = existing && !existing.editingTenantId && Boolean(
      existing.fullName || existing.nationalId || existing.idIssuePlace || existing.religionAR || existing.addressAR || existing.phone || existing.email
    );
    setEditingTenant(null);
    if (isPausedNew) {
      setTFullName(existing.fullName || '');
      setTNationalId(existing.nationalId || '');
      setTIdIssuePlace(existing.idIssuePlace || '');
      setTNationalityAR(existing.nationalityAR || 'مصري الجنسية');
      setTReligionAR(existing.religionAR || '');
      setTAddressAR(existing.addressAR || '');
      setTPhone(existing.phone || '');
      setTEmail(existing.email || '');
    } else {
      setTFullName('');
      setTNationalId('');
      setTIdIssuePlace('');
      setTNationalityAR('مصري الجنسية');
      setTReligionAR('');
      setTAddressAR('');
      setTPhone('');
      setTEmail('');
    }
    setShowTenantForm(true);
  };

  const openEditTenant = (t: TenantProfile) => {
    setTenantError('');
    setEditingTenant(t);
    setTFullName(t.fullName);
    setTNationalId(t.nationalId);
    setTIdIssuePlace(t.idIssuePlace);
    setTNationalityAR(t.nationalityAR);
    setTReligionAR(t.religionAR);
    setTAddressAR(t.addressAR);
    setTPhone(t.phone);
    setTEmail(t.email);
    setShowTenantForm(true);
  };

  const handleSaveTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    setTenantError('');
    if (!canSaveIdentityLocally) {
      const msg =
        appLang === 'ar'
          ? 'صلاحية المشاهدة فقط لا تسمح بتسجيل بيانات المستأجرين.'
          : 'Read-only viewer role cannot modify tenant records directly.';
      setTenantError(msg);
      onNotify('error', msg);
      return;
    }

    const cleanFullName = tFullName.trim();
    const cleanNationalId = tNationalId.trim();
    if (!cleanFullName) {
      const msg =
        appLang === 'ar'
          ? 'يرجى إدخال الاسم الكامل للمستأجر كما بالبطاقة.'
          : 'Tenant Full Name is required.';
      setTenantError(msg);
      onNotify('error', msg);
      return;
    }
    if (!cleanNationalId) {
      const msg =
        appLang === 'ar'
          ? 'الرقم القومي للمستأجر مطلوب لإتمام التسجيل وتفعيل السجل.'
          : '14-Digit National ID is required to complete tenant registration.';
      setTenantError(msg);
      onNotify('error', msg);
      return;
    }

    setSavingTenant(true);
    try {
      const scope = { id: user?.id, email: user?.email, isDemo: Boolean(user?.isDemo) };
      const payload: Partial<TenantProfile> = {
        fullName: cleanFullName,
        nationalId: cleanNationalId,
        idIssuePlace: tIdIssuePlace.trim(),
        nationalityAR: tNationalityAR.trim() || 'مصري الجنسية',
        religionAR: tReligionAR.trim(),
        addressAR: tAddressAR.trim(),
        phone: tPhone.trim(),
        email: tEmail.trim(),
        status: 'active'
      };
      if (editingTenant) {
        const res = await propertyApi.updateTenant(token, editingTenant.id, payload, scope);
        const activatedTenant: TenantProfile = {
          ...res.tenant,
          status: resolveTenantRegistrationStatus(res.tenant)
        };
        onTenantUpdated(activatedTenant);
        onNotify(
          'success',
          appLang === 'ar'
            ? `تم تحديث وتفعيل بطاقة المستأجر ${activatedTenant.fullName}.`
            : `Updated tenant National ID record for ${activatedTenant.fullName}.`
        );
      } else {
        const res = await propertyApi.createTenant(token, payload, scope);
        const activatedTenant: TenantProfile = {
          ...res.tenant,
          status: resolveTenantRegistrationStatus(res.tenant)
        };
        onTenantAdded(activatedTenant);
        onNotify(
          'success',
          appLang === 'ar'
            ? `تم تسجيل وتفعيل هوية المستأجر ${activatedTenant.fullName}.`
            : `Registered tenant ${activatedTenant.fullName} (Active).`
        );
      }
      clearTenantDraft();
    } catch (err: any) {
      const msg = err?.message || 'Unable to save tenant National ID record.';
      setTenantError(msg);
      onNotify('error', msg);
    } finally {
      setSavingTenant(false);
    }
  };

  const handleDeleteTenant = async (id: string) => {
    if (!canDeleteTenantLocally) {
      onNotify('error', 'Read-only viewer role cannot delete tenant records directly.');
      return;
    }
    try {
      const scope = { id: user?.id, email: user?.email, isDemo: Boolean(user?.isDemo) };
      await propertyApi.deleteTenant(token, id, scope);
      onTenantDeleted(id);
      setConfirmDeleteTenantId(null);
      onNotify('success', 'Tenant National ID record deleted.');
    } catch (err: any) {
      onNotify('error', err?.message || 'Unable to delete tenant record.');
    }
  };

  const handleSaveMasterTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCustomize) {
      onNotify('error', 'Read-only viewer role cannot modify contract terms directly.');
      return;
    }
    setSavingTpl(true);
    try {
      const res = await propertyApi.updateContractTemplate(token, tplDraft);
      onContractTemplateSaved(res.contractTemplate);
      onNotify('success', 'Master contract terms & conditions saved for all new leases.');
    } catch (err: any) {
      onNotify('error', err?.message || 'Unable to save contract terms & conditions.');
    } finally {
      setSavingTpl(false);
    }
  };

  const insertVariableIntoActiveClause = (varToken: string) => {
    const targetId = activeClauseId || tplDraft.clauses[0]?.id;
    if (!targetId) return;
    const el = clauseTextRefs.current[targetId];
    setTplDraft(prev => ({
      ...prev,
      clauses: prev.clauses.map(c => {
        if (c.id !== targetId) return c;
        if (el && typeof el.selectionStart === 'number') {
          const start = el.selectionStart;
          const end = el.selectionEnd ?? start;
          const nextBody = c.bodyAR.slice(0, start) + varToken + c.bodyAR.slice(end);
          return { ...c, bodyAR: nextBody };
        }
        return { ...c, bodyAR: `${c.bodyAR} ${varToken}` };
      })
    }));
  };

  const addCustomClause = () => {
    const idx = tplDraft.clauses.length + 1;
    const newId = `clause_custom_${Date.now()}`;
    const newClause: ContractClauseItem = {
      id: newId,
      order: idx,
      titleAR: `البند (${idx})`,
      titleEN: `Additional Clause ${idx}`,
      bodyAR: '',
      enabled: true
    };
    setTplDraft(prev => ({ ...prev, clauses: [...prev.clauses, newClause] }));
    setActiveClauseId(newId);
  };

  const resetTemplateDefaults = () => {
    const fresh = createDefaultContractTemplate();
    setTplDraft(fresh);
    setConfirmResetTpl(false);
    setActiveClauseId(fresh.clauses[0]?.id || '');
    onNotify('success', 'Loaded default 17 Egyptian furnished lease clauses (click Save Terms to persist).');
  };

  const selectedContract = useMemo(
    () => contracts.find(c => c.id === selectedContractId) || contracts[0] || null,
    [contracts, selectedContractId]
  );

  // Live preview contract for Master Terms Studio using registered landlord, tenant[0], and property[0]
  const liveTermsSampleContract: LeaseContractRecord = useMemo(() => {
    const p = properties[0];
    const t = tenants[0];
    const rent = Number(p?.monthlyRent || 9000);
    const dep = Number(p?.defaultSecurityDeposit ?? rent);
    const curr = p?.currency || 'EGP';
    const currWord = currencyToArabicWord(curr);
    const today = new Date().toISOString().slice(0, 10);
    const end = addOneYearMinusOneDay(today);
    return {
      id: 'preview_live',
      contractNumber: 'LC-PREVIEW',
      propertyId: p?.id || 'prop_preview',
      tenantId: t?.id || '',
      status: 'Draft',
      contractDay: getArabicWeekday(today),
      contractDate: today,
      contractTime: '',
      notaryOffice: tplDraft.defaultNotaryOffice,
      notaryOfficial: tplDraft.defaultNotaryOfficial,
      headerTitleAR: tplDraft.headerTitleAR,
      headerSubtitleAR: tplDraft.headerSubtitleAR,
      legalNoticeAR: tplDraft.legalNoticeAR,
      lawReferenceAR: tplDraft.lawReferenceAR,
      preambleAR: tplDraft.preambleAR,
      landlordSnapshot: {
        nameAR: lpForm.nameAR || lpForm.nameEN,
        nationalId: lpForm.nationalId || '—',
        nationalityAR: lpForm.nationalityAR || 'مصري الجنسية',
        religionAR: lpForm.religionAR || '',
        addressAR: lpForm.addressAR || '—',
        phone: lpForm.contactPhone || '',
        instapayPhone: lpForm.instapayPhone || lpForm.contactPhone || '—'
      },
      tenantSnapshot: {
        nameAR: t?.fullName || p?.tenantName || 'اسم المستأجر المسجل',
        nationalId: t?.nationalId || p?.tenantNationalId || '—',
        idIssuePlace: t?.idIssuePlace || p?.tenantIdIssuePlace || '',
        nationalityAR: t?.nationalityAR || p?.tenantNationalityAR || 'مصري الجنسية',
        religionAR: t?.religionAR || p?.tenantReligionAR || '',
        addressAR: t?.addressAR || p?.tenantAddressAR || 'عنوان المستأجر المسجل بالبطاقة',
        phone: t?.phone || p?.tenantPhone || '',
        email: t?.email || p?.tenantEmail || ''
      },
      unitSnapshot: {
        unitCode: p?.code || '101',
        unitNumber: p?.unitNumber || p?.code || '101',
        floorNumber: p?.floorNumber || 'الدور المسجل',
        addressAR: p?.addressAR || p?.addressEN || 'عنوان الوحدة المسجلة',
        usagePurposeAR: p?.usagePurposeAR || 'كسكن عائلي',
        monthlyRent: rent,
        monthlyRentWords: numberToArabicWords(rent, currWord),
        securityDeposit: dep,
        securityDepositWords: numberToArabicWords(dep, currWord),
        currency: curr
      },
      startDate: today,
      endDate: end,
      leaseDuration: computeLeaseDurationAR(today, end),
      terminationNoticePeriod: tplDraft.terminationNoticePeriod,
      lateGracePeriod: tplDraft.lateGracePeriod,
      inventoryItems:
        p?.inventoryItems && p.inventoryItems.length > 0
          ? p.inventoryItems
          : STANDARD_FURNISHED_INVENTORY_ITEMS,
      clauses: tplDraft.clauses,
      createdAt: today,
      createdBy: user.name,
      updatedAt: today
    };
  }, [lpForm, properties, tenants, tplDraft, user.name]);

  return (
    <div className="space-y-6">
      {/* Sub-navigation / contextual action bar */}
      {embeddedInRentals ? (
        <div className="no-print bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
            {subTab === 'contracts' && (
              <>
                <FileSignature className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>Registered Bilingual Lease Contracts ({contracts.length})</span>
              </>
            )}
            {subTab === 'parties' && (
              <>
                <IdCard className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>Landlord &amp; Tenant National ID Registry ({tenants.length + 1})</span>
              </>
            )}
            {subTab === 'terms' && (
              <>
                <ScrollText className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>Standard Lease Terms &amp; Conditions ({tplDraft.clauses.length} Clauses)</span>
              </>
            )}
          </div>
          {canCreate && (
            <button
              type="button"
              onClick={() => openNewContractBuilder(null)}
              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Auto-Filled Contract</span>
            </button>
          )}
        </div>
      ) : (
        <div className="no-print bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-3 shadow-sm flex flex-wrap items-center justify-between gap-3">
          {/* Mobile Sub-Tab Dropdown (< 768px only) */}
          <div className="relative md:hidden flex-1 min-w-[200px]">
            <button
              type="button"
              onClick={() => setMobileSubTabOpen(prev => !prev)}
              aria-expanded={mobileSubTabOpen}
              aria-haspopup="listbox"
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-white flex items-center justify-between gap-2 cursor-pointer"
            >
              <span className="flex items-center gap-2 truncate">
                <Menu className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <span className="truncate">
                  {subTab === 'contracts'
                    ? (appLang === 'ar' ? `عقود الإيجار (${contracts.length})` : `Lease Contracts (${contracts.length})`)
                    : subTab === 'parties'
                    ? (appLang === 'ar' ? `سجل الهويات (${tenants.length + 1})` : `National ID Registry (${tenants.length + 1})`)
                    : (appLang === 'ar' ? `البنود والشروط (${tplDraft.clauses.length})` : `Terms & Conditions (${tplDraft.clauses.length} Clauses)`)}
                </span>
              </span>
              <ChevronDown className={`w-4 h-4 text-slate-500 transition-transform ${mobileSubTabOpen ? 'rotate-180' : ''}`} />
            </button>
            {mobileSubTabOpen && (
              <div className="absolute start-0 end-0 top-full mt-1.5 z-40 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-lg p-1.5 space-y-1">
                {(
                  [
                    ['contracts', appLang === 'ar' ? `عقود الإيجار (${contracts.length})` : `Lease Contracts (${contracts.length})`],
                    ['parties', appLang === 'ar' ? `سجل الهويات (${tenants.length + 1})` : `National ID Registry (${tenants.length + 1})`],
                    ['terms', appLang === 'ar' ? `البنود والشروط (${tplDraft.clauses.length})` : `Terms & Conditions (${tplDraft.clauses.length} Clauses)`]
                  ] as const
                ).map(([tabKey, tabLabel]) => (
                  <button
                    key={tabKey}
                    type="button"
                    onClick={() => {
                      setSubTab(tabKey);
                      setMobileSubTabOpen(false);
                    }}
                    className={`w-full text-start px-3 py-2 rounded-lg text-xs font-semibold flex items-center justify-between cursor-pointer ${
                      subTab === tabKey
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                    }`}
                  >
                    <span>{tabLabel}</span>
                    {subTab === tabKey && <span>✓</span>}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Desktop Horizontal Sub-Tabs (unchanged) */}
          <div className="hidden md:flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSubTab('contracts')}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                subTab === 'contracts'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <FileSignature className="w-3.5 h-3.5" />
              <span>Lease Contracts ({contracts.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('parties')}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                subTab === 'parties'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <IdCard className="w-3.5 h-3.5" />
              <span>National ID Registry ({tenants.length + 1})</span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('terms')}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                subTab === 'terms'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <ScrollText className="w-3.5 h-3.5" />
              <span>Terms &amp; Conditions ({tplDraft.clauses.length} Clauses)</span>
            </button>
          </div>

          {canCreate && (
            <button
              type="button"
              onClick={() => openNewContractBuilder(null)}
              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Auto-Filled Contract</span>
            </button>
          )}
        </div>
      )}

      {/* SUB-TAB 1: SAVED CONTRACTS & DOCUMENT VIEW */}
      {subTab === 'contracts' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Contracts List */}
          <div className="no-print xl:col-span-4 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-sm overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Registered Lease Contracts</h3>
                <p className="text-[11px] text-slate-500">Auto-filled from Landlord, Tenant ID &amp; Apartment data</p>
              </div>
            </div>

            {contracts.length === 0 ? (
              <div className="p-8 text-center space-y-3 text-xs">
                <FileSignature className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="font-semibold text-slate-800 dark:text-slate-200">No contracts generated yet</p>
                <p className="text-slate-500">
                  Register your Landlord &amp; Tenant National IDs and Units, then click &ldquo;New Auto-Filled Contract&rdquo;. All entries save automatically and can be exported as JSON anytime.
                </p>
                {canCreate && (
                  <button
                    type="button"
                    onClick={() => openNewContractBuilder(null)}
                    className="px-4 py-2 rounded-xl bg-blue-600 text-white font-semibold cursor-pointer"
                  >
                    Generate First Contract
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {contracts.map(ctr => {
                  const active = selectedContract?.id === ctr.id;
                  return (
                    <div
                      key={ctr.id}
                      onClick={() => setSelectedContractId(ctr.id)}
                      className={`p-4 cursor-pointer transition-colors space-y-1.5 ${
                        active ? 'bg-blue-50/60 dark:bg-blue-950/30' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                          {ctr.contractNumber}
                        </span>
                        <span
                          className={`text-[11px] font-semibold border px-2 py-0.5 rounded ${
                            ctr.status === 'Pending Renewal'
                              ? 'text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30'
                              : ctr.status === 'Expired'
                              ? 'text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800'
                              : ctr.status === 'Terminated'
                              ? 'text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30'
                              : ctr.status === 'Draft'
                              ? 'text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30'
                              : 'text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                          }`}
                        >
                          {ctr.status}
                        </span>
                      </div>
                      <p dir="rtl" className="font-arabic text-xs font-bold text-slate-800 dark:text-slate-200 text-left">
                        {((ctr.tenantSnapshots && ctr.tenantSnapshots.length > 1)
                          ? `المستأجرون (${ctr.tenantSnapshots.length}): ${ctr.tenantSnapshots.map(t => t.nameAR).filter(Boolean).join('، ')}`
                          : `المستأجر: ${ctr.tenantSnapshot.nameAR}`)}
                      </p>
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span>
                          Unit {ctr.unitSnapshot.unitNumber || ctr.unitSnapshot.unitCode}
                        </span>
                        <span className="font-mono tabular-nums">
                          <MaskedValue value={ctr.unitSnapshot.monthlyRent.toLocaleString('en-US')} maskText="••••••" /> {ctr.unitSnapshot.currency}/mo
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums">
                        <span>{ctr.startDate} → {ctr.endDate}</span>
                      </div>

                      {active && canEdit && (
                        <div className="pt-2 flex flex-wrap items-center gap-2" onClick={e => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => openEditContractBuilder(ctr)}
                            className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>Edit Contract</span>
                          </button>

                          {confirmDeleteContractId === ctr.id ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleDeleteContract(ctr.id)}
                                className="px-2.5 py-1 rounded-lg bg-red-600 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Confirm Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteContractId(null)}
                                className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteContractId(ctr.id)}
                              className="px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Printable Contract Sheet */}
          <div className="xl:col-span-8 space-y-4">
            {selectedContract ? (
              <>
                <div className="no-print bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-sm px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs space-y-0.5">
                    <p className="font-bold text-slate-900 dark:text-white">
                      {selectedContract.contractNumber} — {selectedContract.unitSnapshot.unitCode}
                    </p>
                    <p className="text-slate-500">
                      Landlord ID: <span className="font-mono"><MaskedValue value={selectedContract.landlordSnapshot.nationalId || '—'} maskText="••••••••••••••" /></span> ·{' '}
                      {(selectedContract.tenantSnapshots && selectedContract.tenantSnapshots.length > 1)
                        ? `Co-Tenants (${selectedContract.tenantSnapshots.length}): `
                        : 'Tenant ID: '}
                      <span className="font-mono">
                        <MaskedValue
                          value={
                            (selectedContract.tenantSnapshots && selectedContract.tenantSnapshots.length > 0
                              ? selectedContract.tenantSnapshots.map(s => s.nationalId || s.nameAR).filter(Boolean).join(' / ')
                              : selectedContract.tenantSnapshot.nationalId) || '—'
                          }
                          maskText="••••••••••••••"
                        />
                      </span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px] font-semibold">
                      {(
                        [
                          ['bilingual', 'Bilingual EN/AR'],
                          ['ar', 'AR Official'],
                          ['en', 'EN Summary']
                        ] as const
                      ).map(([modeKey, modeLabel]) => (
                        <button
                          key={modeKey}
                          type="button"
                          onClick={() => setContractViewMode(modeKey)}
                          className={`px-2.5 py-1.5 cursor-pointer ${
                            contractViewMode === modeKey
                              ? 'bg-slate-900 dark:bg-blue-600 text-white'
                              : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                          }`}
                        >
                          {modeLabel}
                        </button>
                      ))}
                    </div>
                    {canWrite && typeof window !== 'undefined' && typeof (window as any).openRentalPaymentModalFromSuite === 'function' && (
                      <button
                        type="button"
                        onClick={() => {
                          const linkedUnit = properties.find(p => p.id === selectedContract.propertyId);
                          const allSnapshots =
                            selectedContract.tenantSnapshots && selectedContract.tenantSnapshots.length > 0
                              ? selectedContract.tenantSnapshots
                              : [selectedContract.tenantSnapshot];
                          (window as any).openRentalPaymentModalFromSuite?.({
                            contractId: selectedContract.id,
                            propertyId: selectedContract.propertyId,
                            unitCode: selectedContract.unitSnapshot.unitCode,
                            property: linkedUnit?.nameEN || selectedContract.unitSnapshot.addressAR || selectedContract.unitSnapshot.unitCode,
                            tenantName: allSnapshots.map(s => s.nameAR).filter(Boolean).join(' & ') || selectedContract.tenantSnapshot.nameAR,
                            phone: selectedContract.tenantSnapshot.phone,
                            email: selectedContract.tenantSnapshot.email,
                            monthlyRent: selectedContract.unitSnapshot.monthlyRent,
                            securityDeposit: selectedContract.unitSnapshot.securityDeposit
                          });
                        }}
                        className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <span>💳 Record Rent / Deposit</span>
                      </button>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openEditContractBuilder(selectedContract)}
                        className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handlePrintContract}
                      className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Print / Save PDF</span>
                    </button>
                  </div>
                </div>

                <ContractDocumentSheet contract={selectedContract} viewMode={contractViewMode} />
              </>
            ) : (
              <div className="no-print bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-sm p-10 text-center space-y-3">
                <ScrollText className="w-9 h-9 text-slate-400 mx-auto" />
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  Official Egyptian Lease Contract Engine Ready
                </p>
                <p className="text-xs text-slate-500 max-w-lg mx-auto">
                  Switch to &ldquo;National ID Registry&rdquo; to enter Landlord &amp; Tenant National ID details or
                  &ldquo;Terms &amp; Conditions&rdquo; to review all 17 clauses.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: LANDLORD & TENANT NATIONAL ID REGISTRY */}
      {subTab === 'parties' && (
        <div className="space-y-4">
          {Boolean(tFullName.trim() || tNationalId.trim() || tIdIssuePlace.trim() || tAddressAR.trim() || tPhone.trim() || tEmail.trim()) && !showTenantForm && (
            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-amber-800 dark:text-amber-200 font-semibold">
                {appLang === 'ar'
                  ? `مسودة تسجيل هوية محفوظة تلقائياً${tFullName ? `: ${tFullName}` : ''}`
                  : `Paused ID registration draft auto-saved${tFullName ? `: ${tFullName}` : ''}`}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowTenantForm(true)}
                  className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
                >
                  {appLang === 'ar' ? 'استكمال المسودة' : 'Resume Draft'}
                </button>
                <button
                  type="button"
                  onClick={clearTenantDraft}
                  className="px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200 font-semibold cursor-pointer"
                >
                  {appLang === 'ar' ? 'تجاهل' : 'Discard'}
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* First Party: User Personal / Landlord National ID Card */}
          <form
            onSubmit={handleSaveLandlordProfile}
            noValidate
            className="lg:col-span-5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {propertyRole === 'tenant'
                      ? (appLang === 'ar' ? 'بيانات هويتي الشخصية (المحفوظة عبر الأدوار)' : 'My Personal National ID (Role-Safe)')
                      : (appLang === 'ar' ? 'الطرف الأول — هوية المالك / المؤجر' : 'First Party — Landlord National ID (الطرف الأول المؤجر)')}
                  </h3>
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 uppercase">
                    {propertyRole}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {propertyRole === 'tenant'
                    ? (appLang === 'ar'
                        ? 'تُحفظ هويتك الشخصية هنا دون استبدال هوية المؤجر المسجلة في العقود.'
                        : 'Your own ID stays saved across Landlord / Tenant / Both switches without overwriting counterparty Landlord IDs on lease records.')
                    : 'Auto-fills landlord name, 14-digit National ID, address, and Instapay number in every contract.'}
                </p>
              </div>
              {lpDirty && (
                <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 text-[10px] font-bold shrink-0">
                  {appLang === 'ar' ? 'مسودة غير محفوظة' : 'Draft Saved'}
                </span>
              )}
            </div>

            {/* Hydrated Saved Landlord / Personal ID Summary Card */}
            {(propertyRole === 'landlord' || propertyRole === 'both' || Boolean(hydratedLandlord.nationalId || hydratedLandlord.addressAR || hydratedLandlord.instapayPhone)) && (
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700/80 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                    {propertyRole === 'tenant'
                      ? (appLang === 'ar' ? 'الهوية الشخصية المحفوظة' : 'Saved Personal ID')
                      : (appLang === 'ar' ? 'بيانات هوية المؤجر المحفوظة' : 'Saved Landlord ID Details')}
                  </span>
                  {(() => {
                    const llStatus = resolveLandlordRegistrationStatus(hydratedLandlord);
                    return (
                      <span
                        data-testid="landlord-id-status"
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          llStatus === 'active'
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {llStatus === 'active'
                          ? (appLang === 'ar' ? 'مكتملة' : 'Active')
                          : (appLang === 'ar' ? 'غير مسجلة بعد' : 'Not Set')}
                      </span>
                    );
                  })()}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                  <div>
                    <span className="text-slate-400">Name: </span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {hydratedLandlord.nameAR || hydratedLandlord.nameEN || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400">National ID: </span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      <MaskedValue value={hydratedLandlord.nationalId || '—'} maskText="••••••••••••••" />
                    </span>
                  </div>
                  {hydratedLandlord.addressAR && (
                    <div className="sm:col-span-2">
                      <span className="text-slate-400">ID Address: </span>
                      <span dir="rtl" className="font-arabic text-slate-700 dark:text-slate-300">
                        {hydratedLandlord.addressAR}
                      </span>
                    </div>
                  )}
                  {(hydratedLandlord.instapayPhone || hydratedLandlord.contactPhone) && (
                    <div>
                      <span className="text-slate-400">Instapay/Phone: </span>
                      <span className="font-mono text-slate-700 dark:text-slate-300">
                        <MaskedValue value={hydratedLandlord.instapayPhone || hydratedLandlord.contactPhone} maskText="••••••••••" />
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Landlord Full Legal Name (AR)
                </label>
                <input
                  dir="rtl"
                  type="text"
                  required
                  value={lpForm.nameAR || ''}
                  onChange={e => { setLandlordError(''); setLpDirty(true); setLpForm({ ...lpForm, nameAR: e.target.value }); }}
                  onBlur={persistWorkspaceDraftNow}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Landlord Name (EN)
                </label>
                <input
                  type="text"
                  required
                  value={lpForm.nameEN || ''}
                  onChange={e => { setLandlordError(''); setLpDirty(true); setLpForm({ ...lpForm, nameEN: e.target.value }); }}
                  onBlur={persistWorkspaceDraftNow}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  National ID (الرقم القومي) *
                </label>
                <input
                  type="text"
                  required
                  value={lpForm.nationalId || ''}
                  onChange={e => { setLandlordError(''); setLpDirty(true); setLpForm({ ...lpForm, nationalId: e.target.value }); }}
                  onBlur={persistWorkspaceDraftNow}
                  placeholder="e.g., 14-digit National ID"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Nationality (الجنسية)
                </label>
                <input
                  dir="rtl"
                  type="text"
                  value={lpForm.nationalityAR || ''}
                  onChange={e => { setLpDirty(true); setLpForm({ ...lpForm, nationalityAR: e.target.value }); }}
                  onBlur={persistWorkspaceDraftNow}
                  placeholder="مصري الجنسية"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Religion (الديانة)
                </label>
                <input
                  dir="rtl"
                  type="text"
                  value={lpForm.religionAR || ''}
                  onChange={e => { setLpDirty(true); setLpForm({ ...lpForm, religionAR: e.target.value }); }}
                  onBlur={persistWorkspaceDraftNow}
                  placeholder="e.g., الديانة"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                National ID Address (عنوان الإقامة بالبطاقة)
              </label>
              <input
                dir="rtl"
                type="text"
                value={lpForm.addressAR || ''}
                onChange={e => { setLpDirty(true); setLpForm({ ...lpForm, addressAR: e.target.value }); }}
                onBlur={persistWorkspaceDraftNow}
                placeholder="e.g., Street, District, Governorate"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Instapay / Bank Phone (Clause 3)
                </label>
                <input
                  type="tel"
                  value={lpForm.instapayPhone || ''}
                  onChange={e => { setLpDirty(true); setLpForm({ ...lpForm, instapayPhone: e.target.value }); }}
                  onBlur={persistWorkspaceDraftNow}
                  placeholder="e.g., 01000000000"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Contact Phone
                </label>
                <input
                  type="tel"
                  value={lpForm.contactPhone || ''}
                  onChange={e => { setLpDirty(true); setLpForm({ ...lpForm, contactPhone: e.target.value }); }}
                  onBlur={persistWorkspaceDraftNow}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Contact Email
                </label>
                <input
                  type="email"
                  value={lpForm.contactEmail || ''}
                  onChange={e => { setLpDirty(true); setLpForm({ ...lpForm, contactEmail: e.target.value }); }}
                  onBlur={persistWorkspaceDraftNow}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
            </div>

            {landlordError && (
              <div
                role="alert"
                className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 text-[11px] font-semibold"
              >
                {landlordError}
              </div>
            )}

            {canSaveIdentityLocally && (
              <div className="pt-2 flex justify-end gap-2">
                {lpDirty && (
                  <button
                    type="button"
                    onClick={() => {
                      setLandlordError('');
                      setLpDirty(false);
                      setLpForm(hydratedLandlord);
                    }}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-semibold cursor-pointer"
                  >
                    {appLang === 'ar' ? 'تراجع' : 'Reset'}
                  </button>
                )}
                <button
                  type="submit"
                  disabled={savingLandlord}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingLandlord ? 'Saving...' : 'Save Landlord National ID Profile'}</span>
                </button>
              </div>
            )}
          </form>

          {/* Second Party: Registered Counterparty IDs Directory */}
          <div className="lg:col-span-7 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Second Party — Registered Tenants &amp; National IDs (المستأجرون)
                </h3>
                <p className="text-[11px] text-slate-500">
                  Register tenant National ID card details once to auto-fill Units and Contracts.
                </p>
              </div>
              {canSaveIdentityLocally && (
                <button
                  type="button"
                  onClick={openAddTenant}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{hasSavedTenantDraft && !editingTenant ? 'Resume Tenant ID Draft' : 'Register Tenant ID'}</span>
                </button>
              )}
            </div>

            {tenants.length === 0 ? (
              <div className="p-10 text-center space-y-2 text-xs">
                <UserCheck className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="font-semibold text-slate-800 dark:text-slate-200">No tenants registered yet</p>
                <p className="text-slate-500">
                  Add a tenant with their 14-digit National ID, issue place, nationality, religion, and address.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="text-left py-2.5 px-4 font-semibold">Tenant Full Name</th>
                      <th className="text-left py-2.5 px-4 font-semibold">National ID &amp; Issue Place</th>
                      <th className="text-left py-2.5 px-4 font-semibold">ID Residence Address</th>
                      <th className="text-right py-2.5 px-4 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {tenants.map(t => {
                      const tenantStatus = resolveTenantRegistrationStatus(t);
                      return (
                      <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p dir="rtl" className="font-arabic font-bold text-slate-900 dark:text-white text-left">
                              {t.fullName}
                            </p>
                            <span
                              data-testid={`tenant-id-status-${t.id}`}
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                tenantStatus === 'active'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              {tenantStatus === 'active'
                                ? (appLang === 'ar' ? 'مكتملة' : 'Active')
                                : (appLang === 'ar' ? 'قيد الإكمال' : 'Pending')}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500">
                            {t.nationalityAR} {t.religionAR ? `· ${t.religionAR}` : ''}
                          </p>
                          {t.phone && (
                            <p className="text-[11px] font-mono text-slate-400">
                              <MaskedValue value={t.phone} maskText="••••••••••" />
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums">
                          <p className="font-semibold text-slate-800 dark:text-slate-200">
                            <MaskedValue value={t.nationalId || '—'} maskText="••••••••••••••" />
                          </p>
                          {t.idIssuePlace && (
                            <p dir="rtl" className="font-arabic text-[11px] text-slate-500 text-left">
                              {t.idIssuePlace}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <p dir="rtl" className="font-arabic text-slate-700 dark:text-slate-300 text-left max-w-xs">
                            {t.addressAR || '—'}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                          {canSaveIdentityLocally && (
                            <button
                              type="button"
                              onClick={() => openEditTenant(t)}
                              className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold text-[11px] cursor-pointer"
                            >
                              {tenantStatus === 'pending' ? (appLang === 'ar' ? 'إكمال' : 'Complete') : 'Edit'}
                            </button>
                          )}
                          {canDeleteTenantLocally &&
                            (confirmDeleteTenantId === t.id ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteTenant(t.id)}
                                  className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-semibold text-[11px] cursor-pointer"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteTenantId(null)}
                                  className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteTenantId(t.id)}
                                className="px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 text-[11px] font-semibold cursor-pointer"
                              >
                                Delete
                              </button>
                            ))}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: MASTER TERMS & CONDITIONS EDITOR */}
      {subTab === 'terms' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSaveMasterTemplate}
            className="xl:col-span-7 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 space-y-5 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Editable Contract Terms &amp; Conditions (بنود عقد الإيجار)
                </h3>
                <p className="text-[11px] text-slate-500">
                  Edit any of the 17 Egyptian lease clauses or insert automatic National ID &amp; Apartment variables.
                </p>
              </div>
              {canCustomize && (
                <div className="flex flex-wrap items-center gap-2">
                  {confirmResetTpl ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={resetTemplateDefaults}
                        className="px-3 py-1.5 rounded-xl bg-amber-600 text-white font-semibold cursor-pointer"
                      >
                        Confirm Reset 17 Clauses
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmResetTpl(false)}
                        className="px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmResetTpl(true)}
                      className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset Default Clauses</span>
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={savingTpl}
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingTpl ? 'Saving...' : 'Save Terms & Conditions'}</span>
                  </button>
                </div>
              )}
            </div>

            {!canCustomize && (
              <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200">
                Read-only mode: editing master terms requires <span className="font-mono">template:customize</span> privilege.
              </div>
            )}

            {/* Header & Law Reference Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Header Title (AR)</label>
                <input
                  dir="rtl"
                  type="text"
                  disabled={!canCustomize}
                  value={tplDraft.headerTitleAR}
                  onChange={e => setTplDraft({ ...tplDraft, headerTitleAR: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Subtitle (AR)</label>
                <input
                  dir="rtl"
                  type="text"
                  disabled={!canCustomize}
                  value={tplDraft.headerSubtitleAR}
                  onChange={e => setTplDraft({ ...tplDraft, headerSubtitleAR: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Executive Notice (AR)</label>
                <input
                  dir="rtl"
                  type="text"
                  disabled={!canCustomize}
                  value={tplDraft.legalNoticeAR}
                  onChange={e => setTplDraft({ ...tplDraft, legalNoticeAR: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Law Reference (AR)</label>
                <input
                  dir="rtl"
                  type="text"
                  disabled={!canCustomize}
                  value={tplDraft.lawReferenceAR}
                  onChange={e => setTplDraft({ ...tplDraft, lawReferenceAR: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Early Termination Notice (Clause 5)
                </label>
                <input
                  dir="rtl"
                  type="text"
                  disabled={!canCustomize}
                  value={tplDraft.terminationNoticePeriod}
                  onChange={e => setTplDraft({ ...tplDraft, terminationNoticePeriod: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Late Rent Grace Period (Clause 6)
                </label>
                <input
                  dir="rtl"
                  type="text"
                  disabled={!canCustomize}
                  value={tplDraft.lateGracePeriod}
                  onChange={e => setTplDraft({ ...tplDraft, lateGracePeriod: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                />
              </div>
            </div>

            {/* Variable Insertion Toolbar */}
            {canCustomize && (
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 space-y-2">
                <p className="font-semibold text-slate-700 dark:text-slate-300">
                  Auto-Fill Variables (click to insert into selected clause):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {CONTRACT_PLACEHOLDER_VARIABLES.map(v => (
                    <button
                      key={v.token}
                      type="button"
                      onClick={() => insertVariableIntoActiveClause(v.token)}
                      title={`${v.labelEN} (${v.labelAR})`}
                      className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-[11px] font-mono text-slate-700 dark:text-slate-300 cursor-pointer"
                    >
                      {v.labelEN}: <span className="text-blue-600 dark:text-blue-400">{v.token}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* All Clauses List */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-slate-900 dark:text-white">Contract Clauses ({tplDraft.clauses.length})</h4>
                {canCustomize && (
                  <button
                    type="button"
                    onClick={addCustomClause}
                    className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Custom Clause</span>
                  </button>
                )}
              </div>

              {tplDraft.clauses.map((clause, index) => (
                <div
                  key={clause.id}
                  onFocus={() => setActiveClauseId(clause.id)}
                  className={`p-3.5 rounded-xl border space-y-2.5 ${
                    activeClauseId === clause.id
                      ? 'border-blue-400 dark:border-blue-700 bg-blue-50/20 dark:bg-blue-950/10'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                      <input
                        type="checkbox"
                        disabled={!canCustomize}
                        checked={clause.enabled !== false}
                        onChange={e =>
                          setTplDraft(prev => ({
                            ...prev,
                            clauses: prev.clauses.map(c =>
                              c.id === clause.id ? { ...c, enabled: e.target.checked } : c
                            )
                          }))
                        }
                        className="w-4 h-4 accent-blue-600"
                      />
                      <input
                        dir="rtl"
                        type="text"
                        disabled={!canCustomize}
                        value={clause.titleAR}
                        onChange={e =>
                          setTplDraft(prev => ({
                            ...prev,
                            clauses: prev.clauses.map(c =>
                              c.id === clause.id ? { ...c, titleAR: e.target.value } : c
                            )
                          }))
                        }
                        className="w-40 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-arabic font-bold"
                      />
                      <input
                        type="text"
                        disabled={!canCustomize}
                        value={clause.titleEN}
                        onChange={e =>
                          setTplDraft(prev => ({
                            ...prev,
                            clauses: prev.clauses.map(c =>
                              c.id === clause.id ? { ...c, titleEN: e.target.value } : c
                            )
                          }))
                        }
                        className="flex-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                      />
                    </div>
                    {canCustomize && index >= 17 && (
                      <button
                        type="button"
                        onClick={() =>
                          setTplDraft(prev => ({
                            ...prev,
                            clauses: prev.clauses.filter(c => c.id !== clause.id)
                          }))
                        }
                        className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                        title="Remove custom clause"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <textarea
                    ref={el => {
                      clauseTextRefs.current[clause.id] = el;
                    }}
                    dir="rtl"
                    rows={clause.id === 'clause_12' ? 4 : 3}
                    disabled={!canCustomize}
                    value={clause.bodyAR}
                    onChange={e =>
                      setTplDraft(prev => ({
                        ...prev,
                        clauses: prev.clauses.map(c =>
                          c.id === clause.id ? { ...c, bodyAR: e.target.value } : c
                        )
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-arabic leading-relaxed"
                  />
                </div>
              ))}
            </div>
          </form>

          {/* Live Auto-Filled Sample Preview */}
          <div className="xl:col-span-5 space-y-3">
            <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 flex items-center justify-between text-xs">
              <div>
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Live Auto-Fill Terms Preview</span>
                </p>
                <p className="text-[11px] text-slate-500">
                  Shows how registered Landlord ID, Tenant ID &amp; Unit info populate your clauses.
                </p>
              </div>
            </div>
            <div className="max-h-[820px] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 p-2 bg-slate-100 dark:bg-slate-950">
              <ContractDocumentSheet contract={liveTermsSampleContract} compactPreview />
            </div>
          </div>
        </div>
      )}

      {/* MODAL: AUTO-FILLED LEASE CONTRACT BUILDER */}
      {showBuilder && (
        <div
          className="no-print fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setShowBuilder(false)}
        >
          <div
            className="w-full max-w-4xl max-h-[92vh] overflow-y-auto bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-6 space-y-5"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h4 className="text-base font-bold text-slate-900 dark:text-white">
                  {editingContract ? `Edit Contract ${editingContract.contractNumber}` : 'Generate Auto-Filled Lease Contract'}
                </h4>
                <p className="text-xs text-slate-500">
                  Pick a registered Apartment/Unit &amp; Tenant to populate National ID details, rent words, and inventory.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBuilder(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveContract} className="space-y-4 text-xs">
              {/* Step 1: Select Unit & Co-Tenants Checklist to Auto-Fill */}
              <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/40 dark:bg-blue-950/20 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      1. Registered Apartment / Unit
                    </label>
                    <select
                      value={selectedPropertyId}
                      onChange={e => applyPropertySelection(properties.find(p => p.id === e.target.value))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="">-- Select Registered Unit --</option>
                      {properties.map(p => (
                        <option key={p.id} value={p.id}>
                          {p.code} · {p.nameEN} ({p.monthlyRent} {p.currency})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Contract Status
                    </label>
                    <select
                      value={contractStatus}
                      onChange={e => setContractStatus(e.target.value as LeaseContractRecord['status'])}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="Active">Active</option>
                      <option value="Pending Renewal">Pending Renewal</option>
                      <option value="Draft">Draft</option>
                      <option value="Expired">Expired</option>
                      <option value="Terminated">Terminated</option>
                    </select>
                  </div>
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                    <label className="block font-semibold text-slate-700 dark:text-slate-300">
                      2. Registered Tenants National IDs (Multi-Select Co-Tenants)
                    </label>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300">
                        {selectedTenantIds.length} selected
                      </span>
                      {selectedTenantIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => applyTenantSelectionList([], { clearManualWhenEmpty: true })}
                          className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                  {tenants.length === 0 ? (
                    <div className="px-3 py-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/80 dark:bg-slate-800/80 text-[11px] text-slate-500">
                      No registered tenants yet — add tenants in National ID Registry or fill Second Party details below.
                    </div>
                  ) : (
                    <div
                      data-testid="contract-tenant-checklist"
                      className="max-h-40 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 divide-y divide-slate-100 dark:divide-slate-700/70"
                    >
                      {tenants.map(t => {
                        const checked = selectedTenantIds.includes(t.id);
                        const orderIdx = selectedTenantIds.indexOf(t.id);
                        return (
                          <label
                            key={t.id}
                            className={`flex items-center justify-between gap-3 px-3 py-2 cursor-pointer transition-colors ${
                              checked
                                ? 'bg-blue-50/70 dark:bg-blue-950/30'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-700/40'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleTenantCheckbox(t)}
                                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                              />
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-900 dark:text-white truncate">
                                  {t.fullName}
                                  {orderIdx === 0 && selectedTenantIds.length > 1 ? ' (Primary)' : ''}
                                </p>
                                <p className="text-[11px] font-mono text-slate-500 truncate">
                                  ID: {t.nationalId ? (isPrivacyMasked ? '••••••••' : maskSensitiveId(t.nationalId)) : '—'}
                                  {t.phone ? ` · ${t.phone}` : ''}
                                </p>
                              </div>
                            </div>
                            {checked && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-600 text-white shrink-0">
                                #{orderIdx + 1}
                              </span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Landlord & Tenant Auto-filled Details */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-bold text-slate-800 dark:text-slate-200">First Party — Landlord (المؤجر)</p>
                    <button
                      type="button"
                      onClick={applyLandlordDefaults}
                      className="text-[10px] font-semibold px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 cursor-pointer"
                    >
                      Use Saved Landlord ID
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-slate-500 mb-0.5">Name (AR)</label>
                      <input
                        dir="rtl"
                        type="text"
                        value={landlordNameAR}
                        onChange={e => { setContractDraftEdits(true); setLandlordNameAR(e.target.value); }}
                        onBlur={persistWorkspaceDraftNow}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-500 mb-0.5">National ID</label>
                      <input
                        type="text"
                        value={landlordNationalId}
                        onChange={e => { setContractDraftEdits(true); setLandlordNationalId(e.target.value); }}
                        onBlur={persistWorkspaceDraftNow}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-slate-500 mb-0.5">Nationality &amp; Religion</label>
                      <input
                        dir="rtl"
                        type="text"
                        value={landlordNationalityAR}
                        onChange={e => { setContractDraftEdits(true); setLandlordNationalityAR(e.target.value); }}
                        onBlur={persistWorkspaceDraftNow}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-500 mb-0.5">Instapay / Bank Phone</label>
                      <input
                        type="text"
                        value={landlordInstapayPhone}
                        onChange={e => { setContractDraftEdits(true); setLandlordInstapayPhone(e.target.value); }}
                        onBlur={persistWorkspaceDraftNow}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-0.5">Address (AR)</label>
                    <input
                      dir="rtl"
                      type="text"
                      value={landlordAddressAR}
                      onChange={e => { setContractDraftEdits(true); setLandlordAddressAR(e.target.value); }}
                      onBlur={persistWorkspaceDraftNow}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                    />
                  </div>
                </div>

                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-bold text-slate-800 dark:text-slate-200">Second Party — Tenant (المستأجر)</p>
                    {(propertyRole === 'tenant' || propertyRole === 'both') && (
                      <button
                        type="button"
                        onClick={applyPersonalIdToTenantFields}
                        className="text-[10px] font-semibold px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 cursor-pointer"
                      >
                        Use My Personal ID
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-slate-500 mb-0.5">Full Name (AR) *</label>
                      <input
                        dir="rtl"
                        required
                        type="text"
                        value={tenantNameAR}
                        onChange={e => setTenantNameAR(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-500 mb-0.5">National ID</label>
                      <input
                        type="text"
                        value={tenantNationalId}
                        onChange={e => setTenantNationalId(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-slate-500 mb-0.5">ID Issue Place</label>
                      <input
                        dir="rtl"
                        type="text"
                        value={tenantIdIssuePlace}
                        onChange={e => setTenantIdIssuePlace(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-500 mb-0.5">Nationality</label>
                      <input
                        dir="rtl"
                        type="text"
                        value={tenantNationalityAR}
                        onChange={e => setTenantNationalityAR(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-500 mb-0.5">Religion</label>
                      <input
                        dir="rtl"
                        type="text"
                        value={tenantReligionAR}
                        onChange={e => setTenantReligionAR(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-0.5">Tenant Residence Address (AR)</label>
                    <input
                      dir="rtl"
                      type="text"
                      value={tenantAddressAR}
                      onChange={e => setTenantAddressAR(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-slate-500 mb-0.5">Phone / WhatsApp</label>
                      <input
                        type="tel"
                        value={tenantPhone}
                        onChange={e => setTenantPhone(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-500 mb-0.5">Email</label>
                      <input
                        type="email"
                        value={tenantEmail}
                        onChange={e => setTenantEmail(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                      />
                    </div>
                  </div>
                  {coTenantSnapshots.length > 1 && (
                    <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 space-y-1">
                      <p className="text-[10px] font-bold text-slate-600 dark:text-slate-300">
                        Selected Co-Tenants Included on Contract ({coTenantSnapshots.length})
                      </p>
                      <div className="space-y-1">
                        {coTenantSnapshots.map((snap, idx) => (
                          <p key={`${snap.id || snap.nameAR}_${idx}`} className="text-[10px] text-slate-600 dark:text-slate-300 font-mono truncate">
                            {idx + 1}. {idx === 0 ? (tenantNameAR || snap.nameAR) : snap.nameAR} — ID:{' '}
                            {isPrivacyMasked ? '••••••••' : maskSensitiveId(idx === 0 ? (tenantNationalId || snap.nationalId) : snap.nationalId) || '—'} ·{' '}
                            {(idx === 0 ? (tenantPhone || snap.phone) : snap.phone) || '—'}
                          </p>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Apartment & Financials */}
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                <p className="font-bold text-slate-800 dark:text-slate-200">Apartment, Term Dates &amp; Rent Auto-Fill</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-slate-500 mb-0.5">Apt / Unit Number</label>
                    <input
                      type="text"
                      value={unitNumber}
                      onChange={e => setUnitNumber(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-0.5">Floor (الدور)</label>
                    <input
                      dir="rtl"
                      type="text"
                      value={floorNumber}
                      onChange={e => setFloorNumber(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-0.5">Usage Purpose</label>
                    <input
                      dir="rtl"
                      type="text"
                      value={usagePurposeAR}
                      onChange={e => setUsagePurposeAR(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-0.5">Contract Date</label>
                    <input
                      type="date"
                      value={contractDate}
                      onChange={e => {
                        setContractDate(e.target.value);
                        setContractDay(getArabicWeekday(e.target.value));
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-slate-500 mb-0.5">Leased Apartment Full Address (AR)</label>
                  <input
                    dir="rtl"
                    type="text"
                    value={unitAddressAR}
                    onChange={e => setUnitAddressAR(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-slate-500 mb-0.5">Start Date</label>
                    <input
                      type="date"
                      value={startDate}
                      onChange={e => {
                        setStartDate(e.target.value);
                        setLeaseDuration(computeLeaseDurationAR(e.target.value, endDate));
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-0.5">End Date</label>
                    <input
                      type="date"
                      value={endDate}
                      onChange={e => {
                        setEndDate(e.target.value);
                        setLeaseDuration(computeLeaseDurationAR(startDate, e.target.value));
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-0.5">Lease Duration (AR)</label>
                    <input
                      dir="rtl"
                      type="text"
                      value={leaseDuration}
                      onChange={e => setLeaseDuration(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-slate-500 mb-0.5">Monthly Rent ({currency})</label>
                    <input
                      type="number"
                      min="0"
                      value={monthlyRent}
                      onChange={e => {
                        setMonthlyRent(e.target.value);
                        setMonthlyRentWords(
                          numberToArabicWords(Number(e.target.value) || 0, currencyToArabicWord(currency))
                        );
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-0.5">Rent in Arabic Words</label>
                    <input
                      dir="rtl"
                      type="text"
                      value={monthlyRentWords}
                      onChange={e => setMonthlyRentWords(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-0.5">Security Deposit ({currency})</label>
                    <input
                      type="number"
                      min="0"
                      value={securityDeposit}
                      onChange={e => {
                        setSecurityDeposit(e.target.value);
                        setSecurityDepositWords(
                          numberToArabicWords(Number(e.target.value) || 0, currencyToArabicWord(currency))
                        );
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-0.5">Deposit in Arabic Words</label>
                    <input
                      dir="rtl"
                      type="text"
                      value={securityDepositWords}
                      onChange={e => setSecurityDepositWords(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                    />
                  </div>
                </div>

                {/* Migrated Portfolio Lease Settings: Tax, Schedule, Renewal Window, Link & Notes */}
                <div className="pt-2 border-t border-slate-200 dark:border-slate-700/70 grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-slate-500 mb-0.5">Tax Rate (%)</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      value={taxRate}
                      onChange={e => setTaxRate(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-0.5">Tax Paid By</label>
                    <select
                      value={taxPaidBy}
                      onChange={e => setTaxPaidBy(e.target.value === 'tenant' ? 'tenant' : 'landlord')}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                    >
                      <option value="landlord">Landlord</option>
                      <option value="tenant">Tenant</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-0.5">Payment Frequency</label>
                    <select
                      value={frequency}
                      onChange={e => setFrequency(e.target.value as 'Monthly' | 'Quarterly' | 'Semi-Annual' | 'Annual')}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                    >
                      <option value="Monthly">Monthly</option>
                      <option value="Quarterly">Quarterly</option>
                      <option value="Semi-Annual">Semi-Annual</option>
                      <option value="Annual">Annual</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-0.5">Next Payment Date</label>
                    <input
                      type="date"
                      value={nextPaymentDate}
                      onChange={e => setNextPaymentDate(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-slate-500 mb-0.5">Renewal Alert</label>
                    <select
                      value={alertDays}
                      onChange={e => setAlertDays(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                    >
                      <option value="30">30 days</option>
                      <option value="60">60 days</option>
                      <option value="90">90 days</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-0.5">Contract Role</label>
                    <select
                      value={contractRole}
                      onChange={e => setContractRole(e.target.value as '' | 'landlord' | 'tenant')}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                    >
                      <option value="">Default</option>
                      <option value="landlord">Landlord</option>
                      <option value="tenant">Tenant</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-slate-500 mb-0.5">Document Link (optional)</label>
                    <input
                      type="url"
                      value={documentLink}
                      onChange={e => setDocumentLink(e.target.value)}
                      placeholder="https://..."
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-slate-500 mb-0.5">Lease Notes (renewal terms, internal remarks)</label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={e => setNotes(e.target.value)}
                    placeholder="Renewal terms, special conditions, notes..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
              </div>

              {/* Inventory Checklist (Clause 12) */}
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-slate-800 dark:text-slate-200">
                    Clause 12 — Apartment Furnishings &amp; Inventory (قائمة المنقولات - بند لكل سطر)
                  </p>
                  <button
                    type="button"
                    onClick={() => setInventoryText(STANDARD_FURNISHED_INVENTORY_ITEMS.join('\n'))}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold cursor-pointer"
                  >
                    Load Standard 17-Item Furnished Inventory
                  </button>
                </div>
                <textarea
                  dir="rtl"
                  rows={4}
                  value={inventoryText}
                  onChange={e => setInventoryText(e.target.value)}
                  placeholder="أدخل كل بند من منقولات الشقة في سطر منفصل..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                />
              </div>

              {/* Optional Per-Contract Clause Override Toggle */}
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setShowBuilderClauses(v => !v)}
                  className="text-blue-600 dark:text-blue-400 font-semibold underline cursor-pointer"
                >
                  {showBuilderClauses
                    ? 'Hide Specific Contract Clause Overrides'
                    : `Customize Clauses for This Contract (${draftClauses.filter(c => c.enabled !== false).length} active)`}
                </button>

                {showBuilderClauses && (
                  <div className="space-y-2 max-h-60 overflow-y-auto p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                    {draftClauses.map(c => (
                      <div key={c.id} className="space-y-1 border-b border-slate-100 dark:border-slate-800 pb-2">
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={c.enabled !== false}
                            onChange={e =>
                              setDraftClauses(prev =>
                                prev.map(item =>
                                  item.id === c.id ? { ...item, enabled: e.target.checked } : item
                                )
                              )
                            }
                            className="w-3.5 h-3.5 accent-blue-600"
                          />
                          <span className="font-arabic font-bold">{c.titleAR}</span>
                          <span className="text-slate-400">({c.titleEN})</span>
                        </div>
                        <textarea
                          dir="rtl"
                          rows={2}
                          value={c.bodyAR}
                          onChange={e =>
                            setDraftClauses(prev =>
                              prev.map(item => (item.id === c.id ? { ...item, bodyAR: e.target.value } : item))
                            )
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={clearContractDraft}
                  className="px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 font-semibold cursor-pointer"
                >
                  Discard Draft
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => { persistWorkspaceDraftNow(); setShowBuilder(false); }}
                    className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold cursor-pointer"
                  >
                    Pause &amp; Close
                  </button>
                  <button
                    type="submit"
                    disabled={savingContract}
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                  >
                    {savingContract ? 'Saving...' : editingContract ? 'Update Contract' : 'Create Auto-Filled Contract'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ADD / EDIT TENANT NATIONAL ID */}
      {showTenantForm && (
        <div
          className="no-print fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          onClick={() => { persistWorkspaceDraftNow(); setShowTenantForm(false); }}
        >
          <div
            className="w-full max-w-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-6 space-y-4 text-xs"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  {editingTenant ? `Edit Tenant: ${editingTenant.fullName}` : 'Register Tenant National ID Profile'}
                </h4>
                <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">
                  {appLang === 'ar' ? 'يُحفظ كمسودة تلقائياً أثناء الكتابة' : 'Auto-saving draft as you type'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => { persistWorkspaceDraftNow(); setShowTenantForm(false); }}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveTenant} noValidate className="space-y-3">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Tenant Full Name as on National ID *
                </label>
                <input
                  dir="rtl"
                  type="text"
                  required
                  value={tFullName}
                  onChange={e => { setTenantError(''); setTFullName(e.target.value); }}
                  onBlur={persistWorkspaceDraftNow}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    14-Digit National ID *
                  </label>
                  <input
                    type="text"
                    required
                    value={tNationalId}
                    onChange={e => { setTenantError(''); setTNationalId(e.target.value); }}
                    onBlur={persistWorkspaceDraftNow}
                    placeholder="e.g., 14-digit National ID"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    ID Issue Place / Center (مركز / قسم)
                  </label>
                  <input
                    dir="rtl"
                    type="text"
                    value={tIdIssuePlace}
                    onChange={e => { setTenantError(''); setTIdIssuePlace(e.target.value); }}
                    onBlur={persistWorkspaceDraftNow}
                    placeholder="e.g., المركز / القسم"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Nationality</label>
                  <input
                    dir="rtl"
                    type="text"
                    value={tNationalityAR}
                    onChange={e => { setTenantError(''); setTNationalityAR(e.target.value); }}
                    onBlur={persistWorkspaceDraftNow}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Religion</label>
                  <input
                    dir="rtl"
                    type="text"
                    value={tReligionAR}
                    onChange={e => { setTenantError(''); setTReligionAR(e.target.value); }}
                    onBlur={persistWorkspaceDraftNow}
                    placeholder="e.g., الديانة"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  National ID Residence Address (العنوان بالبطاقة)
                </label>
                <input
                  dir="rtl"
                  type="text"
                  value={tAddressAR}
                  onChange={e => { setTenantError(''); setTAddressAR(e.target.value); }}
                  onBlur={persistWorkspaceDraftNow}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Phone / WhatsApp</label>
                  <input
                    type="tel"
                    value={tPhone}
                    onChange={e => { setTenantError(''); setTPhone(e.target.value); }}
                    onBlur={persistWorkspaceDraftNow}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Email</label>
                  <input
                    type="email"
                    value={tEmail}
                    onChange={e => { setTenantError(''); setTEmail(e.target.value); }}
                    onBlur={persistWorkspaceDraftNow}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
              </div>

              {tenantError && (
                <div
                  role="alert"
                  className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 text-[11px] font-semibold"
                >
                  {tenantError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={clearTenantDraft}
                  className="px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 font-semibold cursor-pointer"
                >
                  Discard
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => { persistWorkspaceDraftNow(); setShowTenantForm(false); }}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold cursor-pointer"
                  >
                    Pause
                  </button>
                  <button
                    type="submit"
                    disabled={savingTenant}
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                  >
                    {savingTenant ? 'Saving...' : 'Save Tenant ID'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
