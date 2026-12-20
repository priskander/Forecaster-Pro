import type { LeaseContractRecord } from '../types/propertyReceipt';
import { createDefaultContractTemplate } from './contractTemplate';
import { getCurrentUserScopeKey, isClientDemoSession } from './personalIdStore';
import { normalizeLeaseContractRecord } from './receiptNormalizer';

export const REGISTERED_CONTRACTS_STORAGE_KEY = 'pro_registered_contracts_v1';
export const DEMO_REGISTERED_CONTRACTS_KEY = 'pro_demo_registered_contracts_v1';
const LEGACY_RENTAL_CONTRACTS_KEY = 'pro_rental_contracts_v1';

const VALID_CONTRACT_STATUSES = new Set<LeaseContractRecord['status']>([
  'Draft',
  'Active',
  'Pending Renewal',
  'Expired',
  'Terminated'
]);

const VALID_PAYMENT_FREQUENCIES = new Set<NonNullable<LeaseContractRecord['frequency']>>([
  'Monthly',
  'Quarterly',
  'Semi-Annual',
  'Annual'
]);

const VALID_CURRENCIES = new Set<LeaseContractRecord['unitSnapshot']['currency']>([
  'EGP',
  'USD',
  'SAR',
  'EUR'
]);

interface ScopedContractStoreBucket {
  items: LeaseContractRecord[];
  deletedIds: string[];
  updatedAt?: string;
}

function sanitizeField(val: unknown, maxLen = 200): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function scrubPersonalRentalId<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(item => scrubPersonalRentalId(item)) as unknown as T;
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  const out: Record<string, unknown> = {};
  Object.keys(value as Record<string, unknown>).forEach(key => {
    const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (normalizedKey === 'personalrentalid') return;
    const rawVal = (value as Record<string, unknown>)[key];
    if (rawVal !== undefined) {
      out[key] = scrubPersonalRentalId(rawVal);
    }
  });
  return out as T;
}

function hasAuthenticatedClientSession(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.localStorage.getItem('forecaster_explicit_logout') === 'true') return false;
    return Boolean(
      window.localStorage.getItem('forecaster_auth_user') ||
        window.localStorage.getItem('forecaster_auth_token') ||
        (window as any).__forecasterSupabaseConnected
    );
  } catch {
    return false;
  }
}

export function generateContractNumber(existingCount = 0, prefix = 'LC'): string {
  const year = new Date().getFullYear();
  const seq = String(Math.max(1, Math.floor(existingCount) + 1)).padStart(4, '0');
  return `${prefix}-${year}-${seq}`;
}

function normalizeContractStatus(rawStatus: unknown): LeaseContractRecord['status'] {
  const clean = sanitizeField(rawStatus, 40).toLowerCase();
  if (clean === 'draft' || clean === 'pending') return 'Draft';
  if (clean === 'pending renewal' || clean === 'needs renewal') return 'Pending Renewal';
  if (clean === 'expired' || clean === 'finished') return 'Expired';
  if (clean === 'terminated' || clean === 'cancelled' || clean === 'canceled') return 'Terminated';
  if (clean === 'active' || clean === 'registered') return 'Active';
  const exact = sanitizeField(rawStatus, 40) as LeaseContractRecord['status'];
  return VALID_CONTRACT_STATUSES.has(exact) ? exact : 'Active';
}

function normalizeCurrency(rawCurrency: unknown): LeaseContractRecord['unitSnapshot']['currency'] {
  const clean = sanitizeField(rawCurrency, 10).toUpperCase() as LeaseContractRecord['unitSnapshot']['currency'];
  return VALID_CURRENCIES.has(clean) ? clean : 'EGP';
}

function toFiniteNumber(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export function normalizeStoredLeaseContract(
  raw: Partial<LeaseContractRecord> | Record<string, any> | null | undefined,
  fallbackIndex = 0
): LeaseContractRecord {
  const scrubbed = scrubPersonalRentalId(raw && typeof raw === 'object' ? (raw as Record<string, any>) : {});
  const base = normalizeLeaseContractRecord(scrubbed);
  const now = new Date().toISOString();
  const id = sanitizeField(base.id || scrubbed.id || `ctr_local_${Date.now()}_${fallbackIndex}`, 100);
  const fallbackNumber = generateContractNumber(fallbackIndex);
  const contractNumber = sanitizeField(
    base.contractNumber || scrubbed.contractNumber || scrubbed.reference || fallbackNumber,
    60
  );
  const status = normalizeContractStatus(base.status ?? scrubbed.status);
  const startDate = sanitizeField(base.startDate || scrubbed.startDate || now.slice(0, 10), 20);
  const endDate = sanitizeField(base.endDate || scrubbed.endDate || startDate, 20);
  const contractDate = sanitizeField(base.contractDate || scrubbed.contractDate || startDate || now.slice(0, 10), 20);

  const tpl = createDefaultContractTemplate();
  const rawLandlord = base.landlordSnapshot && typeof base.landlordSnapshot === 'object'
    ? base.landlordSnapshot
    : ({} as Partial<LeaseContractRecord['landlordSnapshot']>);
  const rawUnit = base.unitSnapshot && typeof base.unitSnapshot === 'object'
    ? base.unitSnapshot
    : ({} as Partial<LeaseContractRecord['unitSnapshot']>);

  const primaryTenantSnap = {
    ...(base.tenantSnapshot?.id ? { id: sanitizeField(base.tenantSnapshot.id, 100) } : {}),
    nameAR: sanitizeField(base.tenantSnapshot?.nameAR || scrubbed.tenantName || '', 180),
    nationalityAR: sanitizeField(base.tenantSnapshot?.nationalityAR || 'مصري الجنسية', 80),
    religionAR: sanitizeField(base.tenantSnapshot?.religionAR || '', 60),
    addressAR: sanitizeField(base.tenantSnapshot?.addressAR || '', 260),
    nationalId: sanitizeField(base.tenantSnapshot?.nationalId || '', 60),
    idIssuePlace: sanitizeField(base.tenantSnapshot?.idIssuePlace || '', 120),
    phone: sanitizeField(base.tenantSnapshot?.phone || scrubbed.phone || '', 40),
    email: sanitizeField(base.tenantSnapshot?.email || scrubbed.email || '', 140)
  };

  const tenantSnapshots = Array.isArray(base.tenantSnapshots) && base.tenantSnapshots.length > 0
    ? base.tenantSnapshots.map(s => ({
        ...(s.id ? { id: sanitizeField(s.id, 100) } : {}),
        nameAR: sanitizeField(s.nameAR, 180),
        nationalityAR: sanitizeField(s.nationalityAR || 'مصري الجنسية', 80),
        religionAR: sanitizeField(s.religionAR, 60),
        addressAR: sanitizeField(s.addressAR, 260),
        nationalId: sanitizeField(s.nationalId, 60),
        idIssuePlace: sanitizeField(s.idIssuePlace, 120),
        phone: sanitizeField(s.phone, 40),
        email: sanitizeField(s.email, 140)
      }))
    : primaryTenantSnap.nameAR || primaryTenantSnap.nationalId || primaryTenantSnap.phone
    ? [{ ...primaryTenantSnap, ...(base.tenantId ? { id: primaryTenantSnap.id || base.tenantId } : {}) }]
    : [];

  const monthlyRent = toFiniteNumber(rawUnit.monthlyRent ?? scrubbed.rentAmount ?? 0);
  const securityDeposit = toFiniteNumber(rawUnit.securityDeposit ?? scrubbed.deposit ?? 0);
  const unitCode = sanitizeField(rawUnit.unitCode || scrubbed.unitCode || scrubbed.property || '', 80);
  const unitNumber = sanitizeField(rawUnit.unitNumber || scrubbed.unitNumber || scrubbed.property || '', 80);

  const normalized: LeaseContractRecord = {
    ...base,
    id,
    contractNumber,
    propertyId: sanitizeField(base.propertyId || scrubbed.propertyId || '', 100),
    tenantId: sanitizeField(base.tenantId || scrubbed.tenantId || '', 100),
    tenantIds: Array.isArray(base.tenantIds) ? base.tenantIds.map(t => sanitizeField(t, 100)).filter(Boolean) : [],
    status,
    contractDay: sanitizeField(base.contractDay || '', 40),
    contractDate,
    contractTime: sanitizeField(base.contractTime || '', 30),
    notaryOffice: sanitizeField(base.notaryOffice ?? tpl.defaultNotaryOffice, 160),
    notaryOfficial: sanitizeField(base.notaryOfficial ?? tpl.defaultNotaryOfficial, 160),
    headerTitleAR: sanitizeField(base.headerTitleAR || tpl.headerTitleAR, 160),
    headerSubtitleAR: sanitizeField(base.headerSubtitleAR ?? tpl.headerSubtitleAR, 200),
    legalNoticeAR: sanitizeField(base.legalNoticeAR ?? tpl.legalNoticeAR, 200),
    lawReferenceAR: sanitizeField(base.lawReferenceAR ?? tpl.lawReferenceAR, 240),
    preambleAR: sanitizeField(base.preambleAR || tpl.preambleAR, 600),
    landlordSnapshot: {
      nameAR: sanitizeField(rawLandlord.nameAR || '', 180),
      nationalityAR: sanitizeField(rawLandlord.nationalityAR || '', 80),
      religionAR: sanitizeField(rawLandlord.religionAR || '', 60),
      addressAR: sanitizeField(rawLandlord.addressAR || '', 260),
      nationalId: sanitizeField(rawLandlord.nationalId || '', 60),
      phone: sanitizeField(rawLandlord.phone || '', 40),
      instapayPhone: sanitizeField(rawLandlord.instapayPhone || '', 40)
    },
    tenantSnapshot: tenantSnapshots[0] || primaryTenantSnap,
    tenantSnapshots,
    unitSnapshot: {
      unitCode,
      unitNumber,
      floorNumber: sanitizeField(rawUnit.floorNumber || '', 40),
      addressAR: sanitizeField(rawUnit.addressAR || '', 260),
      usagePurposeAR: sanitizeField(rawUnit.usagePurposeAR || '', 160),
      monthlyRent,
      monthlyRentWords: sanitizeField(rawUnit.monthlyRentWords || '', 240),
      securityDeposit,
      securityDepositWords: sanitizeField(rawUnit.securityDepositWords || '', 240),
      currency: normalizeCurrency(rawUnit.currency ?? scrubbed.currency)
    },
    startDate,
    endDate,
    leaseDuration: sanitizeField(base.leaseDuration || '', 80),
    terminationNoticePeriod: sanitizeField(base.terminationNoticePeriod || tpl.terminationNoticePeriod, 80),
    lateGracePeriod: sanitizeField(base.lateGracePeriod || tpl.lateGracePeriod, 80),
    inventoryItems: Array.isArray(base.inventoryItems)
      ? base.inventoryItems.slice(0, 60).map(item => sanitizeField(item, 240)).filter(Boolean)
      : [],
    clauses: Array.isArray(base.clauses) && base.clauses.length > 0
      ? base.clauses.map((c, idx) => ({
          id: sanitizeField(c?.id || `clause_${idx + 1}`, 80),
          order: Number.isFinite(Number(c?.order)) ? Number(c.order) : idx + 1,
          titleAR: sanitizeField(c?.titleAR, 240),
          titleEN: sanitizeField(c?.titleEN, 240),
          bodyAR: typeof c?.bodyAR === 'string' ? c.bodyAR.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, 4000) : '',
          enabled: c?.enabled !== false
        }))
      : tpl.clauses.map(c => ({ ...c })),
    createdAt: sanitizeField(base.createdAt || scrubbed.createdAt || now, 40),
    createdBy: sanitizeField(base.createdBy || scrubbed.createdBy || 'Local Workspace', 120),
    updatedAt: sanitizeField(base.updatedAt || scrubbed.updatedAt || now, 40)
  };

  const rawTaxRate = Number(base.taxRate ?? scrubbed.taxRate);
  if (Number.isFinite(rawTaxRate) && rawTaxRate >= 0) {
    normalized.taxRate = Math.min(100, rawTaxRate);
  }
  const rawTaxPaidBy = sanitizeField(base.taxPaidBy ?? scrubbed.taxPaidBy, 20).toLowerCase();
  if (rawTaxPaidBy === 'landlord' || rawTaxPaidBy === 'tenant') {
    normalized.taxPaidBy = rawTaxPaidBy;
  }
  const rawRole = sanitizeField(base.contractRole ?? scrubbed.contractRole, 20).toLowerCase();
  if (rawRole === 'landlord' || rawRole === 'tenant' || rawRole === '') {
    if (base.contractRole !== undefined || scrubbed.contractRole !== undefined) {
      normalized.contractRole = rawRole as '' | 'landlord' | 'tenant';
    }
  }
  const rawFreq = sanitizeField(base.frequency ?? scrubbed.frequency, 24) as NonNullable<LeaseContractRecord['frequency']>;
  if (VALID_PAYMENT_FREQUENCIES.has(rawFreq)) {
    normalized.frequency = rawFreq;
  }
  const rawBillingMode = sanitizeField((base as any).billingMode ?? scrubbed.billingMode, 20).toLowerCase();
  if (rawBillingMode === 'advance' || rawBillingMode === 'arrears') {
    normalized.billingMode = rawBillingMode;
  }
  const rawNextPay = sanitizeField(base.nextPaymentDate ?? scrubbed.nextPaymentDate, 20);
  if (rawNextPay) {
    normalized.nextPaymentDate = rawNextPay;
  }
  const rawAlertDays = parseInt(String(base.alertDays ?? scrubbed.alertDays ?? ''), 10);
  if (Number.isFinite(rawAlertDays) && rawAlertDays > 0) {
    normalized.alertDays = rawAlertDays;
  }
  const rawDocLink = sanitizeField(base.documentLink ?? scrubbed.documentLink, 500);
  if (rawDocLink) {
    normalized.documentLink = rawDocLink;
  }
  const rawNotes = typeof (base.notes ?? scrubbed.notes) === 'string'
    ? String(base.notes ?? scrubbed.notes).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, 2000)
    : '';
  if (rawNotes) {
    normalized.notes = rawNotes;
  }
  const rawRenewal = sanitizeField(base.renewalDecision ?? scrubbed.renewalDecision, 20).toLowerCase();
  if (rawRenewal === 'renewed' || rawRenewal === 'non-renew') {
    normalized.renewalDecision = rawRenewal;
  }

  if (typeof scrubbed.syncPending === 'boolean') {
    normalized.syncPending = scrubbed.syncPending;
  }

  return normalized;
}

function readLegacyVanillaContracts(demoMode: boolean): LeaseContractRecord[] {
  if (typeof window === 'undefined' || demoMode || !hasAuthenticatedClientSession()) return [];
  const out: LeaseContractRecord[] = [];
  const seen = new Set<string>();

  const pushRawList = (rawList: unknown) => {
    if (!Array.isArray(rawList)) return;
    for (let i = 0; i < rawList.length; i++) {
      const item = rawList[i] as any;
      if (!item || typeof item !== 'object' || !item.id) continue;
      const normalized = normalizeStoredLeaseContract(item, i);
      if (!normalized.id || seen.has(normalized.id)) continue;
      seen.add(normalized.id);
      out.push(normalized);
    }
  };

  try {
    const raw = window.localStorage.getItem(LEGACY_RENTAL_CONTRACTS_KEY);
    if (raw) {
      pushRawList(JSON.parse(raw));
    }
  } catch {
    // ignore malformed legacy data
  }

  try {
    if (typeof (window as any).getRentalInMemoryState === 'function') {
      const mem = (window as any).getRentalInMemoryState();
      pushRawList(mem?.rentalContracts);
    }
  } catch {
    // ignore memory accessor errors
  }

  return out;
}

function readLocalContractBucket(userId?: string, email?: string, isDemo?: boolean): ScopedContractStoreBucket {
  if (typeof window === 'undefined') {
    return { items: [], deletedIds: [] };
  }
  const demoMode = isClientDemoSession(isDemo);
  const scopeKey = getCurrentUserScopeKey(userId, email, demoMode);
  try {
    if (demoMode) {
      const raw = window.sessionStorage.getItem(DEMO_REGISTERED_CONTRACTS_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === 'object') {
        return {
          items: Array.isArray(parsed.items)
            ? parsed.items.map((c: any, i: number) => normalizeStoredLeaseContract(c, i))
            : [],
          deletedIds: Array.isArray(parsed.deletedIds)
            ? parsed.deletedIds.map((d: any) => sanitizeField(d, 100)).filter(Boolean)
            : []
        };
      }
      return { items: [], deletedIds: [] };
    }
    const rawMap = window.localStorage.getItem(REGISTERED_CONTRACTS_STORAGE_KEY);
    if (!rawMap) return { items: [], deletedIds: [] };
    const parsedMap = JSON.parse(rawMap);
    const bucket = parsedMap && typeof parsedMap === 'object' ? (parsedMap[scopeKey] || parsedMap.default) : null;
    if (!bucket || typeof bucket !== 'object') return { items: [], deletedIds: [] };
    return {
      items: Array.isArray(bucket.items)
        ? bucket.items.map((c: any, i: number) => normalizeStoredLeaseContract(c, i))
        : [],
      deletedIds: Array.isArray(bucket.deletedIds)
        ? bucket.deletedIds.map((d: any) => sanitizeField(d, 100)).filter(Boolean)
        : []
    };
  } catch {
    return { items: [], deletedIds: [] };
  }
}

function writeLocalContractBucket(
  bucket: ScopedContractStoreBucket,
  userId?: string,
  email?: string,
  isDemo?: boolean
): void {
  if (typeof window === 'undefined') return;
  const demoMode = isClientDemoSession(isDemo);
  const scopeKey = getCurrentUserScopeKey(userId, email, demoMode);
  try {
    const cleanBucket: ScopedContractStoreBucket = {
      items: bucket.items.map((c, i) => normalizeStoredLeaseContract(c, i)),
      deletedIds: Array.from(new Set(bucket.deletedIds.map(d => sanitizeField(d, 100)).filter(Boolean))).slice(0, 200),
      updatedAt: new Date().toISOString()
    };
    if (demoMode) {
      window.sessionStorage.setItem(DEMO_REGISTERED_CONTRACTS_KEY, JSON.stringify(cleanBucket));
      return;
    }
    let map: Record<string, ScopedContractStoreBucket> = {};
    try {
      const raw = window.localStorage.getItem(REGISTERED_CONTRACTS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      if (parsed && typeof parsed === 'object') map = parsed;
    } catch {
      map = {};
    }
    map[scopeKey] = cleanBucket;
    window.localStorage.setItem(REGISTERED_CONTRACTS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore quota/storage errors
  }
}

export function loadLocalContracts(userId?: string, email?: string, isDemo?: boolean): LeaseContractRecord[] {
  return readLocalContractBucket(userId, email, isDemo).items;
}

export function loadLocalDeletedContractIds(userId?: string, email?: string, isDemo?: boolean): string[] {
  return readLocalContractBucket(userId, email, isDemo).deletedIds;
}

export function upsertLocalContract(
  contract: Partial<LeaseContractRecord>,
  userId?: string,
  email?: string,
  isDemo?: boolean,
  replaceId?: string
): LeaseContractRecord {
  const bucket = readLocalContractBucket(userId, email, isDemo);
  const normalized = normalizeStoredLeaseContract(
    {
      ...contract,
      contractNumber: contract.contractNumber || generateContractNumber(bucket.items.length),
      updatedAt: contract.updatedAt || new Date().toISOString()
    },
    bucket.items.length
  );
  const filtered = bucket.items.filter(c => c.id !== normalized.id && (!replaceId || c.id !== replaceId));
  const nextItems = [normalized, ...filtered];
  const nextDeleted = bucket.deletedIds.filter(id => id !== normalized.id && (!replaceId || id !== replaceId));
  writeLocalContractBucket({ items: nextItems, deletedIds: nextDeleted }, userId, email, isDemo);
  return normalized;
}

export function removeLocalContract(
  id: string,
  userId?: string,
  email?: string,
  isDemo?: boolean
): void {
  const cleanId = sanitizeField(id, 100);
  if (!cleanId) return;
  const bucket = readLocalContractBucket(userId, email, isDemo);
  const nextItems = bucket.items.filter(c => c.id !== cleanId);
  const nextDeleted = bucket.deletedIds.includes(cleanId) ? bucket.deletedIds : [cleanId, ...bucket.deletedIds];
  writeLocalContractBucket({ items: nextItems, deletedIds: nextDeleted }, userId, email, isDemo);
}

export function restoreLocalContractSnapshot(
  contract: LeaseContractRecord,
  userId?: string,
  email?: string,
  isDemo?: boolean
): void {
  upsertLocalContract(contract, userId, email, isDemo);
}

export function dispatchContractWorkspaceRefresh(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent('forecaster:rental-workspace-refresh'));
  } catch {}
}

export function mergeWorkspaceContracts(
  remoteContracts: LeaseContractRecord[] | undefined,
  userId?: string,
  email?: string,
  isDemo?: boolean
): LeaseContractRecord[] {
  const demoMode = isClientDemoSession(isDemo);
  const bucket = readLocalContractBucket(userId, email, demoMode);
  const deletedSet = new Set(bucket.deletedIds);
  const byId = new Map<string, LeaseContractRecord>();

  const remoteList = Array.isArray(remoteContracts) ? remoteContracts : [];
  for (let i = 0; i < remoteList.length; i++) {
    const raw = remoteList[i];
    if (!raw || typeof raw !== 'object') continue;
    const ctr = normalizeStoredLeaseContract(raw, i);
    if (!deletedSet.has(ctr.id)) {
      byId.set(ctr.id, ctr);
    }
  }

  for (let i = 0; i < bucket.items.length; i++) {
    const localItem = normalizeStoredLeaseContract(bucket.items[i], i);
    const existing = byId.get(localItem.id);
    if (!existing) {
      byId.set(localItem.id, localItem);
      continue;
    }
    const localTime = Date.parse(localItem.updatedAt || '') || 0;
    const remoteTime = Date.parse(existing.updatedAt || '') || 0;
    const preferLocal = Boolean(localItem.syncPending) || localTime >= remoteTime;
    const merged: LeaseContractRecord = preferLocal
      ? normalizeStoredLeaseContract({ ...existing, ...localItem }, i)
      : normalizeStoredLeaseContract({ ...localItem, ...existing }, i);
    byId.set(localItem.id, merged);
  }

  const legacyList = readLegacyVanillaContracts(demoMode);
  for (let i = 0; i < legacyList.length; i++) {
    const legacy = legacyList[i];
    if (deletedSet.has(legacy.id) || byId.has(legacy.id)) continue;
    byId.set(legacy.id, legacy);
  }

  return Array.from(byId.values()).sort((a, b) => {
    const tA = Date.parse(a.updatedAt || a.createdAt || '') || 0;
    const tB = Date.parse(b.updatedAt || b.createdAt || '') || 0;
    return tB - tA;
  });
}

export function hydrateRegisteredContractsFromBackup(
  restoredContracts: Partial<LeaseContractRecord>[] | undefined,
  mode: 'merge' | 'replace' = 'merge',
  userId?: string,
  email?: string,
  isDemo?: boolean
): LeaseContractRecord[] {
  if (typeof window === 'undefined' || isClientDemoSession(isDemo)) {
    return [];
  }
  const incomingRaw = Array.isArray(restoredContracts) ? restoredContracts : [];
  const normalizedIncoming: LeaseContractRecord[] = [];
  for (let i = 0; i < incomingRaw.length; i++) {
    const raw = incomingRaw[i] as any;
    if (!raw || typeof raw !== 'object' || !raw.id) continue;
    normalizedIncoming.push(
      normalizeStoredLeaseContract(
        {
          ...raw,
          syncPending: false
        },
        i
      )
    );
  }

  if (mode === 'replace') {
    writeLocalContractBucket({ items: normalizedIncoming, deletedIds: [] }, userId, email, false);
    return normalizedIncoming;
  }

  const currentBucket = readLocalContractBucket(userId, email, false);
  const restoredIdSet = new Set(normalizedIncoming.map(c => c.id));
  const nextDeletedIds = currentBucket.deletedIds.filter(id => !restoredIdSet.has(id));
  if (nextDeletedIds.length !== currentBucket.deletedIds.length) {
    writeLocalContractBucket({ items: currentBucket.items, deletedIds: nextDeletedIds }, userId, email, false);
  }
  const merged = mergeWorkspaceContracts(normalizedIncoming, userId, email, false);
  writeLocalContractBucket({ items: merged, deletedIds: nextDeletedIds }, userId, email, false);
  return merged;
}

if (typeof window !== 'undefined') {
  (window as any).ForecasterContractStore = {
    hydrateRegisteredContractsFromBackup,
    mergeWorkspaceContracts,
    loadLocalContracts,
    dispatchContractWorkspaceRefresh
  };
}
