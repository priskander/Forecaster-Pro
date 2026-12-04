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
      drawer.classList.remove('hidden');
      if (drawer.style) drawer.style.display = 'flex';
      document.body.classList.add('overflow-hidden');
      try {
        if (typeof lucide !== 'undefined' && lucide.createIcons) lucide.createIcons();
      } catch (e) {}
    } else {
      drawer.classList.add('hidden');
      if (drawer.style) drawer.style.display = 'none';
      document.body.classList.remove('overflow-hidden');
    }
  };

  /* -------------------------------------------------------------------------
   * 2. SETTINGS DROPDOWN & SANDBOX CONTROLLER
   * ------------------------------------------------------------------------- */
  window.toggleSettingsMenu = function(e) {
    if (window.ForecasterSettings && typeof window.ForecasterSettings.toggleDropdown === 'function') {
      window.ForecasterSettings.toggleDropdown(e);
      return;
    }
    if (e) e.stopPropagation();
    const menu = document.getElementById('settings-dropdown-menu');
    if (menu) {
      menu.classList.toggle('hidden');
      if (menu.style) menu.style.display = menu.classList.contains('hidden') ? 'none' : '';
    }
  };

  window.confirmRefreshSandbox = function() {
    if (window.ForecasterSettings && typeof window.ForecasterSettings.closeDropdown === 'function') {
      window.ForecasterSettings.closeDropdown();
    } else {
      const menu = document.getElementById('settings-dropdown-menu');
      if (menu) {
        menu.classList.add('hidden');
        if (menu.style) menu.style.display = 'none';
      }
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
    if (window.ForecasterSettings && typeof window.ForecasterSettings.closeDropdown === 'function') {
      window.ForecasterSettings.closeDropdown();
    } else {
      const menu = document.getElementById('settings-dropdown-menu');
      if (menu) {
        menu.classList.add('hidden');
        if (menu.style) menu.style.display = 'none';
      }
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
      'pro_rental_contracts_v1', 'pro_rental_properties_v1'
    ];
    keysToWipe.forEach(key => {
      try { localStorage.removeItem(key); } catch (err) {}
    });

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
    if (window.ForecasterSettings && typeof window.ForecasterSettings.closeDropdown === 'function') {
      window.ForecasterSettings.closeDropdown();
    } else {
      const menu = document.getElementById('settings-dropdown-menu');
      if (menu) {
        menu.classList.add('hidden');
        if (menu.style) menu.style.display = 'none';
      }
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
                <p class="text-[10px] text-slate-404 font-semibold uppercase mt-0.5">${sp.quantity} ${sp.unit || 'pcs'} • SKU: ${sp.sku || 'N/A'}</p>
              </div>
              <button onclick="unhideStockBatch('${sp.id}')" class="text-[10px] text-blue-600 font-bold hover:underline">Unhide</button>
            </div>
          `;
        });
      }

      if (hiddenStock.length) {
        html += `<p class="text-[10px] font-black uppercase text-slate-404 pt-2">📦 Hidden Inventory Batches</p>`;
        hiddenStock.forEach(s => {
          html += `
            <div class="flex items-center justify-between bg-slate-50 dark:bg-slate-800 p-3 rounded-xl">
              <div>
                <p class="text-xs font-bold text-slate-900 dark:text-white">${s.name}</p>
                <p class="text-[10px] text-slate-404 font-semibold uppercase mt-0.5">${s.quantity} ${s.unit} • Exp: ${s.expDate || 'N/A'}</p>
              </div>
              <button onclick="unhideStockBatch('${s.id}')" class="text-[10px] text-blue-600 font-bold hover:underline">Unhide</button>
            </div>
          `;
        });
      }

      if (hiddenPharmacy.length) {
        html += `<p class="text-[10px] font-black uppercase text-slate-404 pt-2">💊 Hidden Medication Batches</p>`;
        hiddenPharmacy.forEach(p => {
          html += `
            <div class="flex items-center justify-between bg-slate-50 dark:bg-slate-800 p-3 rounded-xl">
              <div>
                <p class="text-xs font-bold text-slate-900 dark:text-white">${p.name}</p>
                <p class="text-[10px] text-slate-404 font-semibold uppercase mt-0.5">${p.quantity} ${p.unit} • Exp: ${p.expDate || 'N/A'}</p>
              </div>
              <button onclick="unhidePharmacyBatch('${p.id}')" class="text-[10px] text-blue-600 font-bold hover:underline">Unhide</button>
            </div>
          `;
        });
      }

      if (!hiddenSpareParts.length && !hiddenStock.length && !hiddenPharmacy.length) {
        html = `<div class="text-center py-8 text-slate-404 font-semibold text-xs">No hidden items — everything you've registered is currently visible.</div>`;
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
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
  }

  window.hideStockBatch = function(id) {
    const item = (window.stockData || []).find(s => s.id === id);
    if (!item) return;
    item.isHidden = true;
    localStorage.setItem('pro_stock', JSON.stringify(window.stockData));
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
    localStorage.setItem('pro_stock', JSON.stringify(window.stockData));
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
    localStorage.setItem('pro_pharmacy', JSON.stringify(window.pharmacyData));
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
    localStorage.setItem('pro_pharmacy', JSON.stringify(window.pharmacyData));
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
    const signature = decodeURIComponent(element.dataset.signature || '');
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
      const signature = decodeURIComponent(element.dataset.signature || '');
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

    document.querySelectorAll('.mobile-unread-notif-count').forEach(el => {
      el.textContent = unread > 99 ? '99+' : String(unread);
    });
  };

  function renderNotificationCenter(alertHTML) {
    const list = document.getElementById('notification-list');
    const badge = document.getElementById('notification-unread-badge');
    if (!list || !badge) return;

    if (!alertHTML || !alertHTML.length) {
      list.innerHTML = '<div class="text-center py-8 text-xs font-semibold text-slate-400">No active notifications.</div>';
      badge.classList.add('hidden');
      badge.textContent = '0';
      document.querySelectorAll('.mobile-unread-notif-count').forEach(el => el.textContent = '0');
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
      document.querySelectorAll('.mobile-unread-notif-count').forEach(el => el.textContent = '0');
      return;
    }

    let unreadCount = 0;
    list.innerHTML = activeAlerts.map(html => {
      const temp = document.createElement('div');
      temp.innerHTML = html;
      const title = temp.querySelector('h5')?.innerText?.trim() || temp.querySelector('.font-extrabold')?.innerText?.trim() || 'System Alert';
      const desc = temp.querySelector('p')?.innerText?.trim() || temp.querySelector('.font-medium')?.innerText?.trim() || temp.innerText?.slice(0, 90) || '';
      const signature = `${title}::${desc}`;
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

      return `
        <div class="notification-item ${isRead ? 'notification-read opacity-65 bg-slate-50/80 dark:bg-slate-700/40' : 'bg-slate-50 dark:bg-slate-700/70 border-l-4 border-blue-500'} p-3 rounded-xl transition hover:shadow-sm cursor-pointer" data-signature="${encodeURIComponent(signature)}" onclick="reviewNotification(event, this)">
          <div class="flex items-center justify-between pb-1 mb-1 border-b border-slate-200/50 dark:border-slate-600/50">
            ${readMeta}
            <span class="text-[9px] text-slate-400 font-semibold">${isRead ? 'Marked Read' : 'Tap to mark read'}</span>
          </div>
          ${html}
        </div>
      `;
    }).join('');

    badge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
    badge.classList.toggle('hidden', unreadCount === 0);

    document.querySelectorAll('.mobile-unread-notif-count').forEach(el => {
      el.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
    });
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
    const dayKey = d => d.toISOString().split('T')[0];
    const dayLabel = d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

    const dailyExpense = days.map(d => {
      const key = dayKey(d);
      return (window.transactions || [])
        .filter(t => t.type === 'expense' && t.date === key)
        .reduce((s, t) => s + parseFloat(t.amount || 0), 0);
    });

    const totalExpense7d = dailyExpense.reduce((s, v) => s + v, 0);
    const totalIncome7d = days.reduce((sum, d) => {
      const key = dayKey(d);
      return sum + (window.transactions || [])
        .filter(t => t.type === 'income' && t.date === key)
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
    return '🗂️';
  };

  window.renderDashboardAccountsAnalysis = function() {
    const tbody = document.getElementById('dashboard-accounts-table-body');
    const canvas = document.getElementById('dashboardAccountsChart');
    if (!tbody) return;

    const data = (window.accounts || []).map(acc => {
      const income = (window.transactions || []).filter(t => t.type === 'income' && t.accountId === acc.id).reduce((s, t) => s + parseFloat(t.amount || 0), 0);
      const expense = (window.transactions || []).filter(t => t.type === 'expense' && t.accountId === acc.id).reduce((s, t) => s + parseFloat(t.amount || 0), 0);
      const transfersIn = (window.accountTransfers || []).filter(tr => tr.toId === acc.id).reduce((s, tr) => s + parseFloat(tr.amount || 0), 0);
      const transfersOut = (window.accountTransfers || []).filter(tr => tr.fromId === acc.id).reduce((s, tr) => s + parseFloat(tr.amount || 0), 0);
      const netBalance = income - expense + transfersIn - transfersOut;
      return { acc, income, expense, transfersIn, transfersOut, netBalance };
    });

    tbody.innerHTML = data.map(d => `
      <tr class="hover:bg-slate-50 dark:hover:bg-slate-800 transition">
        <td class="py-2 px-2 font-semibold text-slate-900 dark:text-white">${window.accountIcon(d.acc.type)} ${d.acc.label}</td>
        <td data-privacy-field="money" class="py-2 px-2 text-right text-emerald-700 dark:text-emerald-400 font-bold">EGP ${d.income.toFixed(2)}</td>
        <td data-privacy-field="money" class="py-2 px-2 text-right text-rose-600 dark:text-rose-400 font-bold">EGP ${d.expense.toFixed(2)}</td>
        <td data-privacy-field="money" class="py-2 px-2 text-right text-indigo-700 dark:text-indigo-400 font-bold">+${d.transfersIn.toFixed(0)} / -${d.transfersOut.toFixed(0)}</td>
        <td data-privacy-field="money" class="py-2 px-2 text-right font-extrabold ${d.netBalance < 0 ? 'text-rose-600' : 'text-slate-900 dark:text-white'}">EGP ${d.netBalance.toFixed(2)}</td>
      </tr>
    `).join('') || `<tr><td colspan="5" class="py-6 text-center text-slate-404 font-semibold">No accounts registered yet.</td></tr>`;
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
              <h4 class="text-xs font-black text-slate-900 dark:text-white leading-tight">${b.name}</h4>
              <span class="px-1.5 py-0.5 rounded text-[9px] font-black shrink-0 ${isCBE ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 dark:border-blue-900' : 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 border border-purple-200 dark:border-purple-900'}">
                ${isCBE ? 'CBE' : 'FRA'}
              </span>
            </div>
            <span class="inline-block px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300 mb-1.5">
              ${b.category}
            </span>
            <div class="text-[10px] space-y-0.5 text-slate-500 dark:text-slate-400">
              <p><strong class="text-slate-700 dark:text-slate-300">Ownership:</strong> ${b.ownership}</p>
              <p><strong class="text-slate-700 dark:text-slate-300">Focus:</strong> ${b.focus}</p>
            </div>
          </div>

          <div class="pt-2 border-t border-slate-200/60 dark:border-slate-800 flex items-center justify-between">
            <span class="text-[9px] text-slate-400 font-semibold truncate max-w-[140px]">${b.regulator}</span>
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
    const bankLabel = document.getElementById('account-bank-label');
    const typeHint = document.getElementById('account-type-hint');
    const nicknameInput = document.getElementById('account-nickname');
    if (!typeSelect) return;

    const val = typeSelect.value || 'general';
    const isBankInstitution = val === 'bank_account';
    if (cardFields) cardFields.classList.toggle('hidden', !isBankInstitution);
    if (!isBankInstitution) {
      const otherInput = document.getElementById('account-card-bank-other');
      if (otherInput) otherInput.classList.add('hidden');
    } else {
      window.toggleCardBankOtherField();
    }

    if (bankLabel) {
      bankLabel.textContent = 'Bank / Institution Name';
    }
    if (typeHint) {
      if (val === 'cash') {
        typeHint.textContent = 'Physical cash reserve.';
      } else if (val === 'bank_account') {
        typeHint.textContent = 'Select a bank or financial institution from the Egyptian Banking & Financial Sector Directory.';
      } else {
        typeHint.textContent = 'Unassigned or general balance.';
      }
    }
    if (nicknameInput) {
      if (val === 'cash') {
        nicknameInput.placeholder = 'e.g., Petty Cash Wallet';
      } else if (val === 'general') {
        nicknameInput.placeholder = 'e.g., General Reserve';
      } else {
        nicknameInput.placeholder = 'e.g., Primary Checking';
      }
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
        html += `<optgroup label="${groupName}">`;
        banks.forEach(b => {
          html += `<option value="${b.name}">${b.name}</option>`;
        });
        html += `</optgroup>`;
      }
      html += `<option value="Other">Other Bank / Institution</option>`;
      bankSelect.innerHTML = html;
    }

    const transferMethodSelect = document.getElementById('form-transfer-method');
    if (transferMethodSelect && transferMethodSelect.options.length === 0) {
      transferMethodSelect.innerHTML = TRANSFER_METHODS.map(m => `<option value="${m}">${m}</option>`).join('');
      transferMethodSelect.addEventListener('change', () => {
        const feeWrap = document.getElementById('form-transfer-instapay-fee-wrap');
        if (feeWrap) feeWrap.classList.toggle('hidden', !transferMethodSelect.value.includes('Instapay'));
      });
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
    const typeSelect = document.getElementById('account-type');
    const type = typeSelect?.value || 'general';
    const nickname = (document.getElementById('account-nickname')?.value || '').trim();

    let bank = '';
    let accountSubtype = '';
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
    } else if (type === 'cash') {
      autoLabel = 'Cash Wallet';
    } else {
      autoLabel = 'General / Unallocated';
    }

    const label = nickname || autoLabel;

    if (!Array.isArray(window.accounts)) window.accounts = [];

    if (editingAccountId) {
      const idx = window.accounts.findIndex(a => a.id === editingAccountId);
      if (idx !== -1) {
        window.accounts[idx] = {
          ...window.accounts[idx],
          type,
          label,
          nickname,
          bank,
          accountSubtype,
          updatedAt: new Date().toISOString()
        };
        if (typeof window.triggerToast === 'function') window.triggerToast('Payment account updated.', 'success');
      }
      editingAccountId = null;
      const submitBtn = document.querySelector('#account-form button[type="submit"]');
      if (submitBtn) submitBtn.textContent = 'Add Account';
      const cancelBtn = document.getElementById('account-edit-cancel-btn');
      if (cancelBtn) cancelBtn.classList.add('hidden');
    } else {
      const newAcc = {
        id: 'acc_' + Date.now(),
        type,
        label,
        nickname,
        bank,
        accountSubtype,
        initialBalance: 0,
        createdAt: new Date().toISOString()
      };
      window.accounts.push(newAcc);
      if (typeof window.triggerToast === 'function') window.triggerToast(`Payment account "${label}" created.`, 'success');
    }

    window.saveAccountsDatabase();
    document.getElementById('account-form')?.reset();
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

    const acc = (window.accounts || []).find(a => a.id === id);
    if (!acc) return;

    editingAccountId = id;
    if (typeof window.populateAccountBankAndProviderOptions === 'function') {
      window.populateAccountBankAndProviderOptions();
    }

    const normalizedType =
      acc.type === 'cash'
        ? 'cash'
        : (acc.type === 'bank_account' || acc.type === 'bank' || acc.type === 'card' || acc.type === 'nbfi' || acc.type === 'wallet'
          ? 'bank_account'
          : 'general');

    // Populate form fields
    const typeSelect = document.getElementById('account-type');
    if (typeSelect) {
      typeSelect.value = normalizedType;
      window.toggleAccountTypeFields();
    }

    if (normalizedType === 'bank_account') {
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
      const subtypeSelect = document.getElementById('account-bank-subtype');
      if (subtypeSelect) {
        const validSubtypes = ['Current', 'Savings', 'Joint', 'E-Saver'];
        subtypeSelect.value = validSubtypes.includes(acc.accountSubtype) ? acc.accountSubtype : 'Current';
      }
    }

    const nick = document.getElementById('account-nickname');
    if (nick) nick.value = acc.nickname || '';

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

    const txnCount = (window.transactions || []).filter(t => t.accountId === id).length;
    const transferCount = (window.accountTransfers || []).filter(tr => tr.fromId === id || tr.toId === id).length;

    let confirmMsg = `Delete payment account "${acc.label}"?`;
    if (txnCount > 0 || transferCount > 0) {
      confirmMsg += `\n\nNotice: This account is referenced in ${txnCount} transaction(s) and ${transferCount} transfer(s).`;
    }

    const confirmed = confirm(confirmMsg);
    if (!confirmed) return;

    window.accounts = (window.accounts || []).filter(a => a.id !== id);

    if (Array.isArray(window.transactions)) {
      window.transactions.forEach(t => {
        if (t.accountId === id) t.accountId = '';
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
        const errBody = await res.json().catch(() => ({}));
        console.warn('[Delete Account Cloud Notice]', errBody.error || `HTTP ${res.status}`);
      }
    }).catch((err) => {
      console.warn('[Delete Account Offline Notice]', err?.message || err);
    });

    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.syncWorkspaceToSupabase === 'function') {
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
    const tr = (window.accountTransfers || []).find(t => t.id === id);
    if (!tr) return;

    const sure = confirm(`Delete transfer of EGP ${parseFloat(tr.amount || 0).toFixed(2)} from ${tr.fromLabel || tr.fromId} to ${tr.toLabel || tr.toId}?`);
    if (!sure) return;

    window.accountTransfers = (window.accountTransfers || []).filter(t => t.id !== id);
    window.saveAccountsDatabase();
    if (typeof window.triggerToast === 'function') window.triggerToast('Transfer entry deleted.', 'info');

    window.renderAccountsView();
    window.renderDashboardAccountsAnalysis();
    if (typeof window.renderConsolidatedTableRegistry === 'function') window.renderConsolidatedTableRegistry();
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.editAccountTransfer = function(id) {
    const tr = (window.accountTransfers || []).find(t => t.id === id);
    if (!tr) return;

    if (typeof window.switchView === 'function') window.switchView('transactions');
    if (typeof window.setFormType === 'function') window.setFormType('transfer');

    const amountInput = document.getElementById('form-txn-amount');
    const dateInput = document.getElementById('form-txn-date');
    const fromSelect = document.getElementById('form-transfer-from');
    const toSelect = document.getElementById('form-transfer-to');
    const methodSelect = document.getElementById('form-transfer-method');
    const feeInput = document.getElementById('form-transfer-instapay-fee');
    const descInput = document.getElementById('form-txn-desc');

    if (amountInput) amountInput.value = tr.amount || '';
    if (dateInput) dateInput.value = tr.date || '';
    if (fromSelect) fromSelect.value = tr.fromId || '';
    if (toSelect) toSelect.value = tr.toId || '';
    if (methodSelect && tr.method) methodSelect.value = tr.method;
    if (feeInput) feeInput.value = tr.fee || 0;
    if (descInput) descInput.value = tr.notes || '';

    // Remove the previous record so when submitted, the updated entry replaces it
    window.accountTransfers = (window.accountTransfers || []).filter(t => t.id !== id);
    window.saveAccountsDatabase();

    if (typeof window.triggerToast === 'function') {
      window.triggerToast('Transfer loaded into form. Modify fields and click Save Log.', 'info');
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

    if (accounts.length === 0) {
      cardsContainer.innerHTML = `
        <div class="md:col-span-2 border-2 border-dashed border-slate-200 dark:border-slate-700 p-8 rounded-2xl text-center space-y-2">
          <span class="text-3xl">💳</span>
          <h4 class="text-sm font-bold text-slate-800 dark:text-slate-200">No Payment Accounts Registered Yet</h4>
          <p class="text-xs text-slate-404 max-w-sm mx-auto">Register a general balance, cash wallet, or bank / financial institution on the left to track multi-account balances.</p>
        </div>
      `;
    } else {
      cardsContainer.innerHTML = accounts.map(acc => {
        const income = (window.transactions || []).filter(t => t.type === 'income' && t.accountId === acc.id).reduce((s, t) => s + parseFloat(t.amount || 0), 0);
        const expense = (window.transactions || []).filter(t => t.type === 'expense' && t.accountId === acc.id).reduce((s, t) => s + parseFloat(t.amount || 0), 0);
        const transfersIn = (window.accountTransfers || []).filter(tr => tr.toId === acc.id).reduce((s, tr) => s + parseFloat(tr.amount || 0), 0);
        const transfersOut = (window.accountTransfers || []).filter(tr => tr.fromId === acc.id).reduce((s, tr) => s + parseFloat(tr.amount || 0), 0);
        const netBalance = (acc.initialBalance || 0) + income - expense + transfersIn - transfersOut;

        const dirEntry = EGYPT_BANKING_DIRECTORY.find(b => b.name === acc.bank);
        const isCBE = dirEntry && dirEntry.regulator.includes('Central Bank');
        const regulatorBadge = dirEntry ? `<span class="px-1.5 py-0.5 rounded text-[9px] font-black shrink-0 ${isCBE ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 dark:border-blue-900' : 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 border border-purple-200 dark:border-purple-900'}">${isCBE ? 'CBE' : 'FRA'}</span>` : '';

        const subdetail = acc.type === 'card'
          ? `${acc.bank || 'Bank'} • ${acc.network || 'Visa'} ${acc.mode || 'Card'}`
          : ((acc.type === 'bank_account' || acc.type === 'bank')
            ? `${acc.bank || 'Bank'}${acc.accountSubtype ? ' • ' + acc.accountSubtype : ''}${dirEntry ? ' • ' + dirEntry.category : ''}`
            : (acc.type === 'nbfi'
              ? `${acc.bank || 'Institution'} • NBFI / Financing`
              : (acc.type === 'wallet' ? `${acc.provider || 'Wallet'} • ${acc.kind || 'Telecom'}` : (acc.type === 'cash' ? 'Physical Cash Reserve' : 'Unassigned or General Balance'))));

        return `
          <div class="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700/80 p-5 rounded-2xl shadow-sm hover:shadow transition space-y-3 relative overflow-hidden">
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-center gap-2.5">
                <span class="text-2xl">${window.accountIcon(acc.type)}</span>
                <div>
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <h3 class="font-bold text-sm text-slate-900 dark:text-white leading-tight">${acc.label}</h3>
                    ${regulatorBadge}
                  </div>
                  <p class="text-[10px] font-semibold text-slate-404 uppercase tracking-wider">${subdetail}</p>
                </div>
              </div>
              <div class="flex items-center gap-1">
                <button type="button" onclick="window.editAccount('${acc.id}', event)" class="px-2 py-1 text-xs font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 rounded-lg transition flex items-center gap-1 cursor-pointer" title="Edit Account">
                  <span>✏️</span> Edit
                </button>
                <button type="button" onclick="window.deleteAccount('${acc.id}', event)" class="px-2 py-1 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 rounded-lg transition flex items-center gap-1 cursor-pointer" title="Delete Account">
                  <span>🗑️</span> Delete
                </button>
              </div>
            </div>

            <div class="pt-2 border-t border-slate-200/70 dark:border-slate-700/60 flex items-end justify-between">
              <div>
                <span class="text-[10px] font-bold text-slate-404 uppercase">Current Balance</span>
                <p data-privacy-field="money" class="text-lg font-black ${netBalance < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-white'}">EGP ${netBalance.toFixed(2)}</p>
              </div>
              <div class="text-right text-[10px] space-y-0.5">
                <p data-privacy-field="money" class="text-emerald-600 dark:text-emerald-400 font-bold">+EGP ${income.toFixed(0)} in</p>
                <p data-privacy-field="money" class="text-rose-600 dark:text-rose-400 font-bold">-EGP ${expense.toFixed(0)} out</p>
              </div>
            </div>
          </div>
        `;
      }).join('');
    }
    window.ForecasterPrivacy?.applyMasking?.(cardsContainer);

    if (transfersContainer) {
      const transfers = Array.isArray(window.accountTransfers) ? window.accountTransfers : [];
      if (transfers.length === 0) {
        transfersContainer.innerHTML = `
          <div class="text-center py-8 text-xs font-semibold text-slate-404 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
            No inter-account transfers recorded yet. Use the "Transfer" tab in Log New Transaction to move funds between accounts.
          </div>
        `;
      } else {
        transfersContainer.innerHTML = transfers.map(tr => `
          <div class="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 text-xs">
            <div class="flex items-center gap-3">
              <span class="text-lg">🔁</span>
              <div>
                <div class="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <span>${tr.fromLabel || tr.fromId}</span>
                  <span class="text-slate-400">➜</span>
                  <span class="text-blue-600 dark:text-blue-400 font-extrabold">${tr.toLabel || tr.toId}</span>
                </div>
                <div class="text-[10px] text-slate-404 font-semibold mt-0.5 flex items-center gap-2">
                  <span>📅 ${tr.date || 'N/A'}</span>
                  <span>• Method: ${tr.method || 'Transfer'}</span>
                  ${tr.fee > 0 ? `<span class="text-amber-600 font-bold">(Fee: EGP ${parseFloat(tr.fee).toFixed(2)})</span>` : ''}
                  ${tr.notes ? `<span>• "${tr.notes}"</span>` : ''}
                </div>
              </div>
            </div>
            <div class="flex items-center gap-3">
              <span data-privacy-field="money" class="text-sm font-black text-indigo-600 dark:text-indigo-400">EGP ${parseFloat(tr.amount || 0).toFixed(2)}</span>
              <button type="button" onclick="window.deleteAccountTransfer('${tr.id}')" class="text-slate-400 hover:text-rose-600 p-1" title="Delete Transfer">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>
              </button>
            </div>
          </div>
        `).join('');
      }
      window.ForecasterPrivacy?.applyMasking?.(transfersContainer);
    }
  };

  window.populateAccountSelects = function() {
    const selects = document.querySelectorAll('.payment-account-select');
    const accounts = Array.isArray(window.accounts) ? window.accounts : [];
    const baseOptionsHTML = accounts.map(a => `<option value="${a.id}">${window.accountIcon(a.type)} ${a.label}</option>`).join('') || `<option value="">No Accounts Registered</option>`;

    selects.forEach(sel => {
      // Do not interrupt user while dropdown is active/focused
      if (document.activeElement === sel) return;

      const currentVal = sel.value;
      if (sel.innerHTML !== baseOptionsHTML) {
        sel.innerHTML = baseOptionsHTML;
        if (currentVal && accounts.some(a => a.id === currentVal)) {
          sel.value = currentVal;
        } else if (sel.id === 'form-transfer-to' && accounts.length > 1) {
          sel.value = accounts[1].id;
        } else if (accounts.length > 0) {
          sel.value = accounts[0].id;
        }
      } else if (!sel.value && accounts.length > 0) {
        sel.value = accounts[0].id;
      }
    });
  };

  window.populateAccountFilterSelect = function() {
    const filterSelectors = ['filter-account', 'filter-txn-account'];
    const accounts = Array.isArray(window.accounts) ? window.accounts : [];
    const newHtml = `<option value="">All Accounts</option>` +
      accounts.map(a => `<option value="${a.id}">${window.accountIcon(a.type)} ${a.label}</option>`).join('');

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
        try { originalRenderAllViews(); } catch(err) { console.error(err); }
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
        console.error('[Forecaster Modules] render error:', err);
      }

      // Merge financial alerts, immediate reorders & predictive alerts into notification center
      try {
        let combinedAlerts = [];
        const alertsSource = document.getElementById('alerts-container');
        if (alertsSource && alertsSource.children) {
          const financialAlerts = Array.from(alertsSource.children)
            .filter(child => child && (child.querySelector('h5')?.innerText || '').trim() !== 'All calculations on track')
            .map(child => child.outerHTML);
          combinedAlerts = combinedAlerts.concat(financialAlerts);
        }

        if (typeof window.getImmediateReordersAndPredictiveAlerts === 'function') {
          const reorderAlerts = window.getImmediateReordersAndPredictiveAlerts();
          combinedAlerts = combinedAlerts.concat(reorderAlerts);
        }

        renderNotificationCenter(combinedAlerts);
      } catch(err) {
        console.warn('[Forecaster Modules] alerts extraction error:', err);
      }
    } finally {
      _isRenderingAllViews = false;
    }
  };

  window.addEventListener('DOMContentLoaded', () => {
    loadNotificationReadState();
    window.syncChartDefaultsToTheme();
  });
})();
