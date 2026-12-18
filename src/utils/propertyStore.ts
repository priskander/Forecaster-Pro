import type { PropertyUnit } from '../types/propertyReceipt';
import { getCurrentUserScopeKey, isClientDemoSession } from './personalIdStore';
import { normalizePropertyUnit } from './receiptNormalizer';

export const REGISTERED_PROPERTIES_STORAGE_KEY = 'pro_registered_properties_v1';
export const DEMO_REGISTERED_PROPERTIES_KEY = 'pro_demo_registered_properties_v1';
const LEGACY_RPM_STORAGE_KEY = 'pro_rental_properties_v1';

interface ScopedPropertyStoreBucket {
  items: PropertyUnit[];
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

export function normalizeStoredPropertyUnit(
  raw: Partial<PropertyUnit> | Record<string, any> | null | undefined,
  fallbackIndex = 0
): PropertyUnit {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const fallbackNameEN = sanitizeField(src.nameEN || src.name || src.title || src.unit || '', 140) || 'Property Unit';
  const fallbackNameAR = sanitizeField(src.nameAR || src.name || src.title || fallbackNameEN, 140);
  const fallbackCode = sanitizeField(
    src.code || (src.id ? String(src.id).slice(0, 10).toUpperCase() : `U-${fallbackIndex + 1}`),
    24
  );
  const base = normalizePropertyUnit(
    {
      ...src,
      code: fallbackCode,
      nameEN: fallbackNameEN,
      nameAR: fallbackNameAR,
      addressEN: sanitizeField(src.addressEN ?? src.address ?? src.city ?? '', 220),
      addressAR: sanitizeField(src.addressAR ?? src.address ?? '', 220),
      monthlyRent: src.monthlyRent ?? src.defaultRent ?? src.rentAmount ?? 0,
      defaultSecurityDeposit: src.defaultSecurityDeposit ?? src.defaultDeposit ?? src.monthlyRent ?? src.defaultRent ?? 0
    },
    fallbackIndex
  );
  if (typeof src.syncPending === 'boolean') {
    base.syncPending = src.syncPending;
  }
  if (src.updatedAt) {
    base.updatedAt = sanitizeField(src.updatedAt, 40) || base.updatedAt;
  }
  return base;
}

function readLegacyVanillaProperties(demoMode: boolean): PropertyUnit[] {
  if (typeof window === 'undefined') return [];
  const out: PropertyUnit[] = [];
  const seen = new Set<string>();

  const pushRawList = (rawList: unknown) => {
    if (!Array.isArray(rawList)) return;
    for (let i = 0; i < rawList.length; i++) {
      const item = rawList[i] as any;
      if (!item || typeof item !== 'object') continue;
      const unit = normalizeStoredPropertyUnit(item, i);
      if (!unit.id || seen.has(unit.id)) continue;
      seen.add(unit.id);
      out.push(unit);
    }
  };

  try {
    if (typeof (window as any).rpmGetProperties === 'function') {
      pushRawList((window as any).rpmGetProperties());
    }
  } catch {}

  if (!demoMode && hasAuthenticatedClientSession()) {
    try {
      const raw = window.localStorage.getItem(LEGACY_RPM_STORAGE_KEY);
      if (raw) {
        pushRawList(JSON.parse(raw));
      }
    } catch {}
  }

  return out;
}

function readLocalPropertyBucket(userId?: string, email?: string, isDemo?: boolean): ScopedPropertyStoreBucket {
  if (typeof window === 'undefined') {
    return { items: [], deletedIds: [] };
  }
  const demoMode = isClientDemoSession(isDemo);
  const scopeKey = getCurrentUserScopeKey(userId, email, demoMode);
  try {
    if (demoMode) {
      const raw = window.sessionStorage.getItem(DEMO_REGISTERED_PROPERTIES_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === 'object') {
        return {
          items: Array.isArray(parsed.items)
            ? parsed.items.map((p: any, i: number) => normalizeStoredPropertyUnit(p, i))
            : [],
          deletedIds: Array.isArray(parsed.deletedIds)
            ? parsed.deletedIds.map((d: any) => sanitizeField(d, 80)).filter(Boolean)
            : []
        };
      }
      return { items: [], deletedIds: [] };
    }
    const rawMap = window.localStorage.getItem(REGISTERED_PROPERTIES_STORAGE_KEY);
    if (!rawMap) return { items: [], deletedIds: [] };
    const parsedMap = JSON.parse(rawMap);
    const bucket = parsedMap && typeof parsedMap === 'object' ? (parsedMap[scopeKey] || parsedMap.default) : null;
    if (!bucket || typeof bucket !== 'object') return { items: [], deletedIds: [] };
    return {
      items: Array.isArray(bucket.items)
        ? bucket.items.map((p: any, i: number) => normalizeStoredPropertyUnit(p, i))
        : [],
      deletedIds: Array.isArray(bucket.deletedIds)
        ? bucket.deletedIds.map((d: any) => sanitizeField(d, 80)).filter(Boolean)
        : []
    };
  } catch {
    return { items: [], deletedIds: [] };
  }
}

function writeLocalPropertyBucket(
  bucket: ScopedPropertyStoreBucket,
  userId?: string,
  email?: string,
  isDemo?: boolean
): void {
  if (typeof window === 'undefined') return;
  const demoMode = isClientDemoSession(isDemo);
  const scopeKey = getCurrentUserScopeKey(userId, email, demoMode);
  try {
    const cleanBucket: ScopedPropertyStoreBucket = {
      items: bucket.items.map((p, i) => normalizeStoredPropertyUnit(p, i)),
      deletedIds: Array.from(new Set(bucket.deletedIds.map(d => sanitizeField(d, 80)).filter(Boolean))).slice(0, 200),
      updatedAt: new Date().toISOString()
    };
    if (demoMode) {
      window.sessionStorage.setItem(DEMO_REGISTERED_PROPERTIES_KEY, JSON.stringify(cleanBucket));
      return;
    }
    let map: Record<string, ScopedPropertyStoreBucket> = {};
    try {
      const raw = window.localStorage.getItem(REGISTERED_PROPERTIES_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      if (parsed && typeof parsed === 'object') map = parsed;
    } catch {
      map = {};
    }
    map[scopeKey] = cleanBucket;
    window.localStorage.setItem(REGISTERED_PROPERTIES_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore quota/storage errors
  }
}

export function loadLocalProperties(userId?: string, email?: string, isDemo?: boolean): PropertyUnit[] {
  return readLocalPropertyBucket(userId, email, isDemo).items;
}

export function upsertLocalProperty(
  property: Partial<PropertyUnit>,
  userId?: string,
  email?: string,
  isDemo?: boolean,
  replaceId?: string
): PropertyUnit {
  const normalized = normalizeStoredPropertyUnit({
    ...property,
    updatedAt: property.updatedAt || new Date().toISOString()
  });
  const bucket = readLocalPropertyBucket(userId, email, isDemo);
  const filtered = bucket.items.filter(p => p.id !== normalized.id && (!replaceId || p.id !== replaceId));
  const nextItems = [normalized, ...filtered];
  const nextDeleted = bucket.deletedIds.filter(id => id !== normalized.id && (!replaceId || id !== replaceId));
  writeLocalPropertyBucket({ items: nextItems, deletedIds: nextDeleted }, userId, email, isDemo);
  return normalized;
}

export function removeLocalProperty(
  id: string,
  userId?: string,
  email?: string,
  isDemo?: boolean
): void {
  const cleanId = sanitizeField(id, 80);
  if (!cleanId) return;
  const bucket = readLocalPropertyBucket(userId, email, isDemo);
  const nextItems = bucket.items.filter(p => p.id !== cleanId);
  const nextDeleted = bucket.deletedIds.includes(cleanId) ? bucket.deletedIds : [cleanId, ...bucket.deletedIds];
  writeLocalPropertyBucket({ items: nextItems, deletedIds: nextDeleted }, userId, email, isDemo);
}

export function dispatchPropertyWorkspaceRefresh(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent('forecaster:rental-workspace-refresh'));
  } catch {}
}

export function mergeWorkspaceProperties(
  remoteProperties: PropertyUnit[] | undefined,
  userId?: string,
  email?: string,
  isDemo?: boolean
): PropertyUnit[] {
  const demoMode = isClientDemoSession(isDemo);
  const bucket = readLocalPropertyBucket(userId, email, demoMode);
  const deletedSet = new Set(bucket.deletedIds);
  const byId = new Map<string, PropertyUnit>();

  const remoteList = Array.isArray(remoteProperties) ? remoteProperties : [];
  for (let i = 0; i < remoteList.length; i++) {
    const unit = normalizeStoredPropertyUnit(remoteList[i], i);
    if (!deletedSet.has(unit.id)) {
      byId.set(unit.id, unit);
    }
  }

  for (let i = 0; i < bucket.items.length; i++) {
    const localItem = normalizeStoredPropertyUnit(bucket.items[i], i);
    const existing = byId.get(localItem.id);
    if (!existing) {
      byId.set(localItem.id, localItem);
      continue;
    }
    const localTime = Date.parse(localItem.updatedAt || '') || 0;
    const remoteTime = Date.parse(existing.updatedAt || '') || 0;
    const preferLocal = Boolean(localItem.syncPending) || localTime >= remoteTime;
    const merged: PropertyUnit = preferLocal
      ? { ...existing, ...localItem }
      : { ...localItem, ...existing };
    byId.set(localItem.id, merged);
  }

  const legacyList = readLegacyVanillaProperties(demoMode);
  for (let i = 0; i < legacyList.length; i++) {
    const legacy = legacyList[i];
    if (deletedSet.has(legacy.id) || byId.has(legacy.id)) continue;
    const duplicateByCodeName = Array.from(byId.values()).some(
      existing =>
        existing.code.trim().toLowerCase() === legacy.code.trim().toLowerCase() &&
        existing.nameEN.trim().toLowerCase() === legacy.nameEN.trim().toLowerCase()
    );
    if (!duplicateByCodeName) {
      byId.set(legacy.id, legacy);
    }
  }

  return Array.from(byId.values());
}

export function hydrateRegisteredPropertiesFromBackup(
  restoredProperties: Partial<PropertyUnit>[] | undefined,
  mode: 'merge' | 'replace' = 'merge',
  userId?: string,
  email?: string,
  isDemo?: boolean
): PropertyUnit[] {
  if (typeof window === 'undefined' || isClientDemoSession(isDemo)) {
    return [];
  }
  const incomingRaw = Array.isArray(restoredProperties) ? restoredProperties : [];
  const normalizedIncoming: PropertyUnit[] = [];
  for (let i = 0; i < incomingRaw.length; i++) {
    const raw = incomingRaw[i] as any;
    if (!raw || typeof raw !== 'object' || !raw.id) continue;
    normalizedIncoming.push(
      normalizeStoredPropertyUnit(
        {
          ...raw,
          syncPending: false
        },
        i
      )
    );
  }

  if (mode === 'replace') {
    writeLocalPropertyBucket({ items: normalizedIncoming, deletedIds: [] }, userId, email, false);
    return normalizedIncoming;
  }

  const currentBucket = readLocalPropertyBucket(userId, email, false);
  const restoredIdSet = new Set(normalizedIncoming.map(p => p.id));
  const nextDeletedIds = currentBucket.deletedIds.filter(id => !restoredIdSet.has(id));
  if (nextDeletedIds.length !== currentBucket.deletedIds.length) {
    writeLocalPropertyBucket({ items: currentBucket.items, deletedIds: nextDeletedIds }, userId, email, false);
  }
  const merged = mergeWorkspaceProperties(normalizedIncoming, userId, email, false);
  writeLocalPropertyBucket({ items: merged, deletedIds: nextDeletedIds }, userId, email, false);
  return merged;
}

if (typeof window !== 'undefined') {
  (window as any).ForecasterPropertyStore = {
    hydrateRegisteredPropertiesFromBackup,
    mergeWorkspaceProperties,
    loadLocalProperties,
    dispatchPropertyWorkspaceRefresh
  };
}
