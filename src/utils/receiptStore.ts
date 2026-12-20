import type { PropertyReceipt } from '../types/propertyReceipt';
import { getCurrentUserScopeKey, isClientDemoSession } from './personalIdStore';
import { normalizePropertyReceipt } from './receiptNormalizer';

export const REGISTERED_RECEIPTS_STORAGE_KEY = 'pro_registered_receipts_v1';
export const DEMO_REGISTERED_RECEIPTS_KEY = 'pro_demo_registered_receipts_v1';
const LEGACY_RENTAL_RECEIPTS_KEY = 'pro_rental_receipts_v1';

interface ScopedReceiptStoreBucket {
  items: PropertyReceipt[];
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

export function generateReceiptNumber(existingCount = 0, prefix = 'PI'): string {
  const year = new Date().getFullYear();
  const seq = String(Math.max(1, Math.floor(existingCount) + 1)).padStart(4, '0');
  return `${prefix}-${year}-${seq}`;
}

export function normalizeStoredPropertyReceipt(
  raw: Partial<PropertyReceipt> | Record<string, any> | null | undefined,
  fallbackIndex = 0
): PropertyReceipt {
  const scrubbed = scrubPersonalRentalId(raw && typeof raw === 'object' ? (raw as Record<string, any>) : {});
  const now = new Date().toISOString();
  const fallbackId = sanitizeField(
    scrubbed.id || `rcp_${Date.now()}_${fallbackIndex}_${Math.random().toString(36).slice(2, 6)}`,
    100
  );
  const fallbackNumber = sanitizeField(
    scrubbed.receiptNumber || scrubbed.receiptSerial || generateReceiptNumber(fallbackIndex),
    60
  );
  const paymentDateVal = sanitizeField(scrubbed.paymentDate || scrubbed.date || now.slice(0, 10), 20);
  const coverageStartVal = sanitizeField(scrubbed.coverageStart || scrubbed.coverageStartPeriod || '', 10);
  const coverageEndVal = sanitizeField(scrubbed.coverageEnd || scrubbed.coverageEndPeriod || '', 10);
  const rawCovMode = sanitizeField(scrubbed.coverageMode || scrubbed.billingMode || '', 20).toLowerCase();
  const coverageModeVal = rawCovMode === 'advance' || rawCovMode === 'arrears' ? rawCovMode : undefined;
  const rentalTermVal = sanitizeField(scrubbed.rentalTerm || scrubbed.billingTerm || '', 40);
  const normalized = normalizePropertyReceipt(
    {
      ...scrubbed,
      id: fallbackId,
      receiptNumber: fallbackNumber,
      propertyNameEN: scrubbed.propertyNameEN ?? scrubbed.propertyName ?? 'Property Unit',
      propertyNameAR: scrubbed.propertyNameAR ?? '',
      unitCode: scrubbed.unitCode ?? '—',
      paymentDate: paymentDateVal,
      billingPeriod: scrubbed.billingPeriod || coverageStartVal || paymentDateVal.slice(0, 7),
      ...(coverageStartVal ? { coverageStart: coverageStartVal } : {}),
      ...(coverageEndVal ? { coverageEnd: coverageEndVal } : {}),
      ...(coverageModeVal ? { coverageMode: coverageModeVal } : {}),
      ...(rentalTermVal ? { rentalTerm: rentalTermVal } : {}),
      createdAt: scrubbed.createdAt || now,
      updatedAt: scrubbed.updatedAt || now
    },
    fallbackIndex
  );
  if (typeof scrubbed.syncPending === 'boolean') {
    normalized.syncPending = scrubbed.syncPending;
  }
  return normalized;
}

function readLegacyVanillaReceipts(demoMode: boolean): PropertyReceipt[] {
  if (typeof window === 'undefined' || demoMode || !hasAuthenticatedClientSession()) return [];
  const out: PropertyReceipt[] = [];
  const seen = new Set<string>();
  try {
    const raw = window.localStorage.getItem(LEGACY_RENTAL_RECEIPTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    for (let i = 0; i < parsed.length; i++) {
      const item = parsed[i] as any;
      if (!item || typeof item !== 'object' || !item.id) continue;
      const normalized = normalizeStoredPropertyReceipt(item, i);
      if (!normalized.id || seen.has(normalized.id)) continue;
      seen.add(normalized.id);
      out.push(normalized);
    }
  } catch {
    // ignore malformed legacy data
  }
  return out;
}

function readLocalReceiptBucket(userId?: string, email?: string, isDemo?: boolean): ScopedReceiptStoreBucket {
  if (typeof window === 'undefined') {
    return { items: [], deletedIds: [] };
  }
  const demoMode = isClientDemoSession(isDemo);
  const scopeKey = getCurrentUserScopeKey(userId, email, demoMode);
  try {
    if (demoMode) {
      const raw = window.sessionStorage.getItem(DEMO_REGISTERED_RECEIPTS_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === 'object') {
        return {
          items: Array.isArray(parsed.items)
            ? parsed.items.map((r: any, i: number) => normalizeStoredPropertyReceipt(r, i))
            : [],
          deletedIds: Array.isArray(parsed.deletedIds)
            ? parsed.deletedIds.map((d: any) => sanitizeField(d, 100)).filter(Boolean)
            : []
        };
      }
      return { items: [], deletedIds: [] };
    }
    const rawMap = window.localStorage.getItem(REGISTERED_RECEIPTS_STORAGE_KEY);
    if (!rawMap) return { items: [], deletedIds: [] };
    const parsedMap = JSON.parse(rawMap);
    const bucket = parsedMap && typeof parsedMap === 'object' ? (parsedMap[scopeKey] || parsedMap.default) : null;
    if (!bucket || typeof bucket !== 'object') return { items: [], deletedIds: [] };
    return {
      items: Array.isArray(bucket.items)
        ? bucket.items.map((r: any, i: number) => normalizeStoredPropertyReceipt(r, i))
        : [],
      deletedIds: Array.isArray(bucket.deletedIds)
        ? bucket.deletedIds.map((d: any) => sanitizeField(d, 100)).filter(Boolean)
        : []
    };
  } catch {
    return { items: [], deletedIds: [] };
  }
}

function writeLocalReceiptBucket(
  bucket: ScopedReceiptStoreBucket,
  userId?: string,
  email?: string,
  isDemo?: boolean
): void {
  if (typeof window === 'undefined') return;
  const demoMode = isClientDemoSession(isDemo);
  const scopeKey = getCurrentUserScopeKey(userId, email, demoMode);
  try {
    const cleanBucket: ScopedReceiptStoreBucket = {
      items: bucket.items.map((r, i) => normalizeStoredPropertyReceipt(r, i)),
      deletedIds: Array.from(new Set(bucket.deletedIds.map(d => sanitizeField(d, 100)).filter(Boolean))).slice(0, 300),
      updatedAt: new Date().toISOString()
    };
    if (demoMode) {
      window.sessionStorage.setItem(DEMO_REGISTERED_RECEIPTS_KEY, JSON.stringify(cleanBucket));
      return;
    }
    let map: Record<string, ScopedReceiptStoreBucket> = {};
    try {
      const raw = window.localStorage.getItem(REGISTERED_RECEIPTS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      if (parsed && typeof parsed === 'object') map = parsed;
    } catch {
      map = {};
    }
    map[scopeKey] = cleanBucket;
    window.localStorage.setItem(REGISTERED_RECEIPTS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore quota/storage errors
  }
}

export function loadLocalReceipts(userId?: string, email?: string, isDemo?: boolean): PropertyReceipt[] {
  return readLocalReceiptBucket(userId, email, isDemo).items;
}

export function loadLocalDeletedReceiptIds(userId?: string, email?: string, isDemo?: boolean): string[] {
  return readLocalReceiptBucket(userId, email, isDemo).deletedIds;
}

export function upsertLocalReceipt(
  receipt: Partial<PropertyReceipt>,
  userId?: string,
  email?: string,
  isDemo?: boolean,
  replaceId?: string
): PropertyReceipt {
  const bucket = readLocalReceiptBucket(userId, email, isDemo);
  const normalized = normalizeStoredPropertyReceipt(
    {
      ...receipt,
      receiptNumber:
        sanitizeField(receipt.receiptNumber, 60) ||
        generateReceiptNumber(bucket.items.length, isClientDemoSession(isDemo) ? 'PI-DEMO' : 'PI'),
      updatedAt: receipt.updatedAt || new Date().toISOString()
    },
    bucket.items.length
  );
  const filtered = bucket.items.filter(r => r.id !== normalized.id && (!replaceId || r.id !== replaceId));
  const nextItems = [normalized, ...filtered];
  const nextDeleted = bucket.deletedIds.filter(id => id !== normalized.id && (!replaceId || id !== replaceId));
  writeLocalReceiptBucket({ items: nextItems, deletedIds: nextDeleted }, userId, email, isDemo);
  return normalized;
}

export function removeLocalReceipt(
  id: string,
  userId?: string,
  email?: string,
  isDemo?: boolean
): void {
  const cleanId = sanitizeField(id, 100);
  if (!cleanId) return;
  const bucket = readLocalReceiptBucket(userId, email, isDemo);
  const nextItems = bucket.items.filter(r => r.id !== cleanId);
  const nextDeleted = bucket.deletedIds.includes(cleanId) ? bucket.deletedIds : [cleanId, ...bucket.deletedIds];
  writeLocalReceiptBucket({ items: nextItems, deletedIds: nextDeleted }, userId, email, isDemo);
}

export function restoreLocalReceiptSnapshot(
  receipt: PropertyReceipt,
  userId?: string,
  email?: string,
  isDemo?: boolean
): void {
  upsertLocalReceipt(receipt, userId, email, isDemo);
}

export function dispatchReceiptWorkspaceRefresh(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent('forecaster:rental-workspace-refresh'));
  } catch {}
}

export function mergeWorkspaceReceipts(
  remoteReceipts: PropertyReceipt[] | undefined,
  userId?: string,
  email?: string,
  isDemo?: boolean
): PropertyReceipt[] {
  const demoMode = isClientDemoSession(isDemo);
  const bucket = readLocalReceiptBucket(userId, email, demoMode);
  const deletedSet = new Set(bucket.deletedIds);
  const byId = new Map<string, PropertyReceipt>();

  const remoteList = Array.isArray(remoteReceipts) ? remoteReceipts : [];
  for (let i = 0; i < remoteList.length; i++) {
    const raw = remoteList[i];
    if (!raw || typeof raw !== 'object') continue;
    const rcp = normalizeStoredPropertyReceipt(raw, i);
    if (!deletedSet.has(rcp.id)) {
      byId.set(rcp.id, rcp);
    }
  }

  for (let i = 0; i < bucket.items.length; i++) {
    const localItem = normalizeStoredPropertyReceipt(bucket.items[i], i);
    const existing = byId.get(localItem.id);
    if (!existing) {
      byId.set(localItem.id, localItem);
      continue;
    }
    const localTime = Date.parse(localItem.updatedAt || localItem.createdAt || '') || 0;
    const remoteTime = Date.parse(existing.updatedAt || existing.createdAt || '') || 0;
    const preferLocal = Boolean(localItem.syncPending) || localTime >= remoteTime;
    const merged: PropertyReceipt = preferLocal
      ? normalizeStoredPropertyReceipt({ ...existing, ...localItem }, i)
      : normalizeStoredPropertyReceipt({ ...localItem, ...existing }, i);
    byId.set(localItem.id, merged);
  }

  const legacyList = readLegacyVanillaReceipts(demoMode);
  for (let i = 0; i < legacyList.length; i++) {
    const legacy = legacyList[i];
    if (deletedSet.has(legacy.id) || byId.has(legacy.id)) continue;
    byId.set(legacy.id, legacy);
  }

  return Array.from(byId.values()).sort((a, b) => {
    const tA = Date.parse(a.updatedAt || a.createdAt || a.paymentDate || '') || 0;
    const tB = Date.parse(b.updatedAt || b.createdAt || b.paymentDate || '') || 0;
    return tB - tA;
  });
}

export function hydrateRegisteredReceiptsFromBackup(
  restoredReceipts: Partial<PropertyReceipt>[] | undefined,
  mode: 'merge' | 'replace' = 'merge',
  userId?: string,
  email?: string,
  isDemo?: boolean
): PropertyReceipt[] {
  if (typeof window === 'undefined' || isClientDemoSession(isDemo)) {
    return [];
  }
  const incomingRaw = Array.isArray(restoredReceipts) ? restoredReceipts : [];
  const normalizedIncoming: PropertyReceipt[] = [];
  for (let i = 0; i < incomingRaw.length; i++) {
    const raw = incomingRaw[i] as any;
    if (!raw || typeof raw !== 'object' || !raw.id) continue;
    normalizedIncoming.push(
      normalizeStoredPropertyReceipt(
        {
          ...raw,
          syncPending: false
        },
        i
      )
    );
  }

  if (mode === 'replace') {
    writeLocalReceiptBucket({ items: normalizedIncoming, deletedIds: [] }, userId, email, false);
    return normalizedIncoming;
  }

  const currentBucket = readLocalReceiptBucket(userId, email, false);
  const restoredIdSet = new Set(normalizedIncoming.map(r => r.id));
  const nextDeletedIds = currentBucket.deletedIds.filter(id => !restoredIdSet.has(id));
  if (nextDeletedIds.length !== currentBucket.deletedIds.length) {
    writeLocalReceiptBucket({ items: currentBucket.items, deletedIds: nextDeletedIds }, userId, email, false);
  }
  const merged = mergeWorkspaceReceipts(normalizedIncoming, userId, email, false);
  writeLocalReceiptBucket({ items: merged, deletedIds: nextDeletedIds }, userId, email, false);
  return merged;
}

if (typeof window !== 'undefined') {
  (window as any).ForecasterReceiptStore = {
    hydrateRegisteredReceiptsFromBackup,
    mergeWorkspaceReceipts,
    loadLocalReceipts,
    upsertLocalReceipt,
    removeLocalReceipt,
    dispatchReceiptWorkspaceRefresh
  };
}
