import React, { useState } from 'react';
import {
  Building2,
  Car,
  Check,
  Database,
  Eye,
  EyeOff,
  Home,
  Layers,
  Moon,
  Scale,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  X
} from 'lucide-react';
import { usePrivacy } from './MaskedValue';
import type { LegalTab } from './LegalModal';
import { WORKSPACE_PRESETS, type WorkspacePresetId } from '../utils/workspacePresets';

export type UnifiedSettingsTab = 'presets' | 'privacy' | 'property' | 'legal' | 'admin';

interface UnifiedSettingsModalProps {
  open: boolean;
  initialTab?: UnifiedSettingsTab;
  onClose: () => void;
  currentPreset: WorkspacePresetId;
  onSelectPreset: (presetId: WorkspacePresetId) => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  canCustomizeTemplate: boolean;
  isStrictSuperAdmin: boolean;
  onOpenTemplateCustomizer: () => void;
  onOpenLegal: (tab: LegalTab) => void;
  onOpenAdminPanel: () => void;
}

const PRESET_ICONS: Record<WorkspacePresetId, React.ReactNode> = {
  personal: <Home className="w-4 h-4" />,
  landlord: <Building2 className="w-4 h-4" />,
  fleet: <Car className="w-4 h-4" />,
  all_in_one: <Layers className="w-4 h-4" />
};

export const UnifiedSettingsModal: React.FC<UnifiedSettingsModalProps> = ({
  open,
  initialTab = 'presets',
  onClose,
  currentPreset,
  onSelectPreset,
  darkMode,
  onToggleDarkMode,
  canCustomizeTemplate,
  isStrictSuperAdmin,
  onOpenTemplateCustomizer,
  onOpenLegal,
  onOpenAdminPanel
}) => {
  const { isPrivacyMasked, setPrivacyMasked } = usePrivacy();
  const [activeTab, setActiveTab] = useState<UnifiedSettingsTab>(initialTab);

  React.useEffect(() => {
    if (open) {
      if (initialTab === 'admin' && !isStrictSuperAdmin) {
        setActiveTab('presets');
      } else if (initialTab === 'property' && !canCustomizeTemplate) {
        setActiveTab('presets');
      } else {
        setActiveTab(initialTab);
      }
    }
  }, [open, initialTab, isStrictSuperAdmin, canCustomizeTemplate]);

  if (!open) return null;

  const tabs: { id: UnifiedSettingsTab; label: string; icon: React.ReactNode; visible: boolean }[] = [
    { id: 'presets', label: 'Workspace & Presets', icon: <Layers className="w-3.5 h-3.5" />, visible: true },
    { id: 'privacy', label: 'Privacy & Display', icon: <EyeOff className="w-3.5 h-3.5" />, visible: true },
    { id: 'property', label: 'Property & Billing', icon: <SlidersHorizontal className="w-3.5 h-3.5" />, visible: canCustomizeTemplate },
    { id: 'legal', label: 'Legal & Compliance', icon: <Scale className="w-3.5 h-3.5" />, visible: true },
    { id: 'admin', label: 'Admin & SQL', icon: <ShieldCheck className="w-3.5 h-3.5" />, visible: isStrictSuperAdmin }
  ];

  return (
    <div
      className="no-print fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="unified-settings-title"
    >
      <div
        className="w-full max-w-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden my-auto"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center">
              <Settings className="w-4 h-4" />
            </div>
            <div>
              <h2 id="unified-settings-title" className="text-base font-bold text-slate-900 dark:text-white">
                Workspace Settings
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Role-aware workspace presets, privacy masking, display, and compliance controls
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-6 pt-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-1.5 bg-slate-50/70 dark:bg-slate-950/40">
          {tabs
            .filter(t => t.visible)
            .map(t => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3 py-2 rounded-t-xl text-xs font-semibold flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === t.id
                    ? 'border-blue-600 text-blue-700 dark:text-blue-400 bg-white dark:bg-slate-900'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
        </div>

        {/* Body */}
        <div className="p-6 max-h-[70vh] overflow-y-auto space-y-5 text-xs">
          {activeTab === 'presets' && (
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Role-Based Setup Presets
                </h3>
                <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                  Configure your active navigation modules and landing focus cleanly without inserting any sample records.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {WORKSPACE_PRESETS.map(preset => {
                  const selected = currentPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onSelectPreset(preset.id)}
                      className={`text-left p-4 rounded-xl border transition-colors cursor-pointer space-y-2 ${
                        selected
                          ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/30'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                          <span className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                            {PRESET_ICONS[preset.id]}
                          </span>
                          <span>{preset.name}</span>
                        </div>
                        {selected && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 dark:text-blue-400">
                            <Check className="w-3.5 h-3.5" /> Active
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {preset.audience}
                      </p>
                      <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        {preset.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'privacy' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
                    {isPrivacyMasked ? <EyeOff className="w-4 h-4 text-amber-600" /> : <Eye className="w-4 h-4 text-blue-600" />}
                    <span>Global Privacy Masking</span>
                  </div>
                  <p className="text-slate-500 dark:text-slate-400">
                    Masks all financial KPIs, rents, deposits, National IDs, and contact details on screen. Press <kbd className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-mono text-[10px]">Alt + H</kbd> anytime to toggle.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPrivacyMasked(!isPrivacyMasked)}
                  className={`px-3.5 py-2 rounded-xl font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    isPrivacyMasked
                      ? 'bg-amber-600 hover:bg-amber-700 text-white'
                      : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                  }`}
                >
                  {isPrivacyMasked ? '🙈 Privacy On' : '👁 Mask Numbers'}
                </button>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
                    {darkMode ? <Sun className="w-4 h-4 text-amber-500" /> : <Moon className="w-4 h-4 text-slate-700" />}
                    <span>Color Theme</span>
                  </div>
                  <p className="text-slate-500 dark:text-slate-400">
                    Switch between light and dark workspace surfaces.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onToggleDarkMode}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {darkMode ? 'Switch to Light' : 'Switch to Dark'}
                </button>
              </div>
            </div>
          )}

          {activeTab === 'property' && canCustomizeTemplate && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                    Bilingual Receipt &amp; VAT Template Customizer
                  </h3>
                  <p className="text-slate-500 dark:text-slate-400">
                    Configure Arabic/English landlord headers, VAT rates, utility modules, and custom receipt fields.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenTemplateCustomizer();
                  }}
                  className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Open Template Customizer
                </button>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                    Main Financial &amp; Fleet Ledger
                  </h3>
                  <p className="text-slate-500 dark:text-slate-400">
                    Return to the unified ledger to manage household expenses, depletion forecasts, and fleet operations.
                  </p>
                </div>
                <a
                  href="/"
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                >
                  Open Main Ledger
                </a>
              </div>
            </div>
          )}

          {activeTab === 'legal' && (
            <div className="space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Legal &amp; Compliance Center (EN / عربي)
                </h3>
                <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                  Review Beta Terms of Service, Egypt PDPL Law No. 151 of 2020 Privacy Policy, and Medical/Financial/Property disclaimers.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenLegal('terms');
                  }}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                >
                  Terms of Service (Beta)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenLegal('privacy');
                  }}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                >
                  Privacy Policy (PDPL)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenLegal('disclaimers');
                  }}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                >
                  Safety Disclaimers
                </button>
              </div>
            </div>
          )}

          {activeTab === 'admin' && isStrictSuperAdmin && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/60 dark:bg-indigo-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
                    <Database className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    <span>Master Admin Control Panel &amp; SQL Setup</span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">
                    Manage directory roles, review tester feedback, audit logs, and copy/verify the idempotent PostgreSQL RLS script.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAdminPanel();
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-700 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Open Admin Suite
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
