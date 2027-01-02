/**
 * ============================================================================
 * FORECASTER PRO - GLOBAL PRIVACY MASKING, ONBOARDING PRESETS, I18N & SETTINGS HUB
 * ============================================================================
 */
(function () {
  'use strict';

  const PRIVACY_KEY = 'forecaster_privacy_masked';
  const PRIVACY_EVENT = 'forecaster-privacy-change';
  const PRESET_KEY = 'forecaster_workspace_preset';
  const ONBOARDING_KEY = 'forecaster_onboarding_completed';
  const LANG_KEY = 'forecaster_lang';
  const THRESHOLDS_KEY = 'forecaster_alert_thresholds';
  const MODULES_KEY = 'forecaster_active_modules';

  const STATIC_PRIVACY_TARGETS = [
    { id: 'spend7d-total', mask: '••••••' },
    { id: 'spend7d-income-pill', mask: '••••••' },
    { id: 'spend7d-expense-pill', mask: '••••••' },
    { id: 'stat-total-income', mask: '••••••' },
    { id: 'stat-total-expenses', mask: '••••••' },
    { id: 'stat-budget-limit', mask: '••••••' },
    { id: 'stat-net-savings', mask: '••••••' },
    { id: 'forecast-total-budget', mask: '••••••' },
    { id: 'footprint-total-expense', mask: '••••••' },
    { id: 'footprint-total-income', mask: '••••••' },
    { id: 'alloc-registered-income', mask: '••••••' },
    { id: 'alloc-registered-expenses', mask: '••••••' },
    { id: 'alloc-registered-transfers', mask: '••••••' },
    { id: 'blueprint-income-totals', mask: '•••••• / ••••••' },
    { id: 'blueprint-expense-totals', mask: '•••••• / ••••••' },
    { id: 'blueprint-transfers-totals', mask: '•••••• / ••••••' },
    { id: 'vehicle-kpi-fuel', mask: '••••••' },
    { id: 'vehicle-kpi-maint-labor', mask: '••••••' },
    { id: 'vehicle-kpi-maint-parts', mask: '••••••' },
    { id: 'vehicle-kpi-parts', mask: '••••••' },
    { id: 'spare-parts-total-value', mask: '••••••' },
    { id: 'dropdown-user-email', mask: '•••••@••••' }
  ];

  const WORKSPACE_PRESETS = {
    personal: {
      id: 'personal',
      name: 'Personal & Household',
      nameAr: 'شخصي ومنزلي',
      shortEn: 'Personal',
      shortAr: 'شخصي',
      audience: 'For individuals & families',
      description: 'Focuses on household budgets, expense tracking, grocery inventory, and personal medication safety alerts.',
      modules: ['dashboard', 'transactions', 'stock', 'accounts', 'reports'],
      defaultView: 'dashboard',
      propertyRole: 'tenant'
    },
    landlord: {
      id: 'landlord',
      name: 'Landlord & Property Manager',
      nameAr: 'المالك وإدارة العقارات',
      shortEn: 'Landlord',
      shortAr: 'عقارات',
      audience: 'For rental owners & agents',
      description: 'Prioritizes rental leases, tenant payment collection, income tracking, and bilingual property ledgers.',
      modules: ['dashboard', 'transactions', 'rentals', 'stock', 'accounts', 'reports'],
      defaultView: 'rentals',
      propertyRole: 'landlord'
    },
    fleet: {
      id: 'fleet',
      name: 'Vehicle & Fleet Operator',
      nameAr: 'المركبات والأسطول',
      shortEn: 'Fleet',
      shortAr: 'أسطول',
      audience: 'For drivers & fleet managers',
      description: 'Highlights vehicle odometer schedules, fuel logs, maintenance history, and spare parts inventory.',
      modules: ['dashboard', 'transactions', 'vehicles', 'stock', 'accounts', 'reports'],
      defaultView: 'vehicles',
      propertyRole: 'tenant'
    },
    all_in_one: {
      id: 'all_in_one',
      name: 'All-in-One Power User',
      nameAr: 'الوضع الشامل',
      shortEn: 'All-in-One',
      shortAr: 'الكل',
      audience: 'Full integrated suite',
      description: 'Unlocks every module across financial ledger, rentals, fleet operations, inventory, and analytics.',
      modules: ['dashboard', 'transactions', 'rentals', 'vehicles', 'stock', 'accounts', 'reports'],
      defaultView: 'dashboard',
      propertyRole: 'both'
    }
  };

  function safeGet(key) {
    try {
      return typeof localStorage !== 'undefined' && localStorage ? localStorage.getItem(key) : null;
    } catch (_) {
      return null;
    }
  }

  function safeSet(key, val) {
    try {
      if (typeof localStorage !== 'undefined' && localStorage) localStorage.setItem(key, val);
    } catch (_) {}
  }

  function hasDoc() {
    return typeof document !== 'undefined' && Boolean(document);
  }

  function isSuperAdminSafe() {
    try {
      return Boolean(window.ForecasterAuth && typeof window.ForecasterAuth.isSuperAdmin === 'function' && window.ForecasterAuth.isSuperAdmin());
    } catch (_) {
      return false;
    }
  }

  function hasAdminPanelAccessSafe() {
    try {
      if (window.ForecasterAuth && typeof window.ForecasterAuth.hasAdminPanelAccess === 'function') {
        return Boolean(window.ForecasterAuth.hasAdminPanelAccess());
      }
      return Boolean(window.ForecasterAuth && typeof window.ForecasterAuth.isAdmin === 'function' && window.ForecasterAuth.isAdmin());
    } catch (_) {
      return false;
    }
  }

  function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  // ---------------------------------------------------------------------------
  // 0. BILINGUAL I18N & RTL CONTROLLER (EN / AR)
  // ---------------------------------------------------------------------------
  const ForecasterI18n = {
    getLang: function () {
      return safeGet(LANG_KEY) === 'ar' ? 'ar' : 'en';
    },

    isRtl: function () {
      return this.getLang() === 'ar';
    },

    setLang: function (lang, opts) {
      const normalized = lang === 'ar' ? 'ar' : 'en';
      safeSet(LANG_KEY, normalized);
      this.applyDocumentDirection(normalized);
      if (typeof window !== 'undefined' && window.LegalModal && typeof window.LegalModal.setLang === 'function') {
        try { window.LegalModal.setLang(normalized); } catch (_) {}
      }
      if (!opts || opts.reRender !== false) {
        ForecasterSettings.renderAccordion();
        if (typeof window !== 'undefined') {
          if (typeof window.applyMedicalFileI18n === 'function') {
            try { window.applyMedicalFileI18n(); } catch (_) {}
          }
          if (typeof window.renderMedicalFileViews === 'function') {
            try { window.renderMedicalFileViews(); } catch (_) {}
          }
          if (typeof window.renderPharmacyLedger === 'function') {
            try { window.renderPharmacyLedger(); } catch (_) {}
          }
          if (window.ForecasterStorageUI && typeof window.ForecasterStorageUI.render === 'function') {
            try { window.ForecasterStorageUI.render(); } catch (_) {}
          }
          if (typeof window.renderRentalTabButtons === 'function') {
            try { window.renderRentalTabButtons(); } catch (_) {}
          }
          if (typeof window.refreshRentCategoryForPropertyRole === 'function') {
            try { window.refreshRentCategoryForPropertyRole(); } catch (_) {}
          }
          if (typeof window.applyPurchaseFlowI18n === 'function') {
            try { window.applyPurchaseFlowI18n(); } catch (_) {}
          }
          if (typeof window.applyHandoffI18n === 'function') {
            try { window.applyHandoffI18n(); } catch (_) {}
          }
          if (typeof window.populateAccountSelects === 'function') {
            try { window.populateAccountSelects(); } catch (_) {}
          }
          if (typeof window.renderAccountsView === 'function') {
            try { window.renderAccountsView(); } catch (_) {}
          }
          if (typeof window.refreshNotificationCenter === 'function') {
            try { window.refreshNotificationCenter(); } catch (_) {}
          }
        }
      }
      if (typeof window !== 'undefined') {
        try {
          window.dispatchEvent(new CustomEvent('forecaster:lang-changed', { detail: { lang: normalized } }));
        } catch (_) {}
      }
      if ((!opts || !opts.silent) && typeof window !== 'undefined' && typeof window.triggerToast === 'function') {
        window.triggerToast(normalized === 'ar' ? 'تم التبديل إلى اللغة العربية (RTL).' : 'Switched language to English (LTR).', 'info');
      }
    },

    applyDocumentDirection: function (langOverride) {
      if (!hasDoc()) return;
      const lang = langOverride === 'ar' || langOverride === 'en' ? langOverride : this.getLang();
      const isAr = lang === 'ar';
      document.documentElement.lang = lang;
      document.documentElement.dir = isAr ? 'rtl' : 'ltr';
      const setTxt = (id, arTxt, enTxt) => {
        const el = document.getElementById(id);
        if (el) el.textContent = isAr ? arTxt : enTxt;
      };
      setTxt('unified-settings-modal-title', '⚙️ إعدادات مساحة العمل', '⚙️ Workspace Settings');
      setTxt('header-app-title', 'فوركاستر برو', 'Forecaster Pro');
      setTxt('header-app-subtitle', 'دفتر مالي موحد وتنبيهات النفاد والصلاحية الذكية', 'Unified Financial Ledger, Intelligent Depletion & Expiry Guard');
      setTxt('header-login-label-desktop', 'تسجيل الدخول / إنشاء حساب', 'Sign In / Register');
      setTxt('header-login-label-mobile', 'دخول', 'Sign In');

      const notifBellBtn = document.getElementById('notification-bell-btn');
      if (notifBellBtn) {
        notifBellBtn.title = isAr ? 'الإشعارات' : 'Notifications';
        notifBellBtn.setAttribute('aria-label', isAr ? 'فتح الإشعارات' : 'Open notifications');
      }
      setTxt('notification-center-title', 'مركز الإشعارات', 'Notification Center');
      setTxt('notification-center-subtitle', 'إعادة الطلب والتنبيهات الذكية والمالية', 'Reorders, predictive warnings & financial alerts');
      setTxt('notification-mark-all-btn', 'تحديد الكل كمقروء', 'Mark all read');
      setTxt('notification-retention-text', 'تُحذف التنبيهات المقروءة تلقائياً بعد ٧ أيام', 'Read alerts auto-removed after 7 days');
      setTxt('notification-clear-read-btn', 'مسح المقروء', 'Clear read');

      // Mobile Bottom Nav labels (including Profile tab)
      setTxt('mobile-nav-dashboard-label', 'الرئيسية', 'Dashboard');
      setTxt('mobile-nav-ledger-label', 'السجل', 'Ledger');
      setTxt('mobile-nav-stock-label', 'المخزون', 'Stock');
      setTxt('desktop-nav-stock-label', 'المخزون', 'Stock');
      setTxt('desktop-nav-medical-label', 'الحالات الطبية', 'Medical Cases');
      setTxt('mobile-nav-vehicles-label', 'المركبات', 'Vehicles');
      setTxt('mobile-nav-more-label', 'المزيد', 'More');
      setTxt('mobile-nav-profile-label', 'الحساب', 'Profile');
      setTxt('desktop-nav-profile-label', 'الحساب', 'Profile');
      const mobileProfileBtn = document.getElementById('mobile-nav-profile-btn');
      if (mobileProfileBtn) {
        mobileProfileBtn.title = isAr ? 'الملف الشخصي وقائمة مساحة العمل' : 'Profile & Workspace Menu';
      }
      const desktopProfileBtn = document.getElementById('desktop-nav-profile-btn');
      if (desktopProfileBtn) {
        desktopProfileBtn.title = isAr ? 'الملف الشخصي وقائمة مساحة العمل' : 'Profile & Workspace Menu';
      }

      // Beta Feedback buttons (Header, Mobile FAB, Profile Menu, Mobile Drawer)
      setTxt('header-beta-feedback-label', 'ملاحظات بيتا', 'Beta Feedback');
      setTxt('mobile-beta-feedback-label', 'ملاحظات بيتا', 'Beta Feedback');
      setTxt('drawer-beta-feedback-label', 'ملاحظات بيتا / إبلاغ عن خطأ', 'Beta Feedback / Report Bug');
      setTxt('profile-menu-feedback-title', 'ملاحظات النسخة التجريبية', 'Beta Feedback & Bug Report');
      setTxt('profile-menu-feedback-sub', 'إرسال بلاغ خطأ أو طلب ميزة', 'Report issues or request features');

      const betaTitle = isAr ? 'ملاحظات بيتا — الإبلاغ عن خطأ أو طلب ميزة' : 'Beta Feedback — Report Bug or Missing Feature';
      ['header-beta-feedback-btn', 'mobile-beta-feedback-btn'].forEach((id) => {
        const btn = document.getElementById(id);
        if (btn) {
          btn.title = betaTitle;
          btn.setAttribute('aria-label', betaTitle);
        }
      });

      // Profile Menu items
      const profileMenuEl = document.getElementById('profile-dropdown-menu');
      if (profileMenuEl) {
        profileMenuEl.setAttribute('aria-label', isAr ? 'قائمة الحساب ومساحة العمل' : 'User Account & Workspace Menu');
        profileMenuEl.querySelectorAll('[data-active-indicator]').forEach((pill) => {
          pill.textContent = isAr ? 'نشط' : 'Active';
        });
      }
      const headerThemeBtn = document.getElementById('header-theme-toggle-btn');
      if (headerThemeBtn) {
        const themeTitle = isAr ? 'تبديل الوضع الليلي / الفاتح' : 'Toggle Dark / Light Mode';
        headerThemeBtn.title = themeTitle;
        headerThemeBtn.setAttribute('aria-label', themeTitle);
      }
      const headerLangBtn = document.getElementById('header-lang-toggle-btn');
      if (headerLangBtn) {
        const langTitle = isAr ? 'التبديل إلى اللغة الإنجليزية (LTR)' : 'Switch Language to Arabic (RTL)';
        headerLangBtn.title = langTitle;
        headerLangBtn.setAttribute('aria-label', langTitle);
      }
      setTxt('header-lang-label', 'EN', 'عربي');

      const dropdownAvatarBtn = document.getElementById('dropdown-user-avatar');
      if (dropdownAvatarBtn) {
        const avTitle = isAr ? 'تعديل الملف الشخصي والصورة' : 'Edit Profile & Picture';
        dropdownAvatarBtn.title = avTitle;
        dropdownAvatarBtn.setAttribute('aria-label', avTitle);
      }
      const dropdownTierBtn = document.getElementById('dropdown-user-tier');
      if (dropdownTierBtn) {
        const tierTitle = isAr ? 'إدارة خطة الاشتراك' : 'Manage Subscription Plan';
        dropdownTierBtn.title = tierTitle;
        dropdownTierBtn.setAttribute('aria-label', tierTitle);
      }
      setTxt('edit-profile-photo-label', 'صورة الملف الشخصي', 'Profile Photo');
      setTxt('edit-profile-upload-label', 'رفع صورة', 'Upload Photo');
      setTxt('edit-profile-remove-label', 'إزالة', 'Remove');
      setTxt('edit-profile-upload-hint', 'PNG أو JPG أو WebP أو GIF • الحد الأقصى 5 ميجابايت', 'PNG, JPG, WebP, or GIF • Max 5 MB');
      setTxt('edit-profile-presets-label', 'صور جاهزة:', 'Presets:');

      setTxt('profile-menu-settings-title', 'الإعدادات', 'Settings');
      setTxt('profile-menu-settings-sub', 'التفضيلات وإعدادات الملف الشخصي', 'Preferences & profile configuration');
      setTxt('profile-menu-accounts-title', 'إدارة حسابات الدفع', 'Payment Accounts Manager');
      setTxt('profile-menu-accounts-sub', 'وسائل الدفع والمدفوعات والبوابات', 'Billing methods, payouts & gateways');
      setTxt('registered-accounts-heading', 'حسابات الدفع المسجلة', 'Registered Payment Accounts');
      setTxt('registered-accounts-subtitle', 'إدارة الأرصدة العامة والمحافظ النقدية والحسابات البنكية والمؤسسات المالية', 'Manage general balances, cash wallets, and bank or financial institution accounts');
      setTxt('lbl-account-supports-revolving-limit', 'يدعم حد ائتمان متجدد / تقسيط', 'Has Revolving / Installment Limit');
      setTxt('lbl-account-credit-limit', 'الحد الائتماني المعتمد (ج.م)', 'Total Approved Limit (EGP)');
      setTxt('lbl-account-statement-day', 'يوم إقفال كشف الحساب', 'Statement Closing Day');
      setTxt('lbl-account-payment-due-days', 'أيام السداد بعد الكشف', 'Due Days After Statement');
      setTxt('lbl-account-grace-period-days', 'أيام فترة السماح', 'Grace Period Days');
      setTxt('account-cycle-hint', 'عند تحديد يوم إقفال الكشف يُحسب الاستحقاق من تاريخ الإقفال القادم + أيام السداد. بخلاف ذلك تُستخدم أيام فترة السماح (الافتراضي 55 يوماً).', 'If Statement Closing Day is set, due dates use next closing date + Due Days. Otherwise, Grace Period Days (default 55) is used.');
      setTxt('lbl-account-parent-bank', 'الحساب البنكي المرتبط', 'Linked Bank Account');
      setTxt('account-linked-debit-helper', 'يستخدم رصيد الحساب البنكي المرتبط مباشرة.', 'Uses the linked bank account balance directly.');
      const parentBankSel = document.getElementById('account-parent-bank');
      if (parentBankSel && parentBankSel.options && parentBankSel.options.length > 0 && parentBankSel.options[0].value === '') {
        parentBankSel.options[0].textContent = isAr ? 'بدون ربط (مستقل)' : 'None (Standalone)';
      }
      setTxt('profile-menu-inventory-title', 'المخزون / الصيدلية', 'Inventory / Medicines');
      setTxt('profile-menu-inventory-sub', 'المخزون والصيدلية ومراقبة الصلاحية', 'Stock batches, pharmacy & expiry guard');
      setTxt('profile-menu-admin-title', 'لوحة الإدارة', 'Admin Panel');
      setTxt('profile-menu-admin-sub', 'المستخدمون والحوكمة وضوابط المنصة', 'Users, governance & platform controls');
      setTxt('profile-menu-team-title', 'فريق مساحة العمل والوصول', 'Workspace Team & Access');
      setTxt('profile-menu-team-sub', 'تبديل مساحة العمل ودعوة الأعضاء', 'organization_members & invites');
      setTxt('profile-menu-team-badge', 'المالك', 'Owner');
      const adminRoleBadge = document.getElementById('profile-menu-admin-role-badge');
      if (adminRoleBadge) {
        const isSuper = isSuperAdminSafe();
        adminRoleBadge.textContent = isSuper ? (isAr ? 'مشرف أعلى' : 'Super Admin') : (isAr ? 'مدير' : 'Admin');
      }
      const isSignedInForMenu = Boolean(typeof window !== 'undefined' && window.ForecasterAuth && window.ForecasterAuth.isLoggedIn && window.ForecasterAuth.isLoggedIn());
      if (isSignedInForMenu) {
        setTxt('profile-menu-signout-label', 'تسجيل الخروج', 'Sign Out');
        setTxt('profile-menu-signout-sub', 'تبديل الحساب', 'Switch account');
        setTxt('settings-signout-fallback-label', 'تسجيل الخروج', 'Sign Out');
      } else {
        setTxt('profile-menu-signout-label', 'تسجيل الدخول / إنشاء حساب', 'Sign In / Register');
        setTxt('profile-menu-signout-sub', 'الوصول لمساحة العمل', 'Access workspace');
        setTxt('settings-signout-fallback-label', 'تسجيل الدخول / إنشاء حساب', 'Sign In / Register');
        setTxt('settings-auth-session-status', 'غير مسجل الدخول', 'Not signed in');
        setTxt('dropdown-user-name', 'غير مسجل الدخول', 'Not signed in');
        setTxt('dropdown-user-email', 'سجل الدخول لمزامنة مساحة عملك', 'Sign in to sync your workspace');
      }

      // Tester Feedback Modal
      setTxt('tester-feedback-modal-title', '🐛 الإبلاغ عن خطأ أو طلب ميزة', '🐛 Report Bug or Missing Feature');
      setTxt('tester-feedback-modal-subtitle', 'إرسال ملاحظات الاختبار مباشرة إلى قائمة مراجعة الإدارة.', 'Send tester feedback directly to the Admin review queue.');
      setTxt('tester-feedback-type-label', 'نوع البلاغ', 'Report Type');
      setTxt('tester-feedback-title-label', 'ملخص المشكلة أو الطلب', 'Summary Title');
      setTxt('tester-feedback-desc-label', 'التفاصيل والخطوات', 'Details & Steps');
      setTxt('tester-feedback-cancel-btn', 'إلغاء', 'Cancel');
      setTxt('tester-feedback-submit-btn', 'إرسال الملاحظات', 'Submit Feedback');

      const fbTitleInput = document.getElementById('tester-feedback-title');
      if (fbTitleInput) fbTitleInput.placeholder = isAr ? 'مثال: زر التصدير لا يستجيب على الهاتف' : 'e.g., Export dialog button unresponsive on mobile';
      const fbDescInput = document.getElementById('tester-feedback-description');
      if (fbDescInput) fbDescInput.placeholder = isAr ? 'اشرح ما حدث أو الميزة المطلوب إضافتها...' : 'Describe what happened or what capability is missing...';

      const fbTypeSel = document.getElementById('tester-feedback-type');
      if (fbTypeSel && fbTypeSel.options && fbTypeSel.options.length >= 4) {
        fbTypeSel.options[0].textContent = isAr ? 'خطأ / سلوك غير متوقع' : 'Bug / Unexpected Behavior';
        fbTypeSel.options[1].textContent = isAr ? 'ميزة مفقودة / تحسين' : 'Missing Feature / Enhancement';
        fbTypeSel.options[2].textContent = isAr ? 'تحسين تجربة الاستخدام والتصميم' : 'UX / Layout Improvement';
        fbTypeSel.options[3].textContent = isAr ? 'ملاحظات أخرى' : 'Other Feedback';
      }

      if (typeof window !== 'undefined' && typeof window.applyMedicalFileI18n === 'function') {
        try { window.applyMedicalFileI18n(); } catch (_) {}
      }
      if (typeof window !== 'undefined' && typeof window.applyPurchaseFlowI18n === 'function') {
        try { window.applyPurchaseFlowI18n(); } catch (_) {}
      }
      if (typeof window !== 'undefined' && typeof window.applyHandoffI18n === 'function') {
        try { window.applyHandoffI18n(); } catch (_) {}
      }
      if (typeof window !== 'undefined' && typeof window.populateAccountSelects === 'function') {
        try { window.populateAccountSelects(); } catch (_) {}
      }
      if (typeof ForecasterPrivacy !== 'undefined' && typeof ForecasterPrivacy.syncHeaderButton === 'function') {
        try { ForecasterPrivacy.syncHeaderButton(); } catch (_) {}
      }
    }
  };

  // ---------------------------------------------------------------------------
  // 1. GLOBAL PRIVACY MASKING ENGINE (Alt + H / Header Pill)
  // ---------------------------------------------------------------------------
  const PRIVACY_RAW_MAP = new WeakMap();

  const ForecasterPrivacy = {
    isMasked: function () {
      return safeGet(PRIVACY_KEY) === 'true';
    },

    setMasked: function (nextMasked) {
      const val = Boolean(nextMasked);
      safeSet(PRIVACY_KEY, val ? 'true' : 'false');
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        try {
          window.dispatchEvent(new CustomEvent(PRIVACY_EVENT, { detail: { masked: val } }));
        } catch (_) {}
      }
      this.syncHeaderButton();
      this.applyMasking();
      ForecasterSettings.syncPrivacySwitch();
    },

    toggle: function () {
      this.setMasked(!this.isMasked());
    },

    maskForType: function (fieldType) {
      if (fieldType === 'email') return '•••••@••••';
      if (fieldType === 'phone') return '••••••••••';
      if (fieldType === 'id') return '••••••••••••';
      return '••••••';
    },

    syncNode: function (el, explicitRawText, explicitMaskText) {
      if (!el) return;
      const masked = this.isMasked();
      const maskLabel = explicitMaskText || el.getAttribute('data-privacy-mask') || this.maskForType(el.getAttribute('data-privacy-field'));

      if (typeof explicitRawText === 'string') {
        PRIVACY_RAW_MAP.set(el, explicitRawText);
      } else if (!PRIVACY_RAW_MAP.has(el)) {
        PRIVACY_RAW_MAP.set(el, el.textContent || '');
      }
      const storedRaw = PRIVACY_RAW_MAP.get(el) || '';

      if (masked) {
        if (el.dataset.privacyMasked !== 'true') {
          const nextRaw = typeof explicitRawText === 'string' ? explicitRawText : (el.textContent || storedRaw || '');
          PRIVACY_RAW_MAP.set(el, nextRaw);
          el.textContent = maskLabel;
          el.dataset.privacyMasked = 'true';
          el.setAttribute('aria-label', 'Masked for privacy');
        } else if (typeof explicitRawText === 'string') {
          PRIVACY_RAW_MAP.set(el, explicitRawText);
          el.textContent = maskLabel;
        }
      } else {
        if (el.dataset.privacyMasked === 'true') {
          el.textContent = storedRaw;
          el.dataset.privacyMasked = 'false';
          el.removeAttribute('aria-label');
        } else if (typeof explicitRawText === 'string') {
          PRIVACY_RAW_MAP.set(el, explicitRawText);
          el.textContent = explicitRawText;
        }
      }
    },

    setElementText: function (elOrId, rawText, maskLabel) {
      if (!hasDoc()) return;
      const el = typeof elOrId === 'string' ? document.getElementById(elOrId) : elOrId;
      if (!el) return;
      this.syncNode(el, String(rawText ?? ''), maskLabel || el.getAttribute('data-privacy-mask') || '••••••');
    },

    applyMasking: function (rootEl) {
      if (!hasDoc()) return;
      const scope = rootEl && rootEl.querySelectorAll ? rootEl : document;

      if (scope === document) {
        STATIC_PRIVACY_TARGETS.forEach(item => {
          const el = document.getElementById(item.id);
          if (!el) return;
          if (!el.getAttribute('data-privacy-mask')) {
            el.setAttribute('data-privacy-mask', item.mask);
          }
          if (el.dataset.privacyMasked !== 'true') {
            PRIVACY_RAW_MAP.set(el, el.textContent || '');
          }
          this.syncNode(el, PRIVACY_RAW_MAP.get(el), item.mask);
        });
      }

      const nodes = scope.querySelectorAll('[data-privacy-field]');
      nodes.forEach(node => {
        if (node.dataset.privacyMasked !== 'true') {
          PRIVACY_RAW_MAP.set(node, node.textContent || '');
        }
        this.syncNode(node, PRIVACY_RAW_MAP.get(node), node.getAttribute('data-privacy-mask') || this.maskForType(node.getAttribute('data-privacy-field')));
      });
    },

    syncHeaderButton: function () {
      if (!hasDoc()) return;
      const masked = this.isMasked();
      const isAr = ForecasterI18n.getLang() === 'ar';
      const btn = document.getElementById('header-privacy-toggle-btn');
      const iconEl = document.getElementById('header-privacy-icon');
      const labelEl = document.getElementById('header-privacy-label');
      const privacyTitle = isAr ? 'تبديل قناع الخصوصية (Alt + H)' : 'Toggle Privacy Mask (Alt + H)';
      if (btn) {
        btn.setAttribute('aria-pressed', masked ? 'true' : 'false');
        btn.setAttribute('aria-label', privacyTitle);
        btn.title = privacyTitle;
        if (masked) {
          btn.className = 'px-2 sm:px-2.5 py-1.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition min-w-[36px]';
        } else {
          btn.className = 'px-2 sm:px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition min-w-[36px]';
        }
      }
      if (iconEl) iconEl.textContent = masked ? '🙈' : '👁';
      if (labelEl) {
        labelEl.textContent = masked ? (isAr ? 'الخصوصية مفعلة' : 'Privacy On') : '';
        labelEl.className = masked ? 'hidden sm:inline' : 'hidden';
      }

      const modalBtn = document.getElementById('unified-settings-privacy-btn');
      if (modalBtn) {
        modalBtn.textContent = masked ? '🙈 Privacy On (Click to Show)' : '👁 Mask Sensitive Numbers';
        modalBtn.className = masked
          ? 'px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer'
          : 'px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer';
      }
    }
  };

  // ---------------------------------------------------------------------------
  // 2. ACTIVE MODULE VISIBILITY CONTROLLER
  // ---------------------------------------------------------------------------
  const ForecasterModules = {
    getModules: function () {
      const defaults = { rentals: true, vehicles: true, pharmacy: true, spareparts: true };
      try {
        const raw = safeGet(MODULES_KEY);
        if (!raw) return defaults;
        const parsed = JSON.parse(raw);
        return {
          rentals: parsed.rentals !== false,
          vehicles: parsed.vehicles !== false,
          pharmacy: parsed.pharmacy !== false,
          spareparts: parsed.spareparts !== false
        };
      } catch (_) {
        return defaults;
      }
    },

    setModules: function (nextMap, opts) {
      const cur = this.getModules();
      const merged = {
        rentals: typeof nextMap.rentals === 'boolean' ? nextMap.rentals : cur.rentals,
        vehicles: typeof nextMap.vehicles === 'boolean' ? nextMap.vehicles : cur.vehicles,
        pharmacy: typeof nextMap.pharmacy === 'boolean' ? nextMap.pharmacy : cur.pharmacy,
        spareparts: typeof nextMap.spareparts === 'boolean' ? nextMap.spareparts : cur.spareparts
      };
      safeSet(MODULES_KEY, JSON.stringify(merged));
      this.applyModuleVisibility();
      if (!opts || !opts.silent) {
        ForecasterSettings.syncModuleSwitches();
      }
      return merged;
    },

    toggleModule: function (modKey) {
      const cur = this.getModules();
      if (!Object.prototype.hasOwnProperty.call(cur, modKey)) return cur;
      const next = {};
      next[modKey] = !cur[modKey];
      const updated = this.setModules(next);
      if (typeof window !== 'undefined' && typeof window.triggerToast === 'function') {
        const isAr = ForecasterI18n.isRtl();
        const stateText = updated[modKey] ? (isAr ? 'مفعّل' : 'enabled') : (isAr ? 'مخفي' : 'hidden');
        window.triggerToast(`${modKey} ${stateText}.`, 'info');
      }
      return updated;
    },

    applyModuleVisibility: function () {
      if (!hasDoc()) return;
      const preset = WORKSPACE_PRESETS[ForecasterPresets.getCurrentId()] || WORKSPACE_PRESETS.all_in_one;
      const presetAllowed = new Set(preset.modules);
      const mods = this.getModules();

      const viewEnabled = function (viewKey) {
        if (viewKey === 'stock' || viewKey === 'medical') return true;
        if (!presetAllowed.has(viewKey)) return false;
        if (viewKey === 'rentals') return mods.rentals;
        if (viewKey === 'vehicles') return mods.vehicles;
        return true;
      };

      const hasForecasterAuth = typeof window !== 'undefined' && Boolean(window.ForecasterAuth);
      const isSignedInOrDemo = !hasForecasterAuth || Boolean(
        (typeof window.ForecasterAuth.isLoggedIn !== 'function' || window.ForecasterAuth.isLoggedIn()) &&
        (typeof window.ForecasterAuth.getUser !== 'function' || window.ForecasterAuth.getUser())
      );

      document.querySelectorAll('nav .nav-link').forEach(link => {
        if (!isSignedInOrDemo) {
          link.classList.add('hidden');
          return;
        }
        const oc = link.getAttribute('onclick') || '';
        const match = oc.match(/switchView\(['"]([^'"]+)['"]/);
        const viewKey = match && match[1];
        if (!viewKey) return;
        link.classList.toggle('hidden', !viewEnabled(viewKey));
      });

      document.querySelectorAll('#mobile-more-drawer [data-preset-module]').forEach(btn => {
        const mod = btn.getAttribute('data-preset-module');
        btn.classList.toggle('hidden', mod ? !viewEnabled(mod) : false);
      });

      document.querySelectorAll('#mobile-bottom-nav [data-target-view]').forEach(btn => {
        if (!isSignedInOrDemo) {
          btn.classList.add('hidden');
          return;
        }
        const mod = btn.getAttribute('data-target-view');
        if (mod === 'stock' || mod === 'vehicles') {
          btn.classList.toggle('hidden', !viewEnabled(mod));
        } else {
          btn.classList.remove('hidden');
        }
      });

      document.querySelectorAll('.btn-switch-pharmacy, .btn-switch-medical, #pharm-subtab-btn-medical').forEach(btn => {
        btn.classList.remove('hidden');
      });
      const pharmTabsBar = document.getElementById('pharmacy-workspace-tabs');
      if (pharmTabsBar) pharmTabsBar.classList.remove('hidden');
      document.querySelectorAll('.btn-switch-spareparts').forEach(btn => {
        btn.classList.toggle('hidden', !mods.spareparts);
      });
      const mobileProfileBtn = document.getElementById('mobile-nav-profile-btn');
      if (mobileProfileBtn) {
        mobileProfileBtn.classList.remove('hidden');
        if (mobileProfileBtn.style) mobileProfileBtn.style.display = 'flex';
      }
      const desktopProfileBtn = document.getElementById('desktop-nav-profile-btn');
      if (desktopProfileBtn) {
        desktopProfileBtn.classList.remove('hidden');
      }
    }
  };

  // ---------------------------------------------------------------------------
  // 3. ROLE-BASED WORKSPACE SETUP PRESETS & ONBOARDING FLOW
  // ---------------------------------------------------------------------------
  const ForecasterPresets = {
    getAll: function () {
      return Object.values(WORKSPACE_PRESETS);
    },

    getCurrentId: function () {
      const raw = safeGet(PRESET_KEY);
      return raw && WORKSPACE_PRESETS[raw] ? raw : 'all_in_one';
    },

    hasCompletedOnboarding: function () {
      return safeGet(ONBOARDING_KEY) === 'true';
    },

    applyPreset: function (presetId, opts) {
      const options = opts || {};
      const preset = WORKSPACE_PRESETS[presetId] || WORKSPACE_PRESETS.all_in_one;
      if (options.persist !== false) {
        safeSet(PRESET_KEY, preset.id);
        safeSet(ONBOARDING_KEY, 'true');
        if (!options.keepCustomModules) {
          const allowedSet = new Set(preset.modules);
          ForecasterModules.setModules({
            rentals: allowedSet.has('rentals'),
            vehicles: allowedSet.has('vehicles'),
            pharmacy: true,
            spareparts: preset.id === 'fleet' || preset.id === 'all_in_one'
          }, { silent: true });
        }
      }

      ForecasterModules.applyModuleVisibility();
      this.syncPresetCardsUI();
      if (!options.fromOnboarding) {
        this.closeOnboardingModal();
      } else {
        this.closeOnboardingModal();
      }
      ForecasterSettings.syncPresetChips();
      ForecasterSettings.syncModuleSwitches();

      if (options.navigate && typeof window !== 'undefined' && typeof window.switchView === 'function') {
        try {
          window.switchView(preset.defaultView);
          if (preset.id === 'fleet' && typeof window.setStockPharmacyModule === 'function') {
            window.setStockPharmacyModule('spareparts');
          }
        } catch (_) {}
      }

      if (!options.silent && typeof window !== 'undefined' && typeof window.triggerToast === 'function') {
        window.triggerToast(`Workspace configured for ${preset.name}.`, 'success');
      }
    },

    syncPresetCardsUI: function () {
      if (!hasDoc()) return;
      const activeId = this.getCurrentId();
      document.querySelectorAll('[data-preset-card]').forEach(card => {
        const id = card.getAttribute('data-preset-card');
        const isActive = id === activeId;
        card.classList.toggle('border-blue-600', isActive);
        card.classList.toggle('ring-2', isActive);
        card.classList.toggle('ring-blue-500/30', isActive);
        card.classList.toggle('bg-blue-50/70', isActive);
        card.classList.toggle('dark:bg-blue-950/40', isActive);
        const badge = card.querySelector('[data-preset-active-badge]');
        if (badge) badge.classList.toggle('hidden', !isActive);
      });
    },

    openOnboardingModal: function () {
      if (!hasDoc()) return;
      const modal = document.getElementById('onboarding-preset-modal');
      if (!modal) return;
      this.syncPresetCardsUI();
      modal.classList.remove('hidden');
      modal.style.display = 'flex';
      document.body.classList.add('overflow-hidden');
    },

    closeOnboardingModal: function () {
      if (!hasDoc()) return;
      const modal = document.getElementById('onboarding-preset-modal');
      if (!modal) return;
      modal.classList.add('hidden');
      modal.style.display = 'none';
      document.body.classList.remove('overflow-hidden');
    },

    skipOnboarding: function () {
      safeSet(ONBOARDING_KEY, 'true');
      this.closeOnboardingModal();
    },

    maybePromptAfterSignup: function (user) {
      if (!user || user.isDemo) return;
      if (safeGet('forecaster_is_demo') === 'true') return;
      if (!this.hasCompletedOnboarding()) {
        this.openOnboardingModal();
      }
    }
  };

  // ---------------------------------------------------------------------------
  // 4. RESPONSIVE CATEGORIZED ACCORDION SETTINGS DRAWER & UNIFIED MODAL
  // ---------------------------------------------------------------------------
  const ForecasterSettings = {
    _openCategoryId: 'general',

    getAlertThresholds: function () {
      const defaults = { lowStockDays: 14, rentalRenewalDays: 60 };
      try {
        const raw = safeGet(THRESHOLDS_KEY);
        if (!raw) return defaults;
        const parsed = JSON.parse(raw);
        return {
          lowStockDays: Math.max(1, Math.min(365, parseInt(parsed.lowStockDays, 10) || 14)),
          rentalRenewalDays: Math.max(1, Math.min(365, parseInt(parsed.rentalRenewalDays, 10) || 60))
        };
      } catch (_) {
        return defaults;
      }
    },

    setAlertThresholds: function (lowStockDays, rentalRenewalDays, opts) {
      const next = {
        lowStockDays: Math.max(1, Math.min(365, parseInt(lowStockDays, 10) || 14)),
        rentalRenewalDays: Math.max(1, Math.min(365, parseInt(rentalRenewalDays, 10) || 60))
      };
      safeSet(THRESHOLDS_KEY, JSON.stringify(next));
      try {
        if (typeof window !== 'undefined') {
          if (typeof window.renderImmediateSystemAlerts === 'function') window.renderImmediateSystemAlerts();
          if (typeof window.renderRentalManagement === 'function') window.renderRentalManagement();
          if (typeof window.renderAllViews === 'function') window.renderAllViews();
        }
      } catch (_) {}
      if ((!opts || !opts.silent) && typeof window !== 'undefined' && typeof window.triggerToast === 'function') {
        const isAr = ForecasterI18n.isRtl();
        window.triggerToast(
          isAr
            ? `تم حفظ حدود التنبيه (${next.lowStockDays} يوم مخزون / ${next.rentalRenewalDays} يوم إيجار).`
            : `Alert thresholds saved (${next.lowStockDays}d stock / ${next.rentalRenewalDays}d rental).`,
          'success'
        );
      }
      return next;
    },

    getRoleCapabilities: function () {
      let isLoggedIn = false;
      let role = null;
      let user = null;
      try {
        if (typeof window !== 'undefined' && window.ForecasterAuth) {
          isLoggedIn = Boolean(window.ForecasterAuth.isLoggedIn && window.ForecasterAuth.isLoggedIn());
          role = window.ForecasterAuth.getRole ? window.ForecasterAuth.getRole() : null;
          user = window.ForecasterAuth.getUser ? window.ForecasterAuth.getUser() : null;
        }
      } catch (_) {}
      const normRole = String(role || '').trim().toLowerCase();
      const isSuperAdmin = isSuperAdminSafe();
      const isSupabaseAuth = Boolean(user && user.authProvider === 'supabase');
      const hasVerifiedMembership = isSupabaseAuth ? Boolean(user && user.hasWorkspaceMembership) : true;
      const isOwnerOrAdmin = isSupabaseAuth
        ? Boolean(hasVerifiedMembership && normRole === 'owner')
        : (isSuperAdmin || normRole === 'owner' || normRole === 'admin' || normRole === 'main_admin');
      const isManagerOrAbove = !isLoggedIn || isOwnerOrAdmin || (hasVerifiedMembership && normRole === 'manager');
      return {
        isLoggedIn,
        role: normRole || null,
        user,
        isSuperAdmin,
        isOwnerOrAdmin,
        isManagerOrAbove,
        canManageTeam: isLoggedIn && isOwnerOrAdmin,
        canResetWorkspace: !isLoggedIn || isOwnerOrAdmin
      };
    },

    getCategoriesSpec: function () {
      const caps = this.getRoleCapabilities();
      const isAr = ForecasterI18n.isRtl();

      return [
        {
          id: 'general',
          icon: '🎨',
          accent: 'border-s-blue-500',
          badgeBg: 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300',
          title: isAr ? 'العام والمظهر' : 'General & Display',
          subtitle: isAr ? 'المظهر، اللغة، الخصوصية، التنبيهات' : 'Theme, Language, Privacy, Alerts',
          visible: true
        },
        {
          id: 'account',
          icon: '👤',
          accent: 'border-s-indigo-500',
          badgeBg: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300',
          title: isAr ? 'الحساب والملف الشخصي' : 'Account & Profile',
          subtitle: isAr ? 'الصورة، دور العقار، الأمان، الباقة' : 'Avatar, Rent Role, Security, Plan',
          visible: true
        },
        {
          id: 'workspace',
          icon: '🎛️',
          accent: 'border-s-emerald-500',
          badgeBg: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300',
          title: isAr ? 'مساحة العمل والوحدات' : 'Workspace & Modules',
          subtitle: isAr ? 'الإعداد المسبق وتبديل الأقسام' : 'Presets, Active Modules, Hidden Items',
          visible: caps.isManagerOrAbove
        },
        {
          id: 'finance',
          icon: '💳',
          accent: 'border-s-amber-500',
          badgeBg: 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300',
          title: isAr ? 'المالية والحسابات' : 'Finance & Accounts',
          subtitle: isAr ? 'البنوك والمحافظ والفئات المخصصة' : 'Payment Accounts, Custom Categories',
          visible: caps.isManagerOrAbove
        },
        {
          id: 'team',
          icon: '👥',
          accent: 'border-s-violet-500',
          badgeBg: 'bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300',
          title: isAr ? 'الفريق والصلاحيات' : 'Team & Permissions',
          subtitle: isAr ? 'تبديل مساحة العمل ودعوة الأعضاء' : 'Switch Workspace & Invite Members',
          visible: caps.canManageTeam
        },
        {
          id: 'data',
          icon: '☁️',
          accent: 'border-s-cyan-500',
          badgeBg: 'bg-cyan-50 dark:bg-cyan-950/60 text-cyan-700 dark:text-cyan-300',
          title: isAr ? 'البيانات والمزامنة والنسخ' : 'Data, Sync & Backups',
          subtitle: isAr ? 'جيت هاب، التصدير، الاستعادة' : 'GitHub Sync, Export, Restore',
          visible: caps.isManagerOrAbove
        },
        {
          id: 'legal',
          icon: '⚖️',
          accent: 'border-s-teal-500',
          badgeBg: 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300',
          title: isAr ? 'القانون والتطبيق والدعم' : 'Legal, App & Support',
          subtitle: isAr ? 'الشروط، الخصوصية، التثبيت، البلاغات' : 'Terms, PDPL, Disclaimers, Install',
          visible: true
        },
        {
          id: 'superadmin',
          icon: '👑',
          accent: 'border-s-purple-600',
          badgeBg: 'bg-purple-100 dark:bg-purple-950/70 text-purple-700 dark:text-purple-300',
          title: isAr ? 'أدوات المشرف الأعلى والمطور' : 'Super Admin & Developer Tools',
          subtitle: isAr ? 'لوحة الإدارة وأدوات التجربة' : 'Admin Suite & Sandbox Tools',
          visible: caps.isSuperAdmin,
          separated: true
        }
      ];
    },

    setOpenCategory: function (catId, shouldScroll) {
      this._openCategoryId = (this._openCategoryId === catId) ? null : catId;
      this.syncAccordionOpenState(shouldScroll);
    },

    syncAccordionOpenState: function (shouldScroll) {
      if (!hasDoc()) return;
      const isRtl = ForecasterI18n.isRtl();
      const body = document.getElementById('settings-accordion-body');
      if (!body) return;
      body.querySelectorAll('[data-settings-cat]').forEach(section => {
        const id = section.getAttribute('data-settings-cat');
        const isOpen = id === this._openCategoryId;
        const trigger = section.querySelector('[data-settings-trigger]');
        const panel = section.querySelector('[data-settings-panel]');
        const chevron = section.querySelector('[data-settings-chevron]');
        if (trigger) trigger.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        if (panel) panel.classList.toggle('hidden', !isOpen);
        if (chevron) {
          chevron.textContent = isOpen ? '▾' : (isRtl ? '◂' : '▸');
        }
        if (isOpen && shouldScroll && typeof window !== 'undefined' && window.innerWidth < 768) {
          try {
            setTimeout(() => {
              const bodyRect = typeof body.getBoundingClientRect === 'function' ? body.getBoundingClientRect() : null;
              const secRect = typeof section.getBoundingClientRect === 'function' ? section.getBoundingClientRect() : null;
              if (bodyRect && secRect) {
                if (secRect.bottom > bodyRect.bottom) {
                  body.scrollTop += (secRect.bottom - bodyRect.bottom + 8);
                } else if (secRect.top < bodyRect.top) {
                  body.scrollTop -= (bodyRect.top - secRect.top + 8);
                }
              }
            }, 40);
          } catch (_) {}
        }
      });
    },

    buildPillRow: function (icon, title, subtitle, buttons) {
      const wrap = makeEl('div', 'p-3 rounded-xl bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 space-y-2');
      const top = makeEl('div', 'flex items-center justify-between gap-2');
      const left = makeEl('div', 'flex items-center gap-2 min-w-0');
      left.appendChild(makeEl('span', 'text-sm shrink-0', icon));
      const labels = makeEl('div', 'min-w-0');
      labels.appendChild(makeEl('div', 'text-xs font-bold text-slate-800 dark:text-slate-100 truncate', title));
      if (subtitle) labels.appendChild(makeEl('div', 'text-[10px] text-slate-500 dark:text-slate-400 truncate', subtitle));
      left.appendChild(labels);
      top.appendChild(left);
      wrap.appendChild(top);

      const pillGroup = makeEl(
        'div',
        'grid gap-1.5 bg-slate-200/70 dark:bg-slate-900/80 p-1 rounded-xl ' +
        (buttons.length >= 4 ? 'grid-cols-2 sm:grid-cols-4' : '')
      );
      if (buttons.length < 4) {
        pillGroup.style.gridTemplateColumns = `repeat(${buttons.length}, minmax(0, 1fr))`;
      }
      buttons.forEach(cfg => {
        const b = makeEl(
          'button',
          'min-h-[34px] px-2 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer truncate ' +
          (cfg.active
            ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-blue-300 shadow-xs'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'),
          cfg.label
        );
        b.type = 'button';
        if (cfg.id) b.id = cfg.id;
        if (cfg.dataAttr) {
          Object.keys(cfg.dataAttr).forEach(k => b.setAttribute(k, cfg.dataAttr[k]));
        }
        b.addEventListener('click', function (e) {
          e.stopPropagation();
          cfg.onClick();
        });
        pillGroup.appendChild(b);
      });
      wrap.appendChild(pillGroup);
      return wrap;
    },

    buildSwitchRow: function (icon, title, subtitle, checked, onChange, rowAttrs) {
      const btn = makeEl(
        'button',
        'w-full min-h-[48px] p-3 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/80 flex items-center justify-between gap-2.5 text-start cursor-pointer transition'
      );
      btn.type = 'button';
      btn.setAttribute('role', 'switch');
      btn.setAttribute('aria-checked', checked ? 'true' : 'false');
      if (rowAttrs) {
        Object.keys(rowAttrs).forEach(k => btn.setAttribute(k, rowAttrs[k]));
      }

      const left = makeEl('div', 'flex items-center gap-2.5 min-w-0 flex-1');
      left.appendChild(makeEl('span', 'text-base shrink-0', icon));
      const textWrap = makeEl('div', 'min-w-0');
      textWrap.appendChild(makeEl('div', 'text-xs font-bold text-slate-800 dark:text-slate-100 truncate', title));
      if (subtitle) textWrap.appendChild(makeEl('div', 'text-[10px] text-slate-500 dark:text-slate-400 truncate', subtitle));
      left.appendChild(textWrap);

      const track = makeEl(
        'span',
        'relative inline-flex items-center w-10 h-5 rounded-full transition-colors shrink-0 ' +
        (checked ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700')
      );
      track.setAttribute('data-switch-track', 'true');
      const knob = makeEl(
        'span',
        'inline-block w-4 h-4 rounded-full bg-white shadow-xs transition-transform ' +
        (checked
          ? (ForecasterI18n.isRtl() ? '-translate-x-5' : 'translate-x-5')
          : (ForecasterI18n.isRtl() ? '-translate-x-0.5' : 'translate-x-0.5'))
      );
      knob.setAttribute('data-switch-knob', 'true');
      track.appendChild(knob);

      btn.appendChild(left);
      btn.appendChild(track);
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        onChange();
      });
      return btn;
    },

    buildActionRow: function (icon, title, subtitle, badgeText, onClick, opts) {
      const options = opts || {};
      const btn = makeEl(
        'button',
        'w-full min-h-[48px] p-3 rounded-xl flex items-center justify-between gap-2.5 text-start cursor-pointer transition ' +
        (options.danger
          ? 'hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400'
          : options.highlight
            ? 'hover:bg-purple-50 dark:hover:bg-purple-950/40 text-purple-700 dark:text-purple-300'
            : 'hover:bg-slate-100 dark:hover:bg-slate-800/80 text-slate-800 dark:text-slate-100')
      );
      btn.type = 'button';
      if (options.id) btn.id = options.id;

      const left = makeEl('div', 'flex items-center gap-2.5 min-w-0 flex-1');
      left.appendChild(makeEl('span', 'text-base shrink-0', icon));
      const textWrap = makeEl('div', 'min-w-0');
      textWrap.appendChild(makeEl('div', 'text-xs font-bold truncate', title));
      if (subtitle) {
        textWrap.appendChild(
          makeEl(
            'div',
            'text-[10px] truncate ' + (options.danger ? 'text-rose-500/80 dark:text-rose-400/80' : 'text-slate-500 dark:text-slate-400'),
            subtitle
          )
        );
      }
      left.appendChild(textWrap);
      btn.appendChild(left);

      if (badgeText) {
        btn.appendChild(
          makeEl(
            'span',
            'px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 ' +
            (options.danger
              ? 'bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'),
            badgeText
          )
        );
      }

      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (!options.keepOpen) {
          ForecasterSettings.closeDropdown();
        }
        onClick();
      });
      return btn;
    },

    renderAccordion: function () {
      if (!hasDoc()) return;
      const container = document.getElementById('settings-accordion-body');
      if (!container) return;

      ForecasterI18n.applyDocumentDirection();
      const isAr = ForecasterI18n.isRtl();
      const caps = this.getRoleCapabilities();
      const cats = this.getCategoriesSpec().filter(c => c.visible);

      if (this._openCategoryId && !cats.some(c => c.id === this._openCategoryId)) {
        this._openCategoryId = 'general';
      }

      const frag = document.createDocumentFragment();
      const themeMode = (typeof window !== 'undefined' && typeof window.getThemeMode === 'function')
        ? window.getThemeMode()
        : (document.documentElement.classList.contains('dark') ? 'dark' : 'light');
      const currentLang = ForecasterI18n.getLang();
      const isMasked = ForecasterPrivacy.isMasked();
      const thresholds = this.getAlertThresholds();
      const activePropRole = (typeof window !== 'undefined' && typeof window.getPropertyRole === 'function')
        ? window.getPropertyRole()
        : 'tenant';
      const activePresetId = ForecasterPresets.getCurrentId();
      const modules = ForecasterModules.getModules();

      cats.forEach(cat => {
        const isOpen = cat.id === this._openCategoryId;
        const sectionWrap = makeEl(
          'div',
          cat.separated ? 'pt-2 mt-2 border-t-2 border-purple-200 dark:border-purple-800/80' : ''
        );
        sectionWrap.setAttribute('data-settings-cat', cat.id);

        const card = makeEl(
          'div',
          `rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-slate-900/90 overflow-hidden border-s-4 ${cat.accent}`
        );

        const trigger = makeEl(
          'button',
          'w-full min-h-[48px] p-3 flex items-center justify-between gap-2.5 text-start hover:bg-slate-50 dark:hover:bg-slate-800/70 transition cursor-pointer'
        );
        trigger.type = 'button';
        trigger.setAttribute('data-settings-trigger', cat.id);
        trigger.setAttribute('aria-expanded', isOpen ? 'true' : 'false');

        const left = makeEl('div', 'flex items-center gap-2.5 min-w-0 flex-1');
        left.appendChild(makeEl('span', `w-8 h-8 rounded-xl flex items-center justify-center shrink-0 text-sm ${cat.badgeBg}`, cat.icon));
        const titles = makeEl('div', 'min-w-0');
        titles.appendChild(makeEl('div', 'text-xs font-extrabold text-slate-900 dark:text-white truncate', cat.title));
        titles.appendChild(makeEl('div', 'text-[10px] text-slate-500 dark:text-slate-400 truncate', cat.subtitle));
        left.appendChild(titles);

        const chevron = makeEl(
          'span',
          'text-xs font-black text-slate-400 dark:text-slate-500 w-5 text-center shrink-0 transition-transform',
          isOpen ? '▾' : (isAr ? '◂' : '▸')
        );
        chevron.setAttribute('data-settings-chevron', 'true');

        trigger.appendChild(left);
        trigger.appendChild(chevron);
        trigger.addEventListener('click', function (e) {
          e.stopPropagation();
          ForecasterSettings.setOpenCategory(cat.id, true);
        });
        card.appendChild(trigger);

        const panel = makeEl(
          'div',
          'settings-accordion-body border-t border-slate-100 dark:border-slate-800 p-2 space-y-1.5 ' + (isOpen ? '' : 'hidden')
        );
        panel.setAttribute('data-settings-panel', cat.id);

        // Populate category items
        if (cat.id === 'general') {
          panel.appendChild(
            this.buildPillRow(
              '🌓',
              isAr ? 'وضع المظهر' : 'Theme Mode',
              isAr ? 'تبديل فوري دون إغلاق' : 'Light / Dark / System',
              [
                {
                  label: isAr ? 'فاتح' : 'Light',
                  active: themeMode === 'light',
                  dataAttr: { 'data-settings-theme-pill': 'light' },
                  onClick: () => { window.setThemeMode?.('light'); }
                },
                {
                  label: isAr ? 'داكن' : 'Dark',
                  active: themeMode === 'dark',
                  dataAttr: { 'data-settings-theme-pill': 'dark' },
                  onClick: () => { window.setThemeMode?.('dark'); }
                },
                {
                  label: isAr ? 'تلقائي' : 'System',
                  active: themeMode === 'system',
                  dataAttr: { 'data-settings-theme-pill': 'system' },
                  onClick: () => { window.setThemeMode?.('system'); }
                }
              ]
            )
          );

          panel.appendChild(
            this.buildPillRow(
              '🌐',
              isAr ? 'لغة الواجهة' : 'Language',
              isAr ? 'العربية (RTL) أو الإنجليزية' : 'English / Arabic (RTL)',
              [
                {
                  label: 'EN',
                  active: currentLang === 'en',
                  onClick: () => { ForecasterI18n.setLang('en'); }
                },
                {
                  label: 'عربي',
                  active: currentLang === 'ar',
                  onClick: () => { ForecasterI18n.setLang('ar'); }
                }
              ]
            )
          );

          panel.appendChild(
            this.buildSwitchRow(
              '🙈',
              isAr ? 'قناع الخصوصية' : 'Privacy Mask',
              isAr ? 'إخفاء الأرقام الحساسة (Alt+H)' : 'Blur Sensitive Numbers (Alt+H)',
              isMasked,
              () => { ForecasterPrivacy.toggle(); },
              { id: 'settings-acc-privacy-toggle' }
            )
          );

          // Inline Alert Thresholds editor
          const thBox = makeEl('div', 'p-3 rounded-xl bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 space-y-2');
          const thHeader = makeEl('div', 'flex items-center justify-between gap-2');
          const thLeft = makeEl('div', 'flex items-center gap-2 min-w-0');
          thLeft.appendChild(makeEl('span', 'text-sm shrink-0', '🔔'));
          const thLabels = makeEl('div', 'min-w-0');
          thLabels.appendChild(makeEl('div', 'text-xs font-bold text-slate-800 dark:text-slate-100', isAr ? 'حدود التنبيهات' : 'Alert Thresholds'));
          thLabels.appendChild(makeEl('div', 'text-[10px] text-slate-500 dark:text-slate-400', isAr ? 'أيام نفاد المخزون وتجديد العقود' : 'Low-stock days & rental renewal lead time'));
          thLeft.appendChild(thLabels);
          thHeader.appendChild(thLeft);
          thBox.appendChild(thHeader);

          const thGrid = makeEl('div', 'grid grid-cols-2 gap-2');
          const stockField = makeEl('label', 'block space-y-1');
          stockField.appendChild(makeEl('span', 'block text-[10px] font-bold text-slate-500 dark:text-slate-400', isAr ? 'أيام المخزون' : 'Low-stock days'));
          const stockInput = makeEl('input', 'w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white tabular-nums');
          stockInput.type = 'number';
          stockInput.min = '1';
          stockInput.max = '365';
          stockInput.id = 'settings-threshold-lowstock';
          stockInput.value = String(thresholds.lowStockDays);
          stockField.appendChild(stockInput);

          const rentalField = makeEl('label', 'block space-y-1');
          rentalField.appendChild(makeEl('span', 'block text-[10px] font-bold text-slate-500 dark:text-slate-400', isAr ? 'مهلة تجديد الإيجار' : 'Rental lead days'));
          const rentalInput = makeEl('input', 'w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white tabular-nums');
          rentalInput.type = 'number';
          rentalInput.min = '1';
          rentalInput.max = '365';
          rentalInput.id = 'settings-threshold-rental';
          rentalInput.value = String(thresholds.rentalRenewalDays);
          rentalField.appendChild(rentalInput);

          thGrid.appendChild(stockField);
          thGrid.appendChild(rentalField);
          thBox.appendChild(thGrid);

          const saveThBtn = makeEl('button', 'w-full min-h-[36px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold transition cursor-pointer', isAr ? 'حفظ حدود التنبيه' : 'Apply Thresholds');
          saveThBtn.type = 'button';
          saveThBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            ForecasterSettings.setAlertThresholds(stockInput.value, rentalInput.value);
          });
          thBox.appendChild(saveThBtn);
          panel.appendChild(thBox);
        } else if (cat.id === 'account') {
          panel.appendChild(
            this.buildActionRow(
              '📷',
              isAr ? 'تعديل الملف الشخصي والصورة' : 'Edit Profile & Avatar',
              caps.isLoggedIn ? (isAr ? 'الاسم، البريد، الصور الرمزية' : 'Name, email, avatar presets') : (isAr ? 'سجّل الدخول لتعديل حسابك' : 'Sign in to customize profile'),
              caps.isLoggedIn ? (isAr ? 'تعديل' : 'Edit') : (isAr ? 'دخول' : 'Sign In'),
              () => {
                if (caps.isLoggedIn && window.ForecasterAuth?.openEditProfileModal) {
                  window.ForecasterAuth.openEditProfileModal();
                } else {
                  window.ForecasterAuth?.openAuthModal?.('login');
                }
              }
            )
          );

          panel.appendChild(
            this.buildPillRow(
              '🏠',
              isAr ? 'دور الإيجار العقاري' : 'Property Rent Role',
              isAr ? 'تحديث تصنيف الإيجارات فوراً' : 'Tenant / Landlord / Both',
              [
                {
                  label: isAr ? 'مستأجر' : 'Tenant',
                  active: activePropRole === 'tenant',
                  dataAttr: { 'data-settings-proprole': 'tenant' },
                  onClick: () => { window.ForecasterAuth?.quickSetPropertyRole?.('tenant'); }
                },
                {
                  label: isAr ? 'مالك' : 'Landlord',
                  active: activePropRole === 'landlord',
                  dataAttr: { 'data-settings-proprole': 'landlord' },
                  onClick: () => { window.ForecasterAuth?.quickSetPropertyRole?.('landlord'); }
                },
                {
                  label: isAr ? 'كلاهما' : 'Both',
                  active: activePropRole === 'both',
                  dataAttr: { 'data-settings-proprole': 'both' },
                  onClick: () => { window.ForecasterAuth?.quickSetPropertyRole?.('both'); }
                }
              ]
            )
          );

          panel.appendChild(
            this.buildActionRow(
              '🔐',
              isAr ? 'تغيير كلمة المرور والأمان' : 'Change Password & Security',
              isAr ? 'تحديث كلمة مرور الحساب' : 'Update password & credentials',
              null,
              () => {
                if (caps.isLoggedIn && window.ForecasterAuth?.openChangePasswordModal) {
                  window.ForecasterAuth.openChangePasswordModal();
                } else {
                  window.ForecasterAuth?.openAuthModal?.('login');
                }
              }
            )
          );

          panel.appendChild(
            this.buildActionRow(
              '💎',
              isAr ? 'باقة الاشتراك' : 'Subscription Plan',
              isAr ? 'عرض الباقة الحالية أو الترقية' : 'View current tier / Upgrade',
              caps.user?.tier || (isAr ? 'عرض' : 'Plan'),
              () => { window.ForecasterSubscription?.openModal?.(); }
            )
          );

          panel.appendChild(
            this.buildActionRow(
              caps.isLoggedIn ? '🚪' : '🔓',
              caps.isLoggedIn ? (isAr ? 'تسجيل الخروج' : 'Sign Out') : (isAr ? 'تسجيل الدخول / إنشاء حساب' : 'Sign In / Register'),
              caps.isLoggedIn ? (isAr ? 'إنهاء الجلسة أو تبديل الحساب' : 'End session or switch account') : (isAr ? 'الوصول لمساحة العمل السحابية' : 'Access your workspace'),
              null,
              () => {
                if (caps.isLoggedIn) {
                  window.ForecasterAuth?.logout?.();
                } else {
                  window.ForecasterAuth?.openAuthModal?.('login');
                }
              },
              { id: 'settings-acc-signout-btn', danger: caps.isLoggedIn }
            )
          );
        } else if (cat.id === 'workspace') {
          panel.appendChild(
            this.buildPillRow(
              '🚀',
              isAr ? 'قوالب الأدوار الفورية' : '1-Step Role Presets',
              isAr ? 'تخصيص الشاشات بضغطة واحدة' : 'Personal, Landlord, Fleet, All-in-One',
              [
                {
                  label: isAr ? 'شخصي' : 'Personal',
                  active: activePresetId === 'personal',
                  dataAttr: { 'data-settings-preset-chip': 'personal' },
                  onClick: () => { ForecasterPresets.applyPreset('personal', { navigate: false }); }
                },
                {
                  label: isAr ? 'عقارات' : 'Landlord',
                  active: activePresetId === 'landlord',
                  dataAttr: { 'data-settings-preset-chip': 'landlord' },
                  onClick: () => { ForecasterPresets.applyPreset('landlord', { navigate: false }); }
                },
                {
                  label: isAr ? 'أسطول' : 'Fleet',
                  active: activePresetId === 'fleet',
                  dataAttr: { 'data-settings-preset-chip': 'fleet' },
                  onClick: () => { ForecasterPresets.applyPreset('fleet', { navigate: false }); }
                },
                {
                  label: isAr ? 'الكل' : 'All-in-One',
                  active: activePresetId === 'all_in_one',
                  dataAttr: { 'data-settings-preset-chip': 'all_in_one' },
                  onClick: () => { ForecasterPresets.applyPreset('all_in_one', { navigate: false }); }
                }
              ]
            )
          );

          const modCard = makeEl('div', 'p-2 rounded-xl bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 space-y-0.5');
          modCard.appendChild(makeEl('div', 'px-2 py-1 text-[10px] font-black uppercase tracking-wider text-slate-400', isAr ? '📦 تبديل الوحدات النشطة' : '📦 Toggle Active Modules'));
          [
            { key: 'rentals', icon: '🏠', label: isAr ? 'الإيجارات والعقود' : 'Rentals & Leases' },
            { key: 'vehicles', icon: '🚗', label: isAr ? 'المركبات والأسطول' : 'Vehicles & Fleet' },
            { key: 'spareparts', icon: '🧰', label: isAr ? 'قطع الغيار' : 'Spare Parts' }
          ].forEach(m => {
            modCard.appendChild(
              this.buildSwitchRow(m.icon, m.label, null, modules[m.key], () => { ForecasterModules.toggleModule(m.key); }, { 'data-settings-module-toggle': m.key })
            );
          });
          panel.appendChild(modCard);

          panel.appendChild(
            this.buildActionRow(
              '📦',
              isAr ? 'فتح المخزون والأدوية' : 'Open Inventory / Medicines',
              isAr ? 'الانتقال مباشرة لوحدة المخزون والصيدلية' : 'Navigate to Stock, Pharmacy & Expiry Guard',
              null,
              () => {
                if (typeof window.openInventoryAndMedicinesView === 'function') {
                  window.openInventoryAndMedicinesView();
                } else {
                  window.switchView?.('stock');
                }
              }
            )
          );

          panel.appendChild(
            this.buildActionRow(
              '👁️',
              isAr ? 'إظهار الدفعات المخفية' : 'Restore Hidden Batches',
              isAr ? 'فتح مدير العناصر المخفية' : 'Opens Hidden Items Manager',
              null,
              () => { window.openUnhideItemsModal?.(); }
            )
          );
        } else if (cat.id === 'finance') {
          panel.appendChild(
            this.buildActionRow(
              '🏦',
              isAr ? 'مدير حسابات الدفع' : 'Payment Accounts Manager',
              isAr ? 'البنوك والمحافظ النقدية والأرصدة' : 'Banks, Cash Wallets, General Balances',
              null,
              () => { window.switchView?.('accounts'); }
            )
          );
          panel.appendChild(
            this.buildActionRow(
              '🏷️',
              isAr ? 'الفئات المخصصة' : 'Custom Categories',
              isAr ? 'إدارة فئات المصروفات والدخل' : 'Manage Expense & Income categories',
              null,
              () => {
                window.switchView?.('transactions');
                setTimeout(() => {
                  if (typeof window.toggleCustomCategoryCreator === 'function') {
                    window.toggleCustomCategoryCreator(true);
                    document.getElementById('custom-category-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }
                }, 60);
              }
            )
          );
        } else if (cat.id === 'team') {
          panel.appendChild(
            this.buildActionRow(
              '🛡️',
              isAr ? 'تبديل مساحة العمل ودعوة الأعضاء' : 'Switch Workspace & Invite',
              isAr ? 'تبديل المنظمة أو دعوة مدير أو مساهم أو مشاهد' : 'Switch workspace or invite Manager, Contributor, or Viewer',
              null,
              () => { window.ForecasterAuth?.openSubUsersModal?.('access'); }
            )
          );
          panel.appendChild(
            this.buildActionRow(
              '👥',
              isAr ? 'أعضاء مساحة العمل الموثقين' : 'Verified Workspace Team',
              isAr ? 'عرض قائمة أعضاء organization_members' : 'View verified organization_members team list',
              null,
              () => { window.ForecasterAuth?.openSubUsersModal?.('list'); }
            )
          );
        } else if (cat.id === 'data') {
          panel.appendChild(
            this.buildActionRow(
              '🔒',
              isAr ? 'مزامنة GitHub المشفرة' : 'GitHub Encrypted Sync',
              isAr ? 'دفع وسحب مشفر AES-256-GCM' : 'AES-256-GCM Push / Pull',
              null,
              () => {
                if (window.ForecasterGitHubSync?.openModal) {
                  window.ForecasterGitHubSync.openModal();
                } else {
                  this.openModal('sync', 'github');
                }
              }
            )
          );

          // Export JSON + Excel XLSX quick action row
          const exportBox = makeEl('div', 'p-3 rounded-xl bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 space-y-2');
          const exHead = makeEl('div', 'flex items-center gap-2');
          exHead.appendChild(makeEl('span', 'text-base', '📥'));
          const exLbl = makeEl('div', 'min-w-0');
          exLbl.appendChild(makeEl('div', 'text-xs font-bold text-slate-800 dark:text-slate-100', isAr ? 'تصدير نسخة احتياطية' : 'Export Backup'));
          exLbl.appendChild(makeEl('div', 'text-[10px] text-slate-500 dark:text-slate-400', isAr ? 'لقطة JSON أو جدول Excel كامل' : 'Download JSON Snapshot or Full Excel XLSX'));
          exHead.appendChild(exLbl);
          exportBox.appendChild(exHead);

          const exBtns = makeEl('div', 'grid grid-cols-2 gap-2');
          const jsonBtn = makeEl('button', 'min-h-[40px] px-2.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-blue-500 text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer transition', isAr ? 'لقطة JSON' : 'JSON Snapshot');
          jsonBtn.type = 'button';
          jsonBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            ForecasterSettings.closeDropdown();
            window.downloadBackupJSON?.('all');
          });
          const xlsxBtn = makeEl('button', 'min-h-[40px] px-2.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer transition', isAr ? 'ملف Excel XLSX' : 'Excel XLSX');
          xlsxBtn.type = 'button';
          xlsxBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            ForecasterSettings.closeDropdown();
            window.exportToExcel?.();
          });
          exBtns.appendChild(jsonBtn);
          exBtns.appendChild(xlsxBtn);
          exportBox.appendChild(exBtns);
          panel.appendChild(exportBox);

          panel.appendChild(
            this.buildActionRow(
              '📤',
              isAr ? 'استعادة نسخة احتياطية' : 'Restore Backup',
              isAr ? 'دمج آمن ومنع التكرار' : 'Safe Merge & Deduplication',
              null,
              () => {
                const fileInput = document.getElementById('import-json-file');
                if (fileInput) {
                  fileInput.click();
                } else {
                  this.openModal('sync');
                }
              }
            )
          );

          if (caps.canResetWorkspace) {
            panel.appendChild(
              this.buildActionRow(
                '🗑️',
                isAr ? 'إعادة تعيين بيانات مساحة العمل' : 'Reset My Workspace Data',
                isAr ? 'يتطلب كتابة DELETE للتأكيد' : 'Requires typing DELETE to confirm',
                'DELETE',
                () => { window.confirmDeleteAllData?.(); },
                { danger: true }
              )
            );
          }
        } else if (cat.id === 'legal') {
          panel.appendChild(
            this.buildActionRow(
              '📜',
              isAr ? 'شروط الخدمة (نسخة تجريبية)' : 'Terms of Service (Beta)',
              null,
              null,
              () => { window.openLegalModal?.('terms', ForecasterI18n.getLang()); }
            )
          );
          panel.appendChild(
            this.buildActionRow(
              '🛡️',
              isAr ? 'سياسة الخصوصية (قانون 151/2020)' : 'Privacy Policy (Egypt PDPL)',
              null,
              null,
              () => { window.openLegalModal?.('privacy', ForecasterI18n.getLang()); }
            )
          );
          panel.appendChild(
            this.buildActionRow(
              '⚠️',
              isAr ? 'إخلاء المسؤولية الطبية والمالية' : 'Medical & Financial Disclaimers',
              null,
              null,
              () => { window.openLegalModal?.('disclaimers', ForecasterI18n.getLang()); }
            )
          );

          // Install App (PWA + Android WebAPK)
          const installBox = makeEl('div', 'p-3 rounded-xl bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 space-y-2');
          const instHead = makeEl('div', 'flex items-center gap-2');
          instHead.appendChild(makeEl('span', 'text-base', '📲'));
          const instLbl = makeEl('div', 'min-w-0');
          instLbl.appendChild(makeEl('div', 'text-xs font-bold text-slate-800 dark:text-slate-100', isAr ? 'تثبيت التطبيق' : 'Install App'));
          instLbl.appendChild(makeEl('div', 'text-[10px] text-slate-500 dark:text-slate-400', isAr ? 'تطبيق ويب PWA أو حزمة أندرويد' : 'PWA / Android WebAPK Guide'));
          instHead.appendChild(instLbl);
          installBox.appendChild(instHead);
          const instBtns = makeEl('div', 'grid grid-cols-2 gap-2');
          const pwaBtn = makeEl('button', 'min-h-[38px] px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold cursor-pointer transition', isAr ? 'تثبيت PWA' : 'Install PWA');
          pwaBtn.type = 'button';
          pwaBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            ForecasterSettings.closeDropdown();
            window.triggerPWAInstall?.();
          });
          const apkBtn = makeEl('button', 'min-h-[38px] px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer transition', isAr ? 'دليل Android APK' : 'Android WebAPK');
          apkBtn.type = 'button';
          apkBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            ForecasterSettings.closeDropdown();
            window.openAndroidAPKModal?.();
          });
          instBtns.appendChild(pwaBtn);
          instBtns.appendChild(apkBtn);
          installBox.appendChild(instBtns);
          panel.appendChild(installBox);

          panel.appendChild(
            this.buildActionRow(
              '🐛',
              isAr ? 'الإبلاغ عن خطأ / طلب ميزة' : 'Report Bug / Request Feature',
              isAr ? 'إرسال الملاحظات لفريق المراجعة' : 'Submit tester feedback directly',
              null,
              () => { window.ForecasterSupabase?.openFeedbackModal?.(); }
            )
          );
        } else if (cat.id === 'superadmin') {
          panel.appendChild(
            this.buildActionRow(
              '🛡️',
              isAr ? 'لوحة الإدارة الرئيسية' : 'Master Admin Suite',
              isAr ? 'المستخدمون، الإصدارات، الأعلام، SMTP' : 'Users, Releases, Feature Flags, SMTP',
              'SUPER',
              () => { window.ForecasterAuth?.openMainAdminPanel?.(); },
              { highlight: true }
            )
          );
          panel.appendChild(
            this.buildActionRow(
              '✨',
              isAr ? 'تحميل بيانات تجريبية عامة' : 'Load Generic Sample Data',
              isAr ? 'حقن بيانات اختبار شاملة' : 'Populate generic sample dataset',
              null,
              () => { window.loadGenericSampleData?.(); },
              { highlight: true }
            )
          );
          panel.appendChild(
            this.buildActionRow(
              '🔄',
              isAr ? 'تحديث بيئة الاختبار' : 'Refresh Sandbox',
              isAr ? 'إعادة تحميل البيئة المحلية' : 'Reload local sandbox environment',
              null,
              () => { window.confirmRefreshSandbox?.(); },
              { highlight: true }
            )
          );
        }

        card.appendChild(panel);
        sectionWrap.appendChild(card);
        frag.appendChild(sectionWrap);
      });

      container.replaceChildren(frag);
    },

    syncThemePills: function () {
      if (!hasDoc()) return;
      const mode = (typeof window !== 'undefined' && typeof window.getThemeMode === 'function')
        ? window.getThemeMode()
        : (document.documentElement.classList.contains('dark') ? 'dark' : 'light');
      document.querySelectorAll('[data-settings-theme-pill]').forEach(btn => {
        const active = btn.getAttribute('data-settings-theme-pill') === mode;
        btn.className = 'min-h-[34px] px-2 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer truncate ' +
          (active
            ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-blue-300 shadow-xs'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white');
      });
    },

    syncPrivacySwitch: function () {
      if (!hasDoc()) return;
      const btn = document.getElementById('settings-acc-privacy-toggle');
      if (!btn) return;
      const masked = ForecasterPrivacy.isMasked();
      btn.setAttribute('aria-checked', masked ? 'true' : 'false');
      const track = btn.querySelector('[data-switch-track]');
      const knob = btn.querySelector('[data-switch-knob]');
      const isRtl = ForecasterI18n.isRtl();
      if (track) {
        track.className = 'relative inline-flex items-center w-10 h-5 rounded-full transition-colors shrink-0 ' + (masked ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700');
      }
      if (knob) {
        knob.className = 'inline-block w-4 h-4 rounded-full bg-white shadow-xs transition-transform ' +
          (masked ? (isRtl ? '-translate-x-5' : 'translate-x-5') : (isRtl ? '-translate-x-0.5' : 'translate-x-0.5'));
      }
    },

    syncPropertyRolePills: function () {
      if (!hasDoc()) return;
      const role = (typeof window !== 'undefined' && typeof window.getPropertyRole === 'function')
        ? window.getPropertyRole()
        : 'tenant';
      document.querySelectorAll('[data-settings-proprole]').forEach(btn => {
        const active = btn.getAttribute('data-settings-proprole') === role;
        btn.className = 'min-h-[34px] px-2 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer truncate ' +
          (active
            ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-blue-300 shadow-xs'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white');
      });
    },

    syncPresetChips: function () {
      if (!hasDoc()) return;
      const presetId = ForecasterPresets.getCurrentId();
      document.querySelectorAll('[data-settings-preset-chip]').forEach(btn => {
        const active = btn.getAttribute('data-settings-preset-chip') === presetId;
        btn.className = 'min-h-[34px] px-2 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer truncate ' +
          (active
            ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-blue-300 shadow-xs'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white');
      });
    },

    syncModuleSwitches: function () {
      if (!hasDoc()) return;
      const mods = ForecasterModules.getModules();
      const isRtl = ForecasterI18n.isRtl();
      document.querySelectorAll('[data-settings-module-toggle]').forEach(btn => {
        const key = btn.getAttribute('data-settings-module-toggle');
        const active = !!mods[key];
        btn.setAttribute('aria-checked', active ? 'true' : 'false');
        const track = btn.querySelector('[data-switch-track]');
        const knob = btn.querySelector('[data-switch-knob]');
        if (track) {
          track.className = 'relative inline-flex items-center w-10 h-5 rounded-full transition-colors shrink-0 ' + (active ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700');
        }
        if (knob) {
          knob.className = 'inline-block w-4 h-4 rounded-full bg-white shadow-xs transition-transform ' +
            (active ? (isRtl ? '-translate-x-5' : 'translate-x-5') : (isRtl ? '-translate-x-0.5' : 'translate-x-0.5'));
        }
      });
    },

    mountSharedSyncPanel: function (target) {
      if (!hasDoc()) return;
      const shared = document.getElementById('shared-sync-backup-panel');
      if (!shared) return;
      const mountTarget = target === 'settings'
        ? document.getElementById('settings-pane-sync-mount')
        : document.getElementById('admin-tab-pane-sync');
      if (mountTarget && shared.parentElement !== mountTarget) {
        mountTarget.appendChild(shared);
      }
    },

    openSettingsDrawer: function (e) {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      this.openModal('general');
    },

    toggleDropdown: function (e) {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      if (!hasDoc()) return;
      const modal = document.getElementById('unified-settings-modal');
      if (modal && !modal.classList.contains('hidden') && modal.style.display !== 'none') {
        this.closeModal();
      } else {
        this.openModal('general');
      }
    },

    closeDropdown: function () {
      this.closeModal();
    },

    openModal: function (tab, focusTarget) {
      if (typeof window !== 'undefined') {
        try { window.ForecasterAuth?.closeProfileDropdown?.(); } catch (_) {}
        try { window.toggleMobileDrawer?.(false); } catch (_) {}
      }
      if (!hasDoc()) return;
      const modal = document.getElementById('unified-settings-modal');
      if (!modal) return;
      this.syncRoleVisibility();
      ForecasterPrivacy.syncHeaderButton();
      ForecasterPresets.syncPresetCardsUI();
      if (typeof window !== 'undefined' && window.ForecasterAuth && typeof window.ForecasterAuth.syncAuthFallbackUI === 'function') {
        try { window.ForecasterAuth.syncAuthFallbackUI(); } catch (_) {}
      }
      const canAccessAdminTab = hasAdminPanelAccessSafe();
      const targetTab = (tab === 'admin' && !canAccessAdminTab) ? 'general' : (tab || 'general');
      this.switchTab(targetTab);
      modal.classList.remove('hidden');
      modal.style.display = 'flex';
      document.body.classList.add('overflow-hidden');
      try { window.ForecasterAuth?.syncProfileMenuActiveState?.(); } catch (_) {}
      if (targetTab === 'sync' && focusTarget === 'github') {
        setTimeout(() => {
          document.getElementById('github-sync-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 50);
      }
    },

    closeModal: function () {
      if (!hasDoc()) return;
      const modal = document.getElementById('unified-settings-modal');
      if (modal) {
        modal.classList.add('hidden');
        modal.style.display = 'none';
      }
      document.body.classList.remove('overflow-hidden');
      try { window.ForecasterAuth?.syncProfileMenuActiveState?.(); } catch (_) {}
    },

    switchTab: function (tab) {
      if (!hasDoc()) return;
      const canAccessAdminTab = hasAdminPanelAccessSafe();
      const safeTab = (tab === 'admin' && !canAccessAdminTab) ? 'general' : (tab || 'general');
      if (safeTab === 'general') {
        this.renderAccordion();
      } else if (safeTab === 'presets') {
        if (window.ForecasterAuth && typeof window.ForecasterAuth.renderWorkspaceAccessControls === 'function') {
          window.ForecasterAuth.renderWorkspaceAccessControls();
        }
      } else if (safeTab === 'sync') {
        this.mountSharedSyncPanel('settings');
        if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.updateUI === 'function') {
          window.ForecasterCloudSync.updateUI(false);
        }
        if (window.ForecasterStorageUI && typeof window.ForecasterStorageUI.render === 'function') {
          window.ForecasterStorageUI.render();
        }
        if (window.ForecasterGitHubSync && typeof window.ForecasterGitHubSync.populateForm === 'function') {
          window.ForecasterGitHubSync.populateForm();
        }
      }
      ['general', 'presets', 'privacy', 'sync', 'legal', 'admin'].forEach(key => {
        const pane = document.getElementById(`settings-pane-${key}`);
        const btn = document.getElementById(`settings-tab-btn-${key}`);
        const active = key === safeTab;
        if (pane) pane.classList.toggle('hidden', !active);
        if (btn) {
          btn.classList.toggle('border-blue-600', active);
          btn.classList.toggle('text-blue-700', active);
          btn.classList.toggle('dark:text-blue-400', active);
          btn.classList.toggle('bg-white', active);
          btn.classList.toggle('dark:bg-slate-900', active);
          btn.classList.toggle('border-transparent', !active);
          btn.classList.toggle('text-slate-500', !active);
        }
      });
    },

    syncRoleVisibility: function () {
      if (!hasDoc()) return;
      const hasAdminAccess = hasAdminPanelAccessSafe();
      const isSuperAdmin = isSuperAdminSafe();
      const modalAdminTabBtn = document.getElementById('settings-tab-btn-admin');
      const modalAdminPane = document.getElementById('settings-pane-admin');
      if (modalAdminTabBtn) modalAdminTabBtn.classList.toggle('hidden', !hasAdminAccess);
      if (!hasAdminAccess && modalAdminPane) modalAdminPane.classList.add('hidden');
      this.renderAccordion();
    }
  };

  if (typeof window !== 'undefined') {
    window.ForecasterI18n = ForecasterI18n;
    window.ForecasterModules = ForecasterModules;
    window.ForecasterPrivacy = ForecasterPrivacy;
    window.ForecasterPresets = ForecasterPresets;
    window.ForecasterSettings = ForecasterSettings;

    if (typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', function (e) {
        if (!e) return;
        if (e.altKey && !e.ctrlKey && !e.metaKey && String(e.key || '').toLowerCase() === 'h') {
          e.preventDefault();
          ForecasterPrivacy.toggle();
        } else if (e.key === 'Escape') {
          ForecasterSettings.closeModal();
        }
      });

      window.addEventListener('storage', function (e) {
        if (!e) return;
        if (e.key === PRIVACY_KEY) {
          ForecasterPrivacy.syncHeaderButton();
          ForecasterPrivacy.applyMasking();
          ForecasterSettings.syncPrivacySwitch();
        } else if (e.key === PRESET_KEY) {
          ForecasterPresets.applyPreset(ForecasterPresets.getCurrentId(), { navigate: false, persist: false, silent: true });
        } else if (e.key === LANG_KEY) {
          ForecasterI18n.setLang(ForecasterI18n.getLang(), { silent: true });
        } else if (e.key === MODULES_KEY) {
          ForecasterModules.applyModuleVisibility();
          ForecasterSettings.syncModuleSwitches();
        }
      });
    }
  }

  if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', function () {
      ForecasterI18n.applyDocumentDirection();
      ForecasterPrivacy.syncHeaderButton();
      ForecasterPrivacy.applyMasking();
      ForecasterPresets.applyPreset(ForecasterPresets.getCurrentId(), { navigate: false, persist: false, silent: true, keepCustomModules: true });
      ForecasterSettings.syncRoleVisibility();
    });
  }
})();
