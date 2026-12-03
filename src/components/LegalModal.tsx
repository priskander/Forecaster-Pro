import React, { useEffect, useState } from 'react';
import { Scale, X } from 'lucide-react';

export type LegalTab = 'terms' | 'privacy' | 'disclaimers';
export type LegalLang = 'en' | 'ar';

interface LegalModalProps {
  open: boolean;
  initialTab?: LegalTab;
  onClose: () => void;
}

const LEGAL_COPY: Record<
  LegalLang,
  {
    dir: 'ltr' | 'rtl';
    modalTitle: string;
    operatorLine: string;
    closeLabel: string;
    footerNote: string;
    tabs: Record<LegalTab, string>;
    sections: Record<
      LegalTab,
      {
        heading: string;
        badge: string;
        intro: string;
        items: Array<{ title: string; body: string }>;
      }
    >;
  }
> = {
  en: {
    dir: 'ltr',
    modalTitle: 'Legal & Compliance Center',
    operatorLine: 'Operator: Peter Iskander • Location: Cairo, Egypt • Effective Date: December 3, 2026',
    closeLabel: 'Close',
    footerNote: 'Forecaster Pro • Cairo, Arab Republic of Egypt',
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
    footerNote: 'Forecaster Pro • القاهرة، جمهورية مصر العربية',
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

export const LegalModal: React.FC<LegalModalProps> = ({ open, initialTab = 'terms', onClose }) => {
  const [activeTab, setActiveTab] = useState<LegalTab>(initialTab);
  const [lang, setLang] = useState<LegalLang>('en');

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const copy = LEGAL_COPY[lang];
  const section = copy.sections[activeTab];

  return (
    <div
      className="fixed inset-0 z-[160] overflow-y-auto bg-slate-950/80 backdrop-blur-sm p-3 sm:p-6 flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="react-legal-modal-title"
      onClick={onClose}
    >
      <div
        dir={copy.dir}
        className={`w-full max-w-3xl bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden my-auto flex flex-col max-h-[90vh] ${
          lang === 'ar' ? 'font-arabic' : ''
        }`}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 flex flex-wrap items-start justify-between gap-3 shrink-0">
          <div className="space-y-1 min-w-0 flex-1">
            <h3
              id="react-legal-modal-title"
              className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2"
            >
              <Scale className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>{copy.modalTitle}</span>
            </h3>
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{copy.operatorLine}</p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              className="inline-flex items-center p-0.5 rounded-xl bg-slate-200/80 dark:bg-slate-800 border border-slate-300/70 dark:border-slate-700"
              role="group"
              aria-label="Language toggle"
            >
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-2.5 py-1 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                  lang === 'en'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => setLang('ar')}
                className={`px-2.5 py-1 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                  lang === 'ar'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                عربي
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close legal modal"
              className="w-8 h-8 rounded-xl bg-slate-200/70 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="px-5 sm:px-6 pt-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-1.5 bg-white dark:bg-slate-900 shrink-0">
          {(['terms', 'privacy', 'disclaimers'] as LegalTab[]).map(tabKey => (
            <button
              key={tabKey}
              type="button"
              onClick={() => setActiveTab(tabKey)}
              className={`px-3 py-2 text-xs border-b-2 transition cursor-pointer whitespace-nowrap ${
                activeTab === tabKey
                  ? 'font-extrabold border-blue-600 text-blue-600 dark:text-blue-400'
                  : 'font-semibold border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {copy.tabs[tabKey]}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-4 text-slate-700 dark:text-slate-300 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
            <h4 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">{section.heading}</h4>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
              {section.badge}
            </span>
          </div>

          <p className="text-xs sm:text-[13px] leading-relaxed text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 rounded-2xl p-3.5">
            {section.intro}
          </p>

          <div className="space-y-3">
            {section.items.map(item => (
              <div
                key={item.title}
                className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 space-y-1.5"
              >
                <h5 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">{item.title}</h5>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">{item.body}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{copy.footerNote}</span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition cursor-pointer"
          >
            {copy.closeLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
