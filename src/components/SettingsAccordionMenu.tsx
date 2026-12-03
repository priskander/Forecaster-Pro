import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Layers,
  Palette,
  Scale,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  X
} from 'lucide-react';
import { usePrivacy } from './MaskedValue';
import type { LegalTab } from './LegalModal';
import type { UnifiedSettingsTab } from './UnifiedSettingsModal';
import { WORKSPACE_PRESETS, type WorkspacePresetId } from '../utils/workspacePresets';

export type ThemeModePref = 'light' | 'dark' | 'system';

interface SettingsAccordionMenuProps {
  open: boolean;
  onClose: () => void;
  themeMode: ThemeModePref;
  onChangeThemeMode: (mode: ThemeModePref) => void;
  lang: 'en' | 'ar';
  onChangeLang: (lang: 'en' | 'ar') => void;
  currentPreset: WorkspacePresetId;
  onSelectPreset: (presetId: WorkspacePresetId) => void;
  canCustomizeTemplate: boolean;
  isStrictSuperAdmin: boolean;
  onOpenTemplateTab: () => void;
  onOpenUnifiedSettings: (tab: UnifiedSettingsTab) => void;
  onOpenLegal: (tab: LegalTab) => void;
  onOpenAdminTab: () => void;
}

type CategoryId = 'general' | 'workspace' | 'legal' | 'superadmin';

export const SettingsAccordionMenu: React.FC<SettingsAccordionMenuProps> = ({
  open,
  onClose,
  themeMode,
  onChangeThemeMode,
  lang,
  onChangeLang,
  currentPreset,
  onSelectPreset,
  canCustomizeTemplate,
  isStrictSuperAdmin,
  onOpenTemplateTab,
  onOpenUnifiedSettings,
  onOpenLegal,
  onOpenAdminTab
}) => {
  const { isPrivacyMasked, togglePrivacyMask } = usePrivacy();
  const [openCat, setOpenCat] = useState<CategoryId | null>('general');
  const sectionRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const isAr = lang === 'ar';

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const toggleCategory = (catId: CategoryId) => {
    const next = openCat === catId ? null : catId;
    setOpenCat(next);
    if (next && typeof window !== 'undefined' && window.innerWidth < 768) {
      window.setTimeout(() => {
        sectionRefs.current[next]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }, 40);
    }
  };

  const renderChevron = (expanded: boolean) => {
    if (expanded) return <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />;
    return (
      <ChevronRight
        className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${isAr ? 'rotate-180' : ''}`}
      />
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? 'قائمة الإعدادات' : 'Workspace Settings Drawer'}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end justify-center md:bg-transparent md:backdrop-blur-none md:inset-auto md:absolute md:end-0 md:top-full md:mt-2 md:block md:w-[360px]"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full max-w-full bg-white dark:bg-slate-900 border-t md:border border-slate-200 dark:border-slate-700 rounded-t-3xl md:rounded-2xl shadow-2xl max-h-[85vh] md:max-h-[80vh] flex flex-col overflow-hidden"
      >
        {/* Mobile Drag Handle */}
        <div className="md:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <span className="w-11 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700 block" />
        </div>

        {/* Sticky Header */}
        <div className="sticky top-0 z-10 px-4 py-3 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
              <Settings className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h4 className="text-sm font-extrabold text-slate-900 dark:text-white leading-tight truncate">
                {isAr ? 'الإعدادات' : 'Settings'}
              </h4>
              <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400 truncate">
                {isAr ? 'الأقسام حسب صلاحية الحساب' : 'Categorized workspace controls'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق الإعدادات' : 'Close settings'}
            className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Accordions */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 space-y-2 pb-safe md:pb-3">
          {/* 1. General & Display */}
          <div
            ref={el => {
              sectionRefs.current.general = el;
            }}
            className="rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-slate-900 overflow-hidden border-s-4 border-s-blue-500"
          >
            <button
              type="button"
              onClick={() => toggleCategory('general')}
              aria-expanded={openCat === 'general'}
              className="w-full min-h-[48px] p-3 flex items-center justify-between gap-2.5 text-start hover:bg-slate-50 dark:hover:bg-slate-800/70 transition cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <span className="w-8 h-8 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 flex items-center justify-center shrink-0">
                  <Palette className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                    {isAr ? 'العام والمظهر' : 'General & Display'}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    {isAr ? 'المظهر، اللغة، قناع الخصوصية' : 'Theme, Language, Privacy Mask'}
                  </div>
                </div>
              </div>
              {renderChevron(openCat === 'general')}
            </button>

            {openCat === 'general' && (
              <div className="border-t border-slate-100 dark:border-slate-800 p-2.5 space-y-2">
                {/* Theme Inline Pills */}
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 space-y-1.5">
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    {isAr ? '🌓 وضع المظهر' : '🌓 Theme Mode'}
                  </div>
                  <div className="grid grid-cols-3 gap-1 bg-slate-200/70 dark:bg-slate-900 p-1 rounded-xl">
                    {(['light', 'dark', 'system'] as ThemeModePref[]).map(mode => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => onChangeThemeMode(mode)}
                        className={`min-h-[34px] rounded-lg text-[11px] font-bold transition cursor-pointer ${
                          themeMode === mode
                            ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-blue-300 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {mode === 'light' ? (isAr ? 'فاتح' : 'Light') : mode === 'dark' ? (isAr ? 'داكن' : 'Dark') : (isAr ? 'تلقائي' : 'System')}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Language Inline Pills */}
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 space-y-1.5">
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    {isAr ? '🌐 لغة الواجهة' : '🌐 Language'}
                  </div>
                  <div className="grid grid-cols-2 gap-1 bg-slate-200/70 dark:bg-slate-900 p-1 rounded-xl">
                    <button
                      type="button"
                      onClick={() => onChangeLang('en')}
                      className={`min-h-[34px] rounded-lg text-[11px] font-bold transition cursor-pointer ${
                        lang === 'en'
                          ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-blue-300 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      EN
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeLang('ar')}
                      className={`min-h-[34px] rounded-lg text-[11px] font-bold transition cursor-pointer ${
                        lang === 'ar'
                          ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-blue-300 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      عربي
                    </button>
                  </div>
                </div>

                {/* Privacy Mask Inline Switch */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={isPrivacyMasked}
                  onClick={togglePrivacyMask}
                  className="w-full min-h-[48px] p-3 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/80 flex items-center justify-between gap-2.5 text-start cursor-pointer transition"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      {isAr ? '🙈 قناع الخصوصية' : '🙈 Privacy Mask'}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      {isAr ? 'إخفاء الأرقام الحساسة (Alt+H)' : 'Blur sensitive numbers (Alt+H)'}
                    </div>
                  </div>
                  <span
                    className={`relative inline-flex items-center w-10 h-5 rounded-full transition-colors shrink-0 ${
                      isPrivacyMasked ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block w-4 h-4 rounded-full bg-white shadow-xs transition-transform ${
                        isPrivacyMasked
                          ? (isAr ? '-translate-x-5' : 'translate-x-5')
                          : (isAr ? '-translate-x-0.5' : 'translate-x-0.5')
                      }`}
                    />
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* 2. Workspace & Property */}
          <div
            ref={el => {
              sectionRefs.current.workspace = el;
            }}
            className="rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-slate-900 overflow-hidden border-s-4 border-s-emerald-500"
          >
            <button
              type="button"
              onClick={() => toggleCategory('workspace')}
              aria-expanded={openCat === 'workspace'}
              className="w-full min-h-[48px] p-3 flex items-center justify-between gap-2.5 text-start hover:bg-slate-50 dark:hover:bg-slate-800/70 transition cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <span className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                  <Layers className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                    {isAr ? 'مساحة العمل والعقارات' : 'Workspace & Property'}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    {isAr ? 'قوالب الأدوار وتخصيص الإيصالات' : '1-Step Presets & Receipt Setup'}
                  </div>
                </div>
              </div>
              {renderChevron(openCat === 'workspace')}
            </button>

            {openCat === 'workspace' && (
              <div className="border-t border-slate-100 dark:border-slate-800 p-2.5 space-y-1.5">
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 space-y-1.5">
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    {isAr ? '🚀 قوالب الأدوار الفورية' : '🚀 1-Step Role Presets'}
                  </div>
                  <div className="grid grid-cols-2 gap-1 bg-slate-200/70 dark:bg-slate-900 p-1 rounded-xl">
                    {WORKSPACE_PRESETS.map(p => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onSelectPreset(p.id)}
                        className={`min-h-[34px] px-2 rounded-lg text-[11px] font-bold transition cursor-pointer truncate ${
                          currentPreset === p.id
                            ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-blue-300 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {p.name.split(' ')[0]}
                      </button>
                    ))}
                  </div>
                </div>

                {canCustomizeTemplate && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenTemplateTab();
                    }}
                    className="w-full min-h-[48px] p-3 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/80 flex items-center gap-2.5 text-start text-xs font-bold text-slate-800 dark:text-slate-100 cursor-pointer"
                  >
                    <SlidersHorizontal className="w-4 h-4 text-slate-500 shrink-0" />
                    <span>{isAr ? 'تخصيص نماذج الإيصالات والفواتير' : 'Property & Receipt Customizer'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenUnifiedSettings('presets');
                  }}
                  className="w-full min-h-[48px] p-3 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/80 flex items-center justify-between text-start text-xs font-bold text-slate-800 dark:text-slate-100 cursor-pointer"
                >
                  <span>{isAr ? '🎛️ نافذة الإعدادات الكاملة' : '🎛️ Full Workspace Settings Modal'}</span>
                </button>
              </div>
            )}
          </div>

          {/* 3. Legal & Compliance */}
          <div
            ref={el => {
              sectionRefs.current.legal = el;
            }}
            className="rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-slate-900 overflow-hidden border-s-4 border-s-teal-500"
          >
            <button
              type="button"
              onClick={() => toggleCategory('legal')}
              aria-expanded={openCat === 'legal'}
              className="w-full min-h-[48px] p-3 flex items-center justify-between gap-2.5 text-start hover:bg-slate-50 dark:hover:bg-slate-800/70 transition cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <span className="w-8 h-8 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
                  <Scale className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                    {isAr ? 'القانون والامتثال' : 'Legal & Compliance'}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    {isAr ? 'الشروط، الخصوصية، إخلاء المسؤولية' : 'Terms, Egypt PDPL, Disclaimers'}
                  </div>
                </div>
              </div>
              {renderChevron(openCat === 'legal')}
            </button>

            {openCat === 'legal' && (
              <div className="border-t border-slate-100 dark:border-slate-800 p-2 space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenLegal('terms');
                  }}
                  className="w-full min-h-[48px] p-3 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/80 text-start text-xs font-bold text-slate-800 dark:text-slate-100 cursor-pointer"
                >
                  {isAr ? '📜 شروط الخدمة (نسخة تجريبية)' : '📜 Terms of Service (Beta)'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenLegal('privacy');
                  }}
                  className="w-full min-h-[48px] p-3 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/80 text-start text-xs font-bold text-slate-800 dark:text-slate-100 cursor-pointer"
                >
                  {isAr ? '🛡️ سياسة الخصوصية (قانون 151/2020)' : '🛡️ Privacy Policy (Egypt PDPL)'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenLegal('disclaimers');
                  }}
                  className="w-full min-h-[48px] p-3 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/80 text-start text-xs font-bold text-slate-800 dark:text-slate-100 cursor-pointer"
                >
                  {isAr ? '⚠️ إخلاء المسؤولية الطبية والمالية' : '⚠️ Medical & Financial Disclaimers'}
                </button>
              </div>
            )}
          </div>

          {/* 4. Super Admin & Developer Tools (Strictly Super Admin ONLY) */}
          {isStrictSuperAdmin && (
            <div
              ref={el => {
                sectionRefs.current.superadmin = el;
              }}
              className="pt-2 mt-2 border-t-2 border-purple-200 dark:border-purple-800/80"
            >
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-slate-900 overflow-hidden border-s-4 border-s-purple-600">
                <button
                  type="button"
                  onClick={() => toggleCategory('superadmin')}
                  aria-expanded={openCat === 'superadmin'}
                  className="w-full min-h-[48px] p-3 flex items-center justify-between gap-2.5 text-start hover:bg-purple-50/50 dark:hover:bg-purple-950/30 transition cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <span className="w-8 h-8 rounded-xl bg-purple-100 dark:bg-purple-950/70 text-purple-700 dark:text-purple-300 flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                        {isAr ? 'أدوات المشرف الأعلى' : 'Super Admin & Developer Tools'}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {isAr ? 'لوحة الإدارة وقاعدة البيانات' : 'Master Admin Panel & SQL Setup'}
                      </div>
                    </div>
                  </div>
                  {renderChevron(openCat === 'superadmin')}
                </button>

                {openCat === 'superadmin' && (
                  <div className="border-t border-slate-100 dark:border-slate-800 p-2 space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenAdminTab();
                      }}
                      className="w-full min-h-[48px] p-3 rounded-xl hover:bg-purple-50 dark:hover:bg-purple-950/40 text-start text-xs font-bold text-purple-700 dark:text-purple-300 cursor-pointer"
                    >
                      {isAr ? '🛡️ لوحة الإدارة الرئيسية' : '🛡️ Master Admin Suite'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenUnifiedSettings('admin');
                      }}
                      className="w-full min-h-[48px] p-3 rounded-xl hover:bg-purple-50 dark:hover:bg-purple-950/40 text-start text-xs font-bold text-purple-700 dark:text-purple-300 cursor-pointer"
                    >
                      {isAr ? '🗄️ إعداد قاعدة بيانات Supabase SQL' : '🗄️ Supabase SQL Setup Script'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
