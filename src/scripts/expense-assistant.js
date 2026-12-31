/**
 * Forecaster Pro — Offline-First Expense Assistant Bot
 * -------------------------------------------------------------------------
 * 100% FREE by default: runs deterministically in-browser over local state
 * (`window.transactions`, `window.accounts`, `window.accountTransfers`,
 *  `window.installmentPlans`, `window.budgetLimits`).
 * Optional Mode (OFF by default): Enhanced AI Phrasing via user-supplied
 * Google AI Studio Free Tier key, transmitting ONLY anonymized aggregates.
 */
(function () {
  'use strict';

  var GEMINI_ENABLED_KEY = 'forecaster_assistant_gemini_enabled';
  var GEMINI_API_KEY_STORAGE = 'forecaster_assistant_gemini_key';
  var GEMINI_MODEL = 'gemini-2.5-flash';

  var SAVINGS_KEYWORDS_RE = /(saving|emergency|invest|pension|retire|ادخار|مدخر|طوارئ|استثمار|معاش)/i;
  var CHARITY_EXCL_RE = /(charity|zakat|sadaqah|tithe|offering|زكاة|صدقة|عشور|تبرع)/i;

  var MONTH_NAMES_EN = [
    ['january', 'jan'],
    ['february', 'feb'],
    ['march', 'mar'],
    ['april', 'apr'],
    ['may'],
    ['june', 'jun'],
    ['july', 'jul'],
    ['august', 'aug'],
    ['september', 'sept', 'sep'],
    ['october', 'oct'],
    ['november', 'nov'],
    ['december', 'dec']
  ];

  var MONTH_NAMES_AR = [
    ['يناير', 'كانون الثاني'],
    ['فبراير', 'شباط'],
    ['مارس', 'آذار'],
    ['أبريل', 'ابريل', 'نيسان'],
    ['مايو', 'أيار'],
    ['يونيو', 'يونيه', 'حزيران'],
    ['يوليو', 'يوليه', 'تموز'],
    ['أغسطس', 'اغسطس', 'آب'],
    ['سبتمبر', 'أيلول', 'ايلول'],
    ['أكتوبر', 'اكتوبر', 'تشرين الأول'],
    ['نوفمبر', 'تشرين الثاني'],
    ['ديسمبر', 'كانون الأول']
  ];

  var EN_MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var AR_MONTH_LABELS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

  var QUICK_CHIPS = [
    { id: 'today', queryEn: 'Today', queryAr: 'اليوم', labelEn: 'Today', labelAr: 'اليوم' },
    { id: 'month', queryEn: 'This Month', queryAr: 'هذا الشهر', labelEn: 'This Month', labelAr: 'هذا الشهر' },
    { id: 'quarter', queryEn: 'This Quarter', queryAr: 'هذا الربع', labelEn: 'This Quarter', labelAr: 'هذا الربع' },
    { id: 'half', queryEn: 'This Half (H1/H2)', queryAr: 'هذا النصف', labelEn: 'This Half (H1/H2)', labelAr: 'هذا النصف' },
    { id: 'year', queryEn: 'This Year', queryAr: 'هذا العام', labelEn: 'This Year', labelAr: 'هذا العام' },
    { id: 'installments', queryEn: 'Pending Installments', queryAr: 'الأقساط المعلقة', labelEn: 'Pending Installments', labelAr: 'الأقساط المعلقة' },
    { id: 'categories', queryEn: 'Top Categories', queryAr: 'أعلى الفئات', labelEn: 'Top Categories', labelAr: 'أعلى الفئات' }
  ];

  /* -----------------------------------------------------------------------
   * Local Calendar Date Utilities (NEVER uses .toISOString().slice(0, 10))
   * ----------------------------------------------------------------------- */
  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function toLocalDateKey(input) {
    var d = input instanceof Date ? input : (input ? new Date(input) : new Date());
    if (isNaN(d.getTime())) d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function parseLocalDateKey(key) {
    var m = String(key || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) {
      var now = new Date();
      return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
    }
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
  }

  function normalizeDateKey(val) {
    if (!val) return '';
    if (val instanceof Date) return toLocalDateKey(val);
    var s = String(val).trim();
    if (!s) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    if (/^\d{4}-\d{2}-\d{2}[T\s]/.test(s)) {
      var parsed = new Date(s);
      if (!isNaN(parsed.getTime())) return toLocalDateKey(parsed);
      return s.slice(0, 10);
    }
    var slashDmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (slashDmy) {
      return slashDmy[3] + '-' + pad2(Number(slashDmy[2])) + '-' + pad2(Number(slashDmy[1]));
    }
    return '';
  }

  function addLocalDays(key, days) {
    var d = parseLocalDateKey(key);
    d.setDate(d.getDate() + Number(days || 0));
    return toLocalDateKey(d);
  }

  function endOfMonthKey(year, month1) {
    var d = new Date(year, month1, 0, 12, 0, 0, 0);
    return toLocalDateKey(d);
  }

  function makeDateKey(year, month1, day) {
    return year + '-' + pad2(month1) + '-' + pad2(day);
  }

  function diffLocalDaysInclusive(startKey, endKey) {
    var a = parseLocalDateKey(startKey);
    var b = parseLocalDateKey(endKey);
    var utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
    var utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
    return Math.max(0, Math.round((utcB - utcA) / 86400000) + 1);
  }

  function normalizeArabicDigits(str) {
    return String(str || '').replace(/[\u0660-\u0669]/g, function (c) {
      return String(c.charCodeAt(0) - 0x0660);
    }).replace(/[\u06F0-\u06F9]/g, function (c) {
      return String(c.charCodeAt(0) - 0x06F0);
    });
  }

  function round2(n) {
    var v = Number(n);
    if (!isFinite(v)) return 0;
    return (v < 0 ? -1 : 1) * Math.round((Math.abs(v) + 1e-9) * 100) / 100;
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function getLang() {
    try {
      if (typeof window !== 'undefined' && window.ForecasterI18n && typeof window.ForecasterI18n.getLang === 'function') {
        return window.ForecasterI18n.getLang() === 'ar' ? 'ar' : 'en';
      }
      if (typeof window !== 'undefined' && typeof window.getAppLanguageSafe === 'function') {
        return window.getAppLanguageSafe() === 'ar' ? 'ar' : 'en';
      }
    } catch (_) {}
    return 'en';
  }

  function isPrivacyMasked() {
    try {
      return Boolean(typeof window !== 'undefined' && window.ForecasterPrivacy && typeof window.ForecasterPrivacy.isMasked === 'function' && window.ForecasterPrivacy.isMasked());
    } catch (_) {
      return false;
    }
  }

  function formatMoney(amount, currency) {
    var curr = currency || 'EGP';
    var num = Number(amount || 0);
    var absFormatted = Math.abs(num).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
    return (num < 0 ? '-' : '') + curr + ' ' + absFormatted;
  }

  function formatSignedMoney(amount, currency) {
    var curr = currency || 'EGP';
    var num = Number(amount || 0);
    var sign = num > 0 ? '+' : (num < 0 ? '-' : '');
    var absFormatted = Math.abs(num).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
    return sign + curr + ' ' + absFormatted;
  }

  function formatPct(pct) {
    if (pct === null || pct === undefined || !isFinite(pct)) return '—';
    return Number(pct).toFixed(1) + '%';
  }

  function formatSignedPct(pct) {
    if (pct === null || pct === undefined || !isFinite(pct)) return '—';
    var sign = pct > 0 ? '+' : '';
    return sign + Number(pct).toFixed(1) + '%';
  }

  function getCategoryDisplay(cat, lang) {
    if (!cat) return lang === 'ar' ? 'أخرى' : 'Others';
    try {
      if (typeof window !== 'undefined' && typeof window.getCategoryDisplayLabel === 'function') {
        return window.getCategoryDisplayLabel(cat, null, lang);
      }
    } catch (_) {}
    var arFallbacks = {
      'Food & Dining': 'الطعام والمطاعم',
      'Transport & Fuel': 'المواصلات والوقود',
      'Transportation': 'المواصلات والمركبات',
      'Vehicle Maintenance': 'صيانة المركبات',
      'Utilities & Bills': 'المرافق والفواتير',
      'Utilities': 'المرافق والفواتير',
      'Groceries': 'البقالة والسوبرماركت',
      'Household Supplies': 'مستلزمات منزلية',
      'Household': 'منزلية',
      'Personal Care': 'العناية الشخصية',
      'Housing & Rent': 'السكن والإيجار',
      'Rent': 'الإيجار',
      'Rental Income': 'دخل الإيجار',
      'Healthcare & Pharmacy': 'الصحة والصيدلية',
      'Medical': 'صحة وعلاج',
      'Pet Supplies': 'مستلزمات الحيوانات',
      'Tobacco': 'تبغ',
      'Education': 'التعليم',
      'Electronics': 'الإلكترونيات',
      'Entertainment': 'الترفيه',
      'Subscriptions': 'الاشتراكات',
      'Fast Food / Work Meals': 'وجبات سريعة / العمل',
      'Shopping & Clothing': 'التسوق والملابس',
      'Gifts & Occasions': 'هدايا ومناسبات',
      'Gifts': 'هدايا',
      'Fees & Taxes': 'رسوم وضرائب',
      'Delivery & Shipping Fees': 'رسوم التوصيل والشحن',
      'Rental / Property Taxes': 'ضرائب الإيجار / العقار',
      'Property / Rental Taxes': 'ضرائب العقار / الإيجار',
      'Bank & Transfer Fees': 'رسوم البنوك والتحويل',
      'Transfers Out / Settlements': 'تحويلات صادرة / تسويات',
      'Savings / Investments': 'مدخرات واستثمارات',
      'God Savings': 'صدقات وادخار خيري',
      'Spare Parts': 'قطع غيار',
      'Salary': 'الراتب',
      'Freelance': 'عمل حر',
      'Investments': 'استثمارات',
      'Others': 'أخرى'
    };
    if (lang === 'ar' && arFallbacks[cat]) return arFallbacks[cat];
    return cat;
  }

  /* -----------------------------------------------------------------------
   * Natural-Language Intent & 5-Horizon Period Resolver (Local Timezone)
   * ----------------------------------------------------------------------- */
  function buildDailyPeriod(targetKey, todayKey) {
    var d = parseLocalDateKey(targetKey);
    var prevKey = addLocalDays(targetKey, -1);
    var isToday = targetKey === todayKey;
    var yesterdayKey = addLocalDays(todayKey, -1);
    var isYesterday = targetKey === yesterdayKey;

    var labelEn = isToday ? 'Today (' + targetKey + ')' : (isYesterday ? 'Yesterday (' + targetKey + ')' : targetKey);
    var labelAr = isToday ? 'اليوم (' + targetKey + ')' : (isYesterday ? 'أمس (' + targetKey + ')' : targetKey);

    return {
      horizon: 'daily',
      startDate: targetKey,
      endDate: targetKey,
      prevStartDate: prevKey,
      prevEndDate: prevKey,
      labelEn: labelEn,
      labelAr: labelAr,
      prevLabelEn: 'Previous Day (' + prevKey + ')',
      prevLabelAr: 'اليوم السابق (' + prevKey + ')',
      isPartial: false,
      elapsedDays: 1,
      totalDays: 1,
      monthLabelEn: EN_MONTH_LABELS[d.getMonth()] + ' ' + d.getFullYear(),
      monthLabelAr: AR_MONTH_LABELS[d.getMonth()] + ' ' + d.getFullYear()
    };
  }

  function buildMonthlyPeriod(year, month1, todayKey) {
    var startDate = makeDateKey(year, month1, 1);
    var fullEndDate = endOfMonthKey(year, month1);
    var isCurrentMonth = (todayKey.slice(0, 7) === startDate.slice(0, 7));
    var isFutureMonth = startDate > todayKey;
    var effectiveEnd = isCurrentMonth ? todayKey : fullEndDate;
    var totalDays = diffLocalDaysInclusive(startDate, fullEndDate);
    var elapsedDays = isFutureMonth ? 0 : diffLocalDaysInclusive(startDate, effectiveEnd);
    var isPartial = isCurrentMonth && elapsedDays < totalDays;

    var prevYear = month1 === 1 ? year - 1 : year;
    var prevMonth = month1 === 1 ? 12 : month1 - 1;
    var prevStartDate = makeDateKey(prevYear, prevMonth, 1);
    var prevEndDate = endOfMonthKey(prevYear, prevMonth);

    var mNameEn = EN_MONTH_LABELS[month1 - 1] + ' ' + year;
    var mNameAr = AR_MONTH_LABELS[month1 - 1] + ' ' + year;
    var prevNameEn = EN_MONTH_LABELS[prevMonth - 1] + ' ' + prevYear;
    var prevNameAr = AR_MONTH_LABELS[prevMonth - 1] + ' ' + prevYear;

    return {
      horizon: 'monthly',
      startDate: startDate,
      endDate: isCurrentMonth ? todayKey : fullEndDate,
      fullEndDate: fullEndDate,
      prevStartDate: prevStartDate,
      prevEndDate: prevEndDate,
      labelEn: isPartial ? mNameEn + ' (MTD)' : mNameEn,
      labelAr: isPartial ? mNameAr + ' (حتى اليوم)' : mNameAr,
      prevLabelEn: prevNameEn,
      prevLabelAr: prevNameAr,
      isPartial: isPartial,
      elapsedDays: elapsedDays,
      totalDays: totalDays
    };
  }

  function buildQuarterlyPeriod(year, quarter, todayKey) {
    var startMonth = (quarter - 1) * 3 + 1;
    var endMonth = startMonth + 2;
    var startDate = makeDateKey(year, startMonth, 1);
    var fullEndDate = endOfMonthKey(year, endMonth);
    var todayD = parseLocalDateKey(todayKey);
    var todayQ = Math.floor(todayD.getMonth() / 3) + 1;
    var isCurrentQuarter = (todayD.getFullYear() === year && todayQ === quarter);
    var isFutureQuarter = startDate > todayKey;
    var effectiveEnd = isCurrentQuarter ? todayKey : fullEndDate;
    var totalDays = diffLocalDaysInclusive(startDate, fullEndDate);
    var elapsedDays = isFutureQuarter ? 0 : diffLocalDaysInclusive(startDate, effectiveEnd);
    var isPartial = isCurrentQuarter && elapsedDays < totalDays;

    var prevQuarter = quarter === 1 ? 4 : quarter - 1;
    var prevYear = quarter === 1 ? year - 1 : year;
    var prevStartMonth = (prevQuarter - 1) * 3 + 1;
    var prevStartDate = makeDateKey(prevYear, prevStartMonth, 1);
    var prevEndDate = endOfMonthKey(prevYear, prevStartMonth + 2);

    var labelEn = 'Q' + quarter + ' ' + year + (isPartial ? ' (QTD)' : '');
    var labelAr = 'الربع ' + quarter + ' ' + year + (isPartial ? ' (حتى اليوم)' : '');

    return {
      horizon: 'quarterly',
      startDate: startDate,
      endDate: isCurrentQuarter ? todayKey : fullEndDate,
      fullEndDate: fullEndDate,
      prevStartDate: prevStartDate,
      prevEndDate: prevEndDate,
      labelEn: labelEn,
      labelAr: labelAr,
      prevLabelEn: 'Q' + prevQuarter + ' ' + prevYear,
      prevLabelAr: 'الربع ' + prevQuarter + ' ' + prevYear,
      isPartial: isPartial,
      elapsedDays: elapsedDays,
      totalDays: totalDays
    };
  }

  function buildSemiAnnualPeriod(year, half, todayKey) {
    var startMonth = half === 1 ? 1 : 7;
    var endMonth = half === 1 ? 6 : 12;
    var startDate = makeDateKey(year, startMonth, 1);
    var fullEndDate = endOfMonthKey(year, endMonth);
    var todayD = parseLocalDateKey(todayKey);
    var todayH = todayD.getMonth() < 6 ? 1 : 2;
    var isCurrentHalf = (todayD.getFullYear() === year && todayH === half);
    var isFutureHalf = startDate > todayKey;
    var effectiveEnd = isCurrentHalf ? todayKey : fullEndDate;
    var totalDays = diffLocalDaysInclusive(startDate, fullEndDate);
    var elapsedDays = isFutureHalf ? 0 : diffLocalDaysInclusive(startDate, effectiveEnd);
    var isPartial = isCurrentHalf && elapsedDays < totalDays;

    var prevHalf = half === 1 ? 2 : 1;
    var prevYear = half === 1 ? year - 1 : year;
    var prevStartDate = makeDateKey(prevYear, prevHalf === 1 ? 1 : 7, 1);
    var prevEndDate = endOfMonthKey(prevYear, prevHalf === 1 ? 6 : 12);

    var labelEn = 'H' + half + ' ' + year + (isPartial ? ' (Half-to-Date)' : '');
    var labelAr = (half === 1 ? 'النصف الأول' : 'النصف الثاني') + ' ' + year + (isPartial ? ' (حتى اليوم)' : '');

    return {
      horizon: 'semiannual',
      startDate: startDate,
      endDate: isCurrentHalf ? todayKey : fullEndDate,
      fullEndDate: fullEndDate,
      prevStartDate: prevStartDate,
      prevEndDate: prevEndDate,
      labelEn: labelEn,
      labelAr: labelAr,
      prevLabelEn: 'H' + prevHalf + ' ' + prevYear,
      prevLabelAr: (prevHalf === 1 ? 'النصف الأول' : 'النصف الثاني') + ' ' + prevYear,
      isPartial: isPartial,
      elapsedDays: elapsedDays,
      totalDays: totalDays
    };
  }

  function buildAnnualPeriod(year, todayKey) {
    var startDate = makeDateKey(year, 1, 1);
    var fullEndDate = makeDateKey(year, 12, 31);
    var todayD = parseLocalDateKey(todayKey);
    var isCurrentYear = (todayD.getFullYear() === year);
    var isFutureYear = startDate > todayKey;
    var effectiveEnd = isCurrentYear ? todayKey : fullEndDate;
    var totalDays = diffLocalDaysInclusive(startDate, fullEndDate);
    var elapsedDays = isFutureYear ? 0 : diffLocalDaysInclusive(startDate, effectiveEnd);
    var isPartial = isCurrentYear && elapsedDays < totalDays;

    var prevYear = year - 1;
    return {
      horizon: 'annual',
      startDate: startDate,
      endDate: isCurrentYear ? todayKey : fullEndDate,
      fullEndDate: fullEndDate,
      prevStartDate: makeDateKey(prevYear, 1, 1),
      prevEndDate: makeDateKey(prevYear, 12, 31),
      labelEn: String(year) + (isPartial ? ' (YTD)' : ''),
      labelAr: String(year) + (isPartial ? ' (منذ بداية العام)' : ''),
      prevLabelEn: String(prevYear),
      prevLabelAr: String(prevYear),
      isPartial: isPartial,
      elapsedDays: elapsedDays,
      totalDays: totalDays
    };
  }

  function resolvePeriod(rawQuery, refDateOverride) {
    var todayKey = normalizeDateKey(refDateOverride) || toLocalDateKey(new Date());
    var todayD = parseLocalDateKey(todayKey);
    var todayYear = todayD.getFullYear();
    var todayMonth = todayD.getMonth() + 1;
    var todayQuarter = Math.floor(todayD.getMonth() / 3) + 1;
    var todayHalf = todayD.getMonth() < 6 ? 1 : 2;

    var q = normalizeArabicDigits(rawQuery).trim();
    var qLower = q.toLowerCase();

    var focusInstallments = /(installment|pending|due|overdue|credit card|cycle|قسط|أقساط|اقساط|معلق|متأخر|مستحق|كريدت|بطاقة ائتمان)/i.test(q);
    var focusTopCategories = /(top categor|biggest|highest|breakdown|أعلى الفئات|اعلى الفئات|أكثر الفئات|اكتر الفئات|تفاصيل الفئات|أكثر المصاريف)/i.test(q);
    var focusTransfers = /(transfer|instapay|fee|commission|تحويل|رسوم|إنستاباي|انستاباي)/i.test(q);
    var focusSavings = /(saving|invest|reserve|ادخار|مدخرات|استثمار|طوارئ)/i.test(q);

    var period = null;

    // 1. Specific ISO date (YYYY-MM-DD) or DD/MM/YYYY
    var isoDateMatch = q.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    var dmyMatch = q.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/);
    var dmShortMatch = !dmyMatch && !isoDateMatch ? q.match(/\b(\d{1,2})[\/\-](\d{1,2})\b/) : null;
    if (isoDateMatch) {
      period = buildDailyPeriod(isoDateMatch[1] + '-' + isoDateMatch[2] + '-' + isoDateMatch[3], todayKey);
    } else if (dmyMatch) {
      var dmyKey = dmyMatch[3] + '-' + pad2(Math.min(12, Math.max(1, Number(dmyMatch[2])))) + '-' + pad2(Math.min(31, Math.max(1, Number(dmyMatch[1]))));
      period = buildDailyPeriod(dmyKey, todayKey);
    } else if (dmShortMatch) {
      var dmKey = todayYear + '-' + pad2(Math.min(12, Math.max(1, Number(dmShortMatch[2])))) + '-' + pad2(Math.min(31, Math.max(1, Number(dmShortMatch[1]))));
      period = buildDailyPeriod(dmKey, todayKey);
    }

    // 2. Explicit YYYY-MM
    if (!period) {
      var ymMatch = q.match(/\b(\d{4})-(\d{2})\b/);
      if (ymMatch) {
        var ymM = Math.min(12, Math.max(1, Number(ymMatch[2])));
        period = buildMonthlyPeriod(Number(ymMatch[1]), ymM, todayKey);
      }
    }

    // 3. Daily keywords
    if (!period && /(yesterday|أمس|امس|امبارح|إمبارح|البارحة)/i.test(qLower)) {
      period = buildDailyPeriod(addLocalDays(todayKey, -1), todayKey);
    } else if (!period && /(today|todays|today's|daily|النهاردة|النهارده|اليوم|مصروفات اليوم|يوميا|يومي)/i.test(qLower)) {
      period = buildDailyPeriod(todayKey, todayKey);
    }

    // 4. Semi-Annual (H1 / H2 / Half)
    if (!period) {
      var hMatch = qLower.match(/\bh([12])\b(?:\s*(\d{4}))?/) || qLower.match(/(\d{4})\s*h([12])\b/);
      var yearMatch = q.match(/\b(20\d{2})\b/);
      var explicitYear = yearMatch ? Number(yearMatch[1]) : null;
      if (hMatch) {
        var hNum = Number(hMatch[1] === '1' || hMatch[1] === '2' ? hMatch[1] : hMatch[2]);
        var hYr = Number(hMatch[2] && hMatch[2].length === 4 ? hMatch[2] : (hMatch[1] && hMatch[1].length === 4 ? hMatch[1] : (explicitYear || todayYear)));
        period = buildSemiAnnualPeriod(hYr, hNum, todayKey);
      } else if (/(النصف الأول|النصف الاول|first half|1st half)/i.test(qLower)) {
        period = buildSemiAnnualPeriod(explicitYear || todayYear, 1, todayKey);
      } else if (/(النصف الثاني|النصف التاني|second half|2nd half)/i.test(qLower)) {
        period = buildSemiAnnualPeriod(explicitYear || todayYear, 2, todayKey);
      } else if (/(last half|previous half|النصف الماضي|النصف اللي فات|النصف السابق)/i.test(qLower)) {
        var prevH = todayHalf === 1 ? 2 : 1;
        var prevHY = todayHalf === 1 ? todayYear - 1 : todayYear;
        period = buildSemiAnnualPeriod(prevHY, prevH, todayKey);
      } else if (/(this half|half|semi[-\s]?annual|هذا النصف|النصف الحالي|النصف ده|نصف سنو|نصف عام)/i.test(qLower)) {
        period = buildSemiAnnualPeriod(explicitYear || todayYear, todayHalf, todayKey);
      }
    }

    // 5. Quarterly (Q1-Q4 / Quarter)
    if (!period) {
      var qMatch = qLower.match(/\bq([1-4])\b(?:\s*(\d{4}))?/) || qLower.match(/(\d{4})\s*q([1-4])\b/);
      var qYearMatch = q.match(/\b(20\d{2})\b/);
      var qExplicitYear = qYearMatch ? Number(qYearMatch[1]) : null;
      if (qMatch) {
        var qNum = Number(qMatch[1].length === 1 ? qMatch[1] : qMatch[2]);
        var qYr = Number(qMatch[2] && qMatch[2].length === 4 ? qMatch[2] : (qMatch[1].length === 4 ? qMatch[1] : (qExplicitYear || todayYear)));
        period = buildQuarterlyPeriod(qYr, qNum, todayKey);
      } else if (/(الربع الأول|الربع الاول|الربع 1|first quarter|1st quarter)/i.test(qLower)) {
        period = buildQuarterlyPeriod(qExplicitYear || todayYear, 1, todayKey);
      } else if (/(الربع الثاني|الربع التاني|الربع 2|second quarter|2nd quarter)/i.test(qLower)) {
        period = buildQuarterlyPeriod(qExplicitYear || todayYear, 2, todayKey);
      } else if (/(الربع الثالث|الربع التالت|الربع 3|third quarter|3rd quarter)/i.test(qLower)) {
        period = buildQuarterlyPeriod(qExplicitYear || todayYear, 3, todayKey);
      } else if (/(الربع الرابع|الربع 4|fourth quarter|4th quarter)/i.test(qLower)) {
        period = buildQuarterlyPeriod(qExplicitYear || todayYear, 4, todayKey);
      } else if (/(last quarter|previous quarter|الربع الماضي|الربع اللي فات|الربع السابق)/i.test(qLower)) {
        var prevQ = todayQuarter === 1 ? 4 : todayQuarter - 1;
        var prevQY = todayQuarter === 1 ? todayYear - 1 : todayYear;
        period = buildQuarterlyPeriod(prevQY, prevQ, todayKey);
      } else if (/(this quarter|qtd|quarter|هذا الربع|الربع الحالي|الربع ده|ربع سنو)/i.test(qLower)) {
        period = buildQuarterlyPeriod(qExplicitYear || todayYear, todayQuarter, todayKey);
      }
    }

    // 6. Monthly (Named months EN/AR, last month, this month)
    if (!period) {
      var mYearMatch = q.match(/\b(20\d{2})\b/);
      var mExplicitYear = mYearMatch ? Number(mYearMatch[1]) : todayYear;
      var matchedMonthIdx = -1;
      for (var mi = 0; mi < MONTH_NAMES_EN.length; mi++) {
        for (var ai = 0; ai < MONTH_NAMES_EN[mi].length; ai++) {
          var tok = MONTH_NAMES_EN[mi][ai];
          if (new RegExp('\\b' + tok + '\\b', 'i').test(qLower)) {
            matchedMonthIdx = mi + 1;
            break;
          }
        }
        if (matchedMonthIdx !== -1) break;
      }
      if (matchedMonthIdx === -1) {
        for (var mai = 0; mai < MONTH_NAMES_AR.length; mai++) {
          for (var aai = 0; aai < MONTH_NAMES_AR[mai].length; aai++) {
            if (qLower.indexOf(MONTH_NAMES_AR[mai][aai]) !== -1) {
              matchedMonthIdx = mai + 1;
              break;
            }
          }
          if (matchedMonthIdx !== -1) break;
        }
      }
      if (matchedMonthIdx !== -1) {
        period = buildMonthlyPeriod(mExplicitYear, matchedMonthIdx, todayKey);
      } else if (/(last month|previous month|الشهر الماضي|الشهر اللي فات|الشهر السابق)/i.test(qLower)) {
        var lmM = todayMonth === 1 ? 12 : todayMonth - 1;
        var lmY = todayMonth === 1 ? todayYear - 1 : todayYear;
        period = buildMonthlyPeriod(lmY, lmM, todayKey);
      } else if (/(this month|mtd|current month|هذا الشهر|الشهر الحالي|الشهر ده|شهري)/i.test(qLower)) {
        period = buildMonthlyPeriod(todayYear, todayMonth, todayKey);
      }
    }

    // 7. Annual (last year, this year, YTD, standalone 4-digit year)
    if (!period) {
      var yrMatch = q.match(/\b(20\d{2})\b/);
      if (/(last year|previous year|السنة الماضية|السنة اللي فاتت|السنه اللي فاتت|العام الماضي|السنة السابقة)/i.test(qLower)) {
        period = buildAnnualPeriod(todayYear - 1, todayKey);
      } else if (/(this year|ytd|annual|current year|هذا العام|هذه السنة|السنة الحالية|السنة دي|السنه دي|سنوي|السنوية)/i.test(qLower)) {
        period = buildAnnualPeriod(todayYear, todayKey);
      } else if (yrMatch) {
        period = buildAnnualPeriod(Number(yrMatch[1]), todayKey);
      }
    }

    // Default fallback horizon: current month (MTD)
    if (!period) {
      period = buildMonthlyPeriod(todayYear, todayMonth, todayKey);
    }

    period.focusInstallments = focusInstallments;
    period.focusTopCategories = focusTopCategories;
    period.focusTransfers = focusTransfers;
    period.focusSavings = focusSavings;
    period.todayKey = todayKey;
    return period;
  }

  /* -----------------------------------------------------------------------
   * Core Accounting Engine (Strict Separation & Zero Double-Counting)
   * ----------------------------------------------------------------------- */
  function isPendingTxn(t) {
    if (!t || typeof t !== 'object') return false;
    var s = String(t.status || '').toLowerCase();
    return s === 'pending' || s === 'pending_confirmation';
  }

  function isSettledTxn(t) {
    if (!t || typeof t !== 'object') return false;
    var s = String(t.status || 'confirmed').toLowerCase();
    return s !== 'pending' && s !== 'pending_confirmation';
  }

  function isSavingsCategory(category, subcategory) {
    var c = String(category || '').trim();
    var sub = String(subcategory || '').trim();
    if (/^savings\s*\/\s*investments$/i.test(c)) return true;
    if (/^god savings$/i.test(c)) return false;
    var combined = c + ' ' + sub;
    if (CHARITY_EXCL_RE.test(combined)) return false;
    return SAVINGS_KEYWORDS_RE.test(combined);
  }

  function isTransferFeeTxn(t) {
    if (!t || typeof t !== 'object') return false;
    if (t.isInstaPayFee) return true;
    var c = String(t.category || '').trim().toLowerCase();
    return c === 'bank & transfer fees';
  }

  function isCrossWorkspaceTransferInTxn(t) {
    if (!t || typeof t !== 'object') return false;
    if (t.isCrossWorkspaceTransferIn === true) return true;
    var rawScope = String(t.incomingScope || '').trim().toLowerCase();
    if (rawScope === 'another_workspace' && String(t.type || '').toLowerCase() === 'income') return true;
    var cat = String(t.category || '').trim();
    return /^internal\s*\/\s*workspace\s*transfer$/i.test(cat);
  }

  function isInternalTransferTxn(t) {
    if (!t || typeof t !== 'object') return false;
    if (t.isTransfer === true) return true;
    if (t.type === 'transfer') return true;
    if (t.isHandoffClearing) return true;
    if (String(t.incomingScope || '').trim().toLowerCase() === 'same_workspace') return true;
    if (t.transferGroupId && !t.isInstaPayFee && !t.isOrderFee && !t.isExternalHandoff && String(t.type || '').toLowerCase() !== 'income') {
      return true;
    }
    return false;
  }

  function getConfirmedOutflowAmount(t) {
    var amt = Math.max(0, parseFloat(t.amount) || 0);
    if (t && t.installmentMeta && t.installmentMeta.isPlanAnchor) {
      var dp = parseFloat(t.installmentMeta.downPayment) || 0;
      return Math.max(0, Math.min(amt, dp));
    }
    return amt;
  }

  function buildPairedFeeLookup(txns) {
    var byId = Object.create(null);
    var feeGroups = Object.create(null);
    for (var i = 0; i < txns.length; i++) {
      var t = txns[i];
      if (!t) continue;
      if (t.id) byId[t.id] = t;
      if (t.transferGroupId && t.isInstaPayFee && isSettledTxn(t)) {
        feeGroups[t.transferGroupId] = true;
      }
    }
    return {
      hasPairedFee: function (tr) {
        if (!tr) return false;
        if (tr.linkedFeeTxnId && byId[tr.linkedFeeTxnId]) return true;
        if (tr.transferGroupId && feeGroups[tr.transferGroupId]) return true;
        return false;
      }
    };
  }

  function computeRangeAccounting(startDate, endDate, txns, transfers, pairedFeeLookup) {
    var consumptionByCat = Object.create(null);
    var consumptionTotal = 0;
    var transferFeesTotal = 0;
    var internalTransfersTotal = 0;
    var savingsTotal = 0;
    var confirmedIncome = 0;
    var crossWorkspaceTransfersInTotal = 0;
    var paidInstallmentsTotal = 0;
    var pendingEntries = [];
    var pendingTotal = 0;
    var txCount = 0;

    for (var i = 0; i < txns.length; i++) {
      var t = txns[i];
      if (!t || typeof t !== 'object') continue;
      var effDate = normalizeDateKey(isPendingTxn(t) ? (t.dueDate || t.date) : t.date);
      if (!effDate || effDate < startDate || effDate > endDate) continue;

      if (isInternalTransferTxn(t)) continue;

      if (isPendingTxn(t)) {
        var pendAmt = Math.max(0, parseFloat(t.amount) || 0);
        if (pendAmt > 0) {
          pendingTotal += pendAmt;
          pendingEntries.push({
            id: t.id || ('pend_' + i),
            date: effDate,
            amount: round2(pendAmt),
            category: t.category || 'Others',
            isInstallment: Boolean(t.installmentPlanId || t.purchaseMode === 'installment'),
            installmentPlanId: t.installmentPlanId || null
          });
        }
        continue;
      }

      txCount++;
      var type = String(t.type || 'expense').toLowerCase();
      if (type === 'income') {
        var incAmt = Math.max(0, parseFloat(t.amount) || 0);
        if (isCrossWorkspaceTransferInTxn(t)) {
          crossWorkspaceTransfersInTotal += incAmt;
        } else {
          confirmedIncome += incAmt;
        }
        continue;
      }

      if (type !== 'expense') continue;

      var amt = getConfirmedOutflowAmount(t);
      if (amt <= 0) continue;

      if (t.installmentPlanId || t.purchaseMode === 'installment') {
        paidInstallmentsTotal += amt;
      }

      if (isTransferFeeTxn(t)) {
        transferFeesTotal += amt;
        continue;
      }

      if (isSavingsCategory(t.category, t.subcategory)) {
        savingsTotal += amt;
        continue;
      }

      var catKey = String(t.category || 'Others').trim() || 'Others';
      consumptionByCat[catKey] = (consumptionByCat[catKey] || 0) + amt;
      consumptionTotal += amt;
    }

    for (var j = 0; j < transfers.length; j++) {
      var tr = transfers[j];
      if (!tr || typeof tr !== 'object') continue;
      var trDate = normalizeDateKey(tr.date);
      if (!trDate || trDate < startDate || trDate > endDate) continue;
      var trAmt = Math.max(0, parseFloat(tr.amount) || 0);
      if (!tr.isExternalHandoff) {
        internalTransfersTotal += trAmt;
      }
      var trFee = Math.max(0, parseFloat(tr.fee) || 0);
      if (trFee > 0 && !pairedFeeLookup.hasPairedFee(tr)) {
        transferFeesTotal += trFee;
      }
    }

    return {
      txCount: txCount,
      consumptionByCat: consumptionByCat,
      consumptionTotal: round2(consumptionTotal),
      transferFeesTotal: round2(transferFeesTotal),
      internalTransfersTotal: round2(internalTransfersTotal),
      savingsTotal: round2(savingsTotal),
      confirmedIncome: round2(confirmedIncome),
      crossWorkspaceTransfersInTotal: round2(crossWorkspaceTransfersInTotal),
      paidInstallmentsTotal: round2(paidInstallmentsTotal),
      pendingTotal: round2(pendingTotal),
      pendingEntries: pendingEntries
    };
  }

  function computeInstallmentsSummary(plans, txns, startDate, endDate, todayKey) {
    var activePlans = [];
    var remainingPrincipal = 0;
    var dueInPeriod = 0;
    var dueItems = [];
    var overdueCount = 0;
    var overdueTotal = 0;

    // Track pending installment transactions inside [startDate, endDate] by planId
    var pendingPlanTxnKeys = Object.create(null);
    for (var ti = 0; ti < txns.length; ti++) {
      var t = txns[ti];
      if (!t || !isPendingTxn(t)) continue;
      if (!(t.installmentPlanId || t.purchaseMode === 'installment')) continue;
      var effDate = normalizeDateKey(t.dueDate || t.date);
      if (!effDate) continue;
      var amt = Math.max(0, parseFloat(t.amount) || 0);
      if (effDate >= startDate && effDate <= endDate && amt > 0) {
        dueInPeriod += amt;
        dueItems.push({
          planId: t.installmentPlanId || null,
          category: t.category || 'Others',
          dueDate: effDate,
          amount: round2(amt),
          overdue: effDate < todayKey
        });
        if (t.installmentPlanId) {
          pendingPlanTxnKeys[t.installmentPlanId] = (pendingPlanTxnKeys[t.installmentPlanId] || 0) + 1;
        }
      }
      if (effDate < todayKey && amt > 0) {
        overdueCount++;
        overdueTotal += amt;
      }
    }

    for (var pi = 0; pi < plans.length; pi++) {
      var p = plans[pi];
      if (!p || typeof p !== 'object') continue;
      // Derive remaining carefully without mutating plan
      var linkedTxns = txns.filter(function (t) {
        return t && !t.isInstaPayFee && !t.isOrderFee &&
          (t.installmentPlanId === p.id || (Array.isArray(p.linkedTransactionIds) && p.linkedTransactionIds.indexOf(t.id) !== -1 && !t.installmentPlanId));
      });
      var settledSum = 0;
      for (var li = 0; li < linkedTxns.length; li++) {
        if (isSettledTxn(linkedTxns[li])) {
          settledSum += getConfirmedOutflowAmount(linkedTxns[li]);
        }
      }
      var planTotal = Math.max(0, parseFloat(p.totalAmount) || 0);
      var derivedRemaining = planTotal > 0
        ? Math.max(0, round2(planTotal - settledSum))
        : Math.max(0, round2(parseFloat(p.remainingAmount) || 0));

      var isCompleted = p.status === 'completed' || (planTotal > 0 && derivedRemaining <= 0.005);
      if (isCompleted || derivedRemaining <= 0.005) continue;

      remainingPrincipal += derivedRemaining;
      var nextDue = normalizeDateKey(p.nextDueDate || p.firstDueDate);
      activePlans.push({
        id: p.id,
        category: p.category || p.providerCategoryId || 'Others',
        remainingAmount: derivedRemaining,
        monthlyAmount: round2(parseFloat(p.monthlyAmount) || derivedRemaining),
        nextDueDate: nextDue
      });

      // Avoid double-counting if pending txns in [startDate, endDate] already cover this plan
      if (!pendingPlanTxnKeys[p.id] && nextDue && nextDue >= startDate && nextDue <= endDate) {
        var nextAmt = Math.min(derivedRemaining, Math.max(0, parseFloat(p.monthlyAmount) || derivedRemaining));
        if (nextAmt > 0) {
          dueInPeriod += nextAmt;
          dueItems.push({
            planId: p.id,
            category: p.category || p.providerCategoryId || 'Others',
            dueDate: nextDue,
            amount: round2(nextAmt),
            overdue: nextDue < todayKey
          });
          if (nextDue < todayKey) {
            overdueCount++;
            overdueTotal += nextAmt;
          }
        }
      }
    }

    return {
      activePlanCount: activePlans.length,
      remainingPrincipal: round2(remainingPrincipal),
      dueInPeriod: round2(dueInPeriod),
      dueItems: dueItems,
      overdueCount: overdueCount,
      overdueTotal: round2(overdueTotal)
    };
  }

  function evaluateCreditCardPending(txns, accounts, todayKey) {
    var accMap = Object.create(null);
    for (var i = 0; i < accounts.length; i++) {
      if (accounts[i] && accounts[i].id) accMap[accounts[i].id] = accounts[i];
    }
    var approachingCount = 0;
    var approachingTotal = 0;
    var overdueCount = 0;
    var overdueTotal = 0;
    var ccThreshDefault = 55;
    var ccWarnDays = 7;

    for (var j = 0; j < txns.length; j++) {
      var t = txns[j];
      if (!t || (!isPendingTxn(t) && t.isStatementSettled !== false)) continue;
      if (t.installmentPlanId || t.purchaseMode === 'installment') continue;
      var chargeModeLower = String(t.chargeMode || t.cardMode || '').toLowerCase();
      if (chargeModeLower === 'debit' || chargeModeLower === 'cash' || chargeModeLower === 'direct_debit') continue;
      var acc = accMap[t.paymentMethodId || t.accountId];
      var accModeLower = acc ? String(acc.mode || '').toLowerCase() : '';
      var isLinkedDebit = acc && (String(acc.cardRole || acc.card_role || '').toLowerCase() === 'debit' || accModeLower === 'debit') && Boolean(acc.parentAccountId || acc.parent_account_id);
      if (isLinkedDebit) continue;
      var isCc = chargeModeLower === 'credit' || t.isDirectCreditCharge === true || Boolean(t.thresholdDays) || (acc && accModeLower !== 'debit' && accModeLower !== 'prepaid' && (String(acc.type || '').toLowerCase() === 'credit' || /credit/i.test(String(acc.label || ''))));
      if (!isCc) continue;

      var thresh = Number(t.thresholdDays) || (acc && Number(acc.gracePeriodDays)) || ccThreshDefault;
      var txDate = normalizeDateKey(t.date) || todayKey;
      var dueDate = normalizeDateKey(t.dueDate) || (typeof window !== 'undefined' && typeof window.computeCreditCardDueDate === 'function' ? window.computeCreditCardDueDate(txDate, acc).dueDate : addLocalDays(txDate, thresh));
      var todayD = parseLocalDateKey(todayKey);
      var dueD = parseLocalDateKey(dueDate);
      var utcToday = Date.UTC(todayD.getFullYear(), todayD.getMonth(), todayD.getDate());
      var utcDue = Date.UTC(dueD.getFullYear(), dueD.getMonth(), dueD.getDate());
      var remainingDays = Math.round((utcDue - utcToday) / 86400000);
      var origAmt = Math.max(0, parseFloat(t.originalAmount != null ? t.originalAmount : t.amount) || 0);
      var settledAmt = Math.max(0, parseFloat(t.settledAmount != null ? t.settledAmount : t.amountPaid) || 0);
      var amt = Math.max(0, round2(origAmt - settledAmt));
      if (amt <= 0.005) continue;
      if (remainingDays < 0) {
        overdueCount++;
        overdueTotal += amt;
      } else if (remainingDays <= ccWarnDays) {
        approachingCount++;
        approachingTotal += amt;
      }
    }

    return {
      approachingCount: approachingCount,
      approachingTotal: round2(approachingTotal),
      overdueCount: overdueCount,
      overdueTotal: round2(overdueTotal)
    };
  }

  function findNearestRecordedPeriod(startDate, endDate, txns, transfers, horizon) {
    var bestKey = '';
    var bestDist = Infinity;
    var targetMid = startDate;
    var targetMs = parseLocalDateKey(targetMid).getTime();

    var considerDate = function (raw) {
      var dk = normalizeDateKey(raw);
      if (!dk) return;
      if (dk >= startDate && dk <= endDate) return;
      var dist = Math.abs(parseLocalDateKey(dk).getTime() - targetMs);
      if (dist < bestDist) {
        bestDist = dist;
        bestKey = dk;
      }
    };

    for (var i = 0; i < txns.length; i++) {
      var t = txns[i];
      if (!t || isInternalTransferTxn(t)) continue;
      considerDate(isPendingTxn(t) ? (t.dueDate || t.date) : t.date);
    }
    for (var j = 0; j < transfers.length; j++) {
      if (transfers[j]) considerDate(transfers[j].date);
    }

    if (!bestKey) return null;

    var d = parseLocalDateKey(bestKey);
    var yr = d.getFullYear();
    var m1 = d.getMonth() + 1;
    var queryStr = '';
    var labelEn = '';
    var labelAr = '';

    if (horizon === 'daily') {
      queryStr = bestKey;
      labelEn = bestKey;
      labelAr = bestKey;
    } else if (horizon === 'quarterly') {
      var q = Math.floor(d.getMonth() / 3) + 1;
      queryStr = 'Q' + q + ' ' + yr;
      labelEn = 'Q' + q + ' ' + yr;
      labelAr = 'الربع ' + q + ' ' + yr;
    } else if (horizon === 'semiannual') {
      var h = d.getMonth() < 6 ? 1 : 2;
      queryStr = 'H' + h + ' ' + yr;
      labelEn = 'H' + h + ' ' + yr;
      labelAr = (h === 1 ? 'النصف الأول' : 'النصف الثاني') + ' ' + yr;
    } else if (horizon === 'annual') {
      queryStr = String(yr);
      labelEn = String(yr);
      labelAr = String(yr);
    } else {
      queryStr = yr + '-' + pad2(m1);
      labelEn = EN_MONTH_LABELS[m1 - 1] + ' ' + yr;
      labelAr = AR_MONTH_LABELS[m1 - 1] + ' ' + yr;
    }

    return {
      dateKey: bestKey,
      query: queryStr,
      labelEn: labelEn,
      labelAr: labelAr
    };
  }

  function buildAlerts(params) {
    var lang = params.lang;
    var categories = params.categories;
    var inst = params.installments;
    var cc = params.ccPending;
    var cur = params.current;
    var currency = params.currency;
    var alerts = [];

    // 1. Category Spike Alert (data-backed)
    var spikeCat = null;
    for (var i = 0; i < categories.length; i++) {
      var c = categories[i];
      if (c.priorAmount > 0 && c.pctDelta !== null && c.pctDelta >= 20 && c.delta >= 50) {
        if (!spikeCat || c.delta > spikeCat.delta) {
          spikeCat = c;
        }
      }
    }
    if (spikeCat) {
      alerts.push({
        type: 'spike',
        severity: 'warn',
        category: spikeCat.category,
        amount: spikeCat.amount,
        deltaPct: round2(spikeCat.pctDelta),
        textEn: getCategoryDisplay(spikeCat.category, 'en') + ' rose ' + formatSignedPct(spikeCat.pctDelta) + ' vs prior period (' + formatMoney(spikeCat.amount, currency) + ').',
        textAr: 'ارتفع ' + getCategoryDisplay(spikeCat.category, 'ar') + ' بنسبة ' + formatSignedPct(spikeCat.pctDelta) + ' مقارنة بالفترة السابقة (' + formatMoney(spikeCat.amount, currency) + ').'
      });
    } else if (categories.length > 0 && cur.consumptionTotal > 0 && categories[0].sharePct >= 45) {
      var lead = categories[0];
      alerts.push({
        type: 'concentration',
        severity: 'info',
        category: lead.category,
        amount: lead.amount,
        deltaPct: lead.pctDelta,
        textEn: getCategoryDisplay(lead.category, 'en') + ' accounts for ' + formatPct(lead.sharePct) + ' of consumption spend (' + formatMoney(lead.amount, currency) + ').',
        textAr: 'تستحوذ فئة ' + getCategoryDisplay(lead.category, 'ar') + ' على ' + formatPct(lead.sharePct) + ' من الاستهلاك (' + formatMoney(lead.amount, currency) + ').'
      });
    }

    // 2. Pending / Overdue Installment or CC Cycle Alert
    if (inst.overdueCount > 0) {
      alerts.push({
        type: 'overdue_installment',
        severity: 'danger',
        category: 'Installments',
        amount: inst.overdueTotal,
        deltaPct: null,
        textEn: inst.overdueCount + ' overdue installment(s) totaling ' + formatMoney(inst.overdueTotal, currency) + ' need confirmation.',
        textAr: 'يوجد ' + inst.overdueCount + ' قسط متأخر بإجمالي ' + formatMoney(inst.overdueTotal, currency) + ' بانتظار التأكيد.'
      });
    } else if (cc.overdueCount > 0 || cc.approachingCount > 0) {
      var ccTotal = cc.overdueCount > 0 ? cc.overdueTotal : cc.approachingTotal;
      var ccCnt = cc.overdueCount > 0 ? cc.overdueCount : cc.approachingCount;
      alerts.push({
        type: 'credit_card',
        severity: cc.overdueCount > 0 ? 'danger' : 'warn',
        category: 'Credit Card Cycle',
        amount: ccTotal,
        deltaPct: null,
        textEn: ccCnt + ' pending credit card item(s) (' + formatMoney(ccTotal, currency) + ') ' + (cc.overdueCount > 0 ? 'past' : 'approaching') + ' settlement cycle.',
        textAr: ccCnt + ' عملية بطاقة ائتمان معلقة (' + formatMoney(ccTotal, currency) + ') ' + (cc.overdueCount > 0 ? 'تجاوزت' : 'تقترب من') + ' موعد الدورة.'
      });
    } else if (inst.dueInPeriod > 0) {
      alerts.push({
        type: 'installment_due',
        severity: 'info',
        category: 'Installments',
        amount: inst.dueInPeriod,
        deltaPct: null,
        textEn: 'Installments due in period: ' + formatMoney(inst.dueInPeriod, currency) + ' (Remaining principal: ' + formatMoney(inst.remainingPrincipal, currency) + ').',
        textAr: 'أقساط مستحقة في الفترة: ' + formatMoney(inst.dueInPeriod, currency) + ' (المتبقي الإجمالي: ' + formatMoney(inst.remainingPrincipal, currency) + ').'
      });
    } else if (cur.pendingTotal > 0) {
      alerts.push({
        type: 'pending_entries',
        severity: 'info',
        category: 'Pending',
        amount: cur.pendingTotal,
        deltaPct: null,
        textEn: cur.pendingEntries.length + ' pending entry/entries in period totaling ' + formatMoney(cur.pendingTotal, currency) + ' (not yet posted).',
        textAr: cur.pendingEntries.length + ' معاملة معلقة في الفترة بإجمالي ' + formatMoney(cur.pendingTotal, currency) + ' (غير مؤكدة بعد).'
      });
    }

    return alerts.slice(0, 2);
  }

  function analyzeQuery(rawQuery, stateOverride) {
    var st = stateOverride || (typeof window !== 'undefined' ? window : {});
    var lang = st.lang === 'ar' || st.lang === 'en' ? st.lang : getLang();
    var currency = st.currency || 'EGP';
    var txns = Array.isArray(st.transactions) ? st.transactions : [];
    var accounts = Array.isArray(st.accounts) ? st.accounts : [];
    var transfers = Array.isArray(st.accountTransfers) ? st.accountTransfers : [];
    var plans = Array.isArray(st.installmentPlans) ? st.installmentPlans : [];

    var period = typeof rawQuery === 'object' && rawQuery && rawQuery.startDate
      ? rawQuery
      : resolvePeriod(rawQuery || '', st.refDate);

    var pairedFeeLookup = buildPairedFeeLookup(txns);
    var current = computeRangeAccounting(period.startDate, period.endDate, txns, transfers, pairedFeeLookup);
    var prior = computeRangeAccounting(period.prevStartDate, period.prevEndDate, txns, transfers, pairedFeeLookup);
    var installments = computeInstallmentsSummary(plans, txns, period.startDate, period.endDate, period.todayKey);
    var ccPending = evaluateCreditCardPending(txns, accounts, period.todayKey);

    var allCatsMap = Object.create(null);
    Object.keys(current.consumptionByCat).forEach(function (k) { allCatsMap[k] = true; });
    if (current.consumptionTotal === 0) {
      Object.keys(prior.consumptionByCat).forEach(function (k) { allCatsMap[k] = true; });
    }

    var categories = Object.keys(current.consumptionByCat).map(function (cat) {
      var amt = round2(current.consumptionByCat[cat] || 0);
      var prevAmt = round2(prior.consumptionByCat[cat] || 0);
      var sharePct = current.consumptionTotal > 0 ? round2((amt / current.consumptionTotal) * 100) : 0;
      var delta = round2(amt - prevAmt);
      var pctDelta = prevAmt > 0 ? round2((delta / prevAmt) * 100) : null;
      return {
        category: cat,
        labelEn: getCategoryDisplay(cat, 'en'),
        labelAr: getCategoryDisplay(cat, 'ar'),
        amount: amt,
        sharePct: sharePct,
        priorAmount: prevAmt,
        delta: delta,
        pctDelta: pctDelta
      };
    }).sort(function (a, b) {
      return b.amount - a.amount;
    });

    var totalDelta = round2(current.consumptionTotal - prior.consumptionTotal);
    var totalDeltaPct = prior.consumptionTotal > 0 ? round2((totalDelta / prior.consumptionTotal) * 100) : null;

    var runRateEstimate = null;
    if (period.isPartial && period.elapsedDays >= 1 && period.totalDays > period.elapsedDays && current.consumptionTotal > 0) {
      runRateEstimate = round2((current.consumptionTotal / period.elapsedDays) * period.totalDays);
    }

    var totalOutflows = round2(current.consumptionTotal + current.transferFeesTotal + current.savingsTotal);
    var hasIncome = current.confirmedIncome > 0;
    var netSurplus = hasIncome ? round2(current.confirmedIncome - totalOutflows) : null;

    var isEmpty = (
      current.consumptionTotal === 0 &&
      current.savingsTotal === 0 &&
      current.transferFeesTotal === 0 &&
      current.confirmedIncome === 0 &&
      current.pendingTotal === 0 &&
      !(period.focusInstallments && (installments.remainingPrincipal > 0 || installments.dueInPeriod > 0))
    );

    var nearestPeriod = isEmpty
      ? findNearestRecordedPeriod(period.startDate, period.endDate, txns, transfers, period.horizon)
      : null;

    var topCat = categories.length > 0 ? categories[0] : null;
    var alerts = buildAlerts({
      lang: lang,
      categories: categories,
      installments: installments,
      ccPending: ccPending,
      current: current,
      currency: currency
    });

    var headlineEn = '';
    var headlineAr = '';
    if (period.focusInstallments) {
      headlineEn = 'Installments remaining: ' + formatMoney(installments.remainingPrincipal, currency) +
        ' across ' + installments.activePlanCount + ' active plan(s) • Due in ' + period.labelEn + ': ' + formatMoney(installments.dueInPeriod, currency) + '.';
      headlineAr = 'إجمالي الأقساط المتبقية: ' + formatMoney(installments.remainingPrincipal, currency) +
        ' عبر ' + installments.activePlanCount + ' خطة نشطة • المستحق في ' + period.labelAr + ': ' + formatMoney(installments.dueInPeriod, currency) + '.';
    } else if (isEmpty) {
      headlineEn = 'No expense or income records found for ' + period.labelEn + '.';
      headlineAr = 'لا توجد مصروفات أو معاملات مسجلة لفترة ' + period.labelAr + '.';
      if (nearestPeriod) {
        headlineEn += ' Nearest period with records: ' + nearestPeriod.labelEn + '.';
        headlineAr += ' أقرب فترة بها بيانات: ' + nearestPeriod.labelAr + '.';
      }
    } else {
      var surplusPartEn = hasIncome ? (' • Net surplus: ' + formatSignedMoney(netSurplus, currency)) : '';
      var surplusPartAr = hasIncome ? (' • صافي الفائض: ' + formatSignedMoney(netSurplus, currency)) : '';
      var topPartEn = topCat ? (' • Top: ' + topCat.labelEn + ' (' + formatPct(topCat.sharePct) + ')') : '';
      var topPartAr = topCat ? (' • الأعلى: ' + topCat.labelAr + ' (' + formatPct(topCat.sharePct) + ')') : '';
      headlineEn = period.labelEn + ' confirmed spend: ' + formatMoney(current.consumptionTotal, currency) + surplusPartEn + topPartEn + '.';
      headlineAr = 'الإنفاق المؤكد (' + period.labelAr + '): ' + formatMoney(current.consumptionTotal, currency) + surplusPartAr + topPartAr + '.';
    }

    return {
      query: typeof rawQuery === 'string' ? rawQuery : period.labelEn,
      lang: lang,
      currency: currency,
      period: period,
      isEmpty: isEmpty,
      nearestPeriod: nearestPeriod,
      confirmedConsumption: current.consumptionTotal,
      priorConsumption: prior.consumptionTotal,
      totalDelta: totalDelta,
      totalDeltaPct: totalDeltaPct,
      runRateEstimate: runRateEstimate,
      confirmedIncome: current.confirmedIncome,
      crossWorkspaceTransfersInTotal: current.crossWorkspaceTransfersInTotal,
      netSurplus: netSurplus,
      savingsTotal: current.savingsTotal,
      transferFeesTotal: current.transferFeesTotal,
      internalTransfersTotal: current.internalTransfersTotal,
      paidInstallmentsTotal: current.paidInstallmentsTotal,
      pendingTotal: current.pendingTotal,
      pendingCount: current.pendingEntries.length,
      installments: installments,
      ccPending: ccPending,
      categories: categories,
      alerts: alerts,
      headlineEn: headlineEn,
      headlineAr: headlineAr,
      headline: lang === 'ar' ? headlineAr : headlineEn,
      usedGemini: false
    };
  }

  /* -----------------------------------------------------------------------
   * Optional Enhanced AI Phrasing (Gemini API Free Tier — OFF by default)
   * ----------------------------------------------------------------------- */
  function safeStorageGet(k) {
    try { return typeof localStorage !== 'undefined' ? localStorage.getItem(k) : null; } catch (_) { return null; }
  }
  function safeStorageSet(k, v) {
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(k, v); } catch (_) {}
  }
  function safeStorageRemove(k) {
    try { if (typeof localStorage !== 'undefined') localStorage.removeItem(k); } catch (_) {}
  }

  function getGeminiSettings() {
    return {
      enabled: safeStorageGet(GEMINI_ENABLED_KEY) === 'true',
      apiKey: (safeStorageGet(GEMINI_API_KEY_STORAGE) || '').trim()
    };
  }

  function setGeminiSettings(opts) {
    if (opts && typeof opts.enabled === 'boolean') {
      safeStorageSet(GEMINI_ENABLED_KEY, opts.enabled ? 'true' : 'false');
    }
    if (opts && typeof opts.apiKey === 'string') {
      var trimmed = opts.apiKey.trim();
      if (trimmed) safeStorageSet(GEMINI_API_KEY_STORAGE, trimmed);
      else safeStorageRemove(GEMINI_API_KEY_STORAGE);
    }
    return getGeminiSettings();
  }

  function buildAnonymizedPayload(analysis, lang) {
    var topCats = (analysis.categories || []).slice(0, 6).map(function (c) {
      return {
        category: lang === 'ar' ? c.labelAr : c.labelEn,
        amount: c.amount,
        sharePct: c.sharePct,
        priorAmount: c.priorAmount,
        deltaPct: c.pctDelta
      };
    });
    var safeAlerts = (analysis.alerts || []).slice(0, 2).map(function (a) {
      return {
        type: a.type,
        amount: a.amount,
        deltaPct: a.deltaPct
      };
    });
    return {
      language: lang === 'ar' ? 'ar' : 'en',
      currency: analysis.currency || 'EGP',
      period: {
        horizon: analysis.period.horizon,
        startDate: analysis.period.startDate,
        endDate: analysis.period.endDate,
        isPartial: analysis.period.isPartial,
        elapsedDays: analysis.period.elapsedDays,
        totalDays: analysis.period.totalDays
      },
      totals: {
        confirmedConsumption: analysis.confirmedConsumption,
        priorConsumption: analysis.priorConsumption,
        estimatedRunRateTotal: analysis.runRateEstimate,
        confirmedIncome: analysis.confirmedIncome,
        netSurplus: analysis.netSurplus,
        savingsTotal: analysis.savingsTotal,
        transferFeesTotal: analysis.transferFeesTotal,
        internalTransfersExcluded: analysis.internalTransfersTotal,
        pendingTotal: analysis.pendingTotal,
        installmentsRemainingPrincipal: analysis.installments.remainingPrincipal,
        installmentsDueInPeriod: analysis.installments.dueInPeriod
      },
      topCategories: topCats,
      alerts: safeAlerts
    };
  }

  async function enhanceHeadlineWithGemini(analysis, fetchImpl) {
    var settings = getGeminiSettings();
    var localHeadline = analysis.lang === 'ar' ? analysis.headlineAr : analysis.headlineEn;
    if (!settings.enabled || !settings.apiKey) {
      return { usedGemini: false, headline: localHeadline, reason: 'disabled_or_missing_key' };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { usedGemini: false, headline: localHeadline, reason: 'offline' };
    }
    var fetcher = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetcher) {
      return { usedGemini: false, headline: localHeadline, reason: 'no_fetch' };
    }

    var payload = buildAnonymizedPayload(analysis, analysis.lang);
    var systemPrompt = analysis.lang === 'ar'
      ? 'أنت مساعد مالي موجز. صغ جملة أو جملتين واضحتين باللغة العربية بالاعتماد فقط على الأرقام المجمعة المجهولة التالية دون تغيير أي رقم أو اختلاق أي بيانات. إذا كانت الفترة جزئية فاذكر كلمة "تقدير".'
      : 'You are a concise finance summarizer. Write 1-2 crisp sentences strictly from these anonymized aggregated totals without altering any number or inventing facts. If partial, label run-rate pace clearly as an Estimate.';

    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timerId = controller ? setTimeout(function () { try { controller.abort(); } catch (_) {} }, 4500) : null;

    try {
      var endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' + GEMINI_MODEL + ':generateContent';
      var res = await fetcher(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': settings.apiKey
        },
        body: JSON.stringify({
          contents: [{
            role: 'user',
            parts: [{ text: systemPrompt + '\n\n' + JSON.stringify(payload) }]
          }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 160
          }
        }),
        signal: controller ? controller.signal : undefined
      });
      if (timerId) clearTimeout(timerId);

      if (!res || !res.ok || res.status === 429) {
        return {
          usedGemini: false,
          headline: localHeadline,
          reason: res && res.status === 429 ? 'rate_limited_429' : 'http_error_' + (res ? res.status : 'unknown')
        };
      }
      var data = await res.json();
      var text = data && data.candidates && data.candidates[0] && data.candidates[0].content &&
        data.candidates[0].content.parts && data.candidates[0].content.parts[0] &&
        data.candidates[0].content.parts[0].text;
      var clean = typeof text === 'string' ? text.trim() : '';
      if (!clean) {
        return { usedGemini: false, headline: localHeadline, reason: 'empty_response' };
      }
      return { usedGemini: true, headline: clean, reason: 'ok' };
    } catch (err) {
      if (timerId) clearTimeout(timerId);
      return { usedGemini: false, headline: localHeadline, reason: 'network_or_abort' };
    }
  }

  /* -----------------------------------------------------------------------
   * UI Strings (English / Arabic Mirroring)
   * ----------------------------------------------------------------------- */
  var UI_TEXT = {
    en: {
      title: 'Expense Assistant',
      subtitle: 'Offline-first • Local Ledger Engine',
      close: 'Close',
      settings: 'AI Phrasing Settings',
      clearChat: 'Clear',
      placeholder: 'Ask about today, Q4, H2, Nov, or installments...',
      send: 'Ask',
      modeLocal: 'Local Free Mode',
      modeGemini: 'Enhanced AI Phrasing',
      geminiTitle: 'Enhanced AI Phrasing (Gemini API Free Tier)',
      geminiDesc: 'Optional & OFF by default. Sends only anonymized period totals (never account names, IDs, or descriptions). Silently falls back to Local Mode if offline or rate-limited.',
      geminiKeyLabel: 'Google AI Studio Free-Tier API Key',
      geminiKeyPlaceholder: 'Paste optional Gemini API key...',
      saveKey: 'Save',
      clearKey: 'Clear Key',
      welcomeHeadline: 'Ask any spending or installment question — works 100% offline with zero billing risk.',
      welcomeHint: 'Tap a quick chip above or type e.g. "This Month", "Q4 2026", "H2", or "2026-12-27".',
      colCategory: 'Category',
      colAmount: 'Amount',
      colShare: 'Share %',
      colPrior: 'vs. Prior Period',
      newTag: 'New',
      confirmedLbl: 'Confirmed Spend',
      pendingLbl: 'Pending / Cycle',
      installmentsDueLbl: 'Installments Due',
      remainingPrincipalLbl: 'Remaining Principal',
      transfersExcludedLbl: 'Transfers (Excluded)',
      transferFeesLbl: 'Transfer Fees',
      savingsLbl: 'Savings / Invest',
      incomeLbl: 'Confirmed Income',
      netSurplusLbl: 'Net Surplus',
      estimateBadge: 'Estimate',
      runRateLbl: 'Full-Period Run-Rate Pace',
      noDataTitle: 'No transactions in this period',
      jumpNearest: 'Inspect Nearest Period:',
      noRecordsAtAll: 'No transactions have been recorded yet in this workspace.',
      alertsHeading: 'Alerts',
      fabLabel: 'Assistant',
      navLabel: 'Assistant',
      privacyHidden: '••••'
    },
    ar: {
      title: 'مساعد المصروفات',
      subtitle: 'محلي بالكامل • يعمل بدون إنترنت',
      close: 'إغلاق',
      settings: 'إعدادات الصياغة الذكية',
      clearChat: 'مسح',
      placeholder: 'اسأل عن اليوم، هذا الشهر، الربع، النصف، أو الأقساط...',
      send: 'إرسال',
      modeLocal: 'الوضع المحلي المجاني',
      modeGemini: 'صياغة ذكية محسّنة',
      geminiTitle: 'الصياغة الذكية المحسّنة (Gemini API المجاني)',
      geminiDesc: 'اختياري ومُعطّل افتراضياً. يرسل فقط إجماليات الفترة المجهولة (بدون أسماء حسابات أو تفاصيل). يعود تلقائياً للوضع المحلي عند عدم الاتصال أو تجاوز الحد.',
      geminiKeyLabel: 'مفتاح Google AI Studio المجاني',
      geminiKeyPlaceholder: 'الصق مفتاح Gemini الاختياري...',
      saveKey: 'حفظ',
      clearKey: 'حذف المفتاح',
      welcomeHeadline: 'اسأل عن أي فترة أو قسط — يعمل 100% محلياً وبدون أي تكلفة.',
      welcomeHint: 'اضغط على أي اختصار بالأعلى أو اكتب مثلاً "اليوم" أو "هذا الشهر" أو "الربع الحالي".',
      colCategory: 'الفئة',
      colAmount: 'المبلغ',
      colShare: 'النسبة %',
      colPrior: 'مقارنة بالسابق',
      newTag: 'جديد',
      confirmedLbl: 'إنفاق مؤكد',
      pendingLbl: 'معلق / دورة البطاقة',
      installmentsDueLbl: 'أقساط مستحقة بالفترة',
      remainingPrincipalLbl: 'المتبقي من الأقساط',
      transfersExcludedLbl: 'تحويلات داخلية (مستبعدة)',
      transferFeesLbl: 'رسوم التحويل',
      savingsLbl: 'المدخرات والاستثمار',
      incomeLbl: 'الدخل المؤكد',
      netSurplusLbl: 'صافي الفائض',
      estimateBadge: 'تقدير',
      runRateLbl: 'معدل الإنفاق المتوقع للفترة',
      noDataTitle: 'لا توجد معاملات في هذه الفترة',
      jumpNearest: 'عرض أقرب فترة بها بيانات:',
      noRecordsAtAll: 'لم يتم تسجيل أي معاملات في هذا الدفتر بعد.',
      alertsHeading: 'تنبيهات',
      fabLabel: 'المساعد',
      navLabel: 'المساعد',
      privacyHidden: '••••'
    }
  };

  /* -----------------------------------------------------------------------
   * Drawer & Interactive Controller
   * ----------------------------------------------------------------------- */
  var state = {
    isOpen: false,
    showSettings: false,
    messages: []
  };

  function moneyCell(val, currency, masked, signed) {
    if (masked) {
      return '<span dir="ltr" data-privacy-field="money" class="tabular-nums inline-block font-semibold">EGP ••••</span>';
    }
    var txt = signed ? formatSignedMoney(val, currency) : formatMoney(val, currency);
    return '<span dir="ltr" data-privacy-field="money" class="tabular-nums inline-block">' + escapeHtml(txt) + '</span>';
  }

  function renderReplyHtml(analysis, msgId) {
    var lang = analysis.lang === 'ar' ? 'ar' : 'en';
    var t = UI_TEXT[lang];
    var masked = isPrivacyMasked();
    var p = analysis.period;
    var headline = analysis.customHeadline || (lang === 'ar' ? analysis.headlineAr : analysis.headlineEn);
    var modeBadge = analysis.usedGemini ? t.modeGemini : t.modeLocal;

    var html = '<div class="space-y-3" data-bot-msg-id="' + escapeHtml(msgId) + '">';

    // 1. One-line Headline + Mode Badge
    html += '<div class="flex items-start justify-between gap-2">';
    html += '<p class="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-white leading-snug" data-bot-headline="true">' + escapeHtml(headline) + '</p>';
    html += '<span class="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-bold ' +
      (analysis.usedGemini
        ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200'
        : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200') +
      '" data-bot-mode-badge="true">' + escapeHtml(modeBadge) + '</span>';
    html += '</div>';

    // Partial period Estimate Strip
    if (analysis.runRateEstimate !== null) {
      html += '<div class="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-[11px]">';
      html += '<span class="font-bold text-amber-900 dark:text-amber-200">' +
        '<span class="px-1.5 py-0.5 rounded bg-amber-200/80 dark:bg-amber-900 text-amber-950 dark:text-amber-100 text-[10px] font-extrabold uppercase me-1.5">' + escapeHtml(t.estimateBadge) + '</span>' +
        escapeHtml(t.runRateLbl) + ' (' + escapeHtml(String(p.elapsedDays)) + '/' + escapeHtml(String(p.totalDays)) + (lang === 'ar' ? ' يوم' : 'd') + ')</span>';
      html += '<span class="font-extrabold text-amber-950 dark:text-amber-100">' + moneyCell(analysis.runRateEstimate, analysis.currency, masked, false) + '</span>';
      html += '</div>';
    }

    // Empty period state with nearest-period suggestion
    if (analysis.isEmpty) {
      html += '<div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">';
      html += '<div class="font-bold text-slate-700 dark:text-slate-200">' + escapeHtml(t.noDataTitle) + '</div>';
      if (analysis.nearestPeriod) {
        var nearLbl = lang === 'ar' ? analysis.nearestPeriod.labelAr : analysis.nearestPeriod.labelEn;
        html += '<button type="button" data-bot-jump="' + escapeHtml(analysis.nearestPeriod.query) + '" class="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold cursor-pointer transition">' +
          escapeHtml(t.jumpNearest) + ' <span>' + escapeHtml(nearLbl) + '</span></button>';
      } else {
        html += '<div class="text-[11px] text-slate-500 dark:text-slate-400">' + escapeHtml(t.noRecordsAtAll) + '</div>';
      }
      html += '</div>';
    }

    // 2. Core Accounting Separation Strip (Never Double-Count)
    html += '<div class="grid grid-cols-2 gap-1.5 text-[11px]">';
    html += renderStatBox(t.confirmedLbl, moneyCell(analysis.confirmedConsumption, analysis.currency, masked, false), 'slate');
    html += renderStatBox(t.pendingLbl, moneyCell(analysis.pendingTotal, analysis.currency, masked, false), analysis.pendingTotal > 0 ? 'amber' : 'slate');
    html += renderStatBox(t.installmentsDueLbl, moneyCell(analysis.installments.dueInPeriod, analysis.currency, masked, false), 'blue');
    html += renderStatBox(t.remainingPrincipalLbl, moneyCell(analysis.installments.remainingPrincipal, analysis.currency, masked, false), 'indigo');
    if (analysis.internalTransfersTotal > 0 || analysis.transferFeesTotal > 0 || p.focusTransfers) {
      html += renderStatBox(t.transfersExcludedLbl, moneyCell(analysis.internalTransfersTotal, analysis.currency, masked, false), 'slate');
      html += renderStatBox(t.transferFeesLbl, moneyCell(analysis.transferFeesTotal, analysis.currency, masked, false), 'slate');
    }
    if (analysis.savingsTotal > 0 || p.focusSavings) {
      html += renderStatBox(t.savingsLbl, moneyCell(analysis.savingsTotal, analysis.currency, masked, false), 'emerald');
    }
    if (analysis.confirmedIncome > 0) {
      html += renderStatBox(t.netSurplusLbl, moneyCell(analysis.netSurplus, analysis.currency, masked, true), analysis.netSurplus >= 0 ? 'emerald' : 'rose');
    }
    html += '</div>';

    // 3. Compact Category Table: Category | Amount | Share % | vs. Prior Period
    if (analysis.categories.length > 0) {
      html += '<div class="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">';
      html += '<table class="w-full text-[11px] border-collapse">';
      html += '<thead class="bg-slate-100/90 dark:bg-slate-800 text-slate-600 dark:text-slate-300">';
      html += '<tr>';
      html += '<th class="py-1.5 px-2 text-start font-bold">' + escapeHtml(t.colCategory) + '</th>';
      html += '<th class="py-1.5 px-2 text-end font-bold">' + escapeHtml(t.colAmount) + '</th>';
      html += '<th class="py-1.5 px-2 text-end font-bold">' + escapeHtml(t.colShare) + '</th>';
      html += '<th class="py-1.5 px-2 text-end font-bold">' + escapeHtml(t.colPrior) + '</th>';
      html += '</tr></thead><tbody class="divide-y divide-slate-100 dark:divide-slate-800">';

      var rows = analysis.categories.slice(0, 6);
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        var catLbl = lang === 'ar' ? r.labelAr : r.labelEn;
        var priorCell = '';
        if (r.priorAmount <= 0) {
          priorCell = '<span class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-bold">' + escapeHtml(t.newTag) + '</span>';
        } else {
          var cls = r.delta > 0 ? 'text-rose-600 dark:text-rose-400' : (r.delta < 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500');
          priorCell = '<span dir="ltr" class="tabular-nums inline-block font-bold ' + cls + '">' +
            escapeHtml(formatSignedPct(r.pctDelta)) + '</span>';
        }
        html += '<tr class="bg-white dark:bg-slate-900">';
        html += '<td class="py-1.5 px-2 font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[125px]">' + escapeHtml(catLbl) + '</td>';
        html += '<td class="py-1.5 px-2 text-end font-bold text-slate-900 dark:text-white whitespace-nowrap">' + moneyCell(r.amount, analysis.currency, masked, false) + '</td>';
        html += '<td class="py-1.5 px-2 text-end text-slate-600 dark:text-slate-300 whitespace-nowrap"><span dir="ltr" class="tabular-nums inline-block">' + escapeHtml(formatPct(r.sharePct)) + '</span></td>';
        html += '<td class="py-1.5 px-2 text-end whitespace-nowrap">' + priorCell + '</td>';
        html += '</tr>';
      }
      html += '</tbody></table></div>';
    }

    // 4. Up to 2 Data-Backed Alerts
    if (analysis.alerts && analysis.alerts.length > 0) {
      html += '<div class="space-y-1.5">';
      for (var ai = 0; ai < Math.min(2, analysis.alerts.length); ai++) {
        var al = analysis.alerts[ai];
        var boxCls = al.severity === 'danger'
          ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
          : (al.severity === 'warn'
            ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
            : 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-200');
        var msgTxt = lang === 'ar' ? al.textAr : al.textEn;
        html += '<div class="px-2.5 py-2 rounded-xl border text-[11px] font-semibold leading-snug ' + boxCls + '">' +
          '<span dir="auto">' + escapeHtml(msgTxt) + '</span></div>';
      }
      html += '</div>';
    }

    html += '</div>';
    return html;
  }

  function renderStatBox(label, valueHtml, tone) {
    var toneCls = 'bg-slate-50 dark:bg-slate-800/70 border-slate-200/80 dark:border-slate-700 text-slate-900 dark:text-white';
    if (tone === 'amber') toneCls = 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/70 text-amber-950 dark:text-amber-100';
    else if (tone === 'emerald') toneCls = 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/70 text-emerald-950 dark:text-emerald-100';
    else if (tone === 'rose') toneCls = 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/70 text-rose-950 dark:text-rose-100';
    else if (tone === 'blue') toneCls = 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800/70 text-blue-950 dark:text-blue-100';
    else if (tone === 'indigo') toneCls = 'bg-indigo-50/70 dark:bg-indigo-950/30 border-indigo-200 dark:border-indigo-800/70 text-indigo-950 dark:text-indigo-100';
    return '<div class="px-2.5 py-1.5 rounded-xl border ' + toneCls + '">' +
      '<div class="text-[10px] font-semibold opacity-75 truncate">' + escapeHtml(label) + '</div>' +
      '<div class="text-xs font-extrabold mt-0.5">' + valueHtml + '</div>' +
      '</div>';
  }

  function ensureDrawerDom() {
    if (typeof document === 'undefined' || !document.body) return null;
    var existing = document.getElementById('expense-assistant-drawer');
    if (existing) return existing;

    var wrap = document.createElement('div');
    wrap.id = 'expense-assistant-drawer';
    wrap.className = 'hidden fixed inset-0 z-[130] flex items-end sm:items-stretch justify-end bg-slate-950/55 backdrop-blur-sm';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-labelledby', 'ea-drawer-title');
    wrap.onclick = function (e) {
      if (e.target === wrap) closeDrawer();
    };

    wrap.innerHTML =
      '<div id="ea-drawer-panel" class="w-full sm:w-[440px] max-w-full h-[88dvh] sm:h-full bg-white dark:bg-slate-900 border-t sm:border-t-0 sm:border-s border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-none shadow-2xl flex flex-col overflow-hidden" onclick="event.stopPropagation()">' +
        '<div class="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">' +
          '<div class="min-w-0">' +
            '<h3 id="ea-drawer-title" class="text-sm font-extrabold text-slate-900 dark:text-white truncate"></h3>' +
            '<p id="ea-drawer-subtitle" class="text-[11px] text-slate-500 dark:text-slate-400 truncate"></p>' +
          '</div>' +
          '<div class="flex items-center gap-1.5 shrink-0">' +
            '<button type="button" id="ea-settings-toggle-btn" class="min-w-[36px] min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 transition" aria-expanded="false">⚙️</button>' +
            '<button type="button" id="ea-clear-chat-btn" class="min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 transition"></button>' +
            '<button type="button" id="ea-close-btn" class="min-w-[36px] min-h-[36px] rounded-xl bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-lg leading-none font-bold flex items-center justify-center cursor-pointer hover:bg-slate-300 dark:hover:bg-slate-700 transition">&times;</button>' +
          '</div>' +
        '</div>' +

        '<div id="ea-settings-panel" class="hidden px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 space-y-2.5 shrink-0">' +
          '<label class="flex items-start gap-2.5 cursor-pointer">' +
            '<input type="checkbox" id="ea-gemini-toggle" class="mt-0.5 w-4 h-4 accent-blue-600 cursor-pointer" />' +
            '<div class="space-y-0.5">' +
              '<div id="ea-gemini-title" class="text-xs font-extrabold text-slate-900 dark:text-white"></div>' +
              '<p id="ea-gemini-desc" class="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed"></p>' +
            '</div>' +
          '</label>' +
          '<div class="space-y-1.5">' +
            '<label id="ea-gemini-key-label" for="ea-gemini-key-input" class="block text-[11px] font-bold text-slate-700 dark:text-slate-300"></label>' +
            '<div class="flex items-center gap-1.5">' +
              '<input type="password" id="ea-gemini-key-input" autocomplete="off" spellcheck="false" class="flex-1 min-w-0 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-2.5 py-2 text-xs text-slate-900 dark:text-white" dir="ltr" />' +
              '<button type="button" id="ea-gemini-save-btn" class="min-h-[36px] px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold cursor-pointer"></button>' +
              '<button type="button" id="ea-gemini-clear-btn" class="min-h-[36px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-[11px] font-bold cursor-pointer"></button>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div id="ea-chips-bar" class="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap gap-1.5 shrink-0"></div>' +

        '<div id="ea-messages-list" class="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 bg-slate-50/50 dark:bg-slate-950/30"></div>' +

        '<form id="ea-query-form" class="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-2 shrink-0">' +
          '<input type="text" id="ea-query-input" autocomplete="off" class="flex-1 min-w-0 min-h-[44px] bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs sm:text-sm font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500" />' +
          '<button type="submit" id="ea-send-btn" class="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-extrabold cursor-pointer shrink-0 transition"></button>' +
        '</form>' +
      '</div>';

    document.body.appendChild(wrap);

    document.getElementById('ea-close-btn').onclick = closeDrawer;
    document.getElementById('ea-clear-chat-btn').onclick = function () {
      state.messages = [];
      renderDrawer();
    };
    document.getElementById('ea-settings-toggle-btn').onclick = function () {
      state.showSettings = !state.showSettings;
      renderSettingsPanel();
    };
    document.getElementById('ea-gemini-toggle').onchange = function (e) {
      setGeminiSettings({ enabled: Boolean(e.target.checked) });
      renderDrawerHeader();
    };
    document.getElementById('ea-gemini-save-btn').onclick = function () {
      var input = document.getElementById('ea-gemini-key-input');
      setGeminiSettings({ apiKey: input ? input.value : '' });
      renderSettingsPanel();
    };
    document.getElementById('ea-gemini-clear-btn').onclick = function () {
      setGeminiSettings({ enabled: false, apiKey: '' });
      renderSettingsPanel();
      renderDrawerHeader();
    };
    document.getElementById('ea-query-form').onsubmit = function (e) {
      e.preventDefault();
      var inp = document.getElementById('ea-query-input');
      var txt = inp ? inp.value.trim() : '';
      if (!txt) return;
      if (inp) inp.value = '';
      submitQuery(txt);
    };

    return wrap;
  }

  function renderDrawerHeader() {
    var lang = getLang();
    var t = UI_TEXT[lang];
    var panel = document.getElementById('ea-drawer-panel');
    if (panel) panel.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');

    var titleEl = document.getElementById('ea-drawer-title');
    var subEl = document.getElementById('ea-drawer-subtitle');
    var closeBtn = document.getElementById('ea-close-btn');
    var clearBtn = document.getElementById('ea-clear-chat-btn');
    var settingsBtn = document.getElementById('ea-settings-toggle-btn');
    var inputEl = document.getElementById('ea-query-input');
    var sendBtn = document.getElementById('ea-send-btn');

    var gSettings = getGeminiSettings();
    var activeMode = (gSettings.enabled && gSettings.apiKey) ? t.modeGemini : t.modeLocal;

    if (titleEl) titleEl.textContent = t.title;
    if (subEl) subEl.textContent = t.subtitle + ' • ' + activeMode;
    if (closeBtn) closeBtn.setAttribute('aria-label', t.close);
    if (clearBtn) clearBtn.textContent = t.clearChat;
    if (settingsBtn) {
      settingsBtn.setAttribute('title', t.settings);
      settingsBtn.setAttribute('aria-label', t.settings);
      settingsBtn.setAttribute('aria-expanded', state.showSettings ? 'true' : 'false');
    }
    if (inputEl) inputEl.placeholder = t.placeholder;
    if (sendBtn) sendBtn.textContent = t.send;

    var navLabel = document.getElementById('desktop-nav-assistant-label');
    if (navLabel) navLabel.textContent = t.navLabel;
    var fabLabel = document.getElementById('expense-assistant-fab-label');
    if (fabLabel) fabLabel.textContent = t.fabLabel;
  }

  function renderSettingsPanel() {
    var lang = getLang();
    var t = UI_TEXT[lang];
    var panel = document.getElementById('ea-settings-panel');
    if (!panel) return;
    panel.classList.toggle('hidden', !state.showSettings);
    var btn = document.getElementById('ea-settings-toggle-btn');
    if (btn) btn.setAttribute('aria-expanded', state.showSettings ? 'true' : 'false');

    var g = getGeminiSettings();
    var toggle = document.getElementById('ea-gemini-toggle');
    var title = document.getElementById('ea-gemini-title');
    var desc = document.getElementById('ea-gemini-desc');
    var kLabel = document.getElementById('ea-gemini-key-label');
    var kInput = document.getElementById('ea-gemini-key-input');
    var saveBtn = document.getElementById('ea-gemini-save-btn');
    var clearBtn = document.getElementById('ea-gemini-clear-btn');

    if (toggle) toggle.checked = Boolean(g.enabled);
    if (title) title.textContent = t.geminiTitle;
    if (desc) desc.textContent = t.geminiDesc;
    if (kLabel) kLabel.textContent = t.geminiKeyLabel;
    if (kInput) {
      kInput.placeholder = t.geminiKeyPlaceholder;
      kInput.value = g.apiKey;
    }
    if (saveBtn) saveBtn.textContent = t.saveKey;
    if (clearBtn) clearBtn.textContent = t.clearKey;
  }

  function renderQuickChips() {
    var bar = document.getElementById('ea-chips-bar');
    if (!bar) return;
    var lang = getLang();
    bar.innerHTML = QUICK_CHIPS.map(function (c) {
      var label = lang === 'ar' ? c.labelAr : c.labelEn;
      var q = lang === 'ar' ? c.queryAr : c.queryEn;
      return '<button type="button" data-ea-chip="' + escapeHtml(q) + '" class="min-h-[34px] px-2.5 py-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/50 hover:border-blue-300 dark:hover:border-blue-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold cursor-pointer transition whitespace-nowrap">' +
        escapeHtml(label) + '</button>';
    }).join('');

    bar.querySelectorAll('[data-ea-chip]').forEach(function (btn) {
      btn.onclick = function () {
        var q = btn.getAttribute('data-ea-chip');
        if (q) submitQuery(q);
      };
    });
  }

  function renderMessages() {
    var list = document.getElementById('ea-messages-list');
    if (!list) return;
    var lang = getLang();
    var t = UI_TEXT[lang];

    if (state.messages.length === 0) {
      list.innerHTML =
        '<div class="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-1.5">' +
          '<div class="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-white">' + escapeHtml(t.welcomeHeadline) + '</div>' +
          '<p class="text-[11px] text-slate-500 dark:text-slate-400">' + escapeHtml(t.welcomeHint) + '</p>' +
        '</div>';
      return;
    }

    list.innerHTML = state.messages.map(function (msg) {
      if (msg.role === 'user') {
        return '<div class="flex justify-end">' +
          '<div class="max-w-[85%] px-3 py-2 rounded-2xl bg-blue-600 text-white text-xs font-bold shadow-sm">' +
          escapeHtml(msg.text) + '</div></div>';
      }
      return '<div class="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">' +
        renderReplyHtml(msg.analysis, msg.id) + '</div>';
    }).join('');

    list.querySelectorAll('[data-bot-jump]').forEach(function (btn) {
      btn.onclick = function () {
        var q = btn.getAttribute('data-bot-jump');
        if (q) submitQuery(q);
      };
    });

    list.scrollTop = list.scrollHeight;
  }

  function renderDrawer() {
    if (!document.getElementById('expense-assistant-drawer')) return;
    renderDrawerHeader();
    renderSettingsPanel();
    renderQuickChips();
    renderMessages();
  }

  function submitQuery(rawQuery) {
    var lang = getLang();
    var analysis = analyzeQuery(rawQuery, { lang: lang });
    var msgId = 'ea_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);

    state.messages.push({ id: msgId + '_u', role: 'user', text: rawQuery });
    var botMsg = { id: msgId, role: 'assistant', analysis: analysis };
    state.messages.push(botMsg);
    renderMessages();

    // Optional Free-Tier Phrasing (asynchronous, non-blocking, silent fallback)
    var g = getGeminiSettings();
    if (g.enabled && g.apiKey && !analysis.isEmpty) {
      enhanceHeadlineWithGemini(analysis).then(function (res) {
        if (res && res.usedGemini && res.headline) {
          botMsg.analysis.usedGemini = true;
          botMsg.analysis.customHeadline = res.headline;
          if (state.isOpen) renderMessages();
        }
      }).catch(function () {});
    }
    return analysis;
  }

  function openDrawer(initialQuery) {
    var drawer = ensureDrawerDom();
    if (!drawer) return;
    state.isOpen = true;
    drawer.classList.remove('hidden');
    var fab = document.getElementById('expense-assistant-fab');
    if (fab) fab.classList.add('hidden');
    renderDrawer();
    if (initialQuery) {
      submitQuery(initialQuery);
    } else if (state.messages.length === 0) {
      // Optionally keep clean welcome state ready for 1-tap chip
    }
    setTimeout(function () {
      var inp = document.getElementById('ea-query-input');
      if (inp && typeof inp.focus === 'function') {
        try { inp.focus(); } catch (_) {}
      }
    }, 50);
  }

  function closeDrawer() {
    state.isOpen = false;
    var drawer = document.getElementById('expense-assistant-drawer');
    if (drawer) drawer.classList.add('hidden');
    var fab = document.getElementById('expense-assistant-fab');
    if (fab) fab.classList.remove('hidden');
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('forecaster:lang-changed', function () {
      // Re-translate labels & existing bot analyses live if language switches
      var lang = getLang();
      for (var i = 0; i < state.messages.length; i++) {
        var m = state.messages[i];
        if (m.role === 'assistant' && m.analysis && m.analysis.query) {
          m.analysis = analyzeQuery(m.analysis.query, { lang: lang });
        }
      }
      renderDrawerHeader();
      if (state.isOpen) renderDrawer();
    });
    window.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.isOpen) closeDrawer();
    });
    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', renderDrawerHeader);
      } else {
        renderDrawerHeader();
      }
    }
  }

  var api = {
    QUICK_CHIPS: QUICK_CHIPS,
    toLocalDateKey: toLocalDateKey,
    parseLocalDateKey: parseLocalDateKey,
    normalizeDateKey: normalizeDateKey,
    addLocalDays: addLocalDays,
    diffLocalDaysInclusive: diffLocalDaysInclusive,
    resolvePeriod: resolvePeriod,
    analyzeQuery: analyzeQuery,
    buildAnonymizedPayload: buildAnonymizedPayload,
    enhanceHeadlineWithGemini: enhanceHeadlineWithGemini,
    getGeminiSettings: getGeminiSettings,
    setGeminiSettings: setGeminiSettings,
    renderReplyHtml: renderReplyHtml,
    openDrawer: openDrawer,
    closeDrawer: closeDrawer,
    submitQuery: submitQuery
  };

  if (typeof window !== 'undefined') {
    window.ForecasterExpenseBot = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
