import type { LandlordProfile } from '../types/propertyReceipt';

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
  updatedAt?: string;
}

export type ActivePropertyRole = 'tenant' | 'landlord' | 'both';

const PERSONAL_ID_STORAGE_KEY = 'pro_personal_rental_id_v1';
const DEMO_PERSONAL_ID_KEY = 'pro_demo_personal_rental_id_v1';

function sanitizeField(val: unknown, maxLen = 200): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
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
  return {
    nameAR: sanitizeField(src.nameAR, 140),
    nameEN: sanitizeField(src.nameEN, 120),
    nationalId: sanitizeField(src.nationalId, 30),
    idIssuePlace: sanitizeField(src.idIssuePlace, 100),
    nationalityAR: sanitizeField(src.nationalityAR || 'مصري الجنسية', 60) || 'مصري الجنسية',
    religionAR: sanitizeField(src.religionAR, 60),
    addressAR: sanitizeField(src.addressAR, 240),
    instapayPhone: sanitizeField(src.instapayPhone, 40),
    contactPhone: sanitizeField(src.contactPhone, 40),
    contactEmail: sanitizeField(src.contactEmail, 120),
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
  const scopeKey = getCurrentUserScopeKey(userId, email, isDemo);

  try {
    if (isDemo || (window as any).__forecasterClientDemoMode === true) {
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
  const normalized = normalizePersonalIdentity({
    ...identity,
    updatedAt: new Date().toISOString()
  });

  if (typeof window === 'undefined') return normalized;
  const scopeKey = getCurrentUserScopeKey(userId, email, isDemo);

  try {
    if (isDemo || (window as any).__forecasterClientDemoMode === true) {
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
    contactEmail: sanitizeField(landlord?.contactEmail, 120)
  };

  const personal = loadPersonalRentalIdentity(userId, email, isDemo);
  if (!personal) return base;

  const isPlaceholderAR = !base.nameAR || base.nameAR === 'المالك / المؤجر' || base.nameAR === 'مالك العقار';
  const isPlaceholderEN = !base.nameEN || base.nameEN === 'Property Owner';

  return {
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
}
