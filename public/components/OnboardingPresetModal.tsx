import React, { useState } from 'react';
import { Building2, Car, Check, Home, Layers, X } from 'lucide-react';
import { WORKSPACE_PRESETS, type WorkspacePresetId } from '../utils/workspacePresets';

interface OnboardingPresetModalProps {
  open: boolean;
  initialPreset: WorkspacePresetId;
  onApplyPreset: (presetId: WorkspacePresetId) => void;
  onSkip: () => void;
}

const ICONS: Record<WorkspacePresetId, React.ReactNode> = {
  personal: <Home className="w-5 h-5" />,
  landlord: <Building2 className="w-5 h-5" />,
  fleet: <Car className="w-5 h-5" />,
  all_in_one: <Layers className="w-5 h-5" />
};

export const OnboardingPresetModal: React.FC<OnboardingPresetModalProps> = ({
  open,
  initialPreset,
  onApplyPreset,
  onSkip
}) => {
  const [selected, setSelected] = useState<WorkspacePresetId>(initialPreset);

  if (!open) return null;

  return (
    <div
      className="no-print fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-preset-title"
    >
      <div className="w-full max-w-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-6 space-y-5 my-auto">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h2 id="onboarding-preset-title" className="text-lg font-bold text-slate-900 dark:text-white">
              Choose Your Workspace Focus
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Select a role-based preset to tailor your navigation and default view. Your workspace starts clean—changes save locally automatically with portable JSON backup anytime.
            </p>
          </div>
          <button
            type="button"
            onClick={onSkip}
            aria-label="Skip setup"
            className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
          {WORKSPACE_PRESETS.map(preset => {
            const isSelected = selected === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => setSelected(preset.id)}
                className={`text-left p-4 rounded-xl border transition-colors cursor-pointer space-y-2 ${
                  isSelected
                    ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/35'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 font-bold text-sm text-slate-900 dark:text-white">
                    <span className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-blue-600 dark:text-blue-400">
                      {ICONS[preset.id]}
                    </span>
                    <div>
                      <div>{preset.name}</div>
                      <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">{preset.audience}</div>
                    </div>
                  </div>
                  {isSelected && (
                    <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-blue-600 text-white shrink-0">
                      <Check className="w-3.5 h-3.5" />
                    </span>
                  )}
                </div>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  {preset.description}
                </p>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={onSkip}
            className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
          >
            Skip for Now
          </button>
          <button
            type="button"
            onClick={() => onApplyPreset(selected)}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
          >
            Apply Preset
          </button>
        </div>
      </div>
    </div>
  );
};
