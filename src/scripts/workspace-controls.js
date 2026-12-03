/**
 * ============================================================================
 * FORECASTER PRO - GLOBAL PRIVACY MASKING, ONBOARDING PRESETS & SETTINGS HUB
 * ============================================================================
 */
(function () {
  'use strict';

  const PRIVACY_KEY = 'forecaster_privacy_masked';
  const PRIVACY_EVENT = 'forecaster-privacy-change';
  const PRESET_KEY = 'forecaster_workspace_preset';
  const ONBOARDING_KEY = 'forecaster_onboarding_completed';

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
      audience: 'For individuals & families',
      description: 'Focuses on household budgets, expense tracking, grocery inventory, and personal medication safety alerts.',
      modules: ['dashboard', 'insights', 'transactions', 'stock', 'accounts', 'reports'],
      defaultView: 'dashboard',
      propertyRole: 'tenant'
    },
    landlord: {
      id: 'landlord',
      name: 'Landlord & Property Manager',
      audience: 'For rental owners & agents',
      description: 'Prioritizes rental leases, tenant payment collection, income tracking, and bilingual property ledgers.',
      modules: ['dashboard', 'insights', 'transactions', 'rentals', 'accounts', 'reports'],
      defaultView: 'rentals',
      propertyRole: 'landlord'
    },
    fleet: {
      id: 'fleet',
      name: 'Vehicle & Fleet Operator',
      audience: 'For drivers & fleet managers',
      description: 'Highlights vehicle odometer schedules, fuel logs, maintenance history, and spare parts inventory.',
      modules: ['dashboard', 'insights', 'transactions', 'vehicles', 'stock', 'accounts', 'reports'],
      defaultView: 'vehicles',
      propertyRole: 'tenant'
    },
    all_in_one: {
      id: 'all_in_one',
      name: 'All-in-One Power User',
      audience: 'Full integrated suite',
      description: 'Unlocks every module across financial ledger, rentals, fleet operations, inventory, and analytics.',
      modules: ['dashboard', 'insights', 'transactions', 'rentals', 'vehicles', 'stock', 'accounts', 'reports'],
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

  // ---------------------------------------------------------------------------
  // 1. GLOBAL PRIVACY MASKING ENGINE (Alt + H / Header Pill)
  // ---------------------------------------------------------------------------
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
        el.dataset.privacyRaw = explicitRawText;
      } else if (el.dataset.privacyRaw === undefined) {
        el.dataset.privacyRaw = el.textContent || '';
      }

      if (masked) {
        if (el.dataset.privacyMasked !== 'true') {
          el.dataset.privacyRaw = typeof explicitRawText === 'string' ? explicitRawText : (el.textContent || el.dataset.privacyRaw || '');
          el.textContent = maskLabel;
          el.dataset.privacyMasked = 'true';
          el.setAttribute('aria-label', 'Masked for privacy');
        } else if (typeof explicitRawText === 'string') {
          el.dataset.privacyRaw = explicitRawText;
          el.textContent = maskLabel;
        }
      } else {
        if (el.dataset.privacyMasked === 'true') {
          el.textContent = el.dataset.privacyRaw || '';
          el.dataset.privacyMasked = 'false';
          el.removeAttribute('aria-label');
        } else if (typeof explicitRawText === 'string') {
          el.dataset.privacyRaw = explicitRawText;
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

      // 1. Sync known static KPI & email IDs when applying over full document
      if (scope === document) {
        STATIC_PRIVACY_TARGETS.forEach(item => {
          const el = document.getElementById(item.id);
          if (!el) return;
          if (!el.getAttribute('data-privacy-mask')) {
            el.setAttribute('data-privacy-mask', item.mask);
          }
          // If content changed since last unmasked snapshot and we are not currently masked, capture fresh raw
          if (el.dataset.privacyMasked !== 'true') {
            el.dataset.privacyRaw = el.textContent || '';
          }
          this.syncNode(el, el.dataset.privacyRaw, item.mask);
        });
      }

      // 2. Sync all annotated dynamic nodes [data-privacy-field]
      const nodes = scope.querySelectorAll('[data-privacy-field]');
      nodes.forEach(node => {
        if (node.dataset.privacyMasked !== 'true') {
          node.dataset.privacyRaw = node.textContent || '';
        }
        this.syncNode(node, node.dataset.privacyRaw, node.getAttribute('data-privacy-mask') || this.maskForType(node.getAttribute('data-privacy-field')));
      });
    },

    syncHeaderButton: function () {
      if (!hasDoc()) return;
      const masked = this.isMasked();
      const btn = document.getElementById('header-privacy-toggle-btn');
      const iconEl = document.getElementById('header-privacy-icon');
      const labelEl = document.getElementById('header-privacy-label');
      if (btn) {
        btn.setAttribute('aria-pressed', masked ? 'true' : 'false');
        if (masked) {
          btn.className = 'px-2.5 py-1.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition';
        } else {
          btn.className = 'px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition';
        }
      }
      if (iconEl) iconEl.textContent = masked ? '🙈' : '👁';
      if (labelEl) {
        labelEl.textContent = masked ? 'Privacy On' : '';
        labelEl.classList.toggle('hidden', !masked);
      }

      const menuLabel = document.getElementById('settings-dropdown-privacy-label');
      if (menuLabel) {
        menuLabel.textContent = masked ? 'Disable Privacy Mask' : 'Enable Privacy Mask';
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
  // 2. ROLE-BASED WORKSPACE SETUP PRESETS & ONBOARDING FLOW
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
      }

      // Apply module visibility cleanly without injecting any mock/sample data
      if (hasDoc()) {
        const allowed = new Set(preset.modules);
        // Desktop nav links
        document.querySelectorAll('nav .nav-link').forEach(link => {
          const oc = link.getAttribute('onclick') || '';
          const match = oc.match(/switchView\(['"]([^'"]+)['"]/);
          const viewKey = match && match[1];
          if (!viewKey) return;
          link.classList.toggle('hidden', !allowed.has(viewKey));
        });

        // Mobile drawer module buttons
        document.querySelectorAll('#mobile-more-drawer [data-preset-module]').forEach(btn => {
          const mod = btn.getAttribute('data-preset-module');
          btn.classList.toggle('hidden', mod ? !allowed.has(mod) : false);
        });

        // Mobile bottom nav optional buttons
        document.querySelectorAll('#mobile-bottom-nav [data-target-view]').forEach(btn => {
          const mod = btn.getAttribute('data-target-view');
          if (mod === 'stock' || mod === 'vehicles') {
            btn.classList.toggle('hidden', !allowed.has(mod));
          }
        });
      }

      this.syncPresetCardsUI();
      this.closeOnboardingModal();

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

      const badgeLabel = document.getElementById('settings-dropdown-preset-badge');
      if (badgeLabel) {
        badgeLabel.textContent = (WORKSPACE_PRESETS[activeId] || WORKSPACE_PRESETS.all_in_one).id;
      }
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
  // 3. UNIFIED ROLE-AWARE SETTINGS DROPDOWN & MODAL
  // ---------------------------------------------------------------------------
  const ForecasterSettings = {
    toggleDropdown: function (e) {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      if (!hasDoc()) return;
      const menu = document.getElementById('settings-dropdown-menu');
      if (!menu) return;
      const willOpen = menu.classList.contains('hidden');
      this.syncRoleVisibility();
      ForecasterPrivacy.syncHeaderButton();
      ForecasterPresets.syncPresetCardsUI();
      menu.classList.toggle('hidden', !willOpen);
    },

    closeDropdown: function () {
      if (!hasDoc()) return;
      const menu = document.getElementById('settings-dropdown-menu');
      if (menu) menu.classList.add('hidden');
    },

    openModal: function (tab) {
      this.closeDropdown();
      if (!hasDoc()) return;
      const modal = document.getElementById('unified-settings-modal');
      if (!modal) return;
      this.syncRoleVisibility();
      ForecasterPrivacy.syncHeaderButton();
      ForecasterPresets.syncPresetCardsUI();
      const targetTab = (tab === 'admin' && !isSuperAdminSafe()) ? 'presets' : (tab || 'presets');
      this.switchTab(targetTab);
      modal.classList.remove('hidden');
      modal.style.display = 'flex';
      document.body.classList.add('overflow-hidden');
    },

    closeModal: function () {
      if (!hasDoc()) return;
      const modal = document.getElementById('unified-settings-modal');
      if (!modal) return;
      modal.classList.add('hidden');
      modal.style.display = 'none';
      document.body.classList.remove('overflow-hidden');
    },

    switchTab: function (tab) {
      if (!hasDoc()) return;
      const safeTab = (tab === 'admin' && !isSuperAdminSafe()) ? 'presets' : tab;
      ['presets', 'privacy', 'sync', 'legal', 'admin'].forEach(key => {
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
      const isAdmin = isSuperAdminSafe();
      const dropdownAdminBtn = document.getElementById('settings-dropdown-admin-btn');
      const modalAdminTabBtn = document.getElementById('settings-tab-btn-admin');
      const modalAdminPane = document.getElementById('settings-pane-admin');
      if (dropdownAdminBtn) dropdownAdminBtn.classList.toggle('hidden', !isAdmin);
      if (modalAdminTabBtn) modalAdminTabBtn.classList.toggle('hidden', !isAdmin);
      if (!isAdmin && modalAdminPane) modalAdminPane.classList.add('hidden');
    }
  };

  if (typeof window !== 'undefined') {
    window.ForecasterPrivacy = ForecasterPrivacy;
    window.ForecasterPresets = ForecasterPresets;
    window.ForecasterSettings = ForecasterSettings;

    if (typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', function (e) {
        if (e && e.altKey && !e.ctrlKey && !e.metaKey && String(e.key || '').toLowerCase() === 'h') {
          e.preventDefault();
          ForecasterPrivacy.toggle();
        }
      });

      window.addEventListener('storage', function (e) {
        if (!e) return;
        if (e.key === PRIVACY_KEY) {
          ForecasterPrivacy.syncHeaderButton();
          ForecasterPrivacy.applyMasking();
        } else if (e.key === PRESET_KEY) {
          ForecasterPresets.applyPreset(ForecasterPresets.getCurrentId(), { navigate: false, persist: false, silent: true });
        }
      });
    }
  }

  if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
    document.addEventListener('click', function (e) {
      const wrap = document.getElementById('header-settings-wrap');
      if (wrap && !wrap.contains(e.target)) {
        ForecasterSettings.closeDropdown();
      }
    });

    document.addEventListener('DOMContentLoaded', function () {
      ForecasterPrivacy.syncHeaderButton();
      ForecasterPrivacy.applyMasking();
      ForecasterPresets.applyPreset(ForecasterPresets.getCurrentId(), { navigate: false, persist: false, silent: true });
      ForecasterSettings.syncRoleVisibility();
    });
  }
})();
