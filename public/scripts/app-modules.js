/**
 * ============================================================================
 * FORECASTER PRO - ENTERPRISE EXTENSION MODULES
 * Payment Accounts, Settings, Dark Mode, Notification Center, Widgets & Analytics
 * ============================================================================
 */
(function() {
  'use strict';

  /* -------------------------------------------------------------------------
   * 1. THEME & DARK MODE CONTROLLER (Light / Dark / System)
   * ------------------------------------------------------------------------- */
  window.getThemeMode = function() {
    try {
      const saved = localStorage.getItem('pro_theme');
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    } catch (err) {}
    return 'system';
  };

  window.applyThemeFromPreference = function() {
    const mode = window.getThemeMode();
    let prefersDark = false;
    try {
      prefersDark = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    } catch (err) {}
    const shouldBeDark = mode === 'dark' || (mode === 'system' && prefersDark);
    document.documentElement.classList.toggle('dark', shouldBeDark);
    window.syncThemeIcons();
    window.syncChartDefaultsToTheme();
    if (window.ForecasterSettings && typeof window.ForecasterSettings.syncThemePills === 'function') {
      window.ForecasterSettings.syncThemePills();
    }
  };

  window.setThemeMode = function(mode) {
    const normalized = (mode === 'light' || mode === 'dark' || mode === 'system') ? mode : 'system';
    try { localStorage.setItem('pro_theme', normalized); } catch (err) {}
    window.applyThemeFromPreference();
    if (typeof window.renderAllViews === 'function') {
      window.renderAllViews();
    }
  };

  window.syncChartDefaultsToTheme = function() {
    try {
      if (typeof Chart === 'undefined' || !Chart.defaults) return;
      const isDark = document.documentElement.classList.contains('dark');
      Chart.defaults.color = isDark ? '#94a3b8' : '#64748b';
      Chart.defaults.borderColor = isDark ? '#334155' : '#e2e8f0';
    } catch (e) {}
  };

  window.syncThemeIcons = function() {
    const isDark = document.documentElement.classList.contains('dark');
    document.querySelectorAll('.moon-icon').forEach(function(el) {
      el.classList.toggle('hidden', isDark);
    });
    document.querySelectorAll('.sun-icon').forEach(function(el) {
      el.classList.toggle('hidden', !isDark);
    });
  };

  window.toggleDarkMode = function() {
    const isDark = !document.documentElement.classList.contains('dark');
    window.setThemeMode(isDark ? 'dark' : 'light');
  };

  try {
    const media = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
    if (media && typeof media.addEventListener === 'function') {
      media.addEventListener('change', function() {
        if (window.getThemeMode() === 'system') {
          window.applyThemeFromPreference();
          if (typeof window.renderAllViews === 'function') window.renderAllViews();
        }
      });
    }
  } catch (err) {}

  // Mobile "More" Drawer Controller
  window.toggleMobileDrawer = function(forceOpen) {
    const drawer = document.getElementById('mobile-more-drawer');
    if (!drawer) return;
    const isCurrentlyOpen = !drawer.classList.contains('hidden');
    const shouldOpen = (typeof forceOpen === 'boolean') ? forceOpen : !isCurrentlyOpen;
    if (shouldOpen) {
      if (window.ForecasterAuth && typeof window.ForecasterAuth.closeProfileDropdown === 'function') {
        try { window.ForecasterAuth.closeProfileDropdown(); } catch (_) {}
      }
      drawer.classList.remove('hidden');
      drawer.setAttribute('aria-hidden', 'false');
      if (drawer.style) drawer.style.display = 'flex';
      document.body.classList.add('overflow-hidden');
      try {
        if (typeof lucide !== 'undefined' && lucide.createIcons) lucide.createIcons();
      } catch (e) {}
    } else {
      drawer.classList.add('hidden');
      drawer.setAttribute('aria-hidden', 'true');
      if (drawer.style) drawer.style.display = 'none';
      document.body.classList.remove('overflow-hidden');
    }
    document.querySelectorAll('[aria-controls="mobile-more-drawer"]').forEach(btn => {
      btn.setAttribute('aria-expanded', String(shouldOpen));
    });
  };

  document.addEventListener('keydown', function(event) {
    if (event.key !== 'Escape') return;
    const drawer = document.getElementById('mobile-more-drawer');
    if (drawer && !drawer.classList.contains('hidden')) {
      window.toggleMobileDrawer(false);
    }
  });

  /* -------------------------------------------------------------------------
   * 2. SETTINGS DROPDOWN & SANDBOX CONTROLLER
   * ------------------------------------------------------------------------- */
  window.toggleSettingsMenu = function(e) {
    if (e) {
      try { e.preventDefault(); e.stopPropagation(); } catch (_) {}
    }
    if (window.ForecasterSettings && typeof window.ForecasterSettings.openModal === 'function') {
      window.ForecasterSettings.openModal('general');
    }
  };

  window.confirmRefreshSandbox = function() {
    if (window.ForecasterAuth && typeof window.ForecasterAuth.closeProfileDropdown === 'function') {
      window.ForecasterAuth.closeProfileDropdown();
    }
    if (window.ForecasterSettings && typeof window.ForecasterSettings.closeModal === 'function') {
      window.ForecasterSettings.closeModal();
    }
    const isSuperAdmin = !!(
      typeof window !== 'undefined' &&
      window.ForecasterAuth &&
      typeof window.ForecasterAuth.isSuperAdmin === 'function' &&
      window.ForecasterAuth.isSuperAdmin()
    );
    if (!isSuperAdmin) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Restricted: Super Admin privileges required.', 'error');
      }
      return false;
    }
    if (typeof window.triggerToast === 'function') {
      window.triggerToast('Refreshing sandbox environment...', 'info');
    }
    setTimeout(() => location.reload(), 500);
    return true;
  };

  window.confirmDeleteAllData = async function() {
    if (window.ForecasterAuth && typeof window.ForecasterAuth.closeProfileDropdown === 'function') {
      window.ForecasterAuth.closeProfileDropdown();
    }
    if (window.ForecasterSettings && typeof window.ForecasterSettings.closeModal === 'function') {
      window.ForecasterSettings.closeModal();
    }

    const isSuperAdmin = !!(
      typeof window !== 'undefined' &&
      window.ForecasterAuth &&
      typeof window.ForecasterAuth.isSuperAdmin === 'function' &&
      window.ForecasterAuth.isSuperAdmin()
    );

    const modalTitle = isSuperAdmin ? 'Delete All Database Input' : 'Reset My Workspace Data';
    const modalMessage = isSuperAdmin
      ? 'This will PERMANENTLY delete ALL local sandbox database input — every transaction, inventory batch, pharmacy record, payment account, vehicle, and transfer. This cannot be undone.'
      : 'This will permanently clear all of your personal/local workspace records on this device (transactions, inventory batches, pharmacy logs, accounts, vehicles, and rentals). Global records and other users are unaffected. This action cannot be undone.';
    const confirmLabel = isSuperAdmin ? 'Delete All Data' : 'Reset My Workspace';

    let confirmed = false;
    if (window.ForecasterAuth && typeof window.ForecasterAuth.showAdminConfirm === 'function') {
      confirmed = await window.ForecasterAuth.showAdminConfirm(
        modalTitle,
        modalMessage,
        confirmLabel,
        true,
        { requireConfirmText: 'DELETE' }
      );
    } else if (typeof prompt === 'function') {
      const typed = prompt(modalMessage + '\n\nType DELETE to confirm:');
      confirmed = String(typed || '').trim() === 'DELETE';
    }
    if (!confirmed) return false;

    const keysToWipe = [
      'pro_transactions', 'pro_stock', 'pro_pharmacy', 'pro_budget_limits',
      'pro_accounts', 'pro_account_transfers', 'pro_expenses', 'pro_income',
      'pro_vehicles', 'pro_vehicle_fuel', 'pro_vehicle_maintenance',
      'pro_rental_contracts_v1', 'pro_rental_properties_v1',
      'pro_rental_tenants_v1', 'pro_rental_receipts_v1',
      'pro_rental_deposit_deductions_v1', 'pro_rental_notifications_v1',
      'pro_medical_cases_v1', 'pro_medical_deduction_logs_v1', 'pro_family_members_v1',
      'pro_spare_parts', 'pro_hidden_items', 'pro_installment_plans_v1',
      'forecaster_sync_queue_v1'
    ];
    keysToWipe.forEach(key => {
      try { localStorage.removeItem(key); } catch (err) {}
    });
    if (!(typeof window.isDemoUser === 'function' && window.isDemoUser())) {
      try { window.ForecasterAttachmentStaging?.clearAll?.(); } catch (_) {}
    }

    if (typeof window.triggerToast === 'function') {
      window.triggerToast(
        isSuperAdmin
          ? 'All database input deleted. Reloading a fresh sandbox...'
          : 'Your workspace data has been reset. Reloading clean workspace...',
        'success'
      );
    }
    setTimeout(() => location.reload(), 700);
    return true;
  };

  /* -------------------------------------------------------------------------
   * 3. HIDE & UNHIDE ITEMS MODAL
   * ------------------------------------------------------------------------- */
  window.openUnhideItemsModal = function() {
    if (window.ForecasterAuth && typeof window.ForecasterAuth.closeProfileDropdown === 'function') {
      window.ForecasterAuth.closeProfileDropdown();
    }
    if (window.ForecasterSettings && typeof window.ForecasterSettings.closeModal === 'function') {
      window.ForecasterSettings.closeModal();
    }

    const hiddenSpareParts = (window.stockData || []).filter(s => s.isHidden && (s.itemType === 'vehicle-spare-part' || s.itemType === 'residential-spare-part' || s.category === 'Spare Parts'));
    const hiddenStock = (window.stockData || []).filter(s => s.isHidden && s.itemType !== 'vehicle-spare-part' && s.itemType !== 'residential-spare-part' && s.category !== 'Spare Parts');
    const hiddenPharmacy = (window.pharmacyData || []).filter(p => p.isHidden);
    const list = document.getElementById('unhide-items-list');
    if (list) {
      let html = '';

      if (hiddenSpareParts.length) {
        html += `<p class="text-[10px] font-black uppercase text-blue-600 dark:text-blue-400 pt-1">🧰 Hidden Spare Parts</p>`;
        hiddenSpareParts.forEach(sp => {
          html += `
            <div class="flex items-center justify-between bg-slate-50 dark:bg-slate-800 p-3 rounded-xl">
              <div>
                <p class="text-xs font-bold text-slate-900 dark:text-white">${sp.name}</p>
                <p class="text-[10px] text-slate-400 font-semibold uppercase mt-0.5">${sp.quantity} ${sp.unit || 'pcs'} • SKU: ${sp.sku || 'N/A'}</p>
              </div>
              <button onclick="unhideStockBatch('${sp.id}')" class="text-[10px] text-blue-600 font-bold hover:underline">Unhide</button>
            </div>
          `;
        });
      }

      if (hiddenStock.length) {
        html += `<p class="text-[10px] font-black uppercase text-slate-400 pt-2">📦 Hidden Inventory Batches</p>`;
        hiddenStock.forEach(s => {
          html += `
            <div class="flex items-center justify-between bg-slate-50 dark:bg-slate-800 p-3 rounded-xl">
              <div>
                <p class="text-xs font-bold text-slate-900 dark:text-white">${s.name}</p>
                <p class="text-[10px] text-slate-400 font-semibold uppercase mt-0.5">${s.quantity} ${s.unit} • Exp: ${s.expDate || 'N/A'}</p>
              </div>
              <button onclick="unhideStockBatch('${s.id}')" class="text-[10px] text-blue-600 font-bold hover:underline">Unhide</button>
            </div>
          `;
        });
      }

      if (hiddenPharmacy.length) {
        html += `<p class="text-[10px] font-black uppercase text-slate-400 pt-2">💊 Hidden Medication Batches</p>`;
        hiddenPharmacy.forEach(p => {
          html += `
            <div class="flex items-center justify-between bg-slate-50 dark:bg-slate-800 p-3 rounded-xl">
              <div>
                <p class="text-xs font-bold text-slate-900 dark:text-white">${p.name}</p>
                <p class="text-[10px] text-slate-400 font-semibold uppercase mt-0.5">${p.quantity} ${p.unit} • Exp: ${p.expDate || 'N/A'}</p>
              </div>
              <button onclick="unhidePharmacyBatch('${p.id}')" class="text-[10px] text-blue-600 font-bold hover:underline">Unhide</button>
            </div>
          `;
        });
      }

      if (!hiddenSpareParts.length && !hiddenStock.length && !hiddenPharmacy.length) {
        html = `<div class="text-center py-8 text-slate-400 font-semibold text-xs">No hidden items — everything you've registered is currently visible.</div>`;
      }

      list.innerHTML = html;
    }

    const modal = document.getElementById('custom-modal');
    if (modal) {
      modal.classList.remove('hidden');
      if (modal.style) modal.style.display = 'flex';
    }
    const unhideModal = document.getElementById('unhide-items-modal');
    if (unhideModal) unhideModal.classList.remove('hidden');
  };

  function notifyCloudSyncChanged() {
    if (typeof window.isDemoUser === 'function' && window.isDemoUser()) return;
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
  }

  function persistModuleList(key, list) {
    if (typeof window.isDemoUser === 'function' && window.isDemoUser()) return;
    if (typeof window.safePersistLocalKey === 'function') {
      window.safePersistLocalKey(key, JSON.stringify(list));
    } else {
      localStorage.setItem(key, JSON.stringify(list));
    }
  }

  window.hideStockBatch = function(id) {
    const item = (window.stockData || []).find(s => s.id === id);
    if (!item) return;
    item.isHidden = true;
    persistModuleList('pro_stock', window.stockData);
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertStockItem === 'function') {
      window.ForecasterSupabase.upsertStockItem(item);
    }
    notifyCloudSyncChanged();
    if (typeof window.triggerToast === 'function') window.triggerToast('Batch hidden from active inventory.', 'info');
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.unhideStockBatch = function(id) {
    const item = (window.stockData || []).find(s => s.id === id);
    if (!item) return;
    item.isHidden = false;
    persistModuleList('pro_stock', window.stockData);
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertStockItem === 'function') {
      window.ForecasterSupabase.upsertStockItem(item);
    }
    notifyCloudSyncChanged();
    if (typeof window.triggerToast === 'function') window.triggerToast('Batch restored to active inventory.', 'success');
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
    window.openUnhideItemsModal();
  };

  window.hidePharmacyBatch = function(id) {
    const item = (window.pharmacyData || []).find(p => p.id === id);
    if (!item) return;
    item.isHidden = true;
    persistModuleList('pro_pharmacy', window.pharmacyData);
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertStockItem === 'function') {
      window.ForecasterSupabase.upsertStockItem(item, 'pharmacy');
    }
    notifyCloudSyncChanged();
    if (typeof window.triggerToast === 'function') window.triggerToast('Batch hidden from medication database.', 'info');
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.unhidePharmacyBatch = function(id) {
    const item = (window.pharmacyData || []).find(p => p.id === id);
    if (!item) return;
    item.isHidden = false;
    persistModuleList('pro_pharmacy', window.pharmacyData);
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertStockItem === 'function') {
      window.ForecasterSupabase.upsertStockItem(item, 'pharmacy');
    }
    notifyCloudSyncChanged();
    if (typeof window.triggerToast === 'function') window.triggerToast('Batch restored to medication database.', 'success');
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
    window.openUnhideItemsModal();
  };

  /* -------------------------------------------------------------------------
   * 4. NOTIFICATION CENTER SYSTEM (7-Day Auto-Removal of Read Alerts)
   * ------------------------------------------------------------------------- */
  const NOTIFICATION_READ_KEY = 'pro_notification_read_signatures_v2';
  const LEGACY_READ_KEY = 'pro_notification_read_signatures';
  const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
  let notificationReadMap = {}; // { [signature]: readTimestamp }
  const NOTIFICATION_SIG_MAP = new Map();

  function loadNotificationReadState() {
    try {
      let stored = JSON.parse(localStorage.getItem(NOTIFICATION_READ_KEY) || 'null');
      if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
        stored = {};
        const legacy = JSON.parse(localStorage.getItem(LEGACY_READ_KEY) || '[]');
        if (Array.isArray(legacy)) {
          const now = Date.now();
          legacy.forEach(sig => { stored[sig] = now; });
        }
      }
      // Prune any read notifications older than 7 days from their read date
      const now = Date.now();
      const pruned = {};
      for (const [sig, timestamp] of Object.entries(stored)) {
        const readAt = Number(timestamp) || now;
        if (now - readAt < SEVEN_DAYS_MS) {
          pruned[sig] = readAt;
        }
      }
      notificationReadMap = pruned;
      saveNotificationReadState();
    } catch (err) {
      notificationReadMap = {};
    }
  }

  function saveNotificationReadState() {
    try {
      localStorage.setItem(NOTIFICATION_READ_KEY, JSON.stringify(notificationReadMap));
    } catch (err) {}
  }
  loadNotificationReadState();

  window.toggleNotificationCenter = function(event) {
    if (event) event.stopPropagation();
    const menu = document.getElementById('notification-dropdown');
    const bell = document.getElementById('notification-bell-btn');
    if (!menu || !bell) return;
    const willOpen = menu.classList.contains('hidden');

    if (willOpen && window.ForecasterAuth && typeof window.ForecasterAuth.closeProfileDropdown === 'function') {
      window.ForecasterAuth.closeProfileDropdown();
    }

    menu.classList.toggle('hidden', !willOpen);
    bell.setAttribute('aria-expanded', String(willOpen));
  };

  window.reviewNotification = function(event, element) {
    if (event) event.stopPropagation();
    if (!element) return;
    const notifIdx = element.dataset?.notifIdx;
    const signature = (notifIdx !== undefined && NOTIFICATION_SIG_MAP.has(notifIdx))
      ? NOTIFICATION_SIG_MAP.get(notifIdx)
      : '';
    if (signature) {
      notificationReadMap[signature] = Date.now();
      saveNotificationReadState();
    }
    element.classList.add('notification-read');
    element.classList.add('opacity-60');
    window.syncNotificationUnreadBadge();
  };

  window.markAllNotificationsRead = function(event) {
    if (event) event.stopPropagation();
    const now = Date.now();
    document.querySelectorAll('#notification-list .notification-item').forEach(element => {
      const notifIdx = element.dataset?.notifIdx;
      const signature = (notifIdx !== undefined && NOTIFICATION_SIG_MAP.has(notifIdx))
        ? NOTIFICATION_SIG_MAP.get(notifIdx)
        : '';
      if (signature) notificationReadMap[signature] = now;
      element.classList.add('notification-read');
      element.classList.add('opacity-60');
    });
    saveNotificationReadState();
    window.syncNotificationUnreadBadge();
  };

  window.clearAllReadNotifications = function(event) {
    if (event) event.stopPropagation();
    const now = Date.now();
    for (const sig of Object.keys(notificationReadMap)) {
      notificationReadMap[sig] = now - SEVEN_DAYS_MS - 1000;
    }
    saveNotificationReadState();
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
    if (typeof window.triggerToast === 'function') window.triggerToast('Read notifications cleared.', 'info');
  };

  window.syncNotificationUnreadBadge = function() {
    const badge = document.getElementById('notification-unread-badge');
    const list = document.getElementById('notification-list');
    if (!badge || !list) return;
    const unread = list.querySelectorAll('.notification-item:not(.notification-read)').length;
    badge.textContent = unread > 99 ? '99+' : String(unread);
    badge.classList.toggle('hidden', unread === 0);
  };

  function renderNotificationCenter(alertHTML) {
    const list = document.getElementById('notification-list');
    const badge = document.getElementById('notification-unread-badge');
    if (!list || !badge) return;

    if (!alertHTML || !alertHTML.length) {
      list.innerHTML = '<div class="text-center py-8 text-xs font-semibold text-slate-400">No active notifications.</div>';
      badge.classList.add('hidden');
      badge.textContent = '0';
      return;
    }

    const now = Date.now();

    // 1. Remove notifications that were marked as read more than 7 days ago
    const activeAlerts = alertHTML.filter(html => {
      const temp = document.createElement('div');
      temp.innerHTML = html;
      const title = temp.querySelector('h5')?.innerText?.trim() || temp.querySelector('.font-extrabold')?.innerText?.trim() || 'System Alert';
      const desc = temp.querySelector('p')?.innerText?.trim() || temp.querySelector('.font-medium')?.innerText?.trim() || temp.innerText?.slice(0, 90) || '';
      const signature = `${title}::${desc}`;

      const readAt = notificationReadMap[signature];
      if (readAt) {
        const elapsed = now - readAt;
        if (elapsed >= SEVEN_DAYS_MS) {
          // Remove notification after 7 days from read date
          delete notificationReadMap[signature];
          return false;
        }
      }
      return true;
    });

    saveNotificationReadState();

    if (!activeAlerts.length) {
      list.innerHTML = '<div class="text-center py-8 text-xs font-semibold text-slate-400">All caught up! No active notifications.</div>';
      badge.classList.add('hidden');
      badge.textContent = '0';
      return;
    }

    let unreadCount = 0;
    NOTIFICATION_SIG_MAP.clear();
    list.innerHTML = activeAlerts.map((html, idx) => {
      const temp = document.createElement('div');
      temp.innerHTML = html;
      const title = temp.querySelector('h5')?.innerText?.trim() || temp.querySelector('.font-extrabold')?.innerText?.trim() || 'System Alert';
      const desc = temp.querySelector('p')?.innerText?.trim() || temp.querySelector('.font-medium')?.innerText?.trim() || temp.innerText?.slice(0, 90) || '';
      const signature = `${title}::${desc}`;
      const notifKey = String(idx);
      NOTIFICATION_SIG_MAP.set(notifKey, signature);
      const readAt = notificationReadMap[signature];
      const isRead = !!readAt;
      if (!isRead) unreadCount++;

      let readMeta = '';
      if (isRead) {
        const daysLeft = Math.max(1, Math.ceil((SEVEN_DAYS_MS - (now - readAt)) / (24 * 60 * 60 * 1000)));
        readMeta = `<span class="text-[9px] text-slate-400 font-medium">✓ Read · auto-removes in ${daysLeft}d</span>`;
      } else {
        readMeta = `<span class="inline-flex items-center gap-1 text-[9px] text-blue-600 dark:text-blue-400 font-bold"><span class="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse"></span> New Alert</span>`;
      }

      const pendingRoot = temp.querySelector('[data-notif-kind="pending_confirmation"]');
      const isPendingAlert = Boolean(pendingRoot);
      const isOverduePending = Boolean(pendingRoot && pendingRoot.getAttribute('data-overdue') === 'true');
      const unreadBorderCls = isPendingAlert
        ? (isOverduePending ? 'border-s-4 border-s-rose-500' : 'border-s-4 border-s-amber-500')
        : 'border-s-4 border-s-blue-500';
      const pendingTxnAttr = pendingRoot?.getAttribute('data-pending-txn-id')
        ? ` data-pending-txn-id="${pendingRoot.getAttribute('data-pending-txn-id').replace(/"/g, '&quot;')}"`
        : '';

      return `
        <div class="notification-item ${isPendingAlert ? 'notification-pending-item ' : ''}${isRead ? 'notification-read opacity-65 bg-slate-50/80 dark:bg-slate-700/40' : `bg-slate-50 dark:bg-slate-700/70 ${unreadBorderCls}`} p-3 rounded-xl transition hover:shadow-sm cursor-pointer" data-notif-idx="${notifKey}"${pendingTxnAttr} onclick="reviewNotification(event, this)">
          <div class="flex items-center justify-between pb-1 mb-1 border-b border-slate-200/50 dark:border-slate-600/50">
            ${readMeta}
            <span class="text-[9px] text-slate-400 font-semibold">${isRead ? 'Marked Read' : (isPendingAlert ? 'Action Required' : 'Tap to mark read')}</span>
          </div>
          ${html}
        </div>
      `;
    }).join('');

    badge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
    badge.classList.toggle('hidden', unreadCount === 0);
  }

  document.addEventListener('click', function(event) {
    const center = document.getElementById('notification-center');
    const menu = document.getElementById('notification-dropdown');
    const bell = document.getElementById('notification-bell-btn');
    if (!center || !menu || !bell) return;
    if (!center.contains(event.target)) {
      menu.classList.add('hidden');
      bell.setAttribute('aria-expanded', 'false');
    }
  });

  /* -------------------------------------------------------------------------
   * 5. SPENDING LAST 7 DAYS WIDGET
   * ------------------------------------------------------------------------- */
  let spend7dChartInstance = null;

  window.renderSpend7DaysWidget = function() {
    const canvas = document.getElementById('spend7dChart');
    if (!canvas || typeof Chart === 'undefined') return;

    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      days.push(d);
    }
    const isSettled = t => (typeof window.isSettledTransaction === 'function') ? window.isSettledTransaction(t) : (!t || String(t.status || '').toLowerCase() !== 'pending');
    const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const dayLabel = d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

    const dailyExpense = days.map(d => {
      const key = dayKey(d);
      return (window.transactions || [])
        .filter(t => t && isSettled(t) && t.type === 'expense' && t.date === key)
        .reduce((s, t) => s + parseFloat(t.amount || 0), 0);
    });

    const totalExpense7d = dailyExpense.reduce((s, v) => s + v, 0);
    const totalIncome7d = days.reduce((sum, d) => {
      const key = dayKey(d);
      const isEarned = (t) => (typeof window.isExternalEarnedIncomeTransaction === 'function')
        ? window.isExternalEarnedIncomeTransaction(t)
        : (t && t.type === 'income' && !t.isCrossWorkspaceTransferIn && t.incomingScope !== 'another_workspace');
      return sum + (window.transactions || [])
        .filter(t => t && isSettled(t) && isEarned(t) && t.date === key)
        .reduce((s, t) => s + parseFloat(t.amount || 0), 0);
    }, 0);

    const totalEl = document.getElementById('spend7d-total');
    const incomeEl = document.getElementById('spend7d-income-pill');
    const expenseEl = document.getElementById('spend7d-expense-pill');
    const startEl = document.getElementById('spend7d-date-start');
    const endEl = document.getElementById('spend7d-date-end');

    const exp7dTxt = `EGP ${totalExpense7d.toFixed(2)}`;
    const inc7dTxt = `EGP ${totalIncome7d.toFixed(2)}`;
    if (window.ForecasterPrivacy?.setElementText) {
      if (totalEl) window.ForecasterPrivacy.setElementText(totalEl, exp7dTxt, '••••••');
      if (incomeEl) window.ForecasterPrivacy.setElementText(incomeEl, inc7dTxt, '••••••');
      if (expenseEl) window.ForecasterPrivacy.setElementText(expenseEl, exp7dTxt, '••••••');
    } else {
      if (totalEl) totalEl.innerText = exp7dTxt;
      if (incomeEl) incomeEl.innerText = inc7dTxt;
      if (expenseEl) expenseEl.innerText = exp7dTxt;
    }
    if (startEl) startEl.innerText = dayLabel(days[0]);
    if (endEl) endEl.innerText = dayLabel(days[days.length - 1]);

    const dayLabels = days.map(dayLabel);

    if (spend7dChartInstance) {
      const curData = spend7dChartInstance.data.datasets[0].data;
      const isUnchanged = curData && curData.length === dailyExpense.length && curData.every((v, i) => v === dailyExpense[i]);
      if (isUnchanged) return;
      spend7dChartInstance.data.labels = dayLabels;
      spend7dChartInstance.data.datasets[0].data = dailyExpense;
      spend7dChartInstance.update('none');
      return;
    }

    const ctx = canvas.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, 0, 160);
    gradient.addColorStop(0, 'rgba(244, 63, 94, 0.35)');
    gradient.addColorStop(1, 'rgba(244, 63, 94, 0)');

    spend7dChartInstance = new Chart(ctx, {
      type: 'line',
      data: {
        labels: dayLabels,
        datasets: [{
          data: dailyExpense,
          borderColor: '#f43f5e',
          backgroundColor: gradient,
          borderWidth: 2.5,
          fill: true,
          tension: 0.45,
          pointRadius: 0,
          pointHoverRadius: 4,
          pointHoverBackgroundColor: '#f43f5e'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { enabled: true } },
        scales: {
          x: { display: false, grid: { display: false } },
          y: { display: false, grid: { display: false }, beginAtZero: true }
        },
        interaction: { intersect: false, mode: 'index' }
      }
    });
  };

  /* -------------------------------------------------------------------------
   * 6. DASHBOARD PAYMENT ACCOUNTS ANALYSIS DOUGHNUT CHART
   * ------------------------------------------------------------------------- */
  let dashboardAccountsChartInstance = null;

  window.accountIcon = function(type) {
    if (type === 'general') return '🗂️';
    if (type === 'cash') return '💵';
    if (type === 'bank_account' || type === 'bank') return '🏦';
    if (type === 'card' || type === 'credit') return '💳';
    if (type === 'wallet') return '📱';
    if (type === 'nbfi') return '💼';
    if (type === 'clearing') return '⏳';
    return '🗂️';
  };

  window.renderDashboardAccountsAnalysis = function() {
    const tbody = document.getElementById('dashboard-accounts-table-body');
    const canvas = document.getElementById('dashboardAccountsChart');
    if (!tbody) return;

    const hasPairedFeeTxn = (tr) => Boolean(
      tr && (
        tr.linkedFeeTxnId ||
        (tr.transferGroupId && (window.transactions || []).some(t => t && t.transferGroupId === tr.transferGroupId && t.isInstaPayFee))
      )
    );
    const isSettled = t => (typeof window.isSettledTransaction === 'function') ? window.isSettledTransaction(t) : (!t || (String(t.status || '').toLowerCase() !== 'pending' && String(t.status || '').toLowerCase() !== 'pending_confirmation'));
    const isAccounted = t => (typeof window.isLedgerAccountedTransaction === 'function') ? window.isLedgerAccountedTransaction(t) : (isSettled(t) && !t.isHandoffClearing);
    const isAr = (typeof window.getAppLanguageSafe === 'function' && window.getAppLanguageSafe() === 'ar');
    const allAccs = Array.isArray(window.accounts) ? window.accounts : [];
    const isLinkedDebit = (a) => (typeof window.isLinkedDebitCardAccount === 'function')
      ? window.isLinkedDebitCardAccount(a)
      : false;
    const data = allAccs.filter(acc => acc && !isLinkedDebit(acc)).map(acc => {
      const childDebitIds = new Set(
        allAccs
          .filter(c => c && isLinkedDebit(c) && String(c.parentAccountId ?? c.parent_account_id ?? '').trim() === String(acc.id))
          .map(c => c.id)
      );
      const matchAcc = (t) => {
        const tid = (t.paymentMethodId || t.accountId || '');
        return tid === acc.id || childDebitIds.has(tid);
      };
      const income = (window.transactions || []).filter(t => t && isAccounted(t) && t.type === 'income' && matchAcc(t)).reduce((s, t) => s + parseFloat(t.amount || 0), 0);
      const expense = (window.transactions || []).filter(t => t && isAccounted(t) && t.type === 'expense' && matchAcc(t)).reduce((s, t) => s + parseFloat(t.amount || 0), 0);
      const transfersIn = (window.accountTransfers || []).filter(tr => tr.toId === acc.id).reduce((s, tr) => s + parseFloat(tr.amount || 0), 0);
      const transfersOut = (window.accountTransfers || []).filter(tr => tr.fromId === acc.id).reduce((s, tr) => s + parseFloat(tr.amount || 0) + (!hasPairedFeeTxn(tr) ? (parseFloat(tr.fee) || 0) : 0), 0);
      const netBalance = (parseFloat(acc.initialBalance) || 0) + income - expense + transfersIn - transfersOut;
      return { acc, income, expense, transfersIn, transfersOut, netBalance };
    });

    const escSafe = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    tbody.innerHTML = data.map(d => {
      const safeLast4 = (d.acc.last4 && /^\d{4}$/.test(String(d.acc.last4))) ? ` <span data-privacy-field="pii" class="text-[10px] font-mono text-slate-500 dark:text-slate-400">•••• ${d.acc.last4}</span>` : '';
      const clearingBadge = d.acc.type === 'clearing'
        ? ` <span class="px-1.5 py-0.5 rounded text-[9px] font-black bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">${isAr ? 'تسوية' : 'Clearing'}</span>`
        : '';
      return `
      <tr class="hover:bg-slate-50 dark:hover:bg-slate-800 transition">
        <td class="py-2 px-2 font-semibold text-slate-900 dark:text-white">${window.accountIcon(d.acc.type)} ${escSafe(d.acc.label)}${safeLast4}${clearingBadge}</td>
        <td data-privacy-field="money" class="py-2 px-2 text-right text-emerald-700 dark:text-emerald-400 font-bold">EGP ${d.income.toFixed(2)}</td>
        <td data-privacy-field="money" class="py-2 px-2 text-right text-rose-600 dark:text-rose-400 font-bold">EGP ${d.expense.toFixed(2)}</td>
        <td data-privacy-field="money" class="py-2 px-2 text-right text-indigo-700 dark:text-indigo-400 font-bold">+${d.transfersIn.toFixed(0)} / -${d.transfersOut.toFixed(0)}</td>
        <td data-privacy-field="money" class="py-2 px-2 text-right font-extrabold ${d.netBalance < 0 ? 'text-rose-600' : 'text-slate-900 dark:text-white'}">EGP ${d.netBalance.toFixed(2)}</td>
      </tr>
    `;
    }).join('') || `<tr><td colspan="5" class="py-6 text-center text-slate-400 font-semibold">No accounts registered yet.</td></tr>`;
    window.ForecasterPrivacy?.applyMasking?.(tbody);

    if (!canvas || typeof Chart === 'undefined') return;
    const chartData = data.filter(d => d.expense > 0);
    const labels = chartData.map(d => d.acc.label);
    const values = chartData.map(d => d.expense);

    if (dashboardAccountsChartInstance) dashboardAccountsChartInstance.destroy();
    if (!labels.length) return;

    dashboardAccountsChartInstance = new Chart(canvas.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels,
        datasets: [{
          data: values,
          backgroundColor: ['#2563eb', '#f43f5e', '#10b981', '#f59e0b', '#6366f1', '#0ea5e9', '#a855f7', '#84cc16']
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 8, font: { size: 9 } } } }
      }
    });
  };

  /* -------------------------------------------------------------------------
   * PAYMENT ACCOUNTS CONTROLLER & REPOSITORY ENGINE
   * (Aligned with Official Egyptian Banking Sector Directory - CBE & FRA)
   * ------------------------------------------------------------------------- */
  const EGYPT_BANKING_DIRECTORY = [
    { name: 'Central Bank of Egypt (CBE)', category: 'Central Bank / Monetary Authority', ownership: 'State-Owned (Egyptian Government)', focus: 'Monetary Policy, Regulator & Supervisor', regulator: 'Central Bank of Egypt', group: 'Regulator & Monetary Authority' },
    { name: 'National Bank of Egypt (NBE)', category: 'Major State-Owned Commercial', ownership: '100% State-Owned', focus: 'Corporate, Retail, SME & Trade Finance', regulator: 'Central Bank of Egypt', group: 'Major State-Owned Commercial' },
    { name: 'Banque Misr', category: 'Major State-Owned Commercial', ownership: '100% State-Owned', focus: 'Corporate, Retail, SMEs & Financial Inclusion', regulator: 'Central Bank of Egypt', group: 'Major State-Owned Commercial' },
    { name: 'Banque du Caire', category: 'Major State-Owned Commercial', ownership: 'State-Owned (via Banque Misr / Investment Arms)', focus: 'Retail, Microfinance & Corporate Banking', regulator: 'Central Bank of Egypt', group: 'Major State-Owned Commercial' },
    { name: 'The United Bank', category: 'State-Owned Commercial', ownership: 'Central Bank of Egypt / State Entities', focus: 'Universal Banking, Digital Banking & SMEs', regulator: 'Central Bank of Egypt', group: 'Major State-Owned Commercial' },
    { name: 'Bank of Alexandria (Alexbank)', category: 'Commercial Bank', ownership: 'Intesa Sanpaolo Group (Italy) & State Share', focus: 'Retail, Corporate & SME Banking', regulator: 'Central Bank of Egypt', group: 'Private & Joint Venture Commercial' },
    { name: 'Commercial International Bank (CIB)', category: 'Private Commercial Bank', ownership: 'Publicly Traded / Institutional Investors', focus: 'Corporate Banking, Retail & Digital Solutions', regulator: 'Central Bank of Egypt', group: 'Private & Joint Venture Commercial' },
    { name: 'QNB Egypt (Qatar National Bank Alahli)', category: 'Private Commercial Bank', ownership: 'QNB Group (Qatar)', focus: 'Corporate, Retail & SME Financing', regulator: 'Central Bank of Egypt', group: 'Private & Joint Venture Commercial' },
    { name: 'Emirates NBD Egypt', category: 'Private Commercial Bank', ownership: 'Emirates NBD Group (UAE)', focus: 'Corporate, Wealth Management & Retail', regulator: 'Central Bank of Egypt', group: 'Private & Joint Venture Commercial' },
    { name: 'First Abu Dhabi Bank Egypt (FAB Misr)', category: 'Private Commercial Bank', ownership: 'First Abu Dhabi Bank (UAE)', focus: 'Universal & Investment Banking', regulator: 'Central Bank of Egypt', group: 'Private & Joint Venture Commercial' },
    { name: 'HSBC Bank Egypt', category: 'Multinational Commercial Bank', ownership: 'HSBC Holdings (UK)', focus: 'Global Trade, Foreign Exchange & Corporate', regulator: 'Central Bank of Egypt', group: 'Private & Joint Venture Commercial' },
    { name: 'Crédit Agricole Egypt', category: 'Private Commercial Bank', ownership: 'Crédit Agricole Group (France)', focus: 'Corporate, Retail & Digital Banking', regulator: 'Central Bank of Egypt', group: 'Private & Joint Venture Commercial' },
    { name: 'Arab African International Bank (AAIB)', category: 'Commercial Bank', ownership: 'Central Bank of Egypt & Kuwait Investment Authority', focus: 'Corporate Banking, Investment & Retail', regulator: 'Central Bank of Egypt', group: 'Private & Joint Venture Commercial' },
    { name: 'Bank ABC Egypt', category: 'Private Commercial Bank', ownership: 'Arab Banking Corporation (Bahrain)', focus: 'Corporate & Commercial Banking', regulator: 'Central Bank of Egypt', group: 'Private & Joint Venture Commercial' },
    { name: 'Egyptian Gulf Bank (EGBANK)', category: 'Private Commercial Bank', ownership: 'Private Shareholders (Egyptian & Gulf Investors)', focus: 'SME, Corporate & Young Retail Banking', regulator: 'Central Bank of Egypt', group: 'Private & Joint Venture Commercial' },
    { name: 'Suez Canal Bank', category: 'Private Commercial Bank', ownership: 'Joint Venture (Public & Private Shareholders)', focus: 'Corporate, Project Finance & Retail', regulator: 'Central Bank of Egypt', group: 'Private & Joint Venture Commercial' },
    { name: 'saib Bank (Société Arabe Internationale de Banque)', category: 'Private Commercial Bank', ownership: 'Arab International Bank Group', focus: 'Corporate, Trade Finance & Retail', regulator: 'Central Bank of Egypt', group: 'Private & Joint Venture Commercial' },
    { name: 'MIDBank (Misr Iran Development Bank)', category: 'Private Commercial Bank', ownership: 'Egyptian & Foreign Financial Institutions', focus: 'Development, Corporate & Trade Banking', regulator: 'Central Bank of Egypt', group: 'Private & Joint Venture Commercial' },
    { name: 'Arab Investment Bank (aiBANK)', category: 'Private Commercial Bank', ownership: 'EFG Hermes Holding & Sovereign Fund of Egypt', focus: 'Corporate, SME & Retail Banking', regulator: 'Central Bank of Egypt', group: 'Private & Joint Venture Commercial' },
    { name: 'Arab International Bank (AIB)', category: 'Joint Treaty Commercial Bank', ownership: 'Multiple Arab Governments (Egypt, Libya, UAE, Kuwait, Oman)', focus: 'Foreign Trade, Treasury & Corporate', regulator: 'Central Bank of Egypt', group: 'Private & Joint Venture Commercial' },
    { name: 'Abu Dhabi Islamic Bank - Egypt (ADIB-Egypt)', category: 'Islamic Commercial Bank', ownership: 'Abu Dhabi Islamic Bank (UAE)', focus: "Shari'a-Compliant Retail & Corporate", regulator: 'Central Bank of Egypt', group: 'Islamic Commercial Banks' },
    { name: 'Faisal Islamic Bank of Egypt', category: 'Islamic Commercial Bank', ownership: 'Publicly Traded / Faisal Islamic Group', focus: "Shari'a-Compliant Commercial Banking", regulator: 'Central Bank of Egypt', group: 'Islamic Commercial Banks' },
    { name: 'Al Baraka Bank Egypt', category: 'Islamic Commercial Bank', ownership: 'Al Baraka Banking Group (Bahrain)', focus: "Shari'a-Compliant Commercial & Retail", regulator: 'Central Bank of Egypt', group: 'Islamic Commercial Banks' },
    { name: 'Arab Bank PLC', category: 'Foreign Branch Bank', ownership: 'Arab Bank Group (Jordan)', focus: 'Corporate, Institutional & Wealth Management', regulator: 'Central Bank of Egypt', group: 'Regional & Foreign Branch Banks' },
    { name: 'Citibank Egypt', category: 'Foreign Branch Bank', ownership: 'Citigroup (USA)', focus: 'Institutional, Treasury & Investment Services', regulator: 'Central Bank of Egypt', group: 'Regional & Foreign Branch Banks' },
    { name: 'Mashreq Bank', category: 'Foreign Branch Bank', ownership: 'Mashreq (UAE)', focus: 'Retail Digital Banking & Corporate', regulator: 'Central Bank of Egypt', group: 'Regional & Foreign Branch Banks' },
    { name: 'Standard Chartered Bank Egypt', category: 'Foreign Branch Bank', ownership: 'Standard Chartered PLC (UK)', focus: 'Corporate, Treasury & Cross-Border Banking', regulator: 'Central Bank of Egypt', group: 'Regional & Foreign Branch Banks' },
    { name: 'Al Ahli Bank of Kuwait - Egypt (ABK-Egypt)', category: 'Regional Commercial Bank', ownership: 'Al Ahli Bank of Kuwait (Kuwait)', focus: 'Corporate, SME & Retail Finance', regulator: 'Central Bank of Egypt', group: 'Regional & Foreign Branch Banks' },
    { name: 'National Bank of Kuwait - Egypt (NBK-Egypt)', category: 'Regional Commercial Bank', ownership: 'National Bank of Kuwait (Kuwait)', focus: 'Corporate Banking & Retail Finance', regulator: 'Central Bank of Egypt', group: 'Regional & Foreign Branch Banks' },
    { name: 'Abu Dhabi Commercial Bank - Egypt (ADCB-Egypt)', category: 'Regional Commercial Bank', ownership: 'ADCB Group (UAE)', focus: 'Corporate, SME & Retail Banking', regulator: 'Central Bank of Egypt', group: 'Regional & Foreign Branch Banks' },
    { name: 'Ahli United Bank Egypt', category: 'Regional Commercial Bank', ownership: 'Ahli United Bank (Bahrain / KFH)', focus: 'Corporate, Retail & Private Banking', regulator: 'Central Bank of Egypt', group: 'Regional & Foreign Branch Banks' },
    { name: 'Attijariwafa Bank Egypt', category: 'Regional Commercial Bank', ownership: 'Attijariwafa Bank (Morocco)', focus: 'Trade Finance, Corporate & Retail', regulator: 'Central Bank of Egypt', group: 'Regional & Foreign Branch Banks' },
    { name: 'Agricultural Bank of Egypt (ABE)', category: 'Specialized / Development Bank', ownership: '100% State-Owned', focus: 'Agri-financing, Rural Development & SMEs', regulator: 'Central Bank of Egypt', group: 'Specialized & Development Banks' },
    { name: 'Housing and Development Bank (HDB)', category: 'Specialized Commercial Bank', ownership: 'State Institutions & Public Shareholders', focus: 'Real Estate, Mortgage & Commercial Banking', regulator: 'Central Bank of Egypt', group: 'Specialized & Development Banks' },
    { name: 'Export Development Bank of Egypt (EDBE)', category: 'Specialized Commercial Bank', ownership: 'State Institutions & Public Shareholders', focus: 'Export Trade Finance & Manufacturing', regulator: 'Central Bank of Egypt', group: 'Specialized & Development Banks' },
    { name: 'Industrial Development Bank (IDB)', category: 'Specialized Development Bank', ownership: '100% State-Owned', focus: 'Industrial SMEs & Factory Financing', regulator: 'Central Bank of Egypt', group: 'Specialized & Development Banks' },
    { name: 'Egyptian Arab Land Bank', category: 'Specialized Development Bank', ownership: 'State-Owned', focus: 'Real Estate, Mortgage & Corporate Banking', regulator: 'Central Bank of Egypt', group: 'Specialized & Development Banks' },
    { name: 'Nasser Social Bank', category: 'Specialized Social Bank', ownership: 'Ministry of Social Solidarity', focus: 'Social Grants, Zero-Interest Loans & Pensions', regulator: 'Ministry of Social Solidarity / CBE Oversight', group: 'Specialized & Development Banks' },
    { name: 'National Investment Bank (NIB)', category: 'Specialized Investment Bank', ownership: '100% State-Owned', focus: 'Public Infrastructure & National Plan Projects', regulator: 'CBE / Ministry of Planning', group: 'Specialized & Development Banks' },
    { name: 'onebank S.A.E.', category: 'Digital Bank', ownership: 'Misr Digital Financial Holding / Banque Misr', focus: 'Digital-Only Retail & Financial Inclusion', regulator: 'Central Bank of Egypt', group: 'Digital Banks' },
    { name: 'Egyptian Banks Company (EBC)', category: 'Financial Infrastructure', ownership: 'CBE, Ministry of Finance & Egyptian Banks', focus: 'Payment Switches, InstaPay & Meeza Systems', regulator: 'Central Bank of Egypt', group: 'Financial Infrastructure & Payments' },
    { name: 'Egyptian Credit Bureau (I-Score)', category: 'Financial Infrastructure', ownership: 'Jointly owned by Egyptian Banks & Social Insurance', focus: 'Credit Scoring, Risk Assessment & Analytics', regulator: 'Central Bank of Egypt', group: 'Financial Infrastructure & Payments' },
    { name: 'EFG Hermes Holding', category: 'Investment Bank / NBFI', ownership: 'Publicly Traded / Institutional Investors', focus: 'Asset Management, Investment Banking, Brokerage', regulator: 'Financial Regulatory Authority (FRA)', group: 'Investment Banking & NBFI' },
    { name: 'CI Capital', category: 'Investment Bank / NBFI', ownership: 'Misr Capital / Banque Misr', focus: 'Capital Markets, Investment Banking & Leasing', regulator: 'Financial Regulatory Authority (FRA)', group: 'Investment Banking & NBFI' },
    { name: 'MNT-Halan', category: 'Non-Bank Financial Institution', ownership: 'Fintech Venture / Private Investors', focus: 'Microfinance, BNPL & Consumer Lending', regulator: 'Financial Regulatory Authority (FRA)', group: 'Fintech & Non-Bank Institutions' },
    { name: 'Tanmeyah Microfinance', category: 'Non-Bank Financial Institution', ownership: 'EFG Hermes Corp-Solutions', focus: 'Microfinance, Small Business Financing', regulator: 'Financial Regulatory Authority (FRA)', group: 'Fintech & Non-Bank Institutions' },
    { name: 'Tamweely Microfinance', category: 'Non-Bank Financial Institution', ownership: 'NI Capital & Egyptian Investment Arms', focus: 'Microfinance & SME Financing', regulator: 'Financial Regulatory Authority (FRA)', group: 'Fintech & Non-Bank Institutions' },
    { name: 'Fawry Yellow Card', category: 'Digital Payments / Prepaid Card', ownership: 'Fawry Banking & Payment Technology Services', focus: 'Prepaid Yellow Card, POS, Bill Payments & Rewards', regulator: 'Central Bank of Egypt (Meeza / Partner Bank)', group: 'Financial Infrastructure & Payments' },
    { name: 'Taqseet', category: 'Consumer Finance / BNPL', ownership: 'Fawry Consumer Finance S.A.E.', focus: 'Installment Plans, BNPL & Consumer Financing (taqseet)', regulator: 'Financial Regulatory Authority (FRA)', group: 'Fintech & Non-Bank Institutions' },
    { name: 'Yawmy', category: 'Daily Money Market Fund / NBFI', ownership: 'Fawry & Azimut Egypt Asset Management', focus: 'Daily Cumulative Return Investment Fund & Liquid Savings', regulator: 'Financial Regulatory Authority (FRA)', group: 'Investment Banking & NBFI' }
  ];

  const EGYPT_BANKS = EGYPT_BANKING_DIRECTORY.map(b => b.name);
  window.EGYPT_BANKS = EGYPT_BANKS;

  const WALLET_TELECOM_PROVIDERS = [
    'Vodafone Cash',
    'Orange Money',
    'Etisalat Cash (e&)',
    'WE Pay',
    'Other'
  ];

  const WALLET_BANK_PROVIDERS = [
    'InstaPay / Meeza IPN (EBC)',
    'onebank Digital Wallet',
    'Smart Wallet (CIB)',
    'BM Wallet (Banque Misr)',
    'Al Ahly Phone Cash (NBE)',
    'QNB Mobile Wallet',
    'CairoPay (Banque du Caire)',
    'Ma7fazty (Alexbank)',
    'ADIB Smart Wallet',
    'saib Wallet',
    'MNT-Halan Wallet',
    'Other'
  ];

  const TRANSFER_METHODS = [
    'Instapay (EBC / Meeza)',
    'ATM Cash Deposit',
    'ATM Cash Withdrawal',
    'Bank ACH / Wire Transfer',
    'Mobile Wallet Transfer',
    'Cash Hand-to-Hand'
  ];

  /* -------------------------------------------------------------------------
   * PCI-DSS v4.0 PAYMENT ACCOUNT VALIDATION & REDACTION ENGINE
   * ------------------------------------------------------------------------- */
  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  const PROHIBITED_PCI_SAD_KEYS = new Set([
    'cvv', 'cvc', 'cvv2', 'cid', 'cav2', 'securitycode', 'pin', 'pinblock',
    'track1', 'track2', 'trackdata', 'magneticstripe', 'emvdata', 'chipdata',
    'fullpan', 'cardnumber', 'pan', 'ibanfull', 'password', 'secret'
  ]);

  function isLuhnValid(digits) {
    if (!/^\d{13,19}$/.test(digits)) return false;
    let sum = 0;
    let alt = false;
    for (let i = digits.length - 1; i >= 0; i--) {
      let n = digits.charCodeAt(i) - 48;
      if (alt) {
        n *= 2;
        if (n > 9) n -= 9;
      }
      sum += n;
      alt = !alt;
    }
    return sum % 10 === 0;
  }

  function containsRawPan(val) {
    const str = String(val || '');
    const candidateMatches = str.match(/(?:\d[\s-]?){13,19}/g) || [];
    for (let i = 0; i < candidateMatches.length; i++) {
      const digits = candidateMatches[i].replace(/[\s-]/g, '');
      if (digits.length >= 13 && digits.length <= 19 && (isLuhnValid(digits) || digits.length >= 15)) {
        return true;
      }
    }
    return false;
  }

  function redactPanInText(val) {
    return String(val || '').replace(/(?:\d[\s-]?){13,19}/g, (match) => {
      const digits = match.replace(/[\s-]/g, '');
      if (digits.length >= 13 && digits.length <= 19 && (isLuhnValid(digits) || digits.length >= 15)) {
        return `•••• ${digits.slice(-4)}`;
      }
      return match;
    });
  }

  function normalizeExpiryMmYy(raw) {
    const clean = String(raw || '').trim();
    if (!clean) return '';
    const match = clean.match(/^(0[1-9]|1[0-2])\s*\/?\s*(\d{2}|\d{4})$/);
    if (!match) return null;
    const yy = match[2].length === 4 ? match[2].slice(-2) : match[2];
    return `${match[1]}/${yy}`;
  }

  function sanitizePaymentAccountPci(acc, options = {}) {
    if (!acc || typeof acc !== 'object' || Array.isArray(acc)) {
      if (options.redactInsteadOfReject) return null;
      throw new Error('Payment account must be a valid object.');
    }
    const strict = !options.redactInsteadOfReject;
    const out = {};
    Object.keys(acc).forEach((k) => {
      const normKey = k.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (PROHIBITED_PCI_SAD_KEYS.has(normKey)) {
        const val = acc[k];
        if (strict && val !== undefined && val !== null && String(val).trim() !== '') {
          throw new Error(`PCI-DSS Violation: Prohibited payment authentication field "${k}" cannot be stored.`);
        }
        return;
      }
      if (acc[k] !== undefined) out[k] = acc[k];
    });

    const textFields = ['label', 'nickname', 'bank', 'provider', 'accountSubtype'];
    textFields.forEach((f) => {
      if (typeof out[f] === 'string') {
        if (strict && containsRawPan(out[f])) {
          throw new Error(`PCI-DSS Violation: Full card/account number detected in "${f}". Only the last 4 digits are allowed.`);
        }
        out[f] = redactPanInText(out[f]).trim();
      }
    });

    if (out.last4 !== undefined && out.last4 !== null && String(out.last4).trim() !== '') {
      const rawLast4 = String(out.last4).trim();
      const digitsOnly = rawLast4.replace(/\D/g, '');
      if (strict && (digitsOnly.length !== 4 || containsRawPan(rawLast4))) {
        throw new Error('PCI-DSS Violation: Last 4 field must contain exactly 4 digits only.');
      }
      if (/^\d{4}$/.test(digitsOnly)) {
        out.last4 = digitsOnly;
      } else if (digitsOnly.length > 4) {
        out.last4 = digitsOnly.slice(-4);
      } else {
        delete out.last4;
      }
    } else {
      delete out.last4;
    }

    if (out.expiry !== undefined && out.expiry !== null && String(out.expiry).trim() !== '') {
      const normExp = normalizeExpiryMmYy(out.expiry);
      if (normExp === null) {
        if (strict) throw new Error('Invalid card expiry format. Use MM/YY (e.g., 08/29).');
        delete out.expiry;
      } else {
        out.expiry = normExp;
      }
    } else {
      delete out.expiry;
    }

    if (typeof window.normalizeAccountCycleFields === 'function') {
      window.normalizeAccountCycleFields(out);
    } else {
      const rawSup = out.supportsRevolvingLimit ?? out.supports_revolving_limit ?? out.hasRevolvingLimit;
      out.supportsRevolvingLimit = (rawSup === true || rawSup === 1 || String(rawSup ?? '').trim().toLowerCase() === 'true' || String(rawSup ?? '').trim() === '1');
      const rawLim = out.creditLimit ?? out.credit_limit ?? out.limit;
      const cleanLim = (rawLim === null || rawLim === undefined || rawLim === '') ? 0 : Number(String(rawLim).replace(/,/g, '').trim());
      out.creditLimit = (Number.isFinite(cleanLim) && cleanLim >= 0) ? Math.round(cleanLim * 100) / 100 : 0;
      const sd = parseInt(String(out.statementDay ?? out.statement_day ?? '').trim(), 10);
      out.statementDay = (Number.isFinite(sd) && sd >= 1 && sd <= 31) ? sd : null;
      const pddRaw = out.paymentDueDaysAfterStatement ?? out.payment_due_days_after_statement;
      const pdd = parseInt(String(pddRaw ?? '').trim(), 10);
      out.paymentDueDaysAfterStatement = (Number.isFinite(pdd) && pdd >= 0 && pdd <= 120) ? pdd : (out.statementDay !== null ? 25 : null);
      const gd = parseInt(String(out.gracePeriodDays ?? out.grace_period_days ?? '').trim(), 10);
      out.gracePeriodDays = (Number.isFinite(gd) && gd >= 1 && gd <= 180) ? gd : null;
      const rawPid = String(out.parentAccountId ?? out.parent_account_id ?? '').trim();
      out.parentAccountId = (rawPid && rawPid !== String(out.id || '')) ? rawPid : null;
      const rawRole = String(out.cardRole ?? out.card_role ?? '').trim().toLowerCase();
      if (rawRole === 'debit' || rawRole === 'credit') {
        out.cardRole = rawRole;
      } else if (String(out.type || '').toLowerCase() === 'credit') {
        out.cardRole = 'credit';
      } else if (String(out.type || '').toLowerCase() === 'card') {
        const m = String(out.mode || '').trim().toLowerCase();
        out.cardRole = (m === 'debit' || m === 'credit') ? m : null;
      } else {
        out.cardRole = null;
      }
      if (out.parentAccountId && out.cardRole === 'debit') {
        out.supportsRevolvingLimit = false;
        out.creditLimit = 0;
        out.statementDay = null;
        out.paymentDueDaysAfterStatement = null;
        out.gracePeriodDays = null;
        out.initialBalance = 0;
      }
    }

    out.pciCompliant = true;
    out.pciStandard = 'PCI-DSS-v4.0';
    return out;
  }

  window.ForecasterPci = {
    containsRawPan,
    redactPanInText,
    sanitizeAccount: sanitizePaymentAccountPci
  };
  window.sanitizePaymentAccountPci = sanitizePaymentAccountPci;

  window.handlePciLast4Input = function(input) {
    if (!input) return;
    const raw = String(input.value || '');
    const digits = raw.replace(/\D/g, '');
    if (digits.length > 4) {
      input.value = digits.slice(-4);
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('PCI-DSS Protection: Full card numbers are never stored. Kept last 4 digits only.', 'info');
      }
    } else if (raw !== digits) {
      input.value = digits;
    }
  };

  window.toggleWalletProviderOtherField = function() {
    const sel = document.getElementById('account-wallet-provider');
    const otherInput = document.getElementById('account-wallet-provider-other');
    if (sel && otherInput) {
      otherInput.classList.toggle('hidden', sel.value !== 'Other');
    }
  };

  let editingAccountId = null;
  let activeDirectoryGroup = 'all';
  let activeDirectoryQuery = '';

  window.selectBankDirectoryGroup = function(groupKey, btn) {
    activeDirectoryGroup = groupKey || 'all';
    const chips = document.getElementById('bank-directory-chips');
    if (chips) {
      chips.querySelectorAll('button').forEach(b => {
        b.className = 'px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200 shrink-0 cursor-pointer';
      });
      if (btn) btn.className = 'px-3 py-1.5 rounded-xl bg-blue-600 text-white shrink-0 cursor-pointer shadow-xs';
    }
    window.renderBankDirectoryGrid();
  };

  window.filterBankDirectory = function(q) {
    activeDirectoryQuery = (q || '').trim().toLowerCase();
    window.renderBankDirectoryGrid();
  };

  window.useBankInAccountForm = function(bankName, _category) {
    if (typeof window.populateAccountBankAndProviderOptions === 'function') {
      window.populateAccountBankAndProviderOptions();
    }
    const typeSelect = document.getElementById('account-type');
    if (typeSelect) {
      typeSelect.value = 'bank_account';
      window.toggleAccountTypeFields();
    }
    const bankSelect = document.getElementById('account-card-bank');
    if (bankSelect) {
      bankSelect.value = bankName;
      window.toggleCardBankOtherField();
    }
    const nicknameInput = document.getElementById('account-nickname');
    if (nicknameInput) {
      nicknameInput.placeholder = 'e.g., Primary Checking';
    }
    const form = document.getElementById('account-form');
    if (form && typeof form.scrollIntoView === 'function') {
      form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (typeof window.triggerToast === 'function') {
      window.triggerToast(`Selected ${bankName}. Ready to register.`, 'info');
    }
  };

  window.renderBankDirectoryGrid = function() {
    const countBadge = document.getElementById('bank-directory-count-badge');
    if (countBadge) countBadge.textContent = `${EGYPT_BANKING_DIRECTORY.length} CBE & FRA Institutions`;
    const allBtn = document.getElementById('bank-directory-all-btn');
    if (allBtn) allBtn.textContent = `All (${EGYPT_BANKING_DIRECTORY.length})`;

    const grid = document.getElementById('bank-directory-grid');
    if (!grid) return;

    let list = EGYPT_BANKING_DIRECTORY;
    if (activeDirectoryGroup !== 'all') {
      if (activeDirectoryGroup === 'state') {
        list = list.filter(b => b.group === 'Major State-Owned Commercial');
      } else if (activeDirectoryGroup === 'private') {
        list = list.filter(b => b.group === 'Private & Joint Venture Commercial');
      } else if (activeDirectoryGroup === 'islamic') {
        list = list.filter(b => b.group === 'Islamic Commercial Banks');
      } else if (activeDirectoryGroup === 'foreign') {
        list = list.filter(b => b.group === 'Regional & Foreign Branch Banks');
      } else if (activeDirectoryGroup === 'specialized') {
        list = list.filter(b => b.group === 'Specialized & Development Banks');
      } else if (activeDirectoryGroup === 'digital') {
        list = list.filter(b => b.group === 'Digital Banks' || b.group === 'Financial Infrastructure & Payments');
      } else if (activeDirectoryGroup === 'nbfi') {
        list = list.filter(b => b.group === 'Investment Banking & NBFI' || b.group === 'Fintech & Non-Bank Institutions');
      }
    }

    if (activeDirectoryQuery) {
      list = list.filter(b => 
        b.name.toLowerCase().includes(activeDirectoryQuery) ||
        b.category.toLowerCase().includes(activeDirectoryQuery) ||
        b.ownership.toLowerCase().includes(activeDirectoryQuery) ||
        b.focus.toLowerCase().includes(activeDirectoryQuery) ||
        b.regulator.toLowerCase().includes(activeDirectoryQuery)
      );
    }

    if (list.length === 0) {
      grid.innerHTML = '<div class="col-span-full py-8 text-center text-xs text-slate-400">No institutions found matching your search.</div>';
      return;
    }

    grid.innerHTML = list.map(b => {
      const isCBE = b.regulator.includes('Central Bank');
      return `
        <div class="p-3.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700/80 rounded-2xl flex flex-col justify-between gap-2.5 hover:border-blue-300 dark:hover:border-slate-600 transition shadow-xs">
          <div>
            <div class="flex items-start justify-between gap-1.5 mb-1">
              <h4 class="text-xs font-black text-slate-900 dark:text-white leading-tight">${escHtml(b.name)}</h4>
              <span class="px-1.5 py-0.5 rounded text-[9px] font-black shrink-0 ${isCBE ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 dark:border-blue-900' : 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 border border-purple-200 dark:border-purple-900'}">
                ${isCBE ? 'CBE' : 'FRA'}
              </span>
            </div>
            <span class="inline-block px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300 mb-1.5">
              ${escHtml(b.category)}
            </span>
            <div class="text-[10px] space-y-0.5 text-slate-500 dark:text-slate-400">
              <p><strong class="text-slate-700 dark:text-slate-300">Ownership:</strong> ${escHtml(b.ownership)}</p>
              <p><strong class="text-slate-700 dark:text-slate-300">Focus:</strong> ${escHtml(b.focus)}</p>
            </div>
          </div>

          <div class="pt-2 border-t border-slate-200/60 dark:border-slate-800 flex items-center justify-between">
            <span class="text-[9px] text-slate-400 font-semibold truncate max-w-[140px]">${escHtml(b.regulator)}</span>
            <button type="button" class="px-2.5 py-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-slate-700 hover:text-blue-600 text-slate-700 dark:text-slate-200 rounded-lg text-[10px] font-bold transition flex items-center gap-1 cursor-pointer shadow-xs" onclick="window.useBankInAccountForm('${b.name.replace(/'/g, "\\'")}', '${b.category.replace(/'/g, "\\'")}')">
              <span>➕</span> Use in Account
            </button>
          </div>
        </div>
      `;
    }).join('');
  };

  window.toggleAccountTypeFields = function() {
    const typeSelect = document.getElementById('account-type');
    const cardFields = document.getElementById('account-card-fields');
    const subtypeWrap = document.getElementById('account-bank-subtype-wrap');
    const cardNetworkWrap = document.getElementById('account-card-network-wrap');
    const walletFields = document.getElementById('account-wallet-fields');
    const last4Wrap = document.getElementById('account-last4-wrap');
    const bankLabel = document.getElementById('account-bank-label');
    const typeHint = document.getElementById('account-type-hint');
    const nicknameInput = document.getElementById('account-nickname');
    if (!typeSelect) return;

    const val = typeSelect.value || 'general';
    const isBank = val === 'bank_account' || val === 'bank';
    const isCard = val === 'card';
    const isNbfi = val === 'nbfi';
    const isWallet = val === 'wallet';

    if (cardFields) cardFields.classList.toggle('hidden', !(isBank || isCard || isNbfi));
    if (subtypeWrap) subtypeWrap.classList.toggle('hidden', !isBank);
    if (cardNetworkWrap) cardNetworkWrap.classList.toggle('hidden', !isCard);
    if (walletFields) walletFields.classList.toggle('hidden', !isWallet);
    if (last4Wrap) last4Wrap.classList.toggle('hidden', !(isBank || isCard || isWallet || isNbfi));

    if (!(isBank || isCard || isNbfi)) {
      const otherInput = document.getElementById('account-card-bank-other');
      if (otherInput) otherInput.classList.add('hidden');
    } else {
      window.toggleCardBankOtherField();
    }
    if (!isWallet) {
      const wOther = document.getElementById('account-wallet-provider-other');
      if (wOther) wOther.classList.add('hidden');
    } else {
      window.toggleWalletProviderOtherField();
    }

    if (bankLabel) {
      bankLabel.textContent = isCard ? 'Issuing Bank / Institution' : (isNbfi ? 'BNPL / Installment Provider' : 'Bank / Institution Name');
    }
    if (typeHint) {
      if (val === 'cash') {
        typeHint.textContent = 'Physical cash reserve.';
      } else if (isBank) {
        typeHint.textContent = 'Select a licensed bank or institution. Never store full IBAN/PAN secrets.';
      } else if (isCard) {
        typeHint.textContent = 'PCI-DSS Masked Reference: only network, mode, expiry, and optional last 4 digits are saved.';
      } else if (isNbfi) {
        typeHint.textContent = 'BNPL or revolving installment provider (e.g., ValU, Halan, Sympl).';
      } else if (isWallet) {
        typeHint.textContent = 'Mobile or InstaPay wallet reference (e.g., Vodafone Cash, InstaPay).';
      } else {
        typeHint.textContent = 'Unassigned or general balance.';
      }
    }
    if (nicknameInput) {
      if (val === 'cash') {
        nicknameInput.placeholder = 'e.g., Petty Cash Wallet';
      } else if (isCard) {
        nicknameInput.placeholder = 'e.g., CIB Travel Visa';
      } else if (isNbfi) {
        nicknameInput.placeholder = 'e.g., ValU Limit';
      } else if (isWallet) {
        nicknameInput.placeholder = 'e.g., Personal Vodafone Cash';
      } else if (val === 'general') {
        nicknameInput.placeholder = 'e.g., General Reserve';
      } else {
        nicknameInput.placeholder = 'e.g., Primary Checking';
      }
    }
    if (typeof window.toggleAccountRevolvingLimitFields === 'function') {
      window.toggleAccountRevolvingLimitFields();
    }
  };

  window.populateParentBankAccountOptions = function(excludeId) {
    const sel = document.getElementById('account-parent-bank');
    if (!sel) return;
    const isAr = (typeof window.getAppLanguageSafe === 'function' && window.getAppLanguageSafe() === 'ar');
    const currentVal = sel.value;
    const excl = String(excludeId ?? editingAccountId ?? '').trim();
    const bankAccs = (Array.isArray(window.accounts) ? window.accounts : []).filter(a => {
      if (!a || !a.id) return false;
      if (excl && String(a.id) === excl) return false;
      const t = String(a.type || '').toLowerCase();
      return t === 'bank_account' || t === 'bank';
    });
    const noneLabel = isAr ? 'بدون ربط (مستقل)' : 'None (Standalone)';
    let html = `<option value="">${escHtml(noneLabel)}</option>`;
    bankAccs.forEach(b => {
      const l4 = (b.last4 && /^\d{4}$/.test(String(b.last4))) ? ` (•••• ${b.last4})` : '';
      html += `<option value="${escHtml(b.id)}">🏦 ${escHtml(b.label || b.bank || b.id)}${l4}</option>`;
    });
    if (sel.innerHTML !== html) {
      sel.innerHTML = html;
      if (currentVal && bankAccs.some(b => String(b.id) === String(currentVal))) {
        sel.value = currentVal;
      } else {
        sel.value = '';
      }
    } else if (sel.options && sel.options.length > 0 && sel.options[0].value === '') {
      sel.options[0].textContent = noneLabel;
    }
  };

  window.toggleAccountRevolvingLimitFields = function() {
    const typeVal = document.getElementById('account-type')?.value || 'general';
    const modeVal = String(document.getElementById('account-card-mode')?.value || 'Debit').trim().toLowerCase();
    const parentWrap = document.getElementById('account-parent-link-wrap');
    const parentSel = document.getElementById('account-parent-bank');
    const helperEl = document.getElementById('account-linked-debit-helper');
    const revSection = document.getElementById('account-revolving-limit-section');
    const revCb = document.getElementById('account-supports-revolving-limit');
    const revFields = document.getElementById('account-revolving-limit-fields');

    const isCardLinkEligible = typeVal === 'card' && (modeVal === 'debit' || modeVal === 'credit');
    if (parentWrap) {
      parentWrap.classList.toggle('hidden', !isCardLinkEligible);
    }
    if (isCardLinkEligible && typeof window.populateParentBankAccountOptions === 'function') {
      window.populateParentBankAccountOptions(editingAccountId);
    }
    const selectedParentId = (isCardLinkEligible && parentSel) ? String(parentSel.value || '').trim() : '';
    const isLinkedDebit = isCardLinkEligible && modeVal === 'debit' && Boolean(selectedParentId);

    if (helperEl) {
      const isAr = (typeof window.getAppLanguageSafe === 'function' && window.getAppLanguageSafe() === 'ar');
      helperEl.textContent = isAr
        ? 'يستخدم رصيد الحساب البنكي المرتبط مباشرة.'
        : 'Uses the linked bank account balance directly.';
      helperEl.classList.toggle('hidden', !isLinkedDebit);
    }

    if (revSection) {
      revSection.classList.toggle('hidden', isLinkedDebit);
      revSection.querySelectorAll('input, select').forEach(el => {
        el.disabled = isLinkedDebit;
      });
    }
    if (isLinkedDebit) {
      if (revCb) revCb.checked = false;
      if (revFields) revFields.classList.add('hidden');
    } else if (revFields && revCb) {
      revFields.classList.toggle('hidden', !revCb.checked);
    }
  };

  window.toggleCardBankOtherField = function() {
    const bankSelect = document.getElementById('account-card-bank');
    const otherInput = document.getElementById('account-card-bank-other');
    if (bankSelect && otherInput) {
      otherInput.classList.toggle('hidden', bankSelect.value !== 'Other');
    }
  };

  window.populateAccountBankAndProviderOptions = function() {
    const bankSelect = document.getElementById('account-card-bank');
    if (bankSelect && (bankSelect.options.length === 0 || bankSelect.options.length <= 13)) {
      const groups = {};
      EGYPT_BANKING_DIRECTORY.forEach(b => {
        if (!groups[b.group]) groups[b.group] = [];
        groups[b.group].push(b);
      });

      let html = '<option value="">Select Bank / Institution...</option>';
      for (const [groupName, banks] of Object.entries(groups)) {
        html += `<optgroup label="${escHtml(groupName)}">`;
        banks.forEach(b => {
          html += `<option value="${escHtml(b.name)}">${escHtml(b.name)}</option>`;
        });
        html += `</optgroup>`;
      }
      html += `<option value="Other">Other Bank / Institution</option>`;
      bankSelect.innerHTML = html;
    }

    const walletSelect = document.getElementById('account-wallet-provider');
    if (walletSelect && walletSelect.options.length === 0) {
      const combined = [
        ...WALLET_TELECOM_PROVIDERS.filter(p => p !== 'Other'),
        ...WALLET_BANK_PROVIDERS.filter(p => p !== 'Other')
      ];
      let wHtml = '<option value="">Select Wallet Provider...</option>';
      combined.forEach(p => {
        wHtml += `<option value="${escHtml(p)}">${escHtml(p)}</option>`;
      });
      wHtml += '<option value="Other">Other Wallet Provider</option>';
      walletSelect.innerHTML = wHtml;
      if (!walletSelect.dataset.instapayBound) {
        walletSelect.dataset.instapayBound = '1';
        walletSelect.addEventListener('change', () => {
          const ipCb = document.getElementById('account-instapay-linked');
          if (ipCb && /instapay|\bipn\b/i.test(walletSelect.value || '')) {
            ipCb.checked = true;
          }
        });
      }
    }

    const transferMethodSelects = document.querySelectorAll('.transfer-method-select');
    const methodOptsHtml = TRANSFER_METHODS.map(m => `<option value="${escHtml(m)}">${escHtml(m)}</option>`).join('');
    transferMethodSelects.forEach(sel => {
      if (sel.options.length === 0) {
        sel.innerHTML = methodOptsHtml;
        if (!sel.value && TRANSFER_METHODS.length > 0) sel.value = TRANSFER_METHODS[0];
      }
      if (!sel.dataset.instapayMethodBound) {
        sel.dataset.instapayMethodBound = '1';
        sel.addEventListener('change', () => {
          if (sel.id === 'modal-transfer-method' && typeof window.toggleQuickAddTransferInstaPayFeeVisibility === 'function') {
            window.toggleQuickAddTransferInstaPayFeeVisibility();
          } else if (sel.id === 'edit-expense-transfer-method' && typeof window.syncEditExpenseTransferConditionalUI === 'function') {
            window.syncEditExpenseTransferConditionalUI();
          } else if (typeof window.toggleTransferInstaPayFeeVisibility === 'function') {
            window.toggleTransferInstaPayFeeVisibility();
          }
        });
      }
    });
    document.querySelectorAll('.atm-bank-select').forEach(sel => {
      if (sel.options.length === 0 && typeof window.populateAtmBankSelectOptions === 'function') {
        const scope = sel.id.startsWith('modal-') ? 'modal' : (sel.id.startsWith('edit-') ? 'edit' : 'form');
        const ids = typeof window.getTransferScopeIds === 'function' ? window.getTransferScopeIds(scope) : null;
        const fromId = ids ? (document.getElementById(ids.fromIdEl)?.value || '') : '';
        const accBank = typeof window.getAccountBankName === 'function' ? window.getAccountBankName(fromId) : '';
        window.populateAtmBankSelectOptions(sel, accBank);
      }
    });
    if (typeof window.toggleTransferInstaPayFeeVisibility === 'function') {
      window.toggleTransferInstaPayFeeVisibility();
    }
    if (typeof window.toggleQuickAddTransferInstaPayFeeVisibility === 'function') {
      window.toggleQuickAddTransferInstaPayFeeVisibility();
    }
  };

  window.handleAddAccountSubmit = function(e) {
    if (e) e.preventDefault();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canManageAccountsAndBudgets === 'function' && !window.ForecasterAuth.canManageAccountsAndBudgets()) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Restricted: Owner or Manager role required to manage payment accounts.', 'error');
      }
      return;
    }

    // Ensure window.accounts is synchronized with persisted localStorage before mutating
    if (!Array.isArray(window.accounts) || window.accounts.length === 0) {
      try {
        const persisted = JSON.parse(localStorage.getItem('pro_accounts') || '[]');
        if (Array.isArray(persisted) && persisted.length > 0) {
          window.accounts = persisted;
        }
      } catch (_) {}
    }
    if (!Array.isArray(window.accounts)) window.accounts = [];

    const typeSelect = document.getElementById('account-type');
    const type = typeSelect?.value || 'general';
    const nickname = (document.getElementById('account-nickname')?.value || '').trim();
    const rawLast4 = (document.getElementById('account-last4')?.value || '').trim();

    let bank = '';
    let accountSubtype = '';
    let network = '';
    let mode = '';
    let expiry = '';
    let provider = '';
    let kind = '';
    let autoLabel = '';

    if (type === 'bank_account') {
      bank = (document.getElementById('account-card-bank')?.value || '').trim();
      if (bank === 'Other') {
        bank = (document.getElementById('account-card-bank-other')?.value || '').trim();
      }
      if (!bank) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Please select a Bank / Institution Name from the directory.', 'error');
        }
        return;
      }
      accountSubtype = (document.getElementById('account-bank-subtype')?.value || 'Current').trim();
      autoLabel = `${bank} (${accountSubtype})`;
    } else if (type === 'card') {
      bank = (document.getElementById('account-card-bank')?.value || '').trim();
      if (bank === 'Other') {
        bank = (document.getElementById('account-card-bank-other')?.value || '').trim();
      }
      if (!bank) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Please select the Issuing Bank / Institution for this card.', 'error');
        }
        return;
      }
      network = (document.getElementById('account-card-network')?.value || 'Visa').trim();
      mode = (document.getElementById('account-card-mode')?.value || 'Debit').trim();
      expiry = (document.getElementById('account-card-expiry')?.value || '').trim();
      autoLabel = `${bank} ${network} ${mode}${/^\d{4}$/.test(rawLast4) ? ` •••• ${rawLast4}` : ''}`;
    } else if (type === 'nbfi') {
      bank = (document.getElementById('account-card-bank')?.value || '').trim();
      if (bank === 'Other') {
        bank = (document.getElementById('account-card-bank-other')?.value || '').trim();
      }
      if (!bank) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Please select a BNPL / Installment Provider.', 'error');
        }
        return;
      }
      autoLabel = bank;
    } else if (type === 'wallet') {
      provider = (document.getElementById('account-wallet-provider')?.value || '').trim();
      if (provider === 'Other') {
        provider = (document.getElementById('account-wallet-provider-other')?.value || '').trim();
      }
      if (!provider) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Please select a Wallet Provider.', 'error');
        }
        return;
      }
      kind = WALLET_TELECOM_PROVIDERS.includes(provider) ? 'Telecom' : 'Digital Bank / IPN';
      autoLabel = provider;
    } else if (type === 'cash') {
      autoLabel = 'Cash Wallet';
    } else {
      autoLabel = 'General / Unallocated';
    }

    const label = nickname || autoLabel;
    const nowIso = new Date().toISOString();
    const instapayLinked = Boolean(document.getElementById('account-instapay-linked')?.checked) || /instapay|\bipn\b/i.test(`${provider} ${label}`);

    const modeLowerForLink = String(mode || '').trim().toLowerCase();
    const cardRole = (type === 'card' && (modeLowerForLink === 'debit' || modeLowerForLink === 'credit'))
      ? modeLowerForLink
      : null;
    const rawParentBankId = (cardRole !== null)
      ? String(document.getElementById('account-parent-bank')?.value || '').trim()
      : '';
    const validParentBank = rawParentBankId
      ? (window.accounts || []).find(a => a && String(a.id) === rawParentBankId && String(a.id) !== String(editingAccountId || '') && (String(a.type || '').toLowerCase() === 'bank_account' || String(a.type || '').toLowerCase() === 'bank'))
      : null;
    const parentAccountId = validParentBank ? String(validParentBank.id) : null;
    const isLinkedDebitCard = Boolean(cardRole === 'debit' && parentAccountId);

    const supportsRevolvingLimit = isLinkedDebitCard
      ? false
      : Boolean(document.getElementById('account-supports-revolving-limit')?.checked);
    const rawCreditLimit = document.getElementById('account-credit-limit')?.value;
    const parsedCreditLimit = (rawCreditLimit !== undefined && rawCreditLimit !== null && String(rawCreditLimit).trim() !== '')
      ? (typeof window.parseAccountRevolvingNumber === 'function'
        ? window.parseAccountRevolvingNumber(rawCreditLimit)
        : Number(String(rawCreditLimit).replace(/,/g, '').trim()))
      : 0;
    const creditLimit = (supportsRevolvingLimit && Number.isFinite(parsedCreditLimit) && parsedCreditLimit >= 0)
      ? Math.round(parsedCreditLimit * 100) / 100
      : 0;
    const rawStmtDay = document.getElementById('account-statement-day')?.value;
    let statementDay = null;
    if (supportsRevolvingLimit && rawStmtDay !== undefined && rawStmtDay !== null && rawStmtDay !== '') {
      const sd = parseInt(rawStmtDay, 10);
      if (!Number.isFinite(sd) || sd < 1 || sd > 31) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Statement Closing Day must be between 1 and 31.', 'error');
        }
        return;
      }
      statementDay = sd;
    }
    const rawDueAfter = document.getElementById('account-payment-due-days')?.value;
    let paymentDueDaysAfterStatement = null;
    if (supportsRevolvingLimit && rawDueAfter !== undefined && rawDueAfter !== null && rawDueAfter !== '') {
      const pdd = parseInt(rawDueAfter, 10);
      if (!Number.isFinite(pdd) || pdd < 0 || pdd > 120) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Payment Due Days After Statement must be between 0 and 120.', 'error');
        }
        return;
      }
      paymentDueDaysAfterStatement = pdd;
    } else if (supportsRevolvingLimit && statementDay !== null) {
      paymentDueDaysAfterStatement = 25;
    }
    const rawGraceDays = document.getElementById('account-grace-period-days')?.value;
    let gracePeriodDays = null;
    if (supportsRevolvingLimit && rawGraceDays !== undefined && rawGraceDays !== null && rawGraceDays !== '') {
      const gd = parseInt(rawGraceDays, 10);
      if (!Number.isFinite(gd) || gd < 1 || gd > 180) {
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Grace Period Days must be between 1 and 180.', 'error');
        }
        return;
      }
      gracePeriodDays = gd;
    } else if (supportsRevolvingLimit && type === 'card' && modeLowerForLink === 'credit') {
      gracePeriodDays = 55;
    }

    let candidateRecord;
    const wasEditing = Boolean(editingAccountId);
    if (editingAccountId) {
      const idx = window.accounts.findIndex(a => a && String(a.id) === String(editingAccountId));
      if (idx === -1) {
        editingAccountId = null;
        return;
      }
      candidateRecord = {
        ...window.accounts[idx],
        type,
        label,
        nickname,
        bank,
        accountSubtype,
        network,
        mode,
        expiry,
        provider,
        kind,
        last4: rawLast4,
        instapayLinked,
        parentAccountId,
        cardRole,
        supportsRevolvingLimit,
        creditLimit,
        statementDay,
        paymentDueDaysAfterStatement,
        gracePeriodDays,
        ...(isLinkedDebitCard ? { initialBalance: 0 } : {}),
        updatedAt: nowIso
      };
    } else {
      candidateRecord = {
        id: 'acc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        type,
        label,
        nickname,
        bank,
        accountSubtype,
        network,
        mode,
        expiry,
        provider,
        kind,
        last4: rawLast4,
        instapayLinked,
        parentAccountId,
        cardRole,
        supportsRevolvingLimit,
        creditLimit,
        statementDay,
        paymentDueDaysAfterStatement,
        gracePeriodDays,
        initialBalance: 0,
        createdAt: nowIso,
        updatedAt: nowIso
      };
    }

    let safeAccount;
    try {
      safeAccount = sanitizePaymentAccountPci(candidateRecord, { redactInsteadOfReject: false });
    } catch (pciErr) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast(pciErr?.message || 'PCI-DSS validation failed.', 'error');
      }
      return;
    }

    if (wasEditing) {
      const idx = window.accounts.findIndex(a => a && String(a.id) === String(editingAccountId));
      if (idx !== -1) window.accounts[idx] = safeAccount;
      editingAccountId = null;
      const submitBtn = document.querySelector('#account-form button[type="submit"]');
      if (submitBtn) submitBtn.textContent = 'Add Account';
      const cancelBtn = document.getElementById('account-edit-cancel-btn');
      if (cancelBtn) cancelBtn.classList.add('hidden');
      if (typeof window.triggerToast === 'function') window.triggerToast('Payment account updated.', 'success');
    } else {
      window.accounts.push(safeAccount);
      if (typeof window.triggerToast === 'function') window.triggerToast(`Payment account "${safeAccount.label}" saved securely.`, 'success');
    }

    window.saveAccountsDatabase();

    // Immediately persist to cloud providers without waiting on debounce so reload never loses it
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertPaymentAccount === 'function') {
      window.ForecasterSupabase.upsertPaymentAccount(safeAccount).catch(() => {});
    }
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.syncNow === 'function') {
      const isSupa = typeof window.ForecasterCloudSync.isSupabaseUser === 'function' && window.ForecasterCloudSync.isSupabaseUser();
      if (!isSupa) {
        if (window.ForecasterCloudSync._debounceTimer) {
          clearTimeout(window.ForecasterCloudSync._debounceTimer);
          window.ForecasterCloudSync._debounceTimer = null;
        }
        window.ForecasterCloudSync.syncNow(false);
      }
    }

    document.getElementById('account-form')?.reset();
    const ipCbReset = document.getElementById('account-instapay-linked');
    if (ipCbReset) ipCbReset.checked = false;
    const revCbReset = document.getElementById('account-supports-revolving-limit');
    if (revCbReset) revCbReset.checked = false;
    ['account-credit-limit', 'account-statement-day', 'account-payment-due-days', 'account-grace-period-days'].forEach(fid => {
      const el = document.getElementById(fid);
      if (el) el.value = '';
    });
    const parentSelReset = document.getElementById('account-parent-bank');
    if (parentSelReset) parentSelReset.value = '';
    if (typeSelect) typeSelect.value = 'general';
    const subtypeSelect = document.getElementById('account-bank-subtype');
    if (subtypeSelect) subtypeSelect.value = 'Current';
    window.toggleAccountTypeFields();
    window.renderAccountsView();
    window.populateAccountSelects();
    window.renderDashboardAccountsAnalysis();
  };

  window.editAccount = function(id, evt) {
    if (evt) {
      if (typeof evt.preventDefault === 'function') evt.preventDefault();
      if (typeof evt.stopPropagation === 'function') evt.stopPropagation();
    } else if (typeof window !== 'undefined' && window.event) {
      if (typeof window.event.preventDefault === 'function') window.event.preventDefault();
      if (typeof window.event.stopPropagation === 'function') window.event.stopPropagation();
    }

    if (window.ForecasterAuth && typeof window.ForecasterAuth.canManageAccountsAndBudgets === 'function' && !window.ForecasterAuth.canManageAccountsAndBudgets()) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Restricted: Owner or Manager role required to edit payment accounts.', 'error');
      }
      return;
    }

    const acc = (window.accounts || []).find(a => a && String(a.id) === String(id));
    if (!acc) return;

    editingAccountId = id;
    if (typeof window.populateAccountBankAndProviderOptions === 'function') {
      window.populateAccountBankAndProviderOptions();
    }

    const normalizedType =
      acc.type === 'cash'
        ? 'cash'
        : acc.type === 'card' || acc.type === 'credit'
          ? 'card'
          : acc.type === 'nbfi'
            ? 'nbfi'
            : acc.type === 'wallet'
              ? 'wallet'
              : (acc.type === 'bank_account' || acc.type === 'bank'
                ? 'bank_account'
                : 'general');

    const typeSelect = document.getElementById('account-type');
    if (typeSelect) {
      typeSelect.value = normalizedType;
      window.toggleAccountTypeFields();
    }

    if (normalizedType === 'bank_account' || normalizedType === 'card' || normalizedType === 'nbfi') {
      const bank = document.getElementById('account-card-bank');
      const bankOther = document.getElementById('account-card-bank-other');
      const instName = acc.bank || acc.provider || '';
      if (bank && instName) {
        const optionExists = Array.from(bank.options).some(o => o.value === instName);
        if (optionExists) {
          bank.value = instName;
          if (bankOther) bankOther.classList.add('hidden');
        } else {
          bank.value = 'Other';
          if (bankOther) {
            bankOther.value = instName;
            bankOther.classList.remove('hidden');
          }
        }
      }
      if (normalizedType === 'bank_account') {
        const subtypeSelect = document.getElementById('account-bank-subtype');
        if (subtypeSelect) {
          const validSubtypes = ['Current', 'Savings', 'Joint', 'E-Saver'];
          subtypeSelect.value = validSubtypes.includes(acc.accountSubtype) ? acc.accountSubtype : 'Current';
        }
      } else if (normalizedType === 'card') {
        const netEl = document.getElementById('account-card-network');
        const modeEl = document.getElementById('account-card-mode');
        const expEl = document.getElementById('account-card-expiry');
        if (netEl && acc.network) netEl.value = acc.network;
        if (modeEl) modeEl.value = acc.mode || (acc.type === 'credit' ? 'Credit' : 'Debit');
        if (expEl) expEl.value = acc.expiry || '';
      }
    } else if (normalizedType === 'wallet') {
      const wSel = document.getElementById('account-wallet-provider');
      const wOther = document.getElementById('account-wallet-provider-other');
      const provName = acc.provider || acc.bank || '';
      if (wSel && provName) {
        const optionExists = Array.from(wSel.options).some(o => o.value === provName);
        if (optionExists) {
          wSel.value = provName;
          if (wOther) wOther.classList.add('hidden');
        } else {
          wSel.value = 'Other';
          if (wOther) {
            wOther.value = provName;
            wOther.classList.remove('hidden');
          }
        }
      }
    }

    const last4Input = document.getElementById('account-last4');
    if (last4Input) last4Input.value = acc.last4 || '';

    const nick = document.getElementById('account-nickname');
    if (nick) nick.value = acc.nickname || '';

    const ipCbEdit = document.getElementById('account-instapay-linked');
    if (ipCbEdit) ipCbEdit.checked = typeof window.isInstaPayLinkedAccount === 'function' ? window.isInstaPayLinkedAccount(acc) : Boolean(acc.instapayLinked);

    const revRawSup = acc.supportsRevolvingLimit ?? acc.supports_revolving_limit ?? acc.hasRevolvingLimit;
    const revIsEnabled = (typeof window.coerceAccountRevolvingBool === 'function')
      ? window.coerceAccountRevolvingBool(revRawSup)
      : (revRawSup === true || revRawSup === 1 || String(revRawSup ?? '').trim().toLowerCase() === 'true' || String(revRawSup ?? '').trim() === '1');
    const revRawLim = acc.creditLimit ?? acc.credit_limit ?? acc.limit;
    const revLimNum = (typeof window.parseAccountRevolvingNumber === 'function')
      ? window.parseAccountRevolvingNumber(revRawLim)
      : Number(String(revRawLim ?? '').replace(/,/g, '').trim());
    const revStmtDay = acc.statementDay ?? acc.statement_day;
    const revDueDays = acc.paymentDueDaysAfterStatement ?? acc.payment_due_days_after_statement;
    const revGraceDays = acc.gracePeriodDays ?? acc.grace_period_days;

    const revCbEdit = document.getElementById('account-supports-revolving-limit');
    if (revCbEdit) revCbEdit.checked = revIsEnabled;
    const limElEdit = document.getElementById('account-credit-limit');
    if (limElEdit) limElEdit.value = (Number.isFinite(revLimNum) && revLimNum > 0) ? String(revLimNum) : '';
    const sdElEdit = document.getElementById('account-statement-day');
    if (sdElEdit) sdElEdit.value = (revStmtDay !== null && revStmtDay !== undefined && revStmtDay !== '') ? String(revStmtDay) : '';
    const pddElEdit = document.getElementById('account-payment-due-days');
    if (pddElEdit) pddElEdit.value = (revDueDays !== null && revDueDays !== undefined && revDueDays !== '') ? String(revDueDays) : '';
    const gdElEdit = document.getElementById('account-grace-period-days');
    if (gdElEdit) gdElEdit.value = (revGraceDays !== null && revGraceDays !== undefined && revGraceDays !== '') ? String(revGraceDays) : '';
    if (typeof window.populateParentBankAccountOptions === 'function') {
      window.populateParentBankAccountOptions(acc.id);
    }
    const parentSelEdit = document.getElementById('account-parent-bank');
    if (parentSelEdit) {
      const savedParent = String(acc.parentAccountId ?? acc.parent_account_id ?? '').trim();
      parentSelEdit.value = (savedParent && Array.from(parentSelEdit.options).some(o => o.value === savedParent))
        ? savedParent
        : '';
    }
    if (typeof window.toggleAccountRevolvingLimitFields === 'function') window.toggleAccountRevolvingLimitFields();

    const submitBtn = document.querySelector('#account-form button[type="submit"]');
    if (submitBtn) submitBtn.textContent = 'Save Changes';

    const cancelBtn = document.getElementById('account-edit-cancel-btn');
    if (cancelBtn) cancelBtn.classList.remove('hidden');

    document.getElementById('account-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (typeof window.triggerToast === 'function') {
      window.triggerToast(`Editing account: ${acc.label}`, 'info');
    }
  };

  window.cancelAccountEdit = function() {
    editingAccountId = null;
    document.getElementById('account-form')?.reset();
    const ipCbCancel = document.getElementById('account-instapay-linked');
    if (ipCbCancel) ipCbCancel.checked = false;
    const revCbCancel = document.getElementById('account-supports-revolving-limit');
    if (revCbCancel) revCbCancel.checked = false;
    ['account-credit-limit', 'account-statement-day', 'account-payment-due-days', 'account-grace-period-days'].forEach(fid => {
      const el = document.getElementById(fid);
      if (el) el.value = '';
    });
    const parentSelCancel = document.getElementById('account-parent-bank');
    if (parentSelCancel) parentSelCancel.value = '';
    if (typeof window.toggleAccountRevolvingLimitFields === 'function') window.toggleAccountRevolvingLimitFields();
    const typeSelect = document.getElementById('account-type');
    if (typeSelect) typeSelect.value = 'general';
    const subtypeSelect = document.getElementById('account-bank-subtype');
    if (subtypeSelect) subtypeSelect.value = 'Current';
    window.toggleAccountTypeFields();
    const submitBtn = document.querySelector('#account-form button[type="submit"]');
    if (submitBtn) submitBtn.textContent = 'Add Account';
    const cancelBtn = document.getElementById('account-edit-cancel-btn');
    if (cancelBtn) cancelBtn.classList.add('hidden');
  };

  window.deleteAccount = function(id, evt) {
    if (evt) {
      if (typeof evt.preventDefault === 'function') evt.preventDefault();
      if (typeof evt.stopPropagation === 'function') evt.stopPropagation();
    } else if (typeof window !== 'undefined' && window.event) {
      if (typeof window.event.preventDefault === 'function') window.event.preventDefault();
      if (typeof window.event.stopPropagation === 'function') window.event.stopPropagation();
    }

    if (window.ForecasterAuth && typeof window.ForecasterAuth.canManageAccountsAndBudgets === 'function' && !window.ForecasterAuth.canManageAccountsAndBudgets()) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Restricted: Owner or Manager role required to delete payment accounts.', 'error');
      }
      return;
    }

    const acc = (window.accounts || []).find(a => a.id === id);
    if (!acc) return;

    const txnCount = (window.transactions || []).filter(t => (t.paymentMethodId || t.accountId || '') === id).length;
    const transferCount = (window.accountTransfers || []).filter(tr => tr.fromId === id || tr.toId === id).length;
    const linkedChildren = (window.accounts || []).filter(a => a && a.id !== id && String(a.parentAccountId ?? a.parent_account_id ?? '').trim() === String(id));

    let confirmMsg = `Delete payment account "${acc.label}"?`;
    if (txnCount > 0 || transferCount > 0) {
      confirmMsg += `\n\nNotice: This account is referenced in ${txnCount} transaction(s) and ${transferCount} transfer(s).`;
    }
    if (linkedChildren.length > 0) {
      confirmMsg += `\n\nNotice: ${linkedChildren.length} linked card(s) will be unlinked and kept as standalone accounts.`;
    }

    const confirmed = confirm(confirmMsg);
    if (!confirmed) return;

    window.accounts = (window.accounts || [])
      .filter(a => a.id !== id)
      .map(a => {
        if (a && String(a.parentAccountId ?? a.parent_account_id ?? '').trim() === String(id)) {
          return { ...a, parentAccountId: null };
        }
        return a;
      });

    if (Array.isArray(window.transactions)) {
      window.transactions.forEach(t => {
        if ((t.paymentMethodId || t.accountId || '') === id) {
          t.accountId = '';
          t.paymentMethodId = '';
        }
      });
      window.saveTransactionsDatabase();
    }

    window.saveAccountsDatabase();

    const vaultId = (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.getVaultId === 'function')
      ? window.ForecasterCloudSync.getVaultId()
      : 'shared-main-vault';

    const token = (window.ForecasterAuth && typeof window.ForecasterAuth.getToken === 'function')
      ? window.ForecasterAuth.getToken()
      : (localStorage.getItem('forecaster_auth_token') || '');

    fetch(`/api/cloud-sync/accounts/${encodeURIComponent(id)}?vaultId=${encodeURIComponent(vaultId)}`, {
      method: 'DELETE',
      headers: {
        'Accept': 'application/json',
        'Authorization': token ? `Bearer ${token}` : ''
      }
    }).then(async (res) => {
      if (!res.ok) {
        console.warn('[Delete Account Cloud Notice]', `HTTP_${res.status}`);
      }
    }).catch((err) => {
      console.warn('[Delete Account Offline Notice]', err?.name || 'NETWORK_ERROR');
    });

    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deletePaymentAccount === 'function') {
      window.ForecasterSupabase.deletePaymentAccount(id).catch(() => {});
    } else if (window.ForecasterSupabase && typeof window.ForecasterSupabase.syncWorkspaceToSupabase === 'function') {
      window.ForecasterSupabase.syncWorkspaceToSupabase();
    }

    if (editingAccountId === id) {
      window.cancelAccountEdit();
    }

    if (typeof window.triggerToast === 'function') {
      window.triggerToast(`Payment account "${acc.label}" deleted.`, 'info');
    }

    window.renderAccountsView();
    window.populateAccountSelects();
    window.renderDashboardAccountsAnalysis();
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.deleteAccountTransfer = function(id) {
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canDeleteOrRestore === 'function' && !window.ForecasterAuth.canDeleteOrRestore()) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Restricted: Owner or Manager role required to delete transfers.', 'error');
      }
      return;
    }
    const tr = (window.accountTransfers || []).find(t => t && t.id === id);
    if (!tr) return;

    const sure = confirm(`Delete transfer of EGP ${parseFloat(tr.amount || 0).toFixed(2)} from ${tr.fromLabel || tr.fromId} to ${tr.toLabel || tr.toId}?`);
    if (!sure) return;

    const isDemoSession = Boolean(
      (typeof window.isDemoUser === 'function' && window.isDemoUser()) ||
      window.__forecasterClientDemoMode === true ||
      (window.ForecasterStorageSecurity && typeof window.ForecasterStorageSecurity.isDemoMode === 'function' && window.ForecasterStorageSecurity.isDemoMode())
    );

    const pairedFeeIds = (window.transactions || []).filter(t =>
      t && (
        t.linkedTransferId === id ||
        (!tr.isClearingSettlement && tr.linkedHandoffTxnId && t.id === tr.linkedHandoffTxnId) ||
        (tr.linkedFeeTxnId && t.id === tr.linkedFeeTxnId) ||
        (tr.transferGroupId && t.transferGroupId === tr.transferGroupId && t.isInstaPayFee)
      )
    ).map(t => t.id);

    if (window.ForecasterStorageLifecycle) {
      if (typeof window.ForecasterStorageLifecycle.markPendingReversal === 'function') {
        window.ForecasterStorageLifecycle.markPendingReversal('transfer', id);
        pairedFeeIds.forEach((fid) => window.ForecasterStorageLifecycle.markPendingReversal('txn', fid));
      }
      if (typeof window.ForecasterStorageLifecycle.recordDeletedIds === 'function') {
        window.ForecasterStorageLifecycle.recordDeletedIds('transfer', [id]);
        if (pairedFeeIds.length > 0) window.ForecasterStorageLifecycle.recordDeletedIds('txn', pairedFeeIds);
      }
    }

    if (!isDemoSession && window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.enqueue === 'function') {
      window.ForecasterSyncQueue.enqueue('transactions', `tr:${id}`, 'delete');
      pairedFeeIds.forEach((fid) => window.ForecasterSyncQueue.enqueue('transactions', String(fid), 'delete'));
    }

    if (pairedFeeIds.length > 0) {
      const feeSet = new Set(pairedFeeIds);
      window.transactions = (window.transactions || []).filter(t => t && !feeSet.has(t.id));
      if (typeof window.saveTransactionsDatabase === 'function') window.saveTransactionsDatabase();
      if (!isDemoSession && window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransaction === 'function') {
        feeSet.forEach(fid => window.ForecasterSupabase.deleteTransaction(fid));
      }
    }

    window.accountTransfers = (window.accountTransfers || []).filter(t => t && t.id !== id);
    window.saveAccountsDatabase();

    if (!isDemoSession) {
      const isSupabaseActive = Boolean(
        window.ForecasterSupabase &&
        typeof window.ForecasterSupabase.isConnected === 'function' &&
        window.ForecasterSupabase.isConnected()
      );
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransfer === 'function') {
        window.ForecasterSupabase.deleteTransfer(id);
      }
      if (!isSupabaseActive && typeof fetch === 'function') {
        const vaultId = (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.getVaultId === 'function')
          ? window.ForecasterCloudSync.getVaultId()
          : 'shared-main-vault';
        let token = '';
        if (window.ForecasterAuth && typeof window.ForecasterAuth.getToken === 'function') {
          token = window.ForecasterAuth.getToken() || '';
        } else {
          try { token = localStorage.getItem('forecaster_auth_token') || ''; } catch (_) {}
        }
        const headers = { 'Accept': 'application/json' };
        if (token) headers['Authorization'] = `Bearer ${token}`;

        fetch(`/api/cloud-sync/transfers/${encodeURIComponent(id)}?vaultId=${encodeURIComponent(vaultId)}&cascade=true`, {
          method: 'DELETE',
          headers
        }).then(async (res) => {
          if (!res.ok) {
            const errBody = await res.json().catch(() => ({}));
            console.warn('[Delete Transfer Cloud Notice]', `HTTP_${res.status}`);
            if (res.status === 403 && typeof window.triggerToast === 'function') {
              window.triggerToast(errBody.error || 'Deleted locally; cloud deletion restricted for this role.', 'warning');
            }
          }
        }).catch((err) => {
          console.warn('[Delete Transfer Offline Notice]', err?.name || 'NETWORK_ERROR');
        });
      }
    }

    if (typeof window.triggerToast === 'function') {
      window.triggerToast(pairedFeeIds.length > 0 ? 'Transfer and linked InstaPay fee deleted.' : 'Transfer entry deleted.', 'info');
    }

    window.renderAccountsView();
    window.renderDashboardAccountsAnalysis();
    if (typeof window.renderConsolidatedTableRegistry === 'function') window.renderConsolidatedTableRegistry();
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.cancelEditAccountTransfer = function() {
    const form = document.getElementById('unified-txn-form');
    if (form) form.reset();
    const editIdEl = document.getElementById('form-transfer-editing-id');
    if (editIdEl) editIdEl.value = '';
    const editBanner = document.getElementById('form-transfer-edit-banner');
    if (editBanner) editBanner.classList.add('hidden');
    if (typeof window.resetTransferConditionalFields === 'function') {
      window.resetTransferConditionalFields('form');
    }
    const extModeEl = document.getElementById('form-transfer-ext-mode');
    if (extModeEl) delete extModeEl.dataset.userSelected;
    const useIpCb = document.getElementById('form-txn-use-instapay');
    if (useIpCb) delete useIpCb.dataset.userToggled;
    const expFeeEl = document.getElementById('form-txn-instapay-fee');
    if (expFeeEl) delete expFeeEl.dataset.userEdited;
    const incEditTrId = document.getElementById('form-income-editing-transfer-id');
    if (incEditTrId) incEditTrId.value = '';
    const incEditBanner = document.getElementById('form-income-edit-banner');
    if (incEditBanner) incEditBanner.classList.add('hidden');
    if (typeof window.resetIncomingScopeFields === 'function') window.resetIncomingScopeFields('form');
    if (typeof window.setFormType === 'function') window.setFormType('expense');
    const dateInput = document.getElementById('form-txn-date');
    if (dateInput && typeof window.toLocalIsoDate === 'function') {
      dateInput.value = window.toLocalIsoDate(new Date());
    }
  };

  window.editAccountTransfer = function(id) {
    const tr = (window.accountTransfers || []).find(t => t && t.id === id);
    if (!tr) return;

    // Route incoming same_workspace transfers to the Income form so users can switch across all 3 incoming scopes
    if (tr.direction === 'incoming') {
      if (typeof window.switchView === 'function') window.switchView('transactions');
      if (typeof window.resetIncomingScopeFields === 'function') window.resetIncomingScopeFields('form');
      if (typeof window.setFormType === 'function') window.setFormType('income');

      const editTrIdEl = document.getElementById('form-income-editing-transfer-id');
      if (editTrIdEl) editTrIdEl.value = tr.id;
      const editBannerEl = document.getElementById('form-income-edit-banner');
      if (editBannerEl) editBannerEl.classList.remove('hidden');

      const normDate = (typeof window.normalizeCalendarDateKey === 'function')
        ? window.normalizeCalendarDateKey(tr.date)
        : tr.date;
      const dateInput = document.getElementById('form-txn-date');
      const amountInput = document.getElementById('form-txn-amount');
      const descInput = document.getElementById('form-txn-desc');
      if (dateInput) dateInput.value = normDate || '';
      if (amountInput) amountInput.value = tr.amount || '';
      if (descInput) descInput.value = tr.notes || '';

      if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
      const toSel = document.getElementById('form-txn-account');
      if (toSel) toSel.value = tr.toId || tr.toAccountId || '';
      const fromSel = document.getElementById('form-income-from-account');
      if (fromSel) fromSel.value = tr.fromId || tr.fromAccountId || '';

      const scopeSel = document.getElementById('form-income-scope');
      if (scopeSel) {
        scopeSel.value = (typeof window.resolveIncomingTransferScope === 'function')
          ? window.resolveIncomingTransferScope(tr)
          : 'same_workspace';
        scopeSel.dataset.userSelected = '1';
      }

      const pairedFeeTxn = (window.transactions || []).find(t =>
        t && t.isInstaPayFee && (
          t.linkedTransferId === id ||
          (tr.linkedFeeTxnId && t.id === tr.linkedFeeTxnId) ||
          (tr.transferGroupId && t.transferGroupId === tr.transferGroupId)
        )
      );
      const existingFee = pairedFeeTxn ? (parseFloat(pairedFeeTxn.amount) || 0) : (parseFloat(tr.fee) || 0);
      const feeEl = document.getElementById('form-income-fee');
      if (feeEl) {
        feeEl.value = existingFee > 0 ? existingFee.toFixed(2) : '0';
        feeEl.dataset.userEdited = '1';
      }
      if (typeof window.syncIncomingScopeConditionalUI === 'function') {
        window.syncIncomingScopeConditionalUI('form');
      }
      if (typeof window.applyIncomingScopeI18n === 'function') {
        window.applyIncomingScopeI18n();
      }
      return;
    }

    if (typeof window.switchView === 'function') window.switchView('transactions');
    if (typeof window.setFormType === 'function') window.setFormType('transfer');

    const editIdEl = document.getElementById('form-transfer-editing-id');
    if (editIdEl) editIdEl.value = tr.id;
    const editBanner = document.getElementById('form-transfer-edit-banner');
    if (editBanner) editBanner.classList.remove('hidden');

    if (typeof window.resetTransferConditionalFields === 'function') {
      window.resetTransferConditionalFields('form');
    }

    const amountInput = document.getElementById('form-txn-amount');
    const dateInput = document.getElementById('form-txn-date');
    const fromSelect = document.getElementById('form-transfer-from');
    const toSelect = document.getElementById('form-transfer-to');
    const methodSelect = document.getElementById('form-transfer-method');
    const feeInput = document.getElementById('form-transfer-instapay-fee');
    const descInput = document.getElementById('form-txn-desc');

    const normDate = (typeof window.normalizeCalendarDateKey === 'function')
      ? window.normalizeCalendarDateKey(tr.date)
      : tr.date;
    const fromId = tr.fromId || tr.fromAccountId || '';
    const toId = tr.toId || tr.toAccountId || '';

    if (amountInput) amountInput.value = tr.amount || '';
    if (dateInput) dateInput.value = normDate || '';
    if (fromSelect) fromSelect.value = fromId;
    if (toSelect) {
      if (tr.handoff && !tr.isClearingSettlement) {
        toSelect.value = 'external_handoff';
        if (typeof window.onTransferToChange === 'function') window.onTransferToChange('form');
        const extTypeEl = document.getElementById('form-transfer-ext-type');
        const extNameEl = document.getElementById('form-transfer-ext-name');
        const extRefEl = document.getElementById('form-transfer-ext-ref');
        const extModeEl = document.getElementById('form-transfer-ext-mode');
        if (extTypeEl && tr.handoff.recipientType) extTypeEl.value = tr.handoff.recipientType;
        if (extNameEl) extNameEl.value = tr.handoff.recipientName || '';
        if (extRefEl) extRefEl.value = tr.handoff.recipientRef || '';
        if (extModeEl && tr.handoff.settlementMode) {
          extModeEl.value = tr.handoff.settlementMode;
          extModeEl.dataset.userSelected = '1';
        }
      } else {
        toSelect.value = toId;
        if (typeof window.onTransferToChange === 'function') window.onTransferToChange('form');
      }
    }
    if (methodSelect && tr.method) {
      if (!Array.from(methodSelect.options).some(o => o.value === tr.method)) {
        const legacyOpt = document.createElement('option');
        legacyOpt.value = tr.method;
        legacyOpt.textContent = tr.method;
        methodSelect.appendChild(legacyOpt);
      }
      methodSelect.value = tr.method;
    }
    if (descInput) descInput.value = tr.notes || '';

    const pairedFeeTxn = (window.transactions || []).find(t =>
      t && t.isInstaPayFee && (
        t.linkedTransferId === id ||
        (tr.linkedFeeTxnId && t.id === tr.linkedFeeTxnId) ||
        (tr.transferGroupId && t.transferGroupId === tr.transferGroupId)
      )
    );
    const existingFee = pairedFeeTxn ? (parseFloat(pairedFeeTxn.amount) || 0) : (parseFloat(tr.fee) || 0);
    const methodVal = methodSelect?.value || tr.method || 'Instapay (EBC / Meeza)';
    const kind = (typeof window.classifyTransferMethod === 'function')
      ? window.classifyTransferMethod(methodVal)
      : 'instapay';

    if (kind === 'atm_withdrawal') {
      const accBank = (typeof window.getAccountBankName === 'function') ? window.getAccountBankName(fromId) : '';
      let atmOwner = 'same';
      if (tr.atmBankOwner === 'same' || tr.atmBankOwner === 'different') {
        atmOwner = tr.atmBankOwner;
      } else if (tr.atmBank && !/^__(same|different)_bank__$/i.test(tr.atmBank) && accBank && typeof window.normalizeBankCompareKey === 'function') {
        atmOwner = window.normalizeBankCompareKey(tr.atmBank) === window.normalizeBankCompareKey(accBank) ? 'same' : 'different';
      } else if (tr.atmBank === '__different_bank__' || existingFee > 0) {
        atmOwner = 'different';
      }
      const ownerEl = document.getElementById('form-transfer-atm-owner');
      if (ownerEl) ownerEl.value = atmOwner;
      const bankEl = document.getElementById('form-transfer-atm-bank');
      if (bankEl) {
        if (typeof window.populateAtmBankSelectOptions === 'function') {
          window.populateAtmBankSelectOptions(bankEl, accBank);
        }
        if (tr.atmBank && !/^__(same|different)_bank__$/i.test(tr.atmBank) && atmOwner === 'different') {
          if (!Array.from(bankEl.options).some(o => o.value === tr.atmBank)) {
            const opt = document.createElement('option');
            opt.value = tr.atmBank;
            opt.textContent = tr.atmBank;
            bankEl.appendChild(opt);
          }
          bankEl.value = tr.atmBank;
        } else {
          bankEl.value = '';
        }
      }
      const atmFeeEl = document.getElementById('form-transfer-atm-fee');
      if (atmFeeEl && atmOwner === 'different') {
        atmFeeEl.value = existingFee > 0 ? existingFee.toFixed(2) : '0';
        atmFeeEl.dataset.userEdited = '1';
      }
    } else if (kind === 'mobile_wallet') {
      const wScope = ['same_workspace', 'another_workspace', 'external'].includes(tr.walletScope)
        ? tr.walletScope
        : (tr.handoff?.recipientType === 'workspace' ? 'another_workspace' : (tr.handoff?.recipientType === 'external' ? 'external' : 'same_workspace'));
      const scopeEl = document.getElementById('form-transfer-wallet-scope');
      if (scopeEl) {
        scopeEl.value = wScope;
        scopeEl.dataset.userSelected = '1';
      }
      const targetWsEl = document.getElementById('form-transfer-wallet-target-ws');
      if (targetWsEl) targetWsEl.value = tr.targetWorkspaceId || '';
      const extRefEl = document.getElementById('form-transfer-wallet-ext-ref');
      if (extRefEl) extRefEl.value = tr.externalWalletRef || '';
      const wFeeEl = document.getElementById('form-transfer-wallet-fee');
      if (wFeeEl) {
        wFeeEl.value = existingFee > 0 ? existingFee.toFixed(2) : '0';
        wFeeEl.dataset.userEdited = '1';
      }
    } else if (feeInput) {
      const isIpActive = (typeof window.isInstaPayTransferActive === 'function')
        ? window.isInstaPayTransferActive(fromId, methodVal)
        : false;
      const expectedAuto = typeof window.calculateInstaPayFee === 'function' ? window.calculateInstaPayFee(tr.amount) : existingFee;
      if (existingFee > 0) {
        feeInput.value = existingFee.toFixed(2);
        if (Math.abs(existingFee - expectedAuto) > 0.005) {
          feeInput.dataset.userEdited = '1';
        } else {
          delete feeInput.dataset.userEdited;
        }
      } else if (isIpActive) {
        feeInput.value = '0';
        feeInput.dataset.userEdited = '1';
      } else {
        feeInput.value = '';
        delete feeInput.dataset.userEdited;
      }
    }

    if (typeof window.toggleTransferInstaPayFeeVisibility === 'function') {
      window.toggleTransferInstaPayFeeVisibility();
    }
    if (typeof window.applyHandoffI18n === 'function') {
      window.applyHandoffI18n();
    }

    if (typeof window.triggerToast === 'function') {
      const isAr = (typeof window.getAppLanguageSafe === 'function' && window.getAppLanguageSafe() === 'ar');
      window.triggerToast(
        isAr ? 'تم تحميل التحويل للتعديل. عدّل الحقول ثم اضغط حفظ.' : 'Transfer loaded into form. Modify fields and click Save Log.',
        'info'
      );
    }
    const logSection = document.getElementById('form-unified-transaction');
    if (logSection) logSection.scrollIntoView({ behavior: 'smooth' });
  };

  window.renderAccountsView = function() {
    window.populateAccountBankAndProviderOptions();
    window.renderBankDirectoryGrid();

    const cardsContainer = document.getElementById('accounts-list-cards');
    const transfersContainer = document.getElementById('account-transfers-list');
    if (!cardsContainer) return;

    const accounts = Array.isArray(window.accounts) ? window.accounts : [];

    const isAr = (typeof window.getAppLanguageSafe === 'function' && window.getAppLanguageSafe() === 'ar');

    if (accounts.length === 0) {
      cardsContainer.innerHTML = `
        <div class="border-2 border-dashed border-slate-200 dark:border-slate-700 p-8 rounded-2xl text-center space-y-2">
          <span class="text-3xl">💳</span>
          <h4 class="text-sm font-bold text-slate-800 dark:text-slate-200">${isAr ? 'لا توجد حسابات دفع مسجلة بعد' : 'No Payment Accounts Registered Yet'}</h4>
          <p class="text-xs text-slate-400 max-w-sm mx-auto">${isAr ? 'أضف رصيداً عاماً أو محفظة نقدية أو بطاقة أو محفظة إلكترونية أو حساباً بنكياً لتتبع الأرصدة.' : 'Register a general balance, cash wallet, card reference, mobile wallet, or bank account on the left to track multi-account balances.'}</p>
        </div>
      `;
    } else {
      const hasPairedFeeTxn = (tr) => Boolean(
        tr && (
          tr.linkedFeeTxnId ||
          (tr.transferGroupId && (window.transactions || []).some(t => t && t.transferGroupId === tr.transferGroupId && t.isInstaPayFee))
        )
      );
      const isSettled = t => (typeof window.isSettledTransaction === 'function') ? window.isSettledTransaction(t) : (!t || (String(t.status || '').toLowerCase() !== 'pending' && String(t.status || '').toLowerCase() !== 'pending_confirmation'));
      const isAccounted = t => (typeof window.isLedgerAccountedTransaction === 'function') ? window.isLedgerAccountedTransaction(t) : (isSettled(t) && !t.isHandoffClearing);
      const isPending = t => (typeof window.isPendingTransaction === 'function') ? window.isPendingTransaction(t) : (t && (String(t.status || '').toLowerCase() === 'pending' || String(t.status || '').toLowerCase() === 'pending_confirmation'));

      const formatAmountNumber = (val) => {
        const num = Math.abs(Number(val) || 0);
        const hasDecimals = Math.abs(num - Math.round(num)) >= 0.005;
        return num.toLocaleString('en-US', {
          minimumFractionDigits: hasDecimals ? 2 : 0,
          maximumFractionDigits: hasDecimals ? 2 : 0
        });
      };

      const formatBalanceHtml = (val) => {
        const num = Number(val) || 0;
        const sign = num < -0.004 ? '-' : '';
        const formatted = formatAmountNumber(num);
        return isAr
          ? `<span dir="ltr">${sign}${formatted}</span> ج.م`
          : `${sign}EGP ${formatted}`;
      };

      const getTypeBadge = (acc) => {
        switch (acc.type) {
          case 'card':
          case 'credit':
            return isAr ? '[بطاقة]' : '[Card]';
          case 'bank_account':
          case 'bank':
            return isAr ? '[بنك]' : '[Bank]';
          case 'wallet':
            return isAr ? '[محفظة]' : '[Wallet]';
          case 'nbfi':
            return isAr ? '[تقسيط]' : '[BNPL]';
          case 'cash':
            return isAr ? '[نقدي]' : '[Cash]';
          case 'clearing':
            return isAr ? '[تسوية]' : '[Clearing]';
          default:
            return isAr ? '[عام]' : '[General]';
        }
      };

      const getMethodLabel = (acc, displayName) => {
        const lowerName = String(displayName || '').toLowerCase();
        if (acc.type === 'clearing') {
          return isAr ? 'حساب تسوية معلق' : 'Pending Handoff Clearing';
        }
        if (acc.type === 'card' || acc.type === 'credit') {
          const modeLower = String(acc.mode || '').toLowerCase();
          const base = (acc.type === 'credit' || modeLower === 'credit')
            ? (isAr ? 'بطاقة ائتمان' : 'Credit Card')
            : (modeLower === 'prepaid'
              ? (isAr ? 'بطاقة مسبقة الدفع' : 'Prepaid Card')
              : (modeLower === 'debit'
                ? (isAr ? 'بطاقة خصم' : 'Debit Card')
                : (isAr ? 'بطاقة دفع' : 'Payment Card')));
          const extras = [];
          if (acc.network && !lowerName.includes(String(acc.network).toLowerCase())) extras.push(acc.network);
          if (acc.expiry) extras.push(`${isAr ? 'ينتهي' : 'Exp'} ${acc.expiry}`);
          return [base, ...extras].join(' • ');
        }
        if (acc.type === 'bank_account' || acc.type === 'bank') {
          const sub = String(acc.accountSubtype || '').toLowerCase();
          const base = sub === 'current'
            ? (isAr ? 'حساب بنكي جاري' : 'Current Account')
            : (sub === 'savings'
              ? (isAr ? 'حساب توفير' : 'Savings Account')
              : (sub === 'joint'
                ? (isAr ? 'حساب مشترك' : 'Joint Account')
                : (sub === 'e-saver'
                  ? (isAr ? 'حساب توفير إلكتروني' : 'E-Saver Account')
                  : (isAr ? 'حساب بنكي' : 'Bank Account'))));
          return (acc.bank && !lowerName.includes(String(acc.bank).toLowerCase()))
            ? `${base} • ${acc.bank}`
            : base;
        }
        if (acc.type === 'nbfi') {
          const base = isAr ? 'تقسيط / ائتمان' : 'BNPL / Credit';
          return (acc.bank && !lowerName.includes(String(acc.bank).toLowerCase()))
            ? `${base} • ${acc.bank}`
            : base;
        }
        if (acc.type === 'wallet') {
          const base = isAr ? 'محفظة إلكترونية' : 'Mobile Wallet';
          const detail = acc.provider && !lowerName.includes(String(acc.provider).toLowerCase())
            ? acc.provider
            : (acc.kind || '');
          return detail ? `${base} • ${detail}` : base;
        }
        if (acc.type === 'cash') {
          return isAr ? 'محفظة نقدية' : 'Cash Wallet';
        }
        return isAr ? 'رصيد عام' : 'General Balance';
      };

      const isLinkedDebit = (a) => (typeof window.isLinkedDebitCardAccount === 'function')
        ? window.isLinkedDebitCardAccount(a)
        : false;
      const getParentBank = (a) => (typeof window.getParentBankAccount === 'function')
        ? window.getParentBankAccount(a)
        : null;
      const getRole = (a) => (typeof window.getCardRole === 'function')
        ? window.getCardRole(a)
        : null;

      const childrenByParent = new Map();
      const topLevelAccounts = [];
      accounts.forEach(acc => {
        if (!acc) return;
        const parent = getParentBank(acc);
        const role = getRole(acc);
        if (parent && (role === 'debit' || role === 'credit')) {
          if (!childrenByParent.has(parent.id)) childrenByParent.set(parent.id, []);
          childrenByParent.get(parent.id).push(acc);
        } else {
          topLevelAccounts.push(acc);
        }
      });

      const renderLinkedDebitSubRow = (cardAcc) => {
        const hasValidLast4 = cardAcc.last4 && /^\d{4}$/.test(String(cardAcc.last4));
        const modeLower = String(cardAcc.mode || 'Debit').trim().toLowerCase();
        const roleLbl = modeLower === 'prepaid'
          ? (isAr ? 'مسبقة الدفع' : 'Prepaid')
          : (isAr ? 'خصم' : 'Debit');
        const last4Frag = hasValidLast4
          ? `<span data-privacy-field="pii" dir="ltr">•••• ${escHtml(cardAcc.last4)}</span>`
          : '';
        const linkedText = isAr ? 'مرتبط بالرصيد الرئيسي' : 'Linked to main balance';
        const summaryParts = [roleLbl];
        if (last4Frag) summaryParts.push(last4Frag);
        const fullTitle = [cardAcc.label || roleLbl, linkedText].filter(Boolean).join(' · ');

        return `
          <div class="registered-account-row registered-account-row--linked-debit" data-account-id="${escHtml(cardAcc.id)}" data-parent-account-id="${escHtml(cardAcc.parentAccountId || '')}">
            <div class="registered-account-row__compact-line">
              <span class="registered-account-row__compact-text" title="${escHtml(fullTitle)}">
                <span class="registered-account-row__branch-glyph" aria-hidden="true">↳</span>
                <span class="registered-account-row__compact-label">${summaryParts.join(' ')} · ${escHtml(linkedText)}</span>
              </span>
              <div class="registered-account-row__compact-actions">
                <button type="button" onclick="window.editAccount('${escHtml(cardAcc.id)}', event)" class="registered-account-row__action-btn registered-account-row__action-btn--edit" title="${isAr ? 'تعديل البطاقة' : 'Edit Card'}">
                  <span aria-hidden="true">✏️</span>
                </button>
                <button type="button" onclick="window.deleteAccount('${escHtml(cardAcc.id)}', event)" class="registered-account-row__action-btn registered-account-row__action-btn--delete" title="${isAr ? 'حذف البطاقة' : 'Delete Card'}">
                  <span aria-hidden="true">🗑️</span>
                </button>
              </div>
            </div>
          </div>
        `;
      };

      const renderStandardOrRevolvingRow = (acc, opts = {}) => {
        const isNestedCredit = Boolean(opts.isNestedCredit);
        const childDebitIds = new Set(
          (childrenByParent.get(acc.id) || [])
            .filter(c => c && isLinkedDebit(c))
            .map(c => c.id)
        );
        const matchAcc = (t) => {
          const tid = (t.paymentMethodId || t.accountId || '');
          return tid === acc.id || childDebitIds.has(tid);
        };
        const income = (window.transactions || []).filter(t => t && isAccounted(t) && t.type === 'income' && matchAcc(t)).reduce((s, t) => s + parseFloat(t.amount || 0), 0);
        const expense = (window.transactions || []).filter(t => t && isAccounted(t) && t.type === 'expense' && matchAcc(t)).reduce((s, t) => s + parseFloat(t.amount || 0), 0);
        const pendingCommitments = (window.transactions || []).filter(t => t && isPending(t) && t.type === 'expense' && matchAcc(t)).reduce((s, t) => s + parseFloat(t.amount || 0), 0);
        const transfersIn = (window.accountTransfers || []).filter(tr => tr.toId === acc.id).reduce((s, tr) => s + parseFloat(tr.amount || 0), 0);
        const transfersOut = (window.accountTransfers || []).filter(tr => tr.fromId === acc.id).reduce((s, tr) => s + parseFloat(tr.amount || 0) + (!hasPairedFeeTxn(tr) ? (parseFloat(tr.fee) || 0) : 0), 0);
        const netBalance = (parseFloat(acc.initialBalance) || 0) + income - expense + transfersIn - transfersOut;

        const dirEntry = EGYPT_BANKING_DIRECTORY.find(b => b.name === acc.bank);
        const isCBE = dirEntry && dirEntry.regulator.includes('Central Bank');
        const hasValidLast4 = acc.last4 && /^\d{4}$/.test(String(acc.last4));

        const rawDisplayName = String(acc.label || acc.nickname || acc.bank || acc.provider || (isAr ? 'حساب دفع' : 'Payment Account')).trim();
        const displayName = hasValidLast4
          ? (rawDisplayName.replace(new RegExp(`\\s*\\(?[•*]{2,4}\\s*${acc.last4}\\)?\\s*$`), '').trim() || rawDisplayName)
          : rawDisplayName;

        const typeBadge = getTypeBadge(acc);
        const methodLabel = getMethodLabel(acc, displayName);
        const limitVal = Number(acc.creditLimit ?? acc.limit);
        const limitHtml = (Number.isFinite(limitVal) && limitVal > 0)
          ? `<span class="registered-account-row__limit" dir="ltr">/ ${formatAmountNumber(limitVal)}</span>`
          : '';

        const last4Html = hasValidLast4
          ? `<span data-privacy-field="pii" dir="ltr" class="registered-account-row__last4">•••• ${escHtml(acc.last4)}</span>`
          : '';

        const isInstaPayAcc = (typeof window.isInstaPayLinkedAccount === 'function')
          ? window.isInstaPayLinkedAccount(acc)
          : Boolean(acc.instapayLinked);

        const metaParts = [];
        if (dirEntry) metaParts.push(`<span>${isCBE ? 'CBE' : 'FRA'}</span>`);
        if (acc.type === 'card' || hasValidLast4 || acc.pciCompliant) metaParts.push(`<span title="PCI-DSS v4.0 Compliant Masked Metadata">🔒 PCI</span>`);
        if (isInstaPayAcc) metaParts.push(`<span title="InstaPay-Linked Account">⚡ InstaPay</span>`);
        if (pendingCommitments > 0) {
          const pendingText = isAr
            ? `معلق: <span dir="ltr">${formatAmountNumber(pendingCommitments)}</span> ج.م`
            : `Pending: EGP ${formatAmountNumber(pendingCommitments)}`;
          metaParts.push(`<span data-privacy-field="money" class="registered-account-row__meta-pending">${pendingText}</span>`);
        }

        const accIcon = window.accountIcon(acc.type);
        const iconHtml = (accIcon && !rawDisplayName.startsWith(accIcon))
          ? `<span class="registered-account-row__icon" aria-hidden="true">${accIcon}</span>`
          : '';

        const rawRevSup = acc.supportsRevolvingLimit ?? acc.supports_revolving_limit ?? acc.hasRevolvingLimit;
        const fallbackRevSupports = (typeof window.coerceAccountRevolvingBool === 'function')
          ? window.coerceAccountRevolvingBool(rawRevSup)
          : (rawRevSup === true || rawRevSup === 1 || String(rawRevSup ?? '').trim().toLowerCase() === 'true' || String(rawRevSup ?? '').trim() === '1');
        const rawFallbackLim = acc.creditLimit ?? acc.credit_limit ?? acc.limit;
        const parsedFallbackLim = (typeof window.parseAccountRevolvingNumber === 'function')
          ? window.parseAccountRevolvingNumber(rawFallbackLim)
          : Number(String(rawFallbackLim ?? '').replace(/,/g, '').trim());
        const fallbackCreditLimit = (fallbackRevSupports && Number.isFinite(parsedFallbackLim) && parsedFallbackLim > 0)
          ? Math.round(parsedFallbackLim * 100) / 100
          : 0;
        const fallbackStmtDay = parseInt(String(acc.statementDay ?? acc.statement_day ?? '').trim(), 10);

        const revLimit = (typeof window.computeAccountRevolvingLimit === 'function')
          ? window.computeAccountRevolvingLimit(acc)
          : {
              supportsRevolvingLimit: fallbackRevSupports,
              creditLimit: fallbackCreditLimit,
              usedLimit: 0,
              availableLimit: fallbackCreditLimit,
              statementDay: (Number.isFinite(fallbackStmtDay) && fallbackStmtDay >= 1 && fallbackStmtDay <= 31) ? fallbackStmtDay : null,
              urgentCharge: null
            };

        const showRevolvingSummary = Boolean(revLimit && revLimit.supportsRevolvingLimit === true);
        const nestedClass = isNestedCredit ? ' registered-account-row--linked-credit' : '';
        const parentAttr = isNestedCredit ? ` data-parent-account-id="${escHtml(acc.parentAccountId || '')}"` : '';

        if (showRevolvingSummary) {
          const safeTotal = Number.isFinite(Number(revLimit.creditLimit)) ? Number(revLimit.creditLimit) : 0;
          const safeUsed = Number.isFinite(Number(revLimit.usedLimit)) ? Number(revLimit.usedLimit) : 0;
          const safeAvail = Number.isFinite(Number(revLimit.availableLimit)) ? Number(revLimit.availableLimit) : Math.max(0, safeTotal - safeUsed);
          const totalLimitStr = formatBalanceHtml(safeTotal);
          const availStr = formatBalanceHtml(safeAvail);
          const usedStr = formatBalanceHtml(safeUsed);
          let urgencyBadgeHtml = '';
          if (revLimit.urgentCharge) {
            const uc = revLimit.urgentCharge;
            if (uc.status === 'overdue') {
              urgencyBadgeHtml = `<span class="registered-account-row__urgency is-overdue" title="${escHtml(isAr ? uc.labelAr : uc.labelEn)}">${isAr ? 'متأخر' : 'Overdue'}</span>`;
            } else if (uc.status === 'due_today') {
              urgencyBadgeHtml = `<span class="registered-account-row__urgency is-due-soon" title="${escHtml(isAr ? uc.labelAr : uc.labelEn)}">${isAr ? 'مستحق اليوم' : 'Due today'}</span>`;
            } else if (uc.status === 'due_soon') {
              const txt = isAr
                ? `مستحق خلال ${uc.daysRemaining} ${uc.daysRemaining === 1 ? 'يوم' : (uc.daysRemaining === 2 ? 'يومين' : 'أيام')}`
                : `Due in ${uc.daysRemaining}d`;
              urgencyBadgeHtml = `<span class="registered-account-row__urgency is-due-soon" title="${escHtml(isAr ? uc.labelAr : uc.labelEn)}">${txt}</span>`;
            }
          }

          const revMetaParts = [
            `<span class="registered-account-row__badge">${escHtml(typeBadge)}</span>`
          ];
          if (hasValidLast4) {
            revMetaParts.push(last4Html);
          }
          if (revLimit.statementDay) {
            revMetaParts.push(`<span dir="ltr">${isAr ? `إقفال يوم ${revLimit.statementDay}` : `Closes ${revLimit.statementDay}`}</span>`);
          }
          revMetaParts.push(...metaParts);

          return `
            <div class="registered-account-row registered-account-row--revolving${nestedClass}" data-account-id="${escHtml(acc.id)}"${parentAttr}>
              <div class="registered-account-row__line registered-account-row__line--head">
                <div class="registered-account-row__start">
                  ${isNestedCredit ? '<span class="registered-account-row__branch-glyph" aria-hidden="true">↳</span>' : ''}
                  ${iconHtml}
                  <span class="registered-account-row__name" title="${escHtml(rawDisplayName)}">${escHtml(displayName)}</span>
                </div>
                <span data-privacy-field="money" class="registered-account-row__limit-total">${isAr ? 'الحد' : 'Limit'}: ${totalLimitStr}</span>
              </div>
              <div class="registered-account-row__line registered-account-row__limit-summary">
                <span data-privacy-field="money" class="registered-account-row__limit-pair">
                  <span class="registered-account-row__avail">${isAr ? 'المتاح' : 'Available'}: ${availStr}</span>
                  <span aria-hidden="true">•</span>
                  <span class="registered-account-row__used">${isAr ? 'المستخدم' : 'Used'}: ${usedStr}</span>
                </span>
                ${urgencyBadgeHtml}
              </div>
              <div class="registered-account-row__meta-bar">
                <div class="registered-account-row__meta">${revMetaParts.join('<span aria-hidden="true">•</span>')}</div>
                <div class="registered-account-row__actions">
                  <button type="button" onclick="window.editAccount('${escHtml(acc.id)}', event)" class="registered-account-row__action-btn registered-account-row__action-btn--edit" title="${isAr ? 'تعديل الحساب' : 'Edit Account'}">
                    <span aria-hidden="true">✏️</span><span>${isAr ? 'تعديل' : 'Edit'}</span>
                  </button>
                  <button type="button" onclick="window.deleteAccount('${escHtml(acc.id)}', event)" class="registered-account-row__action-btn registered-account-row__action-btn--delete" title="${isAr ? 'حذف الحساب' : 'Delete Account'}">
                    <span aria-hidden="true">🗑️</span><span>${isAr ? 'حذف' : 'Delete'}</span>
                  </button>
                </div>
              </div>
            </div>
          `;
        }

        return `
          <div class="registered-account-row${nestedClass}" data-account-id="${escHtml(acc.id)}"${parentAttr}>
            <div class="registered-account-row__line">
              <div class="registered-account-row__start">
                ${isNestedCredit ? '<span class="registered-account-row__branch-glyph" aria-hidden="true">↳</span>' : ''}
                ${iconHtml}
                <span class="registered-account-row__name" title="${escHtml(rawDisplayName)}">${escHtml(displayName)}</span>
              </div>
              <div class="registered-account-row__end">
                ${last4Html}
                <span class="registered-account-row__badge">${escHtml(typeBadge)}</span>
              </div>
            </div>
            <div class="registered-account-row__line">
              <span class="registered-account-row__method" title="${escHtml(methodLabel)}">${escHtml(methodLabel)}</span>
              <span data-privacy-field="money" class="registered-account-row__balance${netBalance < -0.004 ? ' is-negative' : ''}">${formatBalanceHtml(netBalance)}${limitHtml}</span>
            </div>
            <div class="registered-account-row__meta-bar">
              <div class="registered-account-row__meta">${metaParts.join('<span aria-hidden="true">•</span>')}</div>
              <div class="registered-account-row__actions">
                <button type="button" onclick="window.editAccount('${escHtml(acc.id)}', event)" class="registered-account-row__action-btn registered-account-row__action-btn--edit" title="${isAr ? 'تعديل الحساب' : 'Edit Account'}">
                  <span aria-hidden="true">✏️</span><span>${isAr ? 'تعديل' : 'Edit'}</span>
                </button>
                <button type="button" onclick="window.deleteAccount('${escHtml(acc.id)}', event)" class="registered-account-row__action-btn registered-account-row__action-btn--delete" title="${isAr ? 'حذف الحساب' : 'Delete Account'}">
                  <span aria-hidden="true">🗑️</span><span>${isAr ? 'حذف' : 'Delete'}</span>
                </button>
              </div>
            </div>
          </div>
        `;
      };

      cardsContainer.innerHTML = topLevelAccounts.map(acc => {
        const children = childrenByParent.get(acc.id) || [];
        if (children.length === 0) {
          return renderStandardOrRevolvingRow(acc);
        }
        const childrenHtml = children.map(child => (
          isLinkedDebit(child)
            ? renderLinkedDebitSubRow(child)
            : renderStandardOrRevolvingRow(child, { isNestedCredit: true })
        )).join('');
        return `
          <div class="registered-account-group" data-group-parent-id="${escHtml(acc.id)}">
            ${renderStandardOrRevolvingRow(acc)}
            <div class="registered-account-children">
              ${childrenHtml}
            </div>
          </div>
        `;
      }).join('');
    }
    window.ForecasterPrivacy?.applyMasking?.(cardsContainer);

    if (transfersContainer) {
      const transfers = Array.isArray(window.accountTransfers) ? window.accountTransfers : [];
      const isArTr = (typeof window.getAppLanguageSafe === 'function' && window.getAppLanguageSafe() === 'ar');
      if (transfers.length === 0) {
        transfersContainer.innerHTML = `
          <div class="text-center py-8 text-xs font-semibold text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
            No inter-account transfers recorded yet. Use the "Transfer" tab in Log New Transaction to move funds between accounts.
          </div>
        `;
      } else {
        transfersContainer.innerHTML = transfers.map(tr => {
          const hoChip = (tr.handoff && tr.handoff.status)
            ? (tr.handoff.status === 'accepted'
              ? `<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">${isArTr ? 'تم القبول' : 'Accepted'}</span>`
              : (tr.handoff.status === 'settled'
                ? `<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300">${isArTr ? 'تمت التسوية' : 'Settled'}</span>`
                : `<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">${isArTr ? 'تسليم معلق' : 'Pending Handoff'}</span>`))
            : '';
          const methodKind = (typeof window.classifyTransferMethod === 'function') ? window.classifyTransferMethod(tr.method) : '';
          let condChip = '';
          if (methodKind === 'atm_withdrawal' && (tr.atmBankOwner || tr.atmBank)) {
            const isDiffAtm = tr.atmBankOwner === 'different' || tr.atmBank === '__different_bank__' || (tr.atmBank && tr.atmBank !== '__same_bank__' && tr.atmBankOwner !== 'same');
            const atmTxt = isDiffAtm
              ? ((tr.atmBank && !/^__(same|different)_bank__$/i.test(tr.atmBank)) ? tr.atmBank : (isArTr ? 'بنك آخر' : 'Other ATM'))
              : (isArTr ? 'نفس البنك' : 'Same Bank');
            condChip = `<span class="px-1.5 py-0.5 rounded text-[9px] font-bold ${isDiffAtm ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'}">${escHtml(atmTxt)}</span>`;
          } else if (methodKind === 'mobile_wallet' && tr.walletScope) {
            const scopeLbl = tr.walletScope === 'another_workspace'
              ? (isArTr ? 'مساحة عمل أخرى' : 'Another Workspace')
              : (tr.walletScope === 'external'
                ? (isArTr ? 'محفظة خارجية' : 'External')
                : (isArTr ? 'نفس مساحة العمل' : 'Same Workspace'));
            const extraRef = tr.targetWorkspaceId || tr.externalWalletRef || '';
            condChip = `<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-50 text-purple-700 dark:bg-purple-950/50 dark:text-purple-300">${escHtml(extraRef ? `${scopeLbl}: ${extraRef}` : scopeLbl)}</span>`;
          }
          const dirChip = tr.direction === 'incoming'
            ? `<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">${isArTr ? '↓ وارد' : '↓ Incoming'}</span>`
            : '';
          if (tr.incomingScope === 'same_workspace' && !condChip) {
            condChip = `<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300">${isArTr ? 'نفس مساحة العمل' : 'Same Workspace'}</span>`;
          }
          return `
          <div class="flex items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 text-xs min-w-0">
            <div class="flex items-center gap-3 min-w-0">
              <span class="text-lg shrink-0">🔁</span>
              <div class="min-w-0">
                <div class="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                  <span class="truncate">${escHtml(tr.fromLabel || tr.fromId)}</span>
                  <span class="text-slate-400">➜</span>
                  <span class="text-blue-600 dark:text-blue-400 font-extrabold truncate">${escHtml(tr.toLabel || tr.toId)}</span>
                  ${dirChip}
                  ${hoChip}
                  ${condChip}
                </div>
                <div class="text-[10px] text-slate-400 font-semibold mt-0.5 flex items-center gap-2 flex-wrap">
                  <span>📅 ${escHtml(tr.date || 'N/A')}</span>
                  <span>• Method: ${escHtml(tr.method || 'Transfer')}</span>
                  ${tr.fee > 0 ? `<span data-privacy-field="money" dir="ltr" class="text-amber-600 font-bold">(Fee: EGP ${parseFloat(tr.fee).toFixed(2)})</span>` : ''}
                  ${tr.notes ? `<span class="truncate max-w-[220px]">• "${escHtml(tr.notes)}"</span>` : ''}
                </div>
              </div>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <span data-privacy-field="money" class="text-sm font-black text-indigo-600 dark:text-indigo-400">EGP ${parseFloat(tr.amount || 0).toFixed(2)}</span>
              <button type="button" onclick="window.editAccountTransfer('${escHtml(tr.id)}')" class="text-slate-400 hover:text-blue-600 p-1 cursor-pointer" title="${isArTr ? 'تعديل التحويل' : 'Edit Transfer'}">✏️</button>
              <button type="button" onclick="window.deleteAccountTransfer('${escHtml(tr.id)}')" class="text-slate-400 hover:text-rose-600 p-1 cursor-pointer" title="${isArTr ? 'حذف التحويل' : 'Delete Transfer'}">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>
              </button>
            </div>
          </div>
        `;
        }).join('');
      }
      window.ForecasterPrivacy?.applyMasking?.(transfersContainer);
    }
  };

  window.populateAccountSelects = function() {
    const selects = document.querySelectorAll('.payment-account-select');
    const accounts = Array.isArray(window.accounts) ? window.accounts : [];
    const selectableAccounts = accounts.filter(a => a && a.type !== 'clearing');
    const isLinkedDebit = (a) => (typeof window.isLinkedDebitCardAccount === 'function')
      ? window.isLinkedDebitCardAccount(a)
      : false;
    const transferSelectableAccounts = selectableAccounts.filter(a => !isLinkedDebit(a));
    const isAr = (typeof window.getAppLanguageSafe === 'function' && window.getAppLanguageSafe() === 'ar');
    const buildOpt = (a) => {
      if (typeof window.formatAccountOptionLabel === 'function') {
        return `<option value="${escHtml(a.id)}">${escHtml(window.formatAccountOptionLabel(a, isAr))}</option>`;
      }
      const l4 = (a.last4 && /^\d{4}$/.test(String(a.last4))) ? ` (•••• ${a.last4})` : '';
      return `<option value="${escHtml(a.id)}">${window.accountIcon(a.type)} ${escHtml(a.label)}${l4}</option>`;
    };
    const baseOptionsHTML = selectableAccounts.map(buildOpt).join('') || `<option value="">No Accounts Registered</option>`;
    const transferBaseOptionsHTML = transferSelectableAccounts.map(buildOpt).join('') || `<option value="">No Accounts Registered</option>`;

    const extGroupLabel = isAr ? 'خارجي / مساحة عمل أخرى' : 'External / Other Workspace';
    const extOptionLabel = isAr ? '🤝 خارجي / مساحة عمل أخرى / عضو' : '🤝 External / Other Workspace / Member';
    const transferToOptionsHTML = `${transferBaseOptionsHTML}<optgroup label="${escHtml(extGroupLabel)}"><option value="external_handoff">${extOptionLabel}</option></optgroup>`;

    selects.forEach(sel => {
      if (sel.id === 'rental-pay-account') return;
      if (document.activeElement === sel) return;

      const isTransferFrom = (sel.id === 'form-transfer-from' || sel.id === 'modal-transfer-from');
      const isTransferTo = (sel.id === 'form-transfer-to' || sel.id === 'modal-transfer-to');
      const targetHtml = isTransferTo ? transferToOptionsHTML : (isTransferFrom ? transferBaseOptionsHTML : baseOptionsHTML);
      const validPool = (isTransferTo || isTransferFrom) ? transferSelectableAccounts : selectableAccounts;
      const currentVal = sel.value;
      if (sel.innerHTML !== targetHtml) {
        sel.innerHTML = targetHtml;
        if (isTransferTo && currentVal === 'external_handoff') {
          sel.value = 'external_handoff';
        } else if (currentVal && validPool.some(a => a.id === currentVal)) {
          sel.value = currentVal;
        } else if (isTransferTo && validPool.length > 1) {
          sel.value = validPool[1].id;
        } else if (validPool.length > 0) {
          sel.value = validPool[0].id;
        }
      } else if (!sel.value && validPool.length > 0) {
        sel.value = validPool[0].id;
      }
    });
    if (typeof window.onTransferToChange === 'function') {
      window.onTransferToChange('form');
      window.onTransferToChange('modal');
    }
    if (typeof window.populateParentBankAccountOptions === 'function') window.populateParentBankAccountOptions(editingAccountId);
    if (typeof window.populateRentalPayAccountSelect === 'function') window.populateRentalPayAccountSelect();
    if (typeof window.toggleExpenseInstaPayFeeVisibility === 'function') window.toggleExpenseInstaPayFeeVisibility();
    if (typeof window.toggleTransferInstaPayFeeVisibility === 'function') window.toggleTransferInstaPayFeeVisibility();
    if (typeof window.toggleQuickAddInstaPayFeeVisibility === 'function') window.toggleQuickAddInstaPayFeeVisibility();
    if (typeof window.toggleQuickAddTransferInstaPayFeeVisibility === 'function') window.toggleQuickAddTransferInstaPayFeeVisibility();
    if (typeof window.togglePayInstallmentInstaPayFeeVisibility === 'function') window.togglePayInstallmentInstaPayFeeVisibility();
  };

  window.populateAccountFilterSelect = function() {
    const filterSelectors = ['filter-account', 'filter-txn-account'];
    const accounts = Array.isArray(window.accounts) ? window.accounts : [];
    const isAr = (typeof window.getAppLanguageSafe === 'function' && window.getAppLanguageSafe() === 'ar');
    const newHtml = `<option value="">${isAr ? 'كل الحسابات' : 'All Accounts'}</option>` +
      accounts.map(a => {
        const clTag = a.type === 'clearing' ? ' [Clearing]' : '';
        const text = (typeof window.formatAccountOptionLabel === 'function')
          ? window.formatAccountOptionLabel(a, isAr)
          : `${window.accountIcon(a.type)} ${a.label}${(a.last4 && /^\d{4}$/.test(String(a.last4))) ? ` (•••• ${a.last4})` : ''}`;
        return `<option value="${escHtml(a.id)}">${escHtml(text)}${clTag}</option>`;
      }).join('');

    filterSelectors.forEach(id => {
      const filterSel = document.getElementById(id);
      if (!filterSel || document.activeElement === filterSel) return;
      const currentVal = filterSel.value;
      if (filterSel.innerHTML !== newHtml) {
        filterSel.innerHTML = newHtml;
        if (currentVal && accounts.some(a => a.id === currentVal)) {
          filterSel.value = currentVal;
        }
      }
    });
  };

  window.addEventListener('DOMContentLoaded', () => {
    window.populateAccountBankAndProviderOptions();
    window.toggleAccountTypeFields();
  });

  /* -------------------------------------------------------------------------
   * 7. MASTER RENDER HOOK - EXTENDS RENDER ALL VIEWS
   * ------------------------------------------------------------------------- */
  let _isRenderingAllViews = false;
  const originalRenderAllViews = window.renderAllViews;
  window.renderAllViews = function() {
    if (_isRenderingAllViews) return;
    _isRenderingAllViews = true;
    try {
      if (typeof originalRenderAllViews === 'function') {
        try { originalRenderAllViews(); } catch(err) { console.error('[Forecaster Core] render error:', err?.name || 'RENDER_ERROR'); }
      }

      try {
        if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
        if (typeof window.populateAccountFilterSelect === 'function') window.populateAccountFilterSelect();
        if (typeof window.renderAccountsView === 'function') window.renderAccountsView();
        if (typeof window.renderDashboardAccountsAnalysis === 'function') window.renderDashboardAccountsAnalysis();
        if (typeof window.renderSpend7DaysWidget === 'function') window.renderSpend7DaysWidget();
        if (typeof window.renderRentalManagement === 'function') window.renderRentalManagement();
        if (typeof window.renderVehicleManagement === 'function') window.renderVehicleManagement();
        if (window.ForecasterPrivacy && typeof window.ForecasterPrivacy.applyMasking === 'function') {
          window.ForecasterPrivacy.applyMasking();
        }
      } catch(err) {
        console.error('[Forecaster Modules] render error:', err?.name || 'RENDER_ERROR');
      }

      // Merge pending due reminders, financial alerts, immediate reorders & predictive alerts into notification center
      if (typeof window.refreshNotificationCenter === 'function') {
        window.refreshNotificationCenter();
      }
    } finally {
      _isRenderingAllViews = false;
    }
  };

  window.refreshNotificationCenter = function() {
    try {
      let combinedAlerts = [];
      if (typeof window.getPendingDueNotificationCardsHtml === 'function') {
        const pendingAlerts = window.getPendingDueNotificationCardsHtml();
        if (Array.isArray(pendingAlerts) && pendingAlerts.length > 0) {
          combinedAlerts = combinedAlerts.concat(pendingAlerts);
        }
      }
      if (typeof window.getFinancialAllocationAlertsHtml === 'function') {
        const financialAlerts = window.getFinancialAllocationAlertsHtml();
        if (Array.isArray(financialAlerts) && financialAlerts.length > 0) {
          combinedAlerts = combinedAlerts.concat(financialAlerts);
        }
      } else {
        const alertsSource = document.getElementById('alerts-container');
        if (alertsSource && alertsSource.children) {
          const financialAlerts = Array.from(alertsSource.children)
            .filter(child => child && (child.querySelector('h5')?.innerText || '').trim() !== 'All calculations on track')
            .map(child => child.outerHTML);
          combinedAlerts = combinedAlerts.concat(financialAlerts);
        }
      }

      if (typeof window.getImmediateReordersAndPredictiveAlerts === 'function') {
        const reorderAlerts = window.getImmediateReordersAndPredictiveAlerts();
        combinedAlerts = combinedAlerts.concat(reorderAlerts);
      }

      renderNotificationCenter(combinedAlerts);
    } catch(err) {
      console.warn('[Forecaster Modules] alerts extraction error:', err?.name || 'ALERTS_WARN');
    }
  };

  window.addEventListener('DOMContentLoaded', () => {
    loadNotificationReadState();
    window.syncChartDefaultsToTheme();
  });
})();
