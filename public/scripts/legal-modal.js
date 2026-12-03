/**
 * ============================================================================
 * FORECASTER PRO - BILINGUAL LEGAL & COMPLIANCE CENTER MODAL (EN | عربي)
 * Terms of Service (Beta), Privacy Policy (Egypt PDPL 151/2020), Disclaimers
 * Operator: Peter Iskander | Location: Cairo, Egypt | Effective: Dec 3, 2026
 * ============================================================================
 */
(function () {
  'use strict';

  const LEGAL_CONTENT = {
    en: {
      dir: 'ltr',
      modalTitle: 'Legal & Compliance Center',
      operatorLine: 'Operator: Peter Iskander • Location: Cairo, Egypt • Effective Date: December 3, 2026',
      closeLabel: 'Close',
      tabs: {
        terms: 'Terms of Service (Beta)',
        privacy: 'Privacy Policy (PDPL 151/2020)',
        disclaimers: 'Medical, Financial & Property Disclaimers'
      },
      sections: {
        terms: {
          heading: 'Terms of Service (Beta Edition)',
          badge: 'Beta / Testing Phase',
          intro:
            'By accessing or using Forecaster Pro (operated individually by Peter Iskander in Cairo, Egypt, effective December 3, 2026), you agree to these Beta Terms of Service.',
          items: [
            {
              title: '1. Individual-Run Beta & Testing Phase',
              body:
                'Forecaster Pro is currently operated on an individual basis in an active Beta / Testing Phase. All modules are provided "as-is" and "as-available" for evaluation and personal organization. Features, calculation engines, schemas, and availability may change or be reset during testing.'
            },
            {
              title: '2. Preview-Only Subscription Tiers',
              body:
                'Displayed paid tiers (including Pro Household and Fleet & Landlord) are preview-only during the Beta / Testing Phase. Plan switches within the application are simulated for feature preview and testing only and do not represent binding commercial billing commitments.'
            },
            {
              title: '3. Data Ownership & User Backup Responsibility',
              body:
                'You retain full ownership and control of all financial, household, property, and vehicle records you enter. Because Forecaster Pro operates local-first and is in Beta, you are solely responsible for regularly exporting and safeguarding independent backups using the built-in JSON, Excel (XLSX), or encrypted GitHub backup tools.'
            },
            {
              title: '4. Prohibited Commercial Pharmacy Operation',
              body:
                'The Medication Safety & Expiry module is strictly limited to personal and household tracking. Operating a commercial pharmacy, retail drug dispensary, clinical inventory system, or regulated healthcare service on Forecaster Pro is strictly prohibited.'
            },
            {
              title: '5. Governing Law & Jurisdiction',
              body:
                'These Terms of Service and any disputes arising out of or relating to the use of Forecaster Pro are governed by and construed in accordance with the laws of the Arab Republic of Egypt, with competent courts in Cairo, Egypt having jurisdiction.'
            }
          ]
        },
        privacy: {
          heading: 'Privacy Policy (Egypt PDPL Law No. 151 of 2020)',
          badge: 'PDPL Compliant Notice',
          intro:
            'This Privacy Policy explains how Forecaster Pro (Controller: Peter Iskander, Cairo, Egypt; Effective Date: December 3, 2026) handles personal and sensitive data in alignment with Egyptian Personal Data Protection Law No. 151 of 2020.',
          items: [
            {
              title: '1. Local-First IndexedDB Storage & Optional Supabase Cloud Sync',
              body:
                'Forecaster Pro uses a Local-First architecture where your ledger, stock, vehicle, and rental data reside primarily in your browser’s IndexedDB and localStorage so you can work offline. Cloud synchronization via Supabase (PostgreSQL & Auth) is optional and activates only when you register, sign in, and sync.'
            },
            {
              title: '2. Cross-Border Cloud Hosting & Sensitive Health Data Consent',
              body:
                'When you enable cloud sync, your data is transmitted to and stored on cross-border cloud infrastructure hosted on servers located in the United States (US) and/or European Union (EU). Under Egyptian PDPL Law No. 151 of 2020, medication logs and health-related tracking entries constitute sensitive personal data. By checking the consent box on registration and choosing to sync medication logs, you provide explicit, informed consent for this cross-border hosting and processing solely to deliver your synchronization features.'
            },
            {
              title: '3. Zero-Knowledge AES-256-GCM Encryption for GitHub Sync',
              body:
                'If you configure GitHub repository backup sync, your backup payload is encrypted client-side using zero-knowledge AES-256-GCM authenticated encryption derived from your chosen passphrase before leaving your device. Neither the operator nor GitHub can decrypt or inspect your encrypted backup snapshots.'
            },
            {
              title: '4. Data Portability & Right to Erasure',
              body:
                'You may exercise your right to Data Portability at any time via the built-in JSON and Excel (XLSX) full-workspace export tools. You may exercise your Right to Erasure immediately using the built-in "Delete All Database Input" action in your account menu to wipe local and synced workspace records, or by contacting the operator for full account removal.'
            }
          ]
        },
        disclaimers: {
          heading: 'Medical, Financial & Property Disclaimers',
          badge: 'Important Safety Notices',
          intro:
            'Effective December 3, 2026 — Operator: Peter Iskander (Cairo, Egypt). Please review these module-specific limitations carefully before relying on any output from Forecaster Pro.',
          items: [
            {
              title: '1. Medical & Medication Tracking Disclaimer',
              body:
                'The Medication Safety & Expiry Dashboard is a personal inventory and reminder tool only. It does NOT provide medical, clinical, diagnostic, or pharmaceutical advice, dosage recommendations, or drug-interaction screening. Always consult a licensed physician or pharmacist and always verify physical medication packaging, printed labels, and expiry dates before taking or administering any medication.'
            },
            {
              title: '2. Financial & Forecasting Disclaimer',
              body:
                'All budgets, depletion projections, cash-flow summaries, and savings/ROI metrics generated by Forecaster Pro are automated mathematical estimates derived solely from user-entered numbers. They do NOT constitute licensed financial, investment, accounting, or tax advice. Forecaster Pro has no bank integration and performs no direct bank execution, fund transfers, or payment clearing.'
            },
            {
              title: '3. Property, Receipts & Vehicle Fleet Disclaimer',
              body:
                'Bilingual receipts, rental contract logs, and lease templates generated in Forecaster Pro are administrative records only. They are NOT ITIDA-certified electronic signatures and NOT official Egyptian Tax Authority (ETA) electronic receipts under Egyptian Law No. 15 of 2004, nor do they replace notarized or stamped legal lease agreements. Vehicle odometer intervals and maintenance alerts are estimates only—always follow your vehicle manufacturer’s service schedule and qualified mechanic inspections.'
            }
          ]
        }
      }
    },
    ar: {
      dir: 'rtl',
      modalTitle: 'مركز الشؤون القانونية والامتثال',
      operatorLine: 'المشغّل: بيتر إسكندر • الموقع: القاهرة، مصر • تاريخ السريان: ٣ ديسمبر ٢٠٢٦',
      closeLabel: 'إغلاق',
      tabs: {
        terms: 'شروط الخدمة (نسخة تجريبية)',
        privacy: 'سياسة الخصوصية (قانون ١٥١ لسنة ٢٠٢٠)',
        disclaimers: 'إخلاء المسؤولية الطبية والمالية والعقارية'
      },
      sections: {
        terms: {
          heading: 'شروط الخدمة (النسخة التجريبية Beta)',
          badge: 'مرحلة الاختبار التجريبي',
          intro:
            'باستخدامك لتطبيق Forecaster Pro (المُدار بشكل فردي بواسطة بيتر إسكندر، القاهرة، مصر، اعتباراً من ٣ ديسمبر ٢٠٢٦)، فإنك توافق على شروط الخدمة التجريبية التالية.',
          items: [
            {
              title: '١. مرحلة التشغيل الفردي والاختبار التجريبي (Beta)',
              body:
                'يُدار تطبيق Forecaster Pro حالياً بشكل فردي ضمن مرحلة الاختبار التجريبي (Beta). تُقدَّم جميع الأدوات والوحدات "كما هي" و"حسب التوافر" لأغراض التقييم والتنظيم الشخصي، وقد تخضع الميزات أو واجهات البيانات للتعديل أو التحديث أثناء فترة الاختبار.'
            },
            {
              title: '٢. الباقات المدفوعة للمعاينة فقط',
              body:
                'تُعد الباقات المدفوعة المعروضة (مثل باقة الأسرة الاحترافية Pro Household وباقة الأساطيل والمُلّاك Fleet & Landlord) باقات للمعاينة والاختبار فقط خلال المرحلة التجريبية، ولا تمثل التزاماً تجارياً أو فواتير مالية فعلية أثناء فترة الاختبار.'
            },
            {
              title: '٣. ملكية البيانات ومسؤولية النسخ الاحتياطي',
              body:
                'يحتفظ المستخدم بالملكية الكاملة لجميع البيانات المالية والعقارية والشخصية المُدخلة. ونظراً لاعتماد التطبيق على التخزين المحلي أولاً ولكونه في المرحلة التجريبية، تقع على عاتق المستخدم وحده مسؤولية تصدير وحفظ نسخ احتياطية دورية عبر ملفات JSON أو Excel (XLSX) أو مزامنة GitHub المشفرة.'
            },
            {
              title: '٤. حظر التشغيل التجاري للصيدليات',
              body:
                'تُخصص وحدة متابعة الأدوية وتواريخ الصلاحية للاستخدام الشخصي والمنزلي فقط. يُحظر تماماً استخدام التطبيق لتشغيل صيدلية تجارية أو صرف أدوية للجمهور أو إدارة مخزون طبي أو سريري خاضع للرقابة.'
            },
            {
              title: '٥. القانون الواجب التطبيق والاختصاص القضائي',
              body:
                'تخضع شروط الخدمة هذه وتُفسر وفقاً لقوانين جمهورية مصر العربية، وتختص محاكم القاهرة، مصر بالنظر في أي نزاع قد ينشأ عنها.'
            }
          ]
        },
        privacy: {
          heading: 'سياسة الخصوصية (قانون حماية البيانات الشخصية المصري رقم ١٥١ لسنة ٢٠٢٠)',
          badge: 'إفصاح الامتثال القانوني',
          intro:
            'توضح سياسة الخصوصية هذه كيفية تعامل Forecaster Pro (مراقب البيانات: بيتر إسكندر، القاهرة، مصر؛ تاريخ السريان: ٣ ديسمبر ٢٠٢٦) مع البيانات الشخصية والحساسة وفقاً لأحكام قانون حماية البيانات الشخصية المصري رقم ١٥١ لسنة ٢٠٢٠.',
          items: [
            {
              title: '١. التخزين المحلي أولاً (IndexedDB) والمزامنة السحابية الاختيارية (Supabase)',
              body:
                'يعتمد التطبيق على معمارية "المحلي أولاً" حيث تُحفظ السجلات والمخزون والمركبات والعقود أساساً داخل قاعدة البيانات المحلية بالمتصفح (IndexedDB و localStorage) للعمل دون إنترنت. أما المزامنة السحابية عبر Supabase فهي اختيارية وتُفعَّل فقط عند إنشاء حساب وتسجيل الدخول والمزامنة.'
            },
            {
              title: '٢. الاستضافة السحابية العابرة للحدود والموافقة على البيانات الصحية الحساسة',
              body:
                'عند تفعيل المزامنة السحابية عبر Supabase، يتم نقل بياناتك واستضافتها على خوادم سحابية خارج جمهورية مصر العربية (في الولايات المتحدة و/أو الاتحاد الأوروبي). وبموجب قانون حماية البيانات الشخصية المصري رقم ١٥١ لسنة ٢٠٢٠، تُعد سجلات الأدوية والمتابعة الصحية بيانات شخصية حساسة؛ وبموافقتك على مربع الإقرار عند التسجيل واختيارك مزامنة هذه السجلات، فإنك تمنح موافقة صريحة ومستنيرة على معالجة هذه البيانات ونقلها عبر الحدود حصراً لتقديم خدمة المزامنة التي طلبتها.'
            },
            {
              title: '٣. التشفير الصفري (Zero-Knowledge AES-256-GCM) لمزامنة GitHub',
              body:
                'عند استخدام مزامنة النسخ الاحتياطي عبر GitHub، يتم تشفير النسخة الاحتياطية محلياً على جهازك قبل إرسالها باستخدام تشفير AES-256-GCM المعتمد على عبارة المرور الخاصة بك (Zero-Knowledge). لا يملك المشغّل أو منصة GitHub أي إمكانية للوصول إلى مفتاح التشفير أو قراءة محتوى النسخ المشفرة.'
            },
            {
              title: '٤. الحق في نقل البيانات والحق في المحو',
              body:
                'يمكنك ممارسة حقك في نقل البيانات في أي وقت عبر أدوات التصدير المدمجة بصيغتي JSON و Excel (XLSX). كما يمكنك ممارسة حقك في محو البيانات فوراً عبر خيار "Delete All Database Input" في قائمة الحساب لحذف كافة البيانات المحلية والمتزامنة، أو بطلب حذف الحساب بالكامل من المشغّل.'
            }
          ]
        },
        disclaimers: {
          heading: 'إخلاء المسؤولية الطبية والمالية والعقارية',
          badge: 'تنبيهات سلامة هامة',
          intro:
            'تاريخ السريان: ٣ ديسمبر ٢٠٢٦ — المشغّل: بيتر إسكندر (القاهرة، مصر). يرجى قراءة حدود المسؤولية التالية بعناية قبل الاعتماد على أي مخرجات من التطبيق.',
          items: [
            {
              title: '١. إخلاء المسؤولية الطبية والدوائية',
              body:
                'تُعد لوحة سلامة الأدوية وتواريخ الصلاحية أداة شخصية للتنظيم والتذكير فقط، ولا تُقدم بأي حال من الأحوال استشارات طبية أو صيدلانية أو تشخيصاً أو توصيات جرعات أو فحصاً للتفاعلات الدوائية. يجب دائماً استشارة الطبيب أو الصيدلي المختص والتحقق من العبوة الفعلية والملصق وتاريخ الصلاحية المطبوع قبل تناول أو إعطاء أي دواء.'
            },
            {
              title: '٢. إخلاء المسؤولية المالية والضريبية',
              body:
                'جميع الميزانيات وتوقعات الاستهلاك والملخصات المالية ومؤشرات العائد هي تقديرات حسابية آلية تعتمد كلياً على البيانات التي يدخلها المستخدم، ولا تُعد استشارات مالية أو استثمارية أو محاسبية أو ضريبية مرخصة. لا يرتبط التطبيق بأي تنفيذ بنكي مباشر ولا يجري أي تحويلات مالية.'
            },
            {
              title: '٣. إخلاء المسؤولية العقارية وإيصالات الإيجار والمركبات',
              body:
                'الإيصالات ثنائية اللغة وسجلات العقود وقوالب الإيجار المُنشأة عبر التطبيق هي سجلات إدارية تنظيمية فقط، ولا تُعد توقيعاً إلكترونياً معتمداً من هيئة تنمية صناعة تكنولوجيا المعلومات (ITIDA) ولا إيصالات إلكترونية رسمية صادرة عن مصلحة الضرائب المصرية (ETA) وفقاً للقانون المصري رقم ١٥ لسنة ٢٠٠٤، كما لا تغني عن عقود الإيجار القانونية الموثقة أو المدموغة. تنبيهات صيانة المركبات وعداد المسافات هي تقديرات استرشادية فقط ويجب اتباع دليل الشركة المصنّعة والفحص الفني المعتمد.'
            }
          ]
        }
      }
    }
  };

  const state = {
    tab: 'terms',
    lang: 'en'
  };

  function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function ensureModalElement() {
    let modal = document.getElementById('legal-modal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'legal-modal';
    modal.className =
      'hidden fixed inset-0 z-[160] overflow-y-auto bg-slate-950/80 backdrop-blur-sm p-3 sm:p-6 flex items-center justify-center';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'legal-modal-title');
    modal.style.display = 'none';
    modal.addEventListener('click', function (e) {
      if (e.target === modal) window.LegalModal.close();
    });

    const card = makeEl(
      'div',
      'w-full max-w-3xl bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden my-auto flex flex-col max-h-[90vh]'
    );
    card.id = 'legal-modal-card';
    card.addEventListener('click', function (e) {
      e.stopPropagation();
    });

    // Header
    const header = makeEl(
      'div',
      'px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 flex flex-wrap items-start justify-between gap-3 shrink-0'
    );
    const titleWrap = makeEl('div', 'space-y-1 min-w-0 flex-1');
    const titleEl = makeEl('h3', 'text-base sm:text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2');
    titleEl.id = 'legal-modal-title';
    const metaEl = makeEl('p', 'text-[11px] font-medium text-slate-500 dark:text-slate-400');
    metaEl.id = 'legal-modal-meta';
    titleWrap.appendChild(titleEl);
    titleWrap.appendChild(metaEl);

    const headerActions = makeEl('div', 'flex items-center gap-2 shrink-0');

    // EN | عربي Toggle
    const langWrap = makeEl(
      'div',
      'inline-flex items-center p-0.5 rounded-xl bg-slate-200/80 dark:bg-slate-800 border border-slate-300/70 dark:border-slate-700'
    );
    langWrap.setAttribute('role', 'group');
    langWrap.setAttribute('aria-label', 'Language toggle');

    const btnEn = makeEl('button', 'px-2.5 py-1 rounded-lg text-xs font-extrabold transition cursor-pointer', 'EN');
    btnEn.type = 'button';
    btnEn.id = 'legal-lang-en';
    btnEn.addEventListener('click', function () {
      window.LegalModal.setLang('en');
    });

    const btnAr = makeEl('button', 'px-2.5 py-1 rounded-lg text-xs font-extrabold transition cursor-pointer', 'عربي');
    btnAr.type = 'button';
    btnAr.id = 'legal-lang-ar';
    btnAr.addEventListener('click', function () {
      window.LegalModal.setLang('ar');
    });

    langWrap.appendChild(btnEn);
    langWrap.appendChild(btnAr);

    const closeBtn = makeEl(
      'button',
      'w-8 h-8 rounded-xl bg-slate-200/70 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 text-lg leading-none flex items-center justify-center cursor-pointer transition',
      '×'
    );
    closeBtn.type = 'button';
    closeBtn.id = 'legal-modal-close-btn';
    closeBtn.setAttribute('aria-label', 'Close legal modal');
    closeBtn.addEventListener('click', function () {
      window.LegalModal.close();
    });

    headerActions.appendChild(langWrap);
    headerActions.appendChild(closeBtn);
    header.appendChild(titleWrap);
    header.appendChild(headerActions);

    // Tabs Bar
    const tabsBar = makeEl(
      'div',
      'px-5 sm:px-6 pt-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-1.5 bg-white dark:bg-slate-900 shrink-0'
    );
    tabsBar.id = 'legal-modal-tabs';
    ['terms', 'privacy', 'disclaimers'].forEach(function (tabKey) {
      const btn = makeEl('button', 'px-3 py-2 text-xs font-bold border-b-2 transition cursor-pointer whitespace-nowrap');
      btn.type = 'button';
      btn.id = 'legal-tab-' + tabKey;
      btn.dataset.legalTab = tabKey;
      btn.addEventListener('click', function () {
        window.LegalModal.setTab(tabKey);
      });
      tabsBar.appendChild(btn);
    });

    // Body
    const body = makeEl('div', 'p-5 sm:p-6 overflow-y-auto custom-scrollbar space-y-4 text-slate-700 dark:text-slate-300 flex-1');
    body.id = 'legal-modal-body';

    // Footer
    const footer = makeEl(
      'div',
      'px-5 sm:px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex items-center justify-between gap-3 shrink-0'
    );
    const footerNote = makeEl(
      'span',
      'text-[11px] font-semibold text-slate-500 dark:text-slate-400',
      'Forecaster Pro • Cairo, Egypt'
    );
    footerNote.id = 'legal-modal-footer-note';
    const footerCloseBtn = makeEl(
      'button',
      'px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition cursor-pointer',
      'Close'
    );
    footerCloseBtn.type = 'button';
    footerCloseBtn.id = 'legal-modal-footer-close';
    footerCloseBtn.addEventListener('click', function () {
      window.LegalModal.close();
    });
    footer.appendChild(footerNote);
    footer.appendChild(footerCloseBtn);

    card.appendChild(header);
    card.appendChild(tabsBar);
    card.appendChild(body);
    card.appendChild(footer);
    modal.appendChild(card);
    document.body.appendChild(modal);

    return modal;
  }

  function render() {
    const modal = ensureModalElement();
    const copy = LEGAL_CONTENT[state.lang] || LEGAL_CONTENT.en;
    const card = document.getElementById('legal-modal-card');
    if (card) {
      card.setAttribute('dir', copy.dir);
    }

    const titleEl = document.getElementById('legal-modal-title');
    if (titleEl) {
      titleEl.textContent = (state.lang === 'ar' ? '⚖️ ' : '⚖️ ') + copy.modalTitle;
    }
    const metaEl = document.getElementById('legal-modal-meta');
    if (metaEl) metaEl.textContent = copy.operatorLine;

    const footerClose = document.getElementById('legal-modal-footer-close');
    if (footerClose) footerClose.textContent = copy.closeLabel;

    const footerNote = document.getElementById('legal-modal-footer-note');
    if (footerNote) {
      footerNote.textContent =
        state.lang === 'ar'
          ? 'Forecaster Pro • القاهرة، جمهورية مصر العربية'
          : 'Forecaster Pro • Cairo, Arab Republic of Egypt';
    }

    const btnEn = document.getElementById('legal-lang-en');
    const btnAr = document.getElementById('legal-lang-ar');
    const activeLangCls =
      'px-2.5 py-1 rounded-lg text-xs font-extrabold transition cursor-pointer bg-blue-600 text-white shadow-xs';
    const inactiveLangCls =
      'px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white';
    if (btnEn) btnEn.className = state.lang === 'en' ? activeLangCls : inactiveLangCls;
    if (btnAr) btnAr.className = state.lang === 'ar' ? activeLangCls : inactiveLangCls;

    ['terms', 'privacy', 'disclaimers'].forEach(function (tabKey) {
      const tabBtn = document.getElementById('legal-tab-' + tabKey);
      if (!tabBtn) return;
      tabBtn.textContent = copy.tabs[tabKey];
      const isActive = state.tab === tabKey;
      tabBtn.className = isActive
        ? 'px-3 py-2 text-xs font-extrabold border-b-2 border-blue-600 text-blue-600 dark:text-blue-400 transition cursor-pointer whitespace-nowrap'
        : 'px-3 py-2 text-xs font-semibold border-b-2 border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition cursor-pointer whitespace-nowrap';
    });

    const body = document.getElementById('legal-modal-body');
    if (!body) return;
    const section = copy.sections[state.tab] || copy.sections.terms;
    body.replaceChildren();

    const sectionHeader = makeEl('div', 'flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800');
    const heading = makeEl('h4', 'text-sm sm:text-base font-extrabold text-slate-900 dark:text-white', section.heading);
    const badge = makeEl(
      'span',
      'inline-flex items-center px-2.5 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800',
      section.badge
    );
    sectionHeader.appendChild(heading);
    sectionHeader.appendChild(badge);
    body.appendChild(sectionHeader);

    const intro = makeEl(
      'p',
      'text-xs sm:text-[13px] leading-relaxed text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 rounded-2xl p-3.5',
      section.intro
    );
    body.appendChild(intro);

    const list = makeEl('div', 'space-y-3');
    section.items.forEach(function (item) {
      const cardItem = makeEl(
        'div',
        'p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 space-y-1.5'
      );
      const itemTitle = makeEl('h5', 'text-xs sm:text-sm font-bold text-slate-900 dark:text-white', item.title);
      const itemBody = makeEl('p', 'text-xs leading-relaxed text-slate-600 dark:text-slate-300', item.body);
      cardItem.appendChild(itemTitle);
      cardItem.appendChild(itemBody);
      list.appendChild(cardItem);
    });
    body.appendChild(list);
  }

  function normalizeTab(tab) {
    const t = String(tab || 'terms').toLowerCase();
    if (t === 'privacy' || t === 'pdpl') return 'privacy';
    if (t === 'disclaimers' || t === 'disclaimer' || t === 'safety') return 'disclaimers';
    return 'terms';
  }

  window.LegalModal = {
    open: function (tab, lang) {
      if (tab) state.tab = normalizeTab(tab);
      if (lang === 'en' || lang === 'ar') state.lang = lang;
      const modal = ensureModalElement();
      render();
      modal.classList.remove('hidden');
      modal.style.display = 'flex';
      try {
        const body = document.getElementById('legal-modal-body');
        if (body) body.scrollTop = 0;
      } catch (_) {}
    },
    close: function () {
      const modal = document.getElementById('legal-modal');
      if (!modal) return;
      modal.classList.add('hidden');
      modal.style.display = 'none';
    },
    setTab: function (tab) {
      state.tab = normalizeTab(tab);
      render();
      try {
        const body = document.getElementById('legal-modal-body');
        if (body) body.scrollTop = 0;
      } catch (_) {}
    },
    setLang: function (lang) {
      state.lang = lang === 'ar' ? 'ar' : 'en';
      render();
    }
  };

  window.openLegalModal = function (tab, lang) {
    window.LegalModal.open(tab, lang);
  };

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      const modal = document.getElementById('legal-modal');
      if (modal && !modal.classList.contains('hidden')) {
        window.LegalModal.close();
      }
    }
  });
})();
