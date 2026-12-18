import type { LandlordProfile, TenantProfile } from '../types/propertyReceipt';

export type RegistrationStatus = 'active' | 'pending';

export interface PersonalRentalIdentity {
  nameAR: string;
  nameEN: string;
  nationalId: string;
  idIssuePlace: string;
  nationalityAR: string;
  religionAR: string;
  addressAR: string;
  instapayPhone: string;
  contactPhone: string;
  contactEmail: string;
  status?: RegistrationStatus;
  syncPending?: boolean;
  updatedAt?: string;
}

export type ActivePropertyRole = 'tenant' | 'landlord' | 'both';

const PERSONAL_ID_STORAGE_KEY = 'pro_personal_rental_id_v1';
const DEMO_PERSONAL_ID_KEY = 'pro_demo_personal_rental_id_v1';
const REGISTERED_TENANTS_STORAGE_KEY = 'pro_registered_tenants_v1';
const DEMO_REGISTERED_TENANTS_KEY = 'pro_demo_registered_tenants_v1';

interface ScopedTenantStoreBucket {
  items: TenantProfile[];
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

export function normalizeRegistrationStatus(
  rawStatus: unknown,
  hasRequiredIdentity = false
): RegistrationStatus {
  const clean = sanitizeField(rawStatus, 30).toLowerCase();
  if (clean === 'pending' || clean === 'draft' || clean === 'incomplete' || clean === 'not_set') {
    return hasRequiredIdentity && clean === 'pending' ? 'pending' : 'pending';
  }
  if ((clean === 'active' || clean === 'registered' || clean === 'completed') && hasRequiredIdentity) {
    return 'active';
  }
  return hasRequiredIdentity ? 'active' : 'pending';
}

export function resolveLandlordRegistrationStatus(
  landlord: Partial<LandlordProfile> | Partial<PersonalRentalIdentity> | null | undefined,
  hasPendingDraft = false
): RegistrationStatus {
  if (!landlord) return 'pending';
  const hasNationalId = Boolean(sanitizeField(landlord.nationalId, 30));
  if (hasPendingDraft) {
    return hasNationalId && sanitizeField((landlord as any).status, 30).toLowerCase() === 'active'
      ? 'active'
      : 'pending';
  }
  return normalizeRegistrationStatus((landlord as any).status, hasNationalId);
}

export function resolveTenantRegistrationStatus(
  tenant: Partial<TenantProfile> | null | undefined
): RegistrationStatus {
  if (!tenant) return 'pending';
  const hasRequired = Boolean(sanitizeField(tenant.fullName, 140) && sanitizeField(tenant.nationalId, 30));
  if (!hasRequired) return 'pending';
  const raw = sanitizeField(tenant.status, 30).toLowerCase();
  if (raw === 'pending' || raw === 'draft' || raw === 'incomplete') {
    return 'pending';
  }
  return 'active';
}

export function isClientDemoSession(isDemo?: boolean): boolean {
  if (isDemo) return true;
  if (typeof window !== 'undefined' && (window as any).__forecasterClientDemoMode === true) {
    return true;
  }
  return false;
}

export function getActivePropertyRole(): ActivePropertyRole {
  if (typeof window === 'undefined') return 'tenant';
  try {
    if (typeof (window as any).getPropertyRole === 'function') {
      const r = String((window as any).getPropertyRole() || '').toLowerCase();
      if (r === 'landlord' || r === 'both' || r === 'tenant') return r;
    }
    const authRaw = window.localStorage.getItem('forecaster_auth_user');
    const authUser = authRaw ? JSON.parse(authRaw) : null;
    if (authUser?.propertyRole === 'landlord' || authUser?.propertyRole === 'both' || authUser?.propertyRole === 'tenant') {
      return authUser.propertyRole;
    }
    const profRaw = window.localStorage.getItem('forecaster_profile_user');
    const prof = profRaw ? JSON.parse(profRaw) : null;
    if (prof?.propertyRole === 'landlord' || prof?.propertyRole === 'both' || prof?.propertyRole === 'tenant') {
      return prof.propertyRole;
    }
    const direct = window.localStorage.getItem('pro_property_role');
    if (direct === 'landlord' || direct === 'both' || direct === 'tenant') return direct;
  } catch {
    // ignore storage errors
  }
  return 'tenant';
}

export function getAppLang(): 'en' | 'ar' {
  if (typeof window === 'undefined') return 'en';
  try {
    if ((window as any).ForecasterI18n && typeof (window as any).ForecasterI18n.getLang === 'function') {
      return (window as any).ForecasterI18n.getLang() === 'ar' ? 'ar' : 'en';
    }
    return window.localStorage.getItem('forecaster_lang') === 'ar' ? 'ar' : 'en';
  } catch {
    return 'en';
  }
}

export function getCurrentUserScopeKey(userId?: string, email?: string, isDemo?: boolean): string {
  if (isDemo) return 'demo';
  const cleanId = sanitizeField(userId, 80);
  const cleanEmail = sanitizeField(email, 120).toLowerCase();
  if (cleanId) return cleanId;
  if (cleanEmail) return cleanEmail;
  if (typeof window !== 'undefined') {
    try {
      const authRaw = window.localStorage.getItem('forecaster_auth_user');
      const authUser = authRaw ? JSON.parse(authRaw) : null;
      if (authUser?.isDemo) return 'demo';
      if (authUser?.id) return String(authUser.id);
      if (authUser?.email) return String(authUser.email).toLowerCase();
    } catch {
      // ignore
    }
  }
  return 'default';
}

export function normalizePersonalIdentity(raw: Partial<PersonalRentalIdentity> | null | undefined): PersonalRentalIdentity {
  const src = raw && typeof raw === 'object' ? raw : {};
  const nationalId = sanitizeField(src.nationalId, 30);
  const explicitStatus = src.status === 'pending' && !nationalId ? 'pending' : normalizeRegistrationStatus(src.status, Boolean(nationalId));
  return {
    nameAR: sanitizeField(src.nameAR, 140),
    nameEN: sanitizeField(src.nameEN, 120),
    nationalId,
    idIssuePlace: sanitizeField(src.idIssuePlace, 100),
    nationalityAR: sanitizeField(src.nationalityAR || 'مصري الجنسية', 60) || 'مصري الجنسية',
    religionAR: sanitizeField(src.religionAR, 60),
    addressAR: sanitizeField(src.addressAR, 240),
    instapayPhone: sanitizeField(src.instapayPhone, 40),
    contactPhone: sanitizeField(src.contactPhone, 40),
    contactEmail: sanitizeField(src.contactEmail, 120),
    status: explicitStatus,
    ...(typeof src.syncPending === 'boolean' ? { syncPending: src.syncPending } : {}),
    updatedAt: sanitizeField(src.updatedAt, 40) || undefined
  };
}

export function hasPersonalIdDetails(identity: Partial<PersonalRentalIdentity> | null | undefined): boolean {
  if (!identity) return false;
  return Boolean(
    sanitizeField(identity.nationalId) ||
    sanitizeField(identity.addressAR) ||
    sanitizeField(identity.instapayPhone) ||
    sanitizeField(identity.idIssuePlace)
  );
}

export function loadPersonalRentalIdentity(userId?: string, email?: string, isDemo?: boolean): PersonalRentalIdentity | null {
  if (typeof window === 'undefined') return null;
  const demoMode = isClientDemoSession(isDemo);
  const scopeKey = getCurrentUserScopeKey(userId, email, demoMode);

  try {
    if (demoMode) {
      const demoRaw = window.sessionStorage.getItem(DEMO_PERSONAL_ID_KEY);
      if (demoRaw) return normalizePersonalIdentity(JSON.parse(demoRaw));
      return null;
    }

    const rawMap = window.localStorage.getItem(PERSONAL_ID_STORAGE_KEY);
    if (rawMap) {
      const parsed = JSON.parse(rawMap);
      if (parsed && typeof parsed === 'object') {
        const entry = parsed[scopeKey] || parsed.default || (parsed.nationalId !== undefined ? parsed : null);
        if (entry && typeof entry === 'object') {
          return normalizePersonalIdentity(entry);
        }
      }
    }

    // Fallback check on user profile / auth user records
    for (const k of ['forecaster_auth_user', 'forecaster_profile_user']) {
      const rawUser = window.localStorage.getItem(k);
      if (!rawUser) continue;
      const u = JSON.parse(rawUser);
      if (u?.personalRentalId && typeof u.personalRentalId === 'object') {
        return normalizePersonalIdentity(u.personalRentalId);
      }
    }
  } catch {
    // ignore storage/parse failures
  }
  return null;
}

export function savePersonalRentalIdentity(
  identity: Partial<PersonalRentalIdentity>,
  userId?: string,
  email?: string,
  isDemo?: boolean
): PersonalRentalIdentity {
  const nationalId = sanitizeField(identity.nationalId, 30);
  const normalized = normalizePersonalIdentity({
    ...identity,
    status: nationalId ? 'active' : 'pending',
    updatedAt: identity.updatedAt || new Date().toISOString()
  });

  if (typeof window === 'undefined') return normalized;
  const demoMode = isClientDemoSession(isDemo);
  const scopeKey = getCurrentUserScopeKey(userId, email, demoMode);

  try {
    if (demoMode) {
      window.sessionStorage.setItem(DEMO_PERSONAL_ID_KEY, JSON.stringify(normalized));
      return normalized;
    }

    let existingMap: Record<string, PersonalRentalIdentity> = {};
    try {
      const raw = window.localStorage.getItem(PERSONAL_ID_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      if (parsed && typeof parsed === 'object' && parsed.nationalId === undefined) {
        existingMap = parsed;
      }
    } catch {
      existingMap = {};
    }

    existingMap[scopeKey] = normalized;
    window.localStorage.setItem(PERSONAL_ID_STORAGE_KEY, JSON.stringify(existingMap));

    // Mirror onto user profile objects so role changes keep personal ID available everywhere
    for (const key of ['forecaster_auth_user', 'forecaster_profile_user']) {
      try {
        const rawUser = window.localStorage.getItem(key);
        if (!rawUser) continue;
        const parsedUser = JSON.parse(rawUser);
        if (parsedUser && typeof parsedUser === 'object') {
          parsedUser.personalRentalId = normalized;
          window.localStorage.setItem(key, JSON.stringify(parsedUser));
        }
      } catch {
        // ignore per-key errors
      }
    }
  } catch {
    // ignore quota/storage errors
  }

  return normalized;
}

export function hydrateLandlordWithPersonalId(
  landlord: Partial<LandlordProfile> | null | undefined,
  userId?: string,
  email?: string,
  isDemo?: boolean
): LandlordProfile {
  const base: LandlordProfile = {
    nameEN: sanitizeField(landlord?.nameEN, 120) || 'Property Owner',
    nameAR: sanitizeField(landlord?.nameAR, 140) || 'المالك / المؤجر',
    nationalId: sanitizeField(landlord?.nationalId, 30),
    nationalityAR: sanitizeField(landlord?.nationalityAR, 60),
    religionAR: sanitizeField(landlord?.religionAR, 60),
    addressAR: sanitizeField(landlord?.addressAR, 240),
    instapayPhone: sanitizeField(landlord?.instapayPhone, 40),
    taxRegNo: sanitizeField(landlord?.taxRegNo, 80),
    contactPhone: sanitizeField(landlord?.contactPhone, 40),
    contactEmail: sanitizeField(landlord?.contactEmail, 120),
    status: resolveLandlordRegistrationStatus(landlord)
  };

  const personal = loadPersonalRentalIdentity(userId, email, isDemo);
  if (!personal) return base;

  const isPlaceholderAR = !base.nameAR || base.nameAR === 'المالك / المؤجر' || base.nameAR === 'مالك العقار';
  const isPlaceholderEN = !base.nameEN || base.nameEN === 'Property Owner';

  const merged: LandlordProfile = {
    ...base,
    nameEN: isPlaceholderEN && personal.nameEN ? personal.nameEN : base.nameEN,
    nameAR: isPlaceholderAR && personal.nameAR ? personal.nameAR : base.nameAR,
    nationalId: base.nationalId || personal.nationalId,
    nationalityAR: base.nationalityAR || personal.nationalityAR,
    religionAR: base.religionAR || personal.religionAR,
    addressAR: base.addressAR || personal.addressAR,
    instapayPhone: base.instapayPhone || personal.instapayPhone,
    contactPhone: base.contactPhone || personal.contactPhone,
    contactEmail: base.contactEmail || personal.contactEmail
  };

  merged.status = resolveLandlordRegistrationStatus(merged);
  return merged;
}

export function normalizeTenantProfile(
  raw: Partial<TenantProfile> | null | undefined,
  fallbackIdx = 0
): TenantProfile {
  const src = raw && typeof raw === 'object' ? raw : {};
  const now = new Date().toISOString();
  const normalized: TenantProfile = {
    id: sanitizeField(src.id, 80) || `ten_local_${Date.now()}_${fallbackIdx}`,
    fullName: sanitizeField(src.fullName, 140),
    nationalId: sanitizeField(src.nationalId, 30),
    idIssuePlace: sanitizeField(src.idIssuePlace, 100),
    nationalityAR: sanitizeField(src.nationalityAR || 'مصري الجنسية', 60) || 'مصري الجنسية',
    religionAR: sanitizeField(src.religionAR, 60),
    addressAR: sanitizeField(src.addressAR, 240),
    phone: sanitizeField(src.phone, 40),
    email: sanitizeField(src.email, 120),
    updatedAt: sanitizeField(src.updatedAt, 40) || now
  };
  normalized.status = resolveTenantRegistrationStatus({ ...normalized, status: src.status });
  if (typeof src.syncPending === 'boolean') {
    normalized.syncPending = src.syncPending;
  }
  return normalized;
}

function readLocalTenantBucket(userId?: string, email?: string, isDemo?: boolean): ScopedTenantStoreBucket {
  if (typeof window === 'undefined') {
    return { items: [], deletedIds: [] };
  }
  const demoMode = isClientDemoSession(isDemo);
  const scopeKey = getCurrentUserScopeKey(userId, email, demoMode);
  try {
    if (demoMode) {
      const raw = window.sessionStorage.getItem(DEMO_REGISTERED_TENANTS_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === 'object') {
        return {
          items: Array.isArray(parsed.items) ? parsed.items.map((t: any, i: number) => normalizeTenantProfile(t, i)) : [],
          deletedIds: Array.isArray(parsed.deletedIds) ? parsed.deletedIds.map((d: any) => sanitizeField(d, 80)).filter(Boolean) : []
        };
      }
      return { items: [], deletedIds: [] };
    }
    const rawMap = window.localStorage.getItem(REGISTERED_TENANTS_STORAGE_KEY);
    if (!rawMap) return { items: [], deletedIds: [] };
    const parsedMap = JSON.parse(rawMap);
    const bucket = parsedMap && typeof parsedMap === 'object' ? (parsedMap[scopeKey] || parsedMap.default) : null;
    if (!bucket || typeof bucket !== 'object') return { items: [], deletedIds: [] };
    return {
      items: Array.isArray(bucket.items) ? bucket.items.map((t: any, i: number) => normalizeTenantProfile(t, i)) : [],
      deletedIds: Array.isArray(bucket.deletedIds) ? bucket.deletedIds.map((d: any) => sanitizeField(d, 80)).filter(Boolean) : []
    };
  } catch {
    return { items: [], deletedIds: [] };
  }
}

function writeLocalTenantBucket(bucket: ScopedTenantStoreBucket, userId?: string, email?: string, isDemo?: boolean): void {
  if (typeof window === 'undefined') return;
  const demoMode = isClientDemoSession(isDemo);
  const scopeKey = getCurrentUserScopeKey(userId, email, demoMode);
  try {
    const cleanBucket: ScopedTenantStoreBucket = {
      items: bucket.items.map((t, i) => normalizeTenantProfile(t, i)),
      deletedIds: Array.from(new Set(bucket.deletedIds.map(d => sanitizeField(d, 80)).filter(Boolean))).slice(0, 200),
      updatedAt: new Date().toISOString()
    };
    if (demoMode) {
      window.sessionStorage.setItem(DEMO_REGISTERED_TENANTS_KEY, JSON.stringify(cleanBucket));
      return;
    }
    let map: Record<string, ScopedTenantStoreBucket> = {};
    try {
      const raw = window.localStorage.getItem(REGISTERED_TENANTS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      if (parsed && typeof parsed === 'object') map = parsed;
    } catch {
      map = {};
    }
    map[scopeKey] = cleanBucket;
    window.localStorage.setItem(REGISTERED_TENANTS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function loadLocalTenants(userId?: string, email?: string, isDemo?: boolean): TenantProfile[] {
  return readLocalTenantBucket(userId, email, isDemo).items;
}

export function upsertLocalTenant(
  tenant: Partial<TenantProfile>,
  userId?: string,
  email?: string,
  isDemo?: boolean,
  replaceId?: string
): TenantProfile {
  const normalized = normalizeTenantProfile(tenant);
  const bucket = readLocalTenantBucket(userId, email, isDemo);
  const filtered = bucket.items.filter(t => t.id !== normalized.id && (!replaceId || t.id !== replaceId));
  const nextItems = [normalized, ...filtered];
  const nextDeleted = bucket.deletedIds.filter(id => id !== normalized.id && (!replaceId || id !== replaceId));
  writeLocalTenantBucket({ items: nextItems, deletedIds: nextDeleted }, userId, email, isDemo);
  return normalized;
}

export function removeLocalTenant(
  id: string,
  userId?: string,
  email?: string,
  isDemo?: boolean
): void {
  const cleanId = sanitizeField(id, 80);
  if (!cleanId) return;
  const bucket = readLocalTenantBucket(userId, email, isDemo);
  const nextItems = bucket.items.filter(t => t.id !== cleanId);
  const nextDeleted = bucket.deletedIds.includes(cleanId) ? bucket.deletedIds : [cleanId, ...bucket.deletedIds];
  writeLocalTenantBucket({ items: nextItems, deletedIds: nextDeleted }, userId, email, isDemo);
}

export function mergeWorkspaceTenants(
  remoteTenants: TenantProfile[] | undefined,
  userId?: string,
  email?: string,
  isDemo?: boolean
): TenantProfile[] {
  const bucket = readLocalTenantBucket(userId, email, isDemo);
  const deletedSet = new Set(bucket.deletedIds);
  const byId = new Map<string, TenantProfile>();

  const remoteList = Array.isArray(remoteTenants) ? remoteTenants : [];
  for (let i = 0; i < remoteList.length; i++) {
    const raw = remoteList[i] as any;
    const t = normalizeTenantProfile(
      {
        ...raw,
        fullName: raw?.fullName || raw?.name || '',
        phone: raw?.phone || raw?.mobile || ''
      },
      i
    );
    if (!deletedSet.has(t.id)) {
      byId.set(t.id, t);
    }
  }

  for (let i = 0; i < bucket.items.length; i++) {
    const localItem = normalizeTenantProfile(bucket.items[i], i);
    const existing = byId.get(localItem.id);
    if (!existing) {
      byId.set(localItem.id, localItem);
      continue;
    }
    const localTime = Date.parse(localItem.updatedAt || '') || 0;
    const remoteTime = Date.parse(existing.updatedAt || '') || 0;
    const mergedNationalId =
      localItem.syncPending || localTime >= remoteTime
        ? localItem.nationalId || existing.nationalId
        : existing.nationalId || localItem.nationalId;
    const eitherActive =
      resolveTenantRegistrationStatus(localItem) === 'active' ||
      resolveTenantRegistrationStatus(existing) === 'active';
    const baseMerged =
      localItem.syncPending || localTime >= remoteTime
        ? { ...existing, ...localItem }
        : { ...localItem, ...existing };
    byId.set(localItem.id, {
      ...baseMerged,
      fullName: baseMerged.fullName || localItem.fullName || existing.fullName,
      nationalId: mergedNationalId,
      status: resolveTenantRegistrationStatus({
        ...baseMerged,
        nationalId: mergedNationalId,
        status: eitherActive ? 'active' : baseMerged.status
      })
    });
  }

  return Array.from(byId.values()).sort((a, b) => {
    const ta = Date.parse(a.updatedAt || '') || 0;
    const tb = Date.parse(b.updatedAt || '') || 0;
    return tb - ta;
  });
}

export function hydrateRegisteredTenantsFromBackup(
  restoredTenants: Partial<TenantProfile>[] | undefined,
  mode: 'merge' | 'replace' = 'merge',
  userId?: string,
  email?: string,
  isDemo?: boolean
): TenantProfile[] {
  if (typeof window === 'undefined' || isClientDemoSession(isDemo)) {
    return [];
  }
  const incomingRaw = Array.isArray(restoredTenants) ? restoredTenants : [];
  const normalizedIncoming: TenantProfile[] = [];
  for (let i = 0; i < incomingRaw.length; i++) {
    const raw = incomingRaw[i] as any;
    if (!raw || typeof raw !== 'object') continue;
    const id = sanitizeField(raw.id, 80);
    const fullName = sanitizeField(raw.fullName || raw.name, 140);
    if (!id || !fullName) continue;
    normalizedIncoming.push(
      normalizeTenantProfile(
        {
          ...raw,
          id,
          fullName,
          nationalId: sanitizeField(raw.nationalId || raw.tenantNationalId, 30),
          phone: sanitizeField(raw.phone || raw.mobile, 40),
          syncPending: false
        },
        i
      )
    );
  }

  if (mode === 'replace') {
    writeLocalTenantBucket({ items: normalizedIncoming, deletedIds: [] }, userId, email, false);
    return normalizedIncoming;
  }

  // Merge mode: un-tombstone restored IDs so explicit backup restore recovers them while preserving active local records
  const currentBucket = readLocalTenantBucket(userId, email, false);
  const restoredIdSet = new Set(normalizedIncoming.map(t => t.id));
  const nextDeletedIds = currentBucket.deletedIds.filter(id => !restoredIdSet.has(id));
  if (nextDeletedIds.length !== currentBucket.deletedIds.length) {
    writeLocalTenantBucket({ items: currentBucket.items, deletedIds: nextDeletedIds }, userId, email, false);
  }

  const merged = mergeWorkspaceTenants(normalizedIncoming, userId, email, false);
  writeLocalTenantBucket({ items: merged, deletedIds: nextDeletedIds }, userId, email, false);
  return merged;
}

if (typeof window !== 'undefined') {
  (window as any).ForecasterPersonalIdStore = {
    hydrateRegisteredTenantsFromBackup,
    mergeWorkspaceTenants,
    loadLocalTenants,
    getCurrentUserScopeKey
  };
}
