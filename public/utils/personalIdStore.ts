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

const PLACEHOLDER_LANDLORD_NAMES = new Set([
  'property owner',
  'landlord',
  'owner',
  'مالك',
  'المالك',
  'المؤجر',
  'مؤجر',
  'مهاجر',
  'المهاجر',
  'مالك العقار',
  'المالك / المؤجر',
  'المالك/المؤجر',
  'مالك / المؤجر',
  'مالك / مؤجر',
  'المالك / مؤجر',
  'المالك / مهاجر',
  'مالك / مهاجر',
  'المالك/مهاجر',
  'مالك/مهاجر'
]);

function normalizeComparableText(val: unknown, maxLen = 140): string {
  return sanitizeField(val, maxLen)
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function isPlaceholderLandlordName(val: unknown): boolean {
  const clean = normalizeComparableText(val, 140);
  if (!clean) return true;
  return PLACEHOLDER_LANDLORD_NAMES.has(clean);
}

function readLandlordNameARFromRaw(raw: Record<string, any>): string {
  return (
    sanitizeField(raw.nameAR, 140) ||
    sanitizeField(raw.nameAr, 140) ||
    sanitizeField(raw.fullNameAR, 140) ||
    sanitizeField(raw.fullNameAr, 140) ||
    sanitizeField(raw.ownerNameAR, 140) ||
    sanitizeField(raw.ownerNameAr, 140) ||
    sanitizeField(raw.fullName, 140) ||
    sanitizeField(raw.name, 140) ||
    ''
  );
}

function readLandlordNameENFromRaw(raw: Record<string, any>): string {
  return (
    sanitizeField(raw.nameEN, 120) ||
    sanitizeField(raw.nameEn, 120) ||
    sanitizeField(raw.fullNameEN, 120) ||
    sanitizeField(raw.fullNameEn, 120) ||
    sanitizeField(raw.ownerNameEN, 120) ||
    sanitizeField(raw.ownerNameEn, 120) ||
    ''
  );
}

const LANDLORD_ROLE_VALUES = new Set([
  'landlord',
  'owner',
  'landlord / owner',
  'owner / landlord',
  'both',
  'first_party',
  'first party',
  'مالك',
  'المالك',
  'مؤجر',
  'المؤجر'
]);

function isLandlordRoleRecord(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const rec = raw as Record<string, any>;
  if (rec.isLandlord === true || rec.isOwner === true) return true;
  const roleTokens = [rec.role, rec.partyType, rec.type, rec.entityType, rec.kind, rec.accountRole];
  for (const token of roleTokens) {
    const clean = normalizeComparableText(token, 40);
    if (!clean) continue;
    if (LANDLORD_ROLE_VALUES.has(clean)) return true;
    const parts = clean.split(/[\s,/|+-]+/).filter(Boolean);
    if (parts.some(p => p === 'landlord' || p === 'owner')) return true;
  }
  return false;
}

export function normalizePersonalIdentity(raw: Partial<PersonalRentalIdentity> | null | undefined): PersonalRentalIdentity {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const nationalId = sanitizeField(src.nationalId ?? src.idNumber, 30);
  const rawStatus = sanitizeField(src.status, 30).toLowerCase();
  const explicitStatus = rawStatus === 'pending' && !nationalId ? 'pending' : normalizeRegistrationStatus(src.status, Boolean(nationalId));
  return {
    nameAR: readLandlordNameARFromRaw(src),
    nameEN: readLandlordNameENFromRaw(src),
    nationalId,
    idIssuePlace: sanitizeField(src.idIssuePlace, 100),
    nationalityAR: sanitizeField(src.nationalityAR || 'مصري الجنسية', 60) || 'مصري الجنسية',
    religionAR: sanitizeField(src.religionAR, 60),
    addressAR: sanitizeField(src.addressAR, 240),
    instapayPhone: sanitizeField(src.instapayPhone, 40),
    contactPhone: sanitizeField(src.contactPhone ?? src.phone, 40),
    contactEmail: sanitizeField(src.contactEmail ?? src.email, 120),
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

function hasAnyLandlordIdentitySignal(identity: PersonalRentalIdentity | null | undefined): boolean {
  if (!identity) return false;
  return Boolean(
    hasPersonalIdDetails(identity) ||
    !isPlaceholderLandlordName(identity.nameAR) ||
    !isPlaceholderLandlordName(identity.nameEN)
  );
}

function pickBestPersonalIdentity(
  candidates: PersonalRentalIdentity[],
  accountFallbackName?: string
): PersonalRentalIdentity | null {
  const valid = candidates.filter(hasAnyLandlordIdentitySignal);
  if (valid.length === 0) return candidates[0] || null;
  const acctLower = normalizeComparableText(accountFallbackName, 120);
  const isAccountOnlyStub = (id: PersonalRentalIdentity) => {
    if (!acctLower || hasPersonalIdDetails(id)) return false;
    const ar = normalizeComparableText(id.nameAR, 140);
    const en = normalizeComparableText(id.nameEN, 120);
    const arOk = !ar || isPlaceholderLandlordName(ar) || ar === acctLower;
    const enOk = !en || isPlaceholderLandlordName(en) || en === acctLower;
    return arOk && enOk;
  };
  return valid.sort((a, b) => {
    const aNid = sanitizeField(a.nationalId) ? 1 : 0;
    const bNid = sanitizeField(b.nationalId) ? 1 : 0;
    if (aNid !== bNid) return bNid - aNid;
    const aDetails = hasPersonalIdDetails(a) ? 1 : 0;
    const bDetails = hasPersonalIdDetails(b) ? 1 : 0;
    if (aDetails !== bDetails) return bDetails - aDetails;
    const aStub = isAccountOnlyStub(a) ? 1 : 0;
    const bStub = isAccountOnlyStub(b) ? 1 : 0;
    if (aStub !== bStub) return aStub - bStub;
    const aTime = Date.parse(a.updatedAt || '') || 0;
    const bTime = Date.parse(b.updatedAt || '') || 0;
    if (aTime !== bTime) return bTime - aTime;
    const aNames = (!isPlaceholderLandlordName(a.nameAR) ? 1 : 0) + (!isPlaceholderLandlordName(a.nameEN) ? 1 : 0);
    const bNames = (!isPlaceholderLandlordName(b.nameAR) ? 1 : 0) + (!isPlaceholderLandlordName(b.nameEN) ? 1 : 0);
    return bNames - aNames;
  })[0];
}

function readCandidateScopeKeys(userId?: string, email?: string, demoMode = false): string[] {
  if (demoMode) return ['demo'];
  const keys: string[] = [];
  const push = (k: unknown) => {
    const clean = sanitizeField(k, 120);
    if (clean && !keys.includes(clean)) keys.push(clean);
  };
  push(userId);
  if (email) push(String(email).trim().toLowerCase());
  if (typeof window !== 'undefined') {
    try {
      for (const storageKey of ['forecaster_auth_user', 'forecaster_profile_user']) {
        const raw = window.localStorage.getItem(storageKey);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          push(parsed.id);
          if (parsed.email) push(String(parsed.email).trim().toLowerCase());
        }
      }
    } catch {
      // ignore storage errors
    }
  }
  push('default');
  return keys;
}

function readLandlordRecordsFromTenantStore(
  userId?: string,
  email?: string,
  demoMode = false,
  extraTenantRecords?: unknown[]
): PersonalRentalIdentity[] {
  const out: PersonalRentalIdentity[] = [];
  const pushItems = (items: unknown) => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (isLandlordRoleRecord(item)) {
        out.push(normalizePersonalIdentity(item as Partial<PersonalRentalIdentity>));
      }
    }
  };
  pushItems(extraTenantRecords);
  if (typeof window === 'undefined') return out;
  try {
    if (demoMode) {
      const rawDemo = window.sessionStorage.getItem(DEMO_REGISTERED_TENANTS_KEY);
      if (rawDemo) {
        const parsedDemo = JSON.parse(rawDemo);
        if (Array.isArray(parsedDemo)) {
          pushItems(parsedDemo);
        } else if (parsedDemo && typeof parsedDemo === 'object') {
          pushItems((parsedDemo as any).items);
        }
      }
      return out;
    }
    const rawMap = window.localStorage.getItem(REGISTERED_TENANTS_STORAGE_KEY);
    if (rawMap) {
      const parsedMap = JSON.parse(rawMap);
      if (Array.isArray(parsedMap)) {
        pushItems(parsedMap);
      } else if (parsedMap && typeof parsedMap === 'object') {
        const scopeKeys = readCandidateScopeKeys(userId, email, false);
        const checked = new Set<string>();
        for (const k of scopeKeys) {
          const bucket = (parsedMap as Record<string, any>)[k];
          if (bucket && typeof bucket === 'object') {
            checked.add(k);
            pushItems(Array.isArray(bucket) ? bucket : bucket.items);
          }
        }
        for (const [k, bucket] of Object.entries(parsedMap as Record<string, any>)) {
          if (checked.has(k) || !bucket || typeof bucket !== 'object') continue;
          pushItems(Array.isArray(bucket) ? bucket : bucket.items);
        }
      }
    }
    const rawLegacy = window.localStorage.getItem('pro_rental_tenants_v1');
    if (rawLegacy) {
      const parsedLegacy = JSON.parse(rawLegacy);
      if (Array.isArray(parsedLegacy)) {
        pushItems(parsedLegacy);
      } else if (parsedLegacy && typeof parsedLegacy === 'object') {
        pushItems((parsedLegacy as any).items);
      }
    }
  } catch {
    // ignore storage/parse failures
  }
  return out;
}

export function loadPersonalRentalIdentity(
  userId?: string,
  email?: string,
  isDemo?: boolean,
  extraTenantRecords?: unknown[],
  accountFallbackName?: string
): PersonalRentalIdentity | null {
  if (typeof window === 'undefined') {
    const extra = readLandlordRecordsFromTenantStore(userId, email, Boolean(isDemo), extraTenantRecords);
    return pickBestPersonalIdentity(extra, accountFallbackName);
  }
  const demoMode = isClientDemoSession(isDemo);
  const candidates: PersonalRentalIdentity[] = [];

  try {
    if (demoMode) {
      const demoRaw = window.sessionStorage.getItem(DEMO_PERSONAL_ID_KEY);
      if (demoRaw) {
        candidates.push(normalizePersonalIdentity(JSON.parse(demoRaw)));
      }
      candidates.push(...readLandlordRecordsFromTenantStore(userId, email, true, extraTenantRecords));
      return pickBestPersonalIdentity(candidates, accountFallbackName);
    }

    const rawMap = window.localStorage.getItem(PERSONAL_ID_STORAGE_KEY);
    if (rawMap) {
      const parsed = JSON.parse(rawMap);
      if (parsed && typeof parsed === 'object') {
        const scopeKeys = readCandidateScopeKeys(userId, email, false);
        const seenScope = new Set<string>();
        for (const k of scopeKeys) {
          const entry = (parsed as Record<string, any>)[k];
          if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
            seenScope.add(k);
            candidates.push(normalizePersonalIdentity(entry));
          }
        }
        if (
          (parsed as Record<string, any>).nationalId !== undefined ||
          (parsed as Record<string, any>).nameAR !== undefined ||
          (parsed as Record<string, any>).nameAr !== undefined ||
          (parsed as Record<string, any>).fullNameAR !== undefined ||
          (parsed as Record<string, any>).fullNameAr !== undefined ||
          (parsed as Record<string, any>).fullName !== undefined ||
          (parsed as Record<string, any>).nameEN !== undefined ||
          (parsed as Record<string, any>).nameEn !== undefined
        ) {
          candidates.push(normalizePersonalIdentity(parsed));
        }
        for (const [k, entry] of Object.entries(parsed as Record<string, any>)) {
          if (seenScope.has(k)) continue;
          if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
            candidates.push(normalizePersonalIdentity(entry));
          }
        }
      }
    }

    // Fallback check on user profile / auth user records
    for (const k of ['forecaster_auth_user', 'forecaster_profile_user']) {
      const rawUser = window.localStorage.getItem(k);
      if (!rawUser) continue;
      const u = JSON.parse(rawUser);
      if (u?.personalRentalId && typeof u.personalRentalId === 'object') {
        candidates.push(normalizePersonalIdentity(u.personalRentalId));
      }
    }

    // Also include landlord/owner-tagged entries saved inside pro_registered_tenants_v1, pro_rental_tenants_v1, and caller-provided tenants (both pending & active)
    candidates.push(...readLandlordRecordsFromTenantStore(userId, email, false, extraTenantRecords));
  } catch {
    // ignore storage/parse failures
  }

  return pickBestPersonalIdentity(candidates, accountFallbackName);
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
  isDemo?: boolean,
  accountFallbackName?: string,
  tenantRecords?: unknown[]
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

  const personal = loadPersonalRentalIdentity(userId, email, isDemo, tenantRecords, accountFallbackName);
  if (!personal) return base;

  const cleanAccount = normalizeComparableText(accountFallbackName, 120);
  const baseMatchesAccountEN = Boolean(cleanAccount && normalizeComparableText(base.nameEN, 120) === cleanAccount);
  const baseMatchesAccountAR = Boolean(cleanAccount && normalizeComparableText(base.nameAR, 140) === cleanAccount);
  const baseHasPlaceholderAR = isPlaceholderLandlordName(base.nameAR) || baseMatchesAccountAR;
  const baseHasPlaceholderEN = isPlaceholderLandlordName(base.nameEN) || baseMatchesAccountEN;
  const personalHasId = hasPersonalIdDetails(personal);
  const personalNameAR = !isPlaceholderLandlordName(personal.nameAR) ? personal.nameAR : '';
  const personalNameEN = !isPlaceholderLandlordName(personal.nameEN) ? personal.nameEN : '';
  const hasSavedPersonalSignal = Boolean(personalHasId || personalNameAR || personalNameEN);
  const personalNewer = Boolean(personal.updatedAt && (Date.parse(personal.updatedAt) || 0) > 0 && !base.nationalId);
  const preferPersonal = Boolean(
    hasSavedPersonalSignal && (!base.nationalId || baseHasPlaceholderAR || baseHasPlaceholderEN || personalNewer)
  );

  const merged: LandlordProfile = {
    ...base,
    nameEN:
      (personalNameEN && (baseHasPlaceholderEN || preferPersonal))
        ? personalNameEN
        : (!baseHasPlaceholderEN && !preferPersonal ? base.nameEN : (personalNameEN || personalNameAR || base.nameEN)),
    nameAR:
      (personalNameAR && (baseHasPlaceholderAR || preferPersonal))
        ? personalNameAR
        : (!baseHasPlaceholderAR && !preferPersonal ? base.nameAR : (personalNameAR || personalNameEN || base.nameAR)),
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

export function syncTemplateWithLandlord<T extends { landlordNameEN?: string; landlordNameAR?: string; taxIdLabel?: string }>(
  template: T,
  landlord: Partial<LandlordProfile> | null | undefined,
  accountFallbackName?: string
): T {
  const cleanAccount = normalizeComparableText(accountFallbackName, 120);
  const landlordRawAR = landlord ? readLandlordNameARFromRaw(landlord as Record<string, any>) : '';
  const landlordRawEN = landlord ? readLandlordNameENFromRaw(landlord as Record<string, any>) : '';
  const validLandlordAR = !isPlaceholderLandlordName(landlordRawAR) ? landlordRawAR : '';
  const landlordENIsAccount = Boolean(
    cleanAccount && normalizeComparableText(landlordRawEN, 120) === cleanAccount
  );
  const hasLandlordRecord = Boolean(
    landlord && (
      sanitizeField(landlord.nationalId) ||
      sanitizeField(landlord.addressAR) ||
      sanitizeField(landlord.instapayPhone) ||
      validLandlordAR ||
      (!isPlaceholderLandlordName(landlordRawEN) && !landlordENIsAccount)
    )
  );
  const validLandlordEN =
    !isPlaceholderLandlordName(landlordRawEN) && (!hasLandlordRecord || !landlordENIsAccount)
      ? landlordRawEN
      : '';
  const tplAR = sanitizeField(template?.landlordNameAR, 140);
  const tplEN = sanitizeField(template?.landlordNameEN, 120);
  const validTplAR = !isPlaceholderLandlordName(tplAR) ? tplAR : '';
  const validTplEN =
    !isPlaceholderLandlordName(tplEN) && (!hasLandlordRecord || normalizeComparableText(tplEN, 120) !== cleanAccount)
      ? tplEN
      : '';

  const nextAR =
    validLandlordAR ||
    validTplAR ||
    validLandlordEN ||
    (!hasLandlordRecord && cleanAccount ? sanitizeField(accountFallbackName, 120) : '') ||
    'المؤجر';
  const nextEN =
    validLandlordEN ||
    validTplEN ||
    validLandlordAR ||
    (!hasLandlordRecord && cleanAccount ? sanitizeField(accountFallbackName, 120) : '') ||
    'Property Owner';

  return {
    ...template,
    landlordNameEN: nextEN,
    landlordNameAR: nextAR,
    ...(sanitizeField(template?.taxIdLabel) ? {} : (sanitizeField(landlord?.taxRegNo) ? { taxIdLabel: sanitizeField(landlord?.taxRegNo) } : {}))
  };
}

export function normalizeTenantProfile(
  raw: Partial<TenantProfile> | null | undefined,
  fallbackIdx = 0
): TenantProfile {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const now = new Date().toISOString();
  const extraMeta: Record<string, unknown> = {};
  for (const key of [
    'role',
    'partyType',
    'type',
    'entityType',
    'kind',
    'accountRole',
    'isLandlord',
    'isOwner',
    'nameAR',
    'nameAr',
    'nameEN',
    'nameEn',
    'fullNameAR',
    'fullNameAr',
    'fullNameEN',
    'fullNameEn',
    'ownerNameAR',
    'ownerNameAr',
    'ownerNameEN',
    'ownerNameEn',
    'instapayPhone',
    'contactPhone',
    'contactEmail'
  ]) {
    if (src[key] !== undefined && src[key] !== null && src[key] !== '') {
      extraMeta[key] = src[key];
    }
  }
  const normalized: TenantProfile = {
    ...(extraMeta as Partial<TenantProfile>),
    id: sanitizeField(src.id, 80) || `ten_local_${Date.now()}_${fallbackIdx}`,
    fullName: sanitizeField(src.fullName || src.name || src.nameAR || src.nameAr || src.nameEN || src.nameEn, 140),
    nationalId: sanitizeField(src.nationalId ?? src.idNumber, 30),
    idIssuePlace: sanitizeField(src.idIssuePlace, 100),
    nationalityAR: sanitizeField(src.nationalityAR || 'مصري الجنسية', 60) || 'مصري الجنسية',
    religionAR: sanitizeField(src.religionAR, 60),
    addressAR: sanitizeField(src.addressAR, 240),
    phone: sanitizeField(src.phone ?? src.contactPhone ?? src.instapayPhone, 40),
    email: sanitizeField(src.email ?? src.contactEmail, 120),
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
    loadPersonalRentalIdentity,
    hydrateLandlordWithPersonalId,
    getCurrentUserScopeKey
  };
}
