export type WorkspacePresetId = 'personal' | 'landlord' | 'fleet' | 'all_in_one';

export const WORKSPACE_PRESET_KEY = 'forecaster_workspace_preset';
export const ONBOARDING_DONE_KEY = 'forecaster_onboarding_completed';

export interface WorkspacePresetDefinition {
  id: WorkspacePresetId;
  name: string;
  audience: string;
  description: string;
  modules: string[];
  defaultMainView: string;
  defaultPropertyTab: 'overview' | 'receipts' | 'contracts';
}

export const WORKSPACE_PRESETS: WorkspacePresetDefinition[] = [
  {
    id: 'personal',
    name: 'Personal & Household',
    audience: 'For individuals & families',
    description: 'Focuses on household budgets, expense tracking, grocery inventory, and personal medication safety alerts.',
    modules: ['dashboard', 'insights', 'transactions', 'stock', 'accounts', 'reports'],
    defaultMainView: 'dashboard',
    defaultPropertyTab: 'overview'
  },
  {
    id: 'landlord',
    name: 'Landlord & Property Manager',
    audience: 'For rental owners & agents',
    description: 'Prioritizes bilingual receipts, Egyptian furnished lease contracts, National ID registry, and rent collection.',
    modules: ['dashboard', 'insights', 'transactions', 'rentals', 'accounts', 'reports'],
    defaultMainView: 'rentals',
    defaultPropertyTab: 'receipts'
  },
  {
    id: 'fleet',
    name: 'Vehicle & Fleet Operator',
    audience: 'For drivers & fleet managers',
    description: 'Highlights vehicle odometer schedules, fuel logs, maintenance history, and spare parts inventory.',
    modules: ['dashboard', 'insights', 'transactions', 'vehicles', 'stock', 'accounts', 'reports'],
    defaultMainView: 'vehicles',
    defaultPropertyTab: 'overview'
  },
  {
    id: 'all_in_one',
    name: 'All-in-One Power User',
    audience: 'Full integrated suite',
    description: 'Unlocks every module across financial ledger, rentals, fleet operations, inventory, and analytics.',
    modules: ['dashboard', 'insights', 'transactions', 'rentals', 'vehicles', 'stock', 'accounts', 'reports'],
    defaultMainView: 'dashboard',
    defaultPropertyTab: 'overview'
  }
];

export function readWorkspacePreset(): WorkspacePresetId {
  if (typeof window === 'undefined') return 'all_in_one';
  try {
    const raw = window.localStorage.getItem(WORKSPACE_PRESET_KEY);
    if (raw === 'personal' || raw === 'landlord' || raw === 'fleet' || raw === 'all_in_one') {
      return raw;
    }
  } catch {
    // ignore
  }
  return 'all_in_one';
}

export function saveWorkspacePreset(presetId: WorkspacePresetId): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WORKSPACE_PRESET_KEY, presetId);
    window.localStorage.setItem(ONBOARDING_DONE_KEY, 'true');
  } catch {
    // ignore
  }
}

export function hasCompletedOnboarding(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(ONBOARDING_DONE_KEY) === 'true';
  } catch {
    return true;
  }
}
