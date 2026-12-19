/**
 * FORECASTER PRO - SAAS SUBSCRIPTION & BILLING INTEGRATION HOOK POINT
 * Provides subscription tier management, pricing modals, and checkout triggers
 * compatible with Stripe, LemonSqueezy, Paddle, and iOS StoreKit / Google Play Billing webviews.
 */
(function() {
  'use strict';

  const SUBSCRIPTION_STORAGE_KEY = 'forecaster_subscription_tier_v1';

  const TIERS = {
    free: {
      id: 'free',
      name: 'Starter Sandbox',
      profileLabel: 'Free Tier',
      priceMonthly: 0,
      priceAnnual: 0,
      badge: 'Free Tier',
      badgeClass: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
    },
    pro: {
      id: 'pro',
      name: 'Pro Household',
      profileLabel: 'Pro Tier',
      priceMonthly: 9.99,
      priceAnnual: 89.00,
      badge: 'Pro Member',
      badgeClass: 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white border-blue-500/40 shadow-sm shadow-blue-500/20'
    },
    enterprise: {
      id: 'enterprise',
      name: 'Fleet & Landlord',
      profileLabel: 'Enterprise Tier',
      priceMonthly: 24.99,
      priceAnnual: 229.00,
      badge: 'Fleet & Landlord',
      badgeClass: 'bg-gradient-to-r from-purple-600 to-pink-600 text-white border-purple-500/40 shadow-sm shadow-purple-500/20'
    }
  };

  function isDemoSession() {
    try {
      if (typeof window !== 'undefined') {
        if (window.__forecasterClientDemoMode === true) return true;
        if (window.ForecasterAuth && typeof window.ForecasterAuth.isDemoMode === 'function' && window.ForecasterAuth.isDemoMode()) {
          return true;
        }
        if (window.ForecasterStorageSecurity && typeof window.ForecasterStorageSecurity.isDemoMode === 'function' && window.ForecasterStorageSecurity.isDemoMode()) {
          return true;
        }
      }
    } catch (_) {}
    return false;
  }

  function readStoredTier() {
    try {
      if (isDemoSession()) {
        if (typeof sessionStorage !== 'undefined') {
          return sessionStorage.getItem(SUBSCRIPTION_STORAGE_KEY);
        }
        return null;
      }
      if (typeof localStorage !== 'undefined') {
        return localStorage.getItem(SUBSCRIPTION_STORAGE_KEY);
      }
    } catch (_) {}
    return null;
  }

  function writeStoredTier(tierId) {
    try {
      if (isDemoSession()) {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem(SUBSCRIPTION_STORAGE_KEY, tierId);
        }
        return;
      }
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SUBSCRIPTION_STORAGE_KEY, tierId);
      }
    } catch (_) {}
  }

  function normalizeTierId(rawTier, role) {
    const t = String(rawTier || '').trim().toLowerCase();
    // Always honor an explicit plan value first so users (including super_admin) can switch freely
    if (t) {
      if (t.includes('enterprise') || t.includes('vip') || t.includes('fleet') || t.includes('landlord') || t.includes('property')) {
        return 'enterprise';
      }
      if (t.includes('pro')) return 'pro';
      if (t === 'free' || t.includes('free') || t.includes('starter') || t.includes('sandbox')) return 'free';
    }
    const r = String(role || '').trim().toLowerCase();
    if (r === 'super_admin' || r === 'main_admin' || r === 'main admin') {
      return 'enterprise';
    }
    return null;
  }

  function getStoredAuthUserSafe() {
    try {
      if (typeof window !== 'undefined' && window.ForecasterAuth && typeof window.ForecasterAuth.getUser === 'function') {
        const u = window.ForecasterAuth.getUser();
        if (u) return u;
      }
      if (isDemoSession()) return null;
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('forecaster_auth_user') : null;
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function persistTierToProfile(tierId) {
    const tier = TIERS[tierId];
    if (!tier) return;
    const profileLabel = tier.profileLabel;
    const demo = isDemoSession();

    if (demo) {
      if (typeof window !== 'undefined' && window.__forecasterClientDemoUser && typeof window.__forecasterClientDemoUser === 'object') {
        window.__forecasterClientDemoUser.subscription_tier = profileLabel;
        window.__forecasterClientDemoUser.tier = profileLabel;
      }
      try {
        if (typeof sessionStorage !== 'undefined') {
          const prev = JSON.parse(sessionStorage.getItem('forecaster_demo_profile_v1') || '{}');
          prev.subscription_tier = profileLabel;
          prev.tier = profileLabel;
          sessionStorage.setItem('forecaster_demo_profile_v1', JSON.stringify(prev));
        }
      } catch (_) {}
      return;
    }

    let updatedUser = null;
    try {
      if (typeof localStorage !== 'undefined') {
        const rawUser = localStorage.getItem('forecaster_auth_user');
        if (rawUser) {
          const parsed = JSON.parse(rawUser);
          if (parsed && typeof parsed === 'object') {
            parsed.subscription_tier = profileLabel;
            parsed.tier = profileLabel;
            localStorage.setItem('forecaster_auth_user', JSON.stringify(parsed));
            updatedUser = parsed;
          }
        }
        const prof = JSON.parse(localStorage.getItem('forecaster_profile_user') || '{}');
        prof.subscription_tier = profileLabel;
        prof.tier = profileLabel;
        localStorage.setItem('forecaster_profile_user', JSON.stringify(prof));
      }
    } catch (_) {}

    // Best-effort async cloud/server sync (non-blocking; offline-first local state is already saved)
    const activeUser = updatedUser || getStoredAuthUserSafe();
    if (!activeUser || activeUser.isDemo) return;

    if (
      activeUser.authProvider === 'supabase' &&
      typeof window !== 'undefined' &&
      window.ForecasterSupabase &&
      typeof window.ForecasterSupabase.updateOwnProfile === 'function'
    ) {
      Promise.resolve(window.ForecasterSupabase.updateOwnProfile({ subscription_tier: profileLabel })).catch(() => {});
    }

    const token = typeof window !== 'undefined' && window.ForecasterAuth && typeof window.ForecasterAuth.getToken === 'function'
      ? window.ForecasterAuth.getToken()
      : '';
    if (token && typeof fetch === 'function') {
      fetch('/api/auth/profile', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-User-Email': activeUser.email || ''
        },
        body: JSON.stringify({
          name: activeUser.name || 'User',
          tier: profileLabel,
          propertyRole: activeUser.propertyRole || 'tenant',
          avatarUrl: activeUser.avatarUrl || '',
          ...(activeUser.personalRentalId ? { personalRentalId: activeUser.personalRentalId } : {})
        })
      }).then((res) => (res && res.ok ? res.json() : null)).then((data) => {
        if (data && data.ok && data.user && typeof localStorage !== 'undefined') {
          if (!data.user.personalRentalId && activeUser.personalRentalId) {
            data.user.personalRentalId = activeUser.personalRentalId;
          }
          // Preserve explicit client tier in case server normalized anything else
          if (data.token) localStorage.setItem('forecaster_auth_token', data.token);
          const merged = { ...activeUser, ...data.user, subscription_tier: profileLabel, tier: profileLabel };
          localStorage.setItem('forecaster_auth_user', JSON.stringify(merged));
        }
      }).catch(() => {});
    }
  }

  window.ForecasterSubscription = {
    normalizeTierId: normalizeTierId,
    _billingCycle: 'monthly',

    getTier: function() {
      const saved = readStoredTier();
      const normalizedSaved = saved && TIERS[saved] ? saved : null;
      const activeUser = getStoredAuthUserSafe();

      if (isDemoSession()) {
        if (normalizedSaved) return normalizedSaved;
        if (activeUser) {
          const demoTier = normalizeTierId(activeUser.subscription_tier || activeUser.tier);
          if (demoTier) return demoTier;
        }
        return 'free';
      }

      if (activeUser && !activeUser.isDemo) {
        // Explicit user-selected tier stored on the user profile always wins over role defaults
        const explicitUserTier = normalizeTierId(activeUser.subscription_tier || activeUser.tier);
        if (explicitUserTier) return explicitUserTier;
        if (normalizedSaved) return normalizedSaved;
        const rawRole = String(activeUser.supabaseRole || activeUser.role || '').trim().toLowerCase();
        if (activeUser.isSuperAdmin === true || activeUser.platformRole === 'super_admin' || rawRole === 'super_admin' || rawRole === 'main_admin' || rawRole === 'main admin') {
          return 'enterprise';
        }
      }

      return normalizedSaved || 'free';
    },

    syncFromUser: function(user) {
      if (!user || typeof user !== 'object') {
        this.updateBadge();
        return this.getTier();
      }
      if (isDemoSession() || user.isDemo) {
        const savedDemo = readStoredTier();
        const resolvedDemo = (savedDemo && TIERS[savedDemo])
          ? savedDemo
          : (normalizeTierId(user.subscription_tier || user.tier) || 'free');
        writeStoredTier(resolvedDemo);
        this.updateBadge();
        return resolvedDemo;
      }
      const rawRole = String(user.supabaseRole || user.role || '').trim().toLowerCase();
      const explicitUserTier = normalizeTierId(user.subscription_tier || user.tier);
      const isPlatformSuper = user.isSuperAdmin === true || user.platformRole === 'super_admin';
      const resolved = explicitUserTier
        || ((isPlatformSuper || rawRole === 'super_admin' || rawRole === 'main_admin' || rawRole === 'main admin') ? 'enterprise' : 'free');
      writeStoredTier(resolved);
      this.updateBadge();
      return resolved;
    },

    setTier: function(tierId, opts) {
      if (!TIERS[tierId]) return;
      writeStoredTier(tierId);
      persistTierToProfile(tierId);
      this.updateBadge();
      this.renderPlans(this._billingCycle || 'monthly');
      try { window.ForecasterAuth?.syncProfileMenuActiveState?.(); } catch (_) {}
      if (typeof window !== 'undefined') {
        try {
          window.dispatchEvent(new CustomEvent('forecaster:subscription-changed', { detail: { tierId, tier: TIERS[tierId] } }));
        } catch (_) {}
      }
      if ((!opts || !opts.silent) && typeof window.triggerToast === 'function') {
        const msg = (opts && opts.toastMessage) || `Subscription updated to ${TIERS[tierId].name}!`;
        window.triggerToast(msg, (opts && opts.toastType) || 'success');
      }
    },

    returnToFreeTier: function() {
      const currentTier = this.getTier();
      if (currentTier === 'free') {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('You are already on the Free Tier.', 'info');
        }
        return;
      }
      this.setTier('free', {
        toastMessage: 'Returned to Free Tier (Starter Sandbox). All local records preserved.',
        toastType: 'info'
      });
      this.closeModal();
    },

    openModal: function() {
      const modal = document.getElementById('saas-subscription-modal');
      if (modal) {
        modal.classList.remove('hidden');
        if (modal.style) modal.style.display = 'flex';
        this.renderPlans(this._billingCycle || 'monthly');
        try { window.ForecasterAuth?.syncProfileMenuActiveState?.(); } catch (_) {}
      }
    },

    closeModal: function() {
      const modal = document.getElementById('saas-subscription-modal');
      if (modal) {
        modal.classList.add('hidden');
        if (modal.style) modal.style.display = 'none';
      }
      try { window.ForecasterAuth?.syncProfileMenuActiveState?.(); } catch (_) {}
    },

    renderPlans: function(billingCycle = 'monthly') {
      this._billingCycle = billingCycle;
      const currentTier = this.getTier();
      const isAnnual = billingCycle === 'annual';

      const proPrice = isAnnual ? '$89.00 / year' : '$9.99 / month';
      const entPrice = isAnnual ? '$229.00 / year' : '$24.99 / month';

      const proPriceEl = document.getElementById('sub-price-pro');
      const entPriceEl = document.getElementById('sub-price-ent');
      if (proPriceEl) proPriceEl.textContent = proPrice;
      if (entPriceEl) entPriceEl.textContent = entPrice;

      // Update active plan banner
      const bannerEl = document.getElementById('sub-current-plan-banner');
      if (bannerEl) {
        const curInfo = TIERS[currentTier] || TIERS.free;
        if (currentTier === 'free') {
          bannerEl.innerHTML = `
            <div class="flex items-center gap-2">
              <span class="text-slate-500 dark:text-slate-400 font-semibold">Active Plan:</span>
              <span class="px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200">${curInfo.name} (${curInfo.badge})</span>
            </div>
            <span class="text-slate-400 dark:text-slate-500 text-[11px] font-medium">Free forever &bull; No card required &bull; Full local storage</span>
          `;
        } else {
          bannerEl.innerHTML = `
            <div class="flex items-center gap-2">
              <span class="text-slate-500 dark:text-slate-400 font-semibold">Active Plan:</span>
              <span class="px-2.5 py-1 rounded-lg text-xs font-bold ${curInfo.badgeClass}">${curInfo.name} (${curInfo.badge})</span>
            </div>
            <button type="button" onclick="window.ForecasterSubscription.returnToFreeTier()" class="px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800 transition flex items-center gap-1.5 shadow-sm cursor-pointer">
              <span>↩️</span> Return to Free Tier
            </button>
          `;
        }
      }

      // Update button labels
      const freeBtn = document.getElementById('sub-btn-free');
      const proBtn = document.getElementById('sub-btn-pro');
      const entBtn = document.getElementById('sub-btn-ent');

      if (freeBtn) {
        const isFree = currentTier === 'free';
        freeBtn.textContent = isFree ? 'Current Plan' : 'Return to Free Tier';
        freeBtn.disabled = isFree;
        freeBtn.className = isFree
          ? 'w-full py-2.5 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-700 text-slate-400 dark:text-slate-500 cursor-default'
          : 'w-full py-2.5 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white shadow-md shadow-amber-500/20 transition cursor-pointer';
      }

      if (proBtn) {
        const isPro = currentTier === 'pro';
        proBtn.textContent = isPro ? 'Current Plan' : 'Select Pro Plan';
        proBtn.disabled = isPro;
        proBtn.className = isPro
          ? 'w-full py-2.5 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-700 text-slate-400 dark:text-slate-500 cursor-default'
          : 'w-full py-2.5 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-md shadow-blue-500/20 transition cursor-pointer';
      }

      if (entBtn) {
        const isEnt = currentTier === 'enterprise';
        entBtn.textContent = isEnt ? 'Current Plan' : 'Select Fleet & Landlord';
        entBtn.disabled = isEnt;
        entBtn.className = isEnt
          ? 'w-full py-2.5 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-700 text-slate-400 dark:text-slate-500 cursor-default'
          : 'w-full py-2.5 rounded-xl text-xs font-bold bg-purple-600 hover:bg-purple-700 text-white shadow-md shadow-purple-500/20 transition cursor-pointer';
      }
    },

    checkout: function(planId, billingCycle = 'monthly') {
      if (planId === 'free') {
        this.returnToFreeTier();
        return;
      }

      // 1. Check if running inside App Store or Google Play WebView
      if (window.ForecasterNativeBridge && window.ForecasterNativeBridge.isWebView()) {
        window.ForecasterNativeBridge.postMessage('initiateInAppPurchase', {
          productId: `com.forecasterpro.sub.${planId}.${billingCycle}`,
          planId: planId,
          billingCycle: billingCycle
        });
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Connecting to App Store / Google Play In-App Billing...', 'info');
        }
        return;
      }

      // 2. Web Stripe / Paddle checkout hook placeholder
      console.log(`[Forecaster Subscription] Hook triggered: Checkout for ${planId} (${billingCycle})`);
      
      // Sandbox implementation: activate tier and confirm
      this.setTier(planId);
      this.closeModal();
    },

    openBillingPortal: function() {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Connecting to Customer Billing Portal...', 'info');
      }
    },

    updateBadge: function() {
      const tierId = this.getTier();
      const tier = TIERS[tierId] || TIERS.free;
      const isAr = Boolean(typeof window !== 'undefined' && window.ForecasterI18n && typeof window.ForecasterI18n.isRtl === 'function' && window.ForecasterI18n.isRtl());

      const headerBadges = document.querySelectorAll('.saas-subscription-badge');
      headerBadges.forEach(b => {
        const isDropdownPill = b.id === 'dropdown-user-tier';
        b.className = isDropdownPill
          ? `saas-subscription-badge inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider border cursor-pointer hover:opacity-90 active:scale-[0.98] transition focus-visible:outline-2 focus-visible:outline-blue-600 ${tier.badgeClass}`
          : `saas-subscription-badge inline-flex items-center px-2.5 py-1 rounded-xl text-[11px] font-bold border cursor-pointer transition ${tier.badgeClass}`;
        b.textContent = isDropdownPill ? `💎 ${tier.badge}` : tier.badge;
        if (isDropdownPill) {
          const label = isAr ? `إدارة خطة الاشتراك (${tier.badge})` : `Manage Subscription Plan (${tier.badge})`;
          b.title = label;
          b.setAttribute('aria-label', label);
        }
      });

      // Quick-action return buttons in dropdown and mobile drawer
      const menuReturnBtn = document.getElementById('menu-return-free-btn');
      if (menuReturnBtn) {
        if (tierId !== 'free') {
          menuReturnBtn.classList.remove('hidden');
        } else {
          menuReturnBtn.classList.add('hidden');
        }
      }

      const drawerReturnBtn = document.getElementById('drawer-return-free-btn');
      if (drawerReturnBtn) {
        if (tierId !== 'free') {
          drawerReturnBtn.classList.remove('hidden');
        } else {
          drawerReturnBtn.classList.add('hidden');
        }
      }
    }
  };

  window.addEventListener('DOMContentLoaded', function() {
    window.ForecasterSubscription.updateBadge();
  });
  window.addEventListener('forecaster:lang-changed', function() {
    window.ForecasterSubscription.updateBadge();
  });
})();
