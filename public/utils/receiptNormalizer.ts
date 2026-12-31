import type {
  BilingualLabel,
  ContractTenantSnapshot,
  LandlordProfile,
  LeaseContractRecord,
  PropertyReceipt,
  PropertyUnit,
  PropertyWorkspace,
  ReceiptCoTenantRef,
  ReceiptCustomField,
  ReceiptDispatchRecord,
  ReceiptTemplateConfig
} from '../types/propertyReceipt';
import { createDefaultContractTemplate } from './contractTemplate';

export const DEFAULT_RECEIPT_LABELS: Record<string, BilingualLabel> = {
  receiptNo: { en: 'Receipt No.', ar: 'رقم الإيصال' },
  date: { en: 'Payment Date', ar: 'تاريخ السداد' },
  tenant: { en: 'Received From (Tenant)', ar: 'استلمنا من السيد / المستأجر' },
  property: { en: 'Property & Unit', ar: 'العقار والوحدة' },
  period: { en: 'Coverage Period / Month', ar: 'الفترة المغطاة / الشهر' },
  rentalTerm: { en: 'Rental Term / Billing Mode', ar: 'المدة الإيجارية / نمط السداد' },
  coverage: { en: 'Coverage', ar: 'الفترة المغطاة' },
  paymentMethod: { en: 'Payment Method', ar: 'طريقة الدفع' },
  baseRent: { en: 'Base Rental Amount', ar: 'قيمة الإيجار الأساسي' },
  utilities: { en: 'Utilities & Services', ar: 'المرافق والخدمات' },
  securityDeposit: { en: 'Security Deposit', ar: 'مبلغ التأمين' },
  vat: { en: 'Value Added Tax (VAT)', ar: 'ضريبة القيمة المضافة' },
  total: { en: 'Total Amount Received', ar: 'إجمالي المبلغ المستلم' },
  signature: { en: 'Authorized Landlord Signature', ar: 'توقيع المالك / المفوض' }
};

export const DEFAULT_RECEIPT_CUSTOM_FIELDS: ReceiptCustomField[] = [
  {
    id: 'cf_contract_ref',
    key: 'contractReference',
    labelEN: 'Lease Contract Ref.',
    labelAR: 'مرجع عقد الإيجار',
    type: 'text',
    required: false,
    enabled: true
  },
  {
    id: 'cf_bank_ref',
    key: 'bankReference',
    labelEN: 'Bank / Instapay Ref.',
    labelAR: 'رقم المرجع البنكي / إنستاباي',
    type: 'text',
    required: false,
    enabled: true
  }
];

export function safeText(val: unknown, fallback = ''): string {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return fallback;
}

export function safeTrim(val: unknown, fallback = ''): string {
  return safeText(val, fallback).trim();
}

export function safeNumber(val: unknown, fallback = 0): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  if (typeof val === 'string') {
    const cleaned = val.replace(/,/g, '').trim();
    if (!cleaned) return fallback;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

export function safeFormatMoney(amount: unknown, currency: unknown = 'EGP'): string {
  const num = safeNumber(amount, 0);
  const cur = safeTrim(currency, 'EGP') || 'EGP';
  return `${num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })} ${cur}`;
}

const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
const EN_MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const EN_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const AR_MONTHS_LONG = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

export function toArabicDigits(value: unknown): string {
  return String(value ?? '').replace(/\d/g, d => ARABIC_INDIC_DIGITS[Number(d)] || d);
}

export function extractCoverageYM(value: unknown): string {
  const raw = safeTrim(value);
  if (!raw) return '';
  const ym = raw.match(/^(\d{4})-(\d{2})/);
  if (ym) {
    const m = Number(ym[2]);
    if (m >= 1 && m <= 12) return `${ym[1]}-${ym[2]}`;
  }
  const monthIdx = EN_MONTHS_LONG.findIndex(name => raw.toLowerCase().includes(name.toLowerCase()));
  const yearMatch = raw.match(/\b(20\d{2}|19\d{2})\b/);
  if (monthIdx >= 0 && yearMatch) {
    return `${yearMatch[1]}-${String(monthIdx + 1).padStart(2, '0')}`;
  }
  const arIdx = AR_MONTHS_LONG.findIndex(name => raw.includes(name));
  if (arIdx >= 0) {
    const asciiRaw = raw.replace(/[٠-٩]/g, ch => String(ARABIC_INDIC_DIGITS.indexOf(ch)));
    const arYear = asciiRaw.match(/\b(20\d{2}|19\d{2})\b/);
    if (arYear) return `${arYear[1]}-${String(arIdx + 1).padStart(2, '0')}`;
  }
  return '';
}

export function shiftYearMonth(ym: string, deltaMonths: number): string {
  const match = safeTrim(ym).match(/^(\d{4})-(\d{2})$/);
  if (!match) return '';
  const d = new Date(Number(match[1]), Number(match[2]) - 1 + deltaMonths, 1);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function countInclusiveMonths(startYM: string, endYM: string): number {
  const s = extractCoverageYM(startYM);
  const e = extractCoverageYM(endYM) || s;
  if (!s) return 1;
  const [sy, sm] = s.split('-').map(Number);
  const [ey, em] = e.split('-').map(Number);
  const diff = (ey - sy) * 12 + (em - sm) + 1;
  return diff >= 1 ? diff : 1;
}

export function inferCoverageMode(
  paymentDate: unknown,
  coverageStart: unknown,
  explicitMode?: unknown,
  contractBillingMode?: unknown
): 'advance' | 'arrears' {
  const exp = safeTrim(explicitMode).toLowerCase();
  if (exp === 'advance' || exp === 'arrears') return exp;
  const startYM = extractCoverageYM(coverageStart);
  const payYM = extractCoverageYM(paymentDate);
  if (startYM && payYM) {
    if (startYM > payYM) return 'advance';
    if (startYM < payYM) return 'arrears';
  }
  const ctr = safeTrim(contractBillingMode).toLowerCase();
  if (ctr === 'arrears' || ctr === 'advance') return ctr;
  return 'advance';
}

export function normalizeRentalTermValue(rawTerm: unknown, monthCount = 1): string {
  const clean = safeTrim(rawTerm).toLowerCase();
  if (clean.includes('quarter')) return 'Quarterly';
  if (clean.includes('semi')) return 'Semi-Annual';
  if (clean.includes('annual') || clean.includes('year')) return 'Annual';
  if (clean.includes('month')) return 'Monthly';
  if (monthCount === 3) return 'Quarterly';
  if (monthCount === 6) return 'Semi-Annual';
  if (monthCount === 12) return 'Annual';
  return safeTrim(rawTerm) || 'Monthly';
}

export function formatMonthYearBilingual(ym: string, lang: 'en' | 'ar'): string {
  const clean = extractCoverageYM(ym);
  if (!clean) return safeTrim(ym) || '—';
  const [y, m] = clean.split('-').map(Number);
  if (lang === 'ar') return `${AR_MONTHS_LONG[m - 1]} ${toArabicDigits(y)}`;
  return `${EN_MONTHS_LONG[m - 1]} ${y}`;
}

export function formatReceiptDateBilingual(dateStr: unknown, lang: 'en' | 'ar'): string {
  const raw = safeTrim(dateStr);
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return lang === 'ar' ? toArabicDigits(raw || '—') : (raw || '—');
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12) return raw;
  if (lang === 'ar') return `${toArabicDigits(d)} ${AR_MONTHS_LONG[mo - 1]} ${toArabicDigits(y)}`;
  return `${EN_MONTHS_SHORT[mo - 1]} ${d}, ${y}`;
}

export function formatReceiptCoverageDetails(receipt: Partial<PropertyReceipt> | null | undefined, lang: 'en' | 'ar') {
  const paymentDate = safeTrim(receipt?.paymentDate);
  const rawStart = extractCoverageYM(receipt?.coverageStart) || extractCoverageYM(receipt?.billingPeriod) || extractCoverageYM(paymentDate);
  const rawEnd = extractCoverageYM(receipt?.coverageEnd);
  const startYM = rawStart || '';
  const endYM = rawEnd && startYM && rawEnd >= startYM ? rawEnd : startYM;
  const monthCount = startYM ? countInclusiveMonths(startYM, endYM) : 1;
  const mode = inferCoverageMode(paymentDate, startYM, receipt?.coverageMode);
  const term = normalizeRentalTermValue(receipt?.rentalTerm, monthCount);
  const isAr = lang === 'ar';
  const isMulti = Boolean(startYM && endYM && endYM > startYM);
  const isDeposit = safeTrim(receipt?.category).toLowerCase() === 'security deposit';

  const termLabelsEN: Record<string, string> = {
    Monthly: 'Monthly',
    Quarterly: 'Quarterly',
    'Semi-Annual': 'Semi-Annual',
    Annual: 'Annual'
  };
  const termLabelsAR: Record<string, string> = {
    Monthly: 'شهري',
    Quarterly: 'ربع سنوي',
    'Semi-Annual': 'نصف سنوي',
    Annual: 'سنوي'
  };
  const termAdjEN: Record<string, string> = {
    Monthly: 'monthly',
    Quarterly: 'quarterly',
    'Semi-Annual': 'semi-annual',
    Annual: 'annual'
  };
  const termAdjAR: Record<string, string> = {
    Monthly: 'الشهرية',
    Quarterly: 'الربع سنوية',
    'Semi-Annual': 'النصف سنوية',
    Annual: 'السنوية'
  };

  const termLabel = isAr ? (termLabelsAR[term] || term) : (termLabelsEN[term] || term);
  const modeLabel = isAr
    ? (mode === 'arrears' ? 'سداد متأخر' : 'سداد مقدم')
    : (mode === 'arrears' ? 'Arrears' : 'Advance');
  const termModeLabel = `${termLabel} / ${modeLabel}`;

  let periodLabel = safeTrim(receipt?.billingPeriod, '—') || '—';
  if (startYM) {
    if (isMulti) {
      periodLabel = isAr
        ? `من ${formatMonthYearBilingual(startYM, 'ar')} إلى ${formatMonthYearBilingual(endYM, 'ar')} (${toArabicDigits(startYM)} – ${toArabicDigits(endYM)})`
        : `${formatMonthYearBilingual(startYM, 'en')} – ${formatMonthYearBilingual(endYM, 'en')} (${startYM} to ${endYM})`;
    } else {
      periodLabel = isAr
        ? `${formatMonthYearBilingual(startYM, 'ar')} — ${toArabicDigits(startYM)}`
        : `${formatMonthYearBilingual(startYM, 'en')} — ${startYM}`;
    }
  }

  const paidDateLabel = formatReceiptDateBilingual(paymentDate, lang);
  let coverageLine = '';
  if (isDeposit) {
    coverageLine = isAr
      ? `الفترة المغطاة: مبلغ تأمين مسترد وفقاً لعقد الإيجار (سُدد في ${paidDateLabel})`
      : `Coverage: Security deposit held under lease agreement (paid on ${paidDateLabel})`;
  } else if (startYM && isMulti) {
    coverageLine = isAr
      ? (mode === 'arrears'
          ? `الفترة المغطاة: مدة إيجارية متعددة الأشهر (${toArabicDigits(monthCount)} أشهر: من ${formatMonthYearBilingual(startYM, 'ar')} إلى ${formatMonthYearBilingual(endYM, 'ar')}) — يغطي فترة إشغال سابقة (سُدد في ${paidDateLabel})`
          : `الفترة المغطاة: مدة إيجارية متعددة الأشهر (${toArabicDigits(monthCount)} أشهر: من ${formatMonthYearBilingual(startYM, 'ar')} إلى ${formatMonthYearBilingual(endYM, 'ar')}) — سداد مقدم في ${paidDateLabel}`)
      : (mode === 'arrears'
          ? `Coverage: Multi-month rental term (${monthCount} months: ${formatMonthYearBilingual(startYM, 'en')} to ${formatMonthYearBilingual(endYM, 'en')}, covers prior occupancy period; paid on ${paidDateLabel})`
          : `Coverage: Multi-month rental term (${monthCount} months: ${formatMonthYearBilingual(startYM, 'en')} to ${formatMonthYearBilingual(endYM, 'en')}, paid in advance on ${paidDateLabel})`);
  } else {
    const targetLabel = startYM ? formatMonthYearBilingual(startYM, lang) : periodLabel;
    coverageLine = isAr
      ? (mode === 'arrears'
          ? `الفترة المغطاة: كامل المدة الإيجارية ${termAdjAR[term] || termLabel} لشهر ${targetLabel} (يغطي فترة إشغال سابقة؛ سُدد في ${paidDateLabel})`
          : `الفترة المغطاة: كامل المدة الإيجارية ${termAdjAR[term] || termLabel} لشهر ${targetLabel} (سداد مقدم في ${paidDateLabel})`)
      : (mode === 'arrears'
          ? `Coverage: Full ${termAdjEN[term] || termLabel.toLowerCase()} rental term for ${targetLabel} (covers prior occupancy period; paid on ${paidDateLabel})`
          : `Coverage: Full ${termAdjEN[term] || termLabel.toLowerCase()} rental term for ${targetLabel} (paid in advance on ${paidDateLabel})`);
  }

  return {
    startYM,
    endYM,
    monthCount,
    mode,
    term,
    termLabel,
    modeLabel,
    termModeLabel,
    periodLabel,
    paidDateLabel,
    coverageLine
  };
}

export function createDefaultReceiptTemplate(
  overrides?: Partial<ReceiptTemplateConfig>
): ReceiptTemplateConfig {
  const now = new Date().toISOString();
  const baseLabels: Record<string, BilingualLabel> = {};
  Object.entries(DEFAULT_RECEIPT_LABELS).forEach(([k, pair]) => {
    baseLabels[k] = { en: pair.en, ar: pair.ar };
  });

  return {
    landlordNameEN: safeText(overrides?.landlordNameEN, 'Property Owner'),
    landlordNameAR: safeText(overrides?.landlordNameAR, 'المالك / المؤجر'),
    portfolioTitleEN: safeText(overrides?.portfolioTitleEN, 'Real Estate Portfolio Management'),
    portfolioTitleAR: safeText(overrides?.portfolioTitleAR, 'محفظة إدارة العقارات'),
    headerTitleEN: safeText(overrides?.headerTitleEN, 'Official Rental & Financial Receipt'),
    headerTitleAR: safeText(overrides?.headerTitleAR, 'إيصال استلام إيجار ومستحقات مالية'),
    taxIdLabel: safeText(overrides?.taxIdLabel, ''),
    showVatModule: typeof overrides?.showVatModule === 'boolean' ? overrides.showVatModule : true,
    defaultVatPercent: safeNumber(overrides?.defaultVatPercent, 14),
    showSecurityDepositModule:
      typeof overrides?.showSecurityDepositModule === 'boolean' ? overrides.showSecurityDepositModule : true,
    showUtilitiesModule:
      typeof overrides?.showUtilitiesModule === 'boolean' ? overrides.showUtilitiesModule : true,
    footerNoteEN: safeText(
      overrides?.footerNoteEN,
      'Thank you for your timely payment. Please retain this official receipt for your financial and lease records.'
    ),
    footerNoteAR: safeText(
      overrides?.footerNoteAR,
      'شكراً لالتزامكم بالسداد في الموعد المحدد. يرجى الاحتفاظ بهذا الإيصال الرسمي لسجلاتكم المالية والإيجارية.'
    ),
    labels: baseLabels,
    customFields: DEFAULT_RECEIPT_CUSTOM_FIELDS.map(cf => ({ ...cf })),
    updatedAt: safeText(overrides?.updatedAt, now)
  };
}

export function normalizeReceiptTemplate(
  raw: Partial<ReceiptTemplateConfig> | null | undefined,
  landlord?: Partial<LandlordProfile> | null
): ReceiptTemplateConfig {
  const defaults = createDefaultReceiptTemplate({
    landlordNameEN: safeText(landlord?.nameEN, 'Property Owner'),
    landlordNameAR: safeText(landlord?.nameAR, 'المالك / المؤجر'),
    taxIdLabel: safeText(landlord?.taxRegNo, '')
  });

  if (!raw || typeof raw !== 'object') {
    return defaults;
  }

  const normalizedLabels: Record<string, BilingualLabel> = { ...defaults.labels };
  if (raw.labels && typeof raw.labels === 'object' && !Array.isArray(raw.labels)) {
    Object.entries(raw.labels).forEach(([key, pair]) => {
      const cleanKey = safeTrim(key);
      if (!cleanKey) return;
      if (pair && typeof pair === 'object') {
        normalizedLabels[cleanKey] = {
          en: safeText((pair as any).en, normalizedLabels[cleanKey]?.en || ''),
          ar: safeText((pair as any).ar, normalizedLabels[cleanKey]?.ar || '')
        };
      }
    });
  }

  const normalizedCustomFields: ReceiptCustomField[] = Array.isArray(raw.customFields)
    ? raw.customFields
        .filter((cf): cf is ReceiptCustomField => Boolean(cf && typeof cf === 'object'))
        .map((cf, idx) => {
          const fallbackKey = `field_${idx + 1}`;
          const key = safeTrim(cf.key, fallbackKey) || fallbackKey;
          const labelEN = safeTrim(cf.labelEN, key) || key;
          const labelAR = safeTrim(cf.labelAR, labelEN) || labelEN;
          const type: ReceiptCustomField['type'] =
            cf.type === 'number' || cf.type === 'date' ? cf.type : 'text';
          return {
            id: safeTrim(cf.id, `cf_${idx}_${key}`) || `cf_${idx}_${key}`,
            key,
            labelEN,
            labelAR,
            type,
            required: Boolean(cf.required),
            enabled: cf.enabled !== false
          };
        })
    : defaults.customFields;

  return {
    landlordNameEN: safeText(raw.landlordNameEN, defaults.landlordNameEN) || defaults.landlordNameEN,
    landlordNameAR: safeText(raw.landlordNameAR, defaults.landlordNameAR),
    portfolioTitleEN: safeText(raw.portfolioTitleEN, defaults.portfolioTitleEN),
    portfolioTitleAR: safeText(raw.portfolioTitleAR, defaults.portfolioTitleAR),
    headerTitleEN: safeText(raw.headerTitleEN, defaults.headerTitleEN) || defaults.headerTitleEN,
    headerTitleAR: safeText(raw.headerTitleAR, defaults.headerTitleAR),
    taxIdLabel: safeText(raw.taxIdLabel, defaults.taxIdLabel),
    showVatModule: typeof raw.showVatModule === 'boolean' ? raw.showVatModule : defaults.showVatModule,
    defaultVatPercent: safeNumber(raw.defaultVatPercent, defaults.defaultVatPercent),
    showSecurityDepositModule:
      typeof raw.showSecurityDepositModule === 'boolean'
        ? raw.showSecurityDepositModule
        : defaults.showSecurityDepositModule,
    showUtilitiesModule:
      typeof raw.showUtilitiesModule === 'boolean' ? raw.showUtilitiesModule : defaults.showUtilitiesModule,
    footerNoteEN: safeText(raw.footerNoteEN, defaults.footerNoteEN),
    footerNoteAR: safeText(raw.footerNoteAR, defaults.footerNoteAR),
    labels: normalizedLabels,
    customFields: normalizedCustomFields,
    updatedAt: safeText(raw.updatedAt, defaults.updatedAt)
  };
}

const VALID_RECEIPT_STATUSES: ReadonlySet<PropertyReceipt['status']> = new Set([
  'Paid',
  'Pending',
  'Overdue',
  'Refunded'
]);

const VALID_RECEIPT_CURRENCIES: ReadonlySet<PropertyReceipt['currency']> = new Set([
  'EGP',
  'USD',
  'SAR',
  'EUR'
]);

const VALID_RECEIPT_CATEGORIES: ReadonlySet<PropertyReceipt['category']> = new Set([
  'Monthly Rent',
  'Security Deposit',
  'Utilities Settlement',
  'Maintenance Fee',
  'Contract Renewal'
]);

const VALID_PAYMENT_METHODS: ReadonlySet<PropertyReceipt['paymentMethod']> = new Set([
  'Bank Transfer',
  'Instapay',
  'Cash',
  'Cheque',
  'Card'
]);

export function normalizePropertyReceipt(
  raw: Partial<PropertyReceipt> | null | undefined,
  fallbackIndex = 0
): PropertyReceipt {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const now = new Date().toISOString();

  const rawCurrency = safeTrim(src.currency, 'EGP').toUpperCase();
  const currency: PropertyReceipt['currency'] = VALID_RECEIPT_CURRENCIES.has(
    rawCurrency as PropertyReceipt['currency']
  )
    ? (rawCurrency as PropertyReceipt['currency'])
    : 'EGP';

  const rawStatus = safeTrim(src.status, 'Paid');
  const matchedStatus = Array.from(VALID_RECEIPT_STATUSES).find(
    s => s.toLowerCase() === rawStatus.toLowerCase()
  );
  const status: PropertyReceipt['status'] = matchedStatus || 'Paid';

  const rawCategory = safeTrim(src.category, 'Monthly Rent');
  const category: PropertyReceipt['category'] = VALID_RECEIPT_CATEGORIES.has(
    rawCategory as PropertyReceipt['category']
  )
    ? (rawCategory as PropertyReceipt['category'])
    : 'Monthly Rent';

  const rawMethod = safeTrim(src.paymentMethod, 'Bank Transfer');
  const paymentMethod: PropertyReceipt['paymentMethod'] = VALID_PAYMENT_METHODS.has(
    rawMethod as PropertyReceipt['paymentMethod']
  )
    ? (rawMethod as PropertyReceipt['paymentMethod'])
    : 'Bank Transfer';

  const baseRent = safeNumber(src.baseRent ?? src.amount, 0);
  const utilitiesAmount = safeNumber(src.utilitiesAmount, 0);
  const securityDepositAmount = safeNumber(src.securityDepositAmount, 0);
  const vatRate = safeNumber(src.vatRate, 0);
  const computedVat = Math.round((baseRent + utilitiesAmount) * (vatRate / 100) * 100) / 100;
  const vatAmount = src.vatAmount !== undefined && src.vatAmount !== null ? safeNumber(src.vatAmount, computedVat) : computedVat;
  const computedTotal = Math.round((baseRent + utilitiesAmount + securityDepositAmount + vatAmount) * 100) / 100;
  const totalAmount =
    src.totalAmount !== undefined && src.totalAmount !== null
      ? safeNumber(src.totalAmount, computedTotal)
      : safeNumber(src.amount, computedTotal);

  const customFieldValues: Record<string, string> = {};
  if (src.customFieldValues && typeof src.customFieldValues === 'object' && !Array.isArray(src.customFieldValues)) {
    Object.entries(src.customFieldValues as Record<string, unknown>).forEach(([k, v]) => {
      const cleanKey = safeTrim(k);
      if (!cleanKey) return;
      customFieldValues[cleanKey] = safeText(v, '');
    });
  }

  const dispatchHistory: ReceiptDispatchRecord[] = Array.isArray(src.dispatchHistory)
    ? src.dispatchHistory
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => ({
          id: safeTrim(item.id, `dsp_${idx}`) || `dsp_${idx}`,
          channel: (['Print', 'PDF', 'WhatsApp', 'Email'].includes(safeText(item.channel))
            ? safeText(item.channel)
            : 'Print') as ReceiptDispatchRecord['channel'],
          recipient: safeText(item.recipient, ''),
          dispatchedAt: safeText(item.dispatchedAt, now),
          dispatchedBy: safeText(item.dispatchedBy, 'Workspace User'),
          deliveryStatus: safeText(item.deliveryStatus, 'recorded')
        }))
    : [];

  const tenantIds = Array.isArray(src.tenantIds)
    ? Array.from(new Set(src.tenantIds.map(id => safeTrim(id)).filter(Boolean)))
    : undefined;

  const coTenants: ReceiptCoTenantRef[] | undefined = Array.isArray(src.coTenants)
    ? src.coTenants
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map(item => ({
          ...(safeTrim(item.id) ? { id: safeTrim(item.id) } : {}),
          fullName: safeText(item.fullName ?? item.nameAR, '').trim(),
          ...(safeTrim(item.nationalId) ? { nationalId: safeTrim(item.nationalId) } : {}),
          ...(safeTrim(item.phone) ? { phone: safeTrim(item.phone) } : {}),
          ...(safeTrim(item.email) ? { email: safeTrim(item.email) } : {})
        }))
        .filter(item => Boolean(item.fullName || item.nationalId || item.phone))
    : undefined;

  const safePlainObject = (val: unknown): Record<string, unknown> | undefined => {
    if (!val || typeof val !== 'object' || Array.isArray(val)) return undefined;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = v;
    }
    return out;
  };
  const rawLocalized =
    src.localizedPayloads && typeof src.localizedPayloads === 'object' && !Array.isArray(src.localizedPayloads)
      ? (src.localizedPayloads as Record<string, unknown>)
      : null;
  const payloadEN = safePlainObject(src.payloadEN ?? rawLocalized?.en);
  const payloadAR = safePlainObject(src.payloadAR ?? rawLocalized?.ar);
  const rawRole = safeTrim(src.rentalRole, '').toLowerCase();
  const rentalRole: PropertyReceipt['rentalRole'] =
    rawRole === 'landlord' || rawRole === 'tenant' ? rawRole : undefined;
  const accountName = safeTrim(src.accountName, '');
  const accountNameAR = safeTrim(src.accountNameAR, '');
  const accountId = safeTrim(src.accountId, '');
  const paymentMethodId = safeTrim(src.paymentMethodId, '') || accountId;
  const rawTenantScope = safeTrim(src.tenantScope ?? src.incomingScope, '').toLowerCase();
  const tenantScope: PropertyReceipt['tenantScope'] =
    rawTenantScope === 'same_workspace' || rawTenantScope === 'another_workspace' || rawTenantScope === 'external'
      ? (rawTenantScope as PropertyReceipt['tenantScope'])
      : (safeTrim(src.sourceWorkspaceId) ? 'another_workspace' : 'external');
  const sourceWorkspaceId = safeTrim(src.sourceWorkspaceId, '');
  const sourceWorkspaceName = safeTrim(src.sourceWorkspaceName, '');
  const externalTenantRef = safeTrim(src.externalTenantRef, '');
  const receiptIdVal = safeTrim(src.id, `rcp_safe_${fallbackIndex}`) || `rcp_safe_${fallbackIndex}`;
  const sourceReceiptId = safeTrim(src.sourceReceiptId, '') || receiptIdVal;
  const linkedTransactionId = safeTrim(src.linkedTransactionId, '');
  const contractId = safeTrim(src.contractId, '');
  const rawTaxPaidBy = safeTrim(src.taxPaidBy, '').toLowerCase();
  const taxPaidBy = rawTaxPaidBy === 'tenant' || rawTaxPaidBy === 'landlord' ? rawTaxPaidBy : (rawTaxPaidBy || undefined);
  const taxTransactionId = safeTrim(src.taxTransactionId, '');
  const rentalGroupId = safeTrim(src.rentalGroupId, '');
  const tenantNameEN = safeTrim(src.tenantNameEN, '');
  const tenantNameAR = safeTrim(src.tenantNameAR, '');
  const bilingual = typeof src.bilingual === 'boolean' ? src.bilingual : undefined;
  const languages = Array.isArray(src.languages)
    ? src.languages.map(l => safeTrim(l)).filter(Boolean)
    : undefined;

  return {
    id: receiptIdVal,
    receiptNumber: safeTrim(src.receiptNumber, `RCP-${fallbackIndex + 1}`) || `RCP-${fallbackIndex + 1}`,
    propertyId: safeText(src.propertyId, ''),
    propertyNameEN: safeText(src.propertyNameEN ?? src.propertyName, 'Property Unit'),
    propertyNameAR: safeText(src.propertyNameAR, ''),
    unitCode: safeText(src.unitCode, '—'),
    tenantName: safeText(src.tenantName, '—') || '—',
    ...(tenantNameEN ? { tenantNameEN } : {}),
    ...(tenantNameAR ? { tenantNameAR } : {}),
    tenantPhone: safeText(src.tenantPhone, ''),
    tenantEmail: safeText(src.tenantEmail, ''),
    ...(tenantIds && tenantIds.length > 0 ? { tenantIds } : {}),
    ...(coTenants && coTenants.length > 0 ? { coTenants } : {}),
    paymentDate: safeText(src.paymentDate, now.slice(0, 10)),
    billingPeriod: safeText(src.billingPeriod, '—') || '—',
    ...(extractCoverageYM(src.coverageStart) ? { coverageStart: extractCoverageYM(src.coverageStart) } : {}),
    ...(extractCoverageYM(src.coverageEnd) ? { coverageEnd: extractCoverageYM(src.coverageEnd) } : {}),
    ...(safeTrim(src.coverageMode).toLowerCase() === 'advance' || safeTrim(src.coverageMode).toLowerCase() === 'arrears'
      ? { coverageMode: safeTrim(src.coverageMode).toLowerCase() as 'advance' | 'arrears' }
      : {}),
    ...(safeTrim(src.rentalTerm) ? { rentalTerm: safeTrim(src.rentalTerm) } : {}),
    category,
    paymentMethod,
    ...(paymentMethodId ? { paymentMethodId } : {}),
    ...(accountId ? { accountId } : {}),
    ...(accountName ? { accountName } : {}),
    ...(accountNameAR ? { accountNameAR } : {}),
    tenantScope,
    ...(sourceWorkspaceId ? { sourceWorkspaceId } : {}),
    ...(sourceWorkspaceName ? { sourceWorkspaceName } : {}),
    ...(externalTenantRef ? { externalTenantRef } : {}),
    sourceReceiptId,
    ...(linkedTransactionId ? { linkedTransactionId } : {}),
    ...(contractId ? { contractId } : {}),
    ...(taxPaidBy ? { taxPaidBy } : {}),
    ...(taxTransactionId ? { taxTransactionId } : {}),
    ...(rentalGroupId ? { rentalGroupId } : {}),
    ...(bilingual !== undefined ? { bilingual } : {}),
    ...(languages && languages.length > 0 ? { languages } : {}),
    baseRent,
    utilitiesAmount,
    securityDepositAmount,
    vatRate,
    vatAmount,
    totalAmount,
    currency,
    status,
    notesEN: safeText(src.notesEN, ''),
    notesAR: safeText(src.notesAR, ''),
    ...(rentalRole ? { rentalRole } : {}),
    ...(payloadEN && payloadAR ? { localizedPayloads: { en: payloadEN, ar: payloadAR } } : {}),
    ...(payloadEN ? { payloadEN } : {}),
    ...(payloadAR ? { payloadAR } : {}),
    customFieldValues,
    dispatchHistory,
    createdAt: safeText(src.createdAt, now),
    createdBy: safeText(src.createdBy, 'Workspace User') || 'Workspace User',
    ...(typeof src.syncPending === 'boolean' ? { syncPending: src.syncPending } : {}),
    updatedAt: safeText(src.updatedAt, now)
  };
}

export function normalizePropertyUnit(
  raw: Partial<PropertyUnit> | null | undefined,
  fallbackIndex = 0
): PropertyUnit {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawCurrency = safeTrim(src.currency, 'EGP').toUpperCase();
  const currency: PropertyUnit['currency'] = VALID_RECEIPT_CURRENCIES.has(
    rawCurrency as PropertyUnit['currency']
  )
    ? (rawCurrency as PropertyUnit['currency'])
    : 'EGP';
  const rawType = safeTrim(src.unitType, 'Residential');
  const unitType: PropertyUnit['unitType'] = (['Residential', 'Commercial', 'Villa', 'Office'].includes(rawType)
    ? rawType
    : 'Residential') as PropertyUnit['unitType'];
  const rawStatus = safeTrim(src.status, 'Occupied');
  const status: PropertyUnit['status'] = (['Occupied', 'Vacant', 'Maintenance'].includes(rawStatus)
    ? rawStatus
    : 'Occupied') as PropertyUnit['status'];

  const tenantIds = Array.isArray(src.tenantIds)
    ? Array.from(new Set(src.tenantIds.map(id => safeTrim(id)).filter(Boolean)))
    : safeTrim(src.tenantId)
    ? [safeTrim(src.tenantId)]
    : [];

  return {
    id: safeTrim(src.id, `prop_safe_${fallbackIndex}`) || `prop_safe_${fallbackIndex}`,
    code: safeText(src.code, `U-${fallbackIndex + 1}`),
    nameEN: safeText(src.nameEN ?? src.name, 'Property Unit'),
    nameAR: safeText(src.nameAR, ''),
    addressEN: safeText(src.addressEN ?? src.address, ''),
    addressAR: safeText(src.addressAR, ''),
    unitNumber: safeText(src.unitNumber, ''),
    floorNumber: safeText(src.floorNumber, ''),
    usagePurposeAR: safeText(src.usagePurposeAR, ''),
    unitType,
    monthlyRent: safeNumber(src.monthlyRent, 0),
    defaultSecurityDeposit: safeNumber(src.defaultSecurityDeposit ?? src.defaultDeposit ?? src.monthlyRent, 0),
    currency,
    status,
    tenantId: safeText(src.tenantId, '') || tenantIds[0] || '',
    ...(tenantIds.length > 0 ? { tenantIds } : {}),
    tenantName: safeText(src.tenantName, ''),
    tenantPhone: safeText(src.tenantPhone, ''),
    tenantEmail: safeText(src.tenantEmail, ''),
    tenantNationalId: safeText(src.tenantNationalId, ''),
    tenantIdIssuePlace: safeText(src.tenantIdIssuePlace, ''),
    tenantNationalityAR: safeText(src.tenantNationalityAR, ''),
    tenantReligionAR: safeText(src.tenantReligionAR, ''),
    tenantAddressAR: safeText(src.tenantAddressAR, ''),
    inventoryItems: Array.isArray(src.inventoryItems)
      ? src.inventoryItems.map(item => safeText(item)).filter(Boolean)
      : []
  };
}

function normalizeContractTenantSnap(raw: Partial<ContractTenantSnapshot> | Record<string, unknown> | null | undefined): ContractTenantSnapshot {
  const s = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    ...(safeTrim(s.id) ? { id: safeTrim(s.id) } : {}),
    nameAR: safeText(s.nameAR ?? s.fullName, ''),
    nationalityAR: safeText(s.nationalityAR, 'مصري الجنسية'),
    religionAR: safeText(s.religionAR, ''),
    addressAR: safeText(s.addressAR, ''),
    nationalId: safeText(s.nationalId, ''),
    idIssuePlace: safeText(s.idIssuePlace, ''),
    phone: safeText(s.phone, ''),
    email: safeText(s.email, '')
  };
}

export function normalizeLeaseContractRecord(raw: Partial<LeaseContractRecord> | Record<string, unknown>): LeaseContractRecord {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const rawIds = Array.isArray(src.tenantIds)
    ? src.tenantIds.map((id: unknown) => safeTrim(id)).filter(Boolean)
    : [];
  const legacyId = safeTrim(src.tenantId);
  const tenantIds = Array.from(new Set(rawIds.length > 0 ? rawIds : legacyId ? [legacyId] : []));
  const primaryTenantId = tenantIds[0] || legacyId || '';

  const primarySnap = normalizeContractTenantSnap(src.tenantSnapshot);
  const rawSnapshots = Array.isArray(src.tenantSnapshots)
    ? src.tenantSnapshots
        .filter(Boolean)
        .map((snap: any, idx: number) => {
          const norm = normalizeContractTenantSnap(snap);
          if (!norm.id && tenantIds[idx]) norm.id = tenantIds[idx];
          return norm;
        })
        .filter((snap: ContractTenantSnapshot) => Boolean(snap.nameAR || snap.nationalId || snap.phone || snap.id))
    : [];
  const tenantSnapshots = rawSnapshots.length > 0
    ? rawSnapshots
    : primarySnap.nameAR || primarySnap.nationalId || primarySnap.phone
    ? [{ ...primarySnap, ...(primaryTenantId ? { id: primarySnap.id || primaryTenantId } : {}) }]
    : [];

  return {
    ...(src as LeaseContractRecord),
    tenantId: primaryTenantId,
    tenantIds,
    tenantSnapshot: tenantSnapshots[0] || primarySnap,
    tenantSnapshots
  };
}

export function normalizePropertyWorkspace(raw: Partial<PropertyWorkspace> | null | undefined): PropertyWorkspace {
  const now = new Date().toISOString();
  const src = raw && typeof raw === 'object' ? raw : {};

  const landlord: LandlordProfile = {
    nameEN: safeText(src.landlord?.nameEN, 'Property Owner'),
    nameAR: safeText(src.landlord?.nameAR, 'المالك / المؤجر'),
    nationalId: safeText(src.landlord?.nationalId, ''),
    nationalityAR: safeText(src.landlord?.nationalityAR, ''),
    religionAR: safeText(src.landlord?.religionAR, ''),
    addressAR: safeText(src.landlord?.addressAR, ''),
    instapayPhone: safeText(src.landlord?.instapayPhone, ''),
    taxRegNo: safeText(src.landlord?.taxRegNo, ''),
    contactPhone: safeText(src.landlord?.contactPhone, ''),
    contactEmail: safeText(src.landlord?.contactEmail, ''),
    status: safeTrim(src.landlord?.nationalId) ? 'active' : 'pending'
  };

  const properties = Array.isArray(src.properties)
    ? src.properties.filter(Boolean).map((p, idx) => normalizePropertyUnit(p, idx))
    : [];

  const receipts = Array.isArray(src.receipts)
    ? src.receipts.filter(Boolean).map((r, idx) => normalizePropertyReceipt(r, idx))
    : [];

  const template = normalizeReceiptTemplate(src.template, landlord);

  const tenants = Array.isArray(src.tenants)
    ? src.tenants.filter(Boolean).map((t, idx) => {
        const cleanName = safeTrim((t as any).fullName);
        const cleanNid = safeTrim((t as any).nationalId);
        const rawStatus = safeTrim((t as any).status).toLowerCase();
        const status: 'active' | 'pending' =
          cleanName && cleanNid && rawStatus !== 'pending' && rawStatus !== 'draft' ? 'active' : 'pending';
        return {
          ...t,
          id: safeTrim((t as any).id, `ten_safe_${idx}`) || `ten_safe_${idx}`,
          fullName: safeText((t as any).fullName, ''),
          nationalId: safeText((t as any).nationalId, ''),
          idIssuePlace: safeText((t as any).idIssuePlace, ''),
          nationalityAR: safeText((t as any).nationalityAR, 'مصري الجنسية'),
          religionAR: safeText((t as any).religionAR, ''),
          addressAR: safeText((t as any).addressAR, ''),
          phone: safeText((t as any).phone, ''),
          email: safeText((t as any).email, ''),
          status,
          updatedAt: safeText((t as any).updatedAt, now)
        };
      })
    : [];

  return {
    vaultId: safeText(src.vaultId, 'org_default'),
    landlord,
    tenants,
    properties,
    receipts,
    template,
    contractTemplate: src.contractTemplate || createDefaultContractTemplate(),
    contracts: Array.isArray(src.contracts) ? src.contracts.filter(Boolean).map(normalizeLeaseContractRecord) : [],
    updatedAt: safeText(src.updatedAt, now)
  };
}
