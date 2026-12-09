import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  FileSignature,
  IdCard,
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
import { canWriteWorkspaceRecords, hasPrivilege } from '../utils/privileges';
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
  tenants,
  properties,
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

  const [subTab, setSubTab] = useState<SubTab>('contracts');
  const [selectedContractId, setSelectedContractId] = useState<string>(contracts[0]?.id || '');

  // Contract Builder / Editor Modal
  const [showBuilder, setShowBuilder] = useState(false);
  const [editingContract, setEditingContract] = useState<LeaseContractRecord | null>(null);
  const [savingContract, setSavingContract] = useState(false);
  const [confirmDeleteContractId, setConfirmDeleteContractId] = useState<string | null>(null);

  // Builder state
  const [selectedPropertyId, setSelectedPropertyId] = useState('');
  const [selectedTenantId, setSelectedTenantId] = useState('');
  const [contractStatus, setContractStatus] = useState<LeaseContractRecord['status']>('Active');
  const [contractDate, setContractDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [contractDay, setContractDay] = useState(() => getArabicWeekday(new Date().toISOString().slice(0, 10)));
  const [contractTime, setContractTime] = useState('');
  const [notaryOffice, setNotaryOffice] = useState('');
  const [notaryOfficial, setNotaryOfficial] = useState('');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() => addOneYearMinusOneDay(new Date().toISOString().slice(0, 10)));
  const [leaseDuration, setLeaseDuration] = useState('سنة واحدة');
  const [terminationNoticePeriod, setTerminationNoticePeriod] = useState(contractTemplate.terminationNoticePeriod || 'شهر');
  const [lateGracePeriod, setLateGracePeriod] = useState(contractTemplate.lateGracePeriod || 'أسبوع');

  // Auto-filled snapshot fields (editable)
  const [landlordNameAR, setLandlordNameAR] = useState(landlord.nameAR || landlord.nameEN);
  const [landlordNationalId, setLandlordNationalId] = useState(landlord.nationalId || '');
  const [landlordNationalityAR, setLandlordNationalityAR] = useState(landlord.nationalityAR || 'مصري الجنسية');
  const [landlordReligionAR, setLandlordReligionAR] = useState(landlord.religionAR || '');
  const [landlordAddressAR, setLandlordAddressAR] = useState(landlord.addressAR || '');
  const [landlordInstapayPhone, setLandlordInstapayPhone] = useState(landlord.instapayPhone || landlord.contactPhone || '');

  const [tenantNameAR, setTenantNameAR] = useState('');
  const [tenantNationalId, setTenantNationalId] = useState('');
  const [tenantIdIssuePlace, setTenantIdIssuePlace] = useState('');
  const [tenantNationalityAR, setTenantNationalityAR] = useState('مصري الجنسية');
  const [tenantReligionAR, setTenantReligionAR] = useState('');
  const [tenantAddressAR, setTenantAddressAR] = useState('');
  const [tenantPhone, setTenantPhone] = useState('');
  const [tenantEmail, setTenantEmail] = useState('');

  const [unitCode, setUnitCode] = useState('');
  const [unitNumber, setUnitNumber] = useState('');
  const [floorNumber, setFloorNumber] = useState('الأول');
  const [unitAddressAR, setUnitAddressAR] = useState('');
  const [usagePurposeAR, setUsagePurposeAR] = useState('كسكن عائلي');
  const [monthlyRent, setMonthlyRent] = useState('0');
  const [monthlyRentWords, setMonthlyRentWords] = useState('');
  const [securityDeposit, setSecurityDeposit] = useState('0');
  const [securityDepositWords, setSecurityDepositWords] = useState('');
  const [currency, setCurrency] = useState<'EGP' | 'USD' | 'SAR' | 'EUR'>('EGP');
  const [inventoryText, setInventoryText] = useState('');
  const [draftClauses, setDraftClauses] = useState<ContractClauseItem[]>(contractTemplate.clauses);
  const [showBuilderClauses, setShowBuilderClauses] = useState(false);

  // Landlord Profile Editor State
  const [lpForm, setLpForm] = useState<LandlordProfile>(landlord);
  const [savingLandlord, setSavingLandlord] = useState(false);

  useEffect(() => {
    setLpForm(landlord);
  }, [landlord]);

  // Tenant Profile Editor State
  const [editingTenant, setEditingTenant] = useState<TenantProfile | null>(null);
  const [showTenantForm, setShowTenantForm] = useState(false);
  const [savingTenant, setSavingTenant] = useState(false);
  const [confirmDeleteTenantId, setConfirmDeleteTenantId] = useState<string | null>(null);
  const [tFullName, setTFullName] = useState('');
  const [tNationalId, setTNationalId] = useState('');
  const [tIdIssuePlace, setTIdIssuePlace] = useState('');
  const [tNationalityAR, setTNationalityAR] = useState('مصري الجنسية');
  const [tReligionAR, setTReligionAR] = useState('');
  const [tAddressAR, setTAddressAR] = useState('');
  const [tPhone, setTPhone] = useState('');
  const [tEmail, setTEmail] = useState('');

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
    setLandlordNameAR(landlord.nameAR || landlord.nameEN || '');
    setLandlordNationalId(landlord.nationalId || '');
    setLandlordNationalityAR(landlord.nationalityAR || 'مصري الجنسية');
    setLandlordReligionAR(landlord.religionAR || '');
    setLandlordAddressAR(landlord.addressAR || '');
    setLandlordInstapayPhone(landlord.instapayPhone || landlord.contactPhone || '');
  };

  const applyTenantSelection = (t: TenantProfile | undefined) => {
    if (!t) return;
    setSelectedTenantId(t.id);
    setTenantNameAR(t.fullName || '');
    setTenantNationalId(t.nationalId || '');
    setTenantIdIssuePlace(t.idIssuePlace || '');
    setTenantNationalityAR(t.nationalityAR || 'مصري الجنسية');
    setTenantReligionAR(t.religionAR || '');
    setTenantAddressAR(t.addressAR || '');
    setTenantPhone(t.phone || '');
    setTenantEmail(t.email || '');
  };

  const applyPropertySelection = (prop: PropertyUnit | undefined) => {
    if (!prop) return;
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

    const matchedTenant =
      tenants.find(t => t.id === prop.tenantId) ||
      (prop.tenantNationalId ? tenants.find(t => t.nationalId === prop.tenantNationalId) : undefined);

    if (matchedTenant) {
      applyTenantSelection(matchedTenant);
    } else if (prop.tenantName) {
      setSelectedTenantId('');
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
    setDraftClauses(JSON.parse(JSON.stringify(contractTemplate.clauses)));
    setShowBuilderClauses(false);
    applyLandlordDefaults();

    const targetProp = seedProperty || properties[0];
    if (targetProp) {
      applyPropertySelection(targetProp);
    } else {
      setSelectedPropertyId('');
      setSelectedTenantId(tenants[0]?.id || '');
      if (tenants[0]) applyTenantSelection(tenants[0]);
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
    setSelectedTenantId(ctr.tenantId || '');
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

    setTenantNameAR(ctr.tenantSnapshot.nameAR);
    setTenantNationalId(ctr.tenantSnapshot.nationalId);
    setTenantIdIssuePlace(ctr.tenantSnapshot.idIssuePlace);
    setTenantNationalityAR(ctr.tenantSnapshot.nationalityAR);
    setTenantReligionAR(ctr.tenantSnapshot.religionAR);
    setTenantAddressAR(ctr.tenantSnapshot.addressAR);
    setTenantPhone(ctr.tenantSnapshot.phone);
    setTenantEmail(ctr.tenantSnapshot.email);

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
    setInventoryText((ctr.inventoryItems || []).join('\n'));
    setDraftClauses(JSON.parse(JSON.stringify(ctr.clauses || contractTemplate.clauses)));
    setShowBuilderClauses(false);
    setShowBuilder(true);
  };

  const handleSaveContract = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingContract(true);
    try {
      const payload: Partial<LeaseContractRecord> = {
        propertyId: selectedPropertyId,
        tenantId: selectedTenantId,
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
        tenantSnapshot: {
          nameAR: tenantNameAR,
          nationalId: tenantNationalId,
          idIssuePlace: tenantIdIssuePlace,
          nationalityAR: tenantNationalityAR,
          religionAR: tenantReligionAR,
          addressAR: tenantAddressAR,
          phone: tenantPhone,
          email: tenantEmail
        },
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
        inventoryItems: inventoryText
          .split('\n')
          .map(line => line.trim())
          .filter(Boolean),
        clauses: draftClauses
      };

      if (editingContract) {
        if (!canEdit) {
          onNotify('error', 'Read-only viewer role cannot update lease contracts directly. Submit a change request instead.');
          return;
        }
        const res = await propertyApi.updateContract(token, editingContract.id, payload);
        onContractUpdated(res.contract);
        setSelectedContractId(res.contract.id);
        onNotify('success', `Updated lease contract ${res.contract.contractNumber}.`);
      } else {
        if (!canCreate) {
          onNotify('error', 'Read-only viewer role cannot create lease contracts directly. Submit a change request instead.');
          return;
        }
        const res = await propertyApi.createContract(token, payload);
        onContractCreated(res.contract);
        setSelectedContractId(res.contract.id);
        onNotify('success', `Generated auto-filled contract ${res.contract.contractNumber}.`);
      }
      setShowBuilder(false);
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
      await propertyApi.deleteContract(token, id);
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
    if (!canEdit && !canCustomize) {
      onNotify('error', 'Read-only viewer role cannot modify landlord profile directly.');
      return;
    }
    setSavingLandlord(true);
    try {
      const res = await propertyApi.updateLandlord(token, lpForm);
      onLandlordUpdated(res.landlord);
      onNotify('success', 'Saved Landlord National ID & personal profile.');
    } catch (err: any) {
      onNotify('error', err?.message || 'Failed to save Landlord profile.');
    } finally {
      setSavingLandlord(false);
    }
  };

  const openAddTenant = () => {
    setEditingTenant(null);
    setTFullName('');
    setTNationalId('');
    setTIdIssuePlace('');
    setTNationalityAR('مصري الجنسية');
    setTReligionAR('');
    setTAddressAR('');
    setTPhone('');
    setTEmail('');
    setShowTenantForm(true);
  };

  const openEditTenant = (t: TenantProfile) => {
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
    if (editingTenant ? !canEdit : !canCreate && !canEdit) {
      onNotify('error', 'Read-only viewer role cannot modify tenant records directly.');
      return;
    }
    setSavingTenant(true);
    try {
      const payload: Partial<TenantProfile> = {
        fullName: tFullName,
        nationalId: tNationalId,
        idIssuePlace: tIdIssuePlace,
        nationalityAR: tNationalityAR,
        religionAR: tReligionAR,
        addressAR: tAddressAR,
        phone: tPhone,
        email: tEmail
      };
      if (editingTenant) {
        const res = await propertyApi.updateTenant(token, editingTenant.id, payload);
        onTenantUpdated(res.tenant);
        onNotify('success', `Updated tenant National ID record for ${res.tenant.fullName}.`);
      } else {
        const res = await propertyApi.createTenant(token, payload);
        onTenantAdded(res.tenant);
        onNotify('success', `Registered tenant ${res.tenant.fullName}.`);
      }
      setShowTenantForm(false);
    } catch (err: any) {
      onNotify('error', err?.message || 'Unable to save tenant National ID record.');
    } finally {
      setSavingTenant(false);
    }
  };

  const handleDeleteTenant = async (id: string) => {
    if (!canEdit) {
      onNotify('error', 'Read-only viewer role cannot delete tenant records directly.');
      return;
    }
    try {
      await propertyApi.deleteTenant(token, id);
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
          <div className="flex flex-wrap items-center gap-2">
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
                        <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 rounded">
                          {ctr.status}
                        </span>
                      </div>
                      <p dir="rtl" className="font-arabic text-xs font-bold text-slate-800 dark:text-slate-200 text-left">
                        المستأجر: {ctr.tenantSnapshot.nameAR}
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
                  <div className="text-xs">
                    <p className="font-bold text-slate-900 dark:text-white">
                      {selectedContract.contractNumber} — {selectedContract.unitSnapshot.unitCode}
                    </p>
                    <p className="text-slate-500">
                      Landlord ID: <span className="font-mono"><MaskedValue value={selectedContract.landlordSnapshot.nationalId || '—'} maskText="••••••••••••••" /></span> · Tenant ID:{' '}
                      <span className="font-mono"><MaskedValue value={selectedContract.tenantSnapshot.nationalId || '—'} maskText="••••••••••••••" /></span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {canWrite && typeof window !== 'undefined' && typeof (window as any).openRentalPaymentModalFromSuite === 'function' && (
                      <button
                        type="button"
                        onClick={() => {
                          const linkedUnit = properties.find(p => p.id === selectedContract.propertyId);
                          (window as any).openRentalPaymentModalFromSuite?.({
                            contractId: selectedContract.id,
                            propertyId: selectedContract.propertyId,
                            unitCode: selectedContract.unitSnapshot.unitCode,
                            property: linkedUnit?.nameEN || selectedContract.unitSnapshot.addressAR || selectedContract.unitSnapshot.unitCode,
                            tenantName: selectedContract.tenantSnapshot.nameAR,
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

                <ContractDocumentSheet contract={selectedContract} />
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
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* First Party: Landlord National ID Card */}
          <form
            onSubmit={handleSaveLandlordProfile}
            className="lg:col-span-5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  First Party — Landlord National ID (الطرف الأول المؤجر)
                </h3>
                <p className="text-[11px] text-slate-500">
                  Auto-fills landlord name, 14-digit National ID, address, and Instapay number in every contract.
                </p>
              </div>
            </div>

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
                  onChange={e => setLpForm({ ...lpForm, nameAR: e.target.value })}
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
                  onChange={e => setLpForm({ ...lpForm, nameEN: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  National ID (الرقم القومي)
                </label>
                <input
                  type="text"
                  value={lpForm.nationalId || ''}
                  onChange={e => setLpForm({ ...lpForm, nationalId: e.target.value })}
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
                  onChange={e => setLpForm({ ...lpForm, nationalityAR: e.target.value })}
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
                  onChange={e => setLpForm({ ...lpForm, religionAR: e.target.value })}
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
                onChange={e => setLpForm({ ...lpForm, addressAR: e.target.value })}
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
                  onChange={e => setLpForm({ ...lpForm, instapayPhone: e.target.value })}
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
                  onChange={e => setLpForm({ ...lpForm, contactPhone: e.target.value })}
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
                  onChange={e => setLpForm({ ...lpForm, contactEmail: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
            </div>

            {(canEdit || canCustomize) && (
              <div className="pt-2 flex justify-end">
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

          {/* Second Party: Registered Tenants Directory */}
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
              {(canCreate || canEdit) && (
                <button
                  type="button"
                  onClick={openAddTenant}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Register Tenant ID</span>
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
                    {tenants.map(t => (
                      <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4">
                          <p dir="rtl" className="font-arabic font-bold text-slate-900 dark:text-white text-left">
                            {t.fullName}
                          </p>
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
                          {(canCreate || canEdit) && (
                            <button
                              type="button"
                              onClick={() => openEditTenant(t)}
                              className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold text-[11px] cursor-pointer"
                            >
                              Edit
                            </button>
                          )}
                          {canEdit &&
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
                    ))}
                  </tbody>
                </table>
              </div>
            )}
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
              {/* Step 1: Select Unit & Tenant to Auto-Fill */}
              <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/40 dark:bg-blue-950/20 grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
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
                    2. Registered Tenant National ID
                  </label>
                  <select
                    value={selectedTenantId}
                    onChange={e => applyTenantSelection(tenants.find(t => t.id === e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="">-- Select Registered Tenant --</option>
                    {tenants.map(t => (
                      <option key={t.id} value={t.id}>
                        {t.fullName} {t.nationalId ? `(${isPrivacyMasked ? '••••••••' : maskSensitiveId(t.nationalId)})` : ''}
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
                    <option value="Draft">Draft</option>
                    <option value="Expired">Expired</option>
                    <option value="Terminated">Terminated</option>
                  </select>
                </div>
              </div>

              {/* Landlord & Tenant Auto-filled Details */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                  <p className="font-bold text-slate-800 dark:text-slate-200">First Party — Landlord (المؤجر)</p>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-slate-500 mb-0.5">Name (AR)</label>
                      <input
                        dir="rtl"
                        type="text"
                        value={landlordNameAR}
                        onChange={e => setLandlordNameAR(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-500 mb-0.5">National ID</label>
                      <input
                        type="text"
                        value={landlordNationalId}
                        onChange={e => setLandlordNationalId(e.target.value)}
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
                        onChange={e => setLandlordNationalityAR(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-500 mb-0.5">Instapay / Bank Phone</label>
                      <input
                        type="text"
                        value={landlordInstapayPhone}
                        onChange={e => setLandlordInstapayPhone(e.target.value)}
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
                      onChange={e => setLandlordAddressAR(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                    />
                  </div>
                </div>

                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                  <p className="font-bold text-slate-800 dark:text-slate-200">Second Party — Tenant (المستأجر)</p>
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

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowBuilder(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingContract}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                >
                  {savingContract ? 'Saving...' : editingContract ? 'Update Contract' : 'Create Auto-Filled Contract'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ADD / EDIT TENANT NATIONAL ID */}
      {showTenantForm && (
        <div
          className="no-print fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          onClick={() => setShowTenantForm(false)}
        >
          <div
            className="w-full max-w-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-6 space-y-4 text-xs"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingTenant ? `Edit Tenant: ${editingTenant.fullName}` : 'Register Tenant National ID Profile'}
              </h4>
              <button
                type="button"
                onClick={() => setShowTenantForm(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveTenant} className="space-y-3">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Tenant Full Name as on National ID *
                </label>
                <input
                  dir="rtl"
                  type="text"
                  required
                  value={tFullName}
                  onChange={e => setTFullName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    14-Digit National ID
                  </label>
                  <input
                    type="text"
                    value={tNationalId}
                    onChange={e => setTNationalId(e.target.value)}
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
                    onChange={e => setTIdIssuePlace(e.target.value)}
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
                    onChange={e => setTNationalityAR(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Religion</label>
                  <input
                    dir="rtl"
                    type="text"
                    value={tReligionAR}
                    onChange={e => setTReligionAR(e.target.value)}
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
                  onChange={e => setTAddressAR(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Phone / WhatsApp</label>
                  <input
                    type="tel"
                    value={tPhone}
                    onChange={e => setTPhone(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Email</label>
                  <input
                    type="email"
                    value={tEmail}
                    onChange={e => setTEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowTenantForm(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingTenant}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                >
                  {savingTenant ? 'Saving...' : 'Save Tenant ID'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
