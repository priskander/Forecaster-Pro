/**
 * ============================================================================
 * FORECASTER PRO - EXTENDED ENTERPRISE MODULES
 * Rental Management, Vehicle Fleet, Spare Parts, Popovers, Profile & Properties
 * ============================================================================
 */
// Calendar date (YYYY-MM-DD) in the device's local time zone. toISOString() reports the UTC day.
function fpLocalDateKey(date) {
  const d = date || new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}


/* ----------------------------------------------------------------------------
 * 1. RENTAL LEASE MANAGEMENT SYSTEM & TENANT WEBHOOKS
 * ---------------------------------------------------------------------------- */
(function() {
  'use strict';

  const RENTAL_DB_KEY = 'pro_rental_contracts_v1';
  const RENTAL_LOG_KEY = 'pro_rental_notification_log_v1';
  const RENTAL_CONFIG_KEY = 'pro_rental_notification_config_v1';
  let rentalContracts = [];
  let rentalNotificationLog = [];
  let rentalNotificationConfig = { emailWebhook: '', smsWebhook: '' };

  function rentalUid(prefix) {
    if (window.crypto && crypto.randomUUID) return prefix + '_' + crypto.randomUUID();
    return prefix + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9);
  }

  function rentalEscape(value) {
    return String(value == null ? '' : value).replace(/[&<>'"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
  }

  function rentalDate(value) {
    if (!value) return null;
    if (value instanceof Date) {
      const copy = new Date(value.getTime());
      copy.setHours(0, 0, 0, 0);
      return Number.isNaN(copy.getTime()) ? null : copy;
    }
    const d = new Date(String(value).length === 10 ? String(value) + 'T00:00:00' : value);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function rentalToday() {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }

  // Whole calendar days between two dates, unaffected by 23h or 25h DST days.
  function rentalCalendarDays(from, to) {
    const utc = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    return Math.round((utc(to) - utc(from)) / 86400000);
  }

  function rentalDateInput(value) {
    const d = rentalDate(value);
    if (!d) return '';
    return fpLocalDateKey(d);
  }

  function rentalDaysUntil(value) {
    const d = rentalDate(value);
    if (!d) return null;
    return rentalCalendarDays(rentalToday(), d);
  }

  function rentalFormatDate(value) {
    const d = rentalDate(value);
    return d ? d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: '2-digit' }) : '—';
  }

  function rentalFormatMoney(value) {
    return 'EGP ' + (parseFloat(value) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function rentalIsDemo() {
    if (typeof window !== 'undefined' && window.ForecasterStorageSecurity && typeof window.ForecasterStorageSecurity.isDemoMode === 'function') {
      return window.ForecasterStorageSecurity.isDemoMode();
    }
    return typeof window !== 'undefined' && typeof window.isDemoUser === 'function' && window.isDemoUser();
  }

  function rentalHasSession() {
    if (typeof window !== 'undefined' && typeof window.hasActiveClientSession === 'function') {
      return window.hasActiveClientSession();
    }
    if (rentalIsDemo()) return true;
    try {
      if (localStorage.getItem('forecaster_explicit_logout') === 'true') return false;
      return Boolean(localStorage.getItem('forecaster_auth_user') && (localStorage.getItem('forecaster_auth_token') || window.__forecasterSupabaseConnected));
    } catch (_) { return false; }
  }

  function scrubSensitiveRentalRecord(item) {
    if (typeof window !== 'undefined' && window.ForecasterStorageSecurity && typeof window.ForecasterStorageSecurity.scrubSensitiveForStorage === 'function') {
      return window.ForecasterStorageSecurity.scrubSensitiveForStorage(item);
    }
    if (Array.isArray(item)) return item.map(scrubSensitiveRentalRecord);
    if (!item || typeof item !== 'object') return item;
    const blocked = new Set(['nationalid', 'tenantnationalid', 'deednumber', 'contractreference', 'chassisnumber', 'enginenumber', 'compulsoryinsurancenumber', 'vin', '__proto__', 'constructor', 'prototype']);
    const out = {};
    Object.keys(item).forEach((k) => {
      if (!blocked.has(String(k).toLowerCase().replace(/[^a-z0-9]/g, '')) && !['__proto__', 'constructor', 'prototype'].includes(k) && item[k] !== undefined) {
        out[k] = scrubSensitiveRentalRecord(item[k]);
      }
    });
    return out;
  }

  const RENTAL_SUITE_CONFIG_KEY = 'pro_rental_suite_config_v1';
  const BLOCKED_RENTAL_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

  function rentalSafeAssign(target, ...sources) {
    const base = (target && typeof target === 'object' && !Array.isArray(target)) ? target : {};
    for (const src of sources) {
      if (!src || typeof src !== 'object' || Array.isArray(src)) continue;
      Object.keys(src).forEach((k) => {
        if (BLOCKED_RENTAL_PROTO_KEYS.has(k)) return;
        if (src[k] !== undefined) base[k] = src[k];
      });
    }
    return base;
  }

  function rentalSanitizeText(val, maxLen = 360) {
    if (typeof window !== 'undefined' && typeof window.sanitizeSensitiveMetadataText === 'function') {
      return window.sanitizeSensitiveMetadataText(val, maxLen);
    }
    if (val === null || val === undefined) return '';
    let s = String(val)
      .replace(/[<>]/g, '')
      .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
      .replace(/\b(pin|cvv2?|cvc|password|secret|token|api[_-]?key|national[_-]?id)\s*[:=]\s*[^\s,;\]|]+/gi, '$1=[REDACTED]')
      .replace(/\s+/g, ' ')
      .trim();
    return maxLen > 0 && s.length > maxLen ? s.slice(0, maxLen).trim() : s;
  }

  function rentalFiniteNumber(val, min = 0, max = 1e12) {
    if (val === null || val === undefined || typeof val === 'boolean' || val === '') return null;
    const n = typeof val === 'number' ? val : Number(val);
    if (!Number.isFinite(n) || n < min || n > max) return null;
    return n;
  }

  function rentalClampTaxRate(val) {
    const n = rentalFiniteNumber(val, 0, 100);
    return n === null ? 0 : Math.round(n * 100) / 100;
  }

  function rentalNormalizeTaxPaidBy(val, fallback = 'landlord') {
    const norm = String(val || '').trim().toLowerCase();
    if (norm === 'tenant') return 'tenant';
    if (norm === 'landlord') return 'landlord';
    return fallback === 'tenant' ? 'tenant' : 'landlord';
  }

  function rentalNormalizeContractRole(val) {
    const norm = String(val || '').trim().toLowerCase();
    if (norm === 'tenant') return 'tenant';
    if (norm === 'landlord') return 'landlord';
    return '';
  }

  function rentalNormalizeProfileRole(val) {
    const norm = String(val || '').trim().toLowerCase();
    if (norm === 'landlord') return 'landlord';
    if (norm === 'tenant') return 'tenant';
    if (norm === 'both') return 'both';
    return 'landlord';
  }

  function getRentalModuleTaxSettings() {
    let suiteCfg = null;
    try {
      const raw = localStorage.getItem(RENTAL_SUITE_CONFIG_KEY);
      suiteCfg = raw ? JSON.parse(raw) : null;
    } catch (_) { suiteCfg = null; }
    const memCfg = (typeof window !== 'undefined' && window.rentalModuleSettings && typeof window.rentalModuleSettings === 'object')
      ? window.rentalModuleSettings
      : null;
    const notifCfg = (rentalNotificationConfig && typeof rentalNotificationConfig === 'object') ? rentalNotificationConfig : {};
    const rawRate = (memCfg && memCfg.taxRate !== undefined) ? memCfg.taxRate
      : (suiteCfg && suiteCfg.taxRate !== undefined) ? suiteCfg.taxRate
      : (suiteCfg && suiteCfg.defaultTaxRate !== undefined) ? suiteCfg.defaultTaxRate
      : notifCfg.defaultTaxRate;
    const rawPaidBy = (memCfg && memCfg.taxPaidBy) || (suiteCfg && (suiteCfg.taxPaidBy || suiteCfg.defaultTaxPaidBy)) || notifCfg.defaultTaxPaidBy || 'landlord';
    return {
      taxRate: rentalClampTaxRate(rawRate),
      taxPaidBy: rentalNormalizeTaxPaidBy(rawPaidBy, 'landlord')
    };
  }

  function calculateRentalTax(baseRentAmount, taxRate) {
    const base = rentalFiniteNumber(baseRentAmount, 0, 1e12);
    const rate = rentalClampTaxRate(taxRate);
    if (!base || base <= 0 || rate <= 0) return 0;
    return Math.round((base * (rate / 100)) * 100) / 100;
  }

  window.getRentalModuleTaxSettings = getRentalModuleTaxSettings;
  window.setRentalModuleTaxSettings = function (settings) {
    if (!settings || typeof settings !== 'object') return getRentalModuleTaxSettings();
    const next = {
      taxRate: settings.taxRate !== undefined ? rentalClampTaxRate(settings.taxRate) : getRentalModuleTaxSettings().taxRate,
      taxPaidBy: settings.taxPaidBy !== undefined ? rentalNormalizeTaxPaidBy(settings.taxPaidBy) : getRentalModuleTaxSettings().taxPaidBy
    };
    window.rentalModuleSettings = next;
    rentalNotificationConfig.defaultTaxRate = next.taxRate;
    rentalNotificationConfig.defaultTaxPaidBy = next.taxPaidBy;
    if (!rentalIsDemo()) {
      try {
        const existingRaw = localStorage.getItem(RENTAL_SUITE_CONFIG_KEY);
        const existing = existingRaw ? JSON.parse(existingRaw) : {};
        const merged = rentalSafeAssign({}, existing, { taxRate: next.taxRate, taxPaidBy: next.taxPaidBy });
        safeExtPersist(RENTAL_SUITE_CONFIG_KEY, JSON.stringify(merged));
      } catch (_) {}
      saveRentalConfig();
    }
    return next;
  };
  window.calculateRentalTax = calculateRentalTax;

  function recomputeContractPaymentSummary(c) {
    if (!c || typeof c !== 'object') return;
    const hist = Array.isArray(c.paymentHistory) ? c.paymentHistory.filter(h => h && typeof h === 'object') : [];
    const sorted = hist.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    if (sorted.length > 0) {
      c.lastPaidDate = sorted[0].date || '';
      c.lastPaidAmount = Number(sorted[0].amount || 0);
    } else {
      c.lastPaidDate = '';
      c.lastPaidAmount = 0;
    }
    const latestDeposit = sorted.find(h => h.paymentKind === 'security_deposit' || h.subcategory === 'Security Deposit');
    if (latestDeposit) {
      c.lastDepositPaidDate = latestDeposit.date || '';
      c.lastDepositPaidAmount = Number(latestDeposit.amount || 0);
    } else {
      delete c.lastDepositPaidDate;
      delete c.lastDepositPaidAmount;
    }
  }

  /* --------------------------------------------------------------------------
   * RENTAL INCOME RECEIPTS ENGINE (Bilingual EN/AR, Serials, Status, WA/PDF)
   * -------------------------------------------------------------------------- */
  const ALLOWED_RECEIPT_LANGS = new Set(['en', 'ar']);
  const CANONICAL_PAYMENT_METHODS = ['Cash', 'InstaPay', 'Bank Transfer', 'Fawry', 'Card'];
  const PAYMENT_METHOD_ALIASES = {
    cash: 'Cash',
    instapay: 'InstaPay',
    'bank transfer': 'Bank Transfer',
    bank_transfer: 'Bank Transfer',
    bank: 'Bank Transfer',
    transfer: 'Bank Transfer',
    fawry: 'Fawry',
    card: 'Card',
    credit_card: 'Card',
    debit_card: 'Card',
    visa: 'Card',
    mastercard: 'Card'
  };
  const PAYMENT_METHOD_LABELS_AR = {
    Cash: 'نقدي (كاش)',
    InstaPay: 'إنستاباي (InstaPay)',
    'Bank Transfer': 'تحويل بنكي',
    Fawry: 'فوري (Fawry)',
    Card: 'بطاقة بنكية',
    Cheque: 'شيك بنكي',
    Pending: 'قيد السداد'
  };
  const RENTAL_ROLE_LABELS = {
    landlord: { en: 'Landlord', ar: 'المؤجر' },
    tenant: { en: 'Tenant', ar: 'المستأجر' }
  };
  const PAYMENT_TYPE_LABELS = {
    'monthly rent': { en: 'Monthly Rent', ar: 'إيجار شهري' },
    'monthly lease': { en: 'Monthly Lease', ar: 'قيمة الإيجار الشهري' },
    'security deposit': { en: 'Security Deposit', ar: 'مبلغ التأمين' },
    'utilities settlement': { en: 'Utilities Settlement', ar: 'تسوية المرافق' },
    'maintenance fee': { en: 'Maintenance Fee', ar: 'رسوم صيانة' },
    'building maintenance': { en: 'Building Maintenance', ar: 'صيانة المبنى' },
    'parking space': { en: 'Parking Space', ar: 'موقف سيارات' },
    'contract renewal': { en: 'Contract Renewal', ar: 'تجديد عقد' },
    rent: { en: 'Monthly Rent', ar: 'إيجار شهري' },
    security_deposit: { en: 'Security Deposit', ar: 'مبلغ التأمين' },
    other: { en: 'Rental Payment', ar: 'دفعة إيجارية' }
  };
  const ACCOUNT_NAME_LABELS_AR = {
    cash: 'الخزينة النقدية (كاش)',
    'cash wallet': 'محفظة نقدية',
    wallet: 'محفظة إلكترونية',
    bank: 'حساب بنكي',
    'bank account': 'حساب بنكي',
    checking: 'حساب جاري',
    savings: 'حساب توفير',
    instapay: 'إنستاباي',
    fawry: 'فوري',
    card: 'بطاقة بنكية',
    'credit card': 'بطاقة ائتمان',
    'debit card': 'بطاقة خصم مباشر'
  };
  const ARABIC_SCRIPT_RE = /[\u0600-\u06FF]/;
  const ARABIC_MONTHS_LONG = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const ARABIC_MONTHS_SHORT = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const RENTAL_TYPE_LABELS = {
    apartment: { en: 'Apartment', ar: 'شقة' },
    residential: { en: 'Residential Apartment', ar: 'شقة سكنية' },
    shop: { en: 'Shop', ar: 'محل' },
    commercial: { en: 'Commercial Shop', ar: 'محل تجاري' },
    office: { en: 'Office', ar: 'مكتب' },
    villa: { en: 'Villa', ar: 'فيلا' },
    studio: { en: 'Studio', ar: 'استوديو' },
    warehouse: { en: 'Warehouse', ar: 'مخزن' },
    duplex: { en: 'Duplex', ar: 'دوبلكس' }
  };

  let _activeRentalReceiptModel = null;
  let _activeRentalReceiptLang = 'en';
  let _rentalPayMethodUserTouched = false;
  let _rentalPayLastMethod = '';
  let _rentalIncomeRowsCache = [];

  function normalizeReceiptLang(lang, fallbackLang) {
    const candidate = String(lang || '').trim().toLowerCase();
    if (ALLOWED_RECEIPT_LANGS.has(candidate)) return candidate;
    const fb = String(fallbackLang || '').trim().toLowerCase();
    if (ALLOWED_RECEIPT_LANGS.has(fb)) return fb;
    return getRentalLang() === 'ar' ? 'ar' : 'en';
  }

  function clampMoney2(val) {
    if (val === null || val === undefined || typeof val === 'boolean' || val === '') return 0;
    const n = typeof val === 'number' ? val : Number(val);
    if (!Number.isFinite(n) || n <= 0) return 0;
    const clamped = Math.min(n, 1e12);
    return Math.round(clamped * 100) / 100;
  }

  function toMoneyCents(val) {
    return Math.round(clampMoney2(val) * 100);
  }

  function sanitizeReceiptText(val, maxLen = 180) {
    if (val === null || val === undefined) return '';
    const cleaned = String(val)
      .replace(/[\u0000-\u001F\u007F]/g, ' ')
      .replace(/[\u202A-\u202E\u2066-\u2069\u200E\u200F]/g, '')
      .replace(/<\/?[a-z][^>]*>/gi, '')
      .replace(/[<>]/g, '');
    return rentalSanitizeText(cleaned, maxLen);
  }

  function sanitizeWhatsAppLine(val, maxLen = 140) {
    return sanitizeReceiptText(val, maxLen)
      .replace(/[\r\n]+/g, ' ')
      .replace(/[`*_~]/g, '')
      .trim();
  }

  function normalizeRentalPaymentMethod(rawMethod, customValue) {
    const raw = sanitizeReceiptText(rawMethod, 50);
    const lower = raw.toLowerCase();
    if (lower === 'custom' || lower === 'other') {
      const cleanedCustom = sanitizeReceiptText(customValue, 40).replace(/[{}$`\\]/g, '').trim();
      return cleanedCustom || 'Cash';
    }
    if (PAYMENT_METHOD_ALIASES[lower]) {
      return PAYMENT_METHOD_ALIASES[lower];
    }
    for (let i = 0; i < CANONICAL_PAYMENT_METHODS.length; i++) {
      if (CANONICAL_PAYMENT_METHODS[i].toLowerCase() === lower) {
        return CANONICAL_PAYMENT_METHODS[i];
      }
    }
    const cleaned = raw.replace(/[{}$`\\]/g, '').trim();
    return cleaned || 'Cash';
  }

  function formatRentalPaymentMethodLabel(method, lang) {
    const canonical = normalizeRentalPaymentMethod(method);
    const safeLang = normalizeReceiptLang(lang);
    if (safeLang === 'ar' && PAYMENT_METHOD_LABELS_AR[canonical]) {
      return PAYMENT_METHOD_LABELS_AR[canonical];
    }
    return canonical;
  }

  function inferDefaultPaymentMethodForAccount(accountId) {
    try {
      const accs = Array.isArray(window.accounts) ? window.accounts : [];
      const acc = accs.find(a => a && a.id === accountId);
      if (!acc) return 'Cash';
      const hay = [acc.name, acc.type, acc.provider, acc.subtype, acc.category].join(' ').toLowerCase();
      if (hay.includes('instapay')) return 'InstaPay';
      if (hay.includes('fawry')) return 'Fawry';
      if (hay.includes('card') || hay.includes('visa') || hay.includes('mastercard') || hay.includes('credit')) return 'Card';
      if (hay.includes('bank') || hay.includes('checking') || hay.includes('savings') || hay.includes('cib') || hay.includes('nbe') || hay.includes('qnb') || hay.includes('hsbc')) return 'Bank Transfer';
      return 'Cash';
    } catch (_) {
      return 'Cash';
    }
  }

  function localizeRentalType(rawType, lang, propName) {
    const safeLang = normalizeReceiptLang(lang);
    const raw = sanitizeReceiptText(rawType, 60);
    const key = raw.toLowerCase();
    if (RENTAL_TYPE_LABELS[key]) {
      return safeLang === 'ar' ? RENTAL_TYPE_LABELS[key].ar : RENTAL_TYPE_LABELS[key].en;
    }
    const hay = `${raw} ${sanitizeReceiptText(propName, 120)}`.toLowerCase();
    if (hay.includes('shop') || hay.includes('store') || hay.includes('retail') || hay.includes('محل')) {
      return safeLang === 'ar' ? 'محل' : 'Shop';
    }
    if (hay.includes('office') || hay.includes('suite') || hay.includes('clinic') || hay.includes('مكتب')) {
      return safeLang === 'ar' ? 'مكتب' : 'Office';
    }
    if (hay.includes('villa') || hay.includes('chalet') || hay.includes('فيلا')) {
      return safeLang === 'ar' ? 'فيلا' : 'Villa';
    }
    if (hay.includes('studio') || hay.includes('استوديو')) {
      return safeLang === 'ar' ? 'استوديو' : 'Studio';
    }
    if (hay.includes('commercial') || hay.includes('تجاري')) {
      return safeLang === 'ar' ? 'محل تجاري' : 'Commercial Shop';
    }
    if (hay.includes('apt') || hay.includes('apartment') || hay.includes('flat') || hay.includes('residential') || hay.includes('شقة')) {
      return safeLang === 'ar' ? 'شقة' : 'Apartment';
    }
    return raw || (safeLang === 'ar' ? 'وحدة سكنية' : 'Rental Unit');
  }

  function normalizeWhatsAppPhone(rawPhone) {
    const raw = sanitizeReceiptText(rawPhone, 40);
    if (!raw || raw.toLowerCase().includes('.invalid')) {
      return { valid: false, digits: '', display: '' };
    }
    let digits = raw.replace(/\D+/g, '');
    if (digits.startsWith('00') && digits.length >= 11) {
      digits = digits.slice(2);
    }
    // Normalize common local Egyptian mobile 01XXXXXXXXX -> 201XXXXXXXXX for reliable wa.me routing
    if (/^01[0125]\d{8}$/.test(digits)) {
      digits = '20' + digits.slice(1);
    }
    if (!digits || /^0+$/.test(digits) || digits.length < 7 || digits.length > 15) {
      return { valid: false, digits: '', display: raw };
    }
    return { valid: true, digits, display: raw };
  }

  function buildWhatsAppReceiptUrl(digits, messageText) {
    if (!digits || !/^\d{7,15}$/.test(digits)) return '';
    try {
      const url = new URL('https://wa.me/' + digits);
      url.searchParams.set('text', String(messageText || ''));
      return url.toString();
    } catch (_) {
      return `https://wa.me/${digits}?text=${encodeURIComponent(String(messageText || ''))}`;
    }
  }

  function computeReceiptFinancialStatus(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const paidAmount = clampMoney2(o.paidAmount);
    const priorPaidAmount = clampMoney2(o.priorPaidAmount);
    const rawBaseRent = clampMoney2(o.baseMonthlyRent);
    const taxRate = rentalClampTaxRate(o.taxRate);
    const taxPaidBy = rentalNormalizeTaxPaidBy(o.taxPaidBy, 'landlord');
    const explicitDue = o.explicitTotalDue !== undefined && o.explicitTotalDue !== null ? clampMoney2(o.explicitTotalDue) : null;

    const baseMonthlyRent = rawBaseRent > 0 ? rawBaseRent : paidAmount;
    const taxAmount = taxRate > 0 ? calculateRentalTax(baseMonthlyRent, taxRate) : 0;
    const computedDue = (taxPaidBy === 'tenant' && taxAmount > 0)
      ? clampMoney2(baseMonthlyRent + taxAmount)
      : baseMonthlyRent;
    const totalDue = (explicitDue !== null && explicitDue > 0) ? explicitDue : (computedDue > 0 ? computedDue : paidAmount);

    const paidCents = toMoneyCents(paidAmount);
    const priorCents = toMoneyCents(priorPaidAmount);
    const dueCents = toMoneyCents(totalDue);
    const effectivePaidCents = paidCents === 0 ? 0 : (paidCents + priorCents);

    let statusKey = 'pending';
    let remainingCents = 0;

    if (paidCents === 0) {
      statusKey = 'pending';
      remainingCents = Math.max(0, dueCents - priorCents);
    } else if (dueCents > 0 && effectivePaidCents < dueCents) {
      statusKey = 'partial';
      remainingCents = Math.max(0, dueCents - effectivePaidCents);
    } else {
      statusKey = 'paid';
      remainingCents = 0;
    }

    return {
      statusKey,
      baseMonthlyRent,
      taxRate,
      taxPaidBy,
      taxAmount,
      totalDue,
      paidAmount,
      priorPaidAmount,
      remainingBalance: Math.round(remainingCents) / 100
    };
  }

  function getReceiptStatusBadgeMeta(statusKey, lang) {
    const safeLang = normalizeReceiptLang(lang);
    const rawKey = String(statusKey || '').trim().toLowerCase();
    const key = (rawKey === 'paid' || rawKey === 'partial' || rawKey === 'overdue' || rawKey === 'refunded')
      ? rawKey
      : 'pending';
    if (key === 'paid') {
      return {
        key,
        label: safeLang === 'ar' ? 'مدفوع' : 'Paid',
        className: 'inline-flex items-center px-3 py-1 rounded-full border text-xs font-black tracking-wide bg-emerald-50 text-emerald-800 border-emerald-300'
      };
    }
    if (key === 'partial') {
      return {
        key,
        label: safeLang === 'ar' ? 'مدفوع جزئياً' : 'Partial',
        className: 'inline-flex items-center px-3 py-1 rounded-full border text-xs font-black tracking-wide bg-amber-50 text-amber-900 border-amber-300'
      };
    }
    if (key === 'overdue') {
      return {
        key,
        label: safeLang === 'ar' ? 'متأخر' : 'Overdue',
        className: 'inline-flex items-center px-3 py-1 rounded-full border text-xs font-black tracking-wide bg-red-50 text-red-800 border-red-300'
      };
    }
    if (key === 'refunded') {
      return {
        key,
        label: safeLang === 'ar' ? 'مسترد' : 'Refunded',
        className: 'inline-flex items-center px-3 py-1 rounded-full border text-xs font-black tracking-wide bg-blue-50 text-blue-800 border-blue-300'
      };
    }
    return {
      key: 'pending',
      label: safeLang === 'ar' ? 'قيد الانتظار' : 'Pending',
      className: 'inline-flex items-center px-3 py-1 rounded-full border text-xs font-black tracking-wide bg-slate-100 text-slate-700 border-slate-300'
    };
  }

  function getReceiptCurrencyName(lang) {
    return normalizeReceiptLang(lang) === 'ar' ? 'جنيه مصري' : 'Egyptian Pound';
  }

  function localizeReceiptRole(rawRole, lang) {
    const safeLang = normalizeReceiptLang(lang);
    const normalized = rentalNormalizeContractRole(rawRole) === 'tenant' ? 'tenant' : 'landlord';
    return RENTAL_ROLE_LABELS[normalized][safeLang];
  }

  function localizeReceiptPaymentType(rawType, lang) {
    const safeLang = normalizeReceiptLang(lang);
    const clean = sanitizeReceiptText(rawType, 60);
    const key = clean.toLowerCase();
    if (PAYMENT_TYPE_LABELS[key]) {
      return PAYMENT_TYPE_LABELS[key][safeLang];
    }
    if (key.includes('deposit') || key.includes('تأمين')) {
      return PAYMENT_TYPE_LABELS['security deposit'][safeLang];
    }
    if (key.includes('utilit') || key.includes('مرافق')) {
      return PAYMENT_TYPE_LABELS['utilities settlement'][safeLang];
    }
    if (key.includes('maint') || key.includes('صيانة')) {
      return PAYMENT_TYPE_LABELS['maintenance fee'][safeLang];
    }
    if (key.includes('renew') || key.includes('تجديد')) {
      return PAYMENT_TYPE_LABELS['contract renewal'][safeLang];
    }
    if (key.includes('park') || key.includes('موقف') || key.includes('جراج')) {
      return PAYMENT_TYPE_LABELS['parking space'][safeLang];
    }
    if (key.includes('rent') || key.includes('lease') || key.includes('إيجار')) {
      return PAYMENT_TYPE_LABELS['monthly rent'][safeLang];
    }
    return clean || PAYMENT_TYPE_LABELS['monthly rent'][safeLang];
  }

  function resolveReceiptAccountName(accountId, explicitAccountName, lang) {
    const safeLang = normalizeReceiptLang(lang);
    let rawName = sanitizeReceiptText(explicitAccountName, 100);
    if (!rawName && accountId) {
      try {
        const accs = (typeof window !== 'undefined' && Array.isArray(window.accounts)) ? window.accounts : [];
        const matched = accs.find(a => a && a.id === accountId);
        if (matched) {
          rawName = safeLang === 'ar'
            ? sanitizeReceiptText(matched.nameAR || matched.name || matched.provider || matched.type || '', 100)
            : sanitizeReceiptText(matched.nameEN || matched.name || matched.provider || matched.type || '', 100);
        }
      } catch (_) {}
    }
    if (!rawName) return '';
    if (safeLang === 'ar' && !ARABIC_SCRIPT_RE.test(rawName)) {
      const key = rawName.toLowerCase();
      if (ACCOUNT_NAME_LABELS_AR[key]) return ACCOUNT_NAME_LABELS_AR[key];
      if (key.includes('instapay')) return 'إنستاباي';
      if (key.includes('fawry')) return 'فوري';
      if (key.includes('vodafone') && key.includes('cash')) return 'فودافون كاش';
      if (key.includes('cash')) return `كاش (${rawName})`;
      if (key.includes('checking') || key.includes('savings') || key.includes('bank')) return `حساب بنكي (${rawName})`;
      if (key.includes('card') || key.includes('visa') || key.includes('mastercard')) return `بطاقة بنكية (${rawName})`;
    }
    return rawName;
  }

  function extractReceiptContractFields(contract, existingFields) {
    const c = contract && typeof contract === 'object' ? contract : null;
    const prev = existingFields && typeof existingFields === 'object' ? existingFields : {};
    const lSnap = c && c.landlordSnapshot && typeof c.landlordSnapshot === 'object' ? c.landlordSnapshot : {};
    const tSnap = c && c.tenantSnapshot && typeof c.tenantSnapshot === 'object' ? c.tenantSnapshot : {};
    const uSnap = c && c.unitSnapshot && typeof c.unitSnapshot === 'object' ? c.unitSnapshot : {};
    const pick = (a, b, max) => sanitizeReceiptText(a || b || '', max || 200);
    const out = {
      contractNumber: pick(c && c.contractNumber, prev.contractNumber, 60),
      headerTitleAR: pick(c && c.headerTitleAR, prev.headerTitleAR, 160),
      legalNoticeAR: pick(c && c.legalNoticeAR, prev.legalNoticeAR, 200),
      lawReferenceAR: pick(c && c.lawReferenceAR, prev.lawReferenceAR, 240),
      notaryOffice: pick(c && c.notaryOffice, prev.notaryOffice, 160),
      landlordNameAR: pick(lSnap.nameAR || (c && c.landlordNameAR), prev.landlordNameAR, 140),
      landlordNationalityAR: pick(lSnap.nationalityAR, prev.landlordNationalityAR, 80),
      landlordAddressAR: pick(lSnap.addressAR, prev.landlordAddressAR, 240),
      landlordNationalId: pick(lSnap.nationalId, prev.landlordNationalId, 40),
      tenantNameAR: pick(tSnap.nameAR || (c && c.tenantNameAR), prev.tenantNameAR, 140),
      tenantNationalityAR: pick(tSnap.nationalityAR, prev.tenantNationalityAR, 80),
      tenantAddressAR: pick(tSnap.addressAR, prev.tenantAddressAR, 240),
      tenantNationalId: pick(tSnap.nationalId, prev.tenantNationalId, 40),
      unitNumber: pick(uSnap.unitNumber, prev.unitNumber, 60),
      unitFloor: pick(uSnap.floorNumber, prev.unitFloor, 40),
      unitAddressAR: pick(uSnap.addressAR, prev.unitAddressAR, 240),
      usagePurposeAR: pick(uSnap.usagePurposeAR, prev.usagePurposeAR, 160),
      monthlyRentWords: pick(uSnap.monthlyRentWords, prev.monthlyRentWords, 200),
      securityDepositWords: pick(uSnap.securityDepositWords, prev.securityDepositWords, 200),
      startDate: pick(c && c.startDate, prev.startDate, 20),
      endDate: pick(c && c.endDate, prev.endDate, 20),
      leaseDuration: pick(c && c.leaseDuration, prev.leaseDuration, 80)
    };
    const cleaned = {};
    let hasAny = false;
    Object.keys(out).forEach(k => {
      if (out[k]) {
        cleaned[k] = out[k];
        hasAny = true;
      }
    });
    return hasAny ? cleaned : null;
  }

  function resolveLocalizedNotes(opts, lang) {
    const safeLang = normalizeReceiptLang(lang);
    const o = opts && typeof opts === 'object' ? opts : {};
    const notesEN = sanitizeReceiptText(o.notesEN || '', 240);
    const notesAR = sanitizeReceiptText(o.notesAR || '', 240);
    const rawDesc = sanitizeReceiptText(o.description || o.notes || '', 240);
    const fallbackSubject = sanitizeReceiptText(o.fallbackSubject || '', 120);
    if (safeLang === 'ar') {
      if (notesAR) return notesAR;
      if (rawDesc && ARABIC_SCRIPT_RE.test(rawDesc)) return rawDesc;
      if (/^security deposit\b/i.test(rawDesc)) {
        const tail = rawDesc.replace(/^security deposit\s*/i, '').replace(/^\((.*)\)$/, '$1').trim();
        const subject = (fallbackSubject && ARABIC_SCRIPT_RE.test(fallbackSubject)) ? fallbackSubject : tail;
        return subject ? `سداد مبلغ التأمين - ${subject}` : 'سداد مبلغ التأمين';
      }
      if (/^rent payment\b/i.test(rawDesc)) {
        const tail = rawDesc.replace(/^rent payment\s*/i, '').replace(/^\((.*)\)$/, '$1').trim();
        const subject = (fallbackSubject && ARABIC_SCRIPT_RE.test(fallbackSubject)) ? fallbackSubject : tail;
        return subject ? `سداد إيجار شهري - ${subject}` : 'سداد إيجار شهري';
      }
      return rawDesc || '';
    }
    return notesEN || rawDesc || '';
  }

  function collectUsedReceiptSerials() {
    const used = new Set();
    if (Array.isArray(rentalContracts)) {
      rentalContracts.forEach(c => {
        if (!c || !Array.isArray(c.paymentHistory)) return;
        c.paymentHistory.forEach(h => {
          if (h && typeof h.receiptSerial === 'string' && h.receiptSerial.trim()) used.add(h.receiptSerial.trim());
          if (h && typeof h.receiptNumber === 'string' && h.receiptNumber.trim()) used.add(h.receiptNumber.trim());
        });
      });
    }
    if (typeof window !== 'undefined' && Array.isArray(window.transactions)) {
      window.transactions.forEach(t => {
        if (t && typeof t.receiptSerial === 'string' && t.receiptSerial.trim()) used.add(t.receiptSerial.trim());
        if (t && t.receiptMeta && typeof t.receiptMeta.serial === 'string' && t.receiptMeta.serial.trim()) used.add(t.receiptMeta.serial.trim());
      });
    }
    return used;
  }

  function formatYearMonthCompact(dateStr) {
    const clean = String(dateStr || '').trim();
    const m = clean.match(/^(\d{4})-(\d{2})/);
    if (m) return `${m[1]}${m[2]}`;
    const now = new Date();
    return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  }

  function generateUniqueReceiptSerial(dateStr, seedId) {
    const yyyymm = formatYearMonthCompact(dateStr);
    const prefix = `RCT-${yyyymm}-`;
    const used = collectUsedReceiptSerials();
    let maxSeq = 0;
    used.forEach(serial => {
      if (serial.startsWith(prefix)) {
        const tail = Number.parseInt(serial.slice(prefix.length), 10);
        if (Number.isFinite(tail) && tail > maxSeq) maxSeq = tail;
      }
    });
    let nextSeq = maxSeq + 1;
    let candidate = `${prefix}${String(nextSeq).padStart(4, '0')}`;
    while (used.has(candidate)) {
      nextSeq += 1;
      candidate = `${prefix}${String(nextSeq).padStart(4, '0')}`;
    }
    return candidate;
  }

  function generateDeterministicReadOnlySerial(dateStr, seedId) {
    const yyyymm = formatYearMonthCompact(dateStr);
    const raw = String(seedId || dateStr || 'RENT');
    let hash = 0;
    for (let i = 0; i < raw.length; i++) {
      hash = ((hash * 31) + raw.charCodeAt(i)) % 9999;
    }
    return `RCT-${yyyymm}-${String(Math.max(1, hash)).padStart(4, '0')}`;
  }

  function readStorageJsonSafe(storageObj, key) {
    try {
      if (!storageObj || typeof storageObj.getItem !== 'function') return null;
      const raw = storageObj.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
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

  function normalizeLandlordCompareText(val, maxLen) {
    return sanitizeReceiptText(val, maxLen || 140)
      .replace(/\s*\/\s*/g, ' / ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function isPlaceholderLandlordName(val) {
    const clean = normalizeLandlordCompareText(val, 140);
    if (!clean) return true;
    return PLACEHOLDER_LANDLORD_NAMES.has(clean);
  }

  function readLandlordNameAR(rec) {
    if (!rec || typeof rec !== 'object') return '';
    return sanitizeReceiptText(
      rec.nameAR || rec.nameAr || rec.fullNameAR || rec.fullNameAr || rec.ownerNameAR || rec.ownerNameAr || rec.fullName || rec.name || '',
      140
    );
  }

  function readLandlordNameEN(rec) {
    if (!rec || typeof rec !== 'object') return '';
    return sanitizeReceiptText(
      rec.nameEN || rec.nameEn || rec.fullNameEN || rec.fullNameEn || rec.ownerNameEN || rec.ownerNameEn || '',
      120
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

  function isLandlordRoleEntry(rec) {
    if (!rec || typeof rec !== 'object') return false;
    if (rec.isLandlord === true || rec.isOwner === true) return true;
    const tokens = [rec.role, rec.partyType, rec.type, rec.entityType, rec.kind, rec.accountRole];
    for (let i = 0; i < tokens.length; i++) {
      const clean = normalizeLandlordCompareText(tokens[i], 40);
      if (!clean) continue;
      if (LANDLORD_ROLE_VALUES.has(clean)) return true;
      const parts = clean.split(/[\s,/|+-]+/).filter(Boolean);
      if (parts.indexOf('landlord') !== -1 || parts.indexOf('owner') !== -1) return true;
    }
    return false;
  }

  function getMainAccountFallbackName() {
    try {
      const authUser = window.ForecasterAuth && typeof window.ForecasterAuth.getUser === 'function'
        ? window.ForecasterAuth.getUser()
        : null;
      const authName = authUser && (authUser.fullName || authUser.name || authUser.displayName || authUser.businessName || authUser.username);
      if (sanitizeReceiptText(authName, 120)) return sanitizeReceiptText(authName, 120);
    } catch (_) {}
    try {
      if (typeof localStorage !== 'undefined') {
        const prof = readStorageJsonSafe(localStorage, 'forecaster_profile_user') || readStorageJsonSafe(localStorage, 'forecaster_auth_user');
        const profName = prof && (prof.fullName || prof.name || prof.displayName || prof.businessName || prof.username);
        if (sanitizeReceiptText(profName, 120)) return sanitizeReceiptText(profName, 120);
      }
    } catch (_) {}
    return '';
  }

  function readSavedLandlordIdentityRecord() {
    const isDemo = rentalIsDemo();
    const candidates = [];
    const scopeKeys = [];
    const acctLower = normalizeLandlordCompareText(getMainAccountFallbackName(), 120);
    const pushScope = (val) => {
      const clean = sanitizeReceiptText(val, 120);
      if (clean && scopeKeys.indexOf(clean) === -1 && !BLOCKED_RENTAL_PROTO_KEYS.has(clean)) {
        scopeKeys.push(clean);
      }
    };
    const pushCandidate = (raw) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
      const nameAR = readLandlordNameAR(raw);
      const nameEN = readLandlordNameEN(raw);
      const nationalId = sanitizeReceiptText(raw.nationalId || raw.idNumber || '', 30);
      const addressAR = sanitizeReceiptText(raw.addressAR || '', 240);
      const instapayPhone = sanitizeReceiptText(raw.instapayPhone || '', 40);
      const updatedAt = sanitizeReceiptText(raw.updatedAt || '', 40);
      const hasDetails = Boolean(nationalId || addressAR || instapayPhone || sanitizeReceiptText(raw.idIssuePlace || '', 100));
      const hasName = !isPlaceholderLandlordName(nameAR) || !isPlaceholderLandlordName(nameEN);
      if (hasDetails || hasName) {
        const arNorm = normalizeLandlordCompareText(nameAR, 140);
        const enNorm = normalizeLandlordCompareText(nameEN, 120);
        const isAccountOnlyStub = Boolean(
          acctLower &&
          !hasDetails &&
          (!arNorm || isPlaceholderLandlordName(arNorm) || arNorm === acctLower) &&
          (!enNorm || isPlaceholderLandlordName(enNorm) || enNorm === acctLower)
        );
        candidates.push({ nameAR, nameEN, nationalId, hasDetails, isAccountOnlyStub, updatedAt, ts: Date.parse(updatedAt || '') || 0 });
      }
    };

    try {
      if (!isDemo) {
        const authUser = window.ForecasterAuth && typeof window.ForecasterAuth.getUser === 'function'
          ? window.ForecasterAuth.getUser()
          : null;
        if (authUser && typeof authUser === 'object') {
          pushScope(authUser.id);
          if (authUser.email) pushScope(String(authUser.email).toLowerCase());
          if (authUser.personalRentalId && typeof authUser.personalRentalId === 'object') {
            pushCandidate(authUser.personalRentalId);
          }
        }
        if (typeof localStorage !== 'undefined') {
          ['forecaster_auth_user', 'forecaster_profile_user'].forEach((k) => {
            const u = readStorageJsonSafe(localStorage, k);
            if (!u || typeof u !== 'object') return;
            pushScope(u.id);
            if (u.email) pushScope(String(u.email).toLowerCase());
            if (u.personalRentalId && typeof u.personalRentalId === 'object') {
              pushCandidate(u.personalRentalId);
            }
          });
        }
      }
      pushScope('default');

      const storeObj = isDemo
        ? (typeof sessionStorage !== 'undefined' ? sessionStorage : null)
        : (typeof localStorage !== 'undefined' ? localStorage : null);

      // 1. Personal Rental ID store (scan all scope entries without stopping on a username-only stub)
      const idStoreKey = isDemo ? 'pro_demo_personal_rental_id_v1' : 'pro_personal_rental_id_v1';
      const idData = readStorageJsonSafe(storeObj, idStoreKey);
      if (idData && typeof idData === 'object') {
        if (isDemo) {
          pushCandidate(idData);
        } else {
          const seenIdKeys = new Set();
          for (let i = 0; i < scopeKeys.length; i++) {
            const sk = scopeKeys[i];
            if (Object.prototype.hasOwnProperty.call(idData, sk)) {
              seenIdKeys.add(sk);
              pushCandidate(idData[sk]);
            }
          }
          if (
            idData.nationalId !== undefined ||
            idData.nameAR !== undefined ||
            idData.nameAr !== undefined ||
            idData.fullNameAR !== undefined ||
            idData.fullNameAr !== undefined ||
            idData.fullName !== undefined ||
            idData.nameEN !== undefined ||
            idData.nameEn !== undefined
          ) {
            pushCandidate(idData);
          }
          const allKeys = Object.keys(idData).filter(k => !BLOCKED_RENTAL_PROTO_KEYS.has(k) && !seenIdKeys.has(k));
          for (let i = 0; i < allKeys.length; i++) {
            pushCandidate(idData[allKeys[i]]);
          }
        }
      }

      // 2. Registered Tenants store (landlord/owner-tagged records, both pending & active, regardless of case/whitespace)
      const tenStoreKey = isDemo ? 'pro_demo_registered_tenants_v1' : 'pro_registered_tenants_v1';
      const tenData = readStorageJsonSafe(storeObj, tenStoreKey);
      const scanItems = (items) => {
        if (!Array.isArray(items)) return;
        for (let i = 0; i < items.length; i++) {
          if (isLandlordRoleEntry(items[i])) pushCandidate(items[i]);
        }
      };
      if (Array.isArray(tenData)) {
        scanItems(tenData);
      } else if (tenData && typeof tenData === 'object') {
        if (isDemo) {
          scanItems(tenData.items);
        } else {
          const seenBuckets = new Set();
          for (let i = 0; i < scopeKeys.length; i++) {
            const sk = scopeKeys[i];
            const bucket = Object.prototype.hasOwnProperty.call(tenData, sk) ? tenData[sk] : null;
            if (bucket && typeof bucket === 'object') {
              seenBuckets.add(sk);
              scanItems(Array.isArray(bucket) ? bucket : bucket.items);
            }
          }
          Object.keys(tenData).filter(k => !BLOCKED_RENTAL_PROTO_KEYS.has(k) && !seenBuckets.has(k)).forEach((k) => {
            const bucket = tenData[k];
            if (bucket && typeof bucket === 'object') {
              scanItems(Array.isArray(bucket) ? bucket : bucket.items);
            }
          });
        }
      }

      // 3. Legacy / synced rental tenants store (non-demo only)
      if (!isDemo && storeObj) {
        const legacyTenData = readStorageJsonSafe(storeObj, 'pro_rental_tenants_v1');
        if (Array.isArray(legacyTenData)) {
          scanItems(legacyTenData);
        } else if (legacyTenData && typeof legacyTenData === 'object') {
          scanItems(legacyTenData.items);
        }
      }
    } catch (_) {}

    if (!candidates.length) return null;
    candidates.sort((a, b) => {
      const aNid = a.nationalId ? 1 : 0;
      const bNid = b.nationalId ? 1 : 0;
      if (aNid !== bNid) return bNid - aNid;
      const aDet = a.hasDetails ? 1 : 0;
      const bDet = b.hasDetails ? 1 : 0;
      if (aDet !== bDet) return bDet - aDet;
      const aStub = a.isAccountOnlyStub ? 1 : 0;
      const bStub = b.isAccountOnlyStub ? 1 : 0;
      if (aStub !== bStub) return aStub - bStub;
      if (a.ts !== b.ts) return b.ts - a.ts;
      const aNames = (!isPlaceholderLandlordName(a.nameAR) ? 1 : 0) + (!isPlaceholderLandlordName(a.nameEN) ? 1 : 0);
      const bNames = (!isPlaceholderLandlordName(b.nameAR) ? 1 : 0) + (!isPlaceholderLandlordName(b.nameEN) ? 1 : 0);
      return bNames - aNames;
    });
    return candidates[0];
  }

  function resolveLandlordDisplayName(lang, contract, unit) {
    const safeLang = normalizeReceiptLang(lang);
    const saved = readSavedLandlordIdentityRecord();
    const isTenantRoleContract = Boolean(
      contract && rentalNormalizeContractRole(contract.contractRole) === 'tenant'
    );
    const cSnap = contract && contract.landlordSnapshot && typeof contract.landlordSnapshot === 'object'
      ? contract.landlordSnapshot
      : null;
    const rawFromContract = contract && (safeLang === 'ar'
      ? (readLandlordNameAR(cSnap) || contract.landlordNameAR || contract.landlordNameAr || contract.landlordName)
      : (contract.landlordNameEN || contract.landlordNameEn || contract.landlordName || readLandlordNameAR(cSnap)));
    const fromContract = !isPlaceholderLandlordName(rawFromContract) ? sanitizeReceiptText(rawFromContract, 120) : '';
    const rawFromUnit = unit && (safeLang === 'ar'
      ? (unit.landlordNameAR || unit.landlordNameAr || unit.landlordName)
      : (unit.landlordNameEN || unit.landlordNameEn || unit.landlordName));
    const fromUnit = !isPlaceholderLandlordName(rawFromUnit) ? sanitizeReceiptText(rawFromUnit, 120) : '';

    const savedAR = saved && !isPlaceholderLandlordName(saved.nameAR) ? saved.nameAR : '';
    const savedEN = saved && !isPlaceholderLandlordName(saved.nameEN) ? saved.nameEN : '';
    const fromSaved = safeLang === 'ar' ? (savedAR || savedEN) : (savedEN || savedAR);

    if (isTenantRoleContract) {
      if (fromContract) return fromContract;
      if (fromUnit) return fromUnit;
      if (fromSaved) return fromSaved;
    } else {
      if (fromSaved) return fromSaved;
      if (fromContract) return fromContract;
      if (fromUnit) return fromUnit;
    }

    if (!saved) {
      const accountFallback = getMainAccountFallbackName();
      if (accountFallback) return accountFallback;
    }

    return safeLang === 'ar' ? 'المؤجر' : 'Landlord';
  }

  function resolveReceiptTenantDisplayName(lang, contract, payment, meta, isPendingPlaceholder) {
    const safeLang = normalizeReceiptLang(lang);
    const tSnap = contract && contract.tenantSnapshot && typeof contract.tenantSnapshot === 'object'
      ? contract.tenantSnapshot
      : null;
    if (safeLang === 'ar') {
      const arName = sanitizeReceiptText(
        (tSnap && tSnap.nameAR)
          || (meta && meta.tenantNameAR)
          || (payment && payment.tenantNameAR)
          || (contract && (contract.tenantNameAR || contract.tenantName))
          || (payment && payment.tenantName)
          || (meta && meta.tenantName)
          || '',
        120
      );
      return arName || (isPendingPlaceholder ? 'المستأجر' : 'الطرف الثاني');
    }
    const enName = sanitizeReceiptText(
      (contract && (contract.tenantNameEN || contract.tenantName))
        || (meta && meta.tenantNameEN)
        || (payment && (payment.tenantNameEN || payment.tenantName))
        || (meta && meta.tenantName)
        || (tSnap && tSnap.nameAR)
        || '',
      120
    );
    return enName || (isPendingPlaceholder ? 'Tenant' : 'Counterparty');
  }

  function resolveReceiptPropertyDisplayName(lang, contract, unit, payment, meta) {
    const safeLang = normalizeReceiptLang(lang);
    const uSnap = contract && contract.unitSnapshot && typeof contract.unitSnapshot === 'object'
      ? contract.unitSnapshot
      : null;
    const rawName = safeLang === 'ar'
      ? sanitizeReceiptText(
          (unit && (unit.nameAR || unit.propertyNameAR))
            || (meta && meta.propertyNameAR)
            || (payment && payment.propertyNameAR)
            || (contract && contract.propertyNameAR)
            || (uSnap && uSnap.unitNumber)
            || (contract && contract.property)
            || (unit && (unit.name || unit.nameEN))
            || (payment && (payment.property || payment.propertyName))
            || (meta && meta.propertyName)
            || 'وحدة عقارية',
          140
        )
      : sanitizeReceiptText(
          (contract && contract.property)
            || (unit && (unit.nameEN || unit.name))
            || (meta && (meta.propertyNameEN || meta.propertyName))
            || (payment && (payment.propertyNameEN || payment.property || payment.propertyName))
            || 'Rental Property',
          140
        );
    const unitCode = sanitizeReceiptText(
      (contract && contract.unitCode) || (uSnap && uSnap.unitCode) || (unit && unit.code) || (payment && payment.unitCode) || (meta && meta.unitCode) || '',
      32
    );
    const display = unitCode && !rawName.toLowerCase().includes(unitCode.toLowerCase())
      ? `${rawName} (${unitCode})`
      : rawName;
    return { rawName, unitCode, display };
  }

  function formatReceiptCurrency(amount, lang) {
    const safeLang = normalizeReceiptLang(lang);
    const val = clampMoney2(amount);
    const formatted = val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return safeLang === 'ar' ? `${formatted} ج.م` : `EGP ${formatted}`;
  }

  function formatReceiptDate(dateStr, lang) {
    const safeLang = normalizeReceiptLang(lang);
    const d = rentalDate(dateStr);
    if (!d) return sanitizeReceiptText(dateStr, 24) || '—';
    try {
      const formatted = d.toLocaleDateString(safeLang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', {
        year: 'numeric',
        month: 'short',
        day: '2-digit'
      });
      if (safeLang === 'ar' && !ARABIC_SCRIPT_RE.test(formatted)) {
        return `${String(d.getDate()).padStart(2, '0')} ${ARABIC_MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
      }
      return formatted;
    } catch (_) {
      if (safeLang === 'ar') {
        return `${String(d.getDate()).padStart(2, '0')} ${ARABIC_MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
      }
      return rentalDateInput(d) || '—';
    }
  }

  function formatReceiptBillingMonth(periodStr, dateStr, lang) {
    const safeLang = normalizeReceiptLang(lang);
    const raw = sanitizeReceiptText(periodStr || String(dateStr || '').slice(0, 7), 16);
    const m = raw.match(/^(\d{4})-(\d{2})$/);
    if (!m) return formatReceiptDate(dateStr, safeLang);
    const d = new Date(Number(m[1]), Number(m[2]) - 1, 1);
    if (Number.isNaN(d.getTime())) return raw;
    try {
      const formatted = d.toLocaleDateString(safeLang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', {
        year: 'numeric',
        month: 'long'
      });
      if (safeLang === 'ar' && !ARABIC_SCRIPT_RE.test(formatted)) {
        return `${ARABIC_MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`;
      }
      return formatted;
    } catch (_) {
      if (safeLang === 'ar') {
        return `${ARABIC_MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`;
      }
      return raw;
    }
  }

  const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  const ENGLISH_MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const ENGLISH_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function toArabicIndicDigits(value) {
    return String(value == null ? '' : value).replace(/\d/g, ch => ARABIC_INDIC_DIGITS[Number(ch)] || ch);
  }

  function extractReceiptCoverageYM(value) {
    const raw = sanitizeReceiptText(value, 60);
    if (!raw) return '';
    const ym = raw.match(/^(\d{4})-(\d{2})/);
    if (ym) {
      const m = Number(ym[2]);
      if (m >= 1 && m <= 12) return `${ym[1]}-${ym[2]}`;
    }
    const lower = raw.toLowerCase();
    const enIdx = ENGLISH_MONTHS_LONG.findIndex(name => lower.includes(name.toLowerCase()));
    const yMatch = raw.match(/\b(19\d{2}|20\d{2})\b/);
    if (enIdx >= 0 && yMatch) return `${yMatch[1]}-${String(enIdx + 1).padStart(2, '0')}`;
    const arIdx = ARABIC_MONTHS_LONG.findIndex(name => raw.includes(name));
    if (arIdx >= 0) {
      const ascii = raw.replace(/[٠-٩]/g, ch => String(ARABIC_INDIC_DIGITS.indexOf(ch)));
      const arY = ascii.match(/\b(19\d{2}|20\d{2})\b/);
      if (arY) return `${arY[1]}-${String(arIdx + 1).padStart(2, '0')}`;
    }
    return '';
  }

  function shiftReceiptYearMonth(ym, deltaMonths) {
    const clean = extractReceiptCoverageYM(ym);
    if (!clean) return '';
    const parts = clean.split('-');
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1 + Number(deltaMonths || 0), 1);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  function countReceiptCoverageMonths(startYM, endYM) {
    const s = extractReceiptCoverageYM(startYM);
    const e = extractReceiptCoverageYM(endYM) || s;
    if (!s) return 1;
    const sp = s.split('-').map(Number);
    const ep = e.split('-').map(Number);
    const diff = (ep[0] - sp[0]) * 12 + (ep[1] - sp[1]) + 1;
    return diff >= 1 ? diff : 1;
  }

  function normalizeReceiptRentalTerm(rawTerm, monthCount) {
    const clean = sanitizeReceiptText(rawTerm, 40);
    const lower = clean.toLowerCase();
    if (lower.includes('quarter')) return 'Quarterly';
    if (lower.includes('semi')) return 'Semi-Annual';
    if (lower.includes('annual') || lower.includes('year')) return 'Annual';
    if (lower.includes('month')) return 'Monthly';
    if (monthCount === 3) return 'Quarterly';
    if (monthCount === 6) return 'Semi-Annual';
    if (monthCount === 12) return 'Annual';
    return clean || 'Monthly';
  }

  function inferReceiptCoverageMode(paymentDate, coverageStart, explicitMode, contractBillingMode) {
    const exp = sanitizeReceiptText(explicitMode, 20).toLowerCase();
    if (exp === 'advance' || exp === 'arrears') return exp;
    const startYM = extractReceiptCoverageYM(coverageStart);
    const payYM = extractReceiptCoverageYM(paymentDate);
    if (startYM && payYM) {
      if (startYM > payYM) return 'advance';
      if (startYM < payYM) return 'arrears';
    }
    const ctr = sanitizeReceiptText(contractBillingMode, 20).toLowerCase();
    if (ctr === 'arrears' || ctr === 'advance') return ctr;
    return 'advance';
  }

  function deriveDefaultCoveragePeriod(contract, paymentDate, excludeTxnId) {
    const payYM = extractReceiptCoverageYM(paymentDate) || formatLocalDateYMD(rentalToday()).slice(0, 7);
    if (!contract || typeof contract !== 'object') return payYM;
    const paidMonths = new Set();
    if (Array.isArray(contract.paymentHistory)) {
      contract.paymentHistory.forEach(h => {
        if (!h || typeof h !== 'object') return;
        if (excludeTxnId && h.id === excludeTxnId) return;
        const hType = String(h.type || 'income').toLowerCase();
        const isDep = h.paymentKind === 'security_deposit' || h.subcategory === 'Security Deposit';
        if (hType !== 'income' || isDep) return;
        const sYM = extractReceiptCoverageYM(h.coverageStart || h.billingPeriod || h.date);
        const eYM = extractReceiptCoverageYM(h.coverageEnd) || sYM;
        if (!sYM) return;
        const totalM = Math.min(24, countReceiptCoverageMonths(sYM, eYM));
        let cur = sYM;
        for (let i = 0; i < totalM && cur; i++) {
          paidMonths.add(cur);
          cur = shiftReceiptYearMonth(cur, 1);
        }
      });
    }
    const schedYM = extractReceiptCoverageYM(contract.nextPaymentDate);
    if (schedYM && (!paidMonths.has(schedYM) || schedYM >= payYM)) {
      return schedYM;
    }
    if (paidMonths.has(payYM)) {
      let cursor = shiftReceiptYearMonth(payYM, 1) || payYM;
      for (let i = 0; i < 24 && paidMonths.has(cursor); i++) {
        cursor = shiftReceiptYearMonth(cursor, 1) || cursor;
      }
      return cursor;
    }
    return payYM;
  }

  function formatReceiptCoverageMonth(ym, lang) {
    const safeLang = normalizeReceiptLang(lang);
    const clean = extractReceiptCoverageYM(ym);
    if (!clean) return sanitizeReceiptText(ym, 40) || '—';
    const parts = clean.split('-').map(Number);
    if (safeLang === 'ar') {
      return `${ARABIC_MONTHS_LONG[parts[1] - 1]} ${toArabicIndicDigits(parts[0])}`;
    }
    return `${ENGLISH_MONTHS_LONG[parts[1] - 1]} ${parts[0]}`;
  }

  function formatReceiptCoverageDate(dateStr, lang) {
    const safeLang = normalizeReceiptLang(lang);
    const raw = sanitizeReceiptText(dateStr, 24);
    const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return safeLang === 'ar' ? toArabicIndicDigits(raw || '—') : (raw || '—');
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo < 1 || mo > 12) return raw;
    if (safeLang === 'ar') {
      return `${toArabicIndicDigits(d)} ${ARABIC_MONTHS_LONG[mo - 1]} ${toArabicIndicDigits(y)}`;
    }
    return `${ENGLISH_MONTHS_SHORT[mo - 1]} ${d}, ${y}`;
  }

  function formatReceiptCoverageRange(startYM, endYM, lang) {
    const safeLang = normalizeReceiptLang(lang);
    const s = extractReceiptCoverageYM(startYM);
    const e = extractReceiptCoverageYM(endYM);
    if (!s) return '—';
    if (e && e > s) {
      return safeLang === 'ar'
        ? `من ${formatReceiptCoverageMonth(s, 'ar')} إلى ${formatReceiptCoverageMonth(e, 'ar')} (${toArabicIndicDigits(s)} – ${toArabicIndicDigits(e)})`
        : `${formatReceiptCoverageMonth(s, 'en')} – ${formatReceiptCoverageMonth(e, 'en')} (${s} to ${e})`;
    }
    return safeLang === 'ar'
      ? `${formatReceiptCoverageMonth(s, 'ar')} — ${toArabicIndicDigits(s)}`
      : `${formatReceiptCoverageMonth(s, 'en')} — ${s}`;
  }

  function formatReceiptRentalTermMode(term, mode, lang) {
    const safeLang = normalizeReceiptLang(lang);
    const tKey = normalizeReceiptRentalTerm(term, 1);
    const mKey = mode === 'arrears' ? 'arrears' : 'advance';
    const termLabelsEN = { Monthly: 'Monthly', Quarterly: 'Quarterly', 'Semi-Annual': 'Semi-Annual', Annual: 'Annual' };
    const termLabelsAR = { Monthly: 'شهري', Quarterly: 'ربع سنوي', 'Semi-Annual': 'نصف سنوي', Annual: 'سنوي' };
    const tLabel = safeLang === 'ar' ? (termLabelsAR[tKey] || tKey) : (termLabelsEN[tKey] || tKey);
    const mLabel = safeLang === 'ar'
      ? (mKey === 'arrears' ? 'سداد متأخر' : 'سداد مقدم')
      : (mKey === 'arrears' ? 'Arrears' : 'Advance');
    return `${tLabel} / ${mLabel}`;
  }

  function buildReceiptCoverageSummary(opts, lang) {
    const safeLang = normalizeReceiptLang(lang);
    const isAr = safeLang === 'ar';
    const o = opts && typeof opts === 'object' ? opts : {};
    const startYM = extractReceiptCoverageYM(o.coverageStart || o.billingPeriod || o.paymentDate);
    const rawEnd = extractReceiptCoverageYM(o.coverageEnd);
    const endYM = (rawEnd && startYM && rawEnd >= startYM) ? rawEnd : startYM;
    const monthCount = startYM ? countReceiptCoverageMonths(startYM, endYM) : 1;
    const mode = inferReceiptCoverageMode(o.paymentDate, startYM, o.coverageMode, o.contractBillingMode);
    const term = normalizeReceiptRentalTerm(o.rentalTerm, monthCount);
    const isMulti = Boolean(startYM && endYM && endYM > startYM);
    const isDeposit = String(o.paymentType || o.paymentKind || '').toLowerCase().includes('deposit');
    const paidDateLabel = formatReceiptCoverageDate(o.paymentDate, safeLang);
    const termModeLabel = formatReceiptRentalTermMode(term, mode, safeLang);
    const modeLabel = isAr ? (mode === 'arrears' ? 'سداد متأخر' : 'سداد مقدم') : (mode === 'arrears' ? 'Arrears' : 'Advance');
    const periodLabel = formatReceiptCoverageRange(startYM, endYM, safeLang);

    const termAdjEN = { Monthly: 'monthly', Quarterly: 'quarterly', 'Semi-Annual': 'semi-annual', Annual: 'annual' };
    const termAdjAR = { Monthly: 'الشهرية', Quarterly: 'الربع سنوية', 'Semi-Annual': 'النصف سنوية', Annual: 'السنوية' };
    let coverageLine = '';
    if (isDeposit) {
      coverageLine = isAr
        ? `الفترة المغطاة: مبلغ تأمين مسترد وفقاً لعقد الإيجار (سُدد في ${paidDateLabel})`
        : `Coverage: Security deposit held under lease agreement (paid on ${paidDateLabel})`;
    } else if (startYM && isMulti) {
      coverageLine = isAr
        ? (mode === 'arrears'
            ? `الفترة المغطاة: مدة إيجارية متعددة الأشهر (${toArabicIndicDigits(monthCount)} أشهر: من ${formatReceiptCoverageMonth(startYM, 'ar')} إلى ${formatReceiptCoverageMonth(endYM, 'ar')}) — يغطي فترة إشغال سابقة (سُدد في ${paidDateLabel})`
            : `الفترة المغطاة: مدة إيجارية متعددة الأشهر (${toArabicIndicDigits(monthCount)} أشهر: من ${formatReceiptCoverageMonth(startYM, 'ar')} إلى ${formatReceiptCoverageMonth(endYM, 'ar')}) — سداد مقدم في ${paidDateLabel}`)
        : (mode === 'arrears'
            ? `Coverage: Multi-month rental term (${monthCount} months: ${formatReceiptCoverageMonth(startYM, 'en')} to ${formatReceiptCoverageMonth(endYM, 'en')}, covers prior occupancy period; paid on ${paidDateLabel})`
            : `Coverage: Multi-month rental term (${monthCount} months: ${formatReceiptCoverageMonth(startYM, 'en')} to ${formatReceiptCoverageMonth(endYM, 'en')}, paid in advance on ${paidDateLabel})`);
    } else {
      const targetMonth = formatReceiptCoverageMonth(startYM, safeLang);
      coverageLine = isAr
        ? (mode === 'arrears'
            ? `الفترة المغطاة: كامل المدة الإيجارية ${termAdjAR[term] || term} لشهر ${targetMonth} (يغطي فترة إشغال سابقة؛ سُدد في ${paidDateLabel})`
            : `الفترة المغطاة: كامل المدة الإيجارية ${termAdjAR[term] || term} لشهر ${targetMonth} (سداد مقدم في ${paidDateLabel})`)
        : (mode === 'arrears'
            ? `Coverage: Full ${termAdjEN[term] || term.toLowerCase()} rental term for ${targetMonth} (covers prior occupancy period; paid on ${paidDateLabel})`
            : `Coverage: Full ${termAdjEN[term] || term.toLowerCase()} rental term for ${targetMonth} (paid in advance on ${paidDateLabel})`);
    }

    return {
      coverageStart: startYM,
      coverageEnd: endYM,
      coverageMonthCount: monthCount,
      coverageMode: mode,
      rentalTerm: term,
      modeLabel,
      termModeLabel,
      periodLabel,
      paidDateLabel,
      coverageLine
    };
  }

  function findMatchedPropertyUnit(contract, paymentOrTxn) {
    const props = typeof window.rpmGetProperties === 'function' ? window.rpmGetProperties() : [];
    if (!Array.isArray(props) || !props.length) return null;
    const pid = (paymentOrTxn && paymentOrTxn.propertyId) || (contract && contract.propertyId) || '';
    if (pid) {
      const byId = props.find(p => p && p.id === pid);
      if (byId) return byId;
    }
    const pname = sanitizeReceiptText((paymentOrTxn && (paymentOrTxn.property || paymentOrTxn.propertyName)) || (contract && contract.property) || '', 160).toLowerCase();
    if (pname) {
      return props.find(p => p && String(p.name || '').trim().toLowerCase() === pname) || null;
    }
    return null;
  }

  function computePriorPaidInBillingMonth(contract, billingPeriod, excludeTxnId) {
    if (!contract || !Array.isArray(contract.paymentHistory) || !billingPeriod) return 0;
    let total = 0;
    contract.paymentHistory.forEach(h => {
      if (!h || typeof h !== 'object') return;
      if (excludeTxnId && h.id === excludeTxnId) return;
      const hType = String(h.type || 'income').toLowerCase();
      const isDeposit = h.paymentKind === 'security_deposit' || h.subcategory === 'Security Deposit';
      if (hType !== 'income' || isDeposit) return;
      const hPeriod = String(h.billingPeriod || String(h.date || '').slice(0, 7));
      if (hPeriod === billingPeriod) {
        total += clampMoney2(h.amount);
      }
    });
    return clampMoney2(total);
  }

  function buildLocalizedReceiptPayload(model, lang) {
    if (!model || typeof model !== 'object') return null;
    const safeLang = lang === 'ar' ? 'ar' : 'en';
    const isAr = safeLang === 'ar';
    const badge = getReceiptStatusBadgeMeta(model.statusKey, safeLang);
    const roleKey = rentalNormalizeContractRole(model.rentalRole) === 'tenant' ? 'tenant' : 'landlord';
    const roleLabel = localizeReceiptRole(roleKey, safeLang);
    const paymentTypeRaw = sanitizeReceiptText(model.paymentType || model.subcategory || model.paymentKind || 'Monthly Rent', 60);
    const paymentTypeLabel = localizeReceiptPaymentType(paymentTypeRaw, safeLang);
    const isDeposit = paymentTypeRaw.toLowerCase().includes('deposit') || paymentTypeRaw === 'security_deposit';

    const resolvedLandlord = resolveLandlordDisplayName(safeLang, model.contract, model.unit);
    const modelLandlordRaw = isAr ? model.landlordNameAR : model.landlordNameEN;
    const savedLandlordRecord = readSavedLandlordIdentityRecord();
    const accountNameForCmp = getMainAccountFallbackName().toLowerCase();
    const isModelStaleAccountName = Boolean(
      savedLandlordRecord &&
      accountNameForCmp &&
      sanitizeReceiptText(modelLandlordRaw, 120).toLowerCase() === accountNameForCmp
    );
    const landlordName =
      resolvedLandlord && !isPlaceholderLandlordName(resolvedLandlord)
        ? resolvedLandlord
        : (!isPlaceholderLandlordName(modelLandlordRaw) && !isModelStaleAccountName
            ? sanitizeReceiptText(modelLandlordRaw, 120)
            : resolvedLandlord);
    const tenantName = isAr
      ? sanitizeReceiptText(model.tenantNameAR || model.tenantName || 'المستأجر', 120)
      : sanitizeReceiptText(model.tenantNameEN || model.tenantName || 'Tenant', 120);
    const propertyName = isAr
      ? sanitizeReceiptText(model.propertyNameAR || model.propertyName || 'وحدة عقارية', 140)
      : sanitizeReceiptText(model.propertyNameEN || model.propertyName || 'Rental Property', 140);
    const rawPropForType = isAr ? (model.rawPropertyNameAR || model.rawPropertyName) : model.rawPropertyName;
    const rentalTypeLabel = localizeRentalType(model.rawRentalType, safeLang, rawPropForType);
    const methodLabel = (model.statusKey === 'pending' && model.paymentMethod === 'Pending')
      ? (isAr ? 'قيد السداد' : 'Awaiting Payment')
      : formatRentalPaymentMethodLabel(model.paymentMethod, safeLang);
    const accountName = resolveReceiptAccountName(model.accountId, model.accountName, safeLang);
    const accountMethodDisplay = (accountName && accountName.toLowerCase() !== methodLabel.toLowerCase())
      ? `${methodLabel} — ${accountName}`
      : methodLabel;
    const coverage = buildReceiptCoverageSummary({
      paymentDate: model.paymentDate,
      billingPeriod: model.billingPeriod,
      coverageStart: model.coverageStart || model.billingPeriod,
      coverageEnd: model.coverageEnd || '',
      coverageMode: model.coverageMode || '',
      rentalTerm: model.rentalTerm || (model.contract && model.contract.frequency) || 'Monthly',
      contractBillingMode: model.contract && model.contract.billingMode,
      paymentType: paymentTypeRaw
    }, safeLang);
    const billingMonthLabel = coverage.periodLabel;
    const paymentDateLabel = coverage.paidDateLabel;
    const currencyLabel = isAr ? 'ج.م' : 'EGP';
    const currencyName = getReceiptCurrencyName(safeLang);

    const baseMonthlyRentFormatted = formatReceiptCurrency(model.baseMonthlyRent, safeLang);
    const taxAmountFormatted = formatReceiptCurrency(model.taxAmount, safeLang);
    const totalDueFormatted = formatReceiptCurrency(model.totalDue, safeLang);
    const paidAmountFormatted = formatReceiptCurrency(model.paidAmount, safeLang);
    const priorPaidAmountFormatted = formatReceiptCurrency(model.priorPaidAmount, safeLang);
    const remainingBalanceFormatted = formatReceiptCurrency(model.remainingBalance, safeLang);

    const taxPaidByLabel = model.taxPaidBy === 'tenant'
      ? (isAr ? 'على المستأجر' : 'Paid by Tenant')
      : (isAr ? 'مشمولة على المؤجر' : 'Absorbed by Landlord');
    const taxPaidByShort = model.taxPaidBy === 'tenant'
      ? (isAr ? 'على المستأجر' : 'Tenant')
      : (isAr ? 'على المؤجر' : 'Landlord');
    const taxLabel = isAr
      ? `ضريبة الإيجار / القيمة المضافة (${model.taxRate}% · ${taxPaidByShort})`
      : `Rental Tax / VAT (${model.taxRate}% · ${taxPaidByShort})`;
    const baseItemLabel = isDeposit
      ? (isAr ? 'مبلغ التأمين' : 'Security Deposit')
      : (isAr ? 'الإيجار الشهري الأساسي' : 'Base Monthly Rent');
    const title = isDeposit
      ? (isAr ? 'إيصال سداد مبلغ التأمين' : 'Security Deposit Receipt')
      : (isAr ? 'إيصال سداد إيجار شهري' : 'Monthly Rental Payment Receipt');
    const notes = resolveLocalizedNotes({
      notesEN: model.notesEN,
      notesAR: model.notesAR,
      description: model.notes,
      fallbackSubject: isAr ? (tenantName || propertyName) : ''
    }, safeLang);
    const footerNote = isAr
      ? 'سجل إداري لإيصال الإيجار (بالجنيه المصري - ج.م) — لا يغني عن المستندات الضريبية أو العقود الرسمية.'
      : 'Administrative rental receipt record (Egyptian Pound - EGP) — does not replace official tax or legal documents.';
    const contractFields = model.contractFields || extractReceiptContractFields(model.contract);

    const labels = isAr
      ? {
          receiptNo: 'رقم الإيصال',
          status: 'الحالة',
          role: 'الصفة',
          paymentType: 'نوع السداد',
          landlord: 'المؤجر',
          tenant: 'المستأجر',
          tenantPhone: 'هاتف المستأجر',
          property: 'العقار / الوحدة',
          rentalType: 'النوع',
          billingMonth: 'الفترة المغطاة / الشهر',
          coveragePeriod: 'الفترة المغطاة / الشهر',
          rentalTerm: 'المدة الإيجارية / نمط السداد',
          coverage: 'الفترة المغطاة',
          paymentDate: 'تاريخ السداد / الإصدار',
          account: 'الحساب',
          method: 'طريقة السداد',
          currency: 'العملة',
          baseRent: baseItemLabel,
          tax: taxLabel,
          totalDue: 'إجمالي المستحق',
          amountPaid: 'المبلغ المدفوع',
          priorPaid: 'دفعات سابقة لنفس الشهر',
          remaining: 'المبلغ المتبقي',
          notes: 'ملاحظات',
          contractInfo: 'بيانات العقد',
          footer: footerNote
        }
      : {
          receiptNo: 'Receipt Serial',
          status: 'Status',
          role: 'Role',
          paymentType: 'Payment Type',
          landlord: 'Landlord',
          tenant: 'Tenant',
          tenantPhone: 'Tenant Phone',
          property: 'Property / Unit',
          rentalType: 'Type',
          billingMonth: 'Coverage Period / Month',
          coveragePeriod: 'Coverage Period / Month',
          rentalTerm: 'Rental Term / Billing Mode',
          coverage: 'Coverage',
          paymentDate: 'Payment / Receipt Date',
          account: 'Account',
          method: 'Payment Method',
          currency: 'Currency',
          baseRent: baseItemLabel,
          tax: taxLabel,
          totalDue: 'Total Due',
          amountPaid: 'Amount Paid',
          priorPaid: 'Prior Payments (Same Month)',
          remaining: 'Remaining Balance',
          notes: 'Notes',
          contractInfo: 'Contract Details',
          footer: footerNote
        };

    const lines = isAr
      ? [
          title,
          `رقم الإيصال: ${sanitizeWhatsAppLine(model.receiptSerial, 40)}`,
          `الحالة: ${badge.label}`,
          `الصفة: ${roleLabel}`,
          `نوع السداد: ${paymentTypeLabel}`,
          `المؤجر: ${sanitizeWhatsAppLine(landlordName, 100)}`,
          `المستأجر: ${sanitizeWhatsAppLine(tenantName, 100)}`,
          `العقار / الوحدة: ${sanitizeWhatsAppLine(propertyName, 120)} (${sanitizeWhatsAppLine(rentalTypeLabel, 60)})`,
          `تاريخ السداد / الإصدار: ${sanitizeWhatsAppLine(paymentDateLabel, 40)}`,
          `المدة الإيجارية / نمط السداد: ${sanitizeWhatsAppLine(coverage.termModeLabel, 60)}`,
          `الفترة المغطاة / الشهر: ${sanitizeWhatsAppLine(billingMonthLabel, 80)}`,
          sanitizeWhatsAppLine(coverage.coverageLine, 180),
          `الحساب / طريقة السداد: ${sanitizeWhatsAppLine(accountMethodDisplay, 90)}`,
          `العملة: ${currencyName} (${currencyLabel})`,
          `${baseItemLabel}: ${baseMonthlyRentFormatted}`
        ]
      : [
          title,
          `Receipt Serial: ${sanitizeWhatsAppLine(model.receiptSerial, 40)}`,
          `Status: ${badge.label}`,
          `Role: ${roleLabel}`,
          `Payment Type: ${paymentTypeLabel}`,
          `Landlord: ${sanitizeWhatsAppLine(landlordName, 100)}`,
          `Tenant: ${sanitizeWhatsAppLine(tenantName, 100)}`,
          `Property / Unit: ${sanitizeWhatsAppLine(propertyName, 120)} (${sanitizeWhatsAppLine(rentalTypeLabel, 60)})`,
          `Payment / Receipt Date: ${sanitizeWhatsAppLine(paymentDateLabel, 40)}`,
          `Rental Term / Billing Mode: ${sanitizeWhatsAppLine(coverage.termModeLabel, 60)}`,
          `Coverage Period / Month: ${sanitizeWhatsAppLine(billingMonthLabel, 80)}`,
          sanitizeWhatsAppLine(coverage.coverageLine, 180),
          `Account / Payment Method: ${sanitizeWhatsAppLine(accountMethodDisplay, 90)}`,
          `Currency: ${currencyName} (${currencyLabel})`,
          `${baseItemLabel}: ${baseMonthlyRentFormatted}`
        ];

    if (model.taxRate > 0) {
      lines.push(
        isAr
          ? `ضريبة الإيجار / القيمة المضافة (${model.taxRate}% - ${taxPaidByLabel}): ${taxAmountFormatted}`
          : `Rental Tax / VAT (${model.taxRate}% - ${taxPaidByLabel}): ${taxAmountFormatted}`
      );
    }
    lines.push(`${labels.totalDue}: ${totalDueFormatted}`);
    lines.push(`${labels.amountPaid}: ${paidAmountFormatted}`);
    if (model.priorPaidAmount > 0 && model.statusKey !== 'pending') {
      lines.push(`${labels.priorPaid}: ${priorPaidAmountFormatted}`);
    }
    if (model.statusKey === 'partial' || model.statusKey === 'pending') {
      lines.push(`${labels.remaining}: ${remainingBalanceFormatted}`);
    }
    if (notes) {
      lines.push(`${labels.notes}: ${sanitizeWhatsAppLine(notes, 200)}`);
    }
    if (contractFields) {
      const cfLines = [];
      if (contractFields.contractNumber) cfLines.push(`${isAr ? 'رقم العقد' : 'Contract No.'}: ${sanitizeWhatsAppLine(contractFields.contractNumber, 60)}`);
      if (isAr && contractFields.headerTitleAR) cfLines.push(`عنوان العقد: ${sanitizeWhatsAppLine(contractFields.headerTitleAR, 100)}`);
      if (isAr && contractFields.unitAddressAR) cfLines.push(`عنوان الوحدة: ${sanitizeWhatsAppLine(contractFields.unitAddressAR, 140)}`);
      if (isAr && contractFields.monthlyRentWords) cfLines.push(`القيمة بالحروف: ${sanitizeWhatsAppLine(contractFields.monthlyRentWords, 120)}`);
      if (contractFields.startDate || contractFields.endDate) {
        const rangeLabel = [contractFields.startDate, contractFields.endDate].filter(Boolean).map(d => formatReceiptDate(d, safeLang)).join(' - ');
        cfLines.push(`${isAr ? 'فترة العقد' : 'Lease Term'}: ${sanitizeWhatsAppLine(rangeLabel, 80)}`);
      }
      if (isAr && contractFields.notaryOffice) cfLines.push(`مكتب التوثيق: ${sanitizeWhatsAppLine(contractFields.notaryOffice, 100)}`);
      if (isAr && contractFields.lawReferenceAR) cfLines.push(`المرجع القانوني: ${sanitizeWhatsAppLine(contractFields.lawReferenceAR, 140)}`);
      if (cfLines.length) {
        lines.push(`${labels.contractInfo}:`);
        cfLines.forEach(line => lines.push(`- ${line}`));
      }
    }

    return {
      lang: safeLang,
      dir: isAr ? 'rtl' : 'ltr',
      title,
      receiptSerial: sanitizeReceiptText(model.receiptSerial, 48),
      statusKey: badge.key,
      statusLabel: badge.label,
      roleKey,
      roleLabel,
      paymentType: paymentTypeRaw,
      paymentTypeLabel,
      landlordName,
      tenantName,
      tenantPhone: sanitizeReceiptText(model.tenantPhoneRaw || '', 40),
      propertyName,
      rentalTypeLabel,
      accountId: sanitizeReceiptText(model.accountId || '', 80),
      accountName,
      paymentMethod: sanitizeReceiptText(model.paymentMethod || '', 50),
      paymentMethodLabel: methodLabel,
      accountMethodDisplay,
      billingPeriod: sanitizeReceiptText(coverage.coverageStart || model.billingPeriod || '', 16),
      coverageStart: coverage.coverageStart,
      coverageEnd: coverage.coverageEnd,
      coverageMonthCount: coverage.coverageMonthCount,
      coverageMode: coverage.coverageMode,
      coverageModeLabel: coverage.modeLabel,
      rentalTerm: coverage.rentalTerm,
      rentalTermModeLabel: coverage.termModeLabel,
      coveragePeriodLabel: coverage.periodLabel,
      coverageLine: coverage.coverageLine,
      billingMonthLabel,
      paymentDate: sanitizeReceiptText(model.paymentDate || '', 20),
      paymentDateLabel,
      currency: 'EGP',
      currencyLabel,
      currencyName,
      baseMonthlyRent: model.baseMonthlyRent,
      baseMonthlyRentFormatted,
      taxRate: model.taxRate,
      taxPaidBy: model.taxPaidBy,
      taxPaidByLabel,
      taxPaidByShort,
      taxAmount: model.taxAmount,
      taxAmountFormatted,
      taxLabel,
      baseItemLabel,
      totalDue: model.totalDue,
      totalDueFormatted,
      paidAmount: model.paidAmount,
      paidAmountFormatted,
      priorPaidAmount: model.priorPaidAmount,
      priorPaidAmountFormatted,
      remainingBalance: model.remainingBalance,
      remainingBalanceFormatted,
      notes,
      footerNote,
      contractFields: contractFields || null,
      labels,
      text: lines.join('\n')
    };
  }

  function buildReceiptPayloads(model) {
    return {
      en: buildLocalizedReceiptPayload(model, 'en'),
      ar: buildLocalizedReceiptPayload(model, 'ar')
    };
  }

  function buildRentalReceiptModel(opts) {
    const src = opts && typeof opts === 'object' ? opts : {};
    const contract = src.contract || (src.contractId && Array.isArray(rentalContracts) ? rentalContracts.find(c => c && c.id === src.contractId) : null) || null;
    const payment = src.payment || src.transaction || {};
    const txn = src.transaction || null;
    const unit = src.unit || findMatchedPropertyUnit(contract, payment);

    const isPendingPlaceholder = Boolean(src.isPendingPlaceholder);
    const paymentDate = sanitizeReceiptText(payment.date || (txn && txn.date) || fpLocalDateKey(), 20);
    const meta = (payment.receiptMeta && typeof payment.receiptMeta === 'object')
      ? payment.receiptMeta
      : ((txn && txn.receiptMeta && typeof txn.receiptMeta === 'object') ? txn.receiptMeta : {});
    const rawCoverageStart = extractReceiptCoverageYM(
      payment.coverageStart || meta.coverageStart || (txn && txn.coverageStart) || payment.billingPeriod || (txn && txn.billingPeriod) || meta.billingPeriod || ''
    );
    const billingPeriod = sanitizeReceiptText(
      rawCoverageStart || payment.billingPeriod || (txn && txn.billingPeriod) || (isPendingPlaceholder ? deriveDefaultCoveragePeriod(contract, paymentDate, '') : paymentDate.slice(0, 7)),
      16
    );
    const coverageStart = extractReceiptCoverageYM(rawCoverageStart || billingPeriod);
    const rawCoverageEnd = extractReceiptCoverageYM(payment.coverageEnd || meta.coverageEnd || (txn && txn.coverageEnd) || '');
    const coverageEnd = (rawCoverageEnd && coverageStart && rawCoverageEnd >= coverageStart) ? rawCoverageEnd : coverageStart;
    const coverageMonthCount = coverageStart ? countReceiptCoverageMonths(coverageStart, coverageEnd) : 1;
    const coverageMode = inferReceiptCoverageMode(
      paymentDate,
      coverageStart,
      payment.coverageMode || meta.coverageMode || (txn && txn.coverageMode) || '',
      contract && contract.billingMode
    );
    const rentalTerm = normalizeReceiptRentalTerm(
      payment.rentalTerm || meta.rentalTerm || (txn && txn.rentalTerm) || (contract && contract.frequency) || 'Monthly',
      coverageMonthCount
    );

    const existingSerial = sanitizeReceiptText(
      payment.receiptSerial || (txn && txn.receiptSerial) || meta.serial || payment.receiptNumber || '',
      48
    );
    const receiptSerial = existingSerial || generateDeterministicReadOnlySerial(paymentDate, payment.id || (contract && contract.id) || 'rent');

    const paidAmount = isPendingPlaceholder ? 0 : clampMoney2(payment.amount !== undefined ? payment.amount : (txn ? txn.amount : 0));
    const priorPaidAmount = payment.priorPaidAmount !== undefined
      ? clampMoney2(payment.priorPaidAmount)
      : (meta.priorPaidAmount !== undefined
        ? clampMoney2(meta.priorPaidAmount)
        : computePriorPaidInBillingMonth(contract, billingPeriod, payment.id || (txn && txn.id) || ''));

    const rawBaseRent = clampMoney2(
      payment.baseMonthlyRent !== undefined ? payment.baseMonthlyRent
        : (meta.baseMonthlyRent !== undefined ? meta.baseMonthlyRent
          : ((contract && contract.rentAmount) || (unit && unit.monthlyRent) || paidAmount))
    );
    const modTaxCfg = getRentalModuleTaxSettings();
    const resolvedTaxRate = payment.taxRate !== undefined
      ? rentalClampTaxRate(payment.taxRate)
      : (meta.taxRate !== undefined ? rentalClampTaxRate(meta.taxRate)
        : (contract && contract.taxRate !== undefined ? rentalClampTaxRate(contract.taxRate) : modTaxCfg.taxRate));
    const resolvedTaxPaidBy = rentalNormalizeTaxPaidBy(
      payment.taxPaidBy || meta.taxPaidBy || (contract && contract.taxPaidBy) || modTaxCfg.taxPaidBy,
      'landlord'
    );
    const explicitTotalDue = payment.totalDue !== undefined
      ? payment.totalDue
      : (meta.totalDue !== undefined ? meta.totalDue : undefined);

    const statusInfo = computeReceiptFinancialStatus({
      baseMonthlyRent: rawBaseRent,
      taxRate: resolvedTaxRate,
      taxPaidBy: resolvedTaxPaidBy,
      paidAmount,
      priorPaidAmount,
      explicitTotalDue
    });

    const accountId = sanitizeReceiptText(
      payment.accountId || payment.paymentMethodId || meta.accountId || (txn && (txn.accountId || txn.paymentMethodId)) || '',
      80
    );
    const accountName = resolveReceiptAccountName(accountId, payment.accountName || meta.accountName || '', 'en');
    const rawMethod = payment.paymentMethod || meta.paymentMethod || (txn && txn.paymentMethod) || inferDefaultPaymentMethodForAccount(accountId);
    const paymentMethod = isPendingPlaceholder ? 'Pending' : normalizeRentalPaymentMethod(rawMethod);

    const propEN = resolveReceiptPropertyDisplayName('en', contract, unit, payment, meta);
    const propAR = resolveReceiptPropertyDisplayName('ar', contract, unit, payment, meta);

    const rawRentalType = sanitizeReceiptText(
      payment.rentalType || meta.rentalType || (contract && (contract.rentalType || contract.unitType)) || (unit && unit.unitType) || '',
      60
    );
    const rentalRole = rentalNormalizeContractRole(
      payment.rentalRole || meta.rentalRole || (txn && txn.rentalRole) || (contract && contract.contractRole)
    ) || (String(payment.type || (txn && txn.type) || '').toLowerCase() === 'expense' ? 'tenant' : 'landlord');
    const paymentType = sanitizeReceiptText(
      payment.subcategory || meta.paymentType || (txn && txn.subcategory) || payment.category || payment.paymentKind || 'Monthly Rent',
      60
    );
    const resolvedLandlordEN = resolveLandlordDisplayName('en', contract, unit);
    const resolvedLandlordAR = resolveLandlordDisplayName('ar', contract, unit);
    const rawMetaLandlordEN = sanitizeReceiptText(meta.landlordNameEN || payment.landlordNameEN || '', 120);
    const rawMetaLandlordAR = sanitizeReceiptText(meta.landlordNameAR || payment.landlordNameAR || '', 120);
    const savedLandlordCheck = readSavedLandlordIdentityRecord();
    const acctNameCmp = getMainAccountFallbackName().toLowerCase();
    const landlordNameEN =
      !isPlaceholderLandlordName(resolvedLandlordEN)
        ? resolvedLandlordEN
        : (!isPlaceholderLandlordName(rawMetaLandlordEN) && !(savedLandlordCheck && acctNameCmp && rawMetaLandlordEN.toLowerCase() === acctNameCmp)
            ? rawMetaLandlordEN
            : resolvedLandlordEN);
    const landlordNameAR =
      !isPlaceholderLandlordName(resolvedLandlordAR)
        ? resolvedLandlordAR
        : (!isPlaceholderLandlordName(rawMetaLandlordAR) && !(savedLandlordCheck && acctNameCmp && rawMetaLandlordAR.toLowerCase() === acctNameCmp)
            ? rawMetaLandlordAR
            : resolvedLandlordAR);
    const tenantNameEN = resolveReceiptTenantDisplayName('en', contract, payment, meta, isPendingPlaceholder);
    const tenantNameAR = resolveReceiptTenantDisplayName('ar', contract, payment, meta, isPendingPlaceholder);
    const rawPhone = sanitizeReceiptText(
      (contract && contract.phone) || payment.tenantPhone || meta.tenantPhone || '',
      40
    );
    const phoneInfo = normalizeWhatsAppPhone(rawPhone);
    const rawNotes = sanitizeReceiptText(payment.description || (txn && txn.description) || meta.notes || '', 240);
    const notesEN = resolveLocalizedNotes({
      notesEN: meta.notesEN || payment.notesEN || (txn && txn.notesEN) || '',
      notesAR: meta.notesAR || payment.notesAR || (txn && txn.notesAR) || '',
      description: rawNotes
    }, 'en');
    const notesAR = resolveLocalizedNotes({
      notesEN: meta.notesEN || payment.notesEN || (txn && txn.notesEN) || '',
      notesAR: meta.notesAR || payment.notesAR || (txn && txn.notesAR) || '',
      description: rawNotes,
      fallbackSubject: tenantNameAR || propAR.rawName
    }, 'ar');
    const contractFields = extractReceiptContractFields(contract, meta.contractFields || payment.contractFields);

    const model = rentalSafeAssign({}, {
      id: sanitizeReceiptText(payment.id || (txn && txn.id) || (contract && contract.id) || receiptSerial, 80),
      contractId: contract ? contract.id : (payment.contractId || ''),
      propertyId: (contract && contract.propertyId) || (unit && unit.id) || payment.propertyId || '',
      receiptSerial,
      isPendingPlaceholder,
      paymentDate,
      billingPeriod,
      coverageStart,
      coverageEnd,
      coverageMonthCount,
      coverageMode,
      rentalTerm,
      paymentMethod,
      paymentType,
      rentalRole,
      accountId,
      accountName,
      propertyName: propEN.display,
      propertyNameEN: propEN.display,
      propertyNameAR: propAR.display,
      rawPropertyName: propEN.rawName,
      rawPropertyNameAR: propAR.rawName,
      rawRentalType,
      landlordNameEN,
      landlordNameAR,
      tenantName: tenantNameEN,
      tenantNameEN,
      tenantNameAR,
      tenantPhoneRaw: rawPhone,
      tenantPhoneDigits: phoneInfo.valid ? phoneInfo.digits : '',
      hasValidPhone: phoneInfo.valid,
      contract,
      unit,
      contractFields,
      notes: rawNotes,
      notesEN,
      notesAR,
      baseMonthlyRent: statusInfo.baseMonthlyRent,
      taxRate: statusInfo.taxRate,
      taxPaidBy: statusInfo.taxPaidBy,
      taxAmount: statusInfo.taxAmount,
      totalDue: statusInfo.totalDue,
      paidAmount: statusInfo.paidAmount,
      priorPaidAmount: statusInfo.priorPaidAmount,
      remainingBalance: statusInfo.remainingBalance,
      statusKey: statusInfo.statusKey
    });

    const storedPayloads = (payment.receiptPayloads && typeof payment.receiptPayloads === 'object')
      ? payment.receiptPayloads
      : ((meta.payloads && typeof meta.payloads === 'object')
        ? meta.payloads
        : ((payment.localizedPayloads && typeof payment.localizedPayloads === 'object') ? payment.localizedPayloads : null));
    model.receiptPayloads = (
      storedPayloads &&
      storedPayloads.en &&
      storedPayloads.ar &&
      storedPayloads.en.coverageLine &&
      storedPayloads.ar.coverageLine &&
      storedPayloads.en.landlordName === landlordNameEN &&
      storedPayloads.ar.landlordName === landlordNameAR
    )
      ? storedPayloads
      : buildReceiptPayloads(model);
    return model;
  }

  function buildReceiptWhatsAppMessage(model, lang) {
    if (!model || typeof model !== 'object') return '';
    const safeLang = normalizeReceiptLang(lang);
    const payload = buildLocalizedReceiptPayload(model, safeLang);
    return payload ? payload.text : '';
  }

  function setSafeTextById(id, value) {
    const el = typeof document !== 'undefined' && typeof document.getElementById === 'function'
      ? document.getElementById(id)
      : null;
    if (el) el.textContent = String(value == null ? '' : value);
    return el;
  }

  function setElementDir(el, dir) {
    if (el && typeof el.setAttribute === 'function') {
      el.setAttribute('dir', dir);
    }
  }

  function renderReceiptContractFieldsBlock(card, contractFields, isAr) {
    if (!card || typeof document === 'undefined') return;
    let wrap = typeof document.getElementById === 'function'
      ? document.getElementById('rrc-contract-fields-wrap')
      : null;
    const rows = [];
    if (contractFields && typeof contractFields === 'object') {
      if (contractFields.contractNumber) rows.push([isAr ? 'رقم العقد' : 'Contract No.', contractFields.contractNumber]);
      if (isAr && contractFields.headerTitleAR) rows.push(['عنوان العقد', contractFields.headerTitleAR]);
      if (contractFields.startDate || contractFields.endDate) {
        const range = [contractFields.startDate, contractFields.endDate]
          .filter(Boolean)
          .map(d => formatReceiptDate(d, isAr ? 'ar' : 'en'))
          .join(' - ');
        rows.push([isAr ? 'فترة العقد' : 'Lease Term', range]);
      }
      if (isAr && contractFields.unitAddressAR) rows.push(['عنوان الوحدة', contractFields.unitAddressAR]);
      if (isAr && contractFields.usagePurposeAR) rows.push(['غرض الاستخدام', contractFields.usagePurposeAR]);
      if (isAr && contractFields.monthlyRentWords) rows.push(['القيمة الإيجارية بالحروف', contractFields.monthlyRentWords]);
      if (isAr && contractFields.notaryOffice) rows.push(['مكتب التوثيق', contractFields.notaryOffice]);
      if (isAr && contractFields.lawReferenceAR) rows.push(['المرجع القانوني', contractFields.lawReferenceAR]);
    }

    if (!rows.length) {
      if (wrap && wrap.classList) wrap.classList.add('hidden');
      return;
    }

    if (!wrap && typeof document.createElement === 'function') {
      wrap = document.createElement('div');
      wrap.id = 'rrc-contract-fields-wrap';
      wrap.className = 'p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5';
      const notesWrap = document.getElementById('rrc-notes-wrap');
      if (notesWrap && notesWrap.parentNode && typeof notesWrap.parentNode.insertBefore === 'function') {
        notesWrap.parentNode.insertBefore(wrap, notesWrap);
      } else if (typeof card.appendChild === 'function') {
        card.appendChild(wrap);
      }
    }
    if (!wrap) return;
    if (wrap.classList) wrap.classList.remove('hidden');
    setElementDir(wrap, isAr ? 'rtl' : 'ltr');
    if (typeof wrap.setAttribute === 'function') {
      wrap.setAttribute('lang', isAr ? 'ar' : 'en');
    }
    if (wrap.innerHTML !== undefined) {
      wrap.innerHTML = '';
    }
    if (typeof document.createElement === 'function' && typeof wrap.appendChild === 'function') {
      const heading = document.createElement('p');
      heading.className = 'text-[10px] font-bold uppercase tracking-wider text-slate-500';
      heading.textContent = isAr ? 'بيانات العقد المرجعية' : 'Contract Reference Details';
      wrap.appendChild(heading);
      rows.forEach(pair => {
        const line = document.createElement('p');
        line.className = 'text-[11px] text-slate-700 break-words';
        const lbl = document.createElement('span');
        lbl.className = 'font-bold text-slate-800';
        lbl.textContent = `${pair[0]}: `;
        const val = document.createElement('span');
        val.textContent = String(pair[1] || '');
        line.appendChild(lbl);
        line.appendChild(val);
        wrap.appendChild(line);
      });
    } else {
      wrap.textContent = rows.map(pair => `${pair[0]}: ${pair[1]}`).join(' | ');
    }
  }

  function renderRentalReceiptModal() {
    if (!_activeRentalReceiptModel) return;
    const model = _activeRentalReceiptModel;
    const lang = normalizeReceiptLang(_activeRentalReceiptLang);
    const isAr = lang === 'ar';
    const payload = buildLocalizedReceiptPayload(model, lang);
    const badge = getReceiptStatusBadgeMeta(model.statusKey, lang);
    const dir = isAr ? 'rtl' : 'ltr';

    const card = typeof document !== 'undefined' && typeof document.getElementById === 'function'
      ? document.getElementById('printable-rental-receipt-card')
      : null;
    if (card) {
      if (typeof card.setAttribute === 'function') {
        card.setAttribute('dir', dir);
        card.setAttribute('lang', isAr ? 'ar' : 'en');
      }
      if (card.classList && typeof card.classList.toggle === 'function') {
        card.classList.toggle('font-arabic', isAr);
      }
    }

    const langSelect = document.getElementById('rental-receipt-lang-select');
    if (langSelect) langSelect.value = lang;
    const enBtn = document.getElementById('rental-receipt-lang-btn-en');
    const arBtn = document.getElementById('rental-receipt-lang-btn-ar');
    if (enBtn && enBtn.className !== undefined) {
      enBtn.className = !isAr
        ? 'px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
        : 'px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white';
    }
    if (arBtn && arBtn.className !== undefined) {
      arBtn.className = isAr
        ? 'px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs font-arabic'
        : 'px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-arabic';
    }

    setSafeTextById('rental-receipt-modal-serial-pill', model.receiptSerial);
    setSafeTextById('rental-receipt-modal-heading', isAr ? 'معاينة إيصال الإيجار' : 'Payment Receipt Preview');
    setSafeTextById('rental-receipt-btn-close-label', isAr ? 'إغلاق' : 'Close');
    setSafeTextById('rental-receipt-btn-wa-label', isAr ? 'إرسال عبر واتساب' : 'Send via WhatsApp');
    setSafeTextById('rental-receipt-btn-pdf-label', isAr ? 'حفظ PDF' : 'Save as PDF');
    setSafeTextById('rental-receipt-btn-print-label', isAr ? 'طباعة' : 'Print');
    setSafeTextById('rental-receipt-copy-wa-btn', isAr ? 'نسخ نص الرسالة' : 'Copy Message Text');

    setSafeTextById('rrc-portfolio-label', isAr
      ? `${payload.title} · ${payload.currencyName} (${payload.currencyLabel})`
      : payload.title);
    setSafeTextById('rrc-landlord-name', payload.landlordName);
    setSafeTextById('rrc-serial-line', `${payload.labels.receiptNo}: ${model.receiptSerial}`);

    const statusBadgeEl = document.getElementById('rrc-status-badge');
    if (statusBadgeEl) {
      statusBadgeEl.textContent = badge.label;
      statusBadgeEl.className = badge.className;
    }
    setSafeTextById('rrc-issue-date-top', `${isAr ? 'تاريخ الإصدار:' : 'Issued:'} ${payload.paymentDateLabel}`);

    setSafeTextById('rrc-lbl-tenant', payload.labels.tenant);
    setElementDir(setSafeTextById('rrc-val-tenant', payload.tenantName), dir);
    setSafeTextById('rrc-val-tenant-phone', model.hasValidPhone ? model.tenantPhoneRaw : (isAr ? 'لا يوجد رقم واتساب' : 'No WhatsApp phone linked'));

    setSafeTextById('rrc-lbl-property', payload.labels.property);
    setElementDir(setSafeTextById('rrc-val-property', payload.propertyName), dir);
    setElementDir(
      setSafeTextById('rrc-val-rental-type', `${payload.labels.rentalType}: ${payload.rentalTypeLabel} · ${payload.labels.paymentType}: ${payload.paymentTypeLabel}`),
      dir
    );

    setSafeTextById('rrc-lbl-billing-month', payload.labels.coveragePeriod);
    setElementDir(setSafeTextById('rrc-val-billing-month', payload.coveragePeriodLabel || payload.billingMonthLabel), dir);
    setElementDir(setSafeTextById('rrc-val-payment-date', `${payload.labels.paymentDate}: ${payload.paymentDateLabel}`), dir);
    let rentalTermEl = document.getElementById('rrc-val-rental-term');
    if (!rentalTermEl && typeof document.createElement === 'function') {
      const payDateEl = document.getElementById('rrc-val-payment-date');
      if (payDateEl && payDateEl.parentNode && typeof payDateEl.parentNode.appendChild === 'function') {
        rentalTermEl = document.createElement('p');
        rentalTermEl.id = 'rrc-val-rental-term';
        rentalTermEl.className = 'text-[11px] font-semibold text-slate-700';
        payDateEl.parentNode.appendChild(rentalTermEl);
      }
    }
    if (rentalTermEl) {
      rentalTermEl.textContent = `${payload.labels.rentalTerm}: ${payload.rentalTermModeLabel}`;
      setElementDir(rentalTermEl, dir);
    }

    setSafeTextById('rrc-lbl-method', isAr ? 'الحساب / طريقة السداد' : 'Account / Payment Method');
    setElementDir(setSafeTextById('rrc-val-method', payload.accountMethodDisplay), dir);
    setElementDir(
      setSafeTextById('rrc-val-landlord-sub', `${payload.labels.landlord}: ${payload.landlordName} · ${payload.labels.role}: ${payload.roleLabel}`),
      dir
    );

    setSafeTextById('rrc-th-item', isAr ? 'البند' : 'Description');
    setSafeTextById('rrc-th-amount', isAr ? 'المبلغ (ج.م)' : 'Amount (EGP)');

    let covRow = document.getElementById('rrc-row-coverage');
    if (!covRow && typeof document.createElement === 'function') {
      const baseLbl = document.getElementById('rrc-lbl-base-rent');
      const baseRow = baseLbl && baseLbl.parentNode ? baseLbl.parentNode : null;
      const tbody = baseRow && baseRow.parentNode ? baseRow.parentNode : null;
      if (tbody && typeof tbody.insertBefore === 'function') {
        covRow = document.createElement('tr');
        covRow.id = 'rrc-row-coverage';
        covRow.className = 'bg-slate-50';
        const td = document.createElement('td');
        td.id = 'rrc-val-coverage';
        td.setAttribute('colspan', '2');
        td.className = 'py-2.5 px-3.5 text-[11px] font-semibold text-slate-800';
        covRow.appendChild(td);
        tbody.insertBefore(covRow, baseRow);
      }
    }
    if (covRow) {
      if (covRow.classList && typeof covRow.classList.remove === 'function') covRow.classList.remove('hidden');
      if (covRow.style) covRow.style.display = '';
      setElementDir(covRow, dir);
      setElementDir(setSafeTextById('rrc-val-coverage', payload.coverageLine), dir);
    }

    setSafeTextById('rrc-lbl-base-rent', payload.baseItemLabel);
    setSafeTextById('rrc-val-base-rent', payload.baseMonthlyRentFormatted);

    const taxRow = document.getElementById('rrc-row-tax');
    if (model.taxRate > 0) {
      if (taxRow && taxRow.classList) taxRow.classList.remove('hidden');
      setSafeTextById('rrc-lbl-tax', payload.taxLabel);
      setSafeTextById('rrc-val-tax', payload.taxAmountFormatted);
    } else if (taxRow && taxRow.classList) {
      taxRow.classList.add('hidden');
    }

    setSafeTextById('rrc-lbl-total-due', isAr ? `${payload.labels.totalDue} (${payload.currencyName})` : payload.labels.totalDue);
    setSafeTextById('rrc-val-total-due', payload.totalDueFormatted);

    setSafeTextById('rrc-lbl-amount-paid', payload.labels.amountPaid);
    setSafeTextById('rrc-val-amount-paid', payload.paidAmountFormatted);

    const priorRow = document.getElementById('rrc-row-prior-paid');
    if (priorRow && priorRow.classList) {
      if (model.priorPaidAmount > 0 && model.statusKey !== 'pending') {
        priorRow.classList.remove('hidden');
        setSafeTextById('rrc-lbl-prior-paid', isAr ? 'دفعات سابقة لنفس الشهر' : 'Prior Payments (Same Billing Month)');
        setSafeTextById('rrc-val-prior-paid', payload.priorPaidAmountFormatted);
      } else {
        priorRow.classList.add('hidden');
      }
    }

    const remRow = document.getElementById('rrc-row-remaining');
    if (remRow && remRow.classList) {
      if (model.statusKey === 'partial' || model.statusKey === 'pending') {
        remRow.classList.remove('hidden');
        setSafeTextById('rrc-lbl-remaining', payload.labels.remaining);
        setSafeTextById('rrc-val-remaining', payload.remainingBalanceFormatted);
      } else {
        remRow.classList.add('hidden');
      }
    }

    renderReceiptContractFieldsBlock(card, payload.contractFields, isAr);

    const notesWrap = document.getElementById('rrc-notes-wrap');
    if (notesWrap && notesWrap.classList) {
      if (payload.notes) {
        notesWrap.classList.remove('hidden');
        setElementDir(notesWrap, dir);
        setSafeTextById('rrc-lbl-notes', payload.labels.notes);
        setElementDir(setSafeTextById('rrc-val-notes', payload.notes), dir);
      } else {
        notesWrap.classList.add('hidden');
      }
    }

    setSafeTextById('rrc-footer-note', payload.footerNote);
    setSafeTextById('rrc-footer-serial', model.receiptSerial);

    const waBtn = document.getElementById('rental-receipt-whatsapp-btn');
    const waNotice = document.getElementById('rental-receipt-wa-notice');
    const waMessage = payload.text;

    if (model.hasValidPhone) {
      const waUrl = buildWhatsAppReceiptUrl(model.tenantPhoneDigits, waMessage);
      if (waBtn) {
        if (typeof waBtn.setAttribute === 'function') {
          waBtn.setAttribute('href', waUrl);
          waBtn.setAttribute('aria-disabled', 'false');
        } else {
          waBtn.href = waUrl;
        }
        if (waBtn.classList && typeof waBtn.classList.remove === 'function') {
          waBtn.classList.remove('opacity-60');
        }
      }
      if (waNotice && waNotice.classList) waNotice.classList.add('hidden');
    } else {
      if (waBtn) {
        if (typeof waBtn.setAttribute === 'function') {
          waBtn.setAttribute('href', '#');
          waBtn.setAttribute('aria-disabled', 'true');
        } else {
          waBtn.href = '#';
        }
        if (waBtn.classList && typeof waBtn.classList.add === 'function') {
          waBtn.classList.add('opacity-60');
        }
      }
      if (waNotice && waNotice.classList) waNotice.classList.remove('hidden');
      setSafeTextById('rental-receipt-wa-notice-text', isAr
        ? 'لا يوجد رقم واتساب صالح مرتبط بهذا المستأجر. يمكنك نسخ نص الإيصال ومشاركته يدوياً.'
        : 'No valid tenant WhatsApp phone number is linked to this lease. You can copy the receipt text instead.');
    }
  }

  window.openRentalReceiptPreviewModal = function (source, initialLang) {
    if (!source || typeof source !== 'object') return null;
    const model = (source.receiptSerial && source.statusKey && source.totalDue !== undefined)
      ? source
      : buildRentalReceiptModel(source);
    _activeRentalReceiptModel = model;
    _activeRentalReceiptLang = normalizeReceiptLang(initialLang);

    renderRentalReceiptModal();

    const backdrop = typeof document !== 'undefined' && typeof document.getElementById === 'function'
      ? document.getElementById('rental-receipt-modal-backdrop')
      : null;
    if (backdrop) {
      if (backdrop.classList && typeof backdrop.classList.remove === 'function') {
        backdrop.classList.remove('hidden');
      }
      if (backdrop.style) {
        backdrop.style.display = 'flex';
      }
    }
    return model;
  };

  window.setRentalReceiptLanguage = function (lang) {
    _activeRentalReceiptLang = normalizeReceiptLang(lang);
    renderRentalReceiptModal();
    return _activeRentalReceiptLang;
  };

  window.closeRentalReceiptModal = function () {
    const backdrop = typeof document !== 'undefined' && typeof document.getElementById === 'function'
      ? document.getElementById('rental-receipt-modal-backdrop')
      : null;
    if (backdrop) {
      if (backdrop.classList && typeof backdrop.classList.add === 'function') {
        backdrop.classList.add('hidden');
      }
      if (backdrop.style) {
        backdrop.style.display = 'none';
      }
    }
    if (typeof document !== 'undefined' && document.body && document.body.dataset && document.body.dataset.printTarget === 'rental-receipt') {
      delete document.body.dataset.printTarget;
    }
  };

  window.copyRentalReceiptWhatsAppText = function () {
    if (!_activeRentalReceiptModel) return '';
    const msg = buildReceiptWhatsAppMessage(_activeRentalReceiptModel, _activeRentalReceiptLang);
    const isAr = _activeRentalReceiptLang === 'ar';
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        void navigator.clipboard.writeText(msg).then(function () {
          if (typeof window.triggerToast === 'function') {
            window.triggerToast(isAr ? 'تم نسخ نص الإيصال إلى الحافظة.' : 'Receipt message copied to clipboard.', 'success');
          }
        }).catch(function () {});
      }
    } catch (_) {}
    return msg;
  };

  window.handleRentalReceiptWhatsAppClick = function (event) {
    if (!_activeRentalReceiptModel || !_activeRentalReceiptModel.hasValidPhone) {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      const waNotice = document.getElementById('rental-receipt-wa-notice');
      if (waNotice && waNotice.classList) waNotice.classList.remove('hidden');
      const isAr = _activeRentalReceiptLang === 'ar';
      if (typeof window.triggerToast === 'function') {
        window.triggerToast(
          isAr ? 'رقم واتساب المستأجر غير متوفر أو غير صالح — استخدم نسخ الرسالة.' : 'Tenant WhatsApp number is missing or invalid — use Copy Message Text.',
          'info'
        );
      }
      return false;
    }
    return true;
  };

  function waitForReceiptCaptureFrames() {
    const waitFonts = (typeof document !== 'undefined' && document.fonts && document.fonts.ready)
      ? Promise.resolve(document.fonts.ready).catch(function () {})
      : Promise.resolve();
    return waitFonts.then(function () {
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        return new Promise(function (resolve) {
          window.requestAnimationFrame(function () {
            window.requestAnimationFrame(resolve);
          });
        });
      }
      return new Promise(function (resolve) { setTimeout(resolve, 32); });
    });
  }

  function validateReceiptCaptureElement(el, label) {
    if (!el) {
      console.error('[Receipt PDF Capture] Aborted: missing element #' + label);
      return { ok: false, reason: 'missing' };
    }
    if (el.isConnected === false) {
      console.error('[Receipt PDF Capture] Aborted: detached element #' + label);
      return { ok: false, reason: 'detached' };
    }
    const style = (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function')
      ? window.getComputedStyle(el)
      : null;
    const rect = (typeof el.getBoundingClientRect === 'function')
      ? el.getBoundingClientRect()
      : { width: el.offsetWidth || 0, height: el.offsetHeight || 0 };
    const isHidden = (el.classList && typeof el.classList.contains === 'function' && el.classList.contains('hidden')) ||
      (style && (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0));
    const hasZeroSize = !rect || rect.width <= 0 || rect.height <= 0;
    if (isHidden || hasZeroSize) {
      console.error('[Receipt PDF Capture] Aborted: #' + label + ' is ' + (isHidden ? 'hidden' : '0x0'), {
        width: rect ? rect.width : 0,
        height: rect ? rect.height : 0,
        display: style ? style.display : undefined,
        visibility: style ? style.visibility : undefined,
        opacity: style ? style.opacity : undefined
      });
      return { ok: false, reason: isHidden ? 'hidden' : 'zero-size' };
    }
    return { ok: true, width: rect.width, height: rect.height };
  }

  function sanitizeReceiptImagesForCapture(rootEl) {
    const restoreEntries = [];
    const restore = function () {
      restoreEntries.forEach(function (entry) {
        if (entry.el && entry.el.style) {
          entry.el.style.visibility = entry.visibility;
        }
      });
    };
    if (!rootEl || typeof rootEl.querySelectorAll !== 'function') {
      return Promise.resolve(restore);
    }
    const imgs = Array.prototype.slice.call(rootEl.querySelectorAll('img'));
    if (!imgs.length) return Promise.resolve(restore);

    const tasks = imgs.map(function (img) {
      const waitLoad = (!img.complete)
        ? new Promise(function (resolve) {
            let done = false;
            const finish = function () {
              if (done) return;
              done = true;
              img.removeEventListener('load', finish);
              img.removeEventListener('error', finish);
              resolve();
            };
            img.addEventListener('load', finish);
            img.addEventListener('error', finish);
            setTimeout(finish, 2000);
          })
        : Promise.resolve();

      return waitLoad.then(function () {
        if (!img.complete || img.naturalWidth === 0) {
          console.warn('[Receipt PDF Capture] Hiding unloaded image during capture:', img.getAttribute('src') || '(no src)');
          restoreEntries.push({ el: img, visibility: img.style ? img.style.visibility : '' });
          if (img.style) img.style.visibility = 'hidden';
          return;
        }
        try {
          if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
            const probe = document.createElement('canvas');
            probe.width = 1;
            probe.height = 1;
            const ctx = probe.getContext && probe.getContext('2d');
            if (ctx) {
              ctx.drawImage(img, 0, 0, 1, 1);
              probe.toDataURL('image/png');
            }
          }
        } catch (err) {
          console.warn('[Receipt PDF Capture] Tainted cross-origin image skipped safely:', img.getAttribute('src') || '(no src)', err && err.name);
          restoreEntries.push({ el: img, visibility: img.style ? img.style.visibility : '' });
          if (img.style) img.style.visibility = 'hidden';
        }
      });
    });

    return Promise.all(tasks).then(function () { return restore; });
  }

  const RECEIPT_CAPTURE_CARD_IDS = ['printable-rental-receipt-card', 'printable-receipt-sheet'];
  const RECEIPT_COVERAGE_ROW_IDS = ['rrc-row-coverage', 'receipt-row-coverage'];

  function findRentalReceiptCaptureTarget(doc) {
    if (!doc || typeof doc.getElementById !== 'function') return null;
    for (let i = 0; i < RECEIPT_CAPTURE_CARD_IDS.length; i++) {
      const id = RECEIPT_CAPTURE_CARD_IDS[i];
      const el = doc.getElementById(id);
      if (el) {
        return {
          el: el,
          id: id,
          printTarget: id === 'printable-receipt-sheet' ? 'receipt' : 'rental-receipt'
        };
      }
    }
    return null;
  }

  function findRentalCoverageRow(doc, rootEl) {
    for (let i = 0; i < RECEIPT_COVERAGE_ROW_IDS.length; i++) {
      const id = RECEIPT_COVERAGE_ROW_IDS[i];
      const inRoot = rootEl && typeof rootEl.querySelector === 'function' ? rootEl.querySelector('#' + id) : null;
      const el = inRoot || (doc && typeof doc.getElementById === 'function' ? doc.getElementById(id) : null);
      if (el) return { el: el, id: id };
    }
    return null;
  }

  function waitForRentalReceiptTarget(doc, timeoutMs) {
    const limit = Number(timeoutMs) > 0 ? Number(timeoutMs) : 1200;
    const start = (typeof performance !== 'undefined' && typeof performance.now === 'function')
      ? performance.now()
      : Date.now();
    const nowFn = function () {
      return (typeof performance !== 'undefined' && typeof performance.now === 'function')
        ? performance.now()
        : Date.now();
    };
    return new Promise(function (resolve) {
      const tick = function () {
        const target = findRentalReceiptCaptureTarget(doc);
        if (target && target.el && target.el.isConnected !== false) {
          resolve(target);
          return;
        }
        if (nowFn() - start >= limit) {
          resolve(target);
          return;
        }
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          window.requestAnimationFrame(tick);
        } else {
          setTimeout(tick, 16);
        }
      };
      tick();
    });
  }

  window.triggerRentalReceiptPrint = async function (mode) {
    const isAr = _activeRentalReceiptLang === 'ar';
    if (!_activeRentalReceiptModel) {
      console.error('[Receipt PDF Capture] Aborted: no active rental receipt model.');
      if (typeof window.triggerToast === 'function') {
        window.triggerToast(
          isAr ? 'لا يوجد إيصال نشط لتصديره كملف PDF.' : 'No active receipt loaded to export.',
          'error'
        );
      }
      return false;
    }

    const doc = typeof document !== 'undefined' ? document : null;
    const body = doc ? doc.body : null;
    const backdrop = doc && typeof doc.getElementById === 'function'
      ? doc.getElementById('rental-receipt-modal-backdrop')
      : null;

    const prevBackdropHidden = Boolean(backdrop && backdrop.classList && backdrop.classList.contains('hidden'));
    const prevBackdropStyle = backdrop && backdrop.style ? {
      display: backdrop.style.display,
      visibility: backdrop.style.visibility,
      opacity: backdrop.style.opacity
    } : null;

    // Ensure the receipt preview modal is opened/visible before polling for capture node.
    renderRentalReceiptModal();
    if (backdrop) {
      if (backdrop.classList && typeof backdrop.classList.remove === 'function') backdrop.classList.remove('hidden');
      if (backdrop.style) {
        backdrop.style.display = 'flex';
        backdrop.style.visibility = 'visible';
        backdrop.style.opacity = '1';
      }
    }

    const target = await waitForRentalReceiptTarget(doc, 1200);
    const card = target ? target.el : null;
    const cardId = target ? target.id : 'printable-rental-receipt-card';
    const printTargetName = target ? target.printTarget : 'rental-receipt';

    const restoreBackdrop = function () {
      if (backdrop && prevBackdropStyle) {
        if (prevBackdropHidden && backdrop.classList && typeof backdrop.classList.add === 'function') {
          backdrop.classList.add('hidden');
        }
        if (backdrop.style) {
          backdrop.style.display = prevBackdropStyle.display;
          backdrop.style.visibility = prevBackdropStyle.visibility;
          backdrop.style.opacity = prevBackdropStyle.opacity;
        }
      }
    };

    if (!card) {
      restoreBackdrop();
      console.error('[Receipt PDF Capture] Aborted: #printable-rental-receipt-card / #printable-receipt-sheet not found in DOM.');
      if (typeof window.triggerToast === 'function') {
        window.triggerToast(
          isAr ? 'تعذر تصدير PDF: عنصر الإيصال غير موجود.' : 'Unable to export PDF: receipt element is missing.',
          'error'
        );
      }
      return false;
    }

    const dir = isAr ? 'rtl' : 'ltr';
    const langCode = isAr ? 'ar' : 'en';
    const prevCardDir = typeof card.getAttribute === 'function' ? card.getAttribute('dir') : null;
    const prevCardLang = typeof card.getAttribute === 'function' ? card.getAttribute('lang') : null;
    const prevCardStyle = card.style ? {
      backgroundColor: card.style.backgroundColor,
      color: card.style.color,
      visibility: card.style.visibility,
      opacity: card.style.opacity,
      display: card.style.display
    } : null;
    const covMatch = findRentalCoverageRow(doc, card);
    const covRow = covMatch ? covMatch.el : null;
    const covRowId = covMatch ? covMatch.id : 'rrc-row-coverage';
    const prevCovDir = covRow && typeof covRow.getAttribute === 'function' ? covRow.getAttribute('dir') : null;
    const prevCovLang = covRow && typeof covRow.getAttribute === 'function' ? covRow.getAttribute('lang') : null;
    const prevCovStyle = covRow && covRow.style ? {
      display: covRow.style.display,
      visibility: covRow.style.visibility,
      backgroundColor: covRow.style.backgroundColor,
      color: covRow.style.color
    } : null;

    if (typeof card.setAttribute === 'function') {
      card.setAttribute('dir', dir);
      card.setAttribute('lang', langCode);
    }
    if (card.style) {
      card.style.display = 'block';
      card.style.backgroundColor = '#ffffff';
      card.style.color = '#0f172a';
      card.style.visibility = 'visible';
      card.style.opacity = '1';
    }

    if (covRow) {
      if (covRow.classList && typeof covRow.classList.remove === 'function') covRow.classList.remove('hidden');
      if (typeof covRow.setAttribute === 'function') {
        covRow.setAttribute('dir', dir);
        covRow.setAttribute('lang', langCode);
      }
      if (covRow.style) {
        covRow.style.display = 'table-row';
        covRow.style.visibility = 'visible';
        covRow.style.backgroundColor = '#f8fafc';
        covRow.style.color = '#0f172a';
      }
    }

    if (body && body.dataset) {
      body.dataset.printTarget = printTargetName;
      body.dataset.printLang = langCode;
    }

    let cleaned = false;
    let restoreImages = function () {};
    let fallbackTimer = null;
    const cleanup = function () {
      if (cleaned) return;
      cleaned = true;
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      try { restoreImages(); } catch (_) {}
      if (body && body.dataset && body.dataset.printTarget === printTargetName) {
        delete body.dataset.printTarget;
        delete body.dataset.printLang;
      }
      if (card.style && prevCardStyle) {
        card.style.backgroundColor = prevCardStyle.backgroundColor;
        card.style.color = prevCardStyle.color;
        card.style.visibility = prevCardStyle.visibility;
        card.style.opacity = prevCardStyle.opacity;
        card.style.display = prevCardStyle.display;
      }
      if (typeof card.setAttribute === 'function' && typeof card.removeAttribute === 'function') {
        if (prevCardDir !== null) card.setAttribute('dir', prevCardDir);
        else card.removeAttribute('dir');
        if (prevCardLang !== null) card.setAttribute('lang', prevCardLang);
        else card.removeAttribute('lang');
      }
      if (covRow && covRow.style && prevCovStyle) {
        covRow.style.display = prevCovStyle.display;
        covRow.style.visibility = prevCovStyle.visibility;
        covRow.style.backgroundColor = prevCovStyle.backgroundColor;
        covRow.style.color = prevCovStyle.color;
      }
      if (covRow && typeof covRow.setAttribute === 'function' && typeof covRow.removeAttribute === 'function') {
        if (prevCovDir !== null) covRow.setAttribute('dir', prevCovDir);
        else covRow.removeAttribute('dir');
        if (prevCovLang !== null) covRow.setAttribute('lang', prevCovLang);
        else covRow.removeAttribute('lang');
      }
      restoreBackdrop();
    };

    try {
      restoreImages = await sanitizeReceiptImagesForCapture(card);
      await waitForReceiptCaptureFrames();

      const cardCheck = validateReceiptCaptureElement(card, cardId);
      if (!cardCheck.ok) {
        cleanup();
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(
            isAr
              ? 'تعذر تصدير PDF: عنصر الإيصال مخفي أو بدون أبعاد صالحة.'
              : 'Unable to export PDF: receipt capture element is hidden or 0x0.',
            'error'
          );
        }
        return false;
      }

      if (covRow) {
        const covCheck = validateReceiptCaptureElement(covRow, covRowId);
        if (!covCheck.ok) {
          cleanup();
          if (typeof window.triggerToast === 'function') {
            window.triggerToast(
              isAr
                ? 'تعذر تصدير PDF: صف فترة التغطية غير ظاهر أو بدون أبعاد صالحة.'
                : 'Unable to export PDF: receipt coverage-period row is hidden or 0x0.',
              'error'
            );
          }
          return false;
        }
      }

      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        const onAfterPrint = function () {
          cleanup();
          window.removeEventListener('afterprint', onAfterPrint);
        };
        window.addEventListener('afterprint', onAfterPrint);
      }

      if (mode === 'pdf' && typeof window.triggerToast === 'function') {
        window.triggerToast(
          isAr ? 'اختر "حفظ كـ PDF" من نافذة الطباعة لحفظ الإيصال.' : 'Select "Save as PDF" as the destination in the print dialog.',
          'info'
        );
      }

      fallbackTimer = setTimeout(cleanup, 30000);
      if (typeof window !== 'undefined' && typeof window.print === 'function') {
        window.print();
      }
      return true;
    } catch (err) {
      console.error('[Receipt PDF Capture] Unexpected capture error:', err);
      cleanup();
      if (typeof window.triggerToast === 'function') {
        window.triggerToast(
          isAr ? 'فشل تصدير الإيصال كملف PDF.' : 'Failed to export receipt PDF.',
          'error'
        );
      }
      return false;
    }
  };

  window.onRentalPayMethodChange = function () {
    _rentalPayMethodUserTouched = true;
    const sel = document.getElementById('rental-pay-method');
    const customWrap = document.getElementById('rental-pay-method-custom-wrap');
    if (!sel) return;
    const nextMethod = String(sel.value || '');
    const isCustom = nextMethod === 'Custom';
    if (customWrap && customWrap.classList) customWrap.classList.toggle('hidden', !isCustom);
    const didMethodChange = nextMethod !== _rentalPayLastMethod;
    _rentalPayLastMethod = nextMethod;
    if (didMethodChange) {
      populateRentalPayAccountSelect('', {
        methodOverride: nextMethod,
        allowAutoSwitch: true,
        methodChanged: true
      });
    }
  };

  window.onRentalPayAccountChange = function () {
    _rentalPayAccountUserTouched = true;
  };

  function collectMonthlyRentalIncomeRows() {
    const rows = [];
    const seenIds = new Set();
    let migratedSerials = false;
    const canPersistSerials = !rentalIsDemo() && !rentalIsViewerReadOnly();
    const txList = (typeof window !== 'undefined' && Array.isArray(window.transactions)) ? window.transactions : [];

    // 1. Registered payments stored in rentalContracts[].paymentHistory
    if (Array.isArray(rentalContracts)) {
      rentalContracts.forEach(c => {
        if (!c || typeof c !== 'object' || !Array.isArray(c.paymentHistory)) return;
        c.paymentHistory.forEach(h => {
          if (!h || typeof h !== 'object') return;
          const hType = String(h.type || 'income').toLowerCase();
          const isDeposit = h.paymentKind === 'security_deposit' || h.subcategory === 'Security Deposit';
          if (hType !== 'income' || isDeposit) return;

          if (!h.receiptSerial) {
            const generated = canPersistSerials
              ? generateUniqueReceiptSerial(h.date, h.id)
              : generateDeterministicReadOnlySerial(h.date, h.id);
            h.receiptSerial = generated;
            if (canPersistSerials) migratedSerials = true;
          }

          const linkedTxn = h.id ? txList.find(t => t && t.id === h.id) : null;
          if (linkedTxn && !linkedTxn.receiptSerial) {
            linkedTxn.receiptSerial = h.receiptSerial;
          }
          if (h.id) seenIds.add(h.id);
          rows.push(buildRentalReceiptModel({ contract: c, payment: h, transaction: linkedTxn }));
        });
      });
    }

    if (migratedSerials) {
      saveRentalDatabase();
    }

    // 2. Standalone registered monthly rental income transactions (not yet in contract.paymentHistory)
    let migratedTxSerials = false;
    txList.forEach(t => {
      if (!t || typeof t !== 'object') return;
      if (t.isRentalTax || seenIds.has(t.id)) return;
      const tType = String(t.type || '').toLowerCase();
      const isRentCat = t.category === 'Rental Income' || t.subcategory === 'Monthly Rent' || t.subcategory === 'Contract Renewal';
      const isDeposit = t.subcategory === 'Security Deposit';
      if (tType !== 'income' || !isRentCat || isDeposit) return;

      if (!t.receiptSerial) {
        t.receiptSerial = canPersistSerials
          ? generateUniqueReceiptSerial(t.date, t.id)
          : generateDeterministicReadOnlySerial(t.date, t.id);
        if (canPersistSerials) migratedTxSerials = true;
      }
      const matchedContract = t.contractId && Array.isArray(rentalContracts)
        ? rentalContracts.find(c => c && c.id === t.contractId)
        : null;
      seenIds.add(t.id);
      rows.push(buildRentalReceiptModel({ contract: matchedContract, payment: t, transaction: t }));
    });
    if (migratedTxSerials && canPersistSerials && typeof window.saveTransactionsDatabase === 'function') {
      window.saveTransactionsDatabase();
    }

    // 3. Active landlord leases with zero payments recorded for the current month -> Pending row
    const currentMonth = fpLocalDateKey().slice(0, 7);
    if (Array.isArray(rentalContracts)) {
      rentalContracts.forEach(c => {
        if (!c || typeof c !== 'object') return;
        if (rentalEffectiveStatus(c) === 'Terminated') return;
        if (rentalNormalizeContractRole(c.contractRole) === 'tenant') return;
        if (clampMoney2(c.rentAmount) <= 0) return;

        const hasPaymentThisMonth = Array.isArray(c.paymentHistory) && c.paymentHistory.some(h => {
          if (!h || typeof h !== 'object') return false;
          const isDeposit = h.paymentKind === 'security_deposit' || h.subcategory === 'Security Deposit';
          if (String(h.type || 'income').toLowerCase() !== 'income' || isDeposit) return false;
          const period = String(h.billingPeriod || String(h.date || '').slice(0, 7));
          return period === currentMonth;
        });

        if (!hasPaymentThisMonth) {
          const pendingDate = (c.nextPaymentDate && String(c.nextPaymentDate).startsWith(currentMonth))
            ? c.nextPaymentDate
            : `${currentMonth}-01`;
          const pendingSeedId = `pending_${c.id}_${currentMonth}`;
          rows.push(buildRentalReceiptModel({
            contract: c,
            isPendingPlaceholder: true,
            payment: {
              id: pendingSeedId,
              receiptSerial: generateDeterministicReadOnlySerial(pendingDate, pendingSeedId),
              date: pendingDate,
              billingPeriod: currentMonth,
              amount: 0,
              baseMonthlyRent: c.rentAmount,
              taxRate: c.taxRate,
              taxPaidBy: c.taxPaidBy,
              paymentMethod: 'Pending'
            }
          }));
        }
      });
    }

    rows.sort((a, b) => {
      if (a.isPendingPlaceholder !== b.isPendingPlaceholder) {
        return a.isPendingPlaceholder ? 1 : -1;
      }
      return String(b.paymentDate || '').localeCompare(String(a.paymentDate || ''));
    });

    return rows;
  }

  function renderRentalIncomeHistory() {
    const tbody = typeof document !== 'undefined' && typeof document.getElementById === 'function'
      ? document.getElementById('rental-income-history-table-body')
      : null;
    const allRows = collectMonthlyRentalIncomeRows();
    _rentalIncomeRowsCache = allRows;
    if (!tbody) return;

    const search = (document.getElementById('rental-income-history-search')?.value || '').trim().toLowerCase();
    const statusFilter = (document.getElementById('rental-income-history-status-filter')?.value || 'all').toLowerCase();

    const filtered = allRows.filter(r => {
      if (statusFilter !== 'all' && r.statusKey !== statusFilter) return false;
      if (search) {
        const hay = [r.receiptSerial, r.tenantName, r.propertyName, r.paymentMethod, r.billingPeriod].join(' ').toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-xs font-semibold text-slate-500 dark:text-slate-400">${allRows.length ? 'No rental income receipts match your current filter.' : 'No monthly rental income entries recorded yet. Click "💳 Pay" on a unit or lease above to register monthly rent and generate a receipt.'}</td></tr>`;
      return;
    }

    const uiLang = getRentalLang();
    tbody.innerHTML = filtered.map(r => {
      const badge = getReceiptStatusBadgeMeta(r.statusKey, uiLang);
      const safeId = rentalEscape(r.id);
      const methodLabel = (r.statusKey === 'pending' && r.paymentMethod === 'Pending')
        ? (uiLang === 'ar' ? 'قيد السداد' : 'Awaiting Payment')
        : formatRentalPaymentMethodLabel(r.paymentMethod, uiLang);
      const remainingHtml = (r.statusKey === 'partial' || r.statusKey === 'pending')
        ? `<div class="text-[10px] font-bold text-amber-700 dark:text-amber-300 mt-0.5">Rem: ${rentalEscape(formatReceiptCurrency(r.remainingBalance, 'en'))}</div>`
        : '';
      return `<tr>
        <td class="py-3 px-2 align-top">
          <div class="font-mono text-[11px] font-black text-slate-900 dark:text-white">${rentalEscape(r.receiptSerial)}</div>
          <div class="text-[10px] text-slate-400 mt-0.5">${rentalEscape(formatReceiptDate(r.paymentDate, 'en'))}</div>
        </td>
        <td class="py-3 px-2 align-top">
          <div class="font-bold text-slate-800 dark:text-slate-100">${rentalEscape(r.tenantName)}</div>
          <div class="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">${rentalEscape(r.propertyName)} · ${rentalEscape(localizeRentalType(r.rawRentalType, 'en', r.rawPropertyName))}</div>
        </td>
        <td class="py-3 px-2 align-top">
          <div class="font-semibold text-slate-800 dark:text-slate-200">${rentalEscape(methodLabel)}</div>
          <div class="text-[10px] text-slate-400 mt-0.5">${rentalEscape(formatReceiptCoverageRange(r.coverageStart || r.billingPeriod, r.coverageEnd || '', uiLang))} · ${rentalEscape(formatReceiptRentalTermMode(r.rentalTerm || 'Monthly', r.coverageMode || 'advance', uiLang))}</div>
        </td>
        <td class="py-3 px-2 align-top">
          <div data-privacy-field="money" class="font-black text-emerald-700 dark:text-emerald-400">${rentalEscape(formatReceiptCurrency(r.paidAmount, 'en'))}</div>
          <div data-privacy-field="money" class="text-[10px] text-slate-400">Due: ${rentalEscape(formatReceiptCurrency(r.totalDue, 'en'))}</div>
          ${remainingHtml}
        </td>
        <td class="py-3 px-2 align-top">
          <span class="${rentalEscape(badge.className)}">${rentalEscape(badge.label)}</span>
        </td>
        <td class="py-3 px-2 align-top text-center">
          <button type="button" data-rrc-action="open" data-rrc-id="${safeId}" class="text-[10px] text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 px-2.5 py-1 rounded-lg font-bold hover:bg-emerald-100 dark:hover:bg-emerald-900/60 transition cursor-pointer whitespace-nowrap">🧾 Receipt</button>
        </td>
      </tr>`;
    }).join('');
    window.ForecasterPrivacy?.applyMasking?.(tbody);
  }
  window.renderRentalIncomeHistory = renderRentalIncomeHistory;

  window.openLatestContractReceipt = function (contractId) {
    const c = Array.isArray(rentalContracts) ? rentalContracts.find(x => x && x.id === contractId) : null;
    if (!c) return null;
    const allRows = collectMonthlyRentalIncomeRows();
    const matched = allRows.find(r => r.contractId === contractId && !r.isPendingPlaceholder)
      || allRows.find(r => r.contractId === contractId);
    if (matched) {
      return window.openRentalReceiptPreviewModal(matched);
    }
    const today = fpLocalDateKey();
    return window.openRentalReceiptPreviewModal(buildRentalReceiptModel({
      contract: c,
      isPendingPlaceholder: true,
      payment: {
        id: `pending_${c.id}_${today.slice(0, 7)}`,
        receiptSerial: generateDeterministicReadOnlySerial(today, c.id),
        date: c.nextPaymentDate || today,
        billingPeriod: String(c.nextPaymentDate || today).slice(0, 7),
        amount: 0,
        baseMonthlyRent: c.rentAmount,
        taxRate: c.taxRate,
        taxPaidBy: c.taxPaidBy,
        paymentMethod: 'Pending'
      }
    }));
  };

  window.RentalReceiptEngine = {
    normalizeReceiptLang,
    clampMoney2,
    normalizeRentalPaymentMethod,
    localizeRentalType,
    localizeReceiptRole,
    localizeReceiptPaymentType,
    resolveReceiptAccountName,
    getReceiptCurrencyName,
    normalizeWhatsAppPhone,
    buildWhatsAppReceiptUrl,
    computeReceiptFinancialStatus,
    getReceiptStatusBadgeMeta,
    generateUniqueReceiptSerial,
    buildLocalizedReceiptPayload,
    buildReceiptPayloads,
    buildRentalReceiptModel,
    buildReceiptWhatsAppMessage,
    collectMonthlyRentalIncomeRows,
    toArabicIndicDigits,
    deriveDefaultCoveragePeriod,
    inferReceiptCoverageMode,
    formatReceiptCoverageRange,
    formatReceiptRentalTermMode,
    buildReceiptCoverageSummary
  };

  let _rentalPaySubmitting = false;
  let _activeRentalSubTab = 'register';
  const RENTAL_CONTRACT_DRAFT_KEY = 'pro_rental_contract_form_draft_v1';
  const RENTAL_CONTRACT_DRAFT_FIELD_IDS = [
    'rental-tenant-name',
    'rental-tenant-phone',
    'rental-tenant-email',
    'rental-property',
    'rental-start-date',
    'rental-end-date',
    'rental-rent',
    'rental-deposit',
    'rental-tax-rate',
    'rental-tax-paid-by',
    'rental-frequency',
    'rental-next-payment',
    'rental-status',
    'rental-alert-days',
    'rental-contract-role',
    'rental-document-link',
    'rental-notes'
  ];
  let _rentalDraftTimer = null;

  function getRentalLang() {
    if (typeof window !== 'undefined' && window.ForecasterI18n && typeof window.ForecasterI18n.getLang === 'function') {
      return window.ForecasterI18n.getLang() === 'ar' ? 'ar' : 'en';
    }
    return (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang === 'ar') ? 'ar' : 'en';
  }

  function getRentalDraftStorage() {
    try {
      return rentalIsDemo() ? window.sessionStorage : window.localStorage;
    } catch (_) {
      return null;
    }
  }

  function updateRentalDraftBanner(visible) {
    const banner = document.getElementById('rental-contract-draft-banner');
    if (!banner) return;
    banner.classList.toggle('hidden', !visible);
    const labelEl = document.getElementById('rental-contract-draft-label');
    const clearBtn = document.getElementById('rental-contract-draft-clear-btn');
    const isAr = getRentalLang() === 'ar';
    if (labelEl) {
      labelEl.textContent = isAr
        ? 'تم حفظ مسودة العقد تلقائياً — يمكنك المتابعة في أي وقت.'
        : 'Draft auto-saved — you can pause and return anytime.';
    }
    if (clearBtn) {
      clearBtn.textContent = isAr ? 'مسح المسودة' : 'Discard Draft';
    }
  }

  function clearRentalContractDraft() {
    if (_rentalDraftTimer) {
      clearTimeout(_rentalDraftTimer);
      _rentalDraftTimer = null;
    }
    try {
      getRentalDraftStorage()?.removeItem(RENTAL_CONTRACT_DRAFT_KEY);
    } catch (_) {}
    updateRentalDraftBanner(false);
  }

  function saveRentalContractDraftNow() {
    const form = document.getElementById('rental-contract-form');
    if (!form) return;
    const editId = document.getElementById('rental-edit-id')?.value || '';
    if (editId) return; // Never overwrite new-contract draft while editing an existing saved contract

    const payload = {};
    let hasMeaningfulValue = false;
    const modTaxCfg = getRentalModuleTaxSettings();

    RENTAL_CONTRACT_DRAFT_FIELD_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const val = String(el.value ?? '');
      payload[id] = val;
      if (
        val.trim() !== '' &&
        !(id === 'rental-frequency' && val === 'Monthly') &&
        !(id === 'rental-status' && val === 'Active') &&
        !(id === 'rental-alert-days' && val === '60') &&
        !(id === 'rental-tax-rate' && val === String(modTaxCfg.taxRate ?? 0)) &&
        !(id === 'rental-tax-paid-by' && val === String(modTaxCfg.taxPaidBy || 'landlord'))
      ) {
        hasMeaningfulValue = true;
      }
    });

    if (!hasMeaningfulValue) {
      clearRentalContractDraft();
      return;
    }

    try {
      getRentalDraftStorage()?.setItem(RENTAL_CONTRACT_DRAFT_KEY, JSON.stringify({
        savedAt: new Date().toISOString(),
        fields: payload
      }));
      updateRentalDraftBanner(true);
    } catch (_) {}
  }

  function scheduleSaveRentalContractDraft() {
    if (_rentalDraftTimer) clearTimeout(_rentalDraftTimer);
    _rentalDraftTimer = setTimeout(saveRentalContractDraftNow, 220);
  }

  function restoreRentalContractDraft() {
    const form = document.getElementById('rental-contract-form');
    if (!form) return false;
    const editId = document.getElementById('rental-edit-id')?.value || '';
    if (editId) return false;
    let parsed = null;
    try {
      const raw = getRentalDraftStorage()?.getItem(RENTAL_CONTRACT_DRAFT_KEY);
      parsed = raw ? JSON.parse(raw) : null;
    } catch (_) {
      parsed = null;
    }
    const fields = parsed && parsed.fields && typeof parsed.fields === 'object' ? parsed.fields : null;
    if (!fields) {
      updateRentalDraftBanner(false);
      return false;
    }
    let applied = false;
    RENTAL_CONTRACT_DRAFT_FIELD_IDS.forEach((id) => {
      if (!Object.prototype.hasOwnProperty.call(fields, id)) return;
      const el = document.getElementById(id);
      if (!el) return;
      const nextVal = String(fields[id] ?? '');
      if (el.tagName === 'SELECT' && nextVal && !Array.from(el.options).some(o => o.value === nextVal)) {
        return;
      }
      el.value = nextVal;
      if (nextVal.trim() !== '') applied = true;
    });
    if (applied) {
      if (typeof window.updateRentalDurationPreview === 'function') {
        window.updateRentalDurationPreview();
      }
      updateRentalDraftBanner(true);
    }
    return applied;
  }

  function bindRentalContractDraftListeners() {
    const form = document.getElementById('rental-contract-form');
    if (!form || form.dataset?.draftBound === '1') return;
    if (form.dataset) form.dataset.draftBound = '1';
    if (typeof form.addEventListener === 'function') {
      form.addEventListener('input', scheduleSaveRentalContractDraft);
      form.addEventListener('change', saveRentalContractDraftNow);
      form.addEventListener('focusout', saveRentalContractDraftNow);
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', saveRentalContractDraftNow);
    }
  }

  window.discardRentalContractDraft = function () {
    clearRentalContractDraft();
    resetRentalForm();
  };


  function rentalIsViewerReadOnly() {
    if (rentalIsDemo()) return false;
    try {
      if (window.ForecasterAuth) {
        if (typeof window.ForecasterAuth.isViewer === 'function' && window.ForecasterAuth.isViewer()) return true;
        if (typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) return true;
        const u = typeof window.ForecasterAuth.getUser === 'function' ? window.ForecasterAuth.getUser() : null;
        if (u && String(u.workspaceRole || '').toLowerCase() === 'viewer') return true;
      }
    } catch (_) {}
    return false;
  }

  function rentalIsContributorOnly() {
    if (rentalIsDemo()) return false;
    try {
      const u = window.ForecasterAuth && typeof window.ForecasterAuth.getUser === 'function'
        ? window.ForecasterAuth.getUser()
        : null;
      const wsRole = String(u && (u.workspaceRole || u.role) || '').toLowerCase();
      if (wsRole === 'contributor' || wsRole === 'member') return true;
    } catch (_) {}
    return false;
  }

  async function submitRentalChangeRequest(opts) {
    const action = (opts && opts.action) || 'update';
    const targetId = opts && opts.targetId ? String(opts.targetId) : null;
    const payload = (opts && opts.payload) || {};
    const reason = (opts && opts.reason) || 'Rental contract change proposal';
    try {
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.submitChangeRequest === 'function') {
        return await window.ForecasterSupabase.submitChangeRequest({
          action,
          target_table: 'rental_contracts',
          target_id: targetId,
          payload,
          reason
        });
      }
      const client = window.ForecasterSupabase && typeof window.ForecasterSupabase.getClient === 'function'
        ? window.ForecasterSupabase.getClient()
        : null;
      if (!client) {
        return { ok: false, error: 'Supabase client is unavailable for submitting change requests.' };
      }
      let orgId = null;
      let userId = null;
      try {
        const u = window.ForecasterAuth && typeof window.ForecasterAuth.getUser === 'function'
          ? window.ForecasterAuth.getUser()
          : null;
        if (u) {
          orgId = u.organizationId || u.organization_id || null;
          userId = u.id || null;
        }
      } catch (_) {}
      if ((!orgId || !userId) && typeof window.ForecasterSupabase.getSession === 'function') {
        const sess = await window.ForecasterSupabase.getSession().catch(() => null);
        if (sess && sess.user && !userId) userId = sess.user.id;
      }
      if (!orgId && typeof window.ForecasterSupabase.fetchUserProfile === 'function') {
        const prof = await window.ForecasterSupabase.fetchUserProfile().catch(() => null);
        if (prof) {
          orgId = prof.organizationId || prof.organization_id || null;
          if (!userId && prof.id) userId = prof.id;
        }
      }
      const { data, error } = await client
        .from('change_requests')
        .insert({
          organization_id: orgId,
          requested_by: userId,
          action,
          target_table: 'rental_contracts',
          target_id: targetId,
          payload,
          reason,
          status: 'pending'
        })
        .select('*')
        .single();
      if (error) return { ok: false, error: error.message || 'Change request failed.' };
      return { ok: true, data };
    } catch (err) {
      return { ok: false, error: (err && err.message) || 'Change request submission failed.' };
    }
  }

  // Same logic as addMonthsClamped in utils/localDate.ts (classic scripts cannot import it).
  function addMonthsClamped(dateStr, months) {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
    if (!match) return '';
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const totalMonths = month - 1 + months;
    const targetYear = year + Math.floor(totalMonths / 12);
    const targetMonth = ((totalMonths % 12) + 12) % 12;
    const daysInTarget = new Date(targetYear, targetMonth + 1, 0).getDate();
    return fpLocalDateKey(new Date(targetYear, targetMonth, Math.min(day, daysInTarget)));
  }

  function advanceDateByFrequency(baseDateStr, frequency) {
    const base = (baseDateStr ? rentalDate(baseDateStr) : null) || rentalToday();
    const freq = String(frequency || 'Monthly').toLowerCase();
    const months = freq === 'quarterly' ? 3 : freq === 'semi-annual' ? 6 : freq === 'annual' ? 12 : 1;
    return addMonthsClamped(rentalDateInput(base), months);
  }

  function upsertRentalTransactionInLedger(entry) {
    if (!Array.isArray(window.transactions)) window.transactions = [];
    const idx = window.transactions.findIndex(function (t) {
      if (!t) return false;
      if (t.id === entry.id) return true;
      if (entry.receiptId && (t.receiptId === entry.receiptId || t.linkedTransactionId === entry.id)) return true;
      return false;
    });
    if (idx >= 0) {
      window.transactions[idx] = Object.assign({}, window.transactions[idx], entry);
    } else {
      window.transactions.push(entry);
    }
    window._lastAddedTxnId = entry.id;
  }

  async function resolveSupabaseBearerToken() {
    try {
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.getSession === 'function') {
        const sess = await window.ForecasterSupabase.getSession().catch(() => null);
        if (sess && sess.access_token) return sess.access_token;
      }
      const tok = localStorage.getItem('forecaster_auth_token');
      if (tok && tok !== '__cookie__') return tok;
    } catch (_) {}
    return '';
  }

  function dispatchRentalWorkspaceRefresh() {
    try {
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('forecaster:rental-workspace-refresh'));
      }
    } catch (_) {}
  }

  window.resetRentalInMemory = function () {
    rentalContracts = [];
    rentalNotificationLog = [];
    rentalNotificationConfig = { emailWebhook: '', smsWebhook: '' };
    dispatchRentalWorkspaceRefresh();
  };

  window.loadSyntheticDemoRentals = function () {
    const startYear = new Date().getFullYear();
    rentalContracts = [
      {
        id: 'rc_demo_101',
        propertyId: 'prop_demo_101',
        unitCode: 'DEMO-U101',
        property: 'Sample Residence — Unit 101',
        tenantName: 'Sample Tenant A',
        phone: '+000-000-0001',
        email: 'tenant-a@demo.invalid',
        startDate: `${startYear}-01-01`,
        endDate: `${startYear + 1}-12-31`,
        rentAmount: 24000,
        deposit: 24000,
        frequency: 'Monthly',
        nextPaymentDate: `${startYear}-12-01`,
        status: 'Active',
        alertDays: 60,
        paymentHistory: [],
        notes: 'Synthetic residential lease sample record.'
      },
      {
        id: 'rc_demo_102',
        propertyId: 'prop_demo_102',
        unitCode: 'DEMO-OFF2',
        property: 'Sample Commercial Suite 202',
        tenantName: 'Sample Tenant B',
        phone: '+000-000-0002',
        email: 'tenant-b@demo.invalid',
        startDate: `${startYear}-03-01`,
        endDate: `${startYear + 2}-02-28`,
        rentAmount: 38500,
        deposit: 38500,
        frequency: 'Monthly',
        nextPaymentDate: `${startYear}-12-01`,
        status: 'Active',
        alertDays: 60,
        paymentHistory: [],
        notes: 'Synthetic commercial lease sample record.'
      }
    ];
    rentalNotificationLog = [];
    rentalNotificationConfig = { emailWebhook: '', smsWebhook: '' };
    dispatchRentalWorkspaceRefresh();
  };

  function safeExtPersist(key, val) {
    if (typeof window !== 'undefined' && typeof window.safePersistLocalKey === 'function') {
      return window.safePersistLocalKey(key, val);
    }
    try {
      localStorage.setItem(key, val);
      return true;
    } catch (_) {
      return false;
    }
  }

  function loadRentalDatabase() {
    if (rentalIsDemo()) {
      if (!Array.isArray(rentalContracts) || rentalContracts.length === 0) {
        window.loadSyntheticDemoRentals();
      }
      return;
    }
    if (!rentalHasSession()) {
      window.resetRentalInMemory();
      return;
    }
    const rawContracts = localStorage.getItem(RENTAL_DB_KEY);
    if (rawContracts !== null) {
      try { rentalContracts = JSON.parse(rawContracts || '[]'); } catch (e) { rentalContracts = []; }
    } else if (!window._forecasterHydratedFromCloud || !Array.isArray(rentalContracts)) {
      rentalContracts = [];
    }
    const rawLogs = localStorage.getItem(RENTAL_LOG_KEY);
    if (rawLogs !== null) {
      try { rentalNotificationLog = JSON.parse(rawLogs || '[]'); } catch (e) { rentalNotificationLog = []; }
    } else if (!window._forecasterHydratedFromCloud || !Array.isArray(rentalNotificationLog)) {
      rentalNotificationLog = [];
    }
    const rawCfg = localStorage.getItem(RENTAL_CONFIG_KEY);
    if (rawCfg !== null) {
      try { rentalNotificationConfig = Object.assign({ emailWebhook: '', smsWebhook: '' }, JSON.parse(rawCfg || '{}')); } catch (e) { rentalNotificationConfig = { emailWebhook: '', smsWebhook: '' }; }
    } else if (!window._forecasterHydratedFromCloud || !rentalNotificationConfig) {
      rentalNotificationConfig = { emailWebhook: '', smsWebhook: '' };
    }
    const email = document.getElementById('rental-email-webhook');
    const sms = document.getElementById('rental-sms-webhook');
    if (email) email.value = rentalNotificationConfig.emailWebhook || '';
    if (sms) sms.value = rentalNotificationConfig.smsWebhook || '';
  }
  window.loadRentalDatabase = loadRentalDatabase;

  window.getRentalInMemoryState = function () {
    return {
      rentalContracts: Array.isArray(rentalContracts) ? rentalContracts.slice() : [],
      rentalNotifications: Array.isArray(rentalNotificationLog) ? rentalNotificationLog.slice() : [],
      rentalNotificationConfig: rentalNotificationConfig ? { ...rentalNotificationConfig } : { emailWebhook: '', smsWebhook: '' }
    };
  };

  window.hydrateRentalMemoryFromCloud = function (vault) {
    if (!vault || typeof vault !== 'object') return;
    if (Array.isArray(vault.rentalContracts)) {
      rentalContracts = scrubSensitiveRentalRecord(vault.rentalContracts);
    }
    if (Array.isArray(vault.rentalNotifications)) {
      rentalNotificationLog = vault.rentalNotifications.slice();
    }
    if (vault.rentalNotificationConfig && typeof vault.rentalNotificationConfig === 'object') {
      rentalNotificationConfig = Object.assign({ emailWebhook: '', smsWebhook: '' }, vault.rentalNotificationConfig);
    }
  };

  function notifyCloudChange() {
    if (rentalIsDemo()) return;
    if (window.ForecasterCloudSync && !window.ForecasterCloudSync._isApplyingRemote && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
  }

  function saveRentalDatabase() {
    if (rentalIsDemo()) return;
    safeExtPersist(RENTAL_DB_KEY, JSON.stringify(scrubSensitiveRentalRecord(rentalContracts)));
    notifyCloudChange();
  }

  function saveRentalLog() {
    if (rentalIsDemo()) return;
    safeExtPersist(RENTAL_LOG_KEY, JSON.stringify(rentalNotificationLog.slice(0, 300)));
  }

  function saveRentalConfig() {
    if (rentalIsDemo()) return;
    safeExtPersist(RENTAL_CONFIG_KEY, JSON.stringify(rentalNotificationConfig));
    notifyCloudChange();
  }

  window.updateRentalDurationPreview = function () {
    const start = rentalDate(document.getElementById('rental-start-date')?.value);
    const end = rentalDate(document.getElementById('rental-end-date')?.value);
    const box = document.getElementById('rental-duration-preview');
    if (!box || !start || !end || end < start) { if (box) box.classList.add('hidden'); return; }
    const days = rentalCalendarDays(start, end) + 1;
    const months = (days / 30.4375).toFixed(1);
    box.textContent = `Lease duration: ${days} day${days === 1 ? '' : 's'} (~${months} months)`;
    box.classList.remove('hidden');
  };

  function getGlobalRentalRenewalWindow() {
    try {
      const cfg = window.ForecasterSettings && typeof window.ForecasterSettings.getAlertThresholds === 'function'
        ? window.ForecasterSettings.getAlertThresholds()
        : null;
      const n = parseInt(cfg && cfg.rentalRenewalDays, 10);
      return n > 0 ? n : 60;
    } catch (_) { return 60; }
  }

  function rentalEffectiveStatus(c) {
    const rawStatus = String((c && c.status) || '').trim();
    const lowerStatus = rawStatus.toLowerCase();
    const days = rentalDaysUntil(c && c.endDate);
    if (lowerStatus === 'terminated' || lowerStatus === 'cancelled' || lowerStatus === 'canceled') return 'Terminated';
    if (days !== null && days < 0) return 'Expired';
    if (c && c.renewalDecision === 'non-renew') return 'Pending Renewal';
    if (days !== null && days <= (parseInt(c && c.alertDays, 10) || getGlobalRentalRenewalWindow())) return 'Pending Renewal';
    if (lowerStatus === 'active' || lowerStatus === 'registered') return 'Active';
    if (lowerStatus === 'pending renewal') return 'Pending Renewal';
    if (lowerStatus === 'expired') return 'Expired';
    if (lowerStatus === 'draft' || lowerStatus === 'pending') return 'Draft';
    return rawStatus || 'Active';
  }

  function rentalPaymentState(c) {
    if (!c.nextPaymentDate) return 'none';
    const days = rentalDaysUntil(c.nextPaymentDate);
    if (days < 0) return 'overdue';
    if (days <= 30) return 'upcoming';
    return 'scheduled';
  }

  function filteredRentalContracts() {
    const status = document.getElementById('rental-filter-status')?.value || 'all';
    const renewal = document.getElementById('rental-filter-renewal')?.value || 'all';
    const payment = document.getElementById('rental-filter-payment')?.value || 'all';
    const search = (document.getElementById('rental-filter-search')?.value || '').trim().toLowerCase();
    return rentalContracts.filter(c => {
      const effective = rentalEffectiveStatus(c);
      const days = rentalDaysUntil(c.endDate);
      const pay = rentalPaymentState(c);
      if (status !== 'all' && effective !== status) return false;
      if (renewal === 'overdue' && !(days !== null && days < 0)) return false;
      if (['30','60','90'].includes(renewal) && !(days !== null && days >= 0 && days <= parseInt(renewal, 10))) return false;
      if (payment !== 'all' && pay !== payment) return false;
      if (search) {
        const hay = [c.tenantName, c.phone, c.email, c.property, c.notes].join(' ').toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });
  }

  window.onRentalPropertySelected = function () {
    const sel = document.getElementById('rental-property');
    if (!sel) return;
    const selectedName = String(sel.value || '').trim();
    const editId = document.getElementById('rental-edit-id')?.value || '';
    if (!selectedName || editId) return;
    const props = typeof window.rpmGetProperties === 'function' ? window.rpmGetProperties() : [];
    const matched = props.find(p => String(p.name || '').trim().toLowerCase() === selectedName.toLowerCase());
    if (!matched) return;
    const rentEl = document.getElementById('rental-rent');
    const depEl = document.getElementById('rental-deposit');
    if (rentEl && (!rentEl.value || parseFloat(rentEl.value) === 0) && Number(matched.monthlyRent || 0) > 0) {
      rentEl.value = String(matched.monthlyRent);
    }
    if (depEl && (!depEl.value || parseFloat(depEl.value) === 0) && Number(matched.defaultDeposit || 0) > 0) {
      depEl.value = String(matched.defaultDeposit);
    }
  };

  window.prefillContractFromUnit = function (unitId) {
    if (rentalIsViewerReadOnly()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot create rental contracts.', 'error');
      return;
    }
    const props = typeof window.rpmGetProperties === 'function' ? window.rpmGetProperties() : [];
    const unit = props.find(p => p.id === unitId);
    if (!unit) return;
    if (typeof window.openRentalSubTab === 'function') {
      window.openRentalSubTab('contracts', {
        createContract: true,
        contractDraft: {
          propertyId: unit.id || '',
          propertyName: unit.name || '',
          monthlyRent: Number(unit.monthlyRent || 0),
          securityDeposit: Number(unit.defaultDeposit || 0)
        }
      });
      return;
    }
  };

  window.handleRentalSubmit = function (event) {
    event.preventDefault();
    if (rentalIsViewerReadOnly()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot modify rental contracts.', 'error');
      return;
    }
    const start = document.getElementById('rental-start-date').value;
    const end = document.getElementById('rental-end-date').value;
    if (!start || !end || end < start) { if (typeof window.triggerToast === 'function') window.triggerToast('Lease end date must be on or after the start date.', 'error'); return; }
    const editId = document.getElementById('rental-edit-id').value;
    const existingContract = editId ? rentalContracts.find(x => x.id === editId) : null;
    const propertyName = rentalSanitizeText(document.getElementById('rental-property').value, 160);
    const props = typeof window.rpmGetProperties === 'function' ? window.rpmGetProperties() : [];
    const matchedProp = props.find(p => String(p.name || '').trim().toLowerCase() === propertyName.toLowerCase());

    const rawRent = document.getElementById('rental-rent').value;
    const rentAmount = rawRent === '' ? 0 : rentalFiniteNumber(rawRent, 0, 1e12);
    const rawDeposit = document.getElementById('rental-deposit').value;
    const depositAmount = rawDeposit === '' ? 0 : rentalFiniteNumber(rawDeposit, 0, 1e12);
    if (rentAmount === null || depositAmount === null) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Rent and deposit amounts must be finite non-negative numbers.', 'error');
      return;
    }

    const modTaxCfg = getRentalModuleTaxSettings();
    const taxRateEl = document.getElementById('rental-tax-rate');
    const taxPaidByEl = document.getElementById('rental-tax-paid-by');
    const contractRoleEl = document.getElementById('rental-contract-role');

    let resolvedTaxRate = existingContract && existingContract.taxRate !== undefined
      ? rentalClampTaxRate(existingContract.taxRate)
      : modTaxCfg.taxRate;
    if (taxRateEl && taxRateEl.value !== '') {
      const parsedTaxRate = (typeof window.isFiniteTaxPct === 'function' && !window.isFiniteTaxPct(taxRateEl.value))
        ? null
        : rentalFiniteNumber(taxRateEl.value, 0, 100);
      if (parsedTaxRate === null) {
        if (typeof window.triggerToast === 'function') window.triggerToast('Tax rate must be a finite percentage between 0 and 100.', 'error');
        return;
      }
      resolvedTaxRate = Math.round(parsedTaxRate * 100) / 100;
    }

    const resolvedTaxPaidBy = (taxPaidByEl && taxPaidByEl.value)
      ? rentalNormalizeTaxPaidBy(taxPaidByEl.value, modTaxCfg.taxPaidBy)
      : (existingContract && existingContract.taxPaidBy
        ? rentalNormalizeTaxPaidBy(existingContract.taxPaidBy, modTaxCfg.taxPaidBy)
        : modTaxCfg.taxPaidBy);

    const resolvedContractRole = (contractRoleEl && contractRoleEl.value)
      ? rentalNormalizeContractRole(contractRoleEl.value)
      : (existingContract && existingContract.contractRole ? rentalNormalizeContractRole(existingContract.contractRole) : '');

    const record = {
      id: editId || rentalUid('rent'),
      propertyId: matchedProp ? matchedProp.id : (existingContract ? (existingContract.propertyId || '') : ''),
      unitCode: matchedProp ? (matchedProp.code || '') : (existingContract ? (existingContract.unitCode || '') : ''),
      tenantName: rentalSanitizeText(document.getElementById('rental-tenant-name').value, 140),
      phone: rentalSanitizeText(document.getElementById('rental-tenant-phone').value, 40),
      email: rentalSanitizeText(document.getElementById('rental-tenant-email').value, 140),
      property: propertyName,
      startDate: start,
      endDate: end,
      rentAmount: Math.round(rentAmount * 100) / 100,
      deposit: Math.round(depositAmount * 100) / 100,
      taxRate: resolvedTaxRate,
      taxPaidBy: resolvedTaxPaidBy,
      ...(resolvedContractRole ? { contractRole: resolvedContractRole } : {}),
      frequency: document.getElementById('rental-frequency').value,
      nextPaymentDate: document.getElementById('rental-next-payment').value,
      status: document.getElementById('rental-status').value,
      alertDays: parseInt(document.getElementById('rental-alert-days').value, 10) || 60,
      documentLink: document.getElementById('rental-document-link')?.value?.trim() || '',
      notes: rentalSanitizeText(document.getElementById('rental-notes').value, 420),
      renewalDecision: '',
      updatedAt: new Date().toISOString()
    };

    if (editId && rentalIsContributorOnly()) {
      void submitRentalChangeRequest({
        action: 'update',
        targetId: editId,
        payload: scrubSensitiveRentalRecord(record),
        reason: `Contributor update request for lease ${record.tenantName || editId}`
      }).then(function (res) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(
            res.ok ? 'Contract update proposed via change request for owner/manager approval.' : (res.error || 'Unable to submit change request.'),
            res.ok ? 'info' : 'error'
          );
        }
      });
      resetRentalForm();
      return;
    }

    let savedRecord = record;
    if (editId) {
      rentalContracts = rentalContracts.map(c => {
        if (c.id === editId) {
          // Preserve settled paymentHistory & summaries cleanly without silently rewriting past records
          savedRecord = rentalSafeAssign({}, c, record);
          return savedRecord;
        }
        return c;
      });
    } else {
      record.createdAt = new Date().toISOString();
      record.paymentHistory = [];
      rentalContracts.unshift(record);
    }
    saveRentalDatabase();
    dispatchRentalWorkspaceRefresh();
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertRentalContract === 'function') {
      window.ForecasterSupabase.upsertRentalContract(savedRecord);
    }
    clearRentalContractDraft();
    resetRentalForm();
    renderRentalManagement();
    runRentalAutomation(true);
    if (typeof window.triggerToast === 'function') window.triggerToast(editId ? 'Rental contract updated.' : 'Rental contract saved.', 'success');
  };

  function resetRentalForm() {
    const form = document.getElementById('rental-contract-form');
    if (!form) return;
    const wasEditing = Boolean(document.getElementById('rental-edit-id')?.value);
    form.reset();
    document.getElementById('rental-edit-id').value = '';
    document.getElementById('rental-form-title').innerHTML = '<span>🏠</span> Log New Rental Contract';
    document.getElementById('rental-edit-state')?.classList.add('hidden');
    document.getElementById('rental-cancel-btn')?.classList.add('hidden');
    document.getElementById('rental-save-btn').textContent = 'Save Contract';
    document.getElementById('rental-alert-days').value = '60';
    const modTaxCfg = getRentalModuleTaxSettings();
    const taxRateEl = document.getElementById('rental-tax-rate');
    if (taxRateEl) taxRateEl.value = String(modTaxCfg.taxRate ?? 0);
    const taxPaidByEl = document.getElementById('rental-tax-paid-by');
    if (taxPaidByEl) taxPaidByEl.value = modTaxCfg.taxPaidBy || 'landlord';
    if (!wasEditing) {
      clearRentalContractDraft();
    } else {
      restoreRentalContractDraft();
    }
    window.updateRentalDurationPreview();
  }

  window.cancelRentalEdit = resetRentalForm;

  window.editRentalContract = function (id) {
    if (rentalIsViewerReadOnly()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot edit rental contracts.', 'error');
      return;
    }
    const c = rentalContracts.find(x => x.id === id); if (!c) return;
    document.getElementById('rental-edit-id').value = c.id;
    document.getElementById('rental-tenant-name').value = c.tenantName || '';
    document.getElementById('rental-tenant-phone').value = c.phone || '';
    document.getElementById('rental-tenant-email').value = c.email || '';
    document.getElementById('rental-property').value = c.property || '';
    document.getElementById('rental-start-date').value = rentalDateInput(c.startDate);
    document.getElementById('rental-end-date').value = rentalDateInput(c.endDate);
    document.getElementById('rental-rent').value = c.rentAmount ?? '';
    document.getElementById('rental-deposit').value = c.deposit ?? '';
    document.getElementById('rental-frequency').value = c.frequency || 'Monthly';
    document.getElementById('rental-next-payment').value = rentalDateInput(c.nextPaymentDate);
    document.getElementById('rental-status').value = c.status || 'Active';
    document.getElementById('rental-alert-days').value = String(c.alertDays || 60);
    const modTaxCfg = getRentalModuleTaxSettings();
    const taxRateEl = document.getElementById('rental-tax-rate');
    if (taxRateEl) taxRateEl.value = c.taxRate !== undefined ? String(c.taxRate) : String(modTaxCfg.taxRate ?? 0);
    const taxPaidByEl = document.getElementById('rental-tax-paid-by');
    if (taxPaidByEl) taxPaidByEl.value = c.taxPaidBy || modTaxCfg.taxPaidBy || 'landlord';
    const contractRoleEl = document.getElementById('rental-contract-role');
    if (contractRoleEl) contractRoleEl.value = c.contractRole || '';
    const docLinkEl = document.getElementById('rental-document-link');
    if (docLinkEl) docLinkEl.value = c.documentLink || '';
    document.getElementById('rental-notes').value = c.notes || '';
    document.getElementById('rental-form-title').innerHTML = '<span>✏️</span> Edit Rental Contract';
    document.getElementById('rental-edit-state')?.classList.remove('hidden');
    document.getElementById('rental-cancel-btn')?.classList.remove('hidden');
    document.getElementById('rental-save-btn').textContent = 'Update Contract';
    window.updateRentalDurationPreview();
    document.getElementById('view-rentals')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  window.deleteRentalContract = function (id, opts) {
    if (rentalIsViewerReadOnly()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot delete rental contracts.', 'error');
      return;
    }
    const c = rentalContracts.find(x => x.id === id); if (!c) return;
    if (rentalIsContributorOnly()) {
      void submitRentalChangeRequest({
        action: 'delete',
        targetId: id,
        payload: scrubSensitiveRentalRecord({ id, tenantName: c.tenantName, property: c.property }),
        reason: `Contributor deletion proposal for contract ${c.tenantName || id}`
      }).then(function (res) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(
            res.ok ? 'Contract deletion proposed via change request for owner/manager approval.' : (res.error || 'Unable to submit deletion request.'),
            res.ok ? 'info' : 'error'
          );
        }
      });
      return;
    }
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canDeleteOrRestore === 'function' && !window.ForecasterAuth.canDeleteOrRestore()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Restricted: only Owners, Managers, or Admins can delete rental contracts.', 'error');
      return;
    }
    if (!(opts && opts.skipConfirm) && !confirm(`Delete the rental contract for ${c.tenantName || 'this tenant'}?`)) return;

    rentalContracts = rentalContracts.filter(x => x.id !== id);

    // Cleanly detach or cascade-delete linked ledger transactions so zero broken contractId references remain
    if (Array.isArray(window.transactions)) {
      const deleteLinked = Boolean(opts && opts.deleteLinkedTransactions === true);
      const removedIds = [];
      let touchedLedger = false;

      if (deleteLinked) {
        const linkedGroupIds = new Set();
        window.transactions.forEach(t => {
          if (t && t.contractId === id) {
            if (t.rentalGroupId) linkedGroupIds.add(t.rentalGroupId);
          }
        });
        window.transactions = window.transactions.filter(t => {
          if (!t) return false;
          const match = t.contractId === id || (t.rentalGroupId && linkedGroupIds.has(t.rentalGroupId));
          if (match) {
            removedIds.push(t.id);
            touchedLedger = true;
            return false;
          }
          return true;
        });
        if (removedIds.length > 0 && !rentalIsDemo()) {
          if (window.ForecasterStorageLifecycle) {
            if (typeof window.ForecasterStorageLifecycle.markPendingReversal === 'function') {
              removedIds.forEach(delId => window.ForecasterStorageLifecycle.markPendingReversal('txn', delId));
            }
            if (typeof window.ForecasterStorageLifecycle.recordDeletedIds === 'function') {
              window.ForecasterStorageLifecycle.recordDeletedIds('txn', removedIds);
            }
          }
          if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransaction === 'function') {
            removedIds.forEach(delId => window.ForecasterSupabase.deleteTransaction(delId));
          }
        }
      } else {
        window.transactions.forEach(t => {
          if (t && t.contractId === id) {
            t.contractId = null;
            t.detachedContractId = id;
            t.contractDetached = true;
            touchedLedger = true;
            if (!rentalIsDemo() && window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
              window.ForecasterSupabase.upsertTransaction(t);
            }
          }
        });
      }

      if (touchedLedger && typeof window.saveTransactionsDatabase === 'function') {
        window.saveTransactionsDatabase();
      }
    }

    saveRentalDatabase();
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteRentalContract === 'function') {
      window.ForecasterSupabase.deleteRentalContract(id);
    }
    renderRentalManagement();
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
    if (typeof window.triggerToast === 'function') window.triggerToast('Rental contract deleted.', 'info');
  };

  window.renewRentalContract = function (id) {
    if (rentalIsViewerReadOnly()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot renew rental contracts.', 'error');
      return;
    }
    const c = rentalContracts.find(x => x.id === id); if (!c) return;
    const newEnd = prompt('Enter the new lease end date (YYYY-MM-DD):', rentalDateInput(c.endDate));
    if (!newEnd || !/^\d{4}-\d{2}-\d{2}$/.test(newEnd)) return;
    if (!rentalDate(newEnd) || rentalDate(newEnd) <= rentalDate(c.endDate)) { if (typeof window.triggerToast === 'function') window.triggerToast('New lease end date must be after current end date.', 'error'); return; }
    const newRent = prompt('Enter the renewed rent amount (EGP):', String(c.rentAmount || 0));
    if (newRent === null || Number.isNaN(parseFloat(newRent))) return;
    const dayAfterEnd = rentalDate(c.endDate);
    dayAfterEnd.setDate(dayAfterEnd.getDate() + 1);
    const nextStart = rentalDateInput(dayAfterEnd);
    const renewedRent = parseFloat(newRent) || 0;
    if (rentalIsContributorOnly()) {
      void submitRentalChangeRequest({
        action: 'update',
        targetId: id,
        payload: scrubSensitiveRentalRecord({
          id,
          startDate: nextStart,
          endDate: newEnd,
          rentAmount: renewedRent,
          status: 'Active',
          renewalDecision: 'renewed'
        }),
        reason: `Contributor lease renewal proposal for ${c.tenantName || id}`
      }).then(function (res) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(
            res.ok ? 'Renewal proposed via change request for owner/manager approval.' : (res.error || 'Unable to submit renewal request.'),
            res.ok ? 'info' : 'error'
          );
        }
      });
      return;
    }
    c.startDate = nextStart;
    c.endDate = newEnd;
    c.rentAmount = renewedRent;
    c.status = 'Active';
    c.renewalDecision = 'renewed';
    c.updatedAt = new Date().toISOString();
    saveRentalDatabase();
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertRentalContract === 'function') {
      window.ForecasterSupabase.upsertRentalContract(c);
    }
    renderRentalManagement();
    if (typeof window.triggerToast === 'function') window.triggerToast('Contract renewed with updated lease terms.', 'success');
  };

  window.flagRentalNonRenewal = function (id) {
    if (rentalIsViewerReadOnly()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot flag non-renewal.', 'error');
      return;
    }
    const c = rentalContracts.find(x => x.id === id); if (!c) return;
    if (rentalIsContributorOnly()) {
      void submitRentalChangeRequest({
        action: 'update',
        targetId: id,
        payload: scrubSensitiveRentalRecord({
          id,
          renewalDecision: 'non-renew',
          status: 'Pending Renewal'
        }),
        reason: `Contributor non-renewal proposal for ${c.tenantName || id}`
      }).then(function (res) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(
            res.ok ? 'Non-renewal proposed via change request for owner/manager approval.' : (res.error || 'Unable to submit non-renewal request.'),
            res.ok ? 'info' : 'error'
          );
        }
      });
      return;
    }
    c.renewalDecision = 'non-renew';
    c.status = 'Pending Renewal';
    c.updatedAt = new Date().toISOString();
    saveRentalDatabase();
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertRentalContract === 'function') {
      window.ForecasterSupabase.upsertRentalContract(c);
    }
    renderRentalManagement();
    if (typeof window.triggerToast === 'function') window.triggerToast('Contract flagged for non-renewal.', 'info');
  };

  window.openRentalDocument = function (url) {
    if (!url) return;
    try {
      const a = document.createElement('a');
      a.href = String(url);
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (_) {}
  };
  window.openRentalDocumentById = function (contractId) {
    const c = Array.isArray(rentalContracts) ? rentalContracts.find(x => x && x.id === contractId) : null;
    if (c && c.documentLink) window.openRentalDocument(c.documentLink);
  };

  let _rentalPayContext = null;
  let _rentalPayAmountUserTouched = false;
  let _rentalPayTaxRateUserTouched = false;
  let _rentalPayAccountUserTouched = false;
  let _rentalPayNextDueUserTouched = false;
  let _rentalPayCoverageUserTouched = false;
  let _rentalPayLastDateValue = '';
  let _rentalPayLastContractKey = '';
  let _rentalPayLastPaymentKind = '';

  function formatLocalDateYMD(d) {
    const dt = (d instanceof Date && !Number.isNaN(d.getTime())) ? d : rentalToday();
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  function getFirstOfFollowingMonthLocal(dateStr) {
    const raw = String(dateStr || '').trim();
    let y;
    let m;
    const match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (match) {
      y = parseInt(match[1], 10);
      m = parseInt(match[2], 10);
    } else {
      const d = dateStr ? rentalDate(dateStr) : rentalToday();
      if (!d || Number.isNaN(d.getTime())) return '';
      y = d.getFullYear();
      m = d.getMonth() + 1;
    }
    if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) return '';
    // Local Date constructor rolls month index 12 (December + 1) cleanly to Jan 1 of y + 1 without UTC shifts.
    const next = new Date(y, m, 1);
    return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-01`;
  }

  function isRecurringRentPaymentKind(type, subcat) {
    const cleanSubcat = String(subcat || '').trim();
    if (normalizeRentalPayKind(cleanSubcat) === 'security_deposit') return false;
    return cleanSubcat === 'Monthly Rent' || cleanSubcat === 'Monthly Lease' || cleanSubcat === 'Lease Amount';
  }

  function syncRentalPayNextDueDefault(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const nextEl = document.getElementById('rental-pay-next-due');
    if (!nextEl) return;
    const typeRadio = document.querySelector('input[name="rental-pay-type"]:checked');
    const currentType = o.type || (typeRadio ? typeRadio.value : 'income');
    const subcat = o.subcategory !== undefined
      ? o.subcategory
      : String(document.getElementById('rental-pay-subcategory')?.value || '').trim();
    const isRecurringRent = isRecurringRentPaymentKind(currentType, subcat);
    const payDateEl = document.getElementById('rental-pay-date');
    const payDate = String(o.paymentDate !== undefined ? o.paymentDate : (payDateEl ? payDateEl.value : '')).trim();
    const dateChanged = Boolean(o.dateChanged || (payDate !== _rentalPayLastDateValue));

    if (dateChanged) {
      _rentalPayLastDateValue = payDate;
      if (o.resetTouchedOnDateChange) {
        _rentalPayNextDueUserTouched = false;
      }
    }

    if (!isRecurringRent) {
      if (o.force || o.kindChanged) {
        nextEl.value = '';
        _rentalPayNextDueUserTouched = false;
      }
      return;
    }

    if (o.force || o.kindChanged || (dateChanged && !_rentalPayNextDueUserTouched) || (!nextEl.value && !_rentalPayNextDueUserTouched)) {
      nextEl.value = payDate ? getFirstOfFollowingMonthLocal(payDate) : '';
      if (o.force || o.kindChanged) {
        _rentalPayNextDueUserTouched = false;
      }
    }
  }

  function normalizeRentalPayKind(val) {
    const clean = String(val || '').trim().toLowerCase();
    if (clean === 'security_deposit' || clean === 'security deposit') return 'security_deposit';
    if (clean === 'rent' || clean === 'monthly rent' || clean === 'monthly lease' || clean === 'lease amount') return 'rent';
    return clean || 'rent';
  }

  function resolveRentalPayLinkedAccountId(contract, unit) {
    const pick = obj => (obj && typeof obj === 'object')
      ? String(obj.accountId || obj.linkedAccountId || obj.defaultAccountId || obj.paymentMethodId || '').trim()
      : '';
    return pick(contract) || pick(unit) || '';
  }

  function resolveRentalDepositTaxable(contract, unit) {
    const isFlagged = obj => Boolean(
      obj && typeof obj === 'object' && (obj.taxableDeposit || obj.depositTaxable || obj.applyTaxToDeposit)
    );
    return isFlagged(contract) || isFlagged(unit);
  }

  function normalizeRentalAccountText(val) {
    return String(val == null ? '' : val).trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function normalizeRentalAccountNumber(val) {
    return String(val == null ? '' : val).replace(/[^a-z0-9]/gi, '').toLowerCase();
  }

  function getRelevantRentalPaymentAccounts(contextOverride) {
    const rawAccounts = (typeof window !== 'undefined' && Array.isArray(window.accounts)) ? window.accounts : [];
    if (rawAccounts.length === 0) return [];

    const ctx = (contextOverride && typeof contextOverride === 'object') ? contextOverride : (_rentalPayContext || {});
    const isDemo = rentalIsDemo();
    const authUser = (typeof window !== 'undefined' && window.ForecasterAuth && typeof window.ForecasterAuth.getUser === 'function')
      ? window.ForecasterAuth.getUser()
      : null;
    const activeUserId = normalizeRentalAccountText(authUser && authUser.id);
    const activeOrgId = normalizeRentalAccountText(authUser && authUser.organizationId);

    const profileRole = rentalNormalizeProfileRole((typeof window.getPropertyRole === 'function') ? window.getPropertyRole() : 'landlord');
    const contractRole = rentalNormalizeContractRole(ctx.contractRole || '');
    const contract = ctx.contractId && Array.isArray(rentalContracts)
      ? rentalContracts.find(x => x && x.id === ctx.contractId)
      : null;
    const effectiveRole = profileRole === 'tenant'
      ? 'tenant'
      : (profileRole === 'landlord' ? 'landlord' : (contractRole || rentalNormalizeContractRole(contract && contract.contractRole) || 'landlord'));

    const typeRadio = (typeof document !== 'undefined' && typeof document.querySelector === 'function')
      ? document.querySelector('input[name="rental-pay-type"]:checked')
      : null;
    const txType = typeRadio && typeRadio.value
      ? (typeRadio.value === 'expense' ? 'expense' : 'income')
      : (effectiveRole === 'tenant' ? 'expense' : 'income');

    const activeContractId = normalizeRentalAccountText(ctx.contractId || (contract && contract.id) || '');
    const linkedAccountId = normalizeRentalAccountText(ctx.accountId || (contract && (contract.accountId || contract.linkedAccountId || contract.defaultAccountId || contract.paymentMethodId)) || '');

    const contractAllowedIds = new Set();
    const addAllowedList = (arr) => {
      if (!Array.isArray(arr)) return;
      arr.forEach(item => {
        const key = normalizeRentalAccountText(item);
        if (key) contractAllowedIds.add(key);
      });
    };
    addAllowedList(ctx.accountIds || ctx.allowedAccountIds || ctx.paymentAccountIds);
    if (contract) {
      addAllowedList(contract.accountIds || contract.allowedAccountIds || contract.paymentAccountIds);
    }

    const filtered = rawAccounts.filter(acc => {
      if (!acc || typeof acc !== 'object') return false;
      const accId = normalizeRentalAccountText(acc.id);
      if (!accId) return false;
      if (acc.deleted || acc.archived || acc.isArchived || acc.active === false || acc.enabled === false) return false;

      const isDemoAcc = Boolean(acc.isDemo || acc.demo || /^demo_/i.test(String(acc.id || '')));
      if (!isDemo && isDemoAcc) return false;

      const accOrgId = normalizeRentalAccountText(acc.organizationId || acc.orgId);
      if (activeOrgId && accOrgId && accOrgId !== activeOrgId) return false;

      const accUserId = normalizeRentalAccountText(acc.userId || acc.ownerId);
      if (activeUserId && accUserId && accUserId !== activeUserId && !acc.shared && !(activeOrgId && accOrgId === activeOrgId)) {
        return false;
      }

      const isExplicitlyLinked = Boolean(linkedAccountId && accId === linkedAccountId);
      if (isExplicitlyLinked) return true;

      if (acc.contractId && activeContractId && normalizeRentalAccountText(acc.contractId) !== activeContractId) {
        return false;
      }
      if (Array.isArray(acc.contractIds) && acc.contractIds.length > 0 && activeContractId) {
        const matchesContract = acc.contractIds.some(cid => normalizeRentalAccountText(cid) === activeContractId);
        if (!matchesContract) return false;
      }

      if (contractAllowedIds.size > 0 && !contractAllowedIds.has(accId)) {
        return false;
      }

      const accRole = normalizeRentalAccountText(acc.rentalRole || acc.contractRole || acc.usageRole || acc.roleScope);
      if (accRole && accRole !== 'both' && accRole !== 'all') {
        if ((accRole === 'landlord' || accRole === 'tenant') && accRole !== effectiveRole) return false;
        if ((accRole === 'income' || accRole === 'expense') && accRole !== txType) return false;
      }

      const accDirection = normalizeRentalAccountText(acc.direction || acc.transactionType);
      if ((accDirection === 'income' || accDirection === 'expense') && accDirection !== txType) {
        return false;
      }

      const accModule = normalizeRentalAccountText(acc.module || acc.scope);
      if (accModule && !['all', 'general', 'rental', 'rentals', 'property', 'property_management'].includes(accModule)) {
        return false;
      }

      return true;
    });

    const scored = filtered.map((acc, idx) => {
      const accId = normalizeRentalAccountText(acc.id);
      const isLinked = Boolean(linkedAccountId && accId === linkedAccountId);
      const isContractScoped = Boolean(activeContractId && normalizeRentalAccountText(acc.contractId) === activeContractId);
      const hasNumber = Boolean(acc.accountNumber || acc.account_number || acc.iban || acc.maskedNumber || acc.last4 || acc.last_4);
      const priority = (isLinked ? 4 : 0) + (isContractScoped ? 2 : 0) + (hasNumber ? 1 : 0);
      return { acc, idx, priority };
    }).sort((a, b) => (b.priority - a.priority) || (a.idx - b.idx));

    const seenIds = new Set();
    const seenNames = new Set();
    const seenNumbers = new Set();
    const deduped = [];

    for (let i = 0; i < scored.length; i++) {
      const acc = scored[i].acc;
      const normId = normalizeRentalAccountText(acc.id);
      const normName = normalizeRentalAccountText(acc.label || acc.name || acc.nickname || '');
      const fullRawNum = acc.accountNumber || acc.account_number || acc.iban || acc.maskedNumber || '';
      const normFullNum = normalizeRentalAccountNumber(fullRawNum);
      const normLast4 = normalizeRentalAccountNumber(acc.last4 || acc.last_4 || '');
      const institutionKey = normalizeRentalAccountText(acc.bank || acc.provider || acc.type || normName);
      const numKey = normFullNum.length >= 4
        ? `full:${normFullNum}`
        : (/^\d{4}$/.test(normLast4) ? `last4:${institutionKey}:${normLast4}` : '');

      if (seenIds.has(normId)) continue;
      if (normName && seenNames.has(normName)) continue;
      if (numKey && seenNumbers.has(numKey)) continue;

      seenIds.add(normId);
      if (normName) seenNames.add(normName);
      if (numKey) seenNumbers.add(numKey);
      deduped.push(acc);
    }

    return deduped;
  }

  function getRentalMethodAccountScore(acc, rawMethod) {
    if (!acc || typeof acc !== 'object') return 0;
    const rawNorm = normalizeRentalAccountText(rawMethod || '');
    if (!rawNorm || rawNorm === 'custom' || rawNorm === 'other' || rawNorm === 'pending') return 0;
    const methodKey = normalizeRentalAccountText(normalizeRentalPaymentMethod(rawMethod || ''));
    if (!methodKey || methodKey === 'custom' || methodKey === 'other' || methodKey === 'pending') return 0;

    const accType = normalizeRentalAccountText(acc.type || acc.accountType || acc.kind || acc.category);
    const accSubtype = normalizeRentalAccountText(acc.accountSubtype || acc.subtype);
    const hay = normalizeRentalAccountText([
      acc.type, acc.accountType, acc.kind, acc.category,
      acc.accountSubtype, acc.subtype, acc.provider, acc.bank,
      acc.network, acc.label, acc.name, acc.nickname
    ].filter(Boolean).join(' '));

    const isWalletType = accType === 'wallet' || accType === 'digital_wallet' || accType === 'mobile_wallet' || accType === 'ewallet' || accType === 'e-wallet';
    const isBankType = accType === 'bank_account' || accType === 'bank' || accType === 'checking' || accType === 'savings' || accType === 'current';
    const isCardOrLiabilityType = accType === 'card' || accType === 'credit' || accType === 'credit_card' || accType === 'debit' || accType === 'debit_card' || accType === 'liability' || acc.isLiability === true;
    const isCashType = accType === 'cash' || accType === 'cash_wallet' || accSubtype === 'cash';
    const isInstaPay = Boolean(
      acc.instapayLinked === true ||
      (typeof window !== 'undefined' && typeof window.isInstaPayLinkedAccount === 'function' && window.isInstaPayLinkedAccount(acc)) ||
      /\binstapay\b|\bipn\b/.test(hay)
    );

    if (methodKey === 'cash') {
      if (isCashType) return 3;
      if (!isWalletType && !isBankType && !isCardOrLiabilityType && /\bcash\b|\bpetty\b/.test(hay) && !/\bvodafone\b|\borange\b|\betisalat\b|\bwe\s*pay\b|\binstapay\b|\bfawry\b/.test(hay)) {
        return 2;
      }
      return 0;
    }

    if (methodKey === 'instapay') {
      if (isInstaPay) return 3;
      if (isBankType || isWalletType) return 2;
      return 0;
    }

    if (methodKey === 'bank transfer' || methodKey === 'bank_transfer') {
      if (isBankType) return 3;
      if (isWalletType || isInstaPay) return 2;
      return 0;
    }

    if (methodKey === 'fawry') {
      if (/\bfawry\b/.test(hay)) return 3;
      if (isWalletType || isCashType || isBankType) return 2;
      return 0;
    }

    if (methodKey === 'card') {
      if (isCardOrLiabilityType) return 3;
      if (/\bcredit\b|\bdebit\b|\bcard\b|\bvisa\b|\bmastercard\b|\bliability\b/.test(accSubtype + ' ' + hay) && !isCashType) {
        return 2;
      }
      return 0;
    }

    return 0;
  }

  function getRentalContractLinkedAccountMeta(contextOverride) {
    const ctx = (contextOverride && typeof contextOverride === 'object') ? contextOverride : (_rentalPayContext || {});
    const contract = ctx.contractId && Array.isArray(rentalContracts)
      ? rentalContracts.find(x => x && x.id === ctx.contractId)
      : null;
    const activeContractId = normalizeRentalAccountText(ctx.contractId || (contract && contract.id) || '');
    const linkedAccountId = normalizeRentalAccountText(ctx.accountId || (contract && (contract.accountId || contract.linkedAccountId || contract.defaultAccountId || contract.paymentMethodId)) || '');
    const allowedIds = new Set();
    const addAllowed = (arr) => {
      if (!Array.isArray(arr)) return;
      arr.forEach(item => {
        const key = normalizeRentalAccountText(item);
        if (key) allowedIds.add(key);
      });
    };
    addAllowed(ctx.accountIds || ctx.allowedAccountIds || ctx.paymentAccountIds);
    if (contract) addAllowed(contract.accountIds || contract.allowedAccountIds || contract.paymentAccountIds);
    return { activeContractId, linkedAccountId, allowedIds };
  }

  function filterAndSortRentalAccountsForMethod(relevantAccounts, rawMethod, contextOverride, manualKeepId) {
    if (!Array.isArray(relevantAccounts) || relevantAccounts.length === 0) return [];
    const rawNorm = normalizeRentalAccountText(rawMethod || '');
    if (!rawNorm || rawNorm === 'custom' || rawNorm === 'other' || rawNorm === 'pending') return relevantAccounts.slice();
    const methodNorm = normalizeRentalAccountText(normalizeRentalPaymentMethod(rawMethod || ''));
    const filterActive = Boolean(methodNorm && methodNorm !== 'custom' && methodNorm !== 'other' && methodNorm !== 'pending');
    if (!filterActive) return relevantAccounts.slice();

    const meta = getRentalContractLinkedAccountMeta(contextOverride);
    const keepNorm = normalizeRentalAccountText(manualKeepId || '');

    const annotated = relevantAccounts.map((acc, idx) => {
      const accId = normalizeRentalAccountText(acc && acc.id);
      const isExplicitLinked = Boolean(meta.linkedAccountId && accId === meta.linkedAccountId);
      const isContractScoped = Boolean(meta.activeContractId && normalizeRentalAccountText(acc && acc.contractId) === meta.activeContractId);
      const isAllowedListed = Boolean(accId && meta.allowedIds.has(accId));
      const isContractLinked = isExplicitLinked || isContractScoped || isAllowedListed;
      const isManualKeep = Boolean(keepNorm && accId === keepNorm);
      const methodScore = getRentalMethodAccountScore(acc, methodNorm);
      const linkedPriority = (isExplicitLinked ? 4 : 0) + (isContractScoped ? 2 : 0) + (isAllowedListed ? 1 : 0);
      return { acc, idx, isContractLinked, isManualKeep, methodScore, linkedPriority };
    });

    const hasAnyMatch = annotated.some(item => item.methodScore > 0);
    if (!hasAnyMatch) return relevantAccounts.slice();

    return annotated
      .filter(item => item.methodScore > 0 || item.isContractLinked || item.isManualKeep)
      .sort((a, b) => (b.methodScore - a.methodScore) || (b.linkedPriority - a.linkedPriority) || (a.idx - b.idx))
      .map(item => item.acc);
  }

  function populateRentalPayAccountSelect(preferredAccountId, options) {
    const accEl = (typeof document !== 'undefined' && typeof document.getElementById === 'function')
      ? document.getElementById('rental-pay-account')
      : null;
    if (!accEl) return [];
    const opts = (options && typeof options === 'object') ? options : {};
    const methodChanged = Boolean(opts.methodChanged);
    const allowAutoSwitch = Boolean(opts.allowAutoSwitch);
    if (typeof document !== 'undefined' && document.activeElement === accEl && !preferredAccountId && !methodChanged) return [];

    const methodEl = (typeof document !== 'undefined' && typeof document.getElementById === 'function')
      ? document.getElementById('rental-pay-method')
      : null;
    const activeMethod = opts.methodOverride !== undefined
      ? String(opts.methodOverride || '')
      : (methodEl ? String(methodEl.value || '') : '');

    const relevantAccounts = getRelevantRentalPaymentAccounts();
    const prevVal = accEl.value || '';
    const manualKeepId = (_rentalPayAccountUserTouched && !methodChanged) ? prevVal : '';
    const accounts = filterAndSortRentalAccountsForMethod(relevantAccounts, activeMethod, _rentalPayContext, manualKeepId);
    const iconFn = (typeof window !== 'undefined' && typeof window.accountIcon === 'function')
      ? window.accountIcon
      : () => '';

    const optionsHtml = accounts.map(a => {
      const labelText = String(a.label || a.name || a.nickname || a.id || '').trim();
      const rawLast4 = String(a.last4 || a.last_4 || '').trim();
      const showLast4 = /^\d{4}$/.test(rawLast4) && !labelText.includes(rawLast4);
      const l4 = showLast4 ? ` (•••• ${rawLast4})` : '';
      const icon = iconFn(a.type);
      const prefix = icon ? `${icon} ` : '';
      return `<option value="${rentalEscape(a.id)}">${prefix}${rentalEscape(labelText)}${rentalEscape(l4)}</option>`;
    }).join('') || `<option value="">No Relevant Accounts Available</option>`;

    if (accEl.innerHTML !== optionsHtml) {
      accEl.innerHTML = optionsHtml;
    }

    const pref = String(preferredAccountId || '').trim();
    const prevAccountObj = prevVal ? accounts.find(a => a.id === prevVal) : null;
    const prevMatchesMethod = Boolean(prevAccountObj && getRentalMethodAccountScore(prevAccountObj, activeMethod) > 0);
    const hasMethodMatch = accounts.some(a => getRentalMethodAccountScore(a, activeMethod) > 0);

    if (pref && accounts.some(a => a.id === pref)) {
      accEl.value = pref;
    } else if (methodChanged && hasMethodMatch) {
      if (prevMatchesMethod) {
        accEl.value = prevVal;
      } else {
        accEl.value = accounts[0].id;
        _rentalPayAccountUserTouched = false;
      }
    } else if (allowAutoSwitch && !pref && !_rentalPayAccountUserTouched && accounts.length > 0) {
      accEl.value = accounts[0].id;
    } else if (prevVal && accounts.some(a => a.id === prevVal)) {
      accEl.value = prevVal;
    } else if (accounts.length > 0) {
      accEl.value = accounts[0].id;
    } else {
      accEl.value = '';
    }
    return accounts;
  }

  window.getRelevantRentalPaymentAccounts = getRelevantRentalPaymentAccounts;
  window.populateRentalPayAccountSelect = populateRentalPayAccountSelect;

  function applyRentalPayAccountDefault(accountId) {
    const accEl = document.getElementById('rental-pay-account');
    if (!accEl || !accountId) return false;
    const hasOptions = accEl.options && accEl.options.length > 0;
    if (hasOptions) {
      let exists = false;
      for (let i = 0; i < accEl.options.length; i++) {
        if (accEl.options[i] && accEl.options[i].value === accountId) {
          exists = true;
          break;
        }
      }
      if (!exists) return false;
    }
    accEl.value = accountId;
    return true;
  }

  function bindRentalPayManualEditListeners() {
    const amountEl = document.getElementById('rental-pay-amount');
    if (amountEl && typeof amountEl.addEventListener === 'function' && (!amountEl.dataset || amountEl.dataset.payStateBound !== '1')) {
      if (amountEl.dataset) amountEl.dataset.payStateBound = '1';
      amountEl.addEventListener('input', function () {
        _rentalPayAmountUserTouched = true;
      });
    }
    const taxRateEl = document.getElementById('rental-pay-tax-rate');
    if (taxRateEl && typeof taxRateEl.addEventListener === 'function' && (!taxRateEl.dataset || taxRateEl.dataset.payStateBound !== '1')) {
      if (taxRateEl.dataset) taxRateEl.dataset.payStateBound = '1';
      taxRateEl.addEventListener('input', function () {
        _rentalPayTaxRateUserTouched = true;
        if (typeof window.updateRentalPaymentTaxPreview === 'function') {
          window.updateRentalPaymentTaxPreview();
        }
      });
    }
    const taxPaidByEl = document.getElementById('rental-pay-tax-paid-by');
    if (taxPaidByEl && typeof taxPaidByEl.addEventListener === 'function' && (!taxPaidByEl.dataset || taxPaidByEl.dataset.payStateBound !== '1')) {
      if (taxPaidByEl.dataset) taxPaidByEl.dataset.payStateBound = '1';
      taxPaidByEl.addEventListener('change', function () {
        if (typeof window.updateRentalPaymentTaxPreview === 'function') {
          window.updateRentalPaymentTaxPreview();
        }
      });
    }
    const dateEl = document.getElementById('rental-pay-date');
    if (dateEl && typeof dateEl.addEventListener === 'function' && (!dateEl.dataset || dateEl.dataset.payStateBound !== '1')) {
      if (dateEl.dataset) dateEl.dataset.payStateBound = '1';
      const handleDateUpdate = function () {
        const nextDateVal = String(dateEl.value || '').trim();
        if (nextDateVal === _rentalPayLastDateValue) return;
        syncRentalPayNextDueDefault({
          paymentDate: nextDateVal,
          dateChanged: true,
          resetTouchedOnDateChange: true
        });
        if (!_rentalPayCoverageUserTouched) {
          const covStartEl = document.getElementById('rental-pay-coverage-start');
          if (covStartEl) {
            const ctx = _rentalPayContext;
            const c = (ctx && ctx.contractId && Array.isArray(rentalContracts)) ? rentalContracts.find(x => x && x.id === ctx.contractId) : null;
            covStartEl.value = deriveDefaultCoveragePeriod(c, nextDateVal, '');
          }
        }
        if (typeof window.updateRentalPayCoveragePreview === 'function') {
          window.updateRentalPayCoveragePreview();
        }
      };
      dateEl.addEventListener('change', handleDateUpdate);
      dateEl.addEventListener('input', handleDateUpdate);
    }
    const nextDueEl = document.getElementById('rental-pay-next-due');
    if (nextDueEl && typeof nextDueEl.addEventListener === 'function' && (!nextDueEl.dataset || nextDueEl.dataset.payStateBound !== '1')) {
      if (nextDueEl.dataset) nextDueEl.dataset.payStateBound = '1';
      const handleNextDueEdit = function () {
        _rentalPayNextDueUserTouched = true;
      };
      nextDueEl.addEventListener('input', handleNextDueEdit);
      nextDueEl.addEventListener('change', handleNextDueEdit);
    }
    ['rental-pay-coverage-start', 'rental-pay-coverage-end', 'rental-pay-coverage-mode'].forEach(function (cid) {
      const el = document.getElementById(cid);
      if (el && typeof el.addEventListener === 'function' && (!el.dataset || el.dataset.payStateBound !== '1')) {
        if (el.dataset) el.dataset.payStateBound = '1';
        const onCovEdit = function () {
          _rentalPayCoverageUserTouched = true;
          if (typeof window.updateRentalPayCoveragePreview === 'function') window.updateRentalPayCoveragePreview();
        };
        el.addEventListener('input', onCovEdit);
        el.addEventListener('change', onCovEdit);
      }
    });
  }

  window.updateRentalPayCoveragePreview = function () {
    const hintEl = document.getElementById('rental-pay-coverage-hint');
    if (!hintEl) return;
    const ctx = _rentalPayContext;
    const c = (ctx && ctx.contractId && Array.isArray(rentalContracts)) ? rentalContracts.find(x => x && x.id === ctx.contractId) : null;
    const payDate = String(document.getElementById('rental-pay-date')?.value || formatLocalDateYMD(rentalToday())).trim();
    const startVal = String(document.getElementById('rental-pay-coverage-start')?.value || '').trim();
    const endVal = String(document.getElementById('rental-pay-coverage-end')?.value || '').trim();
    const modeVal = String(document.getElementById('rental-pay-coverage-mode')?.value || 'auto').trim();
    const subcat = String(document.getElementById('rental-pay-subcategory')?.value || 'Monthly Rent').trim();
    const lang = getRentalLang() === 'ar' ? 'ar' : 'en';
    const cov = buildReceiptCoverageSummary({
      paymentDate: payDate,
      coverageStart: startVal || deriveDefaultCoveragePeriod(c, payDate, ''),
      coverageEnd: endVal,
      coverageMode: modeVal === 'auto' ? '' : modeVal,
      contractBillingMode: c && c.billingMode,
      rentalTerm: (c && c.frequency) || 'Monthly',
      paymentType: subcat
    }, lang);
    hintEl.textContent = cov.coverageLine;
    setElementDir(hintEl, lang === 'ar' ? 'rtl' : 'ltr');
  };

  window.onRentalPayAmountInput = function () {
    _rentalPayAmountUserTouched = true;
    if (typeof window.updateRentalPaymentTaxPreview === 'function') {
      window.updateRentalPaymentTaxPreview();
    }
  };

  function syncRentalSubcategoryOptions(type, preferredValue) {
    const sel = document.getElementById('rental-pay-subcategory');
    const role = rentalNormalizeProfileRole((typeof window.getPropertyRole === 'function') ? window.getPropertyRole() : 'tenant');
    const isAr = getRentalLang() === 'ar';
    const defaultExpSubcat = role === 'landlord' ? 'Building Maintenance' : 'Monthly Lease';
    if (!sel) {
      const prefKind = preferredValue !== undefined ? normalizeRentalPayKind(preferredValue) : '';
      if (prefKind === 'security_deposit') return 'Security Deposit';
      return preferredValue || (type === 'expense' ? defaultExpSubcat : 'Monthly Rent');
    }

    const rawPref = preferredValue !== undefined ? preferredValue : (sel.value || '');
    const currentVal = String(rawPref || '').trim();
    const prefLower = currentVal.toLowerCase();
    const hasExplicitLegacyLease = preferredValue === 'Monthly Lease' || preferredValue === 'Lease Amount';

    let targetVal = currentVal;
    if (prefLower === 'security_deposit' || prefLower === 'security deposit') {
      targetVal = 'Security Deposit';
    } else if (prefLower === 'rent') {
      targetVal = type === 'expense' ? defaultExpSubcat : 'Monthly Rent';
    } else if (type === 'income') {
      if (!targetVal || targetVal === 'Monthly Lease' || targetVal === 'Lease Amount') targetVal = 'Monthly Rent';
    } else {
      if (targetVal === 'Lease Amount') targetVal = 'Monthly Lease';
      if (!targetVal || targetVal === 'Monthly Rent') targetVal = defaultExpSubcat;
    }

    const baseIncomeOptions = [
      ['Monthly Rent', isAr ? '🏠 الإيجار الشهري' : '🏠 Monthly Rent'],
      ['Security Deposit', isAr ? '🔒 مبلغ التأمين' : '🔒 Security Deposit'],
      ['Utilities Settlement', isAr ? '💡 تسوية المرافق' : '💡 Utilities Settlement'],
      ['Maintenance Fee', isAr ? '🛠️ رسوم الصيانة' : '🛠️ Maintenance Fee'],
      ['Contract Renewal', isAr ? '📄 تجديد العقد' : '📄 Contract Renewal']
    ];

    const baseExpenseOptions = [
      ['Monthly Lease', isAr ? '🏠 قيمة الإيجار' : '🏠 Lease Amount'],
      ['Security Deposit', isAr ? '🔒 مبلغ التأمين' : '🔒 Security Deposit'],
      ['Building Maintenance', isAr ? '🛠️ صيانة المبنى' : '🛠️ Building Maintenance'],
      ['Parking Space', isAr ? '🚗 موقف السيارات' : '🚗 Parking Space']
    ];

    const options = type === 'income'
      ? baseIncomeOptions
      : baseExpenseOptions.filter(([val]) => {
          if (role === 'landlord' && val === 'Monthly Lease' && !hasExplicitLegacyLease) {
            return false;
          }
          return true;
        });

    sel.innerHTML = options.map(opt => `<option value="${rentalEscape(opt[0])}">${rentalEscape(opt[1])}</option>`).join('');
    if (!options.some(opt => opt[0] === targetVal)) {
      targetVal = options[0][0];
    }
    sel.value = targetVal;
    syncRentalPresetButtons(targetVal, type);
    return targetVal;
  }

  function syncRentalPresetButtons(subcat, type) {
    const rentBtn = document.getElementById('rental-pay-preset-rent-btn');
    const depBtn = document.getElementById('rental-pay-preset-deposit-btn');
    const role = rentalNormalizeProfileRole((typeof window.getPropertyRole === 'function') ? window.getPropertyRole() : 'tenant');
    const isAr = getRentalLang() === 'ar';
    const isDeposit = subcat === 'Security Deposit';
    const isRent = subcat === 'Monthly Rent' || subcat === 'Monthly Lease' || subcat === 'Lease Amount';
    if (rentBtn) {
      const hideRentPresetForLandlordExp = role === 'landlord' && type === 'expense';
      rentBtn.classList.toggle('hidden', hideRentPresetForLandlordExp);
      rentBtn.textContent = type === 'expense'
        ? (isAr ? '🏠 قيمة الإيجار' : '🏠 Lease Amount')
        : (isAr ? '🏠 الإيجار الشهري' : '🏠 Monthly Rent');
      rentBtn.className = (hideRentPresetForLandlordExp ? 'hidden ' : '') + (isRent
        ? 'border-2 border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition'
        : 'border-2 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition');
    }
    if (depBtn) {
      depBtn.textContent = isAr ? '🔒 مبلغ التأمين' : '🔒 Security Deposit';
      depBtn.className = isDeposit
        ? 'border-2 border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition'
        : 'border-2 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition';
    }
  }

  window.setRentalPaySubcategory = function (choice) {
    const typeRadio = document.querySelector('input[name="rental-pay-type"]:checked');
    const currentType = typeRadio ? typeRadio.value : 'income';
    const role = rentalNormalizeProfileRole((typeof window.getPropertyRole === 'function') ? window.getPropertyRole() : 'tenant');
    const kind = normalizeRentalPayKind(choice);
    const targetVal = kind === 'security_deposit'
      ? 'Security Deposit'
      : (kind === 'rent'
        ? (currentType === 'expense' ? (role === 'landlord' ? 'Building Maintenance' : 'Monthly Lease') : 'Monthly Rent')
        : String(choice || 'Monthly Rent'));
    const sel = document.getElementById('rental-pay-subcategory');
    if (sel) sel.value = targetVal;
    window.onRentalPayPurposeChange();
  };

  window.onRentalPayPurposeChange = function () {
    const typeRadio = document.querySelector('input[name="rental-pay-type"]:checked');
    const currentType = typeRadio ? typeRadio.value : 'income';
    const subcat = syncRentalSubcategoryOptions(currentType);
    window.toggleRentalPayType(currentType);

    const ctx = _rentalPayContext;
    if (ctx) {
      const amountEl = document.getElementById('rental-pay-amount');
      const descEl = document.getElementById('rental-pay-desc');
      const nextEl = document.getElementById('rental-pay-next-due');
      const hintEl = document.getElementById('rental-pay-next-due-hint');
      const payTaxRateEl = document.getElementById('rental-pay-tax-rate');
      const monthName = new Date().toLocaleDateString('default', { month: 'short', year: 'numeric' });
      const labelTarget = ctx.tenantName || ctx.property || 'Unit';
      const isDeposit = subcat === 'Security Deposit';
      const isRent = subcat === 'Monthly Rent' || subcat === 'Monthly Lease' || subcat === 'Lease Amount';
      const currentContractKey = String(ctx.contractId || ctx.propertyId || ctx.property || '');
      const currentKind = isDeposit ? 'security_deposit' : (isRent ? 'rent' : subcat.toLowerCase());
      const contractChanged = currentContractKey !== _rentalPayLastContractKey;
      const kindChanged = currentKind !== _rentalPayLastPaymentKind;

      if (contractChanged || kindChanged) {
        _rentalPayAmountUserTouched = false;
        _rentalPayTaxRateUserTouched = false;
        _rentalPayNextDueUserTouched = false;
      }

      if (amountEl && (contractChanged || kindChanged || !_rentalPayAmountUserTouched)) {
        const curNum = parseFloat(amountEl.value) || 0;
        if (isDeposit) {
          if (ctx.deposit > 0 && (contractChanged || kindChanged || !curNum)) {
            amountEl.value = ctx.deposit;
          }
        } else if (isRent) {
          if (ctx.rentAmount > 0 && (contractChanged || kindChanged || !curNum)) {
            amountEl.value = ctx.rentAmount;
          }
        }
      }

      if (payTaxRateEl && (contractChanged || kindChanged || !_rentalPayTaxRateUserTouched)) {
        if (isDeposit && !ctx.taxableDeposit) {
          payTaxRateEl.value = '0';
        } else if (ctx.taxRate !== undefined) {
          payTaxRateEl.value = String(ctx.taxRate);
        } else {
          payTaxRateEl.value = '';
        }
      }

      _rentalPayLastContractKey = currentContractKey;
      _rentalPayLastPaymentKind = currentKind;

      if (descEl) {
        const curDesc = String(descEl.value || '').trim();
        if (!curDesc || curDesc.startsWith('Rental Settlement -') || curDesc.startsWith('Security Deposit -')) {
          descEl.value = isDeposit
            ? `Security Deposit - ${labelTarget} (${monthName})`
            : `Rental Settlement - ${labelTarget} (${monthName})`;
        }
      }

      if (nextEl) {
        if (contractChanged || kindChanged) {
          syncRentalPayNextDueDefault({
            type: currentType,
            subcategory: subcat,
            kindChanged: true,
            force: true
          });
        } else {
          syncRentalPayNextDueDefault({
            type: currentType,
            subcategory: subcat
          });
        }
      }
      if (hintEl) {
        hintEl.textContent = isDeposit
          ? 'Security Deposit payment — leave blank to keep the next rent due date unchanged.'
          : 'Advances the contract schedule automatically when left blank.';
      }
    }
    if (typeof window.updateRentalPaymentTaxPreview === 'function') {
      window.updateRentalPaymentTaxPreview();
    }
  };

  function computeRentalPaymentTaxPreview(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const baseAmount = (o.amount !== undefined && o.amount !== '' && Number.isFinite(Number(o.amount)) && Number(o.amount) >= 0)
      ? Math.round(Number(o.amount) * 100) / 100
      : 0;
    const subcat = String(o.subcategory || '').trim();
    const isDeposit = normalizeRentalPayKind(o.paymentKind || subcat) === 'security_deposit';
    const isDepositTaxable = isDeposit && Boolean(o.taxableDeposit);
    const txType = String(o.type || 'income').toLowerCase() === 'expense' ? 'expense' : 'income';
    const isPropertyUpkeepExpense = txType === 'expense' && (subcat === 'Building Maintenance' || subcat === 'Parking Space');
    const profileRole = rentalNormalizeProfileRole(o.profileRole);
    const contractRole = rentalNormalizeContractRole(o.contractRole);

    let effectiveRole = 'landlord';
    if (profileRole === 'tenant') effectiveRole = 'tenant';
    else if (profileRole === 'landlord') effectiveRole = 'landlord';
    else effectiveRole = contractRole || (txType === 'expense' ? 'tenant' : 'landlord');

    const taxRate = (isDeposit && !isDepositTaxable && !o.explicitDepositTax)
      ? 0
      : (isPropertyUpkeepExpense ? 0 : rentalClampTaxRate(o.taxRate));
    const taxPaidBy = rentalNormalizeTaxPaidBy(o.taxPaidBy, 'landlord');
    const rawTaxAmount = taxRate > 0 ? calculateRentalTax(baseAmount, taxRate) : 0;
    const appliesToRole = !isPropertyUpkeepExpense && rawTaxAmount > 0 && (
      (effectiveRole === 'tenant' && taxPaidBy === 'tenant') ||
      (effectiveRole === 'landlord' && taxPaidBy === 'landlord')
    );
    const landlordTaxAmount = (!isPropertyUpkeepExpense && taxPaidBy === 'landlord') ? rawTaxAmount : 0;
    const tenantTaxAmount = (!isPropertyUpkeepExpense && taxPaidBy === 'tenant') ? rawTaxAmount : 0;
    const ledgerTaxAmount = appliesToRole ? rawTaxAmount : 0;
    const totalDueFromTenant = taxPaidBy === 'tenant'
      ? Math.round((baseAmount + rawTaxAmount) * 100) / 100
      : baseAmount;
    const netLandlordAmount = taxPaidBy === 'landlord'
      ? Math.max(0, Math.round((baseAmount - rawTaxAmount) * 100) / 100)
      : baseAmount;
    const totalTenantOutflow = taxPaidBy === 'tenant'
      ? Math.round((baseAmount + rawTaxAmount) * 100) / 100
      : baseAmount;

    return {
      baseAmount,
      taxRate,
      taxPaidBy,
      effectiveRole,
      isDeposit,
      isDepositTaxable,
      isPropertyUpkeepExpense,
      taxAmount: rawTaxAmount,
      ledgerTaxAmount,
      landlordTaxAmount,
      tenantTaxAmount,
      appliesToRole,
      totalDueFromTenant,
      netLandlordAmount,
      totalTenantOutflow
    };
  }
  window.computeRentalPaymentTaxPreview = computeRentalPaymentTaxPreview;

  window.updateRentalPaymentTaxPreview = function () {
    const amountPreviewEl = document.getElementById('rental-pay-tax-preview-amount');
    const metaPreviewEl = document.getElementById('rental-pay-tax-preview-meta');
    if (!amountPreviewEl && !metaPreviewEl) return;

    const rawAmt = document.getElementById('rental-pay-amount')?.value;
    const baseRentAmount = (rawAmt !== undefined && rawAmt !== '' && Number.isFinite(Number(rawAmt)) && Number(rawAmt) >= 0)
      ? Number(rawAmt)
      : 0;
    const subcat = String(document.getElementById('rental-pay-subcategory')?.value || '').trim();
    const isDeposit = subcat === 'Security Deposit';
    const typeRadio = document.querySelector('input[name="rental-pay-type"]:checked');
    const currentType = typeRadio ? typeRadio.value : 'income';
    const payDateVal = String(document.getElementById('rental-pay-date')?.value || '').trim();
    if (payDateVal !== _rentalPayLastDateValue) {
      syncRentalPayNextDueDefault({
        type: currentType,
        subcategory: subcat,
        paymentDate: payDateVal,
        dateChanged: true,
        resetTouchedOnDateChange: true
      });
    }

    const modTaxCfg = getRentalModuleTaxSettings();
    const ctx = _rentalPayContext;
    const payTaxRateEl = document.getElementById('rental-pay-tax-rate');
    const payTaxPaidByEl = document.getElementById('rental-pay-tax-paid-by');
    const hasExplicitTaxInput = Boolean(payTaxRateEl && payTaxRateEl.value !== '');
    const explicitDepositTax = Boolean(isDeposit && _rentalPayTaxRateUserTouched && hasExplicitTaxInput && Number(payTaxRateEl.value) > 0);

    const rawRate = (isDeposit && !(ctx && ctx.taxableDeposit) && !explicitDepositTax)
      ? 0
      : (hasExplicitTaxInput
        ? rentalClampTaxRate(payTaxRateEl.value)
        : ((ctx && ctx.taxRate !== undefined) ? rentalClampTaxRate(ctx.taxRate) : modTaxCfg.taxRate));
    const resolvedPaidBy = (payTaxPaidByEl && payTaxPaidByEl.value)
      ? rentalNormalizeTaxPaidBy(payTaxPaidByEl.value, modTaxCfg.taxPaidBy)
      : ((ctx && ctx.taxPaidBy) ? rentalNormalizeTaxPaidBy(ctx.taxPaidBy, modTaxCfg.taxPaidBy) : modTaxCfg.taxPaidBy);
    const profileRole = rentalNormalizeProfileRole((typeof window.getPropertyRole === 'function') ? window.getPropertyRole() : 'landlord');

    const preview = computeRentalPaymentTaxPreview({
      amount: baseRentAmount,
      subcategory: subcat,
      type: currentType,
      profileRole,
      contractRole: ctx ? ctx.contractRole : '',
      taxRate: rawRate,
      taxPaidBy: resolvedPaidBy,
      taxableDeposit: Boolean(ctx && ctx.taxableDeposit),
      explicitDepositTax
    });

    if (amountPreviewEl) {
      amountPreviewEl.textContent = rentalFormatMoney(preview.ledgerTaxAmount);
    }
    if (metaPreviewEl) {
      if (preview.isDeposit && !preview.isDepositTaxable && !explicitDepositTax) {
        metaPreviewEl.textContent = '0% · Security Deposit (tax-exempt)';
      } else if (preview.isPropertyUpkeepExpense) {
        metaPreviewEl.textContent = '0% · Upkeep expense (no rent tax split)';
      } else if (preview.effectiveRole === 'landlord') {
        metaPreviewEl.textContent = preview.taxPaidBy === 'tenant'
          ? `${preview.taxRate}% · Paid by Tenant (${rentalFormatMoney(preview.taxAmount)} · no landlord deduction)`
          : `${preview.taxRate}% · Paid by Landlord (Net ${rentalFormatMoney(preview.netLandlordAmount)})`;
      } else {
        metaPreviewEl.textContent = preview.taxPaidBy === 'tenant'
          ? `${preview.taxRate}% · Paid by Tenant (Total ${rentalFormatMoney(preview.totalTenantOutflow)})`
          : `${preview.taxRate}% · Absorbed by Landlord (Total ${rentalFormatMoney(preview.baseAmount)})`;
      }
    }

    const receiptHintEl = document.getElementById('rental-pay-receipt-status-hint');
    if (receiptHintEl && receiptHintEl.classList) {
      if (currentType === 'income' && !isDeposit && ctx) {
        const payDate = document.getElementById('rental-pay-date')?.value || fpLocalDateKey();
        const contractObj = ctx.contractId ? rentalContracts.find(x => x && x.id === ctx.contractId) : null;
        const covStartEl = document.getElementById('rental-pay-coverage-start');
        const period = extractReceiptCoverageYM(covStartEl && covStartEl.value) || deriveDefaultCoveragePeriod(contractObj, payDate, '');
        const priorPaid = computePriorPaidInBillingMonth(contractObj, period, '');
        const statusInfo = computeReceiptFinancialStatus({
          baseMonthlyRent: ctx.rentAmount || baseRentAmount,
          taxRate: preview.taxRate,
          taxPaidBy: preview.taxPaidBy,
          paidAmount: baseRentAmount,
          priorPaidAmount: priorPaid
        });
        const badge = getReceiptStatusBadgeMeta(statusInfo.statusKey, 'en');
        receiptHintEl.classList.remove('hidden');
        receiptHintEl.textContent = `Receipt Status: ${badge.label} · Due ${formatReceiptCurrency(statusInfo.totalDue, 'en')}${statusInfo.remainingBalance > 0 ? ` · Remaining ${formatReceiptCurrency(statusInfo.remainingBalance, 'en')}` : ''}`;
      } else {
        receiptHintEl.classList.add('hidden');
      }
    }
  };

  window.toggleRentalPayType = function(type) {
    const incLbl = document.getElementById('rental-pay-type-income-lbl');
    const expLbl = document.getElementById('rental-pay-type-expense-lbl');
    const subcatWrap = document.getElementById('rental-pay-subcategory-wrap');
    const classBadge = document.getElementById('rental-pay-classification-info');
    const role = (typeof window.getPropertyRole === 'function') ? window.getPropertyRole() : 'landlord';

    if (incLbl && expLbl) {
      if (type === 'income') {
        incLbl.className = 'cursor-pointer border-2 border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 p-2.5 rounded-xl flex items-center justify-center gap-1.5 font-bold text-xs';
        expLbl.className = 'cursor-pointer border-2 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 p-2.5 rounded-xl flex items-center justify-center gap-1.5 font-bold text-xs';
      } else {
        expLbl.className = 'cursor-pointer border-2 border-rose-500 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 p-2.5 rounded-xl flex items-center justify-center gap-1.5 font-bold text-xs';
        incLbl.className = 'cursor-pointer border-2 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 p-2.5 rounded-xl flex items-center justify-center gap-1.5 font-bold text-xs';
      }
    }

    if (subcatWrap) {
      subcatWrap.classList.remove('hidden');
    }

    const activeSubcat = syncRentalSubcategoryOptions(type);
    const classification = (typeof window.classifyFinancialTransaction === 'function')
      ? window.classifyFinancialTransaction({
          role: role,
          registrationMethod: 'rental_contract',
          type: type,
          manualSubcategory: activeSubcat
        })
      : { type, category: type === 'income' ? 'Rental Income' : 'Rent', subcategory: activeSubcat, icon: '🏠' };

    const displaySubcatRaw = activeSubcat === 'Security Deposit' ? 'Security Deposit' : (classification.subcategory || activeSubcat);
    const displayCategory = (typeof window.getCategoryDisplayLabel === 'function')
      ? window.getCategoryDisplayLabel(classification.category, role)
      : classification.category;
    const displaySubcat = (typeof window.getSubcategoryDisplayLabel === 'function')
      ? window.getSubcategoryDisplayLabel(displaySubcatRaw, classification.category)
      : displaySubcatRaw;
    if (classBadge) {
      classBadge.innerHTML = `
        <span class="inline-flex items-center gap-1.5 font-extrabold text-xs">
          <span>${activeSubcat === 'Security Deposit' ? '🔒' : rentalEscape(classification.icon)}</span>
          <span class="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-white uppercase text-[10px] tracking-wide font-black">${rentalEscape(classification.type)}</span>
          <span>${rentalEscape(displayCategory)} &bull; <span class="text-emerald-600 dark:text-emerald-400" id="rental-pay-active-subcat-txt">${rentalEscape(displaySubcat)}</span></span>
        </span>
      `;
    }
    if (typeof window.populateRentalPayAccountSelect === 'function') {
      window.populateRentalPayAccountSelect();
    }
    if (typeof window.updateRentalPaymentTaxPreview === 'function') {
      window.updateRentalPaymentTaxPreview();
    }
  };

  window.openRentalPaymentModal = function(contractId, unitOverride, options) {
    if (rentalIsViewerReadOnly()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot record rental payments.', 'error');
      return;
    }
    const c = contractId ? rentalContracts.find(x => x.id === contractId) : null;
    if (!c && !unitOverride) return;

    const opts = (options && typeof options === 'object') ? options : {};
    const matchedUnit = findMatchedPropertyUnit(c, unitOverride);
    const modTaxCfg = getRentalModuleTaxSettings();
    const linkedAccountId = resolveRentalPayLinkedAccountId(c, unitOverride || matchedUnit);
    const taxableDeposit = resolveRentalDepositTaxable(c, unitOverride || matchedUnit);
    _rentalPayContext = c
      ? {
          contractId: c.id,
          propertyId: c.propertyId || '',
          unitCode: c.unitCode || '',
          property: c.property || 'Property Unit',
          tenantName: c.tenantName || 'Tenant',
          phone: c.phone || '',
          email: c.email || '',
          rentAmount: Number(c.rentAmount ?? (c.unitSnapshot && c.unitSnapshot.monthlyRent) ?? 0),
          deposit: Number(c.deposit ?? (c.unitSnapshot && c.unitSnapshot.securityDeposit) ?? 0),
          taxRate: c.taxRate !== undefined ? rentalClampTaxRate(c.taxRate) : modTaxCfg.taxRate,
          taxPaidBy: c.taxPaidBy ? rentalNormalizeTaxPaidBy(c.taxPaidBy, modTaxCfg.taxPaidBy) : modTaxCfg.taxPaidBy,
          contractRole: rentalNormalizeContractRole(c.contractRole),
          taxableDeposit,
          accountId: linkedAccountId,
          frequency: c.frequency || 'Monthly',
          nextPaymentDate: c.nextPaymentDate || '',
          lastPaidDate: c.lastPaidDate || '',
          lastPaidAmount: c.lastPaidAmount || 0
        }
      : {
          contractId: '',
          propertyId: unitOverride.id || '',
          unitCode: unitOverride.code || '',
          property: unitOverride.name || 'Property Unit',
          tenantName: unitOverride.tenantName || unitOverride.name || 'Unit Resident',
          phone: unitOverride.phone || '',
          email: unitOverride.email || '',
          rentAmount: Number(unitOverride.monthlyRent || 0),
          deposit: Number(unitOverride.defaultDeposit || unitOverride.securityDeposit || unitOverride.monthlyRent || 0),
          taxRate: unitOverride.taxRate !== undefined ? rentalClampTaxRate(unitOverride.taxRate) : modTaxCfg.taxRate,
          taxPaidBy: unitOverride.taxPaidBy ? rentalNormalizeTaxPaidBy(unitOverride.taxPaidBy, modTaxCfg.taxPaidBy) : modTaxCfg.taxPaidBy,
          contractRole: rentalNormalizeContractRole(unitOverride.contractRole),
          taxableDeposit,
          accountId: linkedAccountId,
          frequency: 'Monthly',
          nextPaymentDate: '',
          lastPaidDate: '',
          lastPaidAmount: 0
        };

    const modal = document.getElementById('custom-modal');
    const payModal = document.getElementById('rental-payment-modal');
    if (!modal || !payModal) return;

    const nextContractKey = String(_rentalPayContext.contractId || _rentalPayContext.propertyId || _rentalPayContext.property || '');
    const requestedKind = opts.paymentType ? normalizeRentalPayKind(opts.paymentType) : '';
    const wasModalOpen = Boolean(payModal.classList && typeof payModal.classList.contains === 'function' && !payModal.classList.contains('hidden') && _rentalPayLastContractKey);
    const contractChanged = nextContractKey !== _rentalPayLastContractKey;
    const preserveManualEdits = Boolean(opts.preserveEdits || (wasModalOpen && !contractChanged && !requestedKind));

    if (!wasModalOpen || contractChanged) {
      if (typeof window.closeModal === 'function') window.closeModal();
    }

    _rentalPaySubmitting = false;
    const submitBtn = document.getElementById('rental-payment-submit-btn');
    if (submitBtn) submitBtn.disabled = false;

    modal.classList.remove('hidden');
    if (modal.style) modal.style.display = 'flex';
    payModal.classList.remove('hidden');

    document.getElementById('rental-pay-contract-id').value = _rentalPayContext.contractId || '';
    document.getElementById('rental-pay-tenant-name').textContent = _rentalPayContext.tenantName || 'Tenant';
    document.getElementById('rental-pay-property').textContent = _rentalPayContext.property || 'Property Unit';

    const lastInfoWrap = document.getElementById('rental-pay-last-info-wrap');
    const lastInfoEl = document.getElementById('rental-pay-last-info');
    if (lastInfoWrap && lastInfoEl) {
      if (_rentalPayContext.lastPaidDate || _rentalPayContext.lastPaidAmount) {
        lastInfoEl.textContent = `${rentalFormatDate(_rentalPayContext.lastPaidDate)} · ${rentalFormatMoney(_rentalPayContext.lastPaidAmount)}`;
        lastInfoWrap.classList.remove('hidden');
      } else {
        lastInfoEl.textContent = '—';
        lastInfoWrap.classList.add('hidden');
      }
    }

    const role = rentalNormalizeProfileRole((typeof window.getPropertyRole === 'function') ? window.getPropertyRole() : 'landlord');
    const incLbl = document.getElementById('rental-pay-type-income-lbl');
    const expLbl = document.getElementById('rental-pay-type-expense-lbl');

    if (role === 'landlord') {
      if (incLbl) incLbl.classList.remove('hidden');
      if (expLbl) expLbl.classList.remove('hidden');
    } else if (role === 'tenant') {
      if (incLbl) incLbl.classList.add('hidden');
      if (expLbl) expLbl.classList.remove('hidden');
    } else {
      if (incLbl) incLbl.classList.remove('hidden');
      if (expLbl) expLbl.classList.remove('hidden');
    }

    bindRentalPayManualEditListeners();

    const contractRole = c ? rentalNormalizeContractRole(c.contractRole) : _rentalPayContext.contractRole;
    const defaultType = (role === 'tenant' || (role === 'both' && contractRole === 'tenant')) ? 'expense' : 'income';
    const defaultSubcat = requestedKind === 'security_deposit'
      ? 'Security Deposit'
      : (defaultType === 'expense' ? (role === 'landlord' ? 'Building Maintenance' : 'Monthly Lease') : 'Monthly Rent');
    const activeKind = defaultSubcat === 'Security Deposit' ? 'security_deposit' : 'rent';

    if (!preserveManualEdits) {
      _rentalPayAmountUserTouched = false;
      _rentalPayTaxRateUserTouched = false;
      _rentalPayAccountUserTouched = false;
      _rentalPayMethodUserTouched = false;
      _rentalPayNextDueUserTouched = false;
      _rentalPayCoverageUserTouched = false;

      const radio = document.querySelector(`input[name="rental-pay-type"][value="${defaultType}"]`);
      if (radio) radio.checked = true;
      syncRentalSubcategoryOptions(defaultType, defaultSubcat);
      window.toggleRentalPayType(defaultType);

      const payTaxRateEl = document.getElementById('rental-pay-tax-rate');
      if (payTaxRateEl) {
        if (activeKind === 'security_deposit' && !taxableDeposit) {
          payTaxRateEl.value = '0';
        } else {
          payTaxRateEl.value = (c && c.taxRate !== undefined) ? String(c.taxRate) : '';
        }
      }
      const payTaxPaidByEl = document.getElementById('rental-pay-tax-paid-by');
      if (payTaxPaidByEl) payTaxPaidByEl.value = (c && c.taxPaidBy) ? c.taxPaidBy : modTaxCfg.taxPaidBy;

      const initialAmount = activeKind === 'security_deposit'
        ? (_rentalPayContext.deposit || '')
        : (_rentalPayContext.rentAmount || '');
      document.getElementById('rental-pay-amount').value = initialAmount;
      const today = formatLocalDateYMD(rentalToday());
      document.getElementById('rental-pay-date').value = today;
      _rentalPayLastDateValue = today;

      const defaultCovStart = deriveDefaultCoveragePeriod(c, today, '');
      const covStartEl = document.getElementById('rental-pay-coverage-start');
      const covEndEl = document.getElementById('rental-pay-coverage-end');
      const covModeEl = document.getElementById('rental-pay-coverage-mode');
      if (covStartEl) covStartEl.value = defaultCovStart;
      if (covEndEl) covEndEl.value = '';
      if (covModeEl) covModeEl.value = (c && (c.billingMode === 'advance' || c.billingMode === 'arrears')) ? c.billingMode : 'auto';
      if (typeof window.updateRentalPayCoveragePreview === 'function') window.updateRentalPayCoveragePreview();

      const monthName = formatReceiptCoverageMonth(defaultCovStart, 'en');
      document.getElementById('rental-pay-desc').value = activeKind === 'security_deposit'
        ? `Security Deposit - ${_rentalPayContext.tenantName || _rentalPayContext.property} (${monthName})`
        : `Rental Settlement - ${_rentalPayContext.tenantName || _rentalPayContext.property} (${monthName})`;

      const nextInput = document.getElementById('rental-pay-next-due');
      if (nextInput) {
        nextInput.value = isRecurringRentPaymentKind(defaultType, defaultSubcat)
          ? getFirstOfFollowingMonthLocal(today)
          : '';
      }
      const hintEl = document.getElementById('rental-pay-next-due-hint');
      if (hintEl) {
        hintEl.textContent = activeKind === 'security_deposit'
          ? 'Security Deposit payment — leave blank to keep the next rent due date unchanged.'
          : 'Advances the contract schedule automatically when left blank.';
      }

      const payMethodEl = document.getElementById('rental-pay-method');
      const payCustomWrap = document.getElementById('rental-pay-method-custom-wrap');
      const payCustomInput = document.getElementById('rental-pay-method-custom');
      if (payCustomInput) payCustomInput.value = '';
      if (payCustomWrap && payCustomWrap.classList) payCustomWrap.classList.add('hidden');
      if (payMethodEl && !payMethodEl.value) {
        payMethodEl.value = 'Cash';
      }
      _rentalPayLastMethod = payMethodEl ? String(payMethodEl.value || '') : '';
      populateRentalPayAccountSelect(linkedAccountId, {
        methodOverride: _rentalPayLastMethod,
        allowAutoSwitch: !linkedAccountId
      });
      if (linkedAccountId) {
        applyRentalPayAccountDefault(linkedAccountId);
      }
      const scopeEl = document.getElementById('rental-pay-tenant-scope');
      const wsIdEl = document.getElementById('rental-pay-source-workspace-id');
      const wsNameEl = document.getElementById('rental-pay-source-workspace-name');
      const extRefEl = document.getElementById('rental-pay-external-ref');
      if (scopeEl) scopeEl.value = 'external';
      if (wsIdEl) wsIdEl.value = '';
      if (wsNameEl) wsNameEl.value = '';
      if (extRefEl) extRefEl.value = '';
      if (typeof window.onRentalPayTenantScopeChange === 'function') window.onRentalPayTenantScopeChange();
      _rentalPayLastContractKey = nextContractKey;
      _rentalPayLastPaymentKind = activeKind;
    }

    if (typeof window.updateRentalPaymentTaxPreview === 'function') {
      window.updateRentalPaymentTaxPreview();
    }
  };

  window.openRentalPaymentModalForUnit = function(unitId, options) {
    const props = typeof window.rpmGetProperties === 'function' ? window.rpmGetProperties() : [];
    const unit = props.find(p => p.id === unitId);
    if (!unit) return;
    const matchedContract = rentalContracts.find(c =>
      c.status !== 'Terminated' && (
        (c.propertyId && c.propertyId === unit.id) ||
        String(c.property || '').trim().toLowerCase() === String(unit.name || '').trim().toLowerCase()
      )
    ) || rentalContracts.find(c =>
      (c.propertyId && c.propertyId === unit.id) ||
      String(c.property || '').trim().toLowerCase() === String(unit.name || '').trim().toLowerCase()
    );
    if (matchedContract) {
      window.openRentalPaymentModal(matchedContract.id, null, options);
    } else {
      window.openRentalPaymentModal('', unit, options);
    }
  };

  window.openRentalPaymentModalFromSuite = function(payload) {
    if (!payload || typeof payload !== 'object') return;
    const cid = String(payload.contractId || '').trim();
    const pid = String(payload.propertyId || '').trim();
    const pname = String(payload.property || payload.propertyName || '').trim().toLowerCase();
    const tname = String(payload.tenantName || '').trim().toLowerCase();
    const modalOpts = (payload.paymentType || payload.paymentKind)
      ? { paymentType: payload.paymentType || payload.paymentKind }
      : undefined;

    const matchedContract = rentalContracts.find(c =>
      (cid && (c.id === cid || c.linkedContractId === cid)) ||
      (pid && c.propertyId === pid && c.status !== 'Terminated') ||
      (pname && tname && String(c.property || '').trim().toLowerCase() === pname && String(c.tenantName || '').trim().toLowerCase() === tname)
    ) || rentalContracts.find(c =>
      pid ? c.propertyId === pid : (pname && String(c.property || '').trim().toLowerCase() === pname)
    );

    if (matchedContract) {
      window.openRentalPaymentModal(matchedContract.id, null, modalOpts);
      return;
    }

    window.openRentalPaymentModal('', {
      id: pid,
      code: payload.unitCode || '',
      name: payload.property || payload.propertyName || 'Property Unit',
      tenantName: payload.tenantName || 'Tenant',
      phone: payload.phone || payload.tenantPhone || '',
      email: payload.email || payload.tenantEmail || '',
      monthlyRent: Number(payload.monthlyRent || payload.rentAmount || 0),
      defaultDeposit: Number(payload.defaultDeposit || payload.securityDeposit || payload.monthlyRent || 0),
      accountId: payload.accountId || payload.linkedAccountId || payload.defaultAccountId || '',
      taxRate: payload.taxRate,
      taxPaidBy: payload.taxPaidBy,
      contractRole: payload.contractRole,
      taxableDeposit: payload.taxableDeposit || payload.depositTaxable || payload.applyTaxToDeposit
    }, modalOpts);
  };

  function buildRentalTaxTransactionEntry(opts) {
    const period = String(opts.date || '').slice(0, 7);
    const effectiveRole = rentalNormalizeContractRole(opts.effectiveRole) || 'landlord';
    const taxCategory = effectiveRole === 'tenant' ? 'Rental / Property Taxes' : 'Property / Rental Taxes';
    const targetLabel = rentalSanitizeText(opts.propertyLabel || opts.tenantName || 'Contract', 120);
    const taxEntry = {
      id: opts.id || rentalUid('tx_rtax'),
      date: opts.date,
      category: taxCategory,
      subcategory: 'Rental Tax',
      icon: '🏛️',
      amount: Math.round(Number(opts.taxAmount) * 100) / 100,
      description: rentalSanitizeText(`Rental Tax (${opts.taxRate}%) — ${targetLabel}${period ? ' (' + period + ')' : ''}`, 260),
      type: 'expense',
      accountId: opts.accountId || '',
      paymentMethodId: opts.accountId || '',
      contractId: opts.contractId || null,
      ...(opts.propertyId ? { propertyId: opts.propertyId } : {}),
      billingPeriod: period,
      rentalGroupId: opts.rentalGroupId,
      isRentalTax: true,
      linkedMainTxnId: opts.linkedMainTxnId,
      taxRate: opts.taxRate,
      taxPaidBy: opts.taxPaidBy,
      rentalRole: effectiveRole
    };
    if (typeof window.normalizeTransactionPaymentAccount === 'function') {
      window.normalizeTransactionPaymentAccount(taxEntry);
    }
    return taxEntry;
  }

  window.onRentalPayTenantScopeChange = function () {
    const scope = String(document.getElementById('rental-pay-tenant-scope')?.value || 'external').toLowerCase();
    const otherWrap = document.getElementById('rental-pay-other-ws-wrap');
    const extWrap = document.getElementById('rental-pay-ext-ref-wrap');
    if (otherWrap) otherWrap.classList.toggle('hidden', scope !== 'another_workspace');
    if (extWrap) extWrap.classList.toggle('hidden', scope !== 'external');
  };

  function getLocalAuthScopeForReceipt() {
    let userId = '';
    let email = '';
    try {
      const raw = window.localStorage ? window.localStorage.getItem('forecaster_auth_user') : null;
      const parsed = raw ? JSON.parse(raw) : null;
      userId = (parsed && parsed.id) ? String(parsed.id) : '';
      email = (parsed && parsed.email) ? String(parsed.email) : '';
    } catch (_) {}
    return { userId, email, isDemo: rentalIsDemo() };
  }

  function normalizeTenantScopeValue(raw, sourceWorkspaceId) {
    const s = String(raw || '').trim().toLowerCase();
    if (s === 'same_workspace' || s === 'another_workspace' || s === 'external') return s;
    return sourceWorkspaceId ? 'another_workspace' : 'external';
  }

  function findLinkedTxnIndexForReceipt(txns, receipt) {
    if (!Array.isArray(txns) || !receipt) return -1;
    const rid = String(receipt.id || receipt.sourceReceiptId || '').trim();
    const linkedTxId = String(receipt.linkedTransactionId || '').trim();
    const deterministicId = rid ? ('tx_' + rid) : '';
    return txns.findIndex(function (t) {
      if (!t || t.isRentalTax || t.isInstaPayFee || t.isCollectionFee || t.isOrderFee) return false;
      const tid = String(t.id || '').trim();
      if (rid && (t.sourceReceiptId === rid || t.receiptId === rid)) return true;
      if (linkedTxId && tid === linkedTxId) return true;
      if (deterministicId && tid === deterministicId) return true;
      return false;
    });
  }

  function buildTransactionPayloadFromReceipt(receipt, existingTxn) {
    const rid = String(receipt.id || receipt.sourceReceiptId || '').trim();
    const linkedTxId = String(receipt.linkedTransactionId || (existingTxn && existingTxn.id) || ('tx_' + rid)).trim();
    const srcWsId = String(receipt.sourceWorkspaceId || '').trim();
    const srcWsName = String(receipt.sourceWorkspaceName || '').trim();
    const extRef = String(receipt.externalTenantRef || '').trim();
    const scope = normalizeTenantScopeValue(receipt.tenantScope || receipt.incomingScope, srcWsId);
    const isExpense = String(receipt.rentalRole || '').toLowerCase() === 'tenant' && String(receipt.category || '') !== 'Monthly Rent';
    const accId = String(receipt.accountId || receipt.paymentMethodId || (existingTxn && (existingTxn.accountId || existingTxn.paymentMethodId)) || '').trim();
    const matchedAcc = Array.isArray(window.accounts) ? window.accounts.find(a => a && a.id === accId) : null;
    const accName = String(receipt.accountName || (matchedAcc && (matchedAcc.label || matchedAcc.name)) || (existingTxn && (existingTxn.accountName || existingTxn.paymentAccount)) || '').trim();
    const payMethod = String(receipt.paymentMethod || (existingTxn && existingTxn.paymentMethod) || 'Bank Transfer').trim();
    const statusRaw = String(receipt.status || 'Paid').toLowerCase();
    const isRefunded = statusRaw === 'refunded';
    const isPending = statusRaw === 'pending' || statusRaw === 'overdue';
    const totalAmt = Math.round((Number(receipt.totalAmount ?? receipt.amount ?? ((Number(receipt.baseRent) || 0) + (Number(receipt.utilitiesAmount) || 0) + (Number(receipt.securityDepositAmount) || 0) + (Number(receipt.vatAmount) || 0))) || 0) * 100) / 100;
    const localDate = String(receipt.paymentDate || receipt.date || fpLocalDateKey()).slice(0, 10);
    const unitLabel = receipt.unitCode || receipt.propertyNameEN || receipt.propertyNameAR || 'Unit';
    const recNo = receipt.receiptNumber || receipt.receiptSerial || rid;
    const tenantLabel = receipt.tenantName || receipt.tenantNameEN || receipt.tenantNameAR || 'Tenant';
    const desc = (existingTxn && existingTxn.description) || `${recNo} — ${tenantLabel} (${unitLabel})`;
    const vatAmt = Math.round((Number(receipt.vatAmount) || 0) * 100) / 100;
    const vatRateVal = Number(receipt.vatRate) || 0;
    const cat = isExpense ? 'Rental Expense' : 'Rental Income';
    const subcat = String(receipt.category || (existingTxn && existingTxn.subcategory) || 'Monthly Rent');

    const out = Object.assign({}, existingTxn || {}, {
      id: linkedTxId,
      date: localDate,
      category: (existingTxn && existingTxn.category) || cat,
      subcategory: subcat,
      icon: subcat === 'Security Deposit' ? '🔒' : '🏠',
      type: isRefunded ? 'expense' : ((existingTxn && existingTxn.type) || (isExpense ? 'expense' : 'income')),
      status: isPending ? 'pending' : 'confirmed',
      amount: totalAmt,
      currency: receipt.currency || 'EGP',
      description: desc,
      accountId: accId,
      paymentMethodId: receipt.paymentMethodId || accId,
      paymentMethod: payMethod,
      ...(accName ? { accountName: accName, paymentAccount: accName } : {}),
      tenantScope: scope,
      incomingScope: scope,
      ...(scope === 'same_workspace' ? { isInternalTransfer: true, excludeFromIncomeTotals: true } : { isInternalTransfer: false, excludeFromIncomeTotals: false }),
      ...(srcWsId ? { sourceWorkspaceId: srcWsId } : {}),
      ...(srcWsName ? { sourceWorkspaceName: srcWsName } : {}),
      ...(extRef ? { externalTenantRef: extRef } : {}),
      ...(receipt.propertyId ? { propertyId: receipt.propertyId } : {}),
      ...(receipt.contractId ? { contractId: receipt.contractId } : {}),
      billingPeriod: receipt.coverageStart || receipt.billingPeriod || localDate.slice(0, 7),
      ...(receipt.coverageStart ? { coverageStart: receipt.coverageStart } : {}),
      ...(receipt.coverageEnd ? { coverageEnd: receipt.coverageEnd } : {}),
      ...(receipt.coverageMode ? { coverageMode: receipt.coverageMode } : {}),
      ...(receipt.rentalTerm ? { rentalTerm: receipt.rentalTerm } : {}),
      ...(receipt.baseRent !== undefined ? { baseRent: Number(receipt.baseRent) || 0 } : {}),
      ...(receipt.utilitiesAmount !== undefined ? { utilitiesAmount: Number(receipt.utilitiesAmount) || 0 } : {}),
      ...(receipt.securityDepositAmount !== undefined ? { securityDepositAmount: Number(receipt.securityDepositAmount) || 0 } : {}),
      vatRate: vatRateVal,
      vatAmount: vatAmt,
      taxRate: vatRateVal,
      taxAmount: vatAmt,
      taxPaidBy: receipt.taxPaidBy || (existingTxn && existingTxn.taxPaidBy) || 'landlord',
      ...(receipt.rentalGroupId ? { rentalGroupId: receipt.rentalGroupId } : {}),
      source: 'property-suite',
      receiptId: rid,
      sourceReceiptId: rid,
      linkedTransactionId: linkedTxId,
      updatedAt: new Date().toISOString()
    });
    if (typeof window.normalizeTransactionPaymentAccount === 'function') {
      window.normalizeTransactionPaymentAccount(out);
    }
    return out;
  }

  window.upsertTransactionForRentalReceipt = function (receipt, opts) {
    if (!receipt || typeof receipt !== 'object') return { action: 'skipped', txn: null };
    const options = (opts && typeof opts === 'object') ? opts : {};
    const rid = String(receipt.id || receipt.sourceReceiptId || '').trim();
    if (!rid) return { action: 'skipped', txn: null };
    if (!Array.isArray(window.transactions)) window.transactions = [];

    const existingIdx = findLinkedTxnIndexForReceipt(window.transactions, receipt);

    if (options.removeOnly) {
      const idsToRemove = new Set();
      const groupIds = new Set();
      const mainIds = new Set();
      if (receipt.rentalGroupId) groupIds.add(String(receipt.rentalGroupId));
      if (receipt.taxTransactionId) idsToRemove.add(String(receipt.taxTransactionId));
      window.transactions.forEach(function (t) {
        if (!t) return;
        const tid = String(t.id || '');
        const isMainMatch =
          (t.sourceReceiptId === rid || t.receiptId === rid) ||
          (receipt.linkedTransactionId && tid === receipt.linkedTransactionId) ||
          tid === ('tx_' + rid);
        if (isMainMatch) {
          idsToRemove.add(tid);
          mainIds.add(tid);
          if (t.rentalGroupId) groupIds.add(String(t.rentalGroupId));
        }
      });
      window.transactions.forEach(function (t) {
        if (!t || !t.id) return;
        if (t.isRentalTax || t.isInstaPayFee || t.isCollectionFee || t.isOrderFee) {
          if ((t.linkedMainTxnId && mainIds.has(String(t.linkedMainTxnId))) ||
              (t.rentalGroupId && groupIds.has(String(t.rentalGroupId))) ||
              t.sourceReceiptId === rid || t.receiptId === rid) {
            idsToRemove.add(String(t.id));
          }
        }
      });
      if (idsToRemove.size > 0) {
        window.transactions = window.transactions.filter(function (t) { return t && !idsToRemove.has(String(t.id || '')); });
        if (typeof window.saveTransactionsDatabase === 'function') window.saveTransactionsDatabase();
        if (!rentalIsDemo() && window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransaction === 'function') {
          idsToRemove.forEach(function (delId) { window.ForecasterSupabase.deleteTransaction(delId); });
        }
        if (options.triggerRender && typeof window.renderAllViews === 'function') window.renderAllViews();
        return { action: 'removed', removedIds: Array.from(idsToRemove) };
      }
      return { action: 'none', removedIds: [] };
    }

    const existingTxn = existingIdx >= 0 ? window.transactions[existingIdx] : null;
    const nextTxn = buildTransactionPayloadFromReceipt(receipt, existingTxn);
    if (existingIdx >= 0) {
      window.transactions[existingIdx] = nextTxn;
    } else {
      window.transactions.unshift(nextTxn);
      window._lastAddedTxnId = nextTxn.id;
    }
    if (typeof window.saveTransactionsDatabase === 'function') {
      window.saveTransactionsDatabase();
    }
    if (!rentalIsDemo() && window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
      window.ForecasterSupabase.upsertTransaction(nextTxn);
    }
    if (options.triggerRender && typeof window.renderAllViews === 'function') {
      window.renderAllViews();
    }
    return { action: existingIdx >= 0 ? 'updated' : 'inserted', txn: nextTxn };
  };

  let _reconcilingReceipts = false;
  window.reconcileMissingRentalReceiptTransactions = function (opts) {
    if (_reconcilingReceipts) return { inserted: 0, updated: 0, skipped: 0 };
    const options = (opts && typeof opts === 'object') ? opts : {};
    _reconcilingReceipts = true;
    try {
      if (!Array.isArray(window.transactions)) window.transactions = [];
      const candidates = [];
      const seenIds = new Set();
      const pushReceipt = function (r) {
        if (!r || typeof r !== 'object') return;
        const rid = String(r.id || r.sourceReceiptId || '').trim();
        if (!rid || seenIds.has(rid)) return;
        seenIds.add(rid);
        candidates.push(r);
      };

      if (Array.isArray(options.receipts)) {
        options.receipts.forEach(pushReceipt);
      }
      if (window.ForecasterReceiptStore && typeof window.ForecasterReceiptStore.loadLocalReceipts === 'function') {
        try {
          const sc = getLocalAuthScopeForReceipt();
          const stored = window.ForecasterReceiptStore.loadLocalReceipts(sc.userId, sc.email, sc.isDemo);
          if (Array.isArray(stored)) stored.forEach(pushReceipt);
        } catch (_) {}
      }
      try {
        if (window.localStorage) {
          ['pro_registered_receipts_v1', 'pro_rental_receipts_v1'].forEach(function (key) {
            const raw = window.localStorage.getItem(key);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              parsed.forEach(pushReceipt);
            } else if (parsed && typeof parsed === 'object') {
              Object.values(parsed).forEach(function (bucket) {
                if (Array.isArray(bucket)) bucket.forEach(pushReceipt);
              });
            }
          });
        }
      } catch (_) {}

      let inserted = 0;
      let updated = 0;
      let skipped = 0;

      candidates.forEach(function (r) {
        const idx = findLinkedTxnIndexForReceipt(window.transactions, r);
        if (idx >= 0) {
          const existing = window.transactions[idx];
          const rid = String(r.id || r.sourceReceiptId || '').trim();
          const needsBackfillMeta =
            !existing.sourceReceiptId ||
            !existing.tenantScope ||
            (!existing.paymentMethod && r.paymentMethod) ||
            (!existing.accountName && r.accountName);
          if (needsBackfillMeta) {
            window.transactions[idx] = buildTransactionPayloadFromReceipt(r, existing);
            if (!window.transactions[idx].sourceReceiptId) window.transactions[idx].sourceReceiptId = rid;
            updated += 1;
          } else {
            skipped += 1;
          }
        } else {
          const total = Number(r.totalAmount ?? r.amount ?? ((Number(r.baseRent) || 0) + (Number(r.utilitiesAmount) || 0) + (Number(r.securityDepositAmount) || 0) + (Number(r.vatAmount) || 0)));
          if (!Number.isFinite(total) || total <= 0) {
            skipped += 1;
            return;
          }
          const statusStr = String(r.status || 'Paid').toLowerCase();
          if (statusStr === 'refunded' && !options.includeRefunded) {
            skipped += 1;
            return;
          }
          const built = buildTransactionPayloadFromReceipt(r, null);
          window.transactions.unshift(built);
          inserted += 1;
        }
      });

      if (inserted > 0 || updated > 0) {
        if (typeof window.saveTransactionsDatabase === 'function') window.saveTransactionsDatabase();
        if (!rentalIsDemo() && window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
          candidates.forEach(function (r) {
            const i = findLinkedTxnIndexForReceipt(window.transactions, r);
            if (i >= 0) window.ForecasterSupabase.upsertTransaction(window.transactions[i]);
          });
        }
        if ((options.forceRender || !options.silent) && typeof window.renderAllViews === 'function') {
          window.renderAllViews();
        }
      }
      return { inserted, updated, skipped, totalChecked: candidates.length };
    } finally {
      _reconcilingReceipts = false;
    }
  };

  window.handleRentalPaymentSubmit = function(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (_rentalPaySubmitting) return;
    if (rentalIsViewerReadOnly()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot record rental payments.', 'error');
      return;
    }

    const submitBtn = document.getElementById('rental-payment-submit-btn');
    _rentalPaySubmitting = true;
    if (submitBtn) submitBtn.disabled = true;

    try {
      const contractId = document.getElementById('rental-pay-contract-id')?.value || '';
      const c = contractId ? rentalContracts.find(x => x.id === contractId) : null;
      const ctx = c || _rentalPayContext;

      const typeRadio = document.querySelector('input[name="rental-pay-type"]:checked');
      const requestedTypeRaw = typeRadio ? typeRadio.value : 'income';
      const profileRole = rentalNormalizeProfileRole((typeof window.getPropertyRole === 'function') ? window.getPropertyRole() : 'landlord');
      const contractRole = c ? rentalNormalizeContractRole(c.contractRole) : '';

      let effectiveRole = 'landlord';
      if (profileRole === 'tenant') {
        effectiveRole = 'tenant';
      } else if (profileRole === 'landlord') {
        effectiveRole = 'landlord';
      } else {
        // Account profile mode === "both": per-contract role when specified, otherwise requested radio type
        effectiveRole = contractRole || (requestedTypeRaw === 'expense' ? 'tenant' : 'landlord');
      }
      const requestedType = requestedTypeRaw === 'expense'
        ? 'expense'
        : (requestedTypeRaw === 'income' ? 'income' : (effectiveRole === 'tenant' ? 'expense' : 'income'));

      const rawAmountVal = document.getElementById('rental-pay-amount')?.value;
      const parsedAmount = rentalFiniteNumber(rawAmountVal, 0.01, 1e12);
      if (parsedAmount === null) {
        if (typeof window.triggerToast === 'function') window.triggerToast('Please provide a valid finite payment amount.', 'error');
        return;
      }
      const amount = Math.round(parsedAmount * 100) / 100;
      const date = document.getElementById('rental-pay-date')?.value || formatLocalDateYMD(rentalToday());
      const accountId = document.getElementById('rental-pay-account')?.value || '';
      const rawPayMethod = document.getElementById('rental-pay-method')?.value || 'Cash';
      const rawCustomMethod = document.getElementById('rental-pay-method-custom')?.value || '';
      const paymentMethod = normalizeRentalPaymentMethod(rawPayMethod, rawCustomMethod);
      const rawTenantScope = String(document.getElementById('rental-pay-tenant-scope')?.value || 'external').trim().toLowerCase();
      const tenantScope = (rawTenantScope === 'same_workspace' || rawTenantScope === 'another_workspace' || rawTenantScope === 'external') ? rawTenantScope : 'external';
      const sourceWorkspaceId = tenantScope === 'another_workspace' ? rentalSanitizeText(document.getElementById('rental-pay-source-workspace-id')?.value || '', 80) : '';
      const sourceWorkspaceName = tenantScope === 'another_workspace' ? rentalSanitizeText(document.getElementById('rental-pay-source-workspace-name')?.value || '', 120) : '';
      const externalTenantRef = tenantScope === 'external' ? rentalSanitizeText(document.getElementById('rental-pay-external-ref')?.value || '', 120) : '';
      const rawSubcat = String(document.getElementById('rental-pay-subcategory')?.value || '').trim();
      const defaultExpSubcat = profileRole === 'landlord' ? 'Building Maintenance' : 'Monthly Lease';
      const resolvedSubcat = requestedType === 'income'
        ? (rawSubcat && rawSubcat !== 'Monthly Lease' && rawSubcat !== 'Lease Amount' ? rawSubcat : 'Monthly Rent')
        : (rawSubcat && rawSubcat !== 'Monthly Rent' ? (rawSubcat === 'Lease Amount' ? 'Monthly Lease' : rawSubcat) : defaultExpSubcat);
      const isSecurityDeposit = resolvedSubcat === 'Security Deposit';
      const isPropertyUpkeepExpense = requestedType === 'expense' && (resolvedSubcat === 'Building Maintenance' || resolvedSubcat === 'Parking Space');

      const defaultDescPrefix = isSecurityDeposit ? 'Security Deposit' : 'Rent Payment';
      const desc = rentalSanitizeText(
        document.getElementById('rental-pay-desc')?.value || `${defaultDescPrefix} (${ctx ? (ctx.tenantName || ctx.property) : ''})`,
        260
      );
      const nextDueRaw = (document.getElementById('rental-pay-next-due')?.value || '').trim();
      const issueReceipt = true;

      const modTaxCfg = getRentalModuleTaxSettings();
      const payTaxRateEl = document.getElementById('rental-pay-tax-rate');
      const payTaxPaidByEl = document.getElementById('rental-pay-tax-paid-by');
      const hasExplicitPayTaxRate = Boolean(payTaxRateEl && payTaxRateEl.value !== '');

      const matchedUnit = findMatchedPropertyUnit(c, ctx);
      const isDepositTaxable = isSecurityDeposit && Boolean(
        (ctx && ctx.taxableDeposit) || resolveRentalDepositTaxable(c, matchedUnit)
      );

      let resolvedTaxRate = 0;
      if (isSecurityDeposit && !isDepositTaxable && !_rentalPayTaxRateUserTouched) {
        resolvedTaxRate = 0;
      } else if (hasExplicitPayTaxRate) {
        const parsedTax = rentalFiniteNumber(payTaxRateEl.value, 0, 100);
        if (parsedTax === null) {
          if (typeof window.triggerToast === 'function') window.triggerToast('Tax percentage must be between 0 and 100.', 'error');
          return;
        }
        resolvedTaxRate = Math.round(parsedTax * 100) / 100;
      } else if (!isSecurityDeposit) {
        resolvedTaxRate = (c && c.taxRate !== undefined)
          ? rentalClampTaxRate(c.taxRate)
          : ((ctx && ctx.taxRate !== undefined) ? rentalClampTaxRate(ctx.taxRate) : modTaxCfg.taxRate);
      }

      const resolvedTaxPaidBy = (payTaxPaidByEl && payTaxPaidByEl.value)
        ? rentalNormalizeTaxPaidBy(payTaxPaidByEl.value, modTaxCfg.taxPaidBy)
        : ((c && c.taxPaidBy)
          ? rentalNormalizeTaxPaidBy(c.taxPaidBy, modTaxCfg.taxPaidBy)
          : ((ctx && ctx.taxPaidBy) ? rentalNormalizeTaxPaidBy(ctx.taxPaidBy, modTaxCfg.taxPaidBy) : modTaxCfg.taxPaidBy));

      const calculatedTax = calculateRentalTax(amount, resolvedTaxRate);
      const shouldCreateTaxTxn = !isPropertyUpkeepExpense && calculatedTax > 0 && (
        (effectiveRole === 'tenant' && resolvedTaxPaidBy === 'tenant') ||
        (effectiveRole === 'landlord' && resolvedTaxPaidBy === 'landlord')
      );

      const classified = (typeof window.classifyFinancialTransaction === 'function')
        ? window.classifyFinancialTransaction({
            role: effectiveRole,
            registrationMethod: 'rental_contract',
            type: requestedType,
            manualSubcategory: resolvedSubcat
          })
        : {
            type: requestedType,
            category: requestedType === 'income' ? 'Rental Income' : 'Rent',
            subcategory: resolvedSubcat,
            icon: '🏠'
          };

      // Guarantee Security Deposit subcategory stays exact in the Transactions ledger
      const finalSubcategory = isSecurityDeposit ? 'Security Deposit' : (classified.subcategory || resolvedSubcat);
      const receiptId = issueReceipt ? rentalUid('rcp') : '';
      const txId = issueReceipt ? `tx_${receiptId}` : rentalUid('tx_rent');
      const rentalGroupId = shouldCreateTaxTxn ? rentalUid('rntg') : '';
      const rawCovStart = extractReceiptCoverageYM(document.getElementById('rental-pay-coverage-start')?.value || '');
      const rawCovEnd = extractReceiptCoverageYM(document.getElementById('rental-pay-coverage-end')?.value || '');
      const rawCovMode = String(document.getElementById('rental-pay-coverage-mode')?.value || 'auto').trim();
      const coverageStart = rawCovStart || deriveDefaultCoveragePeriod(c, date, txId);
      const coverageEnd = (rawCovEnd && coverageStart && rawCovEnd >= coverageStart) ? rawCovEnd : coverageStart;
      const coverageMonthCount = countReceiptCoverageMonths(coverageStart, coverageEnd);
      const coverageMode = inferReceiptCoverageMode(date, coverageStart, rawCovMode === 'auto' ? '' : rawCovMode, c && c.billingMode);
      const rentalTerm = normalizeReceiptRentalTerm((c && c.frequency) || 'Monthly', coverageMonthCount);
      const billingPeriod = coverageStart;

      const isMonthlyRentalIncome = classified.type === 'income' && !isSecurityDeposit;
      const baseMonthlyRent = isMonthlyRentalIncome
        ? clampMoney2((c && c.rentAmount) || (ctx && ctx.rentAmount) || (matchedUnit && matchedUnit.monthlyRent) || amount)
        : amount;
      const priorPaidInPeriod = isMonthlyRentalIncome
        ? computePriorPaidInBillingMonth(c, billingPeriod, txId)
        : 0;
      const receiptStatusInfo = isMonthlyRentalIncome
        ? computeReceiptFinancialStatus({
            baseMonthlyRent,
            taxRate: resolvedTaxRate,
            taxPaidBy: resolvedTaxPaidBy,
            paidAmount: amount,
            priorPaidAmount: priorPaidInPeriod
          })
        : null;
      const receiptSerial = isMonthlyRentalIncome
        ? generateUniqueReceiptSerial(date, txId)
        : '';
      const rentalTypeVal = sanitizeReceiptText(
        (c && (c.rentalType || c.unitType)) || (matchedUnit && matchedUnit.unitType) || '',
        60
      );
      const landlordNameSnap = resolveLandlordDisplayName('en', c, matchedUnit);
      const landlordNameARSnap = resolveLandlordDisplayName('ar', c, matchedUnit);
      const propSnapEN = resolveReceiptPropertyDisplayName('en', c, matchedUnit, ctx, null);
      const propSnapAR = resolveReceiptPropertyDisplayName('ar', c, matchedUnit, ctx, null);
      const tenantNameENSnap = resolveReceiptTenantDisplayName('en', c, ctx, null, false);
      const tenantNameARSnap = resolveReceiptTenantDisplayName('ar', c, ctx, null, false);
      const accountNameENSnap = resolveReceiptAccountName(accountId, '', 'en');
      const accountNameARSnap = resolveReceiptAccountName(accountId, '', 'ar');
      const defaultNotesENSnap = isSecurityDeposit
        ? `Security Deposit - ${tenantNameENSnap || propSnapEN.rawName || ''}`.replace(/\s*-\s*$/, '')
        : `Rent Payment - ${tenantNameENSnap || propSnapEN.rawName || ''}`.replace(/\s*-\s*$/, '');
      const defaultNotesARSnap = isSecurityDeposit
        ? `سداد مبلغ التأمين - ${tenantNameARSnap || propSnapAR.rawName || ''}`.replace(/\s*-\s*$/, '')
        : `سداد إيجار شهري - ${tenantNameARSnap || propSnapAR.rawName || ''}`.replace(/\s*-\s*$/, '');
      const notesENSnap = resolveLocalizedNotes({
        notesEN: (ctx && ctx.notesEN) || defaultNotesENSnap,
        description: desc
      }, 'en');
      const notesARSnap = resolveLocalizedNotes({
        notesAR: (ctx && ctx.notesAR) || '',
        description: desc,
        fallbackSubject: tenantNameARSnap || propSnapAR.rawName
      }, 'ar') || defaultNotesARSnap;
      const contractFieldsSnap = extractReceiptContractFields(c);
      const dualReceiptNumber = receiptSerial || `PI-${date.slice(0, 7).replace('-', '')}-${(receiptId || txId).slice(-4).toUpperCase()}`;
      const dualReceiptModel = (issueReceipt || isMonthlyRentalIncome)
        ? buildRentalReceiptModel({
            contract: c || null,
            unit: matchedUnit || null,
            payment: {
              id: receiptId || txId,
              receiptSerial: dualReceiptNumber,
              date,
              billingPeriod,
              coverageStart,
              coverageEnd,
              coverageMode,
              rentalTerm,
              amount,
              baseMonthlyRent: isMonthlyRentalIncome ? receiptStatusInfo.baseMonthlyRent : amount,
              taxRate: isMonthlyRentalIncome ? receiptStatusInfo.taxRate : (shouldCreateTaxTxn ? resolvedTaxRate : 0),
              taxPaidBy: resolvedTaxPaidBy,
              totalDue: isMonthlyRentalIncome ? receiptStatusInfo.totalDue : amount,
              priorPaidAmount: priorPaidInPeriod,
              paymentMethod,
              subcategory: finalSubcategory || 'Monthly Rent',
              paymentKind: isSecurityDeposit ? 'security_deposit' : 'rent',
              rentalRole: effectiveRole,
              accountId,
              accountName: accountNameENSnap,
              propertyId: (ctx && ctx.propertyId) || '',
              propertyNameEN: propSnapEN.rawName,
              propertyNameAR: propSnapAR.rawName,
              unitCode: propSnapEN.unitCode,
              rentalType: rentalTypeVal,
              landlordNameEN: landlordNameSnap,
              landlordNameAR: landlordNameARSnap,
              tenantNameEN: tenantNameENSnap,
              tenantNameAR: tenantNameARSnap,
              tenantPhone: (ctx && ctx.phone) || (c && c.phone) || '',
              description: desc,
              notesEN: notesENSnap,
              notesAR: notesARSnap,
              contractFields: contractFieldsSnap
            }
          })
        : null;
      const dualReceiptPayloads = dualReceiptModel ? dualReceiptModel.receiptPayloads : null;

      const entry = {
        id: txId,
        date: date,
        category: classified.category,
        subcategory: finalSubcategory,
        icon: isSecurityDeposit ? '🔒' : classified.icon,
        amount: amount,
        description: desc,
        type: classified.type,
        accountId: accountId,
        paymentMethodId: accountId,
        paymentMethod: paymentMethod,
        ...(accountNameENSnap ? { accountName: accountNameENSnap, paymentAccount: accountNameENSnap } : {}),
        tenantScope,
        incomingScope: tenantScope,
        ...(tenantScope === 'same_workspace' ? { isInternalTransfer: true, excludeFromIncomeTotals: true } : {}),
        ...(sourceWorkspaceId ? { sourceWorkspaceId } : {}),
        ...(sourceWorkspaceName ? { sourceWorkspaceName } : {}),
        ...(externalTenantRef ? { externalTenantRef } : {}),
        contractId: contractId || null,
        billingPeriod: billingPeriod,
        coverageStart,
        coverageEnd,
        coverageMode,
        rentalTerm,
        rentalRole: effectiveRole,
        taxRate: resolvedTaxRate,
        taxPaidBy: resolvedTaxPaidBy,
        taxAmount: shouldCreateTaxTxn ? calculatedTax : 0,
        ...(isMonthlyRentalIncome ? {
          receiptSerial,
          receiptPayloads: dualReceiptPayloads,
          receiptMeta: {
            serial: receiptSerial,
            coverageStart,
            coverageEnd,
            coverageMode,
            rentalTerm,
            paymentMethod,
            paymentType: finalSubcategory || 'Monthly Rent',
            rentalRole: effectiveRole,
            accountId,
            accountName: accountNameENSnap,
            accountNameAR: accountNameARSnap,
            baseMonthlyRent: receiptStatusInfo.baseMonthlyRent,
            taxRate: receiptStatusInfo.taxRate,
            taxPaidBy: receiptStatusInfo.taxPaidBy,
            taxAmount: receiptStatusInfo.taxAmount,
            totalDue: receiptStatusInfo.totalDue,
            paidAmount: amount,
            priorPaidAmount: priorPaidInPeriod,
            remainingBalance: receiptStatusInfo.remainingBalance,
            statusKey: receiptStatusInfo.statusKey,
            propertyName: propSnapEN.rawName,
            propertyNameEN: propSnapEN.rawName,
            propertyNameAR: propSnapAR.rawName,
            unitCode: propSnapEN.unitCode,
            rentalType: rentalTypeVal,
            tenantName: tenantNameENSnap,
            tenantNameEN: tenantNameENSnap,
            tenantNameAR: tenantNameARSnap,
            tenantPhone: (ctx && ctx.phone) || '',
            landlordName: landlordNameSnap,
            landlordNameEN: landlordNameSnap,
            landlordNameAR: landlordNameARSnap,
            notes: desc,
            notesEN: notesENSnap,
            notesAR: notesARSnap,
            ...(contractFieldsSnap ? { contractFields: contractFieldsSnap } : {}),
            ...(dualReceiptPayloads ? { payloads: dualReceiptPayloads } : {})
          }
        } : {}),
        ...(rentalGroupId ? { rentalGroupId } : {}),
        ...(ctx && ctx.propertyId ? { propertyId: ctx.propertyId } : {}),
        ...(receiptId ? { receiptId: receiptId, sourceReceiptId: receiptId, linkedTransactionId: txId } : {})
      };

      if (typeof window.normalizeTransactionPaymentAccount === 'function') {
        window.normalizeTransactionPaymentAccount(entry);
      }

      let taxEntry = null;
      if (shouldCreateTaxTxn) {
        taxEntry = buildRentalTaxTransactionEntry({
          date: date,
          taxAmount: calculatedTax,
          taxRate: resolvedTaxRate,
          taxPaidBy: resolvedTaxPaidBy,
          effectiveRole: effectiveRole,
          accountId: accountId,
          contractId: contractId || null,
          propertyId: (ctx && ctx.propertyId) || '',
          propertyLabel: (ctx && (ctx.property || ctx.tenantName)) || 'Contract',
          tenantName: (ctx && ctx.tenantName) || '',
          rentalGroupId: rentalGroupId,
          linkedMainTxnId: txId
        });
      }

      upsertRentalTransactionInLedger(entry);
      if (taxEntry) {
        if (!Array.isArray(window.transactions)) window.transactions = [];
        window.transactions.push(taxEntry);
        window._lastAddedTxnId = txId;
      }

      if (typeof window.saveTransactionsDatabase === 'function') {
        window.saveTransactionsDatabase();
      }
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
        window.ForecasterSupabase.upsertTransaction(entry);
        if (taxEntry) window.ForecasterSupabase.upsertTransaction(taxEntry);
      }

      if (issueReceipt) {
        const receiptNumber = dualReceiptNumber;
        const receiptPayload = {
          id: receiptId,
          receiptNumber,
          propertyId: (ctx && ctx.propertyId) || '',
          propertyNameEN: propSnapEN.rawName || 'Rental Property',
          propertyNameAR: propSnapAR.rawName || 'وحدة عقارية',
          unitCode: propSnapEN.unitCode || 'RENT',
          tenantName: tenantNameENSnap || 'Tenant',
          tenantNameEN: tenantNameENSnap || 'Tenant',
          tenantNameAR: tenantNameARSnap || 'المستأجر',
          tenantPhone: (ctx && ctx.phone) || '',
          tenantEmail: (ctx && ctx.email) || '',
          paymentDate: date,
          billingPeriod: billingPeriod,
          coverageStart,
          coverageEnd,
          coverageMode,
          rentalTerm,
          category: finalSubcategory || 'Monthly Rent',
          paymentMethod: paymentMethod || 'Cash',
          rentalRole: effectiveRole,
          accountName: accountNameENSnap,
          baseRent: isSecurityDeposit ? 0 : amount,
          utilitiesAmount: 0,
          securityDepositAmount: isSecurityDeposit ? amount : 0,
          vatRate: shouldCreateTaxTxn ? resolvedTaxRate : 0,
          vatAmount: shouldCreateTaxTxn ? calculatedTax : 0,
          totalAmount: amount,
          currency: 'EGP',
          status: receiptStatusInfo && receiptStatusInfo.statusKey === 'partial' ? 'Partial' : 'Paid',
          notesEN: notesENSnap,
          notesAR: notesARSnap,
          bilingual: true,
          languages: ['en', 'ar'],
          ...(dualReceiptPayloads ? {
            localizedPayloads: dualReceiptPayloads,
            payloadEN: dualReceiptPayloads.en,
            payloadAR: dualReceiptPayloads.ar
          } : {}),
          accountId: accountId || '',
          paymentMethodId: accountId || '',
          accountName: accountNameENSnap,
          accountNameAR: accountNameARSnap,
          tenantScope,
          ...(sourceWorkspaceId ? { sourceWorkspaceId } : {}),
          ...(sourceWorkspaceName ? { sourceWorkspaceName } : {}),
          ...(externalTenantRef ? { externalTenantRef } : {}),
          sourceReceiptId: receiptId,
          taxPaidBy: resolvedTaxPaidBy,
          ...(taxEntry && taxEntry.id ? { taxTransactionId: taxEntry.id } : {}),
          ...(rentalGroupId ? { rentalGroupId } : {}),
          contractId: contractId || null,
          linkedTransactionId: txId
        };

        if (rentalIsDemo()) {
          if (window.__forecasterRentalEmbed && typeof window.__forecasterRentalEmbed.addDemoReceipt === 'function') {
            window.__forecasterRentalEmbed.addDemoReceipt(receiptPayload);
          } else if (window.ForecasterReceiptStore && typeof window.ForecasterReceiptStore.upsertLocalReceipt === 'function') {
            window.ForecasterReceiptStore.upsertLocalReceipt(
              Object.assign({}, receiptPayload, { syncPending: false }),
              'demo_local_session',
              'demo@example.invalid',
              true
            );
            dispatchRentalWorkspaceRefresh();
          }
        } else {
          let scopeUserId = '';
          let scopeEmail = '';
          try {
            const rawAuthUser = window.localStorage ? window.localStorage.getItem('forecaster_auth_user') : null;
            const parsedAuthUser = rawAuthUser ? JSON.parse(rawAuthUser) : null;
            scopeUserId = (parsedAuthUser && parsedAuthUser.id) ? String(parsedAuthUser.id) : '';
            scopeEmail = (parsedAuthUser && parsedAuthUser.email) ? String(parsedAuthUser.email) : '';
          } catch (_) {}
          if (window.ForecasterReceiptStore && typeof window.ForecasterReceiptStore.upsertLocalReceipt === 'function') {
            window.ForecasterReceiptStore.upsertLocalReceipt(
              Object.assign({}, receiptPayload, { syncPending: true }),
              scopeUserId,
              scopeEmail,
              false
            );
            dispatchRentalWorkspaceRefresh();
          }
          void resolveSupabaseBearerToken().then(function (tok) {
            const headers = { 'Content-Type': 'application/json' };
            if (tok) headers.Authorization = `Bearer ${tok}`;
            return fetch('/api/property-suite/receipts', {
              method: 'POST',
              credentials: 'same-origin',
              headers,
              body: JSON.stringify(receiptPayload)
            });
          }).then(function (resp) {
            if (!resp) return;
            if (resp.ok) {
              return resp.json().catch(function () { return null; }).then(function (data) {
                if (data && data.receipt && window.ForecasterReceiptStore && typeof window.ForecasterReceiptStore.upsertLocalReceipt === 'function') {
                  window.ForecasterReceiptStore.upsertLocalReceipt(
                    Object.assign({}, receiptPayload, data.receipt, { syncPending: false }),
                    scopeUserId,
                    scopeEmail,
                    false,
                    receiptPayload.id
                  );
                }
                dispatchRentalWorkspaceRefresh();
              });
            }
            if ((resp.status === 400 || resp.status === 403) && window.ForecasterReceiptStore && typeof window.ForecasterReceiptStore.removeLocalReceipt === 'function') {
              window.ForecasterReceiptStore.removeLocalReceipt(receiptPayload.id, scopeUserId, scopeEmail, false);
              dispatchRentalWorkspaceRefresh();
            }
          }).catch(function () {});
        }
      }

      let savedHistoryItem = null;
      if (c) {
        const resolvedNextDue = (isSecurityDeposit || isPropertyUpkeepExpense)
          ? (nextDueRaw || c.nextPaymentDate || '')
          : (nextDueRaw || advanceDateByFrequency(c.nextPaymentDate || date, c.frequency));
        const historyItem = {
          id: txId,
          receiptId: receiptId || null,
          ...(isMonthlyRentalIncome ? {
            receiptSerial,
            baseMonthlyRent: receiptStatusInfo.baseMonthlyRent,
            totalDue: receiptStatusInfo.totalDue,
            priorPaidAmount: priorPaidInPeriod,
            remainingBalance: receiptStatusInfo.remainingBalance,
            paymentStatus: receiptStatusInfo.statusKey,
            rentalType: rentalTypeVal,
            tenantPhone: (ctx && ctx.phone) || c.phone || '',
            landlordName: landlordNameSnap,
            landlordNameEN: landlordNameSnap,
            landlordNameAR: landlordNameARSnap,
            tenantNameEN: tenantNameENSnap,
            tenantNameAR: tenantNameARSnap,
            propertyNameEN: propSnapEN.rawName,
            propertyNameAR: propSnapAR.rawName,
            accountName: accountNameENSnap,
            notesEN: notesENSnap,
            notesAR: notesARSnap,
            ...(contractFieldsSnap ? { contractFields: contractFieldsSnap } : {}),
            ...(dualReceiptPayloads ? { receiptPayloads: dualReceiptPayloads } : {})
          } : {}),
          date: date,
          amount: amount,
          type: classified.type,
          subcategory: finalSubcategory,
          paymentKind: isSecurityDeposit ? 'security_deposit' : 'rent',
          accountId: accountId,
          paymentMethodId: accountId,
          paymentMethod: paymentMethod,
          description: desc,
          billingPeriod: billingPeriod,
          coverageStart,
          coverageEnd,
          coverageMode,
          rentalTerm,
          rentalRole: effectiveRole,
          taxRate: resolvedTaxRate,
          taxPaidBy: resolvedTaxPaidBy,
          taxAmount: shouldCreateTaxTxn ? calculatedTax : 0,
          taxTransactionId: taxEntry ? taxEntry.id : null,
          rentalGroupId: rentalGroupId || null,
          createdAt: new Date().toISOString()
        };
        savedHistoryItem = historyItem;

        if (rentalIsContributorOnly()) {
          void submitRentalChangeRequest({
            action: 'update',
            targetId: c.id,
            payload: scrubSensitiveRentalRecord({
              id: c.id,
              lastPaidDate: date,
              lastPaidAmount: amount,
              ...(isSecurityDeposit ? { lastDepositPaidDate: date, lastDepositPaidAmount: amount } : {}),
              nextPaymentDate: resolvedNextDue,
              paymentHistoryEntry: historyItem
            }),
            reason: `Contributor payment schedule update (${desc})`
          });
        } else {
          if (!Array.isArray(c.paymentHistory)) c.paymentHistory = [];
          c.paymentHistory = [historyItem, ...c.paymentHistory.filter(h => h && h.id !== txId)].slice(0, 50);
          recomputeContractPaymentSummary(c);
          if (resolvedNextDue) c.nextPaymentDate = resolvedNextDue;
          c.updatedAt = new Date().toISOString();
          saveRentalDatabase();
          if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertRentalContract === 'function') {
            window.ForecasterSupabase.upsertRentalContract(c);
          }
        }
      }

      if (typeof window.closeModal === 'function') window.closeModal();

      if (typeof window.triggerToast === 'function') {
        const prefixLabel = isSecurityDeposit ? 'Security Deposit' : 'Rental payment';
        const taxNote = taxEntry ? ` + EGP ${taxEntry.amount.toLocaleString()} tax split` : '';
        window.triggerToast(
          issueReceipt
            ? `${prefixLabel} of EGP ${amount.toLocaleString()}${taxNote} recorded in Transactions & linked with bilingual receipt (${receiptId})!`
            : `${prefixLabel} of EGP ${amount.toLocaleString()}${taxNote} recorded in Transactions!`,
          'success'
        );
      }

      if (typeof window.renderAllViews === 'function') window.renderAllViews();
      renderRentalManagement();

      if (isMonthlyRentalIncome && typeof window.openRentalReceiptPreviewModal === 'function') {
        try {
          window.openRentalReceiptPreviewModal({
            contract: c || null,
            unit: matchedUnit || null,
            payment: savedHistoryItem || entry,
            transaction: entry
          });
        } catch (_) {}
      }
    } finally {
      _rentalPaySubmitting = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  };

  window.updateRentalPayment = function (contractId, paymentId, updates) {
    if (rentalIsViewerReadOnly()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot edit rental payments.', 'error');
      return null;
    }
    const c = rentalContracts.find(x => x && x.id === contractId);
    if (!c || !Array.isArray(c.paymentHistory)) return null;
    const hIdx = c.paymentHistory.findIndex(h => h && h.id === paymentId);
    if (hIdx < 0) return null;

    const safeUpd = rentalSafeAssign({}, updates || {});
    const histItem = c.paymentHistory[hIdx];
    const nextAmount = safeUpd.amount !== undefined ? rentalFiniteNumber(safeUpd.amount, 0.01, 1e12) : Number(histItem.amount || 0);
    if (nextAmount === null || nextAmount <= 0) return null;

    const roundedAmt = Math.round(nextAmount * 100) / 100;
    const nextDate = safeUpd.date || histItem.date || fpLocalDateKey();
    const nextAcc = safeUpd.accountId !== undefined ? String(safeUpd.accountId || '') : (histItem.paymentMethodId || histItem.accountId || '');
    const nextDesc = safeUpd.description !== undefined ? rentalSanitizeText(safeUpd.description, 260) : (histItem.description || '');
    const nextSubcat = safeUpd.subcategory || histItem.subcategory || 'Monthly Rent';
    const nextTaxRate = safeUpd.taxRate !== undefined ? rentalClampTaxRate(safeUpd.taxRate) : rentalClampTaxRate(histItem.taxRate !== undefined ? histItem.taxRate : c.taxRate);
    const nextTaxPaidBy = safeUpd.taxPaidBy !== undefined ? rentalNormalizeTaxPaidBy(safeUpd.taxPaidBy) : rentalNormalizeTaxPaidBy(histItem.taxPaidBy || c.taxPaidBy || 'landlord');
    const effectiveRole = rentalNormalizeContractRole(histItem.rentalRole || c.contractRole) || (histItem.type === 'expense' ? 'tenant' : 'landlord');

    const newTaxAmount = (histItem.paymentKind === 'security_deposit' && safeUpd.taxRate === undefined)
      ? 0
      : calculateRentalTax(roundedAmt, nextTaxRate);
    const shouldHaveTaxTxn = newTaxAmount > 0 && (
      (effectiveRole === 'tenant' && nextTaxPaidBy === 'tenant') ||
      (effectiveRole === 'landlord' && nextTaxPaidBy === 'landlord')
    );

    if (!Array.isArray(window.transactions)) window.transactions = [];
    const mainTxn = window.transactions.find(t => t && t.id === paymentId);
    const existingTaxIdx = window.transactions.findIndex(t =>
      t && t.isRentalTax && (
        (histItem.taxTransactionId && t.id === histItem.taxTransactionId) ||
        t.linkedMainTxnId === paymentId ||
        (histItem.rentalGroupId && t.rentalGroupId === histItem.rentalGroupId)
      )
    );

    let rentalGroupId = histItem.rentalGroupId || (mainTxn && mainTxn.rentalGroupId) || (shouldHaveTaxTxn ? rentalUid('rntg') : '');
    let nextTaxTxnId = null;

    if (shouldHaveTaxTxn) {
      if (existingTaxIdx >= 0) {
        const taxTxn = window.transactions[existingTaxIdx];
        taxTxn.date = nextDate;
        taxTxn.amount = newTaxAmount;
        taxTxn.accountId = nextAcc;
        taxTxn.paymentMethodId = nextAcc;
        taxTxn.taxRate = nextTaxRate;
        taxTxn.taxPaidBy = nextTaxPaidBy;
        taxTxn.billingPeriod = String(nextDate).slice(0, 7);
        taxTxn.rentalGroupId = rentalGroupId;
        taxTxn.description = rentalSanitizeText(`Rental Tax (${nextTaxRate}%) — ${c.property || c.tenantName || 'Contract'} (${String(nextDate).slice(0, 7)})`, 260);
        if (typeof window.normalizeTransactionPaymentAccount === 'function') window.normalizeTransactionPaymentAccount(taxTxn);
        nextTaxTxnId = taxTxn.id;
        if (!rentalIsDemo() && window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
          window.ForecasterSupabase.upsertTransaction(taxTxn);
        }
      } else {
        const createdTax = buildRentalTaxTransactionEntry({
          date: nextDate,
          taxAmount: newTaxAmount,
          taxRate: nextTaxRate,
          taxPaidBy: nextTaxPaidBy,
          effectiveRole,
          accountId: nextAcc,
          contractId: c.id,
          propertyId: c.propertyId || '',
          propertyLabel: c.property || c.tenantName || 'Contract',
          tenantName: c.tenantName || '',
          rentalGroupId,
          linkedMainTxnId: paymentId
        });
        window.transactions.push(createdTax);
        nextTaxTxnId = createdTax.id;
        if (!rentalIsDemo() && window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
          window.ForecasterSupabase.upsertTransaction(createdTax);
        }
      }
    } else if (existingTaxIdx >= 0) {
      const removedTax = window.transactions.splice(existingTaxIdx, 1)[0];
      rentalGroupId = '';
      if (removedTax && !rentalIsDemo()) {
        if (window.ForecasterStorageLifecycle) {
          if (typeof window.ForecasterStorageLifecycle.markPendingReversal === 'function') window.ForecasterStorageLifecycle.markPendingReversal('txn', removedTax.id);
          if (typeof window.ForecasterStorageLifecycle.recordDeletedIds === 'function') window.ForecasterStorageLifecycle.recordDeletedIds('txn', [removedTax.id]);
        }
        if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransaction === 'function') {
          window.ForecasterSupabase.deleteTransaction(removedTax.id);
        }
      }
    }

    if (mainTxn) {
      mainTxn.date = nextDate;
      mainTxn.amount = roundedAmt;
      mainTxn.accountId = nextAcc;
      mainTxn.paymentMethodId = nextAcc;
      mainTxn.description = nextDesc;
      mainTxn.subcategory = nextSubcat;
      mainTxn.billingPeriod = mainTxn.coverageStart || mainTxn.billingPeriod || String(nextDate).slice(0, 7);
      mainTxn.taxRate = nextTaxRate;
      mainTxn.taxPaidBy = nextTaxPaidBy;
      mainTxn.taxAmount = shouldHaveTaxTxn ? newTaxAmount : 0;
      if (rentalGroupId) mainTxn.rentalGroupId = rentalGroupId;
      else delete mainTxn.rentalGroupId;
      if (typeof window.normalizeTransactionPaymentAccount === 'function') window.normalizeTransactionPaymentAccount(mainTxn);
      if (!rentalIsDemo() && window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
        window.ForecasterSupabase.upsertTransaction(mainTxn);
      }
    }

    c.paymentHistory[hIdx] = rentalSafeAssign({}, histItem, {
      date: nextDate,
      amount: roundedAmt,
      accountId: nextAcc,
      paymentMethodId: nextAcc,
      description: nextDesc,
      subcategory: nextSubcat,
      billingPeriod: histItem.coverageStart || histItem.billingPeriod || String(nextDate).slice(0, 7),
      taxRate: nextTaxRate,
      taxPaidBy: nextTaxPaidBy,
      taxAmount: shouldHaveTaxTxn ? newTaxAmount : 0,
      taxTransactionId: nextTaxTxnId,
      rentalGroupId: rentalGroupId || null,
      updatedAt: new Date().toISOString()
    });
    recomputeContractPaymentSummary(c);
    c.updatedAt = new Date().toISOString();

    if (histItem.receiptId && window.ForecasterReceiptStore && typeof window.ForecasterReceiptStore.upsertLocalReceipt === 'function') {
      try {
        const sc = getLocalAuthScopeForReceipt();
        const existingRecs = typeof window.ForecasterReceiptStore.loadLocalReceipts === 'function'
          ? window.ForecasterReceiptStore.loadLocalReceipts(sc.userId, sc.email, sc.isDemo)
          : [];
        const matchedRec = Array.isArray(existingRecs) ? existingRecs.find(r => r && r.id === histItem.receiptId) : null;
        if (matchedRec) {
          const matchedAcc = Array.isArray(window.accounts) ? window.accounts.find(a => a && a.id === nextAcc) : null;
          window.ForecasterReceiptStore.upsertLocalReceipt(
            Object.assign({}, matchedRec, {
              paymentDate: nextDate,
              accountId: nextAcc,
              paymentMethodId: nextAcc,
              ...(matchedAcc ? { accountName: matchedAcc.label || matchedAcc.name || matchedRec.accountName } : {}),
              baseRent: histItem.paymentKind === 'security_deposit' ? 0 : roundedAmt,
              securityDepositAmount: histItem.paymentKind === 'security_deposit' ? roundedAmt : 0,
              vatRate: shouldHaveTaxTxn ? nextTaxRate : 0,
              vatAmount: shouldHaveTaxTxn ? newTaxAmount : 0,
              totalAmount: roundedAmt,
              taxPaidBy: nextTaxPaidBy,
              sourceReceiptId: histItem.receiptId,
              linkedTransactionId: paymentId,
              updatedAt: new Date().toISOString()
            }),
            sc.userId, sc.email, sc.isDemo
          );
          dispatchRentalWorkspaceRefresh();
        }
      } catch (_) {}
    }
    if (typeof window.saveTransactionsDatabase === 'function') window.saveTransactionsDatabase();
    saveRentalDatabase();
    if (!rentalIsDemo() && window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertRentalContract === 'function') {
      window.ForecasterSupabase.upsertRentalContract(c);
    }
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
    renderRentalManagement();
    return { contract: c, payment: c.paymentHistory[hIdx], mainTxn };
  };
  window.editRentalPayment = window.updateRentalPayment;

  window.deleteRentalPayment = function (contractId, paymentId) {
    if (rentalIsViewerReadOnly()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot delete rental payments.', 'error');
      return false;
    }
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canDeleteOrRestore === 'function' && !window.ForecasterAuth.canDeleteOrRestore()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Restricted: Owner or Manager role required to delete rental payments.', 'error');
      return false;
    }
    const c = rentalContracts.find(x => x && x.id === contractId);
    if (!c) return false;
    const histItem = Array.isArray(c.paymentHistory) ? c.paymentHistory.find(h => h && h.id === paymentId) : null;
    const idsToDelete = new Set([paymentId]);
    if (histItem && histItem.taxTransactionId) idsToDelete.add(histItem.taxTransactionId);

    if (Array.isArray(window.transactions)) {
      window.transactions.forEach(t => {
        if (!t) return;
        if (t.id === paymentId || t.linkedMainTxnId === paymentId || (histItem && histItem.rentalGroupId && t.rentalGroupId === histItem.rentalGroupId)) {
          idsToDelete.add(t.id);
        }
      });
      window.transactions = window.transactions.filter(t => t && !idsToDelete.has(t.id));
      if (typeof window.saveTransactionsDatabase === 'function') window.saveTransactionsDatabase();
    }

    if (!rentalIsDemo()) {
      if (window.ForecasterStorageLifecycle) {
        if (typeof window.ForecasterStorageLifecycle.markPendingReversal === 'function') {
          idsToDelete.forEach(delId => window.ForecasterStorageLifecycle.markPendingReversal('txn', delId));
        }
        if (typeof window.ForecasterStorageLifecycle.recordDeletedIds === 'function') {
          window.ForecasterStorageLifecycle.recordDeletedIds('txn', Array.from(idsToDelete));
        }
      }
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransaction === 'function') {
        idsToDelete.forEach(delId => window.ForecasterSupabase.deleteTransaction(delId));
      }
    }

    if (Array.isArray(c.paymentHistory)) {
      c.paymentHistory = c.paymentHistory.filter(h => h && h.id !== paymentId);
      recomputeContractPaymentSummary(c);
      c.updatedAt = new Date().toISOString();
      saveRentalDatabase();
      if (!rentalIsDemo() && window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertRentalContract === 'function') {
        window.ForecasterSupabase.upsertRentalContract(c);
      }
    }

    if (histItem && histItem.receiptId && window.ForecasterReceiptStore && typeof window.ForecasterReceiptStore.removeLocalReceipt === 'function') {
      try {
        const sc = getLocalAuthScopeForReceipt();
        window.ForecasterReceiptStore.removeLocalReceipt(histItem.receiptId, sc.userId, sc.email, sc.isDemo);
        dispatchRentalWorkspaceRefresh();
      } catch (_) {}
    }

    if (typeof window.renderAllViews === 'function') window.renderAllViews();
    renderRentalManagement();
    return true;
  };

  window.syncRentalPaymentOnTransactionEdit = function (txn) {
    if (!txn || typeof txn !== 'object' || !Array.isArray(rentalContracts)) return;
    let contractChanged = false;

    if (txn.isRentalTax && txn.linkedMainTxnId) {
      rentalContracts.forEach(c => {
        if (!c || !Array.isArray(c.paymentHistory)) return;
        const h = c.paymentHistory.find(item => item && (item.id === txn.linkedMainTxnId || item.taxTransactionId === txn.id));
        if (h) {
          h.taxAmount = Math.round(Number(txn.amount || 0) * 100) / 100;
          contractChanged = true;
        }
      });
    } else if (txn.contractId) {
      const c = rentalContracts.find(x => x && x.id === txn.contractId);
      if (c && Array.isArray(c.paymentHistory)) {
        const h = c.paymentHistory.find(item => item && item.id === txn.id);
        if (h) {
          h.date = txn.date;
          h.amount = Math.round(Number(txn.amount || 0) * 100) / 100;
          h.accountId = txn.accountId || '';
          h.paymentMethodId = txn.paymentMethodId || txn.accountId || '';
          h.description = txn.description || h.description;
          h.subcategory = txn.subcategory || h.subcategory;
          h.billingPeriod = txn.coverageStart || h.coverageStart || txn.billingPeriod || h.billingPeriod || String(txn.date || '').slice(0, 7);

          // Recalculate companion rental tax transaction if contract/payment has taxRate
          const taxRate = rentalClampTaxRate(txn.taxRate !== undefined ? txn.taxRate : (h.taxRate !== undefined ? h.taxRate : c.taxRate));
          const taxPaidBy = rentalNormalizeTaxPaidBy(txn.taxPaidBy || h.taxPaidBy || c.taxPaidBy || 'landlord');
          const effectiveRole = rentalNormalizeContractRole(txn.rentalRole || h.rentalRole || c.contractRole) || (txn.type === 'expense' ? 'tenant' : 'landlord');
          const isDeposit = h.paymentKind === 'security_deposit' || h.subcategory === 'Security Deposit';
          const newTaxAmount = isDeposit ? 0 : calculateRentalTax(h.amount, taxRate);
          const shouldHaveTax = newTaxAmount > 0 && ((effectiveRole === 'tenant' && taxPaidBy === 'tenant') || (effectiveRole === 'landlord' && taxPaidBy === 'landlord'));

          if (Array.isArray(window.transactions)) {
            const taxIdx = window.transactions.findIndex(t => t && t.isRentalTax && (t.linkedMainTxnId === txn.id || (txn.rentalGroupId && t.rentalGroupId === txn.rentalGroupId)));
            if (shouldHaveTax && taxIdx >= 0) {
              const tTxn = window.transactions[taxIdx];
              tTxn.date = txn.date;
              tTxn.amount = newTaxAmount;
              tTxn.accountId = txn.accountId || '';
              tTxn.paymentMethodId = txn.paymentMethodId || txn.accountId || '';
              tTxn.billingPeriod = h.billingPeriod;
              tTxn.description = rentalSanitizeText(`Rental Tax (${taxRate}%) — ${c.property || c.tenantName || 'Contract'} (${h.billingPeriod})`, 260);
              h.taxAmount = newTaxAmount;
              txn.taxAmount = newTaxAmount;
              if (!rentalIsDemo() && window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
                window.ForecasterSupabase.upsertTransaction(tTxn);
              }
            } else if (!shouldHaveTax && taxIdx >= 0) {
              const removed = window.transactions.splice(taxIdx, 1)[0];
              h.taxAmount = 0;
              h.taxTransactionId = null;
              txn.taxAmount = 0;
              delete txn.rentalGroupId;
              if (removed && !rentalIsDemo() && window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransaction === 'function') {
                window.ForecasterSupabase.deleteTransaction(removed.id);
              }
            }
          }

          recomputeContractPaymentSummary(c);
          c.updatedAt = new Date().toISOString();
          contractChanged = true;
          if (!rentalIsDemo() && window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertRentalContract === 'function') {
            window.ForecasterSupabase.upsertRentalContract(c);
          }
        }
      }
    }

    if (contractChanged) {
      saveRentalDatabase();
      renderRentalManagement();
    }
  };

  window.syncRentalContractOnTransactionDelete = function (deletedIds, targetTxn) {
    if (!Array.isArray(rentalContracts) || rentalContracts.length === 0) return;
    const delSet = new Set(Array.isArray(deletedIds) ? deletedIds : (deletedIds ? [deletedIds] : []));
    if (delSet.size === 0) return;

    let anyChanged = false;
    rentalContracts.forEach(c => {
      if (!c || !Array.isArray(c.paymentHistory) || c.paymentHistory.length === 0) return;
      let modified = false;
      const nextHist = [];
      for (const h of c.paymentHistory) {
        if (!h) continue;
        if (delSet.has(h.id)) {
          modified = true;
          continue;
        }
        if (h.taxTransactionId && delSet.has(h.taxTransactionId)) {
          h.taxAmount = 0;
          h.taxTransactionId = null;
          h.rentalGroupId = null;
          modified = true;
        }
        nextHist.push(h);
      }
      if (modified) {
        c.paymentHistory = nextHist;
        recomputeContractPaymentSummary(c);
        c.updatedAt = new Date().toISOString();
        anyChanged = true;
        if (!rentalIsDemo() && window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertRentalContract === 'function') {
          window.ForecasterSupabase.upsertRentalContract(c);
        }
      }
    });

    if (anyChanged || (targetTxn && targetTxn.contractId)) {
      saveRentalDatabase();
      renderRentalManagement();
    }
  };

  window.toggleRentalFilterDrawer = function () {
    document.getElementById('rental-filter-drawer')?.classList.toggle('hidden');
  };

  function rentalStatusBadge(status) {
    const map = {
      Active: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
      'Pending Renewal': 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
      Expired: 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
      Terminated: 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-600',
      Draft: 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800',
      'No Contract': 'bg-slate-100 dark:bg-slate-700/70 text-slate-500 dark:text-slate-300 border-slate-200 dark:border-slate-600',
      Occupied: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
      Vacant: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
      Maintenance: 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
    };
    return `<span class="inline-flex items-center px-2 py-0.5 rounded-lg border text-[10px] font-bold ${map[status] || map.Active}">${rentalEscape(status)}</span>`;
  }

  function readRegisteredContractBucketReadOnly() {
    try {
      const isDemo = rentalIsDemo();
      let uid = '';
      let email = '';
      if (!isDemo) {
        try {
          const rawUser = window.localStorage ? window.localStorage.getItem('forecaster_auth_user') : null;
          const parsedUser = rawUser ? JSON.parse(rawUser) : null;
          uid = parsedUser && parsedUser.id ? String(parsedUser.id).trim().slice(0, 80) : '';
          email = parsedUser && parsedUser.email ? String(parsedUser.email).trim().toLowerCase().slice(0, 120) : '';
        } catch (_) {}
      }
      if (isDemo) {
        const rawDemo = window.sessionStorage ? window.sessionStorage.getItem('pro_demo_registered_contracts_v1') : null;
        const parsedDemo = rawDemo ? JSON.parse(rawDemo) : null;
        if (parsedDemo && typeof parsedDemo === 'object') {
          return {
            items: Array.isArray(parsedDemo.items) ? parsedDemo.items : [],
            deletedIds: Array.isArray(parsedDemo.deletedIds) ? parsedDemo.deletedIds.map(d => String(d || '').trim()).filter(Boolean) : []
          };
        }
        return { items: [], deletedIds: [] };
      }
      if (!rentalHasSession()) return { items: [], deletedIds: [] };
      const rawMap = window.localStorage ? window.localStorage.getItem('pro_registered_contracts_v1') : null;
      if (!rawMap) return { items: [], deletedIds: [] };
      const parsedMap = JSON.parse(rawMap);
      if (!parsedMap || typeof parsedMap !== 'object') return { items: [], deletedIds: [] };
      const scopeKey = uid || email || 'default';
      const bucket = parsedMap[scopeKey] || parsedMap.default;
      if (!bucket || typeof bucket !== 'object') return { items: [], deletedIds: [] };
      return {
        items: Array.isArray(bucket.items) ? bucket.items : [],
        deletedIds: Array.isArray(bucket.deletedIds) ? bucket.deletedIds.map(d => String(d || '').trim()).filter(Boolean) : []
      };
    } catch (_) {
      return { items: [], deletedIds: [] };
    }
  }

  function adaptRegisteredContractForPortfolio(c) {
    if (!c || typeof c !== 'object') return null;
    const id = String(c.id || '').trim();
    if (!id) return null;
    const snaps = Array.isArray(c.tenantSnapshots) && c.tenantSnapshots.length > 0
      ? c.tenantSnapshots
      : (c.tenantSnapshot && typeof c.tenantSnapshot === 'object' ? [c.tenantSnapshot] : []);
    const tenantName = snaps
      .map(s => s && (s.nameAR || s.fullName || ''))
      .map(v => String(v || '').trim())
      .filter(Boolean)
      .join(' & ') || String(c.tenantName || '').trim();
    const unitSnap = c.unitSnapshot && typeof c.unitSnapshot === 'object' ? c.unitSnapshot : {};
    const statusLower = String(c.status || 'Active').trim().toLowerCase();
    const status = (statusLower === 'terminated' || statusLower === 'cancelled' || statusLower === 'canceled')
      ? 'Terminated'
      : (statusLower === 'expired' || statusLower === 'finished')
      ? 'Expired'
      : (statusLower === 'pending renewal' || statusLower === 'needs renewal')
      ? 'Pending Renewal'
      : (statusLower === 'draft' || statusLower === 'pending')
      ? 'Draft'
      : 'Active';
    return {
      id,
      propertyId: String(c.propertyId || c.unitId || '').trim(),
      unitCode: String(unitSnap.unitCode || c.unitCode || '').trim(),
      unitNumber: String(unitSnap.unitNumber || '').trim(),
      property: String(c.property || unitSnap.addressAR || unitSnap.unitNumber || unitSnap.unitCode || '').trim(),
      unitSnapshot: {
        unitCode: String(unitSnap.unitCode || '').trim(),
        unitNumber: String(unitSnap.unitNumber || '').trim(),
        addressAR: String(unitSnap.addressAR || '').trim()
      },
      tenantName,
      startDate: c.startDate || '',
      endDate: c.endDate || '',
      rentAmount: Number(unitSnap.monthlyRent ?? c.rentAmount ?? 0) || 0,
      deposit: Number(unitSnap.securityDeposit ?? c.deposit ?? 0) || 0,
      status,
      alertDays: c.alertDays,
      renewalDecision: c.renewalDecision,
      updatedAt: c.updatedAt || c.createdAt || '',
      _isRegisteredContract: true
    };
  }

  function getMergedPortfolioContracts() {
    const regBucket = readRegisteredContractBucketReadOnly();
    const deletedSet = new Set(regBucket.deletedIds);
    const byId = new Map();

    // Also allow React ForecasterContractStore to supply registered items if mounted
    let regItems = regBucket.items;
    try {
      const isDemo = rentalIsDemo();
      if (typeof window !== 'undefined' && window.ForecasterContractStore && typeof window.ForecasterContractStore.loadLocalContracts === 'function') {
        let uid;
        let email;
        if (!isDemo && window.localStorage) {
          try {
            const rawUser = window.localStorage.getItem('forecaster_auth_user');
            const parsedUser = rawUser ? JSON.parse(rawUser) : null;
            uid = parsedUser && parsedUser.id ? String(parsedUser.id) : undefined;
            email = parsedUser && parsedUser.email ? String(parsedUser.email) : undefined;
          } catch (_) {}
        }
        const fromStore = window.ForecasterContractStore.loadLocalContracts(uid, email, isDemo);
        if (Array.isArray(fromStore) && fromStore.length > 0) {
          regItems = fromStore;
        }
      }
    } catch (_) {}

    if (Array.isArray(rentalContracts)) {
      for (let i = 0; i < rentalContracts.length; i++) {
        const legacy = rentalContracts[i];
        if (!legacy || !legacy.id) continue;
        const lid = String(legacy.id).trim();
        if (!lid || deletedSet.has(lid)) continue;
        byId.set(lid, legacy);
      }
    }

    for (let i = 0; i < regItems.length; i++) {
      const adapted = adaptRegisteredContractForPortfolio(regItems[i]);
      if (!adapted || deletedSet.has(adapted.id)) continue;
      const existing = byId.get(adapted.id);
      if (!existing) {
        byId.set(adapted.id, adapted);
        continue;
      }
      const existingTime = Date.parse(existing.updatedAt || existing.createdAt || '') || 0;
      const regTime = Date.parse(adapted.updatedAt || '') || 0;
      if (regTime >= existingTime) {
        byId.set(adapted.id, Object.assign({}, existing, adapted, {
          // Preserve legacy editability flag only if legacy record was actually registered via form
          _isRegisteredContract: true
        }));
      }
    }

    return Array.from(byId.values());
  }

  function contractMatchesUnit(c, p) {
    if (!c || !p) return false;
    const cPropId = String(c.propertyId || c.unitId || '').trim();
    const pId = String(p.id || '').trim();
    if (cPropId && pId && cPropId === pId) return true;
    const norm = (v) => String(v || '').trim().toLowerCase();
    const pNames = [p.name, p.nameEN, p.nameAR].map(norm).filter(Boolean);
    const pCodes = [p.code, p.unitNumber].map(norm).filter(Boolean);
    const uSnap = c.unitSnapshot && typeof c.unitSnapshot === 'object' ? c.unitSnapshot : {};
    const cLabels = [c.property, c.unitNumber, uSnap.addressAR, uSnap.unitNumber].map(norm).filter(Boolean);
    const cCodes = [c.unitCode, uSnap.unitCode].map(norm).filter(Boolean);
    if (cLabels.some(lbl => pNames.includes(lbl))) return true;
    if (cCodes.some(code => pCodes.includes(code))) return true;
    return false;
  }

  function isActivePortfolioContractStatus(c) {
    const st = String((c && c.status) || '').trim().toLowerCase();
    return st !== 'terminated' && st !== 'cancelled' && st !== 'canceled' && st !== 'expired' && st !== 'draft';
  }

  function isNonTerminatedPortfolioContractStatus(c) {
    const st = String((c && c.status) || '').trim().toLowerCase();
    return st !== 'terminated' && st !== 'cancelled' && st !== 'canceled';
  }

  window.openRegisteredContractInSuite = function (contractId, propertyId, tenantName) {
    if (typeof window.openRentalSubTab !== 'function') return;
    window.openRentalSubTab('contracts', {
      contractFocus: {
        id: String(contractId || '').trim(),
        propertyId: String(propertyId || '').trim(),
        tenantName: String(tenantName || '').trim()
      }
    });
  };

  function renderRentalPortfolioDirectory() {
    const tbody = document.getElementById('rental-portfolio-directory-body');
    if (!tbody) return;
    const isViewer = rentalIsViewerReadOnly();
    const canDelete = !(window.ForecasterAuth && typeof window.ForecasterAuth.canDeleteOrRestore === 'function' && !window.ForecasterAuth.canDeleteOrRestore());
    const props = typeof window.rpmGetProperties === 'function' ? window.rpmGetProperties() : [];
    const portfolioContracts = getMergedPortfolioContracts();
    const search = (document.getElementById('rental-portfolio-search')?.value || '').trim().toLowerCase();

    const addBtn = document.getElementById('rental-add-unit-btn');
    if (addBtn) {
      addBtn.disabled = isViewer;
      addBtn.classList.toggle('opacity-50', isViewer);
      addBtn.classList.toggle('cursor-not-allowed', isViewer);
    }

    const enriched = props.map(p => {
      const unitContracts = portfolioContracts
        .filter(c => contractMatchesUnit(c, p))
        .slice()
        .sort((a, b) => {
          const tA = Date.parse(a.updatedAt || a.createdAt || '') || 0;
          const tB = Date.parse(b.updatedAt || b.createdAt || '') || 0;
          if (tB !== tA) return tB - tA;
          return (b._isRegisteredContract ? 1 : 0) - (a._isRegisteredContract ? 1 : 0);
        });
      const linkedContract =
        unitContracts.find(isActivePortfolioContractStatus) ||
        unitContracts.find(isNonTerminatedPortfolioContractStatus) ||
        unitContracts[0] ||
        null;
      const derivedRent = Number(p.monthlyRent || (linkedContract && linkedContract.rentAmount) || 0);
      const derivedDeposit = Number(p.defaultDeposit || (linkedContract && linkedContract.deposit) || 0);
      const linkedContractStatus = linkedContract ? rentalEffectiveStatus(linkedContract) : 'No Contract';
      const derivedStatus = p.status || (linkedContract ? (linkedContractStatus === 'Terminated' ? 'Vacant' : 'Occupied') : 'Vacant');
      return { prop: p, contract: linkedContract, contractStatus: linkedContractStatus, rent: derivedRent, deposit: derivedDeposit, status: derivedStatus };
    }).filter(item => {
      if (!search) return true;
      const hay = [
        item.prop.code,
        item.prop.name,
        item.prop.unitType,
        item.contract?.tenantName,
        item.status,
        item.contractStatus
      ].join(' ').toLowerCase();
      return hay.includes(search);
    });

    if (!enriched.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-xs font-semibold text-slate-500 dark:text-slate-400">${props.length ? 'No portfolio units match your search.' : 'No portfolio units yet. Click "+ Add Unit" to register a property unit, track occupancy, and link bilingual lease contracts.'}</td></tr>`;
      return;
    }

    tbody.innerHTML = enriched.map(item => {
      const p = item.prop;
      const c = item.contract;
      const safePropId = rentalEscape(p.id);
      const safeCtrId = c ? rentalEscape(c.id) : '';
      const safeCtrTenant = c ? rentalEscape(c.tenantName || '') : '';
      const editLeaseBtn = c
        ? (c._isRegisteredContract
          ? `<button type="button" onclick="openRegisteredContractInSuite('${safeCtrId}','${safePropId}','${safeCtrTenant}')" class="text-[10px] text-blue-600 dark:text-blue-400 font-bold hover:underline cursor-pointer">Edit Lease</button>`
          : `<button type="button" onclick="openContractCopyTab('${safeCtrId}','contracts')" class="text-[10px] text-blue-600 dark:text-blue-400 font-bold hover:underline cursor-pointer">Edit Lease</button>`)
        : `<button type="button" onclick="prefillContractFromUnit('${safePropId}')" class="text-[10px] text-blue-600 dark:text-blue-400 font-bold hover:underline cursor-pointer">+ Add Lease</button>`;
      return `<tr>
        <td class="py-3 px-2 align-top">
          <div class="flex items-center gap-1.5">
            ${p.code ? `<span class="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200">${rentalEscape(p.code)}</span>` : ''}
            <span class="font-bold text-slate-900 dark:text-white">${rentalEscape(p.name)}</span>
          </div>
          <div class="text-[10px] text-slate-400 mt-0.5">${rentalEscape(p.unitType || 'Residential')} · ${rentalEscape(item.status)}</div>
        </td>
        <td class="py-3 px-2 align-top">
          ${c ? `<div class="font-bold text-slate-800 dark:text-slate-100">${rentalEscape(c.tenantName)}</div><div class="text-[10px] text-slate-400">${rentalFormatDate(c.startDate)} → ${rentalFormatDate(c.endDate)}</div>` : '<span class="text-slate-400 font-medium">No linked contract</span>'}
        </td>
        <td class="py-3 px-2 align-top">
          <span data-privacy-field="money" class="font-black text-slate-900 dark:text-white">${rentalFormatMoney(item.rent)}</span>
        </td>
        <td class="py-3 px-2 align-top">
          <span data-privacy-field="money" class="font-bold text-amber-700 dark:text-amber-300">${rentalFormatMoney(item.deposit)}</span>
        </td>
        <td class="py-3 px-2 align-top">${rentalStatusBadge(item.contractStatus)}</td>
        <td class="py-3 px-2 align-top">
          <div class="flex flex-wrap gap-1.5 justify-center">
            ${isViewer ? '' : `<button type="button" onclick="openRentalPaymentModalForUnit('${safePropId}')" class="text-[10px] text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 rounded font-black hover:bg-emerald-100 dark:hover:bg-emerald-900/60 transition cursor-pointer">💳 Pay</button>`}
            ${isViewer ? '' : editLeaseBtn}
            ${isViewer ? '' : `<button type="button" onclick="window.rpmEditProperty?.('${safePropId}')" class="text-[10px] text-slate-600 dark:text-slate-300 font-bold hover:underline cursor-pointer">Edit Unit</button>`}
            ${!isViewer && canDelete ? `<button type="button" onclick="window.rpmDeleteProperty?.('${safePropId}')" class="text-[10px] text-rose-600 font-bold hover:underline cursor-pointer">Remove</button>` : ''}
          </div>
        </td>
      </tr>`;
    }).join('');
    window.ForecasterPrivacy?.applyMasking?.(tbody);
  }
  window.renderRentalPortfolioDirectory = renderRentalPortfolioDirectory;

  function renderRentalManagement() {
    const table = document.getElementById('rental-contracts-table-body');
    const isViewer = rentalIsViewerReadOnly();
    const saveBtn = document.getElementById('rental-save-btn');
    if (saveBtn) {
      saveBtn.disabled = isViewer;
      saveBtn.classList.toggle('opacity-50', isViewer);
      saveBtn.classList.toggle('cursor-not-allowed', isViewer);
    }

    if (typeof window.rpmLoad === 'function') window.rpmLoad();
    if (typeof window.rpmRenderDropdown === 'function') window.rpmRenderDropdown();

    const props = typeof window.rpmGetProperties === 'function' ? window.rpmGetProperties() : [];
    const portfolioContracts = getMergedPortfolioContracts();
    const active = portfolioContracts.filter(c => rentalEffectiveStatus(c) === 'Active').length;
    const renewal = portfolioContracts.filter(c => rentalEffectiveStatus(c) === 'Pending Renewal').length;
    const expired = portfolioContracts.filter(c => rentalEffectiveStatus(c) === 'Expired').length;
    const occupiedUnits = props.filter(p => {
      if (p.status === 'Occupied') return true;
      return portfolioContracts.some(c =>
        ['Active', 'Pending Renewal'].includes(rentalEffectiveStatus(c)) && contractMatchesUnit(c, p)
      );
    }).length;
    const vacantUnits = Math.max(0, props.length - occupiedUnits);
    const occupancyPct = props.length > 0 ? Math.round((occupiedUnits / props.length) * 100) : 0;
    const totalDeposits = portfolioContracts
      .filter(c => rentalEffectiveStatus(c) !== 'Terminated')
      .reduce((sum, c) => sum + (parseFloat(c.deposit) || 0), 0);

    const summary = document.getElementById('rental-summary-cards');
    if (summary) summary.innerHTML = [
      ['Portfolio Units', `${props.length}`, `${occupiedUnits} rented · ${vacantUnits} vacant`, 'text-slate-900 dark:text-white'],
      ['Occupancy Rate', `${occupancyPct}%`, `${occupiedUnits} of ${props.length || 0} units occupied`, occupancyPct >= 80 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-300'],
      ['Lease Status', `${active} active`, `${renewal} renewal due · ${expired} expired`, renewal > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-400'],
      ['Security Deposits', rentalFormatMoney(totalDeposits), 'Held across leases', 'text-amber-700 dark:text-amber-300']
    ].map(x => `<div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm"><p class="text-[10px] font-bold uppercase tracking-wider text-slate-400">${x[0]}</p><p class="text-2xl font-black ${x[3]} mt-1">${x[1]}</p><p class="text-[11px] font-semibold text-slate-400 mt-1">${x[2]}</p></div>`).join('');

    renderRentalPortfolioDirectory();
    if (!table) return;

    const rows = filteredRentalContracts();

    const defaultRenewalWindow = getGlobalRentalRenewalWindow();
    const alerts = document.getElementById('rental-renewal-alerts');
    const upcoming = rentalContracts.filter(c => {
      const d = rentalDaysUntil(c.endDate); return d !== null && d >= 0 && d <= (parseInt(c.alertDays,10) || defaultRenewalWindow) && rentalEffectiveStatus(c) !== 'Terminated';
    }).sort((a,b) => rentalDaysUntil(a.endDate) - rentalDaysUntil(b.endDate));
    
    if (alerts) alerts.innerHTML = upcoming.slice(0, 5).map(c => {
      const d = rentalDaysUntil(c.endDate);
      const urgency = d <= 30 ? { border: 'border-rose-200 dark:border-rose-800', bg: 'bg-rose-50 dark:bg-rose-950/30', text: 'text-rose-700 dark:text-rose-300' } : { border: 'border-amber-200 dark:border-amber-800', bg: 'bg-amber-50 dark:bg-amber-950/30', text: 'text-amber-700 dark:text-amber-300' };
      return `<div class="border ${urgency.border} ${urgency.bg} rounded-xl p-3 flex flex-col md:flex-row md:items-center justify-between gap-2">
        <div><div class="text-xs font-black text-slate-800 dark:text-slate-100">🔔 Renewal: ${rentalEscape(c.tenantName)} — ${rentalEscape(c.property)}</div><div class="text-[10px] ${urgency.text} font-bold mt-1">Lease ends ${rentalFormatDate(c.endDate)} • ${d} day${d===1?'':'s'} remaining</div></div>
        <div class="flex gap-2">
          ${isViewer ? '' : `<button onclick="openRentalPaymentModal('${c.id}')" class="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 rounded hover:bg-emerald-100">💳 Pay</button>`}
          <button onclick="sendRentalReminder('${c.id}','email')" class="text-[10px] font-bold text-indigo-700 dark:text-indigo-300 hover:underline">✉️ Email</button>
          <button onclick="sendRentalReminder('${c.id}','sms')" class="text-[10px] font-bold text-sky-700 dark:text-sky-300 hover:underline">📱 SMS</button>
          ${isViewer ? '' : `<button onclick="renewRentalContract('${c.id}')" class="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 hover:underline">Renew</button>`}
        </div>
      </div>`;
    }).join('') || '';

    table.innerHTML = rows.length ? rows.map(c => {
      const effective = rentalEffectiveStatus(c);
      const paymentState = rentalPaymentState(c);
      const days = rentalDaysUntil(c.endDate);
      const paymentText = !c.nextPaymentDate ? 'Not set' : `${rentalFormatDate(c.nextPaymentDate)}${paymentState === 'overdue' ? ' • OVERDUE' : paymentState === 'upcoming' ? ` • ${rentalDaysUntil(c.nextPaymentDate)}d` : ''}`;
      const paymentClass = paymentState === 'overdue' ? 'text-rose-600 font-black' : paymentState === 'upcoming' ? 'text-amber-700 dark:text-amber-300 font-bold' : 'text-slate-700 dark:text-slate-300';
      const renewalText = days !== null && days >= 0 && days <= (parseInt(c.alertDays,10)||defaultRenewalWindow) ? `<div class="text-[9px] text-amber-700 dark:text-amber-300 font-bold mt-1">Renewal in ${days}d</div>` : days !== null && days < 0 ? `<div class="text-[9px] text-rose-600 font-bold mt-1">Expired ${Math.abs(days)}d ago</div>` : '';
      const lastPaidLine = c.lastPaidDate
        ? `<div class="text-[9px] text-emerald-700 dark:text-emerald-400 font-bold mt-1">Last paid ${rentalFormatDate(c.lastPaidDate)} (${rentalFormatMoney(c.lastPaidAmount)})</div>`
        : '';
      const depositLine = Number(c.deposit || 0) > 0
        ? `<div data-privacy-field="money" class="text-[10px] text-amber-700 dark:text-amber-300 font-bold mt-0.5">🔒 Deposit: ${rentalFormatMoney(c.deposit)}</div>`
        : '';
      const histCount = Array.isArray(c.paymentHistory) && c.paymentHistory.length
        ? `<div class="text-[9px] text-slate-400 mt-0.5">${c.paymentHistory.length} payment${c.paymentHistory.length === 1 ? '' : 's'} logged</div>`
        : '';
      const safeId = rentalEscape(c.id);
      return `<tr>
        <td class="py-3 px-2 align-top"><div class="font-black text-slate-800 dark:text-slate-100">${rentalEscape(c.tenantName)}</div><div data-privacy-field="phone" class="text-[10px] text-slate-400 mt-0.5">${rentalEscape(c.phone)}</div><div class="text-[10px] text-slate-500 dark:text-slate-400 font-semibold mt-1">🏠 ${rentalEscape(c.property)}</div></td>
        <td class="py-3 px-2 align-top"><div class="font-semibold">${rentalFormatDate(c.startDate)}</div><div class="text-[10px] text-slate-400">to ${rentalFormatDate(c.endDate)}</div>${renewalText}</td>
        <td class="py-3 px-2 align-top"><div data-privacy-field="money" class="font-black text-slate-900 dark:text-white">${rentalFormatMoney(c.rentAmount)}</div><div class="text-[9px] text-slate-400">${rentalEscape(c.frequency)}</div>${depositLine}${lastPaidLine}${histCount}</td>
        <td class="py-3 px-2 align-top">${rentalStatusBadge(effective)}${c.renewalDecision==='non-renew' ? '<div class="text-[9px] text-rose-600 font-bold mt-1">Non-renewal flagged</div>' : ''}</td>
        <td class="py-3 px-2 align-top ${paymentClass}">${rentalEscape(paymentText)}</td>
        <td class="py-3 px-2 align-top"><div class="flex flex-wrap gap-1.5 justify-center">
          ${isViewer ? '' : `<button onclick="openRentalPaymentModal('${safeId}')" class="text-[10px] text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 rounded font-black hover:bg-emerald-100 dark:hover:bg-emerald-900/60 transition shadow-2xs cursor-pointer">💳 Pay</button>`}
          <button onclick="openLatestContractReceipt('${safeId}')" class="text-[10px] text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 rounded font-bold hover:bg-emerald-100 transition cursor-pointer">🧾 Receipt</button>
          <button onclick="openContractReceiptsTab('${safeId}')" class="text-[10px] text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 px-2 py-0.5 rounded font-bold hover:bg-indigo-100 transition cursor-pointer">📑 All Receipts</button>
          <button onclick="openContractCopyTab('${safeId}','contracts')" class="text-[10px] text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 px-2 py-0.5 rounded font-bold hover:bg-slate-200 transition cursor-pointer">📄 Contract copy</button>
          <button onclick="openContractCopyTab('${safeId}','parties')" class="text-[10px] text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 px-2 py-0.5 rounded font-bold hover:bg-slate-200 transition cursor-pointer">🪪 Tenant &amp; ID</button>
          ${isViewer ? '' : `<button onclick="createBilingualContractCopyFromRow('${safeId}')" class="text-[10px] text-blue-700 dark:text-blue-300 font-bold hover:underline cursor-pointer">+ Bilingual copy</button>`}
          ${isViewer ? '' : `<button onclick="editRentalContract('${safeId}')" class="text-[10px] text-blue-600 font-bold hover:underline cursor-pointer">Edit</button>`}
          ${isViewer ? '' : `<button onclick="renewRentalContract('${safeId}')" class="text-[10px] text-emerald-600 font-bold hover:underline cursor-pointer">Renew</button>`}
          ${isViewer ? '' : `<button onclick="flagRentalNonRenewal('${safeId}')" class="text-[10px] text-amber-600 font-bold hover:underline cursor-pointer">Non-Renew</button>`}
          <button onclick="sendRentalReminder('${safeId}','email')" class="text-[10px] text-indigo-600 font-bold hover:underline cursor-pointer">Email</button>
          <button onclick="sendRentalReminder('${safeId}','sms')" class="text-[10px] text-sky-600 font-bold hover:underline cursor-pointer">SMS</button>
          ${c.documentLink ? `<button onclick="openRentalDocumentById('${safeId}')" class="text-[10px] text-slate-600 font-bold hover:underline cursor-pointer">Doc</button>` : ''}
          ${isViewer ? '' : `<button onclick="deleteRentalContract('${safeId}')" class="text-[10px] text-rose-600 font-bold hover:underline cursor-pointer">Delete</button>`}
        </div></td>
      </tr>`;
    }).join('') : `<tr><td colspan="6" class="py-10 text-center text-xs font-semibold text-slate-500 dark:text-slate-400">No rental contracts yet or none match current filters. Add a unit above or log a contract on the left to begin tracking leases and payments.</td></tr>`;
    window.ForecasterPrivacy?.applyMasking?.(table);
    renderRentalIncomeHistory();
    renderRentalNotificationLog();
  }

  window.saveRentalNotificationConfig = function () {
    rentalNotificationConfig.emailWebhook = document.getElementById('rental-email-webhook')?.value.trim() || '';
    rentalNotificationConfig.smsWebhook = document.getElementById('rental-sms-webhook')?.value.trim() || '';
    saveRentalConfig();
    updateRentalAutomationStatus();
    if (typeof window.triggerToast === 'function') window.triggerToast('Rental notification webhook configuration saved.', 'success');
  };

  function addRentalLog(entry) {
    rentalNotificationLog.unshift(Object.assign({ id: rentalUid('msg'), createdAt: new Date().toISOString() }, entry));
    saveRentalLog();
    renderRentalNotificationLog();
  }

  function renderRentalNotificationLog() {
    const box = document.getElementById('rental-notification-log'); if (!box) return;
    if (!rentalNotificationLog.length) { box.innerHTML = '<div class="text-center py-8 text-xs font-semibold text-slate-400">No tenant messages logged yet.</div>'; return; }
    box.innerHTML = rentalNotificationLog.slice(0, 50).map(m => `<div class="border border-slate-100 rounded-xl p-3 bg-slate-50"><div class="flex items-center justify-between gap-2"><span class="text-[10px] font-black uppercase ${m.status==='sent' ? 'text-emerald-700' : m.status==='failed' ? 'text-rose-600' : 'text-amber-700'}">${rentalEscape(m.status || 'queued')}</span><span class="text-[9px] text-slate-400">${new Date(m.createdAt).toLocaleString()}</span></div><div class="text-xs font-bold text-slate-800 mt-1">${rentalEscape(m.channel || '').toUpperCase()} • ${rentalEscape(m.subject || m.type || 'Notification')}</div><div class="text-[10px] text-slate-500 mt-1">${rentalEscape(m.recipient || '')}</div><div class="text-[10px] text-slate-400 mt-1">${rentalEscape(m.detail || '')}</div></div>`).join('');
  }

  function updateRentalAutomationStatus() {
    const el = document.getElementById('rental-automation-status'); if (!el) return;
    const emailReady = !!rentalNotificationConfig.emailWebhook;
    const smsReady = !!rentalNotificationConfig.smsWebhook;
    el.innerHTML = `Automation status: Email ${emailReady ? '<span class="text-emerald-700 font-black">configured</span>' : '<span class="text-amber-700 font-black">not configured</span>'} • SMS ${smsReady ? '<span class="text-emerald-700 font-black">configured</span>' : '<span class="text-amber-700 font-black">not configured</span>'}.`;
  }

  async function postRentalWebhook(channel, payload) {
    const url = channel === 'email' ? rentalNotificationConfig.emailWebhook : rentalNotificationConfig.smsWebhook;
    if (!url) return { ok: false, skipped: true, reason: 'No webhook configured' };
    try {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      return { ok: response.ok, status: response.status };
    } catch (err) { return { ok: false, error: err.message }; }
  }

  async function dispatchRentalNotification(contract, channel, type, subject, message) {
    const destination = channel === 'email' ? contract.email : contract.phone;
    if (!destination) {
      addRentalLog({ channel, type, subject, recipient: contract.tenantName, status: 'failed', detail: `Missing ${channel === 'email' ? 'email' : 'phone'}.` });
      return;
    }
    const payload = { event: 'rental_notification', channel, type, tenant: { name: contract.tenantName, phone: contract.phone, email: contract.email }, property: contract.property, contractId: contract.id, subject, message };
    const result = await postRentalWebhook(channel, payload);
    if (result.skipped) {
      addRentalLog({ channel, type, subject, recipient: destination, status: 'queued', detail: 'Webhook not configured.' });
      if (typeof window.triggerToast === 'function') window.triggerToast(`${channel.toUpperCase()} message prepared. Configure webhook to transmit.`, 'info');
    } else if (result.ok) {
      addRentalLog({ channel, type, subject, recipient: destination, status: 'sent', detail: `Accepted (HTTP ${result.status}).` });
      if (typeof window.triggerToast === 'function') window.triggerToast(`${channel.toUpperCase()} notification sent.`, 'success');
    } else {
      addRentalLog({ channel, type, subject, recipient: destination, status: 'failed', detail: `Failed (HTTP ${result.status}).` });
      if (typeof window.triggerToast === 'function') window.triggerToast(`${channel.toUpperCase()} notification failed.`, 'error');
    }
  }

  window.sendRentalReminder = function (id, channel) {
    const c = rentalContracts.find(x => x.id === id); if (!c) return;
    const days = rentalDaysUntil(c.endDate);
    const paymentState = rentalPaymentState(c);
    let type = 'lease_renewal_reminder', subject = `Rental update for ${c.property}`, message = `Dear ${c.tenantName}, this is a reminder regarding your rental contract for ${c.property}. The lease ends on ${rentalFormatDate(c.endDate)}.`;
    if (paymentState === 'overdue') { type = 'overdue_payment_notice'; subject = `Overdue rent notice — ${c.property}`; message = `Dear ${c.tenantName}, our records show payment due on ${rentalFormatDate(c.nextPaymentDate)} is overdue.`; }
    else if (paymentState === 'upcoming') { type = 'upcoming_payment_notice'; subject = `Upcoming rent payment — ${c.property}`; message = `Dear ${c.tenantName}, your next rental payment is due on ${rentalFormatDate(c.nextPaymentDate)}.`; }
    else if (days !== null && days >= 0) { message += ` Approximately ${days} day${days===1?'':'s'} remaining.`; }
    dispatchRentalNotification(c, channel, type, subject, message);
  };

  window.openRentalBroadcast = function (channel) {
    document.getElementById('rental-broadcast-channel').value = channel || 'email';
    document.getElementById('rental-broadcast-message').value = '';
    document.getElementById('rental-broadcast-subject').value = '';
    document.getElementById('rental-broadcast-modal').classList.remove('hidden');
    window.updateRentalBroadcastTitle();
  };
  window.closeRentalBroadcast = function () { document.getElementById('rental-broadcast-modal')?.classList.add('hidden'); };
  window.updateRentalBroadcastTitle = function () {
    const channel = document.getElementById('rental-broadcast-channel').value;
    document.getElementById('rental-broadcast-title').textContent = channel === 'sms' ? '📱 SMS Tenant Broadcast' : '✉️ Email Tenant Broadcast';
    document.getElementById('rental-broadcast-subject-wrap').classList.toggle('hidden', channel === 'sms');
  };
  window.sendRentalBroadcast = async function () {
    const channel = document.getElementById('rental-broadcast-channel').value;
    const recipient = document.getElementById('rental-broadcast-recipient').value;
    const message = document.getElementById('rental-broadcast-message').value.trim();
    const subject = document.getElementById('rental-broadcast-subject').value.trim();
    if (!message) { if (typeof window.triggerToast === 'function') window.triggerToast('Enter a broadcast message first.', 'error'); return; }
    let targets = rentalContracts.filter(c => rentalEffectiveStatus(c) !== 'Terminated');
    if (recipient === 'renewal') targets = targets.filter(c => rentalEffectiveStatus(c) === 'Pending Renewal');
    if (recipient === 'overdue') targets = targets.filter(c => rentalPaymentState(c) === 'overdue');
    if (!targets.length) { if (typeof window.triggerToast === 'function') window.triggerToast('No tenants match the audience.', 'info'); return; }
    window.closeRentalBroadcast();
    for (const c of targets) await dispatchRentalNotification(c, channel, 'custom_broadcast', subject || 'Rental Management Update', message);
    if (typeof window.triggerToast === 'function') window.triggerToast(`Broadcast processed for ${targets.length} tenant(s).`, 'success');
  };

  window.clearRentalNotificationLog = function () {
    if (!confirm('Clear the delivery log?')) return;
    rentalNotificationLog = []; saveRentalLog(); renderRentalNotificationLog();
  };

  window.exportRentalContracts = function () {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), contracts: rentalContracts }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'rental-contracts.json'; a.click(); URL.revokeObjectURL(url);
  };

  async function runRentalAutomation(force) {
    const todayKey = fpLocalDateKey();
    let changed = false;
    for (const c of rentalContracts) {
      if (c.status === 'Terminated') continue;
      const renewalDays = rentalDaysUntil(c.endDate);
      const paymentDays = rentalDaysUntil(c.nextPaymentDate);
      const alertWindow = parseInt(c.alertDays, 10) || getGlobalRentalRenewalWindow();
      const renewalDue = renewalDays !== null && renewalDays >= 0 && renewalDays <= alertWindow;
      const paymentDue = paymentDays !== null && paymentDays <= 7;
      const overdue = paymentDays !== null && paymentDays < 0;
      c.automationLog = c.automationLog || {};
      if (renewalDue && c.automationLog.renewal !== todayKey) {
        c.automationLog.renewal = todayKey; changed = true;
        const subject = `Lease renewal reminder — ${c.property}`;
        const message = `Dear ${c.tenantName}, your lease for ${c.property} ends on ${rentalFormatDate(c.endDate)}.`;
        if (c.email) await dispatchRentalNotification(c, 'email', 'lease_renewal_reminder', subject, message);
        if (c.phone) await dispatchRentalNotification(c, 'sms', 'lease_renewal_reminder', subject, message);
      }
      if ((paymentDue || overdue) && c.automationLog.payment !== todayKey) {
        c.automationLog.payment = todayKey; changed = true;
        const type = overdue ? 'overdue_payment_notice' : 'upcoming_payment_notice';
        const subject = overdue ? `Overdue rent notice — ${c.property}` : `Upcoming rent payment — ${c.property}`;
        const message = overdue ? `Dear ${c.tenantName}, rent due on ${rentalFormatDate(c.nextPaymentDate)} is overdue.` : `Dear ${c.tenantName}, rent payment of ${rentalFormatMoney(c.rentAmount)} is due on ${rentalFormatDate(c.nextPaymentDate)}.`;
        if (c.email) await dispatchRentalNotification(c, 'email', type, subject, message);
        if (c.phone) await dispatchRentalNotification(c, 'sms', type, subject, message);
      }
    }
    if (changed) saveRentalDatabase();
    if (force) renderRentalManagement();
    updateRentalAutomationStatus();
  }

  const RENTAL_SUBTAB_LABELS = {
    register: { en: 'Portfolio', ar: 'المحفظة' },
    receipts: { en: 'Bilingual Receipts', ar: 'إيصالات ثنائية اللغة' },
    contracts: { en: 'Bilingual Contracts', ar: 'عقود ثنائية اللغة' },
    parties: { en: 'Tenant & ID', ar: 'المستأجر والهوية' },
    terms: { en: 'Terms', ar: 'الشروط' },
    template: { en: 'Template', ar: 'القالب' }
  };

  function getRentalSubTabLabel(tabKey, lang) {
    const entry = RENTAL_SUBTAB_LABELS[tabKey];
    if (!entry) return tabKey;
    return lang === 'ar' ? entry.ar : entry.en;
  }

  function closeRentalMobileSubTabMenu() {
    const menu = document.getElementById('rental-subtab-mobile-menu');
    const trigger = document.getElementById('rental-subtab-mobile-trigger');
    if (menu) menu.classList.add('hidden');
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'false');
      const chev = document.getElementById('rental-subtab-mobile-chevron');
      if (chev) chev.style.transform = '';
    }
  }

  window.toggleRentalMobileSubTabMenu = function (forceOpen) {
    const menu = document.getElementById('rental-subtab-mobile-menu');
    const trigger = document.getElementById('rental-subtab-mobile-trigger');
    if (!menu) return;
    const isHidden = menu.classList.contains('hidden');
    const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : isHidden;
    menu.classList.toggle('hidden', !shouldOpen);
    if (trigger) {
      trigger.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');
      const chev = document.getElementById('rental-subtab-mobile-chevron');
      if (chev) chev.style.transform = shouldOpen ? 'rotate(180deg)' : '';
    }
  };

  function renderRentalTabButtons(tab) {
    const raw = String(tab || _activeRentalSubTab || 'register').trim().toLowerCase();
    const active = raw === 'overview' ? 'register' : raw;
    const lang = getRentalLang();
    const regPanel = document.getElementById('rental-register-panel');
    const embedPanel = document.getElementById('rental-suite-embed-panel');
    const showRegister = active === 'register';
    if (regPanel) regPanel.classList.toggle('hidden', !showRegister);
    if (embedPanel) embedPanel.classList.toggle('hidden', showRegister);

    const buttons = document.querySelectorAll('#rental-subtab-bar [data-rental-subtab]');
    buttons.forEach(function (btn) {
      const btnTab = btn.getAttribute('data-rental-subtab');
      const isMatch = btnTab === active;
      btn.textContent = getRentalSubTabLabel(btnTab, lang);
      btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
      btn.className = isMatch
        ? 'px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold whitespace-nowrap cursor-pointer'
        : 'px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-600 text-xs font-bold whitespace-nowrap cursor-pointer';
    });

    const mobileLabel = document.getElementById('rental-subtab-mobile-label');
    if (mobileLabel) {
      mobileLabel.textContent = getRentalSubTabLabel(active, lang);
    }

    const mobileItems = document.querySelectorAll('#rental-subtab-mobile-menu [data-rental-subtab]');
    mobileItems.forEach(function (item) {
      const itemTab = item.getAttribute('data-rental-subtab');
      const isMatch = itemTab === active;
      const textSpan = item.querySelector('[data-rental-subtab-label]');
      const checkSpan = item.querySelector('[data-rental-subtab-check]');
      if (textSpan) textSpan.textContent = getRentalSubTabLabel(itemTab, lang);
      if (checkSpan) checkSpan.textContent = isMatch ? '✓' : '';
      item.setAttribute('aria-selected', isMatch ? 'true' : 'false');
      item.className = isMatch
        ? 'w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-bold cursor-pointer text-start'
        : 'w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/80 text-xs font-semibold cursor-pointer text-start';
    });

    updateRentalDraftBanner(!document.getElementById('rental-contract-draft-banner')?.classList.contains('hidden'));
  }

  window.renderRentalTabButtons = renderRentalTabButtons;

  window.openRentalSubTab = function (tab, detail) {
    saveRentalContractDraftNow();
    closeRentalMobileSubTabMenu();
    const raw = String(tab || 'register').trim().toLowerCase() || 'register';
    const normalized = raw === 'overview' ? 'register' : raw;
    _activeRentalSubTab = normalized;
    if (typeof window.switchView === 'function') {
      const rentalsView = document.getElementById('view-rentals');
      if (rentalsView && rentalsView.classList.contains('hidden')) {
        window.switchView('rentals');
      }
    }
    renderRentalTabButtons(normalized);
    if (normalized === 'register') {
      renderRentalManagement();
      restoreRentalContractDraft();
      if (raw === 'overview') {
        document.getElementById('rental-portfolio-directory-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      return;
    }
    const navDetail = Object.assign({}, detail || {}, { tab: normalized });
    window.__forecasterPendingRentalEmbed = navDetail;
    if (typeof window.__mountForecasterRentalEmbed === 'function') {
      try {
        window.__mountForecasterRentalEmbed(document.getElementById('rental-suite-embed-root'));
      } catch (_) {}
    }
    if (window.__forecasterRentalEmbed && typeof window.__forecasterRentalEmbed.openTab === 'function') {
      window.__forecasterRentalEmbed.openTab(normalized, navDetail);
    } else {
      try {
        window.dispatchEvent(new CustomEvent('forecaster:rental-embed-navigate', { detail: navDetail }));
      } catch (_) {}
    }
  };

  window.openContractReceiptsTab = function (contractId) {
    const c = rentalContracts.find(x => x.id === contractId);
    window.openRentalSubTab('receipts', c ? {
      receiptFilter: {
        propertyId: c.propertyId || '',
        tenantName: c.tenantName || '',
        searchQuery: c.tenantName || c.property || ''
      }
    } : undefined);
  };

  window.openContractCopyTab = function (contractId, subTab) {
    const c = rentalContracts.find(x => x.id === contractId);
    const targetTab = subTab === 'parties' ? 'parties' : 'contracts';
    window.openRentalSubTab(targetTab, c ? {
      contractFocus: {
        id: c.linkedContractId || c.id,
        tenantName: c.tenantName || '',
        propertyId: c.propertyId || ''
      }
    } : undefined);
  };

  window.createBilingualContractCopyFromRow = function (contractId) {
    if (rentalIsViewerReadOnly()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot create bilingual contract copies.', 'error');
      return;
    }
    const c = rentalContracts.find(x => x.id === contractId);
    if (!c) return;
    window.openRentalSubTab('contracts', {
      createContract: true,
      contractDraft: {
        contractId: c.id,
        tenantName: c.tenantName || '',
        tenantPhone: c.phone || '',
        tenantEmail: c.email || '',
        propertyId: c.propertyId || '',
        propertyName: c.property || '',
        startDate: c.startDate || '',
        endDate: c.endDate || '',
        monthlyRent: Number(c.rentAmount || 0),
        securityDeposit: Number(c.deposit || 0)
      }
    });
  };

  window.getRentalContracts = function () { return rentalContracts.slice(); };
  window.renderRentalManagement = renderRentalManagement;
  window.loadRentalDatabase = loadRentalDatabase;

  function initRentals() {
    loadRentalDatabase();
    renderRentalManagement();
    bindRentalContractDraftListeners();
    restoreRentalContractDraft();
    renderRentalTabButtons(_activeRentalSubTab);
    updateRentalAutomationStatus();
    runRentalAutomation(false);

    if (!window.__rentalMobileMenuListenersBound) {
      window.__rentalMobileMenuListenersBound = true;
      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('click', function (evt) {
          const wrap = document.getElementById('rental-subtab-mobile-wrap');
          if (wrap && !wrap.contains(evt.target)) {
            closeRentalMobileSubTabMenu();
          }
          const actionBtn = evt.target && typeof evt.target.closest === 'function'
            ? evt.target.closest('[data-rrc-action="open"]')
            : null;
          if (actionBtn) {
            const targetId = actionBtn.getAttribute('data-rrc-id');
            const matchedRow = _rentalIncomeRowsCache.find(r => r && r.id === targetId);
            if (matchedRow) {
              window.openRentalReceiptPreviewModal(matchedRow);
            }
          }
        });
        document.addEventListener('keydown', function (evt) {
          if (evt.key === 'Escape') {
            closeRentalMobileSubTabMenu();
            window.closeRentalReceiptModal();
          }
        });
      }
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('forecaster:lang-changed', function () {
          renderRentalTabButtons(_activeRentalSubTab);
          renderRentalIncomeHistory();
        });
        window.addEventListener('forecaster:rental-workspace-refresh', function () {
          renderRentalManagement();
        });
      }
    }

    try {
      const params = new URLSearchParams(window.location.search || '');
      const viewParam = String(params.get('view') || '').trim().toLowerCase();
      const tabParam = String(params.get('tab') || '').trim().toLowerCase();
      if (viewParam === 'rentals') {
        if (typeof window.switchView === 'function') {
          window.switchView('rentals');
        }
        window.openRentalSubTab(tabParam || 'register');
      }
    } catch (_) {}
  }
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', initRentals);
  } else {
    initRentals();
  }
})();

/* ----------------------------------------------------------------------------
 * 2. VEHICLE FLEET & MOBILITY MANAGEMENT
 * ---------------------------------------------------------------------------- */
(function(){
  'use strict';
  const VDB='pro_vehicles', VFU='pro_vehicle_fuel', VMN='pro_vehicle_maintenance', PART='vehicle-spare-part';
  let vehicles=[], fuels=[], maint=[];

  Object.defineProperty(window,'vehicles',{get:()=>vehicles,set:(v)=>{vehicles=Array.isArray(v)?v:[];},configurable:true});
  Object.defineProperty(window,'fuels',{get:()=>fuels,set:(f)=>{fuels=Array.isArray(f)?f:[];},configurable:true});
  Object.defineProperty(window,'maint',{get:()=>maint,set:(m)=>{maint=Array.isArray(m)?m:[];},configurable:true});

  const GENERIC_SAMPLE_VEHICLE = {
    make: 'Generic Maker',
    model: 'Compact Sedan',
    year: 2024,
    plate: 'PLT 1001',
    odometer: 28000,
    nextMaintenanceOdometer: 35000,
    ownerName: 'Sample Vehicle Owner',
    trafficUnit: 'Regional Traffic Unit',
    bodyType: 'Sedan',
    color: 'Silver',
    fuelType: 'Petrol',
    engineCapacityCc: 1600,
    cylinders: 4
  };

  const SEED_VEHICLES = [
    {
      id: 'veh_sample_sedan_1',
      ...GENERIC_SAMPLE_VEHICLE,
      createdAt: '2026-08-01T10:00:00.000Z'
    },
    {
      id: 'veh_sample_hatch_2',
      make: 'Generic Maker',
      model: 'Sample Hatchback',
      year: 2023,
      plate: 'PLT 2002',
      odometer: 45250,
      nextMaintenanceOdometer: 50000,
      createdAt: '2026-08-01T10:00:00.000Z'
    }
  ];

  const SEED_FUELS = [
    {
      id: 'fuel_sedan_1',
      vehicleId: 'veh_sample_sedan_1',
      dateTime: '2026-10-22T15:30',
      odometer: 27400,
      liters: 42.5,
      cost: 595,
      principalAmount: 595,
      adminFee: 0,
      purchaseMode: 'direct',
      accountId: 'acc_general',
      paymentMethodId: 'acc_general',
      notes: 'Full tank - Octane 95',
      transportationType: 'Fuel'
    },
    {
      id: 'fuel_sedan_2',
      vehicleId: 'veh_sample_sedan_1',
      dateTime: '2026-10-30T11:45',
      odometer: 28000,
      liters: 38.0,
      cost: 532,
      principalAmount: 532,
      adminFee: 0,
      purchaseMode: 'direct',
      accountId: 'acc_general',
      paymentMethodId: 'acc_general',
      notes: 'Highway & City refill',
      transportationType: 'Fuel'
    }
  ];

  const SEED_MAINT = [
    {
      id: 'mnt_sedan_1',
      vehicleId: 'veh_sample_sedan_1',
      date: '2026-10-15',
      odometer: 25000,
      nextMaintenanceOdometer: 35000,
      description: 'Periodic Service: Synthetic Engine Oil & Filter',
      laborCost: 450,
      partsCost: 850,
      totalCost: 1300,
      parts: [
        { partId: 'part_engine_oil', name: 'Synthetic Motor Oil 5W-30', quantity: 1, unit: 'bottle', unitCost: 650, lifespan: 10000 },
        { partId: 'part_oil_filter', name: 'OEM Oil Filter Cartridge', quantity: 1, unit: 'pcs', unitCost: 200, lifespan: 10000 }
      ],
      accountId: 'acc_general',
      txnId: 'exp_mnt_mnt_sedan_1'
    }
  ];

  const SEED_PARTS = [
    {
      id: 'part_engine_oil',
      name: 'Synthetic Motor Oil 5W-30',
      itemType: 'vehicle-spare-part',
      category: 'Spare Parts',
      targetVehicleOrUnit: 'Generic Sedan (PLT 1001)',
      quantity: 5,
      unit: 'bottle',
      price: 650,
      threshold: 2,
      lifespan: 10000,
      sku: 'OIL-SYN-5W30',
      consumptionLogs: []
    },
    {
      id: 'part_oil_filter',
      name: 'OEM Oil Filter Cartridge',
      itemType: 'vehicle-spare-part',
      category: 'Spare Parts',
      targetVehicleOrUnit: 'Generic Sedan (PLT 1001)',
      quantity: 4,
      unit: 'pcs',
      price: 200,
      threshold: 1,
      lifespan: 10000,
      sku: 'FLT-OEM-123',
      consumptionLogs: []
    },
    {
      id: 'part_brake_pads',
      name: 'Front Ceramic Brake Pads',
      itemType: 'vehicle-spare-part',
      category: 'Spare Parts',
      targetVehicleOrUnit: 'Generic Sedan (PLT 1001)',
      quantity: 2,
      unit: 'set',
      price: 850,
      threshold: 1,
      lifespan: 40000,
      sku: 'BRK-CER-F',
      consumptionLogs: []
    }
  ];

  const scrubVehicleSensitiveForStorage = (list) => {
    if (typeof window !== 'undefined' && window.ForecasterStorageSecurity && typeof window.ForecasterStorageSecurity.scrubSensitiveForStorage === 'function') {
      return window.ForecasterStorageSecurity.scrubSensitiveForStorage(list);
    }
    const blocked = new Set(['chassisnumber', 'enginenumber', 'compulsoryinsurancenumber', 'vin', 'nationalid', 'tenantnationalid']);
    return (Array.isArray(list) ? list : []).map((v) => {
      if (!v || typeof v !== 'object') return v;
      const out = {};
      Object.keys(v).forEach((k) => {
        if (!blocked.has(String(k).toLowerCase().replace(/[^a-z0-9]/g, '')) && v[k] !== undefined) {
          out[k] = v[k];
        }
      });
      return out;
    });
  };

  const safeVehPersist = (key, val) => {
    if (typeof window !== 'undefined' && typeof window.safePersistLocalKey === 'function') {
      return window.safePersistLocalKey(key, val);
    }
    try {
      localStorage.setItem(key, val);
      return true;
    } catch (_) {
      return false;
    }
  };

  const save=(skipCloudNotify = false)=>{
    if (isDemoUser()) return;
    safeVehPersist(VDB,JSON.stringify(scrubVehicleSensitiveForStorage(vehicles)));
    safeVehPersist(VFU,JSON.stringify(fuels));
    safeVehPersist(VMN,JSON.stringify(maint));
    if (!skipCloudNotify && window.ForecasterCloudSync && !window.ForecasterCloudSync._isApplyingRemote && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
  };
  const esc=v=>String(v??'').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
  const money=v=>`EGP ${Number(v||0).toFixed(2)}`;
  const vget=id=>Array.isArray(vehicles)?vehicles.find(v=>v&&v.id===id):null;

  window.loadSyntheticDemoVehicles = function() {
    vehicles = JSON.parse(JSON.stringify(SEED_VEHICLES));
    fuels = JSON.parse(JSON.stringify(SEED_FUELS));
    maint = JSON.parse(JSON.stringify(SEED_MAINT));
    if (!Array.isArray(window.stockData)) window.stockData = [];
    SEED_PARTS.forEach(sp => {
      const existing = window.stockData.find(p => p.id === sp.id || (p.name && p.name.toLowerCase() === sp.name.toLowerCase()));
      if (!existing) {
        window.stockData.push(JSON.parse(JSON.stringify(sp)));
      } else if (!existing.lifespan) {
        existing.lifespan = sp.lifespan;
      }
    });
  };

  window.restoreRegisteredVehicles = function(force = false) {
    if (!force && vehicles && vehicles.length > 0) return false;

    if (force || !vehicles || vehicles.length === 0) {
      vehicles = JSON.parse(JSON.stringify(SEED_VEHICLES));
    } else {
      SEED_VEHICLES.forEach(sv => {
        if (!vehicles.some(v => v.id === sv.id || v.plate === sv.plate)) vehicles.push(JSON.parse(JSON.stringify(sv)));
      });
    }

    if (force || !fuels || fuels.length === 0) {
      fuels = JSON.parse(JSON.stringify(SEED_FUELS));
    } else {
      SEED_FUELS.forEach(sf => {
        if (!fuels.some(f => f.id === sf.id)) fuels.push(JSON.parse(JSON.stringify(sf)));
      });
    }

    if (force || !maint || maint.length === 0) {
      maint = JSON.parse(JSON.stringify(SEED_MAINT));
    } else {
      SEED_MAINT.forEach(sm => {
        if (!maint.some(m => m.id === sm.id)) maint.push(JSON.parse(JSON.stringify(sm)));
      });
    }

    // Ensure spare parts with lifespans are populated in stockData
    if (!Array.isArray(window.stockData)) window.stockData = [];
    SEED_PARTS.forEach(sp => {
      const existing = window.stockData.find(p => p.id === sp.id || (p.name && p.name.toLowerCase() === sp.name.toLowerCase()));
      if (!existing) {
        window.stockData.push(JSON.parse(JSON.stringify(sp)));
      } else if (!existing.lifespan) {
        existing.lifespan = sp.lifespan;
      }
    });
    if (!isDemoUser()) {
      safeVehPersist('pro_stock', JSON.stringify(window.stockData));
    }

    save();

    // Ensure associated transactions are synced into window.transactions under Transportation
    if (!Array.isArray(window.transactions)) window.transactions = [];

    // Sync maintenance expenses
    maint.forEach(m => {
      const txnId = m.txnId || ('exp_mnt_' + m.id);
      if (!window.transactions.some(t => t.id === txnId || t.refId === m.id)) {
        const v = vget(m.vehicleId);
        window.transactions.unshift({
          id: txnId,
          date: m.date,
          category: 'Transportation',
          subcategory: 'Vehicle Maintenance',
          icon: '🚗',
          amount: parseFloat(Number(m.totalCost || 0).toFixed(2)),
          description: `Vehicle Maintenance: ${v ? `${v.make} ${v.model} (${v.plate})` : 'Vehicle'} — ${m.description}`,
          type: 'expense',
          accountId: m.accountId || 'acc_general',
          refType: 'maintenance',
          refId: m.id
        });
      }
    });

    // Sync direct fuel expenses (installment fuel entries are linked to installmentPlans and never get a duplicate full-principal txn)
    fuels.forEach(rawFuel => {
      const f = normalizeFuelRecord(rawFuel);
      if (f.purchaseMode === 'installment' || f.installmentPlanId) return;
      const fuelTxnId = 'exp_fuel_' + f.id;
      if (!window.transactions.some(t => t.id === fuelTxnId || t.refId === f.id)) {
        const v = vget(f.vehicleId);
        const dtKey = (typeof window.normalizeCalendarDateKey === 'function' && window.normalizeCalendarDateKey(f.dateTime)) || fpLocalDateKey();
        window.transactions.unshift({
          id: fuelTxnId,
          date: dtKey,
          category: 'Transportation',
          subcategory: 'Fuel & Petrol',
          icon: '🚗',
          amount: parseFloat(Number(f.cost || 0).toFixed(2)),
          description: `Vehicle Fuel: ${v ? `${v.make} ${v.model} (${v.plate})` : 'Vehicle'} — ${f.liters}L (${f.notes || 'Refuel'})`,
          type: 'expense',
          status: f.status || 'confirmed',
          purchaseMode: 'direct',
          accountId: f.accountId || 'acc_general',
          paymentMethodId: f.paymentMethodId || f.accountId || 'acc_general',
          refType: 'fuel',
          refId: f.id
        });
      }
    });

    if (force && typeof window.saveTransactionsDatabase === 'function') window.saveTransactionsDatabase();

    window.renderVehicleManagement();
    if (force && typeof window.renderAllViews === 'function') window.renderAllViews();
    if (force && typeof window.triggerToast === 'function') {
      window.triggerToast('Registered vehicle, maintenance, and fuel records restored successfully!', 'success');
    }
    return true;
  };

  const isDemoUser = () => {
    try {
      if (typeof window.isDemoUser === 'function') return window.isDemoUser();
      if (localStorage.getItem('forecaster_is_demo') === 'true') return true;
      const u = JSON.parse(localStorage.getItem('forecaster_auth_user') || 'null');
      if (u && (u.isDemo || u.email === 'demo@forecasterpro.com' || u.vaultId === 'demo-showcase-vault')) return true;
      const vaultId = localStorage.getItem('forecaster_active_vault_id') || '';
      if (vaultId === 'demo-showcase-vault') return true;
    } catch (e) {}
    return false;
  };

  window.cleanDemoDataIfNonDemo = function() {
    if (isDemoUser()) return;
    const demoVehIds = new Set(['veh_sample_sedan_1', 'veh_sample_hatch_2']);
    const demoPartIds = new Set(['part_engine_oil', 'part_oil_filter', 'part_brake_pads', 'stk_demo_1']);
    const demoPharmacyIds = new Set(['phm_med_omega', 'phm_med_panadol', 'phm_med_magnesium', 'phm_med_catafast', 'phm_med_neurobion', 'phm_med_dolfen', 'stk_panadol']);
    const demoTxnIds = new Set([
      'tx_init_1', 'tx_init_2', 'tx_init_3', 'tx_init_4',
      'tx_demo_1', 'tx_demo_2', 'tx_demo_3', 'tx_demo_4',
      'exp_mnt_mnt_sedan_1', 'exp_fuel_fuel_sedan_1', 'exp_fuel_fuel_sedan_2', 'exp_fuel_fuel_hatch_1',
      'exp_phm_omega', 'exp_phm_panadol', 'exp_phm_magnesium', 'exp_phm_catafast'
    ]);
    const demoAccIds = new Set(['acc_cash_default', 'acc_bank_default', 'acc_wallet_default']);

    let vehChanged = false;
    if (Array.isArray(vehicles) && vehicles.some(v => v && demoVehIds.has(v.id))) {
      vehicles = vehicles.filter(v => v && !demoVehIds.has(v.id));
      vehChanged = true;
    }
    if (Array.isArray(fuels) && fuels.some(f => f && (f.id === 'fuel_sedan_1' || f.id === 'fuel_sedan_2' || f.id === 'fuel_hatch_1' || demoVehIds.has(f.vehicleId)))) {
      fuels = fuels.filter(f => f && f.id !== 'fuel_sedan_1' && f.id !== 'fuel_sedan_2' && f.id !== 'fuel_hatch_1' && !demoVehIds.has(f.vehicleId));
      vehChanged = true;
    }
    if (Array.isArray(maint) && maint.some(m => m && (m.id === 'mnt_sedan_1' || demoVehIds.has(m.vehicleId)))) {
      maint = maint.filter(m => m && m.id !== 'mnt_sedan_1' && !demoVehIds.has(m.vehicleId));
      vehChanged = true;
    }
    if (vehChanged) {
      save(!localStorage.getItem('forecaster_auth_token'));
    }

    let anyChanged = vehChanged;

    if (Array.isArray(window.stockData) && window.stockData.some(p => p && demoPartIds.has(p.id))) {
      window.stockData = window.stockData.filter(p => p && !demoPartIds.has(p.id));
      if (localStorage.getItem('pro_stock') !== null) safeVehPersist('pro_stock', JSON.stringify(window.stockData));
      anyChanged = true;
    }

    if (Array.isArray(window.pharmacyData) && window.pharmacyData.some(p => p && demoPharmacyIds.has(p.id))) {
      window.pharmacyData = window.pharmacyData.filter(p => p && !demoPharmacyIds.has(p.id));
      if (localStorage.getItem('pro_pharmacy') !== null) safeVehPersist('pro_pharmacy', JSON.stringify(window.pharmacyData));
      anyChanged = true;
    }

    if (Array.isArray(window.transactions) && window.transactions.some(t => t && (demoTxnIds.has(t.id) || demoVehIds.has(t.refId) || t.refId === 'mnt_toyota_40k' || t.refId === 'fuel_toyota_1' || t.refId === 'fuel_toyota_2' || t.refId === 'fuel_elantra_1' || t.refId === 'mnt_sedan_1' || t.refId === 'fuel_sedan_1' || t.refId === 'fuel_sedan_2'))) {
      window.transactions = window.transactions.filter(t => t && !demoTxnIds.has(t.id) && !demoVehIds.has(t.refId) && t.refId !== 'mnt_toyota_40k' && t.refId !== 'fuel_toyota_1' && t.refId !== 'fuel_toyota_2' && t.refId !== 'fuel_elantra_1' && t.refId !== 'mnt_sedan_1' && t.refId !== 'fuel_sedan_1' && t.refId !== 'fuel_sedan_2');
      if (localStorage.getItem('pro_transactions') !== null) safeVehPersist('pro_transactions', JSON.stringify(window.transactions));
      anyChanged = true;
    }

    if (Array.isArray(window.accounts) && window.accounts.some(a => a && demoAccIds.has(a.id))) {
      window.accounts = window.accounts.filter(a => a && !demoAccIds.has(a.id));
      if (localStorage.getItem('pro_accounts') !== null) safeVehPersist('pro_accounts', JSON.stringify(window.accounts));
      anyChanged = true;
    }

    const demoRentalPropIds = new Set(['prop_pi_101', 'prop_pi_102', 'prop_pi_103']);
    const demoRentalContractIds = new Set(['rc_demo_101', 'rc_demo_102']);
    try {
      const rawRentalProps = localStorage.getItem('pro_rental_properties_v1');
      const curRentalProps = rawRentalProps !== null ? JSON.parse(rawRentalProps || '[]') : [];
      if (Array.isArray(curRentalProps) && curRentalProps.some(p => p && demoRentalPropIds.has(p.id))) {
        const cleanedProps = curRentalProps.filter(p => p && !demoRentalPropIds.has(p.id));
        safeVehPersist('pro_rental_properties_v1', JSON.stringify(cleanedProps));
        if (typeof window.rpmLoad === 'function') window.rpmLoad();
        if (typeof window.rpmRenderDropdown === 'function') window.rpmRenderDropdown();
        anyChanged = true;
      }
      const rawRentalContracts = localStorage.getItem('pro_rental_contracts_v1');
      const curRentalContracts = rawRentalContracts !== null ? JSON.parse(rawRentalContracts || '[]') : [];
      if (Array.isArray(curRentalContracts) && curRentalContracts.some(c => c && demoRentalContractIds.has(c.id))) {
        const cleanedContracts = curRentalContracts.filter(c => c && !demoRentalContractIds.has(c.id));
        safeVehPersist('pro_rental_contracts_v1', JSON.stringify(cleanedContracts));
        if (typeof window.loadRentalDatabase === 'function') window.loadRentalDatabase();
        if (typeof window.renderRentalManagement === 'function') window.renderRentalManagement();
        anyChanged = true;
      }
    } catch (e) {}

    if (anyChanged) {
      if (typeof window.populateAccountSelects === 'function') {
        try { window.populateAccountSelects(); } catch (e) {}
      }
      if (typeof window.renderVehicleManagement === 'function') {
        try { window.renderVehicleManagement(); } catch (e) {}
      }
      if (typeof window.renderAllViews === 'function') {
        try { window.renderAllViews(); } catch (e) {}
      }
    }
  };

  const load = () => {
    if (isDemoUser()) {
      if (!Array.isArray(vehicles) || vehicles.length === 0) {
        window.loadSyntheticDemoVehicles();
      } else if (Array.isArray(window.stockData)) {
        SEED_PARTS.forEach(sp => {
          const existing = window.stockData.find(p => p.id === sp.id || (p.name && p.name.toLowerCase() === sp.name.toLowerCase()));
          if (existing && !existing.lifespan) {
            existing.lifespan = sp.lifespan;
          }
        });
      }
      return;
    }

    const hasSession = typeof window.hasActiveClientSession === 'function'
      ? window.hasActiveClientSession()
      : Boolean(localStorage.getItem('forecaster_explicit_logout') !== 'true' && localStorage.getItem('forecaster_auth_user') && (localStorage.getItem('forecaster_auth_token') || window.__forecasterSupabaseConnected));

    if (!hasSession) {
      vehicles = [];
      fuels = [];
      maint = [];
      return;
    }

    const rawVeh = localStorage.getItem(VDB);
    if (rawVeh !== null) {
      try { vehicles = JSON.parse(rawVeh || '[]'); } catch (e) { vehicles = []; }
    } else if (!window._forecasterHydratedFromCloud || !Array.isArray(vehicles)) {
      vehicles = [];
    }
    const rawFuel = localStorage.getItem(VFU);
    if (rawFuel !== null) {
      try {
        const parsedFuel = JSON.parse(rawFuel || '[]');
        fuels = Array.isArray(parsedFuel) ? parsedFuel.filter(Boolean).map(normalizeFuelRecord) : [];
      } catch (e) { fuels = []; }
    } else if (!window._forecasterHydratedFromCloud || !Array.isArray(fuels)) {
      fuels = [];
    } else {
      fuels = fuels.filter(Boolean).map(normalizeFuelRecord);
    }
    const rawMaint = localStorage.getItem(VMN);
    if (rawMaint !== null) {
      try { maint = JSON.parse(rawMaint || '[]'); } catch (e) { maint = []; }
    } else if (!window._forecasterHydratedFromCloud || !Array.isArray(maint)) {
      maint = [];
    }
    window.cleanDemoDataIfNonDemo();
  };
  window.loadVehicleDatabase = load;
  const parts=()=>Array.isArray(window.stockData)?window.stockData.filter(p=>p&&!p.isHidden&&(p.itemType===PART||p.itemType==='residential-spare-part')):[];
  const pget=id=>Array.isArray(window.stockData)?window.stockData.find(p=>p.id===id):null;
  const nowInput=()=>{const d=new Date();d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,16)};
  const today=()=>fpLocalDateKey();

  function populateVehicles(){
    ['vehicle-fuel-vehicle','vehicle-maint-vehicle'].forEach(id=>{
      const el=document.getElementById(id);
      if(!el || document.activeElement === el) return;
      const old=el.value;
      const newHtml = '<option value="">Select vehicle...</option>'+vehicles.map(v=>`<option value="${esc(v.id)}">${esc(v.make)} ${esc(v.model)} • ${esc(v.plate)}</option>`).join('');
      if (el.innerHTML !== newHtml) {
        el.innerHTML = newHtml;
        if(old&&vget(old))el.value=old;
      }
    });
    const mv=document.getElementById('vehicle-maint-vehicle');
    if(mv&&!mv._hasAutoOdo){
      mv._hasAutoOdo=true;
      mv.addEventListener('change',function(){
        const v=vget(this.value);
        if(v){
          const odEl=document.getElementById('vehicle-maint-odometer');
          if(odEl && (!odEl.value || parseFloat(odEl.value) <= 0)) odEl.value=v.odometer||0;
          window.updateCalculatedNextMaintenanceOdo();
        }
      });
    }
  }

  function populatePartSelect(el){
    if(!el || document.activeElement === el) return;
    const old=el.value;
    const newHtml = '<option value="">Select spare part...</option>'+parts().map(p=>{
      const ls=Number(p.lifespan||0)>0?` • Lifespan: ${Number(p.lifespan).toLocaleString()} km`:'';
      return `<option value="${esc(p.id)}">${esc(p.name)} • ${Number(p.quantity||0)} ${esc(p.unit||'units')} @ ${money(p.price)}${ls}</option>`;
    }).join('');
    if (el.innerHTML !== newHtml) {
      el.innerHTML = newHtml;
      if(old&&pget(old))el.value=old;
    }
  }

  function refreshParts(){document.querySelectorAll('.vehicle-part-select').forEach(populatePartSelect);}

  window.updateVehiclePartRowLifespan = function(row) {
    if(!row) return;
    const select = row.querySelector('.vehicle-part-select');
    const badge = row.querySelector('.part-lifespan-badge');
    if(!select || !badge) return;
    const p = pget(select.value);
    const ls = Number(p?.lifespan || 0);
    if(p && ls > 0){
      badge.textContent = `⏱️ Lifespan: +${ls.toLocaleString()} km`;
      badge.classList.remove('hidden');
    } else {
      badge.textContent = '';
      badge.classList.add('hidden');
    }
  };

  window.updateCalculatedNextMaintenanceOdo = function() {
    const curOdoInput = document.getElementById('vehicle-maint-odometer');
    const nextOdoInput = document.getElementById('vehicle-maint-next-odometer');
    const hintEl = document.getElementById('vehicle-maint-next-odo-hint');
    if (!curOdoInput || !nextOdoInput) return;

    let curOdo = parseFloat(curOdoInput.value);
    if (!Number.isFinite(curOdo) || curOdo <= 0) {
      const vId = document.getElementById('vehicle-maint-vehicle')?.value;
      const v = vget(vId);
      if (v && Number(v.odometer || 0) > 0) {
        curOdo = Number(v.odometer);
      }
    }

    const rows = document.querySelectorAll('#vehicle-maint-parts .vehicle-part-row');
    const lifespans = [];
    rows.forEach(r => {
      const select = r.querySelector('.vehicle-part-select');
      const p = pget(select?.value);
      if (p && Number(p.lifespan || 0) > 0) {
        lifespans.push(Number(p.lifespan));
      }
    });

    if (lifespans.length > 0 && Number.isFinite(curOdo) && curOdo >= 0) {
      const minLifespan = Math.min(...lifespans);
      const calculated = curOdo + minLifespan;
      nextOdoInput.value = calculated;
      if (hintEl) {
        hintEl.textContent = `⚡ Next service auto-calculated: ${curOdo.toLocaleString()} km (Current) + ${minLifespan.toLocaleString()} km (Lifespan) = ${calculated.toLocaleString()} km`;
        hintEl.classList.remove('hidden');
      }
    } else if (hintEl) {
      hintEl.classList.add('hidden');
    }
  };

  window.addVehiclePartRow=function(){
    const box=document.getElementById('vehicle-maint-parts');if(!box)return;
    const row=document.createElement('div');row.className='vehicle-part-row flex items-start gap-2';
    row.innerHTML='<div class="flex-1 min-w-0"><div class="flex items-center justify-between mb-1"><label class="block text-[9px] font-bold text-slate-400">Part</label><span class="part-lifespan-badge text-[10px] text-blue-600 dark:text-blue-400 font-bold hidden"></span></div><select class="vehicle-part-select w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-2 text-xs font-semibold"></select></div><div class="w-20"><label class="block text-[9px] font-bold text-slate-400 mb-1">Qty</label><input type="number" min="0.01" step="0.01" value="1" class="vehicle-part-qty w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-2 text-xs font-semibold"></div><button type="button" class="h-[34px] self-end bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl font-black px-2.5" onclick="this.closest(\'.vehicle-part-row\').remove();updateVehiclePartsTotal();updateCalculatedNextMaintenanceOdo();">×</button>';
    box.appendChild(row);
    const sel=row.querySelector('select');
    populatePartSelect(sel);
    sel.addEventListener('change',()=>{
      window.updateVehiclePartsTotal();
      window.updateVehiclePartRowLifespan(row);
      window.updateCalculatedNextMaintenanceOdo();
    });
    row.querySelector('input').addEventListener('input',()=>{
      window.updateVehiclePartsTotal();
    });
    window.updateVehiclePartsTotal();
  };

  window.updateVehiclePartsTotal=function(){
    const total=[...document.querySelectorAll('#vehicle-maint-parts .vehicle-part-row')].reduce((sum,r)=>{
      const p=pget(r.querySelector('select')?.value);
      return sum+(p?Number(r.querySelector('input')?.value||0)*Number(p.price||0):0);
    },0);
    const el=document.getElementById('vehicle-maint-parts-total');
    if(el) el.textContent=`Parts value: ${money(total)}`;
  };

  window.prefillVehicleFromLicensePhoto = function(){
    if (typeof window.resetVehicleForm === 'function') window.resetVehicleForm();
  };

  window.resetVehicleForm=function(){
    document.getElementById('vehicle-registration-form')?.reset();
    document.getElementById('vehicle-edit-id').value='';
    const nextOdoEl = document.getElementById('vehicle-next-odometer');
    if (nextOdoEl) nextOdoEl.value = '';
    const fuelTypeEl = document.getElementById('vehicle-fuel-type');
    if (fuelTypeEl) fuelTypeEl.value = 'Petrol';
    document.getElementById('vehicle-save-btn').textContent='Register Vehicle';
  };

  window.handleVehicleRegistration=function(e){
    e.preventDefault();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot modify fleet vehicles.', 'error');
      return;
    }
    const getStr = (id) => (document.getElementById(id)?.value || '').trim();
    const make=getStr('vehicle-make'),model=getStr('vehicle-model'),year=Number(document.getElementById('vehicle-year').value),plate=getStr('vehicle-plate'),odo=Number(document.getElementById('vehicle-odometer').value),edit=getStr('vehicle-edit-id');
    const nextOdo=Number(document.getElementById('vehicle-next-odometer')?.value)||0;
    const ownerName=getStr('vehicle-owner-name');
    const trafficUnit=getStr('vehicle-traffic-unit');
    const bodyType=getStr('vehicle-body-type');
    const color=getStr('vehicle-color');
    const fuelType=getStr('vehicle-fuel-type') || 'Petrol';
    const engineCcRaw=getStr('vehicle-engine-cc');
    const engineCapacityCc=engineCcRaw ? Number(engineCcRaw) : 0;
    const cylRaw=getStr('vehicle-cylinders');
    const cylinders=cylRaw ? Number(cylRaw) : 0;
    const engineNumber=getStr('vehicle-engine-number');
    const chassisNumber=getStr('vehicle-chassis-number');
    const compulsoryInsuranceNumber=getStr('vehicle-insurance-number');
    const licenseIssueDate=getStr('vehicle-license-issue');
    const licenseExpiryDate=getStr('vehicle-license-expiry');
    const inspRaw=getStr('vehicle-inspection-year');
    const technicalInspectionYear=inspRaw ? Number(inspRaw) : 0;

    if(!make||!model||!plate||!Number.isFinite(year)||!Number.isFinite(odo)||odo<0){if (typeof window.triggerToast === 'function') window.triggerToast('Complete the vehicle fields with valid values.','error');return}
    const key=plate.replace(/\s+/g,'').toUpperCase();
    if(vehicles.some(v=>v.id!==edit&&String(v.plate).replace(/\s+/g,'').toUpperCase()===key)){if (typeof window.triggerToast === 'function') window.triggerToast('Duplicate License Plate / ID.','error');return}

    const licenseMeta = {
      ownerName,
      trafficUnit,
      bodyType,
      color,
      fuelType,
      engineCapacityCc: Number.isFinite(engineCapacityCc) && engineCapacityCc > 0 ? engineCapacityCc : undefined,
      cylinders: Number.isFinite(cylinders) && cylinders > 0 ? cylinders : undefined,
      engineNumber,
      chassisNumber,
      compulsoryInsuranceNumber,
      licenseIssueDate,
      licenseExpiryDate,
      technicalInspectionYear: Number.isFinite(technicalInspectionYear) && technicalInspectionYear > 0 ? technicalInspectionYear : undefined
    };

    let savedVehicle = null;
    if(edit){
      const v=vget(edit);
      if(odo<Number(v.odometer||0)){if (typeof window.triggerToast === 'function') window.triggerToast('Odometer cannot move backwards.','error');return}
      Object.assign(v,{make,model,year,plate,odometer:odo,nextMaintenanceOdometer:nextOdo},licenseMeta);
      savedVehicle = v;
      if (typeof window.triggerToast === 'function') window.triggerToast('Vehicle updated.','success');
    }else{
      savedVehicle = Object.assign({id:'veh_'+Date.now()+Math.random().toString(36).slice(2,6),make,model,year,plate,odometer:odo,nextMaintenanceOdometer:nextOdo,createdAt:new Date().toISOString()},licenseMeta);
      vehicles.push(savedVehicle);
      if (typeof window.triggerToast === 'function') window.triggerToast('Vehicle registered.','success');
    }
    save();
    if (savedVehicle && window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertVehicle === 'function') {
      window.ForecasterSupabase.upsertVehicle(savedVehicle);
    }
    window.resetVehicleForm();window.renderVehicleManagement();
  };

  window.editVehicle=function(id){
    const v=vget(id);if(!v)return;
    const setVal=(domId,val)=>{const el=document.getElementById(domId);if(el)el.value=(val!==undefined&&val!==null)?val:'';};
    setVal('vehicle-make', v.make);
    setVal('vehicle-model', v.model);
    setVal('vehicle-year', v.year);
    setVal('vehicle-plate', v.plate);
    setVal('vehicle-odometer', v.odometer);
    setVal('vehicle-next-odometer', v.nextMaintenanceOdometer || '');
    setVal('vehicle-owner-name', v.ownerName || '');
    setVal('vehicle-traffic-unit', v.trafficUnit || '');
    setVal('vehicle-body-type', v.bodyType || '');
    setVal('vehicle-color', v.color || '');
    setVal('vehicle-fuel-type', v.fuelType || 'Petrol');
    setVal('vehicle-engine-cc', v.engineCapacityCc || '');
    setVal('vehicle-cylinders', v.cylinders || '');
    setVal('vehicle-engine-number', v.engineNumber || '');
    setVal('vehicle-chassis-number', v.chassisNumber || '');
    setVal('vehicle-insurance-number', v.compulsoryInsuranceNumber || '');
    setVal('vehicle-license-issue', v.licenseIssueDate || '');
    setVal('vehicle-license-expiry', v.licenseExpiryDate || '');
    setVal('vehicle-inspection-year', v.technicalInspectionYear || '');
    document.getElementById('vehicle-edit-id').value=id;
    document.getElementById('vehicle-save-btn').textContent='Update Vehicle';
    document.getElementById('view-vehicles')?.scrollIntoView({behavior:'smooth',block:'start'});
  };

  window.deleteVehicle=function(id){
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canDeleteOrRestore === 'function' && !window.ForecasterAuth.canDeleteOrRestore()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Restricted: only Owners, Managers, or Admins can delete vehicles.', 'error');
      return;
    }
    if(fuels.some(x=>x.vehicleId===id)||maint.some(x=>x.vehicleId===id)){if (typeof window.triggerToast === 'function') window.triggerToast('Vehicle cannot be deleted while history exists.','error');return}
    if(!confirm('Delete this vehicle?'))return;
    vehicles=vehicles.filter(v=>v.id!==id);
    save();
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteVehicle === 'function') {
      window.ForecasterSupabase.deleteVehicle(id);
    }
    window.renderVehicleManagement();
    if (typeof window.triggerToast === 'function') window.triggerToast('Vehicle removed.','success');
  };

  function isArLang() {
    if (typeof window.getAppLanguageSafe === 'function') return window.getAppLanguageSafe() === 'ar';
    return (window.ForecasterI18n && typeof window.ForecasterI18n.getLang === 'function' && window.ForecasterI18n.getLang() === 'ar');
  }

  function fuelLocalDateKey(dtStr) {
    if (typeof window.normalizeCalendarDateKey === 'function') {
      const k = window.normalizeCalendarDateKey(dtStr);
      if (k) return k;
    }
    const m = String(dtStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    return fpLocalDateKey();
  }

  function normalizeFuelRecord(raw) {
    if (!raw || typeof raw !== 'object') return raw;
    const isInst = raw.purchaseMode === 'installment' || Boolean(raw.installmentPlanId);
    const mode = isInst ? 'installment' : 'direct';
    const baseCost = Math.max(0, Number(raw.principalAmount ?? raw.cost ?? 0) || 0);
    const feeVal = isInst ? Math.max(0, Number(raw.adminFee ?? raw.installmentMeta?.adminFee ?? 0) || 0) : 0;
    const liters = Math.max(0, Number(raw.liters ?? 0) || 0);
    const ppl = liters > 0 ? Number((baseCost / liters).toFixed(2)) : 0;
    const accId = raw.accountId || raw.paymentMethodId || 'acc_general';
    const pmId = raw.paymentMethodId || accId;
    return {
      ...raw,
      purchaseMode: mode,
      cost: Number((raw.cost !== undefined && raw.cost !== null ? Number(raw.cost) : baseCost).toFixed(2)),
      principalAmount: Number(baseCost.toFixed(2)),
      adminFee: Number(feeVal.toFixed(2)),
      pricePerLiter: raw.pricePerLiter !== undefined && Number.isFinite(Number(raw.pricePerLiter)) ? Number(raw.pricePerLiter) : ppl,
      accountId: accId,
      paymentMethodId: pmId
    };
  }
  window.normalizeFuelRecord = normalizeFuelRecord;

  function formatPaymentMethodLabel(pmKey, ar) {
    const map = {
      cash: ar ? 'نقدي' : 'Cash',
      debit_card: ar ? 'بطاقة خصم' : 'Debit Card',
      credit_card: ar ? 'بطاقة ائتمان' : 'Credit Card',
      bank_transfer: ar ? 'تحويل بنكي' : 'Bank Transfer',
      wallet: ar ? 'محفظة' : 'Wallet',
      bnpl: ar ? 'مزود تقسيط' : 'Installment Provider'
    };
    return map[String(pmKey || '').toLowerCase()] || '';
  }

  window.updateVehicleFuelUnitPriceHint = function() {
    const hintEl = document.getElementById('vehicle-fuel-ppl-hint');
    if (!hintEl) return;
    const lit = Number(document.getElementById('vehicle-fuel-liters')?.value || 0);
    const cost = Number(document.getElementById('vehicle-fuel-cost')?.value || 0);
    if (lit > 0 && cost >= 0) {
      hintEl.textContent = `${(cost / lit).toFixed(2)} EGP/L`;
    } else {
      hintEl.textContent = '';
    }
  };

  window.handleVehicleFuelCostChange = function() {
    window.updateVehicleFuelUnitPriceHint();
    const modeInput = document.getElementById('vehicle-fuel-purchase-mode');
    if (modeInput && modeInput.value === 'installment') {
      const totalEl = document.getElementById('vehicle-fuel-inst-total');
      const costVal = parseFloat(document.getElementById('vehicle-fuel-cost')?.value || '0');
      if (totalEl && totalEl.dataset.userEdited !== '1' && Number.isFinite(costVal) && costVal >= 0) {
        totalEl.value = costVal > 0 ? costVal.toFixed(2) : '';
        if (typeof window.recalcVehicleFuelInstallmentPreview === 'function') {
          window.recalcVehicleFuelInstallmentPreview('principal');
        }
      }
    }
  };

  window.resetVehicleFuelForm = function() {
    const formEl = document.getElementById('vehicle-fuel-form');
    if (formEl) formEl.reset();
    const editEl = document.getElementById('vehicle-fuel-edit-id');
    if (editEl) editEl.value = '';
    const dtEl = document.getElementById('vehicle-fuel-datetime');
    if (dtEl) dtEl.value = nowInput();
    const pplEl = document.getElementById('vehicle-fuel-ppl-hint');
    if (pplEl) pplEl.textContent = '';
    const saveBtn = document.getElementById('vehicle-fuel-save-btn');
    if (saveBtn) saveBtn.textContent = isArLang() ? 'حفظ عملية الوقود' : 'Save Fuel Transaction';
    const cancelBtn = document.getElementById('vehicle-fuel-cancel-btn');
    if (cancelBtn) cancelBtn.classList.add('hidden');
    if (typeof window.resetVehicleFuelPurchaseState === 'function') {
      window.resetVehicleFuelPurchaseState();
    }
  };

  function isFuelTxnPending(t) {
    if (!t) return false;
    if (typeof window.isPendingTransaction === 'function') return window.isPendingTransaction(t);
    const st = String(t.status || '').toLowerCase();
    return st === 'pending' || st === 'pending_confirmation';
  }

  function partitionFuelPlanRows(planId) {
    if (!planId || !Array.isArray(window.transactions)) {
      return { allRows: [], pendingRows: [], paidRows: [], paidMonthlyRows: [], paidDownPayments: [] };
    }
    const allRows = window.transactions.filter(t => t && t.installmentPlanId === planId);
    const pendingRows = [];
    const paidRows = [];
    const paidMonthlyRows = [];
    const paidDownPayments = [];
    allRows.forEach(t => {
      if (isFuelTxnPending(t)) {
        pendingRows.push(t);
      } else {
        paidRows.push(t);
        if (t.installmentMeta && t.installmentMeta.isDownPayment) {
          paidDownPayments.push(t);
        } else if (!t.isInstaPayFee && !t.isCollectionFee && !t.isAdminFeeSplit && !t.isOrderFee && !(t.installmentMeta && t.installmentMeta.isPlanAnchor)) {
          paidMonthlyRows.push(t);
        }
      }
    });
    return { allRows, pendingRows, paidRows, paidMonthlyRows, paidDownPayments };
  }

  function cleanupFuelLinkedRowsAndPlan(fuelId, oldPlanId, opts = true) {
    const options = (typeof opts === 'object' && opts !== null)
      ? { preserveConfirmed: opts.preserveConfirmed !== false, removeDirectTxn: opts.removeDirectTxn !== false, removePlan: opts.removePlan !== false }
      : { preserveConfirmed: !opts ? true : true, removeDirectTxn: true, removePlan: true };

    if (!Array.isArray(window.transactions)) {
      return { removedTxns: [], preservedPaidTxns: [], pendingRemovedCount: 0, paidPreservedCount: 0 };
    }

    const removedTxns = [];
    const preservedPaidTxns = [];
    let pendingRemovedCount = 0;

    window.transactions.forEach(t => {
      if (!t) return;
      const matchesFuelDirect = options.removeDirectTxn && (
        (t.id === ('exp_fuel_' + fuelId)) ||
        (t.refType === 'fuel' && t.refId === fuelId && !t.installmentPlanId)
      );
      const matchesPlan = Boolean(oldPlanId && t.installmentPlanId === oldPlanId);

      if (matchesFuelDirect) {
        removedTxns.push(t);
      } else if (matchesPlan) {
        if (options.preserveConfirmed && !isFuelTxnPending(t)) {
          preservedPaidTxns.push(t);
        } else {
          removedTxns.push(t);
          if (isFuelTxnPending(t)) pendingRemovedCount += 1;
        }
      }
    });

    // Cascade-remove any orphaned linked fee rows attached to removed direct or pending fuel rows
    if (removedTxns.length > 0) {
      const removeIds = new Set(removedTxns.map(t => t.id));
      const removeGroups = new Set(removedTxns.map(t => t.transferGroupId).filter(Boolean));
      const removeOrders = new Set(removedTxns.map(t => t.orderGroupId).filter(Boolean));
      window.transactions.forEach(t => {
        if (!t || removeIds.has(t.id)) return;
        const isLinkedFee = (t.linkedMainTxnId && removeIds.has(t.linkedMainTxnId)) ||
          (t.transferGroupId && removeGroups.has(t.transferGroupId) && (t.isInstaPayFee || t.isCollectionFee)) ||
          (t.orderGroupId && removeOrders.has(t.orderGroupId) && t.isOrderFee);
        if (isLinkedFee && (!options.preserveConfirmed || isFuelTxnPending(t) || (t.linkedMainTxnId && removeIds.has(t.linkedMainTxnId)))) {
          removedTxns.push(t);
          removeIds.add(t.id);
        }
      });
      window.transactions = window.transactions.filter(t => !(t && removeIds.has(t.id)));
      if (typeof window.saveTransactionsDatabase === 'function') window.saveTransactionsDatabase();
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransaction === 'function') {
        removedTxns.forEach(t => { if (t?.id) window.ForecasterSupabase.deleteTransaction(t.id); });
      }
    }

    if (options.removePlan && oldPlanId && Array.isArray(window.installmentPlans)) {
      const idx = window.installmentPlans.findIndex(p => p && p.id === oldPlanId);
      if (idx !== -1) {
        const plan = window.installmentPlans[idx];
        const stillLinkedPending = (window.transactions || []).some(t => t && t.installmentPlanId === oldPlanId && isFuelTxnPending(t));
        if (!stillLinkedPending && (plan.refId === fuelId || plan.fuelId === fuelId || plan.fuelLogId === fuelId || preservedPaidTxns.length === 0)) {
          window.installmentPlans.splice(idx, 1);
          if (typeof window.saveInstallmentPlansDatabase === 'function') window.saveInstallmentPlansDatabase();
        }
      }
    }

    return {
      removedTxns,
      preservedPaidTxns,
      pendingRemovedCount,
      paidPreservedCount: preservedPaidTxns.length
    };
  }

  function clearFuelInstallmentProps(fuel) {
    delete fuel.installmentPlanId;
    delete fuel.installmentMeta;
    delete fuel.installmentCount;
    delete fuel.provider;
    delete fuel.providerTag;
    delete fuel.downPayment;
    delete fuel.feeMode;
    delete fuel.feeHandling;
    delete fuel.feeInputVal;
    delete fuel.collectionFee;
    delete fuel.collectionFeeMode;
    delete fuel.roundingMode;
    delete fuel.reminderStartDay;
    delete fuel.reminderEndDay;
    delete fuel.monthlyAmount;
    delete fuel.firstDueDate;
    delete fuel.totalFinancedCost;
    fuel.adminFee = 0;
  }

  window.computeVehicleFuelMetrics = function(fuelList, plansList, txnsList, vehicleIdFilter) {
    const srcFuels = (Array.isArray(fuelList) ? fuelList : fuels).filter(Boolean).map(normalizeFuelRecord);
    const filteredFuels = vehicleIdFilter ? srcFuels.filter(f => f.vehicleId === vehicleIdFilter) : srcFuels;
    const plans = Array.isArray(plansList) ? plansList : (Array.isArray(window.installmentPlans) ? window.installmentPlans : []);
    const txns = Array.isArray(txnsList) ? txnsList : (Array.isArray(window.transactions) ? window.transactions : []);
    const planById = {};
    plans.forEach(p => { if (p && p.id) planById[p.id] = p; });

    let directFuelSpend = 0;
    let installmentPrincipal = 0;
    let installmentFees = 0;
    let pendingInstallmentCount = 0;
    let pendingInstallmentAmount = 0;
    let paidInstallmentCount = 0;
    let paidInstallmentAmount = 0;
    const seenPlanIds = new Set();
    const byVehicle = {};
    const enrichedById = {};

    filteredFuels.forEach(f => {
      const isInst = f.purchaseMode === 'installment' || Boolean(f.installmentPlanId);
      const plan = f.installmentPlanId ? (planById[f.installmentPlanId] || null) : null;
      const meta = (f.installmentMeta && typeof f.installmentMeta === 'object') ? f.installmentMeta : {};
      // Base fuel principal strictly excludes installment financing/admin fees
      const basePrincipal = Math.max(0, Number(
        isInst
          ? (f.principalAmount ?? meta.principal ?? plan?.principalAmount ?? f.cost ?? 0)
          : (f.cost ?? f.principalAmount ?? 0)
      ) || 0);
      const adminFee = isInst
        ? Math.max(0, Number(f.adminFee ?? meta.adminFee ?? plan?.adminFee ?? 0) || 0)
        : 0;
      const totalFinancedCost = Number((basePrincipal + adminFee).toFixed(2));

      let rowPendingCount = 0;
      let rowPendingAmt = 0;
      let rowPaidCount = 0;
      let rowPaidAmt = 0;
      let rowDownPayment = isInst ? Math.max(0, Number(f.downPayment ?? meta.downPayment ?? plan?.downPayment ?? 0) || 0) : 0;
      let tenure = isInst ? Math.max(0, parseInt(f.installmentCount ?? meta.installmentCount ?? plan?.installmentCount ?? 0, 10) || 0) : 0;
      let monthlyAmt = isInst ? Math.max(0, Number(f.monthlyAmount ?? meta.monthlyAmount ?? plan?.monthlyAmount ?? 0) || 0) : 0;

      if (isInst && f.installmentPlanId) {
        const planTxns = txns.filter(t => t && t.installmentPlanId === f.installmentPlanId && !t.isInstaPayFee && !t.isCollectionFee && !t.isAdminFeeSplit && !t.isOrderFee && !(t.installmentMeta && (t.installmentMeta.isDownPayment || t.installmentMeta.isPlanAnchor)));
        planTxns.forEach(t => {
          const amt = Math.max(0, Number(t.amount || 0) || 0);
          const isPend = (typeof window.isPendingTransaction === 'function')
            ? window.isPendingTransaction(t)
            : (String(t.status || '').toLowerCase() === 'pending' || String(t.status || '').toLowerCase() === 'pending_confirmation');
          if (isPend) {
            rowPendingCount += 1;
            rowPendingAmt += amt;
          } else {
            rowPaidCount += 1;
            rowPaidAmt += amt;
          }
        });
        if (!seenPlanIds.has(f.installmentPlanId)) {
          seenPlanIds.add(f.installmentPlanId);
          pendingInstallmentCount += rowPendingCount;
          pendingInstallmentAmount += rowPendingAmt;
          paidInstallmentCount += rowPaidCount;
          paidInstallmentAmount += rowPaidAmt;
        }
      }

      if (isInst) {
        installmentPrincipal += basePrincipal;
        installmentFees += adminFee;
      } else {
        directFuelSpend += basePrincipal;
      }

      enrichedById[f.id] = {
        mode: isInst ? 'installment' : 'direct',
        provider: isInst ? (f.provider || meta.provider || plan?.provider || 'Installment Plan') : '',
        basePrincipal: Number(basePrincipal.toFixed(2)),
        adminFee: Number(adminFee.toFixed(2)),
        totalFinancedCost,
        downPayment: Number(rowDownPayment.toFixed(2)),
        tenure,
        monthlyAmount: Number(monthlyAmt.toFixed(2)),
        pendingCount: rowPendingCount,
        pendingAmount: Number(rowPendingAmt.toFixed(2)),
        paidCount: rowPaidCount,
        paidAmount: Number(rowPaidAmt.toFixed(2)),
        firstDueDate: f.firstDueDate || meta.firstDueDate || plan?.firstDueDate || '',
        nextDueDate: plan?.nextDueDate || ''
      };

      const vid = f.vehicleId || '__unassigned';
      if (!byVehicle[vid]) byVehicle[vid] = [];
      byVehicle[vid].push({ fuel: f, basePrincipal, adminFee });
    });

    // Efficiency & Cost/km strictly from primary fill-up events grouped per vehicle
    let totalDistanceKm = 0;
    let totalIntervalLiters = 0;
    let totalIntervalBaseCost = 0;
    let totalIntervalAllInCost = 0;
    const perVehicle = {};

    Object.keys(byVehicle).forEach(vid => {
      const sorted = byVehicle[vid].slice().sort((a, b) => {
        const dtCmp = String(a.fuel.dateTime || '').localeCompare(String(b.fuel.dateTime || ''));
        if (dtCmp !== 0) return dtCmp;
        return Number(a.fuel.odometer || 0) - Number(b.fuel.odometer || 0);
      });
      let vDist = 0, vLit = 0, vBase = 0, vAllIn = 0;
      for (let i = 1; i < sorted.length; i++) {
        const prev = sorted[i - 1];
        const curr = sorted[i];
        const deltaKm = Number(curr.fuel.odometer || 0) - Number(prev.fuel.odometer || 0);
        const lit = Number(curr.fuel.liters || 0);
        if (deltaKm > 0 && lit > 0) {
          vDist += deltaKm;
          vLit += lit;
          vBase += curr.basePrincipal;
          vAllIn += curr.basePrincipal + curr.adminFee;
        }
      }
      totalDistanceKm += vDist;
      totalIntervalLiters += vLit;
      totalIntervalBaseCost += vBase;
      totalIntervalAllInCost += vAllIn;
      perVehicle[vid] = {
        fillUps: sorted.length,
        distanceKm: Number(vDist.toFixed(1)),
        intervalLiters: Number(vLit.toFixed(2)),
        kmPerLiter: vLit > 0 ? Number((vDist / vLit).toFixed(2)) : 0,
        litersPer100km: vDist > 0 ? Number(((vLit / vDist) * 100).toFixed(2)) : 0,
        baseFuelCostPerKm: vDist > 0 ? Number((vBase / vDist).toFixed(2)) : 0,
        allInFuelCostPerKm: vDist > 0 ? Number((vAllIn / vDist).toFixed(2)) : 0
      };
    });

    const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
    const totalFuelPrincipal = round2(directFuelSpend + installmentPrincipal);
    const totalFuelOutflow = round2(totalFuelPrincipal + installmentFees);

    return {
      fillUpCount: filteredFuels.length,
      directFuelSpend: round2(directFuelSpend),
      installmentPrincipal: round2(installmentPrincipal),
      installmentFees: round2(installmentFees),
      totalFuelPrincipal,
      totalFuelOutflow,
      pendingInstallmentCount,
      pendingInstallmentAmount: round2(pendingInstallmentAmount),
      paidInstallmentCount,
      paidInstallmentAmount: round2(paidInstallmentAmount),
      distanceKm: Number(totalDistanceKm.toFixed(1)),
      intervalLiters: Number(totalIntervalLiters.toFixed(2)),
      kmPerLiter: totalIntervalLiters > 0 ? round2(totalDistanceKm / totalIntervalLiters) : 0,
      litersPer100km: totalDistanceKm > 0 ? round2((totalIntervalLiters / totalDistanceKm) * 100) : 0,
      baseFuelCostPerKm: totalDistanceKm > 0 ? round2(totalIntervalBaseCost / totalDistanceKm) : 0,
      allInFuelCostPerKm: totalDistanceKm > 0 ? round2(totalIntervalAllInCost / totalDistanceKm) : 0,
      perVehicle,
      enrichedById
    };
  };

  window.handleVehicleFuel=function(e){
    e.preventDefault();
    const isAr = isArLang();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast(isAr ? 'وصول للقراءة فقط: لا يمكن تسجيل الوقود.' : 'Read-only access: Viewer role cannot record fuel logs.', 'error');
      return;
    }
    const editId = document.getElementById('vehicle-fuel-edit-id')?.value || '';
    const vehicleId = document.getElementById('vehicle-fuel-vehicle').value;
    const v = vget(vehicleId);
    const od = Number(document.getElementById('vehicle-fuel-odometer').value);
    const lit = Number(document.getElementById('vehicle-fuel-liters').value);
    const rawCost = Number(document.getElementById('vehicle-fuel-cost').value);
    const dt = document.getElementById('vehicle-fuel-datetime').value;
    let accountId = document.getElementById('vehicle-fuel-account')?.value || 'acc_general';
    if ((!accountId || accountId === 'acc_general') && Array.isArray(window.accounts) && window.accounts.length > 0) {
      accountId = window.accounts[0].id;
    }
    const pmSelVal = document.getElementById('vehicle-fuel-payment-method')?.value || '';
    const paymentMethod = pmSelVal || (typeof window.inferPaymentMethodFromAccount === 'function' ? window.inferPaymentMethodFromAccount(accountId) : 'cash');
    const purchaseMode = (document.getElementById('vehicle-fuel-purchase-mode')?.value === 'installment') ? 'installment' : 'direct';
    const notes = (document.getElementById('vehicle-fuel-notes')?.value || '').trim();
    const localDate = fuelLocalDateKey(dt);

    if(!v||!dt||!Number.isFinite(od)||od<0||!Number.isFinite(lit)||lit<=0||!Number.isFinite(rawCost)||rawCost<0){
      if (typeof window.triggerToast === 'function') window.triggerToast(isAr ? 'يرجى إدخال بيانات تعبئة وقود صحيحة.' : 'Enter valid fueling details.','error');
      return;
    }

    // Dynamic validation for Installment mode only (never blocks Direct Purchase)
    let instPayload = null;
    if (purchaseMode === 'installment') {
      const allowViaBnpl = paymentMethod === 'bnpl';
      if (!allowViaBnpl && typeof window.isInstallmentEligibleAccount === 'function' && !window.isInstallmentEligibleAccount(accountId)) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(isAr ? 'خطط التقسيط متاحة للحسابات البنكية والمحافظ والبطاقات فقط.' : 'Installment plans require a bank, wallet, or card account.', 'warning');
        }
        return;
      }
      const extracted = (typeof window.extractInstallmentFieldsControl === 'function' && window.VEHICLE_FUEL_INST_FIELD_CONFIG)
        ? window.extractInstallmentFieldsControl(window.VEHICLE_FUEL_INST_FIELD_CONFIG, localDate)
        : null;
      const principalRaw = extracted ? extracted.principal : parseFloat(document.getElementById('vehicle-fuel-inst-total')?.value || '0');
      const resolvedPrincipal = (Number.isFinite(principalRaw) && principalRaw > 0) ? principalRaw : rawCost;
      const payloadToValidate = extracted
        ? { ...extracted, principal: resolvedPrincipal }
        : {
            providerSel: document.getElementById('vehicle-fuel-inst-provider')?.value || 'Card Installment',
            customProvider: (document.getElementById('vehicle-fuel-inst-provider-custom')?.value || '').trim(),
            provider: (document.getElementById('vehicle-fuel-inst-provider')?.value === 'Custom')
              ? ((document.getElementById('vehicle-fuel-inst-provider-custom')?.value || '').trim() || 'Custom')
              : (document.getElementById('vehicle-fuel-inst-provider')?.value || 'Card Installment'),
            providerTag: (document.getElementById('vehicle-fuel-inst-provider-tag')?.value || '').trim(),
            principal: resolvedPrincipal,
            downPayment: parseFloat(document.getElementById('vehicle-fuel-inst-downpayment')?.value || '0') || 0,
            tenure: Number(document.getElementById('vehicle-fuel-inst-count')?.value || ''),
            feeVal: parseFloat(document.getElementById('vehicle-fuel-inst-fee')?.value || '0') || 0,
            feeMode: document.getElementById('vehicle-fuel-inst-fee-mode')?.value || 'flat',
            feeHandling: document.getElementById('vehicle-fuel-inst-fee-handling')?.value === 'separate' ? 'separate' : 'financed',
            collectionFee: parseFloat(document.getElementById('vehicle-fuel-inst-collection-fee')?.value || '0') || 0,
            collectionFeeMode: document.getElementById('vehicle-fuel-inst-collection-fee-mode')?.value === 'pct' ? 'pct' : 'flat',
            roundingMode: (document.getElementById('vehicle-fuel-inst-rounding')?.value || 'exact_last'),
            firstDueDate: (typeof window.addLocalMonths === 'function' ? window.addLocalMonths(localDate, 1) : localDate),
            reminderStartDay: document.getElementById('vehicle-fuel-inst-reminder-start')?.value ?? '',
            reminderEndDay: document.getElementById('vehicle-fuel-inst-reminder-end')?.value ?? ''
          };

      if (typeof window.validateInstallmentInputPayload === 'function') {
        const check = window.validateInstallmentInputPayload(payloadToValidate, isAr);
        if (!check.ok) {
          if (typeof window.triggerToast === 'function') window.triggerToast(check.message, 'error');
          return;
        }
      }

      const win = (typeof window.normalizeReminderWindow === 'function')
        ? window.normalizeReminderWindow(payloadToValidate.reminderStartDay, payloadToValidate.reminderEndDay)
        : { startDay: 1, endDay: 5 };
      const roundingMode = (typeof window.normalizeInstallmentRoundingMode === 'function')
        ? window.normalizeInstallmentRoundingMode(payloadToValidate.roundingMode)
        : 'exact_last';
      const math = window.computeInstallmentMath(
        payloadToValidate.principal,
        payloadToValidate.downPayment,
        payloadToValidate.tenure,
        payloadToValidate.feeVal,
        payloadToValidate.feeMode,
        payloadToValidate.remainingOverride,
        {
          feeHandling: payloadToValidate.feeHandling,
          roundingMode,
          collectionFee: payloadToValidate.collectionFee,
          collectionFeeMode: payloadToValidate.collectionFeeMode,
          monthlyOverride: payloadToValidate.monthlyOverride,
          firstDueDate: payloadToValidate.firstDueDate,
          provider: payloadToValidate.provider,
          providerTag: payloadToValidate.providerTag
        }
      );

      instPayload = {
        provider: typeof window.sanitizeSensitiveMetadataText === 'function' ? window.sanitizeSensitiveMetadataText(payloadToValidate.provider, 60) : payloadToValidate.provider,
        providerTag: typeof window.sanitizeSensitiveMetadataText === 'function' ? window.sanitizeSensitiveMetadataText(payloadToValidate.providerTag || '', 60) : (payloadToValidate.providerTag || ''),
        feeVal: Math.max(0, payloadToValidate.feeVal),
        feeHandling: payloadToValidate.feeHandling,
        collectionFee: Math.max(0, Math.round((parseFloat(payloadToValidate.collectionFee) || 0) * 100) / 100),
        collectionFeeMode: payloadToValidate.collectionFeeMode,
        roundingMode,
        reminderStartDay: win.startDay,
        reminderEndDay: win.endDay,
        math,
        monthlyAmt: math.monthly,
        firstDueDate: payloadToValidate.firstDueDate,
        remainingOverride: payloadToValidate.remainingOverride,
        monthlyOverride: payloadToValidate.monthlyOverride
      };
    }

    const baseFuelPrincipal = instPayload ? instPayload.math.principal : Number(rawCost.toFixed(2));
    const pricePerLiter = lit > 0 ? Number((baseFuelPrincipal / lit).toFixed(2)) : 0;
    const isCcDirect = purchaseMode === 'direct' && (paymentMethod === 'credit_card' || (typeof window.isCreditCardAccount === 'function' && window.isCreditCardAccount(accountId)));
    const fuelDesc = `Vehicle Fuel: ${v.make} ${v.model} (${v.plate}) — ${lit}L${notes ? ' (' + notes + ')' : ''}`;
    const paymentMethodField = accountId;

    const createDirectFuelTxn = (fuelRec) => {
      if (fuelRec.cost <= 0) return null;
      const fuelCcInfo = (isCcDirect && typeof window.computeCreditCardDueDate === 'function')
        ? window.computeCreditCardDueDate(localDate, accountId)
        : null;
      const fuelThresh = fuelCcInfo ? fuelCcInfo.graceDays : (Number(window.CC_THRESHOLD_DAYS) || 55);
      const fuelDueDate = fuelCcInfo ? fuelCcInfo.dueDate : (typeof window.addLocalDays === 'function' ? window.addLocalDays(localDate, fuelThresh) : undefined);
      const fuelRoundedAmt = parseFloat(Number(fuelRec.cost || 0).toFixed(2));
      if (typeof window.recordExpenseWithOptionalInstaPayFee === 'function') {
        const res = window.recordExpenseWithOptionalInstaPayFee({
          id: 'exp_fuel_' + fuelRec.id,
          date: localDate,
          category: 'Transportation',
          subcategory: 'Fuel & Petrol',
          icon: '🚗',
          amount: fuelRoundedAmt,
          description: fuelDesc,
          type: 'expense',
          purchaseMode: 'direct',
          ...(isCcDirect ? {
            status: 'pending',
            isDirectCreditCharge: true,
            chargeMode: 'credit',
            isStatementSettled: false,
            settledAmount: 0,
            originalAmount: fuelRoundedAmt,
            remainingBalance: fuelRoundedAmt,
            thresholdDays: fuelThresh,
            dueDate: fuelDueDate,
            ...(fuelCcInfo && fuelCcInfo.statementClosingDate ? { statementClosingDate: fuelCcInfo.statementClosingDate } : {})
          } : {
            status: 'confirmed',
            chargeMode: 'debit'
          }),
          accountId,
          paymentMethodId: paymentMethodField,
          paymentMethod,
          refType: 'fuel',
          refId: fuelRec.id,
          vehicleId: v.id
        }, 0);
        return res ? res.mainTxn : null;
      }
      if (!Array.isArray(window.transactions)) window.transactions = [];
      const fallbackTxn = {
        id: 'exp_fuel_' + fuelRec.id,
        date: localDate,
        category: 'Transportation',
        subcategory: 'Fuel & Petrol',
        icon: '🚗',
        amount: fuelRoundedAmt,
        description: fuelDesc,
        type: 'expense',
        status: isCcDirect ? 'pending' : 'confirmed',
        purchaseMode: 'direct',
        ...(isCcDirect ? {
          isDirectCreditCharge: true,
          chargeMode: 'credit',
          isStatementSettled: false,
          settledAmount: 0,
          originalAmount: fuelRoundedAmt,
          remainingBalance: fuelRoundedAmt,
          thresholdDays: fuelThresh,
          dueDate: fuelDueDate,
          ...(fuelCcInfo && fuelCcInfo.statementClosingDate ? { statementClosingDate: fuelCcInfo.statementClosingDate } : {})
        } : {
          chargeMode: 'debit'
        }),
        accountId,
        paymentMethodId: paymentMethodField,
        paymentMethod,
        refType: 'fuel',
        refId: fuelRec.id,
        vehicleId: v.id
      };
      window.transactions.unshift(fallbackTxn);
      if (typeof window.saveTransactionsDatabase === 'function') window.saveTransactionsDatabase();
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
        window.ForecasterSupabase.upsertTransaction(fallbackTxn);
      }
      return fallbackTxn;
    };

    const createFuelInstallmentSchedule = (fuelRec) => {
      if (!instPayload || typeof window.createInstallmentPlanAndSchedule !== 'function') return null;
      return window.createInstallmentPlanAndSchedule({
        date: localDate,
        category: 'Transportation',
        subcategory: 'Fuel & Petrol',
        icon: '⛽',
        title: fuelDesc,
        provider: instPayload.provider,
        providerTag: instPayload.providerTag,
        principal: instPayload.math.principal,
        downPayment: instPayload.math.downPayment,
        tenure: instPayload.math.tenure,
        feeVal: instPayload.feeVal,
        feeMode: instPayload.math.feeMode,
        feeHandling: instPayload.feeHandling,
        collectionFee: instPayload.collectionFee,
        collectionFeeMode: instPayload.collectionFeeMode,
        roundingMode: instPayload.roundingMode,
        reminderStartDay: instPayload.reminderStartDay,
        reminderEndDay: instPayload.reminderEndDay,
        remainingOverride: instPayload.remainingOverride,
        monthlyOverride: instPayload.monthlyOverride,
        firstDueDate: instPayload.firstDueDate,
        accountId,
        paymentMethodId: paymentMethodField,
        instaPayFee: 0,
        notes,
        refType: 'fuel',
        refId: fuelRec.id,
        isFuelInstallment: true,
        fuelId: fuelRec.id,
        vehicleId: v.id
      });
    };

    if (editId) {
      const fuel = fuels.find(x => x && x.id === editId);
      if (fuel) {
        const oldMode = (fuel.purchaseMode === 'installment' || fuel.installmentPlanId) ? 'installment' : 'direct';
        const oldPlanId = fuel.installmentPlanId || '';

        fuel.vehicleId = vehicleId;
        fuel.dateTime = dt;
        fuel.odometer = od;
        fuel.liters = lit;
        fuel.cost = baseFuelPrincipal;
        fuel.principalAmount = baseFuelPrincipal;
        fuel.pricePerLiter = pricePerLiter;
        fuel.accountId = accountId;
        fuel.paymentMethodId = paymentMethodField;
        fuel.paymentMethod = paymentMethod;
        fuel.notes = notes;
        fuel.transportationType = 'Fuel';
        v.odometer = Math.max(Number(v.odometer || 0), od);

        let editNoticeMsg = isAr ? 'تم تحديث عملية الوقود بنجاح.' : 'Fuel transaction updated.';
        if (purchaseMode === 'direct') {
          if (oldMode === 'installment' || oldPlanId) {
            // Installment -> Direct: remove pending rows & plan; preserve already confirmed/paid repayment history
            const cleanRes = cleanupFuelLinkedRowsAndPlan(fuel.id, oldPlanId, { preserveConfirmed: true, removeDirectTxn: true, removePlan: true });
            clearFuelInstallmentProps(fuel);
            fuel.purchaseMode = 'direct';
            const newTxn = createDirectFuelTxn(fuel);
            fuel.status = newTxn ? newTxn.status : (isCcDirect ? 'pending' : 'confirmed');
            if (newTxn && newTxn.dueDate) fuel.dueDate = newTxn.dueDate; else delete fuel.dueDate;
            if (newTxn && newTxn.thresholdDays) fuel.thresholdDays = newTxn.thresholdDays; else delete fuel.thresholdDays;
            if (cleanRes.paidPreservedCount > 0) {
              editNoticeMsg = isAr
                ? `تم التحويل لمباشر. أُزيلت ${cleanRes.pendingRemovedCount} أقساط معلقة واحتُفظ بـ ${cleanRes.paidPreservedCount} مدفوعات مؤكدة.`
                : `Switched to Direct. Removed ${cleanRes.pendingRemovedCount} pending row(s) and preserved ${cleanRes.paidPreservedCount} paid repayment(s).`;
            }
          } else {
            // Direct -> Direct: update linked transaction in place (or create if missing)
            fuel.purchaseMode = 'direct';
            clearFuelInstallmentProps(fuel);
            if (Array.isArray(window.transactions)) {
              const linkedTxn = window.transactions.find(t => t && (t.id === ('exp_fuel_' + editId) || (t.refType === 'fuel' && t.refId === editId && !t.installmentPlanId)));
              if (linkedTxn) {
                linkedTxn.date = localDate;
                linkedTxn.amount = parseFloat(Number(baseFuelPrincipal || 0).toFixed(2));
                linkedTxn.accountId = accountId;
                linkedTxn.paymentMethodId = paymentMethodField;
                linkedTxn.paymentMethod = paymentMethod;
                linkedTxn.description = fuelDesc;
                linkedTxn.purchaseMode = 'direct';
                delete linkedTxn.installmentPlanId;
                delete linkedTxn.installmentMeta;
                delete linkedTxn.installmentNumber;
                delete linkedTxn.installmentCount;
                if (isCcDirect && (typeof window.isPendingTransaction === 'function' ? window.isPendingTransaction(linkedTxn) : linkedTxn.status === 'pending')) {
                  const fuelCcInfo = typeof window.computeCreditCardDueDate === 'function'
                    ? window.computeCreditCardDueDate(localDate, accountId)
                    : null;
                  linkedTxn.thresholdDays = fuelCcInfo ? fuelCcInfo.graceDays : (Number(linkedTxn.thresholdDays) || Number(window.CC_THRESHOLD_DAYS) || 55);
                  linkedTxn.dueDate = fuelCcInfo ? fuelCcInfo.dueDate : (typeof window.addLocalDays === 'function' ? window.addLocalDays(localDate, linkedTxn.thresholdDays) : linkedTxn.dueDate);
                  if (fuelCcInfo && fuelCcInfo.statementClosingDate) linkedTxn.statementClosingDate = fuelCcInfo.statementClosingDate;
                  else delete linkedTxn.statementClosingDate;
                  linkedTxn.isDirectCreditCharge = true;
                  linkedTxn.chargeMode = 'credit';
                  if (linkedTxn.isStatementSettled === undefined) linkedTxn.isStatementSettled = false;
                  linkedTxn.originalAmount = linkedTxn.amount;
                  linkedTxn.remainingBalance = Math.max(0, Math.round((linkedTxn.amount - (Number(linkedTxn.settledAmount) || 0)) * 100) / 100);
                } else if (!isCcDirect) {
                  delete linkedTxn.thresholdDays;
                  delete linkedTxn.dueDate;
                  delete linkedTxn.statementClosingDate;
                  delete linkedTxn.isDirectCreditCharge;
                  linkedTxn.chargeMode = 'debit';
                  if (linkedTxn.status === 'pending') linkedTxn.status = 'confirmed';
                }
                fuel.status = linkedTxn.status || 'confirmed';
                if (linkedTxn.dueDate) fuel.dueDate = linkedTxn.dueDate; else delete fuel.dueDate;
                if (linkedTxn.thresholdDays) fuel.thresholdDays = linkedTxn.thresholdDays; else delete fuel.thresholdDays;
                if (typeof window.saveTransactionsDatabase === 'function') window.saveTransactionsDatabase();
                if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
                  window.ForecasterSupabase.upsertTransaction(linkedTxn);
                }
              } else if (baseFuelPrincipal > 0) {
                const created = createDirectFuelTxn(fuel);
                fuel.status = created ? created.status : 'confirmed';
                if (created && created.dueDate) fuel.dueDate = created.dueDate; else delete fuel.dueDate;
                if (created && created.thresholdDays) fuel.thresholdDays = created.thresholdDays; else delete fuel.thresholdDays;
              }
            }
          }
        } else {
          // Installment mode (Direct -> Installment OR Installment -> Installment)
          delete fuel.dueDate;
          delete fuel.thresholdDays;
          const existingPlan = (oldPlanId && Array.isArray(window.installmentPlans))
            ? window.installmentPlans.find(p => p && p.id === oldPlanId)
            : null;
          const existingParts = existingPlan ? partitionFuelPlanRows(oldPlanId) : { paidRows: [], paidMonthlyRows: [], paidDownPayments: [] };
          let plan = null;

          if (existingPlan && existingParts.paidRows.length > 0) {
            // Preserve paid/confirmed repayment rows and regenerate only remaining pending rows in place
            cleanupFuelLinkedRowsAndPlan(fuel.id, oldPlanId, { preserveConfirmed: true, removeDirectTxn: true, removePlan: false });
            const paidTotal = existingParts.paidRows.reduce((s, t) => s + Math.max(0, Number(t.amount || 0)), 0);
            const remainingTotal = Math.max(0, Math.round((instPayload.math.totalAmount - paidTotal) * 100) / 100);
            const paidMonthlyCount = existingParts.paidMonthlyRows.length;
            const remainingCount = Math.max(0, instPayload.math.tenure - paidMonthlyCount);

            existingPlan.title = typeof window.sanitizeSensitiveMetadataText === 'function' ? window.sanitizeSensitiveMetadataText(fuelDesc, 140) : fuelDesc;
            existingPlan.provider = instPayload.provider;
            existingPlan.providerTag = instPayload.providerTag;
            existingPlan.principalAmount = instPayload.math.principal;
            existingPlan.adminFee = instPayload.math.adminFee;
            existingPlan.feeMode = instPayload.math.feeMode;
            existingPlan.feeHandling = instPayload.feeHandling;
            existingPlan.feeInputVal = instPayload.feeVal;
            existingPlan.collectionFee = instPayload.collectionFee;
            existingPlan.collectionFeeMode = instPayload.collectionFeeMode;
            existingPlan.roundingMode = instPayload.roundingMode;
            existingPlan.reminderStartDay = instPayload.reminderStartDay;
            existingPlan.reminderEndDay = instPayload.reminderEndDay;
            existingPlan.totalAmount = instPayload.math.totalAmount;
            existingPlan.downPayment = instPayload.math.downPayment;
            existingPlan.installmentCount = instPayload.math.tenure;
            existingPlan.monthlyAmount = instPayload.monthlyAmt;
            existingPlan.firstDueDate = instPayload.firstDueDate;
            existingPlan.accountId = accountId;
            existingPlan.paymentMethodId = paymentMethodField;
            existingPlan.refType = 'fuel';
            existingPlan.refId = fuel.id;
            existingPlan.isFuelInstallment = true;
            existingPlan.fuelId = fuel.id;
            existingPlan.vehicleId = v.id;
            existingPlan.updatedAt = new Date().toISOString();

            if (remainingTotal > 0 && remainingCount > 0) {
              const latestPaidDate = existingParts.paidMonthlyRows
                .map(t => fuelLocalDateKey(t.dueDate || t.date))
                .filter(Boolean)
                .sort()
                .pop();
              const nextStartDue = latestPaidDate && typeof window.addLocalMonths === 'function'
                ? window.addLocalMonths(latestPaidDate, 1)
                : instPayload.firstDueDate;
              const rebuilt = (typeof window.generateInstallmentSchedule === 'function')
                ? window.generateInstallmentSchedule({
                    targetAmount: remainingTotal,
                    tenure: remainingCount,
                    roundingMode: instPayload.roundingMode,
                    monthlyOverride: instPayload.monthlyOverride,
                    firstDueDate: nextStartDue,
                    startIndex: paidMonthlyCount + 1,
                    totalCount: instPayload.math.tenure,
                    provider: existingPlan.provider,
                    providerTag: existingPlan.providerTag,
                    collectionFee: instPayload.collectionFee,
                    collectionFeeMode: instPayload.collectionFeeMode
                  })
                : { items: [] };
              rebuilt.items.forEach((item, idx) => {
                if (!item || item.amount <= 0) return;
                const tagLabel = (typeof window.formatInstallmentProviderTag === 'function')
                  ? window.formatInstallmentProviderTag(existingPlan.provider, existingPlan.providerTag, item.number, item.count)
                  : `Installment ${item.number}/${item.count} (${existingPlan.provider})`;
                const newPending = {
                  date: item.dueDate,
                  dueDate: item.dueDate,
                  category: 'Transportation',
                  subcategory: 'Fuel & Petrol',
                  icon: '⛽',
                  amount: item.amount,
                  description: `${existingPlan.title} — ${tagLabel}`,
                  type: 'expense',
                  status: 'pending',
                  purchaseMode: 'installment',
                  accountId,
                  paymentMethodId: paymentMethodField,
                  installmentPlanId: existingPlan.id,
                  installmentNumber: item.number,
                  installmentCount: item.count,
                  refType: 'fuel',
                  refId: fuel.id,
                  isFuelInstallment: true,
                  fuelId: fuel.id,
                  vehicleId: v.id,
                  installmentMeta: {
                    provider: existingPlan.provider,
                    providerTag: existingPlan.providerTag,
                    planId: existingPlan.id,
                    planTitle: existingPlan.title,
                    installmentNumber: item.number,
                    installmentCount: item.count,
                    principal: instPayload.math.principal,
                    adminFee: instPayload.math.adminFee,
                    feeMode: instPayload.math.feeMode,
                    feeHandling: instPayload.feeHandling,
                    feeInputVal: instPayload.feeVal,
                    collectionFee: instPayload.collectionFee,
                    collectionFeeMode: instPayload.collectionFeeMode,
                    roundingMode: instPayload.roundingMode,
                    downPayment: instPayload.math.downPayment,
                    monthlyAmount: instPayload.monthlyAmt,
                    firstDueDate: instPayload.firstDueDate,
                    reminderStartDay: instPayload.reminderStartDay,
                    reminderEndDay: instPayload.reminderEndDay
                  }
                };
                if (typeof window.recordExpenseWithOptionalInstaPayFee === 'function') {
                  window.recordExpenseWithOptionalInstaPayFee(newPending, 0);
                } else if (Array.isArray(window.transactions)) {
                  window.transactions.unshift({ id: 'tx_fi_' + Date.now() + '_' + idx, ...newPending });
                }
              });
            }
            if (typeof window.recalculateInstallmentPlan === 'function') window.recalculateInstallmentPlan(existingPlan);
            if (typeof window.saveInstallmentPlansDatabase === 'function') window.saveInstallmentPlansDatabase();
            if (typeof window.saveTransactionsDatabase === 'function') window.saveTransactionsDatabase();
            plan = existingPlan;
            editNoticeMsg = isAr
              ? `تم تحديث خطة القسط مع الاحتفاظ بـ ${existingParts.paidRows.length} مدفوعات مؤكدة.`
              : `Installment fuel updated; preserved ${existingParts.paidRows.length} paid repayment(s).`;
          } else {
            cleanupFuelLinkedRowsAndPlan(fuel.id, oldPlanId, { preserveConfirmed: true, removeDirectTxn: true, removePlan: true });
            plan = createFuelInstallmentSchedule(fuel);
          }

          fuel.purchaseMode = 'installment';
          fuel.provider = instPayload.provider;
          fuel.providerTag = instPayload.providerTag;
          fuel.adminFee = instPayload.math.adminFee;
          fuel.feeMode = instPayload.math.feeMode;
          fuel.feeHandling = instPayload.feeHandling;
          fuel.feeInputVal = instPayload.feeVal;
          fuel.collectionFee = instPayload.collectionFee;
          fuel.collectionFeeMode = instPayload.collectionFeeMode;
          fuel.roundingMode = instPayload.roundingMode;
          fuel.reminderStartDay = instPayload.reminderStartDay;
          fuel.reminderEndDay = instPayload.reminderEndDay;
          fuel.downPayment = instPayload.math.downPayment;
          fuel.installmentCount = instPayload.math.tenure;
          fuel.monthlyAmount = instPayload.monthlyAmt;
          fuel.firstDueDate = instPayload.firstDueDate;
          fuel.totalFinancedCost = instPayload.math.totalAmount;
          fuel.status = (plan && plan.status === 'completed') ? 'confirmed' : 'pending';
          if (plan) {
            fuel.installmentPlanId = plan.id;
            fuel.installmentMeta = {
              provider: plan.provider,
              providerTag: plan.providerTag || instPayload.providerTag,
              planId: plan.id,
              planTitle: plan.title,
              installmentCount: instPayload.math.tenure,
              principal: instPayload.math.principal,
              downPayment: instPayload.math.downPayment,
              adminFee: instPayload.math.adminFee,
              feeMode: instPayload.math.feeMode,
              feeHandling: instPayload.feeHandling,
              feeInputVal: instPayload.feeVal,
              collectionFee: instPayload.collectionFee,
              collectionFeeMode: instPayload.collectionFeeMode,
              roundingMode: instPayload.roundingMode,
              monthlyAmount: instPayload.monthlyAmt,
              firstDueDate: instPayload.firstDueDate,
              reminderStartDay: instPayload.reminderStartDay,
              reminderEndDay: instPayload.reminderEndDay
            };
          }
        }

        save();
        if (window.ForecasterSupabase) {
          if (typeof window.ForecasterSupabase.upsertVehicleFuel === 'function') window.ForecasterSupabase.upsertVehicleFuel(fuel);
          if (typeof window.ForecasterSupabase.upsertVehicle === 'function') window.ForecasterSupabase.upsertVehicle(v);
        }
        window.resetVehicleFuelForm();
        window.renderVehicleManagement();
        if (typeof window.renderAllViews === 'function') window.renderAllViews();
        if (typeof window.triggerToast === 'function') window.triggerToast(editNoticeMsg, 'success');
        return;
      }
    }

    // Create new fueling record (collision-proof unique ID even for same-ms saves)
    const fuel = {
      id: 'fuel_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      vehicleId,
      dateTime: dt,
      odometer: od,
      liters: lit,
      cost: baseFuelPrincipal,
      principalAmount: baseFuelPrincipal,
      adminFee: 0,
      pricePerLiter,
      accountId,
      paymentMethodId: paymentMethodField,
      paymentMethod,
      purchaseMode,
      notes,
      transportationType: 'Fuel'
    };

    if (purchaseMode === 'installment' && instPayload) {
      const plan = createFuelInstallmentSchedule(fuel);
      fuel.provider = instPayload.provider;
      fuel.providerTag = instPayload.providerTag;
      fuel.adminFee = instPayload.math.adminFee;
      fuel.feeMode = instPayload.math.feeMode;
      fuel.feeHandling = instPayload.feeHandling;
      fuel.feeInputVal = instPayload.feeVal;
      fuel.collectionFee = instPayload.collectionFee;
      fuel.collectionFeeMode = instPayload.collectionFeeMode;
      fuel.roundingMode = instPayload.roundingMode;
      fuel.reminderStartDay = instPayload.reminderStartDay;
      fuel.reminderEndDay = instPayload.reminderEndDay;
      fuel.downPayment = instPayload.math.downPayment;
      fuel.installmentCount = instPayload.math.tenure;
      fuel.monthlyAmount = instPayload.monthlyAmt;
      fuel.firstDueDate = instPayload.firstDueDate;
      fuel.totalFinancedCost = instPayload.math.totalAmount;
      fuel.status = (plan && plan.status === 'completed') ? 'confirmed' : 'pending';
      if (plan) {
        fuel.installmentPlanId = plan.id;
        fuel.installmentMeta = {
          provider: plan.provider,
          providerTag: plan.providerTag || instPayload.providerTag,
          planId: plan.id,
          planTitle: plan.title,
          installmentCount: instPayload.math.tenure,
          principal: instPayload.math.principal,
          downPayment: instPayload.math.downPayment,
          adminFee: instPayload.math.adminFee,
          feeMode: instPayload.math.feeMode,
          feeHandling: instPayload.feeHandling,
          feeInputVal: instPayload.feeVal,
          collectionFee: instPayload.collectionFee,
          collectionFeeMode: instPayload.collectionFeeMode,
          roundingMode: instPayload.roundingMode,
          monthlyAmount: instPayload.monthlyAmt,
          firstDueDate: instPayload.firstDueDate,
          reminderStartDay: instPayload.reminderStartDay,
          reminderEndDay: instPayload.reminderEndDay
        };
      }
    } else {
      const mainTxn = createDirectFuelTxn(fuel);
      fuel.status = mainTxn ? mainTxn.status : (isCcDirect ? 'pending' : 'confirmed');
      if (mainTxn && mainTxn.dueDate) fuel.dueDate = mainTxn.dueDate;
      if (mainTxn && mainTxn.thresholdDays) fuel.thresholdDays = mainTxn.thresholdDays;
    }

    fuels.unshift(fuel);
    v.odometer = Math.max(Number(v.odometer || 0), od);
    save();
    if (window.ForecasterSupabase) {
      if (typeof window.ForecasterSupabase.upsertVehicleFuel === 'function') window.ForecasterSupabase.upsertVehicleFuel(fuel);
      if (typeof window.ForecasterSupabase.upsertVehicle === 'function') window.ForecasterSupabase.upsertVehicle(v);
    }
    window.resetVehicleFuelForm();
    window.renderVehicleManagement();
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
    if (typeof window.triggerToast === 'function') {
      const msg = (purchaseMode === 'installment' && instPayload)
        ? (isAr ? `تم حفظ قسط الوقود (${instPayload.math.tenure} أشهر) وفصل الرسوم عن تكلفة الوقود/كم.` : `Fuel installment plan saved (${instPayload.math.tenure} mos). Fees tracked separately from base cost/km.`)
        : (isCcDirect
          ? (isAr ? 'تم حفظ الوقود المباشر (معلق لدورة البطاقة الائتمانية ٥٥ يوماً).' : 'Direct credit card fuel saved (Pending, 55-day confirmation cycle).')
          : (isAr ? 'تم حفظ عملية الوقود.' : 'Fuel transaction saved.'));
      window.triggerToast(msg, 'success');
    }
  };

  window.editVehicleFuel = function(id) {
    const rawF = fuels.find(x => x && x.id === id);
    if (!rawF) return;
    const f = normalizeFuelRecord(rawF);
    const isAr = isArLang();
    const vEl = document.getElementById('vehicle-fuel-vehicle');
    if (vEl) vEl.value = f.vehicleId;
    const dtEl = document.getElementById('vehicle-fuel-datetime');
    if (dtEl) dtEl.value = f.dateTime || '';
    const odEl = document.getElementById('vehicle-fuel-odometer');
    if (odEl) odEl.value = f.odometer ?? '';
    const litEl = document.getElementById('vehicle-fuel-liters');
    if (litEl) litEl.value = f.liters ?? '';
    const costEl = document.getElementById('vehicle-fuel-cost');
    if (costEl) costEl.value = f.principalAmount ?? f.cost ?? '';
    const accEl = document.getElementById('vehicle-fuel-account');
    if (accEl) accEl.value = f.accountId || 'acc_general';
    const pmEl = document.getElementById('vehicle-fuel-payment-method');
    if (pmEl) {
      const pmVal = f.paymentMethod || (typeof window.inferPaymentMethodFromAccount === 'function' ? window.inferPaymentMethodFromAccount(f.accountId) : 'cash');
      pmEl.value = pmVal;
      pmEl.dataset.userSelected = '1';
    }
    const notesEl = document.getElementById('vehicle-fuel-notes');
    if (notesEl) notesEl.value = f.notes || '';
    const editIdEl = document.getElementById('vehicle-fuel-edit-id');
    if (editIdEl) editIdEl.value = id;

    const linkedPlan = f.installmentPlanId && Array.isArray(window.installmentPlans)
      ? window.installmentPlans.find(p => p && p.id === f.installmentPlanId)
      : null;
    const meta = (f.installmentMeta && typeof f.installmentMeta === 'object') ? f.installmentMeta : {};
    const isInst = f.purchaseMode === 'installment' || Boolean(f.installmentPlanId) || Boolean(linkedPlan);

    if (isInst && typeof window.hydrateInstallmentFieldsControl === 'function' && window.VEHICLE_FUEL_INST_FIELD_CONFIG) {
      const principalVal = f.principalAmount ?? meta.principal ?? linkedPlan?.principalAmount ?? f.cost;
      const dpVal = f.downPayment ?? meta.downPayment ?? linkedPlan?.downPayment ?? 0;
      const tenureVal = f.installmentCount ?? meta.installmentCount ?? linkedPlan?.installmentCount ?? '';
      const feeModeVal = f.feeMode || meta.feeMode || linkedPlan?.feeMode || 'flat';
      const feeInputVal = f.feeInputVal ?? meta.feeInputVal ?? linkedPlan?.feeInputVal ?? f.adminFee ?? linkedPlan?.adminFee ?? 0;
      const firstDueVal = fuelLocalDateKey(f.firstDueDate || meta.firstDueDate || linkedPlan?.firstDueDate || (typeof window.addLocalMonths === 'function' ? window.addLocalMonths(fuelLocalDateKey(f.dateTime), 1) : ''));

      window.hydrateInstallmentFieldsControl(window.VEHICLE_FUEL_INST_FIELD_CONFIG, {
        provider: f.provider || meta.provider || linkedPlan?.provider || '',
        providerTag: f.providerTag || meta.providerTag || linkedPlan?.providerTag || '',
        defaultProvider: (f.paymentMethod === 'credit_card' || (window.isCreditCardAccount && window.isCreditCardAccount(f.accountId))) ? 'Card Installment' : 'Halan / MNT-Halan',
        principal: principalVal,
        downPayment: dpVal,
        tenure: tenureVal,
        feeVal: feeInputVal,
        feeMode: feeModeVal,
        feeHandling: f.feeHandling || meta.feeHandling || linkedPlan?.feeHandling || 'financed',
        collectionFee: f.collectionFee ?? meta.collectionFee ?? linkedPlan?.collectionFee ?? 0,
        collectionFeeMode: f.collectionFeeMode || meta.collectionFeeMode || linkedPlan?.collectionFeeMode || 'flat',
        roundingMode: f.roundingMode || meta.roundingMode || linkedPlan?.roundingMode || (window.getGlobalInstallmentRoundingMode ? window.getGlobalInstallmentRoundingMode() : 'exact_last'),
        remaining: linkedPlan?.remainingAmount,
        monthly: f.monthlyAmount ?? meta.monthlyAmount ?? linkedPlan?.monthlyAmount,
        firstDueDate: firstDueVal,
        reminderStartDay: f.reminderStartDay ?? meta.reminderStartDay ?? linkedPlan?.reminderStartDay,
        reminderEndDay: f.reminderEndDay ?? meta.reminderEndDay ?? linkedPlan?.reminderEndDay
      });
    } else if (typeof window.resetInstallmentFieldsControl === 'function' && window.VEHICLE_FUEL_INST_FIELD_CONFIG) {
      window.resetInstallmentFieldsControl(window.VEHICLE_FUEL_INST_FIELD_CONFIG);
    }

    if (typeof window.setVehicleFuelPurchaseMode === 'function') {
      window.setVehicleFuelPurchaseMode(isInst ? 'installment' : 'direct', {
        silent: true,
        preserveValues: isInst,
        allowIneligible: isInst
      });
    }

    window.updateVehicleFuelUnitPriceHint();
    const btn = document.getElementById('vehicle-fuel-save-btn');
    if (btn) btn.textContent = isAr ? 'تحديث عملية الوقود' : 'Update Fuel Transaction';
    const cancelBtn = document.getElementById('vehicle-fuel-cancel-btn');
    if (cancelBtn) cancelBtn.classList.remove('hidden');
    document.getElementById('vehicle-fuel-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  window.deleteVehicleFuel = function(id) {
    const isAr = isArLang();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canDeleteOrRestore === 'function' && !window.ForecasterAuth.canDeleteOrRestore()) {
      if (typeof window.triggerToast === 'function') window.triggerToast(isAr ? 'مقيّد: فقط المالك أو المدير يمكنه حذف سجلات الوقود.' : 'Restricted: only Owners, Managers, or Admins can delete fuel logs.', 'error');
      return;
    }
    const f = fuels.find(x => x && x.id === id);
    if (!f) return;
    const oldPlanId = f.installmentPlanId || '';
    const parts = oldPlanId ? partitionFuelPlanRows(oldPlanId) : { pendingRows: [], paidRows: [] };

    let confirmMsg = isAr ? 'حذف عملية الوقود هذه؟' : 'Delete this fuel transaction?';
    if (parts.paidRows.length > 0) {
      confirmMsg = isAr
        ? `تحتوي خطة القسط على ${parts.paidRows.length} دفعة مؤكدة و${parts.pendingRows.length} قسط معلق.\nسيتم حذف سجل الوقود والأقساط المعلقة والخطة فقط، مع الاحتفاظ بالدفعات المؤكدة في سجل التدفق النقدي. هل تريد المتابعة؟`
        : `This fuel installment has ${parts.paidRows.length} paid/confirmed repayment(s) and ${parts.pendingRows.length} pending repayment(s).\nOnly this fuel log, the installment plan, and pending rows will be deleted; paid repayments will be preserved in cash-flow history. Continue?`;
    } else if (parts.pendingRows.length > 0) {
      confirmMsg = isAr
        ? `حذف عملية الوقود وإزالة ${parts.pendingRows.length} قسط معلق مرتبط بها؟`
        : `Delete this fuel transaction and its ${parts.pendingRows.length} linked pending installment row(s)?`;
    }

    if (!confirm(confirmMsg)) return;
    const cleanRes = cleanupFuelLinkedRowsAndPlan(id, oldPlanId, { preserveConfirmed: true, removeDirectTxn: true, removePlan: true });
    fuels = fuels.filter(x => x && x.id !== id);
    save();
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteVehicleFuel === 'function') {
      window.ForecasterSupabase.deleteVehicleFuel(id);
    }
    if (document.getElementById('vehicle-fuel-edit-id')?.value === id) {
      window.resetVehicleFuelForm();
    }
    window.renderVehicleManagement();
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
    if (typeof window.triggerToast === 'function') {
      const doneMsg = cleanRes.paidPreservedCount > 0
        ? (isAr
          ? `تم حذف السجل و${cleanRes.pendingRemovedCount} قسط معلق. تم الاحتفاظ بـ ${cleanRes.paidPreservedCount} دفعة مؤكدة.`
          : `Fuel log & ${cleanRes.pendingRemovedCount} pending row(s) deleted; ${cleanRes.paidPreservedCount} paid repayment(s) preserved.`)
        : (isAr ? 'تم حذف عملية الوقود.' : 'Fuel transaction deleted.');
      window.triggerToast(doneMsg, 'success');
    }
  };

  window.currentVehicleHistoryTab = 'maintenance';
  window.setVehicleHistoryTab = function(tab) {
    window.currentVehicleHistoryTab = tab;
    ['maintenance', 'fuel', 'all'].forEach(t => {
      const btn = document.getElementById(`btn-vh-${t}`);
      const pane = document.getElementById(`vh-pane-${t}`);
      if (btn) {
        if (t === tab) {
          btn.className = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 text-white shadow-xs';
        } else {
          btn.className = 'px-3 py-1.5 rounded-lg text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900';
        }
      }
      if (pane) {
        pane.classList.toggle('hidden', t !== tab);
      }
    });
  };

  window.syncMaintenanceHistoryToLedgerAndStock = function() {
    if (!Array.isArray(window.transactions)) window.transactions = [];
    let changed = false;

    // Migrate any existing maintenance transactions to Transportation / Vehicle Maintenance
    window.transactions.forEach(t => {
      if (t.refType === 'maintenance' || t.category === 'Vehicle Maintenance') {
        t.category = 'Transportation';
        t.subcategory = 'Vehicle Maintenance';
        t.icon = '🚗';
        changed = true;
      }
    });

    if (Array.isArray(maint)) {
      maint.forEach(m => {
        const total = Number(m.totalCost || 0);
        if (total <= 0) return;
        const expectedTxnId = m.txnId || ('exp_mnt_' + m.id);
        const existingTxn = window.transactions.find(t => t.id === expectedTxnId || t.refId === m.id);
        if (!existingTxn) {
          const v = vget(m.vehicleId);
          const vTitle = v ? `${v.make} ${v.model} (${v.plate})` : 'Fleet Vehicle';
          window.transactions.unshift({
            id: expectedTxnId,
            date: m.date || fpLocalDateKey(),
            category: 'Transportation',
            subcategory: 'Vehicle Maintenance',
            icon: '🚗',
            amount: parseFloat(total.toFixed(2)),
            description: `Vehicle Maintenance: ${vTitle} — ${m.description || 'Service'}`,
            type: 'expense',
            accountId: m.accountId || 'acc_general',
            refType: 'maintenance',
            refId: m.id
          });
          m.txnId = expectedTxnId;
          changed = true;
        } else if (existingTxn.category !== 'Transportation' || existingTxn.subcategory !== 'Vehicle Maintenance') {
          existingTxn.category = 'Transportation';
          existingTxn.subcategory = 'Vehicle Maintenance';
          existingTxn.icon = '🚗';
          changed = true;
        }
      });
    }

    if (changed) {
      save();
      if (typeof window.saveTransactionsDatabase === 'function') window.saveTransactionsDatabase();
    }
  };

  window.handleVehicleMaintenance=function(e){
    e.preventDefault();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot log vehicle maintenance.', 'error');
      return;
    }
    const vehicleId=document.getElementById('vehicle-maint-vehicle').value,v=vget(vehicleId);
    const date=document.getElementById('vehicle-maint-date').value,od=Number(document.getElementById('vehicle-maint-odometer').value);
    const nextMaintOd=Number(document.getElementById('vehicle-maint-next-odometer')?.value)||0;
    const desc=document.getElementById('vehicle-maint-description').value.trim(),labor=Number(document.getElementById('vehicle-maint-labor').value)||0;
    const acctEl=document.getElementById('vehicle-maint-account');
    const accountId=acctEl?.value||'acc_general';

    if(!v||!date||!desc||!Number.isFinite(od)||od<0||labor<0){if (typeof window.triggerToast === 'function') window.triggerToast('Invalid maintenance data.','error');return}

    const aggregate={};
    document.querySelectorAll('#vehicle-maint-parts .vehicle-part-row').forEach(r=>{
      const id=r.querySelector('select')?.value,q=Number(r.querySelector('input')?.value||0);
      if(id&&q>0)aggregate[id]=(aggregate[id]||0)+q;
    });

    const used=[];let partsCost=0;
    for(const id of Object.keys(aggregate)){
      const p=pget(id),q=aggregate[id];
      if(!p){if (typeof window.triggerToast === 'function') window.triggerToast('Spare part missing.','error');return}
      if(q>Number(p.quantity||0)){if (typeof window.triggerToast === 'function') window.triggerToast(`Insufficient stock for ${p.name}.`,'error');return}
      used.push({partId:id,name:p.name,quantity:q,unit:p.unit||'units',unitCost:Number(p.price||0),lifespan:Number(p.lifespan||0)});
      partsCost+=q*Number(p.price||0);
    }

    const modifiedParts = [];
    used.forEach(d=>{
      const p=pget(d.partId);
      if(p){
        p.quantity=Math.max(0,Number(p.quantity||0)-d.quantity);
        p.consumptionLogs=Array.isArray(p.consumptionLogs)?p.consumptionLogs:[];
        p.consumptionLogs.push({date,quantity:d.quantity,amount:d.quantity,type:'consumed',reason:`Vehicle maintenance — ${v.make} ${v.model} (${v.plate})`});
        modifiedParts.push(p);
      }
    });

    const total=labor+partsCost;
    const maintId='mnt_'+Date.now();
    const txnId='exp_mnt_'+maintId;

    if(nextMaintOd>0){
      v.nextMaintenanceOdometer=nextMaintOd;
    }

    // Direct synchronization to window.transactions under Transportation / Vehicle Maintenance
    let maintTxn = null;
    if(total>0){
      if(!Array.isArray(window.transactions)) window.transactions=[];
      maintTxn = {
        id: txnId,
        date: date,
        category: 'Transportation',
        subcategory: 'Vehicle Maintenance',
        icon: '🚗',
        amount: parseFloat(total.toFixed(2)),
        description: `Vehicle Maintenance: ${v.make} ${v.model} (${v.plate}) — ${desc}`,
        type: 'expense',
        accountId: accountId,
        refType: 'maintenance',
        refId: maintId
      };
      window.transactions.unshift(maintTxn);
      if(typeof window.saveTransactionsDatabase==='function') window.saveTransactionsDatabase();
    }

    const maintRecord = {
      id: maintId,
      vehicleId,
      date,
      odometer: od,
      nextMaintenanceOdometer: nextMaintOd>0?nextMaintOd:(v.nextMaintenanceOdometer||0),
      description: desc,
      laborCost: labor,
      partsCost,
      totalCost: total,
      parts: used,
      accountId,
      txnId: total>0?txnId:''
    };
    maint.unshift(maintRecord);

    v.odometer=Math.max(Number(v.odometer||0),od);
    if (!isDemoUser()) safeVehPersist('pro_stock',JSON.stringify(window.stockData));
    save();
    if (window.ForecasterSupabase) {
      if (typeof window.ForecasterSupabase.upsertVehicleMaintenance === 'function') window.ForecasterSupabase.upsertVehicleMaintenance(maintRecord);
      if (typeof window.ForecasterSupabase.upsertVehicle === 'function') window.ForecasterSupabase.upsertVehicle(v);
      if (maintTxn && typeof window.ForecasterSupabase.upsertTransaction === 'function') window.ForecasterSupabase.upsertTransaction(maintTxn);
      if (modifiedParts.length > 0 && typeof window.ForecasterSupabase.upsertStockItems === 'function') {
        window.ForecasterSupabase.upsertStockItems(modifiedParts, 'spare_part');
      }
    }

    e.target.reset();
    document.getElementById('vehicle-maint-date').value=today();
    const nextMaintInput=document.getElementById('vehicle-maint-next-odometer');
    if(nextMaintInput) nextMaintInput.value='';
    document.getElementById('vehicle-maint-parts').innerHTML='';
    window.addVehiclePartRow();
    window.renderVehicleManagement();
    if(typeof window.renderSparePartsLedger==='function') window.renderSparePartsLedger();
    if(typeof window.renderAllViews==='function') window.renderAllViews();
    if(typeof window.triggerToast === 'function') window.triggerToast(`Maintenance saved. Transaction synced and spare parts updated.`,'success');
  };

  window.deleteVehicleMaintenance=function(id){
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canDeleteOrRestore === 'function' && !window.ForecasterAuth.canDeleteOrRestore()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Restricted: only Owners, Managers, or Admins can delete maintenance logs.', 'error');
      return;
    }
    const m=maint.find(x=>x.id===id);if(!m)return;
    if(!confirm('Delete this maintenance record, restore spare parts, and remove the synced transaction?'))return;

    // Restore spare parts in stock
    const restoredParts = [];
    (m.parts||[]).forEach(d=>{
      const p=pget(d.partId);
      if(p){
        p.quantity=Number(p.quantity||0)+Number(d.quantity||0);
        if(Array.isArray(p.consumptionLogs)){
          p.consumptionLogs.push({
            date: fpLocalDateKey(),
            amount: d.quantity,
            type: 'restored',
            reason: `Restored: Deleted maintenance record for vehicle ${m.vehicleId}`
          });
        }
        restoredParts.push(p);
      }
    });

    // Remove synced transaction from transactions ledger
    if(Array.isArray(window.transactions)){
      const removedTxns = window.transactions.filter(t=>t.refId===id||t.id===m.txnId||t.id===('exp_mnt_'+id));
      window.transactions=window.transactions.filter(t=>t.refId!==id&&t.id!==m.txnId&&t.id!==('exp_mnt_'+id));
      if(typeof window.saveTransactionsDatabase==='function') window.saveTransactionsDatabase();
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransaction === 'function') {
        removedTxns.forEach(t => { if (t?.id) window.ForecasterSupabase.deleteTransaction(t.id); });
      }
    }

    maint=maint.filter(x=>x.id!==id);
    if (window.ForecasterStorageLifecycle && typeof window.ForecasterStorageLifecycle.markPendingReversal === 'function') {
      window.ForecasterStorageLifecycle.markPendingReversal('maint', id);
      restoredParts.forEach(p => { if (p && p.id) window.ForecasterStorageLifecycle.markPendingReversal('stock', p.id); });
    }
    if (!isDemoUser()) safeVehPersist('pro_stock',JSON.stringify(window.stockData));
    save();
    if (window.ForecasterSupabase) {
      if (typeof window.ForecasterSupabase.deleteVehicleMaintenance === 'function') window.ForecasterSupabase.deleteVehicleMaintenance(id);
      if (restoredParts.length > 0 && typeof window.ForecasterSupabase.upsertStockItems === 'function') {
        window.ForecasterSupabase.upsertStockItems(restoredParts, 'spare_part');
      }
    }
    window.renderVehicleManagement();
    if(typeof window.renderSparePartsLedger==='function') window.renderSparePartsLedger();
    if(typeof window.renderAllViews==='function') window.renderAllViews();
    if(typeof window.triggerToast === 'function') window.triggerToast('Maintenance deleted, spare parts restored, and transaction removed.','success');
  };

  window.renderVehicleManagement=function(){
    try {
      if (!vehicles || vehicles.length === 0) {
        load();
      }
      populateVehicles();
      refreshParts();
      window.syncMaintenanceHistoryToLedgerAndStock();

      const search=(document.getElementById('vehicle-search')?.value||'').toLowerCase();
      const vb=document.getElementById('vehicle-register-body');
      if(vb){
        const rows=(vehicles||[]).filter(v=>v && `${v.make||''} ${v.model||''} ${v.plate||''} ${v.year||''} ${v.ownerName||''} ${v.trafficUnit||''} ${v.chassisNumber||''} ${v.engineNumber||''} ${v.compulsoryInsuranceNumber||''} ${v.color||''} ${v.bodyType||''}`.toLowerCase().includes(search));
        vb.innerHTML=rows.length?rows.map(v=>{
          const nextOdoVal=Number(v.nextMaintenanceOdometer||0);
          let nextOdoBadge='';
          if(nextOdoVal>0){
            const remaining=nextOdoVal-Number(v.odometer||0);
            if(remaining<=0){
              nextOdoBadge=`<div class="text-[10px] font-bold text-rose-600 dark:text-rose-400">Next: ${nextOdoVal.toLocaleString()} km • Overdue ${Math.abs(remaining).toFixed(0)} km</div>`;
            }else if(remaining<=500){
              nextOdoBadge=`<div class="text-[10px] font-bold text-amber-600 dark:text-amber-400">Next: ${nextOdoVal.toLocaleString()} km • Due in ${remaining.toFixed(0)} km</div>`;
            }else{
              nextOdoBadge=`<div class="text-[10px] font-semibold text-slate-400">Next: ${nextOdoVal.toLocaleString()} km (in ${remaining.toFixed(0)} km)</div>`;
            }
          }else{
            nextOdoBadge=`<div class="text-[10px] text-slate-400 italic">Service interval not set</div>`;
          }

          let expiryBadge = '<span class="text-[10px] text-slate-400 italic">No license expiry</span>';
          if (v.licenseExpiryDate) {
            const expMs = new Date(v.licenseExpiryDate + 'T00:00:00').getTime();
            const daysLeft = Number.isFinite(expMs) ? Math.ceil((expMs - Date.now()) / 86400000) : null;
            if (daysLeft !== null && daysLeft < 0) {
              expiryBadge = `<span class="inline-block text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300">Expired (${esc(v.licenseExpiryDate)})</span>`;
            } else if (daysLeft !== null && daysLeft <= 30) {
              expiryBadge = `<span class="inline-block text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">Expires in ${daysLeft}d (${esc(v.licenseExpiryDate)})</span>`;
            } else {
              expiryBadge = `<span class="inline-block text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">Exp: ${esc(v.licenseExpiryDate)}</span>`;
            }
          }

          const specParts = [
            v.bodyType ? esc(v.bodyType) : '',
            v.color ? esc(v.color) : '',
            v.engineCapacityCc ? `${esc(v.engineCapacityCc)} cc` : '',
            v.cylinders ? `${esc(v.cylinders)} cyl` : '',
            v.fuelType ? esc(v.fuelType) : ''
          ].filter(Boolean).join(' • ');

          return `<tr class="vehicle-register-row">
            <td class="py-3 px-2 align-top">
              <div class="font-bold text-slate-900 dark:text-white">${esc(v.make)} ${esc(v.model)} <span class="text-[10px] font-bold text-slate-400">(${esc(v.year)})</span></div>
              ${v.ownerName ? `<div class="text-[10px] text-slate-600 dark:text-slate-300 font-semibold mt-0.5">👤 ${esc(v.ownerName)}</div>` : ''}
              ${specParts ? `<div class="text-[9px] text-slate-400 mt-0.5">${specParts}</div>` : ''}
            </td>
            <td class="py-3 px-2 align-top">
              <div class="font-black text-slate-800 dark:text-slate-200">${esc(v.plate)}</div>
              ${v.trafficUnit ? `<div class="text-[9px] text-slate-500 dark:text-slate-400 mt-0.5">${esc(v.trafficUnit)}</div>` : ''}
            </td>
            <td class="py-3 px-2 align-top text-[10px]">
              ${(() => {
                const isPrivacyMasked = Boolean(window.ForecasterPrivacy && typeof window.ForecasterPrivacy.isMasked === 'function' && window.ForecasterPrivacy.isMasked());
                const fmtSensitive = (val) => {
                  const s = String(val || '').trim();
                  if (!s) return '';
                  if (!isPrivacyMasked) return esc(s);
                  return s.length <= 4 ? '••••' : esc('••••' + s.slice(-4));
                };
                return `
                  ${v.chassisNumber ? `<div>Chassis: <strong>${fmtSensitive(v.chassisNumber)}</strong></div>` : ''}
                  ${v.engineNumber ? `<div>Engine: <strong>${fmtSensitive(v.engineNumber)}</strong></div>` : ''}
                  ${v.compulsoryInsuranceNumber ? `<div class="text-[9px] text-slate-400">Ins: ${fmtSensitive(v.compulsoryInsuranceNumber)}</div>` : ''}
                  ${!v.chassisNumber && !v.engineNumber && !v.compulsoryInsuranceNumber ? '<span class="text-slate-400 italic">—</span>' : ''}
                `;
              })()}
            </td>
            <td class="py-3 px-2 align-top">
              <div class="font-bold text-slate-900 dark:text-white">${Number(v.odometer||0).toFixed(1)} km</div>
              ${nextOdoBadge}
            </td>
            <td class="py-3 px-2 align-top space-y-1">
              ${expiryBadge}
              ${v.licenseIssueDate ? `<div class="text-[9px] text-slate-400">Issued: ${esc(v.licenseIssueDate)}</div>` : ''}
              ${v.technicalInspectionYear ? `<div class="text-[9px] text-blue-600 dark:text-blue-400 font-bold">Inspection: ${esc(v.technicalInspectionYear)}</div>` : ''}
            </td>
            <td class="py-3 px-2 align-top text-center whitespace-nowrap"><button onclick="editVehicle('${esc(v.id)}')" class="text-[10px] text-blue-600 font-bold hover:underline">Edit</button><span class="text-slate-300 mx-1">|</span><button onclick="deleteVehicle('${esc(v.id)}')" class="text-[10px] text-rose-600 font-bold hover:underline">Delete</button></td>
          </tr>`;
        }).join(''):'<tr><td colspan="6" class="py-8 text-center text-xs text-slate-500 dark:text-slate-400">No vehicles registered yet. Add a vehicle above to monitor mileage, fuel, and maintenance intervals.</td></tr>';
      }

      // 1. Maintenance History Table
      const mb=document.getElementById('vehicle-maint-body');
      const filteredMaint = search ? (maint||[]).filter(x => {
        if (!x) return false;
        const v = vget(x.vehicleId);
        return `${x.date||''} ${x.description||''} ${v ? `${v.make} ${v.model} ${v.plate}` : ''}`.toLowerCase().includes(search);
      }) : (maint||[]).filter(Boolean);

      if(mb){
        mb.innerHTML=filteredMaint.slice(0,100).map(x=>{
          const v=vget(x.vehicleId);
          const plist=(x.parts||[]).filter(Boolean).map(p=>{
            const pRecord = pget(p.partId);
            const ls = Number(p.lifespan || (pRecord && pRecord.lifespan) || 0);
            return `${esc(p.name)} × ${p.quantity}${ls > 0 ? ` <span class="text-blue-600 dark:text-blue-400 font-bold">(Lifespan: +${ls.toLocaleString()} km)</span>` : ''}`;
          }).join(', ')||'None';
          return `<tr><td class="py-3 px-2">${esc(x.date)}</td><td class="py-3 px-2 font-bold">${v?esc(v.make+' '+v.model):'Unknown'}</td><td class="py-3 px-2"><div class="font-semibold">${esc(x.description)}</div><div class="text-[9px] text-slate-400 mt-1">Labor ${money(x.laborCost)} • ${plist}</div></td><td class="py-3 px-2 font-semibold">${Number(x.odometer||0).toFixed(1)} km</td><td data-privacy-field="money" class="py-3 px-2 text-right">${money(x.laborCost)}</td><td data-privacy-field="money" class="py-3 px-2 text-right">${money(x.partsCost)}</td><td data-privacy-field="money" class="py-3 px-2 text-right font-black text-rose-600">${money(x.totalCost)}</td><td class="py-3 px-2 text-center"><button onclick="deleteVehicleMaintenance('${esc(x.id)}')" class="text-[10px] text-rose-600 font-bold hover:underline">Delete</button></td></tr>`;
        }).join('')||'<tr><td colspan="8" class="py-8 text-center text-xs text-slate-400">No maintenance records found.</td></tr>';
      }

      const isAr = isArLang();
      const fuelMetrics = window.computeVehicleFuelMetrics(fuels, window.installmentPlans, window.transactions);
      const enrichedMap = fuelMetrics.enrichedById || {};

      // 2. Fueling History Table
      const fb=document.getElementById('vehicle-fuel-body');
      const filteredFuels = search ? (fuels||[]).filter(x => {
        if (!x) return false;
        const v = vget(x.vehicleId);
        return `${x.dateTime||''} ${x.notes||''} ${x.provider||''} ${x.purchaseMode||''} ${v ? `${v.make} ${v.model} ${v.plate}` : ''}`.toLowerCase().includes(search);
      }) : (fuels||[]).filter(Boolean);

      if(fb){
        fb.innerHTML=filteredFuels.slice(0,100).map(rawX=>{
          const x = normalizeFuelRecord(rawX);
          const em = enrichedMap[x.id] || { mode: x.purchaseMode, basePrincipal: x.principalAmount, adminFee: x.adminFee, provider: x.provider || '', tenure: x.installmentCount || 0, monthlyAmount: x.monthlyAmount || 0, pendingCount: 0, pendingAmount: 0, paidCount: 0 };
          const v=vget(x.vehicleId);
          const dtStr = x.dateTime ? String(x.dateTime).replace('T', ' ') : 'N/A';
          const acc = (window.accounts || []).find(a => a && a.id === x.accountId);
          const accLabel = acc ? acc.label : (x.accountId || 'General');
          const pmLbl = formatPaymentMethodLabel(x.paymentMethod, isAr);
          const isInst = em.mode === 'installment';
          const linkedTagLabel = (isInst && (x.providerTag || x.installmentMeta?.providerTag) && typeof window.formatInstallmentProviderTag === 'function')
            ? window.formatInstallmentProviderTag(em.provider, x.providerTag || x.installmentMeta?.providerTag, Math.max(1, em.paidCount || 1), em.tenure || 1)
            : em.provider;
          const collFeeAmt = Math.max(0, Number(x.collectionFee ?? x.installmentMeta?.collectionFee ?? 0) || 0);
          const collFeeHint = collFeeAmt > 0
            ? `<div class="text-[9px] font-semibold text-indigo-600 dark:text-indigo-400">${isAr ? 'تحصيل' : 'Coll.'}: ${(x.collectionFeeMode || x.installmentMeta?.collectionFeeMode) === 'pct' ? `${collFeeAmt}%` : money(collFeeAmt)}</div>`
            : '';
          const modeBadge = isInst
            ? `<div class="space-y-0.5"><span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300">📆 ${isAr ? 'قسط وقود' : 'Fuel Installment'}</span>${linkedTagLabel ? `<div class="text-[9px] font-bold text-indigo-600 dark:text-indigo-400">${esc(linkedTagLabel)}</div>` : ''}${em.tenure > 0 ? `<div class="text-[9px] text-slate-400">${em.paidCount}/${em.tenure} ${isAr ? 'مدفوع' : 'paid'}${em.pendingCount > 0 ? ` • ${em.pendingCount} ${isAr ? 'معلق' : 'pending'}` : ''}</div>` : ''}</div>`
            : `<div class="space-y-0.5"><span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">⛽ ${isAr ? 'وقود مباشر' : 'Direct Fuel'}</span>${x.status === 'pending' && x.thresholdDays ? `<div class="text-[9px] font-bold text-amber-600 dark:text-amber-400">⏳ ${isAr ? `دورة ${x.thresholdDays} يوم` : `${x.thresholdDays}d cycle`}</div>` : ''}</div>`;
          const costCell = isInst
            ? `<div class="font-black text-slate-900 dark:text-white">${money(em.basePrincipal)}</div><div class="text-[9px] font-semibold text-amber-600 dark:text-amber-400">+ ${isAr ? 'رسوم' : 'Fees'} ${money(em.adminFee)}</div>${collFeeHint}${em.monthlyAmount > 0 ? `<div class="text-[9px] text-slate-400">${money(em.monthlyAmount)}/${isAr ? 'شهر' : 'mo'}</div>` : ''}`
            : `<div class="font-black text-rose-600">${money(em.basePrincipal)}</div>${x.pricePerLiter > 0 ? `<div class="text-[9px] text-slate-400">${Number(x.pricePerLiter).toFixed(2)}/L</div>` : ''}`;
          return `<tr><td class="py-3 px-2 font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">${esc(dtStr)}</td><td class="py-3 px-2 font-bold whitespace-nowrap">${v?esc(v.make+' '+v.model):'Unknown'}</td><td class="py-3 px-2 align-top whitespace-nowrap">${modeBadge}</td><td class="py-3 px-2 font-semibold whitespace-nowrap">${Number(x.odometer||0).toFixed(1)} km</td><td class="py-3 px-2 text-end font-bold text-blue-600 whitespace-nowrap">${Number(x.liters||0).toFixed(2)} L</td><td data-privacy-field="money" class="py-3 px-2 text-end whitespace-nowrap">${costCell}</td><td class="py-3 px-2 text-slate-500 whitespace-nowrap"><div>${esc(accLabel)}</div>${pmLbl ? `<div class="text-[9px] text-slate-400">${esc(pmLbl)}</div>` : ''}</td><td class="py-3 px-2 text-slate-500 italic max-w-[180px] truncate" title="${esc(x.notes||'')}">${esc(x.notes||'—')}</td><td class="py-3 px-2 text-center whitespace-nowrap"><button onclick="editVehicleFuel('${esc(x.id)}')" class="text-[10px] text-blue-600 font-bold hover:underline cursor-pointer">${isAr ? 'تعديل' : 'Edit'}</button><span class="text-slate-300 mx-1">|</span><button onclick="deleteVehicleFuel('${esc(x.id)}')" class="text-[10px] text-rose-600 font-bold hover:underline cursor-pointer">${isAr ? 'حذف' : 'Delete'}</button></td></tr>`;
        }).join('')||`<tr><td colspan="9" class="py-8 text-center text-xs text-slate-400">${isAr ? 'لا توجد سجلات وقود.' : 'No fueling records found.'}</td></tr>`;
      }

      // 3. Combined Activity Timeline Table
      const ab=document.getElementById('vehicle-all-history-body');
      if(ab){
        const combined = [
          ...(maint||[]).filter(Boolean).map(m => ({ ...m, _type: 'maintenance', _sortDate: m.date || '' })),
          ...(fuels||[]).filter(Boolean).map(f => ({ ...normalizeFuelRecord(f), _type: 'fuel', _sortDate: fuelLocalDateKey(f.dateTime) }))
        ].sort((a,b) => (b._sortDate || '').localeCompare(a._sortDate || '') || (Number(b.odometer||0) - Number(a.odometer||0)));

        const filteredCombined = search ? combined.filter(x => {
          const v = vget(x.vehicleId);
          const txt = `${x._sortDate||''} ${x.description||''} ${x.notes||''} ${x.provider||''} ${v ? `${v.make} ${v.model} ${v.plate}` : ''}`;
          return txt.toLowerCase().includes(search);
        }) : combined;

        ab.innerHTML=filteredCombined.slice(0,100).map(x=>{
          const v=vget(x.vehicleId);
          const isMaint = x._type === 'maintenance';
          const em = !isMaint ? (enrichedMap[x.id] || { mode: x.purchaseMode, basePrincipal: x.principalAmount, adminFee: x.adminFee, provider: x.provider || '', pendingCount: 0, tenure: 0 }) : null;
          const isFuelInst = !isMaint && em.mode === 'installment';
          const typeBadge = isMaint
            ? '<span class="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">🔧 Maintenance</span>'
            : (isFuelInst
              ? `<span class="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300">📆 ${isAr ? 'قسط وقود' : 'Fuel Installment'}</span>`
              : `<span class="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">⛽ ${isAr ? 'وقود مباشر' : 'Direct Fuel'}</span>`);
          const details = isMaint
            ? esc(x.description || 'Service')
            : `${Number(x.liters||0).toFixed(2)} L${x.notes ? ` • ${esc(x.notes)}` : ''}${isFuelInst ? ` <span class="text-[9px] font-bold text-amber-600 dark:text-amber-400">(${isAr ? 'الأصل' : 'Principal'}: ${money(em.basePrincipal)} + ${isAr ? 'رسوم' : 'Fees'}: ${money(em.adminFee)}${em.provider ? ` • ${esc(em.provider)}` : ''})</span>` : ''}`;
          const amt = isMaint ? Number(x.totalCost || 0) : Number(em.basePrincipal || x.cost || 0);
          const actionBtn = isMaint
            ? `<button onclick="deleteVehicleMaintenance('${esc(x.id)}')" class="text-[10px] text-rose-600 font-bold hover:underline">Delete</button>`
            : `<button onclick="editVehicleFuel('${esc(x.id)}')" class="text-[10px] text-blue-600 font-bold hover:underline">Edit</button><span class="text-slate-300 mx-1">|</span><button onclick="deleteVehicleFuel('${esc(x.id)}')" class="text-[10px] text-rose-600 font-bold hover:underline">Delete</button>`;

          return `<tr><td class="py-3 px-2 whitespace-nowrap">${esc(x._sortDate)}</td><td class="py-3 px-2 whitespace-nowrap">${typeBadge}</td><td class="py-3 px-2 font-bold">${v?esc(v.make+' '+v.model):'Unknown'}</td><td class="py-3 px-2 font-semibold whitespace-nowrap">${Number(x.odometer||0).toFixed(1)} km</td><td class="py-3 px-2">${details}</td><td data-privacy-field="money" class="py-3 px-2 text-right font-black text-rose-600 whitespace-nowrap">${money(amt)}</td><td class="py-3 px-2 text-center whitespace-nowrap">${actionBtn}</td></tr>`;
        }).join('')||'<tr><td colspan="7" class="py-8 text-center text-xs text-slate-400">No vehicle activity records found.</td></tr>';
      }

      // Counts
      const cm = document.getElementById('vh-count-maint');
      const cf = document.getElementById('vh-count-fuel');
      const ca = document.getElementById('vh-count-all');
      if (cm) cm.textContent = (maint||[]).length;
      if (cf) cf.textContent = (fuels||[]).length;
      if (ca) ca.textContent = (maint||[]).length + (fuels||[]).length;

      const fc=document.getElementById('vehicle-kpi-count'),ff=document.getElementById('vehicle-kpi-fuel'),fff=document.getElementById('vehicle-kpi-fuel-fees'),fml=document.getElementById('vehicle-kpi-maint-labor'),fmp=document.getElementById('vehicle-kpi-maint-parts'),fp=document.getElementById('vehicle-kpi-parts');
      if(fc)fc.textContent=(vehicles||[]).length;
      const setVStat = (el, val) => {
        if (!el) return;
        const txt = money(val);
        if (window.ForecasterPrivacy?.setElementText) window.ForecasterPrivacy.setElementText(el, txt, '••••••');
        else el.textContent = txt;
      };
      // KPI Fuel Spend reflects actual fuel principal (Direct + Installment Principal), excluding financing fees & repayment rows
      setVStat(ff, fuelMetrics.totalFuelPrincipal);
      setVStat(fff, fuelMetrics.installmentFees);
      setVStat(fml, (maint||[]).reduce((s,x)=>s+Number(x?.laborCost||0),0));
      setVStat(fmp, (maint||[]).reduce((s,x)=>s+Number(x?.partsCost||0),0));
      setVStat(fp, parts().reduce((s,p)=>s+Number(p?.quantity||0)*Number(p?.price||0),0));

      // Fuel Cost Separation & Efficiency Summary Card
      setVStat(document.getElementById('vehicle-fuel-sum-direct'), fuelMetrics.directFuelSpend);
      setVStat(document.getElementById('vehicle-fuel-sum-inst-principal'), fuelMetrics.installmentPrincipal);
      setVStat(document.getElementById('vehicle-fuel-sum-inst-fees'), fuelMetrics.installmentFees);
      setVStat(document.getElementById('vehicle-fuel-sum-outflow'), fuelMetrics.totalFuelOutflow);
      const effEl = document.getElementById('vehicle-fuel-sum-efficiency');
      const l100El = document.getElementById('vehicle-fuel-sum-l100');
      const costKmEl = document.getElementById('vehicle-fuel-sum-cost-km');
      const allInKmEl = document.getElementById('vehicle-fuel-sum-allin-km');
      const pendBadgeEl = document.getElementById('vehicle-fuel-analytics-pending-badge');
      if (effEl) effEl.textContent = fuelMetrics.kmPerLiter > 0 ? `${fuelMetrics.kmPerLiter.toFixed(2)} km/L` : '—';
      if (l100El) l100El.textContent = fuelMetrics.litersPer100km > 0 ? `${fuelMetrics.litersPer100km.toFixed(2)} L/100km` : (isAr ? 'يتطلب عمليتي تعبئة+' : 'Needs 2+ fill-ups');
      if (costKmEl) {
        const txt = fuelMetrics.baseFuelCostPerKm > 0 ? `EGP ${fuelMetrics.baseFuelCostPerKm.toFixed(2)}/km` : '—';
        if (window.ForecasterPrivacy?.setElementText) window.ForecasterPrivacy.setElementText(costKmEl, txt, '••••');
        else costKmEl.textContent = txt;
      }
      if (allInKmEl) {
        const txt = fuelMetrics.allInFuelCostPerKm > 0 ? `${isAr ? 'الشامل' : 'All-in'}: EGP ${fuelMetrics.allInFuelCostPerKm.toFixed(2)}/km` : `${isAr ? 'الشامل' : 'All-in'}: —`;
        if (window.ForecasterPrivacy?.setElementText) window.ForecasterPrivacy.setElementText(allInKmEl, txt, '••••');
        else allInKmEl.textContent = txt;
      }
      if (pendBadgeEl) {
        pendBadgeEl.textContent = fuelMetrics.pendingInstallmentCount > 0
          ? (isAr ? `${fuelMetrics.pendingInstallmentCount} قسط معلق (${money(fuelMetrics.pendingInstallmentAmount)})` : `${fuelMetrics.pendingInstallmentCount} pending (${money(fuelMetrics.pendingInstallmentAmount)})`)
          : (isAr ? '0 أقساط معلقة' : '0 pending');
      }

      // Vehicle Maintenance Health Widget Rendering
      const healthContainer = document.getElementById('vehicle-health-cards-container');
      const healthSummaryCount = document.getElementById('vehicle-health-summary-count');
      if (healthContainer) {
        if (healthSummaryCount) healthSummaryCount.textContent = `${(vehicles||[]).length} vehicle${(vehicles||[]).length === 1 ? '' : 's'} tracked`;
        if (!(vehicles||[]).length) {
          healthContainer.innerHTML = '<div class="col-span-full py-6 text-center text-xs text-slate-400">No vehicles registered yet. Register a vehicle to monitor maintenance health.</div>';
        } else {
          healthContainer.innerHTML = (vehicles||[]).map(v => {
            if (!v) return '';
            const currentOdo = Number(v.odometer || 0);
            const nextOdo = Number(v.nextMaintenanceOdometer || 0);
            const vehicleHistory = (maint||[]).filter(m => m && m.vehicleId === v.id).sort((a,b) => new Date(b.date) - new Date(a.date) || Number(b.odometer || 0) - Number(a.odometer || 0));
            const lastRecord = vehicleHistory[0];
            const lastOdo = lastRecord ? Number(lastRecord.odometer || 0) : Math.max(0, nextOdo > 0 ? (nextOdo - 10000) : 0);

            let pct = 0;
            let barColor = 'bg-blue-600';
            let statusBadge = '';
            let statusDesc = '';

            if (nextOdo > 0) {
              const span = Math.max(1, nextOdo - lastOdo);
              const elapsed = Math.max(0, currentOdo - lastOdo);
              const remaining = nextOdo - currentOdo;
              pct = Math.min(100, Math.max(0, (elapsed / span) * 100));

              if (remaining <= 0) {
                pct = 100;
                barColor = 'bg-rose-500';
                statusBadge = `<span class="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300">Overdue</span>`;
                statusDesc = `<span class="text-rose-600 dark:text-rose-400 font-extrabold text-[11px]">${Math.abs(remaining).toFixed(1)} km overdue</span>`;
              } else if (remaining <= 500) {
                barColor = 'bg-amber-500';
                statusBadge = `<span class="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">Due Soon</span>`;
                statusDesc = `<span class="text-amber-600 dark:text-amber-400 font-extrabold text-[11px]">${remaining.toFixed(1)} km left</span>`;
              } else {
                barColor = pct > 75 ? 'bg-amber-500' : 'bg-emerald-500';
                statusBadge = `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">Healthy</span>`;
                statusDesc = `<span class="text-emerald-600 dark:text-emerald-400 font-bold text-[11px]">${remaining.toFixed(1)} km remaining</span>`;
              }
            } else {
              statusBadge = `<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300">Unscheduled</span>`;
              statusDesc = `<button type="button" onclick="editVehicle('${esc(v.id)}')" class="text-blue-600 hover:underline font-bold text-xs">Set next odometer</button>`;
            }
            const vFuel = fuelMetrics.perVehicle[v.id];
            const vFuelHtml = (vFuel && vFuel.kmPerLiter > 0)
              ? `<div class="pt-2 border-t border-slate-200/70 dark:border-slate-700/70 flex items-center justify-between text-[10px] font-semibold text-slate-500 dark:text-slate-400"><span>⛽ ${vFuel.kmPerLiter.toFixed(2)} km/L (${vFuel.litersPer100km.toFixed(1)} L/100km)</span><span data-privacy-field="money">${isAr ? 'الأساسي' : 'Base'}: EGP ${vFuel.baseFuelCostPerKm.toFixed(2)}/km</span></div>`
              : '';

            return `
              <div class="p-3.5 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-700 flex flex-col justify-between gap-3">
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <div class="font-extrabold text-xs text-slate-900 dark:text-white flex items-center gap-1.5">
                      <span>🚗</span> ${esc(v.make)} ${esc(v.model)}
                    </div>
                    <div class="text-[10px] text-slate-400 font-semibold mt-0.5">${esc(v.plate)} • ${esc(v.year)}${v.licenseExpiryDate ? ` • Lic Exp: ${esc(v.licenseExpiryDate)}` : ''}</div>
                  </div>
                  ${statusBadge}
                </div>

                <div class="space-y-1.5">
                  <div class="flex items-center justify-between text-[11px] font-semibold">
                    <span class="text-slate-500 dark:text-slate-400">Current: <strong class="text-slate-800 dark:text-slate-200">${currentOdo.toFixed(1)} km</strong></span>
                    <span class="text-slate-500 dark:text-slate-400">Next: <strong class="text-slate-800 dark:text-slate-200">${nextOdo > 0 ? nextOdo.toFixed(1) + ' km' : 'None'}</strong></span>
                  </div>
                  <div class="w-full bg-slate-200 dark:bg-slate-700 h-2.5 rounded-full overflow-hidden">
                    <div class="${barColor} h-full rounded-full transition-all duration-300" style="width: ${pct.toFixed(1)}%"></div>
                  </div>
                  <div class="flex items-center justify-between text-[10px]">
                    <span class="text-slate-400 font-medium">${nextOdo > 0 ? `${pct.toFixed(0)}% of interval reached` : 'No interval target'}</span>
                    <div>${statusDesc}</div>
                  </div>
                </div>
                ${vFuelHtml}
              </div>
            `;
          }).join('');
        }
      }

      if (typeof window.syncVehicleFuelPurchaseAccountState === 'function') {
        window.syncVehicleFuelPurchaseAccountState(false);
      }
      if (typeof window.applyPurchaseFlowI18n === 'function') {
        window.applyPurchaseFlowI18n();
      }
      window.updateVehiclePartsTotal();
      window.ForecasterPrivacy?.applyMasking?.();
    } catch(err) {
      console.error('[Forecaster] renderVehicleManagement error:', err?.name || 'RENDER_ERROR');
    }
  };

  function initVehicles(){
    load();
    const f=document.getElementById('vehicle-fuel-datetime'),m=document.getElementById('vehicle-maint-date');
    if(f&&!f.value)f.value=nowInput();
    if(m&&!m.value)m.value=today();
    if(!document.querySelector('#vehicle-maint-parts .vehicle-part-row'))window.addVehiclePartRow();
    if (typeof window.syncVehicleFuelPurchaseAccountState === 'function') {
      window.syncVehicleFuelPurchaseAccountState(true);
    }
    window.renderVehicleManagement();
  }

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', initVehicles);
  } else {
    initVehicles();
  }
})();

/* ----------------------------------------------------------------------------
 * 3. PROPERTY / UNIT MANAGER MODAL & HOOK
 * ---------------------------------------------------------------------------- */
(function () {
  const RPM_DB_KEY = 'pro_rental_properties_v1';
  let rpmProperties = [];
  let rpmSeededDemo = false;

  function rpmIsDemo() {
    if (typeof window !== 'undefined' && window.ForecasterStorageSecurity && typeof window.ForecasterStorageSecurity.isDemoMode === 'function') {
      return window.ForecasterStorageSecurity.isDemoMode();
    }
    return typeof window !== 'undefined' && typeof window.isDemoUser === 'function' && window.isDemoUser();
  }

  function rpmHasSession() {
    if (typeof window !== 'undefined' && typeof window.hasActiveClientSession === 'function') {
      return window.hasActiveClientSession();
    }
    if (rpmIsDemo()) return true;
    try {
      if (localStorage.getItem('forecaster_explicit_logout') === 'true') return false;
      return Boolean(localStorage.getItem('forecaster_auth_user') && (localStorage.getItem('forecaster_auth_token') || window.__forecasterSupabaseConnected));
    } catch (_) { return false; }
  }

  window.rpmGetProperties = function() {
    return Array.isArray(rpmProperties) ? rpmProperties.slice() : [];
  };

  window.rpmReset = function() {
    rpmProperties = [];
    rpmSeededDemo = false;
    if (typeof window.renderRentalPortfolioDirectory === 'function') window.renderRentalPortfolioDirectory();
  };

  window.rpmSeedDemo = function() {
    const nowIso = new Date().toISOString();
    rpmProperties = [
      { id: 'prop_demo_101', code: 'DEMO-U101', name: 'Sample Residence — Unit 101', unitType: 'Residential', status: 'Occupied', monthlyRent: 24000, defaultDeposit: 24000, createdAt: nowIso },
      { id: 'prop_demo_102', code: 'DEMO-OFF2', name: 'Sample Commercial Suite 202', unitType: 'Commercial', status: 'Occupied', monthlyRent: 38500, defaultDeposit: 38500, createdAt: nowIso }
    ];
    rpmSeededDemo = true;
    if (typeof window.renderRentalPortfolioDirectory === 'function') window.renderRentalPortfolioDirectory();
  };

  function rpmLoad() {
    if (rpmIsDemo()) {
      if (!rpmSeededDemo) {
        window.rpmSeedDemo();
      }
      return;
    }
    rpmSeededDemo = false;
    if (!rpmHasSession()) {
      rpmProperties = [];
      return;
    }
    const rawRpm = localStorage.getItem(RPM_DB_KEY);
    if (rawRpm !== null) {
      try { rpmProperties = JSON.parse(rawRpm || '[]'); }
      catch (e) { rpmProperties = []; }
    } else if (!window._forecasterHydratedFromCloud || !Array.isArray(rpmProperties)) {
      rpmProperties = [];
    }
  }
  window.rpmLoad = rpmLoad;

  window.hydrateRpmMemoryFromCloud = function(list) {
    if (!Array.isArray(list)) return;
    rpmProperties = list.slice();
  };

  function rpmEscape(v) {
    return String(v ?? '').replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
  }

  function rpmSave() {
    if (rpmIsDemo()) return;
    const cleaned = (typeof window !== 'undefined' && window.ForecasterStorageSecurity && typeof window.ForecasterStorageSecurity.scrubSensitiveForStorage === 'function')
      ? window.ForecasterStorageSecurity.scrubSensitiveForStorage(rpmProperties)
      : rpmProperties;
    if (typeof window !== 'undefined' && typeof window.safePersistLocalKey === 'function') {
      window.safePersistLocalKey(RPM_DB_KEY, JSON.stringify(cleaned));
    } else {
      try { localStorage.setItem(RPM_DB_KEY, JSON.stringify(cleaned)); } catch (_) {}
    }
    if (window.ForecasterCloudSync && !window.ForecasterCloudSync._isApplyingRemote && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
  }

  function rpmResetModalForm() {
    const editEl = document.getElementById('rpm-edit-property-id');
    const codeEl = document.getElementById('rpm-unit-code');
    const nameEl = document.getElementById('rpm-new-property-name');
    const typeEl = document.getElementById('rpm-unit-type');
    const statusEl = document.getElementById('rpm-unit-status');
    const rentEl = document.getElementById('rpm-unit-rent');
    const depEl = document.getElementById('rpm-unit-deposit');
    const saveBtn = document.getElementById('rpm-save-btn');
    const cancelBtn = document.getElementById('rpm-cancel-edit-btn');
    if (editEl) editEl.value = '';
    if (codeEl) codeEl.value = '';
    if (nameEl) nameEl.value = '';
    if (typeEl) typeEl.value = 'Residential';
    if (statusEl) statusEl.value = 'Occupied';
    if (rentEl) rentEl.value = '';
    if (depEl) depEl.value = '';
    if (saveBtn) saveBtn.textContent = '+ Add Unit';
    if (cancelBtn) cancelBtn.classList.add('hidden');
  }
  window.rpmCancelEdit = rpmResetModalForm;

  window.openPropertyManagerModal = function() {
    rpmLoad();
    rpmResetModalForm();
    window.rpmRenderModalList();
    const wrap = document.getElementById('rpm-modal-backdrop');
    if (wrap) {
      wrap.classList.remove('hidden');
      if (wrap.style) wrap.style.display = 'flex';
    }
  };

  window.closePropertyManagerModal = function() {
    rpmResetModalForm();
    const wrap = document.getElementById('rpm-modal-backdrop');
    if (wrap) {
      wrap.classList.add('hidden');
      if (wrap.style) wrap.style.display = 'none';
    }
  };

  window.rpmEditProperty = function(id) {
    rpmLoad();
    const prop = rpmProperties.find(p => p.id === id);
    if (!prop) return;
    window.openPropertyManagerModal();
    const editEl = document.getElementById('rpm-edit-property-id');
    const codeEl = document.getElementById('rpm-unit-code');
    const nameEl = document.getElementById('rpm-new-property-name');
    const typeEl = document.getElementById('rpm-unit-type');
    const statusEl = document.getElementById('rpm-unit-status');
    const rentEl = document.getElementById('rpm-unit-rent');
    const depEl = document.getElementById('rpm-unit-deposit');
    const saveBtn = document.getElementById('rpm-save-btn');
    const cancelBtn = document.getElementById('rpm-cancel-edit-btn');
    if (editEl) editEl.value = prop.id;
    if (codeEl) codeEl.value = prop.code || '';
    if (nameEl) nameEl.value = prop.name || '';
    if (typeEl) typeEl.value = prop.unitType || 'Residential';
    if (statusEl) statusEl.value = prop.status || 'Occupied';
    if (rentEl) rentEl.value = prop.monthlyRent != null ? String(prop.monthlyRent) : '';
    if (depEl) depEl.value = prop.defaultDeposit != null ? String(prop.defaultDeposit) : '';
    if (saveBtn) saveBtn.textContent = 'Save Unit Changes';
    if (cancelBtn) cancelBtn.classList.remove('hidden');
  };

  window.rpmAddProperty = function(event) {
    if (event) event.preventDefault();
    const editId = (document.getElementById('rpm-edit-property-id')?.value || '').trim();
    const input = document.getElementById('rpm-new-property-name');
    const name = (input?.value || '').trim();
    const code = (document.getElementById('rpm-unit-code')?.value || '').trim();
    const unitType = document.getElementById('rpm-unit-type')?.value || 'Residential';
    const status = document.getElementById('rpm-unit-status')?.value || 'Occupied';
    const monthlyRent = parseFloat(document.getElementById('rpm-unit-rent')?.value || '0') || 0;
    const defaultDeposit = parseFloat(document.getElementById('rpm-unit-deposit')?.value || '0') || 0;

    if (!name) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Enter a property or unit name.', 'error');
      return;
    }
    if (!editId && rpmProperties.some(p => String(p.name || '').trim().toLowerCase() === name.toLowerCase())) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Property / Unit already exists.', 'info');
      return;
    }

    let savedProp;
    if (editId) {
      rpmProperties = rpmProperties.map(p => {
        if (p.id === editId) {
          savedProp = Object.assign({}, p, {
            code,
            name,
            unitType,
            status,
            monthlyRent,
            defaultDeposit,
            updatedAt: new Date().toISOString()
          });
          return savedProp;
        }
        return p;
      });
    } else {
      savedProp = {
        id: 'prop_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        code,
        name,
        unitType,
        status,
        monthlyRent,
        defaultDeposit,
        createdAt: new Date().toISOString()
      };
      rpmProperties.unshift(savedProp);
    }
    rpmSave();
    if (!rpmIsDemo() && savedProp && window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertRentalProperty === 'function') {
      try { Promise.resolve(window.ForecasterSupabase.upsertRentalProperty(savedProp)).catch(() => {}); } catch (_) {}
    }
    rpmResetModalForm();
    window.rpmRenderModalList();
    window.rpmRenderDropdown();
    const select = document.getElementById('rental-property');
    if (select && savedProp) select.value = savedProp.name;
    if (typeof window.renderRentalManagement === 'function') window.renderRentalManagement();
    else if (typeof window.renderRentalPortfolioDirectory === 'function') window.renderRentalPortfolioDirectory();
    if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      try { window.dispatchEvent(new CustomEvent('forecaster:rental-workspace-refresh')); } catch (_) {}
    }
    if (typeof window.triggerToast === 'function') window.triggerToast(editId ? 'Property / Unit updated.' : 'Property / Unit saved.', 'success');
  };

  window.rpmRenderModalList = function() {
    const list = document.getElementById('rpm-property-list');
    if (!list) return;
    if (!rpmProperties.length) {
      list.innerHTML = '<div class="text-center py-6 text-slate-400 font-semibold text-xs">No properties yet. Add your first one above.</div>';
      return;
    }
    list.innerHTML = rpmProperties.map(p => `
      <div class="flex items-start justify-between gap-2 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 p-3 rounded-xl">
        <div>
          <p class="text-xs font-bold text-slate-900 dark:text-white">${p.code ? `<span class="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 mr-1">${rpmEscape(p.code)}</span>` : ''}${rpmEscape(p.name)}</p>
          <p class="text-[10px] text-slate-400 mt-0.5">${rpmEscape(p.unitType || 'Residential')} · ${rpmEscape(p.status || 'Occupied')}${p.monthlyRent ? ` · Rent EGP ${Number(p.monthlyRent).toLocaleString()}` : ''}${p.defaultDeposit ? ` · Deposit EGP ${Number(p.defaultDeposit).toLocaleString()}` : ''}</p>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button type="button" onclick="window.rpmEditProperty('${rpmEscape(p.id)}')" class="text-[10px] text-blue-600 dark:text-blue-400 font-bold hover:underline cursor-pointer">Edit</button>
          <button type="button" onclick="window.rpmDeleteProperty('${rpmEscape(p.id)}')" class="text-[10px] text-rose-600 font-bold hover:underline cursor-pointer">Remove</button>
        </div>
      </div>
    `).join('');
  };

  window.rpmDeleteProperty = function(id) {
    rpmProperties = rpmProperties.filter(p => p.id !== id);
    rpmSave();
    if (!rpmIsDemo() && id && window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteRentalProperty === 'function') {
      try { Promise.resolve(window.ForecasterSupabase.deleteRentalProperty(id)).catch(() => {}); } catch (_) {}
    }
    window.rpmRenderModalList();
    window.rpmRenderDropdown();
    if (typeof window.renderRentalManagement === 'function') window.renderRentalManagement();
    else if (typeof window.renderRentalPortfolioDirectory === 'function') window.renderRentalPortfolioDirectory();
    if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      try { window.dispatchEvent(new CustomEvent('forecaster:rental-workspace-refresh')); } catch (_) {}
    }
    if (typeof window.triggerToast === 'function') window.triggerToast('Property / Unit removed.', 'info');
  };

  window.rpmRenderDropdown = function() {
    const select = document.getElementById('rental-property');
    if (!select || select.tagName !== 'SELECT' || document.activeElement === select) return;
    const currentValue = select.value;
    let html = '<option value="" disabled' + (currentValue ? '' : ' selected') + '>Select Property / Unit...</option>';
    rpmProperties.forEach(p => {
      const safeName = rpmEscape(p.name);
      const label = p.code ? `${rpmEscape(p.code)} — ${safeName}` : safeName;
      html += `<option value="${safeName}">${label}</option>`;
    });
    if (currentValue && !rpmProperties.some(p => p.name === currentValue)) {
      const safeCurrent = rpmEscape(currentValue);
      html += `<option value="${safeCurrent}">${safeCurrent} (legacy)</option>`;
    }
    if (select.innerHTML !== html) {
      select.innerHTML = html;
      select.value = currentValue || '';
    }
  };

  window.addEventListener('DOMContentLoaded', () => {
    rpmLoad();
    window.rpmRenderDropdown();
    if (typeof window.renderRentalPortfolioDirectory === 'function') {
      window.renderRentalPortfolioDirectory();
    }
  });
})();
