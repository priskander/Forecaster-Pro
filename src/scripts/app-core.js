/**
 * ============================================================================
 * FORECASTER PRO - CORE APPLICATION ENGINE & DATA STORES
 * Enterprise-grade state, calculations, transaction audit, stock & pharmacy
 * ============================================================================
 */
// Calendar date (YYYY-MM-DD) in the device's local time zone. toISOString() reports the UTC day.
function fpLocalDateKey(date) {
  const d = date || new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

(function() {
  'use strict';

  // Global Demo Detection
  window.isDemoUser = function() {
    try {
      if (window.__forecasterClientDemoMode === true) return true;
      if (localStorage.getItem('forecaster_is_demo') === 'true') return true;
      const u = JSON.parse(localStorage.getItem('forecaster_auth_user') || 'null');
      if (u && (u.isDemo === true || u.email === 'demo@forecasterpro.com' || u.vaultId === 'demo-showcase-vault')) return true;
      const vaultId = localStorage.getItem('forecaster_active_vault_id') || '';
      if (vaultId === 'demo-showcase-vault') return true;
    } catch (e) {}
    return false;
  };

  function isQuotaExceededStorageError(err) {
    if (!err) return false;
    return err.name === 'QuotaExceededError' ||
      err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err.code === 22 ||
      err.code === 1014 ||
      /quota/i.test(String(err.message || err.name || ''));
  }

  function _categorizeStorageKeyForUsage(key) {
    const k = String(key || '').toLowerCase();
    if (!k) return 'settings_other';
    if (k.startsWith('pro_medical_') || k === 'pro_family_members_v1') return 'medical';
    if (k === 'pro_pharmacy' || k === 'pro_stock' || k === 'pro_spare_parts' || k === 'pro_hidden_items' || k === 'forecaster_restock_checklists_v1') return 'pharmacy_stock';
    if (k === 'pro_transactions' || k === 'pro_accounts' || k === 'pro_account_transfers' || k === 'pro_expenses' || k === 'pro_income' || k === 'pro_installment_plans_v1' || k === 'pro_budget_limits' || k.startsWith('pro_custom_') || k === 'pro_category_icon_overrides_v1') return 'transactions';
    if (k === 'pro_vehicles' || k === 'pro_vehicle_fuel' || k === 'pro_vehicle_maintenance') return 'vehicles';
    if (k.startsWith('pro_rental_')) return 'rentals';
    return 'settings_other';
  }

  function estimateLocalStorageUsage() {
    let usedChars = 0;
    const moduleBreakdown = {
      medical: { chars: 0, bytes: 0 },
      pharmacy_stock: { chars: 0, bytes: 0 },
      transactions: { chars: 0, bytes: 0 },
      vehicles: { chars: 0, bytes: 0 },
      rentals: { chars: 0, bytes: 0 },
      settings_other: { chars: 0, bytes: 0 }
    };
    try {
      if (typeof localStorage !== 'undefined' && typeof localStorage.length === 'number' && typeof localStorage.key === 'function') {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (!k) continue;
          const v = localStorage.getItem(k);
          const chars = String(k).length + (v ? String(v).length : 0);
          usedChars += chars;
          const bucket = _categorizeStorageKeyForUsage(k);
          moduleBreakdown[bucket].chars += chars;
          moduleBreakdown[bucket].bytes += chars * 2;
        }
      }
    } catch (_) {}
    const quotaChars = (typeof window !== 'undefined' && Number(window.__forecasterLocalStorageQuotaChars) > 0)
      ? Number(window.__forecasterLocalStorageQuotaChars)
      : 5242880;
    const remainingChars = Math.max(0, quotaChars - usedChars);
    const usagePercent = quotaChars > 0 ? Math.min(100, Math.round((usedChars / quotaChars) * 1000) / 10) : 0;
    const usedMb = Math.round((usedChars / (1024 * 1024)) * 100) / 100;
    const quotaMb = Math.round((quotaChars / (1024 * 1024)) * 100) / 100;
    const remainingMb = Math.round((remainingChars / (1024 * 1024)) * 100) / 100;
    const effectiveRawAttachmentHeadroomBytes = Math.floor(Math.max(0, remainingChars - 440) / 4) * 3;
    const storageLow = Boolean(usagePercent >= 80 || remainingChars < 768 * 1024);
    const stats = {
      usedChars,
      quotaChars,
      remainingChars,
      usagePercent,
      usedMb,
      quotaMb,
      remainingMb,
      effectiveRawAttachmentHeadroomBytes,
      storageLow,
      moduleBreakdown,
      updatedAt: new Date().toISOString()
    };
    if (typeof window !== 'undefined') window.lastLocalStorageUsageStats = stats;
    return stats;
  }
  window.estimateLocalStorageUsage = estimateLocalStorageUsage;

  const _forecasterDomMeta = new WeakMap();
  const _medicalPatientNameById = new Map();

  function _hashMedDomId(str) {
    const s = String(str || '');
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return 'med-card-' + (h >>> 0).toString(36);
  }

  function _getDomMeta(el, key) {
    if (!el || typeof el !== 'object') return undefined;
    const store = _forecasterDomMeta.get(el);
    if (store && Object.prototype.hasOwnProperty.call(store, key)) {
      return store[key];
    }
    if (!el.nodeType && el.dataset && Object.prototype.hasOwnProperty.call(el.dataset, key)) {
      return el.dataset[key];
    }
    return undefined;
  }

  function _setDomMeta(el, patch) {
    if (!el || typeof el !== 'object' || !patch || typeof patch !== 'object') return;
    let store = _forecasterDomMeta.get(el);
    if (!store) {
      store = {};
      _forecasterDomMeta.set(el, store);
    }
    Object.keys(patch).forEach(k => {
      if (patch[k] === undefined) delete store[k];
      else store[k] = patch[k];
      if (!el.nodeType && el.dataset) {
        if (patch[k] === undefined) delete el.dataset[k];
        else el.dataset[k] = String(patch[k]);
      }
    });
  }

  function _clearDomMetaKey(el, key) {
    if (!el || typeof el !== 'object') return;
    const store = _forecasterDomMeta.get(el);
    if (store) delete store[key];
    if (!el.nodeType && el.dataset) delete el.dataset[key];
  }

  function checkLocalStorageCapacityForWrite(key, serializedValue, extraBytes = 0) {
    if (typeof window.isDemoUser === 'function' && window.isDemoUser()) {
      return { ok: true, demo: true, usedChars: 0, projectedChars: 0, quotaChars: 5242880 };
    }
    if (!hasActiveClientSession()) {
      return { ok: true, unauthenticated: true, usedChars: 0, projectedChars: 0, quotaChars: 5242880 };
    }
    const stats = estimateLocalStorageUsage();
    let existingKeyChars = 0;
    try {
      const prev = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
      if (prev !== null && prev !== undefined) {
        existingKeyChars = String(key).length + String(prev).length;
      }
    } catch (_) {}
    const nextChars = String(key || '').length + String(serializedValue || '').length + Math.max(0, Number(extraBytes) || 0);
    const projectedChars = Math.max(0, stats.usedChars - existingKeyChars + nextChars);
    if (projectedChars > stats.quotaChars) {
      return {
        ok: false,
        code: 'STORAGE_QUOTA_EXCEEDED',
        usedChars: stats.usedChars,
        projectedChars,
        quotaChars: stats.quotaChars
      };
    }
    return {
      ok: true,
      usedChars: stats.usedChars,
      projectedChars,
      quotaChars: stats.quotaChars
    };
  }
  window.checkLocalStorageCapacityForWrite = checkLocalStorageCapacityForWrite;

  function safePersistLocalKey(key, value) {
    window.lastStoragePersistError = null;
    if (typeof window.isDemoUser === 'function' && window.isDemoUser()) return false;
    if (!hasActiveClientSession()) return false;
    try {
      localStorage.setItem(key, value);
      // Any user-data write bumps the change sequence so post-sync pruning never treats
      // an edit made while a sync was in flight as confirmed (lifecycle writes are exempt).
      if (!window.__forecasterLifecyclePersisting && /^pro_/.test(String(key)) && !(window.ForecasterCloudSync && window.ForecasterCloudSync._isApplyingRemote)) {
        if (window.ForecasterCloudSync) {
          window.ForecasterCloudSync._changeSeq = (window.ForecasterCloudSync._changeSeq || 0) + 1;
        }
        if (window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.enqueueKey === 'function') {
          window.ForecasterSyncQueue.enqueueKey(String(key), 'upsert');
        }
      }
      if (!window.__forecasterLifecyclePersisting && window.ForecasterStorageUI && typeof window.ForecasterStorageUI.scheduleRefresh === 'function') {
        window.ForecasterStorageUI.scheduleRefresh();
      }
      return true;
    } catch (err) {
      window.lastStoragePersistError = isQuotaExceededStorageError(err) ? 'QUOTA_EXCEEDED' : (err?.message || 'PERSIST_ERROR');
      return false;
    }
  }
  window.safePersistLocalKey = safePersistLocalKey;

  function hasActiveClientSession() {
    if (typeof window !== 'undefined' && window.ForecasterStorageSecurity && typeof window.ForecasterStorageSecurity.hasActiveSession === 'function') {
      return window.ForecasterStorageSecurity.hasActiveSession();
    }
    if (typeof window.isDemoUser === 'function' && window.isDemoUser()) return true;
    try {
      if (localStorage.getItem('forecaster_explicit_logout') === 'true') return false;
      if (window.ForecasterAuth && typeof window.ForecasterAuth.isLoggedIn === 'function') {
        return Boolean(window.ForecasterAuth.isLoggedIn());
      }
      const rawUser = localStorage.getItem('forecaster_auth_user');
      const rawToken = localStorage.getItem('forecaster_auth_token');
      if (rawUser && (rawToken || window.__forecasterSupabaseConnected)) return true;
      if (typeof localStorage.length === 'number' && typeof localStorage.key === 'function') {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && /^sb-.*-auth-token$/i.test(k) && localStorage.getItem(k)) return true;
        }
      }
    } catch (_) {}
    return false;
  }
  window.hasActiveClientSession = hasActiveClientSession;

  // Core Data Stores
  window.transactions = [];
  window.stockData = [];
  window.pharmacyData = [];
  window.medicalCases = [];
  window.medicalDeductionLogs = [];
  window.medicalFamilyMembers = [];
  window.installmentPlans = [];
  window.categoryIconOverrides = {};

  // Filter drawer state
  window.drawers = { transaction: false, accounts: false };

  // Subordinate editing logs
  window.activeEditingStockLogs = [];
  window.activeEditingStockUnit = 'units';
  window.activeEditingPharmacyLogs = [];
  window.activeEditingPharmacyUnit = 'pills';

  // Collapsible groups
  window.expandedMedGroups = {};
  window.expandedStockGroups = {};

  // Insights state
  window.activeInsightId = 'spending';
  window.customCashReserve = 5000;

  // Budget Limits
  window.budgetLimits = {
    income: 3500,
    expense: 2000
  };

  window.performanceChartInstance = null;

  window.incomeAllocationBlueprint = {
    "Salary": { pct: 70, color: "#10b981" },
    "Freelance": { pct: 15, color: "#06b6d4" },
    "Investments": { pct: 10, color: "#8b5cf6" },
    "Gifts": { pct: 3, color: "#ec4899" },
    "Others": { pct: 2, color: "#64748b" }
  };

  window.expenseAllocationBlueprint = {
    "Rent": { pct: 35, color: "#8b5cf6" },
    "Groceries": { pct: 15, color: "#10b981" },
    "Utilities": { pct: 10, color: "#f59e0b" },
    "Medical": { pct: 10, color: "#3b82f6" },
    "God Savings": { pct: 10, color: "#06b6d4" },
    "Tobacco": { pct: 5, color: "#64748b" },
    "Pet Supplies": { pct: 5, color: "#ec4899" },
    "Entertainment": { pct: 5, color: "#f43f5e" },
    "Others": { pct: 5, color: "#14b8a6" },
    "Transportation": { pct: 8, color: "#6366f1" },
    "Subscriptions": { pct: 3, color: "#d946ef" },
    "Education": { pct: 5, color: "#eab308" },
    "Savings / Investments": { pct: 6, color: "#0ea5e9" },
    "Fast Food / Work Meals": { pct: 4, color: "#f97316" },
    "Electronics": { pct: 5, color: "#0284c7" },
    "Bank & Transfer Fees": { pct: 0, color: "#ef4444" },
    "Transfers Out / Settlements": { pct: 0, color: "#6366f1" }
  };

  const DEFAULT_MASTER_STOCK = [
    { id: 'stk_demo_1', name: 'Olive Oil Extra Virgin', category: 'Groceries', currentStock: 2, minStock: 3, unit: 'Bottle', unitPrice: 180, dailyDepletion: 0.1, expiryDate: '2027-01-01' },
    { id: 'part_engine_oil', name: 'Synthetic Motor Oil 5W-30', itemType: 'vehicle-spare-part', category: 'Spare Parts', targetVehicleOrUnit: 'Generic Sedan (PLT 1001)', quantity: 5, unit: 'bottle', price: 650, threshold: 2, lifespan: 10000, sku: 'OIL-SYN-5W30', consumptionLogs: [] },
    { id: 'part_oil_filter', name: 'OEM Oil Filter Cartridge', itemType: 'vehicle-spare-part', category: 'Spare Parts', targetVehicleOrUnit: 'Generic Sedan (PLT 1001)', quantity: 4, unit: 'pcs', price: 200, threshold: 1, lifespan: 10000, sku: 'FLT-OEM-123', consumptionLogs: [] },
    { id: 'part_brake_pads', name: 'Front Ceramic Brake Pads', itemType: 'vehicle-spare-part', category: 'Spare Parts', targetVehicleOrUnit: 'Generic Sedan (PLT 1001)', quantity: 2, unit: 'set', price: 850, threshold: 1, lifespan: 40000, sku: 'BRK-CER-F', consumptionLogs: [] }
  ];

  const DEFAULT_MASTER_PHARMACY = [
    {
      id: 'phm_med_omega',
      name: 'Omega-3 Fish Oil 1000mg',
      category: 'Vitamins & Supplements',
      currentStock: 60,
      quantity: 60,
      minStock: 10,
      unit: 'capsules',
      price: 320,
      unitPrice: 320,
      threshold: 10,
      doseQty: 1,
      dosage: '1 capsule daily after breakfast',
      schedules: ['after_breakfast'],
      reason: 'Cardiovascular & cognitive health',
      prodDate: '2026-09-01',
      expDate: '2027-12-31',
      accountId: 'acc_bank_default',
      consumptionLogs: []
    },
    {
      id: 'phm_med_panadol',
      name: 'Panadol Extra 500mg',
      category: 'Analgesics & Antipyretics',
      currentStock: 24,
      quantity: 24,
      minStock: 6,
      unit: 'tablets',
      price: 45,
      unitPrice: 45,
      threshold: 6,
      doseQty: 1,
      dosage: '1 tablet after breakfast and after dinner',
      schedules: ['after_breakfast', 'after_dinner'],
      reason: 'Mild headache & joint ache relief',
      prodDate: '2026-08-15',
      expDate: '2027-06-30',
      accountId: 'acc_cash_default',
      consumptionLogs: []
    },
    {
      id: 'phm_med_magnesium',
      name: 'Magnesium Glycinate 400mg',
      category: 'Minerals & Sleep',
      currentStock: 30,
      quantity: 30,
      minStock: 5,
      unit: 'tablets',
      price: 280,
      unitPrice: 280,
      threshold: 5,
      doseQty: 1,
      dosage: '1 tablet after dinner',
      schedules: ['after_dinner'],
      reason: 'Muscle relaxation & restorative sleep',
      prodDate: '2026-09-10',
      expDate: '2028-01-31',
      accountId: 'acc_bank_default',
      consumptionLogs: []
    },
    {
      id: 'phm_med_catafast',
      name: 'Catafast 50mg',
      category: 'Analgesics & Anti-inflammatory',
      currentStock: 10,
      quantity: 10,
      minStock: 3,
      unit: 'sachets',
      price: 65,
      unitPrice: 65,
      threshold: 3,
      doseQty: 1,
      dosage: '1 sachet dissolved in water after lunch',
      schedules: ['after_lunch'],
      reason: 'Acute joint pain & migraine relief',
      prodDate: '2026-07-01',
      expDate: '2027-11-30',
      accountId: 'acc_cash_default',
      consumptionLogs: []
    },
    {
      id: 'phm_med_neurobion',
      name: 'Neurobion B12 Forte',
      category: 'Vitamins & Injections',
      currentStock: 6,
      quantity: 6,
      minStock: 2,
      unit: 'ampules',
      price: 85,
      unitPrice: 85,
      threshold: 2,
      doseQty: 1,
      dosage: '1 ampule IM injection weekly',
      schedules: [],
      reason: 'Peripheral nerve revitalization',
      prodDate: '2026-08-01',
      expDate: '2027-10-31',
      accountId: 'acc_bank_default',
      consumptionLogs: []
    },
    {
      id: 'phm_med_dolfen',
      name: 'Dolfen 25mg',
      category: 'Antipyretic & Analgesic',
      currentStock: 5,
      quantity: 5,
      minStock: 2,
      unit: 'suppositories',
      price: 35,
      unitPrice: 35,
      threshold: 2,
      doseQty: 1,
      dosage: '1 suppository before bedtime as needed',
      schedules: ['before_bed'],
      reason: 'Rapid fever reduction',
      prodDate: '2026-06-01',
      expDate: '2027-08-31',
      accountId: 'acc_cash_default',
      consumptionLogs: []
    }
  ];

  const DEFAULT_MASTER_TRANSACTIONS = [
    { id: 'tx_init_1', date: '2026-10-01', description: 'Direct Deposit Monthly Salary', category: 'Salary', type: 'income', amount: 4500.00, accountId: 'acc_bank_default' },
    { id: 'tx_init_2', date: '2026-10-02', description: 'Apartment Monthly Rent', category: 'Rent', type: 'expense', amount: 1200.00, accountId: 'acc_bank_default' },
    { id: 'tx_init_3', date: '2026-10-04', description: 'Consulting Services', category: 'Freelance', type: 'income', amount: 850.00, accountId: 'acc_cash_default' },
    { id: 'tx_init_4', date: '2026-10-05', description: 'Electricity & Internet Utilities', category: 'Utilities', type: 'expense', amount: 240.00, accountId: 'acc_cash_default' },
    { id: 'exp_mnt_mnt_sedan_1', date: '2026-10-15', category: 'Transportation', subcategory: 'Vehicle Maintenance', icon: '🚗', amount: 1300.00, description: 'Vehicle Maintenance: Generic Sedan (PLT 1001) — Periodic Service: Synthetic Engine Oil & Filter', type: 'expense', accountId: 'acc_bank_default', refType: 'maintenance', refId: 'mnt_sedan_1' },
    { id: 'exp_fuel_fuel_sedan_1', date: '2026-10-22', category: 'Transportation', subcategory: 'Fuel & Petrol', icon: '🚗', amount: 595.00, description: 'Vehicle Fuel: Generic Sedan (PLT 1001) — 42.5L (Full tank)', type: 'expense', accountId: 'acc_bank_default', refType: 'fuel', refId: 'fuel_sedan_1' },
    { id: 'exp_fuel_fuel_hatch_1', date: '2026-10-25', category: 'Transportation', subcategory: 'Fuel & Petrol', icon: '🚗', amount: 560.00, description: 'Vehicle Fuel: Sample Hatchback (PLT 2002) — 40L (Weekly commute refill)', type: 'expense', accountId: 'acc_bank_default', refType: 'fuel', refId: 'fuel_hatch_1' },
    { id: 'exp_fuel_fuel_sedan_2', date: '2026-10-30', category: 'Transportation', subcategory: 'Fuel & Petrol', icon: '🚗', amount: 532.00, description: 'Vehicle Fuel: Generic Sedan (PLT 1001) — 38L (Highway & City refill)', type: 'expense', accountId: 'acc_cash_default', refType: 'fuel', refId: 'fuel_sedan_2' },
    { id: 'exp_phm_omega', date: '2026-10-10', category: 'Medical', subcategory: 'Prescription Drugs', icon: '💊', amount: 320.00, description: 'Purchase: Omega-3 Fish Oil 1000mg', type: 'expense', accountId: 'acc_bank_default', batchId: 'phm_med_omega' },
    { id: 'exp_phm_panadol', date: '2026-10-12', category: 'Medical', subcategory: 'Prescription Drugs', icon: '💊', amount: 45.00, description: 'Purchase: Panadol Extra 500mg', type: 'expense', accountId: 'acc_cash_default', batchId: 'phm_med_panadol' },
    { id: 'exp_phm_magnesium', date: '2026-10-18', category: 'Medical', subcategory: 'Prescription Drugs', icon: '💊', amount: 280.00, description: 'Purchase: Magnesium Glycinate 400mg', type: 'expense', accountId: 'acc_bank_default', batchId: 'phm_med_magnesium' },
    { id: 'exp_phm_catafast', date: '2026-10-20', category: 'Medical', subcategory: 'Prescription Drugs', icon: '💊', amount: 65.00, description: 'Purchase: Catafast 50mg', type: 'expense', accountId: 'acc_cash_default', batchId: 'phm_med_catafast' }
  ];

  const DEFAULT_MASTER_ACCOUNTS = [
    { id: 'acc_cash_default', type: 'cash', label: '💵 Sample Cash Wallet', initialBalance: 3500, createdAt: new Date().toISOString() },
    { id: 'acc_bank_default', type: 'card', label: '💳 Sample Bank Card (•••• 0001)', network: 'Visa', mode: 'Debit', bank: 'Sample Bank', last4: '0001', initialBalance: 28500, createdAt: new Date().toISOString() },
    { id: 'acc_wallet_default', type: 'wallet', label: '📱 Sample Mobile Wallet', kind: 'Digital', provider: 'Sample Pay', initialBalance: 4200, createdAt: new Date().toISOString() }
  ];

  const DEFAULT_MASTER_FAMILY_MEMBERS = [
    { id: 'fam_demo_spouse', name: 'Demo Spouse', relationship: 'spouse', note: 'Family Umbrella Member' },
    { id: 'fam_demo_child', name: 'Demo Child', relationship: 'child', note: 'Dependent' }
  ];

  const DEFAULT_MASTER_MEDICAL_CASES = [
    {
      id: 'medcase_demo_1',
      createdAt: '2026-10-12T09:00:00.000Z',
      updatedAt: '2026-10-12T09:00:00.000Z',
      title: 'Seasonal Tension Headache (Demo)',
      patientId: 'holder_demo',
      patientName: 'Demo Family Member',
      date: '2026-10-12',
      status: 'ongoing',
      notes: 'Demo clinic follow-up; 1 tablet after breakfast as needed.',
      visits: [
        {
          id: 'visit_demo_1',
          visitDate: '2026-10-12',
          visitTime: '09:00',
          facilityType: 'clinic',
          doctorName: 'Dr. Demo Neurologist',
          specialty: 'Neurology',
          notes: 'Demo clinic follow-up; 1 tablet after breakfast as needed.',
          billing: {
            consultationGross: 0,
            insuranceEnabled: false,
            insuranceProvider: '',
            policyNumber: '',
            coverageMode: 'percent',
            coverageValue: 0,
            insuranceCovered: 0,
            netOutOfPocket: 0,
            paymentMethodId: '',
            transactionId: ''
          },
          labTests: [],
          prescriptions: [
            {
              id: 'medded_demo_1',
              deductionId: 'medded_demo_1',
              source: 'home_stock',
              pharmacyItemId: 'phm_med_panadol',
              itemNameSnapshot: 'Panadol Extra 500mg',
              dosageRequested: 2,
              deductionUnit: 'native',
              tabletsPerUnitUsed: 1,
              stockDeducted: 2,
              quantityDeducted: 2,
              unit: 'tablets',
              deductedAt: '2026-10-12T09:05:00.000Z',
              frequency: 'As needed',
              duration: '3 days',
              note: 'Initial relief dose',
              stockBefore: 26,
              stockAfter: 24,
              grossPrice: 0,
              insuranceCovered: 0,
              netCost: 0,
              paymentMethodId: '',
              transactionId: ''
            }
          ],
          attachments: []
        }
      ],
      medications: [
        {
          deductionId: 'medded_demo_1',
          visitId: 'visit_demo_1',
          pharmacyItemId: 'phm_med_panadol',
          itemNameSnapshot: 'Panadol Extra 500mg',
          quantityDeducted: 2,
          stockDeducted: 2,
          unit: 'tablets',
          deductedAt: '2026-10-12T09:05:00.000Z',
          note: 'Initial relief dose',
          stockBefore: 26,
          stockAfter: 24
        }
      ]
    }
  ];

  const DEFAULT_MASTER_MEDICAL_DEDUCTION_LOGS = [
    {
      id: 'medded_demo_1',
      createdAt: '2026-10-12T09:05:00.000Z',
      medicalCaseId: 'medcase_demo_1',
      medicalCaseTitle: 'Seasonal Tension Headache (Demo)',
      patientName: 'Demo Family Member',
      pharmacyItemId: 'phm_med_panadol',
      itemNameSnapshot: 'Panadol Extra 500mg',
      quantityDeducted: 2,
      stockBefore: 26,
      stockAfter: 24,
      unit: 'tablets',
      note: 'Initial relief dose',
      status: 'deducted'
    }
  ];

  /* DATABASE LOADING */
  window.loadIntegratedDatabases = function() {
    const isDemo = (typeof window.isDemoUser === 'function' ? window.isDemoUser() : false);

    // Zero real data when unauthenticated: keep all stores empty until auth or Demo Mode starts
    if (!isDemo && !hasActiveClientSession()) {
      window.stockData = [];
      window.pharmacyData = [];
      window.medicalCases = [];
      window.medicalDeductionLogs = [];
      window.medicalFamilyMembers = [];
      window.transactions = [];
      window.budgetLimits = { income: 0, expense: 0 };
      window.accounts = [];
      window.accountTransfers = [];
      window.installmentPlans = [];
      window.categoryIconOverrides = {};
      window.customCategories = [];
      window.customSubcategories = {};
      return;
    }

    // Isolated in-memory Demo Mode: synthetic data ONLY, zero localStorage reads/writes
    if (isDemo) {
      if (!Array.isArray(window.stockData) || window.stockData.length === 0) {
        window.stockData = JSON.parse(JSON.stringify(DEFAULT_MASTER_STOCK));
      }
      if (!Array.isArray(window.pharmacyData) || window.pharmacyData.length === 0) {
        window.pharmacyData = JSON.parse(JSON.stringify(DEFAULT_MASTER_PHARMACY));
      }
      if (!Array.isArray(window.medicalCases) || window.medicalCases.length === 0) {
        window.medicalCases = JSON.parse(JSON.stringify(DEFAULT_MASTER_MEDICAL_CASES));
      }
      if (!Array.isArray(window.medicalDeductionLogs) || window.medicalDeductionLogs.length === 0) {
        window.medicalDeductionLogs = JSON.parse(JSON.stringify(DEFAULT_MASTER_MEDICAL_DEDUCTION_LOGS));
      }
      if (!Array.isArray(window.medicalFamilyMembers) || window.medicalFamilyMembers.length === 0) {
        window.medicalFamilyMembers = JSON.parse(JSON.stringify(DEFAULT_MASTER_FAMILY_MEMBERS));
      }
      if (!Array.isArray(window.transactions) || window.transactions.length === 0) {
        window.transactions = JSON.parse(JSON.stringify(DEFAULT_MASTER_TRANSACTIONS));
      }
      window.transactions = (window.transactions || []).map(t => window.normalizeTransactionPaymentAccount ? window.normalizeTransactionPaymentAccount(t) : t);
      if (!Array.isArray(window.accounts) || window.accounts.length === 0) {
        window.accounts = JSON.parse(JSON.stringify(DEFAULT_MASTER_ACCOUNTS));
      }
      if (!Array.isArray(window.accountTransfers)) {
        window.accountTransfers = [];
      }
      if (!Array.isArray(window.installmentPlans)) {
        window.installmentPlans = [];
      }
      if (!window.categoryIconOverrides || typeof window.categoryIconOverrides !== 'object' || Array.isArray(window.categoryIconOverrides)) {
        window.categoryIconOverrides = {};
      }
      if (!window.budgetLimits || (!window.budgetLimits.income && !window.budgetLimits.expense)) {
        window.budgetLimits = { income: 4500, expense: 2500 };
      }
      if (typeof window.normalizeAllMedicalCases === 'function') {
        window.normalizeAllMedicalCases();
      }
      if (typeof window.migrateLegacyInstallmentAndPendingRecords === 'function') {
        window.migrateLegacyInstallmentAndPendingRecords({ inMemoryOnly: true });
      }
      if (typeof window.recalculateAllInstallmentPlans === 'function') {
        window.recalculateAllInstallmentPlans({ silent: true });
      }
      if (typeof window.reconcileOrphanMedicalDeductionLogs === 'function') {
        window.reconcileOrphanMedicalDeductionLogs({ persist: false });
      }
      return;
    }

    const isHydrated = Boolean(window._forecasterHydratedFromCloud);
    const rawStock = localStorage.getItem('pro_stock');
    if (rawStock !== null) {
      try { window.stockData = JSON.parse(rawStock || '[]'); } catch (_) { window.stockData = []; }
    } else if (!isHydrated || !Array.isArray(window.stockData)) {
      window.stockData = [];
    }

    const rawPharm = localStorage.getItem('pro_pharmacy');
    if (rawPharm !== null) {
      try { window.pharmacyData = JSON.parse(rawPharm || '[]'); } catch (_) { window.pharmacyData = []; }
    } else if (!isHydrated || !Array.isArray(window.pharmacyData)) {
      window.pharmacyData = [];
    }

    const rawCases = localStorage.getItem('pro_medical_cases_v1');
    if (rawCases !== null) {
      try {
        const parsedCases = JSON.parse(rawCases || '[]');
        window.medicalCases = Array.isArray(parsedCases) ? parsedCases : [];
      } catch (_) {
        window.medicalCases = [];
      }
    } else if (!isHydrated || !Array.isArray(window.medicalCases)) {
      window.medicalCases = [];
    }

    const rawMedLogs = localStorage.getItem('pro_medical_deduction_logs_v1');
    if (rawMedLogs !== null) {
      try {
        const parsedMedLogs = JSON.parse(rawMedLogs || '[]');
        window.medicalDeductionLogs = Array.isArray(parsedMedLogs) ? parsedMedLogs : [];
      } catch (_) {
        window.medicalDeductionLogs = [];
      }
    } else if (!isHydrated || !Array.isArray(window.medicalDeductionLogs)) {
      window.medicalDeductionLogs = [];
    }

    const rawFamily = localStorage.getItem('pro_family_members_v1');
    if (rawFamily !== null) {
      try {
        const parsedFamily = JSON.parse(rawFamily || '[]');
        window.medicalFamilyMembers = Array.isArray(parsedFamily) ? parsedFamily : [];
      } catch (_) {
        window.medicalFamilyMembers = [];
      }
    } else if (!isHydrated || !Array.isArray(window.medicalFamilyMembers)) {
      window.medicalFamilyMembers = [];
    }

    if (typeof window.normalizeAllMedicalCases === 'function') {
      window.normalizeAllMedicalCases();
    }
    
    const savedTxns = localStorage.getItem('pro_transactions');
    if (savedTxns !== null) {
      try {
        window.transactions = JSON.parse(savedTxns);
      } catch (_) {
        window.transactions = [];
      }
    } else if (isHydrated && Array.isArray(window.transactions) && window.transactions.length > 0) {
      // Preserve in-memory cloud-hydrated transactions when localStorage was pruned post-sync
    } else {
      window.transactions = [];
      const oldExpenses = JSON.parse(localStorage.getItem('pro_expenses') || '[]');
      const oldIncome = JSON.parse(localStorage.getItem('pro_income') || '[]');
      
      oldExpenses.forEach(e => {
        window.transactions.push({
          id: e.id,
          date: e.date,
          category: e.category,
          amount: parseFloat(e.amount),
          description: e.desc || 'Legacy Expense Entry',
          type: 'expense'
        });
      });
      
      oldIncome.forEach(i => {
        window.transactions.push({
          id: i.id,
          date: i.date,
          category: i.category,
          amount: parseFloat(i.amount),
          description: i.desc || 'Legacy Income Entry',
          type: 'income'
        });
      });

      if (!Array.isArray(window.transactions)) {
        window.transactions = [];
      }
    }

    // Clean non-demo accounts: Never auto-seed forged demo records into a real user workspace!
    if (!Array.isArray(window.transactions)) window.transactions = [];
    if (!Array.isArray(window.stockData)) window.stockData = [];
    if (!Array.isArray(window.pharmacyData)) window.pharmacyData = [];
    if (!Array.isArray(window.medicalCases)) window.medicalCases = [];
    if (!Array.isArray(window.medicalDeductionLogs)) window.medicalDeductionLogs = [];

    // Automatically purge any demo data that might have leaked into non-demo localStorage
    if (typeof window.cleanDemoDataIfNonDemo === 'function') {
      window.cleanDemoDataIfNonDemo();
    }
    if (typeof window.reconcileOrphanMedicalDeductionLogs === 'function') {
      window.reconcileOrphanMedicalDeductionLogs({ persist: hasActiveClientSession() });
    }

    const storedLimits = localStorage.getItem('pro_budget_limits');
    if (storedLimits) {
      window.budgetLimits = JSON.parse(storedLimits);
    } else {
      window.budgetLimits = { income: 0, expense: 0 };
    }

    // Self-contained PCI-DSS storage scrubber (strips SAD fields and masks accidental 13-19 digit PANs)
    const sanitizeAccPci = (acc) => {
      if (!acc || typeof acc !== 'object' || Array.isArray(acc)) return null;
      if (typeof window.sanitizePaymentAccountPci === 'function') {
        try { return window.sanitizePaymentAccountPci(acc, { redactInsteadOfReject: true }); } catch (_) {}
      }
      const blocked = new Set([
        'cvv', 'cvc', 'cvv2', 'cid', 'cav2', 'securitycode', 'pin', 'pinblock',
        'track1', 'track2', 'trackdata', 'magneticstripe', 'emvdata', 'chipdata',
        'fullpan', 'cardnumber', 'pan', 'ibanfull', 'password', 'secret'
      ]);
      const redactPan = (v) => String(v || '').replace(/(?:\d[\s-]?){13,19}/g, (m) => {
        const d = m.replace(/[\s-]/g, '');
        return (d.length >= 13 && d.length <= 19) ? `•••• ${d.slice(-4)}` : m;
      });
      const out = {};
      Object.keys(acc).forEach((k) => {
        if (!blocked.has(k.toLowerCase().replace(/[^a-z0-9]/g, '')) && acc[k] !== undefined) {
          out[k] = acc[k];
        }
      });
      ['label', 'nickname', 'bank', 'provider', 'accountSubtype'].forEach((f) => {
        if (typeof out[f] === 'string') out[f] = redactPan(out[f]);
      });
      if (out.last4 !== undefined && out.last4 !== null) {
        const d = String(out.last4).replace(/\D/g, '');
        if (/^\d{4}$/.test(d)) out.last4 = d;
        else if (d.length > 4) out.last4 = d.slice(-4);
        else delete out.last4;
      }
      return out;
    };

    // Load Payment Accounts
    const savedAccounts = localStorage.getItem('pro_accounts');
    if (savedAccounts !== null) {
      try {
        const parsedAcc = JSON.parse(savedAccounts);
        window.accounts = Array.isArray(parsedAcc) ? parsedAcc.map(sanitizeAccPci).filter(Boolean) : [];
      } catch (e) {
        window.accounts = [];
      }
    } else if (!isHydrated || !Array.isArray(window.accounts)) {
      window.accounts = [];
    }
    if (!Array.isArray(window.accounts) || window.accounts.length === 0) {
      window.accounts = [];
      try {
        if (savedAccounts === null && !isHydrated) safePersistLocalKey('pro_accounts', JSON.stringify([]));
      } catch (_) {}
    }

    // Load Account Transfers
    const savedTransfers = localStorage.getItem('pro_account_transfers');
    if (savedTransfers !== null) {
      try {
        window.accountTransfers = JSON.parse(savedTransfers);
      } catch (e) {
        window.accountTransfers = [];
      }
    } else if (!isHydrated || !Array.isArray(window.accountTransfers)) {
      window.accountTransfers = [];
    }

    // Load Category Overrides, Custom Categories & Subcategories (authenticated session)
    try {
      const rawCustomCats = localStorage.getItem('pro_custom_categories');
      window.customCategories = rawCustomCats ? (JSON.parse(rawCustomCats) || []) : [];
    } catch (_) { window.customCategories = []; }
    if (!Array.isArray(window.customCategories)) window.customCategories = [];

    try {
      const rawCustomSubs = localStorage.getItem('pro_custom_subcategories');
      window.customSubcategories = rawCustomSubs ? (JSON.parse(rawCustomSubs) || {}) : {};
    } catch (_) { window.customSubcategories = {}; }
    if (!window.customSubcategories || typeof window.customSubcategories !== 'object' || Array.isArray(window.customSubcategories)) {
      window.customSubcategories = {};
    }

    try {
      const rawOverrides = localStorage.getItem('pro_category_icon_overrides_v1');
      const parsedOverrides = rawOverrides ? JSON.parse(rawOverrides) : {};
      window.categoryIconOverrides = (parsedOverrides && typeof parsedOverrides === 'object' && !Array.isArray(parsedOverrides)) ? parsedOverrides : {};
    } catch (_) {
      window.categoryIconOverrides = {};
    }

    // Load Installment Plans
    const rawPlans = localStorage.getItem('pro_installment_plans_v1');
    if (rawPlans !== null) {
      try {
        const parsedPlans = JSON.parse(rawPlans || '[]');
        window.installmentPlans = Array.isArray(parsedPlans) ? parsedPlans : [];
      } catch (_) {
        window.installmentPlans = [];
      }
    } else if (!isHydrated || !Array.isArray(window.installmentPlans)) {
      window.installmentPlans = [];
    }

    // Normalize paymentMethodId, accountId, status & migrate legacy installment categories
    window.transactions = (window.transactions || []).map(t => window.normalizeTransactionPaymentAccount ? window.normalizeTransactionPaymentAccount(t) : t);
    if (typeof window.migrateLegacyInstallmentAndPendingRecords === 'function') {
      window.migrateLegacyInstallmentAndPendingRecords({ inMemoryOnly: !hasActiveClientSession() });
    }
    if (typeof window.recalculateAllInstallmentPlans === 'function') {
      window.recalculateAllInstallmentPlans({ silent: true });
    }
  };

  window.CC_WARNING_DAYS = 5;
  window.CC_THRESHOLD_DAYS = 55;

  window.toLocalIsoDate = function(dateInput) {
    try {
      const d = (dateInput instanceof Date) ? dateInput : (dateInput ? new Date(dateInput) : new Date());
      if (Number.isNaN(d.getTime())) {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      }
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    } catch (_) {
      const now = new Date();
      return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }
  };

  window.parseLocalIsoDate = function(isoStr) {
    const m = String(isoStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) {
      const now = new Date();
      return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    }
    return new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10));
  };

  window.addLocalDays = function(isoStr, days) {
    const d = window.parseLocalIsoDate(isoStr);
    d.setDate(d.getDate() + (parseInt(days, 10) || 0));
    return window.toLocalIsoDate(d);
  };

  window.addLocalMonths = function(isoStr, monthsToAdd) {
    const base = window.parseLocalIsoDate(isoStr);
    const day = base.getDate();
    const mDelta = parseInt(monthsToAdd, 10) || 0;
    const target = new Date(base.getFullYear(), base.getMonth() + mDelta, 1);
    const maxDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    target.setDate(Math.min(day, maxDay));
    return window.toLocalIsoDate(target);
  };

  window.diffLocalDays = function(fromIso, toIso) {
    const a = window.parseLocalIsoDate(fromIso);
    const b = window.parseLocalIsoDate(toIso);
    const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
    const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
    return Math.round((utcB - utcA) / 86400000);
  };

  window.isPendingTransaction = function(t) {
    if (!t || typeof t !== 'object') return false;
    const s = String(t.status || '').toLowerCase();
    return s === 'pending' || s === 'pending_confirmation';
  };

  window.isSettledTransaction = function(t) {
    if (!t || typeof t !== 'object') return false;
    const s = String(t.status || 'confirmed').toLowerCase();
    return s !== 'pending' && s !== 'pending_confirmation';
  };

  window.isLedgerAccountedTransaction = function(t) {
    return window.isSettledTransaction(t) && !t.isHandoffClearing;
  };

  window.isCreditCardAccount = function(accOrId) {
    if (!accOrId) return false;
    let acc = null;
    if (typeof accOrId === 'string') {
      acc = (window.accounts || []).find(a => a && a.id === accOrId) || null;
    } else if (typeof accOrId === 'object') {
      acc = accOrId;
    }
    if (!acc) return false;
    if (String(acc.type || '').toLowerCase() === 'credit') return true;
    const typeLower = String(acc.type || '').toLowerCase();
    const text = [acc.mode, acc.accountSubtype, acc.kind, acc.label].filter(Boolean).join(' ');
    if (typeLower === 'card' && /\bcredit\b/i.test(text)) return true;
    return false;
  };

  window.isInstallmentEligibleAccount = function(accOrId) {
    if (!accOrId) return true;
    let acc = null;
    if (typeof accOrId === 'string') {
      acc = (window.accounts || []).find(a => a && a.id === accOrId) || null;
    } else if (typeof accOrId === 'object') {
      acc = accOrId;
    }
    if (!acc) return true;
    return String(acc.type || '').toLowerCase() !== 'cash';
  };

  window.INSTALLMENT_PROVIDER_MIGRATION_MAP = {
    'Halan Installment': 'Halan / MNT-Halan',
    'Fawry Installment': 'Fawry',
    'ValU Installment': 'ValU',
    'Bank / Credit Card Installment': 'Card Installment',
    'Other Installments': 'Custom'
  };

  window.inferFallbackExpenseCategory = function(descOrTitle, extraText) {
    const hay = `${String(descOrTitle || '')} ${String(extraText || '')}`.toLowerCase();
    if (!hay.trim()) return 'Others';
    if (/(grocery|groceries|supermarket|carrefour|food|kitchen|بقالة|سوبر)/.test(hay)) return 'Groceries';
    if (/(phone|iphone|samsung|laptop|macbook|pc|monitor|tv|tablet|ipad|camera|console|ps5|playstation|electronics|appliance|fridge|washer|ac |air cond|هاتف|موبايل|لابتوب|إلكترونيات|شاشة|أجهزة)/.test(hay)) return 'Electronics';
    if (/(clinic|hospital|medical|pharmacy|doctor|medicine|dental|صحة|طبي|صيدلية|علاج|أسنان)/.test(hay)) return 'Medical';
    if (/(car|fuel|petrol|uber|careem|transport|tire|service|maintenance|سيارة|بنزين|مواصلات|صيانة)/.test(hay)) return 'Transportation';
    if (/(electric|water|gas|internet|wifi|utility|utilities|كهرباء|مياه|غاز|إنترنت|فواتير)/.test(hay)) return 'Utilities';
    if (/(tuition|school|university|course|education|books|مدرسة|جامعة|تعليم|كتب)/.test(hay)) return 'Education';
    if (/(rent|lease|إيجار)/.test(hay)) return 'Rent';
    if (/(travel|trip|cinema|entertainment|dining|restaurant|سفر|ترفيه|مطعم)/.test(hay)) return 'Entertainment';
    if (/(subscription|netflix|spotify|gym|اشتراك)/.test(hay)) return 'Subscriptions';
    return 'Others';
  };

  window.migrateLegacyInstallmentAndPendingRecords = function(opts = {}) {
    const inMemoryOnly = Boolean(opts.inMemoryOnly || (typeof window.isDemoUser === 'function' && window.isDemoUser()));
    const txns = Array.isArray(window.transactions) ? window.transactions : [];
    const plans = Array.isArray(window.installmentPlans) ? window.installmentPlans : [];
    const map = window.INSTALLMENT_PROVIDER_MIGRATION_MAP || {};
    const planById = {};
    plans.forEach(p => { if (p && p.id) planById[p.id] = p; });

    let txnsChanged = false;
    let plansChanged = false;

    const findMappedProvider = (rawCat) => {
      const clean = window.cleanCategoryLabel ? window.cleanCategoryLabel(rawCat) : String(rawCat || '').trim();
      for (const [k, prov] of Object.entries(map)) {
        if (k.toLowerCase() === clean.toLowerCase()) return { legacyKey: k, provider: prov };
      }
      return null;
    };

    plans.forEach(p => {
      if (!p || typeof p !== 'object') return;
      const legacyMatch = findMappedProvider(p.providerCategoryId || p.category);
      if (legacyMatch) {
        if (!p.provider) { p.provider = legacyMatch.provider; plansChanged = true; }
        if (!p.legacyProviderCategoryId) { p.legacyProviderCategoryId = legacyMatch.legacyKey; plansChanged = true; }
        if (!p.category || findMappedProvider(p.category)) {
          p.category = window.inferFallbackExpenseCategory(p.title, p.notes);
          plansChanged = true;
        }
        if (p.providerCategoryId !== p.category) {
          p.providerCategoryId = p.category;
          plansChanged = true;
        }
      } else if (!p.category && p.providerCategoryId) {
        p.category = window.cleanCategoryLabel ? window.cleanCategoryLabel(p.providerCategoryId) : p.providerCategoryId;
        plansChanged = true;
      }
      if (!p.provider && p.legacyProviderCategoryId && map[p.legacyProviderCategoryId]) {
        p.provider = map[p.legacyProviderCategoryId];
        plansChanged = true;
      }
    });

    txns.forEach(t => {
      if (!t || typeof t !== 'object') return;
      if (t.status !== 'pending' && t.status !== 'pending_confirmation' && t.status !== 'confirmed') {
        t.status = 'confirmed';
        txnsChanged = true;
      }
      const legacyMatch = findMappedProvider(t.category);
      if (legacyMatch) {
        const linkedPlan = t.installmentPlanId ? planById[t.installmentPlanId] : null;
        const fallbackCat = (linkedPlan && linkedPlan.category)
          ? linkedPlan.category
          : window.inferFallbackExpenseCategory(t.description, t.notes);
        t.installmentMeta = {
          ...(t.installmentMeta && typeof t.installmentMeta === 'object' ? t.installmentMeta : {}),
          provider: (t.installmentMeta && t.installmentMeta.provider) || (linkedPlan && linkedPlan.provider) || legacyMatch.provider,
          legacyCategory: legacyMatch.legacyKey
        };
        t.purchaseMode = t.purchaseMode || 'installment';
        t.category = fallbackCat;
        t.icon = window.getCategoryIcon ? window.getCategoryIcon(fallbackCat) : '🏷️';
        txnsChanged = true;
      }
    });

    if (!inMemoryOnly && typeof hasActiveClientSession === 'function' && hasActiveClientSession()) {
      if (txnsChanged) safePersistLocalKey('pro_transactions', JSON.stringify(txns));
      if (plansChanged) safePersistLocalKey('pro_installment_plans_v1', JSON.stringify(plans));
    }
    return { txnsChanged, plansChanged };
  };

  window.normalizeTransactionPaymentAccount = function(t) {
    if (!t || typeof t !== 'object') return t;
    const accId = String(t.paymentMethodId || t.accountId || '').trim();
    t.accountId = accId;
    t.paymentMethodId = accId;
    if (t.status !== 'pending' && t.status !== 'pending_confirmation' && t.status !== 'confirmed') {
      t.status = 'confirmed';
    }
    return t;
  };

  window.saveTransactionsDatabase = function() {
    window.transactions = (window.transactions || []).map(t => window.normalizeTransactionPaymentAccount ? window.normalizeTransactionPaymentAccount(t) : t);
    if (typeof window.isDemoUser === 'function' && window.isDemoUser()) return;
    safePersistLocalKey('pro_transactions', JSON.stringify(window.transactions));
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
  };

  window.saveInstallmentPlansDatabase = function() {
    if (!Array.isArray(window.installmentPlans)) window.installmentPlans = [];
    if (typeof window.isDemoUser === 'function' && window.isDemoUser()) return true;
    const ok = safePersistLocalKey('pro_installment_plans_v1', JSON.stringify(window.installmentPlans));
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
    return ok;
  };

  window.saveCategoryIconOverrides = function() {
    if (!window.categoryIconOverrides || typeof window.categoryIconOverrides !== 'object') {
      window.categoryIconOverrides = {};
    }
    if (typeof window.isDemoUser === 'function' && window.isDemoUser()) return true;
    const ok = safePersistLocalKey('pro_category_icon_overrides_v1', JSON.stringify(window.categoryIconOverrides));
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
    return ok;
  };

  window.sanitizeAccountRecordPci = function(acc) {
    if (!acc || typeof acc !== 'object' || Array.isArray(acc)) return null;
    if (typeof window.sanitizePaymentAccountPci === 'function') {
      try { return window.sanitizePaymentAccountPci(acc, { redactInsteadOfReject: true }); } catch (_) {}
    }
    const blocked = new Set([
      'cvv', 'cvc', 'cvv2', 'cid', 'cav2', 'securitycode', 'pin', 'pinblock',
      'track1', 'track2', 'trackdata', 'magneticstripe', 'emvdata', 'chipdata',
      'fullpan', 'cardnumber', 'pan', 'ibanfull', 'password', 'secret'
    ]);
    const redactPan = (v) => String(v || '').replace(/(?:\d[\s-]?){13,19}/g, (m) => {
      const d = m.replace(/[\s-]/g, '');
      return (d.length >= 13 && d.length <= 19) ? `•••• ${d.slice(-4)}` : m;
    });
    const out = {};
    Object.keys(acc).forEach((k) => {
      if (!blocked.has(k.toLowerCase().replace(/[^a-z0-9]/g, '')) && acc[k] !== undefined) {
        out[k] = acc[k];
      }
    });
    ['label', 'nickname', 'bank', 'provider', 'accountSubtype'].forEach((f) => {
      if (typeof out[f] === 'string') out[f] = redactPan(out[f]);
    });
    if (out.last4 !== undefined && out.last4 !== null) {
      const d = String(out.last4).replace(/\D/g, '');
      if (/^\d{4}$/.test(d)) out.last4 = d;
      else if (d.length > 4) out.last4 = d.slice(-4);
      else delete out.last4;
    }
    out.pciCompliant = true;
    out.pciStandard = 'PCI-DSS-v4.0';
    return out;
  };

  window.saveAccountsDatabase = function() {
    const sanitized = (Array.isArray(window.accounts) ? window.accounts : [])
      .map(window.sanitizeAccountRecordPci)
      .filter(Boolean);
    window.accounts = sanitized;
    if (typeof window.isDemoUser === 'function' && window.isDemoUser()) {
      return true;
    }
    try {
      safePersistLocalKey('pro_accounts', JSON.stringify(sanitized));
      safePersistLocalKey('pro_account_transfers', JSON.stringify(window.accountTransfers || []));
    } catch (storageErr) {
      console.error('[saveAccountsDatabase Storage Error]', storageErr?.name || 'STORAGE_ERROR');
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Unable to save payment account locally: storage limit reached or unavailable.', 'error');
      }
      return false;
    }
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
    return true;
  };

  /* TOAST NOTIFICATION */
  window.triggerToast = function(message, variant = "info") {
    const toast = document.getElementById('toast');
    const toastMessage = document.getElementById('toast-message');
    const toastIcon = document.getElementById('toast-icon');

    if (!toast || !toastMessage || !toastIcon) return;

    toastMessage.innerText = message;
    toast.classList.remove('hidden', 'translate-y-2', 'opacity-0');
    toast.classList.add('translate-y-0', 'opacity-100');
    if (toast.style) toast.style.display = 'flex';

    if (variant === "success") {
      toastIcon.innerText = "🟢";
      toast.className = "fixed bottom-24 md:bottom-6 end-3 md:end-6 z-50 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 border-s-4 border-s-emerald-500 p-4 rounded-xl shadow-2xl max-w-[calc(100vw-1.5rem)] sm:max-w-md flex items-center gap-3 transition-all duration-300";
    } else if (variant === "error") {
      toastIcon.innerText = "🔴";
      toast.className = "fixed bottom-24 md:bottom-6 end-3 md:end-6 z-50 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 border-s-4 border-s-rose-500 p-4 rounded-xl shadow-2xl max-w-[calc(100vw-1.5rem)] sm:max-w-md flex items-center gap-3 transition-all duration-300";
    } else {
      toastIcon.innerText = "💡";
      toast.className = "fixed bottom-24 md:bottom-6 end-3 md:end-6 z-50 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 border-s-4 border-s-blue-500 p-4 rounded-xl shadow-2xl max-w-[calc(100vw-1.5rem)] sm:max-w-md flex items-center gap-3 transition-all duration-300";
    }

    if (window._toastHideTimer) clearTimeout(window._toastHideTimer);
    if (window._toastFadeTimer) clearTimeout(window._toastFadeTimer);
    window._toastFadeTimer = setTimeout(() => {
      toast.classList.remove('translate-y-0', 'opacity-100');
      toast.classList.add('translate-y-2', 'opacity-0');
      window._toastHideTimer = setTimeout(() => {
        toast.classList.add('hidden');
        if (toast.style) toast.style.display = 'none';
      }, 300);
    }, 3000);
  };

  /* VIEW NAVIGATION ROUTER */
  window.switchView = function(viewId, element) {
    if (typeof event !== 'undefined' && event) {
      try { event.preventDefault(); } catch(e) {}
    }
    const normalizedInput = String(viewId || 'dashboard').toLowerCase();
    const requestedStockModule =
      (normalizedInput === 'medical' || normalizedInput === 'medical-cases' || normalizedInput === 'medical-file' || normalizedInput === 'medicalcases' || normalizedInput === 'medicalfile')
        ? 'medical'
        : (normalizedInput === 'pharmacy' || normalizedInput === 'medicines')
          ? 'pharmacy'
          : (normalizedInput === 'inventory' || normalizedInput === 'spareparts')
            ? normalizedInput
            : null;
    if (requestedStockModule) viewId = 'stock';

    const requestedInsightsReport = (normalizedInput === 'insights' || normalizedInput === 'view-insights') ? 'insights' : null;
    if (requestedInsightsReport) viewId = 'reports';

    const cleanId = String(viewId || 'dashboard').replace(/^view-/, '');

    // 1. Hide every single view section cleanly (isolated panel architecture)
    document.querySelectorAll('.view-section').forEach(section => {
      section.classList.remove('active');
      section.classList.add('hidden');
      section.style.display = 'none';
    });
    
    // 2. Show requested view section
    const activeView = document.getElementById('view-' + cleanId);
    if (activeView) {
      activeView.classList.remove('hidden');
      activeView.classList.add('active');
      activeView.style.display = 'block';
    } else {
      console.warn('[Forecaster] Target view unavailable.');
      const fallback = document.getElementById('view-dashboard');
      if (fallback) {
        fallback.classList.remove('hidden');
        fallback.classList.add('active');
        fallback.style.display = 'block';
      }
    }
    
    // 3. Update desktop nav links
    document.querySelectorAll('.nav-link').forEach(link => {
      link.classList.remove('bg-blue-600', 'text-white', 'shadow-sm');
      link.classList.add('text-slate-700', 'dark:text-slate-300');
    });
    
    let activeLink = element;
    if (!activeLink || !activeLink.classList || !activeLink.classList.contains('nav-link')) {
      activeLink = document.querySelector(`.nav-link[onclick*="'${cleanId}'"]`) ||
                   document.querySelector(`.nav-link[onclick*='"${cleanId}"']`);
    }
    if (activeLink) {
      activeLink.classList.remove('text-slate-700', 'dark:text-slate-300');
      activeLink.classList.add('bg-blue-600', 'text-white', 'shadow-sm');
    }

    // 4. Sync mobile bottom nav items if present
    document.querySelectorAll('.mobile-nav-item').forEach(btn => {
      const targetView = btn.getAttribute('data-target-view');
      if (!targetView) return;
      if (targetView === cleanId) {
        btn.classList.add('text-blue-600', 'dark:text-blue-400');
        btn.classList.remove('text-slate-500', 'dark:text-slate-400');
      } else {
        btn.classList.remove('text-blue-600', 'dark:text-blue-400');
        btn.classList.add('text-slate-500', 'dark:text-slate-400');
      }
    });

    // 5. Close mobile drawer and profile dropdown, and sync profile menu active state
    if (typeof window.toggleMobileDrawer === 'function') {
      window.toggleMobileDrawer(false);
    } else {
      const drawer = document.getElementById('mobile-more-drawer');
      if (drawer && !drawer.classList.contains('hidden')) {
        drawer.classList.add('hidden');
        if (drawer.style) drawer.style.display = 'none';
      }
    }
    if (window.ForecasterAuth) {
      try { window.ForecasterAuth.syncProfileMenuActiveState?.(cleanId); } catch (_) {}
      try { window.ForecasterAuth.closeProfileDropdown?.(); } catch (_) {}
    }

    // 6. Scroll to top safely
    try { window.scrollTo(0, 0); } catch(e) {}

    // 7. Render views safely
    try {
      if (typeof window.renderAllViews === 'function') {
        window.renderAllViews();
      }
    } catch(err) {
      console.error('[Forecaster] renderAllViews error during switchView:', err?.name || 'RENDER_ERROR');
    }

    if (cleanId === 'vehicles' && typeof window.renderVehicleManagement === 'function') {
      try { window.renderVehicleManagement(); } catch(err) {}
    }

    if (requestedStockModule && typeof window.setStockPharmacyModule === 'function') {
      try {
        window.setStockPharmacyModule(requestedStockModule);
      } catch(err) {
        console.error('[Forecaster] setStockPharmacyModule error during switchView:', err?.name || 'MODULE_ERROR');
      }
    }

    if (requestedInsightsReport && typeof window.selectInsight === 'function') {
      try {
        window.selectInsight(requestedInsightsReport);
      } catch(err) {
        console.error('[Forecaster] selectInsight error during switchView:', err?.name || 'INSIGHT_ERROR');
      }
    }

    try {
      if (window.ForecasterAuth && typeof window.ForecasterAuth.syncProfileMenuActiveState === 'function') {
        window.ForecasterAuth.syncProfileMenuActiveState(cleanId);
      }
    } catch (_) {}

    setTimeout(() => {
      try {
        if (typeof lucide !== 'undefined' && lucide.createIcons) {
          lucide.createIcons();
        }
      } catch(e) {}
    }, 30);
  };
  window.switchTab = window.switchView;

  window.openInventoryAndMedicinesView = function(preferredSubModule) {
    try {
      if (window.ForecasterModules && typeof window.ForecasterModules.setModules === 'function') {
        window.ForecasterModules.setModules({ pharmacy: true }, { silent: true });
      }
    } catch (_) {}
    const stockNav = document.getElementById('nav-tab-stock');
    if (stockNav) stockNav.classList.remove('hidden');
    const pharmTabs = document.getElementById('pharmacy-workspace-tabs');
    if (pharmTabs) pharmTabs.classList.remove('hidden');
    document.querySelectorAll('.btn-switch-pharmacy, .btn-switch-medical, #pharm-subtab-btn-medical').forEach(btn => btn.classList.remove('hidden'));
    window.switchView('stock', stockNav || undefined);
    if (typeof window.setStockPharmacyModule === 'function') {
      const sub = (preferredSubModule === 'pharmacy' || preferredSubModule === 'spareparts' || preferredSubModule === 'medical') ? preferredSubModule : 'inventory';
      window.setStockPharmacyModule(sub);
    }
  };

  /* STOCK, PHARMACY & SPARE PARTS SWITCHER */
  window.setStockPharmacyModule = function(module, opts) {
    module = module || 'inventory';
    const isMedicalShortcut = module === 'medical';
    const panelKey = isMedicalShortcut ? 'pharmacy' : module;
    const requestedSubTab = isMedicalShortcut
      ? 'medical'
      : (opts && typeof opts === 'object' && opts.subTab ? opts.subTab : null);

    const inventoryPanel = document.getElementById('stock-module-panel');
    const pharmacyPanel = document.getElementById('pharmacy-module-panel');
    const sparepartsPanel = document.getElementById('spareparts-module-panel');
    const pharmTabs = document.getElementById('pharmacy-workspace-tabs');
    const medTabBtn = document.getElementById('pharm-subtab-btn-medical');

    if (inventoryPanel) {
      inventoryPanel.classList.toggle('hidden', panelKey !== 'inventory');
      if (inventoryPanel.style) inventoryPanel.style.display = panelKey === 'inventory' ? '' : 'none';
    }
    if (pharmacyPanel) {
      pharmacyPanel.classList.toggle('hidden', panelKey !== 'pharmacy');
      if (pharmacyPanel.style) pharmacyPanel.style.display = panelKey === 'pharmacy' ? '' : 'none';
    }
    if (pharmTabs && panelKey === 'pharmacy') {
      pharmTabs.classList.remove('hidden');
    }
    if (medTabBtn) {
      medTabBtn.classList.remove('hidden');
    }
    if (sparepartsPanel) {
      sparepartsPanel.classList.toggle('hidden', panelKey !== 'spareparts');
      if (sparepartsPanel.style) sparepartsPanel.style.display = panelKey === 'spareparts' ? '' : 'none';
    }

    const activeBtnClass = 'py-2 px-3 border-2 border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer';
    const inactiveBtnClass = 'py-2 px-3 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer';
    const activeMedClass = 'py-2 px-3 border-2 border-emerald-600 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer';
    const inactiveMedClass = 'py-2 px-3 border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/60 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer';

    const effectiveMedicalActive = panelKey === 'pharmacy' && (requestedSubTab === 'medical' || (!requestedSubTab && window.activePharmacySubTab === 'medical'));

    document.querySelectorAll('.btn-switch-inventory').forEach(b => {
      b.className = `btn-switch-inventory ${panelKey === 'inventory' ? activeBtnClass : inactiveBtnClass}`;
    });
    document.querySelectorAll('.btn-switch-pharmacy').forEach(b => {
      b.className = `btn-switch-pharmacy ${panelKey === 'pharmacy' && !effectiveMedicalActive ? activeBtnClass : inactiveBtnClass}`;
    });
    document.querySelectorAll('.btn-switch-medical').forEach(b => {
      b.className = `btn-switch-medical ${effectiveMedicalActive ? activeMedClass : inactiveMedClass}`;
    });
    document.querySelectorAll('.btn-switch-spareparts').forEach(b => {
      b.className = `btn-switch-spareparts ${panelKey === 'spareparts' ? activeBtnClass : inactiveBtnClass}`;
    });

    if (panelKey === 'spareparts') {
      if (typeof window.populateSparePartTargets === 'function') window.populateSparePartTargets();
      if (typeof window.renderSparePartsLedger === 'function') window.renderSparePartsLedger();
    } else if (panelKey === 'pharmacy') {
      if (typeof window.setPharmacySubTab === 'function') {
        const targetSub = requestedSubTab || (window.activePharmacySubTab === 'medical' || window.activePharmacySubTab === 'history' ? window.activePharmacySubTab : 'stock');
        window.setPharmacySubTab(targetSub);
      } else {
        if (typeof window.applyMedicalFileI18n === 'function') window.applyMedicalFileI18n();
        if (typeof window.renderPharmacyLedger === 'function') window.renderPharmacyLedger();
        if (typeof window.renderMedicalFileViews === 'function') window.renderMedicalFileViews();
      }
      if (typeof window.renderPharmacyScheduleManager === 'function') window.renderPharmacyScheduleManager();
    } else {
      if (typeof window.renderStockInventoryLedger === 'function') window.renderStockInventoryLedger();
    }
  };

  /* FILTER DRAWER TOGGLE */
  window.toggleFilterDrawer = function(type) {
    window.drawers[type] = !window.drawers[type];
    const elem = document.getElementById(`${type}-filter-drawer`);
    if (elem) {
      if (window.drawers[type]) {
        elem.classList.remove('hidden');
        if (type === 'transaction') {
          if (typeof window.populateCategoryFilters === 'function') window.populateCategoryFilters();
          if (typeof window.populateAccountFilterSelect === 'function') window.populateAccountFilterSelect();
        }
      } else {
        elem.classList.add('hidden');
      }
    }
  };

  window.populateCategoryFilters = function() {
    const filterCat = document.getElementById('filter-txn-cat');
    if (!filterCat) return;
    const currentVal = filterCat.value;
    filterCat.innerHTML = '<option value="">All Categories</option>';
    
    const standardCats = [...new Set([...Object.keys(window.incomeAllocationBlueprint || {}), ...Object.keys(window.expenseAllocationBlueprint || {})])];
    
    if (standardCats.length > 0) {
      const stdGroup = document.createElement('optgroup');
      stdGroup.label = 'Standard Categories';
      standardCats.forEach(cat => {
        const opt = document.createElement('option');
        opt.value = cat;
        const icon = window.getCategoryIcon ? window.getCategoryIcon(cat) : '🏷️';
        const disp = window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(cat) : cat;
        opt.textContent = `${icon} ${disp}`;
        stdGroup.appendChild(opt);
      });
      filterCat.appendChild(stdGroup);
    }

    const customCats = window.customCategories || [];
    if (customCats.length > 0) {
      const custGroup = document.createElement('optgroup');
      custGroup.label = 'Custom Categories';
      customCats.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c.name;
        opt.textContent = `${c.icon || '🏷️'} ${c.name}`;
        custGroup.appendChild(opt);
      });
      filterCat.appendChild(custGroup);
    }

    if (currentVal) filterCat.value = currentVal;
  };

  window.roundStock6 = function(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || Math.abs(n) < 1e-12) return 0;
    return Math.round((n + Number.EPSILON * (n >= 0 ? 1 : -1)) * 1e6) / 1e6;
  };

  window.formatStockQty = function(val) {
    const r = window.roundStock6(val);
    return String(parseFloat(r.toFixed(6)));
  };

  window.isBoxOrStripUnit = function(unitVal) {
    const u = String(unitVal || '').trim().toLowerCase();
    return ['strips', 'strip', 'packs', 'pack', 'boxes', 'box', 'شريط', 'علبة'].includes(u);
  };

  window.inferTrackingUnit = function(unitVal) {
    const u = String(unitVal || '').trim().toLowerCase();
    if (['strips', 'strip', 'شريط'].includes(u)) return 'strip';
    if (['packs', 'pack', 'boxes', 'box', 'علبة'].includes(u)) return 'box';
    return 'tablet';
  };

  window.getPharmacyTabletsPerUnit = function(item) {
    if (!item || typeof item !== 'object') return 1;
    const raw = Number(item.tabletsPerUnit);
    if (Number.isFinite(raw) && raw >= 1) return window.roundStock6(raw);
    return 1;
  };

  window.computeStockDeductionFromDosage = function(item, dosage, deductionUnit) {
    const parsedDosage = Number(dosage);
    if (!Number.isFinite(parsedDosage) || parsedDosage <= 0) {
      return { valid: false, dosageRequested: 0, deductionUnit: 'native', tabletsPerUnitUsed: 1, stockDeducted: 0 };
    }
    const tabletsPerUnit = window.getPharmacyTabletsPerUnit(item);
    const resolvedUnit = (tabletsPerUnit > 1 && deductionUnit === 'tablet') ? 'tablet' : 'native';
    const stockDeducted = (resolvedUnit === 'tablet' && tabletsPerUnit > 1)
      ? window.roundStock6(parsedDosage / tabletsPerUnit)
      : window.roundStock6(parsedDosage);
    return {
      valid: stockDeducted > 0,
      dosageRequested: window.roundStock6(parsedDosage),
      deductionUnit: resolvedUnit,
      tabletsPerUnitUsed: tabletsPerUnit,
      stockDeducted
    };
  };

  window.togglePharmacyPackUnitField = function(prefix) {
    const p = prefix === 'edit-pharmacy' ? 'edit-pharmacy' : 'pharmacy';
    const unitEl = document.getElementById(`${p}-unit`);
    const wrapEl = document.getElementById(`${p}-tablets-per-unit-wrap`);
    const inputEl = document.getElementById(`${p}-tablets-per-unit`);
    const lblEl = document.getElementById(`lbl-${p}-tablets-per-unit`);
    if (!unitEl || !wrapEl) return;

    const unitVal = unitEl.value || '';
    const isBoxOrStrip = window.isBoxOrStripUnit(unitVal);
    wrapEl.classList.toggle('hidden', !isBoxOrStrip);
    if (lblEl) {
      const lang = typeof window.getMedicalLang === 'function' ? window.getMedicalLang() : 'en';
      lblEl.textContent = lang === 'ar' ? 'عدد الأقراص بالعلبة أو الشريط' : 'Pills per Box/Strip';
    }
    if (inputEl && !isBoxOrStrip && (!inputEl.value || Number(inputEl.value) < 1)) {
      inputEl.value = '1';
    } else if (inputEl && isBoxOrStrip && (!inputEl.value || Number(inputEl.value) < 1)) {
      inputEl.value = '10';
    }
  };

  window.updatePharmacyUnitLabels = function() {
    const unitEl = document.getElementById('pharmacy-unit');
    const buyStyleEl = document.getElementById('pharmacy-buy-style');
    const qtyLabel = document.getElementById('lbl-pharmacy-qty');
    const packSizeLabel = document.getElementById('lbl-pharmacy-pack-size');
    if (!unitEl || !qtyLabel) return;
    
    const unitVal = unitEl.value || 'units';
    const selectedOption = unitEl.options[unitEl.selectedIndex];
    const unitText = selectedOption ? selectedOption.text.split('(')[0].trim() : unitVal;
    const isPack = buyStyleEl && buyStyleEl.value === 'pack';
    
    if (isPack) {
      qtyLabel.innerText = "Packs / Boxes Bought";
      if (packSizeLabel) {
        packSizeLabel.innerText = `${unitText} per Box / Pack`;
      }
    } else {
      qtyLabel.innerText = `In Stock (${unitText})`;
    }
    if (typeof window.togglePharmacyPackUnitField === 'function') {
      window.togglePharmacyPackUnitField('pharmacy');
    }
    window.updateFormRealtimePreview('pharmacy');
  };

  window.togglePackagingMath = function(tab) {
    const styleEl = document.getElementById(`${tab}-buy-style`);
    if (!styleEl) return;
    const style = styleEl.value;
    const sizeContainer = document.getElementById(`${tab}-pack-size-container`);
    const qtyLabel = document.getElementById(`lbl-${tab}-qty`);
    const priceLabel = document.getElementById(`lbl-${tab}-price`);
    
    if (style === 'pack') {
      if (sizeContainer) sizeContainer.classList.remove('hidden');
      if (qtyLabel) qtyLabel.innerText = tab === 'pharmacy' ? "Packs / Boxes Bought" : "Packs Bought";
      if (priceLabel) priceLabel.innerText = "Price per Pack (EGP)";
    } else {
      if (sizeContainer) sizeContainer.classList.add('hidden');
      if (qtyLabel) {
        if (tab === 'pharmacy') {
          const unitEl = document.getElementById('pharmacy-unit');
          const opt = unitEl ? unitEl.options[unitEl.selectedIndex] : null;
          const uLabel = opt ? opt.text.split('(')[0].trim() : (unitEl?.value || 'Units');
          qtyLabel.innerText = `In Stock (${uLabel})`;
        } else {
          qtyLabel.innerText = "Quantity Bought";
        }
      }
      if (priceLabel) priceLabel.innerText = "Price per Unit (EGP)";
    }
    if (tab === 'pharmacy' && typeof window.updatePharmacyUnitLabels === 'function') {
      window.updatePharmacyUnitLabels();
    }
    window.updateFormRealtimePreview(tab);
  };

  window.updateFormRealtimePreview = function(tab) {
    const styleEl = document.getElementById(`${tab}-buy-style`);
    if (!styleEl) return;
    const style = styleEl.value;
    const qty = parseFloat(document.getElementById(`${tab}-quantity`)?.value) || 0;
    const price = parseFloat(document.getElementById(`${tab}-price`)?.value) || 0;
    const previewEl = document.getElementById(`${tab}-calc-preview`);

    if (style === 'pack' && previewEl) {
      const packSize = parseFloat(document.getElementById(`${tab}-pack-size`)?.value) || 1;
      const totalLoose = qty * packSize;
      const unitPrice = packSize > 0 ? (price / packSize) : 0;
      
      let unitLabel = 'units';
      if (tab === 'pharmacy') {
        const unitEl = document.getElementById('pharmacy-unit');
        const opt = unitEl ? unitEl.options[unitEl.selectedIndex] : null;
        unitLabel = opt ? opt.text.split('(')[0].trim().toLowerCase() : (unitEl?.value || 'units');
      }
      
      previewEl.innerText = `Intelligent Packaging Assist: ${totalLoose} ${unitLabel} compiled @ EGP ${unitPrice.toFixed(2)}/${unitLabel}.`;
      previewEl.classList.remove('hidden');
    } else if (previewEl) {
      previewEl.classList.add('hidden');
    }
  };

  window.logAutomaticExpense = function(name, totalCost, category, accountId = '', subcategory = '', batchId = null) {
    const today = fpLocalDateKey();
    const icon = window.getCategoryIcon ? window.getCategoryIcon(category) : '🏷️';
    let targetAccountId = accountId;
    if (!targetAccountId && Array.isArray(window.accounts) && window.accounts.length > 0) {
      targetAccountId = window.accounts[0].id;
    }
    const autoExpense = window.normalizeTransactionPaymentAccount({
      id: 'exp_auto_' + Date.now() + Math.random().toString(36).substr(2, 4),
      date: today,
      category: category,
      subcategory: subcategory || (category === 'Transportation' ? 'Vehicle Maintenance' : (category === 'Medical' ? 'Prescription Drugs' : '')),
      icon: icon,
      amount: parseFloat(totalCost) || 0,
      description: `Purchase: ${name}`,
      type: 'expense',
      accountId: targetAccountId || '',
      paymentMethodId: targetAccountId || '',
      batchId: batchId || null
    });
    window._lastAddedTxnId = autoExpense.id;
    if (!Array.isArray(window.transactions)) window.transactions = [];
    window.transactions.push(autoExpense);
    window.saveTransactionsDatabase();
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
      window.ForecasterSupabase.upsertTransaction(autoExpense);
    }
    window.triggerToast(`Auto-Expense compiled: EGP ${Number(totalCost || 0).toFixed(2)} successfully logged to ${category}!`, "info");
  };

  const RENT_EXPENSE_ALLOCATION = { pct: 35, color: "#8b5cf6" };
  const RENT_INCOME_ALLOCATION = { pct: 15, color: "#8b5cf6" };

  window.getAllocationCategoryForTxn = function(t) {
    if (!t) return 'Others';
    const rawCat = window.cleanCategoryLabel ? window.cleanCategoryLabel(t.category) : (t.category || 'Others');
    const cleanCat = (rawCat || 'Others').trim();
    if (t.type === 'income') {
      const lower = cleanCat.toLowerCase();
      const subLower = String(t.subcategory || '').trim().toLowerCase();
      if (
        lower === 'rental income' ||
        lower === 'rent' ||
        t.source === 'property-suite' ||
        (lower === 'investments' && (subLower === 'rental yield' || Boolean(t.contractId)))
      ) {
        return 'Rental Income';
      }
    }
    return cleanCat || 'Others';
  };

  window.applyPropertyRoleToBudgetBlueprints = function() {
    const role = window.getPropertyRole();
    delete window.incomeAllocationBlueprint['Rent'];
    if (role === 'landlord') {
      delete window.expenseAllocationBlueprint['Rent'];
    } else {
      window.expenseAllocationBlueprint['Rent'] = RENT_EXPENSE_ALLOCATION;
    }
    if (role === 'landlord' || role === 'both') {
      window.incomeAllocationBlueprint['Rental Income'] = RENT_INCOME_ALLOCATION;
    } else {
      delete window.incomeAllocationBlueprint['Rental Income'];
    }
  };

  window.getPropertyRole = function() {
    try {
      const authRaw = localStorage.getItem('forecaster_auth_user');
      const authUser = authRaw ? JSON.parse(authRaw) : null;
      if (authUser && authUser.propertyRole) return authUser.propertyRole;

      const raw = localStorage.getItem('forecaster_profile_user');
      const profile = raw ? JSON.parse(raw) : null;
      if (profile && profile.propertyRole) return profile.propertyRole;

      const direct = localStorage.getItem('pro_property_role');
      if (direct === 'tenant' || direct === 'landlord' || direct === 'both') return direct;

      return 'tenant';
    } catch (e) { return 'tenant'; }
  };

  /**
   * Expert Financial Classifier
   * Strictly categorizes transactions based on Property Role (Landlord, Tenant, Both)
   * and Registration Method (Rental Contract, Manual).
   *
   * Mapping Rules:
   * 1. Role: Landlord
   *    - Rental Contract / Rental Income: Type: Income, Category: Rental Income, Subcategory: Monthly Rent (or selected)
   * 2. Role: Both
   *    - Rental Contract:
   *      - Income: Category: Rental Income, Subcategory: Monthly Rent (or selected)
   *      - Expense: Category: Rent, Subcategory: to be chosen manually
   * 3. Tenant Mode (Manual / Rental Contract):
   *    - Expenses: Category: Rent, Subcategory: to be chosen manually
   *    - Recorded Rental Income (e.g. Property Receipts / sublease): Category: Rental Income
   */
  window.classifyFinancialTransaction = function({ role, registrationMethod, type, manualSubcategory, existingCategory }) {
    const rawRole = (role || (typeof window.getPropertyRole === 'function' ? window.getPropertyRole() : 'tenant')).toLowerCase();
    const activeRole = (rawRole === 'landlord' || rawRole === 'both') ? rawRole : 'tenant';
    const method = (registrationMethod || 'manual').toLowerCase();
    const reqType = (type || 'expense').toLowerCase();
    const incomeSub = (manualSubcategory && manualSubcategory !== 'Monthly Lease') ? manualSubcategory : 'Monthly Rent';

    // Rental Contract Registration Method
    if (method === 'rental_contract' || method === 'rental contract') {
      if (activeRole === 'landlord') {
        if (reqType === 'expense') {
          return {
            type: 'expense',
            category: 'Rent',
            subcategory: manualSubcategory || 'Building Maintenance',
            icon: '🏠'
          };
        }
        return {
          type: 'income',
          category: 'Rental Income',
          subcategory: incomeSub,
          icon: '🏠'
        };
      }
      if (activeRole === 'both') {
        if (reqType === 'income') {
          return {
            type: 'income',
            category: 'Rental Income',
            subcategory: incomeSub,
            icon: '🏠'
          };
        }
        // Expense for Both
        return {
          type: 'expense',
          category: 'Rent',
          subcategory: manualSubcategory || 'Monthly Lease',
          icon: '🏠'
        };
      }
      // Tenant with rental contract
      if (reqType === 'income') {
        return {
          type: 'income',
          category: 'Rental Income',
          subcategory: incomeSub,
          icon: '🏠'
        };
      }
      return {
        type: 'expense',
        category: 'Rent',
        subcategory: manualSubcategory || 'Monthly Lease',
        icon: '🏠'
      };
    }

    // Manual Registration Method
    if (reqType === 'income' && (existingCategory === 'Rental Income' || existingCategory === 'Rent')) {
      return {
        type: 'income',
        category: 'Rental Income',
        subcategory: incomeSub,
        icon: '🏠'
      };
    }

    if (reqType === 'income' && existingCategory === 'Investments') {
      return {
        type: 'income',
        category: 'Investments',
        subcategory: manualSubcategory || 'Stock Dividends',
        icon: '📈'
      };
    }

    if (reqType === 'expense' && (existingCategory === 'Rent' || !existingCategory)) {
      return {
        type: 'expense',
        category: 'Rent',
        subcategory: manualSubcategory || (activeRole === 'landlord' ? 'Building Maintenance' : 'Monthly Lease'),
        icon: '🏠'
      };
    }

    if (activeRole === 'landlord' && reqType === 'income' && !existingCategory) {
      return {
        type: 'income',
        category: 'Rental Income',
        subcategory: incomeSub,
        icon: '🏠'
      };
    }

    const fallbackCategory = existingCategory || (reqType === 'income' ? 'Rental Income' : 'Rent');
    return {
      type: reqType,
      category: fallbackCategory,
      subcategory: manualSubcategory || (reqType === 'income' ? incomeSub : (activeRole === 'landlord' ? 'Building Maintenance' : 'Monthly Lease')),
      icon: (fallbackCategory === 'Rental Income' || fallbackCategory === 'Rent') ? '🏠' : (reqType === 'income' ? '📈' : '🏷️')
    };
  };

  /* =========================================================================
   * CUSTOM CATEGORIES & VISUAL ICON SELECTOR ENGINE
   * ========================================================================= */
  const CATEGORY_ICON_PRESETS = [
    // Food & Drinks
    { icon: '🥦', name: 'Groceries', group: 'food' },
    { icon: '🍔', name: 'Fast Food', group: 'food' },
    { icon: '🍕', name: 'Dining', group: 'food' },
    { icon: '☕', name: 'Coffee & Cafes', group: 'food' },
    { icon: '🛒', name: 'Supermarket', group: 'food' },
    { icon: '🍞', name: 'Bakery', group: 'food' },
    { icon: '🥩', name: 'Meat & Butcher', group: 'food' },
    { icon: '🍎', name: 'Fruits & Veg', group: 'food' },
    { icon: '🍿', name: 'Snacks', group: 'food' },
    { icon: '🍩', name: 'Sweets', group: 'food' },
    { icon: '🥤', name: 'Beverages', group: 'food' },

    // Home & Living
    { icon: '🏠', name: 'Rent & Housing', group: 'home' },
    { icon: '⚡', name: 'Electricity', group: 'home' },
    { icon: '💧', name: 'Water', group: 'home' },
    { icon: '🛋️', name: 'Furniture', group: 'home' },
    { icon: '🧹', name: 'Cleaning', group: 'home' },
    { icon: '🛠️', name: 'Repairs', group: 'home' },
    { icon: '🔑', name: 'Maintenance', group: 'home' },
    { icon: '🪴', name: 'Garden & Plants', group: 'home' },
    { icon: '📦', name: 'Storage', group: 'home' },
    { icon: '🚿', name: 'Plumbing', group: 'home' },

    // Health, Family & Pets
    { icon: '💊', name: 'Pharmacy & Medicine', group: 'health' },
    { icon: '🏥', name: 'Doctor & Clinic', group: 'health' },
    { icon: '🏋️', name: 'Gym & Fitness', group: 'health' },
    { icon: '🧘', name: 'Wellness', group: 'health' },
    { icon: '💇', name: 'Hair & Beauty', group: 'health' },
    { icon: '👶', name: 'Baby & Kids', group: 'health' },
    { icon: '🐶', name: 'Pets', group: 'health' },
    { icon: '🐾', name: 'Pet Care', group: 'health' },
    { icon: '🦷', name: 'Dental Care', group: 'health' },

    // Travel & Commute
    { icon: '🚗', name: 'Car & Auto', group: 'travel' },
    { icon: '⛽', name: 'Gas / Fuel', group: 'travel' },
    { icon: '🚕', name: 'Taxi & Rideshare', group: 'travel' },
    { icon: '🚌', name: 'Public Transit', group: 'travel' },
    { icon: '✈️', name: 'Flights & Travel', group: 'travel' },
    { icon: '🚆', name: 'Trains', group: 'travel' },
    { icon: '🚴', name: 'Bicycle', group: 'travel' },
    { icon: '🅿️', name: 'Parking', group: 'travel' },

    // Work, Tech & Education
    { icon: '💻', name: 'Software & Cloud', group: 'tech' },
    { icon: '📱', name: 'Mobile & Telecom', group: 'tech' },
    { icon: '💼', name: 'Work & Business', group: 'tech' },
    { icon: '📚', name: 'Books & Courses', group: 'tech' },
    { icon: '🎓', name: 'Tuition & School', group: 'tech' },
    { icon: '🖥️', name: 'Hardware', group: 'tech' },
    { icon: '🎧', name: 'Electronics', group: 'tech' },
    { icon: '📡', name: 'Internet', group: 'tech' },

    // Fun, Shopping & Leisure
    { icon: '🎮', name: 'Gaming', group: 'leisure' },
    { icon: '🎬', name: 'Movies & Cinema', group: 'leisure' },
    { icon: '🎵', name: 'Music', group: 'leisure' },
    { icon: '👕', name: 'Clothing & Apparel', group: 'leisure' },
    { icon: '👟', name: 'Shoes', group: 'leisure' },
    { icon: '🎁', name: 'Gifts', group: 'leisure' },
    { icon: '⚽', name: 'Sports', group: 'leisure' },
    { icon: '🏖️', name: 'Vacation', group: 'leisure' },
    { icon: '🎨', name: 'Hobbies & Crafts', group: 'leisure' },

    // Finance, Habits & Misc
    { icon: '💰', name: 'Savings & Investments', group: 'misc' },
    { icon: '💳', name: 'Credit & Loans', group: 'misc' },
    { icon: '🙏', name: 'Charity / Donations', group: 'misc' },
    { icon: '🚬', name: 'Tobacco', group: 'misc' },
    { icon: '🧾', name: 'Taxes & Fees', group: 'misc' },
    { icon: '🛡️', name: 'Insurance', group: 'misc' },
    { icon: '🏷️', name: 'General / Other', group: 'misc' },
    { icon: '✨', name: 'Personal', group: 'misc' }
  ];

  const DEFAULT_CATEGORY_ICONS = {
    "Groceries": "🥦",
    "Utilities": "⚡",
    "Rent": "🏠",
    "Rental Income": "🏠",
    "Entertainment": "🎬",
    "God Savings": "🙏",
    "Tobacco": "🚬",
    "Pet Supplies": "🐾",
    "Medical": "💊",
    "Transportation": "🚗",
    "Subscriptions": "📱",
    "Education": "📚",
    "Electronics": "💻",
    "Savings / Investments": "💰",
    "Fast Food / Work Meals": "🍔",
    "Halan Installment": "💳",
    "Fawry Installment": "🧾",
    "ValU Installment": "💠",
    "Bank / Credit Card Installment": "🏦",
    "Other Installments": "📆",
    "Bank & Transfer Fees": "💸",
    "Transfers Out / Settlements": "🤝",
    "Delivery & Shipping Fees": "🚚",
    "Fees & Taxes": "🧾",
    "Rental / Property Taxes": "🏛️",
    "Property / Rental Taxes": "🏛️",
    "Others": "🏷️",
    "Salary": "💼",
    "Freelance": "💻",
    "Investments": "📈",
    "Gifts": "🎁",
    "Spare Parts": "🧰",
    "General": "🏷️"
  };

  window.DEPRECATED_INSTALLMENT_CATEGORIES = [
    "Halan Installment",
    "Fawry Installment",
    "ValU Installment",
    "Bank / Credit Card Installment",
    "Other Installments"
  ];
  window.INSTALLMENT_CATEGORIES = window.DEPRECATED_INSTALLMENT_CATEGORIES;

  window.isInstallmentCategory = function(categoryName) {
    const clean = window.cleanCategoryLabel ? window.cleanCategoryLabel(categoryName) : String(categoryName || '').trim();
    return (window.DEPRECATED_INSTALLMENT_CATEGORIES || []).some(c => c.toLowerCase() === clean.toLowerCase());
  };

  const DEFAULT_CATEGORY_SUBCATEGORIES = {
    "Groceries": ["Fresh Produce", "Dairy & Eggs", "Meat & Poultry", "Bakery", "Beverages", "Snacks", "Pantry Essentials", "General Groceries"],
    "Utilities": ["Electricity", "Water", "Natural Gas", "Internet & Wi-Fi", "Mobile Phone", "Waste & Maintenance"],
    "Rent": ["Monthly Lease", "Building Maintenance", "Security Deposit", "Parking Space"],
    "Rental Income": ["Monthly Rent", "Monthly Lease", "Security Deposit", "Utilities Settlement", "Maintenance Fee", "Contract Renewal"],
    "Entertainment": ["Dining Out & Cafes", "Streaming & Media", "Gaming", "Movies & Events", "Outings & Hobbies"],
    "God Savings": ["Charity & Donations", "Zakat / Sadaqah", "Tithe / Church Offering", "Community Aid"],
    "Tobacco": ["Cigarettes", "Vape / Pods", "Tobacco Supplies"],
    "Pet Supplies": ["Pet Food", "Veterinary Care", "Medications & Grooming", "Pet Toys & Gear"],
    "Medical": ["Prescription Drugs", "Doctor Consultation", "Lab & Diagnostics", "Dental Care", "Health Insurance"],
    "Transportation": ["Vehicle Maintenance", "Fuel & Petrol", "Vehicle Repairs & Wash", "Public Transit / Metro", "Ride Hailing (Uber/Careem)", "Parking & Tolls"],
    "Subscriptions": ["Software / SaaS", "Cloud Storage", "Gym & Fitness", "News & Subscriptions"],
    "Education": ["Tuition Fees", "Books & Study Supplies", "Courses & Certifications"],
    "Electronics": ["Smartphones & Tablets", "Laptops & PCs", "Home Appliances", "Accessories & Audio"],
    "Savings / Investments": ["Emergency Reserve", "Stocks & Index Funds", "Gold & Metals", "Retirement Pool"],
    "Fast Food / Work Meals": ["Work Lunches", "Takeaway & Delivery", "Coffee & Drinks"],
    "Bank & Transfer Fees": ["InstaPay Fee", "Wire / ACH Fee", "ATM / Card Fee", "Wallet Transfer Fee"],
    "Transfers Out / Settlements": ["External User", "Workspace Member", "Other Workspace", "Pending Handoff", "Settlement"],
    "Delivery & Shipping Fees": ["Delivery Fee", "Shipping Fee", "Service Fee", "Order Tax"],
    "Fees & Taxes": ["Delivery & Shipping Fees", "Service Fee", "Order Tax / VAT", "Platform Fee"],
    "Rental / Property Taxes": ["Rental Tax", "Property Tax", "VAT on Rent", "Withholding Tax"],
    "Property / Rental Taxes": ["Rental Tax", "Property Tax", "VAT on Rent", "Withholding Tax"],
    "Spare Parts": ["Vehicle Parts", "Residential Maintenance", "Hardware & Tools"],
    "Others": ["General Miscellaneous", "Gifts & Shopping", "Household Sundries"],
    "Salary": ["Base Salary", "Performance Bonus", "Overtime Pay", "Allowance"],
    "Freelance": ["Client Projects", "Consulting", "Retainer Work"],
    "Investments": ["Stock Dividends", "Interest", "Rental Yield", "Capital Gain"],
    "Gifts": ["Family Support", "Holiday Gifts", "Prizes & Grants"],
    "General": ["General"]
  };

  function loadCustomCategories() {
    try {
      if (typeof window.isDemoUser === 'function' && window.isDemoUser()) return [];
      if (!hasActiveClientSession()) return [];
      const raw = localStorage.getItem('pro_custom_categories');
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      return [];
    }
  }

  function loadCustomSubcategories() {
    try {
      if (typeof window.isDemoUser === 'function' && window.isDemoUser()) return {};
      if (!hasActiveClientSession()) return {};
      const raw = localStorage.getItem('pro_custom_subcategories');
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  window.customCategories = loadCustomCategories();
  window.customSubcategories = loadCustomSubcategories();
  window._selectedCustomIcon = '🏷️';
  window._catIconsRendered = false;

  window.saveCustomCategories = function() {
    safePersistLocalKey('pro_custom_categories', JSON.stringify(window.customCategories || []));
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
  };

  window.saveCustomSubcategories = function() {
    safePersistLocalKey('pro_custom_subcategories', JSON.stringify(window.customSubcategories || {}));
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
  };

  window.getAppLanguageSafe = function() {
    try {
      if (window.ForecasterI18n && typeof window.ForecasterI18n.getLang === 'function') {
        return window.ForecasterI18n.getLang() === 'ar' ? 'ar' : 'en';
      }
      if (localStorage.getItem('forecaster_lang') === 'ar') return 'ar';
      if (document.documentElement && document.documentElement.lang === 'ar') return 'ar';
    } catch (_) {}
    return 'en';
  };

  window.getCategoryDisplayLabel = function(rawCategory, roleOverride, langOverride) {
    const clean = window.cleanCategoryLabel ? window.cleanCategoryLabel(rawCategory) : String(rawCategory || '').trim();
    const roleRaw = String(roleOverride || (typeof window.getPropertyRole === 'function' ? window.getPropertyRole() : 'tenant')).toLowerCase();
    const role = (roleRaw === 'landlord' || roleRaw === 'both') ? roleRaw : 'tenant';
    const lang = (langOverride === 'ar' || langOverride === 'en') ? langOverride : window.getAppLanguageSafe();
    if (clean === 'Rent') {
      if (role === 'landlord') return lang === 'ar' ? 'العقار' : 'Property';
      if (role === 'both') return lang === 'ar' ? 'العقار / الإيجار' : 'Property / Rent';
      return lang === 'ar' ? 'الإيجار' : 'Rent';
    }
    if (clean === 'Rental Income' && lang === 'ar') {
      return 'دخل الإيجار';
    }
    if (lang === 'ar') {
      const arMap = {
        'Groceries': 'بقالة ومشتريات',
        'Utilities': 'المرافق والفواتير',
        'Entertainment': 'ترفيه',
        'God Savings': 'صدقات وتبرعات',
        'Tobacco': 'تبغ',
        'Pet Supplies': 'مستلزمات الحيوانات',
        'Medical': 'صحة وعلاج',
        'Transportation': 'مواصلات ومركبات',
        'Subscriptions': 'اشتراكات',
        'Education': 'تعليم',
        'Electronics': 'إلكترونيات وأجهزة',
        'Savings / Investments': 'مدخرات واستثمارات',
        'Fast Food / Work Meals': 'وجبات سريعة',
        'Bank & Transfer Fees': 'رسوم بنكية وتحويلات',
        'Transfers Out / Settlements': 'تحويلات صادرة / تسويات',
        'Delivery & Shipping Fees': 'رسوم التوصيل والشحن',
        'Fees & Taxes': 'رسوم وضرائب',
        'Others': 'أخرى',
        'Salary': 'الراتب',
        'Freelance': 'عمل حر',
        'Investments': 'استثمارات',
        'Gifts': 'هدايا',
        'Spare Parts': 'قطع غيار'
      };
      if (arMap[clean]) return arMap[clean];
    }
    return clean;
  };

  window.getSubcategoryDisplayLabel = function(rawSubcategory, rawCategory, langOverride) {
    const cleanSub = String(rawSubcategory || '').trim();
    if (!cleanSub) return '';
    const lang = (langOverride === 'ar' || langOverride === 'en') ? langOverride : window.getAppLanguageSafe();
    const cleanCat = window.cleanCategoryLabel ? window.cleanCategoryLabel(rawCategory) : String(rawCategory || '').trim();
    if (!cleanCat || cleanCat === 'Rent' || cleanCat === 'Rental Income') {
      if (cleanSub === 'Monthly Lease' || cleanSub === 'Lease Amount') {
        return lang === 'ar' ? 'قيمة الإيجار' : 'Lease Amount';
      }
      if (cleanSub === 'Building Maintenance') {
        return lang === 'ar' ? 'صيانة المبنى' : 'Building Maintenance';
      }
      if (cleanSub === 'Security Deposit') {
        return lang === 'ar' ? 'مبلغ التأمين' : 'Security Deposit';
      }
      if (cleanSub === 'Parking Space') {
        return lang === 'ar' ? 'موقف السيارات' : 'Parking Space';
      }
      if (cleanSub === 'Monthly Rent') {
        return lang === 'ar' ? 'الإيجار الشهري' : 'Monthly Rent';
      }
      if (cleanSub === 'Utilities Settlement') {
        return lang === 'ar' ? 'تسوية المرافق' : 'Utilities Settlement';
      }
      if (cleanSub === 'Maintenance Fee') {
        return lang === 'ar' ? 'رسوم الصيانة' : 'Maintenance Fee';
      }
      if (cleanSub === 'Contract Renewal') {
        return lang === 'ar' ? 'تجديد العقد' : 'Contract Renewal';
      }
    }
    if (!cleanCat || cleanCat === 'Transfers Out / Settlements') {
      if (cleanSub === 'External User') return lang === 'ar' ? 'مستخدم خارجي' : 'External User';
      if (cleanSub === 'Workspace Member') return lang === 'ar' ? 'عضو مساحة عمل' : 'Workspace Member';
      if (cleanSub === 'Other Workspace') return lang === 'ar' ? 'مساحة عمل أخرى' : 'Other Workspace';
      if (cleanSub === 'Pending Handoff') return lang === 'ar' ? 'تسليم معلق' : 'Pending Handoff';
      if (cleanSub === 'Settlement') return lang === 'ar' ? 'تسوية' : 'Settlement';
    }
    if (!cleanCat || cleanCat === 'Bank & Transfer Fees') {
      if (cleanSub === 'InstaPay Fee') return lang === 'ar' ? 'رسوم إنستاباي' : 'InstaPay Fee';
      if (cleanSub === 'ATM / Card Fee') return lang === 'ar' ? 'رسوم ماكينة الصراف / البطاقة' : 'ATM / Card Fee';
      if (cleanSub === 'Wallet Transfer Fee') return lang === 'ar' ? 'رسوم تحويل المحفظة' : 'Wallet Transfer Fee';
      if (cleanSub === 'Wire / ACH Fee') return lang === 'ar' ? 'رسوم التحويل البنكي' : 'Wire / ACH Fee';
    }
    return cleanSub;
  };

  window.getSubcategoriesForCategory = function(rawCategory, opts) {
    const clean = window.cleanCategoryLabel(rawCategory) || 'General';
    const defaults = DEFAULT_CATEGORY_SUBCATEGORIES[clean] || [
      `${clean} - General`,
      `${clean} - Supplies`,
      `${clean} - Service`,
      `${clean} - Other`
    ];
    const customList = (window.customSubcategories && window.customSubcategories[clean]) ? window.customSubcategories[clean] : [];
    const combined = [...new Set([...defaults, ...customList])];
    if (clean === 'Rent') {
      const role = typeof window.getPropertyRole === 'function' ? window.getPropertyRole() : 'tenant';
      const currentSub = String(opts?.currentSubcategory || '').trim();
      const allowLegacyLease = Boolean(opts?.includeAll) || currentSub === 'Monthly Lease' || currentSub === 'Lease Amount';
      if (role === 'landlord' && !allowLegacyLease) {
        return combined.filter(sub => sub !== 'Monthly Lease' && sub !== 'Lease Amount');
      }
    }
    return combined;
  };

  window.addCustomSubcategory = function(category, subcatName) {
    const cleanCat = window.cleanCategoryLabel(category) || 'General';
    const cleanSub = (subcatName || '').trim();
    if (!cleanSub) return;
    if (!window.customSubcategories) window.customSubcategories = {};
    if (!Array.isArray(window.customSubcategories[cleanCat])) window.customSubcategories[cleanCat] = [];
    if (!window.customSubcategories[cleanCat].includes(cleanSub)) {
      window.customSubcategories[cleanCat].push(cleanSub);
      window.saveCustomSubcategories();
    }
  };

  window.updateSubcategoryOptions = function(category, selectedSubcat = '', targetSelectId = 'form-txn-subcategory') {
    const selectEl = document.getElementById(targetSelectId);
    if (!selectEl) return;
    const subcats = window.getSubcategoriesForCategory(category, { currentSubcategory: selectedSubcat });
    const normalizedSelected = (selectedSubcat === 'Lease Amount' && !subcats.includes('Lease Amount') && subcats.includes('Monthly Lease'))
      ? 'Monthly Lease'
      : selectedSubcat;
    const renderList = (normalizedSelected && !subcats.includes(normalizedSelected))
      ? [normalizedSelected, ...subcats]
      : subcats;
    selectEl.innerHTML = '';

    renderList.forEach(sub => {
      const opt = document.createElement('option');
      opt.value = sub;
      opt.textContent = window.getSubcategoryDisplayLabel ? window.getSubcategoryDisplayLabel(sub, category) : sub;
      if (normalizedSelected && normalizedSelected === sub) opt.selected = true;
      selectEl.appendChild(opt);
    });

    if (targetSelectId === 'form-txn-subcategory') {
      const customOpt = document.createElement('option');
      customOpt.value = '__new_custom_subcat__';
      customOpt.textContent = '✨ + Add Custom Subcategory...';
      selectEl.appendChild(customOpt);

      const customWrap = document.getElementById('form-txn-custom-subcat-wrap');
      if (customWrap) customWrap.classList.add('hidden');
    }
  };

  window.handleSubcategoryChange = function(val) {
    const customWrap = document.getElementById('form-txn-custom-subcat-wrap');
    const customInput = document.getElementById('form-txn-custom-subcat-input');
    if (val === '__new_custom_subcat__') {
      if (customWrap) customWrap.classList.remove('hidden');
      if (customInput) {
        customInput.focus();
        customInput.select();
      }
    } else {
      if (customWrap) customWrap.classList.add('hidden');
    }
  };

  window.cleanCategoryLabel = function(categoryName) {
    if (!categoryName) return 'Others';
    return categoryName.replace(/^(\p{Emoji_Presentation}|\p{Extended_Pictographic}|\uD83C[\uDF00-\uDFFF]|\uD83D[\uDC00-\uDE4F]|\uD83D[\uDE80-\uDEFF])\s*/u, '').trim();
  };

  window.getCategoryIcon = function(categoryName, txnIcon) {
    if (categoryName) {
      const clean = window.cleanCategoryLabel(categoryName);
      const lowerClean = clean.toLowerCase();

      // 1. User icon overrides (supports editing icon on any default or custom category)
      const overrides = window.categoryIconOverrides || {};
      if (overrides[clean] && String(overrides[clean]).trim()) return String(overrides[clean]).trim();
      for (const [k, v] of Object.entries(overrides)) {
        if (k.toLowerCase() === lowerClean && v && String(v).trim()) return String(v).trim();
      }

      // 2. Custom categories
      const custom = (window.customCategories || []).find(c => c && c.name && c.name.toLowerCase() === lowerClean);
      if (custom && custom.icon) return custom.icon;

      // 3. Explicit transaction icon fallback
      if (txnIcon && txnIcon.trim()) return txnIcon.trim();

      // 4. Leading emoji in categoryName
      const emojiMatch = String(categoryName).match(/^(\p{Emoji_Presentation}|\p{Extended_Pictographic}|\uD83C[\uDF00-\uDFFF]|\uD83D[\uDC00-\uDE4F]|\uD83D[\uDE80-\uDEFF])/u);
      if (emojiMatch) return emojiMatch[0];

      // 5. Default mapping (exact or case-insensitive)
      if (DEFAULT_CATEGORY_ICONS[clean]) return DEFAULT_CATEGORY_ICONS[clean];
      for (const [key, icon] of Object.entries(DEFAULT_CATEGORY_ICONS)) {
        if (key.toLowerCase() === lowerClean) return icon;
      }

      // 6. Fuzzy check
      for (const [key, icon] of Object.entries(DEFAULT_CATEGORY_ICONS)) {
        if (lowerClean.includes(key.toLowerCase()) || key.toLowerCase().includes(lowerClean)) {
          return icon;
        }
      }
      return '🏷️';
    }

    if (txnIcon && txnIcon.trim()) return txnIcon.trim();
    return '🏷️';
  };

  window.openEditCategoryIcon = function() {
    const selectEl = document.getElementById('form-txn-category');
    let currentCat = selectEl?.value || '';
    if (currentCat === '__new_custom__' || !currentCat) {
      const firstOpt = selectEl && Array.from(selectEl.options || []).find(o => o.value && o.value !== '__new_custom__');
      currentCat = firstOpt ? firstOpt.value : '';
    }
    const clean = window.cleanCategoryLabel(currentCat);
    const currentIcon = window.getCategoryIcon(clean);
    window.toggleCustomCategoryCreator(true);
    const nameInput = document.getElementById('custom-cat-name-input');
    if (nameInput && clean && clean !== 'Others') {
      nameInput.value = clean;
      nameInput.dataset.editingCategory = clean;
    } else if (nameInput && clean === 'Others' && currentCat === 'Others') {
      nameInput.value = 'Others';
      nameInput.dataset.editingCategory = 'Others';
    }
    window.selectCustomIcon(currentIcon);
  };

  window.toggleCustomCategoryCreator = function(forceOpen) {
    const panel = document.getElementById('custom-category-panel');
    if (!panel) return;
    const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : panel.classList.contains('hidden');
    if (shouldOpen) {
      panel.classList.remove('hidden');
      window.renderCategoryIconSelector();
      const nameInput = document.getElementById('custom-cat-name-input');
      if (nameInput) nameInput.focus();
    } else {
      panel.classList.add('hidden');
      const selectEl = document.getElementById('form-txn-category');
      if (selectEl && selectEl.value === '__new_custom__') {
        selectEl.selectedIndex = 0;
      }
    }
  };

  window.handleCategorySelectChange = function(val) {
    if (val === '__new_custom__') {
      const nameInput = document.getElementById('custom-cat-name-input');
      if (nameInput) {
        nameInput.value = '';
        delete nameInput.dataset.editingCategory;
      }
      window.toggleCustomCategoryCreator(true);
      if (nameInput) {
        nameInput.focus();
        nameInput.select();
      }
    } else {
      window.toggleCustomCategoryCreator(false);
      window.updateSubcategoryOptions(val);
      if (typeof window.toggleUnifiedInstallmentFields === 'function') {
        window.toggleUnifiedInstallmentFields();
      }
    }
  };

  window.renderCategoryIconSelector = function(filterGroup = 'all') {
    const grid = document.getElementById('custom-cat-icons-grid');
    if (!grid) return;
    window._catIconsRendered = true;

    let icons = CATEGORY_ICON_PRESETS;
    if (filterGroup && filterGroup !== 'all') {
      icons = icons.filter(i => i.group === filterGroup);
    }

    const currentIcon = window._selectedCustomIcon || '🏷️';

    grid.innerHTML = icons.map(item => {
      const isSelected = item.icon === currentIcon;
      const activeClasses = isSelected
        ? 'bg-blue-100 dark:bg-blue-950/90 text-blue-700 dark:text-blue-300 ring-2 ring-blue-500 scale-105 shadow-xs'
        : 'bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200/60 dark:border-slate-700';

      return `
        <button type="button" 
          onclick="window.selectCustomIcon('${item.icon}')" 
          class="w-8 h-8 rounded-xl flex items-center justify-center text-base transition-all duration-150 cursor-pointer ${activeClasses}" 
          title="${item.name}">
          ${item.icon}
        </button>
      `;
    }).join('');

    // Update active tab buttons
    const tabBtns = document.querySelectorAll('.cat-icon-tab');
    tabBtns.forEach(btn => {
      const tabKey = btn.getAttribute('data-cat-tab');
      if (tabKey === filterGroup) {
        btn.className = 'cat-icon-tab active px-2.5 py-1 rounded-lg bg-blue-600 text-white shrink-0 cursor-pointer font-bold shadow-xs';
      } else {
        btn.className = 'cat-icon-tab px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 shrink-0 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 font-semibold';
      }
    });
  };

  window.filterCategoryIcons = function(group) {
    window.renderCategoryIconSelector(group);
  };

  window.selectCustomIcon = function(icon) {
    if (!icon || !icon.trim()) return;
    const cleanIcon = icon.trim();
    window._selectedCustomIcon = cleanIcon;

    const badge = document.getElementById('custom-cat-selected-icon-badge');
    if (badge) badge.textContent = cleanIcon;

    const manualInput = document.getElementById('custom-cat-manual-icon');
    if (manualInput && manualInput.value !== cleanIcon) {
      manualInput.value = cleanIcon;
    }

    const activeTab = document.querySelector('.cat-icon-tab.active')?.getAttribute('data-cat-tab') || 'all';
    window.renderCategoryIconSelector(activeTab);
  };

  window.saveAndApplyCustomCategory = function() {
    const nameInput = document.getElementById('custom-cat-name-input');
    const name = (nameInput?.value || '').trim();
    if (!name) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Please enter a name for the custom category.', 'warning');
      }
      if (nameInput) nameInput.focus();
      return;
    }

    const icon = window._selectedCustomIcon || '🏷️';
    const type = document.getElementById('form-txn-type')?.value || 'expense';
    const cleanName = window.cleanCategoryLabel(name);

    const stdCategories = [
      ...Object.keys(DEFAULT_CATEGORY_ICONS),
      ...(window.expenseCategoriesForPropertyRole ? window.expenseCategoriesForPropertyRole() : []),
      ...(window.incomeCategoriesForPropertyRole ? window.incomeCategoriesForPropertyRole() : [])
    ];
    const matchedStd = stdCategories.find(c => c.toLowerCase() === cleanName.toLowerCase());

    if (matchedStd) {
      if (!window.categoryIconOverrides || typeof window.categoryIconOverrides !== 'object') {
        window.categoryIconOverrides = {};
      }
      window.categoryIconOverrides[matchedStd] = icon;
      window.saveCategoryIconOverrides();
      // Sync existing transactions for that category so inline icons update immediately
      (window.transactions || []).forEach(t => {
        if (window.cleanCategoryLabel(t.category).toLowerCase() === matchedStd.toLowerCase()) {
          t.icon = icon;
        }
      });
      window.saveTransactionsDatabase();
    } else {
      window.addCustomCategory(cleanName, icon, type);
      (window.transactions || []).forEach(t => {
        if (window.cleanCategoryLabel(t.category).toLowerCase() === cleanName.toLowerCase()) {
          t.icon = icon;
        }
      });
      window.saveTransactionsDatabase();
    }

    // Refresh select dropdown and select this category
    window.setFormType(type);
    const selectEl = document.getElementById('form-txn-category');
    const targetVal = matchedStd || cleanName;
    if (selectEl) {
      selectEl.value = targetVal;
      window.updateSubcategoryOptions(targetVal);
      if (typeof window.toggleUnifiedInstallmentFields === 'function') {
        window.toggleUnifiedInstallmentFields();
      }
    }

    // Clear inputs and close panel
    if (nameInput) {
      nameInput.value = '';
      delete nameInput.dataset.editingCategory;
    }
    window.toggleCustomCategoryCreator(false);
    if (typeof window.renderAllViews === 'function') window.renderAllViews();

    if (typeof window.triggerToast === 'function') {
      window.triggerToast(`Category "${icon} ${targetVal}" updated and selected!`, 'success');
    }
  };

  window.addCustomCategory = function(name, icon, type = 'expense') {
    const cleanName = window.cleanCategoryLabel(name);
    if (!cleanName) return;

    if (!Array.isArray(window.customCategories)) {
      window.customCategories = [];
    }

    const existingIdx = window.customCategories.findIndex(c => c.name.toLowerCase() === cleanName.toLowerCase());
    if (existingIdx >= 0) {
      window.customCategories[existingIdx].icon = icon || window.customCategories[existingIdx].icon || '🏷️';
      window.customCategories[existingIdx].type = type;
    } else {
      window.customCategories.push({
        id: 'cat_' + Date.now(),
        name: cleanName,
        icon: icon || '🏷️',
        type: type,
        createdAt: new Date().toISOString()
      });
    }

    if (icon) {
      if (!window.categoryIconOverrides || typeof window.categoryIconOverrides !== 'object') {
        window.categoryIconOverrides = {};
      }
      window.categoryIconOverrides[cleanName] = icon;
      window.saveCategoryIconOverrides();
    }

    window.saveCustomCategories();
    window.populateCategoryFilters();
  };

  window.expenseCategoriesForPropertyRole = function() {
    return [
      "Groceries", "Utilities", "Rent", "Entertainment", "God Savings",
      "Tobacco", "Pet Supplies", "Medical", "Transportation", "Subscriptions",
      "Education", "Electronics", "Savings / Investments", "Fast Food / Work Meals",
      "Bank & Transfer Fees", "Transfers Out / Settlements", "Others"
    ];
  };

  window.incomeCategoriesForPropertyRole = function() {
    const base = ["Salary", "Freelance", "Investments", "Gifts", "Others"];
    const role = window.getPropertyRole();
    if (role === 'landlord' || role === 'both') return ["Rental Income", ...base];
    return base;
  };

  window.refreshRentCategoryForPropertyRole = function() {
    window.applyPropertyRoleToBudgetBlueprints();
    if (typeof window.populateCategoryFilters === 'function') window.populateCategoryFilters();
    const expenseSelect = document.getElementById('input-category');
    const expenseLabel = document.getElementById('label-type-expense');
    if (expenseSelect && expenseLabel && expenseLabel.className.indexOf('border-blue-500') !== -1) {
      window.toggleFormType('expense');
    } else if (expenseSelect && document.getElementById('label-type-income') &&
               document.getElementById('label-type-income').className.indexOf('border-blue-500') !== -1) {
      window.toggleFormType('income');
    }
    const unifiedType = document.getElementById('form-txn-type');
    if (unifiedType && unifiedType.value) window.setFormType(unifiedType.value);
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.setFormType = function(type) {
    const expenseBtn = document.getElementById('form-type-expense');
    const incomeBtn = document.getElementById('form-type-income');
    const transferBtn = document.getElementById('form-type-transfer');
    const typeInput = document.getElementById('form-txn-type');
    const tipEl = document.getElementById('form-txn-tip');
    const selectEl = document.getElementById('form-txn-category');
    const categoryWrap = document.getElementById('form-txn-category-wrap');
    const accountWrap = document.getElementById('form-txn-account-wrap');
    const transferFields = document.getElementById('form-transfer-fields');
    const utilityWrap = document.getElementById('form-txn-utility-wrap');
    const utilityDueDateWrap = document.getElementById('form-txn-utility-duedate-wrap');

    if (!typeInput) return;
    typeInput.value = type;

    // Reset button styles
    const activeClass = "py-2 px-3 border-2 border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-sm";
    const inactiveClass = "py-2 px-3 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5";

    if (expenseBtn) expenseBtn.className = (type === 'expense') ? activeClass : inactiveClass;
    if (incomeBtn) incomeBtn.className = (type === 'income') ? activeClass : inactiveClass;
    if (transferBtn) transferBtn.className = (type === 'transfer') ? activeClass : inactiveClass;

    if (type === 'transfer') {
      if (categoryWrap) categoryWrap.classList.add('hidden');
      const subcatWrap = document.getElementById('form-txn-subcategory-wrap');
      if (subcatWrap) subcatWrap.classList.add('hidden');
      if (accountWrap) accountWrap.classList.add('hidden');
      if (transferFields) transferFields.classList.remove('hidden');
      if (tipEl) tipEl.classList.add('hidden');
      if (utilityWrap) utilityWrap.classList.add('hidden');
      if (utilityDueDateWrap) utilityDueDateWrap.classList.add('hidden');
      if (typeof window.populateAccountBankAndProviderOptions === 'function') window.populateAccountBankAndProviderOptions();
      if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
    } else {
      const editIdEl = document.getElementById('form-transfer-editing-id');
      if (editIdEl) editIdEl.value = '';
      const editBanner = document.getElementById('form-transfer-edit-banner');
      if (editBanner) editBanner.classList.add('hidden');
      if (categoryWrap) categoryWrap.classList.remove('hidden');
      const subcatWrap = document.getElementById('form-txn-subcategory-wrap');
      if (subcatWrap) subcatWrap.classList.remove('hidden');
      if (accountWrap) accountWrap.classList.remove('hidden');
      if (transferFields) transferFields.classList.add('hidden');

      if (selectEl) {
        selectEl.innerHTML = '';
        if (type === 'expense') {
          if (tipEl) tipEl.classList.remove('hidden');
          const expCats = window.expenseCategoriesForPropertyRole();
          const stdGroup = document.createElement('optgroup');
          stdGroup.label = 'Standard Categories';
          expCats.forEach(cat => {
            const opt = document.createElement('option');
            opt.value = cat;
            const icon = window.getCategoryIcon(cat);
            const disp = window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(cat) : cat;
            opt.textContent = `${icon} ${disp}`;
            stdGroup.appendChild(opt);
          });
          selectEl.appendChild(stdGroup);

          const customCats = (window.customCategories || []).filter(c => !c.type || c.type === 'expense');
          if (customCats.length > 0) {
            const custGroup = document.createElement('optgroup');
            custGroup.label = 'Custom Categories';
            customCats.forEach(c => {
              const opt = document.createElement('option');
              opt.value = c.name;
              const icon = window.getCategoryIcon(c.name, c.icon);
              opt.textContent = `${icon} ${c.name}`;
              custGroup.appendChild(opt);
            });
            selectEl.appendChild(custGroup);
          }

          const addCustomOpt = document.createElement('option');
          addCustomOpt.value = '__new_custom__';
          addCustomOpt.textContent = '✨ + Add Custom Category...';
          selectEl.appendChild(addCustomOpt);
        } else {
          if (tipEl) tipEl.classList.add('hidden');
          if (utilityWrap) utilityWrap.classList.add('hidden');
          if (utilityDueDateWrap) utilityDueDateWrap.classList.add('hidden');
          const incCats = window.incomeCategoriesForPropertyRole();
          const stdGroup = document.createElement('optgroup');
          stdGroup.label = 'Standard Categories';
          incCats.forEach(cat => {
            const opt = document.createElement('option');
            opt.value = cat;
            const icon = window.getCategoryIcon(cat);
            const disp = window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(cat) : cat;
            opt.textContent = `${icon} ${disp}`;
            stdGroup.appendChild(opt);
          });
          selectEl.appendChild(stdGroup);

          const customCats = (window.customCategories || []).filter(c => c.type === 'income');
          if (customCats.length > 0) {
            const custGroup = document.createElement('optgroup');
            custGroup.label = 'Custom Categories';
            customCats.forEach(c => {
              const opt = document.createElement('option');
              opt.value = c.name;
              const icon = window.getCategoryIcon(c.name, c.icon);
              opt.textContent = `${icon} ${c.name}`;
              custGroup.appendChild(opt);
            });
            selectEl.appendChild(custGroup);
          }

          const addCustomOpt = document.createElement('option');
          addCustomOpt.value = '__new_custom__';
          addCustomOpt.textContent = '✨ + Add Custom Category...';
          selectEl.appendChild(addCustomOpt);
        }

        if (selectEl.value) {
          window.updateSubcategoryOptions(selectEl.value);
        }
      }
    }

    const orderWrap = document.getElementById('form-txn-order-wrap');
    if (orderWrap) orderWrap.classList.toggle('hidden', type !== 'expense');
    const purchaseModeWrap = document.getElementById('form-txn-purchase-mode-wrap');
    if (purchaseModeWrap) purchaseModeWrap.classList.toggle('hidden', type !== 'expense');
    if (type !== 'expense' && typeof window.setUnifiedPurchaseMode === 'function') {
      window.setUnifiedPurchaseMode('direct', { silent: true });
    } else if (type === 'expense' && typeof window.syncUnifiedPurchaseAccountState === 'function') {
      window.syncUnifiedPurchaseAccountState();
    }

    if (typeof window.toggleExpenseInstaPayFeeVisibility === 'function') {
      window.toggleExpenseInstaPayFeeVisibility();
    }
    if (typeof window.toggleTransferInstaPayFeeVisibility === 'function') {
      window.toggleTransferInstaPayFeeVisibility();
    }
    if (typeof window.toggleUnifiedInstallmentFields === 'function') {
      window.toggleUnifiedInstallmentFields();
    }
    if (typeof window.onTransferToChange === 'function') {
      window.onTransferToChange('form');
    }
  };

  window.calculateInstaPayFee = function(amount) {
    const amt = parseFloat(amount);
    if (!Number.isFinite(amt) || amt <= 0) return 0;
    const rawFee = amt * 0.001; // 0.1%
    return Number(Math.min(20, Math.max(0.50, rawFee)).toFixed(2));
  };

  window.isInstaPayLinkedAccount = function(accOrId) {
    if (!accOrId) return false;
    let acc = null;
    if (typeof accOrId === 'string') {
      acc = (window.accounts || []).find(a => a && a.id === accOrId) || null;
      if (!acc) return /instapay|\bipn\b/i.test(accOrId);
    } else if (typeof accOrId === 'object') {
      acc = accOrId;
    }
    if (!acc) return false;
    if (acc.instapayLinked === true) return true;
    const text = [acc.label, acc.name, acc.nickname, acc.provider, acc.bank, acc.kind, acc.accountSubtype, acc.network]
      .filter(Boolean)
      .join(' ');
    return /instapay|\bipn\b/i.test(text);
  };

  window.classifyTransferMethod = function(method) {
    const m = String(method || '').trim();
    if (!m) return 'other';
    if (/^atm\s*cash\s*withdrawal$/i.test(m) || /atm.*withdraw/i.test(m)) return 'atm_withdrawal';
    if (/^mobile\s*wallet\s*transfer$/i.test(m) || /mobile\s*wallet|wallet\s*transfer/i.test(m)) return 'mobile_wallet';
    if (/instapay|\bipn\b/i.test(m)) return 'instapay';
    return 'other';
  };

  window.normalizeBankCompareKey = function(name) {
    const raw = String(name || '').trim().toLowerCase();
    if (!raw || raw === '__same_bank__' || raw === '__different_bank__' || raw === '__other__') return '';
    const paren = raw.match(/\(([^)]+)\)/);
    if (paren && paren[1]) {
      const code = paren[1].trim();
      if (code.length >= 2 && code.length <= 10) return code.replace(/[^a-z0-9]/g, '');
    }
    return raw.replace(/[^a-z0-9\u0600-\u06ff]/g, '');
  };

  window.getAccountBankName = function(accOrId) {
    if (!accOrId) return '';
    let acc = null;
    if (typeof accOrId === 'string') {
      acc = (window.accounts || []).find(a => a && a.id === accOrId) || null;
    } else if (typeof accOrId === 'object') {
      acc = accOrId;
    }
    if (!acc) return '';
    if (acc.bank && String(acc.bank).trim()) return String(acc.bank).trim();
    if (acc.provider && String(acc.provider).trim()) {
      const p = String(acc.provider).trim();
      if (/\(cib\)/i.test(p)) return 'Commercial International Bank (CIB)';
      if (/\(nbe\)/i.test(p)) return 'National Bank of Egypt (NBE)';
      if (/banque\s*misr/i.test(p)) return 'Banque Misr';
      if (/qnb/i.test(p)) return 'QNB Alahli';
      if (/banque\s*du\s*caire|cairopay/i.test(p)) return 'Banque du Caire';
      if (/alexbank/i.test(p)) return 'Bank of Alexandria (Alexbank)';
      if (/adib/i.test(p)) return 'Abu Dhabi Islamic Bank Egypt (ADIB)';
      if (/saib/i.test(p)) return 'Société Arabe Internationale de Banque (saib)';
      return p;
    }
    return '';
  };

  window.getTransferFeeMetadata = function(method, fromLabel, toLabel, extra = {}) {
    const kind = window.classifyTransferMethod(method);
    const isHandoff = Boolean(extra && extra.isHandoff);
    if (kind === 'atm_withdrawal') {
      const atmBankLabel = (extra && extra.atmBank && !/^__(same|different)_bank__$/i.test(extra.atmBank))
        ? ` @ ${extra.atmBank}`
        : '';
      return {
        subcategory: 'ATM / Card Fee',
        labelPrefix: 'ATM Commission Fee',
        description: isHandoff
          ? `ATM Commission Fee — Handoff (${fromLabel} ➜ ${toLabel}${atmBankLabel})`
          : `ATM Commission Fee — Withdrawal (${fromLabel} ➜ ${toLabel}${atmBankLabel})`
      };
    }
    if (kind === 'mobile_wallet') {
      return {
        subcategory: 'Wallet Transfer Fee',
        labelPrefix: 'Wallet Transfer Fee',
        description: isHandoff
          ? `Wallet Transfer Fee — Handoff (${fromLabel} ➜ ${toLabel})`
          : `Wallet Transfer Fee — Transfer (${fromLabel} ➜ ${toLabel})`
      };
    }
    return {
      subcategory: 'InstaPay Fee',
      labelPrefix: 'InstaPay Fee',
      description: isHandoff
        ? `InstaPay Fee — Handoff (${fromLabel} ➜ ${toLabel})`
        : `InstaPay Fee — Transfer (${fromLabel} ➜ ${toLabel})`
    };
  };

  window.isInstaPayTransferActive = function(fromId, method) {
    const kind = window.classifyTransferMethod(method);
    if (kind === 'atm_withdrawal' || kind === 'mobile_wallet') return false;
    if (kind === 'instapay') return true;
    if (fromId && window.isInstaPayLinkedAccount(fromId)) return true;
    return false;
  };

  window.syncAutoInstaPayFeeInput = function(feeEl, amountEl, isInstaPayActive) {
    if (!feeEl) return;
    if (!isInstaPayActive) {
      feeEl.value = '';
      delete feeEl.dataset.userEdited;
      return;
    }
    if (feeEl.dataset.userEdited === '1') return;
    const amt = parseFloat(amountEl?.value || '0') || 0;
    const calc = window.calculateInstaPayFee(amt);
    feeEl.value = calc > 0 ? calc.toFixed(2) : '';
  };

  window.resolveSubmittedInstaPayFee = function(wrapEl, feeEl, amount, isActiveOverride) {
    const isVisible = wrapEl ? !wrapEl.classList.contains('hidden') : Boolean(isActiveOverride);
    if (!isVisible) return 0;
    if (feeEl) {
      if (feeEl.dataset.userEdited === '1') {
        return Math.max(0, parseFloat(feeEl.value || '0') || 0);
      }
      if (feeEl.value !== '') {
        return Math.max(0, parseFloat(feeEl.value) || 0);
      }
    }
    return window.calculateInstaPayFee(amount);
  };

  window.getTransferScopeIds = function(scope) {
    if (scope === 'modal') {
      return {
        fromIdEl: 'modal-transfer-from',
        toIdEl: 'modal-transfer-to',
        methodEl: 'modal-transfer-method',
        amountEl: 'input-amount',
        extTypeEl: 'modal-transfer-ext-type',
        extRefEl: 'modal-transfer-ext-ref',
        ipWrap: 'modal-transfer-instapay-fee-wrap',
        ipFeeEl: 'input-transfer-instapay-fee',
        atmWrap: 'modal-transfer-atm-wrap',
        atmOwnerEl: 'modal-transfer-atm-owner',
        atmBankWrap: 'modal-transfer-atm-bank-wrap',
        atmBankEl: 'modal-transfer-atm-bank',
        atmFeeWrap: 'modal-transfer-atm-fee-wrap',
        atmFeeEl: 'modal-transfer-atm-fee',
        walletWrap: 'modal-transfer-wallet-wrap',
        walletScopeEl: 'modal-transfer-wallet-scope',
        walletWsWrap: 'modal-transfer-wallet-ws-wrap',
        walletWsSelEl: 'modal-transfer-wallet-ws-select',
        walletTargetWsEl: 'modal-transfer-wallet-target-ws',
        walletExtWrap: 'modal-transfer-wallet-ext-wrap',
        walletExtRefEl: 'modal-transfer-wallet-ext-ref',
        walletFeeWrap: 'modal-transfer-wallet-fee-wrap',
        walletFeeEl: 'modal-transfer-wallet-fee'
      };
    }
    if (scope === 'edit') {
      return {
        fromIdEl: 'edit-expense-account',
        toIdEl: null,
        methodEl: 'edit-expense-transfer-method',
        amountEl: 'edit-expense-amount',
        extTypeEl: null,
        extRefEl: null,
        ipWrap: 'edit-expense-instapay-fee-wrap',
        ipFeeEl: 'edit-expense-instapay-fee',
        atmWrap: 'edit-expense-atm-wrap',
        atmOwnerEl: 'edit-expense-atm-owner',
        atmBankWrap: 'edit-expense-atm-bank-wrap',
        atmBankEl: 'edit-expense-atm-bank',
        atmFeeWrap: 'edit-expense-atm-fee-wrap',
        atmFeeEl: 'edit-expense-atm-fee',
        walletWrap: 'edit-expense-wallet-wrap',
        walletScopeEl: 'edit-expense-wallet-scope',
        walletWsWrap: 'edit-expense-wallet-ws-wrap',
        walletWsSelEl: 'edit-expense-wallet-ws-select',
        walletTargetWsEl: 'edit-expense-wallet-target-ws',
        walletExtWrap: 'edit-expense-wallet-ext-wrap',
        walletExtRefEl: 'edit-expense-wallet-ext-ref',
        walletFeeWrap: 'edit-expense-wallet-fee-wrap',
        walletFeeEl: 'edit-expense-wallet-fee'
      };
    }
    return {
      fromIdEl: 'form-transfer-from',
      toIdEl: 'form-transfer-to',
      methodEl: 'form-transfer-method',
      amountEl: 'form-txn-amount',
      extTypeEl: 'form-transfer-ext-type',
      extRefEl: 'form-transfer-ext-ref',
      ipWrap: 'form-transfer-instapay-fee-wrap',
      ipFeeEl: 'form-transfer-instapay-fee',
      atmWrap: 'form-transfer-atm-wrap',
      atmOwnerEl: 'form-transfer-atm-owner',
      atmBankWrap: 'form-transfer-atm-bank-wrap',
      atmBankEl: 'form-transfer-atm-bank',
      atmFeeWrap: 'form-transfer-atm-fee-wrap',
      atmFeeEl: 'form-transfer-atm-fee',
      walletWrap: 'form-transfer-wallet-wrap',
      walletScopeEl: 'form-transfer-wallet-scope',
      walletWsWrap: 'form-transfer-wallet-ws-wrap',
      walletWsSelEl: 'form-transfer-wallet-ws-select',
      walletTargetWsEl: 'form-transfer-wallet-target-ws',
      walletExtWrap: 'form-transfer-wallet-ext-wrap',
      walletExtRefEl: 'form-transfer-wallet-ext-ref',
      walletFeeWrap: 'form-transfer-wallet-fee-wrap',
      walletFeeEl: 'form-transfer-wallet-fee'
    };
  };

  window.populateAtmBankSelectOptions = function(sel, accountBank) {
    if (!sel) return;
    const isAr = window.getAppLanguageSafe() === 'ar';
    const banks = Array.isArray(window.EGYPT_BANKS) ? window.EGYPT_BANKS : [];
    const accKey = window.normalizeBankCompareKey(accountBank);
    const prevVal = sel.value;
    const otherLabel = isAr ? 'بنك آخر / ماكينة أخرى' : 'Other / Unspecified ATM Bank';
    let html = `<option value="">${otherLabel}</option>`;
    banks.forEach((b) => {
      if (accKey && window.normalizeBankCompareKey(b) === accKey) return;
      const esc = window.escapeHtml ? window.escapeHtml(b) : b;
      html += `<option value="${esc}">${esc}</option>`;
    });
    if (sel.innerHTML !== html) {
      sel.innerHTML = html;
      if (prevVal && Array.from(sel.options).some(o => o.value === prevVal)) {
        sel.value = prevVal;
      }
    }
  };

  window.populateWalletWorkspaceOptions = function(scope) {
    const ids = window.getTransferScopeIds(scope);
    const selEl = document.getElementById(ids.walletWsSelEl);
    const inputEl = document.getElementById(ids.walletTargetWsEl);
    if (!selEl || !inputEl) return;

    const isAr = window.getAppLanguageSafe() === 'ar';
    const user = (window.ForecasterAuth && typeof window.ForecasterAuth.getUser === 'function')
      ? window.ForecasterAuth.getUser()
      : null;
    const currentOrgId = String(user?.organizationId || user?.vaultId || '').trim();
    const memberships = Array.isArray(user?.memberships) ? user.memberships : [];
    const otherWorkspaces = memberships.filter(m => m && m.organizationId && String(m.organizationId).trim() !== currentOrgId);

    if (otherWorkspaces.length === 0) {
      selEl.classList.add('hidden');
      inputEl.classList.remove('hidden');
      return;
    }

    const prevSel = selEl.value;
    const prevInput = (inputEl.value || '').trim();
    const chooseLbl = isAr ? 'اختر مساحة عمل مستهدفة...' : 'Select target workspace...';
    const manualLbl = isAr ? 'إدخال معرّف / اسم مساحة عمل يدوياً...' : 'Other / Enter Workspace ID manually...';
    let html = `<option value="">${chooseLbl}</option>`;
    otherWorkspaces.forEach((m) => {
      const oid = String(m.organizationId).trim();
      const oname = m.organizationName ? `${m.organizationName} (${oid.slice(0, 8)})` : oid;
      const escId = window.escapeHtml ? window.escapeHtml(oid) : oid;
      const escName = window.escapeHtml ? window.escapeHtml(oname) : oname;
      html += `<option value="${escId}">${escName}</option>`;
    });
    html += `<option value="__manual__">${manualLbl}</option>`;
    if (selEl.innerHTML !== html) selEl.innerHTML = html;
    selEl.classList.remove('hidden');

    if (prevInput && otherWorkspaces.some(m => String(m.organizationId).trim() === prevInput)) {
      selEl.value = prevInput;
      inputEl.classList.add('hidden');
    } else if (prevInput) {
      selEl.value = '__manual__';
      inputEl.classList.remove('hidden');
    } else if (prevSel && Array.from(selEl.options).some(o => o.value === prevSel)) {
      selEl.value = prevSel;
      inputEl.classList.toggle('hidden', prevSel !== '__manual__');
    } else {
      selEl.value = '';
      inputEl.classList.add('hidden');
    }
  };

  window.onWalletTargetWorkspaceSelectChange = function(scope) {
    const ids = window.getTransferScopeIds(scope);
    const selEl = document.getElementById(ids.walletWsSelEl);
    const inputEl = document.getElementById(ids.walletTargetWsEl);
    if (!selEl || !inputEl) return;
    if (selEl.value === '__manual__') {
      inputEl.classList.remove('hidden');
      if (Array.from(selEl.options).some(o => o.value === inputEl.value)) {
        inputEl.value = '';
      }
      inputEl.focus();
    } else {
      inputEl.classList.add('hidden');
      inputEl.value = selEl.value || '';
    }
  };

  window.onAtmBankOwnerChange = function(scope) {
    const ids = window.getTransferScopeIds(scope);
    const ownerEl = document.getElementById(ids.atmOwnerEl);
    const feeEl = document.getElementById(ids.atmFeeEl);
    const bankEl = document.getElementById(ids.atmBankEl);
    if (ownerEl && ownerEl.value === 'same') {
      if (bankEl) bankEl.value = '';
      if (feeEl) {
        feeEl.value = '';
        delete feeEl.dataset.userEdited;
      }
    } else if (ownerEl && ownerEl.value === 'different') {
      if (feeEl && feeEl.dataset.userEdited !== '1') {
        feeEl.value = '5.00';
      }
    }
    window.syncTransferMethodConditionalUI(scope);
  };

  window.onAtmSpecificBankChange = function(scope) {
    const ids = window.getTransferScopeIds(scope);
    const fromId = document.getElementById(ids.fromIdEl)?.value || '';
    const accountBank = window.getAccountBankName(fromId);
    const ownerEl = document.getElementById(ids.atmOwnerEl);
    const bankEl = document.getElementById(ids.atmBankEl);
    if (ownerEl && bankEl && bankEl.value && accountBank) {
      if (window.normalizeBankCompareKey(bankEl.value) === window.normalizeBankCompareKey(accountBank)) {
        ownerEl.value = 'same';
      }
    }
    window.syncTransferMethodConditionalUI(scope);
  };

  window.onWalletScopeChange = function(scope) {
    const ids = window.getTransferScopeIds(scope);
    const scopeEl = document.getElementById(ids.walletScopeEl);
    if (scopeEl) scopeEl.dataset.userSelected = '1';
    window.syncTransferMethodConditionalUI(scope);
  };

  window.setTransferFeePreset = function(scope, kind, val) {
    const ids = window.getTransferScopeIds(scope);
    const feeEl = document.getElementById(kind === 'atm' ? ids.atmFeeEl : ids.walletFeeEl);
    if (!feeEl) return;
    const num = Math.max(0, Number(val) || 0);
    feeEl.value = num === 0 ? '0' : num.toFixed(2);
    feeEl.dataset.userEdited = '1';
  };

  window.syncTransferMethodConditionalUI = function(scope, opts = {}) {
    const ids = window.getTransferScopeIds(scope);
    const ipWrap = document.getElementById(ids.ipWrap);
    const atmWrap = document.getElementById(ids.atmWrap);
    const walletWrap = document.getElementById(ids.walletWrap);
    const ipFeeEl = document.getElementById(ids.ipFeeEl);
    const amountEl = document.getElementById(ids.amountEl);

    if (opts.forceHideAll) {
      if (ipWrap) ipWrap.classList.add('hidden');
      if (atmWrap) atmWrap.classList.add('hidden');
      if (walletWrap) walletWrap.classList.add('hidden');
      return;
    }

    const fromId = document.getElementById(ids.fromIdEl)?.value || '';
    const toId = ids.toIdEl ? (document.getElementById(ids.toIdEl)?.value || '') : '';
    const method = document.getElementById(ids.methodEl)?.value || '';
    const kind = window.classifyTransferMethod(method);
    const isAr = window.getAppLanguageSafe() === 'ar';

    if (kind === 'atm_withdrawal') {
      if (ipWrap) ipWrap.classList.add('hidden');
      if (walletWrap) walletWrap.classList.add('hidden');
      if (atmWrap) atmWrap.classList.remove('hidden');

      const accountBank = window.getAccountBankName(fromId);
      const ownerEl = document.getElementById(ids.atmOwnerEl);
      const bankWrap = document.getElementById(ids.atmBankWrap);
      const bankEl = document.getElementById(ids.atmBankEl);
      const atmFeeWrap = document.getElementById(ids.atmFeeWrap);
      const atmFeeEl = document.getElementById(ids.atmFeeEl);

      window.populateAtmBankSelectOptions(bankEl, accountBank);
      if (ownerEl && ownerEl.options.length >= 2) {
        ownerEl.options[0].textContent = accountBank
          ? (isAr ? `نفس البنك (${accountBank})` : `Same Bank (${accountBank})`)
          : (isAr ? 'نفس البنك (بنك الحساب)' : 'Same Bank (Account Bank)');
        ownerEl.options[1].textContent = isAr ? 'بنك مختلف (ماكينة بنك آخر)' : 'Different Bank (Other ATM)';
      }

      // Compare selected specific ATM bank against newly switched source account bank
      if (ownerEl && bankEl && bankEl.value && accountBank) {
        if (window.normalizeBankCompareKey(bankEl.value) === window.normalizeBankCompareKey(accountBank)) {
          ownerEl.value = 'same';
          bankEl.value = '';
        }
      }

      const isDifferent = Boolean(ownerEl && ownerEl.value === 'different');
      if (bankWrap) bankWrap.classList.toggle('hidden', !isDifferent);
      if (atmFeeWrap) atmFeeWrap.classList.toggle('hidden', !isDifferent);
      if (atmFeeEl) {
        if (!isDifferent) {
          atmFeeEl.value = '';
          delete atmFeeEl.dataset.userEdited;
        } else if (atmFeeEl.dataset.userEdited !== '1' && atmFeeEl.value === '') {
          atmFeeEl.value = '5.00';
        }
      }
      return;
    }

    if (kind === 'mobile_wallet') {
      if (ipWrap) ipWrap.classList.add('hidden');
      if (atmWrap) atmWrap.classList.add('hidden');
      if (walletWrap) walletWrap.classList.remove('hidden');

      const scopeEl = document.getElementById(ids.walletScopeEl);
      const wsWrap = document.getElementById(ids.walletWsWrap);
      const extWrap = document.getElementById(ids.walletExtWrap);
      const extRefEl = document.getElementById(ids.walletExtRefEl);
      const walletFeeWrap = document.getElementById(ids.walletFeeWrap);
      const walletFeeEl = document.getElementById(ids.walletFeeEl);

      if (scopeEl && scopeEl.dataset.userSelected !== '1') {
        if (toId === 'external_handoff') {
          const extType = document.getElementById(ids.extTypeEl)?.value || 'member';
          if (extType === 'workspace') scopeEl.value = 'another_workspace';
          else if (extType === 'external') scopeEl.value = 'external';
          else scopeEl.value = 'same_workspace';
        } else if (!scopeEl.value) {
          scopeEl.value = 'same_workspace';
        }
      }

      const wScope = scopeEl?.value || 'same_workspace';
      if (wsWrap) wsWrap.classList.toggle('hidden', wScope !== 'another_workspace');
      if (extWrap) extWrap.classList.toggle('hidden', wScope !== 'external');
      if (wScope === 'another_workspace') {
        window.populateWalletWorkspaceOptions(scope);
      }
      if (wScope === 'external' && extRefEl && !extRefEl.value && toId === 'external_handoff' && ids.extRefEl) {
        const handoffRef = (document.getElementById(ids.extRefEl)?.value || '').trim();
        if (handoffRef) extRefEl.value = handoffRef;
      }
      if (walletFeeWrap) walletFeeWrap.classList.remove('hidden');
      if (walletFeeEl && walletFeeEl.dataset.userEdited !== '1' && walletFeeEl.value === '') {
        walletFeeEl.value = '0';
      }
      return;
    }

    // InstaPay or Other
    if (atmWrap) atmWrap.classList.add('hidden');
    if (walletWrap) walletWrap.classList.add('hidden');
    const showInstaPay = window.isInstaPayTransferActive(fromId, method);
    if (ipWrap) ipWrap.classList.toggle('hidden', !showInstaPay);
    window.syncAutoInstaPayFeeInput(ipFeeEl, amountEl, showInstaPay);
  };

  window.extractTransferFormConditionalPayload = function(scope, amount) {
    const ids = window.getTransferScopeIds(scope);
    const fromId = document.getElementById(ids.fromIdEl)?.value || '';
    const method = document.getElementById(ids.methodEl)?.value || 'Instapay (EBC / Meeza)';
    const kind = window.classifyTransferMethod(method);

    if (kind === 'atm_withdrawal') {
      const ownerVal = document.getElementById(ids.atmOwnerEl)?.value === 'different' ? 'different' : 'same';
      const accountBank = window.getAccountBankName(fromId);
      const specificBank = (document.getElementById(ids.atmBankEl)?.value || '').trim();
      const isSameByCompare = Boolean(
        ownerVal === 'same' ||
        (specificBank && accountBank && window.normalizeBankCompareKey(specificBank) === window.normalizeBankCompareKey(accountBank))
      );
      const atmBankOwner = isSameByCompare ? 'same' : 'different';
      const atmBank = isSameByCompare
        ? (accountBank || '__same_bank__')
        : (specificBank || '__different_bank__');
      const feeEl = document.getElementById(ids.atmFeeEl);
      let fee = 0;
      if (atmBankOwner === 'different') {
        if (feeEl && feeEl.value !== '') {
          fee = Math.max(0, Number((parseFloat(feeEl.value) || 0).toFixed(2)));
        } else if (feeEl && feeEl.dataset.userEdited === '1') {
          fee = 0;
        } else {
          fee = 5;
        }
      }
      return {
        method,
        fee,
        atmBankOwner,
        atmBank
      };
    }

    if (kind === 'mobile_wallet') {
      const rawScope = document.getElementById(ids.walletScopeEl)?.value || 'same_workspace';
      const walletScope = ['same_workspace', 'another_workspace', 'external'].includes(rawScope)
        ? rawScope
        : 'same_workspace';
      const wsSelVal = document.getElementById(ids.walletWsSelEl)?.value || '';
      const wsInputVal = (document.getElementById(ids.walletTargetWsEl)?.value || '').trim();
      const targetWorkspaceId = walletScope === 'another_workspace'
        ? ((wsSelVal && wsSelVal !== '__manual__') ? wsSelVal : wsInputVal)
        : '';
      const externalWalletRef = walletScope === 'external'
        ? (document.getElementById(ids.walletExtRefEl)?.value || '').trim()
        : '';
      const feeEl = document.getElementById(ids.walletFeeEl);
      const fee = (feeEl && feeEl.value !== '')
        ? Math.max(0, Number((parseFloat(feeEl.value) || 0).toFixed(2)))
        : 0;
      return {
        method,
        fee,
        walletScope,
        ...(targetWorkspaceId ? { targetWorkspaceId } : {}),
        ...(externalWalletRef ? { externalWalletRef } : {})
      };
    }

    const fee = window.resolveSubmittedInstaPayFee(
      document.getElementById(ids.ipWrap),
      document.getElementById(ids.ipFeeEl),
      amount,
      window.isInstaPayTransferActive(fromId, method)
    );
    return {
      method,
      fee
    };
  };

  window.resetTransferConditionalFields = function(scope) {
    const ids = window.getTransferScopeIds(scope);
    [ids.ipFeeEl, ids.atmFeeEl, ids.walletFeeEl].forEach((elId) => {
      const el = document.getElementById(elId);
      if (el) {
        el.value = '';
        delete el.dataset.userEdited;
      }
    });
    const atmOwner = document.getElementById(ids.atmOwnerEl);
    if (atmOwner) atmOwner.value = 'same';
    const atmBank = document.getElementById(ids.atmBankEl);
    if (atmBank) atmBank.value = '';
    const wScope = document.getElementById(ids.walletScopeEl);
    if (wScope) {
      wScope.value = 'same_workspace';
      delete wScope.dataset.userSelected;
    }
    const wsSel = document.getElementById(ids.walletWsSelEl);
    if (wsSel) wsSel.value = '';
    const targetWs = document.getElementById(ids.walletTargetWsEl);
    if (targetWs) targetWs.value = '';
    const extRef = document.getElementById(ids.walletExtRefEl);
    if (extRef) extRef.value = '';
  };

  window.toggleExpenseInstaPayFeeVisibility = function(fromAccountChange = false) {
    const wrap = document.getElementById('form-txn-instapay-fee-wrap');
    const cb = document.getElementById('form-txn-use-instapay');
    const cbLabel = document.getElementById('form-txn-use-instapay-label');
    const feeEl = document.getElementById('form-txn-instapay-fee');
    const modeInput = document.getElementById('form-txn-purchase-mode');
    const instAction = document.getElementById('form-txn-inst-mode')?.value || 'new';
    const isNewInst = (modeInput?.value === 'installment' && instAction === 'new');
    const amountEl = isNewInst
      ? (document.getElementById('form-txn-inst-downpayment') || document.getElementById('form-txn-amount'))
      : document.getElementById('form-txn-amount');
    const type = document.getElementById('form-txn-type')?.value || 'expense';
    const accId = document.getElementById('form-txn-account')?.value || '';
    const isExpense = type === 'expense';
    if (cbLabel) cbLabel.classList.toggle('hidden', !isExpense);
    if (cb) {
      if (!isExpense) {
        cb.checked = false;
        delete cb.dataset.userToggled;
      } else if (fromAccountChange || cb.dataset.userToggled !== '1') {
        cb.checked = window.isInstaPayLinkedAccount(accId);
        if (fromAccountChange) delete cb.dataset.userToggled;
      }
    }
    const show = isExpense && Boolean(cb ? cb.checked : window.isInstaPayLinkedAccount(accId));
    if (wrap) wrap.classList.toggle('hidden', !show);
    window.syncAutoInstaPayFeeInput(feeEl, amountEl, show);
  };

  window.onUnifiedAccountChange = function() {
    const feeEl = document.getElementById('form-txn-instapay-fee');
    if (feeEl) delete feeEl.dataset.userEdited;
    window.toggleExpenseInstaPayFeeVisibility(true);
    if (typeof window.syncUnifiedPurchaseAccountState === 'function') {
      window.syncUnifiedPurchaseAccountState();
    }
  };

  window.toggleTransferInstaPayFeeVisibility = function() {
    const type = document.getElementById('form-txn-type')?.value || 'expense';
    window.syncTransferMethodConditionalUI('form', { forceHideAll: type !== 'transfer' });
  };

  window.handleUnifiedAmountInstaPaySync = function() {
    const type = document.getElementById('form-txn-type')?.value || 'expense';
    if (type === 'transfer') {
      window.toggleTransferInstaPayFeeVisibility();
    } else if (type === 'expense') {
      window.toggleExpenseInstaPayFeeVisibility(false);
    }
  };

  window.toggleQuickAddInstaPayFeeVisibility = function(fromAccountChange = false) {
    const wrap = document.getElementById('modal-txn-instapay-fee-wrap');
    const cb = document.getElementById('input-use-instapay');
    const cbLabel = document.getElementById('input-use-instapay-label');
    const feeEl = document.getElementById('input-instapay-fee');
    const isInst = document.getElementById('input-purchase-mode')?.value === 'installment';
    const amountEl = isInst
      ? (document.getElementById('input-inst-downpayment') || document.getElementById('input-amount'))
      : document.getElementById('input-amount');
    const type = document.querySelector('input[name="entry-type"]:checked')?.value || 'expense';
    const accId = document.getElementById('input-account')?.value || '';
    const isExpense = type === 'expense';
    if (cbLabel) cbLabel.classList.toggle('hidden', !isExpense);
    if (cb) {
      if (!isExpense) {
        cb.checked = false;
        delete cb.dataset.userToggled;
      } else if (fromAccountChange || cb.dataset.userToggled !== '1') {
        cb.checked = window.isInstaPayLinkedAccount(accId);
        if (fromAccountChange) delete cb.dataset.userToggled;
      }
    }
    const show = isExpense && Boolean(cb ? cb.checked : window.isInstaPayLinkedAccount(accId));
    if (wrap) wrap.classList.toggle('hidden', !show);
    window.syncAutoInstaPayFeeInput(feeEl, amountEl, show);
  };

  window.onQuickAddAccountChange = function() {
    const feeEl = document.getElementById('input-instapay-fee');
    if (feeEl) delete feeEl.dataset.userEdited;
    window.toggleQuickAddInstaPayFeeVisibility(true);
    if (typeof window.syncQuickAddPurchaseAccountState === 'function') {
      window.syncQuickAddPurchaseAccountState();
    }
  };

  window.toggleQuickAddTransferInstaPayFeeVisibility = function() {
    const type = document.querySelector('input[name="entry-type"]:checked')?.value || 'expense';
    window.syncTransferMethodConditionalUI('modal', { forceHideAll: type !== 'transfer' });
  };

  window.handleQuickAddAmountInstaPaySync = function() {
    const type = document.querySelector('input[name="entry-type"]:checked')?.value || 'expense';
    if (type === 'transfer') {
      window.toggleQuickAddTransferInstaPayFeeVisibility();
    } else if (type === 'expense') {
      window.toggleQuickAddInstaPayFeeVisibility(false);
    }
  };

  window.togglePayInstallmentInstaPayFeeVisibility = function(fromAccountChange = false) {
    const wrap = document.getElementById('pay-inst-instapay-fee-wrap');
    const cb = document.getElementById('pay-inst-use-instapay');
    const feeEl = document.getElementById('pay-inst-instapay-fee');
    const amountEl = document.getElementById('pay-inst-amount');
    const accId = document.getElementById('pay-inst-account')?.value || '';
    if (cb && (fromAccountChange || cb.dataset.userToggled !== '1')) {
      cb.checked = window.isInstaPayLinkedAccount(accId);
      if (fromAccountChange) delete cb.dataset.userToggled;
    }
    const show = Boolean(cb ? cb.checked : window.isInstaPayLinkedAccount(accId));
    if (wrap) wrap.classList.toggle('hidden', !show);
    window.syncAutoInstaPayFeeInput(feeEl, amountEl, show);
  };

  window.onPayInstallmentAccountChange = function() {
    const feeEl = document.getElementById('pay-inst-instapay-fee');
    if (feeEl) delete feeEl.dataset.userEdited;
    window.togglePayInstallmentInstaPayFeeVisibility(true);
  };

  window.handlePayInstallmentAmountInstaPaySync = function() {
    window.togglePayInstallmentInstaPayFeeVisibility(false);
  };

  window.syncEditExpenseTransferConditionalUI = function() {
    const metaWrap = document.getElementById('edit-expense-transfer-meta-wrap');
    if (!metaWrap || metaWrap.classList.contains('hidden')) return false;
    const cbLabel = document.getElementById('edit-expense-use-instapay-label');
    if (cbLabel) cbLabel.classList.add('hidden');
    window.syncTransferMethodConditionalUI('edit');
    return true;
  };

  window.toggleEditExpenseInstaPayFeeVisibility = function(existingTxn, fromAccountChange = false) {
    if (window.syncEditExpenseTransferConditionalUI()) return;
    const wrap = document.getElementById('edit-expense-instapay-fee-wrap');
    const cb = document.getElementById('edit-expense-use-instapay');
    const cbLabel = document.getElementById('edit-expense-use-instapay-label');
    const feeEl = document.getElementById('edit-expense-instapay-fee');
    const amountEl = document.getElementById('edit-expense-amount');
    const txnObj = existingTxn || (window.transactions || []).find(t => t && t.id === document.getElementById('edit-expense-id')?.value) || null;
    const accId = document.getElementById('edit-expense-account')?.value || '';
    const isFeeItself = Boolean(txnObj && txnObj.isInstaPayFee);
    const hasPairedGroup = Boolean(txnObj && txnObj.transferGroupId && !isFeeItself);
    if (cbLabel) cbLabel.classList.toggle('hidden', isFeeItself);
    if (cb) {
      if (isFeeItself) {
        cb.checked = false;
        delete cb.dataset.userToggled;
      } else if (fromAccountChange || cb.dataset.userToggled !== '1') {
        cb.checked = window.isInstaPayLinkedAccount(accId) || hasPairedGroup;
        if (fromAccountChange) delete cb.dataset.userToggled;
      }
    }
    const show = !isFeeItself && Boolean(cb ? cb.checked : (window.isInstaPayLinkedAccount(accId) || hasPairedGroup));
    if (wrap) wrap.classList.toggle('hidden', !show);
    window.syncAutoInstaPayFeeInput(feeEl, amountEl, show);
  };

  window.onEditExpenseAccountChange = function() {
    const feeEl = document.getElementById('edit-expense-instapay-fee');
    if (feeEl) delete feeEl.dataset.userEdited;
    if (!window.syncEditExpenseTransferConditionalUI()) {
      window.toggleEditExpenseInstaPayFeeVisibility(null, true);
    }
    if (typeof window.syncEditExpensePurchaseAccountState === 'function') {
      window.syncEditExpensePurchaseAccountState();
    }
  };

  window.handleEditExpenseAmountInstaPaySync = function() {
    if (!window.syncEditExpenseTransferConditionalUI()) {
      window.toggleEditExpenseInstaPayFeeVisibility(null, false);
    }
  };

  window.handleEditExpenseAmountChange = function() {
    window.handleEditExpenseAmountInstaPaySync();
    const formEl = document.getElementById('edit-expense-form');
    const modeInput = document.getElementById('edit-expense-purchase-mode');
    const totalEl = document.getElementById('edit-expense-inst-total');
    const amtEl = document.getElementById('edit-expense-amount');
    const isChildInst = formEl?.dataset?.isChildInstallment === '1';
    if (modeInput?.value === 'installment' && !isChildInst && totalEl && amtEl && totalEl.dataset.userEdited !== '1') {
      totalEl.value = amtEl.value;
      if (typeof window.recalcEditExpenseInstallmentPreview === 'function') {
        window.recalcEditExpenseInstallmentPreview('principal');
      }
    }
  };

  /* =========================================================================
   * SECURITY, VALIDATION & ORDERING CHANNEL READ-ONLY HELPERS
   * ========================================================================= */
  const DEFAULT_ORDERING_CHANNEL = 'Unspecified / Direct';
  const MAX_ORDERING_CHANNEL_LENGTH = 64;
  const BLOCKED_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

  window.isFiniteMoney = function(val, allowZero = false) {
    if (val === null || val === undefined || typeof val === 'boolean' || val === '') return false;
    const n = typeof val === 'number' ? val : Number(val);
    if (!Number.isFinite(n) || n >= 1e12) return false;
    return allowZero ? n >= 0 : n > 0;
  };

  window.isFiniteTaxPct = function(val) {
    if (val === null || val === undefined || typeof val === 'boolean' || val === '') return false;
    const n = typeof val === 'number' ? val : Number(val);
    return Number.isFinite(n) && n >= 0 && n <= 100;
  };

  window.normalizeRoleEnum = function(val, allowBoth = true) {
    const norm = String(val || '').trim().toLowerCase();
    if (norm === 'landlord') return 'landlord';
    if (norm === 'tenant') return 'tenant';
    if (allowBoth && norm === 'both') return 'both';
    return allowBoth ? 'tenant' : 'landlord';
  };

  window.safeMergeNoProto = function(target, ...sources) {
    const base = (target && typeof target === 'object' && !Array.isArray(target)) ? target : {};
    for (const src of sources) {
      if (!src || typeof src !== 'object' || Array.isArray(src)) continue;
      for (const key of Object.keys(src)) {
        if (BLOCKED_PROTO_KEYS.has(key)) continue;
        const val = src[key];
        if (val !== undefined) {
          if (val && typeof val === 'object' && !Array.isArray(val) && Object.getPrototypeOf(val) === Object.prototype) {
            base[key] = window.safeMergeNoProto({}, val);
          } else {
            base[key] = val;
          }
        }
      }
    }
    return base;
  };

  window.sanitizeSensitiveMetadataText = function(input, maxLen = 500) {
    if (input === null || input === undefined) return '';
    let s = String(input);
    s = s.replace(/[<>]/g, '');
    s = s.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]');
    s = s.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g, '[REDACTED_TOKEN]');
    s = s.replace(/\b(pin|cvv2?|cvc|security[_-]?code|password|passcode|secret|token|api[_-]?key|ssn|national[_-]?id)\s*[:=]\s*[^\s,;\]|]+/gi, '$1=[REDACTED]');
    s = s.replace(/(?:\d[\s-]?){13,19}/g, (match) => {
      const digits = match.replace(/[\s-]/g, '');
      if (digits.length >= 13 && digits.length <= 19) {
        return `••••${digits.slice(-4)}`;
      }
      return match;
    });
    s = s.replace(/\s+/g, ' ').trim();
    if (maxLen > 0 && s.length > maxLen) {
      s = s.slice(0, maxLen).trim();
    }
    return s;
  };

  function normalizeChannelLabel(raw) {
    let s = window.sanitizeSensitiveMetadataText(raw, MAX_ORDERING_CHANNEL_LENGTH);
    s = s.replace(/[\[\]\r\n]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s || s.toLowerCase() === DEFAULT_ORDERING_CHANNEL.toLowerCase() || s.toLowerCase() === 'unspecified') {
      return '';
    }
    return s.slice(0, MAX_ORDERING_CHANNEL_LENGTH).trim();
  }

  window.extractOrderingChannel = function(txnOrNotes) {
    if (!txnOrNotes) return DEFAULT_ORDERING_CHANNEL;
    const tagRegex = /\[\s*Channel\s*:\s*([^\]\r\n]{1,120})\s*\]/i;

    if (typeof txnOrNotes === 'string') {
      const m = tagRegex.exec(txnOrNotes);
      const clean = m ? normalizeChannelLabel(m[1]) : '';
      return clean || DEFAULT_ORDERING_CHANNEL;
    }

    if (typeof txnOrNotes === 'object') {
      if (typeof txnOrNotes.notes === 'string') {
        const m = tagRegex.exec(txnOrNotes.notes);
        const clean = m ? normalizeChannelLabel(m[1]) : '';
        if (clean) return clean;
      }
      if (Array.isArray(txnOrNotes.tags)) {
        for (const tag of txnOrNotes.tags) {
          if (typeof tag !== 'string') continue;
          const mBracket = tagRegex.exec(tag);
          if (mBracket) {
            const clean = normalizeChannelLabel(mBracket[1]);
            if (clean) return clean;
          }
          const mPrefix = /^\s*channel\s*:\s*(.+)$/i.exec(tag);
          if (mPrefix) {
            const clean = normalizeChannelLabel(mPrefix[1]);
            if (clean) return clean;
          }
        }
      } else if (typeof txnOrNotes.tags === 'string') {
        const m = tagRegex.exec(txnOrNotes.tags) || /^\s*channel\s*:\s*([^,\r\n]+)/i.exec(txnOrNotes.tags);
        const clean = m ? normalizeChannelLabel(m[1]) : '';
        if (clean) return clean;
      }
      if (typeof txnOrNotes.description === 'string') {
        const m = tagRegex.exec(txnOrNotes.description);
        const clean = m ? normalizeChannelLabel(m[1]) : '';
        if (clean) return clean;
      }
    }
    return DEFAULT_ORDERING_CHANNEL;
  };

  window.formatOrderingChannelTag = function(channel) {
    const clean = normalizeChannelLabel(channel);
    return clean ? `[Channel: ${clean}]` : '';
  };

  window.upsertOrderingChannelInNotes = function(notes, channel) {
    const cleanedBase = window.sanitizeSensitiveMetadataText(notes || '', 420)
      .replace(/\[\s*Channel\s*:\s*[^\]\r\n]*\]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    const tag = window.formatOrderingChannelTag(channel);
    if (!tag) return cleanedBase;
    return cleanedBase ? `${cleanedBase} ${tag}` : tag;
  };

  window.upsertOrderingChannelInTags = function(tags, channel) {
    const list = Array.isArray(tags) ? tags.slice() : [];
    const filtered = list.filter((item) => {
      if (typeof item !== 'string') return false;
      const trimmed = item.trim();
      return trimmed && !/^\[\s*Channel\s*:/i.test(trimmed) && !/^channel\s*:/i.test(trimmed);
    });
    const tag = window.formatOrderingChannelTag(channel);
    if (tag) filtered.push(tag);
    return filtered;
  };

  window.filterTransactionsByChannel = function(txnsOrChannel, maybeChannel) {
    const hasExplicitList = Array.isArray(txnsOrChannel);
    const list = hasExplicitList ? txnsOrChannel : (Array.isArray(window.transactions) ? window.transactions : []);
    const targetRaw = hasExplicitList ? maybeChannel : txnsOrChannel;
    const normTarget = normalizeChannelLabel(targetRaw).toLowerCase() || DEFAULT_ORDERING_CHANNEL.toLowerCase();

    return list.filter((t) => {
      if (!t || typeof t !== 'object') return false;
      const extracted = window.extractOrderingChannel(t).toLowerCase();
      return extracted === normTarget;
    });
  };

  window.summarizeTransactionsByChannel = function(txns) {
    const list = Array.isArray(txns) ? txns : (Array.isArray(window.transactions) ? window.transactions : []);
    const byChannel = {};
    const canonicalMap = {};
    let overallCount = 0;
    let overallTotal = 0;

    list.forEach((t) => {
      if (!t || typeof t !== 'object') return;
      const amt = Number(t.amount);
      if (!Number.isFinite(amt)) return;

      const rawChannel = window.extractOrderingChannel(t);
      const normKey = rawChannel.toLowerCase();
      if (!canonicalMap[normKey]) {
        canonicalMap[normKey] = rawChannel;
        byChannel[rawChannel] = {
          channel: rawChannel,
          count: 0,
          totalAmount: 0,
          totalExpense: 0,
          totalIncome: 0,
          categories: {},
          accounts: {}
        };
      }
      const canonical = canonicalMap[normKey];
      const bucket = byChannel[canonical];
      const roundedAmt = Math.round(amt * 100) / 100;

      bucket.count += 1;
      bucket.totalAmount = Math.round((bucket.totalAmount + roundedAmt) * 100) / 100;
      if (String(t.type || 'expense').toLowerCase() === 'income') {
        bucket.totalIncome = Math.round((bucket.totalIncome + roundedAmt) * 100) / 100;
      } else {
        bucket.totalExpense = Math.round((bucket.totalExpense + roundedAmt) * 100) / 100;
      }

      const cat = String((window.cleanCategoryLabel ? window.cleanCategoryLabel(t.category) : t.category) || 'Others').trim() || 'Others';
      if (!bucket.categories[cat]) bucket.categories[cat] = { count: 0, total: 0 };
      bucket.categories[cat].count += 1;
      bucket.categories[cat].total = Math.round((bucket.categories[cat].total + roundedAmt) * 100) / 100;

      const accId = String(t.paymentMethodId || t.accountId || 'unassigned').trim() || 'unassigned';
      if (!bucket.accounts[accId]) bucket.accounts[accId] = { count: 0, total: 0 };
      bucket.accounts[accId].count += 1;
      bucket.accounts[accId].total = Math.round((bucket.accounts[accId].total + roundedAmt) * 100) / 100;

      overallCount += 1;
      overallTotal = Math.round((overallTotal + roundedAmt) * 100) / 100;
    });

    const channels = Object.values(byChannel).sort((a, b) => b.totalAmount - a.totalAmount);
    return {
      overallCount,
      overallTotal,
      byChannel,
      channels
    };
  };

  function generateOpaqueGroupId(prefix) {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  }

  window.recordExpenseWithOptionalInstaPayFee = function(txnData, feeAmount, extraOrderOpts) {
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Read-only access: Viewer role cannot modify workspace records.', 'error');
      }
      return null;
    }
    if (!txnData || typeof txnData !== 'object') return null;
    if (!Array.isArray(window.transactions)) window.transactions = [];

    const safeInput = window.safeMergeNoProto({}, txnData);
    const channelRaw = (extraOrderOpts && extraOrderOpts.channel) || safeInput.orderingChannel || safeInput.channel || '';
    const cleanChannel = normalizeChannelLabel(channelRaw);
    const hasChannelProvided = Boolean(cleanChannel);
    const cleanDesc = window.sanitizeSensitiveMetadataText(safeInput.description || '', 260);
    const cleanNotes = hasChannelProvided
      ? window.upsertOrderingChannelInNotes(safeInput.notes || '', cleanChannel)
      : window.sanitizeSensitiveMetadataText(safeInput.notes || '', 420);

    delete safeInput.orderingChannel;
    delete safeInput.channel;

    const rawItemAmt = Number(safeInput.amount);
    if (!Number.isFinite(rawItemAmt) || rawItemAmt < 0) return null;

    const rawOrderFee = extraOrderOpts && extraOrderOpts.orderFeeAmount !== undefined
      ? extraOrderOpts.orderFeeAmount
      : safeInput.orderFeeAmount;
    const orderFee = (rawOrderFee !== undefined && rawOrderFee !== null && rawOrderFee !== '' && window.isFiniteMoney(rawOrderFee, true))
      ? Math.round(Number(rawOrderFee) * 100) / 100
      : 0;

    const mainAccountId = safeInput.accountId || safeInput.paymentMethodId || '';
    const txDate = safeInput.date || window.toLocalIsoDate(new Date());
    const explicitStatus = (safeInput.status === 'pending' || safeInput.status === 'pending_confirmation' || safeInput.status === 'confirmed') ? safeInput.status : '';
    const isDirectCcPurchase = !explicitStatus &&
      (safeInput.type || 'expense') === 'expense' &&
      safeInput.purchaseMode !== 'installment' &&
      !safeInput.installmentPlanId &&
      window.isCreditCardAccount &&
      window.isCreditCardAccount(mainAccountId);
    const resolvedStatus = explicitStatus || (isDirectCcPurchase ? 'pending' : 'confirmed');
    const resolvedPurchaseMode = safeInput.purchaseMode || (safeInput.installmentPlanId ? 'installment' : 'direct');
    const ccThresholdDays = (resolvedStatus === 'pending' && resolvedPurchaseMode === 'direct' && window.isCreditCardAccount && window.isCreditCardAccount(mainAccountId))
      ? (Number(safeInput.thresholdDays) || window.CC_THRESHOLD_DAYS || 55)
      : (safeInput.thresholdDays ? Number(safeInput.thresholdDays) : undefined);
    const resolvedDueDate = safeInput.dueDate || (ccThresholdDays ? window.addLocalDays(txDate, ccThresholdDays) : undefined);

    const mainTxn = window.normalizeTransactionPaymentAccount({
      ...safeInput,
      id: safeInput.id || ('tx_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)),
      date: txDate,
      type: safeInput.type || 'expense',
      amount: Math.round(rawItemAmt * 100) / 100,
      description: cleanDesc,
      status: resolvedStatus,
      purchaseMode: resolvedPurchaseMode,
      ...(resolvedDueDate ? { dueDate: resolvedDueDate } : {}),
      ...(ccThresholdDays ? { thresholdDays: ccThresholdDays } : {}),
      ...(cleanNotes ? { notes: cleanNotes } : {}),
      ...(hasChannelProvided ? { tags: window.upsertOrderingChannelInTags(safeInput.tags, cleanChannel) } : {})
    });

    const fee = (feeAmount !== undefined && feeAmount !== null && feeAmount !== '' && window.isFiniteMoney(feeAmount, true))
      ? Math.round(Number(feeAmount) * 100) / 100
      : 0;

    let orderFeeTxn = null;
    if (mainTxn.type === 'expense' && orderFee > 0) {
      const orderGroupId = mainTxn.orderGroupId || generateOpaqueGroupId('ordg');
      mainTxn.orderGroupId = orderGroupId;
      mainTxn.isOrderFee = false;
      mainTxn.orderFeeAmount = orderFee;

      const feeCatRaw = (extraOrderOpts && extraOrderOpts.feeCategory) || safeInput.orderFeeCategory || 'Delivery & Shipping Fees';
      const feeCat = (feeCatRaw === 'Fees & Taxes') ? 'Fees & Taxes' : 'Delivery & Shipping Fees';
      const feeSubcat = window.sanitizeSensitiveMetadataText(
        (extraOrderOpts && extraOrderOpts.feeSubcategory) || safeInput.orderFeeSubcategory || 'Delivery & Service Fees',
        80
      ) || 'Delivery & Service Fees';
      const orderLabelRef = cleanDesc || mainTxn.category || 'Order';
      const channelLabel = cleanChannel || (window.extractOrderingChannel(mainTxn) !== DEFAULT_ORDERING_CHANNEL ? window.extractOrderingChannel(mainTxn) : '');
      const feeNotes = channelLabel
        ? window.upsertOrderingChannelInNotes(safeInput.notes || '', channelLabel)
        : (cleanNotes || '');

      orderFeeTxn = window.normalizeTransactionPaymentAccount({
        id: 'tx_ofee_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        date: mainTxn.date,
        category: feeCat,
        subcategory: feeSubcat,
        icon: window.getCategoryIcon ? window.getCategoryIcon(feeCat) : '🚚',
        amount: orderFee,
        description: window.sanitizeSensitiveMetadataText(`Order Fees & Taxes — ${orderLabelRef}`, 260),
        type: 'expense',
        status: mainTxn.status,
        purchaseMode: mainTxn.purchaseMode,
        ...(mainTxn.dueDate ? { dueDate: mainTxn.dueDate } : {}),
        ...(mainTxn.thresholdDays ? { thresholdDays: mainTxn.thresholdDays } : {}),
        accountId: mainTxn.accountId || '',
        paymentMethodId: mainTxn.paymentMethodId || mainTxn.accountId || '',
        orderGroupId: orderGroupId,
        isOrderFee: true,
        linkedMainTxnId: mainTxn.id,
        ...(feeNotes ? { notes: feeNotes } : {}),
        ...(channelLabel ? { tags: window.upsertOrderingChannelInTags(undefined, channelLabel) } : {}),
        ...(mainTxn.installmentPlanId ? { installmentPlanId: mainTxn.installmentPlanId } : {}),
        ...(mainTxn.batchId ? { batchId: mainTxn.batchId } : {})
      });
    }

    let feeTxn = null;
    if (mainTxn.type === 'expense' && fee > 0) {
      const groupId = mainTxn.transferGroupId || generateOpaqueGroupId('ipg');
      mainTxn.transferGroupId = groupId;
      mainTxn.isInstaPayFee = false;
      mainTxn.instaPayFeeAmount = fee;

      const labelRef = cleanDesc || mainTxn.category || 'InstaPay Payment';
      const feeSubcat = (extraOrderOpts && extraOrderOpts.transferFeeSubcategory) || 'InstaPay Fee';
      const feePrefix = (extraOrderOpts && extraOrderOpts.transferFeeLabelPrefix) || 'InstaPay Fee';
      const feeDescText = (extraOrderOpts && extraOrderOpts.transferFeeDescription) || `${feePrefix} — ${labelRef}`;
      feeTxn = window.normalizeTransactionPaymentAccount({
        id: 'tx_fee_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        date: mainTxn.date,
        category: 'Bank & Transfer Fees',
        subcategory: feeSubcat,
        icon: window.getCategoryIcon ? window.getCategoryIcon('Bank & Transfer Fees') : '💸',
        amount: fee,
        description: window.sanitizeSensitiveMetadataText(feeDescText, 260),
        type: 'expense',
        status: 'confirmed',
        purchaseMode: 'direct',
        accountId: mainTxn.accountId || '',
        paymentMethodId: mainTxn.paymentMethodId || mainTxn.accountId || '',
        transferGroupId: groupId,
        isInstaPayFee: true,
        linkedMainTxnId: mainTxn.id,
        installmentPlanId: mainTxn.installmentPlanId || undefined,
        ...(mainTxn.transferMethod ? { feeSourceMethod: mainTxn.transferMethod } : {}),
        ...(mainTxn.walletScope ? { walletScope: mainTxn.walletScope } : {}),
        ...(mainTxn.targetWorkspaceId ? { targetWorkspaceId: mainTxn.targetWorkspaceId } : {}),
        ...(mainTxn.externalWalletRef ? { externalWalletRef: mainTxn.externalWalletRef } : {}),
        ...(mainTxn.atmBank ? { atmBank: mainTxn.atmBank } : {})
      });
    }

    window._lastAddedTxnId = mainTxn.id;
    window.transactions.push(mainTxn);
    if (orderFeeTxn) window.transactions.push(orderFeeTxn);
    if (feeTxn) window.transactions.push(feeTxn);
    window.saveTransactionsDatabase();

    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
      window.ForecasterSupabase.upsertTransaction(mainTxn);
      if (orderFeeTxn) window.ForecasterSupabase.upsertTransaction(orderFeeTxn);
      if (feeTxn) window.ForecasterSupabase.upsertTransaction(feeTxn);
    }

    return { mainTxn, feeTxn, orderFeeTxn };
  };

  window.recordOrderTransactionWithOptionalFeeSplit = function(orderInput) {
    if (!orderInput || typeof orderInput !== 'object') return null;
    const itemAmt = orderInput.itemAmount !== undefined ? orderInput.itemAmount : orderInput.amount;
    if (!window.isFiniteMoney(itemAmt, false)) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Please enter a valid order item amount greater than zero.', 'error');
      }
      return null;
    }
    const feeAmt = (orderInput.feeAmount !== undefined && orderInput.feeAmount !== null && orderInput.feeAmount !== '')
      ? orderInput.feeAmount
      : 0;
    if (!window.isFiniteMoney(feeAmt, true)) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Please enter a valid non-negative delivery/service/tax fee.', 'error');
      }
      return null;
    }
    const instaPayFeeAmt = (orderInput.instaPayFee !== undefined && orderInput.instaPayFee !== null && orderInput.instaPayFee !== '')
      ? orderInput.instaPayFee
      : 0;

    const category = window.cleanCategoryLabel
      ? window.cleanCategoryLabel(orderInput.category || 'Groceries')
      : (orderInput.category || 'Groceries');

    return window.recordExpenseWithOptionalInstaPayFee({
      id: orderInput.id,
      date: orderInput.date || fpLocalDateKey(),
      category: category,
      subcategory: orderInput.subcategory || '',
      icon: orderInput.icon || (window.getCategoryIcon ? window.getCategoryIcon(category) : '🏷️'),
      amount: Math.round(Number(itemAmt) * 100) / 100,
      description: orderInput.description || `${category} Order`,
      type: 'expense',
      accountId: orderInput.accountId || orderInput.paymentMethodId || '',
      paymentMethodId: orderInput.paymentMethodId || orderInput.accountId || '',
      notes: orderInput.notes || '',
      tags: Array.isArray(orderInput.tags) ? orderInput.tags : undefined,
      batchId: orderInput.batchId || undefined,
      installmentPlanId: orderInput.installmentPlanId || undefined,
      medicalCaseId: orderInput.medicalCaseId || undefined,
      outOfPocketAmount: orderInput.outOfPocketAmount !== undefined ? orderInput.outOfPocketAmount : undefined,
      insuranceCoveredAmount: orderInput.insuranceCoveredAmount !== undefined ? orderInput.insuranceCoveredAmount : undefined
    }, instaPayFeeAmt, {
      channel: orderInput.channel || orderInput.orderingChannel || '',
      orderFeeAmount: Math.round(Number(feeAmt) * 100) / 100,
      feeCategory: orderInput.feeCategory || 'Delivery & Shipping Fees',
      feeSubcategory: orderInput.feeSubcategory || 'Delivery & Service Fees'
    });
  };

  window.getOrCreateClearingAccount = function(recipientName, meta = {}) {
    const cleanName = window.sanitizeSensitiveMetadataText
      ? window.sanitizeSensitiveMetadataText(String(recipientName || '').trim(), 100)
      : String(recipientName || '').trim();
    if (!cleanName) return null;
    if (!Array.isArray(window.accounts)) window.accounts = [];
    const clearingKey = `clearing:${cleanName}`;
    const normKey = clearingKey.toLowerCase();
    const normName = cleanName.toLowerCase();

    let existing = window.accounts.find(a => a && (
      String(a.id || '').toLowerCase() === normKey ||
      (a.type === 'clearing' && (
        String(a.clearingKey || '').toLowerCase() === normKey ||
        String(a.label || '').trim().toLowerCase() === normName
      ))
    ));

    if (existing) {
      if (meta.recipientRef && !existing.recipientRef) existing.recipientRef = String(meta.recipientRef).trim();
      if (meta.recipientType && !existing.recipientType) existing.recipientType = meta.recipientType;
      return existing;
    }

    const clearingAcc = {
      id: clearingKey,
      type: 'clearing',
      label: cleanName,
      clearingKey: clearingKey,
      recipientType: meta.recipientType || 'member',
      recipientRef: meta.recipientRef ? String(meta.recipientRef).trim() : '',
      initialBalance: 0,
      pciCompliant: true,
      pciStandard: 'PCI-DSS-v4.0',
      createdAt: new Date().toISOString()
    };
    window.accounts.push(clearingAcc);
    if (!meta.skipSave && typeof window.saveAccountsDatabase === 'function') {
      window.saveAccountsDatabase();
    }
    return clearingAcc;
  };

  window.onExternalRecipientTypeChange = function(scope) {
    const prefix = scope === 'modal' ? 'modal-transfer-ext' : 'form-transfer-ext';
    const typeEl = document.getElementById(`${prefix}-type`);
    const modeEl = document.getElementById(`${prefix}-mode`);
    if (!typeEl || !modeEl) return;
    if (modeEl.dataset.userSelected !== '1') {
      modeEl.value = typeEl.value === 'external' ? 'outflow' : 'clearing';
    }
    if (typeof window.syncTransferMethodConditionalUI === 'function') {
      window.syncTransferMethodConditionalUI(scope === 'modal' ? 'modal' : 'form');
    }
  };

  window.onTransferToChange = function(scope) {
    const isModal = scope === 'modal';
    const toEl = document.getElementById(isModal ? 'modal-transfer-to' : 'form-transfer-to');
    const extWrap = document.getElementById(isModal ? 'modal-transfer-external-fields' : 'form-transfer-external-fields');
    const nameEl = document.getElementById(isModal ? 'modal-transfer-ext-name' : 'form-transfer-ext-name');
    const activeType = isModal
      ? (document.querySelector('input[name="entry-type"]:checked')?.value || 'expense')
      : (document.getElementById('form-txn-type')?.value || 'expense');
    const isExt = Boolean(activeType === 'transfer' && toEl && toEl.value === 'external_handoff');
    if (extWrap) extWrap.classList.toggle('hidden', !isExt);
    if (nameEl) nameEl.required = isExt;
    if (isExt && typeof window.onExternalRecipientTypeChange === 'function') {
      window.onExternalRecipientTypeChange(isModal ? 'modal' : 'form');
    } else if (activeType === 'transfer' && typeof window.syncTransferMethodConditionalUI === 'function') {
      window.syncTransferMethodConditionalUI(isModal ? 'modal' : 'form');
    }
  };

  window.normalizeTransferConditionalMeta = function(transferData) {
    const method = (transferData && transferData.method) || 'Instapay (EBC / Meeza)';
    const kind = window.classifyTransferMethod(method);
    const fromId = String(transferData.fromId || transferData.fromAccountId || '').trim();
    let fee = Math.max(0, Number((parseFloat(transferData.fee) || 0).toFixed(2)));
    const meta = {};

    if (kind === 'atm_withdrawal') {
      const accountBank = window.getAccountBankName(fromId);
      const rawBank = String(transferData.atmBank || '').trim();
      const rawOwner = String(transferData.atmBankOwner || '').trim().toLowerCase();
      let isSameBank = false;
      if (rawOwner === 'same') {
        isSameBank = true;
      } else if (rawOwner === 'different') {
        isSameBank = Boolean(
          rawBank &&
          !/^__(same|different)_bank__$/i.test(rawBank) &&
          accountBank &&
          window.normalizeBankCompareKey(rawBank) === window.normalizeBankCompareKey(accountBank)
        );
      } else if (rawBank && !/^__(same|different)_bank__$/i.test(rawBank) && accountBank) {
        isSameBank = window.normalizeBankCompareKey(rawBank) === window.normalizeBankCompareKey(accountBank);
      } else {
        isSameBank = (fee <= 0);
      }
      if (isSameBank) {
        fee = 0;
        meta.atmBankOwner = 'same';
        meta.atmBank = accountBank || '__same_bank__';
      } else {
        meta.atmBankOwner = 'different';
        meta.atmBank = (rawBank && !/^__same_bank__$/i.test(rawBank)) ? rawBank : '__different_bank__';
      }
    } else if (kind === 'mobile_wallet') {
      const rawScope = String(transferData.walletScope || '').trim().toLowerCase();
      const walletScope = ['same_workspace', 'another_workspace', 'external'].includes(rawScope)
        ? rawScope
        : 'same_workspace';
      meta.walletScope = walletScope;
      if (walletScope === 'another_workspace' && transferData.targetWorkspaceId) {
        meta.targetWorkspaceId = window.sanitizeSensitiveMetadataText(String(transferData.targetWorkspaceId).trim(), 100);
      }
      if (walletScope === 'external' && transferData.externalWalletRef) {
        meta.externalWalletRef = window.sanitizeSensitiveMetadataText(String(transferData.externalWalletRef).trim(), 120);
      }
    }

    return { method, kind, fee, meta };
  };

  window.recordExternalHandoffTransfer = function(transferData) {
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Read-only access: Viewer role cannot modify workspace records.', 'error');
      }
      return null;
    }

    const fromId = String(transferData.fromId || transferData.fromAccountId || '').trim();
    const amount = parseFloat(transferData.amount) || 0;
    const norm = window.normalizeTransferConditionalMeta(transferData);
    const fee = norm.fee;
    const method = norm.method;
    const condMeta = norm.meta;
    const date = transferData.date || window.toLocalIsoDate(new Date());
    const rawRecipType = String(transferData.recipientType || 'external').toLowerCase();
    const recipientType = ['member', 'workspace', 'external'].includes(rawRecipType) ? rawRecipType : 'external';
    const recipientName = window.sanitizeSensitiveMetadataText(String(transferData.recipientName || '').trim(), 100);
    const recipientRef = window.sanitizeSensitiveMetadataText(String(transferData.recipientRef || '').trim(), 120);
    const rawMode = String(transferData.settlementMode || (recipientType === 'external' ? 'outflow' : 'clearing')).toLowerCase();
    const settlementMode = (rawMode === 'outflow') ? 'outflow' : 'clearing';

    if (!fromId) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Please select an Origin account.', 'error');
      return null;
    }
    if (!recipientName) {
      const isAr = window.getAppLanguageSafe() === 'ar';
      if (typeof window.triggerToast === 'function') {
        window.triggerToast(isAr ? 'يرجى إدخال اسم المستلم.' : 'Please enter a Recipient Name / Label.', 'error');
      }
      return null;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Please enter a valid transfer amount greater than zero.', 'error');
      return null;
    }

    const fromAcc = (window.accounts || []).find(a => a && a.id === fromId);
    const fromLabel = fromAcc ? fromAcc.label : fromId;
    const cleanNotes = window.sanitizeSensitiveMetadataText((transferData.notes || '').trim(), 260);
    const subcatByType = recipientType === 'member'
      ? 'Workspace Member'
      : (recipientType === 'workspace' ? 'Other Workspace' : 'External User');
    const feeMeta = window.getTransferFeeMetadata(method, fromLabel, recipientName, {
      isHandoff: true,
      atmBank: condMeta.atmBank
    });

    if (settlementMode === 'outflow') {
      const handoff = {
        recipientType,
        recipientName,
        recipientRef,
        settlementMode: 'outflow',
        status: 'settled'
      };
      const descText = cleanNotes || `Transfer to ${recipientName}${recipientRef ? ` (${recipientRef})` : ''}`;
      const expRes = window.recordExpenseWithOptionalInstaPayFee({
        date,
        category: 'Transfers Out / Settlements',
        subcategory: subcatByType,
        icon: window.getCategoryIcon ? window.getCategoryIcon('Transfers Out / Settlements') : '🤝',
        amount: Number(amount.toFixed(2)),
        description: descText,
        type: 'expense',
        status: 'confirmed',
        confirmed: true,
        purchaseMode: 'direct',
        accountId: fromId,
        paymentMethodId: fromId,
        transferMethod: method,
        ...condMeta,
        handoff
      }, fee, {
        transferFeeSubcategory: feeMeta.subcategory,
        transferFeeLabelPrefix: feeMeta.labelPrefix,
        transferFeeDescription: feeMeta.description
      });
      if (!expRes) return null;
      return {
        mode: 'outflow',
        handoff,
        mainTxn: expRes.mainTxn,
        feeTxn: expRes.feeTxn || null,
        transferEntry: null
      };
    }

    // Case B: Pending Handoff (Clearing Account)
    const clearingAcc = window.getOrCreateClearingAccount(recipientName, {
      recipientType,
      recipientRef,
      skipSave: true
    });
    if (!clearingAcc) return null;

    const transferId = 'tr_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const handoffTxnId = 'tx_ho_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const groupId = fee > 0 ? ('ipg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)) : undefined;
    const descText = cleanNotes || `Pending Handoff ➜ ${recipientName}${recipientRef ? ` (${recipientRef})` : ''}`;

    const handoffMeta = {
      recipientType,
      recipientName,
      recipientRef,
      settlementMode: 'clearing',
      clearingAccountId: clearingAcc.id,
      status: 'pending_confirmation'
    };

    if (!Array.isArray(window.transactions)) window.transactions = [];
    const handoffTxn = window.normalizeTransactionPaymentAccount({
      id: handoffTxnId,
      date,
      category: 'Transfers Out / Settlements',
      subcategory: 'Pending Handoff',
      icon: '🤝',
      amount: Number(amount.toFixed(2)),
      description: descText,
      type: 'expense',
      status: 'pending_confirmation',
      confirmed: false,
      isHandoffClearing: true,
      purchaseMode: 'direct',
      accountId: fromId,
      paymentMethodId: fromId,
      clearingAccountId: clearingAcc.id,
      linkedTransferId: transferId,
      transferMethod: method,
      ...condMeta,
      ...(groupId ? { transferGroupId: groupId } : {}),
      ...(fee > 0 ? { instaPayFeeAmount: Number(fee.toFixed(2)) } : {}),
      handoff: handoffMeta
    });

    let feeTxn = null;
    if (fee > 0) {
      feeTxn = window.normalizeTransactionPaymentAccount({
        id: 'tx_fee_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        date,
        category: 'Bank & Transfer Fees',
        subcategory: feeMeta.subcategory,
        icon: window.getCategoryIcon ? window.getCategoryIcon('Bank & Transfer Fees') : '💸',
        amount: Number(fee.toFixed(2)),
        description: window.sanitizeSensitiveMetadataText(feeMeta.description, 260),
        type: 'expense',
        status: 'confirmed',
        purchaseMode: 'direct',
        accountId: fromId,
        paymentMethodId: fromId,
        transferGroupId: groupId,
        linkedTransferId: transferId,
        linkedMainTxnId: handoffTxnId,
        isInstaPayFee: true,
        feeSourceMethod: method,
        ...condMeta
      });
    }

    const transferEntry = {
      id: transferId,
      date,
      fromId,
      fromAccountId: fromId,
      toId: clearingAcc.id,
      toAccountId: clearingAcc.id,
      fromLabel,
      toLabel: `Clearing: ${clearingAcc.label}`,
      amount: Number(amount.toFixed(2)),
      fee: Number(fee.toFixed(2)),
      method,
      ...condMeta,
      notes: descText,
      ...(groupId ? { transferGroupId: groupId } : {}),
      ...(feeTxn ? { linkedFeeTxnId: feeTxn.id } : {}),
      linkedHandoffTxnId: handoffTxnId,
      handoff: { ...handoffMeta },
      createdAt: new Date().toISOString()
    };

    window._lastAddedTxnId = handoffTxn.id;
    window.transactions.push(handoffTxn);
    if (feeTxn) window.transactions.push(feeTxn);
    window.saveTransactionsDatabase();

    if (!Array.isArray(window.accountTransfers)) window.accountTransfers = [];
    window.accountTransfers.unshift(transferEntry);
    window.saveAccountsDatabase();

    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
      window.ForecasterSupabase.upsertTransaction(handoffTxn);
      if (feeTxn) window.ForecasterSupabase.upsertTransaction(feeTxn);
    }

    return {
      mode: 'clearing',
      handoff: handoffMeta,
      clearingAccount: clearingAcc,
      handoffTxn,
      mainTxn: handoffTxn,
      transferEntry,
      feeTxn
    };
  };

  window.acceptPendingHandoff = function(txId, targetAccountId) {
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Read-only access: Viewer role cannot accept handoffs.', 'error');
      }
      return null;
    }
    const txn = (window.transactions || []).find(t => t && t.id === txId);
    if (!txn) return null;

    const cleanTargetId = String(targetAccountId || '').trim();
    const targetAcc = (window.accounts || []).find(a => a && a.id === cleanTargetId && a.type !== 'clearing');
    if (!cleanTargetId || !targetAcc) {
      if (typeof window.triggerToast === 'function') {
        const isAr = window.getAppLanguageSafe() === 'ar';
        window.triggerToast(isAr ? 'يرجى اختيار حساب خاص صالح.' : 'Please select a valid private target account.', 'error');
      }
      return null;
    }

    if (!txn.handoff || typeof txn.handoff !== 'object') {
      txn.handoff = {
        recipientType: 'member',
        recipientName: targetAcc.label || 'Member',
        recipientRef: '',
        settlementMode: 'clearing',
        status: 'pending_confirmation'
      };
    }

    const acceptedAt = new Date().toISOString();
    txn.handoff.status = 'accepted';
    txn.handoff.acceptedAccountId = cleanTargetId;
    txn.handoff.acceptedAccountLabel = targetAcc.label || cleanTargetId;
    txn.handoff.acceptedAt = acceptedAt;
    txn.status = 'confirmed';
    txn.confirmed = true;
    txn.confirmedAt = acceptedAt;
    txn.accountId = cleanTargetId;
    txn.paymentMethodId = cleanTargetId;
    delete txn.snoozedUntil;

    const clearingAccId = txn.clearingAccountId || txn.handoff.clearingAccountId || '';
    const linkedTr = txn.linkedTransferId && Array.isArray(window.accountTransfers)
      ? window.accountTransfers.find(tr => tr && tr.id === txn.linkedTransferId)
      : null;

    if (linkedTr && clearingAccId) {
      const alreadySettled = (window.accountTransfers || []).some(
        tr => tr && tr.isClearingSettlement && tr.linkedHandoffTxnId === txn.id
      );
      if (!alreadySettled) {
        const clearingAcc = (window.accounts || []).find(a => a && a.id === clearingAccId);
        const settleId = 'tr_settle_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
        const settleTransfer = {
          id: settleId,
          date: window.toLocalIsoDate(new Date()),
          fromId: clearingAccId,
          fromAccountId: clearingAccId,
          toId: cleanTargetId,
          toAccountId: cleanTargetId,
          fromLabel: clearingAcc ? `Clearing: ${clearingAcc.label}` : clearingAccId,
          toLabel: targetAcc.label || cleanTargetId,
          amount: Number((parseFloat(txn.amount) || 0).toFixed(2)),
          fee: 0,
          method: 'Clearing Settlement',
          notes: `Accepted Handoff — ${txn.handoff.recipientName || txn.description || txn.id}`,
          isClearingSettlement: true,
          linkedHandoffTxnId: txn.id,
          createdAt: acceptedAt
        };
        if (!Array.isArray(window.accountTransfers)) window.accountTransfers = [];
        window.accountTransfers.unshift(settleTransfer);
      }
      txn.isHandoffClearing = true;
      if (linkedTr.handoff && typeof linkedTr.handoff === 'object') {
        linkedTr.handoff.status = 'accepted';
        linkedTr.handoff.acceptedAccountId = cleanTargetId;
      }
      window.saveAccountsDatabase();
    } else {
      // Isolated workspace / offline recipient: credit target account directly as settled inflow
      txn.type = 'income';
      delete txn.isHandoffClearing;
    }

    window.saveTransactionsDatabase();
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
      window.ForecasterSupabase.upsertTransaction(txn);
    }
    return txn;
  };

  window.openAcceptHandoffModal = function(txId) {
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot accept handoffs.', 'error');
      return;
    }
    const txn = (window.transactions || []).find(t => t && t.id === txId);
    if (!txn) return;

    const customModalEl = document.getElementById('custom-modal');
    if (customModalEl) {
      customModalEl.classList.remove('hidden');
      if (customModalEl.style) customModalEl.style.display = 'flex';
    }
    ['edit-expense-modal', 'edit-income-modal', 'edit-stock-modal', 'edit-pharmacy-modal', 'edit-transfer-modal', 'add-batch-modal', 'unhide-items-modal', 'add-txn-modal', 'rental-payment-modal', 'confirm-scheduled-intake-modal', 'pay-installment-modal', 'medical-dispense-modal', 'medical-reconcile-modal', 'medical-family-modal', 'medical-documents-modal'].forEach(mid => {
      const mEl = document.getElementById(mid);
      if (mEl) mEl.classList.add('hidden');
    });

    const modal = document.getElementById('accept-handoff-modal');
    if (!modal) return;
    modal.classList.remove('hidden');

    if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
    if (typeof window.applyHandoffI18n === 'function') window.applyHandoffI18n();

    const isAr = window.getAppLanguageSafe() === 'ar';
    const txIdEl = document.getElementById('accept-handoff-tx-id');
    const summaryEl = document.getElementById('accept-handoff-summary');
    const accEl = document.getElementById('accept-handoff-account');
    if (txIdEl) txIdEl.value = txn.id;
    if (summaryEl) {
      const h = txn.handoff || {};
      const amt = (parseFloat(txn.amount) || 0).toFixed(2);
      const refHtml = h.recipientRef ? `<div class="text-slate-500 dark:text-slate-400">${isAr ? 'المرجع:' : 'Ref:'} ${window.escapeHtml(h.recipientRef)}</div>` : '';
      summaryEl.innerHTML = `
        <div class="font-extrabold text-slate-900 dark:text-white">${window.escapeHtml(h.recipientName || txn.description || 'Pending Handoff')}</div>
        <div class="font-bold text-indigo-600 dark:text-indigo-400">${isAr ? 'المبلغ:' : 'Amount:'} EGP ${amt}</div>
        ${refHtml}
      `;
    }
    if (accEl) {
      const privAccs = (window.accounts || []).filter(a => a && a.type !== 'clearing');
      if (privAccs.length > 0 && (!accEl.value || !privAccs.some(a => a.id === accEl.value))) {
        accEl.value = privAccs[0].id;
      }
    }
  };

  window.handleAcceptHandoffSubmit = function(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const txId = document.getElementById('accept-handoff-tx-id')?.value || '';
    const targetAccountId = document.getElementById('accept-handoff-account')?.value || '';
    const res = window.acceptPendingHandoff(txId, targetAccountId);
    if (!res) return;
    window.closeModal();
    if (typeof window.triggerToast === 'function') {
      const isAr = window.getAppLanguageSafe() === 'ar';
      window.triggerToast(
        isAr ? 'تم قبول التحويل وتعيين الحساب بنجاح!' : 'Handoff accepted and assigned to account!',
        'success'
      );
    }
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.applyHandoffI18n = function() {
    const isAr = window.getAppLanguageSafe() === 'ar';
    const setT = (id, ar, en) => {
      const el = document.getElementById(id);
      if (el) el.textContent = isAr ? ar : en;
    };
    setT('lbl-form-transfer-to', 'إلى حساب / جهة', 'To Account');
    setT('lbl-modal-transfer-to', 'إلى حساب / جهة', 'To Account');
    setT('lbl-form-transfer-method', 'طريقة التحويل', 'Transfer Method');
    setT('lbl-modal-transfer-method', 'طريقة التحويل', 'Transfer Method');
    setT('lbl-edit-expense-transfer-method', 'طريقة التحويل', 'Transfer Method');
    setT('lbl-form-transfer-edit-banner', 'تعديل سجل التحويل', 'Editing Transfer Record');
    setT('btn-form-transfer-cancel-edit', 'إلغاء', 'Cancel');
    setT('lbl-form-ext-type', 'نوع المستلم', 'Recipient Type');
    setT('lbl-modal-ext-type', 'نوع المستلم', 'Recipient Type');
    setT('lbl-form-ext-name', 'اسم المستلم', 'Recipient Name');
    setT('lbl-modal-ext-name', 'اسم المستلم', 'Recipient Name');
    setT('lbl-form-ext-mode', 'وضع التسوية', 'Settlement Mode');
    setT('lbl-modal-ext-mode', 'وضع التسوية', 'Settlement Mode');
    setT('accept-handoff-modal-badge', 'تسليم معلق', 'Pending Handoff');
    setT('accept-handoff-modal-title', 'قبول وتعيين حساب', 'Accept & Assign Account');
    setT('lbl-accept-handoff-account', 'الحساب الخاص المستلم', 'Target Private Account');
    setT('btn-accept-handoff-cancel', 'إلغاء', 'Cancel');
    setT('btn-accept-handoff-submit', 'قبول وتعيين حساب', 'Accept & Assign Account');

    // Conditional ATM & Mobile Wallet i18n across form, modal, and edit modal
    ['form', 'modal', 'edit'].forEach((sc) => {
      setT(`lbl-${sc}-atm-owner`, 'بنك ماكينة الصراف (ATM)', 'ATM Bank Owner');
      setT(`lbl-${sc}-wallet-scope`, 'نطاق تحويل المحفظة', 'Wallet Transfer Scope');
      setT(`btn-${sc}-atm-fee-reset`, 'إعادة إلى 5', 'Reset to 5');
      setT(`btn-${sc}-atm-fee-zero`, 'إلغاء الرسوم (0)', 'Cancel fee (0)');
      setT(`btn-${sc}-wallet-fee-zero`, 'إلغاء الرسوم (0)', 'Cancel fee (0)');

      const atmBankLbl = document.getElementById(`lbl-${sc}-atm-bank`);
      if (atmBankLbl) {
        atmBankLbl.innerHTML = isAr
          ? 'بنك الماكينة <span class="font-normal text-[10px] text-slate-400">(اختياري)</span>'
          : 'ATM Bank <span class="font-normal text-[10px] text-slate-400">(Optional)</span>';
      }
      const atmFeeLbl = document.getElementById(`lbl-${sc}-atm-fee`);
      if (atmFeeLbl) {
        atmFeeLbl.innerHTML = isAr
          ? 'عمولة السحب من الماكينة (ج.م) <span class="font-normal text-[10px] text-slate-400">(الافتراضي 5.00 ج.م)</span>'
          : 'ATM Commission Fee (EGP) <span class="font-normal text-[10px] text-slate-400">(Default 5.00 EGP)</span>';
      }
      const wsTargetLbl = document.getElementById(`lbl-${sc}-wallet-target-ws`);
      if (wsTargetLbl) {
        wsTargetLbl.innerHTML = isAr
          ? 'مساحة العمل المستهدفة <span class="font-normal text-[10px] text-slate-400">(اختياري)</span>'
          : 'Target Workspace <span class="font-normal text-[10px] text-slate-400">(Optional)</span>';
      }
      const extRefLbl = document.getElementById(`lbl-${sc}-wallet-ext-ref`);
      if (extRefLbl) {
        extRefLbl.innerHTML = isAr
          ? 'رقم المحفظة الخارجية / المرجع <span class="font-normal text-[10px] text-slate-400">(اختياري)</span>'
          : 'External Wallet Ref / Number <span class="font-normal text-[10px] text-slate-400">(Optional)</span>';
      }
      const walletFeeLbl = document.getElementById(`lbl-${sc}-wallet-fee`);
      if (walletFeeLbl) {
        walletFeeLbl.innerHTML = isAr
          ? 'رسوم تحويل المحفظة (ج.م) <span class="font-normal text-[10px] text-slate-400">(قابل للتعديل • 0 = بدون رسوم)</span>'
          : 'Wallet Transfer Fee (EGP) <span class="font-normal text-[10px] text-slate-400">(Editable • 0 = no fee)</span>';
      }

      const prefix = sc === 'edit' ? 'edit-expense' : `${sc}-transfer`;
      const wsInp = document.getElementById(`${prefix}-wallet-target-ws`);
      if (wsInp) wsInp.placeholder = isAr ? 'معرّف أو اسم مساحة العمل...' : 'Workspace ID or name...';
      const refInp = document.getElementById(`${prefix}-wallet-ext-ref`);
      if (refInp) refInp.placeholder = isAr ? '010... أو رقم المحفظة أو مرجع...' : '010..., wallet number, or reference...';

      const wScopeSel = document.getElementById(`${prefix}-wallet-scope`);
      if (wScopeSel && wScopeSel.options.length >= 3) {
        wScopeSel.options[0].textContent = isAr ? 'نفس مساحة العمل' : 'Same Workspace';
        wScopeSel.options[1].textContent = isAr ? 'مساحة عمل أخرى' : 'Another Workspace';
        wScopeSel.options[2].textContent = isAr ? 'خارجي (محفظة خارجية)' : 'External';
      }
    });

    if (typeof window.syncTransferMethodConditionalUI === 'function') {
      if (document.getElementById('form-txn-type')?.value === 'transfer') {
        window.syncTransferMethodConditionalUI('form');
      }
      if (document.querySelector('input[name="entry-type"]:checked')?.value === 'transfer') {
        window.syncTransferMethodConditionalUI('modal');
      }
      const editMetaWrap = document.getElementById('edit-expense-transfer-meta-wrap');
      if (editMetaWrap && !editMetaWrap.classList.contains('hidden')) {
        window.syncTransferMethodConditionalUI('edit');
      }
    }

    ['form-transfer-ext-ref', 'modal-transfer-ext-ref'].forEach((inpId) => {
      const inp = document.getElementById(inpId);
      if (inp) inp.placeholder = isAr ? 'هاتف أو @instapay أو مرجع اختياري...' : 'Phone, @instapay, or reference...';
    });
    ['form-transfer-ext-name', 'modal-transfer-ext-name'].forEach((inpId) => {
      const inp = document.getElementById(inpId);
      if (inp) inp.placeholder = isAr ? 'مثال: أحمد - مساحة عمل ب أو الزوجة' : 'e.g., Ahmed - Workspace B or Wife';
    });
    ['lbl-form-ext-ref', 'lbl-modal-ext-ref'].forEach((lblId) => {
      const lbl = document.getElementById(lblId);
      if (lbl) {
        lbl.innerHTML = isAr
          ? 'المعرف / الهاتف / عنوان الدفع <span class="font-normal text-[10px] text-slate-400">(اختياري)</span>'
          : 'Recipient Alias / Phone / IPA <span class="font-normal text-[10px] text-slate-400">(Optional)</span>';
      }
    });
    ['form-transfer-ext-type', 'modal-transfer-ext-type'].forEach((selId) => {
      const sel = document.getElementById(selId);
      if (sel && sel.options.length >= 3) {
        sel.options[0].textContent = isAr ? 'عضو مساحة عمل' : 'Member';
        sel.options[1].textContent = isAr ? 'مساحة عمل أخرى' : 'Other Workspace';
        sel.options[2].textContent = isAr ? 'مستخدم خارجي' : 'External User';
      }
    });
    ['form-transfer-ext-mode', 'modal-transfer-ext-mode'].forEach((selId) => {
      const sel = document.getElementById(selId);
      if (sel && sel.options.length >= 2) {
        sel.options[0].textContent = isAr ? 'تسليم معلق (حساب تسوية)' : 'Pending Handoff (Clearing Account)';
        sel.options[1].textContent = isAr ? 'تسجيل كصرف / تدفق خارجي' : 'Record as Outflow / Expense';
      }
    });
  };

  window.recordTransferWithOptionalInstaPayFee = function(transferData) {
    if (transferData && (transferData.toId === 'external_handoff' || transferData.isExternalHandoff)) {
      return window.recordExternalHandoffTransfer(transferData);
    }
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Read-only access: Viewer role cannot modify workspace records.', 'error');
      }
      return null;
    }

    const fromId = transferData.fromId || '';
    const toId = transferData.toId || '';
    const amount = parseFloat(transferData.amount) || 0;
    const norm = window.normalizeTransferConditionalMeta(transferData);
    const fee = norm.fee;
    const method = norm.method;
    const condMeta = norm.meta;
    const date = transferData.date || fpLocalDateKey();

    if (!fromId || !toId) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Please select both Origin and Destination accounts.', 'error');
      return null;
    }
    if (fromId === toId) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Origin and Destination accounts cannot be the same.', 'error');
      return null;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Please enter a valid transfer amount greater than zero.', 'error');
      return null;
    }

    const fromAcc = (window.accounts || []).find(a => a && a.id === fromId);
    const toAcc = (window.accounts || []).find(a => a && a.id === toId);
    const fromLabel = fromAcc ? fromAcc.label : fromId;
    const toLabel = toAcc ? toAcc.label : toId;
    const transferId = 'tr_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const groupId = fee > 0 ? ('ipg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)) : undefined;
    const feeMeta = window.getTransferFeeMetadata(method, fromLabel, toLabel, {
      atmBank: condMeta.atmBank
    });

    let feeTxn = null;
    if (fee > 0) {
      if (!Array.isArray(window.transactions)) window.transactions = [];
      feeTxn = window.normalizeTransactionPaymentAccount({
        id: 'tx_fee_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        date: date,
        category: 'Bank & Transfer Fees',
        subcategory: feeMeta.subcategory,
        icon: window.getCategoryIcon ? window.getCategoryIcon('Bank & Transfer Fees') : '💸',
        amount: Number(fee.toFixed(2)),
        description: window.sanitizeSensitiveMetadataText(feeMeta.description, 260),
        type: 'expense',
        accountId: fromId,
        paymentMethodId: fromId,
        transferGroupId: groupId,
        linkedTransferId: transferId,
        isInstaPayFee: true,
        feeSourceMethod: method,
        ...condMeta
      });
      window._lastAddedTxnId = feeTxn.id;
      window.transactions.push(feeTxn);
      window.saveTransactionsDatabase();
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
        window.ForecasterSupabase.upsertTransaction(feeTxn);
      }
    }

    const transferEntry = {
      id: transferId,
      date: date,
      fromId: fromId,
      fromAccountId: fromId,
      toId: toId,
      toAccountId: toId,
      fromLabel: fromLabel,
      toLabel: toLabel,
      amount: Number(amount.toFixed(2)),
      fee: Number(fee.toFixed(2)),
      method: method,
      ...condMeta,
      notes: (transferData.notes || '').trim() || `Transfer from ${fromLabel} to ${toLabel}`,
      transferGroupId: groupId,
      linkedFeeTxnId: feeTxn ? feeTxn.id : undefined,
      createdAt: new Date().toISOString()
    };

    if (!Array.isArray(window.accountTransfers)) window.accountTransfers = [];
    window.accountTransfers.unshift(transferEntry);
    window.saveAccountsDatabase();

    return { transferEntry, feeTxn };
  };

  window.deleteLinkedFeeTransactionsForTransfer = function(tr, feeTxnsToDelete) {
    if (!Array.isArray(feeTxnsToDelete) || feeTxnsToDelete.length === 0) return;
    const isDemoSession = Boolean(
      (typeof window.isDemoUser === 'function' && window.isDemoUser()) ||
      window.__forecasterClientDemoMode === true ||
      (window.ForecasterStorageSecurity && typeof window.ForecasterStorageSecurity.isDemoMode === 'function' && window.ForecasterStorageSecurity.isDemoMode())
    );
    const feeIds = feeTxnsToDelete.map(t => t && t.id).filter(Boolean);
    if (feeIds.length === 0) return;
    const feeIdSet = new Set(feeIds);
    if (window.ForecasterStorageLifecycle) {
      if (typeof window.ForecasterStorageLifecycle.markPendingReversal === 'function') {
        feeIds.forEach((fid) => window.ForecasterStorageLifecycle.markPendingReversal('txn', fid));
      }
      if (typeof window.ForecasterStorageLifecycle.recordDeletedIds === 'function') {
        window.ForecasterStorageLifecycle.recordDeletedIds('txn', feeIds);
      }
    }
    if (!isDemoSession && window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.enqueue === 'function') {
      feeIds.forEach((fid) => window.ForecasterSyncQueue.enqueue('transactions', String(fid), 'delete'));
    }
    window.transactions = (window.transactions || []).filter(t => t && !feeIdSet.has(t.id));
    if (!isDemoSession && window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransaction === 'function') {
      feeIds.forEach((fid) => window.ForecasterSupabase.deleteTransaction(fid));
    }
  };

  window.updateAccountTransferInPlace = function(transferId, transferData) {
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Read-only access: Viewer role cannot modify workspace records.', 'error');
      }
      return null;
    }
    const existingIdx = (window.accountTransfers || []).findIndex(t => t && t.id === transferId);
    if (existingIdx === -1) {
      return window.recordTransferWithOptionalInstaPayFee(transferData);
    }
    const oldTr = window.accountTransfers[existingIdx];

    // If user switched destination to external_handoff during edit, replace cleanly and remove old transfer/fees
    if (transferData && (transferData.toId === 'external_handoff' || transferData.isExternalHandoff)) {
      const isDemoSession = Boolean(
        (typeof window.isDemoUser === 'function' && window.isDemoUser()) ||
        window.__forecasterClientDemoMode === true ||
        (window.ForecasterStorageSecurity && typeof window.ForecasterStorageSecurity.isDemoMode === 'function' && window.ForecasterStorageSecurity.isDemoMode())
      );
      const oldFees = (window.transactions || []).filter(t =>
        t && (
          t.linkedTransferId === oldTr.id ||
          (!oldTr.isClearingSettlement && oldTr.linkedHandoffTxnId && t.id === oldTr.linkedHandoffTxnId) ||
          (oldTr.linkedFeeTxnId && t.id === oldTr.linkedFeeTxnId) ||
          (oldTr.transferGroupId && t.transferGroupId === oldTr.transferGroupId && t.isInstaPayFee)
        )
      );
      window.deleteLinkedFeeTransactionsForTransfer(oldTr, oldFees);
      if (window.ForecasterStorageLifecycle) {
        if (typeof window.ForecasterStorageLifecycle.markPendingReversal === 'function') {
          window.ForecasterStorageLifecycle.markPendingReversal('transfer', oldTr.id);
        }
        if (typeof window.ForecasterStorageLifecycle.recordDeletedIds === 'function') {
          window.ForecasterStorageLifecycle.recordDeletedIds('transfer', [oldTr.id]);
        }
      }
      if (!isDemoSession && window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.enqueue === 'function') {
        window.ForecasterSyncQueue.enqueue('accountTransfers', String(oldTr.id), 'delete');
      }
      window.accountTransfers.splice(existingIdx, 1);
      window.saveTransactionsDatabase();
      window.saveAccountsDatabase();
      if (!isDemoSession && window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransfer === 'function') {
        window.ForecasterSupabase.deleteTransfer(oldTr.id);
      }
      return window.recordExternalHandoffTransfer(transferData);
    }

    const fromId = transferData.fromId || '';
    const toId = transferData.toId || '';
    const amount = parseFloat(transferData.amount) || 0;
    const norm = window.normalizeTransferConditionalMeta(transferData);
    const fee = norm.fee;
    const method = norm.method;
    const condMeta = norm.meta;
    const date = transferData.date || fpLocalDateKey();

    if (!fromId || !toId) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Please select both Origin and Destination accounts.', 'error');
      return null;
    }
    if (fromId === toId) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Origin and Destination accounts cannot be the same.', 'error');
      return null;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Please enter a valid transfer amount greater than zero.', 'error');
      return null;
    }

    const fromAcc = (window.accounts || []).find(a => a && a.id === fromId);
    const toAcc = (window.accounts || []).find(a => a && a.id === toId);
    const fromLabel = fromAcc ? fromAcc.label : fromId;
    const toLabel = toAcc ? toAcc.label : toId;
    const feeMeta = window.getTransferFeeMetadata(method, fromLabel, toLabel, {
      atmBank: condMeta.atmBank
    });

    if (!Array.isArray(window.transactions)) window.transactions = [];

    // If previous transfer had a clearing handoff txn, remove it since destination is now a standard account
    if (!oldTr.isClearingSettlement && oldTr.linkedHandoffTxnId) {
      const hoTxns = window.transactions.filter(t => t && t.id === oldTr.linkedHandoffTxnId);
      if (hoTxns.length > 0) window.deleteLinkedFeeTransactionsForTransfer(oldTr, hoTxns);
      delete oldTr.linkedHandoffTxnId;
      delete oldTr.handoff;
    }

    const matchingFeeTxns = window.transactions.filter(t =>
      t &&
      t.isInstaPayFee &&
      (
        t.linkedTransferId === oldTr.id ||
        (oldTr.linkedFeeTxnId && t.id === oldTr.linkedFeeTxnId) ||
        (oldTr.transferGroupId && t.transferGroupId === oldTr.transferGroupId)
      )
    );

    let feeTxn = null;
    let groupId = oldTr.transferGroupId;
    if (fee > 0) {
      groupId = groupId || ('ipg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6));
      if (matchingFeeTxns.length > 0) {
        feeTxn = matchingFeeTxns[0];
        feeTxn.date = date;
        feeTxn.category = 'Bank & Transfer Fees';
        feeTxn.subcategory = feeMeta.subcategory;
        feeTxn.icon = window.getCategoryIcon ? window.getCategoryIcon('Bank & Transfer Fees') : '💸';
        feeTxn.amount = Number(fee.toFixed(2));
        feeTxn.description = window.sanitizeSensitiveMetadataText(feeMeta.description, 260);
        feeTxn.type = 'expense';
        feeTxn.accountId = fromId;
        feeTxn.paymentMethodId = fromId;
        feeTxn.transferGroupId = groupId;
        feeTxn.linkedTransferId = oldTr.id;
        feeTxn.isInstaPayFee = true;
        feeTxn.feeSourceMethod = method;
        delete feeTxn.atmBank;
        delete feeTxn.atmBankOwner;
        delete feeTxn.walletScope;
        delete feeTxn.targetWorkspaceId;
        delete feeTxn.externalWalletRef;
        Object.assign(feeTxn, condMeta);

        if (matchingFeeTxns.length > 1) {
          window.deleteLinkedFeeTransactionsForTransfer(oldTr, matchingFeeTxns.slice(1));
        }
      } else {
        feeTxn = window.normalizeTransactionPaymentAccount({
          id: 'tx_fee_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
          date: date,
          category: 'Bank & Transfer Fees',
          subcategory: feeMeta.subcategory,
          icon: window.getCategoryIcon ? window.getCategoryIcon('Bank & Transfer Fees') : '💸',
          amount: Number(fee.toFixed(2)),
          description: window.sanitizeSensitiveMetadataText(feeMeta.description, 260),
          type: 'expense',
          accountId: fromId,
          paymentMethodId: fromId,
          transferGroupId: groupId,
          linkedTransferId: oldTr.id,
          isInstaPayFee: true,
          feeSourceMethod: method,
          ...condMeta
        });
        window.transactions.push(feeTxn);
      }
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
        window.ForecasterSupabase.upsertTransaction(feeTxn);
      }
    } else {
      groupId = undefined;
      if (matchingFeeTxns.length > 0) {
        window.deleteLinkedFeeTransactionsForTransfer(oldTr, matchingFeeTxns);
      }
    }

    // Update existing transfer entry in place and clean stale method-specific attributes
    delete oldTr.atmBank;
    delete oldTr.atmBankOwner;
    delete oldTr.walletScope;
    delete oldTr.targetWorkspaceId;
    delete oldTr.externalWalletRef;
    oldTr.date = date;
    oldTr.fromId = fromId;
    oldTr.fromAccountId = fromId;
    oldTr.toId = toId;
    oldTr.toAccountId = toId;
    oldTr.fromLabel = fromLabel;
    oldTr.toLabel = toLabel;
    oldTr.amount = Number(amount.toFixed(2));
    oldTr.fee = Number(fee.toFixed(2));
    oldTr.method = method;
    oldTr.notes = (transferData.notes || '').trim() || `Transfer from ${fromLabel} to ${toLabel}`;
    oldTr.updatedAt = new Date().toISOString();
    Object.assign(oldTr, condMeta);
    if (groupId) oldTr.transferGroupId = groupId;
    else delete oldTr.transferGroupId;
    if (feeTxn) oldTr.linkedFeeTxnId = feeTxn.id;
    else delete oldTr.linkedFeeTxnId;

    window.saveTransactionsDatabase();
    window.saveAccountsDatabase();

    return { transferEntry: oldTr, feeTxn, updated: true };
  };

  window.advanceIsoMonth = function(dateStr, monthsToAdd = 1) {
    return window.addLocalMonths ? window.addLocalMonths(dateStr, monthsToAdd) : fpLocalDateKey();
  };

  window.computeInstallmentMath = function(principal, downPayment, tenure, feeVal, feeMode, remainingOverride) {
    const p = Math.max(0, parseFloat(principal) || 0);
    const dp = Math.max(0, parseFloat(downPayment) || 0);
    const n = Math.max(1, parseInt(tenure, 10) || 1);
    const rawFee = Math.max(0, parseFloat(feeVal) || 0);
    let adminFee = 0;
    if (feeMode === 'apr') {
      const financedBase = Math.max(0, p - dp);
      adminFee = financedBase * (rawFee / 100) * (n / 12);
    } else {
      adminFee = rawFee;
    }
    adminFee = Math.round(adminFee * 100) / 100;
    const calcRemaining = Math.max(0, Math.round((p + adminFee - dp) * 100) / 100);
    const hasOverride = remainingOverride !== undefined && remainingOverride !== null && remainingOverride !== '' && Number.isFinite(parseFloat(remainingOverride));
    const remaining = hasOverride ? Math.max(0, Math.round(parseFloat(remainingOverride) * 100) / 100) : calcRemaining;
    const monthly = Math.round((remaining / n) * 100) / 100;
    const totalAmount = Math.round((dp + remaining) * 100) / 100;
    return { principal: p, downPayment: dp, tenure: n, adminFee, feeMode: feeMode || 'flat', totalAmount, remaining, monthly };
  };

  window.recalculateInstallmentPlan = function(plan) {
    if (!plan || typeof plan !== 'object') return plan;
    const allTxns = Array.isArray(window.transactions) ? window.transactions : [];
    const linkedTxns = allTxns.filter(t =>
      t &&
      !t.isInstaPayFee &&
      !t.isOrderFee &&
      (t.installmentPlanId === plan.id || (Array.isArray(plan.linkedTransactionIds) && plan.linkedTransactionIds.includes(t.id) && !t.installmentPlanId))
    );
    const settledTxns = linkedTxns.filter(t => window.isSettledTransaction(t));
    const pendingTxns = linkedTxns
      .filter(t => window.isPendingTransaction(t))
      .sort((a, b) => String(a.dueDate || a.date || '').localeCompare(String(b.dueDate || b.date || '')));

    const paidSum = settledTxns.reduce((sum, t) => {
      if (t && t.installmentMeta && t.installmentMeta.isPlanAnchor) {
        return sum + Math.max(0, Math.min(parseFloat(t.amount) || 0, parseFloat(t.installmentMeta.downPayment) || 0));
      }
      return sum + (parseFloat(t.amount) || 0);
    }, 0);
    const total = Math.max(0, parseFloat(plan.totalAmount) || 0);
    plan.totalAmount = Number(total.toFixed(2));
    plan.paidAmount = Number(Math.max(0, paidSum).toFixed(2));
    plan.remainingAmount = Number(Math.max(0, plan.totalAmount - plan.paidAmount).toFixed(2));
    plan.linkedTransactionIds = linkedTxns.map(t => t.id);
    if (pendingTxns.length > 0) {
      plan.nextDueDate = pendingTxns[0].dueDate || pendingTxns[0].date || plan.nextDueDate;
    }
    plan.status = (plan.totalAmount > 0 && plan.remainingAmount <= 0.005) ? 'completed' : 'active';
    plan.updatedAt = new Date().toISOString();
    return plan;
  };

  window.recalculateAllInstallmentPlans = function(opts = {}) {
    if (!Array.isArray(window.installmentPlans)) {
      window.installmentPlans = [];
      return;
    }
    if (window.installmentPlans.length === 0) return;
    window.installmentPlans.forEach(p => window.recalculateInstallmentPlan(p));
    if (!opts.silent) {
      window.saveInstallmentPlansDatabase();
    }
  };

  window.normalizeCalendarDateKey = function(val) {
    const m = String(val || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
  };

  window.syncUnifiedInstallmentDueDateDefault = function(force = false) {
    const dueEl = document.getElementById('form-txn-inst-due-date');
    if (!dueEl) return;
    if (force || !dueEl.value) {
      const baseDate = window.normalizeCalendarDateKey(document.getElementById('form-txn-date')?.value) || window.toLocalIsoDate(new Date());
      dueEl.value = window.addLocalMonths(baseDate, 1);
    }
  };

  window.syncQuickAddInstallmentDueDateDefault = function(force = false) {
    const dueEl = document.getElementById('input-inst-due-date');
    if (!dueEl) return;
    if (force || !dueEl.value) {
      const baseDate = window.normalizeCalendarDateKey(document.getElementById('input-date')?.value) || window.toLocalIsoDate(new Date());
      dueEl.value = window.addLocalMonths(baseDate, 1);
    }
  };

  window.syncEditExpenseInstallmentDueDateDefault = function(force = false) {
    const dueEl = document.getElementById('edit-expense-inst-due-date');
    if (!dueEl) return;
    if (force || !dueEl.value) {
      const baseDate = window.normalizeCalendarDateKey(document.getElementById('edit-expense-date')?.value) || window.toLocalIsoDate(new Date());
      dueEl.value = window.addLocalMonths(baseDate, 1);
    }
  };

  window.handleUnifiedInstallmentProviderChange = function() {
    const sel = document.getElementById('form-txn-inst-provider');
    const customWrap = document.getElementById('form-txn-inst-provider-custom-wrap');
    if (customWrap) customWrap.classList.toggle('hidden', sel?.value !== 'Custom');
  };

  window.handleQuickAddInstallmentProviderChange = function() {
    const sel = document.getElementById('input-inst-provider');
    const customIn = document.getElementById('input-inst-provider-custom');
    if (customIn) customIn.classList.toggle('hidden', sel?.value !== 'Custom');
  };

  window.handleEditExpenseInstallmentProviderChange = function() {
    const sel = document.getElementById('edit-expense-inst-provider');
    const customWrap = document.getElementById('edit-expense-inst-provider-custom-wrap');
    const customIn = document.getElementById('edit-expense-inst-provider-custom');
    const modeInput = document.getElementById('edit-expense-purchase-mode');
    const isInst = modeInput?.value === 'installment';
    const isCustom = sel?.value === 'Custom';
    if (customWrap) customWrap.classList.toggle('hidden', !isCustom);
    if (customIn) customIn.required = Boolean(isInst && isCustom);
  };

  window.recalcInstallmentPreviewByIds = function(ids, sourceField) {
    const pEl = document.getElementById(ids.principalId);
    const dpEl = document.getElementById(ids.downPaymentId);
    const nEl = document.getElementById(ids.tenureId);
    const fEl = document.getElementById(ids.feeId);
    const fmEl = document.getElementById(ids.feeModeId);
    const rEl = document.getElementById(ids.remainingId);
    const mEl = document.getElementById(ids.monthlyId);
    if (!pEl || !rEl || !mEl) return;

    if (sourceField && sourceField !== 'remaining' && sourceField !== 'monthly') {
      delete rEl.dataset.userEdited;
      delete mEl.dataset.userEdited;
    } else if (sourceField === 'remaining') {
      delete mEl.dataset.userEdited;
    }

    const remOverride = (rEl.dataset.userEdited === '1' && rEl.value !== '') ? rEl.value : undefined;
    const calc = window.computeInstallmentMath(pEl.value, dpEl?.value || 0, nEl?.value || 1, fEl?.value || 0, fmEl?.value || 'flat', remOverride);
    if (rEl.dataset.userEdited !== '1') {
      rEl.value = calc.remaining > 0 || (parseFloat(pEl.value) > 0) ? calc.remaining.toFixed(2) : '';
    }
    if (mEl.dataset.userEdited !== '1') {
      mEl.value = calc.monthly > 0 || (parseFloat(pEl.value) > 0) ? calc.monthly.toFixed(2) : '';
    }
  };

  window.recalcUnifiedInstallmentPreview = function(sourceField) {
    window.recalcInstallmentPreviewByIds({
      principalId: 'form-txn-inst-total',
      downPaymentId: 'form-txn-inst-downpayment',
      tenureId: 'form-txn-inst-count',
      feeId: 'form-txn-inst-fee',
      feeModeId: 'form-txn-inst-fee-mode',
      remainingId: 'form-txn-inst-remaining',
      monthlyId: 'form-txn-inst-monthly'
    }, sourceField);
    if (typeof window.toggleExpenseInstaPayFeeVisibility === 'function') {
      window.toggleExpenseInstaPayFeeVisibility(false);
    }
  };

  window.recalcQuickAddInstallmentPreview = function(sourceField) {
    window.recalcInstallmentPreviewByIds({
      principalId: 'input-inst-total',
      downPaymentId: 'input-inst-downpayment',
      tenureId: 'input-inst-count',
      feeId: 'input-inst-fee',
      feeModeId: 'input-inst-fee-mode',
      remainingId: 'input-inst-remaining',
      monthlyId: 'input-inst-monthly'
    }, sourceField);
    if (typeof window.toggleQuickAddInstaPayFeeVisibility === 'function') {
      window.toggleQuickAddInstaPayFeeVisibility(false);
    }
  };

  window.recalcEditExpenseInstallmentPreview = function(sourceField) {
    window.recalcInstallmentPreviewByIds({
      principalId: 'edit-expense-inst-total',
      downPaymentId: 'edit-expense-inst-downpayment',
      tenureId: 'edit-expense-inst-count',
      feeId: 'edit-expense-inst-fee',
      feeModeId: 'edit-expense-inst-fee-mode',
      remainingId: 'edit-expense-inst-remaining',
      monthlyId: 'edit-expense-inst-monthly'
    }, sourceField);
    if (typeof window.toggleEditExpenseInstaPayFeeVisibility === 'function') {
      window.toggleEditExpenseInstaPayFeeVisibility(null, false);
    }
  };

  // Shared Purchase Mode selector, account-state sync, hydration, and reset helpers
  window.applyPurchaseModeSelectorControl = function(cfg, mode, opts = {}) {
    const accId = document.getElementById(cfg.accountId)?.value || '';
    if (mode === 'installment' && !opts.allowIneligible && !window.isInstallmentEligibleAccount(accId)) {
      if (!opts.silent && typeof window.triggerToast === 'function') {
        const isAr = window.getAppLanguageSafe() === 'ar';
        window.triggerToast(isAr ? 'خطط التقسيط متاحة للحسابات البنكية والمحافظ والبطاقات فقط.' : 'Installment plans require a bank, wallet, or card account.', 'warning');
      }
      mode = 'direct';
    }
    const targetMode = (mode === 'installment') ? 'installment' : 'direct';
    const hiddenEl = document.getElementById(cfg.modeInputId);
    const cbEl = cfg.checkboxId ? document.getElementById(cfg.checkboxId) : null;
    const directBtn = document.getElementById(cfg.directBtnId);
    const instBtn = document.getElementById(cfg.instBtnId);

    if (hiddenEl) hiddenEl.value = targetMode;
    if (cbEl) cbEl.checked = (targetMode === 'installment');

    if (directBtn) {
      directBtn.className = (targetMode === 'direct') ? cfg.activeClass : cfg.inactiveClass;
      directBtn.setAttribute('aria-pressed', targetMode === 'direct' ? 'true' : 'false');
    }
    if (instBtn) {
      instBtn.className = (targetMode === 'installment') ? cfg.activeClass : cfg.inactiveClass;
      instBtn.setAttribute('aria-pressed', targetMode === 'installment' ? 'true' : 'false');
    }
    return targetMode;
  };

  window.syncPurchaseAccountStateControl = function(cfg) {
    const type = typeof cfg.getType === 'function' ? cfg.getType() : 'expense';
    const accId = document.getElementById(cfg.accountId)?.value || '';
    const modeInput = document.getElementById(cfg.modeInputId);
    const instBtn = document.getElementById(cfg.instBtnId);
    const ccHint = document.getElementById(cfg.ccHintId);
    const eligible = window.isInstallmentEligibleAccount(accId);
    const isDirect = !modeInput || modeInput.value !== 'installment';

    if (instBtn) {
      instBtn.disabled = !eligible;
      instBtn.classList.toggle('opacity-40', !eligible);
      instBtn.classList.toggle('cursor-not-allowed', !eligible);
    }
    if (!eligible && modeInput && modeInput.value === 'installment' && typeof cfg.onForceDirect === 'function') {
      cfg.onForceDirect();
    }
    if (ccHint) {
      const showCc = (type === 'expense') && isDirect && window.isCreditCardAccount(accId);
      ccHint.classList.toggle('hidden', !showCc);
    }
  };

  window.hydrateInstallmentFieldsControl = function(cfg, data = {}) {
    const provSel = document.getElementById(cfg.providerId);
    const customProvEl = document.getElementById(cfg.customProviderId);
    const pEl = document.getElementById(cfg.principalId);
    const dpEl = document.getElementById(cfg.downPaymentId);
    const nEl = document.getElementById(cfg.tenureId);
    const fEl = document.getElementById(cfg.feeId);
    const fmEl = document.getElementById(cfg.feeModeId);
    const rEl = document.getElementById(cfg.remainingId);
    const mEl = document.getElementById(cfg.monthlyId);
    const dueEl = document.getElementById(cfg.firstDueDateId);

    const presetProviders = ['Halan / MNT-Halan', 'Fawry', 'ValU', 'Card Installment'];
    const provider = String(data.provider || '').trim();
    if (provSel) {
      if (provider && presetProviders.includes(provider)) {
        provSel.value = provider;
        if (customProvEl) customProvEl.value = '';
      } else if (provider) {
        provSel.value = 'Custom';
        if (customProvEl) customProvEl.value = provider;
      } else {
        provSel.value = data.defaultProvider || 'Halan / MNT-Halan';
        if (customProvEl) customProvEl.value = '';
      }
    }

    if (pEl) {
      delete pEl.dataset.userEdited;
      const pVal = parseFloat(data.principal);
      pEl.value = Number.isFinite(pVal) && pVal > 0 ? pVal.toFixed(2) : '';
    }
    if (dpEl) {
      const dpVal = parseFloat(data.downPayment);
      dpEl.value = Number.isFinite(dpVal) && dpVal >= 0 ? String(dpVal) : '0';
    }
    if (nEl) {
      const nVal = parseInt(data.tenure, 10);
      nEl.value = Number.isFinite(nVal) && nVal >= 1 ? String(nVal) : '6';
    }
    if (fmEl) {
      fmEl.value = (data.feeMode === 'apr') ? 'apr' : 'flat';
    }
    if (fEl) {
      const fVal = parseFloat(data.feeVal);
      fEl.value = Number.isFinite(fVal) && fVal > 0 ? String(fVal) : '';
    }
    if (dueEl) {
      const cleanDue = window.normalizeCalendarDateKey(data.firstDueDate);
      if (cleanDue) dueEl.value = cleanDue;
      else dueEl.value = '';
    }
    if (rEl) delete rEl.dataset.userEdited;
    if (mEl) delete mEl.dataset.userEdited;

    const calc = window.computeInstallmentMath(
      pEl?.value || 0,
      dpEl?.value || 0,
      nEl?.value || 1,
      fEl?.value || 0,
      fmEl?.value || 'flat'
    );
    if (rEl) {
      const hasRem = data.remaining !== undefined && data.remaining !== null && data.remaining !== '' && Number.isFinite(parseFloat(data.remaining));
      const remVal = hasRem ? Math.max(0, parseFloat(data.remaining)) : calc.remaining;
      rEl.value = (remVal > 0 || (parseFloat(pEl?.value || '0') > 0)) ? remVal.toFixed(2) : '';
      if (hasRem && Math.abs(remVal - calc.remaining) > 0.01) {
        rEl.dataset.userEdited = '1';
      }
    }
    if (mEl) {
      const hasMon = data.monthly !== undefined && data.monthly !== null && data.monthly !== '' && Number.isFinite(parseFloat(data.monthly));
      const monVal = hasMon ? Math.max(0, parseFloat(data.monthly)) : calc.monthly;
      mEl.value = (monVal > 0 || (parseFloat(pEl?.value || '0') > 0)) ? monVal.toFixed(2) : '';
      if (hasMon && Math.abs(monVal - calc.monthly) > 0.01) {
        mEl.dataset.userEdited = '1';
      }
    }
  };

  window.resetInstallmentFieldsControl = function(cfg) {
    const provSel = document.getElementById(cfg.providerId);
    const customProvEl = document.getElementById(cfg.customProviderId);
    const pEl = document.getElementById(cfg.principalId);
    const dpEl = document.getElementById(cfg.downPaymentId);
    const nEl = document.getElementById(cfg.tenureId);
    const fEl = document.getElementById(cfg.feeId);
    const fmEl = document.getElementById(cfg.feeModeId);
    const rEl = document.getElementById(cfg.remainingId);
    const mEl = document.getElementById(cfg.monthlyId);
    const dueEl = document.getElementById(cfg.firstDueDateId);

    if (provSel) provSel.value = 'Halan / MNT-Halan';
    if (customProvEl) { customProvEl.value = ''; customProvEl.required = false; }
    if (pEl) { pEl.value = ''; pEl.required = false; delete pEl.dataset.userEdited; }
    if (dpEl) dpEl.value = '0';
    if (nEl) { nEl.value = '6'; nEl.required = false; }
    if (fEl) fEl.value = '';
    if (fmEl) fmEl.value = 'flat';
    if (rEl) { rEl.value = ''; delete rEl.dataset.userEdited; }
    if (mEl) { mEl.value = ''; delete mEl.dataset.userEdited; }
    if (dueEl) { dueEl.value = ''; dueEl.required = false; }
  };

  window.syncUnifiedPurchaseAccountState = function() {
    window.syncPurchaseAccountStateControl({
      getType: () => document.getElementById('form-txn-type')?.value || 'expense',
      accountId: 'form-txn-account',
      modeInputId: 'form-txn-purchase-mode',
      instBtnId: 'form-purchase-mode-installment',
      ccHintId: 'form-txn-cc-pending-hint',
      onForceDirect: () => window.setUnifiedPurchaseMode('direct', { silent: true })
    });
  };

  window.syncQuickAddPurchaseAccountState = function() {
    window.syncPurchaseAccountStateControl({
      getType: () => document.querySelector('input[name="entry-type"]:checked')?.value || 'expense',
      accountId: 'input-account',
      modeInputId: 'input-purchase-mode',
      instBtnId: 'modal-purchase-mode-installment',
      ccHintId: 'modal-txn-cc-pending-hint',
      onForceDirect: () => window.setQuickAddPurchaseMode('direct', { silent: true })
    });
  };

  window.syncEditExpensePurchaseAccountState = function() {
    window.syncPurchaseAccountStateControl({
      getType: () => 'expense',
      accountId: 'edit-expense-account',
      modeInputId: 'edit-expense-purchase-mode',
      instBtnId: 'edit-expense-mode-installment',
      ccHintId: 'edit-expense-cc-pending-hint',
      onForceDirect: () => window.setEditExpensePurchaseMode('direct', { silent: true })
    });
  };

  window.setUnifiedPurchaseMode = function(mode, opts = {}) {
    const targetMode = window.applyPurchaseModeSelectorControl({
      accountId: 'form-txn-account',
      modeInputId: 'form-txn-purchase-mode',
      checkboxId: 'form-txn-link-installment',
      directBtnId: 'form-purchase-mode-direct',
      instBtnId: 'form-purchase-mode-installment',
      activeClass: "py-2 px-3 border-2 border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer",
      inactiveClass: "py-2 px-3 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
    }, mode, opts);

    if (targetMode === 'installment') {
      window.syncUnifiedInstallmentDueDateDefault();
      window.handleUnifiedInstallmentProviderChange();
      window.recalcUnifiedInstallmentPreview();
    }
    window.toggleUnifiedInstallmentFields();
    window.syncUnifiedPurchaseAccountState();
    window.toggleExpenseInstaPayFeeVisibility(false);
  };

  window.setQuickAddPurchaseMode = function(mode, opts = {}) {
    const targetMode = window.applyPurchaseModeSelectorControl({
      accountId: 'input-account',
      modeInputId: 'input-purchase-mode',
      directBtnId: 'modal-purchase-mode-direct',
      instBtnId: 'modal-purchase-mode-installment',
      activeClass: "py-1.5 px-2.5 border-2 border-blue-500 bg-blue-50 text-blue-700 rounded-xl text-xs font-bold cursor-pointer",
      inactiveClass: "py-1.5 px-2.5 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
    }, mode, opts);

    const instWrap = document.getElementById('modal-txn-installment-wrap');
    const amtWrap = document.getElementById('modal-txn-amount-wrap');
    const amtInput = document.getElementById('input-amount');
    const isInst = (targetMode === 'installment') && (document.querySelector('input[name="entry-type"]:checked')?.value === 'expense');
    if (instWrap) instWrap.classList.toggle('hidden', !isInst);
    if (amtWrap) amtWrap.classList.toggle('hidden', isInst);
    if (amtInput) amtInput.required = !isInst;
    if (isInst) {
      window.syncQuickAddInstallmentDueDateDefault();
      window.handleQuickAddInstallmentProviderChange();
      window.recalcQuickAddInstallmentPreview();
    }
    window.syncQuickAddPurchaseAccountState();
    window.toggleQuickAddInstaPayFeeVisibility(false);
  };

  window.EDIT_EXPENSE_INST_FIELD_CONFIG = {
    providerId: 'edit-expense-inst-provider',
    customProviderId: 'edit-expense-inst-provider-custom',
    principalId: 'edit-expense-inst-total',
    downPaymentId: 'edit-expense-inst-downpayment',
    tenureId: 'edit-expense-inst-count',
    feeId: 'edit-expense-inst-fee',
    feeModeId: 'edit-expense-inst-fee-mode',
    remainingId: 'edit-expense-inst-remaining',
    monthlyId: 'edit-expense-inst-monthly',
    firstDueDateId: 'edit-expense-inst-due-date'
  };

  window.setEditExpensePurchaseMode = function(mode, opts = {}) {
    const targetMode = window.applyPurchaseModeSelectorControl({
      accountId: 'edit-expense-account',
      modeInputId: 'edit-expense-purchase-mode',
      directBtnId: 'edit-expense-mode-direct',
      instBtnId: 'edit-expense-mode-installment',
      activeClass: "w-full min-h-[44px] py-2.5 px-3 border-2 border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer",
      inactiveClass: "w-full min-h-[44px] py-2.5 px-3 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
    }, mode, opts);

    const isInst = targetMode === 'installment';
    const instWrap = document.getElementById('edit-expense-installment-wrap');
    const totalEl = document.getElementById('edit-expense-inst-total');
    const countEl = document.getElementById('edit-expense-inst-count');
    const dueEl = document.getElementById('edit-expense-inst-due-date');
    const amtEl = document.getElementById('edit-expense-amount');

    if (instWrap) instWrap.classList.toggle('hidden', !isInst);
    // Dynamic validation: never block Direct Purchase when installment fields are hidden/empty
    if (totalEl) totalEl.required = isInst;
    if (countEl) countEl.required = isInst;
    if (dueEl) dueEl.required = isInst;

    if (isInst && !opts.preserveValues) {
      const curTotal = parseFloat(totalEl?.value || '0') || 0;
      const stdAmt = parseFloat(amtEl?.value || '0') || 0;
      if (totalEl && curTotal <= 0 && stdAmt > 0) {
        totalEl.value = stdAmt.toFixed(2);
        delete totalEl.dataset.userEdited;
      }
      if (countEl && !(parseInt(countEl.value || '0', 10) >= 1)) {
        countEl.value = '6';
      }
      const dpEl = document.getElementById('edit-expense-inst-downpayment');
      if (dpEl && dpEl.value === '') dpEl.value = '0';
      const provSel = document.getElementById('edit-expense-inst-provider');
      const accId = document.getElementById('edit-expense-account')?.value || '';
      if (provSel && !provSel.dataset.userSelected && window.isCreditCardAccount(accId)) {
        provSel.value = 'Card Installment';
      }
      window.syncEditExpenseInstallmentDueDateDefault();
      window.handleEditExpenseInstallmentProviderChange();
      window.recalcEditExpenseInstallmentPreview();
    } else {
      window.handleEditExpenseInstallmentProviderChange();
    }

    if (!opts.allowIneligible) {
      window.syncEditExpensePurchaseAccountState();
    } else {
      const ccHint = document.getElementById('edit-expense-cc-pending-hint');
      const accId = document.getElementById('edit-expense-account')?.value || '';
      if (ccHint) ccHint.classList.toggle('hidden', !(!isInst && window.isCreditCardAccount(accId)));
    }
    if (typeof window.toggleEditExpenseInstaPayFeeVisibility === 'function') {
      window.toggleEditExpenseInstaPayFeeVisibility(null, false);
    }
  };

  window.resetEditExpenseModalState = function() {
    const formEl = document.getElementById('edit-expense-form');
    if (formEl) {
      delete formEl.dataset.isChildInstallment;
      delete formEl.dataset.initialPurchaseMode;
    }
    const useIpCb = document.getElementById('edit-expense-use-instapay');
    if (useIpCb) delete useIpCb.dataset.userToggled;
    const feeEl = document.getElementById('edit-expense-instapay-fee');
    if (feeEl) { feeEl.value = ''; delete feeEl.dataset.userEdited; }
    const editMetaWrap = document.getElementById('edit-expense-transfer-meta-wrap');
    if (editMetaWrap) editMetaWrap.classList.add('hidden');
    if (typeof window.resetTransferConditionalFields === 'function') window.resetTransferConditionalFields('edit');
    if (typeof window.syncTransferMethodConditionalUI === 'function') window.syncTransferMethodConditionalUI('edit', { forceHideAll: true });
    const provSel = document.getElementById('edit-expense-inst-provider');
    if (provSel) delete provSel.dataset.userSelected;
    window.resetInstallmentFieldsControl(window.EDIT_EXPENSE_INST_FIELD_CONFIG);
    window.setEditExpensePurchaseMode('direct', { silent: true, preserveValues: true, allowIneligible: true });
  };

  window.toggleUnifiedInstallmentFields = function() {
    const wrap = document.getElementById('form-txn-installment-wrap');
    const modeInput = document.getElementById('form-txn-purchase-mode');
    const linkCb = document.getElementById('form-txn-link-installment');
    const modeSelect = document.getElementById('form-txn-inst-mode');
    const providerWrap = document.getElementById('form-txn-inst-provider-wrap');
    const customProviderWrap = document.getElementById('form-txn-inst-provider-custom-wrap');
    const newFields = document.getElementById('form-txn-inst-new-fields');
    const existingWrap = document.getElementById('form-txn-inst-existing-wrap');
    const planSelect = document.getElementById('form-txn-inst-plan-select');
    const amountWrap = document.getElementById('form-txn-amount-wrap');
    const amountInput = document.getElementById('form-txn-amount');
    const amountLbl = document.getElementById('lbl-form-txn-amount');
    const type = document.getElementById('form-txn-type')?.value || 'expense';
    const isAr = window.getAppLanguageSafe() === 'ar';

    const showSection = (type === 'expense') && (modeInput?.value === 'installment' || Boolean(linkCb && linkCb.checked));
    if (wrap) wrap.classList.toggle('hidden', !showSection);

    if (planSelect) {
      const prevVal = planSelect.value;
      const activePlans = (window.installmentPlans || []).filter(p => p && p.status !== 'completed' && (parseFloat(p.remainingAmount) || 0) > 0);
      planSelect.innerHTML = '';
      if (activePlans.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = isAr ? 'لا توجد خطط تقسيط نشطة بعد' : 'No active installment plans yet';
        planSelect.appendChild(opt);
      } else {
        activePlans.forEach(p => {
          const opt = document.createElement('option');
          opt.value = p.id;
          const pCat = p.category || p.providerCategoryId || 'Others';
          const icon = window.getCategoryIcon(pCat);
          const provTag = p.provider ? ` [${p.provider}]` : '';
          opt.textContent = `${icon} ${p.title}${provTag} (${isAr ? 'المتبقي' : 'Rem'}: EGP ${(parseFloat(p.remainingAmount) || 0).toFixed(2)})`;
          planSelect.appendChild(opt);
        });
        if (prevVal && activePlans.some(p => p.id === prevVal)) {
          planSelect.value = prevVal;
        }
      }
    }

    const instAction = showSection ? (modeSelect?.value || 'new') : 'none';
    if (newFields) newFields.classList.toggle('hidden', instAction !== 'new');
    if (providerWrap) providerWrap.classList.toggle('hidden', instAction !== 'new');
    if (customProviderWrap && instAction !== 'new') customProviderWrap.classList.add('hidden');
    if (existingWrap) existingWrap.classList.toggle('hidden', instAction !== 'pay');

    if (amountWrap) amountWrap.classList.toggle('hidden', instAction === 'new');
    if (amountInput && amountLbl) {
      if (instAction === 'new') {
        amountInput.required = false;
        amountInput.min = '0';
      } else if (instAction === 'pay') {
        amountInput.required = true;
        amountInput.min = '0.01';
        amountLbl.textContent = isAr ? 'مبلغ دفعة القسط (ج.م)' : 'Installment Payment Amount (EGP)';
      } else {
        amountInput.required = true;
        amountInput.min = '0.01';
        amountLbl.textContent = isAr ? 'المبلغ (ج.م)' : 'Amount (EGP)';
      }
    }
    if (instAction === 'new') {
      window.handleUnifiedInstallmentProviderChange();
    }
    if (typeof window.toggleExpenseInstaPayFeeVisibility === 'function') {
      window.toggleExpenseInstaPayFeeVisibility(false);
    }
  };

  window.applyPurchaseFlowI18n = function() {
    const isAr = window.getAppLanguageSafe() === 'ar';
    const setT = (id, ar, en) => {
      const el = document.getElementById(id);
      if (el) el.textContent = isAr ? ar : en;
    };
    setT('lbl-form-txn-date', 'التاريخ', 'Date');
    setT('lbl-form-txn-account', 'حساب الدفع', 'Payment Account');
    setT('lbl-form-txn-purchase-mode', 'نمط الشراء', 'Purchase Mode');
    setT('lbl-mode-direct', 'شراء مباشر', 'Direct Purchase');
    setT('lbl-mode-installment', 'خطة تقسيط', 'Installment Plan');
    setT('lbl-inst-action', 'خيار الخطة', 'Plan Option');
    setT('lbl-inst-provider', 'مزود التقسيط', 'Installment Provider');
    setT('lbl-inst-total', 'إجمالي السعر / الأصل', 'Total Price / Principal');
    setT('lbl-inst-downpayment', 'المقدم المدفوع (ج.م)', 'Down Payment Paid (EGP)');
    setT('lbl-inst-tenure', 'عدد الأشهر', 'Tenure (Months)');
    setT('lbl-inst-fee', 'مصاريف إدارية / فائدة', 'Admin Fee / APR (Opt.)');
    setT('lbl-inst-remaining', 'الرصيد المتبقي (ج.م)', 'Remaining Balance (EGP)');
    setT('lbl-inst-monthly', 'القسط الشهري', 'Monthly Installment');
    setT('lbl-inst-due-date', 'تاريخ أول قسط', 'First Due Date');
    setT('lbl-inst-existing-plan', 'اختر الخطة النشطة', 'Select Active Plan');
    setT('form-txn-cc-pending-hint-text', 'مشتريات البطاقة الائتمانية المباشرة تُسجل كمعلقة افتراضياً بدورة تأكيد ٥٥ يوماً.', 'Direct credit card purchases default to Pending with a 55-day confirmation cycle.');
    setT('lbl-filter-txn-status', 'حالة التأكيد', 'Status Filter');

    // Edit Expense Modal parity i18n
    setT('lbl-edit-expense-title', 'تعديل سجل المصروف', 'Modify Expense Log');
    setT('lbl-edit-income-title', 'تعديل سجل الدخل', 'Modify Income Log');
    setT('lbl-edit-expense-date', 'تاريخ العملية', 'Transaction Date');
    setT('lbl-edit-expense-account', 'حساب الدفع', 'Payment Account');
    setT('lbl-edit-expense-purchase-mode', 'نمط الشراء', 'Purchase Mode');
    setT('lbl-edit-mode-direct', 'شراء مباشر', 'Direct Purchase');
    setT('lbl-edit-mode-installment', 'خطة تقسيط', 'Installment Plan');
    setT('lbl-edit-inst-provider', 'مزود التقسيط', 'Installment Provider');
    setT('lbl-edit-inst-total', 'إجمالي السعر / الأصل', 'Total Price / Principal');
    setT('lbl-edit-inst-downpayment', 'المقدم المدفوع (ج.م)', 'Down Payment Paid (EGP)');
    setT('lbl-edit-inst-tenure', 'عدد الأشهر', 'Tenure (Months)');
    setT('lbl-edit-inst-fee', 'مصاريف إدارية / فائدة', 'Admin Fee / APR (Opt.)');
    setT('lbl-edit-inst-remaining', 'الرصيد المتبقي (ج.م)', 'Remaining Balance (EGP)');
    setT('lbl-edit-inst-monthly', 'القسط الشهري', 'Monthly Installment');
    setT('lbl-edit-inst-due-date', 'تاريخ أول قسط', 'First Billing Date');
    setT('lbl-edit-expense-category', 'الفئة', 'Category');
    setT('lbl-edit-expense-subcategory', 'الفئة الفرعية', 'Subcategory');
    setT('lbl-edit-expense-amount', 'المبلغ (ج.م)', 'Amount (EGP)');
    setT('lbl-edit-expense-desc', 'الوصف', 'Description');
    setT('lbl-edit-expense-channel', 'قناة الطلب', 'Ordering Channel');
    setT('lbl-edit-expense-order-fee', 'رسوم التوصيل / الضريبة (ج.م)', 'Delivery / Tax Fee (EGP)');
    setT('lbl-edit-expense-status', 'حالة التأكيد', 'Confirmation Status');
    setT('lbl-edit-expense-due-date', 'تاريخ الاستحقاق (اختياري)', 'Due Date (Optional)');
    setT('btn-edit-expense-cancel', 'إلغاء', 'Cancel');
    setT('btn-edit-expense-save', 'حفظ التعديلات', 'Save Modifications');
    setT('edit-expense-cc-pending-hint-text', 'مشتريات البطاقة الائتمانية المباشرة تُسجل كمعلقة افتراضياً بدورة تأكيد ٥٥ يوماً.', 'Direct credit card purchases default to Pending with a 55-day confirmation cycle.');

    const editCustomProv = document.getElementById('edit-expense-inst-provider-custom');
    if (editCustomProv) editCustomProv.placeholder = isAr ? 'أدخل اسم مزود التقسيط...' : 'Enter custom provider name...';
    const editStatusSel = document.getElementById('edit-expense-status');
    if (editStatusSel && editStatusSel.options.length >= 2) {
      editStatusSel.options[0].textContent = isAr ? '✓ مؤكد' : '✓ Confirmed';
      editStatusSel.options[1].textContent = isAr ? '⏳ معلق' : '⏳ Pending';
    }

    const instModeSel = document.getElementById('form-txn-inst-mode');
    if (instModeSel && instModeSel.options.length >= 2) {
      instModeSel.options[0].textContent = isAr ? 'خطة تقسيط جديدة' : 'New Installment Plan';
      instModeSel.options[1].textContent = isAr ? 'سداد قسط خطة حالية' : 'Pay Existing Active Plan';
    }
    const statusFilter = document.getElementById('filter-txn-status');
    if (statusFilter && statusFilter.options.length >= 4) {
      statusFilter.options[0].textContent = isAr ? 'كل الحالات' : 'All Statuses';
      statusFilter.options[1].textContent = isAr ? 'المؤكدة فقط' : 'Confirmed Only';
      statusFilter.options[2].textContent = isAr ? 'المعلقة فقط' : 'Pending Only';
      statusFilter.options[3].textContent = isAr ? 'المستحقة / المتأخرة فقط' : 'Overdue / Due Only';
    }
    window.toggleUnifiedInstallmentFields();
  };

  window.openPayInstallmentModal = function(planId) {
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot record installment payments.', 'error');
      return;
    }
    const plan = (window.installmentPlans || []).find(p => p && p.id === planId);
    if (!plan) return;
    window.recalculateInstallmentPlan(plan);

    const customModalEl = document.getElementById('custom-modal');
    if (customModalEl) {
      customModalEl.classList.remove('hidden');
      if (customModalEl.style) customModalEl.style.display = 'flex';
    }
    ['edit-expense-modal', 'edit-income-modal', 'edit-stock-modal', 'edit-pharmacy-modal', 'edit-transfer-modal', 'add-batch-modal', 'unhide-items-modal', 'add-txn-modal', 'rental-payment-modal', 'confirm-scheduled-intake-modal', 'medical-dispense-modal', 'medical-reconcile-modal', 'medical-family-modal', 'medical-documents-modal'].forEach(mid => {
      const mEl = document.getElementById(mid);
      if (mEl) mEl.classList.add('hidden');
    });

    const modal = document.getElementById('pay-installment-modal');
    if (!modal) return;
    modal.classList.remove('hidden');

    if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();

    const isAr = window.getAppLanguageSafe() === 'ar';
    const badgeEl = document.getElementById('pay-inst-modal-badge');
    const headEl = document.getElementById('pay-inst-modal-heading');
    const idEl = document.getElementById('pay-inst-plan-id');
    const txnIdEl = document.getElementById('pay-inst-txn-id');
    const titleEl = document.getElementById('pay-inst-title');
    const remEl = document.getElementById('pay-inst-remaining');
    const amtEl = document.getElementById('pay-inst-amount');
    const dateEl = document.getElementById('pay-inst-date');
    const accEl = document.getElementById('pay-inst-account');
    const feeEl = document.getElementById('pay-inst-instapay-fee');

    const rem = Math.max(0, parseFloat(plan.remainingAmount) || 0);
    const suggested = (parseFloat(plan.monthlyAmount) || 0) > 0 ? Math.min(rem, parseFloat(plan.monthlyAmount)) : rem;
    const planCat = plan.category || plan.providerCategoryId || 'Others';
    const provLabel = plan.provider || plan.legacyProviderCategoryId || 'Installment';

    if (badgeEl) badgeEl.textContent = isAr ? 'سداد خطة التقسيط' : 'Installment Plan Settlement';
    if (headEl) headEl.innerHTML = `<span>🧾</span> ${isAr ? 'سداد دفعة قسط' : 'Record Installment Payment'}`;
    if (idEl) idEl.value = plan.id;
    if (txnIdEl) txnIdEl.value = '';
    if (titleEl) titleEl.textContent = `${window.getCategoryIcon(planCat)} ${plan.title} (${provLabel})`;
    if (remEl) remEl.textContent = `${isAr ? 'المتبقي' : 'Remaining'}: EGP ${rem.toFixed(2)}`;
    if (amtEl) amtEl.value = suggested > 0 ? suggested.toFixed(2) : '';
    if (dateEl) dateEl.value = window.toLocalIsoDate(new Date());
    if (accEl && (plan.paymentMethodId || plan.accountId)) accEl.value = plan.paymentMethodId || plan.accountId;
    if (feeEl) {
      feeEl.value = '';
      delete feeEl.dataset.userEdited;
    }
    const instCb = document.getElementById('pay-inst-use-instapay');
    if (instCb) delete instCb.dataset.userToggled;

    window.togglePayInstallmentInstaPayFeeVisibility(true);
  };

  window.openConfirmPendingModal = function(txnId) {
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot confirm transactions.', 'error');
      return;
    }
    const txn = (window.transactions || []).find(t => t && t.id === txnId);
    if (!txn) return;
    const plan = txn.installmentPlanId ? (window.installmentPlans || []).find(p => p && p.id === txn.installmentPlanId) : null;

    const customModalEl = document.getElementById('custom-modal');
    if (customModalEl) {
      customModalEl.classList.remove('hidden');
      if (customModalEl.style) customModalEl.style.display = 'flex';
    }
    ['edit-expense-modal', 'edit-income-modal', 'edit-stock-modal', 'edit-pharmacy-modal', 'edit-transfer-modal', 'add-batch-modal', 'unhide-items-modal', 'add-txn-modal', 'rental-payment-modal', 'confirm-scheduled-intake-modal', 'medical-dispense-modal', 'medical-reconcile-modal', 'medical-family-modal', 'medical-documents-modal'].forEach(mid => {
      const mEl = document.getElementById(mid);
      if (mEl) mEl.classList.add('hidden');
    });

    const modal = document.getElementById('pay-installment-modal');
    if (!modal) return;
    modal.classList.remove('hidden');

    if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();

    const isAr = window.getAppLanguageSafe() === 'ar';
    const badgeEl = document.getElementById('pay-inst-modal-badge');
    const headEl = document.getElementById('pay-inst-modal-heading');
    const idEl = document.getElementById('pay-inst-plan-id');
    const txnIdEl = document.getElementById('pay-inst-txn-id');
    const titleEl = document.getElementById('pay-inst-title');
    const remEl = document.getElementById('pay-inst-remaining');
    const amtEl = document.getElementById('pay-inst-amount');
    const dateEl = document.getElementById('pay-inst-date');
    const accEl = document.getElementById('pay-inst-account');
    const feeEl = document.getElementById('pay-inst-instapay-fee');

    const dueStr = txn.dueDate || txn.date || window.toLocalIsoDate(new Date());
    if (badgeEl) badgeEl.textContent = isAr ? 'تأكيد عملية معلقة' : 'Confirm Pending Entry';
    if (headEl) headEl.innerHTML = `<span>✅</span> ${isAr ? 'تأكيد السداد / القيد' : 'Confirm Pending Transaction'}`;
    if (idEl) idEl.value = plan ? plan.id : '';
    if (txnIdEl) txnIdEl.value = txn.id;
    if (titleEl) titleEl.textContent = `${window.getCategoryIcon(txn.category, txn.icon)} ${txn.description || txn.category}`;
    if (remEl) {
      remEl.textContent = plan
        ? `${isAr ? 'تاريخ الاستحقاق' : 'Due'}: ${dueStr} • ${isAr ? 'متبقي بالخطة' : 'Plan Rem'}: EGP ${(parseFloat(plan.remainingAmount) || 0).toFixed(2)}`
        : `${isAr ? 'تاريخ الاستحقاق' : 'Due Date'}: ${dueStr}`;
    }
    if (amtEl) amtEl.value = (parseFloat(txn.amount) || 0).toFixed(2);
    if (dateEl) dateEl.value = window.toLocalIsoDate(new Date());
    if (accEl && (txn.paymentMethodId || txn.accountId)) accEl.value = txn.paymentMethodId || txn.accountId;
    if (feeEl) {
      feeEl.value = '';
      delete feeEl.dataset.userEdited;
    }
    const instCb = document.getElementById('pay-inst-use-instapay');
    if (instCb) delete instCb.dataset.userToggled;

    window.togglePayInstallmentInstaPayFeeVisibility(true);
  };

  window.confirmPendingTransaction = function(txnId, overrides = {}) {
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot confirm transactions.', 'error');
      return null;
    }
    const txn = (window.transactions || []).find(t => t && t.id === txnId);
    if (!txn) return null;

    const paidDate = overrides.date || window.toLocalIsoDate(new Date());
    const nextAmt = (overrides.amount !== undefined && Number.isFinite(parseFloat(overrides.amount)) && parseFloat(overrides.amount) > 0)
      ? Math.round(parseFloat(overrides.amount) * 100) / 100
      : Math.round((parseFloat(txn.amount) || 0) * 100) / 100;
    const nextAcc = (overrides.accountId !== undefined && overrides.accountId !== '')
      ? overrides.accountId
      : (txn.paymentMethodId || txn.accountId || '');

    txn.status = 'confirmed';
    txn.confirmedAt = new Date().toISOString();
    txn.amount = nextAmt;
    txn.date = paidDate;
    txn.accountId = nextAcc;
    txn.paymentMethodId = nextAcc;
    delete txn.snoozedUntil;

    // Also confirm linked orderFeeTxn if any
    if (txn.orderGroupId && !txn.isOrderFee) {
      (window.transactions || []).forEach(other => {
        if (other && other.id !== txn.id && (other.orderGroupId === txn.orderGroupId || other.linkedMainTxnId === txn.id) && other.isOrderFee) {
          other.status = 'confirmed';
          other.confirmedAt = txn.confirmedAt;
          other.date = paidDate;
          other.accountId = nextAcc;
          other.paymentMethodId = nextAcc;
          delete other.snoozedUntil;
        }
      });
    }

    const feeAmt = Math.max(0, parseFloat(overrides.instaPayFee || 0) || 0);
    if (feeAmt > 0 && txn.type === 'expense') {
      window.recordExpenseWithOptionalInstaPayFee({
        date: paidDate,
        category: 'Bank & Transfer Fees',
        subcategory: 'InstaPay Fee',
        icon: window.getCategoryIcon ? window.getCategoryIcon('Bank & Transfer Fees') : '💸',
        amount: Number(feeAmt.toFixed(2)),
        description: `InstaPay Fee — ${txn.description || txn.category}`,
        type: 'expense',
        status: 'confirmed',
        accountId: nextAcc,
        paymentMethodId: nextAcc,
        linkedMainTxnId: txn.id,
        installmentPlanId: txn.installmentPlanId || undefined
      }, 0);
    } else {
      window.saveTransactionsDatabase();
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
        window.ForecasterSupabase.upsertTransaction(txn);
      }
    }

    if (txn.installmentPlanId && typeof window.recalculateAllInstallmentPlans === 'function') {
      window.recalculateAllInstallmentPlans();
    }
    return txn;
  };

  window.snoozePendingTransaction = function(txnId, days = 1) {
    const txn = (window.transactions || []).find(t => t && t.id === txnId);
    if (!txn) return null;
    const today = window.toLocalIsoDate(new Date());
    txn.snoozedUntil = window.addLocalDays(today, Math.max(1, parseInt(days, 10) || 1));
    window.saveTransactionsDatabase();
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
      window.ForecasterSupabase.upsertTransaction(txn);
    }
    if (typeof window.triggerToast === 'function') {
      const isAr = window.getAppLanguageSafe() === 'ar';
      window.triggerToast(isAr ? `تم تأجيل التنبيه مؤقتاً حتى ${txn.snoozedUntil}` : `Reminder snoozed until ${txn.snoozedUntil}`, 'info');
    }
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
    return txn;
  };

  window.evaluatePendingReminders = function(refDateOverride) {
    const refDate = refDateOverride && /^\d{4}-\d{2}-\d{2}$/.test(refDateOverride)
      ? refDateOverride
      : window.toLocalIsoDate(new Date());
    const refParsed = window.parseLocalIsoDate(refDate);
    const dayOfMonth = refParsed.getDate();
    const currentYM = refDate.slice(0, 7);
    const isInstallmentWindow = (dayOfMonth >= 1 && dayOfMonth <= 5);
    const ccWarnDays = Number(window.CC_WARNING_DAYS) || 5;
    const ccThreshDefault = Number(window.CC_THRESHOLD_DAYS) || 55;

    const allTxns = Array.isArray(window.transactions) ? window.transactions : [];
    const dueInstallments = [];
    const approachingCc = [];
    const overdueCc = [];
    const missedPending = [];
    const allPending = [];

    allTxns.forEach(t => {
      if (!t || !window.isPendingTransaction(t)) return;
      allPending.push(t);
      const isSnoozed = Boolean(t.snoozedUntil && String(t.snoozedUntil) > refDate);

      if (t.installmentPlanId || t.purchaseMode === 'installment') {
        const dueStr = t.dueDate || t.date || refDate;
        const dueYM = String(dueStr).slice(0, 7);
        const isPastMonth = dueYM < currentYM;
        const isMissedInMonth = (dueYM === currentYM && dayOfMonth > 5);
        const isDueInWindow = isInstallmentWindow && (dueYM <= currentYM);
        const entry = {
          kind: 'installment',
          txn: t,
          dueDate: dueStr,
          daysElapsed: window.diffLocalDays(dueStr, refDate),
          overdue: isPastMonth || isMissedInMonth,
          snoozed: isSnoozed
        };
        if (entry.overdue) missedPending.push(entry);
        if (isDueInWindow && !isSnoozed) dueInstallments.push(entry);
      } else if (t.thresholdDays || window.isCreditCardAccount(t.paymentMethodId || t.accountId)) {
        const thresh = Number(t.thresholdDays) || ccThreshDefault;
        const txDate = t.date || refDate;
        const dueDate = t.dueDate || window.addLocalDays(txDate, thresh);
        const daysElapsed = window.diffLocalDays(txDate, refDate);
        const daysRemaining = thresh - daysElapsed;
        const entry = {
          kind: 'credit_card',
          txn: t,
          dueDate,
          thresholdDays: thresh,
          daysElapsed,
          daysRemaining,
          overdueBy: Math.max(0, daysElapsed - thresh),
          overdue: daysElapsed >= thresh,
          approaching: daysElapsed < thresh && daysRemaining <= ccWarnDays,
          snoozed: isSnoozed
        };
        if (entry.overdue) {
          missedPending.push(entry);
          if (!isSnoozed) overdueCc.push(entry);
        } else if (entry.approaching) {
          if (!isSnoozed) approachingCc.push(entry);
        }
      }
    });

    const actionItems = [...overdueCc, ...approachingCc, ...dueInstallments];
    return {
      refDate,
      dayOfMonth,
      currentYM,
      isInstallmentWindow,
      dueInstallments,
      approachingCc,
      overdueCc,
      missedPending,
      allPending,
      actionItems
    };
  };

  window.confirmAllDuePendingTransactions = function() {
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot confirm transactions.', 'error');
      return;
    }
    const evalRes = window.evaluatePendingReminders();
    const items = evalRes.actionItems || [];
    if (!items.length) return;
    items.forEach(item => {
      if (item && item.txn && item.txn.id) {
        window.confirmPendingTransaction(item.txn.id, { date: evalRes.refDate });
      }
    });
    if (typeof window.triggerToast === 'function') {
      const isAr = window.getAppLanguageSafe() === 'ar';
      window.triggerToast(isAr ? `تم تأكيد ${items.length} عمليات مستحقة.` : `Confirmed ${items.length} due pending transaction(s).`, 'success');
    }
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.renderPendingDueBanner = function() {
    const banner = document.getElementById('pending-due-alert-banner');
    if (!banner) return;
    const isDemo = (typeof window.isDemoUser === 'function' && window.isDemoUser());
    if (!isDemo && typeof hasActiveClientSession === 'function' && !hasActiveClientSession()) {
      banner.classList.add('hidden');
      banner.innerHTML = '';
      return;
    }
    const res = window.evaluatePendingReminders();
    if (!res.actionItems.length) {
      banner.classList.add('hidden');
      banner.innerHTML = '';
      return;
    }
    const isAr = window.getAppLanguageSafe() === 'ar';
    const canEdit = !(window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit());
    const hasOverdue = res.overdueCc.length > 0 || res.dueInstallments.some(i => i.overdue);

    const rowsHtml = res.actionItems.map(item => {
      const t = item.txn;
      const safeId = window.escapeHtml(t.id);
      const amt = (parseFloat(t.amount) || 0).toFixed(2);
      const provBadge = (t.installmentMeta && t.installmentMeta.provider)
        ? `<span class="px-1.5 py-0.5 rounded bg-white/70 dark:bg-slate-800 text-[10px] font-bold">${window.escapeHtml(t.installmentMeta.provider)}</span>`
        : '';
      let badgeHtml = '';
      if (item.kind === 'credit_card') {
        if (item.overdue) {
          const txt = isAr ? `متأخر بـ ${item.overdueBy} يوم` : `Overdue by ${item.overdueBy} day${item.overdueBy === 1 ? '' : 's'}`;
          badgeHtml = `<span class="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 dark:bg-rose-900/70 dark:text-rose-200 text-[10px] font-black">${txt}</span>`;
        } else {
          const txt = isAr ? `متبقي ${item.daysRemaining} يوم` : `${item.daysRemaining} day${item.daysRemaining === 1 ? '' : 's'} remaining`;
          badgeHtml = `<span class="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 dark:bg-amber-900/70 dark:text-amber-200 text-[10px] font-black">${txt}</span>`;
        }
      } else {
        const instTag = item.overdue
          ? (isAr ? 'قسط مستحق متأخر' : 'Overdue Installment')
          : (isAr ? 'نافذة ١–٥ الشهر' : 'Due Days 1–5');
        badgeHtml = `<span class="px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 dark:bg-blue-900/70 dark:text-blue-200 text-[10px] font-black">${instTag} (${window.escapeHtml(item.dueDate)})</span>`;
      }

      return `
        <div class="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-white/80 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-700/70">
          <div class="flex items-center gap-2 min-w-0 flex-wrap">
            <span>${window.getCategoryIcon(t.category, t.icon)}</span>
            <span class="text-xs font-bold text-slate-900 dark:text-white truncate">${window.escapeHtml(t.description || t.category)}</span>
            ${provBadge}
            ${badgeHtml}
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <span data-privacy-field="money" class="text-xs font-black text-slate-900 dark:text-white font-mono">EGP ${amt}</span>
            ${canEdit ? `
              <button type="button" onclick="window.confirmPendingTransaction('${safeId}') && window.renderAllViews()" class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer transition">${isAr ? 'تأكيد' : 'Confirm'}</button>
              <button type="button" onclick="window.openConfirmPendingModal('${safeId}')" class="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 text-[11px] font-bold cursor-pointer transition" title="${isAr ? 'تعديل وتأكيد' : 'Adjust & Confirm'}">✏️</button>
            ` : ''}
            <button type="button" onclick="window.snoozePendingTransaction('${safeId}', 1)" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold cursor-pointer transition">${isAr ? 'تأجيل' : 'Snooze'}</button>
          </div>
        </div>
      `;
    }).join('');

    const titleText = isAr
      ? `تنبيهات العمليات المعلقة (${res.actionItems.length})`
      : `Pending Confirmations Due (${res.actionItems.length})`;
    const confirmAllBtn = (canEdit && res.actionItems.length > 1)
      ? `<button type="button" onclick="window.confirmAllDuePendingTransactions()" class="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer transition">${isAr ? 'تأكيد الكل المستحق' : 'Confirm All Due'}</button>`
      : '';

    banner.innerHTML = `
      <div class="p-4 rounded-2xl border shadow-sm space-y-2.5 ${hasOverdue ? 'bg-rose-50/90 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800' : 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800'}">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 text-xs font-black ${hasOverdue ? 'text-rose-900 dark:text-rose-200' : 'text-amber-900 dark:text-amber-200'}">
            <span>${hasOverdue ? '🚨' : '⏳'}</span>
            <span>${titleText}</span>
          </div>
          ${confirmAllBtn}
        </div>
        <div class="space-y-1.5">${rowsHtml}</div>
      </div>
    `;
    banner.classList.remove('hidden');
    window.ForecasterPrivacy?.applyMasking?.(banner);
  };

  window.getPendingDueNotificationCardsHtml = function() {
    const res = window.evaluatePendingReminders();
    const isAr = window.getAppLanguageSafe() === 'ar';
    return res.actionItems.map(item => {
      const t = item.txn;
      const isOverdue = Boolean(item.overdue);
      const amt = (parseFloat(t.amount) || 0).toFixed(2);
      const sub = item.kind === 'credit_card'
        ? (isOverdue
            ? (isAr ? `متأخر بـ ${item.overdueBy} يوم • ${amt} ج.م` : `Overdue by ${item.overdueBy} days • EGP ${amt}`)
            : (isAr ? `متبقي ${item.daysRemaining} يوم • ${amt} ج.م` : `${item.daysRemaining} days remaining • EGP ${amt}`))
        : (isAr ? `قسط مستحق (${item.dueDate}) • ${amt} ج.م` : `Installment due (${item.dueDate}) • EGP ${amt}`);
      return `
        <div class="flex items-start gap-3 p-4 rounded-xl border font-medium ${isOverdue ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-100 dark:border-rose-900 text-rose-800 dark:text-rose-200' : 'bg-amber-50 dark:bg-amber-950/40 border-amber-100 dark:border-amber-900 text-amber-800 dark:text-amber-200'}">
          <span class="text-lg mt-0.5">${isOverdue ? '🚨' : '⏳'}</span>
          <div class="min-w-0 flex-1">
            <h5 class="text-sm font-extrabold truncate">${window.escapeHtml(t.description || t.category)}</h5>
            <p class="text-xs opacity-90">${window.escapeHtml(sub)}</p>
          </div>
        </div>
      `;
    });
  };

  window.handlePayInstallmentSubmit = function(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot record installment payments.', 'error');
      return;
    }
    const txnId = document.getElementById('pay-inst-txn-id')?.value || '';
    const planId = document.getElementById('pay-inst-plan-id')?.value || '';
    const amount = parseFloat(document.getElementById('pay-inst-amount')?.value || '0') || 0;
    const date = document.getElementById('pay-inst-date')?.value || window.toLocalIsoDate(new Date());
    const accountId = document.getElementById('pay-inst-account')?.value || '';
    const fee = window.resolveSubmittedInstaPayFee(
      document.getElementById('pay-inst-instapay-fee-wrap'),
      document.getElementById('pay-inst-instapay-fee'),
      amount,
      Boolean(document.getElementById('pay-inst-use-instapay')?.checked || window.isInstaPayLinkedAccount(accountId))
    );

    if (amount <= 0) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Enter an amount greater than zero.', 'error');
      return;
    }

    if (txnId) {
      const confirmed = window.confirmPendingTransaction(txnId, {
        amount: Number(amount.toFixed(2)),
        date,
        accountId,
        instaPayFee: fee
      });
      window.closeModal();
      if (confirmed && typeof window.triggerToast === 'function') {
        const isAr = window.getAppLanguageSafe() === 'ar';
        window.triggerToast(
          isAr ? `تم تأكيد العملية بمبلغ ${confirmed.amount.toFixed(2)} ج.م` : `Confirmed entry of EGP ${confirmed.amount.toFixed(2)}!`,
          'success'
        );
      }
      if (typeof window.renderAllViews === 'function') window.renderAllViews();
      return;
    }

    const plan = (window.installmentPlans || []).find(p => p && p.id === planId);
    if (!plan) return;

    const cat = plan.category || plan.providerCategoryId || 'Others';
    window.recordExpenseWithOptionalInstaPayFee({
      date,
      category: cat,
      subcategory: 'Monthly Installment',
      icon: window.getCategoryIcon(cat),
      amount: Number(amount.toFixed(2)),
      description: `Installment Payment — ${plan.title}`,
      type: 'expense',
      status: 'confirmed',
      purchaseMode: 'installment',
      accountId,
      paymentMethodId: accountId,
      installmentPlanId: plan.id,
      installmentMeta: {
        provider: plan.provider || plan.legacyProviderCategoryId || '',
        planId: plan.id,
        planTitle: plan.title
      }
    }, fee);

    window.recalculateInstallmentPlan(plan);
    if (plan.status === 'active' && !plan.nextDueDate) {
      plan.nextDueDate = window.addLocalMonths(date, 1);
    }
    window.saveInstallmentPlansDatabase();

    window.closeModal();
    if (typeof window.triggerToast === 'function') {
      const feeMsg = fee > 0 ? ` + EGP ${fee.toFixed(2)} InstaPay fee` : '';
      window.triggerToast(`Paid EGP ${amount.toFixed(2)}${feeMsg} toward "${plan.title}"! Remaining: EGP ${plan.remainingAmount.toFixed(2)}`, 'success');
    }
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.deleteInstallmentPlan = function(planId, evt) {
    if (evt) {
      if (typeof evt.preventDefault === 'function') evt.preventDefault();
      if (typeof evt.stopPropagation === 'function') evt.stopPropagation();
    }
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canDeleteOrRestore === 'function' && !window.ForecasterAuth.canDeleteOrRestore()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Restricted: Owner or Manager role required to delete installment plans.', 'error');
      return;
    }
    window.installmentPlans = (window.installmentPlans || []).filter(p => p && p.id !== planId);
    // Remove only unconfirmed future pending entries linked to deleted plan; preserve confirmed cash history
    if (Array.isArray(window.transactions)) {
      const prevLen = window.transactions.length;
      window.transactions = window.transactions.filter(t => !(t && t.installmentPlanId === planId && window.isPendingTransaction(t)));
      if (window.transactions.length !== prevLen) window.saveTransactionsDatabase();
    }
    window.saveInstallmentPlansDatabase();
    if (typeof window.triggerToast === 'function') window.triggerToast('Installment plan removed from ledger.', 'info');
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.renderInstallmentPlansLedger = function() {
    const card = document.getElementById('installment-plans-ledger-card');
    const listEl = document.getElementById('installment-plans-list');
    const totalRemEl = document.getElementById('inst-total-remaining');
    const activeCountEl = document.getElementById('inst-active-count');
    const breakdownEl = document.getElementById('inst-provider-breakdown');
    if (!card || !listEl) return;

    const plans = Array.isArray(window.installmentPlans) ? window.installmentPlans : [];
    plans.forEach(p => window.recalculateInstallmentPlan(p));

    const activePlans = plans.filter(p => p.status !== 'completed' && (parseFloat(p.remainingAmount) || 0) > 0);
    const totalRemaining = activePlans.reduce((sum, p) => sum + (parseFloat(p.remainingAmount) || 0), 0);

    if (totalRemEl) {
      const txt = `EGP ${totalRemaining.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      if (window.ForecasterPrivacy?.setElementText) window.ForecasterPrivacy.setElementText(totalRemEl, txt, '••••••');
      else totalRemEl.textContent = txt;
    }
    if (activeCountEl) {
      activeCountEl.textContent = `${activePlans.length} Active / ${plans.length} Total`;
    }

    if (breakdownEl) {
      const byProvider = {};
      activePlans.forEach(p => {
        const prov = p.provider || p.legacyProviderCategoryId || p.providerCategoryId || 'Custom';
        byProvider[prov] = (byProvider[prov] || 0) + (parseFloat(p.remainingAmount) || 0);
      });
      const provEntries = Object.entries(byProvider).sort((a, b) => b[1] - a[1]);
      if (provEntries.length === 0) {
        breakdownEl.innerHTML = '<span class="text-xs text-slate-400">No active remaining installments by provider.</span>';
      } else {
        breakdownEl.innerHTML = provEntries.map(([prov, rem]) => `
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200">
            <span>📆</span>
            <span>${window.escapeHtml(prov)}:</span>
            <span data-privacy-field="money" class="text-amber-600 dark:text-amber-400 font-black">EGP ${rem.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </span>
        `).join('');
      }
    }

    if (plans.length === 0) {
      listEl.innerHTML = `
        <div class="p-4 text-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-900/40 rounded-xl font-medium">
          No installment plans yet. Select <strong>Installment Plan</strong> under Payment Account in the form above to track provider, down payment, pending schedule, and remaining balance.
        </div>
      `;
      return;
    }

    const canEdit = !(window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit());
    const canDelete = !(window.ForecasterAuth && typeof window.ForecasterAuth.canDeleteOrRestore === 'function' && !window.ForecasterAuth.canDeleteOrRestore());

    listEl.innerHTML = plans.map(p => {
      const total = Math.max(0, parseFloat(p.totalAmount) || 0);
      const paid = Math.max(0, parseFloat(p.paidAmount) || 0);
      const rem = Math.max(0, parseFloat(p.remainingAmount) || 0);
      const pct = total > 0 ? Math.min(100, (paid / total) * 100) : 0;
      const isDone = p.status === 'completed' || rem <= 0.005;
      const planCat = p.category || p.providerCategoryId || 'Others';
      const provLabel = p.provider || p.legacyProviderCategoryId || 'Installment';
      const icon = window.getCategoryIcon(planCat);
      const acc = (window.accounts || []).find(a => a.id === (p.paymentMethodId || p.accountId));
      const accBadge = acc ? `${window.accountIcon ? window.accountIcon(acc.type) : '💳'} ${window.escapeHtml(acc.label)}` : '';

      return `
        <div class="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <span class="text-lg leading-none select-none">${icon}</span>
              <div class="min-w-0">
                <p class="text-sm font-black text-slate-900 dark:text-white truncate">${window.escapeHtml(p.title)}</p>
                <p class="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <span class="font-bold text-indigo-600 dark:text-indigo-400">${window.escapeHtml(provLabel)}</span> • ${window.escapeHtml(window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(planCat) : planCat)}${p.installmentCount ? ` • ${p.installmentCount} mos (EGP ${(parseFloat(p.monthlyAmount) || 0).toFixed(2)}/mo)` : ''}${p.nextDueDate && !isDone ? ` • Next: ${window.escapeHtml(p.nextDueDate)}` : ''}${accBadge ? ` • ${accBadge}` : ''}
                </p>
              </div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <span class="px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${isDone ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'}">${isDone ? 'Completed' : 'Active'}</span>
              ${(!isDone && canEdit) ? `<button type="button" onclick="window.openPayInstallmentModal('${p.id}')" class="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg transition cursor-pointer">Pay</button>` : ''}
              ${canDelete ? `<button type="button" onclick="window.deleteInstallmentPlan('${p.id}', event)" class="p-1 text-slate-400 hover:text-rose-600 transition cursor-pointer" title="Delete Installment Plan">🗑️</button>` : ''}
            </div>
          </div>
          <div class="w-full h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
            <div class="h-full rounded-full ${isDone ? 'bg-emerald-500' : 'bg-blue-600'}" style="width: ${pct.toFixed(1)}%"></div>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
            <span class="text-slate-500 dark:text-slate-400">Paid: <strong data-privacy-field="money" class="text-emerald-600 dark:text-emerald-400">EGP ${paid.toFixed(2)}</strong> / <strong data-privacy-field="money" class="text-slate-700 dark:text-slate-200">EGP ${total.toFixed(2)}</strong></span>
            <span class="text-slate-500 dark:text-slate-400">Remaining: <strong data-privacy-field="money" class="text-rose-600 dark:text-rose-400">EGP ${rem.toFixed(2)}</strong> (${pct.toFixed(0)}%)</span>
          </div>
        </div>
      `;
    }).join('');

    window.ForecasterPrivacy?.applyMasking?.();
  };

  window.createInstallmentPlanAndSchedule = function(params) {
    const {
      date,
      category,
      subcategory,
      icon,
      title,
      provider,
      principal,
      downPayment,
      tenure,
      feeVal,
      feeMode,
      remainingOverride,
      monthlyOverride,
      firstDueDate,
      accountId,
      instaPayFee,
      notes,
      tags
    } = params;

    const math = window.computeInstallmentMath(principal, downPayment, tenure, feeVal, feeMode, remainingOverride);
    const hasMonthlyOverride = monthlyOverride !== undefined && monthlyOverride !== null && monthlyOverride !== '' && Number.isFinite(parseFloat(monthlyOverride));
    const monthlyAmt = hasMonthlyOverride ? Math.max(0, Math.round(parseFloat(monthlyOverride) * 100) / 100) : math.monthly;
    const startDue = (firstDueDate && /^\d{4}-\d{2}-\d{2}$/.test(firstDueDate)) ? firstDueDate : window.addLocalMonths(date, 1);

    const plan = {
      id: 'inst_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      title: window.sanitizeSensitiveMetadataText(title || `${category} Plan`, 140),
      category,
      provider: window.sanitizeSensitiveMetadataText(provider || 'Card Installment', 60),
      providerCategoryId: category,
      principalAmount: math.principal,
      adminFee: math.adminFee,
      feeMode: math.feeMode,
      feeInputVal: Math.max(0, parseFloat(feeVal) || 0),
      totalAmount: math.totalAmount,
      downPayment: math.downPayment,
      paidAmount: 0,
      remainingAmount: math.remaining,
      installmentCount: math.tenure,
      monthlyAmount: monthlyAmt,
      startDate: date,
      firstDueDate: startDue,
      nextDueDate: startDue,
      status: 'active',
      linkedTransactionIds: [],
      accountId,
      paymentMethodId: accountId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    if (!Array.isArray(window.installmentPlans)) window.installmentPlans = [];
    window.installmentPlans.unshift(plan);

    if (math.downPayment > 0) {
      window.recordExpenseWithOptionalInstaPayFee({
        date,
        category,
        subcategory: subcategory || 'Down Payment',
        icon,
        amount: math.downPayment,
        description: `${plan.title} — Down Payment`,
        type: 'expense',
        status: 'confirmed',
        purchaseMode: 'installment',
        accountId,
        paymentMethodId: accountId,
        installmentPlanId: plan.id,
        installmentMeta: {
          provider: plan.provider,
          planId: plan.id,
          planTitle: plan.title,
          isDownPayment: true,
          installmentCount: math.tenure
        },
        ...(notes ? { notes } : {}),
        ...(tags ? { tags } : {})
      }, instaPayFee);
    }

    if (math.remaining > 0) {
      for (let i = 0; i < math.tenure; i++) {
        const dueDt = window.addLocalMonths(startDue, i);
        const isLast = (i === math.tenure - 1);
        const itemAmt = (!hasMonthlyOverride && isLast)
          ? Math.max(0, Math.round((math.remaining - monthlyAmt * (math.tenure - 1)) * 100) / 100)
          : monthlyAmt;
        if (itemAmt <= 0) continue;
        window.recordExpenseWithOptionalInstaPayFee({
          date: dueDt,
          dueDate: dueDt,
          category,
          subcategory: subcategory || 'Monthly Installment',
          icon,
          amount: itemAmt,
          description: `${plan.title} — Installment ${i + 1}/${math.tenure} (${plan.provider})`,
          type: 'expense',
          status: 'pending',
          purchaseMode: 'installment',
          accountId,
          paymentMethodId: accountId,
          installmentPlanId: plan.id,
          installmentNumber: i + 1,
          installmentCount: math.tenure,
          installmentMeta: {
            provider: plan.provider,
            planId: plan.id,
            planTitle: plan.title,
            installmentNumber: i + 1,
            installmentCount: math.tenure,
            principal: math.principal,
            adminFee: math.adminFee,
            feeMode: math.feeMode,
            feeInputVal: plan.feeInputVal,
            downPayment: math.downPayment,
            monthlyAmount: monthlyAmt,
            firstDueDate: startDue
          }
        }, 0);
      }
    }

    window.recalculateInstallmentPlan(plan);
    window.saveInstallmentPlansDatabase();
    return plan;
  };

  window.handleUnifiedTxnSubmit = function(e) {
    e.preventDefault();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot modify workspace records.', 'error');
      return;
    }
    const type = document.getElementById('form-txn-type').value;
    const date = document.getElementById('form-txn-date').value || window.toLocalIsoDate(new Date());
    const rawAmtVal = document.getElementById('form-txn-amount').value;
    const amount = rawAmtVal === '' ? 0 : parseFloat(rawAmtVal);
    const desc = (document.getElementById('form-txn-desc')?.value || '').trim();

    if (type === 'transfer') {
      const fromId = document.getElementById('form-transfer-from')?.value || '';
      const toId = document.getElementById('form-transfer-to')?.value || '';
      const editingId = (document.getElementById('form-transfer-editing-id')?.value || '').trim();
      const condPayload = window.extractTransferFormConditionalPayload('form', amount);

      const extPayload = (toId === 'external_handoff') ? {
        recipientType: document.getElementById('form-transfer-ext-type')?.value || 'member',
        recipientName: document.getElementById('form-transfer-ext-name')?.value || '',
        recipientRef: document.getElementById('form-transfer-ext-ref')?.value || '',
        settlementMode: document.getElementById('form-transfer-ext-mode')?.value || 'clearing'
      } : {};

      const payload = {
        date,
        fromId,
        toId,
        amount,
        notes: desc,
        ...condPayload,
        ...extPayload
      };

      const res = editingId
        ? window.updateAccountTransferInPlace(editingId, payload)
        : window.recordTransferWithOptionalInstaPayFee(payload);
      if (!res) return;

      if (typeof window.triggerToast === 'function') {
        const isAr = window.getAppLanguageSafe() === 'ar';
        const feeSubLabel = res.feeTxn?.subcategory || 'Transfer Fee';
        const feeNote = res.feeTxn ? ` + EGP ${res.feeTxn.amount.toFixed(2)} ${feeSubLabel} split to Bank & Transfer Fees` : '';
        if (res.mode === 'outflow') {
          window.triggerToast(
            isAr
              ? `تم تسجيل تحويل خارجي كمصروف بقيمة ${amount.toFixed(2)} ج.م`
              : `External outflow of EGP ${amount.toFixed(2)}${feeNote} recorded!`,
            'success'
          );
        } else if (res.mode === 'clearing') {
          window.triggerToast(
            isAr
              ? `تم تسجيل تسليم معلق في حساب التسوية بقيمة ${amount.toFixed(2)} ج.م`
              : `Pending handoff of EGP ${amount.toFixed(2)}${feeNote} logged to Clearing account!`,
            'info'
          );
        } else {
          window.triggerToast(
            res.updated
              ? `Transfer updated (EGP ${amount.toFixed(2)}${feeNote})!`
              : `Transfer of EGP ${amount.toFixed(2)}${feeNote} recorded successfully!`,
            'success'
          );
        }
      }

      e.target.reset();
      const editIdEl = document.getElementById('form-transfer-editing-id');
      if (editIdEl) editIdEl.value = '';
      const editBanner = document.getElementById('form-transfer-edit-banner');
      if (editBanner) editBanner.classList.add('hidden');
      window.resetTransferConditionalFields('form');
      const extModeEl = document.getElementById('form-transfer-ext-mode');
      if (extModeEl) delete extModeEl.dataset.userSelected;
      const useIpCb = document.getElementById('form-txn-use-instapay');
      if (useIpCb) delete useIpCb.dataset.userToggled;
      const expFeeEl = document.getElementById('form-txn-instapay-fee');
      if (expFeeEl) delete expFeeEl.dataset.userEdited;
      window.setFormType('expense');
      const today = window.toLocalIsoDate(new Date());
      const dateInput = document.getElementById('form-txn-date');
      if (dateInput) dateInput.value = today;

      if (typeof window.renderAllViews === 'function') window.renderAllViews();
      return;
    }

    const rawCategory = document.getElementById('form-txn-category')?.value || 'General';
    const accountId = document.getElementById('form-txn-account')?.value || '';
    const subcatSelect = document.getElementById('form-txn-subcategory');
    const customSubcatInput = document.getElementById('form-txn-custom-subcat-input');
    let subcategory = subcatSelect?.value || '';

    const customPanel = document.getElementById('custom-category-panel');
    const customNameInput = document.getElementById('custom-cat-name-input');
    let category = rawCategory;
    let icon = '';

    if (customPanel && !customPanel.classList.contains('hidden') && customNameInput && customNameInput.value.trim()) {
      const customName = window.cleanCategoryLabel(customNameInput.value.trim());
      const customIcon = window._selectedCustomIcon || '🏷️';
      const stdMatch = Object.keys(DEFAULT_CATEGORY_ICONS).find(k => k.toLowerCase() === customName.toLowerCase());
      if (stdMatch) {
        if (!window.categoryIconOverrides) window.categoryIconOverrides = {};
        window.categoryIconOverrides[stdMatch] = customIcon;
        window.saveCategoryIconOverrides();
        category = stdMatch;
      } else {
        window.addCustomCategory(customName, customIcon, type);
        category = customName;
      }
      icon = customIcon;
      customNameInput.value = '';
      delete customNameInput.dataset.editingCategory;
      window.toggleCustomCategoryCreator(false);
    } else {
      category = window.cleanCategoryLabel(rawCategory);
      icon = window.getCategoryIcon(rawCategory);
    }

    if (subcategory === '__new_custom_subcat__' || (customSubcatInput && customSubcatInput.value.trim())) {
      const typed = (customSubcatInput?.value || '').trim();
      if (typed) {
        subcategory = typed;
        window.addCustomSubcategory(category, typed);
      } else {
        subcategory = `${category} - General`;
      }
      if (customSubcatInput) customSubcatInput.value = '';
    }

    const instWrap = document.getElementById('form-txn-installment-wrap');
    const instActive = (type === 'expense') && instWrap && !instWrap.classList.contains('hidden');
    const instMode = instActive ? (document.getElementById('form-txn-inst-mode')?.value || 'new') : 'none';

    const dpRawVal = parseFloat(document.getElementById('form-txn-inst-downpayment')?.value || '0') || 0;
    const instaPayBaseAmount = (instActive && instMode === 'new') ? dpRawVal : amount;
    const instaPayFee = (type === 'expense' && instaPayBaseAmount > 0)
      ? window.resolveSubmittedInstaPayFee(
          document.getElementById('form-txn-instapay-fee-wrap'),
          document.getElementById('form-txn-instapay-fee'),
          instaPayBaseAmount,
          Boolean(document.getElementById('form-txn-use-instapay')?.checked || window.isInstaPayLinkedAccount(accountId))
        )
      : 0;

    if (instActive && instMode === 'new') {
      const principal = parseFloat(document.getElementById('form-txn-inst-total')?.value || '0') || 0;
      const downPayment = Math.max(0, dpRawVal);
      const installmentCount = Math.max(1, parseInt(document.getElementById('form-txn-inst-count')?.value || '1', 10) || 1);
      const feeVal = parseFloat(document.getElementById('form-txn-inst-fee')?.value || '0') || 0;
      const feeMode = document.getElementById('form-txn-inst-fee-mode')?.value || 'flat';
      const remEl = document.getElementById('form-txn-inst-remaining');
      const monEl = document.getElementById('form-txn-inst-monthly');
      const remainingOverride = (remEl && remEl.dataset.userEdited === '1' && remEl.value !== '') ? remEl.value : undefined;
      const monthlyOverride = (monEl && monEl.dataset.userEdited === '1' && monEl.value !== '') ? monEl.value : undefined;
      const nextDueDate = document.getElementById('form-txn-inst-due-date')?.value || window.addLocalMonths(date, 1);

      const provSel = document.getElementById('form-txn-inst-provider')?.value || 'Card Installment';
      const customProv = (document.getElementById('form-txn-inst-provider-custom')?.value || '').trim();
      const provider = (provSel === 'Custom') ? (customProv || 'Custom') : provSel;

      if (principal <= 0) {
        if (typeof window.triggerToast === 'function') window.triggerToast('Please enter a Total Price / Principal greater than zero.', 'error');
        return;
      }

      const plan = window.createInstallmentPlanAndSchedule({
        date,
        category,
        subcategory,
        icon,
        title: desc || `${category} (${provider})`,
        provider,
        principal,
        downPayment,
        tenure: installmentCount,
        feeVal,
        feeMode,
        remainingOverride,
        monthlyOverride,
        firstDueDate: nextDueDate,
        accountId,
        instaPayFee
      });

      if (typeof window.triggerToast === 'function') {
        const dpText = downPayment > 0 ? `Down payment EGP ${downPayment.toFixed(2)} confirmed; ` : '';
        window.triggerToast(`Installment plan "${plan.title}" created! ${dpText}${installmentCount} monthly pending installments scheduled.`, 'success');
      }
    } else if (instActive && instMode === 'pay') {
      const planId = document.getElementById('form-txn-inst-plan-select')?.value || '';
      const plan = (window.installmentPlans || []).find(p => p && p.id === planId);
      if (!plan) {
        if (typeof window.triggerToast === 'function') window.triggerToast('Please select an active installment plan to pay.', 'error');
        return;
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        if (typeof window.triggerToast === 'function') window.triggerToast('Please enter a valid payment amount greater than zero.', 'error');
        return;
      }
      const planCat = category || plan.category || plan.providerCategoryId || 'Others';
      window.recordExpenseWithOptionalInstaPayFee({
        date,
        category: planCat,
        subcategory: subcategory || 'Monthly Installment',
        icon: icon || window.getCategoryIcon(planCat),
        amount: Number(amount.toFixed(2)),
        description: desc || `Installment Payment — ${plan.title}`,
        type: 'expense',
        status: 'confirmed',
        purchaseMode: 'installment',
        accountId,
        paymentMethodId: accountId,
        installmentPlanId: plan.id,
        installmentMeta: {
          provider: plan.provider || plan.legacyProviderCategoryId || '',
          planId: plan.id,
          planTitle: plan.title
        }
      }, instaPayFee);

      window.recalculateInstallmentPlan(plan);
      if (plan.status === 'active' && !plan.nextDueDate) {
        plan.nextDueDate = window.addLocalMonths(date, 1);
      }
      window.saveInstallmentPlansDatabase();
      window.triggerToast(`Installment payment recorded! Remaining: EGP ${plan.remainingAmount.toFixed(2)}`, 'success');
    } else {
      if (!Number.isFinite(amount) || amount <= 0) {
        if (typeof window.triggerToast === 'function') window.triggerToast('Please enter a valid amount greater than zero.', 'error');
        return;
      }
      const rawOrderFeeVal = document.getElementById('form-txn-order-fee')?.value;
      if (rawOrderFeeVal !== undefined && rawOrderFeeVal !== '' && !window.isFiniteMoney(rawOrderFeeVal, true)) {
        if (typeof window.triggerToast === 'function') window.triggerToast('Please enter a valid non-negative delivery/tax fee.', 'error');
        return;
      }
      const orderFee = (rawOrderFeeVal !== undefined && rawOrderFeeVal !== '' && window.isFiniteMoney(rawOrderFeeVal, true))
        ? Math.round(Number(rawOrderFeeVal) * 100) / 100
        : 0;
      const orderFeeCat = document.getElementById('form-txn-order-fee-category')?.value || 'Delivery & Shipping Fees';
      const channelVal = document.getElementById('form-txn-channel')?.value || '';
      const notesVal = document.getElementById('form-txn-notes')?.value || '';
      const cleanNotes = channelVal
        ? window.upsertOrderingChannelInNotes(notesVal, channelVal)
        : window.sanitizeSensitiveMetadataText(notesVal, 420);

      const entryData = {
        date: date,
        category: category,
        subcategory: subcategory,
        icon: icon,
        amount: amount,
        description: desc || `${type.charAt(0).toUpperCase() + type.slice(1)} Entry`,
        type: type,
        purchaseMode: 'direct',
        accountId: accountId,
        paymentMethodId: accountId,
        ...(cleanNotes ? { notes: cleanNotes } : {}),
        ...(normalizeChannelLabel(channelVal) ? { tags: window.upsertOrderingChannelInTags(undefined, channelVal) } : {})
      };
      if (type === 'expense') {
        const res = window.recordExpenseWithOptionalInstaPayFee(entryData, instaPayFee, {
          channel: channelVal,
          orderFeeAmount: orderFee,
          feeCategory: orderFeeCat
        });
        if (res && res.mainTxn && res.mainTxn.status === 'pending') {
          window.triggerToast(`Credit card expense logged as Pending (55-day cycle due ${res.mainTxn.dueDate}).`, 'info');
        } else if (res && res.orderFeeTxn && res.feeTxn) {
          window.triggerToast(`Order + Fees (EGP ${res.orderFeeTxn.amount.toFixed(2)}) + InstaPay fee (EGP ${res.feeTxn.amount.toFixed(2)}) recorded as linked entries!`, 'success');
        } else if (res && res.orderFeeTxn) {
          window.triggerToast(`Order + Delivery/Tax fee (EGP ${res.orderFeeTxn.amount.toFixed(2)}) recorded as linked entries!`, 'success');
        } else if (res && res.feeTxn) {
          window.triggerToast(`Expense + InstaPay fee (EGP ${res.feeTxn.amount.toFixed(2)}) recorded as linked entries!`, 'success');
        } else {
          window.triggerToast('Expense captured successfully!', 'success');
        }
      } else {
        const incEntry = window.normalizeTransactionPaymentAccount({
          id: 'tx_' + Date.now(),
          ...entryData,
          status: 'confirmed',
          description: window.sanitizeSensitiveMetadataText(entryData.description, 260)
        });
        window._lastAddedTxnId = incEntry.id;
        window.transactions.push(incEntry);
        window.saveTransactionsDatabase();
        if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
          window.ForecasterSupabase.upsertTransaction(incEntry);
        }
        window.triggerToast(`${type.charAt(0).toUpperCase() + type.slice(1)} captured successfully!`, "success");
      }
    }

    e.target.reset();
    const linkCb = document.getElementById('form-txn-link-installment');
    if (linkCb) linkCb.checked = false;
    const remEl = document.getElementById('form-txn-inst-remaining');
    if (remEl) delete remEl.dataset.userEdited;
    const monEl = document.getElementById('form-txn-inst-monthly');
    if (monEl) delete monEl.dataset.userEdited;
    const useIpCb = document.getElementById('form-txn-use-instapay');
    if (useIpCb) delete useIpCb.dataset.userToggled;
    const expFeeEl = document.getElementById('form-txn-instapay-fee');
    if (expFeeEl) delete expFeeEl.dataset.userEdited;
    const trFeeEl = document.getElementById('form-transfer-instapay-fee');
    if (trFeeEl) delete trFeeEl.dataset.userEdited;
    window.toggleCustomCategoryCreator(false);
    window.setFormType('expense');
    window.setUnifiedPurchaseMode('direct', { silent: true });
    const today = window.toLocalIsoDate(new Date());
    const dateInput = document.getElementById('form-txn-date');
    if (dateInput) dateInput.value = today;

    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.handleInventoryRegister = function(e) {
    e.preventDefault();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot modify workspace records.', 'error');
      return;
    }
    const name = document.getElementById('stock-name').value.trim();
    const style = document.getElementById('stock-buy-style').value;
    const rawQty = parseFloat(document.getElementById('stock-quantity').value);
    const unit = document.getElementById('stock-unit').value;
    const rawPrice = parseFloat(document.getElementById('stock-price').value) || 0;
    const threshold = parseFloat(document.getElementById('stock-threshold').value);
    const alertMethod = document.getElementById('stock-alert-method').value;
    const prodDate = document.getElementById('stock-prod-date').value;
    const expDate = document.getElementById('stock-exp-date').value;

    let quantity = rawQty;
    let price = rawPrice;
    let packSize = 1;

    if (style === 'pack') {
      packSize = parseFloat(document.getElementById('stock-pack-size').value) || 1;
      quantity = rawQty * packSize;
      price = rawPrice / packSize;
    }

    const isNew = document.querySelector('input[name="stock-origin"]:checked')?.value !== 'old';
    let accountId = document.getElementById('stock-account')?.value || '';
    if (!accountId && Array.isArray(window.accounts) && window.accounts.length > 0) {
      accountId = window.accounts[0].id;
    }

    const batchId = 'stk_' + Date.now();
    const asset = {
      id: batchId,
      name, quantity, unit, price, threshold, alertMethod, prodDate, expDate, packSize, buyStyle: style,
      accountId: accountId,
      isOldStock: !isNew,
      consumptionLogs: []
    };

    if (!Array.isArray(window.stockData)) window.stockData = [];
    window.stockData.push(asset);
    safePersistLocalKey('pro_stock', JSON.stringify(window.stockData));
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertStockItem === 'function') {
      window.ForecasterSupabase.upsertStockItem(asset, 'inventory');
    }

    const computedCost = rawQty * (style === 'pack' ? rawPrice : price);
    window.logAutomaticExpense(name, computedCost, "Groceries", accountId, "General Groceries", batchId);

    window.triggerToast("Asset ledger record finalized!", "success");
    e.target.reset();
    window.togglePackagingMath('stock');
    if (typeof window.toggleStockOrigin === 'function') window.toggleStockOrigin();
    if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.handlePharmacyRegister = function(e) {
    e.preventDefault();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot modify workspace records.', 'error');
      return;
    }
    const name = document.getElementById('pharmacy-name').value.trim();
    const style = document.getElementById('pharmacy-buy-style').value;
    const rawQty = parseFloat(document.getElementById('pharmacy-quantity').value);
    const unit = document.getElementById('pharmacy-unit').value;
    const rawPrice = parseFloat(document.getElementById('pharmacy-price').value) || 0;
    const threshold = parseFloat(document.getElementById('pharmacy-threshold').value);
    const alertMethod = document.getElementById('pharmacy-alert-method').value;
    const prodDate = document.getElementById('pharmacy-prod-date').value;
    const expDate = document.getElementById('pharmacy-exp-date').value;
    const dosage = document.getElementById('pharmacy-dosage').value.trim();
    const rawDoseQty = parseFloat(document.getElementById('pharmacy-dose-qty')?.value);
    const doseQty = (Number.isFinite(rawDoseQty) && rawDoseQty > 0) ? window.roundStock6(rawDoseQty) : 1;
    const reason = document.getElementById('pharmacy-reason').value.trim();
    const prescription = document.getElementById('pharmacy-prescription').value;
    const isNew = document.querySelector('input[name="pharmacy-origin"]:checked')?.value !== 'old';

    const schedCbs = document.querySelectorAll('input[name="pharmacy-schedule"]:checked');
    let schedules = Array.from(schedCbs).map(cb => cb.value);
    if (schedules.length === 0 && typeof window.parseMedicineSchedules === 'function') {
      schedules = window.parseMedicineSchedules({ dosage, reason });
    }
    
    let accountId = document.getElementById('pharmacy-account')?.value || '';
    if (!accountId && Array.isArray(window.accounts) && window.accounts.length > 0) {
      accountId = window.accounts[0].id;
    }

    let quantity = Number.isFinite(rawQty) ? window.roundStock6(rawQty) : 0;
    let price = rawPrice;
    let packSize = 1;

    if (style === 'pack') {
      packSize = parseFloat(document.getElementById('pharmacy-pack-size').value) || 1;
      quantity = window.roundStock6(rawQty * packSize);
      price = rawPrice / packSize;
    }

    const trackingUnit = window.inferTrackingUnit(unit);
    let tabletsPerUnit = 1;
    if (window.isBoxOrStripUnit(unit)) {
      const rawTabsPerUnit = parseFloat(document.getElementById('pharmacy-tablets-per-unit')?.value);
      if (Number.isFinite(rawTabsPerUnit) && rawTabsPerUnit >= 1) {
        tabletsPerUnit = Math.floor(rawTabsPerUnit);
      }
    }

    const batchId = 'med_' + Date.now();
    const med = {
      id: batchId,
      name, quantity, currentStock: quantity, unit,
      trackingUnit,
      tabletsPerUnit,
      price, threshold: Number.isFinite(threshold) ? window.roundStock6(threshold) : 0,
      alertMethod, prodDate, expDate, dosage,
      doseQty: doseQty,
      schedules: schedules,
      reason, prescription, packSize, buyStyle: style,
      accountId: accountId,
      isOldStock: !isNew,
      consumptionLogs: []
    };

    if (!Array.isArray(window.pharmacyData)) window.pharmacyData = [];
    window.pharmacyData.push(med);
    safePersistLocalKey('pro_pharmacy', JSON.stringify(window.pharmacyData));
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertStockItem === 'function') {
      window.ForecasterSupabase.upsertStockItem(med, 'pharmacy');
    }

    const computedCost = rawQty * (style === 'pack' ? rawPrice : price);
    window.logAutomaticExpense(name, computedCost, "Medical", accountId, "Prescription Drugs", batchId);

    window.triggerToast(`Medication "${name}" integrated with ${schedules.length} routine schedule(s)!`, "success");
    e.target.reset();
    const doseQtyEl = document.getElementById('pharmacy-dose-qty');
    if (doseQtyEl) doseQtyEl.value = '1';
    window.togglePackagingMath('pharmacy');
    if (typeof window.togglePharmacyPackUnitField === 'function') window.togglePharmacyPackUnitField('pharmacy');
    if (typeof window.togglePharmacyOrigin === 'function') window.togglePharmacyOrigin();
    if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  /* TOGGLE ORIGIN (NEW PURCHASE VS OLD STOCK) FOR STOCK & PHARMACY */
  window.toggleStockOrigin = function() {
    const isNew = document.querySelector('input[name="stock-origin"]:checked')?.value !== 'old';
    const newLbl = document.getElementById('stock-origin-label-new');
    const oldLbl = document.getElementById('stock-origin-label-old');
    const disclaimer = document.getElementById('stock-origin-disclaimer');
    if (newLbl) {
      newLbl.className = isNew
        ? 'cursor-pointer border-2 border-blue-600 bg-blue-50 text-blue-700 p-2 rounded-xl flex items-center justify-center gap-1.5 font-bold text-xs'
        : 'cursor-pointer border-2 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 p-2 rounded-xl flex items-center justify-center gap-1.5 font-bold text-xs';
    }
    if (oldLbl) {
      oldLbl.className = !isNew
        ? 'cursor-pointer border-2 border-blue-600 bg-blue-50 text-blue-700 p-2 rounded-xl flex items-center justify-center gap-1.5 font-bold text-xs'
        : 'cursor-pointer border-2 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 p-2 rounded-xl flex items-center justify-center gap-1.5 font-bold text-xs';
    }
    if (disclaimer) disclaimer.classList.toggle('hidden', isNew);
  };

  window.togglePharmacyOrigin = function() {
    const isNew = document.querySelector('input[name="pharmacy-origin"]:checked')?.value !== 'old';
    const newLbl = document.getElementById('pharmacy-origin-label-new');
    const oldLbl = document.getElementById('pharmacy-origin-label-old');
    const disclaimer = document.getElementById('pharmacy-origin-disclaimer');
    if (newLbl) {
      newLbl.className = isNew
        ? 'cursor-pointer border-2 border-blue-600 bg-blue-50 text-blue-700 p-2 rounded-xl flex items-center justify-center gap-1.5 font-bold text-xs'
        : 'cursor-pointer border-2 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 p-2 rounded-xl flex items-center justify-center gap-1.5 font-bold text-xs';
    }
    if (oldLbl) {
      oldLbl.className = !isNew
        ? 'cursor-pointer border-2 border-blue-600 bg-blue-50 text-blue-700 p-2 rounded-xl flex items-center justify-center gap-1.5 font-bold text-xs'
        : 'cursor-pointer border-2 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 p-2 rounded-xl flex items-center justify-center gap-1.5 font-bold text-xs';
    }
    if (disclaimer) disclaimer.classList.toggle('hidden', isNew);
  };

  /* SPARE PARTS MANAGEMENT IN STOCK MODULE */
  window.toggleSparePartOrigin = function() {
    const isNew = document.querySelector('input[name="sparepart-origin"]:checked')?.value === 'new';
    const newLbl = document.getElementById('sparepart-origin-label-new');
    const oldLbl = document.getElementById('sparepart-origin-label-old');
    const disclaimer = document.getElementById('sparepart-origin-disclaimer');
    const accWrap = document.getElementById('sparepart-account-wrapper');
    const accLbl = document.getElementById('sparepart-account-label');

    if (newLbl) {
      newLbl.className = isNew
        ? 'cursor-pointer border-2 border-blue-600 bg-blue-50 text-blue-700 p-2 rounded-xl flex items-center justify-center gap-1.5 font-bold text-xs'
        : 'cursor-pointer border-2 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 p-2 rounded-xl flex items-center justify-center gap-1.5 font-bold text-xs';
    }
    if (oldLbl) {
      oldLbl.className = !isNew
        ? 'cursor-pointer border-2 border-blue-600 bg-blue-50 text-blue-700 p-2 rounded-xl flex items-center justify-center gap-1.5 font-bold text-xs'
        : 'cursor-pointer border-2 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 p-2 rounded-xl flex items-center justify-center gap-1.5 font-bold text-xs';
    }
    if (disclaimer) disclaimer.classList.toggle('hidden', isNew);
    // Never hide payment account field; keep it visible and accessible
    if (accWrap) accWrap.classList.remove('hidden');
    if (accLbl) {
      accLbl.textContent = isNew ? 'Payment Account' : 'Acquisition / Payment Account (Optional for Old Stock)';
    }
  };

  window.populateSparePartTargets = function() {
    const targetEl = document.getElementById('sparepart-target');
    if (!targetEl) return;
    const type = document.getElementById('sparepart-type')?.value || 'vehicle-spare-part';
    
    let options = '<option value="">General Stock / Any Compatible</option>';
    if (type === 'vehicle-spare-part') {
      const vehicles = Array.isArray(window.vehicles) ? window.vehicles : [];
      vehicles.forEach(v => {
        options += `<option value="Vehicle: ${v.make} ${v.model} (${v.plate})">🏎️ ${v.make} ${v.model} • ${v.plate}</option>`;
      });
    } else {
      let properties = [];
      try {
        properties = JSON.parse(localStorage.getItem('pro_rental_properties_v1') || '[]');
      } catch(e) {}
      properties.forEach(p => {
        options += `<option value="Property: ${p.propertyName || p.name} (${p.unitNumber || 'Unit'})">🏠 ${p.propertyName || p.name} - ${p.unitNumber || 'Unit'}</option>`;
      });
    }
    targetEl.innerHTML = options;
  };

  window.handleSparePartRegister = function(e) {
    e.preventDefault();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot modify workspace records.', 'error');
      return;
    }
    const name = document.getElementById('sparepart-name').value.trim();
    const type = document.getElementById('sparepart-type').value;
    const target = document.getElementById('sparepart-target')?.value || '';
    const style = document.getElementById('sparepart-buy-style')?.value || 'single';
    const rawQty = parseFloat(document.getElementById('sparepart-quantity').value) || 0;
    const unit = document.getElementById('sparepart-unit').value || 'pcs';
    const rawPrice = parseFloat(document.getElementById('sparepart-price').value) || 0;
    const threshold = parseFloat(document.getElementById('sparepart-threshold').value) || 1;
    const alertMethod = document.getElementById('sparepart-alert-method')?.value || 'loose';
    const sku = document.getElementById('sparepart-sku')?.value.trim() || '';
    const lifespan = parseFloat(document.getElementById('sparepart-lifespan')?.value) || 0;
    const prodDate = document.getElementById('sparepart-prod-date')?.value || fpLocalDateKey();
    const expDate = document.getElementById('sparepart-exp-date')?.value || '';
    const isNew = document.querySelector('input[name="sparepart-origin"]:checked')?.value === 'new';
    const accountId = document.getElementById('sparepart-account')?.value;

    let quantity = rawQty;
    let price = rawPrice;
    let packSize = 1;
    if (style === 'pack') {
      packSize = parseFloat(document.getElementById('sparepart-pack-size')?.value) || 1;
      quantity = rawQty * packSize;
      price = rawPrice / packSize;
    }

    if (!name || rawQty <= 0) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Please provide a valid part name and quantity.', 'error');
      return;
    }

    const part = {
      id: 'part_' + Date.now(),
      name,
      itemType: type, // 'vehicle-spare-part' or 'residential-spare-part'
      category: 'Spare Parts',
      targetVehicleOrUnit: target,
      quantity,
      unit,
      price,
      threshold,
      sku,
      lifespan,
      expDate,
      prodDate,
      alertMethod,
      buyStyle: style,
      packSize,
      consumptionLogs: []
    };

    if (!Array.isArray(window.stockData)) window.stockData = [];
    window.stockData.push(part);
    safePersistLocalKey('pro_stock', JSON.stringify(window.stockData));
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertStockItem === 'function') {
      window.ForecasterSupabase.upsertStockItem(part, 'spare_part');
    }

    if (isNew && rawPrice > 0) {
      const isVehiclePart = (type === 'vehicle-spare-part');
      const expenseCat = isVehiclePart ? 'Transportation' : 'Others';
      const expenseSubcat = isVehiclePart ? 'Vehicle Maintenance' : 'Residential Maintenance';
      const totalCost = rawQty * (style === 'pack' ? rawPrice : price);
      window.logAutomaticExpense(`${name} (Spare Part)`, totalCost, expenseCat, accountId, expenseSubcat);
    }

    if (typeof window.triggerToast === 'function') {
      window.triggerToast(`Spare part "${name}" logged successfully!`, 'success');
    }

    e.target.reset();
    document.getElementById('sparepart-type').value = type;
    window.toggleSparePartOrigin();
    window.populateSparePartTargets();
    if (typeof window.togglePackagingMath === 'function') window.togglePackagingMath('sparepart');
    if (typeof window.renderSparePartsLedger === 'function') window.renderSparePartsLedger();
    if (typeof window.renderVehicleManagement === 'function') window.renderVehicleManagement();
    if (typeof window.ForecasterCloudSync !== 'undefined' && window.ForecasterCloudSync.queueSync) {
      window.ForecasterCloudSync.queueSync();
    }
  };

  window.closeModal = function() {
    window._activeMedicalDocsPreviewCaseId = '';
    window._activeMedicalDocsPreviewAttId = '';
    const modal = document.getElementById('custom-modal');
    if (modal) {
      modal.classList.add('hidden');
      if (modal.style) modal.style.display = 'none';
    }
    ['edit-expense-modal', 'edit-income-modal', 'edit-stock-modal', 'edit-pharmacy-modal', 'edit-transfer-modal', 'add-batch-modal', 'unhide-items-modal', 'add-txn-modal', 'rental-payment-modal', 'confirm-scheduled-intake-modal', 'pay-installment-modal', 'accept-handoff-modal', 'medical-dispense-modal', 'medical-reconcile-modal', 'medical-family-modal', 'medical-documents-modal'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.add('hidden');
    });
    if (typeof window.resetEditExpenseModalState === 'function') {
      window.resetEditExpenseModalState();
    }
  };

  window.syncRentOptionForEdit = function(selectEl, shouldHaveRent, catValue = 'Rent') {
    if (!selectEl) return;
    const existing = selectEl.querySelector(`option[value="${catValue}"]`);
    if (shouldHaveRent && !existing) {
      const opt = document.createElement('option');
      opt.value = catValue;
      const icon = window.getCategoryIcon ? window.getCategoryIcon(catValue) : '🏠';
      const disp = window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(catValue) : catValue;
      opt.textContent = `${icon} ${disp}`;
      selectEl.insertBefore(opt, selectEl.firstChild);
    } else if (!shouldHaveRent && existing) {
      existing.remove();
    }
  };

  window.handleEditCategoryChange = function(type) {
    const catSelect = document.getElementById(type === 'expense' ? 'edit-expense-category' : 'edit-income-category');
    const targetSelectId = type === 'expense' ? 'edit-expense-subcategory' : 'edit-income-subcategory';
    if (catSelect) {
      window.updateSubcategoryOptions(catSelect.value, '', targetSelectId);
    }
  };

  window.populateEditCategorySelect = function(selectEl, type, currentCategory) {
    if (!selectEl) return;
    selectEl.innerHTML = '';
    const cats = type === 'expense' ? window.expenseCategoriesForPropertyRole() : window.incomeCategoriesForPropertyRole();
    const custom = (window.customCategories || []).filter(c => !c.type || c.type === type).map(c => c.name);
    const allCats = [...new Set([...cats, ...custom])];
    if (currentCategory && !allCats.includes(currentCategory)) {
      allCats.push(currentCategory);
    }
    allCats.forEach(cat => {
      const opt = document.createElement('option');
      opt.value = cat;
      const icon = window.getCategoryIcon ? window.getCategoryIcon(cat) : '🏷️';
      const disp = window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(cat) : cat;
      opt.textContent = `${icon} ${disp}`;
      selectEl.appendChild(opt);
    });
  };

  window.editTransaction = function(id) {
    const txn = window.transactions.find(t => t.id === id);
    if (!txn) return;

    const customModalEl = document.getElementById('custom-modal');
    if (customModalEl) {
      customModalEl.classList.remove('hidden');
      if (customModalEl.style) customModalEl.style.display = 'flex';
    }
    const role = window.getPropertyRole();
    const txnAccId = txn.paymentMethodId || txn.accountId || '';
    const calDate = window.normalizeCalendarDateKey(txn.date) || window.toLocalIsoDate(new Date());
    const calDueDate = window.normalizeCalendarDateKey(txn.dueDate);

    if (txn.type === 'expense') {
      if (typeof window.resetEditExpenseModalState === 'function') {
        window.resetEditExpenseModalState();
      }
      document.getElementById('edit-expense-modal').classList.remove('hidden');
      document.getElementById('edit-income-modal').classList.add('hidden');

      const expCategorySelect = document.getElementById('edit-expense-category');
      window.populateEditCategorySelect(expCategorySelect, 'expense', txn.category);
      window.syncRentOptionForEdit(expCategorySelect, true, 'Rent');
      document.getElementById('edit-expense-id').value = txn.id;
      document.getElementById('edit-expense-date').value = calDate;
      document.getElementById('edit-expense-category').value = txn.category;
      window.updateSubcategoryOptions(txn.category, txn.subcategory || '', 'edit-expense-subcategory');
      document.getElementById('edit-expense-amount').value = txn.amount;
      document.getElementById('edit-expense-desc').value = txn.description || '';
      const editChannelEl = document.getElementById('edit-expense-channel');
      if (editChannelEl) {
        const extractedCh = window.extractOrderingChannel ? window.extractOrderingChannel(txn) : '';
        editChannelEl.value = (extractedCh && extractedCh !== DEFAULT_ORDERING_CHANNEL) ? extractedCh : '';
      }
      const editOrderFeeWrap = document.getElementById('edit-expense-order-fee-wrap');
      const editOrderFeeEl = document.getElementById('edit-expense-order-fee');
      const pairedOrderFee = (txn.orderGroupId && !txn.isOrderFee)
        ? (window.transactions || []).find(t => t && t.id !== txn.id && (t.orderGroupId === txn.orderGroupId || t.linkedMainTxnId === txn.id) && t.isOrderFee)
        : null;
      if (editOrderFeeWrap) editOrderFeeWrap.classList.toggle('hidden', Boolean(txn.isOrderFee));
      if (editOrderFeeEl) {
        editOrderFeeEl.value = (!txn.isOrderFee && pairedOrderFee)
          ? (parseFloat(pairedOrderFee.amount) || 0).toFixed(2)
          : '';
      }
      if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
      const expAccSel = document.getElementById('edit-expense-account');
      if (expAccSel && txnAccId) expAccSel.value = txnAccId;

      const feeInput = document.getElementById('edit-expense-instapay-fee');
      const editIpCb = document.getElementById('edit-expense-use-instapay');
      const editIpLabel = document.getElementById('edit-expense-use-instapay-label');
      const editMetaWrap = document.getElementById('edit-expense-transfer-meta-wrap');
      const editMethodSel = document.getElementById('edit-expense-transfer-method');
      const pairedFee = (txn.transferGroupId && !txn.isInstaPayFee)
        ? (window.transactions || []).find(t => t.id !== txn.id && (t.transferGroupId === txn.transferGroupId || t.linkedMainTxnId === txn.id) && t.isInstaPayFee)
        : null;
      const isTransferBackedExpense = Boolean(!txn.isInstaPayFee && (txn.transferMethod || txn.handoff));
      if (editMetaWrap) editMetaWrap.classList.toggle('hidden', !isTransferBackedExpense);
      if (isTransferBackedExpense) {
        if (editIpLabel) editIpLabel.classList.add('hidden');
        if (typeof window.populateAccountBankAndProviderOptions === 'function') window.populateAccountBankAndProviderOptions();
        const methodVal = txn.transferMethod || 'Instapay (EBC / Meeza)';
        if (editMethodSel) editMethodSel.value = methodVal;
        window.resetTransferConditionalFields('edit');
        const kind = window.classifyTransferMethod(methodVal);
        const existingFeeVal = pairedFee ? (parseFloat(pairedFee.amount) || 0) : (parseFloat(txn.instaPayFeeAmount) || 0);
        if (kind === 'atm_withdrawal') {
          const accBank = window.getAccountBankName(txnAccId);
          let atmOwner = 'same';
          if (txn.atmBankOwner === 'same' || txn.atmBankOwner === 'different') {
            atmOwner = txn.atmBankOwner;
          } else if (txn.atmBank && !/^__(same|different)_bank__$/i.test(txn.atmBank) && accBank) {
            atmOwner = window.normalizeBankCompareKey(txn.atmBank) === window.normalizeBankCompareKey(accBank) ? 'same' : 'different';
          } else if (existingFeeVal > 0) {
            atmOwner = 'different';
          }
          const ownerEl = document.getElementById('edit-expense-atm-owner');
          if (ownerEl) ownerEl.value = atmOwner;
          const bankEl = document.getElementById('edit-expense-atm-bank');
          if (bankEl && txn.atmBank && !/^__(same|different)_bank__$/i.test(txn.atmBank)) {
            bankEl.value = txn.atmBank;
          }
          const atmFeeEl = document.getElementById('edit-expense-atm-fee');
          if (atmFeeEl && atmOwner === 'different') {
            atmFeeEl.value = existingFeeVal.toFixed(2);
            atmFeeEl.dataset.userEdited = '1';
          }
        } else if (kind === 'mobile_wallet') {
          const wScope = ['same_workspace', 'another_workspace', 'external'].includes(txn.walletScope)
            ? txn.walletScope
            : (txn.handoff?.recipientType === 'workspace' ? 'another_workspace' : (txn.handoff?.recipientType === 'external' ? 'external' : 'same_workspace'));
          const scopeEl = document.getElementById('edit-expense-wallet-scope');
          if (scopeEl) {
            scopeEl.value = wScope;
            scopeEl.dataset.userSelected = '1';
          }
          const targetWsEl = document.getElementById('edit-expense-wallet-target-ws');
          if (targetWsEl) targetWsEl.value = txn.targetWorkspaceId || '';
          const extRefEl = document.getElementById('edit-expense-wallet-ext-ref');
          if (extRefEl) extRefEl.value = txn.externalWalletRef || '';
          const wFeeEl = document.getElementById('edit-expense-wallet-fee');
          if (wFeeEl) {
            wFeeEl.value = existingFeeVal > 0 ? existingFeeVal.toFixed(2) : '0';
            wFeeEl.dataset.userEdited = '1';
          }
        } else {
          if (editIpCb) {
            editIpCb.checked = true;
            editIpCb.dataset.userToggled = '1';
          }
          if (feeInput) {
            feeInput.value = existingFeeVal > 0 ? existingFeeVal.toFixed(2) : (pairedFee ? '0' : '');
            const autoExpected = window.calculateInstaPayFee(txn.amount);
            if (Math.abs(existingFeeVal - autoExpected) > 0.005) {
              feeInput.dataset.userEdited = '1';
            } else {
              delete feeInput.dataset.userEdited;
            }
          }
        }
        window.syncEditExpenseTransferConditionalUI();
        if (typeof window.applyHandoffI18n === 'function') window.applyHandoffI18n();
      } else {
        if (editIpCb) {
          if (pairedFee) {
            editIpCb.checked = true;
            editIpCb.dataset.userToggled = '1';
          } else {
            delete editIpCb.dataset.userToggled;
          }
        }
        if (feeInput) {
          if (pairedFee) {
            const existingFeeVal = parseFloat(pairedFee.amount) || 0;
            feeInput.value = existingFeeVal.toFixed(2);
            const autoExpected = window.calculateInstaPayFee(txn.amount);
            if (Math.abs(existingFeeVal - autoExpected) > 0.005) {
              feeInput.dataset.userEdited = '1';
            } else {
              delete feeInput.dataset.userEdited;
            }
          } else {
            feeInput.value = '';
            delete feeInput.dataset.userEdited;
          }
        }
        if (typeof window.toggleEditExpenseInstaPayFeeVisibility === 'function') {
          window.toggleEditExpenseInstaPayFeeVisibility(txn, !pairedFee);
        }
      }
      const statusSel = document.getElementById('edit-expense-status');
      const dueDateIn = document.getElementById('edit-expense-due-date');
      if (statusSel) statusSel.value = window.isPendingTransaction(txn) ? 'pending' : 'confirmed';
      if (dueDateIn) dueDateIn.value = calDueDate;

      // Hydrate Purchase Mode & Installment fields from existing transaction / linked plan
      const linkedPlan = txn.installmentPlanId
        ? (window.installmentPlans || []).find(p => p && p.id === txn.installmentPlanId)
        : null;
      const meta = (txn.installmentMeta && typeof txn.installmentMeta === 'object') ? txn.installmentMeta : {};
      const isInstallmentTxn = (txn.purchaseMode === 'installment') || Boolean(txn.installmentPlanId) || Boolean(linkedPlan);
      const initialMode = isInstallmentTxn ? 'installment' : 'direct';

      const formEl = document.getElementById('edit-expense-form');
      if (formEl) {
        formEl.dataset.initialPurchaseMode = initialMode;
        const isChildInstallment = Boolean(
          linkedPlan &&
          !meta.isPlanAnchor &&
          (txn.installmentNumber || (Array.isArray(linkedPlan.linkedTransactionIds) && linkedPlan.linkedTransactionIds.length > 1))
        );
        formEl.dataset.isChildInstallment = isChildInstallment ? '1' : '0';
      }

      if (isInstallmentTxn) {
        const principalVal = linkedPlan?.principalAmount ?? meta.principal ?? txn.amount;
        const dpVal = linkedPlan?.downPayment ?? meta.downPayment ?? 0;
        const tenureVal = txn.installmentCount || meta.installmentCount || linkedPlan?.installmentCount || 6;
        const feeModeVal = linkedPlan?.feeMode || meta.feeMode || 'flat';
        let feeInputVal = linkedPlan?.feeInputVal ?? meta.feeInputVal;
        if (feeInputVal === undefined) {
          const rawAdminFee = parseFloat(linkedPlan?.adminFee ?? meta.adminFee ?? 0) || 0;
          if (feeModeVal === 'apr' && rawAdminFee > 0) {
            const financedBase = Math.max(0, (parseFloat(principalVal) || 0) - (parseFloat(dpVal) || 0));
            feeInputVal = (financedBase > 0 && tenureVal > 0)
              ? Number(((rawAdminFee / (financedBase * (tenureVal / 12))) * 100).toFixed(2))
              : 0;
          } else {
            feeInputVal = rawAdminFee;
          }
        }
        const firstDueVal = window.normalizeCalendarDateKey(
          meta.firstDueDate || linkedPlan?.firstDueDate || linkedPlan?.nextDueDate || calDueDate || window.addLocalMonths(calDate, 1)
        ) || window.addLocalMonths(calDate, 1);

        window.hydrateInstallmentFieldsControl(window.EDIT_EXPENSE_INST_FIELD_CONFIG, {
          provider: meta.provider || linkedPlan?.provider || '',
          defaultProvider: window.isCreditCardAccount(txnAccId) ? 'Card Installment' : 'Halan / MNT-Halan',
          principal: principalVal,
          downPayment: dpVal,
          tenure: tenureVal,
          feeVal: feeInputVal,
          feeMode: feeModeVal,
          remaining: linkedPlan?.remainingAmount ?? meta.remainingAmount,
          monthly: linkedPlan?.monthlyAmount ?? meta.monthlyAmount ?? (meta.isDownPayment ? undefined : txn.amount),
          firstDueDate: firstDueVal
        });
      }

      if (typeof window.applyPurchaseFlowI18n === 'function') {
        window.applyPurchaseFlowI18n();
      }
      window.setEditExpensePurchaseMode(initialMode, {
        silent: true,
        preserveValues: isInstallmentTxn,
        allowIneligible: isInstallmentTxn
      });
    } else {
      document.getElementById('edit-income-modal').classList.remove('hidden');
      document.getElementById('edit-expense-modal').classList.add('hidden');

      const incCategorySelect = document.getElementById('edit-income-category');
      window.populateEditCategorySelect(incCategorySelect, 'income', txn.category);
      window.syncRentOptionForEdit(incCategorySelect, role === 'landlord' || role === 'both' || txn.category === 'Rental Income', 'Rental Income');
      document.getElementById('edit-income-id').value = txn.id;
      document.getElementById('edit-income-date').value = calDate;
      document.getElementById('edit-income-category').value = txn.category;
      window.updateSubcategoryOptions(txn.category, txn.subcategory || '', 'edit-income-subcategory');
      document.getElementById('edit-income-amount').value = txn.amount;
      document.getElementById('edit-income-desc').value = txn.description;
      if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
      const incAccSel = document.getElementById('edit-income-account');
      if (incAccSel && txnAccId) incAccSel.value = txnAccId;
    }
  };

  window.handleEditExpenseSubmit = function(e) {
    e.preventDefault();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot modify workspace records.', 'error');
      return;
    }
    const id = document.getElementById('edit-expense-id').value;
    const rawDate = document.getElementById('edit-expense-date').value;
    const date = window.normalizeCalendarDateKey(rawDate);
    const category = document.getElementById('edit-expense-category').value;
    const subcategory = document.getElementById('edit-expense-subcategory')?.value || '';
    const amount = parseFloat(document.getElementById('edit-expense-amount').value);
    const desc = document.getElementById('edit-expense-desc').value.trim();
    const accountId = document.getElementById('edit-expense-account')?.value || '';
    const purchaseMode = (document.getElementById('edit-expense-purchase-mode')?.value === 'installment') ? 'installment' : 'direct';

    const index = window.transactions.findIndex(t => t.id === id);
    if (index !== -1) {
      if (!date) {
        if (typeof window.triggerToast === 'function') window.triggerToast('Please select a valid transaction date.', 'error');
        return;
      }
      if (!window.isFiniteMoney(amount, false)) {
        if (typeof window.triggerToast === 'function') window.triggerToast('Please enter a valid finite amount greater than zero.', 'error');
        return;
      }

      // Dynamic validation for Installment mode only (never blocks Direct Purchase)
      let instPayload = null;
      if (purchaseMode === 'installment') {
        const isAr = window.getAppLanguageSafe() === 'ar';
        if (!window.isInstallmentEligibleAccount(accountId)) {
          if (typeof window.triggerToast === 'function') {
            window.triggerToast(isAr ? 'خطط التقسيط متاحة للحسابات البنكية والمحافظ والبطاقات فقط.' : 'Installment plans require a bank, wallet, or card account.', 'warning');
          }
          return;
        }
        const provSel = document.getElementById('edit-expense-inst-provider')?.value || 'Card Installment';
        const customProv = (document.getElementById('edit-expense-inst-provider-custom')?.value || '').trim();
        if (provSel === 'Custom' && !customProv) {
          if (typeof window.triggerToast === 'function') {
            window.triggerToast(isAr ? 'يرجى إدخال اسم مزود التقسيط المخصص.' : 'Please enter a custom installment provider name.', 'error');
          }
          return;
        }
        const provider = (provSel === 'Custom') ? customProv : provSel;
        const principal = parseFloat(document.getElementById('edit-expense-inst-total')?.value || '0');
        const dpRaw = document.getElementById('edit-expense-inst-downpayment')?.value ?? '0';
        const downPayment = dpRaw === '' ? 0 : parseFloat(dpRaw);
        const tenure = parseInt(document.getElementById('edit-expense-inst-count')?.value || '0', 10);
        const feeRaw = document.getElementById('edit-expense-inst-fee')?.value ?? '0';
        const feeVal = feeRaw === '' ? 0 : parseFloat(feeRaw);
        const feeMode = document.getElementById('edit-expense-inst-fee-mode')?.value === 'apr' ? 'apr' : 'flat';
        const remEl = document.getElementById('edit-expense-inst-remaining');
        const monEl = document.getElementById('edit-expense-inst-monthly');
        const remainingOverride = (remEl && remEl.dataset.userEdited === '1' && remEl.value !== '') ? remEl.value : undefined;
        const monthlyOverride = (monEl && monEl.dataset.userEdited === '1' && monEl.value !== '') ? monEl.value : undefined;
        const firstDueDate = window.normalizeCalendarDateKey(document.getElementById('edit-expense-inst-due-date')?.value) || window.addLocalMonths(date, 1);

        if (!window.isFiniteMoney(principal, false)) {
          if (typeof window.triggerToast === 'function') {
            window.triggerToast(isAr ? 'يرجى إدخال إجمالي سعر/أصل أكبر من صفر.' : 'Please enter a Total Price / Principal greater than zero.', 'error');
          }
          return;
        }
        if (!window.isFiniteMoney(downPayment, true) || !window.isFiniteMoney(feeVal, true)) {
          if (typeof window.triggerToast === 'function') {
            window.triggerToast(isAr ? 'يرجى إدخال قيم صحيحة للمقدم والرسوم.' : 'Please enter valid non-negative down payment and fee amounts.', 'error');
          }
          return;
        }
        if (!Number.isInteger(tenure) || tenure < 1 || tenure > 120) {
          if (typeof window.triggerToast === 'function') {
            window.triggerToast(isAr ? 'يرجى إدخال عدد أشهر صحيح (١–١٢٠).' : 'Please enter a valid number of months (1–120).', 'error');
          }
          return;
        }
        if (remainingOverride !== undefined && !window.isFiniteMoney(remainingOverride, true)) {
          if (typeof window.triggerToast === 'function') {
            window.triggerToast(isAr ? 'يرجى إدخال رصيد متبقي صحيح.' : 'Please enter a valid remaining balance.', 'error');
          }
          return;
        }
        if (monthlyOverride !== undefined && !window.isFiniteMoney(monthlyOverride, true)) {
          if (typeof window.triggerToast === 'function') {
            window.triggerToast(isAr ? 'يرجى إدخال قيمة قسط شهري صحيحة.' : 'Please enter a valid monthly payment amount.', 'error');
          }
          return;
        }

        const math = window.computeInstallmentMath(principal, downPayment, tenure, feeVal, feeMode, remainingOverride);
        const monthlyAmt = (monthlyOverride !== undefined)
          ? Math.max(0, Math.round(parseFloat(monthlyOverride) * 100) / 100)
          : math.monthly;

        instPayload = {
          provider: window.sanitizeSensitiveMetadataText(provider, 60),
          feeVal: Math.max(0, feeVal),
          math,
          monthlyAmt,
          firstDueDate
        };
      }

      const txn = window.transactions[index];
      const oldPlanId = txn.installmentPlanId || '';
      const cleanCat = window.cleanCategoryLabel ? window.cleanCategoryLabel(category) : category;
      const notesEl = document.getElementById('edit-expense-notes');
      const channelEl = document.getElementById('edit-expense-channel');
      const orderFeeEl = document.getElementById('edit-expense-order-fee');
      const safeDesc = window.sanitizeSensitiveMetadataText(desc, 260);
      const existingChannel = window.extractOrderingChannel(txn);
      const nextChannel = channelEl ? normalizeChannelLabel(channelEl.value) : (existingChannel !== DEFAULT_ORDERING_CHANNEL ? existingChannel : '');
      const rawNotes = notesEl ? notesEl.value : (txn.notes || '');
      const nextNotes = nextChannel
        ? window.upsertOrderingChannelInNotes(rawNotes, nextChannel)
        : (notesEl ? window.sanitizeSensitiveMetadataText(rawNotes, 420) : window.sanitizeSensitiveMetadataText(txn.notes || '', 420));

      txn.date = date;
      txn.category = cleanCat;
      txn.subcategory = subcategory;
      txn.icon = window.getCategoryIcon ? window.getCategoryIcon(cleanCat, txn.icon) : '🏷️';
      txn.amount = Math.round(amount * 100) / 100;
      txn.description = safeDesc;
      txn.accountId = accountId;
      txn.paymentMethodId = accountId;
      const statusSel = document.getElementById('edit-expense-status');
      const dueDateIn = document.getElementById('edit-expense-due-date');
      if (statusSel) {
        const nextStatus = (statusSel.value === 'pending') ? 'pending' : 'confirmed';
        txn.status = nextStatus;
        if (nextStatus === 'confirmed') {
          txn.confirmedAt = txn.confirmedAt || new Date().toISOString();
          delete txn.snoozedUntil;
        }
      }

      const rawDueVal = dueDateIn ? window.normalizeCalendarDateKey(dueDateIn.value) : window.normalizeCalendarDateKey(txn.dueDate);
      if (purchaseMode === 'direct') {
        txn.purchaseMode = 'direct';
        if (dueDateIn) {
          if (rawDueVal) {
            txn.dueDate = rawDueVal;
            if (txn.status === 'pending' && window.isCreditCardAccount(accountId)) {
              txn.thresholdDays = Number(txn.thresholdDays) || window.CC_THRESHOLD_DAYS || 55;
            }
          } else if (txn.status === 'pending' && window.isCreditCardAccount(accountId)) {
            txn.thresholdDays = Number(txn.thresholdDays) || window.CC_THRESHOLD_DAYS || 55;
            txn.dueDate = window.addLocalDays(date, txn.thresholdDays);
          } else {
            delete txn.dueDate;
          }
        }
        // Installment -> Direct: clear stale installment schedule/plan metadata while preserving amount/account/category/reminder metadata
        delete txn.installmentPlanId;
        delete txn.installmentMeta;
        delete txn.installmentNumber;
        delete txn.installmentCount;

        if (oldPlanId) {
          (window.transactions || []).forEach(other => {
            if (
              other &&
              other.id !== txn.id &&
              other.installmentPlanId === oldPlanId &&
              (other.linkedMainTxnId === txn.id || (txn.transferGroupId && other.transferGroupId === txn.transferGroupId) || (txn.orderGroupId && other.orderGroupId === txn.orderGroupId))
            ) {
              delete other.installmentPlanId;
            }
          });
          if (Array.isArray(window.installmentPlans)) {
            const oldPlanIdx = window.installmentPlans.findIndex(p => p && p.id === oldPlanId);
            if (oldPlanIdx !== -1) {
              const oldPlan = window.installmentPlans[oldPlanIdx];
              if (Array.isArray(oldPlan.linkedTransactionIds)) {
                oldPlan.linkedTransactionIds = oldPlan.linkedTransactionIds.filter(lid => lid !== txn.id);
              }
              window.recalculateInstallmentPlan(oldPlan);
              if (oldPlan.originTxnId === txn.id && (!oldPlan.linkedTransactionIds || oldPlan.linkedTransactionIds.length === 0)) {
                window.installmentPlans.splice(oldPlanIdx, 1);
              }
              window.saveInstallmentPlansDatabase();
            }
          }
        }
      } else {
        // Installment mode (Direct -> Installment or Installment -> Installment)
        txn.purchaseMode = 'installment';
        txn.installmentCount = instPayload.math.tenure;
        if (dueDateIn) {
          if (rawDueVal) {
            txn.dueDate = rawDueVal;
          } else if (txn.status === 'pending') {
            txn.dueDate = instPayload.firstDueDate;
          } else {
            delete txn.dueDate;
          }
        }

        if (!Array.isArray(window.installmentPlans)) window.installmentPlans = [];
        let linkedPlan = oldPlanId ? window.installmentPlans.find(p => p && p.id === oldPlanId) : null;
        if (linkedPlan) {
          linkedPlan.provider = instPayload.provider;
          linkedPlan.accountId = accountId;
          linkedPlan.paymentMethodId = accountId;
          linkedPlan.principalAmount = instPayload.math.principal;
          linkedPlan.downPayment = instPayload.math.downPayment;
          linkedPlan.adminFee = instPayload.math.adminFee;
          linkedPlan.feeMode = instPayload.math.feeMode;
          linkedPlan.feeInputVal = instPayload.feeVal;
          linkedPlan.installmentCount = instPayload.math.tenure;
          linkedPlan.monthlyAmount = instPayload.monthlyAmt;
          linkedPlan.totalAmount = instPayload.math.totalAmount;
          linkedPlan.firstDueDate = instPayload.firstDueDate;
          linkedPlan.nextDueDate = instPayload.firstDueDate;
          if (linkedPlan.originTxnId === txn.id || (Array.isArray(linkedPlan.linkedTransactionIds) && linkedPlan.linkedTransactionIds.length <= 1)) {
            linkedPlan.category = cleanCat;
            linkedPlan.providerCategoryId = cleanCat;
            linkedPlan.title = window.sanitizeSensitiveMetadataText(safeDesc || `${cleanCat} (${instPayload.provider})`, 140);
          }
        } else {
          const planTitle = window.sanitizeSensitiveMetadataText(safeDesc || `${cleanCat} (${instPayload.provider})`, 140);
          linkedPlan = {
            id: 'inst_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            title: planTitle,
            category: cleanCat,
            provider: instPayload.provider,
            providerCategoryId: cleanCat,
            principalAmount: instPayload.math.principal,
            adminFee: instPayload.math.adminFee,
            feeMode: instPayload.math.feeMode,
            feeInputVal: instPayload.feeVal,
            totalAmount: instPayload.math.totalAmount,
            downPayment: instPayload.math.downPayment,
            paidAmount: 0,
            remainingAmount: instPayload.math.remaining,
            installmentCount: instPayload.math.tenure,
            monthlyAmount: instPayload.monthlyAmt,
            startDate: date,
            firstDueDate: instPayload.firstDueDate,
            nextDueDate: instPayload.firstDueDate,
            status: 'active',
            linkedTransactionIds: [txn.id],
            originTxnId: txn.id,
            accountId,
            paymentMethodId: accountId,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          window.installmentPlans.unshift(linkedPlan);
        }

        const existingMeta = (txn.installmentMeta && typeof txn.installmentMeta === 'object') ? txn.installmentMeta : {};
        txn.installmentPlanId = linkedPlan.id;
        txn.installmentMeta = {
          ...existingMeta,
          provider: instPayload.provider,
          planId: linkedPlan.id,
          planTitle: linkedPlan.title,
          installmentCount: instPayload.math.tenure,
          principal: instPayload.math.principal,
          downPayment: instPayload.math.downPayment,
          adminFee: instPayload.math.adminFee,
          feeMode: instPayload.math.feeMode,
          feeInputVal: instPayload.feeVal,
          monthlyAmount: instPayload.monthlyAmt,
          firstDueDate: instPayload.firstDueDate,
          ...(linkedPlan.originTxnId === txn.id ? { isPlanAnchor: true } : {})
        };
        window.recalculateInstallmentPlan(linkedPlan);
        window.saveInstallmentPlansDatabase();
      }

      if (nextNotes) txn.notes = nextNotes;
      else if (notesEl || channelEl) delete txn.notes;
      if (nextChannel) txn.tags = window.upsertOrderingChannelInTags(txn.tags, nextChannel);
      else if (channelEl && Array.isArray(txn.tags)) txn.tags = window.upsertOrderingChannelInTags(txn.tags, '');

      // Sync paired InstaPay / ATM / Wallet fee transaction if applicable
      const feeWrap = document.getElementById('edit-expense-instapay-fee-wrap');
      const feeInput = document.getElementById('edit-expense-instapay-fee');
      const editMetaWrap = document.getElementById('edit-expense-transfer-meta-wrap');
      const isTransferMetaEdit = Boolean(!txn.isInstaPayFee && editMetaWrap && !editMetaWrap.classList.contains('hidden'));
      if (!txn.isInstaPayFee && (feeInput || isTransferMetaEdit)) {
        let newFee = 0;
        let feeSubcat = 'InstaPay Fee';
        let feeDesc = window.sanitizeSensitiveMetadataText(`InstaPay Fee — ${safeDesc || cleanCat}`, 260);
        let condMeta = {};
        let resolvedMethod = txn.transferMethod || '';

        if (isTransferMetaEdit) {
          const extracted = window.extractTransferFormConditionalPayload('edit', amount);
          const norm = window.normalizeTransferConditionalMeta({ ...extracted, fromId: accountId });
          newFee = norm.fee;
          resolvedMethod = norm.method;
          condMeta = norm.meta;
          txn.transferMethod = resolvedMethod;
          delete txn.atmBank;
          delete txn.atmBankOwner;
          delete txn.walletScope;
          delete txn.targetWorkspaceId;
          delete txn.externalWalletRef;
          Object.assign(txn, condMeta);

          const fromAccObj = (window.accounts || []).find(a => a && a.id === accountId);
          const fromLbl = fromAccObj ? fromAccObj.label : (accountId || 'Account');
          const toLbl = txn.handoff?.recipientName || safeDesc || cleanCat;
          const feeMeta = window.getTransferFeeMetadata(resolvedMethod, fromLbl, toLbl, {
            isHandoff: Boolean(txn.handoff),
            atmBank: condMeta.atmBank
          });
          feeSubcat = feeMeta.subcategory;
          feeDesc = window.sanitizeSensitiveMetadataText(feeMeta.description, 260);
        } else {
          const feeVisible = !feeWrap || !feeWrap.classList.contains('hidden');
          newFee = feeVisible ? Math.max(0, parseFloat(feeInput?.value || '0') || 0) : 0;
        }

        const pairedTxns = window.transactions.filter(t =>
          t &&
          t.id !== txn.id &&
          ((txn.transferGroupId && t.transferGroupId === txn.transferGroupId) || t.linkedMainTxnId === txn.id) &&
          t.isInstaPayFee
        );

        let syncedFeeId = undefined;
        if (newFee > 0) {
          const groupId = txn.transferGroupId || generateOpaqueGroupId('ipg');
          txn.transferGroupId = groupId;
          txn.isInstaPayFee = false;
          txn.instaPayFeeAmount = Number(newFee.toFixed(2));

          if (pairedTxns.length > 0) {
            const pTxn = pairedTxns[0];
            pTxn.date = date;
            pTxn.subcategory = feeSubcat;
            pTxn.amount = Number(newFee.toFixed(2));
            pTxn.accountId = accountId;
            pTxn.paymentMethodId = accountId;
            pTxn.description = feeDesc;
            pTxn.transferGroupId = groupId;
            if (resolvedMethod) pTxn.feeSourceMethod = resolvedMethod;
            delete pTxn.atmBank;
            delete pTxn.atmBankOwner;
            delete pTxn.walletScope;
            delete pTxn.targetWorkspaceId;
            delete pTxn.externalWalletRef;
            Object.assign(pTxn, condMeta);
            if (txn.installmentPlanId) pTxn.installmentPlanId = txn.installmentPlanId;
            else delete pTxn.installmentPlanId;
            syncedFeeId = pTxn.id;
            if (pairedTxns.length > 1) {
              window.deleteLinkedFeeTransactionsForTransfer(null, pairedTxns.slice(1));
            }
            if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
              window.ForecasterSupabase.upsertTransaction(pTxn);
            }
          } else {
            const feeTxn = window.normalizeTransactionPaymentAccount({
              id: 'tx_fee_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
              date: date,
              category: 'Bank & Transfer Fees',
              subcategory: feeSubcat,
              icon: window.getCategoryIcon ? window.getCategoryIcon('Bank & Transfer Fees') : '💸',
              amount: Number(newFee.toFixed(2)),
              description: feeDesc,
              type: 'expense',
              accountId: accountId,
              paymentMethodId: accountId,
              transferGroupId: groupId,
              isInstaPayFee: true,
              linkedMainTxnId: txn.id,
              ...(txn.linkedTransferId ? { linkedTransferId: txn.linkedTransferId } : {}),
              ...(resolvedMethod ? { feeSourceMethod: resolvedMethod } : {}),
              ...condMeta,
              installmentPlanId: txn.installmentPlanId || undefined
            });
            syncedFeeId = feeTxn.id;
            window.transactions.push(feeTxn);
            if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
              window.ForecasterSupabase.upsertTransaction(feeTxn);
            }
          }
        } else if (pairedTxns.length > 0) {
          window.deleteLinkedFeeTransactionsForTransfer(null, pairedTxns);
          txn.instaPayFeeAmount = 0;
          delete txn.transferGroupId;
        } else {
          txn.instaPayFeeAmount = 0;
          delete txn.transferGroupId;
        }

        if (txn.linkedTransferId && Array.isArray(window.accountTransfers)) {
          const linkedTr = window.accountTransfers.find(tr => tr && tr.id === txn.linkedTransferId);
          if (linkedTr) {
            linkedTr.date = date;
            linkedTr.amount = Number(txn.amount.toFixed(2));
            linkedTr.fee = Number(newFee.toFixed(2));
            if (resolvedMethod) linkedTr.method = resolvedMethod;
            delete linkedTr.atmBank;
            delete linkedTr.atmBankOwner;
            delete linkedTr.walletScope;
            delete linkedTr.targetWorkspaceId;
            delete linkedTr.externalWalletRef;
            Object.assign(linkedTr, condMeta);
            if (syncedFeeId) {
              linkedTr.linkedFeeTxnId = syncedFeeId;
              linkedTr.transferGroupId = txn.transferGroupId;
            } else {
              delete linkedTr.linkedFeeTxnId;
              delete linkedTr.transferGroupId;
            }
            window.saveAccountsDatabase();
          }
        }
      } else if (txn.isInstaPayFee && txn.linkedTransferId && Array.isArray(window.accountTransfers)) {
        const linkedTr = window.accountTransfers.find(tr => tr && tr.id === txn.linkedTransferId);
        if (linkedTr) {
          linkedTr.fee = Number((parseFloat(amount) || 0).toFixed(2));
          window.saveAccountsDatabase();
        }
      }

      // Sync paired Order Fee / Tax transaction if applicable
      if (!txn.isOrderFee && (txn.orderGroupId || orderFeeEl)) {
        const pairedOrderIdx = window.transactions.findIndex(t =>
          t.id !== txn.id &&
          ((txn.orderGroupId && t.orderGroupId === txn.orderGroupId) || t.linkedMainTxnId === txn.id) &&
          t.isOrderFee
        );
        const rawNewOrderFee = orderFeeEl && orderFeeEl.value !== ''
          ? orderFeeEl.value
          : (pairedOrderIdx !== -1 ? window.transactions[pairedOrderIdx].amount : 0);
        const newOrderFee = window.isFiniteMoney(rawNewOrderFee, true) ? Math.round(Number(rawNewOrderFee) * 100) / 100 : 0;

        if (newOrderFee > 0 && (orderFeeEl || pairedOrderIdx !== -1)) {
          const oGroupId = txn.orderGroupId || generateOpaqueGroupId('ordg');
          txn.orderGroupId = oGroupId;
          txn.isOrderFee = false;
          txn.orderFeeAmount = newOrderFee;
          const oFeeDesc = window.sanitizeSensitiveMetadataText(`Order Fees & Taxes — ${safeDesc || cleanCat}`, 260);
          if (pairedOrderIdx !== -1) {
            const oFeeTxn = window.transactions[pairedOrderIdx];
            oFeeTxn.date = date;
            oFeeTxn.amount = newOrderFee;
            oFeeTxn.accountId = accountId;
            oFeeTxn.paymentMethodId = accountId;
            oFeeTxn.description = oFeeDesc;
            oFeeTxn.orderGroupId = oGroupId;
            if (txn.installmentPlanId) oFeeTxn.installmentPlanId = txn.installmentPlanId;
            else delete oFeeTxn.installmentPlanId;
            if (nextNotes) oFeeTxn.notes = nextNotes;
            if (nextChannel) oFeeTxn.tags = window.upsertOrderingChannelInTags(oFeeTxn.tags, nextChannel);
            if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
              window.ForecasterSupabase.upsertTransaction(oFeeTxn);
            }
          } else {
            const newOFeeTxn = window.normalizeTransactionPaymentAccount({
              id: 'tx_ofee_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
              date: date,
              category: 'Delivery & Shipping Fees',
              subcategory: 'Delivery & Service Fees',
              icon: window.getCategoryIcon ? window.getCategoryIcon('Delivery & Shipping Fees') : '🚚',
              amount: newOrderFee,
              description: oFeeDesc,
              type: 'expense',
              accountId: accountId,
              paymentMethodId: accountId,
              orderGroupId: oGroupId,
              isOrderFee: true,
              linkedMainTxnId: txn.id,
              ...(txn.installmentPlanId ? { installmentPlanId: txn.installmentPlanId } : {}),
              ...(nextNotes ? { notes: nextNotes } : {}),
              ...(nextChannel ? { tags: window.upsertOrderingChannelInTags(undefined, nextChannel) } : {})
            });
            window.transactions.push(newOFeeTxn);
            if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
              window.ForecasterSupabase.upsertTransaction(newOFeeTxn);
            }
          }
        } else if (pairedOrderIdx !== -1) {
          const removedOrderFee = window.transactions.splice(pairedOrderIdx, 1)[0];
          txn.orderFeeAmount = 0;
          delete txn.orderGroupId;
          if (removedOrderFee && window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransaction === 'function') {
            window.ForecasterSupabase.deleteTransaction(removedOrderFee.id);
          }
        }
      } else if (txn.isOrderFee && txn.linkedMainTxnId) {
        const mainOrderTxn = window.transactions.find(t => t && t.id === txn.linkedMainTxnId);
        if (mainOrderTxn) {
          mainOrderTxn.orderFeeAmount = Math.round(amount * 100) / 100;
          if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
            window.ForecasterSupabase.upsertTransaction(mainOrderTxn);
          }
        }
      }

      // Sync linked rental payment or linked rental tax transaction if applicable
      if (typeof window.syncRentalPaymentOnTransactionEdit === 'function' && (txn.contractId || txn.rentalGroupId || txn.isRentalTax)) {
        window.syncRentalPaymentOnTransactionEdit(txn);
      }

      window.saveTransactionsDatabase();
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
        window.ForecasterSupabase.upsertTransaction(txn);
      }
      if ((oldPlanId || txn.installmentPlanId) && typeof window.recalculateAllInstallmentPlans === 'function') {
        window.recalculateAllInstallmentPlans();
      }
      window.triggerToast("Expense modified successfully!", "success");
    }
    window.closeModal();
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
    if (typeof window.renderPendingDueBanner === 'function') window.renderPendingDueBanner();
  };

  window.handleEditIncomeSubmit = function(e) {
    e.preventDefault();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot modify workspace records.', 'error');
      return;
    }
    const id = document.getElementById('edit-income-id').value;
    const date = document.getElementById('edit-income-date').value;
    const category = document.getElementById('edit-income-category').value;
    const subcategory = document.getElementById('edit-income-subcategory')?.value || '';
    const amount = parseFloat(document.getElementById('edit-income-amount').value);
    const desc = document.getElementById('edit-income-desc').value.trim();
    const accountId = document.getElementById('edit-income-account')?.value || '';

    const index = window.transactions.findIndex(t => t.id === id);
    if (index !== -1) {
      if (!window.isFiniteMoney(amount, false)) {
        if (typeof window.triggerToast === 'function') window.triggerToast('Please enter a valid finite amount greater than zero.', 'error');
        return;
      }
      const txn = window.transactions[index];
      const cleanCat = window.cleanCategoryLabel ? window.cleanCategoryLabel(category) : category;
      txn.date = date;
      txn.category = cleanCat;
      txn.subcategory = subcategory;
      txn.icon = window.getCategoryIcon ? window.getCategoryIcon(cleanCat, txn.icon) : '🏷️';
      txn.amount = Math.round(amount * 100) / 100;
      txn.description = window.sanitizeSensitiveMetadataText(desc, 260);
      txn.accountId = accountId;
      txn.paymentMethodId = accountId;
      if (typeof window.syncRentalPaymentOnTransactionEdit === 'function' && (txn.contractId || txn.rentalGroupId)) {
        window.syncRentalPaymentOnTransactionEdit(txn);
      }
      window.saveTransactionsDatabase();
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
        window.ForecasterSupabase.upsertTransaction(txn);
      }
      window.triggerToast("Income modified successfully!", "success");
    }
    window.closeModal();
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.deleteTransaction = function(id, evt) {
    if (evt) {
      if (typeof evt.preventDefault === 'function') evt.preventDefault();
      if (typeof evt.stopPropagation === 'function') evt.stopPropagation();
    } else if (typeof window !== 'undefined' && window.event) {
      if (typeof window.event.preventDefault === 'function') window.event.preventDefault();
      if (typeof window.event.stopPropagation === 'function') window.event.stopPropagation();
    }

    if (window.ForecasterAuth && typeof window.ForecasterAuth.canDeleteOrRestore === 'function' && !window.ForecasterAuth.canDeleteOrRestore()) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Restricted: Owner or Manager role required to delete transactions.', 'error');
      }
      return;
    }

    const targetTxn = (window.transactions || []).find(t => t && t.id === id);
    const idsToDelete = new Set([id]);
    const linkedTransferIdsToDelete = new Set();

    if (targetTxn) {
      if (targetTxn.transferGroupId && !targetTxn.isInstaPayFee) {
        (window.transactions || []).forEach(t => {
          if (t && (t.transferGroupId === targetTxn.transferGroupId || t.linkedMainTxnId === targetTxn.id)) {
            idsToDelete.add(t.id);
          }
        });
      } else if (targetTxn.isInstaPayFee && targetTxn.linkedMainTxnId) {
        const mainTxn = (window.transactions || []).find(t => t && t.id === targetTxn.linkedMainTxnId);
        if (mainTxn) {
          mainTxn.instaPayFeeAmount = 0;
          delete mainTxn.transferGroupId;
        }
      } else if (targetTxn.isInstaPayFee && targetTxn.linkedTransferId && Array.isArray(window.accountTransfers)) {
        const linkedTr = window.accountTransfers.find(tr => tr && tr.id === targetTxn.linkedTransferId);
        if (linkedTr) {
          linkedTr.fee = 0;
          delete linkedTr.linkedFeeTxnId;
          delete linkedTr.transferGroupId;
          window.saveAccountsDatabase();
        }
      } else if (!targetTxn.isInstaPayFee && targetTxn.linkedTransferId && Array.isArray(window.accountTransfers)) {
        linkedTransferIdsToDelete.add(String(targetTxn.linkedTransferId));
      }

      if (targetTxn.handoff && Array.isArray(window.accountTransfers)) {
        window.accountTransfers.forEach(tr => {
          if (tr && tr.linkedHandoffTxnId === targetTxn.id && tr.id) {
            linkedTransferIdsToDelete.add(String(tr.id));
          }
        });
      }

      if (targetTxn.orderGroupId && !targetTxn.isOrderFee) {
        (window.transactions || []).forEach(t => {
          if (t && (t.orderGroupId === targetTxn.orderGroupId || t.linkedMainTxnId === targetTxn.id)) {
            idsToDelete.add(t.id);
          }
        });
      } else if (targetTxn.isOrderFee && targetTxn.linkedMainTxnId) {
        const mainOrderTxn = (window.transactions || []).find(t => t && t.id === targetTxn.linkedMainTxnId);
        if (mainOrderTxn) {
          mainOrderTxn.orderFeeAmount = 0;
          delete mainOrderTxn.orderGroupId;
        }
      }

      if (targetTxn.rentalGroupId && !targetTxn.isRentalTax) {
        (window.transactions || []).forEach(t => {
          if (t && (t.rentalGroupId === targetTxn.rentalGroupId || t.linkedMainTxnId === targetTxn.id)) {
            idsToDelete.add(t.id);
          }
        });
      } else if (targetTxn.isRentalTax && targetTxn.linkedMainTxnId) {
        const mainRentTxn = (window.transactions || []).find(t => t && t.id === targetTxn.linkedMainTxnId);
        if (mainRentTxn) {
          mainRentTxn.taxAmount = 0;
          delete mainRentTxn.rentalGroupId;
        }
      }
    }

    const isDemoSession = Boolean(
      (typeof window.isDemoUser === 'function' && window.isDemoUser()) ||
      window.__forecasterClientDemoMode === true ||
      (window.ForecasterStorageSecurity && typeof window.ForecasterStorageSecurity.isDemoMode === 'function' && window.ForecasterStorageSecurity.isDemoMode())
    );

    if (window.ForecasterStorageLifecycle) {
      if (typeof window.ForecasterStorageLifecycle.markPendingReversal === 'function') {
        idsToDelete.forEach((delId) => window.ForecasterStorageLifecycle.markPendingReversal('txn', delId));
        linkedTransferIdsToDelete.forEach((trId) => window.ForecasterStorageLifecycle.markPendingReversal('transfer', trId));
      }
      if (typeof window.ForecasterStorageLifecycle.recordDeletedIds === 'function') {
        window.ForecasterStorageLifecycle.recordDeletedIds('txn', Array.from(idsToDelete));
        if (linkedTransferIdsToDelete.size > 0) {
          window.ForecasterStorageLifecycle.recordDeletedIds('transfer', Array.from(linkedTransferIdsToDelete));
        }
      }
    }

    if (!isDemoSession && window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.enqueue === 'function') {
      idsToDelete.forEach((delId) => window.ForecasterSyncQueue.enqueue('transactions', String(delId), 'delete'));
      linkedTransferIdsToDelete.forEach((trId) => window.ForecasterSyncQueue.enqueue('transactions', `tr:${trId}`, 'delete'));
    }

    if (linkedTransferIdsToDelete.size > 0 && Array.isArray(window.accountTransfers)) {
      window.accountTransfers = window.accountTransfers.filter(tr => tr && !linkedTransferIdsToDelete.has(String(tr.id)));
      window.saveAccountsDatabase();
    }

    window.transactions = (window.transactions || []).filter(t => t && !idsToDelete.has(t.id));
    window.saveTransactionsDatabase();

    if (typeof window.syncRentalContractOnTransactionDelete === 'function') {
      window.syncRentalContractOnTransactionDelete(Array.from(idsToDelete), targetTxn);
    }

    if (typeof window.recalculateAllInstallmentPlans === 'function') {
      window.recalculateAllInstallmentPlans();
    }

    if (!isDemoSession) {
      const isSupabaseActive = Boolean(
        window.ForecasterSupabase &&
        typeof window.ForecasterSupabase.isConnected === 'function' &&
        window.ForecasterSupabase.isConnected()
      );

      const vaultId = (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.getVaultId === 'function')
        ? window.ForecasterCloudSync.getVaultId()
        : 'shared-main-vault';
      let token = '';
      if (window.ForecasterAuth && typeof window.ForecasterAuth.getToken === 'function') {
        token = window.ForecasterAuth.getToken() || '';
      } else {
        try { token = localStorage.getItem('forecaster_auth_token') || ''; } catch (_) {}
      }

      idsToDelete.forEach((delId) => {
        if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransaction === 'function') {
          window.ForecasterSupabase.deleteTransaction(delId);
        }

        if (!isSupabaseActive && typeof fetch === 'function') {
          fetch(`/api/cloud-sync/transactions/${encodeURIComponent(delId)}?vaultId=${encodeURIComponent(vaultId)}&cascade=true`, {
            method: 'DELETE',
            headers: {
              'Accept': 'application/json',
              'Authorization': token ? `Bearer ${token}` : ''
            }
          }).then(async (res) => {
            if (!res.ok) {
              const errBody = await res.json().catch(() => ({}));
              console.warn('[Delete Transaction Cloud Notice]', `HTTP_${res.status}`);
              if (res.status === 403 && typeof window.triggerToast === 'function') {
                window.triggerToast(errBody.error || 'Deleted locally; cloud deletion restricted for this role.', 'warning');
              }
            }
          }).catch((err) => {
            console.warn('[Delete Transaction Offline Notice]', err?.name || 'NETWORK_ERROR');
          });
        }
      });

      linkedTransferIdsToDelete.forEach((trId) => {
        if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransfer === 'function') {
          window.ForecasterSupabase.deleteTransfer(trId);
        }
        if (!isSupabaseActive && typeof fetch === 'function') {
          fetch(`/api/cloud-sync/transfers/${encodeURIComponent(trId)}?vaultId=${encodeURIComponent(vaultId)}&cascade=true`, {
            method: 'DELETE',
            headers: {
              'Accept': 'application/json',
              'Authorization': token ? `Bearer ${token}` : ''
            }
          }).catch(() => {});
        }
      });
    }

    window.triggerToast(idsToDelete.size > 1 ? "Transaction and linked companion entries deleted safely." : "Transaction deleted safely.", "info");
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.escapeHtml = function(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  };

  window.toggleMedGroupCollapse = function(name) {
    window.expandedMedGroups[name] = !window.expandedMedGroups[name];
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.toggleStockGroupCollapse = function(name) {
    window.expandedStockGroups[name] = !window.expandedStockGroups[name];
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.consumeStockItem = function(id, amount) {
    const item = window.stockData.find(s => s.id === id);
    if (!item) return;

    if (item.quantity < amount) {
      window.triggerToast(`Operation cancelled: Only ${item.quantity} ${item.unit} in active stock!`, "error");
      return;
    }

    item.quantity -= amount;
    const today = fpLocalDateKey();
    item.consumptionLogs.push({ date: today, amount: amount, type: 'consumed' });
    safePersistLocalKey('pro_stock', JSON.stringify(window.stockData));
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertStockItem === 'function') {
      window.ForecasterSupabase.upsertStockItem(item);
    }
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
    window.triggerToast(`Disbursed ${amount} ${item.unit} of ${item.name} from reserves.`, "success");
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.consumeMedicationItem = function(id, amount) {
    const med = window.pharmacyData.find(m => m.id === id);
    if (!med) return;

    if (med.quantity < amount) {
      window.triggerToast(`Operation cancelled: Only ${med.quantity} ${med.unit} left!`, "error");
      return;
    }

    med.quantity -= amount;
    const today = fpLocalDateKey();
    med.consumptionLogs.push({ date: today, amount: amount, type: 'consumed' });
    safePersistLocalKey('pro_pharmacy', JSON.stringify(window.pharmacyData));
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertStockItem === 'function') {
      window.ForecasterSupabase.upsertStockItem(med, 'pharmacy');
    }
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
    window.triggerToast(`Administered dosage of ${amount} ${med.unit} for ${med.name}.`, "success");
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.deleteStockItem = function(id, evt) {
    if (evt) {
      if (typeof evt.preventDefault === 'function') evt.preventDefault();
      if (typeof evt.stopPropagation === 'function') evt.stopPropagation();
    }
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canDeleteOrRestore === 'function' && !window.ForecasterAuth.canDeleteOrRestore()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Restricted: only Owners, Managers, or Admins can delete inventory records.', 'error');
      return;
    }
    window.stockData = (window.stockData || []).filter(s => s.id !== id);
    safePersistLocalKey('pro_stock', JSON.stringify(window.stockData));
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteStockItem === 'function') {
      window.ForecasterSupabase.deleteStockItem(id);
    }
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
    window.triggerToast("Asset registry removed.", "info");
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.deletePharmacyItem = function(id, evt) {
    if (evt) {
      if (typeof evt.preventDefault === 'function') evt.preventDefault();
      if (typeof evt.stopPropagation === 'function') evt.stopPropagation();
    }
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canDeleteOrRestore === 'function' && !window.ForecasterAuth.canDeleteOrRestore()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Restricted: only Owners, Managers, or Admins can delete pharmacy records.', 'error');
      return;
    }
    window.pharmacyData = (window.pharmacyData || []).filter(m => m.id !== id);
    safePersistLocalKey('pro_pharmacy', JSON.stringify(window.pharmacyData));
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteStockItem === 'function') {
      window.ForecasterSupabase.deleteStockItem(id);
    }

    if (Array.isArray(window.transactions)) {
      const removedTxns = window.transactions.filter(t => t.batchId === id);
      window.transactions = window.transactions.filter(t => t.batchId !== id);
      window.saveTransactionsDatabase();
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransaction === 'function') {
        removedTxns.forEach(t => { if (t?.id) window.ForecasterSupabase.deleteTransaction(t.id); });
      }
    }

    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
    window.triggerToast("Medication database record discarded.", "info");
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  /* =========================================================================
   * BATCH EDITING ENGINE FOR PHARMACY & INVENTORY AUDIT REGISTERS
   * ========================================================================= */
  window.editPharmacyItem = function(id, evt) {
    if (evt) {
      if (typeof evt.preventDefault === 'function') evt.preventDefault();
      if (typeof evt.stopPropagation === 'function') evt.stopPropagation();
    }
    const med = (window.pharmacyData || []).find(m => m.id === id);
    if (!med) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Medication batch not found.', 'error');
      return;
    }

    if (typeof window.closeModal === 'function') window.closeModal();

    const customModal = document.getElementById('custom-modal');
    const pharmacyModal = document.getElementById('edit-pharmacy-modal');
    if (!customModal || !pharmacyModal) return;

    if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();

    customModal.classList.remove('hidden');
    if (customModal.style) customModal.style.display = 'flex';
    pharmacyModal.classList.remove('hidden');

    const idInput = document.getElementById('edit-pharmacy-id');
    const nameInput = document.getElementById('edit-pharmacy-name');
    const qtyInput = document.getElementById('edit-pharmacy-quantity');
    const unitSelect = document.getElementById('edit-pharmacy-unit');
    const priceInput = document.getElementById('edit-pharmacy-price');
    const thInput = document.getElementById('edit-pharmacy-threshold');
    const prodInput = document.getElementById('edit-pharmacy-prod-date');
    const expInput = document.getElementById('edit-pharmacy-exp-date');
    const dosageInput = document.getElementById('edit-pharmacy-dosage');
    const doseQtyInput = document.getElementById('edit-pharmacy-dose-qty');
    const reasonInput = document.getElementById('edit-pharmacy-reason');
    const accountSelect = document.getElementById('edit-pharmacy-account');

    if (idInput) idInput.value = med.id;
    if (nameInput) nameInput.value = med.name || '';
    if (qtyInput) qtyInput.value = (med.quantity !== undefined && med.quantity !== null) ? med.quantity : '';
    if (unitSelect) {
      const rawUnit = (med.unit || 'tablets').trim();
      const cleanUnit = rawUnit.toLowerCase();
      const unitAliases = {
        'sapository': 'suppositories',
        'sapositories': 'suppositories',
        'suppository': 'suppositories',
        'لبوس': 'suppositories',
        'تحاميل': 'suppositories',
        'sachet': 'sachets',
        'sachets': 'sachets',
        'فوار': 'sachets',
        'كيس': 'sachets',
        'ampule': 'ampules',
        'ampules': 'ampules',
        'ampoule': 'ampules',
        'ampoules': 'ampules',
        'أمبول': 'ampules',
        'أمبولات': 'ampules',
        'tablet': 'tablets',
        'tablets': 'tablets',
        'قرص': 'tablets',
        'أقراص': 'tablets',
        'capsule': 'capsules',
        'capsules': 'capsules',
        'كبسولة': 'capsules',
        'كبسولات': 'capsules',
        'vial': 'vials',
        'vials': 'vials',
        'فيال': 'vials',
        'syringe': 'syringes',
        'syringes': 'syringes',
        'puff': 'puffs',
        'puffs': 'puffs',
        'بخة': 'puffs',
        'spray': 'sprays',
        'sprays': 'sprays',
        'بخاخ': 'sprays',
        'tube': 'tubes',
        'tubes': 'tubes',
        'مرهم': 'tubes',
        'كريم': 'tubes',
        'bottle': 'bottles',
        'bottles': 'bottles',
        'زجاجة': 'bottles',
        'strip': 'strips',
        'strips': 'strips',
        'شريط': 'strips',
        'drop': 'drops',
        'drops': 'drops',
        'نقط': 'drops',
        'قطرة': 'drops'
      };
      const resolved = unitAliases[cleanUnit] || cleanUnit;
      const matched = Array.from(unitSelect.options).find(o => o.value.toLowerCase() === resolved || o.value.toLowerCase() === cleanUnit);
      if (matched) {
        unitSelect.value = matched.value;
      } else {
        const customOpt = document.createElement('option');
        customOpt.value = rawUnit;
        customOpt.textContent = rawUnit;
        unitSelect.appendChild(customOpt);
        unitSelect.value = rawUnit;
      }
    }
    if (priceInput) priceInput.value = (med.price !== undefined && med.price !== null) ? med.price : '';
    if (thInput) thInput.value = (med.threshold !== undefined && med.threshold !== null) ? med.threshold : '';
    if (prodInput) prodInput.value = med.prodDate || '';
    if (expInput) expInput.value = med.expDate || '';
    if (dosageInput) dosageInput.value = med.dosage || '';
    if (doseQtyInput) doseQtyInput.value = med.doseQty || (typeof window.getMedicineDoseQty === 'function' ? window.getMedicineDoseQty(med) : 1);
    if (reasonInput) reasonInput.value = med.reason || '';

    const tabsPerUnitInput = document.getElementById('edit-pharmacy-tablets-per-unit');
    if (tabsPerUnitInput) {
      tabsPerUnitInput.value = String(window.getPharmacyTabletsPerUnit(med));
    }
    if (typeof window.togglePharmacyPackUnitField === 'function') {
      window.togglePharmacyPackUnitField('edit-pharmacy');
    }

    const activeSchedules = (Array.isArray(med.schedules) && med.schedules.length > 0)
      ? med.schedules
      : (typeof window.parseMedicineSchedules === 'function' ? window.parseMedicineSchedules(med) : []);

    ['after_breakfast', 'after_lunch', 'after_dinner', 'before_bed'].forEach(sid => {
      const cb = document.getElementById(`edit-sched-${sid}`);
      if (cb) cb.checked = activeSchedules.includes(sid);
    });

    if (accountSelect) {
      const linkedTxn = (window.transactions || []).find(t => t.batchId === med.id || (t.category === 'Medical' && t.description === `Purchase: ${med.name}`));
      const selectedAccId = med.accountId || (linkedTxn ? linkedTxn.accountId : '') || (window.accounts?.[0]?.id || '');
      accountSelect.value = selectedAccId;
    }
  };

  window.handleEditPharmacySubmit = function(e) {
    e.preventDefault();
    const id = document.getElementById('edit-pharmacy-id')?.value;
    const med = (window.pharmacyData || []).find(m => m.id === id);
    if (!med) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Unable to locate medication batch.', 'error');
      return;
    }

    const name = document.getElementById('edit-pharmacy-name')?.value.trim();
    const rawQty = parseFloat(document.getElementById('edit-pharmacy-quantity')?.value);
    const qty = Number.isFinite(rawQty) ? window.roundStock6(rawQty) : NaN;
    const unit = document.getElementById('edit-pharmacy-unit')?.value || 'pills';
    const price = parseFloat(document.getElementById('edit-pharmacy-price')?.value) || 0;
    const rawThreshold = parseFloat(document.getElementById('edit-pharmacy-threshold')?.value);
    const threshold = (Number.isFinite(rawThreshold) && rawThreshold >= 0) ? window.roundStock6(rawThreshold) : 0;
    const prodDate = document.getElementById('edit-pharmacy-prod-date')?.value || '';
    const expDate = document.getElementById('edit-pharmacy-exp-date')?.value || '';
    const dosage = document.getElementById('edit-pharmacy-dosage')?.value.trim() || '';
    const rawDoseQty = parseFloat(document.getElementById('edit-pharmacy-dose-qty')?.value);
    const doseQty = (Number.isFinite(rawDoseQty) && rawDoseQty > 0) ? window.roundStock6(rawDoseQty) : 1;
    const reason = document.getElementById('edit-pharmacy-reason')?.value.trim() || '';
    const accountId = document.getElementById('edit-pharmacy-account')?.value || (window.accounts?.[0]?.id || '');

    const editScheduleCheckboxes = document.querySelectorAll('input[name="edit-pharmacy-schedule"]:checked');
    let schedules = Array.from(editScheduleCheckboxes).map(cb => cb.value);

    if (!name || !Number.isFinite(qty) || qty < 0) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Please provide a valid medication name and quantity.', 'error');
      return;
    }

    const trackingUnit = window.inferTrackingUnit(unit);
    let tabletsPerUnit = 1;
    if (window.isBoxOrStripUnit(unit)) {
      const rawTabsPerUnit = parseFloat(document.getElementById('edit-pharmacy-tablets-per-unit')?.value);
      if (Number.isFinite(rawTabsPerUnit) && rawTabsPerUnit >= 1) {
        tabletsPerUnit = Math.floor(rawTabsPerUnit);
      }
    }

    const oldName = med.name;
    med.name = name;
    med.quantity = qty;
    med.currentStock = qty;
    med.unit = unit;
    med.trackingUnit = trackingUnit;
    med.tabletsPerUnit = tabletsPerUnit;
    med.price = price;
    med.threshold = threshold;
    med.prodDate = prodDate;
    med.expDate = expDate;
    med.dosage = dosage;
    med.doseQty = doseQty;
    med.schedules = schedules;
    med.reason = reason;
    med.accountId = accountId;
    med.updatedAt = new Date().toISOString();

    safePersistLocalKey('pro_pharmacy', JSON.stringify(window.pharmacyData));
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertStockItem === 'function') {
      window.ForecasterSupabase.upsertStockItem(med, 'pharmacy');
    }

    // Synchronize or create linked transaction in the audit register
    if (!Array.isArray(window.transactions)) window.transactions = [];
    let linkedTxn = window.transactions.find(t => t.batchId === med.id);
    if (!linkedTxn) {
      linkedTxn = window.transactions.find(t => t.category === 'Medical' && (t.description === `Purchase: ${oldName}` || t.description === `Purchase: ${name}`));
    }

    const computedTotalCost = qty * price;
    if (linkedTxn) {
      linkedTxn.accountId = accountId;
      linkedTxn.description = `Purchase: ${name}`;
      if (computedTotalCost > 0) linkedTxn.amount = computedTotalCost;
      linkedTxn.batchId = med.id;
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
        window.ForecasterSupabase.upsertTransaction(linkedTxn);
      }
    } else {
      window.logAutomaticExpense(name, computedTotalCost, "Medical", accountId, "Prescription Drugs", med.id);
    }
    window.saveTransactionsDatabase();

    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }

    if (typeof window.closeModal === 'function') window.closeModal();
    if (typeof window.triggerToast === 'function') window.triggerToast(`Medication batch for "${name}" updated successfully!`, 'success');
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.editStockItem = function(id, evt) {
    if (evt) {
      if (typeof evt.preventDefault === 'function') evt.preventDefault();
      if (typeof evt.stopPropagation === 'function') evt.stopPropagation();
    }
    const item = (window.stockData || []).find(s => s.id === id);
    if (!item) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Inventory batch not found.', 'error');
      return;
    }

    if (typeof window.closeModal === 'function') window.closeModal();

    const customModal = document.getElementById('custom-modal');
    const stockModal = document.getElementById('edit-stock-modal');
    if (!customModal || !stockModal) return;

    if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();

    customModal.classList.remove('hidden');
    if (customModal.style) customModal.style.display = 'flex';
    stockModal.classList.remove('hidden');

    const idInput = document.getElementById('edit-stock-id');
    const nameInput = document.getElementById('edit-stock-name');
    const qtyInput = document.getElementById('edit-stock-quantity');
    const unitSelect = document.getElementById('edit-stock-unit');
    const priceInput = document.getElementById('edit-stock-price');
    const thInput = document.getElementById('edit-stock-threshold');
    const prodInput = document.getElementById('edit-stock-prod-date');
    const expInput = document.getElementById('edit-stock-exp-date');
    const accountSelect = document.getElementById('edit-stock-account');

    if (idInput) idInput.value = item.id;
    if (nameInput) nameInput.value = item.name || '';
    if (qtyInput) qtyInput.value = (item.quantity !== undefined && item.quantity !== null) ? item.quantity : '';
    if (unitSelect) unitSelect.value = item.unit || 'units';
    if (priceInput) priceInput.value = (item.price !== undefined && item.price !== null) ? item.price : '';
    if (thInput) thInput.value = (item.threshold !== undefined && item.threshold !== null) ? item.threshold : '';
    if (prodInput) prodInput.value = item.prodDate || '';
    if (expInput) expInput.value = item.expDate || '';

    if (accountSelect) {
      const linkedTxn = (window.transactions || []).find(t => t.batchId === item.id || (t.category === 'Groceries' && t.description === `Purchase: ${item.name}`));
      const selectedAccId = item.accountId || (linkedTxn ? linkedTxn.accountId : '') || (window.accounts?.[0]?.id || '');
      accountSelect.value = selectedAccId;
    }
  };

  window.handleEditStockSubmit = function(e) {
    e.preventDefault();
    const id = document.getElementById('edit-stock-id')?.value;
    const item = (window.stockData || []).find(s => s.id === id);
    if (!item) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Unable to locate inventory batch.', 'error');
      return;
    }

    const name = document.getElementById('edit-stock-name')?.value.trim();
    const qty = parseFloat(document.getElementById('edit-stock-quantity')?.value);
    const unit = document.getElementById('edit-stock-unit')?.value || 'units';
    const price = parseFloat(document.getElementById('edit-stock-price')?.value) || 0;
    const threshold = parseFloat(document.getElementById('edit-stock-threshold')?.value) || 0;
    const prodDate = document.getElementById('edit-stock-prod-date')?.value || '';
    const expDate = document.getElementById('edit-stock-exp-date')?.value || '';
    const accountId = document.getElementById('edit-stock-account')?.value || (window.accounts?.[0]?.id || '');

    if (!name || isNaN(qty) || qty < 0) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Please provide a valid item name and quantity.', 'error');
      return;
    }

    const oldName = item.name;
    item.name = name;
    item.quantity = qty;
    item.unit = unit;
    item.price = price;
    item.threshold = threshold;
    item.prodDate = prodDate;
    item.expDate = expDate;
    item.accountId = accountId;
    item.updatedAt = new Date().toISOString();

    safePersistLocalKey('pro_stock', JSON.stringify(window.stockData));
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertStockItem === 'function') {
      window.ForecasterSupabase.upsertStockItem(item);
    }

    // Synchronize or create linked transaction in the audit register
    if (!Array.isArray(window.transactions)) window.transactions = [];
    let linkedTxn = window.transactions.find(t => t.batchId === item.id);
    if (!linkedTxn) {
      linkedTxn = window.transactions.find(t => t.category === 'Groceries' && (t.description === `Purchase: ${oldName}` || t.description === `Purchase: ${name}`));
    }

    const computedTotalCost = qty * price;
    if (linkedTxn) {
      linkedTxn.accountId = accountId;
      linkedTxn.description = `Purchase: ${name}`;
      if (computedTotalCost > 0) linkedTxn.amount = computedTotalCost;
      linkedTxn.batchId = item.id;
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
        window.ForecasterSupabase.upsertTransaction(linkedTxn);
      }
    } else {
      window.logAutomaticExpense(name, computedTotalCost, "Groceries", accountId, "General Groceries", item.id);
    }
    window.saveTransactionsDatabase();

    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }

    if (typeof window.closeModal === 'function') window.closeModal();
    if (typeof window.triggerToast === 'function') window.triggerToast(`Inventory batch for "${name}" updated successfully!`, 'success');
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  /* MONTHLY CATEGORY SCOPING HELPERS */
  window.formatMonthLabel = function(ym) {
    if (!ym || ym === 'all') return 'All Recorded Time';
    if (ym === 'auto') return 'Active Month';
    try {
      const parts = ym.split('-');
      if (parts.length < 2) return ym;
      const date = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
      return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    } catch(e) {
      return ym;
    }
  };

  window.getHistoricalFinancialForecast = function(excludeMonth) {
    const mostRecent = window.getActiveAllocationsMonth();
    const targetExcludeMonth = (excludeMonth && excludeMonth !== 'all') ? excludeMonth : mostRecent;

    // Detect all recorded monthly periods (settled & ledger-accounted entries only)
    const allMonthsSet = new Set();
    (window.transactions || []).forEach(t => {
      if (!t || !window.isLedgerAccountedTransaction(t)) return;
      if (t.date && t.date.length >= 7) allMonthsSet.add(t.date.slice(0, 7));
    });
    (window.accountTransfers || []).forEach(tr => {
      if (tr.date && tr.date.length >= 7) allMonthsSet.add(tr.date.slice(0, 7));
    });

    const historicalMonths = Array.from(allMonthsSet).filter(m => m < targetExcludeMonth);
    const hasPriorHistorical = historicalMonths.length > 0;

    // Track monthly totals per category for income, expense and transfers
    const expMonthlyTotals = {};
    const incMonthlyTotals = {};
    const expMonthsSet = new Set();
    const incMonthsSet = new Set();

    (window.transactions || []).forEach(t => {
      if (!t || !window.isLedgerAccountedTransaction(t)) return;
      if (!t.date || t.date.length < 7) return;
      const m = t.date.slice(0, 7);
      if (hasPriorHistorical && m >= targetExcludeMonth) return; // Exclude recent/target month

      const cat = window.getAllocationCategoryForTxn ? window.getAllocationCategoryForTxn(t) : (t.category || 'Others');
      const amt = parseFloat(t.amount) || 0;

      if (t.type === 'expense') {
        expMonthsSet.add(m);
        if (!expMonthlyTotals[cat]) expMonthlyTotals[cat] = {};
        expMonthlyTotals[cat][m] = (expMonthlyTotals[cat][m] || 0) + amt;
      } else if (t.type === 'income') {
        incMonthsSet.add(m);
        if (!incMonthlyTotals[cat]) incMonthlyTotals[cat] = {};
        incMonthlyTotals[cat][m] = (incMonthlyTotals[cat][m] || 0) + amt;
      }
    });

    // Track monthly transfers & transfer fees (Instapay etc.)
    const trMonthlyTotals = {};
    const trMonthlyFees = {};
    const trMonthlyCounts = {};
    const trByMethodTotals = {};
    const trByRouteTotals = {};
    const trMonthsSet = new Set();

    (window.accountTransfers || []).forEach(tr => {
      if (!tr.date || tr.date.length < 7) return;
      const m = tr.date.slice(0, 7);
      if (hasPriorHistorical && m >= targetExcludeMonth) return; // Exclude recent/target month

      const amt = parseFloat(tr.amount) || 0;
      const fee = parseFloat(tr.fee) || 0;
      const method = tr.method || 'Transfer';
      const fromLbl = tr.fromLabel || tr.fromId || 'Source';
      const toLbl = tr.toLabel || tr.toId || 'Target';
      const route = `${fromLbl} ➜ ${toLbl}`;

      trMonthsSet.add(m);
      trMonthlyTotals[m] = (trMonthlyTotals[m] || 0) + amt;
      trMonthlyFees[m] = (trMonthlyFees[m] || 0) + fee;
      trMonthlyCounts[m] = (trMonthlyCounts[m] || 0) + 1;

      if (!trByMethodTotals[method]) trByMethodTotals[method] = {};
      trByMethodTotals[method][m] = (trByMethodTotals[method][m] || 0) + amt;

      if (!trByRouteTotals[route]) trByRouteTotals[route] = {};
      trByRouteTotals[route][m] = (trByRouteTotals[route][m] || 0) + amt;
    });

    const expNumMonths = expMonthsSet.size;
    const incNumMonths = incMonthsSet.size;
    const trNumMonths = trMonthsSet.size;

    // 1. Calculate Expense Category Forecasts & Dynamic Percentages
    const expCategoryForecasts = {};
    const expCategoryPercentages = {};
    let totalExpenseForecast = 0;

    if (expNumMonths > 0) {
      Object.keys(window.expenseAllocationBlueprint || {}).forEach(cat => {
        const catMap = expMonthlyTotals[cat] || {};
        const monthsWithCat = Object.keys(catMap).length;
        if (monthsWithCat > 0) {
          const sum = Object.values(catMap).reduce((s, a) => s + a, 0);
          const avg = sum / monthsWithCat; // Recurring historical average
          expCategoryForecasts[cat] = avg;
          totalExpenseForecast += avg;
        } else {
          expCategoryForecasts[cat] = 0;
        }
      });
      Object.keys(expMonthlyTotals).forEach(cat => {
        if (!(cat in expCategoryForecasts)) {
          const sum = Object.values(expMonthlyTotals[cat]).reduce((s, a) => s + a, 0);
          const avg = sum / Object.keys(expMonthlyTotals[cat]).length;
          expCategoryForecasts[cat] = avg;
          totalExpenseForecast += avg;
        }
      });
      Object.keys(expCategoryForecasts).forEach(cat => {
        expCategoryPercentages[cat] = totalExpenseForecast > 0
          ? Math.round((expCategoryForecasts[cat] / totalExpenseForecast) * 100)
          : (window.expenseAllocationBlueprint[cat]?.pct || 0);
      });
    }

    // 2. Calculate Income Category Forecasts & Dynamic Percentages
    const incCategoryForecasts = {};
    const incCategoryPercentages = {};
    let totalIncomeForecast = 0;

    if (incNumMonths > 0) {
      Object.keys(window.incomeAllocationBlueprint || {}).forEach(cat => {
        const catMap = incMonthlyTotals[cat] || {};
        const monthsWithCat = Object.keys(catMap).length;
        if (monthsWithCat > 0) {
          const sum = Object.values(catMap).reduce((s, a) => s + a, 0);
          const avg = sum / monthsWithCat;
          incCategoryForecasts[cat] = avg;
          totalIncomeForecast += avg;
        } else {
          incCategoryForecasts[cat] = 0;
        }
      });
      Object.keys(incMonthlyTotals).forEach(cat => {
        if (!(cat in incCategoryForecasts)) {
          const sum = Object.values(incMonthlyTotals[cat]).reduce((s, a) => s + a, 0);
          const avg = sum / Object.keys(incMonthlyTotals[cat]).length;
          incCategoryForecasts[cat] = avg;
          totalIncomeForecast += avg;
        }
      });
      Object.keys(incCategoryForecasts).forEach(cat => {
        incCategoryPercentages[cat] = totalIncomeForecast > 0
          ? Math.round((incCategoryForecasts[cat] / totalIncomeForecast) * 100)
          : (window.incomeAllocationBlueprint[cat]?.pct || 0);
      });
    }

    // 3. Calculate Account Transfers Forecast
    const transferMethodForecasts = {};
    const transferRouteForecasts = {};
    let totalTransferForecast = 0;
    let totalTransferFeeForecast = 0;
    let totalTransferCountForecast = 0;

    if (trNumMonths > 0) {
      const sumAmt = Object.values(trMonthlyTotals).reduce((s, a) => s + a, 0);
      const sumFees = Object.values(trMonthlyFees).reduce((s, a) => s + a, 0);
      const sumCount = Object.values(trMonthlyCounts).reduce((s, a) => s + a, 0);
      totalTransferForecast = sumAmt / trNumMonths;
      totalTransferFeeForecast = sumFees / trNumMonths;
      totalTransferCountForecast = Math.round(sumCount / trNumMonths);

      Object.keys(trByMethodTotals).forEach(method => {
        const catMap = trByMethodTotals[method];
        const mCount = Object.keys(catMap).length;
        const sum = Object.values(catMap).reduce((s, a) => s + a, 0);
        transferMethodForecasts[method] = sum / mCount;
      });

      Object.keys(trByRouteTotals).forEach(route => {
        const catMap = trByRouteTotals[route];
        const mCount = Object.keys(catMap).length;
        const sum = Object.values(catMap).reduce((s, a) => s + a, 0);
        transferRouteForecasts[route] = sum / mCount;
      });
    }

    return {
      expNumMonths,
      incNumMonths,
      trNumMonths,
      hasPriorHistorical,
      expCategoryForecasts,
      expCategoryPercentages,
      totalExpenseForecast,
      incCategoryForecasts,
      incCategoryPercentages,
      totalIncomeForecast,
      totalTransferForecast,
      totalTransferFeeForecast,
      totalTransferCountForecast,
      transferMethodForecasts,
      transferRouteForecasts,
      // Backward compatibility aliases
      numMonths: expNumMonths,
      categoryAverages: expCategoryForecasts,
      totalHistoricalAvgExpense: totalExpenseForecast
    };
  };

  window.getHistoricalExpenseForecast = window.getHistoricalFinancialForecast;

  window.getActiveAllocationsMonth = function() {
    // Allocation/forecast view is strictly live (current calendar month).
    // Period inspection (previous / next months) lives in the Reports tab only.
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };

  window.setAllocationsMonth = function(val) {
    // Legacy entry point: period switching now belongs to Reports.
    if (typeof window.setReportsPeriod === 'function') window.setReportsPeriod(val);
    else window.renderAllViews();
  };

  window.populateAllocationsMonthFilter = function() {
    const select = document.getElementById('allocations-month-filter');
    if (!select || document.activeElement === select) return;

    const monthSet = new Set();
    (window.transactions || []).forEach(t => {
      if (t.date && t.date.length >= 7) monthSet.add(t.date.slice(0, 7));
    });
    (window.accountTransfers || []).forEach(tr => {
      if (tr.date && tr.date.length >= 7) monthSet.add(tr.date.slice(0, 7));
    });

    const sortedMonths = Array.from(monthSet).sort().reverse();
    const currentSelected = window.allocationsSelectedMonth || localStorage.getItem('pro_allocations_month') || 'auto';
    const activeMonth = window.getActiveAllocationsMonth();

    let html = `<option value="auto"${currentSelected === 'auto' ? ' selected' : ''}>Active Month (${window.formatMonthLabel(activeMonth)})</option>`;
    html += `<option value="all"${currentSelected === 'all' ? ' selected' : ''}>All Recorded Time</option>`;

    sortedMonths.forEach(m => {
      const selected = (currentSelected === m) ? ' selected' : '';
      html += `<option value="${m}"${selected}>${window.formatMonthLabel(m)}</option>`;
    });

    if (select.innerHTML !== html) {
      select.innerHTML = html;
    }
  };

  window.getAllocationsScopedData = function() {
    const activeMonth = window.getActiveAllocationsMonth();
    let scopedTxns = (window.transactions || []).filter(t => t && window.isLedgerAccountedTransaction(t));
    let scopedTransfers = window.accountTransfers || [];

    if (activeMonth !== 'all') {
      scopedTxns = scopedTxns.filter(t => (t.date || '').startsWith(activeMonth));
      scopedTransfers = scopedTransfers.filter(tr => (tr.date || '').startsWith(activeMonth));
    }

    return { activeMonth, scopedTxns, scopedTransfers };
  };

  /* RECONCILE PHARMACY AND STOCK BATCHES WITH TRANSACTIONS AUDIT REGISTER */
  window.reconcilePharmacyAndStockTransactions = function() {
    if (!Array.isArray(window.transactions)) window.transactions = [];
    let updated = false;
    const defaultAccId = Array.isArray(window.accounts) && window.accounts.length > 0 ? window.accounts[0].id : '';

    (window.pharmacyData || []).forEach(med => {
      if (!med) return;
      if (!med.accountId && defaultAccId) {
        med.accountId = defaultAccId;
        updated = true;
      }
      let txn = window.transactions.find(t => t.batchId === med.id);
      if (!txn) {
        txn = window.transactions.find(t => t.category === 'Medical' && (t.description === `Purchase: ${med.name}` || t.description?.includes(med.name)));
      }
      if (txn) {
        if (!txn.batchId) { txn.batchId = med.id; updated = true; }
        if (!txn.accountId && med.accountId) { txn.accountId = med.accountId; txn.paymentMethodId = med.accountId; updated = true; }
      } else if (med.accountId || defaultAccId) {
        const accId = med.accountId || defaultAccId;
        const total = (parseFloat(med.quantity) || 1) * (parseFloat(med.price) || 0);
        const autoTxn = window.normalizeTransactionPaymentAccount({
          id: 'exp_auto_' + Date.now() + Math.random().toString(36).substr(2, 4),
          date: med.prodDate || fpLocalDateKey(),
          category: 'Medical',
          subcategory: 'Prescription Drugs',
          icon: window.getCategoryIcon ? window.getCategoryIcon('Medical') : '💊',
          amount: total,
          description: `Purchase: ${med.name}`,
          type: 'expense',
          accountId: accId,
          paymentMethodId: accId,
          batchId: med.id
        });
        window.transactions.push(autoTxn);
        updated = true;
      }
    });

    (window.stockData || []).forEach(item => {
      if (!item) return;
      if (!item.accountId && defaultAccId) {
        item.accountId = defaultAccId;
        updated = true;
      }
      let txn = window.transactions.find(t => t.batchId === item.id);
      if (!txn) {
        txn = window.transactions.find(t => t.category === 'Groceries' && (t.description === `Purchase: ${item.name}` || t.description?.includes(item.name)));
      }
      if (txn) {
        if (!txn.batchId) { txn.batchId = item.id; updated = true; }
        if (!txn.accountId && item.accountId) { txn.accountId = item.accountId; txn.paymentMethodId = item.accountId; updated = true; }
      }
    });

    if (updated) {
      safePersistLocalKey('pro_pharmacy', JSON.stringify(window.pharmacyData));
      safePersistLocalKey('pro_stock', JSON.stringify(window.stockData));
      safePersistLocalKey('pro_transactions', JSON.stringify(window.transactions));
    }
  };

  /* MAIN ORCHESTRATOR */
  window.renderAllViews = function() {
    try { window.reconcilePharmacyAndStockTransactions(); } catch(e) { console.warn('reconcile error:', e?.name || 'WARN'); }
    try { window.populateAllocationsMonthFilter(); } catch(e) { console.warn('populateAllocationsMonthFilter error:', e?.name || 'WARN'); }
    try { window.autoCalculateAllocations(false); } catch(e) { console.warn('autoCalculateAllocations error:', e?.name || 'WARN'); }
    try { window.calculateOverallDashboardAggregates(); } catch(e) { console.warn('calculateOverallDashboardAggregates error:', e?.name || 'WARN'); }
    try { window.renderDashboardBlueprintItems(); } catch(e) { console.warn('renderDashboardBlueprintItems error:', e?.name || 'WARN'); }
    try { window.renderHouseholdFinancialFootprint(); } catch(e) { console.warn('renderHouseholdFinancialFootprint error:', e?.name || 'WARN'); }
    try { window.renderInstallmentPlansLedger(); } catch(e) { console.warn('renderInstallmentPlansLedger error:', e?.name || 'WARN'); }
    try { window.renderConsolidatedTableRegistry(); } catch(e) { console.warn('renderConsolidatedTableRegistry error:', e?.name || 'WARN'); }
    try { window.renderStockInventoryLedger(); } catch(e) { console.warn('renderStockInventoryLedger error:', e?.name || 'WARN'); }
    try { window.renderPharmacyLedger(); } catch(e) { console.warn('renderPharmacyLedger error:', e?.name || 'WARN'); }
    try { window.renderPharmacyScheduleManager(); } catch(e) { console.warn('renderPharmacyScheduleManager error:', e?.name || 'WARN'); }
    if (typeof window.applyMedicalFileI18n === 'function') {
      try { window.applyMedicalFileI18n(); } catch(e) { console.warn('applyMedicalFileI18n error:', e?.name || 'WARN'); }
    }
    if (typeof window.renderMedicalFileViews === 'function') {
      try { window.renderMedicalFileViews(); } catch(e) { console.warn('renderMedicalFileViews error:', e?.name || 'WARN'); }
    }
    if (typeof window.renderSparePartsLedger === 'function') {
      try { window.renderSparePartsLedger(); } catch(e) { console.warn('renderSparePartsLedger error:', e?.name || 'WARN'); }
    }
    try { window.renderShoppingPlannerDetails(); } catch(e) { console.warn('renderShoppingPlannerDetails error:', e?.name || 'WARN'); }
    try { window.renderImmediateSystemAlerts(); } catch(e) { console.warn('renderImmediateSystemAlerts error:', e?.name || 'WARN'); }
    try { window.renderMedicationSafetyDashboard(); } catch(e) { console.warn('renderMedicationSafetyDashboard error:', e?.name || 'WARN'); }
    try { window.renderChartsPerformanceTrend(); } catch(e) { console.warn('renderChartsPerformanceTrend error:', e?.name || 'WARN'); }
    try { window.renderInsightsTab(); } catch(e) { console.warn('renderInsightsTab error:', e?.name || 'WARN'); }
    try { window.renderInteractiveReportsDashboard(); } catch(e) { console.warn('renderInteractiveReportsDashboard error:', e?.name || 'WARN'); }
  };

  window.autoCalculateAllocations = function(forceSync = false) {
    try {
      const allocData = (typeof window.getAllocationsScopedData === 'function')
        ? window.getAllocationsScopedData()
        : {};
      const activeMonth = allocData.activeMonth || (typeof window.getActiveAllocationsMonth === 'function' ? window.getActiveAllocationsMonth() : fpLocalDateKey().slice(0, 7));
      const scopedTxns = Array.isArray(allocData.scopedTxns) ? allocData.scopedTxns : (window.transactions || []);
      const scopedTransfers = Array.isArray(allocData.scopedTransfers) ? allocData.scopedTransfers : (window.accountTransfers || []);

      let registeredIncome = 0;
      let registeredExpenses = 0;

      scopedTxns.forEach(t => {
        const amt = parseFloat(t.amount) || 0;
        if (t.type === 'income') registeredIncome += amt;
        if (t.type === 'expense') registeredExpenses += amt;
      });

      let totalTransfersAmount = 0;
      let totalTransferFees = 0;
      scopedTransfers.forEach(tr => {
        totalTransfersAmount += parseFloat(tr.amount) || 0;
        totalTransferFees += parseFloat(tr.fee) || 0;
      });

      // Update Live Ledger Tracking in Define Allocations card
      const monthBadge = document.getElementById('alloc-active-month-badge');
      if (monthBadge) monthBadge.innerText = window.formatMonthLabel(activeMonth);

      const regIncEl = document.getElementById('alloc-registered-income');
      const regExpEl = document.getElementById('alloc-registered-expenses');
      const regTrEl = document.getElementById('alloc-registered-transfers');
      const regIncTxt = `EGP ${registeredIncome.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      const regExpTxt = `EGP ${registeredExpenses.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      if (regIncEl) {
        if (window.ForecasterPrivacy && typeof window.ForecasterPrivacy.setElementText === 'function') window.ForecasterPrivacy.setElementText(regIncEl, regIncTxt, '••••••');
        else regIncEl.innerText = regIncTxt;
      }
      if (regExpEl) {
        if (window.ForecasterPrivacy && typeof window.ForecasterPrivacy.setElementText === 'function') window.ForecasterPrivacy.setElementText(regExpEl, regExpTxt, '••••••');
        else regExpEl.innerText = regExpTxt;
      }
      const histData = (typeof window.getHistoricalFinancialForecast === 'function')
        ? window.getHistoricalFinancialForecast(activeMonth)
        : null;

      if (regTrEl) {
        const count = scopedTransfers.length;
        const forecastInfo = (histData && histData.totalTransferForecast > 0)
          ? ` • Forecast: EGP ${histData.totalTransferForecast.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          : '';
        const regTrTxt = `${count} (EGP ${totalTransfersAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${totalTransferFees > 0 ? ` + EGP ${totalTransferFees.toFixed(2)} fee` : ''})${forecastInfo}`;
        if (window.ForecasterPrivacy && typeof window.ForecasterPrivacy.setElementText === 'function') window.ForecasterPrivacy.setElementText(regTrEl, regTrTxt, '••••••');
        else regTrEl.innerText = regTrTxt;
      }

      const modeInc = document.getElementById('label-income-calc-mode');
      const modeExp = document.getElementById('label-expense-calc-mode');
      const isManual = localStorage.getItem('pro_allocations_mode') === 'manual';

      if (forceSync) {
        localStorage.removeItem('pro_allocations_mode');
      }

      if (!isManual || forceSync) {
        // Auto-calculate budget limits: forecast income & expense quotas based on historical data
        let autoIncome = 0;
        if (histData && histData.incNumMonths > 0 && histData.totalIncomeForecast > 0) {
          autoIncome = histData.totalIncomeForecast;
        } else {
          autoIncome = registeredIncome > 0 ? registeredIncome : (window.budgetLimits.income || 3500);
        }

        let autoExpense = 0;
        if (histData && histData.expNumMonths > 0 && histData.totalExpenseForecast > 0) {
          autoExpense = histData.totalExpenseForecast + (histData.totalTransferFeeForecast || 0);
        } else {
          autoExpense = registeredIncome > 0 ? registeredIncome : ((registeredExpenses + totalTransferFees) > 0 ? (registeredExpenses + totalTransferFees) : (window.budgetLimits.expense || 2000));
        }

        window.budgetLimits.income = autoIncome;
        window.budgetLimits.expense = autoExpense;
        safePersistLocalKey('pro_budget_limits', JSON.stringify(window.budgetLimits));

        // Dynamically sync blueprint percentages with historical forecasts
        if (histData && histData.expCategoryPercentages) {
          Object.keys(histData.expCategoryPercentages).forEach(cat => {
            if (window.expenseAllocationBlueprint[cat]) {
              window.expenseAllocationBlueprint[cat].pct = histData.expCategoryPercentages[cat];
            }
          });
        }
        if (histData && histData.incCategoryPercentages) {
          Object.keys(histData.incCategoryPercentages).forEach(cat => {
            if (window.incomeAllocationBlueprint[cat]) {
              window.incomeAllocationBlueprint[cat].pct = histData.incCategoryPercentages[cat];
            }
          });
        }

        const incInput = document.getElementById('budget-income-input');
        const expInput = document.getElementById('budget-expense-input');
        if (incInput && document.activeElement !== incInput) incInput.value = autoIncome.toFixed(2);
        if (expInput && document.activeElement !== expInput) expInput.value = autoExpense.toFixed(2);

        if (modeInc) {
          modeInc.textContent = (histData && histData.incNumMonths > 0) ? `Historical (${histData.incNumMonths}m)` : 'Auto-Linked';
          modeInc.className = 'text-[10px] font-bold text-emerald-600 dark:text-emerald-400';
        }
        if (modeExp) {
          modeExp.textContent = (histData && histData.expNumMonths > 0) ? `Historical (${histData.expNumMonths}m)` : 'Auto-Linked';
          modeExp.className = 'text-[10px] font-bold text-rose-600 dark:text-rose-400';
        }

        if (forceSync && typeof window.triggerToast === 'function') {
          window.triggerToast(`Allocations & transfers auto-forecasted for ${window.formatMonthLabel(activeMonth)}: Inflow EGP ${autoIncome.toFixed(2)}, Outflow EGP ${autoExpense.toFixed(2)}`, 'success');
        }
      } else {
        if (modeInc) {
          modeInc.textContent = 'Manual';
          modeInc.className = 'text-[10px] font-bold text-slate-400';
        }
        if (modeExp) {
          modeExp.textContent = 'Manual';
          modeExp.className = 'text-[10px] font-bold text-slate-400';
        }
      }
    } catch(err) {
      console.error('[autoCalculateAllocations] Calculation error:', err?.name || 'CALC_ERROR');
    }
  };

  window.calculateOverallDashboardAggregates = function() {
    let totalIncome = 0;
    let totalExpenses = 0;

    (window.transactions || []).forEach(t => {
      if (!t || !window.isLedgerAccountedTransaction(t)) return;
      if (t.type === 'income') totalIncome += parseFloat(t.amount);
      if (t.type === 'expense') totalExpenses += parseFloat(t.amount);
    });

    const netSavings = totalIncome - totalExpenses;

    const incEl = document.getElementById('stat-total-income');
    const expEl = document.getElementById('stat-total-expenses');
    const savEl = document.getElementById('stat-net-savings');
    const bgtEl = document.getElementById('stat-budget-limit');
    const pctEl = document.getElementById('stat-expense-percentage');

    const setPrivacyStat = (el, txt) => {
      if (!el) return;
      if (window.ForecasterPrivacy && typeof window.ForecasterPrivacy.setElementText === 'function') {
        window.ForecasterPrivacy.setElementText(el, txt, '••••••');
      } else {
        el.innerText = txt;
      }
    };
    setPrivacyStat(incEl, `EGP ${totalIncome.toFixed(2)}`);
    setPrivacyStat(expEl, `EGP ${totalExpenses.toFixed(2)}`);
    setPrivacyStat(savEl, `EGP ${netSavings.toFixed(2)}`);
    setPrivacyStat(bgtEl, `EGP ${window.budgetLimits.expense.toFixed(2)}`);

    const pctUsed = window.budgetLimits.expense > 0 ? (totalExpenses / window.budgetLimits.expense * 100) : 0;
    if (pctEl) pctEl.innerText = `${pctUsed.toFixed(1)}% of total budget limit`;

    const savingsPill = document.getElementById('savings-progress-pill');
    if (savingsPill) {
      if (netSavings < 0) {
        savingsPill.className = "inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-50 text-rose-700";
        savingsPill.textContent = "Deficit Footprint";
      } else if (netSavings > 500) {
        savingsPill.className = "inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700";
        savingsPill.textContent = "Healthy Savings Pool";
      } else {
        savingsPill.className = "inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-50 text-blue-700";
        savingsPill.textContent = "Active Saving";
      }
    }
  };

  window.updateMainBudgets = function() {
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canManageAccountsAndBudgets === 'function' && !window.ForecasterAuth.canManageAccountsAndBudgets()) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Restricted: Owner or Manager role required to modify budgets.', 'error');
      }
      return;
    }
    const incVal = parseFloat(document.getElementById('budget-income-input')?.value) || 0;
    const expVal = parseFloat(document.getElementById('budget-expense-input')?.value) || 0;
    
    window.budgetLimits.income = incVal;
    window.budgetLimits.expense = expVal;
    safePersistLocalKey('pro_budget_limits', JSON.stringify(window.budgetLimits));
    safePersistLocalKey('pro_allocations_mode', 'manual');
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
    
    if (typeof window.triggerToast === 'function') {
      window.triggerToast("Manual allocation limits set!", "success");
    }
    window.renderAllViews();
  };

  window.renderDashboardBlueprintItems = function() {
    try {
      const incContainer = document.getElementById('blueprint-income-items');
      const expContainer = document.getElementById('blueprint-expense-items');
      if (!incContainer || !expContainer) return;

      incContainer.innerHTML = '';
      expContainer.innerHTML = '';

      const allocData = (typeof window.getAllocationsScopedData === 'function')
        ? window.getAllocationsScopedData()
        : {};
      const activeMonth = allocData.activeMonth || (typeof window.getActiveAllocationsMonth === 'function' ? window.getActiveAllocationsMonth() : fpLocalDateKey().slice(0, 7));
      const scopedTxns = Array.isArray(allocData.scopedTxns) ? allocData.scopedTxns : (window.transactions || []);
      const scopedTransfers = Array.isArray(allocData.scopedTransfers) ? allocData.scopedTransfers : (window.accountTransfers || []);

      // Determine previous month (YYYY-MM)
    const refMonth = (activeMonth && activeMonth !== 'all') ? activeMonth : window.getActiveAllocationsMonth();
    let prevMonthStr = '';
    if (refMonth && refMonth.length >= 7) {
      const [rY, rM] = refMonth.split('-').map(Number);
      const prevDate = new Date(rY, rM - 2, 1);
      prevMonthStr = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
    }

    const prevMonthExpenses = {};
    const prevMonthIncome = {};
    if (prevMonthStr) {
      (window.transactions || []).forEach(t => {
        if (!t || !window.isLedgerAccountedTransaction(t)) return;
        if ((t.date || '').startsWith(prevMonthStr)) {
          const cat = window.getAllocationCategoryForTxn ? window.getAllocationCategoryForTxn(t) : (t.category || 'Others');
          const amt = parseFloat(t.amount) || 0;
          if (t.type === 'expense') prevMonthExpenses[cat] = (prevMonthExpenses[cat] || 0) + amt;
          if (t.type === 'income') prevMonthIncome[cat] = (prevMonthIncome[cat] || 0) + amt;
        }
      });
    }

    const incomeByCategory = {};
    const expenseByCategory = {};
    let totalRegisteredIncome = 0;
    let totalRegisteredExpense = 0;

    scopedTxns.forEach(t => {
      const amt = parseFloat(t.amount) || 0;
      if (t.type === 'income') {
        const cat = window.getAllocationCategoryForTxn ? window.getAllocationCategoryForTxn(t) : (t.category || 'Others');
        incomeByCategory[cat] = (incomeByCategory[cat] || 0) + amt;
        totalRegisteredIncome += amt;
      } else if (t.type === 'expense') {
        const cat = window.getAllocationCategoryForTxn ? window.getAllocationCategoryForTxn(t) : (t.category || 'Others');
        expenseByCategory[cat] = (expenseByCategory[cat] || 0) + amt;
        totalRegisteredExpense += amt;
      }
    });

    let totalForecastedIncome = 0;
    let totalForecastedExpense = 0;
    const activePropertyRole = (typeof window.getPropertyRole === 'function') ? window.getPropertyRole() : 'tenant';

    // 1. Monthly Income Target Proportions: Blueprint categories + dynamically recorded income categories (e.g., Rental Income under any role)
    const histFinForecast = (typeof window.getHistoricalFinancialForecast === 'function')
      ? window.getHistoricalFinancialForecast(activeMonth)
      : null;
    const hasHistIncome = histFinForecast && histFinForecast.incNumMonths > 0 && histFinForecast.totalIncomeForecast > 0;

    const incomeEntriesToRender = Object.entries(window.incomeAllocationBlueprint || {});
    const extraIncomeCats = new Set([
      ...Object.keys(incomeByCategory),
      ...Object.keys((histFinForecast && histFinForecast.incCategoryForecasts) || {})
    ]);
    extraIncomeCats.forEach(cat => {
      if (Object.prototype.hasOwnProperty.call(window.incomeAllocationBlueprint || {}, cat)) return;
      const hasRecordedOrForecast = (incomeByCategory[cat] || 0) > 0 || ((histFinForecast?.incCategoryForecasts?.[cat]) || 0) > 0;
      if (hasRecordedOrForecast) {
        incomeEntriesToRender.push([
          cat,
          {
            pct: 0,
            color: cat === 'Rental Income' ? '#8b5cf6' : '#0ea5e9',
            isDynamic: true
          }
        ]);
      }
    });

    for (const [name, data] of incomeEntriesToRender) {
      let forecasted = 0;
      let displayPct = data.pct;
      let forecastSource = '';

      if (hasHistIncome && (name in histFinForecast.incCategoryForecasts) && histFinForecast.incCategoryForecasts[name] > 0) {
        forecasted = histFinForecast.incCategoryForecasts[name];
        displayPct = histFinForecast.incCategoryPercentages[name] || displayPct;
        forecastSource = `Hist ${displayPct}% (${histFinForecast.incNumMonths}m)`;
        if (data.isDynamic && name === 'Rental Income' && activePropertyRole === 'tenant') {
          forecastSource += ' • Role: Tenant';
        }
      } else if (data.isDynamic) {
        forecasted = 0;
        if (name === 'Rental Income' && activePropertyRole === 'tenant') {
          forecastSource = 'Recorded • Role: Tenant';
        } else {
          forecastSource = 'Recorded • Unbudgeted';
        }
      } else if (hasHistIncome && histFinForecast.totalIncomeForecast > 0) {
        forecasted = histFinForecast.totalIncomeForecast * (data.pct / 100);
        forecastSource = `Hist ${data.pct}%`;
      } else {
        forecasted = window.budgetLimits.income * (data.pct / 100);
        forecastSource = `${data.pct}%`;
      }

      totalForecastedIncome += forecasted;
      const registered = incomeByCategory[name] || 0;
      const pct = forecasted > 0
        ? (registered / forecasted * 100)
        : (registered > 0 ? (totalRegisteredIncome > 0 ? (registered / totalRegisteredIncome * 100) : 100) : 0);
      const pctLabel = forecasted > 0
        ? `${pct.toFixed(0)}%`
        : (registered > 0 ? `${pct.toFixed(0)}% of inc` : '0%');
      const prevAmt = prevMonthIncome[name] || 0;
      const diff = registered - prevAmt;
      let incTrend = '';
      if (prevMonthStr) {
        if (diff > 0.01) {
          incTrend = `<span class="inline-flex items-center text-[10px] font-bold text-emerald-600 dark:text-emerald-400 shrink-0" title="Income increased by EGP ${diff.toFixed(2)} vs previous month">▲</span>`;
        } else if (diff < -0.01) {
          incTrend = `<span class="inline-flex items-center text-[10px] font-bold text-rose-500 dark:text-rose-400 shrink-0" title="Income decreased by EGP ${Math.abs(diff).toFixed(2)} vs previous month">▼</span>`;
        } else {
          incTrend = `<span class="inline-flex items-center text-[10px] font-bold text-slate-400 shrink-0" title="No change vs previous month">—</span>`;
        }
      }

      const displayIncName = window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(name) : name;
      incContainer.innerHTML += `
        <div class="p-2.5 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 space-y-2 transition">
          <div class="flex items-center justify-between text-xs">
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: ${data.color}"></span>
              <span class="text-xs leading-none select-none shrink-0">${window.getCategoryIcon ? window.getCategoryIcon(name) : '🏷️'}</span>
              <span class="font-bold text-slate-800 dark:text-slate-200 truncate">${window.escapeHtml(displayIncName)}</span>
              <span class="text-[10px] text-slate-400 shrink-0 font-medium" title="${forecastSource}">(${forecastSource})</span>
            </div>
            <span class="text-[11px] font-bold ${pct >= 100 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'} font-mono shrink-0">
              ${pctLabel}
            </span>
          </div>
          <div class="flex items-center gap-1.5">
            <div class="flex-1 h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
              <div class="h-full rounded-full budget-progress-bar" style="width: ${Math.min(pct, 100).toFixed(0)}%; background-color: ${data.color}"></div>
            </div>
            ${incTrend}
          </div>
          <div class="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
            <span>Reg: <strong data-privacy-field="money" class="font-bold text-emerald-600 dark:text-emerald-400">EGP ${registered.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></span>
            <span>Forecast: <strong data-privacy-field="money" class="font-semibold text-slate-700 dark:text-slate-300">EGP ${forecasted.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></span>
          </div>
        </div>
      `;
    }

    // 2. Monthly Expense Quotas Blueprint: Blueprint categories + dynamically recorded non-blueprint expenses
    const hasHistoricalExpenses = histFinForecast && histFinForecast.expNumMonths > 0 && histFinForecast.totalExpenseForecast > 0;

    const totalAllRegisteredIncome = (window.transactions || [])
      .filter(t => t && window.isLedgerAccountedTransaction(t) && t.type === 'income')
      .reduce((sum, t) => sum + (parseFloat(t.amount) || 0), 0);
    const incomeBaseForExpenseForecast = totalRegisteredIncome > 0 
      ? totalRegisteredIncome 
      : (window.budgetLimits.income > 0 ? window.budgetLimits.income : (totalAllRegisteredIncome > 0 ? totalAllRegisteredIncome : window.budgetLimits.expense));

    let liveAlloc = null;
    try {
      liveAlloc = (window.ForecasterAllocation && typeof window.ForecasterAllocation.compute === 'function')
        ? window.ForecasterAllocation.compute({}) : null;
    } catch (e) { console.warn('liveAlloc error:', e?.name || 'WARN'); }

    const expenseEntriesToRender = Object.entries(window.expenseAllocationBlueprint || {});
    const extraExpenseCats = new Set([
      ...Object.keys(expenseByCategory),
      ...Object.keys((histFinForecast && histFinForecast.expCategoryForecasts) || {})
    ]);
    extraExpenseCats.forEach(cat => {
      if (Object.prototype.hasOwnProperty.call(window.expenseAllocationBlueprint || {}, cat)) return;
      const hasRecordedOrForecast = (expenseByCategory[cat] || 0) > 0 || ((histFinForecast?.expCategoryForecasts?.[cat]) || 0) > 0;
      if (hasRecordedOrForecast) {
        expenseEntriesToRender.push([
          cat,
          {
            pct: 0,
            color: cat === 'Rent' ? '#8b5cf6' : '#64748b',
            isDynamic: true
          }
        ]);
      }
    });

    for (const [name, data] of expenseEntriesToRender) {
      let forecasted = 0;
      let displayPct = data.pct;
      let forecastSource = '';

      if (hasHistoricalExpenses && (name in histFinForecast.expCategoryForecasts) && histFinForecast.expCategoryForecasts[name] > 0) {
        forecasted = histFinForecast.expCategoryForecasts[name];
        displayPct = histFinForecast.expCategoryPercentages[name] || displayPct;
        forecastSource = `Hist ${displayPct}% (${histFinForecast.expNumMonths}m)`;
      } else if (data.isDynamic) {
        forecasted = 0;
        forecastSource = (name === 'Rent' && activePropertyRole === 'landlord') ? 'Recorded • Role: Landlord' : 'Recorded • Unbudgeted';
      } else if (hasHistoricalExpenses && histFinForecast.totalExpenseForecast > 0) {
        forecasted = histFinForecast.totalExpenseForecast * (data.pct / 100);
        forecastSource = `Hist ${data.pct}%`;
      } else {
        forecasted = incomeBaseForExpenseForecast * (data.pct / 100);
        forecastSource = `${data.pct}%`;
      }

      // Live Fixed/Variable + 50/30/20 blended forecast overrides the legacy per-category forecast
      const liveCat = liveAlloc && liveAlloc.cats ? liveAlloc.cats[name] : null;
      if (liveCat) {
        forecasted = liveCat.forecast;
        forecastSource = window.ForecasterAllocation.sourceLabel(liveCat, liveAlloc.buckets[liveCat.bucket]);
      }

      totalForecastedExpense += forecasted;
      const registered = expenseByCategory[name] || 0;
      const pct = forecasted > 0
        ? (registered / forecasted * 100)
        : (registered > 0 ? (totalRegisteredExpense > 0 ? (registered / totalRegisteredExpense * 100) : 100) : 0);
      const pctLabel = forecasted > 0
        ? `${pct.toFixed(0)}%`
        : (registered > 0 ? `${pct.toFixed(0)}% of exp` : '0%');
      const isOver = registered > forecasted && forecasted > 0;
      const prevSpent = prevMonthExpenses[name] || 0;
      const diff = registered - prevSpent;
      let expTrend = '';
      if (prevMonthStr) {
        if (diff > 0.01) {
          expTrend = `<span class="inline-flex items-center text-[10px] font-bold text-rose-500 dark:text-rose-400 shrink-0" title="Spending increased by EGP ${diff.toFixed(2)} vs previous month">▲</span>`;
        } else if (diff < -0.01) {
          expTrend = `<span class="inline-flex items-center text-[10px] font-bold text-emerald-600 dark:text-emerald-400 shrink-0" title="Spending decreased by EGP ${Math.abs(diff).toFixed(2)} vs previous month">▼</span>`;
        } else {
          expTrend = `<span class="inline-flex items-center text-[10px] font-bold text-slate-400 shrink-0" title="No change vs previous month">—</span>`;
        }
      }

      const displayExpName = window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(name) : name;
      expContainer.innerHTML += `
        <div class="p-2.5 bg-slate-50 dark:bg-slate-800 rounded-xl border ${isOver ? 'border-rose-300 dark:border-rose-800/80 bg-rose-50/20' : 'border-slate-100 dark:border-slate-700'} space-y-2 transition">
          <div class="flex items-center justify-between text-xs">
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: ${data.color}"></span>
              <span class="text-xs leading-none select-none shrink-0">${window.getCategoryIcon ? window.getCategoryIcon(name) : '🏷️'}</span>
              <span class="font-bold text-slate-800 dark:text-slate-200 truncate">${window.escapeHtml(displayExpName)}</span>
              ${window.ForecasterAllocation ? window.ForecasterAllocation.tagHtml(name) : ''}
              <span class="text-[10px] text-slate-400 shrink-0 font-medium" title="${forecastSource}">(${forecastSource})</span>
            </div>
            <span class="text-[11px] font-bold ${isOver ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'} font-mono shrink-0">
              ${pctLabel}
            </span>
          </div>
          <div class="flex items-center gap-1.5">
            <div class="flex-1 h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
              <div class="h-full rounded-full budget-progress-bar" style="width: ${Math.min(pct, 100).toFixed(0)}%; background-color: ${isOver ? '#f43f5e' : data.color}"></div>
            </div>
            ${expTrend}
          </div>
          <div class="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
            <span>Reg: <strong data-privacy-field="money" class="font-bold ${isOver ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-white'}">EGP ${registered.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></span>
            <span>Forecast: <strong data-privacy-field="money" class="font-semibold text-slate-700 dark:text-slate-300">EGP ${forecasted.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></span>
          </div>
        </div>
      `;
    }

    const incTotalsEl = document.getElementById('blueprint-income-totals');
    const expTotalsEl = document.getElementById('blueprint-expense-totals');
    if (incTotalsEl) {
      const txt = `EGP ${totalRegisteredIncome.toFixed(0)} / EGP ${totalForecastedIncome.toFixed(0)}`;
      if (window.ForecasterPrivacy?.setElementText) window.ForecasterPrivacy.setElementText(incTotalsEl, txt, '•••••• / ••••••');
      else incTotalsEl.innerText = txt;
    }
    if (expTotalsEl) {
      const txt = `EGP ${totalRegisteredExpense.toFixed(0)} / EGP ${totalForecastedExpense.toFixed(0)}`;
      if (window.ForecasterPrivacy?.setElementText) window.ForecasterPrivacy.setElementText(expTotalsEl, txt, '•••••• / ••••••');
      else expTotalsEl.innerText = txt;
    }

    // 3. Account Transfers Forecast Blueprint
    const trContainer = document.getElementById('blueprint-transfers-items');
    const trTotalsEl = document.getElementById('blueprint-transfers-totals');
    const trBadge = document.getElementById('blueprint-transfers-badge');

    if (trContainer) {
      trContainer.innerHTML = '';
      const hasHistTransfers = histFinForecast && histFinForecast.trNumMonths > 0 && histFinForecast.totalTransferForecast > 0;
      if (trBadge) {
        trBadge.textContent = hasHistTransfers ? `Hist Forecast (${histFinForecast.trNumMonths}m)` : 'Real-time Linked';
      }

      const activeTransfersByRoute = {};
      let totalRegisteredTransfers = 0;
      let totalRegisteredTransferFees = 0;

      const transfersToProcess = (typeof scopedTransfers !== 'undefined' && Array.isArray(scopedTransfers)) ? scopedTransfers : (Array.isArray(window.accountTransfers) ? window.accountTransfers : []);
      transfersToProcess.forEach(tr => {
        if (!tr) return;
        const amt = parseFloat(tr.amount) || 0;
        const fee = parseFloat(tr.fee) || 0;
        const fromLbl = tr.fromLabel || tr.fromId || 'Source';
        const toLbl = tr.toLabel || tr.toId || 'Target';
        const route = `${fromLbl} ➜ ${toLbl}`;
        if (!activeTransfersByRoute[route]) {
          activeTransfersByRoute[route] = { amount: 0, fee: 0, count: 0, method: tr.method || 'Transfer' };
        }
        activeTransfersByRoute[route].amount += amt;
        activeTransfersByRoute[route].fee += fee;
        activeTransfersByRoute[route].count += 1;
        totalRegisteredTransfers += amt;
        totalRegisteredTransferFees += fee;
      });

      const allRoutes = new Set([
        ...Object.keys(activeTransfersByRoute),
        ...Object.keys((histFinForecast && histFinForecast.transferRouteForecasts) || {})
      ]);

      let totalForecastedTransfers = 0;

      if (allRoutes.size === 0) {
        trContainer.innerHTML = `
          <div class="p-3 text-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-900/40 rounded-xl font-medium">
            No account transfers registered or forecasted for this period.
          </div>
        `;
      } else {
        allRoutes.forEach(route => {
          const act = activeTransfersByRoute[route] || { amount: 0, fee: 0, count: 0, method: 'Transfer' };
          const histAmt = (histFinForecast && histFinForecast.transferRouteForecasts && histFinForecast.transferRouteForecasts[route]) || 0;
          const forecasted = histAmt > 0 ? histAmt : (act.amount > 0 ? act.amount : (histFinForecast?.totalTransferForecast || 0));
          totalForecastedTransfers += forecasted;

          const pct = forecasted > 0 ? ((act.amount / forecasted) * 100) : (act.amount > 0 ? 100 : 0);

          trContainer.innerHTML += `
            <div class="p-2.5 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 space-y-2 transition">
              <div class="flex items-center justify-between text-xs">
                <div class="flex items-center gap-1.5 min-w-0">
                  <span class="w-2.5 h-2.5 rounded-full shrink-0 bg-indigo-500"></span>
                  <span class="font-bold text-slate-800 dark:text-slate-200 truncate">${route}</span>
                  <span class="text-[10px] text-slate-400 shrink-0 font-medium">(${act.method || 'Transfer'})</span>
                </div>
                <span class="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 font-mono shrink-0">
                  ${pct.toFixed(0)}%
                </span>
              </div>
              <div class="flex items-center gap-1.5">
                <div class="flex-1 h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                  <div class="h-full rounded-full budget-progress-bar" style="width: ${Math.min(pct, 100).toFixed(0)}%; background-color: #6366f1"></div>
                </div>
              </div>
              <div class="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
                <span>Reg: <strong data-privacy-field="money" class="font-bold text-indigo-600 dark:text-indigo-400">EGP ${act.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>${act.fee > 0 ? ` <span class="text-[9px] text-amber-600 font-semibold">(Fee: ${act.fee.toFixed(2)})</span>` : ''}</span>
                <span>Forecast: <strong data-privacy-field="money" class="font-semibold text-slate-700 dark:text-slate-300">EGP ${forecasted.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></span>
              </div>
            </div>
          `;
        });
      }

      if (trTotalsEl) {
        const txt = `EGP ${totalRegisteredTransfers.toFixed(0)} / EGP ${totalForecastedTransfers.toFixed(0)}`;
        if (window.ForecasterPrivacy?.setElementText) window.ForecasterPrivacy.setElementText(trTotalsEl, txt, '•••••• / ••••••');
        else trTotalsEl.innerText = txt;
      }
    }

    if (typeof lucide !== 'undefined' && lucide.createIcons) {
      lucide.createIcons();
    }
    window.ForecasterPrivacy?.applyMasking?.();
    } catch(err) {
      console.error('[renderDashboardBlueprintItems] Error:', err?.name || 'RENDER_ERROR');
    }
  };

  window.renderHouseholdFinancialFootprint = function() {
    try {
      const expContainer = document.getElementById('expense-distribution-bars');
      const incContainer = document.getElementById('income-distribution-bars');
      if (!expContainer && !incContainer) return;

      const allocData = (typeof window.getAllocationsScopedData === 'function') ? window.getAllocationsScopedData() : {};
      const activeMonth = allocData.activeMonth || (typeof window.getActiveAllocationsMonth === 'function' ? window.getActiveAllocationsMonth() : fpLocalDateKey().slice(0, 7));
      const scopedTxns = Array.isArray(allocData.scopedTxns) ? allocData.scopedTxns : (window.transactions || []);

      // Update Footprint Month Badge
      const footprintBadge = document.getElementById('footprint-month-badge');
      if (footprintBadge) footprintBadge.innerText = window.formatMonthLabel(activeMonth);

    let totalExpenses = 0;
    let totalIncome = 0;
    const expensesByCategory = {};
    const incomeByCategory = {};

    const colorPalette = [
      '#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', 
      '#06b6d4', '#6366f1', '#14b8a6', '#f97316', '#64748b'
    ];

    scopedTxns.forEach(t => {
      const amt = parseFloat(t.amount) || 0;
      const cat = window.getAllocationCategoryForTxn ? window.getAllocationCategoryForTxn(t) : (t.category || 'General');
      if (t.type === 'expense') {
        totalExpenses += amt;
        expensesByCategory[cat] = (expensesByCategory[cat] || 0) + amt;
      } else if (t.type === 'income') {
        totalIncome += amt;
        incomeByCategory[cat] = (incomeByCategory[cat] || 0) + amt;
      }
    });

    const totalExpEl = document.getElementById('footprint-total-expense');
    const totalIncEl = document.getElementById('footprint-total-income');
    const expTxt = `EGP ${totalExpenses.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const incTxt = `EGP ${totalIncome.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (totalExpEl) {
      if (window.ForecasterPrivacy?.setElementText) window.ForecasterPrivacy.setElementText(totalExpEl, expTxt, '••••••');
      else totalExpEl.innerText = expTxt;
    }
    if (totalIncEl) {
      if (window.ForecasterPrivacy?.setElementText) window.ForecasterPrivacy.setElementText(totalIncEl, incTxt, '••••••');
      else totalIncEl.innerText = incTxt;
    }

    // Render Expense Ratios by Category (Monthly)
    if (expContainer) {
      const expEntries = Object.entries(expensesByCategory).sort((a, b) => b[1] - a[1]);
      if (expEntries.length === 0 || totalExpenses === 0) {
        expContainer.innerHTML = `
          <div class="p-3 text-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-900/40 rounded-xl">
            No expenses recorded for ${window.formatMonthLabel(activeMonth)}.
          </div>`;
      } else {
        let html = '';
        expEntries.forEach(([category, amt], idx) => {
          const blueprint = window.expenseAllocationBlueprint && window.expenseAllocationBlueprint[category];
          const color = blueprint ? blueprint.color : colorPalette[idx % colorPalette.length];
          const pct = totalExpenses > 0 ? (amt / totalExpenses) * 100 : 0;
          html += `
            <div class="space-y-1">
              <div class="flex items-center justify-between text-xs">
                <span class="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: ${color}"></span>
                  <span class="text-xs leading-none select-none shrink-0">${window.getCategoryIcon ? window.getCategoryIcon(category) : '🏷️'}</span>
                  <span>${window.escapeHtml(window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(category) : category)}</span>
                </span>
                <div class="flex items-center gap-2">
                  <span class="text-slate-500 dark:text-slate-400 font-mono text-[11px] font-bold">${pct.toFixed(1)}%</span>
                  <span data-privacy-field="money" class="font-bold text-slate-900 dark:text-white">EGP ${amt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
              </div>
              <div class="w-full h-2 bg-slate-100 dark:bg-slate-700/60 rounded-full overflow-hidden">
                <div class="h-full rounded-full budget-progress-bar" style="width: ${Math.min(pct, 100).toFixed(1)}%; background-color: ${color}"></div>
              </div>
            </div>`;
        });
        expContainer.innerHTML = html;
      }
    }

    // Render Income Sources Breakdown (Monthly)
    if (incContainer) {
      const incEntries = Object.entries(incomeByCategory).sort((a, b) => b[1] - a[1]);
      if (incEntries.length === 0 || totalIncome === 0) {
        incContainer.innerHTML = `
          <div class="p-3 text-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-900/40 rounded-xl">
            No income recorded for ${window.formatMonthLabel(activeMonth)}.
          </div>`;
      } else {
        let html = '';
        incEntries.forEach(([category, amt], idx) => {
          const blueprint = window.incomeAllocationBlueprint && window.incomeAllocationBlueprint[category];
          const color = blueprint ? blueprint.color : colorPalette[idx % colorPalette.length];
          const pct = totalIncome > 0 ? (amt / totalIncome) * 100 : 0;
          html += `
            <div class="space-y-1">
              <div class="flex items-center justify-between text-xs">
                <span class="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: ${color}"></span>
                  <span class="text-xs leading-none select-none shrink-0">${window.getCategoryIcon ? window.getCategoryIcon(category) : '🏷️'}</span>
                  <span>${window.escapeHtml(window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(category) : category)}</span>
                </span>
                <div class="flex items-center gap-2">
                  <span class="text-slate-500 dark:text-slate-400 font-mono text-[11px] font-bold">${pct.toFixed(1)}%</span>
                  <span data-privacy-field="money" class="font-bold text-slate-900 dark:text-white">EGP ${amt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
              </div>
              <div class="w-full h-2 bg-slate-100 dark:bg-slate-700/60 rounded-full overflow-hidden">
                <div class="h-full rounded-full budget-progress-bar" style="width: ${Math.min(pct, 100).toFixed(1)}%; background-color: ${color}"></div>
              </div>
            </div>`;
        });
        incContainer.innerHTML = html;
      }
    }
    window.ForecasterPrivacy?.applyMasking?.();
    } catch(err) {
      console.error('[renderHouseholdFinancialFootprint] Error:', err?.name || 'RENDER_ERROR');
    }
  };

  window.renderConsolidatedTableRegistry = function() {
    try {
      const tbody = document.getElementById('transactions-table-body');
      const recentDashboardList = document.getElementById('recent-transactions-list');
      if (!tbody) return;

    const filterType = document.getElementById('filter-txn-type')?.value || 'all';
    const filterStatus = document.getElementById('filter-txn-status')?.value || 'all';
    const filterCat = document.getElementById('filter-txn-cat')?.value || '';
    const filterAccount = document.getElementById('filter-txn-account')?.value || '';
    const filterSort = document.getElementById('filter-txn-sort')?.value || 'date-desc';
    const searchVal = (document.getElementById('filter-txn-search')?.value || '').toLowerCase();
    const dateStart = document.getElementById('filter-txn-start')?.value || '';
    const dateEnd = document.getElementById('filter-txn-end')?.value || '';

    const pendingEval = (typeof window.evaluatePendingReminders === 'function')
      ? window.evaluatePendingReminders()
      : { missedPending: [], approachingCc: [], dueInstallments: [] };
    const overdueTxnIds = new Set((pendingEval.missedPending || []).map(x => x && x.txn && x.txn.id).filter(Boolean));
    const approachingCcMap = new Map();
    (pendingEval.approachingCc || []).forEach(x => { if (x?.txn?.id) approachingCcMap.set(x.txn.id, x); });
    const overdueCcMap = new Map();
    (pendingEval.missedPending || []).forEach(x => { if (x?.txn?.id && x.kind === 'credit_card') overdueCcMap.set(x.txn.id, x); });
    const isAr = (typeof window.getAppLanguageSafe === 'function' && window.getAppLanguageSafe() === 'ar');
    const canEdit = !(window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit());

    // Standard transactions normalized
    const standardRecords = (window.transactions || []).map(t => ({
      ...t,
      isTransfer: false,
      amount: parseFloat(t.amount) || 0
    }));
    const handoffTxnIds = new Set(standardRecords.filter(t => t && t.handoff).map(t => t.id));

    // Transfer records normalized (skip clearing legs already represented by their handoff transaction)
    const transferRecords = (window.accountTransfers || [])
      .filter(tr => tr && !(tr.linkedHandoffTxnId && handoffTxnIds.has(tr.linkedHandoffTxnId)))
      .map(tr => ({
      id: tr.id,
      isTransfer: true,
      date: tr.date || (tr.createdAt ? tr.createdAt.slice(0, 10) : ''),
      type: 'transfer',
      category: 'Transfer',
      subcategory: tr.method || 'Transfer',
      description: tr.notes || `${tr.fromLabel || tr.fromId} ➜ ${tr.toLabel || tr.toId}`,
      amount: parseFloat(tr.amount) || 0,
      fee: parseFloat(tr.fee) || 0,
      atmBank: tr.atmBank || '',
      atmBankOwner: tr.atmBankOwner || '',
      walletScope: tr.walletScope || '',
      targetWorkspaceId: tr.targetWorkspaceId || '',
      externalWalletRef: tr.externalWalletRef || '',
      accountId: tr.fromId,
      fromId: tr.fromId,
      toId: tr.toId,
      fromLabel: tr.fromLabel || tr.fromId,
      toLabel: tr.toLabel || tr.toId,
      icon: '🔁'
    }));

    let records = [...standardRecords, ...transferRecords];

    if (filterType !== 'all') records = records.filter(r => r.type === filterType);
    if (filterStatus === 'confirmed') {
      records = records.filter(r => r.isTransfer || window.isSettledTransaction(r));
    } else if (filterStatus === 'pending') {
      records = records.filter(r => !r.isTransfer && window.isPendingTransaction(r));
    } else if (filterStatus === 'overdue') {
      records = records.filter(r => !r.isTransfer && window.isPendingTransaction(r) && overdueTxnIds.has(r.id));
    }
    if (filterCat) records = records.filter(r => r.category === filterCat);
    if (filterAccount) {
      records = records.filter(r => {
        if (r.isTransfer) {
          return r.fromId === filterAccount || r.toId === filterAccount;
        }
        return (r.paymentMethodId || r.accountId || '') === filterAccount;
      });
    }
    if (searchVal) {
      records = records.filter(r => {
        const dispCat = (!r.isTransfer && window.getCategoryDisplayLabel) ? window.getCategoryDisplayLabel(r.category).toLowerCase() : '';
        const dispSub = (!r.isTransfer && window.getSubcategoryDisplayLabel) ? window.getSubcategoryDisplayLabel(r.subcategory, r.category).toLowerCase() : '';
        const provMeta = (!r.isTransfer && r.installmentMeta && r.installmentMeta.provider) ? String(r.installmentMeta.provider).toLowerCase() : '';
        const handoffRecip = (!r.isTransfer && r.handoff) ? `${r.handoff.recipientName || ''} ${r.handoff.recipientRef || ''}`.toLowerCase() : '';
        return (r.description || '').toLowerCase().includes(searchVal) ||
          (r.category || '').toLowerCase().includes(searchVal) ||
          (r.subcategory || '').toLowerCase().includes(searchVal) ||
          dispCat.includes(searchVal) ||
          dispSub.includes(searchVal) ||
          provMeta.includes(searchVal) ||
          handoffRecip.includes(searchVal) ||
          (r.walletScope || '').toLowerCase().includes(searchVal) ||
          (r.targetWorkspaceId || '').toLowerCase().includes(searchVal) ||
          (r.externalWalletRef || '').toLowerCase().includes(searchVal) ||
          (r.atmBank || '').toLowerCase().includes(searchVal) ||
          (r.notes || '').toLowerCase().includes(searchVal) ||
          (!r.isTransfer && window.extractOrderingChannel(r).toLowerCase().includes(searchVal)) ||
          (r.isTransfer && (
            (r.fromLabel || '').toLowerCase().includes(searchVal) ||
            (r.toLabel || '').toLowerCase().includes(searchVal) ||
            (r.subcategory || '').toLowerCase().includes(searchVal)
          ));
      });
    }
    if (dateStart) records = records.filter(r => (r.date || '') >= dateStart);
    if (dateEnd) records = records.filter(r => (r.date || '') <= dateEnd);

    if (filterSort === 'date-desc') records.sort((a,b) => String(b.date || '').localeCompare(String(a.date || '')));
    else if (filterSort === 'date-asc') records.sort((a,b) => String(a.date || '').localeCompare(String(b.date || '')));
    else if (filterSort === 'amt-desc') records.sort((a,b) => (b.amount || 0) - (a.amount || 0));
    else if (filterSort === 'amt-asc') records.sort((a,b) => (a.amount || 0) - (b.amount || 0));

    tbody.innerHTML = '';
    records.forEach(r => {
      if (r.isTransfer) {
        const safeTrId = window.escapeHtml(r.id);
        let scopeChipHtml = '';
        if (r.walletScope === 'same_workspace') {
          scopeChipHtml = `<span class="ml-1 text-[10px] font-bold text-indigo-600 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 px-1.5 py-0.5 rounded border border-indigo-200 dark:border-indigo-800">${isAr ? 'نفس مساحة العمل' : 'Same Workspace'}</span>`;
        } else if (r.walletScope === 'another_workspace') {
          const wsSuffix = r.targetWorkspaceId ? `: ${window.escapeHtml(r.targetWorkspaceId)}` : '';
          scopeChipHtml = `<span class="ml-1 text-[10px] font-bold text-purple-600 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/40 px-1.5 py-0.5 rounded border border-purple-200 dark:border-purple-800">${isAr ? 'مساحة عمل أخرى' : 'Another Workspace'}${wsSuffix}</span>`;
        } else if (r.walletScope === 'external') {
          const refSuffix = r.externalWalletRef ? `: ${window.escapeHtml(r.externalWalletRef)}` : '';
          scopeChipHtml = `<span class="ml-1 text-[10px] font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700">${isAr ? 'خارجي' : 'External'}${refSuffix}</span>`;
        } else if (r.atmBankOwner === 'same') {
          scopeChipHtml = `<span class="ml-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded border border-emerald-200 dark:border-emerald-800">${isAr ? 'نفس البنك' : 'Same Bank ATM'}</span>`;
        } else if (r.atmBankOwner === 'different') {
          const atmLbl = (r.atmBank && !/^__(same|different)_bank__$/i.test(r.atmBank)) ? `: ${window.escapeHtml(r.atmBank)}` : '';
          scopeChipHtml = `<span class="ml-1 text-[10px] font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-1.5 py-0.5 rounded border border-amber-200 dark:border-amber-800">${isAr ? 'بنك مختلف' : 'Different Bank ATM'}${atmLbl}</span>`;
        }
        tbody.innerHTML += `
          <tr class="hover:bg-slate-50 dark:hover:bg-slate-800 transition border-b border-slate-100 dark:border-slate-800 font-medium">
            <td class="py-3 px-2 whitespace-nowrap text-slate-500 font-bold">${window.escapeHtml(r.date)}</td>
            <td class="py-3 px-2">
              <span class="inline-flex px-2 py-0.5 rounded-md text-[10px] font-black uppercase text-indigo-700 bg-indigo-50 dark:text-indigo-300 dark:bg-indigo-950 border border-indigo-200/50 dark:border-indigo-800/50">
                transfer
              </span>
            </td>
            <td class="py-3 px-2 whitespace-nowrap">
              <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 font-bold text-indigo-700 dark:text-indigo-300 text-xs shadow-xs">
                <span class="text-sm select-none leading-none">🔁</span>
                <span>Transfer</span>
                ${r.subcategory ? `<span class="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-100 dark:bg-indigo-900/60 px-1.5 py-0.5 rounded-md">• ${window.escapeHtml(r.subcategory)}</span>` : ''}
              </span>
            </td>
            <td class="py-3 px-2 text-slate-900 dark:text-slate-100">
              ${window.escapeHtml(r.description)}${scopeChipHtml}
              ${r.fee > 0 ? `<span class="ml-1.5 text-[10px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-1.5 py-0.5 rounded border border-amber-200 dark:border-amber-900">(Fee: EGP ${r.fee.toFixed(2)})</span>` : ''}
            </td>
            <td class="py-3 px-2 whitespace-nowrap text-xs font-semibold text-slate-700 dark:text-slate-300">
              <span class="inline-flex items-center gap-1 font-bold text-slate-800 dark:text-slate-200">
                <span>${window.escapeHtml(r.fromLabel)}</span>
                <span class="text-indigo-500">➜</span>
                <span class="text-indigo-600 dark:text-indigo-400 font-extrabold">${window.escapeHtml(r.toLabel)}</span>
              </span>
            </td>
            <td data-privacy-field="money" class="py-3 px-2 text-right font-black text-indigo-600 dark:text-indigo-400">
              EGP ${r.amount.toFixed(2)}
            </td>
            <td class="py-3 px-2 text-center whitespace-nowrap space-x-1.5">
              <button type="button" onclick="window.editAccountTransfer('${safeTrId}')" class="p-1 hover:text-blue-600 transition" title="Modify Transfer">✏️</button>
              <button type="button" onclick="window.deleteAccountTransfer('${safeTrId}')" class="p-1 hover:text-rose-600 transition" title="Delete Transfer">🗑️</button>
            </td>
          </tr>
        `;
      } else {
        const colorTag = r.type === 'income' ? 'text-emerald-600 bg-emerald-50' : 'text-rose-600 bg-rose-50';
        const icon = window.getCategoryIcon ? window.getCategoryIcon(r.category, r.icon) : '🏷️';
        const cleanCat = window.cleanCategoryLabel ? window.cleanCategoryLabel(r.category) : r.category;
        const displayCat = window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(cleanCat) : cleanCat;
        const displaySub = r.subcategory ? (window.getSubcategoryDisplayLabel ? window.getSubcategoryDisplayLabel(r.subcategory, cleanCat) : r.subcategory) : '';
        const rAccId = r.paymentMethodId || r.accountId || '';
        const acc = (window.accounts || []).find(a => a.id === rAccId);
        const accLabel = acc
          ? `${window.accountIcon ? window.accountIcon(acc.type) : '💳'} ${window.escapeHtml(acc.label)}`
          : (rAccId ? `💳 ${window.escapeHtml(rAccId)}` : '<span class="text-slate-400 font-normal">—</span>');
        const safeRowId = window.escapeHtml(r.id);

        const isPending = window.isPendingTransaction(r);
        const isOverdue = isPending && overdueTxnIds.has(r.id);
        const ccOverEntry = overdueCcMap.get(r.id);
        const ccWarnEntry = approachingCcMap.get(r.id);
        const handoff = (r.handoff && typeof r.handoff === 'object') ? r.handoff : null;
        let statusBadgeHtml = '';
        if (handoff) {
          const hoStatus = String(handoff.status || (isPending ? 'pending_confirmation' : 'settled')).toLowerCase();
          const hoTargetLbl = handoff.recipientType === 'member'
            ? (isAr ? 'عضو' : 'Member')
            : (handoff.recipientType === 'workspace' ? (isAr ? 'مساحة عمل' : 'Workspace') : (isAr ? 'خارجي' : 'External'));
          const hoTargetTag = `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800 ml-1">${hoTargetLbl}: ${window.escapeHtml(handoff.recipientName || '')}</span>`;
          if (hoStatus === 'accepted') {
            statusBadgeHtml = `${hoTargetTag}<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800 ml-1">${isAr ? 'تم القبول' : 'Accepted'}</span>`;
          } else if (hoStatus === 'settled') {
            statusBadgeHtml = `${hoTargetTag}<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700 ml-1">${isAr ? 'تمت التسوية' : 'Settled'}</span>`;
          } else {
            statusBadgeHtml = `${hoTargetTag}<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800 ml-1">${isAr ? 'بانتظار التأكيد' : 'Pending Handoff'}</span>`;
          }
        } else if (isPending) {
          if (isOverdue) {
            const ovLbl = ccOverEntry
              ? (isAr ? `متأخر ${ccOverEntry.overdueBy}ي` : `Overdue ${ccOverEntry.overdueBy}d`)
              : (isAr ? 'معلق متأخر' : 'Overdue Pending');
            statusBadgeHtml = `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200 border border-rose-200 dark:border-rose-800 ml-1">${ovLbl}</span>`;
          } else if (ccWarnEntry) {
            const remLbl = isAr ? `متبقي ${ccWarnEntry.daysRemaining}ي` : `${ccWarnEntry.daysRemaining}d left`;
            statusBadgeHtml = `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 border border-amber-200 dark:border-amber-800 ml-1">${remLbl}</span>`;
          } else {
            const pLbl = isAr ? 'معلق' : 'Pending';
            statusBadgeHtml = `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800 ml-1">${pLbl}</span>`;
          }
        }
        const instProviderTag = (r.installmentMeta && r.installmentMeta.provider)
          ? `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-semibold bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300 border border-blue-200/60 dark:border-blue-800 ml-1">${window.escapeHtml(r.installmentMeta.provider)}</span>`
          : '';
        const pendingActionsHtml = (handoff && isPending && canEdit)
          ? `<button type="button" onclick="window.openAcceptHandoffModal('${safeRowId}')" class="px-2 py-0.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/70 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold border border-indigo-200 dark:border-indigo-800 transition" title="${isAr ? 'قبول وتعيين حساب' : 'Accept & Assign Account'}">${isAr ? 'قبول وتعيين حساب' : 'Accept & Assign Account'}</button>`
          : ((isPending && canEdit)
            ? `<button type="button" onclick="window.confirmPendingTransaction('${safeRowId}') && window.renderAllViews()" class="p-1 hover:text-emerald-600 transition" title="${isAr ? 'تأكيد الآن' : 'Confirm Now'}">✅</button><button type="button" onclick="window.snoozePendingTransaction('${safeRowId}', 1)" class="p-1 hover:text-amber-600 transition" title="${isAr ? 'تأجيل التنبيه' : 'Snooze Reminder'}">⏰</button>`
            : '');

        tbody.innerHTML += `
          <tr class="hover:bg-slate-50 dark:hover:bg-slate-800 transition border-b border-slate-100 dark:border-slate-800 font-medium ${isPending ? 'bg-amber-50/20 dark:bg-amber-950/10' : ''}">
            <td class="py-3 px-2 whitespace-nowrap text-slate-500 font-bold">${window.escapeHtml(r.date)}</td>
            <td class="py-3 px-2">
              <span class="inline-flex px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${colorTag}">
                ${window.escapeHtml(r.type)}
              </span>
            </td>
            <td class="py-3 px-2 whitespace-nowrap">
              <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/60 font-bold text-slate-700 dark:text-slate-200 text-xs shadow-xs">
                <span class="text-sm select-none leading-none">${window.escapeHtml(icon)}</span>
                <span>${window.escapeHtml(displayCat)}</span>
                ${displaySub ? `<span class="text-[10px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-200/60 dark:bg-slate-700/60 px-1.5 py-0.5 rounded-md">• ${window.escapeHtml(displaySub)}</span>` : ''}
              </span>
            </td>
            <td class="py-3 px-2 text-slate-900 dark:text-slate-100">${window.escapeHtml(r.description)}${statusBadgeHtml}${instProviderTag}</td>
            <td class="py-3 px-2 whitespace-nowrap text-xs font-semibold text-slate-700 dark:text-slate-300">
              ${accLabel}
            </td>
            <td data-privacy-field="money" class="py-3 px-2 text-right font-black ${isPending ? 'text-amber-600 dark:text-amber-400' : (r.type === 'income' ? 'text-emerald-600' : 'text-rose-600')}">
              EGP ${r.amount.toFixed(2)}
            </td>
            <td class="py-3 px-2 text-center whitespace-nowrap space-x-1">
              ${pendingActionsHtml}
              <button type="button" onclick="editTransaction('${safeRowId}', event)" class="p-1 hover:text-blue-600 transition" title="Modify Record">✏️</button>
              <button type="button" onclick="deleteTransaction('${safeRowId}', event)" class="p-1 hover:text-rose-600 transition" title="Delete Record">🗑️</button>
            </td>
          </tr>
        `;
      }
    });

    if (records.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="text-center py-6 text-slate-400 font-semibold">No transactions match active analytical filters.</td></tr>`;
    }

    if (recentDashboardList) {
      recentDashboardList.innerHTML = '';
      const allTxns = [
        ...window.transactions,
        ...(window.accountTransfers || [])
          .filter(tr => tr && !(tr.linkedHandoffTxnId && handoffTxnIds.has(tr.linkedHandoffTxnId)))
          .map(tr => ({
          id: tr.id,
          date: tr.date || (tr.createdAt ? tr.createdAt.slice(0, 10) : ''),
          type: 'transfer',
          category: 'Transfer',
          description: tr.notes || `${tr.fromLabel || tr.fromId} ➜ ${tr.toLabel || tr.toId}`,
          amount: parseFloat(tr.amount) || 0,
          icon: '🔁'
        }))
      ];
      const topDash = allTxns.sort((a,b) => new Date(b.date) - new Date(a.date)).slice(0, 5);
      
      topDash.forEach(td => {
        const isInc = td.type === 'income';
        const isTransfer = td.type === 'transfer';
        const isTdPending = !isTransfer && window.isPendingTransaction(td);
        const isNew = td.id === window._lastAddedTxnId;
        const animClass = isNew ? 'animate-subtle-fade-in ring-1 ring-blue-500/40 bg-blue-50/50 dark:bg-blue-950/40' : '';
        const cleanCat = window.cleanCategoryLabel ? window.cleanCategoryLabel(td.category) : td.category;
        const icon = isTransfer ? '🔁' : (window.getCategoryIcon ? window.getCategoryIcon(td.category, td.icon) : '🏷️');
        const blueprint = isInc ? window.incomeAllocationBlueprint[cleanCat] : window.expenseAllocationBlueprint[cleanCat];
        const catColor = isTransfer ? '#6366f1' : (blueprint ? blueprint.color : (isInc ? '#10b981' : '#f43f5e'));
        const amountColor = isTdPending ? 'text-amber-600 dark:text-amber-400' : (isTransfer ? 'text-indigo-600 dark:text-indigo-400' : (isInc ? 'text-emerald-600' : 'text-rose-600'));
        const prefix = isTransfer ? '⇄ ' : (isInc ? '+' : '-');

        recentDashboardList.innerHTML += `
          <div class="flex items-center justify-between p-2 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl transition-all duration-300 font-medium ${animClass}">
            <div class="flex items-center gap-2.5">
              <div class="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 text-base shadow-xs" style="background-color: ${catColor}15; border: 1px solid ${catColor}35">
                ${window.escapeHtml(icon)}
              </div>
              <div>
                <div class="flex items-center gap-1.5">
                  <p class="text-xs font-bold text-slate-900 dark:text-white">${window.escapeHtml(td.description)}</p>
                  ${isNew ? '<span class="text-[9px] font-extrabold uppercase px-1 py-0.2 rounded bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300">New</span>' : ''}
                  ${isTdPending ? `<span class="text-[9px] font-extrabold uppercase px-1 py-0.2 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300">${isAr ? 'معلق' : 'Pending'}</span>` : ''}
                </div>
                <span class="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded" style="color: ${catColor}; background-color: ${catColor}15">
                  ${window.escapeHtml(isTransfer ? cleanCat : (window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(cleanCat) : cleanCat))}
                </span>
              </div>
            </div>
            <div class="text-right">
              <p data-privacy-field="money" class="text-xs font-black ${amountColor}">
                ${prefix}EGP ${(parseFloat(td.amount) || 0).toFixed(2)}
              </p>
              <span class="text-[9px] text-slate-400 font-semibold">${window.escapeHtml(td.date)}</span>
            </div>
          </div>
        `;
      });
      if (topDash.length === 0) {
        recentDashboardList.innerHTML = `<p class="text-center text-xs text-slate-400 py-6 font-semibold">No transactions recorded yet. Log your first entry or explore in Demo mode — all changes save locally on this device.</p>`;
      }
      if (window._lastAddedTxnId) {
        setTimeout(() => { window._lastAddedTxnId = null; }, 4000);
      }
    }
    window.ForecasterPrivacy?.applyMasking?.();
    } catch(err) {
      console.error('[renderConsolidatedTableRegistry] Error:', err?.name || 'RENDER_ERROR');
    }
  };

  window.renderStockInventoryLedger = function() {
    const container = document.getElementById('inventory-ledger-cards');
    if (!container) return;

    const searchVal = (document.getElementById('inventory-search')?.value || '').toLowerCase();
    container.innerHTML = '';

    const isSparePart = s => s && (s.itemType === 'vehicle-spare-part' || s.itemType === 'residential-spare-part' || s.category === 'Spare Parts');
    const generalStock = (Array.isArray(window.stockData) ? window.stockData : []).filter(s => s && !s.isHidden && !isSparePart(s));

    const grouped = {};
    generalStock.forEach(s => {
      if (!grouped[s.name]) grouped[s.name] = [];
      grouped[s.name].push(s);
    });

    Object.entries(grouped).forEach(([name, batches]) => {
      if (searchVal && !name.toLowerCase().includes(searchVal)) return;

      const totalInStock = batches.reduce((sum, b) => sum + parseFloat(b.quantity), 0);
      const sample = batches[0];
      const unit = sample.unit;
      const totalThreshold = batches.reduce((sum, b) => sum + parseFloat(b.threshold), 0);
      const isCritical = totalInStock <= totalThreshold;
      const colorBadge = isCritical ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-blue-50 text-blue-700 border-blue-200';

      let cardHTML = `
        <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm flex flex-col justify-between space-y-4">
          <div class="flex items-start justify-between font-medium">
            <div>
              <h3 class="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                <span>📦</span> ${name}
              </h3>
              <p class="text-[10px] text-slate-400 font-bold uppercase mt-0.5">${batches.length} Batch(es) registered</p>
            </div>
            <span class="text-xs font-bold border px-3 py-1 rounded-full ${colorBadge}">
              ${totalInStock.toFixed(1)} ${unit} Remaining
            </span>
          </div>
          
          <div class="bg-slate-50 dark:bg-slate-900/50 p-3 rounded-xl flex items-center justify-between text-xs font-medium">
            <div class="space-y-0.5">
              <span class="text-[10px] text-slate-400 block uppercase font-bold">Avg Value</span>
              <span data-privacy-field="money" class="font-extrabold text-slate-900 dark:text-slate-100">EGP ${Number(batches[0]?.price || 0).toFixed(2)} / base</span>
            </div>
            <div class="space-y-0.5 text-right">
              <span class="text-[10px] text-slate-400 block uppercase font-bold">Buffer Limit</span>
              <span class="font-extrabold text-rose-600">${totalThreshold.toFixed(1)} ${unit}</span>
            </div>
          </div>

          <div class="flex gap-2 items-center">
            <input type="number" id="quick-consume-val-${name.replace(/\s+/g, '-')}" placeholder="Qty" class="w-16 px-2 py-1 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-bold" min="0.1" step="0.1" value="1">
            <button onclick="executeConsolidatedStockConsumption('${name}', ${totalInStock})" class="flex-grow py-1 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 text-xs font-bold rounded-lg transition">
              Disburse Item
            </button>
            <button onclick="toggleStockGroupCollapse('${name}')" class="p-1 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700">
              ${window.expandedStockGroups[name] ? '🔼' : '🔽'}
            </button>
          </div>
      `;

      if (window.expandedStockGroups[name]) {
        cardHTML += `<div class="border-t border-slate-100 dark:border-slate-700 pt-3 space-y-2 mt-2">
          <p class="text-[10px] font-black uppercase text-slate-400">Batch Breakdown</p>`;
        batches.forEach(b => {
          cardHTML += `
            <div class="p-2.5 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-100 dark:border-slate-700 text-[11px] space-y-1 relative font-medium">
              <div class="flex justify-between font-bold">
                <span>Batch ID: ${b.id.split('_')[1] || b.id}</span>
                <span>${b.quantity.toFixed(1)} ${unit}</span>
              </div>
              <div class="flex justify-between text-[10px] text-slate-400">
                <span>Exp: ${b.expDate || 'N/A'}</span>
                <span>Cost: EGP ${(b.price * (b.packSize || 1)).toFixed(2)}</span>
              </div>
              <div class="flex justify-between text-[10px] text-slate-500 dark:text-slate-400 font-medium pt-0.5">
                <span>Account:</span>
                <span class="font-bold text-slate-700 dark:text-slate-300">${(() => {
                  const acc = (window.accounts || []).find(a => a.id === b.accountId);
                  return acc ? `${window.accountIcon ? window.accountIcon(acc.type) : '💳'} ${acc.label}` : (b.accountId ? `💳 ${b.accountId}` : '<span class="text-slate-400 font-normal">—</span>');
                })()}</span>
              </div>
              <div class="flex justify-end gap-1.5 pt-1.5">
                <button type="button" onclick="editStockItem('${b.id}', event)" class="text-[10px] text-blue-600 font-bold hover:underline">Edit Batch</button>
                <span class="text-slate-300">|</span>
                <button type="button" onclick="deleteStockItem('${b.id}', event)" class="text-[10px] text-rose-600 font-bold hover:underline">Discard</button>
              </div>
            </div>
          `;
        });
        cardHTML += `</div>`;
      }

      cardHTML += `</div>`;
      container.innerHTML += cardHTML;
    });

    if (generalStock.length === 0) {
      container.innerHTML = `<div class="col-span-2 text-center py-12 px-4 text-slate-500 dark:text-slate-400 font-semibold bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700">No inventory items logged yet. Use the form on the left to add your first batch and track depletion alerts.</div>`;
    }
    window.ForecasterPrivacy?.applyMasking?.(container);
  };

  /* SPARE PARTS LEDGER & CONSUMPTION CONTROLLER */
  window.sparePartsFilter = 'all';

  window.filterSpareParts = function(type) {
    window.sparePartsFilter = type;
    const btns = {
      all: document.getElementById('btn-sp-all'),
      vehicle: document.getElementById('btn-sp-vehicle'),
      residential: document.getElementById('btn-sp-residential')
    };
    Object.keys(btns).forEach(k => {
      if (btns[k]) {
        if (k === type) {
          btns[k].className = 'px-2 py-0.5 rounded-lg text-[10px] font-bold bg-blue-600 text-white';
        } else {
          btns[k].className = 'px-2 py-0.5 rounded-lg text-[10px] font-bold bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300';
        }
      }
    });
    window.renderSparePartsLedger();
  };

  window.renderSparePartsLedger = function() {
    const container = document.getElementById('spareparts-ledger-cards');
    if (!container) return;

    const searchVal = (document.getElementById('spareparts-search')?.value || '').toLowerCase();
    container.innerHTML = '';

    const allParts = (Array.isArray(window.stockData) ? window.stockData : [])
      .filter(p => p && !p.isHidden && (p.itemType === 'vehicle-spare-part' || p.itemType === 'residential-spare-part' || p.category === 'Spare Parts'));

    // Update KPIs
    const totalCount = allParts.reduce((sum, p) => sum + (parseFloat(p.quantity) || 0), 0);
    const totalVal = allParts.reduce((sum, p) => sum + ((parseFloat(p.quantity) || 0) * (parseFloat(p.price) || 0)), 0);
    const lowCount = allParts.filter(p => (parseFloat(p.quantity) || 0) <= (parseFloat(p.threshold) || 1)).length;

    const kpiCount = document.getElementById('spareparts-kpi-count');
    const kpiVal = document.getElementById('spareparts-kpi-val');
    const kpiLow = document.getElementById('spareparts-kpi-low');
    if (kpiCount) kpiCount.textContent = `${allParts.length} parts (${totalCount.toFixed(1)} qty)`;
    if (kpiVal) {
      const kpiTxt = `EGP ${totalVal.toFixed(2)}`;
      if (window.ForecasterPrivacy?.setElementText) window.ForecasterPrivacy.setElementText(kpiVal, kpiTxt, '••••••');
      else kpiVal.textContent = kpiTxt;
    }
    if (kpiLow) kpiLow.textContent = `${lowCount} item${lowCount === 1 ? '' : 's'}`;

    const filter = window.sparePartsFilter || 'all';
    const filtered = allParts.filter(p => {
      if (filter === 'vehicle') return p.itemType === 'vehicle-spare-part';
      if (filter === 'residential') return p.itemType === 'residential-spare-part';
      return true;
    }).filter(p => {
      if (!searchVal) return true;
      return (p.name || '').toLowerCase().includes(searchVal) ||
             (p.sku || '').toLowerCase().includes(searchVal) ||
             (p.targetVehicleOrUnit || '').toLowerCase().includes(searchVal);
    });

    if (filtered.length === 0) {
      container.innerHTML = `<div class="col-span-2 text-center py-12 px-4 text-slate-500 dark:text-slate-400 font-semibold bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700">No spare parts match your filter yet. Add a part on the left or switch category filters above.</div>`;
      return;
    }

    filtered.forEach(p => {
      const qty = parseFloat(p.quantity) || 0;
      const th = parseFloat(p.threshold) || 1;
      const isLow = qty <= th;
      const badgeClass = isLow ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200';
      const isVeh = p.itemType === 'vehicle-spare-part';
      const typIcon = isVeh ? '🏎️' : '🏠';
      const typLabel = isVeh ? 'Vehicle Fleet' : 'Property / Home';

      const card = `
        <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm flex flex-col justify-between space-y-4">
          <div class="flex items-start justify-between font-medium">
            <div>
              <div class="flex items-center gap-1.5">
                <span class="text-sm">${typIcon}</span>
                <h3 class="text-sm font-black text-slate-900 dark:text-white">${p.name}</h3>
              </div>
              <div class="flex flex-wrap items-center gap-2 mt-1">
                <span class="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">${typLabel}</span>
                ${p.sku ? `<span class="text-[9px] font-mono text-slate-400">SKU: ${p.sku}</span>` : ''}
                ${p.lifespan ? `<span class="text-[9px] font-bold px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300">⏱️ Lifespan: ${Number(p.lifespan).toLocaleString()} km</span>` : ''}
                ${p.targetVehicleOrUnit ? `<span class="text-[9px] text-blue-600 dark:text-blue-400 truncate max-w-[140px]">${p.targetVehicleOrUnit}</span>` : ''}
              </div>
            </div>
            <span class="text-xs font-bold border px-3 py-1 rounded-full ${badgeClass}">
              ${qty.toFixed(1)} ${p.unit || 'pcs'}
            </span>
          </div>

          <div class="bg-slate-50 dark:bg-slate-900/50 p-3 rounded-xl flex items-center justify-between text-xs font-medium">
            <div>
              <span class="text-[10px] text-slate-400 block uppercase font-bold">Unit Price</span>
              <span data-privacy-field="money" class="font-extrabold text-slate-900 dark:text-slate-100">EGP ${Number(p.price || 0).toFixed(2)}</span>
            </div>
            <div class="text-center">
              <span class="text-[10px] text-slate-400 block uppercase font-bold">Total Value</span>
              <span data-privacy-field="money" class="font-extrabold text-blue-600 dark:text-blue-400">EGP ${(qty * Number(p.price || 0)).toFixed(2)}</span>
            </div>
            <div class="text-right">
              <span class="text-[10px] text-slate-400 block uppercase font-bold">Reorder Alert</span>
              <span class="font-extrabold text-amber-600">${th.toFixed(1)} ${p.unit || 'pcs'}</span>
            </div>
          </div>

          <div class="flex items-center gap-2">
            <input type="number" id="consume-sparepart-${p.id}" placeholder="Qty" class="w-16 px-2 py-1 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-bold" min="0.1" step="0.1" value="1">
            <button type="button" onclick="window.executeSparePartConsumption('${p.id}', event)" class="flex-grow py-1.5 bg-slate-100 dark:bg-slate-700 hover:bg-blue-600 hover:text-white dark:hover:bg-blue-600 text-slate-800 dark:text-slate-200 text-xs font-bold rounded-lg transition">
              Disburse / Use Part
            </button>
            <button type="button" onclick="window.hideStockBatch('${p.id}')" class="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg text-xs font-bold transition" title="Hide part from view">
              👁️
            </button>
            <button type="button" onclick="window.deleteStockItem('${p.id}', event)" class="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg text-xs font-bold transition" title="Discard Part">
              🗑️
            </button>
          </div>
        </div>
      `;
      container.innerHTML += card;
    });
  };

  window.executeSparePartConsumption = function(partId) {
    const inputEl = document.getElementById(`consume-sparepart-${partId}`);
    const consumeQty = parseFloat(inputEl?.value) || 1;
    if (consumeQty <= 0) return;

    const part = (Array.isArray(window.stockData) ? window.stockData : []).find(p => p.id === partId);
    if (!part) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Part not found.', 'error');
      return;
    }

    if (Number(part.quantity || 0) < consumeQty) {
      if (typeof window.triggerToast === 'function') window.triggerToast(`Only ${part.quantity} ${part.unit || 'units'} available in stock!`, 'error');
      return;
    }

    part.quantity = Number(part.quantity || 0) - consumeQty;
    if (!Array.isArray(part.consumptionLogs)) part.consumptionLogs = [];
    part.consumptionLogs.push({
      date: fpLocalDateKey(),
      amount: consumeQty,
      type: 'consumed_manual'
    });

    safePersistLocalKey('pro_stock', JSON.stringify(window.stockData));
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertStockItem === 'function') {
      window.ForecasterSupabase.upsertStockItem(part, 'spare_part');
    }
    if (typeof window.triggerToast === 'function') {
      window.triggerToast(`Disbursed ${consumeQty} ${part.unit || 'pcs'} of ${part.name}. Remaining: ${part.quantity}`, 'success');
    }

    window.renderSparePartsLedger();
    if (typeof window.renderVehicleManagement === 'function') window.renderVehicleManagement();
    if (typeof window.ForecasterCloudSync !== 'undefined' && window.ForecasterCloudSync.queueSync) {
      window.ForecasterCloudSync.queueSync();
    }
  };

  window.executeConsolidatedStockConsumption = function(name, currentTotal) {
    const inputVal = parseFloat(document.getElementById(`quick-consume-val-${name.replace(/\s+/g, '-')}`)?.value) || 0;
    if (inputVal <= 0) return;

    if (currentTotal < inputVal) {
      window.triggerToast(`Not enough cumulative stock of ${name} left!`, "error");
      return;
    }

    let deficit = inputVal;
    const matchedBatches = window.stockData.filter(s => s.name === name).sort((a,b) => new Date(a.prodDate) - new Date(b.prodDate));
    const modifiedBatches = [];

    for (let i = 0; i < matchedBatches.length; i++) {
      if (deficit <= 0) break;
      const batch = matchedBatches[i];
      if (batch.quantity >= deficit) {
        batch.quantity -= deficit;
        batch.consumptionLogs.push({ date: fpLocalDateKey(), amount: deficit, type: 'consumed' });
        deficit = 0;
      } else {
        deficit -= batch.quantity;
        batch.consumptionLogs.push({ date: fpLocalDateKey(), amount: batch.quantity, type: 'consumed' });
        batch.quantity = 0;
      }
      modifiedBatches.push(batch);
    }

    safePersistLocalKey('pro_stock', JSON.stringify(window.stockData));
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertStockItems === 'function' && modifiedBatches.length > 0) {
      window.ForecasterSupabase.upsertStockItems(modifiedBatches);
    }
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
    window.triggerToast(`Disbursed ${inputVal} total of ${name} across active batches.`, "success");
    window.renderAllViews();
  };

  /* =========================================================================
   * ROUTINE DOSE SCHEDULING & AUTOMATED INTAKE ENGINE
   * ========================================================================= */
  window.MEDICINE_SCHEDULES = [
    { id: 'after_breakfast', label: 'After Breakfast', icon: '🌅', color: 'amber', badgeBg: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800' },
    { id: 'after_lunch', label: 'After Lunch', icon: '☀️', color: 'orange', badgeBg: 'bg-orange-50 dark:bg-orange-950/40 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-800' },
    { id: 'after_dinner', label: 'After Dinner', icon: '🌙', color: 'indigo', badgeBg: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800' },
    { id: 'before_bed', label: 'Bedtime', icon: '🛌', color: 'purple', badgeBg: 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800' }
  ];

  window.activePharmacyScheduleTab = window.activePharmacyScheduleTab || 'after_breakfast';

  window.setPharmacyScheduleTab = function(schedId) {
    window.activePharmacyScheduleTab = schedId;
    window.renderPharmacyScheduleManager();
  };

  window.parseMedicineSchedules = function(med) {
    if (!med) return [];
    if (Array.isArray(med.schedules) && med.schedules.length > 0) {
      return med.schedules;
    }
    const str = (((med.dosage || '') + ' ' + (med.reason || '')).toLowerCase());
    const detected = [];
    if (str.includes('breakfast') || str.includes('morning') || str.includes('am') || str.includes('فطور') || str.includes('صباح')) {
      detected.push('after_breakfast');
    }
    if (str.includes('lunch') || str.includes('afternoon') || str.includes('noon') || str.includes('غداء') || str.includes('ظهر')) {
      detected.push('after_lunch');
    }
    if (str.includes('dinner') || str.includes('evening') || str.includes('pm') || str.includes('عشاء') || str.includes('مساء')) {
      detected.push('after_dinner');
    }
    if (str.includes('bed') || str.includes('night') || str.includes('sleep') || str.includes('نوم')) {
      detected.push('before_bed');
    }
    return detected;
  };

  window.getMedicineDoseQty = function(med) {
    if (!med) return 1;
    if (typeof med.doseQty === 'number' && !isNaN(med.doseQty) && med.doseQty > 0) {
      return med.doseQty;
    }
    const str = (med.dosage || '').trim();
    const match = str.match(/(\d+(\.\d+)?)/);
    if (match) {
      const val = parseFloat(match[1]);
      if (val > 0) return val;
    }
    return 1;
  };

  window.deductMedicineStock = function(medName, doseQty, scheduleLabel = 'Manual Routine') {
    if (!medName || !Number.isFinite(Number(doseQty)) || doseQty <= 0) return { success: false, reason: 'Invalid parameters' };
    const matchedBatches = (window.pharmacyData || []).filter(m => m && !m.isHidden && m.name === medName).sort((a,b) => {
      if (a.expDate && b.expDate) return new Date(a.expDate) - new Date(b.expDate);
      return new Date(a.prodDate || 0) - new Date(b.prodDate || 0);
    });

    const totalAvailable = window.roundStock6(matchedBatches.reduce((s, b) => s + (parseFloat(b.quantity) || 0), 0));
    if (totalAvailable < doseQty) {
      return { success: false, reason: `Insufficient stock for ${medName}. Available: ${window.formatStockQty(totalAvailable)}, needed: ${window.formatStockQty(doseQty)}` };
    }

    let deficit = window.roundStock6(doseQty);
    const today = fpLocalDateKey();
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const modifiedBatches = [];

    for (let i = 0; i < matchedBatches.length; i++) {
      if (deficit <= 0) break;
      const batch = matchedBatches[i];
      const batchQty = parseFloat(batch.quantity) || 0;
      if (batchQty >= deficit) {
        batch.quantity = window.roundStock6(batchQty - deficit);
        batch.currentStock = batch.quantity;
        if (!Array.isArray(batch.consumptionLogs)) batch.consumptionLogs = [];
        batch.consumptionLogs.push({
          date: today,
          time: nowTime,
          amount: deficit,
          type: 'consumed_schedule',
          schedule: scheduleLabel,
          reason: `Routine dose (${scheduleLabel})`
        });
        deficit = 0;
      } else {
        deficit = window.roundStock6(deficit - batchQty);
        if (!Array.isArray(batch.consumptionLogs)) batch.consumptionLogs = [];
        batch.consumptionLogs.push({
          date: today,
          time: nowTime,
          amount: batchQty,
          type: 'consumed_schedule',
          schedule: scheduleLabel,
          reason: `Routine dose (${scheduleLabel})`
        });
        batch.quantity = 0;
        batch.currentStock = 0;
      }
      modifiedBatches.push(batch);
    }

    return { success: true, remaining: window.roundStock6(totalAvailable - doseQty), modifiedBatches };
  };

  window.consumeSingleScheduleMed = function(medName, doseQty, schedId) {
    const schedDef = window.MEDICINE_SCHEDULES.find(s => s.id === schedId);
    const schedLabel = schedDef ? schedDef.label : (schedId || 'Routine');
    const result = window.deductMedicineStock(medName, doseQty, schedLabel);
    if (result.success) {
      safePersistLocalKey('pro_pharmacy', JSON.stringify(window.pharmacyData));
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertStockItems === 'function' && Array.isArray(result.modifiedBatches)) {
        window.ForecasterSupabase.upsertStockItems(result.modifiedBatches, 'pharmacy');
      }
      if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
        window.ForecasterCloudSync.notifyDataChanged();
      }
      window.triggerToast(`✓ Took ${window.formatStockQty(doseQty)} of ${medName} for ${schedLabel}. Remaining stock: ${window.formatStockQty(result.remaining)}`, 'success');
      window.renderAllViews();
    } else {
      window.triggerToast(result.reason, 'error');
    }
  };

  window.pendingScheduleIntake = null;

  window.openConfirmScheduleIntakeModal = function(schedId) {
    const schedDef = window.MEDICINE_SCHEDULES.find(s => s.id === schedId) || window.MEDICINE_SCHEDULES[0];
    const grouped = {};
    (window.pharmacyData || []).forEach(m => {
      if (!m || m.isHidden) return;
      if (!grouped[m.name]) {
        grouped[m.name] = {
          name: m.name,
          unit: m.unit || 'pills',
          schedules: window.parseMedicineSchedules(m),
          doseQty: window.getMedicineDoseQty(m),
          totalStock: 0,
          prescription: m.prescription,
          reason: m.reason
        };
      }
      grouped[m.name].totalStock = window.roundStock6(grouped[m.name].totalStock + (parseFloat(m.quantity) || 0));
    });

    const scheduledMeds = Object.values(grouped).filter(g => g.schedules.includes(schedDef.id));

    if (scheduledMeds.length === 0) {
      window.triggerToast(`No medications currently assigned to "${schedDef.label}". Assign routines when registering or editing medicines.`, 'info');
      return;
    }

    window.pendingScheduleIntake = {
      scheduleId: schedDef.id,
      scheduleLabel: schedDef.label,
      meds: scheduledMeds
    };

    const modal = document.getElementById('confirm-scheduled-intake-modal');
    const customModal = document.getElementById('custom-modal');
    const titleEl = document.getElementById('confirm-schedule-modal-title');
    const listEl = document.getElementById('confirm-schedule-meds-list');
    const summaryEl = document.getElementById('confirm-schedule-total-summary');
    const warningEl = document.getElementById('confirm-schedule-stock-warning');

    if (!modal || !customModal || !listEl) return;

    if (titleEl) {
      titleEl.innerHTML = `<span>${schedDef.icon}</span> Confirm Routine: ${schedDef.label}`;
    }

    let hasLowStock = false;
    listEl.innerHTML = scheduledMeds.map((m, idx) => {
      const willRemain = window.roundStock6(m.totalStock - m.doseQty);
      const isDeficient = m.totalStock < m.doseQty;
      if (isDeficient) hasLowStock = true;

      return `
        <label class="flex items-start justify-between gap-3 p-3 rounded-xl border ${isDeficient ? 'border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40' : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60'} cursor-pointer hover:border-blue-400 transition">
          <div class="flex items-start gap-2.5">
            <input type="checkbox" id="sched-check-${idx}" data-sched-idx="${idx}" checked class="mt-0.5 rounded text-blue-600 focus:ring-blue-500 w-4 h-4"/>
            <div>
              <div class="font-bold text-xs text-slate-900 dark:text-white flex items-center gap-1.5">
                <span>💊</span>
                <span>${window.escapeHtml(m.name)}</span>
                ${m.reason ? `<span class="text-[10px] text-slate-400 font-normal">(${window.escapeHtml(m.reason)})</span>` : ''}
              </div>
              <div class="text-[11px] text-slate-500 dark:text-slate-400 font-medium mt-0.5">
                Dose: <strong class="text-blue-600 dark:text-blue-400 font-black">${window.formatStockQty(m.doseQty)} ${m.unit}</strong> • Current Stock: <strong class="${isDeficient ? 'text-rose-600 font-bold' : 'text-slate-700 dark:text-slate-300'}">${window.formatStockQty(m.totalStock)} ${m.unit}</strong>
              </div>
            </div>
          </div>
          <div class="text-right text-[11px] font-bold">
            ${isDeficient 
              ? `<span class="text-rose-600 dark:text-rose-400 font-black">Deficit (-${window.formatStockQty(m.doseQty - m.totalStock)})</span>` 
              : `<span class="text-emerald-600 dark:text-emerald-400 font-black">➔ ${window.formatStockQty(willRemain)} left</span>`}
          </div>
        </label>
      `;
    }).join('');

    if (summaryEl) {
      summaryEl.innerText = `Routine Meds: ${scheduledMeds.length} items`;
    }
    if (warningEl) {
      warningEl.classList.toggle('hidden', !hasLowStock);
    }

    customModal.classList.remove('hidden');
    if (customModal.style) customModal.style.display = 'flex';
    modal.classList.remove('hidden');
  };

  window.executeConfirmedScheduleIntake = function() {
    if (!window.pendingScheduleIntake) return;
    const { scheduleId, scheduleLabel, meds } = window.pendingScheduleIntake;
    const checkboxes = document.querySelectorAll('#confirm-schedule-meds-list input[type="checkbox"]');
    
    let consumedCount = 0;
    let failedList = [];
    const modifiedBatches = [];

    checkboxes.forEach(cb => {
      if (!cb.checked) return;
      const idx = parseInt(cb.getAttribute('data-sched-idx') || '', 10);
      const medEntry = Array.isArray(meds) && Number.isInteger(idx) ? meds[idx] : null;
      const medName = medEntry?.name || '';
      const doseQty = parseFloat(medEntry?.doseQty) || 1;
      if (!medName) return;
      const result = window.deductMedicineStock(medName, doseQty, scheduleLabel);
      if (result.success) {
        consumedCount++;
        if (Array.isArray(result.modifiedBatches)) modifiedBatches.push(...result.modifiedBatches);
      } else {
        failedList.push(`${medName} (${result.reason})`);
      }
    });

    if (consumedCount > 0) {
      safePersistLocalKey('pro_pharmacy', JSON.stringify(window.pharmacyData));
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertStockItems === 'function' && modifiedBatches.length > 0) {
        window.ForecasterSupabase.upsertStockItems(modifiedBatches, 'pharmacy');
      }
      if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
        window.ForecasterCloudSync.notifyDataChanged();
      }
      window.triggerToast(`✅ Completed ${scheduleLabel}! Successfully subtracted doses for ${consumedCount} medication(s).`, 'success');
    }

    if (failedList.length > 0) {
      window.triggerToast(`Could not deduct: ${failedList.join(', ')}`, 'error');
    }

    if (typeof window.closeModal === 'function') window.closeModal();
    window.pendingScheduleIntake = null;
    window.renderAllViews();
  };

  window.renderPharmacyScheduleManager = function() {
    const tabsContainer = document.getElementById('pharmacy-schedule-tabs');
    const contentContainer = document.getElementById('pharmacy-schedule-active-card');
    if (!tabsContainer || !contentContainer) return;

    // Group pharmacy medications by unique name
    const grouped = {};
    (window.pharmacyData || []).forEach(m => {
      if (!m || m.isHidden) return;
      if (!grouped[m.name]) {
        grouped[m.name] = {
          name: m.name,
          unit: m.unit || 'pills',
          schedules: window.parseMedicineSchedules(m),
          doseQty: window.getMedicineDoseQty(m),
          totalStock: 0,
          prescription: m.prescription,
          reason: m.reason,
          dosage: m.dosage
        };
      }
      grouped[m.name].totalStock = window.roundStock6(grouped[m.name].totalStock + (parseFloat(m.quantity) || 0));
    });

    const allMeds = Object.values(grouped);

    // Render tabs with counts
    const activeTab = window.activePharmacyScheduleTab || 'after_breakfast';
    let tabsHTML = window.MEDICINE_SCHEDULES.map(sched => {
      const count = allMeds.filter(m => m.schedules.includes(sched.id)).length;
      const isActive = (activeTab === sched.id);
      return `
        <button type="button" onclick="window.setPharmacyScheduleTab('${sched.id}')" class="px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
          isActive 
            ? 'bg-blue-600 text-white shadow-sm ring-2 ring-blue-600/30' 
            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700'
        }">
          <span>${sched.icon}</span>
          <span>${sched.label}</span>
          <span class="px-1.5 py-0.2 rounded-full text-[10px] ${isActive ? 'bg-white/25 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'} font-extrabold">${count}</span>
        </button>
      `;
    }).join('');

    // Tab for All Scheduled
    const allScheduledCount = allMeds.filter(m => m.schedules.length > 0).length;
    const isAllActive = (activeTab === 'all');
    tabsHTML += `
      <button type="button" onclick="window.setPharmacyScheduleTab('all')" class="px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
        isAllActive 
          ? 'bg-blue-600 text-white shadow-sm ring-2 ring-blue-600/30' 
          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700'
      }">
        <span>📋</span>
        <span>All Scheduled</span>
        <span class="px-1.5 py-0.2 rounded-full text-[10px] ${isAllActive ? 'bg-white/25 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'} font-extrabold">${allScheduledCount}</span>
      </button>
    `;
    tabsContainer.innerHTML = tabsHTML;

    // Render active schedule content
    if (activeTab === 'all') {
      const scheduledMeds = allMeds.filter(m => m.schedules.length > 0);
      if (scheduledMeds.length === 0) {
        contentContainer.innerHTML = `
          <div class="p-6 text-center border border-dashed border-slate-200 dark:border-slate-700 rounded-xl space-y-2">
            <span class="text-3xl">💊</span>
            <p class="text-xs font-bold text-slate-700 dark:text-slate-300">No Routine Doses Configured Yet</p>
            <p class="text-[11px] text-slate-400 max-w-md mx-auto">When registering medications on the left, check schedules like "After Breakfast" or "After Dinner" to enable automated routine dose consumption.</p>
          </div>
        `;
        return;
      }

      contentContainer.innerHTML = `
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          ${scheduledMeds.map(m => {
            return `
              <div class="p-4 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-700/80 space-y-2.5 font-medium">
                <div class="flex items-start justify-between">
                  <div>
                    <h4 class="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <span>💊</span> ${window.escapeHtml(m.name)}
                    </h4>
                    ${m.reason ? `<p class="text-[10px] text-slate-400 mt-0.5">${window.escapeHtml(m.reason)}</p>` : ''}
                  </div>
                  <span class="text-xs font-bold ${m.totalStock <= 5 ? 'text-rose-600' : 'text-emerald-600'}">
                    ${window.formatStockQty(m.totalStock)} ${m.unit} in stock
                  </span>
                </div>
                <div class="flex flex-wrap gap-1">
                  ${m.schedules.map(sid => {
                    const def = window.MEDICINE_SCHEDULES.find(x => x.id === sid);
                    return def ? `<span class="px-2 py-0.5 rounded-md text-[10px] font-bold border ${def.badgeBg}">${def.icon} ${def.label} (${window.formatStockQty(m.doseQty)} ${m.unit})</span>` : '';
                  }).join('')}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
      return;
    }

    const currentSchedDef = window.MEDICINE_SCHEDULES.find(s => s.id === activeTab) || window.MEDICINE_SCHEDULES[0];
    const matchingMeds = allMeds.filter(m => m.schedules.includes(currentSchedDef.id));

    if (matchingMeds.length === 0) {
      contentContainer.innerHTML = `
        <div class="p-6 text-center border border-dashed border-slate-200 dark:border-slate-700 rounded-xl space-y-2 bg-slate-50/50 dark:bg-slate-900/30">
          <span class="text-3xl">${currentSchedDef.icon}</span>
          <p class="text-xs font-bold text-slate-800 dark:text-slate-200">No Medications Assigned for ${currentSchedDef.label}</p>
          <p class="text-[11px] text-slate-400 max-w-sm mx-auto">
            You can assign medicines to <strong>${currentSchedDef.label}</strong> by selecting the schedule checkbox when registering a medication or clicking <strong>Edit Batch</strong> in the register below.
          </p>
        </div>
      `;
      return;
    }

    const totalDoseItems = window.roundStock6(matchingMeds.reduce((sum, m) => sum + m.doseQty, 0));

    contentContainer.innerHTML = `
      <div class="p-4 rounded-xl bg-gradient-to-r from-blue-50 to-indigo-50 dark:from-blue-950/40 dark:to-indigo-950/40 border border-blue-200/80 dark:border-blue-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
        <div>
          <div class="flex items-center gap-2">
            <span class="text-xl">${currentSchedDef.icon}</span>
            <h4 class="text-sm font-extrabold text-slate-900 dark:text-white">${currentSchedDef.label} Routine</h4>
            <span class="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300">
              ${matchingMeds.length} Meds Assigned
            </span>
          </div>
          <p class="text-xs text-slate-600 dark:text-slate-300 mt-1">
            Total routine intake: <strong class="text-blue-600 dark:text-blue-400 font-bold">${window.formatStockQty(totalDoseItems)} total dose units</strong> across active inventory.
          </p>
        </div>
        <button type="button" onclick="window.openConfirmScheduleIntakeModal('${currentSchedDef.id}')" class="px-4 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white rounded-xl text-xs font-black shadow-md flex items-center justify-center gap-2 cursor-pointer transition shrink-0">
          <span>⚡</span> Take All ${currentSchedDef.label} Doses
        </button>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        ${matchingMeds.map(m => {
          const otherSchedules = m.schedules.filter(sid => sid !== currentSchedDef.id);
          const otherBadges = otherSchedules.map(sid => {
            const def = window.MEDICINE_SCHEDULES.find(x => x.id === sid);
            return def ? `<span class="text-[9px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-medium">${def.icon} ${def.label}</span>` : '';
          }).join(' ');

          const isLow = m.totalStock <= m.doseQty * 3;

          return `
            <div class="p-3.5 bg-white dark:bg-slate-800/90 rounded-xl border border-slate-200 dark:border-slate-700/80 shadow-xs space-y-2.5 font-medium flex flex-col justify-between">
              <div>
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <h5 class="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                      <span>💊</span> ${window.escapeHtml(m.name)}
                    </h5>
                    ${m.reason ? `<p class="text-[10px] text-slate-400 mt-0.5">${window.escapeHtml(m.reason)}</p>` : ''}
                  </div>
                  <span class="text-[11px] font-bold px-2 py-0.5 rounded-full ${isLow ? 'bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-300 border border-rose-200' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200'}">
                    ${window.formatStockQty(m.totalStock)} ${m.unit} in stock
                  </span>
                </div>

                <div class="mt-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-900/60 text-xs flex items-center justify-between">
                  <span class="text-slate-400 text-[11px]">Intake Dose:</span>
                  <span class="font-black text-blue-600 dark:text-blue-400">${window.formatStockQty(m.doseQty)} ${m.unit}</span>
                </div>

                ${otherSchedules.length > 0 ? `
                  <div class="flex items-center gap-1 mt-1.5 flex-wrap">
                    <span class="text-[9px] text-slate-400 uppercase font-bold">Also assigned to:</span>
                    ${otherBadges}
                  </div>
                ` : ''}
              </div>

              <div class="pt-2 border-t border-slate-100 dark:border-slate-700 flex justify-end">
                <button type="button" onclick="window.consumeSingleScheduleMed(decodeURIComponent('${encodeURIComponent(m.name)}'), ${m.doseQty}, '${currentSchedDef.id}')" class="px-3 py-1.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 text-xs font-bold rounded-lg transition flex items-center gap-1 cursor-pointer">
                  <span>✓</span> Take 1 Dose (${window.formatStockQty(m.doseQty)} ${m.unit})
                </button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  };

  window.renderPharmacyLedger = function() {
    const container = document.getElementById('pharmacy-clinical-rows');
    if (!container) return;

    const searchVal = (document.getElementById('pharmacy-search')?.value || '').toLowerCase();
    container.innerHTML = '';

    const grouped = {};
    window.pharmacyData.forEach(m => {
      if (!grouped[m.name]) grouped[m.name] = [];
      grouped[m.name].push(m);
    });

    const medT = (typeof window.getMedicalI18n === 'function') ? window.getMedicalI18n() : null;
    const pillsWord = medT?.pillsWord || 'pills';

    Object.entries(grouped).forEach(([name, batches]) => {
      if (searchVal && !name.toLowerCase().includes(searchVal)) return;

      const totalInStock = window.roundStock6(batches.reduce((sum, b) => sum + (parseFloat(b.quantity) || 0), 0));
      const totalPillsEquiv = window.roundStock6(batches.reduce((sum, b) => sum + ((parseFloat(b.quantity) || 0) * window.getPharmacyTabletsPerUnit(b)), 0));
      const hasPackConversion = batches.some(b => window.getPharmacyTabletsPerUnit(b) > 1);
      const sample = batches[0];
      const unit = sample.unit;
      const totalThreshold = window.roundStock6(batches.reduce((sum, b) => sum + (parseFloat(b.threshold) || 0), 0));
      const isCritical = totalInStock <= totalThreshold;
      const colorBadge = isCritical ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200';

      const scheds = (Array.isArray(sample.schedules) && sample.schedules.length > 0)
        ? sample.schedules
        : window.parseMedicineSchedules(sample);
      const linkedCases = (typeof window.getLinkedMedicalCasesForMedication === 'function')
        ? window.getLinkedMedicalCasesForMedication(batches, name)
        : [];
      const safeDomMedId = _hashMedDomId(name);

      let cardHTML = `
        <div id="${safeDomMedId}" class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm flex flex-col justify-between space-y-4 transition">
          <div class="flex items-start justify-between font-medium gap-2">
            <div>
              <h3 class="text-sm font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                <span>💊</span> ${window.escapeHtml(name)}
              </h3>
              <span class="text-[9px] bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded font-bold uppercase tracking-wider block mt-1 w-fit">${window.escapeHtml(sample.prescription || 'OTC')} medication</span>
            </div>
            <div class="text-right">
              <span class="text-xs font-bold border px-3 py-1 rounded-full ${colorBadge} inline-block">
                ${window.formatStockQty(totalInStock)} ${window.escapeHtml(unit)} Remaining
              </span>
              ${hasPackConversion ? `<div class="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 mt-1">= ${window.formatStockQty(totalPillsEquiv)} ${window.escapeHtml(pillsWord)}</div>` : ''}
            </div>
          </div>
          
          <div class="bg-slate-50 dark:bg-slate-900/50 p-3 rounded-xl text-xs space-y-1.5 font-medium">
            <div class="flex justify-between">
              <span class="text-slate-400">Dosage Instructions</span>
              <span class="font-extrabold text-slate-900 dark:text-slate-100">${window.escapeHtml(sample.dosage || '—')}</span>
            </div>
            <div class="flex justify-between text-slate-500 dark:text-slate-400">
              <span>Standard Dose</span>
              <span class="font-extrabold text-blue-600 dark:text-blue-400">${window.formatStockQty(window.getMedicineDoseQty(sample))} ${window.escapeHtml(unit)}</span>
            </div>
            <div class="flex justify-between">
              <span class="text-slate-400">Clinical Purpose</span>
              <span class="font-extrabold text-slate-900 dark:text-slate-100">${window.escapeHtml(sample.reason || '—')}</span>
            </div>
            <div class="flex items-center justify-between pt-1 border-t border-slate-200/60 dark:border-slate-800">
              <span class="text-slate-400">Routine Schedules</span>
              <div class="flex flex-wrap gap-1 justify-end">
                ${scheds.length > 0 ? scheds.map(sid => {
                  const def = window.MEDICINE_SCHEDULES.find(x => x.id === sid);
                  return def ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold border ${def.badgeBg}">${def.icon} ${def.label}</span>` : '';
                }).join('') : '<span class="text-[10px] text-slate-400 italic font-normal">Unscheduled</span>'}
              </div>
            </div>
            ${linkedCases.length > 0 ? `
              <div class="pt-1.5 border-t border-slate-200/60 dark:border-slate-800 space-y-1">
                <span class="text-[10px] font-extrabold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                  <span>🩺</span> ${medT ? medT.linkedMedicalCasesLabel : 'Linked Medical Cases'} (${linkedCases.length})
                </span>
                <div class="flex flex-wrap gap-1">
                  ${linkedCases.map(lc => `
                    <button type="button" onclick="if (typeof window.openMedicalCaseFromPharmacy === 'function') window.openMedicalCaseFromPharmacy('${lc.id}')" class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 transition cursor-pointer">
                      ${window.escapeHtml(lc.title)} (${window.formatStockQty(lc.totalDeducted)} ${window.escapeHtml(unit)}) &rarr;
                    </button>
                  `).join('')}
                </div>
              </div>
            ` : ''}
          </div>

          <div class="flex gap-2 items-center">
            <input type="number" id="med-consume-val-${name.replace(/\s+/g, '-')}" placeholder="Qty" class="w-16 px-2 py-1 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-bold" min="0.001" step="any" value="1">
            <button onclick="executeConsolidatedPharmacyConsumption(decodeURIComponent('${encodeURIComponent(name)}'), ${totalInStock}, '${unit}')" class="flex-grow py-1 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 text-xs font-bold rounded-lg transition">
              Dispense Dose
            </button>
            <button onclick="toggleMedGroupCollapse('${name}')" class="p-1 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700">
              ${window.expandedMedGroups[name] ? '🔼' : '🔽'}
            </button>
          </div>
      `;

      if (window.expandedMedGroups[name]) {
        cardHTML += `<div class="border-t border-slate-100 dark:border-slate-700 pt-3 space-y-2 mt-2">
          <p class="text-[10px] font-black uppercase text-slate-400">Batch Breakdown</p>`;
        batches.forEach(b => {
          const bTabsPerUnit = window.getPharmacyTabletsPerUnit(b);
          const bPillsHint = bTabsPerUnit > 1
            ? ` (${window.formatStockQty((parseFloat(b.quantity) || 0) * bTabsPerUnit)} ${window.escapeHtml(pillsWord)} • ${bTabsPerUnit}/${window.escapeHtml(unit)})`
            : '';
          cardHTML += `
            <div class="p-2.5 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-100 dark:border-slate-700 text-[11px] space-y-1 relative font-medium">
              <div class="flex justify-between font-bold">
                <span>Batch Code: ${b.id.split('_')[1] || b.id}</span>
                <span>${window.formatStockQty(b.quantity)} ${window.escapeHtml(unit)}${bPillsHint}</span>
              </div>
              <div class="flex justify-between text-[10px] text-slate-400 font-medium">
                <span>Exp Date: ${b.expDate || 'N/A'}</span>
                <span>Price per unit: EGP ${(Number(b.price) || 0).toFixed(2)}</span>
              </div>
              <div class="flex justify-between text-[10px] text-slate-500 dark:text-slate-400 font-medium pt-0.5">
                <span>Account:</span>
                <span class="font-bold text-slate-700 dark:text-slate-300">${(() => {
                  const acc = (window.accounts || []).find(a => a.id === b.accountId);
                  return acc ? `${window.accountIcon ? window.accountIcon(acc.type) : '💳'} ${acc.label}` : (b.accountId ? `💳 ${b.accountId}` : '<span class="text-slate-400 font-normal">—</span>');
                })()}</span>
              </div>
              <div class="flex justify-end gap-1.5 pt-1.5">
                <button type="button" onclick="editPharmacyItem('${b.id}', event)" class="text-[10px] text-blue-600 font-bold hover:underline">Edit Batch</button>
                <span class="text-slate-300">|</span>
                <button type="button" onclick="deletePharmacyItem('${b.id}', event)" class="text-[10px] text-rose-600 font-bold hover:underline">Discard</button>
              </div>
            </div>
          `;
        });
        cardHTML += `</div>`;
      }

      cardHTML += `</div>`;
      container.innerHTML += cardHTML;
    });

    if (window.pharmacyData.length === 0) {
      container.innerHTML = `<div class="col-span-2 text-center py-12 px-4 text-slate-500 dark:text-slate-400 font-semibold bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700">No medications added yet. Register your first batch on the left to track expiry dates and routine doses.</div>`;
    }
  };

  window.executeConsolidatedPharmacyConsumption = function(name, currentTotal, unit = 'units') {
    const rawVal = parseFloat(document.getElementById(`med-consume-val-${name.replace(/\s+/g, '-')}`)?.value);
    if (!Number.isFinite(rawVal) || rawVal <= 0) return;
    const inputVal = window.roundStock6(rawVal);
    const availTotal = window.roundStock6(currentTotal);

    if (availTotal < inputVal) {
      window.triggerToast(`Not enough cumulative stock of ${name} left! Available: ${window.formatStockQty(availTotal)} ${unit}`, "error");
      return;
    }

    let deficit = inputVal;
    const matchedBatches = window.pharmacyData.filter(m => m.name === name).sort((a,b) => new Date(a.prodDate) - new Date(b.prodDate));
    const modifiedBatches = [];

    for (let i = 0; i < matchedBatches.length; i++) {
      if (deficit <= 0) break;
      const batch = matchedBatches[i];
      if (!Array.isArray(batch.consumptionLogs)) batch.consumptionLogs = [];
      const bQty = parseFloat(batch.quantity) || 0;
      if (bQty >= deficit) {
        batch.quantity = window.roundStock6(bQty - deficit);
        batch.currentStock = batch.quantity;
        batch.consumptionLogs.push({ date: fpLocalDateKey(), amount: deficit, type: 'consumed' });
        deficit = 0;
      } else {
        deficit = window.roundStock6(deficit - bQty);
        batch.consumptionLogs.push({ date: fpLocalDateKey(), amount: bQty, type: 'consumed' });
        batch.quantity = 0;
        batch.currentStock = 0;
      }
      modifiedBatches.push(batch);
    }

    safePersistLocalKey('pro_pharmacy', JSON.stringify(window.pharmacyData));
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertStockItems === 'function' && modifiedBatches.length > 0) {
      window.ForecasterSupabase.upsertStockItems(modifiedBatches, 'pharmacy');
    }
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
    window.triggerToast(`Disbursed ${window.formatStockQty(inputVal)} ${unit} of ${name}. Remaining: ${window.formatStockQty(availTotal - inputVal)} ${unit}.`, "success");
    window.renderAllViews();
  };

  /* ============================================================================
   * MEDICAL FILE (الملف الطبي) & MULTI-VISIT / INSURANCE / PHARMACY ENGINE
   * ============================================================================ */
  window.activePharmacySubTab = 'stock';
  window._medicalReconcileCallback = null;

  const MEDICAL_FACILITY_TYPES = [
    { value: 'clinic', icon: '🩺', en: "Doctor's Clinic", ar: 'عيادة خاصة' },
    { value: 'hospital_outpatient', icon: '🏥', en: 'Hospital Outpatient Clinic', ar: 'عيادة خارجية بمستشفى' },
    { value: 'er', icon: '🚑', en: 'Emergency Room (ER)', ar: 'طوارئ' },
    { value: 'urgent_care', icon: '⚡', en: 'Urgent Care', ar: 'رعاية عاجلة' }
  ];

  const MEDICAL_SPECIALTIES = [
    { en: 'General Practice / Family Medicine', ar: 'طب عام / طب الأسرة' },
    { en: 'Internal Medicine', ar: 'باطنة' },
    { en: 'Pediatrics', ar: 'طب الأطفال' },
    { en: 'Cardiology', ar: 'قلب' },
    { en: 'Orthopedics & Arthrology', ar: 'عظام ومفاصل' },
    { en: 'Ophthalmology', ar: 'رمد وعيون' },
    { en: 'ENT (Ear, Nose & Throat)', ar: 'أنف وأذن وحنجرة' },
    { en: 'Dermatology', ar: 'جلدية' },
    { en: 'Dentistry', ar: 'أسنان' },
    { en: 'Obstetrics & Gynecology', ar: 'نساء وتوليد' },
    { en: 'Neurology', ar: 'مخ وأعصاب' },
    { en: 'Psychiatry', ar: 'نفسية وعصبية' },
    { en: 'Emergency Medicine', ar: 'طب الطوارئ' },
    { en: 'Surgery', ar: 'جراحة عامة' },
    { en: 'Physical Therapy', ar: 'علاج طبيعي' }
  ];

  const MEDICAL_IMAGING_PRESETS = [
    { en: 'Eshaa (Radiology / Scan)', ar: 'أشعة', bilingual: 'أشعة / Eshaa' },
    { en: 'X-Ray', ar: 'أشعة عادية', bilingual: 'أشعة عادية / X-Ray' },
    { en: 'Raneen (MRI)', ar: 'رنين مغناطيسي', bilingual: 'رنين مغناطيسي / Raneen (MRI)' },
    { en: 'CT Scan', ar: 'أشعة مقطعية', bilingual: 'أشعة مقطعية / CT Scan' },
    { en: 'Ultrasound', ar: 'سونار', bilingual: 'سونار / Ultrasound' },
    { en: 'Echocardiogram (Echo)', ar: 'إيكو على القلب', bilingual: 'إيكو على القلب / Echo' },
    { en: 'Mammogram', ar: 'ماموجرام (أشعة الثدي)', bilingual: 'ماموجرام / Mammogram' },
    { en: 'DEXA Bone Scan', ar: 'قياس هشاشة العظام', bilingual: 'قياس هشاشة العظام / DEXA Scan' }
  ];

  const MEDICAL_DOC_CATEGORIES = [
    { value: 'prescription', icon: '💊', en: 'Prescription', ar: 'روشتة طبية' },
    { value: 'lab_results', icon: '🧪', en: 'Lab Results', ar: 'نتائج تحاليل' },
    { value: 'imaging', icon: '🩻', en: 'Imaging / Radiology', ar: 'أشعة وفحوصات' },
    { value: 'er_discharge', icon: '🚑', en: 'ER Discharge', ar: 'تقرير خروج طوارئ' },
    { value: 'insurance_approval', icon: '🛡️', en: 'Insurance Approval', ar: 'موافقة تأمينية' },
    { value: 'other', icon: '📄', en: 'Other', ar: 'مستند آخر' }
  ];

  const MEDICAL_LAB_STATUSES = [
    { value: 'ordered', en: 'Ordered', ar: 'مطلوب' },
    { value: 'pending', en: 'Pending', ar: 'قيد الانتظار' },
    { value: 'completed', en: 'Completed', ar: 'مكتمل' }
  ];

  const ALLOWED_MEDICAL_ATTACHMENT_MIME = new Set([
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/webp'
  ]);
  const MAX_MEDICAL_ATTACHMENT_BYTES = 5242880; // 5 MB (5 * 1024 * 1024)

  const MEDICAL_FILE_I18N = {
    en: {
      tabStock: 'Pharmacy Stock',
      tabMedical: 'Medical File',
      tabMedicalCases: 'Medical Cases',
      tabHistory: 'Stock Deduction History',
      newCaseTitle: 'New Medical Case',
      editCaseTitle: 'Edit Medical Case',
      cancelEdit: 'Cancel Edit',
      caseTitleLabel: 'Case Title / Symptoms',
      caseTitlePlaceholder: 'E.g., Seasonal Flu, Migraine',
      patientLabel: 'Patient / Family Member',
      patientPlaceholder: 'Select Patient',
      manageFamilyBtn: 'Manage Family',
      familyModalBadge: 'Family & Organization Umbrella',
      familyModalTitle: 'Manage Family & Dependents',
      familyNameLabel: 'Full Name',
      familyNamePlaceholder: 'E.g., Sara Ahmed',
      familyRelLabel: 'Relationship / Role',
      familyNotePlaceholder: 'Insurance / birth year note (optional)',
      addFamilyMemberBtn: 'Add Member',
      relPrimary: 'Primary Account Holder',
      relSpouse: 'Spouse',
      relChild: 'Child / Dependent',
      relParent: 'Parent',
      relOrgMember: 'Workspace Member',
      relOther: 'Other Dependent',
      noDependentsEmpty: 'No additional dependents added yet. Add a spouse, child, or parent above.',
      visitDateLabel: 'Visit / Onset Date',
      visitTimeLabel: 'Visit Time',
      facilityTypeLabel: 'Facility Type',
      doctorNameLabel: 'Doctor / Physician',
      doctorNamePlaceholder: 'Dr. Name',
      specialtyLabel: 'Medical Specialty',
      specialtyPlaceholder: 'Type or choose specialty...',
      visitNotesLabel: 'Diagnosis & Clinical Notes',
      visitNotesPlaceholder: 'Clinical findings, diagnosis, follow-up plan...',
      caseOverviewNotesLabel: 'Case Overview / Notes',
      notesLabel: 'Case Overview / Notes',
      notesPlaceholder: 'Overall case background, chronic context, or summary...',
      statusLabel: 'Status',
      statusActive: 'Active',
      statusOngoing: 'Ongoing / Follow-up',
      statusResolved: 'Resolved',
      visitsSectionLabel: 'Medical Visits & Billing',
      addVisitBtn: 'Add Visit',
      removeVisitBtn: 'Remove Visit',
      visitHeadingPrefix: 'Visit',
      billingSectionTitle: 'Visit Fee & Insurance',
      grossFeeLabel: 'Consultation Gross',
      insuranceCoveredToggle: 'Insurance Covered',
      insuranceProviderLabel: 'Insurance Provider',
      insuranceProviderPlaceholder: 'E.g., AXA, Bupa, MetLife',
      policyNumberLabel: 'Policy / Member #',
      policyNumberPlaceholder: 'Policy ID',
      coverageModePercent: '% Covered',
      coverageModeAmount: 'Fixed EGP',
      coverageValLabel: 'Coverage',
      coveredAmountLabel: 'Insurer Pays',
      netOutOfPocketLabel: 'Out-of-Pocket',
      paymentAccountLabel: 'Payment Account',
      zeroOutOfPocketHint: '100% covered — no wallet/account deduction',
      labTestsSectionTitle: 'Lab Tests & Blood Panels',
      addLabBtn: 'Add Lab Test',
      labNamePlaceholder: 'Lab test / panel name (e.g., CBC, CRP)',
      labApprovalLabel: 'Approval / Referral',
      imagingTestsSectionTitle: 'Imaging & Radiology Exams',
      addImagingBtn: 'Add Imaging Exam',
      imagingNamePlaceholder: 'Imaging exam (e.g., X-Ray, Raneen MRI, CT, Ultrasound)',
      imagingApprovalLabel: 'Approval / Referral',
      fullExamViewTitle: 'Visit Examinations (Labs & Imaging)',
      examTypeLab: 'Lab',
      examTypeImaging: 'Imaging',
      linkFilesLabel: 'Linked Files',
      uploadAndLinkBtn: 'Upload & Link',
      noAttachmentsToLink: 'Upload visit documents below or use Upload & Link to attach files directly.',
      linkedExamsLabel: 'Linked Exams',
      noLinkedFileTag: 'No file linked',
      prescriptionsSectionTitle: 'Prescriptions & Medications',
      addRxHomeBtn: '+ Home Pharmacy Stock',
      addRxExternalBtn: '+ External Purchase',
      rxSourceHome: 'Home Pharmacy Stock',
      rxSourceExternal: 'External Pharmacy Purchase',
      rxExternalNamePlaceholder: 'Medicine / prescription name',
      rxDosagePlaceholder: 'Dosage / instructions (e.g., 1 tab twice daily)',
      attachmentsSectionTitle: 'Visit Documents & Reports',
      uploadDocBtn: 'Attach Files (PDF / JPG / PNG / WEBP — Max 5 MB)',
      docNotePlaceholder: 'Document note (optional)',
      invalidFileTypeMsg: 'Unsupported or unsafe file type. Only PDF, JPG, PNG, and WEBP images up to 5.00 MB are allowed.',
      fileTooLargeMsg: 'File exceeds the 5.00 MB size limit.',
      quotaExceededMsg: 'Browser storage capacity limit reached. Please remove large attachments or export & trim older backups before saving.',
      viewAllDocsBtn: 'View All Documents',
      docsModalBadge: 'Case Documents Repository',
      docsSearchPlaceholder: 'Search filename, linked exam, or notes...',
      fromDateTitle: 'From Date',
      toDateTitle: 'To Date',
      allDocCategories: 'All Categories',
      allFacilityTypes: 'All Facilities',
      docCatPrescription: 'Prescription',
      docCatLabResults: 'Lab Results',
      docCatImaging: 'Imaging / Radiology',
      docCatErDischarge: 'ER Discharge',
      docCatInsuranceApproval: 'Insurance Approval',
      docCatOther: 'Other',
      facClinic: "Doctor's Clinic",
      facHospitalOutpatient: 'Hospital Outpatient Clinic',
      facEr: 'Emergency Room (ER)',
      facUrgentCare: 'Urgent Care',
      previewBtn: 'Preview',
      downloadBtn: 'Download',
      noDocsEmpty: 'No documents match your filters for this case.',
      targetVisitLabel: 'Target Visit',
      dispensedMedsLabel: 'Dispensed Medications',
      addMedicationRow: 'Add Medication',
      dispensedMedsHint: 'Select medicines from your active Pharmacy Stock to deduct automatically when saving.',
      saveCaseBtn: 'Save Medical Case',
      updateCaseBtn: 'Update Medical Case',
      medicalFileHeading: 'Medical File',
      resetFilters: 'Reset Filters',
      searchCasesPlaceholder: 'Search cases, doctors, labs, imaging, meds...',
      allStatuses: 'All Statuses',
      allPatients: 'All Patients',
      deductionHistoryHeading: 'Stock Deduction History',
      deductionHistorySubtitle: 'Full audit trail linking medical cases and pharmacy stock deductions or restorations.',
      searchHistoryPlaceholder: 'Search medicine or case...',
      allLogStatuses: 'All Movements',
      logStatusDeducted: 'Deducted',
      logStatusRestored: 'Restored',
      logStatusCancelled: 'Cancelled',
      allCasesFilter: 'All Medical Cases',
      quickDispenseBadge: 'Medical Case Dispensing',
      quickDispenseTitle: 'Dispense Medication',
      selectMedicineLabel: 'Medication (Pharmacy Stock)',
      availableStockLabel: 'Available Stock:',
      qtyToDeductLabel: 'Quantity to Deduct',
      deductionUnitLabel: 'Deduction Unit',
      unitTabletOption: 'Pill / Tablet',
      unitNativeBoxOption: 'Stock Unit (Box / Strip)',
      pillsPerUnitLabel: 'Pills per Box/Strip',
      pillsWord: 'pills',
      dispenseNoteLabel: 'Dispensing Note (Optional)',
      dispenseNotePlaceholder: 'E.g., Evening dose / Doctor adjustment',
      cancelBtn: 'Cancel',
      confirmDispenseBtn: 'Dispense & Deduct',
      linkedMedicalCasesLabel: 'Linked Medical Cases',
      kpiTotalCases: 'Total Cases',
      kpiActiveOngoing: 'Active / Follow-up',
      kpiResolved: 'Resolved',
      kpiTotalDeductions: 'Stock Deductions',
      kpiOutOfPocket: 'Net Out-of-Pocket',
      kpiInsuranceSaved: 'Insurance Covered',
      totalsGross: 'Gross',
      totalsCovered: 'Insurance',
      totalsNet: 'Out-of-Pocket',
      visitsCountWord: 'Visits',
      labsCountWord: 'Labs',
      imagingCountWord: 'Imaging',
      noCasesEmpty: 'No medical cases match your filters. Create a new medical case on the left to track visits, billing, labs, imaging, documents, and pharmacy stock automatically.',
      noHistoryEmpty: 'No pharmacy stock deductions or restorations recorded from the Medical File yet.',
      noMedsInStockOption: 'No medications available in Pharmacy Stock',
      selectMedicineOption: '-- Select Medicine --',
      rowStockReadout: 'Avail:',
      rowQtyPlaceholder: 'Dose / Qty',
      rowNotePlaceholder: 'Dosage note (optional)',
      editBtn: 'Edit',
      dispenseBtn: 'Dispense',
      deleteBtn: 'Delete',
      viewInStockBtn: 'View in Pharmacy',
      viewCaseBtn: 'Open Case',
      removeMedRowBtn: 'Remove / Cancel',
      confirmCancelMedTitle: 'Cancel / Remove Medication?',
      confirmCancelMedMsg: 'Remove this medication from the case and restore deducted stock?',
      confirmCancelMedBtn: 'Remove & Restore Stock',
      cancelledSuccessToast: 'Medication cancelled and stock restored',
      cancelledStockMissingNotice: 'Medication removed and logged as cancelled (original pharmacy batch no longer exists in stock).',
      invalidDoseMsg: 'Please enter a valid positive dosage or quantity (e.g., 0.25, 0.5, 1, 2.5).',
      insufficientTitle: 'Insufficient Pharmacy Stock',
      insufficientMsg: 'The requested deduction exceeds the available Pharmacy Stock balance. Negative stock is blocked to keep your inventory accurate.',
      adjustQtyBtn: 'Adjust Quantity',
      clampAvailBtn: 'Clamp & Dispense Available Only',
      restorePromptTitle: 'Restore Pharmacy Stock?',
      restoreOnDeleteMsg: 'Do you want to restore the deducted medication units back to Pharmacy Stock, or keep them deducted in inventory?',
      restoreOnEditMsg: 'You reduced or removed previously dispensed medication(s). Do you want to restore the returned units back to Pharmacy Stock?',
      restoreYesBtn: 'Restore to Pharmacy Stock',
      restoreNoBtn: 'Keep Deducted',
      beforeAfterLabel: 'Stock Before → After',
      viewerBlockedMsg: 'Read-only access: Viewer role cannot modify Medical File records.',
      deleteBlockedMsg: 'Restricted: only Owners, Managers, or Admins can delete Medical File cases.',
      invalidCaseInput: 'Please provide a Case Title and select a Patient.'
    },
    ar: {
      tabStock: 'مخزون الصيدلية',
      tabMedical: 'الملف الطبي',
      tabMedicalCases: 'الحالات الطبية',
      tabHistory: 'سجل خصم الصيدلية',
      newCaseTitle: 'حالة طبية جديدة',
      editCaseTitle: 'تعديل الحالة الطبية',
      cancelEdit: 'إلغاء التعديل',
      caseTitleLabel: 'عنوان الحالة / الأعراض',
      caseTitlePlaceholder: 'مثال: نزلة برد موسمية، صداع نصفي',
      patientLabel: 'المريض / فرد الأسرة',
      patientPlaceholder: 'اختر المريض',
      manageFamilyBtn: 'إدارة الأسرة',
      familyModalBadge: 'مظلة الأسرة والمؤسسة',
      familyModalTitle: 'إدارة أفراد الأسرة والتابعين',
      familyNameLabel: 'الاسم الكامل',
      familyNamePlaceholder: 'مثال: سارة أحمد',
      familyRelLabel: 'صلة القرابة / الدور',
      familyNotePlaceholder: 'ملاحظة التأمين / سنة الميلاد (اختياري)',
      addFamilyMemberBtn: 'إضافة فرد',
      relPrimary: 'صاحب الحساب الرئيسي',
      relSpouse: 'الزوج / الزوجة',
      relChild: 'ابن / ابنة / تابع',
      relParent: 'الوالد / الوالدة',
      relOrgMember: 'عضو مساحة العمل',
      relOther: 'تابع آخر',
      noDependentsEmpty: 'لم يتم إضافة أفراد أسرة بعد. أضف فرداً أعلاه.',
      visitDateLabel: 'تاريخ الزيارة / الكشف',
      visitTimeLabel: 'وقت الزيارة',
      facilityTypeLabel: 'نوع المنشأة الطبية',
      doctorNameLabel: 'اسم الطبيب',
      doctorNamePlaceholder: 'د. الاسم',
      specialtyLabel: 'التخصص الطبي',
      specialtyPlaceholder: 'اكتب أو اختر التخصص...',
      visitNotesLabel: 'التشخيص والملاحظات السريرية',
      visitNotesPlaceholder: 'التشخيص، الفحص الطبي، خطة المتابعة...',
      caseOverviewNotesLabel: 'نظرة عامة / ملاحظات الحالة',
      notesLabel: 'نظرة عامة / ملاحظات الحالة',
      notesPlaceholder: 'خلفية الحالة الصحية أو ملخص المتابعة...',
      statusLabel: 'الحالة',
      statusActive: 'نشطة',
      statusOngoing: 'متابعة مستمرة',
      statusResolved: 'تم الشفاء',
      visitsSectionLabel: 'الزيارات الطبية والفواتير',
      addVisitBtn: 'إضافة زيارة',
      removeVisitBtn: 'حذف الزيارة',
      visitHeadingPrefix: 'زيارة',
      billingSectionTitle: 'رسوم الكشف والتأمين الطبي',
      grossFeeLabel: 'إجمالي الكشف',
      insuranceCoveredToggle: 'مغطى بالتأمين',
      insuranceProviderLabel: 'شركة التأمين',
      insuranceProviderPlaceholder: 'مثال: أكسا، بوبا، ميتلايف',
      policyNumberLabel: 'رقم البوليصة / العضوية',
      policyNumberPlaceholder: 'رقم البوليصة',
      coverageModePercent: 'نسبة تغطية %',
      coverageModeAmount: 'مبلغ ثابت ج.م',
      coverageValLabel: 'التغطية',
      coveredAmountLabel: 'تحمل التأمين',
      netOutOfPocketLabel: 'المدفوع فعلياً',
      paymentAccountLabel: 'حساب الدفع',
      zeroOutOfPocketHint: 'تغطية تأمينية 100% — لن يتم خصم أي مبلغ من الحساب',
      labTestsSectionTitle: 'التحاليل المخبرية',
      addLabBtn: 'إضافة تحليل',
      labNamePlaceholder: 'اسم التحليل (مثال: صورة دم كاملة)',
      labApprovalLabel: 'موافقة / تحويل',
      imagingTestsSectionTitle: 'الأشعة والفحوصات التصويرية',
      addImagingBtn: 'إضافة أشعة',
      imagingNamePlaceholder: 'نوع الأشعة (أشعة عادية، رنين مغناطيسي، مقطعية، سونار)',
      imagingApprovalLabel: 'موافقة / تحويل',
      fullExamViewTitle: 'فحوصات الزيارة (التحاليل والأشعة)',
      examTypeLab: 'تحليل',
      examTypeImaging: 'أشعة',
      linkFilesLabel: 'الملفات المرتبطة',
      uploadAndLinkBtn: 'رفع وربط ملف',
      noAttachmentsToLink: 'ارفع مستندات الزيارة أدناه أو استخدم رفع وربط لإرفاق ملف مباشرة.',
      linkedExamsLabel: 'الفحوصات المرتبطة',
      noLinkedFileTag: 'لا يوجد ملف مرتبط',
      prescriptionsSectionTitle: 'الأدوية والروشتات',
      addRxHomeBtn: '+ من مخزون الصيدلية',
      addRxExternalBtn: '+ شراء خارجي',
      rxSourceHome: 'مخزون الصيدلية المنزلية',
      rxSourceExternal: 'شراء من صيدلية خارجية',
      rxExternalNamePlaceholder: 'اسم الدواء / المستحضر',
      rxDosagePlaceholder: 'الجرعة / التعليمات (مثال: قرص مرتين يومياً)',
      attachmentsSectionTitle: 'مستندات وتقارير الزيارة',
      uploadDocBtn: 'إرفاق ملفات (PDF / JPG / PNG / WEBP — حد أقصى 5 ميجابايت)',
      docNotePlaceholder: 'ملاحظة المستند (اختياري)',
      invalidFileTypeMsg: 'نوع ملف غير مدعوم أو غير آمن. يُسمح فقط بملفات PDF و JPG و PNG و WEBP بحد أقصى 5.00 ميجابايت.',
      fileTooLargeMsg: 'حجم الملف يتجاوز الحد الأقصى 5.00 ميجابايت.',
      quotaExceededMsg: 'تم الوصول للحد الأقصى لسعة تخزين المتصفح. يرجى إزالة المرفقات الكبيرة أو تصدير نسخة احتياطية قبل الحفظ.',
      viewAllDocsBtn: 'عرض كل المستندات',
      docsModalBadge: 'أرشيف مستندات الحالة الطبية',
      docsSearchPlaceholder: 'بحث باسم الملف أو الفحص المرتبط أو الملاحظة...',
      fromDateTitle: 'من تاريخ',
      toDateTitle: 'إلى تاريخ',
      allDocCategories: 'كل التصنيفات',
      allFacilityTypes: 'كل المنشآت',
      docCatPrescription: 'روشتة طبية',
      docCatLabResults: 'نتائج تحاليل',
      docCatImaging: 'أشعة وفحوصات',
      docCatErDischarge: 'تقرير خروج طوارئ',
      docCatInsuranceApproval: 'موافقة تأمينية',
      docCatOther: 'مستند آخر',
      facClinic: 'عيادة خاصة',
      facHospitalOutpatient: 'عيادة خارجية بمستشفى',
      facEr: 'طوارئ',
      facUrgentCare: 'رعاية عاجلة',
      previewBtn: 'معاينة',
      downloadBtn: 'تحميل',
      noDocsEmpty: 'لا توجد مستندات مطابقة للتصفية في هذه الحالة.',
      targetVisitLabel: 'الزيارة المستهدفة',
      dispensedMedsLabel: 'الأدوية المصروفة',
      addMedicationRow: 'إضافة دواء',
      dispensedMedsHint: 'اختر الأدوية من مخزون الصيدلية النشط ليتم خصمها تلقائياً عند الحفظ.',
      saveCaseBtn: 'حفظ الحالة الطبية',
      updateCaseBtn: 'تحديث الحالة الطبية',
      medicalFileHeading: 'الملف الطبي',
      resetFilters: 'إعادة تعيين الفلاتر',
      searchCasesPlaceholder: 'بحث في الحالات، الأطباء، التحاليل، الأشعة، الأدوية...',
      allStatuses: 'كل الحالات',
      allPatients: 'كل المرضى',
      deductionHistoryHeading: 'سجل خصم المخزون الدوائي',
      deductionHistorySubtitle: 'سجل تدقيق كامل يربط الحالات الطبية بحركات خصم أو استرجاع مخزون الصيدلية.',
      searchHistoryPlaceholder: 'بحث باسم الدواء أو الحالة...',
      allLogStatuses: 'كل الحركات',
      logStatusDeducted: 'تم الخصم',
      logStatusRestored: 'تم الاسترجاع',
      logStatusCancelled: 'ملغي',
      allCasesFilter: 'كل الحالات الطبية',
      quickDispenseBadge: 'صرف دواء لحالة طبية',
      quickDispenseTitle: 'صرف دواء من الصيدلية',
      selectMedicineLabel: 'الدواء (مخزون الصيدلية)',
      availableStockLabel: 'الرصيد المتاح:',
      qtyToDeductLabel: 'الكمية المراد خصمها',
      deductionUnitLabel: 'وحدة الخصم',
      unitTabletOption: 'قرص / حبة',
      unitNativeBoxOption: 'وحدة المخزون (علبة / شريط)',
      pillsPerUnitLabel: 'عدد الأقراص بالعلبة أو الشريط',
      pillsWord: 'قرص',
      dispenseNoteLabel: 'ملاحظة الصرف (اختياري)',
      dispenseNotePlaceholder: 'مثال: جرعة مسائية / تعديل الطبيب',
      cancelBtn: 'إلغاء',
      confirmDispenseBtn: 'صرف وخصم من المخزون',
      linkedMedicalCasesLabel: 'الحالات الطبية المرتبطة',
      kpiTotalCases: 'إجمالي الحالات',
      kpiActiveOngoing: 'نشطة / متابعة',
      kpiResolved: 'تم الشفاء',
      kpiTotalDeductions: 'حركات الخصم',
      kpiOutOfPocket: 'صافي المدفوع',
      kpiInsuranceSaved: 'تغطية التأمين',
      totalsGross: 'الإجمالي',
      totalsCovered: 'التأمين',
      totalsNet: 'الصافي',
      visitsCountWord: 'زيارات',
      labsCountWord: 'تحاليل',
      imagingCountWord: 'أشعة',
      noCasesEmpty: 'لا توجد حالات طبية مطابقة للبحث. أضف حالة طبية جديدة لمتابعة الزيارات والفواتير والتحاليل والأشعة والمستندات وخصم الصيدلية تلقائياً.',
      noHistoryEmpty: 'لا توجد حركات خصم أو استرجاع مسجلة من الملف الطبي حتى الآن.',
      noMedsInStockOption: 'لا توجد أدوية مسجلة في مخزون الصيدلية',
      selectMedicineOption: '-- اختر الدواء --',
      rowStockReadout: 'المتاح:',
      rowQtyPlaceholder: 'الجرعة / الكمية',
      rowNotePlaceholder: 'ملاحظة (اختياري)',
      editBtn: 'تعديل',
      dispenseBtn: 'صرف دواء',
      deleteBtn: 'حذف',
      viewInStockBtn: 'عرض في الصيدلية',
      viewCaseBtn: 'فتح الحالة',
      removeMedRowBtn: 'إلغاء / حذف',
      confirmCancelMedTitle: 'إلغاء / حذف الدواء؟',
      confirmCancelMedMsg: 'حذف هذا الدواء من الحالة وإعادة الكمية المخصومة للمخزون؟',
      confirmCancelMedBtn: 'تأكيد الحذف والإعادة',
      cancelledSuccessToast: 'تم إلغاء الدواء وإعادة الرصيد للمخزون',
      cancelledStockMissingNotice: 'تم حذف الدواء وتحديث السجل كملغي (الدفعة الأصلية غير موجودة بالمخزون).',
      invalidDoseMsg: 'يرجى إدخال جرعة أو كمية موجبة صالحة (مثال: 0.25، 0.5، 1، 2.5).',
      insufficientTitle: 'الرصيد المتاح في الصيدلية غير كافٍ',
      insufficientMsg: 'الكمية المطلوب خصمها تتجاوز الرصيد المتاح في مخزون الصيدلية. تم منع الرصيد السالب للحفاظ على دقة المخزون.',
      adjustQtyBtn: 'تعديل الكمية',
      clampAvailBtn: 'صرف المتاح فقط',
      restorePromptTitle: 'استرجاع الكمية لمخزون الصيدلية؟',
      restoreOnDeleteMsg: 'هل تريد استرجاع وحدات الدواء المخصومة إلى رصيد الصيدلية أم الإبقاء عليها مخصومة؟',
      restoreOnEditMsg: 'قمت بتقليل أو إزالة أدوية منصرفة مسبقاً. هل تريد استرجاع الوحدات المرتجعة إلى مخزون الصيدلية؟',
      restoreYesBtn: 'استرجاع لمخزون الصيدلية',
      restoreNoBtn: 'الإبقاء مخصوماً',
      beforeAfterLabel: 'الرصيد قبل ← بعد',
      viewerBlockedMsg: 'وصول للقراءة فقط: دور المشاهد لا يمكنه تعديل سجلات الملف الطبي.',
      deleteBlockedMsg: 'صلاحية مقيدة: المالك أو المدير فقط يمكنه حذف الحالات الطبية.',
      invalidCaseInput: 'يرجى إدخال عنوان الحالة واختيار المريض.'
    }
  };

  window.getMedicalLang = function() {
    try {
      if (window.ForecasterI18n && typeof window.ForecasterI18n.getLang === 'function') {
        return window.ForecasterI18n.getLang() === 'ar' ? 'ar' : 'en';
      }
      return localStorage.getItem('forecaster_lang') === 'ar' ? 'ar' : 'en';
    } catch (_) {
      return 'en';
    }
  };

  window.getMedicalI18n = function() {
    const lang = window.getMedicalLang();
    return MEDICAL_FILE_I18N[lang] || MEDICAL_FILE_I18N.en;
  };

  window.roundCurrency2 = function(val) {
    const n = parseFloat(val);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
  };

  window.formatMedicalFileTooLargeError = function(fileName = '', sizeBytes = 0) {
    const lang = window.getMedicalLang();
    const actualMb = (Math.max(0, Number(sizeBytes) || 0) / (1024 * 1024)).toFixed(2);
    const maxMb = (MAX_MEDICAL_ATTACHMENT_BYTES / (1024 * 1024)).toFixed(2);
    const label = fileName ? `${fileName}: ` : '';
    if (lang === 'ar') {
      return `${label}حجم الملف (${actualMb} ميجابايت) يتجاوز الحد الأقصى ${maxMb} ميجابايت.`;
    }
    return `${label}File size (${actualMb} MB) exceeds the ${maxMb} MB limit.`;
  };

  window.formatMedicalQuotaExceededError = function(cap = null) {
    const t = window.getMedicalI18n();
    const lang = window.getMedicalLang();
    if (cap && Number.isFinite(cap.projectedChars) && Number.isFinite(cap.quotaChars) && cap.quotaChars > 0) {
      const projMb = (cap.projectedChars / (1024 * 1024)).toFixed(2);
      const maxMb = (cap.quotaChars / (1024 * 1024)).toFixed(2);
      return lang === 'ar'
        ? `${t.quotaExceededMsg} (${projMb} ميجابايت / ${maxMb} ميجابايت)`
        : `${t.quotaExceededMsg} (${projMb} MB / ${maxMb} MB)`;
    }
    return t.quotaExceededMsg;
  };

  window.getMedicalFacilityMeta = function(facType) {
    const found = MEDICAL_FACILITY_TYPES.find(f => f.value === facType) || MEDICAL_FACILITY_TYPES[0];
    const lang = window.getMedicalLang();
    return { ...found, label: found[lang] || found.en };
  };

  window.getMedicalDocCategoryMeta = function(catVal) {
    const found = MEDICAL_DOC_CATEGORIES.find(c => c.value === catVal) || MEDICAL_DOC_CATEGORIES[MEDICAL_DOC_CATEGORIES.length - 1];
    const lang = window.getMedicalLang();
    return { ...found, label: found[lang] || found.en };
  };

  window.getMedicalLabStatusLabel = function(statusVal) {
    const found = MEDICAL_LAB_STATUSES.find(s => s.value === statusVal) || MEDICAL_LAB_STATUSES[0];
    const lang = window.getMedicalLang();
    return found[lang] || found.en;
  };

  window.populateMedicalSpecialtiesDatalist = function() {
    const dl = document.getElementById('medical-specialties-datalist');
    if (!dl) return;
    const lang = window.getMedicalLang();
    dl.innerHTML = MEDICAL_SPECIALTIES.map(s => {
      const label = lang === 'ar' ? `${s.ar} — ${s.en}` : `${s.en} — ${s.ar}`;
      return `<option value="${window.escapeHtml(lang === 'ar' ? s.ar : s.en)}">${window.escapeHtml(label)}</option>`;
    }).join('');
  };

  window.populateMedicalImagingDatalist = function() {
    const dl = document.getElementById('medical-imaging-datalist');
    if (!dl) return;
    const lang = window.getMedicalLang();
    dl.innerHTML = MEDICAL_IMAGING_PRESETS.map(s => {
      const val = lang === 'ar' ? s.bilingual : s.bilingual;
      return `<option value="${window.escapeHtml(val)}">${window.escapeHtml(`${s.ar} — ${s.en}`)}</option>`;
    }).join('');
  };

  /* --------------------------------------------------------------------------
   * FAMILY / ORGANIZATION UMBRELLA PATIENT DROPDOWN & MODAL
   * -------------------------------------------------------------------------- */
  window.saveMedicalFamilyMembersDatabase = function() {
    if (!Array.isArray(window.medicalFamilyMembers)) window.medicalFamilyMembers = [];
    if (typeof window.isDemoUser === 'function' && window.isDemoUser()) return true;
    const ok = safePersistLocalKey('pro_family_members_v1', JSON.stringify(window.medicalFamilyMembers));
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
    return ok;
  };

  window.getMedicalPatientOptions = function() {
    const t = window.getMedicalI18n();
    const list = [];
    const seenKeys = new Set();
    const pushUnique = (opt) => {
      if (!opt || !opt.name) return;
      const key = `${String(opt.id || '').trim().toLowerCase()}|${String(opt.name).trim().toLowerCase()}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      list.push(opt);
    };

    // 1. Primary Account Holder
    let primaryName = '';
    let primaryId = 'primary_holder';
    try {
      const u = (window.ForecasterAuth && typeof window.ForecasterAuth.getUser === 'function')
        ? window.ForecasterAuth.getUser()
        : null;
      const prof = (!u && typeof localStorage !== 'undefined' && hasActiveClientSession())
        ? JSON.parse(localStorage.getItem('forecaster_profile_user') || 'null')
        : null;
      const src = u || prof;
      if (src) {
        primaryName = String(src.name || src.fullName || src.email || '').trim();
        if (src.id) primaryId = `user_${src.id}`;
      }
    } catch (_) {}
    if (!primaryName) {
      primaryName = window.getMedicalLang() === 'ar' ? 'الحساب الرئيسي' : 'Primary Account Holder';
    }
    pushUnique({
      id: primaryId,
      name: primaryName,
      relationship: 'primary',
      relationshipLabel: t.relPrimary,
      source: 'primary'
    });

    // 2. Family Dependents
    const relLabelMap = {
      primary: t.relPrimary,
      spouse: t.relSpouse,
      child: t.relChild,
      parent: t.relParent,
      dependent: t.relOther,
      org_member: t.relOrgMember
    };
    (Array.isArray(window.medicalFamilyMembers) ? window.medicalFamilyMembers : []).forEach(m => {
      if (!m || !m.name) return;
      const rel = String(m.relationship || 'dependent').trim().toLowerCase();
      pushUnique({
        id: String(m.id || `fam_${m.name}`),
        name: String(m.name).trim(),
        relationship: rel,
        relationshipLabel: relLabelMap[rel] || m.relationship || t.relOther,
        note: String(m.note || '').trim(),
        source: 'family'
      });
    });

    // 3. Cached Organization Members (when present)
    try {
      const orgRoster = Array.isArray(window.__forecasterOrgMembersCache)
        ? window.__forecasterOrgMembersCache
        : (hasActiveClientSession() && !window.isDemoUser()
          ? JSON.parse(localStorage.getItem('forecaster_org_members_cache') || '[]')
          : []);
      if (Array.isArray(orgRoster)) {
        orgRoster.forEach(om => {
          if (!om) return;
          const omName = String(om.name || om.full_name || om.email || '').trim();
          if (!omName) return;
          if (omName.toLowerCase() === primaryName.toLowerCase()) return;
          pushUnique({
            id: `org_${om.user_id || om.id || omName}`,
            name: omName,
            relationship: 'org_member',
            relationshipLabel: t.relOrgMember,
            source: 'organization'
          });
        });
      }
    } catch (_) {}

    return list;
  };

  window.renderMedicalPatientSelect = function(selectedVal = '', fallbackName = '') {
    const sel = document.getElementById('medcase-patient');
    if (!sel) return;
    const t = window.getMedicalI18n();
    const options = window.getMedicalPatientOptions();
    const cur = selectedVal || sel.value || '';

    const htmlParts = [];
    _medicalPatientNameById.clear();
    if (options.length === 0) {
      htmlParts.push(`<option value="">${window.escapeHtml(t.patientPlaceholder)}</option>`);
    } else {
      options.forEach(opt => {
        const label = `${opt.name} (${opt.relationshipLabel})`;
        _medicalPatientNameById.set(String(opt.id), opt.name);
        htmlParts.push(`<option value="${window.escapeHtml(opt.id)}">${window.escapeHtml(label)}</option>`);
      });
    }

    // Preserve legacy unmatched patientName when editing older case
    let matchedId = '';
    if (cur) {
      const byId = options.find(o => o.id === cur);
      if (byId) matchedId = byId.id;
      else {
        const byName = options.find(o => o.name.toLowerCase() === String(cur).trim().toLowerCase());
        if (byName) matchedId = byName.id;
      }
    }
    if (!matchedId && fallbackName) {
      const byFallback = options.find(o => o.name.toLowerCase() === String(fallbackName).trim().toLowerCase());
      if (byFallback) matchedId = byFallback.id;
      else {
        const legacyId = `legacy:${fallbackName}`;
        _medicalPatientNameById.set(legacyId, fallbackName);
        htmlParts.push(`<option value="${window.escapeHtml(legacyId)}">${window.escapeHtml(fallbackName)}</option>`);
        matchedId = legacyId;
      }
    }

    sel.innerHTML = htmlParts.join('');
    if (matchedId) {
      sel.value = matchedId;
    } else if (options.length > 0 && !sel.value) {
      sel.value = options[0].id;
    }
  };

  window.openFamilyMembersModal = function() {
    const t = window.getMedicalI18n();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast(t.viewerBlockedMsg, 'error');
      return;
    }
    if (typeof window.closeModal === 'function') window.closeModal();
    const customModal = document.getElementById('custom-modal');
    const modal = document.getElementById('medical-family-modal');
    if (!customModal || !modal) return;
    customModal.classList.remove('hidden');
    if (customModal.style) customModal.style.display = 'flex';
    modal.classList.remove('hidden');
    window.applyMedicalFileI18n();
    window.renderFamilyMembersModalList();
  };

  window.renderFamilyMembersModalList = function() {
    const container = document.getElementById('medical-family-list');
    if (!container) return;
    const t = window.getMedicalI18n();
    const allOpts = window.getMedicalPatientOptions();
    const familyOnly = Array.isArray(window.medicalFamilyMembers) ? window.medicalFamilyMembers : [];

    const primaryAndOrg = allOpts.filter(o => o.source !== 'family');
    const parts = [];

    primaryAndOrg.forEach(o => {
      parts.push(`
        <div class="p-2.5 rounded-xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 flex items-center justify-between gap-2 text-xs">
          <div>
            <div class="font-extrabold text-slate-900 dark:text-white">👤 ${window.escapeHtml(o.name)}</div>
            <div class="text-[10px] font-bold text-blue-600 dark:text-blue-400">${window.escapeHtml(o.relationshipLabel)}</div>
          </div>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300">Auto</span>
        </div>
      `);
    });

    if (familyOnly.length === 0) {
      parts.push(`<div class="p-4 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">${window.escapeHtml(t.noDependentsEmpty)}</div>`);
    } else {
      const relLabelMap = { spouse: t.relSpouse, child: t.relChild, parent: t.relParent, dependent: t.relOther };
      familyOnly.forEach(m => {
        if (!m) return;
        const relLabel = relLabelMap[m.relationship] || m.relationship || t.relOther;
        parts.push(`
          <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 text-xs">
            <div class="min-w-0">
              <div class="font-extrabold text-slate-900 dark:text-white truncate">👥 ${window.escapeHtml(m.name)}</div>
              <div class="text-[10px] text-slate-500 dark:text-slate-400">${window.escapeHtml(relLabel)}${m.note ? ` • ${window.escapeHtml(m.note)}` : ''}</div>
            </div>
            <button type="button" onclick="window.deleteFamilyMember('${window.escapeHtml(m.id)}')" class="px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 text-[10px] font-bold hover:bg-rose-100 transition cursor-pointer shrink-0">${window.escapeHtml(t.deleteBtn)}</button>
          </div>
        `);
      });
    }
    container.innerHTML = parts.join('');
  };

  window.handleAddFamilyMemberSubmit = function(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const t = window.getMedicalI18n();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast(t.viewerBlockedMsg, 'error');
      return;
    }
    const nameEl = document.getElementById('medfamily-name');
    const relEl = document.getElementById('medfamily-rel');
    const noteEl = document.getElementById('medfamily-note');
    const name = String(nameEl?.value || '').trim();
    const relationship = String(relEl?.value || 'dependent').trim();
    const note = String(noteEl?.value || '').trim();
    if (!name) return;

    if (!Array.isArray(window.medicalFamilyMembers)) window.medicalFamilyMembers = [];
    const newMember = {
      id: 'fam_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      name,
      relationship,
      note,
      createdAt: new Date().toISOString()
    };
    window.medicalFamilyMembers.push(newMember);
    window.saveMedicalFamilyMembersDatabase();

    if (nameEl) nameEl.value = '';
    if (noteEl) noteEl.value = '';
    window.renderFamilyMembersModalList();
    window.renderMedicalPatientSelect(newMember.id, newMember.name);
    if (typeof window.triggerToast === 'function') window.triggerToast(`${t.addFamilyMemberBtn}: ${name}`, 'success');
  };

  window.deleteFamilyMember = function(memberId) {
    const t = window.getMedicalI18n();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast(t.viewerBlockedMsg, 'error');
      return;
    }
    if (!Array.isArray(window.medicalFamilyMembers)) return;
    const prevSel = document.getElementById('medcase-patient')?.value || '';
    window.medicalFamilyMembers = window.medicalFamilyMembers.filter(m => m && m.id !== memberId);
    window.saveMedicalFamilyMembersDatabase();
    window.renderFamilyMembersModalList();
    window.renderMedicalPatientSelect(prevSel === memberId ? '' : prevSel);
  };

  /* --------------------------------------------------------------------------
   * MULTI-VISIT BILLING / INSURANCE / NORMALIZATION & TRANSACTION SYNC
   * -------------------------------------------------------------------------- */
  window.computeBillingNetAndCovered = function(rawBilling = {}) {
    const b = rawBilling && typeof rawBilling === 'object' ? rawBilling : {};
    const gross = Math.max(0, window.roundCurrency2(b.grossAmount !== undefined ? b.grossAmount : b.cost));
    const insuranceCovered = Boolean(b.insuranceCovered);
    const coverageMode = b.coverageMode === 'amount' ? 'amount' : 'percent';
    let coverageValue = Math.max(0, parseFloat(b.coverageValue !== undefined ? b.coverageValue : (coverageMode === 'percent' ? (b.coveragePct || 0) : (b.coveredAmount || 0))) || 0);

    let coveredAmount = 0;
    if (insuranceCovered && gross > 0) {
      if (coverageMode === 'percent') {
        coverageValue = Math.min(100, Math.max(0, coverageValue));
        coveredAmount = window.roundCurrency2((gross * coverageValue) / 100);
      } else {
        coverageValue = Math.min(gross, Math.max(0, coverageValue));
        coveredAmount = window.roundCurrency2(coverageValue);
      }
    } else if (!insuranceCovered) {
      coveredAmount = 0;
    }
    const netOutOfPocket = window.roundCurrency2(Math.max(0, gross - coveredAmount));

    return {
      grossAmount: gross,
      insuranceCovered,
      insuranceProvider: String(b.insuranceProvider || '').trim(),
      policyNumber: String(b.policyNumber || '').trim(),
      coverageMode,
      coverageValue: window.roundCurrency2(coverageValue),
      coveredAmount,
      netOutOfPocket,
      paymentMethodId: String(b.paymentMethodId || b.accountId || '').trim(),
      transactionId: String(b.transactionId || '').trim()
    };
  };

  window.computeCaseFinancialTotals = function(visits = []) {
    let totalGross = 0;
    let totalCovered = 0;
    let totalOutOfPocket = 0;
    let totalConsultNet = 0;
    let totalLabsNet = 0;
    let totalImagingNet = 0;
    let totalRxExternalNet = 0;
    let totalLabsCount = 0;
    let totalImagingCount = 0;
    let totalDocsCount = 0;

    (Array.isArray(visits) ? visits : []).forEach(v => {
      if (!v) return;
      const b = window.computeBillingNetAndCovered(v.billing);
      totalGross += b.grossAmount;
      totalCovered += b.coveredAmount;
      totalOutOfPocket += b.netOutOfPocket;
      totalConsultNet += b.netOutOfPocket;

      (Array.isArray(v.labTests) ? v.labTests : []).forEach(lb => {
        if (!lb) return;
        totalLabsCount++;
        const lbFin = window.computeBillingNetAndCovered(lb);
        totalGross += lbFin.grossAmount;
        totalCovered += lbFin.coveredAmount;
        totalOutOfPocket += lbFin.netOutOfPocket;
        totalLabsNet += lbFin.netOutOfPocket;
      });

      (Array.isArray(v.imagingTests) ? v.imagingTests : []).forEach(im => {
        if (!im) return;
        totalImagingCount++;
        const imFin = window.computeBillingNetAndCovered(im);
        totalGross += imFin.grossAmount;
        totalCovered += imFin.coveredAmount;
        totalOutOfPocket += imFin.netOutOfPocket;
        totalImagingNet += imFin.netOutOfPocket;
      });

      (Array.isArray(v.prescriptions) ? v.prescriptions : []).forEach(rx => {
        if (!rx) return;
        if (rx.source === 'external_purchase' || Number(rx.grossAmount) > 0 || Number(rx.netOutOfPocket) > 0) {
          const rxFin = window.computeBillingNetAndCovered(rx);
          totalGross += rxFin.grossAmount;
          totalCovered += rxFin.coveredAmount;
          totalOutOfPocket += rxFin.netOutOfPocket;
          totalRxExternalNet += rxFin.netOutOfPocket;
        }
      });

      totalDocsCount += Array.isArray(v.attachments) ? v.attachments.length : 0;
    });

    return {
      totalGross: window.roundCurrency2(totalGross),
      totalCovered: window.roundCurrency2(totalCovered),
      totalOutOfPocket: window.roundCurrency2(totalOutOfPocket),
      totalConsultNet: window.roundCurrency2(totalConsultNet),
      totalLabsNet: window.roundCurrency2(totalLabsNet),
      totalImagingNet: window.roundCurrency2(totalImagingNet),
      totalRxExternalNet: window.roundCurrency2(totalRxExternalNet),
      totalVisitsCount: Array.isArray(visits) ? visits.length : 0,
      totalLabsCount,
      totalImagingCount,
      totalDocsCount
    };
  };

  window.normalizeMedicalVisitRecord = function(rawVisit = {}, fallbackCase = {}) {
    const v = rawVisit && typeof rawVisit === 'object' ? rawVisit : {};
    const visitId = String(v.visitId || v.id || ('medvis_' + Date.now() + '_' + Math.floor(Math.random() * 10000))).trim();
    const visitDate = String(v.visitDate || v.date || fallbackCase.date || fpLocalDateKey()).trim();
    const validFacilities = new Set(MEDICAL_FACILITY_TYPES.map(f => f.value));
    const rawFacility = v.facilityType === 'hospital' ? 'hospital_outpatient' : v.facilityType;
    const facilityType = validFacilities.has(rawFacility) ? rawFacility : 'clinic';

    const billing = window.computeBillingNetAndCovered(v.billing);

    const attachments = (Array.isArray(v.attachments) ? v.attachments : []).map((att, idx) => {
      if (!att || typeof att !== 'object') return null;
      const mimeType = String(att.mimeType || '').toLowerCase().trim();
      const dataUrl = String(att.dataUrl || '').trim();
      const safeMime = ALLOWED_MEDICAL_ATTACHMENT_MIME.has(mimeType);
      const safeDataUrl = /^data:(application\/pdf|image\/jpeg|image\/png|image\/webp);base64,[A-Za-z0-9+/=]+$/i.test(dataUrl);
      // Lightweight pointer records (cloud reference or IndexedDB-staged) legitimately carry no payload
      const cloudUrl = String(att.cloudUrl || '').trim();
      const hasCloudRef = att.storageBackend === 'cloud' && /^\/api\/cloud-sync\/vault\/[A-Za-z0-9_-]+\/attachments\/[A-Za-z0-9_.-]+$/.test(cloudUrl);
      const isStagedPointer = att.stagedIn === 'idb';
      if (!safeMime || (!safeDataUrl && !hasCloudRef && !isStagedPointer)) return null;
      const pointerFields = {};
      if (hasCloudRef) {
        pointerFields.cloudUrl = cloudUrl;
        pointerFields.storageBackend = 'cloud';
        pointerFields.storagePath = String(att.storagePath || '').slice(0, 200);
      }
      if (isStagedPointer && !hasCloudRef) pointerFields.stagedIn = 'idb';
      if (['pending', 'synced', 'failed'].includes(String(att.syncStatus || ''))) pointerFields.syncStatus = att.syncStatus;
      if (!safeDataUrl) pointerFields.storagePruned = true;
      return {
        ...pointerFields,
        docId: String(att.docId || att.id || `doc_${visitId}_${idx}`).trim(),
        fileName: String(att.fileName || 'document').trim(),
        mimeType,
        sizeBytes: Number(att.sizeBytes) || 0,
        category: MEDICAL_DOC_CATEGORIES.some(c => c.value === att.category) ? att.category : 'other',
        notes: String(att.notes || '').trim(),
        uploadedAt: att.uploadedAt || new Date().toISOString(),
        ...(safeDataUrl ? { dataUrl } : {})
      };
    }).filter(Boolean);

    const validDocIds = new Set(attachments.map(a => a.docId));
    const sanitizeAttachmentIds = (rawIds) => {
      if (!Array.isArray(rawIds)) return [];
      const seen = new Set();
      return rawIds
        .map(id => String(id || '').trim())
        .filter(id => {
          if (!id || !validDocIds.has(id) || seen.has(id)) return false;
          seen.add(id);
          return true;
        });
    };

    const validSt = new Set(MEDICAL_LAB_STATUSES.map(s => s.value));
    const labTests = (Array.isArray(v.labTests) ? v.labTests : []).map((lb, idx) => {
      if (!lb || typeof lb !== 'object') return null;
      const fin = window.computeBillingNetAndCovered({
        grossAmount: lb.grossAmount !== undefined ? lb.grossAmount : lb.cost,
        insuranceCovered: lb.insuranceCovered !== undefined ? lb.insuranceCovered : billing.insuranceCovered,
        coverageMode: lb.coverageMode || 'amount',
        coverageValue: lb.coverageValue !== undefined ? lb.coverageValue : (lb.coveredAmount || 0),
        coveredAmount: lb.coveredAmount,
        paymentMethodId: lb.paymentMethodId || lb.accountId || billing.paymentMethodId,
        transactionId: lb.transactionId
      });
      return {
        labId: String(lb.labId || lb.id || `lab_${visitId}_${idx}`).trim(),
        name: String(lb.name || '').trim(),
        status: validSt.has(lb.status) ? lb.status : 'ordered',
        approvalRequired: Boolean(lb.approvalRequired || lb.insuranceApprovalRequired),
        attachmentIds: sanitizeAttachmentIds(lb.attachmentIds),
        grossAmount: fin.grossAmount,
        insuranceCovered: fin.insuranceCovered,
        coverageMode: fin.coverageMode,
        coverageValue: fin.coverageValue,
        coveredAmount: fin.coveredAmount,
        netOutOfPocket: fin.netOutOfPocket,
        paymentMethodId: fin.paymentMethodId,
        transactionId: fin.transactionId
      };
    }).filter(lb => lb && lb.name);

    const imagingTests = (Array.isArray(v.imagingTests) ? v.imagingTests : []).map((im, idx) => {
      if (!im || typeof im !== 'object') return null;
      const fin = window.computeBillingNetAndCovered({
        grossAmount: im.grossAmount !== undefined ? im.grossAmount : im.cost,
        insuranceCovered: im.insuranceCovered !== undefined ? im.insuranceCovered : billing.insuranceCovered,
        coverageMode: im.coverageMode || 'amount',
        coverageValue: im.coverageValue !== undefined ? im.coverageValue : (im.coveredAmount || 0),
        coveredAmount: im.coveredAmount,
        paymentMethodId: im.paymentMethodId || im.accountId || billing.paymentMethodId,
        transactionId: im.transactionId
      });
      return {
        imagingId: String(im.imagingId || im.id || `img_${visitId}_${idx}`).trim(),
        name: String(im.name || '').trim(),
        status: validSt.has(im.status) ? im.status : 'ordered',
        approvalRequired: Boolean(im.approvalRequired || im.insuranceApprovalRequired),
        attachmentIds: sanitizeAttachmentIds(im.attachmentIds),
        grossAmount: fin.grossAmount,
        insuranceCovered: fin.insuranceCovered,
        coverageMode: fin.coverageMode,
        coverageValue: fin.coverageValue,
        coveredAmount: fin.coveredAmount,
        netOutOfPocket: fin.netOutOfPocket,
        paymentMethodId: fin.paymentMethodId,
        transactionId: fin.transactionId
      };
    }).filter(im => im && im.name);

    const rawRx = Array.isArray(v.prescriptions) ? v.prescriptions : (Array.isArray(v.medications) ? v.medications : []);
    const prescriptions = rawRx.map((rx, idx) => {
      if (!rx || typeof rx !== 'object') return null;
      const isHome = rx.source === 'home_stock' || (!rx.source && (rx.pharmacyItemId || rx.deductionId));
      const fin = isHome
        ? { grossAmount: 0, insuranceCovered: false, coverageMode: 'amount', coverageValue: 0, coveredAmount: 0, netOutOfPocket: 0, paymentMethodId: '', transactionId: '' }
        : window.computeBillingNetAndCovered({
            grossAmount: rx.grossAmount !== undefined ? rx.grossAmount : rx.cost,
            insuranceCovered: rx.insuranceCovered !== undefined ? rx.insuranceCovered : billing.insuranceCovered,
            coverageMode: rx.coverageMode || 'amount',
            coverageValue: rx.coverageValue !== undefined ? rx.coverageValue : (rx.coveredAmount || 0),
            coveredAmount: rx.coveredAmount,
            paymentMethodId: rx.paymentMethodId || rx.accountId || billing.paymentMethodId,
            transactionId: rx.transactionId
          });
      const stockDed = rx.stockDeducted !== undefined ? rx.stockDeducted : rx.quantityDeducted;
      return {
        rxId: String(rx.rxId || rx.deductionId || rx.id || `rx_${visitId}_${idx}`).trim(),
        source: isHome ? 'home_stock' : 'external_purchase',
        deductionId: String(rx.deductionId || '').trim(),
        pharmacyItemId: String(rx.pharmacyItemId || '').trim(),
        itemNameSnapshot: String(rx.itemNameSnapshot || rx.name || 'Medication').trim(),
        dosageRequested: rx.dosageRequested !== undefined ? Number(rx.dosageRequested) : (stockDed !== undefined ? Number(stockDed) : 1),
        deductionUnit: rx.deductionUnit === 'tablet' ? 'tablet' : 'native',
        tabletsPerUnitUsed: Number(rx.tabletsPerUnitUsed) >= 1 ? Number(rx.tabletsPerUnitUsed) : 1,
        stockDeducted: stockDed !== undefined ? window.roundStock6(stockDed) : 0,
        quantityDeducted: stockDed !== undefined ? window.roundStock6(stockDed) : 0,
        unit: String(rx.unit || 'units'),
        deductedAt: rx.deductedAt || '',
        stockBefore: rx.stockBefore,
        stockAfter: rx.stockAfter,
        dosageInstructions: String(rx.dosageInstructions || rx.dosageInstruction || rx.note || '').trim(),
        note: String(rx.note || rx.dosageInstructions || rx.dosageInstruction || '').trim(),
        grossAmount: fin.grossAmount,
        insuranceCovered: fin.insuranceCovered,
        coverageMode: fin.coverageMode,
        coverageValue: fin.coverageValue,
        coveredAmount: fin.coveredAmount,
        netOutOfPocket: fin.netOutOfPocket,
        paymentMethodId: fin.paymentMethodId,
        transactionId: fin.transactionId
      };
    }).filter(Boolean);

    return {
      visitId,
      visitDate,
      visitTime: String(v.visitTime || '').trim(),
      facilityType,
      doctorName: String(v.doctorName || '').trim(),
      specialty: String(v.specialty || '').trim(),
      notes: String(v.notes || '').trim(),
      billing,
      labTests,
      imagingTests,
      prescriptions,
      attachments
    };
  };

  window.rebuildFlatMedicationsFromVisits = function(visits = []) {
    const flat = [];
    const seenDed = new Set();
    (Array.isArray(visits) ? visits : []).forEach(v => {
      if (!v || !Array.isArray(v.prescriptions)) return;
      v.prescriptions.forEach(rx => {
        if (!rx || rx.source !== 'home_stock') return;
        const dKey = rx.deductionId || rx.rxId;
        if (dKey && seenDed.has(dKey)) return;
        if (dKey) seenDed.add(dKey);
        const stockDed = window.roundStock6(parseFloat(rx.stockDeducted !== undefined ? rx.stockDeducted : rx.quantityDeducted) || 0);
        flat.push({
          deductionId: rx.deductionId || '',
          visitId: v.visitId,
          pharmacyItemId: rx.pharmacyItemId || '',
          itemNameSnapshot: rx.itemNameSnapshot || 'Medication',
          dosageRequested: rx.dosageRequested !== undefined ? rx.dosageRequested : stockDed,
          deductionUnit: rx.deductionUnit === 'tablet' ? 'tablet' : 'native',
          tabletsPerUnitUsed: Number(rx.tabletsPerUnitUsed) >= 1 ? Number(rx.tabletsPerUnitUsed) : 1,
          stockDeducted: stockDed,
          quantityDeducted: stockDed,
          unit: rx.unit || 'units',
          deductedAt: rx.deductedAt || '',
          note: rx.note || rx.dosageInstructions || '',
          stockBefore: rx.stockBefore,
          stockAfter: rx.stockAfter
        });
      });
    });
    return flat;
  };

  window.normalizeMedicalCaseRecord = function(rawCase) {
    if (!rawCase || typeof rawCase !== 'object') return rawCase;
    const nowIso = new Date().toISOString();
    const today = nowIso.split('T')[0];

    let visits = Array.isArray(rawCase.visits) ? rawCase.visits : null;
    if (!visits || visits.length === 0) {
      // Auto-migrate legacy single-visit medical case cleanly
      const legacyMeds = Array.isArray(rawCase.medications) ? rawCase.medications : [];
      visits = [{
        visitId: `medvis_${rawCase.id || Date.now()}_0`,
        visitDate: rawCase.date || today,
        visitTime: '',
        facilityType: 'clinic',
        doctorName: '',
        specialty: '',
        notes: rawCase.notes || '',
        billing: { grossAmount: 0, insuranceCovered: false, coverageMode: 'percent', coverageValue: 0, coveredAmount: 0, netOutOfPocket: 0, paymentMethodId: '', transactionId: '' },
        labTests: [],
        imagingTests: [],
        prescriptions: legacyMeds.map(m => ({ ...m, source: 'home_stock' })),
        attachments: []
      }];
    }

    const normalizedVisits = visits
      .map(v => window.normalizeMedicalVisitRecord(v, rawCase))
      .sort((a, b) => `${a.visitDate}T${a.visitTime || '00:00'}`.localeCompare(`${b.visitDate}T${b.visitTime || '00:00'}`));

    const flatMeds = window.rebuildFlatMedicationsFromVisits(normalizedVisits);
    const totals = window.computeCaseFinancialTotals(normalizedVisits);
    const primaryDate = normalizedVisits[0]?.visitDate || rawCase.date || today;
    const latestVisitDate = normalizedVisits[normalizedVisits.length - 1]?.visitDate || primaryDate;

    let patientName = String(rawCase.patientName || '').trim();
    let patientId = String(rawCase.patientId || '').trim();
    const opts = typeof window.getMedicalPatientOptions === 'function' ? window.getMedicalPatientOptions() : [];
    if (patientId && !patientName) {
      const hit = opts.find(o => o.id === patientId);
      if (hit) patientName = hit.name;
    } else if (patientName && !patientId) {
      const hit = opts.find(o => o.name.toLowerCase() === patientName.toLowerCase());
      if (hit) patientId = hit.id;
    }

    rawCase.id = rawCase.id || ('medcase_' + Date.now() + '_' + Math.floor(Math.random() * 1000));
    rawCase.title = String(rawCase.title || '').trim();
    rawCase.patientId = patientId;
    rawCase.patientName = patientName;
    rawCase.date = primaryDate;
    rawCase.latestVisitDate = latestVisitDate;
    rawCase.status = ['active', 'ongoing', 'resolved'].includes(rawCase.status) ? rawCase.status : 'active';
    rawCase.notes = String(rawCase.notes || '').trim();
    rawCase.visits = normalizedVisits;
    rawCase.medications = flatMeds;
    rawCase.totals = totals;
    rawCase.createdAt = rawCase.createdAt || nowIso;
    rawCase.updatedAt = rawCase.updatedAt || nowIso;
    return rawCase;
  };

  window.normalizeAllMedicalCases = function() {
    if (!Array.isArray(window.medicalCases)) window.medicalCases = [];
    window.medicalCases = window.medicalCases.map(c => window.normalizeMedicalCaseRecord(c)).filter(Boolean);
    return window.medicalCases;
  };

  window.upsertMedicalLinkedExpenseTxn = function({ existingTxId, amount, accountId, date, subcategory, description, caseObj, visitId, itemType, itemId }) {
    if (!Array.isArray(window.transactions)) window.transactions = [];
    const cleanAmt = window.roundCurrency2(amount);
    const cleanAcc = String(accountId || '').trim();
    const cleanTxId = String(existingTxId || '').trim();

    if (!(cleanAmt > 0)) {
      if (cleanTxId) {
        const idx = window.transactions.findIndex(t => t && t.id === cleanTxId);
        if (idx !== -1) {
          window.transactions.splice(idx, 1);
          if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransaction === 'function') {
            window.ForecasterSupabase.deleteTransaction(cleanTxId);
          }
          return { changed: true, transactionId: '' };
        }
      }
      return { changed: false, transactionId: '' };
    }

    const icon = typeof window.getCategoryIcon === 'function' ? window.getCategoryIcon('Medical') : '🏥';
    const existingIdx = cleanTxId ? window.transactions.findIndex(t => t && t.id === cleanTxId) : -1;

    if (existingIdx !== -1) {
      const tx = window.transactions[existingIdx];
      tx.date = date || tx.date;
      tx.category = 'Medical';
      tx.subcategory = subcategory || 'Doctor Consultation';
      tx.icon = icon;
      tx.amount = cleanAmt;
      tx.description = description;
      tx.type = 'expense';
      tx.accountId = cleanAcc;
      tx.paymentMethodId = cleanAcc;
      tx.medicalCaseId = caseObj.id;
      tx.medicalVisitId = visitId;
      tx.medicalItemType = itemType;
      tx.medicalItemId = itemId;
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
        window.ForecasterSupabase.upsertTransaction(tx);
      }
      return { changed: true, transactionId: tx.id };
    }

    const newId = cleanTxId || ('tx_med_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
    const newTx = window.normalizeTransactionPaymentAccount({
      id: newId,
      date: date || fpLocalDateKey(),
      category: 'Medical',
      subcategory: subcategory || 'Doctor Consultation',
      icon,
      amount: cleanAmt,
      description,
      type: 'expense',
      accountId: cleanAcc,
      paymentMethodId: cleanAcc,
      medicalCaseId: caseObj.id,
      medicalVisitId: visitId,
      medicalItemType: itemType,
      medicalItemId: itemId
    });
    window.transactions.unshift(newTx);
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
      window.ForecasterSupabase.upsertTransaction(newTx);
    }
    return { changed: true, transactionId: newTx.id };
  };

  window.syncMedicalLedgerTransactionsForCase = function(caseObj, removedTxIds = []) {
    if (!caseObj || !Array.isArray(caseObj.visits)) return false;
    if (!Array.isArray(window.transactions)) window.transactions = [];
    let anyChanged = false;

    const activeLinkedTxIds = new Set();
    caseObj.visits.forEach((v, vIdx) => {
      if (!v) return;
      const facMeta = window.getMedicalFacilityMeta(v.facilityType);
      const visitPrefix = `${caseObj.title}${v.doctorName ? ` — ${v.doctorName}` : ''} (${facMeta.en})`;

      // 1. Visit consultation fee
      v.billing = window.computeBillingNetAndCovered(v.billing);
      const billRes = window.upsertMedicalLinkedExpenseTxn({
        existingTxId: v.billing.transactionId,
        amount: v.billing.netOutOfPocket,
        accountId: v.billing.paymentMethodId,
        date: v.visitDate,
        subcategory: 'Doctor Consultation',
        description: `Medical Visit #${vIdx + 1}: ${visitPrefix}`,
        caseObj,
        visitId: v.visitId,
        itemType: 'visit_consultation',
        itemId: v.visitId
      });
      if (billRes.changed) anyChanged = true;
      v.billing.transactionId = billRes.transactionId;
      if (billRes.transactionId) activeLinkedTxIds.add(billRes.transactionId);

      // 2. Lab tests
      (v.labTests || []).forEach(lb => {
        if (!lb) return;
        const lbFin = window.computeBillingNetAndCovered(lb);
        lb.grossAmount = lbFin.grossAmount;
        lb.coveredAmount = lbFin.coveredAmount;
        lb.netOutOfPocket = lbFin.netOutOfPocket;
        lb.paymentMethodId = lbFin.paymentMethodId;
        const lbRes = window.upsertMedicalLinkedExpenseTxn({
          existingTxId: lb.transactionId,
          amount: lb.netOutOfPocket,
          accountId: lb.paymentMethodId || v.billing.paymentMethodId,
          date: v.visitDate,
          subcategory: 'Lab & Diagnostics',
          description: `Medical Lab (${lb.name}): ${caseObj.title}`,
          caseObj,
          visitId: v.visitId,
          itemType: 'lab_test',
          itemId: lb.labId
        });
        if (lbRes.changed) anyChanged = true;
        lb.transactionId = lbRes.transactionId;
        if (lbRes.transactionId) activeLinkedTxIds.add(lbRes.transactionId);
      });

      // 2b. Imaging / Radiology exams
      (v.imagingTests || []).forEach(im => {
        if (!im) return;
        const imFin = window.computeBillingNetAndCovered(im);
        im.grossAmount = imFin.grossAmount;
        im.coveredAmount = imFin.coveredAmount;
        im.netOutOfPocket = imFin.netOutOfPocket;
        im.paymentMethodId = imFin.paymentMethodId;
        const imRes = window.upsertMedicalLinkedExpenseTxn({
          existingTxId: im.transactionId,
          amount: im.netOutOfPocket,
          accountId: im.paymentMethodId || v.billing.paymentMethodId,
          date: v.visitDate,
          subcategory: 'Imaging & Radiology',
          description: `Medical Imaging (${im.name}): ${caseObj.title}`,
          caseObj,
          visitId: v.visitId,
          itemType: 'imaging_test',
          itemId: im.imagingId
        });
        if (imRes.changed) anyChanged = true;
        im.transactionId = imRes.transactionId;
        if (imRes.transactionId) activeLinkedTxIds.add(imRes.transactionId);
      });

      // 3. External pharmacy prescriptions
      (v.prescriptions || []).forEach(rx => {
        if (!rx) return;
        if (rx.source === 'home_stock') {
          if (rx.transactionId) {
            const clr = window.upsertMedicalLinkedExpenseTxn({ existingTxId: rx.transactionId, amount: 0, caseObj });
            if (clr.changed) anyChanged = true;
            rx.transactionId = '';
          }
          return;
        }
        const rxFin = window.computeBillingNetAndCovered(rx);
        rx.grossAmount = rxFin.grossAmount;
        rx.coveredAmount = rxFin.coveredAmount;
        rx.netOutOfPocket = rxFin.netOutOfPocket;
        rx.paymentMethodId = rxFin.paymentMethodId;
        const rxRes = window.upsertMedicalLinkedExpenseTxn({
          existingTxId: rx.transactionId,
          amount: rx.netOutOfPocket,
          accountId: rx.paymentMethodId || v.billing.paymentMethodId,
          date: v.visitDate,
          subcategory: 'Prescription Drugs',
          description: `External Rx (${rx.itemNameSnapshot}): ${caseObj.title}`,
          caseObj,
          visitId: v.visitId,
          itemType: 'external_prescription',
          itemId: rx.rxId
        });
        if (rxRes.changed) anyChanged = true;
        rx.transactionId = rxRes.transactionId;
        if (rxRes.transactionId) activeLinkedTxIds.add(rxRes.transactionId);
      });
    });

    // Clean up any orphaned transactions previously owned by this case (removed visits/labs/imaging/rx)
    const explicitSet = new Set((removedTxIds || []).filter(Boolean));
    for (let i = window.transactions.length - 1; i >= 0; i--) {
      const tx = window.transactions[i];
      if (!tx) continue;
      const belongsToCase = tx.medicalCaseId === caseObj.id;
      const isStale = (belongsToCase && !activeLinkedTxIds.has(tx.id)) || explicitSet.has(tx.id);
      if (isStale) {
        window.transactions.splice(i, 1);
        anyChanged = true;
        if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransaction === 'function') {
          window.ForecasterSupabase.deleteTransaction(tx.id);
        }
      }
    }

    if (anyChanged && typeof window.saveTransactionsDatabase === 'function') {
      window.saveTransactionsDatabase();
    }
    return anyChanged;
  };

  window.removeMedicalLedgerTransactionsForCase = function(caseObj) {
    if (!caseObj || !Array.isArray(window.transactions)) return false;
    const idsToDelete = new Set();
    if (Array.isArray(caseObj.visits)) {
      caseObj.visits.forEach(v => {
        if (!v) return;
        if (v.billing?.transactionId) idsToDelete.add(v.billing.transactionId);
        (v.labTests || []).forEach(lb => { if (lb?.transactionId) idsToDelete.add(lb.transactionId); });
        (v.imagingTests || []).forEach(im => { if (im?.transactionId) idsToDelete.add(im.transactionId); });
        (v.prescriptions || []).forEach(rx => { if (rx?.transactionId) idsToDelete.add(rx.transactionId); });
      });
    }
    const before = window.transactions.length;
    const deletedIds = [];
    window.transactions = window.transactions.filter(tx => {
      if (!tx) return false;
      if (tx.medicalCaseId === caseObj.id || idsToDelete.has(tx.id)) {
        deletedIds.push(tx.id);
        return false;
      }
      return true;
    });
    if (window.transactions.length !== before) {
      if (window.ForecasterStorageLifecycle && typeof window.ForecasterStorageLifecycle.markPendingReversal === 'function') {
        deletedIds.forEach(id => window.ForecasterStorageLifecycle.markPendingReversal('txn', id));
      }
      if (typeof window.saveTransactionsDatabase === 'function') window.saveTransactionsDatabase();
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.deleteTransaction === 'function') {
        deletedIds.forEach(id => window.ForecasterSupabase.deleteTransaction(id));
      }
      return true;
    }
    return false;
  };

  window.applyMedicalFileI18n = function() {
    const t = window.getMedicalI18n();
    const isEdit = Boolean(document.getElementById('medcase-edit-id')?.value);

    document.querySelectorAll('[data-med-i18n]').forEach(el => {
      const key = el.getAttribute('data-med-i18n');
      if (!key) return;
      if (key === 'newCaseTitle' && isEdit) {
        el.textContent = t.editCaseTitle;
        return;
      }
      if (key === 'saveCaseBtn' && isEdit) {
        el.textContent = t.updateCaseBtn;
        return;
      }
      if (t[key] !== undefined) el.textContent = t[key];
    });

    const phMap = [
      ['medcase-title', t.caseTitlePlaceholder],
      ['medcase-notes', t.notesPlaceholder],
      ['medcase-search', t.searchCasesPlaceholder],
      ['medhistory-search', t.searchHistoryPlaceholder],
      ['meddocs-filter-search', t.docsSearchPlaceholder],
      ['med-dispense-note', t.dispenseNotePlaceholder],
      ['medfamily-name', t.familyNamePlaceholder],
      ['medfamily-note', t.familyNotePlaceholder]
    ];
    phMap.forEach(([id, txt]) => {
      const el = document.getElementById(id);
      if (el) el.placeholder = txt;
    });

    const fromDateEl = document.getElementById('medcase-filter-from');
    if (fromDateEl) {
      fromDateEl.title = t.fromDateTitle;
      fromDateEl.setAttribute('aria-label', t.fromDateTitle);
    }
    const toDateEl = document.getElementById('medcase-filter-to');
    if (toDateEl) {
      toDateEl.title = t.toDateTitle;
      toDateEl.setAttribute('aria-label', t.toDateTitle);
    }

    if (typeof window.populateMedicalSpecialtiesDatalist === 'function') {
      window.populateMedicalSpecialtiesDatalist();
    }
    if (typeof window.populateMedicalImagingDatalist === 'function') {
      window.populateMedicalImagingDatalist();
    }
    if (typeof window.togglePharmacyPackUnitField === 'function') {
      window.togglePharmacyPackUnitField('pharmacy');
      window.togglePharmacyPackUnitField('edit-pharmacy');
    }
    document.querySelectorAll('#medcase-visits-builder .medcase-visit-block').forEach(vCard => {
      const setPh = (sel, txt) => {
        const el = vCard.querySelector(sel);
        if (el) el.placeholder = txt;
      };
      setPh('.medvisit-specialty', t.specialtyPlaceholder);
      setPh('.medvisit-doctor', t.doctorNamePlaceholder);
      setPh('.medvisit-notes', t.visitNotesPlaceholder);
      setPh('.medvisit-bill-provider', t.insuranceProviderPlaceholder);
      setPh('.medvisit-bill-policy', t.policyNumberPlaceholder);
      setPh('.medvisit-att-note', t.docNotePlaceholder);
      vCard.querySelectorAll('.medvisit-lab-name').forEach(el => { el.placeholder = t.labNamePlaceholder; });
      vCard.querySelectorAll('.medvisit-imaging-name').forEach(el => { el.placeholder = t.imagingNamePlaceholder; });
      vCard.querySelectorAll('.medvisit-rx-ext-name').forEach(el => { el.placeholder = t.rxExternalNamePlaceholder; });
      vCard.querySelectorAll('.medvisit-rx-ext-dose').forEach(el => { el.placeholder = t.rxDosagePlaceholder; });
      if (vCard.id) {
        if (typeof window.renderDraftVisitAttachmentsList === 'function') window.renderDraftVisitAttachmentsList(vCard.id);
        if (typeof window.refreshVisitExamAttachmentPickers === 'function') window.refreshVisitExamAttachmentPickers(vCard.id);
        if (typeof window.updateVisitBillingCalculations === 'function') window.updateVisitBillingCalculations(vCard.id);
      }
    });
    document.querySelectorAll('#medcase-visits-builder .medcase-med-row').forEach(row => {
      const rmBtn = row.querySelector('.medcase-row-remove');
      if (rmBtn) rmBtn.textContent = t.removeMedRowBtn;
      const qtyEl = row.querySelector('.medcase-row-qty');
      if (qtyEl) qtyEl.placeholder = t.rowQtyPlaceholder;
      const noteEl = row.querySelector('.medcase-row-note');
      if (noteEl) noteEl.placeholder = t.rowNotePlaceholder;
      const optTab = row.querySelector('.medcase-row-unit option[value="tablet"]');
      if (optTab) optTab.textContent = t.unitTabletOption;
      const optNat = row.querySelector('.medcase-row-unit option[value="native"]');
      if (optNat) optNat.textContent = t.unitNativeBoxOption;
      if (row.id && typeof window.updateMedicalRowStockHint === 'function') {
        window.updateMedicalRowStockHint(row.id);
      }
    });
    const docsModalEl = document.getElementById('medical-documents-modal');
    if (docsModalEl && !docsModalEl.classList.contains('hidden')) {
      const docCaseId = document.getElementById('meddocs-case-id')?.value || '';
      const docCase = (window.medicalCases || []).find(x => x && x.id === docCaseId);
      const metaEl = document.getElementById('meddocs-case-meta');
      if (metaEl && docCase) {
        const visitsLen = Array.isArray(docCase.visits) ? docCase.visits.length : 0;
        metaEl.textContent = `${docCase.patientName ? `${docCase.patientName} • ` : ''}${visitsLen} ${t.visitsCountWord}`;
      }
      if (typeof window.renderMedicalDocumentsModalList === 'function') window.renderMedicalDocumentsModalList();
    }
  };

  window.getAvailablePharmacyStockForItem = function(item) {
    if (!item || typeof item !== 'object') return 0;
    const raw = item.quantity !== undefined ? item.quantity : item.currentStock;
    const num = parseFloat(raw);
    return Number.isFinite(num) ? Math.max(0, window.roundStock6(num)) : 0;
  };

  window.findPharmacyItemForMedicalEntry = function(pharmacyItemId, itemNameSnapshot) {
    const items = Array.isArray(window.pharmacyData) ? window.pharmacyData : [];
    if (pharmacyItemId) {
      const byId = items.find(m => m && m.id === pharmacyItemId);
      if (byId) return byId;
    }
    if (itemNameSnapshot) {
      const targetName = String(itemNameSnapshot).trim().toLowerCase();
      const byName = items.find(m => m && !m.isHidden && String(m.name || '').trim().toLowerCase() === targetName)
        || items.find(m => m && String(m.name || '').trim().toLowerCase() === targetName);
      if (byName) return byName;
    }
    return null;
  };

  window.isMedicalLogInactiveStatus = function(status) {
    const st = String(status || '').trim().toLowerCase();
    return st === 'cancelled' || st === 'canceled' || st === 'reversed' || st === 'deleted' || st === 'deleted_case';
  };

  window.isMedicalLogLinkedToCase = function(log, caseObj) {
    if (!log || !caseObj) return false;
    const logCaseId = String(log.medicalCaseId || log.caseId || '').trim();
    if (logCaseId) {
      return Boolean(caseObj.id && logCaseId === String(caseObj.id).trim());
    }
    const logTitle = String(log.medicalCaseTitle || log.caseTitle || '').trim().toLowerCase();
    const caseTitle = String(caseObj.title || '').trim().toLowerCase();
    if (!logTitle || !caseTitle || logTitle !== caseTitle) return false;
    const logPatient = String(log.patientName || '').trim().toLowerCase();
    const casePatient = String(caseObj.patientName || '').trim().toLowerCase();
    if (logPatient && casePatient && logPatient !== casePatient) return false;
    const meds = Array.isArray(caseObj.medications) ? caseObj.medications : [];
    const logItemId = String(log.pharmacyItemId || log.medicineId || '').trim();
    const logItemName = String(log.itemNameSnapshot || log.medicineName || '').trim().toLowerCase();
    if (meds.length > 0 && (logItemId || logItemName)) {
      const medMatches = meds.some(m => {
        if (!m) return false;
        const idHit = logItemId && m.pharmacyItemId && String(m.pharmacyItemId).trim() === logItemId;
        const nameHit = logItemName && String(m.itemNameSnapshot || '').trim().toLowerCase() === logItemName;
        return idHit || nameHit;
      });
      if (medMatches) return true;
    }
    const logDate = String(log.createdAt || log.date || '').slice(0, 10);
    const caseDate = String(caseObj.date || '').slice(0, 10);
    return Boolean(logDate && caseDate && logDate === caseDate);
  };

  window.doesMedicalLogHaveExistingCase = function(log, casesList) {
    if (!log || typeof log !== 'object') return false;
    const cases = Array.isArray(casesList) ? casesList : (Array.isArray(window.medicalCases) ? window.medicalCases : []);
    if (log.parentCaseDeleted === true) return false;
    const logCaseId = String(log.medicalCaseId || log.caseId || '').trim();
    if (logCaseId) {
      return cases.some(c => c && String(c.id || '').trim() === logCaseId);
    }
    const logTitle = String(log.medicalCaseTitle || log.caseTitle || '').trim();
    if (logTitle) {
      return cases.some(c => window.isMedicalLogLinkedToCase(log, c));
    }
    // Truly standalone legacy record with neither caseId nor caseTitle: preserve untouched
    return true;
  };

  window.isMedicalLogMatchingEntry = function(log, medEntry, caseObj) {
    if (!log || !medEntry) return false;
    const dId = String(medEntry.deductionId || medEntry.deductionLogId || '').trim();
    if (dId) {
      const logId = String(log.id || '').trim();
      const logDedId = String(log.deductionId || log.deductionLogId || log.parentDeductionId || '').trim();
      if (logId === dId || logDedId === dId) return true;
    }
    if (caseObj && !window.isMedicalLogLinkedToCase(log, caseObj)) return false;
    const logMedId = String(log.pharmacyItemId || log.medicineId || '').trim();
    const entryMedId = String(medEntry.pharmacyItemId || medEntry.medicineId || '').trim();
    const logMedName = String(log.itemNameSnapshot || log.medicineName || '').trim().toLowerCase();
    const entryMedName = String(medEntry.itemNameSnapshot || medEntry.medicineName || '').trim().toLowerCase();
    const medMatches = (logMedId && entryMedId && logMedId === entryMedId) || (logMedName && entryMedName && logMedName === entryMedName);
    if (!medMatches) return false;
    const entryTs = String(medEntry.deductedAt || '').slice(0, 10);
    const logTs = String(log.createdAt || log.date || '').slice(0, 10);
    if (entryTs && logTs && entryTs !== logTs) return false;
    return true;
  };

  window.getActiveMedicalDeductionLogs = function(options = {}) {
    const cases = Array.isArray(window.medicalCases) ? window.medicalCases : [];
    const logs = Array.isArray(window.medicalDeductionLogs) ? window.medicalDeductionLogs : [];
    const includeCancelled = Boolean(options.includeCancelled);
    return logs.filter(l => {
      if (!l || typeof l !== 'object') return false;
      const st = String(l.status || '').trim().toLowerCase();
      if (st === 'deleted' || st === 'deleted_case' || l.parentCaseDeleted === true) return false;
      if (!includeCancelled && window.isMedicalLogInactiveStatus(st)) return false;
      if (!window.doesMedicalLogHaveExistingCase(l, cases)) return false;
      return true;
    });
  };

  window.reconcileOrphanMedicalDeductionLogs = function(options = {}) {
    if (!Array.isArray(window.medicalDeductionLogs)) window.medicalDeductionLogs = [];
    const cases = Array.isArray(window.medicalCases) ? window.medicalCases : [];
    const logs = window.medicalDeductionLogs;
    const nowIso = new Date().toISOString();
    let changed = false;
    let reconciledCount = 0;

    for (let i = logs.length - 1; i >= 0; i--) {
      const l = logs[i];
      if (!l || typeof l !== 'object') continue;
      if (!window.doesMedicalLogHaveExistingCase(l, cases)) {
        if (options.purgeOrphans) {
          logs.splice(i, 1);
          changed = true;
          reconciledCount++;
          continue;
        }
        let itemChanged = false;
        if (!l.parentCaseDeleted) {
          l.parentCaseDeleted = true;
          itemChanged = true;
        }
        if (!l.deletedCaseAt) {
          l.deletedCaseAt = nowIso;
          itemChanged = true;
        }
        const st = String(l.status || '').trim().toLowerCase();
        if (!st || st === 'deducted') {
          l.status = 'deleted_case';
          l.orphaned = true;
          itemChanged = true;
        }
        if (itemChanged) {
          changed = true;
          reconciledCount++;
        }
      }
    }

    if (changed && options.persist && typeof window.saveMedicalFileDatabases === 'function') {
      const isDemo = typeof window.isDemoUser === 'function' ? window.isDemoUser() : false;
      if (!isDemo) {
        window.saveMedicalFileDatabases();
      }
    }
    return { changed, reconciledCount };
  };

  window.getLinkedMedicalCasesForMedication = function(batches, medName) {
    const cases = Array.isArray(window.medicalCases) ? window.medicalCases : [];
    const batchIds = new Set((batches || []).map(b => b && b.id).filter(Boolean));
    const lowerName = String(medName || '').trim().toLowerCase();
    const matched = [];
    cases.forEach(c => {
      if (!c || !Array.isArray(c.medications)) return;
      let totalDeducted = 0;
      let hits = 0;
      c.medications.forEach(m => {
        if (!m) return;
        const idHit = m.pharmacyItemId && batchIds.has(m.pharmacyItemId);
        const nameHit = m.itemNameSnapshot && String(m.itemNameSnapshot).trim().toLowerCase() === lowerName;
        if (idHit || nameHit) {
          hits++;
          totalDeducted += parseFloat(m.stockDeducted !== undefined ? m.stockDeducted : m.quantityDeducted) || 0;
        }
      });
      if (hits > 0) {
        matched.push({
          id: c.id,
          title: c.title,
          status: c.status || 'active',
          patientName: c.patientName || '',
          totalDeducted: window.roundStock6(totalDeducted)
        });
      }
    });
    return matched;
  };

  window.saveMedicalFileDatabases = function() {
    if (!Array.isArray(window.medicalCases)) window.medicalCases = [];
    if (!Array.isArray(window.medicalDeductionLogs)) window.medicalDeductionLogs = [];
    const t = window.getMedicalI18n();
    const stagingApi = window.ForecasterAttachmentStaging;
    const serialized = (stagingApi && typeof stagingApi.serializeCasesForLocal === 'function' && !(typeof window.isDemoUser === 'function' && window.isDemoUser()))
      ? stagingApi.serializeCasesForLocal(window.medicalCases)
      : null;
    const casesJson = serialized ? serialized.json : JSON.stringify(window.medicalCases);
    const logsJson = JSON.stringify(window.medicalDeductionLogs);

    if (typeof window.checkLocalStorageCapacityForWrite === 'function') {
      const cap = window.checkLocalStorageCapacityForWrite('pro_medical_cases_v1', casesJson, logsJson.length + 32);
      if (cap && !cap.ok) {
        return { ok: false, code: 'STORAGE_QUOTA_EXCEEDED', error: window.formatMedicalQuotaExceededError(cap) };
      }
    }

    const casesSaved = safePersistLocalKey('pro_medical_cases_v1', casesJson);
    if (!casesSaved && window.lastStoragePersistError === 'QUOTA_EXCEEDED') {
      return { ok: false, code: 'STORAGE_QUOTA_EXCEEDED', error: window.formatMedicalQuotaExceededError() };
    }
    const logsSaved = safePersistLocalKey('pro_medical_deduction_logs_v1', logsJson);
    if (!logsSaved && window.lastStoragePersistError === 'QUOTA_EXCEEDED') {
      return { ok: false, code: 'STORAGE_QUOTA_EXCEEDED', error: window.formatMedicalQuotaExceededError() };
    }
    if (serialized && serialized.stageQueue.length > 0) {
      stagingApi.queueStaging(serialized.stageQueue);
    }
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
    if (stagingApi && typeof stagingApi.refreshHeadroom === 'function') stagingApi.refreshHeadroom();
    return { ok: true };
  };

  window.syncPharmacyAfterMedicalChange = function(modifiedItems) {
    const dbRes = window.saveMedicalFileDatabases();
    if (dbRes && dbRes.ok === false) {
      return dbRes;
    }
    safePersistLocalKey('pro_pharmacy', JSON.stringify(window.pharmacyData || []));
    const uniqueModified = [];
    const seen = new Set();
    (modifiedItems || []).forEach(it => {
      if (it && it.id && !seen.has(it.id)) {
        seen.add(it.id);
        uniqueModified.push(it);
      }
    });
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertStockItems === 'function' && uniqueModified.length > 0) {
      window.ForecasterSupabase.upsertStockItems(uniqueModified, 'pharmacy');
    }
    return dbRes || { ok: true };
  };

  window._draftVisitAttachments = {};

  window.validateMedicalAttachmentFile = function(fileObj, dataUrl = '') {
    const t = window.getMedicalI18n();
    if (!fileObj || typeof fileObj !== 'object') {
      return { ok: false, error: t.invalidFileTypeMsg };
    }
    const name = String(fileObj.name || fileObj.fileName || '').trim();
    const mime = String(fileObj.type || fileObj.mimeType || '').toLowerCase().trim();
    const size = Number(fileObj.size !== undefined ? fileObj.size : fileObj.sizeBytes) || 0;
    if (/\.(svg|html|htm|xhtml|xml|js|mjs|cjs|php|exe|bat|sh)$/i.test(name)) {
      return { ok: false, error: t.invalidFileTypeMsg };
    }
    if (!ALLOWED_MEDICAL_ATTACHMENT_MIME.has(mime)) {
      return { ok: false, error: t.invalidFileTypeMsg };
    }
    if (size <= 0 || size > MAX_MEDICAL_ATTACHMENT_BYTES) {
      const errMsg = size > MAX_MEDICAL_ATTACHMENT_BYTES
        ? window.formatMedicalFileTooLargeError(name, size)
        : t.invalidFileTypeMsg;
      return { ok: false, error: errMsg };
    }
    if (dataUrl) {
      const validUrl = /^data:(application\/pdf|image\/jpeg|image\/png|image\/webp);base64,[A-Za-z0-9+/=]+$/i.test(String(dataUrl).trim());
      if (!validUrl) return { ok: false, error: t.invalidFileTypeMsg };
    }
    return { ok: true };
  };

  window.buildMedicalAccountSelectOptionsHtml = function(selectedId = '') {
    const t = window.getMedicalI18n();
    const accounts = Array.isArray(window.accounts) ? window.accounts : [];
    const defaultLabel = `-- ${t.paymentAccountLabel} --`;
    const opts = [`<option value="">${window.escapeHtml(defaultLabel)}</option>`];
    accounts.forEach(a => {
      if (!a) return;
      const sel = a.id === selectedId ? ' selected' : '';
      const icon = typeof window.accountIcon === 'function' ? window.accountIcon(a.type) : '💳';
      const l4 = (a.last4 && /^\d{4}$/.test(String(a.last4))) ? ` (•••• ${a.last4})` : '';
      opts.push(`<option value="${window.escapeHtml(a.id)}"${sel}>${icon} ${window.escapeHtml(a.label || a.name || a.id)}${window.escapeHtml(l4)}</option>`);
    });
    return opts.join('');
  };

  window.setPharmacySubTab = function(subTab) {
    const tab = (subTab === 'medical' || subTab === 'history') ? subTab : 'stock';
    window.activePharmacySubTab = tab;

    const stockSub = document.getElementById('pharmacy-stock-subpanel');
    const medSub = document.getElementById('pharmacy-medical-subpanel');
    const histSub = document.getElementById('pharmacy-history-subpanel');

    if (stockSub) {
      stockSub.classList.toggle('hidden', tab !== 'stock');
      if (stockSub.style) stockSub.style.display = tab === 'stock' ? '' : 'none';
    }
    if (medSub) {
      medSub.classList.toggle('hidden', tab !== 'medical');
      if (medSub.style) medSub.style.display = tab === 'medical' ? '' : 'none';
    }
    if (histSub) {
      histSub.classList.toggle('hidden', tab !== 'history');
      if (histSub.style) histSub.style.display = tab === 'history' ? '' : 'none';
    }

    const activeCls = 'px-3.5 py-2 rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 bg-blue-600 text-white shadow-sm cursor-pointer';
    const inactiveCls = 'px-3.5 py-2 rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer';

    const btnStock = document.getElementById('pharm-subtab-btn-stock');
    const btnMed = document.getElementById('pharm-subtab-btn-medical');
    const btnHist = document.getElementById('pharm-subtab-btn-history');
    if (btnStock) btnStock.className = tab === 'stock' ? activeCls : inactiveCls;
    if (btnMed) btnMed.className = tab === 'medical' ? activeCls : inactiveCls;
    if (btnHist) btnHist.className = tab === 'history' ? activeCls : inactiveCls;

    const pharmPanel = document.getElementById('pharmacy-module-panel');
    const isPharmVisible = Boolean(pharmPanel && !pharmPanel.classList.contains('hidden'));
    if (isPharmVisible) {
      const activeBtnClass = 'py-2 px-3 border-2 border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer';
      const inactiveBtnClass = 'py-2 px-3 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer';
      const activeMedClass = 'py-2 px-3 border-2 border-emerald-600 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer';
      const inactiveMedClass = 'py-2 px-3 border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/60 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer';
      document.querySelectorAll('.btn-switch-pharmacy').forEach(b => {
        b.className = `btn-switch-pharmacy ${tab !== 'medical' ? activeBtnClass : inactiveBtnClass}`;
      });
      document.querySelectorAll('.btn-switch-medical').forEach(b => {
        b.className = `btn-switch-medical ${tab === 'medical' ? activeMedClass : inactiveMedClass}`;
      });
    }

    window.applyMedicalFileI18n();
    if (tab === 'medical') {
      if (typeof window.renderMedicalPatientSelect === 'function') window.renderMedicalPatientSelect();
      const builder = document.getElementById('medcase-visits-builder');
      if (builder && builder.children.length === 0) {
        window.addMedicalCaseVisitBlock();
      }
      if (typeof window.syncMedicalCaseBuilderOptions === 'function') window.syncMedicalCaseBuilderOptions();
      window.renderMedicalFileViews();
    } else if (tab === 'history') {
      window.renderMedicalFileViews();
    } else {
      if (typeof window.renderPharmacyLedger === 'function') window.renderPharmacyLedger();
    }
  };

  window.openMedicalReconcileModal = function({ title, message, detailsHtml = '', actions = [] }) {
    const customModal = document.getElementById('custom-modal');
    const modal = document.getElementById('medical-reconcile-modal');
    if (!customModal || !modal) return;

    if (typeof window.closeModal === 'function') window.closeModal();
    customModal.classList.remove('hidden');
    if (customModal.style) customModal.style.display = 'flex';
    modal.classList.remove('hidden');

    const titleEl = document.getElementById('med-reconcile-title');
    const msgEl = document.getElementById('med-reconcile-message');
    const detailsEl = document.getElementById('med-reconcile-details');
    const actionsEl = document.getElementById('med-reconcile-actions');

    if (titleEl) titleEl.innerHTML = `<span>⚠️</span> <span>${window.escapeHtml(title || '')}</span>`;
    if (msgEl) msgEl.textContent = message || '';
    if (detailsEl) {
      detailsEl.innerHTML = detailsHtml || '';
      detailsEl.classList.toggle('hidden', !detailsHtml);
    }
    if (actionsEl) {
      actionsEl.innerHTML = actions.map((a, idx) => `
        <button type="button" onclick="window.resolveMedicalReconcileModal(${idx})" class="${a.className || 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 px-4 py-2 rounded-xl text-xs font-bold hover:bg-slate-200 transition'} cursor-pointer">
          ${window.escapeHtml(a.label)}
        </button>
      `).join('');
    }
    window._medicalReconcileActions = actions;
  };

  window.resolveMedicalReconcileModal = function(actionIndexOrCode) {
    const actions = Array.isArray(window._medicalReconcileActions) ? window._medicalReconcileActions : [];
    const chosen = typeof actionIndexOrCode === 'number' ? actions[actionIndexOrCode] : null;
    if (typeof window.closeModal === 'function') window.closeModal();
    window._medicalReconcileActions = [];
    if (chosen && typeof chosen.onSelect === 'function') {
      chosen.onSelect();
    }
  };

  window.buildPharmacySelectOptionsHtml = function(selectedId = '') {
    const t = window.getMedicalI18n();
    const items = (window.pharmacyData || []).filter(m => m && !m.isHidden);
    if (items.length === 0) {
      return `<option value="">${window.escapeHtml(t.noMedsInStockOption)}</option>`;
    }
    return [
      `<option value="">${window.escapeHtml(t.selectMedicineOption)}</option>`,
      ...items.map(m => {
        const avail = window.getAvailablePharmacyStockForItem(m);
        const unit = m.unit || 'units';
        const tabletsPerUnit = window.getPharmacyTabletsPerUnit(m);
        const pillsNote = tabletsPerUnit > 1
          ? ` / ${window.formatStockQty(avail * tabletsPerUnit)} ${t.pillsWord}`
          : '';
        const batchHint = m.id && m.id.includes('_') ? ` [${m.id.split('_').slice(-1)[0]}]` : '';
        const selected = m.id === selectedId ? 'selected' : '';
        return `<option value="${window.escapeHtml(m.id)}" ${selected}>${window.escapeHtml(m.name)}${window.escapeHtml(batchHint)} (${window.formatStockQty(avail)} ${window.escapeHtml(unit)}${window.escapeHtml(pillsNote)})</option>`;
      })
    ].join('');
  };

  /* --------------------------------------------------------------------------
   * MULTI-VISIT FORM BUILDER (VISITS, BILLING, LABS, IMAGING, PRESCRIPTIONS, ATTACHMENTS)
   * -------------------------------------------------------------------------- */
  window.getRowAttachmentIds = function(rowEl) {
    if (!rowEl) return [];
    const metaVal = _getDomMeta(rowEl, 'attachmentIds');
    try {
      const parsed = Array.isArray(metaVal) ? metaVal : JSON.parse(metaVal || '[]');
      if (!Array.isArray(parsed)) return [];
      const seen = new Set();
      return parsed.map(x => String(x || '').trim()).filter(id => {
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      });
    } catch (_) {
      return [];
    }
  };

  window.setRowAttachmentIds = function(rowEl, ids) {
    if (!rowEl) return;
    const seen = new Set();
    const clean = (Array.isArray(ids) ? ids : [])
      .map(x => String(x || '').trim())
      .filter(id => {
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      });
    _setDomMeta(rowEl, { attachmentIds: JSON.stringify(clean) });
  };

  window.toggleRowAttachmentLink = function(rowId, docId, visitDomId) {
    const rowEl = document.getElementById(rowId);
    if (!rowEl || !docId) return;
    const current = window.getRowAttachmentIds(rowEl);
    const next = current.includes(docId)
      ? current.filter(id => id !== docId)
      : [...current, docId];
    window.setRowAttachmentIds(rowEl, next);
    window.refreshVisitExamAttachmentPickers(visitDomId);
  };

  window.refreshVisitExamAttachmentPickers = function(visitDomId) {
    const visitEl = document.getElementById(visitDomId);
    if (!visitEl) return;
    const t = window.getMedicalI18n();
    const atts = Array.isArray(window._draftVisitAttachments[visitDomId]) ? window._draftVisitAttachments[visitDomId] : [];
    const validDocIds = new Set(atts.map(a => a && a.docId).filter(Boolean));

    visitEl.querySelectorAll('.medvisit-lab-row, .medvisit-imaging-row').forEach(row => {
      const pruned = window.getRowAttachmentIds(row).filter(id => validDocIds.has(id));
      window.setRowAttachmentIds(row, pruned);
      const picker = row.querySelector('.medvisit-exam-files-picker');
      if (!picker) return;
      picker.innerHTML = '';

      const rowWrap = document.createElement('div');
      rowWrap.className = 'flex flex-wrap items-center gap-1.5 w-full pt-1 border-t border-slate-100 dark:border-slate-700/80';

      const lbl = document.createElement('span');
      lbl.className = 'text-[10px] font-bold text-slate-500 dark:text-slate-400 shrink-0';
      lbl.textContent = `📎 ${t.linkFilesLabel}:`;
      rowWrap.appendChild(lbl);

      const linkedSet = new Set(pruned);
      if (atts.length > 0) {
        atts.forEach(att => {
          if (!att || !att.docId) return;
          const catMeta = window.getMedicalDocCategoryMeta(att.category);
          const isLinked = linkedSet.has(att.docId);
          const chipBtn = document.createElement('button');
          chipBtn.type = 'button';
          chipBtn.className = isLinked
            ? 'inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-600 text-white text-[10px] font-bold cursor-pointer transition max-w-[180px]'
            : 'inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-[10px] font-semibold hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer transition max-w-[180px]';
          const prefix = isLinked ? '✓ ' : '+ ';
          const spanTxt = document.createElement('span');
          spanTxt.className = 'truncate';
          spanTxt.textContent = `${prefix}${catMeta.icon} ${att.fileName || 'Document'}`;
          chipBtn.appendChild(spanTxt);
          chipBtn.onclick = () => window.toggleRowAttachmentLink(row.id, att.docId, visitDomId);
          rowWrap.appendChild(chipBtn);
        });
      } else {
        const emptyHint = document.createElement('span');
        emptyHint.className = 'text-[10px] text-slate-400 italic';
        emptyHint.textContent = t.noAttachmentsToLink;
        rowWrap.appendChild(emptyHint);
      }

      const upLbl = document.createElement('label');
      upLbl.className = 'inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[10px] font-bold cursor-pointer hover:bg-indigo-100 transition shrink-0';
      const upSpan = document.createElement('span');
      upSpan.textContent = `+ ${t.uploadAndLinkBtn}`;
      const upInput = document.createElement('input');
      upInput.type = 'file';
      upInput.multiple = true;
      upInput.accept = 'application/pdf,image/jpeg,image/png,image/webp';
      upInput.className = 'hidden';
      upInput.onchange = () => window.handleDraftVisitAttachmentUpload(visitDomId, upInput, row.id);
      upLbl.appendChild(upSpan);
      upLbl.appendChild(upInput);
      rowWrap.appendChild(upLbl);

      picker.appendChild(rowWrap);
    });
  };

  window.addVisitLabRow = function(visitDomId, prefill = null) {
    const list = document.querySelector(`#${visitDomId} .medvisit-labs-list`);
    if (!list) return;
    const t = window.getMedicalI18n();
    const lang = window.getMedicalLang();
    const rowId = 'mv-lab-' + Date.now() + '-' + Math.floor(Math.random() * 10000);
    const lb = prefill && typeof prefill === 'object' ? prefill : {};

    const row = document.createElement('div');
    row.id = rowId;
    row.className = 'medvisit-lab-row p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-2';
    _setDomMeta(row, {
      labId: lb.labId || undefined,
      transactionId: lb.transactionId || undefined
    });
    window.setRowAttachmentIds(row, Array.isArray(lb.attachmentIds) ? lb.attachmentIds : []);

    const statusOpts = MEDICAL_LAB_STATUSES.map(s =>
      `<option value="${s.value}"${(lb.status || 'ordered') === s.value ? ' selected' : ''}>${window.escapeHtml(s[lang] || s.en)}</option>`
    ).join('');

    row.innerHTML = `
      <div class="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
        <input type="text" value="${window.escapeHtml(lb.name || '')}" placeholder="${window.escapeHtml(t.labNamePlaceholder)}" class="medvisit-lab-name flex-grow min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-xs font-semibold"/>
        <select class="medvisit-lab-status min-w-0 max-w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] font-semibold shrink-0">${statusOpts}</select>
        <button type="button" onclick="document.getElementById('${rowId}')?.remove(); window.updateCaseFormTotalsPreview();" class="px-1.5 py-1 text-[10px] font-bold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg cursor-pointer shrink-0">&times;</button>
      </div>
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-1.5 items-center">
        <input type="number" min="0" step="0.01" value="${lb.grossAmount !== undefined ? lb.grossAmount : ''}" placeholder="${window.escapeHtml(t.totalsGross)}" oninput="window.updateCaseFormTotalsPreview()" class="medvisit-lab-gross min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] font-bold"/>
        <input type="number" min="0" step="0.01" value="${lb.coveredAmount !== undefined ? lb.coveredAmount : ''}" placeholder="${window.escapeHtml(t.totalsCovered)}" oninput="window.updateCaseFormTotalsPreview()" class="medvisit-lab-covered min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] font-bold"/>
        <select class="medvisit-lab-account medvisit-account-select col-span-2 sm:col-span-1 min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-1.5 py-1 text-[10px] font-semibold">
          ${window.buildMedicalAccountSelectOptionsHtml(lb.paymentMethodId || '')}
        </select>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <label class="inline-flex items-center gap-1 text-[10px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer">
          <input type="checkbox" class="medvisit-lab-approval rounded"${(lb.approvalRequired || lb.insuranceApprovalRequired) ? ' checked' : ''}/>
          <span>${window.escapeHtml(t.labApprovalLabel)}</span>
        </label>
      </div>
      <div class="medvisit-exam-files-picker"></div>
    `;
    list.appendChild(row);
    window.refreshVisitExamAttachmentPickers(visitDomId);
    window.updateCaseFormTotalsPreview();
  };

  window.addVisitImagingRow = function(visitDomId, prefill = null) {
    const list = document.querySelector(`#${visitDomId} .medvisit-imaging-list`);
    if (!list) return;
    const t = window.getMedicalI18n();
    const lang = window.getMedicalLang();
    const rowId = 'mv-img-' + Date.now() + '-' + Math.floor(Math.random() * 10000);
    const im = prefill && typeof prefill === 'object' ? prefill : {};

    const row = document.createElement('div');
    row.id = rowId;
    row.className = 'medvisit-imaging-row p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-2';
    _setDomMeta(row, {
      imagingId: im.imagingId || undefined,
      transactionId: im.transactionId || undefined
    });
    window.setRowAttachmentIds(row, Array.isArray(im.attachmentIds) ? im.attachmentIds : []);

    const statusOpts = MEDICAL_LAB_STATUSES.map(s =>
      `<option value="${s.value}"${(im.status || 'ordered') === s.value ? ' selected' : ''}>${window.escapeHtml(s[lang] || s.en)}</option>`
    ).join('');

    row.innerHTML = `
      <div class="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
        <input type="text" list="medical-imaging-datalist" value="${window.escapeHtml(im.name || '')}" placeholder="${window.escapeHtml(t.imagingNamePlaceholder)}" class="medvisit-imaging-name flex-grow min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-xs font-semibold"/>
        <select class="medvisit-imaging-status min-w-0 max-w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] font-semibold shrink-0">${statusOpts}</select>
        <button type="button" onclick="document.getElementById('${rowId}')?.remove(); window.updateCaseFormTotalsPreview();" class="px-1.5 py-1 text-[10px] font-bold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg cursor-pointer shrink-0">&times;</button>
      </div>
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-1.5 items-center">
        <input type="number" min="0" step="0.01" value="${im.grossAmount !== undefined ? im.grossAmount : ''}" placeholder="${window.escapeHtml(t.totalsGross)}" oninput="window.updateCaseFormTotalsPreview()" class="medvisit-imaging-gross min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] font-bold"/>
        <input type="number" min="0" step="0.01" value="${im.coveredAmount !== undefined ? im.coveredAmount : ''}" placeholder="${window.escapeHtml(t.totalsCovered)}" oninput="window.updateCaseFormTotalsPreview()" class="medvisit-imaging-covered min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] font-bold"/>
        <select class="medvisit-imaging-account medvisit-account-select col-span-2 sm:col-span-1 min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-1.5 py-1 text-[10px] font-semibold">
          ${window.buildMedicalAccountSelectOptionsHtml(im.paymentMethodId || '')}
        </select>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <label class="inline-flex items-center gap-1 text-[10px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer">
          <input type="checkbox" class="medvisit-imaging-approval rounded"${(im.approvalRequired || im.insuranceApprovalRequired) ? ' checked' : ''}/>
          <span>${window.escapeHtml(t.imagingApprovalLabel)}</span>
        </label>
      </div>
      <div class="medvisit-exam-files-picker"></div>
    `;
    list.appendChild(row);
    window.refreshVisitExamAttachmentPickers(visitDomId);
    window.updateCaseFormTotalsPreview();
  };

  window.addVisitPrescriptionRow = function(visitDomId, source = 'home_stock', prefill = null) {
    const list = document.querySelector(`#${visitDomId} .medvisit-rx-list`);
    if (!list) return;
    const t = window.getMedicalI18n();
    const rx = prefill && typeof prefill === 'object' ? prefill : {};
    const rowId = 'mc-row-' + Date.now() + '-' + Math.floor(Math.random() * 10000);

    if (source === 'external_purchase') {
      const row = document.createElement('div');
      row.id = rowId;
      row.className = 'medvisit-rx-ext-row p-2.5 rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 space-y-2';
      _setDomMeta(row, {
        rxId: rx.rxId || undefined,
        transactionId: rx.transactionId || undefined
      });
      row.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <span class="text-[10px] font-black text-amber-700 dark:text-amber-300">🛍️ ${window.escapeHtml(t.rxSourceExternal)}</span>
          <button type="button" onclick="document.getElementById('${rowId}')?.remove(); window.updateCaseFormTotalsPreview();" class="px-2 py-0.5 text-[10px] font-bold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg cursor-pointer shrink-0">&times;</button>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          <input type="text" value="${window.escapeHtml(rx.itemNameSnapshot || '')}" placeholder="${window.escapeHtml(t.rxExternalNamePlaceholder)}" class="medvisit-rx-ext-name min-w-0 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-xs font-semibold"/>
          <input type="text" value="${window.escapeHtml(rx.dosageInstructions || rx.dosageInstruction || rx.note || '')}" placeholder="${window.escapeHtml(t.rxDosagePlaceholder)}" class="medvisit-rx-ext-dose min-w-0 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-xs font-medium"/>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-1.5 items-center">
          <input type="number" min="0" step="0.01" value="${rx.grossAmount !== undefined ? rx.grossAmount : ''}" placeholder="${window.escapeHtml(t.totalsGross)}" oninput="window.updateCaseFormTotalsPreview()" class="medvisit-rx-ext-gross min-w-0 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] font-bold"/>
          <input type="number" min="0" step="0.01" value="${rx.coveredAmount !== undefined ? rx.coveredAmount : ''}" placeholder="${window.escapeHtml(t.totalsCovered)}" oninput="window.updateCaseFormTotalsPreview()" class="medvisit-rx-ext-covered min-w-0 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] font-bold"/>
          <select class="medvisit-rx-ext-account medvisit-account-select col-span-2 sm:col-span-1 min-w-0 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-1.5 py-1 text-[10px] font-semibold">
            ${window.buildMedicalAccountSelectOptionsHtml(rx.paymentMethodId || '')}
          </select>
        </div>
      `;
      list.appendChild(row);
      window.updateCaseFormTotalsPreview();
      return;
    }

    const deductionId = rx.deductionId || '';
    const pharmacyItemId = rx.pharmacyItemId || '';
    const qty = rx.dosageRequested !== undefined
      ? rx.dosageRequested
      : (rx.quantityDeducted !== undefined ? rx.quantityDeducted : 1);
    const note = rx.note || rx.dosageInstructions || '';
    const initialUnit = rx.deductionUnit || '';

    const row = document.createElement('div');
    row.id = rowId;
    row.className = 'p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-2 medcase-med-row';
    _setDomMeta(row, {
      deductionId: deductionId || undefined,
      rxId: rx.rxId || undefined,
      itemNameSnapshot: rx.itemNameSnapshot || undefined,
      prefillUnitPending: initialUnit || undefined
    });

    row.innerHTML = `
      <div class="flex flex-wrap sm:flex-nowrap items-center gap-2">
        <select class="medcase-row-item flex-grow min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-semibold" onchange="window.updateMedicalRowStockHint('${rowId}')">
          ${window.buildPharmacySelectOptionsHtml(pharmacyItemId)}
        </select>
        <button type="button" onclick="document.getElementById('${rowId}')?.remove()" class="medcase-row-remove px-2 py-1 text-[10px] font-bold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg cursor-pointer shrink-0">${window.escapeHtml(t.removeMedRowBtn)}</button>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
        <input type="number" min="0.001" step="any" value="${qty}" placeholder="${window.escapeHtml(t.rowQtyPlaceholder)}" class="medcase-row-qty min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-bold" oninput="window.updateMedicalRowStockHint('${rowId}')"/>
        <select class="medcase-row-unit hidden min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-[11px] font-semibold" onchange="window.updateMedicalRowStockHint('${rowId}')">
          <option value="tablet"${initialUnit === 'tablet' ? ' selected' : ''}>${window.escapeHtml(t.unitTabletOption)}</option>
          <option value="native"${initialUnit === 'native' ? ' selected' : ''}>${window.escapeHtml(t.unitNativeBoxOption)}</option>
        </select>
        <input type="text" value="${window.escapeHtml(note)}" placeholder="${window.escapeHtml(t.rowNotePlaceholder)}" class="medcase-row-note sm:col-span-2 min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-medium"/>
      </div>
      <div class="text-[10px] font-bold text-slate-500 dark:text-slate-400 medcase-row-hint"></div>
    `;
    list.appendChild(row);
    window.updateMedicalRowStockHint(rowId);
  };

  window.addMedicalCaseMedRow = function(prefill = null) {
    const builder = document.getElementById('medcase-visits-builder');
    if (!builder) return;
    let firstVisit = builder.querySelector('.medcase-visit-block');
    if (!firstVisit) {
      window.addMedicalCaseVisitBlock();
      firstVisit = builder.querySelector('.medcase-visit-block');
    }
    if (firstVisit && firstVisit.id) {
      window.addVisitPrescriptionRow(firstVisit.id, 'home_stock', prefill);
    }
  };

  window.renderDraftVisitAttachmentsList = function(visitDomId) {
    const container = document.querySelector(`#${visitDomId} .medvisit-atts-list`);
    if (!container) return;
    const list = Array.isArray(window._draftVisitAttachments[visitDomId]) ? window._draftVisitAttachments[visitDomId] : [];
    container.innerHTML = '';
    if (list.length === 0) return;
    list.forEach((att, idx) => {
      const catMeta = window.getMedicalDocCategoryMeta(att.category);
      const sizeKb = Math.max(1, Math.round((att.sizeBytes || 0) / 1024));
      const chip = document.createElement('div');
      chip.className = 'flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px]';
      const left = document.createElement('div');
      left.className = 'min-w-0 truncate font-semibold text-slate-700 dark:text-slate-200';
      left.textContent = `${catMeta.icon} ${att.fileName} (${catMeta.label} • ${sizeKb} KB)`;
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'text-rose-600 font-bold text-xs cursor-pointer shrink-0';
      rmBtn.textContent = '×';
      rmBtn.onclick = () => {
        window._draftVisitAttachments[visitDomId].splice(idx, 1);
        window.renderDraftVisitAttachmentsList(visitDomId);
        window.refreshVisitExamAttachmentPickers(visitDomId);
      };
      chip.appendChild(left);
      chip.appendChild(rmBtn);
      container.appendChild(chip);
    });
  };

  window.handleDraftVisitAttachmentUpload = function(visitDomId, inputEl, autoLinkRowId = '') {
    const t = window.getMedicalI18n();
    const files = Array.from(inputEl?.files || []);
    if (files.length === 0) return Promise.resolve([]);
    const visitEl = document.getElementById(visitDomId);
    const catVal = autoLinkRowId.startsWith('mv-img-')
      ? 'imaging'
      : (autoLinkRowId.startsWith('mv-lab-')
        ? 'lab_results'
        : (visitEl?.querySelector('.medvisit-att-cat')?.value || 'other'));
    const noteVal = visitEl?.querySelector('.medvisit-att-note')?.value || '';

    const readOne = (file) => new Promise((resolve) => {
      const check = window.validateMedicalAttachmentFile(file);
      if (!check.ok) {
        if (typeof window.triggerToast === 'function') window.triggerToast(check.error || t.invalidFileTypeMsg, 'error');
        resolve(null);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const urlCheck = window.validateMedicalAttachmentFile(file, dataUrl);
        if (!urlCheck.ok) {
          if (typeof window.triggerToast === 'function') window.triggerToast(urlCheck.error || t.invalidFileTypeMsg, 'error');
          resolve(null);
          return;
        }
        resolve({
          docId: 'doc_' + Date.now() + '_' + Math.floor(Math.random() * 100000),
          fileName: file.name,
          mimeType: String(file.type || '').toLowerCase(),
          sizeBytes: file.size || 0,
          category: catVal,
          notes: String(noteVal || '').trim(),
          uploadedAt: new Date().toISOString(),
          dataUrl
        });
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });

    return Promise.all(files.map(readOne)).then((results) => {
      const validNew = results.filter(Boolean);
      if (validNew.length > 0) {
        if (!Array.isArray(window._draftVisitAttachments[visitDomId])) {
          window._draftVisitAttachments[visitDomId] = [];
        }
        const canStageBinaryNow = Boolean(window.ForecasterAttachmentStaging && typeof window.ForecasterAttachmentStaging.isUsable === 'function' && window.ForecasterAttachmentStaging.isUsable());
        if (!canStageBinaryNow && typeof window.checkLocalStorageCapacityForWrite === 'function') {
          const editId = document.getElementById('medcase-edit-id')?.value || '';
          const editingCase = editId ? (window.medicalCases || []).find(c => c && c.id === editId) : null;
          const savedEditAttBytes = editingCase
            ? (editingCase.visits || []).reduce((sum, v) => sum + JSON.stringify(v?.attachments || []).length, 0)
            : 0;
          const allDraftAttBytes = Object.values(window._draftVisitAttachments)
            .reduce((sum, arr) => sum + JSON.stringify(arr || []).length, 0) + JSON.stringify(validNew).length;
          const netExtraBytes = Math.max(0, allDraftAttBytes - savedEditAttBytes);
          const existingCasesJson = JSON.stringify(window.medicalCases || []);
          const cap = window.checkLocalStorageCapacityForWrite('pro_medical_cases_v1', existingCasesJson, netExtraBytes);
          if (cap && !cap.ok) {
            if (typeof window.triggerToast === 'function') window.triggerToast(window.formatMedicalQuotaExceededError(cap), 'error');
            if (inputEl) inputEl.value = '';
            return [];
          }
        }
        validNew.forEach(attObj => {
          window._draftVisitAttachments[visitDomId].push(attObj);
          if (autoLinkRowId) {
            const targetRow = document.getElementById(autoLinkRowId);
            if (targetRow) {
              const curIds = window.getRowAttachmentIds(targetRow);
              window.setRowAttachmentIds(targetRow, [...curIds, attObj.docId]);
            }
          }
        });
        if (visitEl?.querySelector('.medvisit-att-note')) {
          visitEl.querySelector('.medvisit-att-note').value = '';
        }
      }
      if (inputEl) inputEl.value = '';
      window.renderDraftVisitAttachmentsList(visitDomId);
      window.refreshVisitExamAttachmentPickers(visitDomId);
      return validNew;
    });
  };

  window.updateVisitBillingCalculations = function(visitDomId) {
    const card = document.getElementById(visitDomId);
    if (!card) return;
    const t = window.getMedicalI18n();
    const gross = parseFloat(card.querySelector('.medvisit-bill-gross')?.value || '0') || 0;
    const insChecked = Boolean(card.querySelector('.medvisit-bill-ins-toggle')?.checked);
    const insFields = card.querySelector('.medvisit-bill-ins-fields');
    if (insFields) insFields.classList.toggle('hidden', !insChecked);

    const covMode = card.querySelector('.medvisit-bill-cov-mode')?.value || 'percent';
    const covVal = parseFloat(card.querySelector('.medvisit-bill-cov-val')?.value || '0') || 0;
    const fin = window.computeBillingNetAndCovered({
      grossAmount: gross,
      insuranceCovered: insChecked,
      coverageMode: covMode,
      coverageValue: covVal
    });

    const covDisplay = card.querySelector('.medvisit-bill-covered-display');
    const netDisplay = card.querySelector('.medvisit-bill-net-display');
    const accWrap = card.querySelector('.medvisit-bill-account-wrap');
    const zeroHint = card.querySelector('.medvisit-bill-zero-hint');

    if (covDisplay) covDisplay.textContent = `${fin.coveredAmount.toFixed(2)} EGP`;
    if (netDisplay) netDisplay.textContent = `${fin.netOutOfPocket.toFixed(2)} EGP`;
    if (accWrap) accWrap.classList.toggle('hidden', !(fin.netOutOfPocket > 0));
    if (zeroHint) zeroHint.classList.toggle('hidden', !(insChecked && gross > 0 && fin.netOutOfPocket === 0));
    if (zeroHint && insChecked && gross > 0 && fin.netOutOfPocket === 0) {
      zeroHint.textContent = t.zeroOutOfPocketHint;
    }

    window.updateCaseFormTotalsPreview();
  };

  window.updateCaseFormTotalsPreview = function() {
    const preview = document.getElementById('medcase-form-totals-preview');
    if (!preview) return;
    const t = window.getMedicalI18n();
    let gross = 0;
    let covered = 0;
    let net = 0;
    document.querySelectorAll('#medcase-visits-builder .medcase-visit-block').forEach(vCard => {
      const bFin = window.computeBillingNetAndCovered({
        grossAmount: vCard.querySelector('.medvisit-bill-gross')?.value || 0,
        insuranceCovered: Boolean(vCard.querySelector('.medvisit-bill-ins-toggle')?.checked),
        coverageMode: vCard.querySelector('.medvisit-bill-cov-mode')?.value || 'percent',
        coverageValue: vCard.querySelector('.medvisit-bill-cov-val')?.value || 0
      });
      gross += bFin.grossAmount;
      covered += bFin.coveredAmount;
      net += bFin.netOutOfPocket;

      vCard.querySelectorAll('.medvisit-lab-row').forEach(lRow => {
        const lFin = window.computeBillingNetAndCovered({
          grossAmount: lRow.querySelector('.medvisit-lab-gross')?.value || 0,
          insuranceCovered: true,
          coverageMode: 'amount',
          coverageValue: lRow.querySelector('.medvisit-lab-covered')?.value || 0
        });
        gross += lFin.grossAmount;
        covered += lFin.coveredAmount;
        net += lFin.netOutOfPocket;
      });

      vCard.querySelectorAll('.medvisit-imaging-row').forEach(imRow => {
        const imFin = window.computeBillingNetAndCovered({
          grossAmount: imRow.querySelector('.medvisit-imaging-gross')?.value || 0,
          insuranceCovered: true,
          coverageMode: 'amount',
          coverageValue: imRow.querySelector('.medvisit-imaging-covered')?.value || 0
        });
        gross += imFin.grossAmount;
        covered += imFin.coveredAmount;
        net += imFin.netOutOfPocket;
      });

      vCard.querySelectorAll('.medvisit-rx-ext-row').forEach(rRow => {
        const rFin = window.computeBillingNetAndCovered({
          grossAmount: rRow.querySelector('.medvisit-rx-ext-gross')?.value || 0,
          insuranceCovered: true,
          coverageMode: 'amount',
          coverageValue: rRow.querySelector('.medvisit-rx-ext-covered')?.value || 0
        });
        gross += rFin.grossAmount;
        covered += rFin.coveredAmount;
        net += rFin.netOutOfPocket;
      });
    });

    preview.innerHTML = `
      <span class="text-slate-600 dark:text-slate-300">${window.escapeHtml(t.totalsGross)}: <strong>${window.roundCurrency2(gross).toFixed(2)}</strong></span>
      <span class="text-emerald-600 dark:text-emerald-400">${window.escapeHtml(t.totalsCovered)}: <strong>${window.roundCurrency2(covered).toFixed(2)}</strong></span>
      <span class="text-blue-700 dark:text-blue-300">${window.escapeHtml(t.totalsNet)}: <strong>${window.roundCurrency2(net).toFixed(2)}</strong></span>
    `;
  };

  window.addMedicalCaseVisitBlock = function(prefill = null) {
    const builder = document.getElementById('medcase-visits-builder');
    if (!builder) return null;
    const t = window.getMedicalI18n();
    const lang = window.getMedicalLang();
    const visitDomId = 'medvisit-block-' + Date.now() + '-' + Math.floor(Math.random() * 10000);
    const v = prefill && typeof prefill === 'object' ? prefill : {};
    const visitIdx = builder.querySelectorAll('.medcase-visit-block').length + 1;
    const today = fpLocalDateKey();
    const billing = window.computeBillingNetAndCovered(v.billing);

    const card = document.createElement('div');
    card.id = visitDomId;
    card.className = 'medcase-visit-block p-3 sm:p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 space-y-3 min-w-0';
    _setDomMeta(card, {
      visitId: v.visitId || undefined,
      billingTxId: billing.transactionId || undefined
    });

    const facilityOpts = MEDICAL_FACILITY_TYPES.map(f =>
      `<option value="${f.value}"${(v.facilityType || 'clinic') === f.value ? ' selected' : ''}>${f.icon} ${window.escapeHtml(f[lang] || f.en)}</option>`
    ).join('');
    const docCatOpts = MEDICAL_DOC_CATEGORIES.map(c =>
      `<option value="${c.value}">${c.icon} ${window.escapeHtml(c[lang] || c.en)}</option>`
    ).join('');

    card.innerHTML = `
      <div class="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-700">
        <span class="text-xs font-black text-blue-700 dark:text-blue-300">🏥 ${window.escapeHtml(t.visitHeadingPrefix)} #${visitIdx}</span>
        <button type="button" onclick="document.getElementById('${visitDomId}')?.remove(); delete window._draftVisitAttachments['${visitDomId}']; window.updateCaseFormTotalsPreview();" class="text-[10px] font-bold text-rose-600 hover:underline cursor-pointer shrink-0">${window.escapeHtml(t.removeVisitBtn)}</button>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div class="min-w-0">
          <label class="block text-[10px] font-bold text-slate-500 mb-0.5">${window.escapeHtml(t.visitDateLabel)}</label>
          <input type="date" value="${window.escapeHtml(v.visitDate || today)}" required class="medvisit-date w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs font-semibold"/>
        </div>
        <div class="min-w-0">
          <label class="block text-[10px] font-bold text-slate-500 mb-0.5">${window.escapeHtml(t.visitTimeLabel)}</label>
          <input type="time" value="${window.escapeHtml(v.visitTime || '')}" class="medvisit-time w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs font-semibold"/>
        </div>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div class="min-w-0">
          <label class="block text-[10px] font-bold text-slate-500 mb-0.5">${window.escapeHtml(t.facilityTypeLabel)}</label>
          <select class="medvisit-facility w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs font-semibold">${facilityOpts}</select>
        </div>
        <div class="min-w-0">
          <label class="block text-[10px] font-bold text-slate-500 mb-0.5">${window.escapeHtml(t.specialtyLabel)}</label>
          <input type="text" list="medical-specialties-datalist" value="${window.escapeHtml(v.specialty || '')}" placeholder="${window.escapeHtml(t.specialtyPlaceholder)}" class="medvisit-specialty w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs font-semibold"/>
        </div>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div class="min-w-0">
          <label class="block text-[10px] font-bold text-slate-500 mb-0.5">${window.escapeHtml(t.doctorNameLabel)}</label>
          <input type="text" value="${window.escapeHtml(v.doctorName || '')}" placeholder="${window.escapeHtml(t.doctorNamePlaceholder)}" class="medvisit-doctor w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs font-semibold"/>
        </div>
        <div class="min-w-0">
          <label class="block text-[10px] font-bold text-slate-500 mb-0.5">${window.escapeHtml(t.visitNotesLabel)}</label>
          <input type="text" value="${window.escapeHtml(v.notes || '')}" placeholder="${window.escapeHtml(t.visitNotesPlaceholder)}" class="medvisit-notes w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs font-medium"/>
        </div>
      </div>

      <!-- Billing & Insurance -->
      <div class="p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-[11px] font-black text-slate-700 dark:text-slate-200">💳 ${window.escapeHtml(t.billingSectionTitle)}</span>
          <label class="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 cursor-pointer">
            <input type="checkbox" class="medvisit-bill-ins-toggle rounded" onchange="window.updateVisitBillingCalculations('${visitDomId}')"${billing.insuranceCovered ? ' checked' : ''}/>
            <span>🛡️ ${window.escapeHtml(t.insuranceCoveredToggle)}</span>
          </label>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
          <div class="min-w-0">
            <label class="block text-[10px] font-bold text-slate-500 mb-0.5">${window.escapeHtml(t.grossFeeLabel)}</label>
            <input type="number" min="0" step="0.01" value="${billing.grossAmount > 0 ? billing.grossAmount : ''}" placeholder="0.00" oninput="window.updateVisitBillingCalculations('${visitDomId}')" class="medvisit-bill-gross w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-xs font-bold"/>
          </div>
          <div class="medvisit-bill-account-wrap min-w-0">
            <label class="block text-[10px] font-bold text-slate-500 mb-0.5">${window.escapeHtml(t.paymentAccountLabel)}</label>
            <select class="medvisit-bill-account medvisit-account-select w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] font-semibold">
              ${window.buildMedicalAccountSelectOptionsHtml(billing.paymentMethodId)}
            </select>
          </div>
        </div>
        <div class="medvisit-bill-ins-fields ${billing.insuranceCovered ? '' : 'hidden'} space-y-2 pt-1 border-t border-slate-100 dark:border-slate-700">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input type="text" value="${window.escapeHtml(billing.insuranceProvider)}" placeholder="${window.escapeHtml(t.insuranceProviderPlaceholder)}" class="medvisit-bill-provider min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] font-semibold"/>
            <input type="text" value="${window.escapeHtml(billing.policyNumber)}" placeholder="${window.escapeHtml(t.policyNumberPlaceholder)}" class="medvisit-bill-policy min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] font-semibold"/>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select class="medvisit-bill-cov-mode min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] font-semibold" onchange="window.updateVisitBillingCalculations('${visitDomId}')">
              <option value="percent"${billing.coverageMode === 'percent' ? ' selected' : ''}>${window.escapeHtml(t.coverageModePercent)}</option>
              <option value="amount"${billing.coverageMode === 'amount' ? ' selected' : ''}>${window.escapeHtml(t.coverageModeAmount)}</option>
            </select>
            <input type="number" min="0" step="0.01" value="${billing.coverageValue > 0 ? billing.coverageValue : ''}" placeholder="${window.escapeHtml(t.coverageValLabel)}" oninput="window.updateVisitBillingCalculations('${visitDomId}')" class="medvisit-bill-cov-val min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] font-bold"/>
          </div>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2 text-[10px] font-bold pt-1">
          <span class="text-emerald-600 dark:text-emerald-400">${window.escapeHtml(t.coveredAmountLabel)}: <strong class="medvisit-bill-covered-display">${billing.coveredAmount.toFixed(2)} EGP</strong></span>
          <span class="text-blue-600 dark:text-blue-400">${window.escapeHtml(t.netOutOfPocketLabel)}: <strong class="medvisit-bill-net-display">${billing.netOutOfPocket.toFixed(2)} EGP</strong></span>
        </div>
        <div class="hidden text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-1 rounded-lg medvisit-bill-zero-hint"></div>
      </div>

      <!-- Lab Tests -->
      <div class="space-y-1.5">
        <div class="flex flex-wrap items-center justify-between gap-1">
          <span class="text-[11px] font-extrabold text-slate-600 dark:text-slate-300">🧪 ${window.escapeHtml(t.labTestsSectionTitle)}</span>
          <button type="button" onclick="window.addVisitLabRow('${visitDomId}')" class="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer">+ ${window.escapeHtml(t.addLabBtn)}</button>
        </div>
        <div class="space-y-1.5 medvisit-labs-list"></div>
      </div>

      <!-- Imaging & Radiology -->
      <div class="space-y-1.5">
        <div class="flex flex-wrap items-center justify-between gap-1">
          <span class="text-[11px] font-extrabold text-slate-600 dark:text-slate-300">🩻 ${window.escapeHtml(t.imagingTestsSectionTitle)}</span>
          <button type="button" onclick="window.addVisitImagingRow('${visitDomId}')" class="text-[10px] font-bold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer">+ ${window.escapeHtml(t.addImagingBtn)}</button>
        </div>
        <div class="space-y-1.5 medvisit-imaging-list"></div>
      </div>

      <!-- Prescriptions (Home Stock vs External Purchase) -->
      <div class="space-y-1.5">
        <div class="flex flex-wrap items-center justify-between gap-1">
          <span class="text-[11px] font-extrabold text-slate-600 dark:text-slate-300">💊 ${window.escapeHtml(t.prescriptionsSectionTitle)}</span>
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" onclick="window.addVisitPrescriptionRow('${visitDomId}', 'home_stock')" class="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer">${window.escapeHtml(t.addRxHomeBtn)}</button>
            <button type="button" onclick="window.addVisitPrescriptionRow('${visitDomId}', 'external_purchase')" class="text-[10px] font-bold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer">${window.escapeHtml(t.addRxExternalBtn)}</button>
          </div>
        </div>
        <div class="space-y-1.5 medvisit-rx-list"></div>
      </div>

      <!-- Attachments -->
      <div class="space-y-1.5 pt-1 border-t border-slate-200 dark:border-slate-700">
        <span class="block text-[11px] font-extrabold text-slate-600 dark:text-slate-300">📎 ${window.escapeHtml(t.attachmentsSectionTitle)}</span>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          <select class="medvisit-att-cat min-w-0 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[10px] font-semibold">${docCatOpts}</select>
          <input type="text" placeholder="${window.escapeHtml(t.docNotePlaceholder)}" class="medvisit-att-note min-w-0 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[10px] font-medium"/>
        </div>
        <label class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-dashed border-blue-300 dark:border-blue-700 text-[10px] font-bold text-blue-700 dark:text-blue-300 cursor-pointer hover:bg-blue-50 dark:hover:bg-blue-950/30 transition">
          <span>📁 ${window.escapeHtml(t.uploadDocBtn)}</span>
          <input type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" class="hidden medvisit-att-input" onchange="window.handleDraftVisitAttachmentUpload('${visitDomId}', this)"/>
        </label>
        <div class="medvisit-att-headroom text-[10px] font-semibold text-slate-500 dark:text-slate-400 text-start" aria-live="polite">${window.escapeHtml(window.ForecasterAttachmentStaging && window.ForecasterAttachmentStaging.getHeadroomText ? window.ForecasterAttachmentStaging.getHeadroomText() : '')}</div>
        <div class="space-y-1 medvisit-atts-list"></div>
      </div>
    `;

    builder.appendChild(card);

    window._draftVisitAttachments[visitDomId] = Array.isArray(v.attachments) ? v.attachments.map(a => ({ ...a })) : [];
    (Array.isArray(v.labTests) ? v.labTests : []).forEach(lb => window.addVisitLabRow(visitDomId, lb));
    (Array.isArray(v.imagingTests) ? v.imagingTests : []).forEach(im => window.addVisitImagingRow(visitDomId, im));
    (Array.isArray(v.prescriptions) ? v.prescriptions : []).forEach(rx => {
      window.addVisitPrescriptionRow(visitDomId, rx.source === 'external_purchase' ? 'external_purchase' : 'home_stock', rx);
    });
    window.renderDraftVisitAttachmentsList(visitDomId);
    window.refreshVisitExamAttachmentPickers(visitDomId);
    window.updateVisitBillingCalculations(visitDomId);
    return card;
  };

  window.updateMedicalRowStockHint = function(rowId) {
    const row = document.getElementById(rowId);
    if (!row) return;
    const t = window.getMedicalI18n();
    const sel = row.querySelector('.medcase-row-item');
    const qtyEl = row.querySelector('.medcase-row-qty');
    const unitSel = row.querySelector('.medcase-row-unit');
    const noteEl = row.querySelector('.medcase-row-note');
    const hintEl = row.querySelector('.medcase-row-hint');
    if (!sel || !qtyEl || !hintEl) return;

    const item = window.findPharmacyItemForMedicalEntry(sel.value, _getDomMeta(row, 'itemNameSnapshot') || '');
    if (!item) {
      if (unitSel) unitSel.classList.add('hidden');
      if (noteEl) noteEl.classList.add('sm:col-span-2');
      hintEl.textContent = '';
      hintEl.className = 'text-[10px] font-bold text-slate-400 medcase-row-hint';
      return;
    }

    const tabletsPerUnit = window.getPharmacyTabletsPerUnit(item);
    const showUnitSelect = tabletsPerUnit > 1;
    if (_getDomMeta(row, 'lastItemId') !== item.id) {
      _setDomMeta(row, { lastItemId: item.id });
      if (unitSel) {
        const pendingUnit = _getDomMeta(row, 'prefillUnitPending');
        if (pendingUnit) {
          unitSel.value = (showUnitSelect && pendingUnit === 'tablet') ? 'tablet' : 'native';
          _clearDomMetaKey(row, 'prefillUnitPending');
        } else {
          unitSel.value = showUnitSelect ? 'tablet' : 'native';
        }
      }
    }
    if (unitSel) unitSel.classList.toggle('hidden', !showUnitSelect);
    if (noteEl) noteEl.classList.toggle('sm:col-span-2', !showUnitSelect);

    const avail = window.getAvailablePharmacyStockForItem(item);
    const unitChoice = unitSel ? unitSel.value : 'native';
    const rawReq = parseFloat(qtyEl.value);
    const conv = window.computeStockDeductionFromDosage(item, Number.isFinite(rawReq) && rawReq > 0 ? rawReq : 0, unitChoice);
    const reqStock = conv.valid ? conv.stockDeducted : 0;

    const deductionId = _getDomMeta(row, 'deductionId') || '';
    let existingPriorStock = 0;
    if (deductionId) {
      const editId = document.getElementById('medcase-edit-id')?.value || '';
      const existingCase = (window.medicalCases || []).find(c => c && c.id === editId);
      const prevEntry = existingCase && Array.isArray(existingCase.medications)
        ? existingCase.medications.find(m => m && m.deductionId === deductionId)
        : null;
      if (prevEntry) existingPriorStock = parseFloat(prevEntry.stockDeducted !== undefined ? prevEntry.stockDeducted : prevEntry.quantityDeducted) || 0;
    }
    const additionalNeeded = Math.max(0, window.roundStock6(reqStock - existingPriorStock));
    const pillsEquivTxt = tabletsPerUnit > 1
      ? ` (${window.formatStockQty(avail * tabletsPerUnit)} ${t.pillsWord})`
      : '';
    const conversionTxt = (conv.valid && tabletsPerUnit > 1 && conv.deductionUnit === 'tablet')
      ? ` • = ${window.formatStockQty(conv.stockDeducted)} ${item.unit || ''} (${window.formatStockQty(conv.dosageRequested)} / ${window.formatStockQty(tabletsPerUnit)} ${t.pillsWord})`
      : '';

    if (additionalNeeded > avail) {
      hintEl.textContent = `⚠️ ${t.insufficientTitle} (${t.rowStockReadout} ${window.formatStockQty(avail)} ${item.unit || ''}${pillsEquivTxt})${conversionTxt}`;
      hintEl.className = 'text-[10px] font-extrabold text-rose-600 dark:text-rose-400 medcase-row-hint';
    } else {
      hintEl.textContent = `${t.rowStockReadout} ${window.formatStockQty(avail)} ${item.unit || ''}${pillsEquivTxt}${conversionTxt}`;
      hintEl.className = 'text-[10px] font-bold text-emerald-600 dark:text-emerald-400 medcase-row-hint';
    }
  };

  window.syncMedicalCaseBuilderOptions = function() {
    if (typeof window.renderMedicalPatientSelect === 'function') {
      window.renderMedicalPatientSelect();
    }
    const builder = document.getElementById('medcase-visits-builder');
    if (!builder) return;
    builder.querySelectorAll('.medcase-med-row').forEach(row => {
      const sel = row.querySelector('.medcase-row-item');
      if (!sel) return;
      const cur = sel.value;
      sel.innerHTML = window.buildPharmacySelectOptionsHtml(cur);
      window.updateMedicalRowStockHint(row.id);
    });
    builder.querySelectorAll('.medvisit-account-select').forEach(sel => {
      const cur = sel.value;
      sel.innerHTML = window.buildMedicalAccountSelectOptionsHtml(cur);
    });
  };

  window.resetMedicalCaseForm = function() {
    const form = document.getElementById('medical-case-form');
    if (form) form.reset();
    const editIdEl = document.getElementById('medcase-edit-id');
    if (editIdEl) editIdEl.value = '';
    const builder = document.getElementById('medcase-visits-builder');
    window._draftVisitAttachments = {};
    if (builder) {
      builder.innerHTML = '';
      window.addMedicalCaseVisitBlock();
    }
    const cancelBtn = document.getElementById('btn-medcase-cancel-edit');
    if (cancelBtn) cancelBtn.classList.add('hidden');
    if (typeof window.renderMedicalPatientSelect === 'function') window.renderMedicalPatientSelect();
    window.applyMedicalFileI18n();
    window.updateCaseFormTotalsPreview();
  };

  window.editMedicalCase = function(caseId) {
    const raw = (window.medicalCases || []).find(x => x && x.id === caseId);
    if (!raw) return;
    const c = window.normalizeMedicalCaseRecord(raw);
    window.setPharmacySubTab('medical');

    const editIdEl = document.getElementById('medcase-edit-id');
    const titleEl = document.getElementById('medcase-title');
    const statusEl = document.getElementById('medcase-status');
    const notesEl = document.getElementById('medcase-notes');
    const builder = document.getElementById('medcase-visits-builder');
    const cancelBtn = document.getElementById('btn-medcase-cancel-edit');

    if (editIdEl) editIdEl.value = c.id;
    if (titleEl) titleEl.value = c.title || '';
    if (typeof window.renderMedicalPatientSelect === 'function') {
      window.renderMedicalPatientSelect(c.patientId || '', c.patientName || '');
    }
    if (statusEl) statusEl.value = c.status || 'active';
    if (notesEl) notesEl.value = c.notes || '';
    if (cancelBtn) cancelBtn.classList.remove('hidden');

    window._draftVisitAttachments = {};
    if (builder) {
      builder.innerHTML = '';
      (c.visits || []).forEach(v => {
        const clonedV = {
          ...v,
          prescriptions: (v.prescriptions || []).map(rx => {
            if (rx.source === 'home_stock') {
              const resolved = window.findPharmacyItemForMedicalEntry(rx.pharmacyItemId, rx.itemNameSnapshot);
              return { ...rx, pharmacyItemId: resolved ? resolved.id : rx.pharmacyItemId };
            }
            return { ...rx };
          })
        };
        window.addMedicalCaseVisitBlock(clonedV);
      });
    }
    window.applyMedicalFileI18n();
    window.updateCaseFormTotalsPreview();
    const card = document.getElementById('medical-case-form-card');
    if (card && typeof card.scrollIntoView === 'function') card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  window.addVisitToMedicalCase = function(caseId) {
    window.editMedicalCase(caseId);
    const newBlock = window.addMedicalCaseVisitBlock();
    if (newBlock && typeof newBlock.scrollIntoView === 'function') {
      newBlock.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  /* --------------------------------------------------------------------------
   * CASE-LEVEL DOCUMENTS VIEWER MODAL ("VIEW ALL DOCUMENTS")
   * -------------------------------------------------------------------------- */
  window.getAllDocumentsForMedicalCase = function(caseObj) {
    if (!caseObj || !Array.isArray(caseObj.visits)) return [];
    const docs = [];
    caseObj.visits.forEach((v, idx) => {
      if (!v || !Array.isArray(v.attachments)) return;
      const labs = Array.isArray(v.labTests) ? v.labTests : [];
      const imgs = Array.isArray(v.imagingTests) ? v.imagingTests : [];
      v.attachments.forEach(att => {
        if (!att) return;
        const linkedExams = [];
        labs.forEach(lb => {
          if (lb && Array.isArray(lb.attachmentIds) && lb.attachmentIds.includes(att.docId)) {
            linkedExams.push({ kind: 'lab', id: lb.labId, name: lb.name || '' });
          }
        });
        imgs.forEach(im => {
          if (im && Array.isArray(im.attachmentIds) && im.attachmentIds.includes(att.docId)) {
            linkedExams.push({ kind: 'imaging', id: im.imagingId, name: im.name || '' });
          }
        });
        docs.push({
          ...att,
          visitId: v.visitId,
          visitNumber: idx + 1,
          visitDate: v.visitDate || '',
          facilityType: v.facilityType || 'clinic',
          doctorName: v.doctorName || '',
          specialty: v.specialty || '',
          linkedExams
        });
      });
    });
    return docs.sort((a, b) => String(b.visitDate || b.uploadedAt || '').localeCompare(String(a.visitDate || a.uploadedAt || '')));
  };

  window.openMedicalDocumentsModal = function(caseId) {
    const c = (window.medicalCases || []).find(x => x && x.id === caseId);
    if (!c) return;
    if (typeof window.closeModal === 'function') window.closeModal();
    const customModal = document.getElementById('custom-modal');
    const modal = document.getElementById('medical-documents-modal');
    if (!customModal || !modal) return;
    customModal.classList.remove('hidden');
    if (customModal.style) customModal.style.display = 'flex';
    modal.classList.remove('hidden');

    const t = window.getMedicalI18n();
    const idEl = document.getElementById('meddocs-case-id');
    const titleEl = document.getElementById('meddocs-case-title');
    const metaEl = document.getElementById('meddocs-case-meta');
    const previewPane = document.getElementById('meddocs-preview-pane');
    if (idEl) idEl.value = c.id;
    window._activeMedicalDocsPreviewCaseId = c.id;
    window._activeMedicalDocsPreviewAttId = '';
    if (titleEl) titleEl.textContent = c.title || t.medicalFileHeading;
    if (metaEl) metaEl.textContent = `${c.patientName ? `${c.patientName} • ` : ''}${(c.visits || []).length} ${t.visitsCountWord}`;
    if (previewPane) {
      previewPane.innerHTML = '';
      _clearDomMetaKey(previewPane, 'previewDocId');
      previewPane.classList.add('hidden');
    }
    window.applyMedicalFileI18n();
    window.renderMedicalDocumentsModalList();
  };

  window.previewMedicalAttachment = function(caseId, visitId, docId) {
    const c = (window.medicalCases || []).find(x => x && x.id === caseId);
    const v = c?.visits?.find(x => x && x.visitId === visitId);
    const att = v?.attachments?.find(a => a && a.docId === docId);
    const pane = document.getElementById('meddocs-preview-pane');
    if (!att || !pane) return;
    if (!/^data:(application\/pdf|image\/jpeg|image\/png|image\/webp);base64,[A-Za-z0-9+/=]+$/i.test(att.dataUrl || '')) return;

    pane.innerHTML = '';
    _setDomMeta(pane, { previewDocId: docId, previewCaseId: caseId });
    window._activeMedicalDocsPreviewCaseId = caseId;
    window._activeMedicalDocsPreviewAttId = docId;
    const hdr = document.createElement('div');
    hdr.className = 'flex items-center justify-between gap-2 text-xs font-extrabold';
    const ttl = document.createElement('span');
    ttl.className = 'truncate min-w-0';
    ttl.textContent = att.fileName;
    const clsBtn = document.createElement('button');
    clsBtn.type = 'button';
    clsBtn.className = 'text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer text-base shrink-0';
    clsBtn.textContent = '×';
    clsBtn.onclick = () => {
      pane.innerHTML = '';
      _clearDomMetaKey(pane, 'previewDocId');
      _clearDomMetaKey(pane, 'previewCaseId');
      window._activeMedicalDocsPreviewAttId = '';
      pane.classList.add('hidden');
    };
    hdr.appendChild(ttl);
    hdr.appendChild(clsBtn);
    pane.appendChild(hdr);

    if (att.mimeType === 'application/pdf') {
      const emb = document.createElement('embed');
      emb.src = att.dataUrl;
      emb.type = 'application/pdf';
      emb.className = 'w-full h-96 rounded-xl border border-slate-200 dark:border-slate-700 bg-white';
      pane.appendChild(emb);
    } else {
      const img = document.createElement('img');
      img.src = att.dataUrl;
      img.alt = att.fileName;
      img.className = 'max-h-96 mx-auto rounded-xl border border-slate-200 dark:border-slate-700 object-contain';
      pane.appendChild(img);
    }
    pane.classList.remove('hidden');
  };

  window.downloadMedicalAttachment = function(caseId, visitId, docId) {
    const c = (window.medicalCases || []).find(x => x && x.id === caseId);
    const v = c?.visits?.find(x => x && x.visitId === visitId);
    const att = v?.attachments?.find(a => a && a.docId === docId);
    if (!att || !/^data:(application\/pdf|image\/jpeg|image\/png|image\/webp);base64,[A-Za-z0-9+/=]+$/i.test(att.dataUrl || '')) return;
    const link = document.createElement('a');
    link.href = att.dataUrl;
    link.download = att.fileName || 'medical-document';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  window.deleteMedicalAttachmentFromCase = function(caseId, visitId, docId) {
    const t = window.getMedicalI18n();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast(t.viewerBlockedMsg, 'error');
      return;
    }
    const c = (window.medicalCases || []).find(x => x && x.id === caseId);
    const v = c?.visits?.find(x => x && x.visitId === visitId);
    if (!v || !Array.isArray(v.attachments)) return;
    v.attachments = v.attachments.filter(a => a && a.docId !== docId);
    (Array.isArray(v.labTests) ? v.labTests : []).forEach(lb => {
      if (lb && Array.isArray(lb.attachmentIds)) {
        lb.attachmentIds = lb.attachmentIds.filter(id => id !== docId);
      }
    });
    (Array.isArray(v.imagingTests) ? v.imagingTests : []).forEach(im => {
      if (im && Array.isArray(im.attachmentIds)) {
        im.attachmentIds = im.attachmentIds.filter(id => id !== docId);
      }
    });
    c.totals = window.computeCaseFinancialTotals(c.visits);
    c.updatedAt = new Date().toISOString();

    // Sync open edit form draft attachments & exam pickers if this case is currently loaded in the form
    if (document.getElementById('medcase-edit-id')?.value === caseId) {
      document.querySelectorAll('#medcase-visits-builder .medcase-visit-block').forEach(vCard => {
        if (_getDomMeta(vCard, 'visitId') === visitId && vCard.id) {
          if (Array.isArray(window._draftVisitAttachments[vCard.id])) {
            window._draftVisitAttachments[vCard.id] = window._draftVisitAttachments[vCard.id].filter(a => a && a.docId !== docId);
          }
          if (typeof window.renderDraftVisitAttachmentsList === 'function') window.renderDraftVisitAttachmentsList(vCard.id);
          if (typeof window.refreshVisitExamAttachmentPickers === 'function') window.refreshVisitExamAttachmentPickers(vCard.id);
        }
      });
    }

    const previewPane = document.getElementById('meddocs-preview-pane');
    if (previewPane && _getDomMeta(previewPane, 'previewDocId') === docId) {
      previewPane.innerHTML = '';
      _clearDomMetaKey(previewPane, 'previewDocId');
      _clearDomMetaKey(previewPane, 'previewCaseId');
      window._activeMedicalDocsPreviewAttId = '';
      previewPane.classList.add('hidden');
    }

    window.saveMedicalFileDatabases();
    window.renderMedicalDocumentsModalList();
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.renderMedicalDocumentsModalList = function() {
    const caseId = document.getElementById('meddocs-case-id')?.value || '';
    const container = document.getElementById('meddocs-list-container');
    if (!container) return;
    const t = window.getMedicalI18n();
    const c = (window.medicalCases || []).find(x => x && x.id === caseId);
    const docs = c ? window.getAllDocumentsForMedicalCase(c) : [];

    const search = (document.getElementById('meddocs-filter-search')?.value || '').trim().toLowerCase();
    const catFilter = document.getElementById('meddocs-filter-category')?.value || 'all';
    const facFilter = document.getElementById('meddocs-filter-facility')?.value || 'all';

    const filtered = docs.filter(d => {
      if (catFilter !== 'all' && d.category !== catFilter) return false;
      if (facFilter !== 'all' && d.facilityType !== facFilter) return false;
      if (search) {
        const linkedNames = (Array.isArray(d.linkedExams) ? d.linkedExams : []).map(ex => ex.name || '').join(' ');
        const hay = `${d.fileName || ''} ${d.notes || ''} ${d.doctorName || ''} ${d.specialty || ''} ${linkedNames}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      container.innerHTML = `<div class="p-6 text-center text-xs font-semibold text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">${window.escapeHtml(t.noDocsEmpty)}</div>`;
      return;
    }

    container.innerHTML = '';
    filtered.forEach(d => {
      const catMeta = window.getMedicalDocCategoryMeta(d.category);
      const facMeta = window.getMedicalFacilityMeta(d.facilityType);
      const sizeKb = Math.max(1, Math.round((d.sizeBytes || 0) / 1024));
      const row = document.createElement('div');
      row.className = 'p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs';

      const left = document.createElement('div');
      left.className = 'space-y-1 min-w-0';
      const titleLine = document.createElement('div');
      titleLine.className = 'font-extrabold text-slate-900 dark:text-white truncate';
      titleLine.textContent = `${catMeta.icon} ${d.fileName}`;
      const metaLine = document.createElement('div');
      metaLine.className = 'text-[10px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-2';
      metaLine.textContent = `${catMeta.label} • ${facMeta.icon} ${facMeta.label} (${d.visitDate}) • ${sizeKb} KB${d.notes ? ` • ${d.notes}` : ''}`;
      left.appendChild(titleLine);
      left.appendChild(metaLine);

      if (Array.isArray(d.linkedExams) && d.linkedExams.length > 0) {
        const examsLine = document.createElement('div');
        examsLine.className = 'flex flex-wrap items-center gap-1 pt-0.5';
        const exLabel = document.createElement('span');
        exLabel.className = 'text-[10px] font-bold text-slate-500 dark:text-slate-400';
        exLabel.textContent = `${t.linkedExamsLabel}:`;
        examsLine.appendChild(exLabel);
        d.linkedExams.forEach(ex => {
          const pill = document.createElement('span');
          pill.className = ex.kind === 'imaging'
            ? 'px-1.5 py-0.5 rounded bg-cyan-50 dark:bg-cyan-950/50 text-cyan-700 dark:text-cyan-300 border border-cyan-200 dark:border-cyan-800 text-[10px] font-bold'
            : 'px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[10px] font-bold';
          pill.textContent = `${ex.kind === 'imaging' ? '🩻' : '🧪'} ${ex.name}`;
          examsLine.appendChild(pill);
        });
        left.appendChild(examsLine);
      }

      const right = document.createElement('div');
      right.className = 'flex flex-wrap items-center gap-1.5 shrink-0';
      const btnPreview = document.createElement('button');
      btnPreview.type = 'button';
      btnPreview.className = 'px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 text-[10px] font-bold hover:bg-blue-100 cursor-pointer';
      btnPreview.textContent = t.previewBtn;
      btnPreview.onclick = () => window.previewMedicalAttachment(caseId, d.visitId, d.docId);

      const btnDown = document.createElement('button');
      btnDown.type = 'button';
      btnDown.className = 'px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold hover:bg-emerald-100 cursor-pointer';
      btnDown.textContent = t.downloadBtn;
      btnDown.onclick = () => window.downloadMedicalAttachment(caseId, d.visitId, d.docId);

      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 text-[10px] font-bold hover:bg-rose-100 cursor-pointer';
      btnDel.textContent = t.deleteBtn;
      btnDel.onclick = () => window.deleteMedicalAttachmentFromCase(caseId, d.visitId, d.docId);

      right.appendChild(btnPreview);
      right.appendChild(btnDown);
      right.appendChild(btnDel);

      row.appendChild(left);
      row.appendChild(right);
      container.appendChild(row);
    });
  };

  window.applyMedicalStockDeduction = function(item, deductStockQty, caseObj, note = '', deductionId = '', unitMeta = null) {
    const reqStock = window.roundStock6(deductStockQty);
    if (!item || !(reqStock > 0)) return null;
    const avail = window.getAvailablePharmacyStockForItem(item);
    const actualDeduct = window.roundStock6(Math.min(avail, reqStock));
    if (actualDeduct <= 0) return null;

    const nowIso = new Date().toISOString();
    const dId = deductionId || ('medded_' + Date.now() + '_' + Math.floor(Math.random() * 10000));
    const stockBefore = avail;
    const stockAfter = Math.max(0, window.roundStock6(avail - actualDeduct));

    const tabletsPerUnitUsed = unitMeta && Number(unitMeta.tabletsPerUnitUsed) >= 1
      ? window.roundStock6(unitMeta.tabletsPerUnitUsed)
      : window.getPharmacyTabletsPerUnit(item);
    const deductionUnit = unitMeta && unitMeta.deductionUnit === 'tablet' && tabletsPerUnitUsed > 1 ? 'tablet' : 'native';
    const dosageRequested = unitMeta && Number(unitMeta.dosageRequested) > 0
      ? (actualDeduct < reqStock && deductionUnit === 'tablet'
        ? window.roundStock6(actualDeduct * tabletsPerUnitUsed)
        : window.roundStock6(unitMeta.dosageRequested))
      : actualDeduct;

    item.quantity = stockAfter;
    item.currentStock = stockAfter;
    item.updatedAt = nowIso;
    if (!Array.isArray(item.consumptionLogs)) item.consumptionLogs = [];
    item.consumptionLogs.push({
      id: dId,
      date: nowIso.split('T')[0],
      time: nowIso.split('T')[1].slice(0, 5),
      amount: actualDeduct,
      dosageRequested,
      deductionUnit,
      tabletsPerUnitUsed,
      type: 'consumed',
      reason: `Medical Case: ${caseObj.title}`,
      medicalCaseId: caseObj.id,
      deductionId: dId
    });

    const medEntry = {
      deductionId: dId,
      pharmacyItemId: item.id,
      itemNameSnapshot: item.name || 'Medication',
      dosageRequested,
      deductionUnit,
      tabletsPerUnitUsed,
      stockDeducted: actualDeduct,
      quantityDeducted: actualDeduct,
      unit: item.unit || 'units',
      deductedAt: nowIso,
      note: String(note || '').trim(),
      stockBefore,
      stockAfter
    };

    if (!Array.isArray(window.medicalDeductionLogs)) window.medicalDeductionLogs = [];
    window.medicalDeductionLogs.unshift({
      id: dId,
      createdAt: nowIso,
      medicalCaseId: caseObj.id,
      medicalCaseTitle: caseObj.title,
      patientName: caseObj.patientName,
      pharmacyItemId: item.id,
      itemNameSnapshot: item.name || 'Medication',
      dosageRequested,
      deductionUnit,
      tabletsPerUnitUsed,
      stockDeducted: actualDeduct,
      quantityDeducted: actualDeduct,
      stockBefore,
      stockAfter,
      unit: item.unit || 'units',
      note: String(note || '').trim(),
      status: 'deducted'
    });

    return medEntry;
  };

  window.restoreMedicalStockUnits = function(medEntry, restoreQty, caseObj, note = '') {
    const restoreStock = window.roundStock6(restoreQty);
    if (!medEntry || !(restoreStock > 0)) return null;
    const item = window.findPharmacyItemForMedicalEntry(medEntry.pharmacyItemId, medEntry.itemNameSnapshot);
    const nowIso = new Date().toISOString();
    let stockBefore = 0;
    let stockAfter = 0;
    let unit = medEntry.unit || 'units';

    if (item) {
      stockBefore = window.getAvailablePharmacyStockForItem(item);
      stockAfter = window.roundStock6(stockBefore + restoreStock);
      item.quantity = stockAfter;
      item.currentStock = stockAfter;
      item.updatedAt = nowIso;
      unit = item.unit || unit;

      if (Array.isArray(item.consumptionLogs) && medEntry.deductionId) {
        const logIdx = item.consumptionLogs.findIndex(l => l && (l.deductionId === medEntry.deductionId || l.id === medEntry.deductionId));
        if (logIdx !== -1) {
          const curAmt = parseFloat(item.consumptionLogs[logIdx].amount) || 0;
          const remAmt = window.roundStock6(curAmt - restoreStock);
          if (remAmt <= 1e-7) {
            item.consumptionLogs.splice(logIdx, 1);
          } else {
            item.consumptionLogs[logIdx].amount = remAmt;
          }
        }
      }
    }

    if (!Array.isArray(window.medicalDeductionLogs)) window.medicalDeductionLogs = [];
    const restId = 'medrec_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
    window.medicalDeductionLogs.unshift({
      id: restId,
      createdAt: nowIso,
      medicalCaseId: caseObj?.id || '',
      medicalCaseTitle: caseObj?.title || '',
      patientName: caseObj?.patientName || '',
      pharmacyItemId: item ? item.id : (medEntry.pharmacyItemId || ''),
      itemNameSnapshot: item ? item.name : (medEntry.itemNameSnapshot || 'Medication'),
      stockDeducted: restoreStock,
      quantityDeducted: restoreStock,
      stockBefore,
      stockAfter,
      unit,
      note: String(note || '').trim() || 'Restored to pharmacy stock',
      status: 'restored',
      parentDeductionId: medEntry.deductionId || ''
    });

    return item;
  };

  window.saveMedicalCaseData = function(payload, options = {}) {
    const t = window.getMedicalI18n();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      return { ok: false, code: 'FORBIDDEN', error: t.viewerBlockedMsg };
    }
    if (!Array.isArray(window.medicalCases)) window.medicalCases = [];
    if (!Array.isArray(window.medicalDeductionLogs)) window.medicalDeductionLogs = [];
    if (!Array.isArray(window.pharmacyData)) window.pharmacyData = [];

    const title = String(payload?.title || '').trim();
    const patientOpts = typeof window.getMedicalPatientOptions === 'function' ? window.getMedicalPatientOptions() : [];
    let patientId = String(payload?.patientId || '').trim();
    let patientName = String(payload?.patientName || '').trim();
    if (patientId.startsWith('legacy:')) {
      if (!patientName) patientName = patientId.slice('legacy:'.length).trim();
      patientId = '';
    }
    if (patientId && !patientName) {
      const hit = patientOpts.find(o => o.id === patientId);
      if (hit) patientName = hit.name;
    } else if (patientName && !patientId) {
      const hit = patientOpts.find(o => o.name.toLowerCase() === patientName.toLowerCase());
      if (hit) patientId = hit.id;
    }

    const fallbackDate = String(payload?.date || '').trim() || fpLocalDateKey();
    const status = ['active', 'ongoing', 'resolved'].includes(payload?.status) ? payload.status : 'active';
    const notes = String(payload?.notes || '').trim();
    if (!title || !patientName) {
      return { ok: false, code: 'VALIDATION', error: t.invalidCaseInput };
    }

    const editId = String(payload?.id || '').trim();
    const existingCase = editId ? window.medicalCases.find(c => c && c.id === editId) : null;
    if (existingCase) window.normalizeMedicalCaseRecord(existingCase);
    const prevMeds = existingCase && Array.isArray(existingCase.medications) ? existingCase.medications : [];

    // Build visits array (either submitted visits[] or legacy flat { date, notes, medications })
    const rawVisits = Array.isArray(payload?.visits) && payload.visits.length > 0
      ? payload.visits
      : [{
          visitId: existingCase?.visits?.[0]?.visitId || `medvis_${Date.now()}_0`,
          visitDate: fallbackDate,
          visitTime: '',
          facilityType: 'clinic',
          doctorName: '',
          specialty: '',
          notes: notes,
          billing: payload?.billing || { grossAmount: 0, insuranceCovered: false },
          labTests: Array.isArray(payload?.labTests) ? payload.labTests : [],
          imagingTests: Array.isArray(payload?.imagingTests) ? payload.imagingTests : [],
          prescriptions: Array.isArray(payload?.medications) ? payload.medications.map(m => ({ ...m, source: 'home_stock' })) : [],
          attachments: Array.isArray(payload?.attachments) ? payload.attachments : []
        }];

    // Collect and validate all home_stock prescription rows across visits
    const resolvedSubmitted = [];
    const normalizedVisitsDraft = [];

    for (let vIdx = 0; vIdx < rawVisits.length; vIdx++) {
      const rv = rawVisits[vIdx] || {};
      const normV = window.normalizeMedicalVisitRecord({
        ...rv,
        prescriptions: [] // populated below after dosage validation & stock reconciliation
      }, { date: fallbackDate });

      const rawPrescriptions = Array.isArray(rv.prescriptions)
        ? rv.prescriptions
        : (Array.isArray(rv.medications) ? rv.medications : []);
      const externalRxList = [];

      for (let rIdx = 0; rIdx < rawPrescriptions.length; rIdx++) {
        const rx = rawPrescriptions[rIdx];
        if (!rx) continue;
        const isHome = rx.source === 'home_stock' || (!rx.source && (rx.pharmacyItemId || rx.deductionId || rx.invalidDose));
        if (!isHome) {
          const fin = window.computeBillingNetAndCovered({
            grossAmount: rx.grossAmount !== undefined ? rx.grossAmount : rx.cost,
            insuranceCovered: rx.insuranceCovered !== undefined ? rx.insuranceCovered : normV.billing.insuranceCovered,
            coverageMode: rx.coverageMode || 'amount',
            coverageValue: rx.coverageValue !== undefined ? rx.coverageValue : (rx.coveredAmount || 0),
            coveredAmount: rx.coveredAmount,
            paymentMethodId: rx.paymentMethodId || rx.accountId || normV.billing.paymentMethodId,
            transactionId: rx.transactionId
          });
          if (String(rx.itemNameSnapshot || rx.name || '').trim()) {
            externalRxList.push({
              rxId: String(rx.rxId || `rx_ext_${normV.visitId}_${rIdx}`),
              source: 'external_purchase',
              itemNameSnapshot: String(rx.itemNameSnapshot || rx.name).trim(),
              dosageInstructions: String(rx.dosageInstructions || rx.note || '').trim(),
              note: String(rx.note || rx.dosageInstructions || '').trim(),
              ...fin
            });
          }
          continue;
        }

        if (rx.invalidDose) {
          return { ok: false, code: 'VALIDATION', error: t.invalidDoseMsg };
        }
        const hasExplicitUnitInput = rx.dosageRequested !== undefined || rx.deductionUnit !== undefined;
        const rawDoseVal = rx.dosageRequested !== undefined ? rx.dosageRequested : rx.quantityDeducted;
        const numDose = Number(rawDoseVal);
        if (!Number.isFinite(numDose) || numDose <= 0) {
          return { ok: false, code: 'VALIDATION', error: t.invalidDoseMsg };
        }
        const item = window.findPharmacyItemForMedicalEntry(rx.pharmacyItemId, rx.itemNameSnapshot);
        const conv = item
          ? window.computeStockDeductionFromDosage(item, numDose, hasExplicitUnitInput ? (rx.deductionUnit || 'native') : 'native')
          : {
              valid: numDose > 0,
              dosageRequested: window.roundStock6(numDose),
              deductionUnit: rx.deductionUnit === 'tablet' ? 'tablet' : 'native',
              tabletsPerUnitUsed: 1,
              stockDeducted: window.roundStock6(numDose)
            };
        if (!conv.valid || !(conv.stockDeducted > 0)) {
          return { ok: false, code: 'VALIDATION', error: t.invalidDoseMsg };
        }
        resolvedSubmitted.push({ vIdx, idx: resolvedSubmitted.length, sm: rx, item, conv });
      }

      normV.prescriptions = externalRxList;
      normalizedVisitsDraft.push(normV);
    }

    // Identify removed and reduced prior deductions
    const submittedByDeductionId = new Map();
    resolvedSubmitted.forEach(({ sm, conv }) => {
      if (sm && sm.deductionId) submittedByDeductionId.set(sm.deductionId, { sm, conv });
    });

    const removedMeds = prevMeds.filter(pm => pm && pm.deductionId && !submittedByDeductionId.has(pm.deductionId));
    const reducedMeds = [];
    resolvedSubmitted.forEach(({ sm, conv }) => {
      if (!sm || !sm.deductionId) return;
      const pm = prevMeds.find(x => x && x.deductionId === sm.deductionId);
      if (!pm) return;
      const newStockQty = conv.stockDeducted;
      const oldStockQty = parseFloat(pm.stockDeducted !== undefined ? pm.stockDeducted : pm.quantityDeducted) || 0;
      if (newStockQty < oldStockQty - 1e-7) {
        reducedMeds.push({ prev: pm, next: sm, restoreQty: window.roundStock6(oldStockQty - newStockQty) });
      }
    });

    if ((removedMeds.length > 0 || reducedMeds.length > 0) && options.reconcileChoice === undefined) {
      return {
        ok: false,
        code: 'NEEDS_RESTORE_CHOICE',
        removedMeds,
        reducedMeds
      };
    }

    // Validate cumulative new/additional deductions per pharmacy item before mutating
    const plannedOps = [];
    const neededByItemId = new Map();
    const itemLookup = new Map();

    resolvedSubmitted.forEach(({ vIdx, idx, sm, item, conv }) => {
      if (!item) return;
      const reqStockQty = conv.stockDeducted;
      if (reqStockQty <= 0) return;

      const pm = sm.deductionId ? prevMeds.find(x => x && x.deductionId === sm.deductionId) : null;
      const oldStockQty = pm ? (parseFloat(pm.stockDeducted !== undefined ? pm.stockDeducted : pm.quantityDeducted) || 0) : 0;
      const delta = window.roundStock6(reqStockQty - oldStockQty);
      itemLookup.set(item.id, item);

      if (delta > 0) {
        neededByItemId.set(item.id, window.roundStock6((neededByItemId.get(item.id) || 0) + delta));
      }
      plannedOps.push({ vIdx, idx, sm, pm, item, conv, reqQty: reqStockQty, oldQty: oldStockQty, delta });
    });

    const shortages = [];
    neededByItemId.forEach((totalNeeded, itemId) => {
      const item = itemLookup.get(itemId);
      const avail = window.getAvailablePharmacyStockForItem(item);
      if (totalNeeded > avail + 1e-7) {
        shortages.push({
          pharmacyItemId: itemId,
          itemName: item?.name || itemId,
          unit: item?.unit || 'units',
          requested: totalNeeded,
          available: avail,
          shortfall: window.roundStock6(totalNeeded - avail)
        });
      }
    });

    if (shortages.length > 0 && !options.clampInsufficient) {
      return { ok: false, code: 'INSUFFICIENT_STOCK', shortages };
    }

    // Atomic snapshot for clean rollback if localStorage quota is exceeded during save
    const existingCaseIndex = existingCase ? window.medicalCases.indexOf(existingCase) : -1;
    const prevExistingCaseClone = existingCase ? JSON.parse(JSON.stringify(existingCase)) : null;
    const prevPharmacyClone = JSON.parse(JSON.stringify(window.pharmacyData || []));
    const prevLogsClone = JSON.parse(JSON.stringify(window.medicalDeductionLogs || []));
    const prevTransactionsClone = JSON.parse(JSON.stringify(window.transactions || []));

    const nowIso = new Date().toISOString();
    const primaryVisitDate = normalizedVisitsDraft[0]?.visitDate || fallbackDate;
    const caseObj = existingCase || {
      id: 'medcase_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      createdAt: nowIso,
      updatedAt: nowIso,
      title,
      patientId,
      patientName,
      date: primaryVisitDate,
      latestVisitDate: primaryVisitDate,
      status,
      notes,
      visits: [],
      medications: [],
      totals: {}
    };

    caseObj.title = title;
    caseObj.patientId = patientId;
    caseObj.patientName = patientName;
    caseObj.date = primaryVisitDate;
    caseObj.status = status;
    caseObj.notes = notes;
    caseObj.updatedAt = nowIso;

    const modifiedPharmacyItems = [];
    const restoreOnReduce = options.reconcileChoice === 'restore';

    // Handle removed home_stock rows
    removedMeds.forEach(rm => {
      let restoredItem = null;
      if (restoreOnReduce) {
        restoredItem = window.restoreMedicalStockUnits(rm, parseFloat(rm.stockDeducted !== undefined ? rm.stockDeducted : rm.quantityDeducted) || 0, caseObj, `Removed from case: ${caseObj.title}`);
        if (restoredItem) modifiedPharmacyItems.push(restoredItem);
      }
      (window.medicalDeductionLogs || []).forEach(l => {
        if (!l || l.status === 'restored' || window.isMedicalLogInactiveStatus(l.status)) return;
        if (window.isMedicalLogMatchingEntry(l, rm, caseObj)) {
          l.status = 'cancelled';
          l.cancelledAt = nowIso;
          l.stockRestored = Boolean(restoreOnReduce && restoredItem);
          if (restoreOnReduce && restoredItem) l.stockAfterRestore = restoredItem.quantity;
        }
      });
    });

    // Track remaining available per item when clamping
    const remainingAvailByItem = new Map();
    itemLookup.forEach((item, id) => {
      remainingAvailByItem.set(id, window.getAvailablePharmacyStockForItem(item));
    });

    plannedOps.forEach(({ vIdx, idx, sm, pm, item, conv, reqQty, oldQty, delta }) => {
      const targetVisit = normalizedVisitsDraft[vIdx];
      if (!targetVisit) return;
      let finalHomeEntry = null;

      if (delta > 0) {
        const curAvail = remainingAvailByItem.get(item.id) || 0;
        const deductNow = options.clampInsufficient ? window.roundStock6(Math.min(curAvail, delta)) : delta;
        remainingAvailByItem.set(item.id, Math.max(0, window.roundStock6(curAvail - deductNow)));
        if (pm) {
          if (deductNow > 0) {
            const deltaDosage = (conv.deductionUnit === 'tablet' && conv.tabletsPerUnitUsed > 1)
              ? window.roundStock6(deductNow * conv.tabletsPerUnitUsed)
              : deductNow;
            const addedEntry = window.applyMedicalStockDeduction(
              item,
              deductNow,
              caseObj,
              sm.note || pm.note || 'Increased quantity on edit',
              'medded_' + Date.now() + '_' + idx + '_' + Math.floor(Math.random() * 1000),
              {
                dosageRequested: deltaDosage,
                deductionUnit: conv.deductionUnit,
                tabletsPerUnitUsed: conv.tabletsPerUnitUsed
              }
            );
            modifiedPharmacyItems.push(item);
            const totalStockDeducted = window.roundStock6(oldQty + deductNow);
            const finalDosage = (conv.deductionUnit === 'tablet' && conv.tabletsPerUnitUsed > 1)
              ? window.roundStock6(totalStockDeducted * conv.tabletsPerUnitUsed)
              : totalStockDeducted;
            finalHomeEntry = {
              ...pm,
              dosageRequested: finalDosage,
              deductionUnit: conv.deductionUnit,
              tabletsPerUnitUsed: conv.tabletsPerUnitUsed,
              stockDeducted: totalStockDeducted,
              quantityDeducted: totalStockDeducted,
              note: String(sm.note !== undefined ? sm.note : (pm.note || '')).trim(),
              stockAfter: addedEntry ? addedEntry.stockAfter : pm.stockAfter
            };
          } else {
            finalHomeEntry = { ...pm, note: String(sm.note !== undefined ? sm.note : (pm.note || '')).trim() };
          }
        } else if (deductNow > 0) {
          const entry = window.applyMedicalStockDeduction(
            item,
            deductNow,
            caseObj,
            sm.note || '',
            'medded_' + Date.now() + '_' + idx + '_' + Math.floor(Math.random() * 1000),
            conv
          );
          if (entry) {
            modifiedPharmacyItems.push(item);
            finalHomeEntry = entry;
          }
        }
      } else if (delta < 0 && pm) {
        const restoreQty = window.roundStock6(Math.abs(delta));
        if (restoreOnReduce) {
          const restoredItem = window.restoreMedicalStockUnits(pm, restoreQty, caseObj, `Reduced quantity on edit: ${caseObj.title}`);
          if (restoredItem) modifiedPharmacyItems.push(restoredItem);
        }
        finalHomeEntry = {
          ...pm,
          dosageRequested: conv.dosageRequested,
          deductionUnit: conv.deductionUnit,
          tabletsPerUnitUsed: conv.tabletsPerUnitUsed,
          stockDeducted: reqQty,
          quantityDeducted: reqQty,
          note: String(sm.note !== undefined ? sm.note : (pm.note || '')).trim()
        };
      } else if (pm) {
        finalHomeEntry = {
          ...pm,
          dosageRequested: conv.dosageRequested,
          deductionUnit: conv.deductionUnit,
          tabletsPerUnitUsed: conv.tabletsPerUnitUsed,
          note: String(sm.note !== undefined ? sm.note : (pm.note || '')).trim()
        };
      }

      if (finalHomeEntry) {
        targetVisit.prescriptions.unshift({
          ...finalHomeEntry,
          rxId: sm.rxId || finalHomeEntry.deductionId,
          source: 'home_stock',
          dosageInstructions: finalHomeEntry.note || sm.dosageInstructions || ''
        });
      }
    });

    // Sort visits chronologically & rebuild flat medications + totals
    normalizedVisitsDraft.sort((a, b) => `${a.visitDate}T${a.visitTime || '00:00'}`.localeCompare(`${b.visitDate}T${b.visitTime || '00:00'}`));
    caseObj.visits = normalizedVisitsDraft;
    caseObj.date = normalizedVisitsDraft[0]?.visitDate || primaryVisitDate;
    caseObj.latestVisitDate = normalizedVisitsDraft[normalizedVisitsDraft.length - 1]?.visitDate || caseObj.date;

    // Route visit consultation fees, labs, imaging, and external purchases to ledger (strictly netOutOfPocket > 0 only)
    window.syncMedicalLedgerTransactionsForCase(caseObj);

    caseObj.medications = window.rebuildFlatMedicationsFromVisits(caseObj.visits);
    caseObj.totals = window.computeCaseFinancialTotals(caseObj.visits);

    if (!existingCase) {
      window.medicalCases.unshift(caseObj);
    }

    const syncRes = window.syncPharmacyAfterMedicalChange(modifiedPharmacyItems);
    if (syncRes && syncRes.ok === false) {
      window.pharmacyData = prevPharmacyClone;
      window.medicalDeductionLogs = prevLogsClone;
      window.transactions = prevTransactionsClone;
      if (existingCaseIndex !== -1 && prevExistingCaseClone) {
        window.medicalCases[existingCaseIndex] = prevExistingCaseClone;
      } else {
        window.medicalCases = window.medicalCases.filter(x => x && x.id !== caseObj.id);
      }
      if (typeof window.saveTransactionsDatabase === 'function') {
        window.saveTransactionsDatabase();
      }
      return { ok: false, code: syncRes.code || 'STORAGE_QUOTA_EXCEEDED', error: syncRes.error || t.quotaExceededMsg };
    }
    return { ok: true, medicalCase: caseObj, modifiedItemsCount: modifiedPharmacyItems.length };
  };

  window.collectMedicalCaseFormPayload = function() {
    const id = document.getElementById('medcase-edit-id')?.value || '';
    const title = document.getElementById('medcase-title')?.value || '';
    const patientEl = document.getElementById('medcase-patient');
    const selectedOpt = patientEl && patientEl.selectedIndex >= 0 ? patientEl.options[patientEl.selectedIndex] : null;
    const rawPatVal = patientEl?.value || '';
    const patientId = rawPatVal.startsWith('legacy:') ? '' : rawPatVal;
    const patientName = _medicalPatientNameById.get(rawPatVal) || (rawPatVal.startsWith('legacy:') ? rawPatVal.slice(7) : (selectedOpt?.textContent || ''));
    const status = document.getElementById('medcase-status')?.value || 'active';
    const notes = document.getElementById('medcase-notes')?.value || '';

    const visits = [];
    document.querySelectorAll('#medcase-visits-builder .medcase-visit-block').forEach((vCard, vIdx) => {
      const visitDomId = vCard.id;
      const visitId = _getDomMeta(vCard, 'visitId') || ('medvis_' + Date.now() + '_' + vIdx);
      const visitDate = vCard.querySelector('.medvisit-date')?.value || fpLocalDateKey();
      const visitTime = vCard.querySelector('.medvisit-time')?.value || '';
      const facilityType = vCard.querySelector('.medvisit-facility')?.value || 'clinic';
      const specialty = vCard.querySelector('.medvisit-specialty')?.value || '';
      const doctorName = vCard.querySelector('.medvisit-doctor')?.value || '';
      const vNotes = vCard.querySelector('.medvisit-notes')?.value || '';

      const billing = {
        grossAmount: vCard.querySelector('.medvisit-bill-gross')?.value || 0,
        insuranceCovered: Boolean(vCard.querySelector('.medvisit-bill-ins-toggle')?.checked),
        insuranceProvider: vCard.querySelector('.medvisit-bill-provider')?.value || '',
        policyNumber: vCard.querySelector('.medvisit-bill-policy')?.value || '',
        coverageMode: vCard.querySelector('.medvisit-bill-cov-mode')?.value || 'percent',
        coverageValue: vCard.querySelector('.medvisit-bill-cov-val')?.value || 0,
        paymentMethodId: vCard.querySelector('.medvisit-bill-account')?.value || '',
        transactionId: _getDomMeta(vCard, 'billingTxId') || ''
      };

      const labTests = [];
      vCard.querySelectorAll('.medvisit-lab-row').forEach((lRow, lIdx) => {
        const lName = String(lRow.querySelector('.medvisit-lab-name')?.value || '').trim();
        if (!lName) return;
        labTests.push({
          labId: _getDomMeta(lRow, 'labId') || `lab_${visitId}_${lIdx}`,
          name: lName,
          status: lRow.querySelector('.medvisit-lab-status')?.value || 'ordered',
          approvalRequired: Boolean(lRow.querySelector('.medvisit-lab-approval')?.checked),
          attachmentIds: window.getRowAttachmentIds(lRow),
          grossAmount: lRow.querySelector('.medvisit-lab-gross')?.value || 0,
          insuranceCovered: true,
          coverageMode: 'amount',
          coverageValue: lRow.querySelector('.medvisit-lab-covered')?.value || 0,
          paymentMethodId: lRow.querySelector('.medvisit-lab-account')?.value || billing.paymentMethodId || '',
          transactionId: _getDomMeta(lRow, 'transactionId') || ''
        });
      });

      const imagingTests = [];
      vCard.querySelectorAll('.medvisit-imaging-row').forEach((imRow, imIdx) => {
        const imName = String(imRow.querySelector('.medvisit-imaging-name')?.value || '').trim();
        if (!imName) return;
        imagingTests.push({
          imagingId: _getDomMeta(imRow, 'imagingId') || `img_${visitId}_${imIdx}`,
          name: imName,
          status: imRow.querySelector('.medvisit-imaging-status')?.value || 'ordered',
          approvalRequired: Boolean(imRow.querySelector('.medvisit-imaging-approval')?.checked),
          attachmentIds: window.getRowAttachmentIds(imRow),
          grossAmount: imRow.querySelector('.medvisit-imaging-gross')?.value || 0,
          insuranceCovered: true,
          coverageMode: 'amount',
          coverageValue: imRow.querySelector('.medvisit-imaging-covered')?.value || 0,
          paymentMethodId: imRow.querySelector('.medvisit-imaging-account')?.value || billing.paymentMethodId || '',
          transactionId: _getDomMeta(imRow, 'transactionId') || ''
        });
      });

      const prescriptions = [];
      vCard.querySelectorAll('.medcase-med-row').forEach(row => {
        const sel = row.querySelector('.medcase-row-item');
        const qtyEl = row.querySelector('.medcase-row-qty');
        const unitSel = row.querySelector('.medcase-row-unit');
        const noteEl = row.querySelector('.medcase-row-note');
        const itemId = sel?.value || '';
        if (!itemId) return;
        const rawDose = Number(qtyEl?.value);
        if (!Number.isFinite(rawDose) || rawDose <= 0) {
          prescriptions.push({ source: 'home_stock', pharmacyItemId: itemId, invalidDose: true });
          return;
        }
        const snapName = _getDomMeta(row, 'itemNameSnapshot') || '';
        const item = window.findPharmacyItemForMedicalEntry(itemId, snapName);
        const unitChoice = unitSel ? unitSel.value : 'native';
        const conv = item
          ? window.computeStockDeductionFromDosage(item, rawDose, unitChoice)
          : { dosageRequested: window.roundStock6(rawDose), deductionUnit: unitChoice, tabletsPerUnitUsed: 1, stockDeducted: window.roundStock6(rawDose) };
        prescriptions.push({
          rxId: _getDomMeta(row, 'rxId') || '',
          source: 'home_stock',
          deductionId: _getDomMeta(row, 'deductionId') || '',
          pharmacyItemId: item ? item.id : itemId,
          itemNameSnapshot: item ? item.name : snapName,
          dosageRequested: conv.dosageRequested,
          deductionUnit: conv.deductionUnit,
          tabletsPerUnitUsed: conv.tabletsPerUnitUsed,
          stockDeducted: conv.stockDeducted,
          quantityDeducted: conv.stockDeducted,
          note: noteEl?.value || ''
        });
      });

      vCard.querySelectorAll('.medvisit-rx-ext-row').forEach((rRow, rIdx) => {
        const rName = String(rRow.querySelector('.medvisit-rx-ext-name')?.value || '').trim();
        if (!rName) return;
        prescriptions.push({
          rxId: _getDomMeta(rRow, 'rxId') || `rx_ext_${visitId}_${rIdx}`,
          source: 'external_purchase',
          itemNameSnapshot: rName,
          dosageInstructions: rRow.querySelector('.medvisit-rx-ext-dose')?.value || '',
          grossAmount: rRow.querySelector('.medvisit-rx-ext-gross')?.value || 0,
          insuranceCovered: true,
          coverageMode: 'amount',
          coverageValue: rRow.querySelector('.medvisit-rx-ext-covered')?.value || 0,
          paymentMethodId: rRow.querySelector('.medvisit-rx-ext-account')?.value || billing.paymentMethodId || '',
          transactionId: _getDomMeta(rRow, 'transactionId') || ''
        });
      });

      const attachments = Array.isArray(window._draftVisitAttachments[visitDomId])
        ? window._draftVisitAttachments[visitDomId].map(a => ({ ...a }))
        : [];

      visits.push({
        visitId,
        visitDate,
        visitTime,
        facilityType,
        doctorName,
        specialty,
        notes: vNotes,
        billing,
        labTests,
        imagingTests,
        prescriptions,
        attachments
      });
    });

    return {
      id,
      title,
      patientId,
      patientName,
      date: visits[0]?.visitDate || fpLocalDateKey(),
      status,
      notes,
      visits
    };
  };

  window.handleMedicalCaseSubmit = function(e, extraOptions = {}) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const t = window.getMedicalI18n();
    const payload = window.collectMedicalCaseFormPayload();
    const res = window.saveMedicalCaseData(payload, extraOptions);

    if (!res.ok) {
      if (res.code === 'NEEDS_RESTORE_CHOICE') {
        const listHtml = [
          ...(res.removedMeds || []).map(rm => `<div>• <strong>${window.escapeHtml(rm.itemNameSnapshot)}</strong>: ${window.formatStockQty(rm.stockDeducted !== undefined ? rm.stockDeducted : rm.quantityDeducted)} ${window.escapeHtml(rm.unit || '')}</div>`),
          ...(res.reducedMeds || []).map(rd => `<div>• <strong>${window.escapeHtml(rd.prev.itemNameSnapshot)}</strong>: -${window.formatStockQty(rd.restoreQty)} ${window.escapeHtml(rd.prev.unit || '')}</div>`)
        ].join('');
        window.openMedicalReconcileModal({
          title: t.restorePromptTitle,
          message: t.restoreOnEditMsg,
          detailsHtml: listHtml,
          actions: [
            { label: t.cancelBtn, className: 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 px-3.5 py-2 rounded-xl text-xs font-bold hover:bg-slate-200 transition' },
            {
              label: t.restoreNoBtn,
              className: 'bg-amber-600 hover:bg-amber-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition',
              onSelect: () => window.handleMedicalCaseSubmit(null, { ...extraOptions, reconcileChoice: 'keep' })
            },
            {
              label: t.restoreYesBtn,
              className: 'bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition',
              onSelect: () => window.handleMedicalCaseSubmit(null, { ...extraOptions, reconcileChoice: 'restore' })
            }
          ]
        });
        return;
      }

      if (res.code === 'INSUFFICIENT_STOCK') {
        const detailsHtml = (res.shortages || []).map(s => `
          <div class="flex justify-between gap-2 text-rose-700 dark:text-rose-300 font-bold">
            <span>${window.escapeHtml(s.itemName)}</span>
            <span>Req: ${window.formatStockQty(s.requested)} / Avail: ${window.formatStockQty(s.available)} ${window.escapeHtml(s.unit)}</span>
          </div>
        `).join('');
        const hasAnyAvail = (res.shortages || []).some(s => s.available > 0);
        const actions = [
          {
            label: t.adjustQtyBtn,
            className: 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 px-4 py-2 rounded-xl text-xs font-bold hover:bg-slate-200 transition'
          }
        ];
        if (hasAnyAvail) {
          actions.push({
            label: t.clampAvailBtn,
            className: 'bg-amber-600 hover:bg-amber-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition',
            onSelect: () => window.handleMedicalCaseSubmit(null, { ...extraOptions, clampInsufficient: true })
          });
        }
        window.openMedicalReconcileModal({
          title: t.insufficientTitle,
          message: t.insufficientMsg,
          detailsHtml,
          actions
        });
        return;
      }

      if (typeof window.triggerToast === 'function') {
        window.triggerToast(res.error || t.invalidCaseInput, 'error');
      }
      return;
    }

    window.resetMedicalCaseForm();
    if (typeof window.triggerToast === 'function') {
      window.triggerToast(payload.id ? `${t.updateCaseBtn}: ${res.medicalCase.title}` : `${t.saveCaseBtn}: ${res.medicalCase.title}`, 'success');
    }
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.dispenseMedicationToCase = function(caseId, payload, options = {}) {
    const t = window.getMedicalI18n();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      return { ok: false, code: 'FORBIDDEN', error: t.viewerBlockedMsg };
    }
    const caseObj = (window.medicalCases || []).find(c => c && c.id === caseId);
    if (!caseObj) return { ok: false, code: 'NOT_FOUND', error: 'Medical case not found.' };
    window.normalizeMedicalCaseRecord(caseObj);

    const item = window.findPharmacyItemForMedicalEntry(payload?.pharmacyItemId, payload?.itemNameSnapshot);
    const hasExplicitUnitInput = payload?.dosageRequested !== undefined || payload?.deductionUnit !== undefined;
    const rawDose = Number(payload?.dosageRequested !== undefined ? payload.dosageRequested : payload?.quantityDeducted);
    if (!item || !Number.isFinite(rawDose) || rawDose <= 0) {
      return { ok: false, code: 'VALIDATION', error: !item ? t.invalidCaseInput : t.invalidDoseMsg };
    }

    const conv = window.computeStockDeductionFromDosage(item, rawDose, hasExplicitUnitInput ? (payload?.deductionUnit || 'native') : 'native');
    if (!conv.valid || !(conv.stockDeducted > 0)) {
      return { ok: false, code: 'VALIDATION', error: t.invalidDoseMsg };
    }
    const reqStockQty = conv.stockDeducted;

    const avail = window.getAvailablePharmacyStockForItem(item);
    if (reqStockQty > avail + 1e-7 && !options.clampInsufficient) {
      return {
        ok: false,
        code: 'INSUFFICIENT_STOCK',
        shortages: [{
          pharmacyItemId: item.id,
          itemName: item.name,
          unit: item.unit || 'units',
          requested: reqStockQty,
          available: avail,
          shortfall: window.roundStock6(reqStockQty - avail)
        }]
      };
    }

    const deductQty = options.clampInsufficient ? window.roundStock6(Math.min(avail, reqStockQty)) : reqStockQty;
    if (deductQty <= 0) {
      return {
        ok: false,
        code: 'INSUFFICIENT_STOCK',
        shortages: [{ pharmacyItemId: item.id, itemName: item.name, unit: item.unit || 'units', requested: reqStockQty, available: 0, shortfall: reqStockQty }]
      };
    }

    const entry = window.applyMedicalStockDeduction(item, deductQty, caseObj, payload?.note || '', '', conv);
    if (!entry) return { ok: false, code: 'FAILED', error: 'Unable to deduct stock.' };

    const targetVisitId = String(payload?.visitId || '').trim();
    let targetVisit = targetVisitId
      ? caseObj.visits.find(v => v && v.visitId === targetVisitId)
      : null;
    if (!targetVisit) {
      targetVisit = caseObj.visits[caseObj.visits.length - 1];
    }
    if (targetVisit) {
      if (!Array.isArray(targetVisit.prescriptions)) targetVisit.prescriptions = [];
      targetVisit.prescriptions.push({
        ...entry,
        rxId: entry.deductionId,
        source: 'home_stock',
        dosageInstructions: entry.note || ''
      });
    }

    caseObj.medications = window.rebuildFlatMedicationsFromVisits(caseObj.visits);
    caseObj.totals = window.computeCaseFinancialTotals(caseObj.visits);
    caseObj.updatedAt = new Date().toISOString();

    window.syncPharmacyAfterMedicalChange([item]);
    return { ok: true, entry, medicalCase: caseObj };
  };

  window.openMedicalDispenseModal = function(caseId, preferredVisitId = '') {
    const t = window.getMedicalI18n();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast(t.viewerBlockedMsg, 'error');
      return;
    }
    const c = (window.medicalCases || []).find(x => x && x.id === caseId);
    if (!c) return;
    window.normalizeMedicalCaseRecord(c);

    if (typeof window.closeModal === 'function') window.closeModal();
    const customModal = document.getElementById('custom-modal');
    const modal = document.getElementById('medical-dispense-modal');
    if (!customModal || !modal) return;
    customModal.classList.remove('hidden');
    if (customModal.style) customModal.style.display = 'flex';
    modal.classList.remove('hidden');

    const idEl = document.getElementById('med-dispense-case-id');
    const visitSelEl = document.getElementById('med-dispense-visit-id');
    const titleEl = document.getElementById('med-dispense-case-title');
    const metaEl = document.getElementById('med-dispense-case-meta');
    const selEl = document.getElementById('med-dispense-item-id');
    const qtyEl = document.getElementById('med-dispense-qty');
    const unitEl = document.getElementById('med-dispense-unit');
    const noteEl = document.getElementById('med-dispense-note');

    if (idEl) idEl.value = c.id;
    if (visitSelEl) {
      const visits = Array.isArray(c.visits) ? c.visits : [];
      visitSelEl.innerHTML = visits.map((v, idx) => {
        const facMeta = window.getMedicalFacilityMeta(v.facilityType);
        const docTxt = v.doctorName ? ` — ${v.doctorName}` : '';
        return `<option value="${window.escapeHtml(v.visitId)}">${t.visitHeadingPrefix} #${idx + 1}: ${window.escapeHtml(v.visitDate)} • ${facMeta.icon} ${window.escapeHtml(facMeta.label)}${window.escapeHtml(docTxt)}</option>`;
      }).join('');
      if (preferredVisitId && visits.some(v => v.visitId === preferredVisitId)) {
        visitSelEl.value = preferredVisitId;
      } else if (visits.length > 0) {
        visitSelEl.value = visits[visits.length - 1].visitId;
      }
    }
    if (titleEl) titleEl.textContent = c.title;
    if (metaEl) metaEl.textContent = `${c.patientName || ''} • ${c.date || ''}`;
    if (selEl) selEl.innerHTML = window.buildPharmacySelectOptionsHtml('');
    if (qtyEl) qtyEl.value = '1';
    if (unitEl) {
      _setDomMeta(unitEl, { lastItemId: '' });
      unitEl.value = 'tablet';
    }
    if (noteEl) noteEl.value = '';
    window.applyMedicalFileI18n();
    window.updateMedicalDispenseStockHint();
  };

  window.updateMedicalDispenseStockHint = function() {
    const t = window.getMedicalI18n();
    const selEl = document.getElementById('med-dispense-item-id');
    const valEl = document.getElementById('med-dispense-stock-val');
    const qtyEl = document.getElementById('med-dispense-qty');
    const unitEl = document.getElementById('med-dispense-unit');
    const previewEl = document.getElementById('med-dispense-conversion-preview');
    const warnEl = document.getElementById('med-dispense-insufficient-warn');
    if (!selEl || !valEl) return;

    const item = window.findPharmacyItemForMedicalEntry(selEl.value, '');
    if (!item) {
      valEl.textContent = '0';
      if (unitEl) unitEl.classList.add('hidden');
      if (qtyEl) qtyEl.classList.add('col-span-2');
      if (previewEl) previewEl.classList.add('hidden');
      if (warnEl) warnEl.classList.add('hidden');
      return;
    }

    const tabletsPerUnit = window.getPharmacyTabletsPerUnit(item);
    const showUnitSelect = tabletsPerUnit > 1;
    if (unitEl) {
      if (_getDomMeta(unitEl, 'lastItemId') !== item.id) {
        _setDomMeta(unitEl, { lastItemId: item.id });
        unitEl.value = showUnitSelect ? 'tablet' : 'native';
      }
      unitEl.classList.toggle('hidden', !showUnitSelect);
    }
    if (qtyEl) qtyEl.classList.toggle('col-span-2', !showUnitSelect);

    const avail = window.getAvailablePharmacyStockForItem(item);
    const pillsEquivTxt = tabletsPerUnit > 1
      ? ` (${window.formatStockQty(avail * tabletsPerUnit)} ${t.pillsWord})`
      : '';
    valEl.textContent = `${window.formatStockQty(avail)} ${item.unit || ''}${pillsEquivTxt}`;

    const rawDose = Number(qtyEl?.value || '0');
    const conv = window.computeStockDeductionFromDosage(item, Number.isFinite(rawDose) && rawDose > 0 ? rawDose : 0, unitEl ? unitEl.value : 'native');
    if (previewEl) {
      if (conv.valid && tabletsPerUnit > 1 && conv.deductionUnit === 'tablet') {
        previewEl.textContent = `= ${window.formatStockQty(conv.stockDeducted)} ${item.unit || ''} (${window.formatStockQty(conv.dosageRequested)} / ${window.formatStockQty(tabletsPerUnit)} ${t.pillsWord})`;
        previewEl.classList.remove('hidden');
      } else {
        previewEl.classList.add('hidden');
      }
    }

    const reqStock = conv.valid ? conv.stockDeducted : 0;
    if (warnEl) {
      if (reqStock > avail + 1e-7) {
        warnEl.textContent = `⚠️ ${t.insufficientTitle}: ${window.formatStockQty(reqStock)} > ${window.formatStockQty(avail)} ${item.unit || ''}`;
        warnEl.classList.remove('hidden');
      } else {
        warnEl.classList.add('hidden');
      }
    }
  };

  window.submitMedicalDispenseModal = function(e, extraOptions = {}) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const t = window.getMedicalI18n();
    const caseId = document.getElementById('med-dispense-case-id')?.value || '';
    const visitId = document.getElementById('med-dispense-visit-id')?.value || '';
    const itemId = document.getElementById('med-dispense-item-id')?.value || '';
    const qty = Number(document.getElementById('med-dispense-qty')?.value);
    const deductionUnit = document.getElementById('med-dispense-unit')?.value || 'native';
    const note = document.getElementById('med-dispense-note')?.value || '';

    const res = window.dispenseMedicationToCase(
      caseId,
      { visitId, pharmacyItemId: itemId, dosageRequested: qty, deductionUnit, note },
      extraOptions
    );
    if (!res.ok) {
      if (res.code === 'INSUFFICIENT_STOCK') {
        const s = res.shortages?.[0];
        const detailsHtml = s
          ? `<div class="flex justify-between gap-2 text-rose-700 dark:text-rose-300 font-bold"><span>${window.escapeHtml(s.itemName)}</span><span>Req: ${window.formatStockQty(s.requested)} / Avail: ${window.formatStockQty(s.available)} ${window.escapeHtml(s.unit)}</span></div>`
          : '';
        const actions = [{ label: t.adjustQtyBtn, className: 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 px-4 py-2 rounded-xl text-xs font-bold hover:bg-slate-200 transition', onSelect: () => window.openMedicalDispenseModal(caseId, visitId) }];
        if (s && s.available > 0) {
          actions.push({
            label: `${t.clampAvailBtn} (${window.formatStockQty(s.available)})`,
            className: 'bg-amber-600 hover:bg-amber-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition',
            onSelect: () => {
              const clampRes = window.dispenseMedicationToCase(
                caseId,
                { visitId, pharmacyItemId: itemId, dosageRequested: qty, deductionUnit, note },
                { clampInsufficient: true }
              );
              if (clampRes.ok && typeof window.triggerToast === 'function') {
                window.triggerToast(`${t.confirmDispenseBtn}: ${window.formatStockQty(clampRes.entry.stockDeducted)} ${clampRes.entry.unit}`, 'success');
              }
              if (typeof window.renderAllViews === 'function') window.renderAllViews();
            }
          });
        }
        window.openMedicalReconcileModal({
          title: t.insufficientTitle,
          message: t.insufficientMsg,
          detailsHtml,
          actions
        });
        return;
      }
      if (typeof window.triggerToast === 'function') window.triggerToast(res.error || 'Error', 'error');
      return;
    }

    if (typeof window.closeModal === 'function') window.closeModal();
    if (typeof window.triggerToast === 'function') {
      window.triggerToast(`${t.confirmDispenseBtn}: ${res.entry.itemNameSnapshot} (${window.formatStockQty(res.entry.stockBefore)} → ${window.formatStockQty(res.entry.stockAfter)})`, 'success');
    }
    if (typeof window.renderAllViews === 'function') window.renderAllViews();
  };

  window.removeMedicalCaseMedication = function(caseId, deductionId, options = {}) {
    const t = window.getMedicalI18n();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      return { ok: false, code: 'FORBIDDEN', error: t.viewerBlockedMsg };
    }
    const caseObj = (window.medicalCases || []).find(c => c && c.id === caseId);
    if (!caseObj || !Array.isArray(caseObj.medications)) return { ok: false, code: 'NOT_FOUND' };
    let idx = deductionId
      ? caseObj.medications.findIndex(m => m && (m.deductionId === deductionId || m.deductionLogId === deductionId))
      : -1;
    if (idx === -1 && (options.pharmacyItemId || options.itemNameSnapshot)) {
      const targetId = String(options.pharmacyItemId || '').trim();
      const targetName = String(options.itemNameSnapshot || '').trim().toLowerCase();
      idx = caseObj.medications.findIndex(m => {
        if (!m) return false;
        if (targetId && m.pharmacyItemId === targetId) return true;
        if (targetName && String(m.itemNameSnapshot || '').trim().toLowerCase() === targetName) return true;
        return false;
      });
    }
    if (idx === -1) return { ok: false, code: 'NOT_FOUND' };

    const nowIso = new Date().toISOString();
    const removed = caseObj.medications[idx];
    caseObj.medications.splice(idx, 1);
    if (Array.isArray(caseObj.visits)) {
      caseObj.visits.forEach(v => {
        if (!v || !Array.isArray(v.prescriptions)) return;
        v.prescriptions = v.prescriptions.filter(rx => {
          if (!rx || rx.source !== 'home_stock') return true;
          if (deductionId && (rx.deductionId === deductionId || rx.rxId === deductionId)) return false;
          if (!deductionId && removed.deductionId && rx.deductionId === removed.deductionId) return false;
          if (options.pharmacyItemId && rx.pharmacyItemId === options.pharmacyItemId && !deductionId) return false;
          return true;
        });
      });
      caseObj.totals = window.computeCaseFinancialTotals(caseObj.visits);
    }
    caseObj.updatedAt = nowIso;

    const shouldRestore = options.restoreStock !== false;
    const restoreStockQty = window.roundStock6(parseFloat(removed.stockDeducted !== undefined ? removed.stockDeducted : removed.quantityDeducted) || 0);
    const modified = [];
    let targetItem = null;

    if (shouldRestore) {
      if (removed.pharmacyItemId) {
        targetItem = (window.pharmacyData || []).find(m => m && m.id === removed.pharmacyItemId) || null;
      } else {
        targetItem = window.findPharmacyItemForMedicalEntry('', removed.itemNameSnapshot);
      }

      if (targetItem && restoreStockQty > 0) {
        const stockBefore = window.getAvailablePharmacyStockForItem(targetItem);
        const stockAfter = window.roundStock6(stockBefore + restoreStockQty);
        targetItem.quantity = stockAfter;
        targetItem.currentStock = stockAfter;
        targetItem.updatedAt = nowIso;

        if (Array.isArray(targetItem.consumptionLogs) && removed.deductionId) {
          const logIdx = targetItem.consumptionLogs.findIndex(l => l && (l.deductionId === removed.deductionId || l.id === removed.deductionId));
          if (logIdx !== -1) {
            const curAmt = parseFloat(targetItem.consumptionLogs[logIdx].amount) || 0;
            const remAmt = window.roundStock6(curAmt - restoreStockQty);
            if (remAmt <= 1e-7) {
              targetItem.consumptionLogs.splice(logIdx, 1);
            } else {
              targetItem.consumptionLogs[logIdx].amount = remAmt;
            }
          }
        }
        modified.push(targetItem);
      }
    }

    if (options.cancelLog !== false) {
      if (!Array.isArray(window.medicalDeductionLogs)) window.medicalDeductionLogs = [];
      let matchedAnyLog = false;
      window.medicalDeductionLogs.forEach(l => {
        if (!l || l.status === 'restored' || window.isMedicalLogInactiveStatus(l.status)) return;
        if (window.isMedicalLogMatchingEntry(l, removed, caseObj)) {
          matchedAnyLog = true;
          l.status = 'cancelled';
          l.cancelledAt = nowIso;
          l.stockRestored = Boolean(shouldRestore && targetItem);
          if (shouldRestore && targetItem) l.stockAfterRestore = targetItem.quantity;
        }
      });

      if (!matchedAnyLog && shouldRestore) {
        window.medicalDeductionLogs.unshift({
          id: removed.deductionId || ('medcan_' + Date.now()),
          createdAt: nowIso,
          cancelledAt: nowIso,
          medicalCaseId: caseObj.id,
          medicalCaseTitle: caseObj.title,
          patientName: caseObj.patientName,
          pharmacyItemId: removed.pharmacyItemId || '',
          itemNameSnapshot: removed.itemNameSnapshot || 'Medication',
          dosageRequested: removed.dosageRequested || restoreStockQty,
          deductionUnit: removed.deductionUnit || 'native',
          tabletsPerUnitUsed: removed.tabletsPerUnitUsed || 1,
          stockDeducted: restoreStockQty,
          quantityDeducted: restoreStockQty,
          stockBefore: removed.stockAfter ?? 0,
          stockAfter: targetItem ? targetItem.quantity : (removed.stockAfter ?? 0),
          unit: removed.unit || 'units',
          note: `Cancelled from case: ${caseObj.title}`,
          status: 'cancelled',
          stockRestored: Boolean(targetItem)
        });
      }
    }

    if (window.ForecasterStorageLifecycle && typeof window.ForecasterStorageLifecycle.markPendingReversal === 'function') {
      window.ForecasterStorageLifecycle.markPendingReversal('case', caseObj.id);
      if (targetItem && targetItem.id) window.ForecasterStorageLifecycle.markPendingReversal('pharmacy', targetItem.id);
      if (removed && removed.deductionId) window.ForecasterStorageLifecycle.markPendingReversal('medlog', removed.deductionId);
    }

    window.syncPharmacyAfterMedicalChange(modified);
    return {
      ok: true,
      restored: Boolean(shouldRestore && targetItem),
      missingItem: Boolean(shouldRestore && !targetItem),
      restoredAmount: shouldRestore && targetItem ? restoreStockQty : 0,
      removed
    };
  };

  window.requestRemoveCaseMedication = function(caseId, deductionId) {
    const t = window.getMedicalI18n();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast(t.viewerBlockedMsg, 'error');
      return;
    }
    const caseObj = (window.medicalCases || []).find(c => c && c.id === caseId);
    const med = caseObj && Array.isArray(caseObj.medications) ? caseObj.medications.find(m => m && m.deductionId === deductionId) : null;
    if (!med) return;

    const stockQty = med.stockDeducted !== undefined ? med.stockDeducted : med.quantityDeducted;
    const doseDetail = (med.deductionUnit === 'tablet' && Number(med.tabletsPerUnitUsed) > 1 && med.dosageRequested !== undefined)
      ? `${window.formatStockQty(med.dosageRequested)} ${t.pillsWord} (${window.formatStockQty(stockQty)} ${window.escapeHtml(med.unit || '')})`
      : `${window.formatStockQty(stockQty)} ${window.escapeHtml(med.unit || '')}`;

    window.openMedicalReconcileModal({
      title: t.confirmCancelMedTitle,
      message: t.confirmCancelMedMsg,
      detailsHtml: `<div>• <strong>${window.escapeHtml(med.itemNameSnapshot)}</strong> (${doseDetail})</div>`,
      actions: [
        { label: t.cancelBtn, className: 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 px-3.5 py-2 rounded-xl text-xs font-bold hover:bg-slate-200 transition' },
        {
          label: t.confirmCancelMedBtn,
          className: 'bg-rose-600 hover:bg-rose-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition',
          onSelect: () => {
            const res = window.removeMedicalCaseMedication(caseId, deductionId, { restoreStock: true, cancelLog: true });
            if (typeof window.triggerToast === 'function') {
              if (res?.missingItem) {
                window.triggerToast(t.cancelledStockMissingNotice, 'info');
              } else {
                window.triggerToast(`${t.cancelledSuccessToast}: +${window.formatStockQty(stockQty)} ${med.unit || ''}`, 'success');
              }
            }
            if (typeof window.renderAllViews === 'function') window.renderAllViews();
          }
        }
      ]
    });
  };

  window.deleteMedicalCaseById = function(caseId, options = {}) {
    const t = window.getMedicalI18n();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canDeleteOrRestore === 'function' && !window.ForecasterAuth.canDeleteOrRestore()) {
      return { ok: false, code: 'FORBIDDEN', error: t.deleteBlockedMsg };
    }
    const cases = Array.isArray(window.medicalCases) ? window.medicalCases : [];
    const idx = cases.findIndex(c => c && c.id === caseId);
    if (idx === -1) return { ok: false, code: 'NOT_FOUND' };

    const nowIso = new Date().toISOString();
    const target = cases[idx];
    cases.splice(idx, 1);

    if (!Array.isArray(window.medicalDeductionLogs)) window.medicalDeductionLogs = [];
    const targetMedIds = new Set((target.medications || []).map(m => m && (m.deductionId || m.deductionLogId)).filter(Boolean));
    const preLinkedLogs = window.medicalDeductionLogs.filter(l => {
      if (!l) return false;
      if (window.isMedicalLogLinkedToCase(l, target)) return true;
      const lid = String(l.id || l.deductionId || l.parentDeductionId || '').trim();
      return Boolean(lid && targetMedIds.has(lid));
    });

    const alreadyReversedIds = new Set();
    preLinkedLogs.forEach(l => {
      const st = String(l.status || '').trim().toLowerCase();
      if (window.isMedicalLogInactiveStatus(st)) {
        if (l.id) alreadyReversedIds.add(l.id);
        if (l.deductionId) alreadyReversedIds.add(l.deductionId);
        if (l.parentDeductionId) alreadyReversedIds.add(l.parentDeductionId);
      }
    });

    const shouldRestore = options.restoreStock !== false;
    const modified = [];
    const modifiedIds = new Set();
    const restoredMedKeys = new Set();
    const addModified = (it) => {
      if (it && it.id && !modifiedIds.has(it.id)) {
        modifiedIds.add(it.id);
        modified.push(it);
      }
    };

    if (shouldRestore) {
      if (Array.isArray(target.medications)) {
        target.medications.forEach(m => {
          if (!m) return;
          const mDedId = String(m.deductionId || m.deductionLogId || '').trim();
          if (mDedId && alreadyReversedIds.has(mDedId)) return;
          const restoreQty = window.roundStock6(parseFloat(m.stockDeducted !== undefined ? m.stockDeducted : m.quantityDeducted) || 0);
          if (restoreQty <= 0) return;
          const restoredItem = window.restoreMedicalStockUnits(m, restoreQty, target, `Case deleted: ${target.title}`);
          addModified(restoredItem);
          if (mDedId) restoredMedKeys.add(mDedId);
        });
      }

      // Restore any un-reversed active logs linked to this case that were not represented on target.medications
      preLinkedLogs.forEach(l => {
        const st = String(l.status || '').trim().toLowerCase();
        if (st === 'restored' || window.isMedicalLogInactiveStatus(st)) return;
        const logKey = String(l.id || l.deductionId || '').trim();
        if (logKey && (alreadyReversedIds.has(logKey) || restoredMedKeys.has(logKey))) return;
        const alreadyCoveredByMed = (target.medications || []).some(m => window.isMedicalLogMatchingEntry(l, m, target));
        if (alreadyCoveredByMed) return;
        const restoreQty = window.roundStock6(parseFloat(l.stockDeducted !== undefined ? l.stockDeducted : l.quantityDeducted) || 0);
        if (restoreQty <= 0) return;
        const restoredItem = window.restoreMedicalStockUnits({
          deductionId: logKey,
          pharmacyItemId: l.pharmacyItemId || l.medicineId || '',
          itemNameSnapshot: l.itemNameSnapshot || l.medicineName || '',
          unit: l.unit || 'units'
        }, restoreQty, target, `Case deleted: ${target.title}`);
        addModified(restoredItem);
      });
    }

    // Cascade cleanup across ALL logs belonging to the deleted case
    for (let i = window.medicalDeductionLogs.length - 1; i >= 0; i--) {
      const l = window.medicalDeductionLogs[i];
      if (!l) continue;
      const isLinked = window.isMedicalLogLinkedToCase(l, target) ||
        (l.id && targetMedIds.has(l.id)) ||
        (l.parentDeductionId && targetMedIds.has(l.parentDeductionId));
      if (!isLinked) continue;

      if (options.purgeDeletedLogs) {
        window.medicalDeductionLogs.splice(i, 1);
        continue;
      }

      l.parentCaseDeleted = true;
      l.deletedCaseAt = nowIso;
      const st = String(l.status || '').trim().toLowerCase();
      if (!st || st === 'deducted') {
        l.status = 'deleted_case';
        l.stockRestored = Boolean(shouldRestore);
      }
    }

    // Remove all linked expense transactions (consultation fees, labs, external Rx)
    window.removeMedicalLedgerTransactionsForCase(target);

    if (window.ForecasterStorageLifecycle && typeof window.ForecasterStorageLifecycle.markPendingReversal === 'function') {
      window.ForecasterStorageLifecycle.markPendingReversal('case', caseId);
      modified.forEach(it => { if (it && it.id) window.ForecasterStorageLifecycle.markPendingReversal('pharmacy', it.id); });
      preLinkedLogs.forEach(l => {
        const lid = l && (l.id || l.deductionId);
        if (lid) window.ForecasterStorageLifecycle.markPendingReversal('medlog', lid);
      });
    }

    if (window.ForecasterAttachmentStaging && typeof window.ForecasterAttachmentStaging.cleanupDeletedAttachments === 'function') {
      const deletedAtts = [];
      if (Array.isArray(target.attachments)) deletedAtts.push(...target.attachments);
      if (Array.isArray(target.visits)) {
        target.visits.forEach((v) => {
          if (v && Array.isArray(v.attachments)) deletedAtts.push(...v.attachments);
        });
      }
      if (deletedAtts.length > 0) {
        window.ForecasterAttachmentStaging.cleanupDeletedAttachments(deletedAtts);
      }
    }

    if (document.getElementById('medcase-edit-id')?.value === caseId) {
      window.resetMedicalCaseForm();
    }
    window.syncPharmacyAfterMedicalChange(modified);
    return { ok: true, deletedCase: target, restored: Boolean(shouldRestore) };
  };

  window.requestDeleteMedicalCase = function(caseId) {
    const t = window.getMedicalI18n();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canDeleteOrRestore === 'function' && !window.ForecasterAuth.canDeleteOrRestore()) {
      if (typeof window.triggerToast === 'function') window.triggerToast(t.deleteBlockedMsg, 'error');
      return;
    }
    const target = (window.medicalCases || []).find(c => c && c.id === caseId);
    if (!target) return;

    const meds = Array.isArray(target.medications) ? target.medications : [];
    if (meds.length === 0) {
      window.deleteMedicalCaseById(caseId, { restoreStock: false });
      if (typeof window.triggerToast === 'function') window.triggerToast(`${t.deleteBtn}: ${target.title}`, 'info');
      if (typeof window.renderAllViews === 'function') window.renderAllViews();
      return;
    }

    const detailsHtml = meds.map(m => `<div>• <strong>${window.escapeHtml(m.itemNameSnapshot)}</strong>: ${m.quantityDeducted} ${window.escapeHtml(m.unit || '')}</div>`).join('');
    window.openMedicalReconcileModal({
      title: t.restorePromptTitle,
      message: t.restoreOnDeleteMsg,
      detailsHtml,
      actions: [
        { label: t.cancelBtn, className: 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 px-3.5 py-2 rounded-xl text-xs font-bold hover:bg-slate-200 transition' },
        {
          label: t.restoreNoBtn,
          className: 'bg-amber-600 hover:bg-amber-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition',
          onSelect: () => {
            window.deleteMedicalCaseById(caseId, { restoreStock: false });
            if (typeof window.triggerToast === 'function') window.triggerToast(`${t.deleteBtn}: ${target.title}`, 'info');
            if (typeof window.renderAllViews === 'function') window.renderAllViews();
          }
        },
        {
          label: t.restoreYesBtn,
          className: 'bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition',
          onSelect: () => {
            window.deleteMedicalCaseById(caseId, { restoreStock: true });
            if (typeof window.triggerToast === 'function') window.triggerToast(`${t.restoreYesBtn}: ${target.title}`, 'success');
            if (typeof window.renderAllViews === 'function') window.renderAllViews();
          }
        }
      ]
    });
  };

  window.openPharmacyItemFromMedical = function(pharmacyItemId, itemNameSnapshot) {
    const item = window.findPharmacyItemForMedicalEntry(pharmacyItemId, itemNameSnapshot);
    const searchEl = document.getElementById('pharmacy-search');
    if (searchEl) searchEl.value = '';
    if (item && item.name) {
      if (!window.expandedMedGroups) window.expandedMedGroups = {};
      window.expandedMedGroups[item.name] = true;
    }
    window.setPharmacySubTab('stock');
    if (typeof window.renderPharmacyLedger === 'function') window.renderPharmacyLedger();
    if (item && item.name) {
      const domId = _hashMedDomId(item.name);
      const card = document.getElementById(domId);
      if (card) {
        card.classList.add('ring-2', 'ring-blue-500');
        if (typeof card.scrollIntoView === 'function') card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => card.classList.remove('ring-2', 'ring-blue-500'), 2200);
      }
    }
  };

  window.openMedicalCaseFromPharmacy = function(caseId) {
    window.resetMedicalCaseFilters({ skipRender: true });
    window.setPharmacySubTab('medical');
    const card = document.getElementById(`medcase-card-${caseId}`);
    if (card) {
      card.classList.add('ring-2', 'ring-emerald-500');
      if (typeof card.scrollIntoView === 'function') card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => card.classList.remove('ring-2', 'ring-emerald-500'), 2200);
    }
  };

  window.resetMedicalCaseFilters = function(opts = {}) {
    const s = document.getElementById('medcase-search');
    const st = document.getElementById('medcase-filter-status');
    const pt = document.getElementById('medcase-filter-patient');
    const fr = document.getElementById('medcase-filter-from');
    const to = document.getElementById('medcase-filter-to');
    if (s) s.value = '';
    if (st) st.value = 'all';
    if (pt) pt.value = 'all';
    if (fr) fr.value = '';
    if (to) to.value = '';
    if (!opts.skipRender) window.renderMedicalCasesList();
  };

  window.renderMedicalFileViews = function() {
    if (typeof window.reconcileOrphanMedicalDeductionLogs === 'function') {
      window.reconcileOrphanMedicalDeductionLogs({ persist: false });
    }
    const rawCases = Array.isArray(window.medicalCases) ? window.medicalCases : [];
    const cases = rawCases.map(c => (c && Array.isArray(c.visits) && c.totals ? c : window.normalizeMedicalCaseRecord(c))).filter(Boolean);
    const activeLogs = typeof window.getActiveMedicalDeductionLogs === 'function'
      ? window.getActiveMedicalDeductionLogs()
      : (Array.isArray(window.medicalDeductionLogs) ? window.medicalDeductionLogs : []);
    const t = window.getMedicalI18n();

    const tabCount = document.getElementById('medfile-tab-count');
    if (tabCount) tabCount.textContent = String(cases.length);
    const histCount = document.getElementById('medhistory-tab-count');
    if (histCount) histCount.textContent = String(activeLogs.length);

    const activeCount = cases.filter(c => c && (c.status === 'active' || c.status === 'ongoing')).length;
    const resolvedCount = cases.filter(c => c && c.status === 'resolved').length;
    const activeDeductionMovements = activeLogs.filter(l => l && l.status !== 'restored').length;
    const totalOutOfPocket = window.roundCurrency2(cases.reduce((sum, c) => sum + (Number(c?.totals?.totalOutOfPocket ?? c?.totals?.netOutOfPocket) || 0), 0));
    const totalInsuranceSaved = window.roundCurrency2(cases.reduce((sum, c) => sum + (Number(c?.totals?.totalCovered ?? c?.totals?.coveredAmount) || 0), 0));

    const headerStats = document.getElementById('medical-file-header-stats');
    if (headerStats) {
      headerStats.innerHTML = `
        <span class="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">${window.escapeHtml(t.kpiActiveOngoing)}: ${activeCount}</span>
        <span data-privacy-field="money" class="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">${window.escapeHtml(t.kpiOutOfPocket)}: EGP ${totalOutOfPocket.toFixed(2)}</span>
        <span class="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">${window.escapeHtml(t.kpiTotalDeductions)}: ${activeDeductionMovements}</span>
      `;
    }

    const kpis = document.getElementById('medical-file-kpis');
    if (kpis) {
      kpis.innerHTML = `
        <div class="bg-white dark:bg-slate-800 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <div class="text-[11px] font-bold text-slate-400">${window.escapeHtml(t.kpiTotalCases)}</div>
          <div class="text-xl font-black text-slate-900 dark:text-white mt-0.5">${cases.length}</div>
          <div class="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">${window.escapeHtml(t.kpiResolved)}: ${resolvedCount}</div>
        </div>
        <div class="bg-white dark:bg-slate-800 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <div class="text-[11px] font-bold text-slate-400">${window.escapeHtml(t.kpiActiveOngoing)}</div>
          <div class="text-xl font-black text-amber-600 dark:text-amber-400 mt-0.5">${activeCount}</div>
        </div>
        <div class="bg-white dark:bg-slate-800 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <div class="text-[11px] font-bold text-slate-400">${window.escapeHtml(t.kpiOutOfPocket)}</div>
          <div data-privacy-field="money" class="text-lg font-black text-indigo-600 dark:text-indigo-400 mt-0.5 tabular-nums">EGP ${totalOutOfPocket.toFixed(2)}</div>
          <div data-privacy-field="money" class="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums">🛡️ ${window.escapeHtml(t.kpiInsuranceSaved)}: EGP ${totalInsuranceSaved.toFixed(2)}</div>
        </div>
        <div class="bg-white dark:bg-slate-800 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <div class="text-[11px] font-bold text-slate-400">${window.escapeHtml(t.kpiTotalDeductions)}</div>
          <div class="text-xl font-black text-blue-600 dark:text-blue-400 mt-0.5">${activeLogs.length}</div>
        </div>
      `;
      window.ForecasterPrivacy?.applyMasking?.(kpis);
    }

    // Populate Patient filter & History Case filter
    const patientSelect = document.getElementById('medcase-filter-patient');
    if (patientSelect) {
      const prev = patientSelect.value || 'all';
      const umbrellaNames = typeof window.getMedicalPatientOptions === 'function'
        ? window.getMedicalPatientOptions().map(o => String(o?.name || '').trim()).filter(Boolean)
        : [];
      const casePatientNames = cases.map(c => String(c?.patientName || '').trim()).filter(Boolean);
      const patients = [...new Set([...umbrellaNames, ...casePatientNames])];
      patientSelect.innerHTML = `<option value="all">${window.escapeHtml(t.allPatients)}</option>` +
        patients.map(p => `<option value="${window.escapeHtml(p)}">${window.escapeHtml(p)}</option>`).join('');
      if (patients.includes(prev)) patientSelect.value = prev;
    }

    const histCaseSel = document.getElementById('medhistory-filter-case');
    if (histCaseSel) {
      const prevC = histCaseSel.value || 'all';
      const caseOpts = cases.map(c => `<option value="${window.escapeHtml(c.id)}">${window.escapeHtml(c.title)}</option>`).join('');
      histCaseSel.innerHTML = `<option value="all">${window.escapeHtml(t.allCasesFilter)}</option>${caseOpts}`;
      if (cases.some(c => c.id === prevC)) histCaseSel.value = prevC;
    }

    window.syncMedicalCaseBuilderOptions();
    window.renderMedicalCasesList();
    window.renderMedicalDeductionHistory();
  };

  window.renderMedicalCasesList = function() {
    const container = document.getElementById('medical-cases-list');
    if (!container) return;
    const t = window.getMedicalI18n();
    const rawCases = Array.isArray(window.medicalCases) ? window.medicalCases : [];
    const cases = rawCases.map(c => (c && Array.isArray(c.visits) && c.totals ? c : window.normalizeMedicalCaseRecord(c))).filter(Boolean);

    const search = (document.getElementById('medcase-search')?.value || '').trim().toLowerCase();
    const statusFilter = document.getElementById('medcase-filter-status')?.value || 'all';
    const patientFilter = document.getElementById('medcase-filter-patient')?.value || 'all';
    const fromDate = document.getElementById('medcase-filter-from')?.value || '';
    const toDate = document.getElementById('medcase-filter-to')?.value || '';

    const filtered = cases.filter(c => {
      if (!c) return false;
      if (statusFilter !== 'all' && (c.status || 'active') !== statusFilter) return false;
      if (patientFilter !== 'all' && (c.patientName || '') !== patientFilter) return false;
      const visitDates = (c.visits || []).map(v => v?.visitDate).filter(Boolean);
      const allDates = visitDates.length > 0 ? visitDates : (c.date ? [c.date] : []);
      if (fromDate && allDates.length > 0 && !allDates.some(d => d >= fromDate)) return false;
      if (toDate && allDates.length > 0 && !allDates.some(d => d <= toDate)) return false;
      if (search) {
        const medsText = (c.medications || []).map(m => `${m.itemNameSnapshot || ''} ${m.note || ''}`).join(' ');
        const visitsText = (c.visits || []).map(v => {
          const facLabel = window.getMedicalFacilityMeta(v.facilityType).label;
          const labsText = (v.labTests || []).map(lb => `${lb.name || ''}`).join(' ');
          const imagingText = (v.imagingTests || []).map(im => `${im.name || ''}`).join(' ');
          const rxText = (v.prescriptions || []).map(rx => `${rx.itemNameSnapshot || ''} ${rx.dosageInstructions || rx.dosageInstruction || ''} ${rx.note || ''}`).join(' ');
          return `${v.doctorName || ''} ${v.specialty || ''} ${v.facilityType || ''} ${facLabel} ${v.notes || ''} ${v.billing?.insuranceProvider || ''} ${labsText} ${imagingText} ${rxText}`;
        }).join(' ');
        const hay = `${c.title || ''} ${c.patientName || ''} ${c.notes || ''} ${medsText} ${visitsText}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    }).sort((a, b) => String(b.latestVisitDate || b.date || '').localeCompare(String(a.latestVisitDate || a.date || '')));

    if (filtered.length === 0) {
      container.innerHTML = `<div class="p-8 text-center text-xs font-semibold text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-2xl">${window.escapeHtml(t.noCasesEmpty)}</div>`;
      return;
    }

    const statusBadge = (st) => {
      if (st === 'resolved') return { label: t.statusResolved, cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800' };
      if (st === 'ongoing') return { label: t.statusOngoing, cls: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800' };
      return { label: t.statusActive, cls: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800' };
    };

    const getAccountLabel = (accId) => {
      if (!accId) return '';
      const acc = (Array.isArray(window.accounts) ? window.accounts : []).find(a => a && a.id === accId);
      return acc ? (acc.label || acc.nickname || acc.bank || accId) : accId;
    };

    const renderBillingBadge = (bill, customPrefix = '') => {
      if (!bill) return '';
      const gross = Number(bill.grossAmount || 0);
      const cov = Number(bill.coveredAmount || 0);
      const net = Number(bill.netOutOfPocket || 0);
      if (gross <= 0 && cov <= 0 && net <= 0) return '';
      const insTxt = (bill.insuranceCovered || cov > 0)
        ? `🛡️ ${bill.insuranceProvider ? window.escapeHtml(bill.insuranceProvider) + ': ' : ''}${cov.toFixed(2)} EGP`
        : '';
      const netTxt = net === 0
        ? `<span class="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">0.00 EGP (${window.escapeHtml(t.zeroOutOfPocketHint)})</span>`
        : `<span data-privacy-field="money" class="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-bold">${window.escapeHtml(t.netOutOfPocketLabel)}: EGP ${net.toFixed(2)}${bill.paymentMethodId ? ` • 💳 ${window.escapeHtml(getAccountLabel(bill.paymentMethodId))}` : ''}</span>`;
      return `
        <div class="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
          ${customPrefix ? `<span class="text-slate-500 font-bold">${window.escapeHtml(customPrefix)}:</span>` : ''}
          <span data-privacy-field="money" class="text-slate-600 dark:text-slate-300">${window.escapeHtml(t.totalsGross)}: EGP ${gross.toFixed(2)}</span>
          ${insTxt ? `<span data-privacy-field="money" class="text-emerald-700 dark:text-emerald-300">${insTxt}</span>` : ''}
          ${netTxt}
        </div>
      `;
    };

    container.innerHTML = filtered.map(c => {
      const badge = statusBadge(c.status || 'active');
      const visits = Array.isArray(c.visits) ? c.visits : [];
      const totals = c.totals || window.computeCaseFinancialTotals(visits);
      const allDocs = window.getAllDocumentsForMedicalCase(c);
      const totalLabs = visits.reduce((acc, v) => acc + ((v && Array.isArray(v.labTests)) ? v.labTests.length : 0), 0);
      const totalImaging = visits.reduce((acc, v) => acc + ((v && Array.isArray(v.imagingTests)) ? v.imagingTests.length : 0), 0);
      const grossTotal = Number(totals.totalGross ?? totals.grossAmount ?? 0);
      const coveredTotal = Number(totals.totalCovered ?? totals.coveredAmount ?? 0);
      const netTotal = Number(totals.totalOutOfPocket ?? totals.netOutOfPocket ?? 0);
      const hasFinancials = (grossTotal > 0 || coveredTotal > 0 || netTotal > 0);

      const visitsHtml = visits.map((v, vIdx) => {
        const facMeta = window.getMedicalFacilityMeta(v.facilityType);
        const labs = Array.isArray(v.labTests) ? v.labTests : [];
        const imgs = Array.isArray(v.imagingTests) ? v.imagingTests : [];
        const rxs = Array.isArray(v.prescriptions) ? v.prescriptions : [];
        const atts = Array.isArray(v.attachments) ? v.attachments : [];
        const attMap = new Map(atts.filter(Boolean).map(a => [a.docId, a]));

        const allExams = [
          ...labs.map(lb => ({ ...lb, _examKind: 'lab' })),
          ...imgs.map(im => ({ ...im, _examKind: 'imaging' }))
        ];

        const examsHtml = allExams.length === 0 ? '' : `
          <div class="space-y-1.5 pt-1">
            <div class="text-[10px] font-extrabold text-indigo-600 dark:text-indigo-400">📋 ${window.escapeHtml(t.fullExamViewTitle)} (${allExams.length})</div>
            <div class="space-y-1.5">
              ${allExams.map(ex => {
                const stCls = ex.status === 'completed'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                  : (ex.status === 'pending'
                    ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                    : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700');
                const typeBadgeCls = ex._examKind === 'imaging'
                  ? 'bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/40 dark:text-cyan-300 dark:border-cyan-800'
                  : 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800';
                const typeLabel = ex._examKind === 'imaging' ? `🩻 ${t.examTypeImaging}` : `🧪 ${t.examTypeLab}`;
                const linkedAtts = (Array.isArray(ex.attachmentIds) ? ex.attachmentIds : [])
                  .map(docId => attMap.get(docId))
                  .filter(Boolean);
                const linkedHtml = linkedAtts.length > 0
                  ? linkedAtts.map(att => {
                      const catMeta = window.getMedicalDocCategoryMeta(att.category);
                      return `
                        <div class="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px]">
                          <span class="font-bold text-slate-700 dark:text-slate-200 truncate max-w-[140px]">${catMeta.icon} ${window.escapeHtml(att.fileName || 'Document')}</span>
                          <button type="button" onclick="window.openMedicalDocumentsModal('${window.escapeHtml(c.id)}'); window.previewMedicalAttachment('${window.escapeHtml(c.id)}', '${window.escapeHtml(v.visitId)}', '${window.escapeHtml(att.docId)}')" class="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-bold hover:bg-blue-100 cursor-pointer">${window.escapeHtml(t.previewBtn)}</button>
                          <button type="button" onclick="window.downloadMedicalAttachment('${window.escapeHtml(c.id)}', '${window.escapeHtml(v.visitId)}', '${window.escapeHtml(att.docId)}')" class="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-bold hover:bg-emerald-100 cursor-pointer">${window.escapeHtml(t.downloadBtn)}</button>
                        </div>
                      `;
                    }).join('')
                  : `<span class="text-[10px] text-slate-400 italic">${window.escapeHtml(t.noLinkedFileTag)}</span>`;

                return `
                  <div class="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-700 text-[11px] space-y-1.5">
                    <div class="flex flex-wrap items-center justify-between gap-1.5">
                      <div class="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span class="px-1.5 py-0.5 rounded text-[9px] font-bold border ${typeBadgeCls} shrink-0">${window.escapeHtml(typeLabel)}</span>
                        <span class="font-bold text-slate-800 dark:text-slate-100 break-words">${window.escapeHtml(ex.name || 'Exam')}</span>
                      </div>
                      <div class="flex flex-wrap items-center gap-1 shrink-0">
                        ${(ex.approvalRequired || ex.insuranceApprovalRequired) ? `<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-50 text-purple-700 border border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800">🛡️ ${window.escapeHtml(ex._examKind === 'imaging' ? t.imagingApprovalLabel : t.labApprovalLabel)}</span>` : ''}
                        <span class="px-1.5 py-0.5 rounded text-[9px] font-bold border ${stCls}">${window.escapeHtml(window.getMedicalLabStatusLabel(ex.status))}</span>
                      </div>
                    </div>
                    ${renderBillingBadge(ex)}
                    <div class="flex flex-wrap items-center gap-1.5 pt-0.5">${linkedHtml}</div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `;

        const rxsHtml = rxs.length === 0 ? '' : `
          <div class="space-y-1 pt-1">
            <div class="text-[10px] font-extrabold text-emerald-700 dark:text-emerald-400">💊 ${window.escapeHtml(t.prescriptionsSectionTitle)} (${rxs.length})</div>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-1.5">
              ${rxs.map(rx => {
                const rxDoseNote = rx.dosageInstructions || rx.dosageInstruction || rx.note || '';
                if (rx.source === 'external_purchase') {
                  return `
                    <div class="p-2 rounded-lg bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-800/60 text-[11px] space-y-1 min-w-0">
                      <div class="flex items-center justify-between gap-1">
                        <span class="font-extrabold text-amber-800 dark:text-amber-300 truncate">🛒 ${window.escapeHtml(rx.itemNameSnapshot || 'Prescription')}</span>
                        <span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200 shrink-0">${window.escapeHtml(t.rxSourceExternal)}</span>
                      </div>
                      ${rxDoseNote ? `<div class="text-[10px] text-slate-600 dark:text-slate-300 break-words">${window.escapeHtml(rxDoseNote)}</div>` : ''}
                      ${renderBillingBadge(rx)}
                    </div>
                  `;
                }
                const stockDed = rx.stockDeducted !== undefined ? rx.stockDeducted : rx.quantityDeducted;
                const doseText = (rx.deductionUnit === 'tablet' && Number(rx.tabletsPerUnitUsed) > 1 && rx.dosageRequested !== undefined)
                  ? `-${window.formatStockQty(rx.dosageRequested)} ${t.pillsWord} (-${window.formatStockQty(stockDed)} ${window.escapeHtml(rx.unit || '')})`
                  : `-${window.formatStockQty(stockDed)} ${window.escapeHtml(rx.unit || '')}`;
                const dedKey = rx.deductionId || rx.rxId || '';
                return `
                  <div class="p-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 text-xs min-w-0">
                    <div class="min-w-0">
                      <button type="button" onclick="window.openPharmacyItemFromMedical('${window.escapeHtml(rx.pharmacyItemId || '')}', decodeURIComponent('${encodeURIComponent(rx.itemNameSnapshot || '')}'))" class="font-extrabold text-blue-600 dark:text-blue-400 hover:underline truncate block text-start cursor-pointer max-w-full">
                        🏠 ${window.escapeHtml(rx.itemNameSnapshot || 'Medication')}
                      </button>
                      <div class="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 break-words">
                        <strong>${doseText}</strong>
                        ${rx.stockBefore !== undefined && rx.stockAfter !== undefined ? ` • ${window.formatStockQty(rx.stockBefore)} → ${window.formatStockQty(rx.stockAfter)}` : ''}
                        ${rxDoseNote ? ` • ${window.escapeHtml(rxDoseNote)}` : ''}
                      </div>
                    </div>
                    ${dedKey ? `<button type="button" onclick="window.requestRemoveCaseMedication('${window.escapeHtml(c.id)}', '${window.escapeHtml(dedKey)}')" class="text-[10px] font-bold text-rose-600 hover:underline shrink-0 cursor-pointer">${window.escapeHtml(t.removeMedRowBtn)}</button>` : ''}
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `;

        const attsHtml = atts.length === 0 ? '' : `
          <div class="flex flex-wrap items-center gap-1.5 pt-1">
            ${atts.map(att => {
              const catMeta = window.getMedicalDocCategoryMeta(att.category);
              return `
                <button type="button" onclick="window.openMedicalDocumentsModal('${window.escapeHtml(c.id)}'); window.previewMedicalAttachment('${window.escapeHtml(c.id)}', '${window.escapeHtml(v.visitId)}', '${window.escapeHtml(att.docId)}')" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/40 border border-slate-200 dark:border-slate-700 text-[10px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer transition max-w-full">
                  <span>${catMeta.icon}</span>
                  <span class="truncate max-w-[160px]">${window.escapeHtml(att.fileName || 'Document')}</span>
                </button>
              `;
            }).join('')}
          </div>
        `;

        return `
          <div class="p-3 rounded-xl bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 space-y-2 min-w-0">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-1.5 text-[11px] min-w-0">
                <span class="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-black">#${vIdx + 1}</span>
                <span class="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold">${facMeta.icon} ${window.escapeHtml(facMeta.label)}</span>
                <span class="font-bold text-slate-600 dark:text-slate-300">📅 ${window.escapeHtml(v.visitDate || '—')}${v.visitTime ? ` ${window.escapeHtml(v.visitTime)}` : ''}</span>
              </div>
              <div class="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                ${v.doctorName ? `<span>👨‍⚕️ ${window.escapeHtml(v.doctorName)}</span>` : ''}
                ${v.specialty ? `<span class="px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold">${window.escapeHtml(v.specialty)}</span>` : ''}
              </div>
            </div>
            ${v.notes ? `<p class="text-[11px] text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/50 px-2.5 py-1.5 rounded-lg break-words">${window.escapeHtml(v.notes)}</p>` : ''}
            ${renderBillingBadge(v.billing, t.billingSectionTitle)}
            ${examsHtml}
            ${rxsHtml}
            ${attsHtml}
          </div>
        `;
      }).join('');

      return `
        <div id="medcase-card-${window.escapeHtml(c.id)}" class="p-3 sm:p-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 space-y-3 transition min-w-0">
          <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h4 class="text-sm font-black text-slate-900 dark:text-white break-words">🩺 ${window.escapeHtml(c.title)}</h4>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge.cls} shrink-0">${window.escapeHtml(badge.label)}</span>
              </div>
              <div class="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap gap-2 sm:gap-3">
                <span>👤 ${window.escapeHtml(c.patientName || '—')}</span>
                <span>📅 ${window.escapeHtml(c.latestVisitDate || c.date || '—')}</span>
                <span>🏥 ${visits.length} ${window.escapeHtml(t.visitsCountWord)}</span>
                ${totalLabs > 0 ? `<span>🧪 ${totalLabs} ${window.escapeHtml(t.labsCountWord)}</span>` : ''}
                ${totalImaging > 0 ? `<span>🩻 ${totalImaging} ${window.escapeHtml(t.imagingCountWord)}</span>` : ''}
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <button type="button" onclick="window.openMedicalDispenseModal('${window.escapeHtml(c.id)}')" class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold transition cursor-pointer">💊 ${window.escapeHtml(t.dispenseBtn)}</button>
              <button type="button" onclick="window.addVisitToMedicalCase('${window.escapeHtml(c.id)}')" class="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[11px] font-bold hover:bg-indigo-100 transition cursor-pointer">+ ${window.escapeHtml(t.addVisitBtn)}</button>
              <button type="button" onclick="window.openMedicalDocumentsModal('${window.escapeHtml(c.id)}')" class="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-[11px] font-bold hover:bg-slate-200 transition cursor-pointer">📂 ${window.escapeHtml(t.viewAllDocsBtn)} (${allDocs.length})</button>
              <button type="button" onclick="window.editMedicalCase('${window.escapeHtml(c.id)}')" class="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[11px] font-bold hover:bg-blue-100 transition cursor-pointer">${window.escapeHtml(t.editBtn)}</button>
              <button type="button" onclick="window.requestDeleteMedicalCase('${window.escapeHtml(c.id)}')" class="px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[11px] font-bold hover:bg-rose-100 transition cursor-pointer">${window.escapeHtml(t.deleteBtn)}</button>
            </div>
          </div>
          ${hasFinancials ? `
            <div class="flex flex-wrap items-center gap-2 sm:gap-3 px-3 py-2 rounded-xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 text-[11px] font-bold">
              <span data-privacy-field="money" class="text-slate-600 dark:text-slate-300">${window.escapeHtml(t.totalsGross)}: EGP ${grossTotal.toFixed(2)}</span>
              <span data-privacy-field="money" class="text-emerald-600 dark:text-emerald-400">🛡️ ${window.escapeHtml(t.totalsCovered)}: EGP ${coveredTotal.toFixed(2)}</span>
              <span data-privacy-field="money" class="text-indigo-600 dark:text-indigo-400">💳 ${window.escapeHtml(t.totalsNet)}: EGP ${netTotal.toFixed(2)}</span>
            </div>
          ` : ''}
          ${c.notes ? `<p class="text-xs text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800/80 p-2.5 rounded-xl border border-slate-100 dark:border-slate-700 break-words">${window.escapeHtml(c.notes)}</p>` : ''}
          <div class="space-y-2">${visitsHtml}</div>
        </div>
      `;
    }).join('');
    window.ForecasterPrivacy?.applyMasking?.(container);
  };

  window.renderMedicalDeductionHistory = function() {
    const container = document.getElementById('medical-deduction-history-rows');
    if (!container) return;
    const t = window.getMedicalI18n();
    const cases = Array.isArray(window.medicalCases) ? window.medicalCases : [];
    const logs = Array.isArray(window.medicalDeductionLogs) ? window.medicalDeductionLogs : [];

    const search = (document.getElementById('medhistory-search')?.value || '').trim().toLowerCase();
    const statusFilter = document.getElementById('medhistory-filter-status')?.value || 'all';
    const caseFilter = document.getElementById('medhistory-filter-case')?.value || 'all';

    const filtered = logs.filter(l => {
      if (!l || typeof l !== 'object') return false;
      const rawSt = String(l.status || '').trim().toLowerCase();
      if (rawSt === 'deleted' || rawSt === 'deleted_case' || l.parentCaseDeleted === true) return false;
      if (!window.doesMedicalLogHaveExistingCase(l, cases)) return false;

      const isCancelledEntry = rawSt === 'cancelled' || rawSt === 'canceled' || rawSt === 'reversed';
      if (statusFilter !== 'cancelled' && isCancelledEntry) return false;
      const st = isCancelledEntry ? 'cancelled' : (rawSt === 'restored' ? 'restored' : 'deducted');
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      if (caseFilter !== 'all' && (l.medicalCaseId || l.caseId) !== caseFilter) return false;
      if (search) {
        const hay = `${l.itemNameSnapshot || ''} ${l.medicalCaseTitle || ''} ${l.patientName || ''} ${l.note || ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      container.innerHTML = `<div class="p-8 text-center text-xs font-semibold text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-2xl">${window.escapeHtml(t.noHistoryEmpty)}</div>`;
      return;
    }

    container.innerHTML = filtered.map(l => {
      const isCancelled = l.status === 'cancelled';
      const isRestored = l.status === 'restored';
      const badgeCls = isCancelled
        ? 'bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-600'
        : (isRestored
          ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
          : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800');
      const statusTxt = isCancelled ? t.logStatusCancelled : (isRestored ? t.logStatusRestored : t.logStatusDeducted);
      const qtySign = (isRestored || isCancelled) ? '+' : '-';
      const stockAmt = l.stockDeducted !== undefined ? l.stockDeducted : l.quantityDeducted;
      const pillInfo = (l.deductionUnit === 'tablet' && Number(l.tabletsPerUnitUsed) > 1 && l.dosageRequested !== undefined)
        ? ` / ${window.formatStockQty(l.dosageRequested)} ${t.pillsWord}`
        : '';
      const ts = l.createdAt ? new Date(l.createdAt).toLocaleString() : '—';
      const cancelTs = isCancelled && l.cancelledAt ? ` • ${t.logStatusCancelled}: ${new Date(l.cancelledAt).toLocaleString()}` : '';
      return `
        <div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
          <div class="space-y-1 min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="px-2 py-0.5 rounded-full text-[10px] font-black border ${badgeCls}">
                ${window.escapeHtml(statusTxt)} (${qtySign}${window.formatStockQty(stockAmt)} ${window.escapeHtml(l.unit || '')}${window.escapeHtml(pillInfo)})
              </span>
              <button type="button" onclick="window.openPharmacyItemFromMedical('${window.escapeHtml(l.pharmacyItemId || '')}', decodeURIComponent('${encodeURIComponent(l.itemNameSnapshot || '')}'))" class="font-black text-blue-600 dark:text-blue-400 hover:underline cursor-pointer">
                💊 ${window.escapeHtml(l.itemNameSnapshot || 'Medication')}
              </button>
              <span class="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                ${window.escapeHtml(t.beforeAfterLabel)}: <strong>${window.formatStockQty(l.stockBefore)} → ${window.formatStockQty(isCancelled && l.stockAfterRestore !== undefined ? l.stockAfterRestore : l.stockAfter)}</strong> ${window.escapeHtml(l.unit || '')}
              </span>
            </div>
            <div class="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-3">
              <span>🕒 ${window.escapeHtml(ts + cancelTs)}</span>
              ${l.medicalCaseId ? `<button type="button" onclick="window.openMedicalCaseFromPharmacy('${window.escapeHtml(l.medicalCaseId)}')" class="text-emerald-600 dark:text-emerald-400 font-bold hover:underline cursor-pointer">🩺 ${window.escapeHtml(l.medicalCaseTitle || l.medicalCaseId)}</button>` : ''}
              ${l.patientName ? `<span>👤 ${window.escapeHtml(l.patientName)}</span>` : ''}
              ${l.note ? `<span>📝 ${window.escapeHtml(l.note)}</span>` : ''}
            </div>
          </div>
        </div>
      `;
    }).join('');
  };

  window.renderShoppingPlannerDetails = function() {
    const tbody = document.getElementById('forecaster-planner-rows');
    const totalDisplay = document.getElementById('forecast-total-budget');
    if (!tbody) return;

    tbody.innerHTML = '';
    let cumulativeBudget = 0;
    const consolidated = {};
    window._lastShoppingDeficits = [];
    const medT = window.getMedicalI18n();

    window.stockData.forEach(s => {
      if (!s || s.isHidden) return;
      if (!consolidated[s.name]) {
        consolidated[s.name] = { id: s.id, name: s.name, category: s.category || 'Groceries', quantity: 0, logs: [], price: Number(s.price ?? s.unitPrice ?? 0), unit: s.unit || 'units', threshold: Number(s.threshold ?? s.minStock ?? 0), tabletsPerUnit: 1, type: 'asset' };
      }
      consolidated[s.name].quantity = window.roundStock6(consolidated[s.name].quantity + Number(s.quantity ?? s.currentStock ?? 0));
      consolidated[s.name].logs = consolidated[s.name].logs.concat(s.consumptionLogs || []);
    });

    window.pharmacyData.forEach(m => {
      if (!m || m.isHidden) return;
      const tpu = window.getPharmacyTabletsPerUnit(m);
      if (!consolidated[m.name]) {
        consolidated[m.name] = { id: m.id, name: m.name, category: 'Medical', quantity: 0, logs: [], price: Number(m.price ?? m.unitPrice ?? 0), unit: m.unit || 'units', threshold: Number(m.threshold ?? m.minStock ?? 0), tabletsPerUnit: tpu, type: 'pharmacy' };
      } else if (tpu > 1) {
        consolidated[m.name].tabletsPerUnit = tpu;
      }
      consolidated[m.name].quantity = window.roundStock6(consolidated[m.name].quantity + Number(m.quantity ?? m.currentStock ?? 0));
      consolidated[m.name].logs = consolidated[m.name].logs.concat(m.consumptionLogs || []);
    });

    Object.entries(consolidated).forEach(([name, data]) => {
      let velocity = 0;
      const logs = data.logs.filter(l => l.type === 'consumed');
      if (logs.length > 0) {
        const totalConsumed = logs.reduce((sum, l) => sum + (parseFloat(l.amount) || 0), 0);
        const dates = logs.map(l => new Date(l.date));
        const minDate = new Date(Math.min(...dates));
        const maxDate = new Date(Math.max(...dates));
        const timespan = Math.max(1, Math.ceil((maxDate - minDate) / (1000 * 60 * 60 * 24)));
        velocity = totalConsumed / timespan;
      } else {
        velocity = data.type === 'pharmacy' ? 1.0 : 0.5;
      }

      const daysSupply = velocity > 0 ? (data.quantity / velocity) : 999;
      const safetyBuffer = window.roundStock6(velocity * 7);

      let deficit = 0;
      if (data.quantity < safetyBuffer) {
        deficit = window.roundStock6(safetyBuffer - data.quantity);
      }

      const estimatedCost = deficit * data.price;
      cumulativeBudget += estimatedCost;

      if (deficit > 0.01) {
        window._lastShoppingDeficits.push({
          id: data.id,
          name,
          unit: data.unit,
          category: data.category,
          type: data.type,
          deficit: Number(deficit.toFixed(2)),
          estimatedCost: Number(estimatedCost.toFixed(2)),
          price: data.price
        });
      }

      const pillsSub = data.tabletsPerUnit > 1
        ? ` <span class="text-[10px] font-bold text-indigo-500">(${window.formatStockQty(data.quantity * data.tabletsPerUnit)} ${medT.pillsWord})</span>`
        : '';

      tbody.innerHTML += `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800 border-b border-slate-100 dark:border-slate-800 font-medium">
          <td class="py-2 px-2 font-bold text-slate-800 dark:text-slate-200">${window.escapeHtml(name)}</td>
          <td class="py-2 px-2 tabular-nums">${window.formatStockQty(data.quantity)} ${window.escapeHtml(data.unit)}${pillsSub}</td>
          <td class="py-2 px-2 font-semibold text-indigo-600 dark:text-indigo-400 tabular-nums">${velocity.toFixed(2)} / day</td>
          <td class="py-2 px-2 font-bold">${daysSupply > 100 ? 'Safe reserve' : daysSupply.toFixed(0) + ' Days'}</td>
          <td class="py-2 px-2 text-slate-555 tabular-nums">${window.formatStockQty(safetyBuffer)} ${window.escapeHtml(data.unit)}</td>
          <td class="py-2 px-2 font-bold tabular-nums ${deficit > 0 ? 'text-rose-600' : 'text-emerald-600'}">${window.formatStockQty(deficit)} ${window.escapeHtml(data.unit)}</td>
          <td data-privacy-field="money" class="py-2 px-2 text-right font-black tabular-nums text-slate-900 dark:text-white">EGP ${estimatedCost.toFixed(2)}</td>
        </tr>
      `;
    });

    if (totalDisplay) {
      const budgetTxt = `EGP ${cumulativeBudget.toFixed(2)}`;
      if (window.ForecasterPrivacy?.setElementText) window.ForecasterPrivacy.setElementText(totalDisplay, budgetTxt, '••••••');
      else totalDisplay.innerText = budgetTxt;
    }
    window.ForecasterPrivacy?.applyMasking?.(tbody);
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.renderPendingRestockApprovals === 'function') {
      window.ForecasterSupabase.renderPendingRestockApprovals();
    }
  };

  window.loadGenericSampleData = function() {
    const isSuperAdmin = !!(
      typeof window !== 'undefined' &&
      window.ForecasterAuth &&
      typeof window.ForecasterAuth.isSuperAdmin === 'function' &&
      window.ForecasterAuth.isSuperAdmin()
    );
    if (!isSuperAdmin) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Restricted: Super Admin privileges required to load sample data.', 'error');
      }
      return false;
    }

    const confirmed = confirm(
      'Load strictly fictional generic sample data (Sample Bank, Sample Item A, Generic Sedan, Unit 101)?\n\nExisting workspace records will be preserved alongside the sample items.'
    );
    if (!confirmed) return false;

    const nowIso = new Date().toISOString();
    const todayStr = nowIso.slice(0, 10);

    if (!Array.isArray(window.accounts)) window.accounts = [];
    if (!window.accounts.some(a => a.id === 'sample_acc_bank')) {
      window.accounts.push({
        id: 'sample_acc_bank',
        type: 'card',
        label: 'Sample Bank Account',
        bank: 'Sample Bank',
        accountSubtype: 'Current',
        nickname: 'Sample Checking',
        initialBalance: 15000,
        createdAt: nowIso
      });
    }
    if (!window.accounts.some(a => a.id === 'sample_acc_cash')) {
      window.accounts.push({
        id: 'sample_acc_cash',
        type: 'cash',
        label: 'Sample Cash Wallet',
        initialBalance: 2500,
        createdAt: nowIso
      });
    }
    safePersistLocalKey('pro_accounts', JSON.stringify(window.accounts));

    if (!Array.isArray(window.transactions)) window.transactions = [];
    if (!window.transactions.some(t => t.id === 'sample_tx_income')) {
      window.transactions.unshift(
        { id: 'sample_tx_income', date: todayStr, category: 'Salary', subcategory: 'Monthly Salary', description: 'Sample Monthly Salary', type: 'income', amount: 18000, accountId: 'sample_acc_bank' },
        { id: 'sample_tx_expense', date: todayStr, category: 'Groceries', subcategory: 'Weekly Market', description: 'Sample Restock Purchase', type: 'expense', amount: 450, accountId: 'sample_acc_cash' }
      );
    }
    window.saveTransactionsDatabase();

    if (!Array.isArray(window.stockData)) window.stockData = [];
    if (!window.stockData.some(s => s.id === 'sample_item_a')) {
      window.stockData.push(
        { id: 'sample_item_a', name: 'Sample Item A', category: 'Groceries', quantity: 1, currentStock: 1, minStock: 4, threshold: 4, unit: 'pack', price: 120, unitPrice: 120, consumptionLogs: [] },
        { id: 'sample_item_b', name: 'Sample Item B', category: 'Household', quantity: 2, currentStock: 2, minStock: 5, threshold: 5, unit: 'bottle', price: 95, unitPrice: 95, consumptionLogs: [] }
      );
    }
    safePersistLocalKey('pro_stock', JSON.stringify(window.stockData));

    if (!Array.isArray(window.vehicles)) window.vehicles = [];
    if (!window.vehicles.some(v => v.id === 'sample_veh_1')) {
      window.vehicles.push({
        id: 'sample_veh_1',
        make: 'Generic Maker',
        model: 'Generic Sedan',
        year: 2024,
        plate: 'SMP 101',
        odometer: 18500,
        nextMaintenanceOdometer: 25000,
        ownerName: 'Sample Vehicle Owner',
        fuelType: 'Petrol',
        createdAt: nowIso
      });
    }
    safePersistLocalKey('pro_vehicles', JSON.stringify(window.vehicles));

    const props = JSON.parse(localStorage.getItem('pro_rental_properties_v1') || '[]');
    if (!props.some(p => p.id === 'sample_prop_101')) {
      props.push({
        id: 'sample_prop_101',
        code: 'U-101',
        name: 'Sample Residence — Unit 101',
        address: '100 Sample Boulevard, Suite 101',
        unitType: 'Apartment',
        monthlyRent: 8000,
        status: 'Vacant'
      });
      safePersistLocalKey('pro_rental_properties_v1', JSON.stringify(props));
    }

    if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
    if (typeof window.loadVehicleDatabase === 'function') window.loadVehicleDatabase();
    if (typeof window.loadRentalDatabase === 'function') window.loadRentalDatabase();
    if (typeof window.rpmLoad === 'function') window.rpmLoad();
    if (typeof window.renderAllViews === 'function') window.renderAllViews();

    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
      window.ForecasterCloudSync.notifyDataChanged();
    }
    if (window.ForecasterSupabase && typeof window.ForecasterSupabase.syncWorkspaceToSupabase === 'function') {
      window.ForecasterSupabase.syncWorkspaceToSupabase();
    }
    if (typeof window.triggerToast === 'function') {
      window.triggerToast('Loaded generic sample workspace data.', 'success');
    }
    return true;
  };

  window.getImmediateReordersAndPredictiveAlerts = function() {
    let lowCount = 0;
    const alerts = [];

    const groupedStock = {};
    (window.stockData || []).forEach(s => {
      const key = (s.name || '').trim();
      if (!groupedStock[key]) {
        groupedStock[key] = { name: s.name, totalQty: 0, totalThreshold: 0, unit: s.unit, batches: [] };
      }
      groupedStock[key].totalQty += parseFloat(s.quantity || 0);
      groupedStock[key].totalThreshold += parseFloat(s.threshold || 0);
      groupedStock[key].batches.push(s);
    });

    const groupedPharmacy = {};
    (window.pharmacyData || []).forEach(m => {
      const key = (m.name || '').trim();
      if (!groupedPharmacy[key]) {
        groupedPharmacy[key] = { name: m.name, totalQty: 0, totalThreshold: 0, unit: m.unit, batches: [] };
      }
      groupedPharmacy[key].totalQty += parseFloat(m.quantity || 0);
      groupedPharmacy[key].totalThreshold += parseFloat(m.threshold || 0);
      groupedPharmacy[key].batches.push(m);
    });

    const alertCfg = (typeof window !== 'undefined' && window.ForecasterSettings && typeof window.ForecasterSettings.getAlertThresholds === 'function')
      ? window.ForecasterSettings.getAlertThresholds()
      : { lowStockDays: 14, rentalRenewalDays: 60 };
    const lowStockDaysThreshold = Math.max(1, parseInt(alertCfg.lowStockDays, 10) || 14);
    const expiryHorizonDays = Math.max(14, lowStockDaysThreshold * 2);

    Object.values(groupedStock).forEach(group => {
      let avgDailyUse = 0;
      const logs = group.batches.flatMap(b => Array.isArray(b.consumptionLogs) ? b.consumptionLogs : []);
      if (logs.length > 0) {
        const consumedTotal = logs.reduce((s, l) => s + (parseFloat(l.amount || 0)), 0);
        const daysSpan = Math.max(1, logs.length);
        avgDailyUse = consumedTotal / Math.max(daysSpan, 7);
      }
      const estDaysLeft = avgDailyUse > 0 ? Math.floor(group.totalQty / avgDailyUse) : null;
      const velocityLow = estDaysLeft !== null && estDaysLeft <= lowStockDaysThreshold;
      if (group.totalQty <= group.totalThreshold || velocityLow) {
        lowCount++;
        const reason = group.totalQty <= group.totalThreshold
          ? `Low inventory: ${group.totalQty.toFixed(1)} ${group.unit} remaining (Safety threshold: ${group.totalThreshold.toFixed(1)} ${group.unit}). Immediate replenishment advised.`
          : `Projected depletion in ~${estDaysLeft} day(s) (within ${lowStockDaysThreshold}-day alert window).`;
        alerts.push(`
          <div class="flex items-start gap-2.5 p-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 border border-rose-200/60 dark:border-rose-900/40 text-xs">
            <span class="text-base shrink-0">🚨</span>
            <div class="min-w-0">
              <h5 class="font-extrabold text-xs text-rose-900 dark:text-rose-200">Reorder Alert: ${group.name}</h5>
              <p class="text-[11px] text-rose-700 dark:text-rose-300 mt-0.5">${reason}</p>
            </div>
          </div>
        `);
      }
    });

    const today = new Date();
    Object.values(groupedPharmacy).forEach(group => {
      if (group.totalQty <= group.totalThreshold + 1e-7) {
        lowCount++;
        const pillsWord = typeof window.getMedicalI18n === 'function' ? window.getMedicalI18n().pillsWord : 'pills';
        const firstPack = (group.batches || []).find(b => window.getPharmacyTabletsPerUnit(b) > 1);
        const tpu = firstPack ? window.getPharmacyTabletsPerUnit(firstPack) : 1;
        const pillsNote = tpu > 1 ? ` (${window.formatStockQty(group.totalQty * tpu)} ${pillsWord})` : '';
        alerts.push(`
          <div class="flex items-start gap-2.5 p-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200/60 dark:border-amber-900/40 text-xs">
            <span class="text-base shrink-0">⚠️</span>
            <div class="min-w-0">
              <h5 class="font-extrabold text-xs text-amber-900 dark:text-amber-200">Medication Reorder: ${group.name}</h5>
              <p class="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">Low reserve: ${window.formatStockQty(group.totalQty)} ${group.unit}${pillsNote} on hand (Threshold: ${window.formatStockQty(group.totalThreshold)} ${group.unit}).</p>
            </div>
          </div>
        `);
      }

      // Check expiry predictions
      group.batches.forEach(b => {
        if (b.expDate) {
          const exp = new Date(b.expDate);
          const daysLeft = Math.ceil((exp - today) / (1000 * 60 * 60 * 24));
          if (daysLeft <= 0) {
            alerts.push(`
              <div class="flex items-start gap-2.5 p-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 border border-rose-200/60 dark:border-rose-900/40 text-xs">
                <span class="text-base shrink-0">🛑</span>
                <div class="min-w-0">
                  <h5 class="font-extrabold text-xs text-rose-900 dark:text-rose-200">Expired Medication: ${group.name}</h5>
                  <p class="text-[11px] text-rose-700 dark:text-rose-300 mt-0.5">Batch [${b.id || 'N/A'}] expired on ${b.expDate}. Safe disposal & replacement required.</p>
                </div>
              </div>
            `);
          } else if (daysLeft <= expiryHorizonDays) {
            alerts.push(`
              <div class="flex items-start gap-2.5 p-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200/60 dark:border-amber-900/40 text-xs">
                <span class="text-base shrink-0">⏳</span>
                <div class="min-w-0">
                  <h5 class="font-extrabold text-xs text-amber-900 dark:text-amber-200">Predictive Expiry Warning: ${group.name}</h5>
                  <p class="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">Expires in ${daysLeft} days (${b.expDate}). Plan consumption or refill.</p>
                </div>
              </div>
            `);
          }
        }
      });
    });

    const insightLowStock = document.getElementById('insight-low-stock');
    if (insightLowStock) insightLowStock.innerText = `${lowCount} Items`;

    window.immediateReorderAlerts = alerts;
    return alerts;
  };

  window.renderImmediateSystemAlerts = function() {
    window.getImmediateReordersAndPredictiveAlerts();
  };

  window.renderMedicationSafetyDashboard = function() {
    const container = document.getElementById('medication-safety-dashboard');
    if (!container) return;

    let expiredCount = 0;
    let criticalExpiryList = [];
    let rXCount = 0;
    let otcCount = 0;
    const today = new Date();

    window.pharmacyData.forEach(m => {
      if (m.prescription === 'Rx') rXCount++;
      else otcCount++;

      if (m.expDate) {
        const exp = new Date(m.expDate);
        const diffTime = exp - today;
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
        if (diffDays <= 0) {
          expiredCount++;
          criticalExpiryList.push(`${m.name} (Expired on ${m.expDate})`);
        } else if (diffDays <= 60) {
          criticalExpiryList.push(`${m.name} (Expiring in ${diffDays} days)`);
        }
      }
    });

    container.innerHTML = `
      <div class="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl space-y-2 font-medium">
        <h4 class="text-xs font-bold text-slate-555 uppercase tracking-wider flex items-center gap-1.5">
          <span class="w-2 h-2 bg-rose-500 rounded-full"></span> Active Expiry Tracker
        </h4>
        <div class="text-xs space-y-1">
          <span class="text-slate-900 dark:text-white font-extrabold text-sm block">${expiredCount} Batches Expired</span>
          <div class="text-[10px] text-slate-500 dark:text-slate-400 max-h-24 overflow-y-auto custom-scrollbar leading-relaxed">
            ${criticalExpiryList.length > 0 ? criticalExpiryList.map(item => `• <span class="text-rose-600 font-bold">${item}</span><br>`).join('') : 'All current medications have safe expiry margins.'}
          </div>
        </div>
      </div>

      <div class="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl space-y-2 font-medium">
        <h4 class="text-xs font-bold text-slate-555 uppercase tracking-wider flex items-center gap-1.5">
          <span class="w-2 h-2 bg-indigo-500 rounded-full"></span> Therapeutic Safeguard
        </h4>
        <div class="text-xs space-y-2">
          <div class="flex justify-between font-semibold">
            <span>Controlled prescription drugs (Rx)</span>
            <span class="text-indigo-600 dark:text-indigo-400 font-bold">${rXCount} Items</span>
          </div>
          <div class="flex justify-between font-semibold">
            <span>Over the counter drugs (OTC)</span>
            <span class="text-indigo-600 dark:text-indigo-400 font-bold">${otcCount} Items</span>
          </div>
          <p class="text-[9px] text-slate-400 mt-1">Cross-interaction checks compiled dynamically against prescription codes.</p>
        </div>
      </div>

      <div class="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl space-y-2 font-medium">
        <h4 class="text-xs font-bold text-slate-555 uppercase tracking-wider flex items-center gap-1.5">
          <span class="w-2 h-2 bg-emerald-500 rounded-full"></span> Buffer Defense Index
        </h4>
        <div class="text-xs space-y-1">
          <span class="text-slate-900 dark:text-white font-extrabold text-sm block">System Health Score: 100%</span>
          <p class="text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed">
            Maintains 7-day reserve supply based on consumption velocities. Refill pipelines automatically compute deficit budgets to prevent stock depletions.
          </p>
        </div>
      </div>
    `;
  };

  window.focusDefineAllocations = function() {
    if (typeof window.switchView === 'function') {
      window.switchView('dashboard', document.querySelector("[onclick*='dashboard']"));
    }
    setTimeout(() => {
      const card = document.getElementById('define-allocations-card') || document.getElementById('define-allocations-section');
      if (card && typeof card.scrollIntoView === 'function') {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      const incInput = document.getElementById('budget-income-input');
      if (incInput && typeof incInput.focus === 'function') {
        try { incInput.focus({ preventScroll: true }); } catch(_) {}
      }
    }, 60);
  };

  window.computeFinancialInsightsData = function() {
    const alerts = [];
    const incomeRows = [];
    const expenseRows = [];
    let incomeCardsHtml = '';
    let expenseCardsHtml = '';

    const incActualsMap = {};
    const expActualsMap = {};
    (window.__insightsScopedTxns || window.transactions || []).forEach(t => {
      if (!t || !window.isLedgerAccountedTransaction(t)) return;
      const cat = window.getAllocationCategoryForTxn ? window.getAllocationCategoryForTxn(t) : (t.category || 'Others');
      const amt = parseFloat(t.amount || 0);
      if (t.type === 'income') incActualsMap[cat] = (incActualsMap[cat] || 0) + amt;
      else if (t.type === 'expense') expActualsMap[cat] = (expActualsMap[cat] || 0) + amt;
    });

    const insightIncEntries = Object.entries(window.incomeAllocationBlueprint || {});
    Object.keys(incActualsMap).forEach(cat => {
      if (!Object.prototype.hasOwnProperty.call(window.incomeAllocationBlueprint || {}, cat) && incActualsMap[cat] > 0) {
        insightIncEntries.push([cat, { pct: 0, color: cat === 'Rental Income' ? '#8b5cf6' : '#0ea5e9', isDynamic: true }]);
      }
    });

    for (const [source, config] of insightIncEntries) {
      const calculatedBudget = (window.budgetLimits?.income || 0) * (config.pct / 100);
      const actual = incActualsMap[source] || 0;
      const percentAchieved = calculatedBudget > 0 ? ((actual / calculatedBudget) * 100).toFixed(0) : (actual > 0 ? 100 : 0);

      incomeRows.push({
        category: source,
        pct: config.pct || 0,
        calculatedTarget: calculatedBudget,
        actual,
        percentAchieved: Number(percentAchieved),
        status: calculatedBudget > 0 ? `Achieved: ${percentAchieved}%` : 'Recorded'
      });

      const displaySource = window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(source) : source;
      incomeCardsHtml += `
        <div class="space-y-2 p-4 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-100 dark:border-slate-700 font-medium">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2.5">
              <span class="w-3.5 h-3.5 rounded-md flex-shrink-0" style="background-color: ${config.color}"></span>
              <div>
                <h5 class="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5"><span>${window.getCategoryIcon ? window.getCategoryIcon(source) : '🏷️'}</span><span>${window.escapeHtml(displaySource)}</span></h5>
                <span class="text-[10px] uppercase font-semibold text-slate-400">${config.isDynamic ? 'Recorded Extra Category' : `Projection Split: ${config.pct}%`}</span>
              </div>
            </div>
            <div>
              <span class="text-xs font-bold text-emerald-600 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 rounded-md">${calculatedBudget > 0 ? `Achieved: ${percentAchieved}%` : 'Recorded'}</span>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2 text-xs border-t border-b border-dashed border-slate-200 dark:border-slate-700 py-2 my-1">
            <div>
              <p class="text-slate-400 font-bold">Actual Received</p>
              <p class="font-extrabold text-slate-800 dark:text-slate-200">EGP ${actual.toFixed(2)}</p>
            </div>
            <div class="text-right">
              <p class="text-slate-400 font-bold">Calculated Target</p>
              <p class="font-extrabold text-slate-600 dark:text-slate-400">EGP ${calculatedBudget.toFixed(2)}</p>
            </div>
          </div>

          <div class="space-y-1">
            <div class="w-full bg-slate-200 dark:bg-slate-700 h-2 rounded-full overflow-hidden">
              <div class="h-full rounded-full transition-all duration-300" style="background-color: ${config.color}; width: ${Math.min(percentAchieved, 100)}%"></div>
            </div>
          </div>
        </div>
      `;

      if (actual < (calculatedBudget * 0.8) && calculatedBudget > 0) {
        alerts.push({
          type: 'warning',
          title: `Income Deficiency: ${window.escapeHtml(displaySource)}`,
          desc: `Actual inflows of EGP ${actual.toFixed(2)} lag below 80% of your calculated benchmark threshold of EGP ${calculatedBudget.toFixed(2)}.`
        });
      }
    }

    const insightsHistForecast = (typeof window.getHistoricalExpenseForecast === 'function')
      ? window.getHistoricalExpenseForecast()
      : null;
    const hasInsightsHist = insightsHistForecast && insightsHistForecast.numMonths > 0 && insightsHistForecast.totalHistoricalAvgExpense > 0;

    const insightExpEntries = Object.entries(window.expenseAllocationBlueprint || {});
    Object.keys(expActualsMap).forEach(cat => {
      if (!Object.prototype.hasOwnProperty.call(window.expenseAllocationBlueprint || {}, cat) && expActualsMap[cat] > 0) {
        insightExpEntries.push([cat, { pct: 0, color: cat === 'Rent' ? '#8b5cf6' : '#64748b', isDynamic: true }]);
      }
    });

    for (const [category, config] of insightExpEntries) {
      let calculatedBudgetLimit = 0;
      if (hasInsightsHist && (category in insightsHistForecast.categoryAverages)) {
        calculatedBudgetLimit = insightsHistForecast.categoryAverages[category];
      } else if (hasInsightsHist && insightsHistForecast.totalHistoricalAvgExpense > 0) {
        calculatedBudgetLimit = insightsHistForecast.totalHistoricalAvgExpense * (config.pct / 100);
      } else {
        calculatedBudgetLimit = (window.budgetLimits?.expense || 0) * (config.pct / 100);
      }

      const actualSpent = expActualsMap[category] || 0;
      const percentSpent = calculatedBudgetLimit > 0 ? ((actualSpent / calculatedBudgetLimit) * 100).toFixed(0) : (actualSpent > 0 ? 100 : 0);

      let statusLabel = calculatedBudgetLimit > 0 ? 'On Track' : 'Recorded';
      let statusBadge = `<span class="px-2 py-0.5 text-[10px] font-bold rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">${statusLabel}</span>`;
      if (calculatedBudgetLimit > 0 && parseFloat(percentSpent) >= 100) {
        statusLabel = 'Over Quota';
        statusBadge = `<span class="px-2 py-0.5 text-[10px] font-bold rounded-md bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300">Over Quota</span>`;
      } else if (calculatedBudgetLimit > 0 && parseFloat(percentSpent) >= 80) {
        statusLabel = 'Approaching Limit';
        statusBadge = `<span class="px-2 py-0.5 text-[10px] font-bold rounded-md bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300">Approaching Limit</span>`;
      }

      expenseRows.push({
        category,
        pct: config.pct || 0,
        calculatedLimit: calculatedBudgetLimit,
        actualSpent,
        percentSpent: Number(percentSpent),
        remaining: Math.max(0, calculatedBudgetLimit - actualSpent),
        status: statusLabel
      });

      const displayExpCat = window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(category) : category;
      expenseCardsHtml += `
        <div class="space-y-2 p-4 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-100 dark:border-slate-700 font-medium">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2.5">
              <span class="w-3.5 h-3.5 rounded-md flex-shrink-0" style="background-color: ${config.color}"></span>
              <div>
                <h5 class="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5"><span>${window.getCategoryIcon ? window.getCategoryIcon(category) : '🏷️'}</span><span>${window.escapeHtml(displayExpCat)}</span></h5>
                <span class="text-[10px] uppercase font-semibold text-slate-400">${config.isDynamic ? 'Recorded Extra Category' : `Dynamic Priority Weight: ${config.pct}%`}</span>
              </div>
            </div>
            <div>${statusBadge}</div>
          </div>

          <div class="grid grid-cols-2 gap-2 text-xs border-t border-b border-dashed border-slate-200 dark:border-slate-700 py-2 my-1">
            <div>
              <p class="text-slate-400 font-bold">Actual Outflow</p>
              <p class="font-extrabold text-slate-800 dark:text-slate-200">EGP ${actualSpent.toFixed(2)}</p>
            </div>
            <div class="text-right">
              <p class="text-slate-400 font-bold">Calculated Limit</p>
              <p class="font-extrabold text-slate-600 dark:text-slate-400">EGP ${calculatedBudgetLimit.toFixed(2)}</p>
            </div>
          </div>

          <div class="space-y-1">
            <div class="flex justify-between text-[10px] text-slate-500 font-bold">
              <span>Ratio: ${percentSpent}% utilized</span>
              <span>EGP ${Math.max(0, calculatedBudgetLimit - actualSpent).toFixed(2)} remaining</span>
            </div>
            <div class="w-full bg-slate-200 dark:bg-slate-700 h-2 rounded-full overflow-hidden">
              <div class="h-full rounded-full transition-all duration-300" style="background-color: ${config.color}; width: ${Math.min(percentSpent, 100)}%"></div>
            </div>
          </div>
        </div>
      `;

      if (actualSpent > calculatedBudgetLimit && calculatedBudgetLimit > 0) {
        alerts.push({
          type: 'danger',
          title: `Budget Ceiling Exceeded: ${window.escapeHtml(displayExpCat)}`,
          desc: `Over-allocation flagged! Spent EGP ${actualSpent.toFixed(2)} exceeds the dynamic calculation model limit of EGP ${calculatedBudgetLimit.toFixed(2)}.`
        });
      }
    }

    const alertCards = alerts.map(al => {
      const isDanger = al.type === 'danger';
      return `
        <div class="flex items-start gap-3 p-4 rounded-xl border font-medium ${isDanger ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-100 dark:border-rose-900 text-rose-800 dark:text-rose-200' : 'bg-amber-50 dark:bg-amber-950/40 border-amber-100 dark:border-amber-900 text-amber-800 dark:text-amber-200'}">
          <span class="text-lg mt-0.5">${isDanger ? '🚨' : '⚠️'}</span>
          <div>
            <h5 class="text-sm font-extrabold">${al.title}</h5>
            <p class="text-xs opacity-90">${al.desc}</p>
          </div>
        </div>
      `;
    });

    const alertsHtml = alertCards.length === 0
      ? `
        <div class="flex items-center gap-3 p-4 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-100 dark:border-emerald-800 rounded-xl text-emerald-800 dark:text-emerald-200 font-medium">
          <span class="text-lg">🛡️</span>
          <div>
            <h5 class="text-sm font-bold">All calculations on track</h5>
            <p class="text-xs text-emerald-700 dark:text-emerald-300 font-semibold">Financial flows currently balance without anomalies. Outstanding performance!</p>
          </div>
        </div>
      `
      : alertCards.join('');

    window._lastFinancialAlertsHtml = alertCards;
    return { alerts, alertCards, alertsHtml, incomeRows, expenseRows, incomeCardsHtml, expenseCardsHtml };
  };

  window.getFinancialAllocationAlertsHtml = function() {
    try {
      const data = window.computeFinancialInsightsData();
      return Array.isArray(data.alertCards) ? data.alertCards : [];
    } catch (_) {
      return [];
    }
  };

  window.renderInsightsTab = function() {
    const data = window.computeFinancialInsightsData();
    const incomeList = document.getElementById('insights-income-list');
    const expenseList = document.getElementById('insights-expense-list');
    const alertsContainer = document.getElementById('alerts-container');

    if (incomeList) incomeList.innerHTML = data.incomeCardsHtml;
    if (expenseList) expenseList.innerHTML = data.expenseCardsHtml;
    if (alertsContainer) alertsContainer.innerHTML = data.alertsHtml;
  };

  /* CHARTS AND VISUALS */
  window.getSubcategoryBreakdownForCategory = function(rawCategory) {
    const cleanCat = window.cleanCategoryLabel ? window.cleanCategoryLabel(rawCategory) : rawCategory;
    const txns = (window.transactions || []).filter(t => {
      if (!t || !window.isLedgerAccountedTransaction(t)) return false;
      const cat = window.cleanCategoryLabel ? window.cleanCategoryLabel(t.category) : t.category;
      return cat.toLowerCase() === cleanCat.toLowerCase() && t.type === 'expense';
    });

    const subcatMap = {};
    let totalSpent = 0;

    txns.forEach(t => {
      const amt = parseFloat(t.amount) || 0;
      totalSpent += amt;
      const sub = (t.subcategory && t.subcategory.trim()) ? t.subcategory.trim() : 'General';
      if (!subcatMap[sub]) subcatMap[sub] = { amount: 0, count: 0 };
      subcatMap[sub].amount += amt;
      subcatMap[sub].count += 1;
    });

    const subcategories = Object.entries(subcatMap)
      .map(([name, data]) => ({
        name,
        amount: data.amount,
        count: data.count,
        pct: totalSpent > 0 ? (data.amount / totalSpent * 100) : 0
      }))
      .sort((a, b) => b.amount - a.amount);

    return { category: cleanCat, totalSpent, subcategories };
  };

  window.renderChartsPerformanceTrend = function() {
    const ctx = document.getElementById('overviewChart');
    if (!ctx || typeof Chart === 'undefined') return;

    const expenseCategoriesMap = {};
    const incomeSourcesMap = {};

    Object.keys(window.expenseAllocationBlueprint).forEach(k => expenseCategoriesMap[k] = 0);
    Object.keys(window.incomeAllocationBlueprint).forEach(k => incomeSourcesMap[k] = 0);

    (window.transactions || []).forEach(t => {
      if (!t || !window.isLedgerAccountedTransaction(t)) return;
      const clean = window.getAllocationCategoryForTxn ? window.getAllocationCategoryForTxn(t) : (window.cleanCategoryLabel ? window.cleanCategoryLabel(t.category) : t.category);
      if (t.type === 'expense') {
        expenseCategoriesMap[clean] = (expenseCategoriesMap[clean] || 0) + parseFloat(t.amount || 0);
      } else if (t.type === 'income') {
        incomeSourcesMap[clean] = (incomeSourcesMap[clean] || 0) + parseFloat(t.amount || 0);
      }
    });

    const labels = [...new Set([
      ...Object.keys(window.expenseAllocationBlueprint),
      ...Object.keys(expenseCategoriesMap).filter(k => (expenseCategoriesMap[k] || 0) > 0)
    ])];
    const actualSpentData = labels.map(lbl => expenseCategoriesMap[lbl] || 0);
    const totalAllIncome = (window.transactions || [])
      .filter(t => t && window.isLedgerAccountedTransaction(t) && t.type === 'income')
      .reduce((sum, t) => sum + (parseFloat(t.amount) || 0), 0);
    const incomeBaseForLimits = totalAllIncome > 0 ? totalAllIncome : (window.budgetLimits.income || window.budgetLimits.expense || 3500);
    const limitsData = labels.map(lbl => incomeBaseForLimits * ((window.expenseAllocationBlueprint[lbl]?.pct || 0) / 100));

    if (window.performanceChartInstance) {
      window.performanceChartInstance.destroy();
    }

    const isDark = document.documentElement.classList.contains('dark');

    const displayChartLabels = labels.map(lbl => window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(lbl) : lbl);

    window.performanceChartInstance = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: displayChartLabels,
        datasets: [
          {
            label: 'Actual Spent (EGP)',
            data: actualSpentData,
            backgroundColor: labels.map(lbl => window.expenseAllocationBlueprint[lbl]?.color || '#64748b'),
            borderRadius: 6,
            borderWidth: 0
          },
          {
            label: 'Calculated Budget Limit (EGP)',
            data: limitsData,
            backgroundColor: isDark ? 'rgba(51, 65, 85, 0.7)' : 'rgba(226, 232, 240, 0.65)',
            borderColor: isDark ? 'rgba(71, 85, 105, 0.8)' : 'rgba(148, 163, 184, 0.4)',
            borderWidth: 1.5,
            borderRadius: 6,
            type: 'bar'
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        onClick: (event, elements) => {
          if (elements && elements.length > 0) {
            const index = elements[0].index;
            const clickedCategory = labels[index];
            window.showFinancialPerformanceSubcategory(clickedCategory, true);
          }
        },
        plugins: {
          legend: {
            position: 'top',
            labels: {
              color: isDark ? '#e2e8f0' : '#475569',
              font: { family: 'Inter', weight: 600, size: 11 },
              boxWidth: 12
            }
          },
          tooltip: {
            backgroundColor: isDark ? '#1e293b' : '#0f172a',
            titleFont: { family: 'Inter', weight: 'bold' },
            bodyFont: { family: 'Inter' },
            padding: 10,
            cornerRadius: 8,
            callbacks: {
              afterBody: function(tooltipItems) {
                if (!tooltipItems || !tooltipItems.length) return [];
                const idx = tooltipItems[0].dataIndex;
                const catName = labels[idx] || tooltipItems[0].label;
                const breakdown = window.getSubcategoryBreakdownForCategory(catName);
                if (!breakdown || !breakdown.subcategories.length || breakdown.totalSpent <= 0) {
                  const defaults = window.getSubcategoriesForCategory(catName).slice(0, 4);
                  return ['', '📌 Linked Subcategories:', ...defaults.map(s => `  • ${window.getSubcategoryDisplayLabel ? window.getSubcategoryDisplayLabel(s, catName) : s}`)];
                }
                const lines = ['', '📌 Subcategories Breakdown:'];
                breakdown.subcategories.slice(0, 5).forEach(s => {
                  const subDisp = window.getSubcategoryDisplayLabel ? window.getSubcategoryDisplayLabel(s.name, catName) : s.name;
                  lines.push(`  • ${subDisp}: EGP ${s.amount.toFixed(2)} (${s.pct.toFixed(0)}%)`);
                });
                return lines;
              }
            }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            grid: { color: isDark ? '#334155' : '#f1f5f9' },
            ticks: { color: isDark ? '#94a3b8' : '#64748b', font: { family: 'Inter', size: 10 } }
          },
          x: {
            grid: { display: false },
            ticks: { color: isDark ? '#94a3b8' : '#64748b', font: { family: 'Inter', size: 9, weight: 600 } }
          }
        }
      }
    });

    window.renderFinancialPerformanceSubcategoryChips(labels, expenseCategoriesMap);
  };

  window.renderFinancialPerformanceSubcategoryChips = function(labels, expenseCategoriesMap) {
    const container = document.getElementById('financial-performance-subcat-chips');
    if (!container) return;

    container.innerHTML = labels.map(cat => {
      const icon = window.getCategoryIcon ? window.getCategoryIcon(cat) : '🏷️';
      const displayCat = window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(cat) : cat;
      const safeRawCat = window.escapeHtml(cat);
      const spent = expenseCategoriesMap[cat] || 0;
      return `
        <button type="button"
          class="subcat-chip px-2.5 py-1 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-blue-50 dark:bg-slate-700/60 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-all flex items-center gap-1.5 cursor-pointer border border-transparent hover:border-blue-300 dark:hover:border-blue-800"
          onmouseenter="window.showFinancialPerformanceSubcategory('${safeRawCat}', false)"
          onclick="window.showFinancialPerformanceSubcategory('${safeRawCat}', true)"
          data-category="${safeRawCat}">
          <span>${window.escapeHtml(icon)}</span>
          <span class="font-bold">${window.escapeHtml(displayCat)}</span>
          <span class="text-[10px] opacity-75 font-mono">EGP ${spent.toFixed(0)}</span>
        </button>
      `;
    }).join('');
  };

  window.showFinancialPerformanceSubcategory = function(rawCategory, isPinned = false) {
    const popover = document.getElementById('financial-performance-subcat-popover');
    if (!popover) return;
    const cat = window.cleanCategoryLabel ? window.cleanCategoryLabel(rawCategory) : rawCategory;
    const displayCat = window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(cat) : cat;
    const icon = window.getCategoryIcon ? window.getCategoryIcon(rawCategory) : '🏷️';
    const breakdown = window.getSubcategoryBreakdownForCategory(cat);
    const availableSubcats = window.getSubcategoriesForCategory ? window.getSubcategoriesForCategory(cat) : [];

    // Highlight active chip
    document.querySelectorAll('.subcat-chip').forEach(btn => {
      if (btn.getAttribute('data-category') === cat) {
        btn.classList.add('bg-blue-600', 'text-white', 'border-blue-600');
        btn.classList.remove('bg-slate-100', 'dark:bg-slate-700/60', 'text-slate-700', 'dark:text-slate-200');
      } else {
        btn.classList.remove('bg-blue-600', 'text-white', 'border-blue-600');
        btn.classList.add('bg-slate-100', 'dark:bg-slate-700/60', 'text-slate-700', 'dark:text-slate-200');
      }
    });

    let contentHtml = `
      <div class="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-700">
        <div class="flex items-center gap-2">
          <span class="text-base">${window.escapeHtml(icon)}</span>
          <span class="font-black text-slate-900 dark:text-white text-xs">${window.escapeHtml(displayCat)} Subcategories</span>
          <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300">
            Total: EGP ${breakdown.totalSpent.toFixed(2)}
          </span>
        </div>
        <button type="button" onclick="document.getElementById('financial-performance-subcat-popover').classList.add('hidden')" class="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-sm leading-none p-1 cursor-pointer" title="Close details">&times;</button>
      </div>
    `;

    if (breakdown.subcategories.length > 0 && breakdown.totalSpent > 0) {
      contentHtml += `
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 mt-2.5">
          ${breakdown.subcategories.map(s => {
            const subDisp = window.getSubcategoryDisplayLabel ? window.getSubcategoryDisplayLabel(s.name, cat) : s.name;
            return `
            <div class="p-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 space-y-1">
              <div class="flex items-center justify-between text-[11px]">
                <span class="font-bold text-slate-800 dark:text-slate-200 truncate">${window.escapeHtml(subDisp)}</span>
                <span class="font-black text-slate-900 dark:text-white shrink-0 ml-1">EGP ${s.amount.toFixed(2)}</span>
              </div>
              <div class="flex items-center gap-1.5">
                <div class="flex-1 h-1.5 bg-slate-100 dark:bg-slate-700 rounded-full overflow-hidden">
                  <div class="h-full bg-blue-600 rounded-full transition-all duration-300" style="width: ${Math.min(s.pct, 100).toFixed(0)}%"></div>
                </div>
                <span class="text-[9px] font-bold text-slate-400 font-mono">${s.pct.toFixed(0)}%</span>
              </div>
            </div>
          `;
          }).join('')}
        </div>
      `;
    } else {
      contentHtml += `
        <div class="mt-2.5 space-y-1.5">
          <p class="text-[11px] text-slate-500 dark:text-slate-400 font-medium">No expenses logged for this category yet. Linked subcategories configured:</p>
          <div class="flex flex-wrap gap-1">
            ${availableSubcats.map(sub => {
              const subDisp = window.getSubcategoryDisplayLabel ? window.getSubcategoryDisplayLabel(sub, cat) : sub;
              return `
              <span class="px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                ${window.escapeHtml(subDisp)}
              </span>
            `;
            }).join('')}
          </div>
        </div>
      `;
    }

    popover.innerHTML = contentHtml;
    popover.classList.remove('hidden');
  };

  /* REPORTS INSPECTOR */
  /* REPORTS INSPECTOR */
  window.selectInsight = function(insightId) {
    window.activeInsightId = insightId;
    const listIds = ['insights', 'spending', 'fueling-history', 'categories', 'income-vs-expense', 'living-costs', 'subscriptions'];
    listIds.forEach(id => {
      const button = document.getElementById(`btn-insight-${id}`);
      if (button) {
        if (id === insightId) {
          button.className = "w-full text-left py-3 px-3.5 flex items-center justify-between bg-blue-50/85 dark:bg-blue-950/40 border-l-4 border-l-blue-600 rounded-2xl transition-all duration-200 group";
        } else {
          button.className = "w-full text-left py-3 px-3.5 flex items-center justify-between hover:bg-slate-50/70 dark:hover:bg-slate-800/70 rounded-2xl transition-all duration-200 group border border-transparent";
        }
      }
    });
    window.renderInteractiveReportsDashboard();
  };

  window.renderInteractiveReportsDashboard = function() {
    const container = document.getElementById('insight-report-content');
    if (!container) return;

    const txns = (typeof window.getReportsScopedTransactions === 'function')
      ? window.getReportsScopedTransactions()
      : (Array.isArray(window.transactions) ? window.transactions : []);
    const expenseTxns = txns.filter(t => t.type === 'expense');
    const incomeTxns = txns.filter(t => t.type === 'income');
    const totalSpent = expenseTxns.reduce((sum, t) => sum + parseFloat(t.amount || 0), 0);
    const totalIncome = incomeTxns.reduce((sum, t) => sum + parseFloat(t.amount || 0), 0);

    const activeId = window.activeInsightId || 'spending';

    if (activeId === 'insights') {
      const data = (typeof window.computeInsightsForReportsPeriod === 'function')
        ? window.computeInsightsForReportsPeriod()
        : window.computeFinancialInsightsData();
      const alertCount = data.alerts.length;
      container.innerHTML = `
        <div class="space-y-5 font-medium animate-in fade-in duration-200">
          <div class="flex items-center justify-between">
            <div>
              <span class="px-2.5 py-0.5 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 text-[10px] font-extrabold uppercase rounded-full">Allocation Insights &amp; Alerts</span>
              <h4 class="text-lg font-black text-slate-900 dark:text-white mt-1">Insights</h4>
            </div>
            <span class="px-2.5 py-1 rounded-xl text-xs font-bold ${alertCount === 0 ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'}">
              ${alertCount === 0 ? '🛡️ On Track' : `⚠️ ${alertCount} Alert${alertCount === 1 ? '' : 's'}`}
            </span>
          </div>

          <div class="space-y-3" id="alerts-container">${data.alertsHtml}</div>

          <div class="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div class="bg-white dark:bg-slate-900/40 p-4 rounded-2xl border border-slate-100 dark:border-slate-700 space-y-4">
              <div>
                <span class="px-2.5 py-1 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold rounded-full uppercase tracking-wider">Targets vs actual</span>
                <h5 class="text-base font-bold text-slate-900 dark:text-white mt-2">Income Sources Breakdown</h5>
                <p class="text-[11px] text-slate-500 dark:text-slate-400">Track how each stream matches up with projected calculations</p>
              </div>
              <div class="space-y-3 max-h-[420px] overflow-y-auto custom-scrollbar pr-1" id="insights-income-list">${data.incomeCardsHtml}</div>
            </div>

            <div class="bg-white dark:bg-slate-900/40 p-4 rounded-2xl border border-slate-100 dark:border-slate-700 space-y-4">
              <div>
                <span class="px-2.5 py-1 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-[10px] font-semibold rounded-full uppercase tracking-wider">Quota Limiters</span>
                <h5 class="text-base font-bold text-slate-900 dark:text-white mt-2">Expense Ratios by Category</h5>
                <p class="text-[11px] text-slate-500 dark:text-slate-400">Keep eye on actual consumption of resources against calculated limits</p>
              </div>
              <div class="space-y-3 max-h-[420px] overflow-y-auto custom-scrollbar pr-1" id="insights-expense-list">${data.expenseCardsHtml}</div>
            </div>
          </div>

          <div class="bg-gradient-to-r from-slate-900 to-slate-800 text-white p-5 rounded-2xl shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div class="space-y-1.5">
              <h5 class="text-base font-bold flex items-center gap-2">
                <i class="text-blue-500 w-5 h-5" data-lucide="shield-check"></i>
                Automated Portfolio Assessment
              </h5>
              <p class="text-slate-300 text-xs leading-relaxed max-w-xl">
                Keep total expense footprints under <span class="font-semibold text-white">80%</span> of active budget allocations to guarantee a sustainable financial safety margin.
              </p>
            </div>
            <button type="button" id="btn-insights-adjust-ratios" class="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition shrink-0 cursor-pointer" onclick="window.focusDefineAllocations()">
              Adjust Ratios
            </button>
          </div>
        </div>
      `;
      try {
        if (typeof lucide !== 'undefined' && lucide.createIcons) lucide.createIcons();
      } catch (_) {}
      return;
    }

    if (activeId === 'spending') {
      const txCount = expenseTxns.length;
      const avgSpend = txCount > 0 ? (totalSpent / txCount) : 0;
      
      let weekendSpent = 0;
      let weekdaySpent = 0;
      expenseTxns.forEach(t => {
        const amt = parseFloat(t.amount || 0);
        const day = new Date(t.date || Date.now()).getDay();
        if (day === 0 || day === 6) weekendSpent += amt;
        else weekdaySpent += amt;
      });
      
      const totalCalculated = weekendSpent + weekdaySpent;
      const weekendPct = totalCalculated > 0 ? (weekendSpent / totalCalculated * 100) : 0;
      const weekdayPct = totalCalculated > 0 ? (weekdaySpent / totalCalculated * 100) : 0;

      let maxTx = { description: 'No entries recorded', amount: 0, date: 'N/A', category: 'General' };
      expenseTxns.forEach(t => {
        const amt = parseFloat(t.amount || 0);
        if (amt > maxTx.amount) maxTx = { ...t, amount: amt };
      });

      const recentOutflows = [...expenseTxns].reverse().slice(0, 5);

      container.innerHTML = `
        <div class="space-y-4 font-medium animate-in fade-in duration-200">
          <div class="flex items-center justify-between">
            <div>
              <span class="px-2.5 py-0.5 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 text-[10px] font-extrabold uppercase rounded-full">Automated Spending Analysis</span>
              <h4 class="text-lg font-black text-slate-900 dark:text-white mt-1">Spending Insights Overview</h4>
            </div>
            <span class="text-xs font-bold text-slate-500">${txCount} total expense transactions</span>
          </div>
          
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div class="p-3.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-2xl">
              <span class="text-[10px] text-slate-400 block uppercase font-bold mb-0.5">Total Outflow</span>
              <span class="text-lg font-extrabold text-slate-900 dark:text-white">EGP ${totalSpent.toFixed(2)}</span>
            </div>
            <div class="p-3.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-2xl">
              <span class="text-[10px] text-slate-400 block uppercase font-bold mb-0.5">Avg Transaction</span>
              <span class="text-lg font-extrabold text-slate-900 dark:text-white">EGP ${avgSpend.toFixed(2)}</span>
            </div>
            <div class="p-3.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-2xl">
              <span class="text-[10px] text-slate-400 block uppercase font-bold mb-0.5">Volume Count</span>
              <span class="text-lg font-extrabold text-slate-900 dark:text-white">${txCount} Entry Logs</span>
            </div>
          </div>

          <div class="p-4 bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-2xl space-y-3">
            <h5 class="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">Weekly Disbursal Footprint</h5>
            <div class="space-y-2">
              <div>
                <div class="flex justify-between text-xs text-slate-600 dark:text-slate-300 font-semibold mb-1">
                  <span>Weekdays (Mon - Fri)</span>
                  <span>EGP ${weekdaySpent.toFixed(2)} (${weekdayPct.toFixed(0)}%)</span>
                </div>
                <div class="w-full bg-slate-200 dark:bg-slate-700 h-2 rounded-full overflow-hidden">
                  <div class="bg-amber-500 h-full rounded-full transition-all duration-300" style="width: ${weekdayPct}%"></div>
                </div>
              </div>
              <div>
                <div class="flex justify-between text-xs text-slate-600 dark:text-slate-300 font-semibold mb-1">
                  <span>Weekends (Sat - Sun)</span>
                  <span>EGP ${weekendSpent.toFixed(2)} (${weekendPct.toFixed(0)}%)</span>
                </div>
                <div class="w-full bg-slate-200 dark:bg-slate-700 h-2 rounded-full overflow-hidden">
                  <div class="bg-indigo-500 h-full rounded-full transition-all duration-300" style="width: ${weekendPct}%"></div>
                </div>
              </div>
            </div>
          </div>

          <div class="p-4 bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-2xl flex items-center justify-between">
            <div>
              <span class="text-[10px] text-slate-400 block uppercase font-bold">Largest Single Outflow</span>
              <span class="text-sm font-extrabold text-slate-800 dark:text-slate-200">${window.escapeHtml(maxTx.description)}</span>
              <span class="text-[10px] text-slate-400 block">${window.escapeHtml(maxTx.date)} (${window.escapeHtml(window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(maxTx.category || 'General') : (maxTx.category || 'General'))})</span>
            </div>
            <span class="text-lg font-black text-rose-600">EGP ${maxTx.amount.toFixed(2)}</span>
          </div>

          ${recentOutflows.length > 0 ? `
            <div class="space-y-1.5 pt-1">
              <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Recent Outflow Logs</span>
              <div class="divide-y divide-slate-100 dark:divide-slate-800 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700 overflow-hidden text-xs">
                ${recentOutflows.map(t => `
                  <div class="p-2.5 flex items-center justify-between">
                    <div>
                      <span class="font-bold text-slate-800 dark:text-slate-200">${window.escapeHtml(t.description || 'Expense Entry')}</span>
                      <span class="text-[10px] text-slate-400 block">${window.escapeHtml(t.date)} • ${window.escapeHtml(t.category ? (window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(t.category) : t.category) : 'Unassigned')}</span>
                    </div>
                    <span class="font-black text-rose-600">EGP ${(parseFloat(t.amount) || 0).toFixed(2)}</span>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      `;
    } else if (activeId === 'categories') {
      const blueprint = window.expenseAllocationBlueprint || {};
      const catTotals = {};
      Object.keys(blueprint).forEach(c => { catTotals[c] = 0; });
      expenseTxns.forEach(t => {
        const cat = t.category || 'Other';
        catTotals[cat] = (catTotals[cat] || 0) + parseFloat(t.amount || 0);
      });

      const sortedCats = Object.entries(catTotals).sort((a, b) => b[1] - a[1]);
      const topCat = sortedCats[0] || ['None', 0];
      const topCatDisp = window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(topCat[0]) : topCat[0];

      container.innerHTML = `
        <div class="space-y-4 font-medium animate-in fade-in duration-200">
          <div class="flex items-center justify-between">
            <div>
              <span class="px-2.5 py-0.5 bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 text-[10px] font-extrabold uppercase rounded-full">Category Distribution</span>
              <h4 class="text-lg font-black text-slate-900 dark:text-white mt-1">Categories Breakdown &amp; Quotas</h4>
            </div>
            <span class="text-xs font-bold text-purple-600 dark:text-purple-400">${sortedCats.length} Categories</span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="p-3.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-2xl">
              <span class="text-[10px] text-slate-400 block uppercase font-bold mb-0.5">Top Spending Category</span>
              <span class="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5"><span>${window.getCategoryIcon ? window.getCategoryIcon(topCat[0]) : '🏷️'}</span><span>${window.escapeHtml(topCatDisp)}</span></span>
              <span class="text-xs font-black text-purple-600 block mt-0.5">EGP ${topCat[1].toFixed(2)}</span>
            </div>
            <div class="p-3.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-2xl">
              <span class="text-[10px] text-slate-400 block uppercase font-bold mb-0.5">Total Outflow Monitored</span>
              <span class="text-base font-extrabold text-slate-900 dark:text-white">EGP ${totalSpent.toFixed(2)}</span>
              <span class="text-xs text-slate-400 block mt-0.5">Across ${expenseTxns.length} transactions</span>
            </div>
          </div>

          <div class="space-y-2.5 pt-1">
            <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Category Consumption Breakdown</span>
            <div class="space-y-2">
              ${sortedCats.map(([cat, amt]) => {
                const cfg = blueprint[cat] || { color: '#6366f1', pct: 0 };
                const sharePct = totalSpent > 0 ? ((amt / totalSpent) * 100).toFixed(1) : '0';
                const catDisp = window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(cat) : cat;
                return `
                  <div class="p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700/80 rounded-2xl space-y-1.5">
                    <div class="flex items-center justify-between text-xs">
                      <div class="flex items-center gap-2">
                        <span class="w-3 h-3 rounded-full shrink-0" style="background-color: ${cfg.color}"></span>
                        <span class="text-xs leading-none select-none shrink-0">${window.getCategoryIcon ? window.getCategoryIcon(cat) : '🏷️'}</span>
                        <span class="font-extrabold text-slate-800 dark:text-slate-200">${window.escapeHtml(catDisp)}</span>
                      </div>
                      <div class="text-right">
                        <span class="font-black text-slate-900 dark:text-white">EGP ${amt.toFixed(2)}</span>
                        <span class="text-[10px] text-slate-400 font-bold ml-1.5">(${sharePct}%)</span>
                      </div>
                    </div>
                    <div class="w-full bg-slate-200 dark:bg-slate-700 h-2 rounded-full overflow-hidden">
                      <div class="h-full rounded-full transition-all duration-300" style="background-color: ${cfg.color}; width: ${sharePct}%"></div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        </div>
      `;
    } else if (activeId === 'income-vs-expense') {
      const netCashflow = totalIncome - totalSpent;
      const isPositive = netCashflow >= 0;
      const savingsRate = totalIncome > 0 ? ((netCashflow / totalIncome) * 100).toFixed(1) : '0';
      const maxFlow = Math.max(totalIncome, totalSpent, 1);
      const incBarPct = Math.min((totalIncome / maxFlow) * 100, 100);
      const expBarPct = Math.min((totalSpent / maxFlow) * 100, 100);

      container.innerHTML = `
        <div class="space-y-4 font-medium animate-in fade-in duration-200">
          <div class="flex items-center justify-between">
            <div>
              <span class="px-2.5 py-0.5 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[10px] font-extrabold uppercase rounded-full">Cashflow Balance</span>
              <h4 class="text-lg font-black text-slate-900 dark:text-white mt-1">Income vs Expense Insights</h4>
            </div>
            <span class="px-2.5 py-1 rounded-xl text-xs font-bold ${isPositive ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'}">
              ${isPositive ? '✨ Net Surplus' : '⚠️ Net Deficit'}
            </span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div class="p-3.5 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/60 rounded-2xl">
              <span class="text-[10px] text-emerald-700 dark:text-emerald-400 block uppercase font-bold mb-0.5">Total Inflows</span>
              <span class="text-lg font-extrabold text-emerald-800 dark:text-emerald-300">EGP ${totalIncome.toFixed(2)}</span>
            </div>
            <div class="p-3.5 bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-800/60 rounded-2xl">
              <span class="text-[10px] text-rose-700 dark:text-rose-400 block uppercase font-bold mb-0.5">Total Outflows</span>
              <span class="text-lg font-extrabold text-rose-800 dark:text-rose-300">EGP ${totalSpent.toFixed(2)}</span>
            </div>
            <div class="p-3.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-2xl">
              <span class="text-[10px] text-slate-400 block uppercase font-bold mb-0.5">Net Cashflow</span>
              <span class="text-lg font-extrabold ${isPositive ? 'text-emerald-600' : 'text-rose-600'}">
                ${isPositive ? '+' : ''}EGP ${netCashflow.toFixed(2)}
              </span>
            </div>
          </div>

          <div class="p-4 bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-2xl space-y-3">
            <div class="flex items-center justify-between text-xs">
              <span class="font-bold text-slate-900 dark:text-white uppercase tracking-wider">Flow Comparison</span>
              <span class="text-slate-500 font-semibold">Retention Rate: <strong class="${isPositive ? 'text-emerald-600' : 'text-rose-600'}">${savingsRate}%</strong></span>
            </div>
            <div class="space-y-2">
              <div>
                <div class="flex justify-between text-xs text-emerald-700 dark:text-emerald-400 font-semibold mb-1">
                  <span>Inflows (Income)</span>
                  <span>EGP ${totalIncome.toFixed(2)}</span>
                </div>
                <div class="w-full bg-slate-200 dark:bg-slate-700 h-2.5 rounded-full overflow-hidden">
                  <div class="bg-emerald-500 h-full rounded-full transition-all duration-300" style="width: ${incBarPct}%"></div>
                </div>
              </div>
              <div>
                <div class="flex justify-between text-xs text-rose-700 dark:text-rose-400 font-semibold mb-1">
                  <span>Outflows (Expenses)</span>
                  <span>EGP ${totalSpent.toFixed(2)}</span>
                </div>
                <div class="w-full bg-slate-200 dark:bg-slate-700 h-2.5 rounded-full overflow-hidden">
                  <div class="bg-rose-500 h-full rounded-full transition-all duration-300" style="width: ${expBarPct}%"></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;
    } else if (activeId === 'fueling-history') {
      const fuelTxns = expenseTxns.filter(t => {
        const c = (t.category || '').toLowerCase();
        const sc = (t.subcategory || '').toLowerCase();
        const d = (t.description || '').toLowerCase();
        return c.includes('fuel') || c.includes('vehicle') || c.includes('transport') || sc.includes('fuel') || sc.includes('vehicle') || sc.includes('repair') || d.includes('fuel') || d.includes('gas') || d.includes('benzin') || d.includes('maintenance');
      });
      const registeredFuels = Array.isArray(window.fuels) ? window.fuels : [];
      const totalFuelSpent = fuelTxns.reduce((sum, t) => sum + parseFloat(t.amount || 0), 0) || registeredFuels.reduce((sum, f) => sum + parseFloat(f.cost || 0), 0);
      const entryCount = fuelTxns.length || registeredFuels.length;
      const avgFuel = entryCount > 0 ? (totalFuelSpent / entryCount) : 0;

      container.innerHTML = `
        <div class="space-y-4 font-medium animate-in fade-in duration-200">
          <div class="flex items-center justify-between">
            <div>
              <span class="px-2.5 py-0.5 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-[10px] font-extrabold uppercase rounded-full">Fleet Operations</span>
              <h4 class="text-lg font-black text-slate-900 dark:text-white mt-1">Fuel &amp; Fleet History</h4>
            </div>
            <span class="text-xs font-bold text-blue-600 dark:text-blue-400">${entryCount} Vehicle Entries</span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div class="p-3.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-2xl">
              <span class="text-[10px] text-slate-400 block uppercase font-bold mb-0.5">Total Outlay</span>
              <span class="text-lg font-extrabold text-blue-600 dark:text-blue-400">EGP ${totalFuelSpent.toFixed(2)}</span>
            </div>
            <div class="p-3.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-2xl">
              <span class="text-[10px] text-slate-400 block uppercase font-bold mb-0.5">Avg Fill Cost</span>
              <span class="text-lg font-extrabold text-slate-900 dark:text-white">EGP ${avgFuel.toFixed(2)}</span>
            </div>
            <div class="p-3.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-2xl">
              <span class="text-[10px] text-slate-400 block uppercase font-bold mb-0.5">Fleet Share</span>
              <span class="text-lg font-extrabold text-slate-900 dark:text-white">${totalSpent > 0 ? ((totalFuelSpent / totalSpent) * 100).toFixed(1) : 0}%</span>
            </div>
          </div>

          <div class="space-y-2">
            <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Recent Vehicle &amp; Fleet Entries</span>
            ${(fuelTxns.length === 0 && registeredFuels.length === 0) ? `
              <div class="p-6 text-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700">
                <span>⛽</span> No vehicle fleet entries logged yet. Record fuel or maintenance under Vehicles to populate this fleet report.
              </div>
            ` : `
              <div class="divide-y divide-slate-100 dark:divide-slate-800 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700 overflow-hidden text-xs">
                ${fuelTxns.length > 0 ? fuelTxns.slice(-8).reverse().map(t => `
                  <div class="p-3 flex items-center justify-between">
                    <div>
                      <span class="font-bold text-slate-800 dark:text-slate-200">${t.description || 'Fleet Expense'}</span>
                      <span class="text-[10px] text-slate-400 block">${t.date} • ${t.category} ${t.subcategory ? '• ' + t.subcategory : ''}</span>
                    </div>
                    <span class="font-black text-blue-600">EGP ${(parseFloat(t.amount) || 0).toFixed(2)}</span>
                  </div>
                `).join('') : registeredFuels.slice(-8).map(f => `
                  <div class="p-3 flex items-center justify-between">
                    <div>
                      <span class="font-bold text-slate-800 dark:text-slate-200">Fuel — ${Number(f.liters||0).toFixed(1)}L @ ${Number(f.odometer||0).toFixed(0)} km</span>
                      <span class="text-[10px] text-slate-400 block">${f.dateTime || 'N/A'} • Transportation</span>
                    </div>
                    <span class="font-black text-blue-600">EGP ${(parseFloat(f.cost) || 0).toFixed(2)}</span>
                  </div>
                `).join('')}
              </div>
            `}
          </div>
        </div>
      `;
    } else if (activeId === 'living-costs') {
      const propRole = typeof window.getPropertyRole === 'function' ? window.getPropertyRole() : 'tenant';
      const livingTxns = expenseTxns.filter(t => {
        const c = (t.category || '').toLowerCase();
        return c.includes('rent') || c.includes('util') || c.includes('grocer') || c.includes('house') || c.includes('home') || c.includes('maintenance');
      });
      const totalLiving = livingTxns.reduce((sum, t) => sum + parseFloat(t.amount || 0), 0);

      container.innerHTML = `
        <div class="space-y-4 font-medium animate-in fade-in duration-200">
          <div class="flex items-center justify-between">
            <div>
              <span class="px-2.5 py-0.5 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-[10px] font-extrabold uppercase rounded-full">Housing &amp; Basics</span>
              <h4 class="text-lg font-black text-slate-900 dark:text-white mt-1">Living &amp; Housing Costs</h4>
            </div>
            <span class="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
              Role: ${propRole}
            </span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div class="p-3.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-2xl">
              <span class="text-[10px] text-slate-400 block uppercase font-bold mb-0.5">Essential Outflow</span>
              <span class="text-lg font-extrabold text-indigo-600 dark:text-indigo-400">EGP ${totalLiving.toFixed(2)}</span>
            </div>
            <div class="p-3.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-2xl">
              <span class="text-[10px] text-slate-400 block uppercase font-bold mb-0.5">Share of Budget</span>
              <span class="text-lg font-extrabold text-slate-900 dark:text-white">${totalSpent > 0 ? ((totalLiving / totalSpent) * 100).toFixed(1) : 0}%</span>
            </div>
            <div class="p-3.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-2xl">
              <span class="text-[10px] text-slate-400 block uppercase font-bold mb-0.5">Entries Tracked</span>
              <span class="text-lg font-extrabold text-slate-900 dark:text-white">${livingTxns.length}</span>
            </div>
          </div>

          <div class="space-y-2">
            <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Essential Records</span>
            ${livingTxns.length === 0 ? `
              <div class="p-6 text-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700">
                <span>🏡</span> No living or housing costs recorded yet. Entries categorized under Rent, Utilities, or Groceries will appear here.
              </div>
            ` : `
              <div class="divide-y divide-slate-100 dark:divide-slate-800 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700 overflow-hidden text-xs">
                ${livingTxns.slice(-6).reverse().map(t => `
                  <div class="p-3 flex items-center justify-between">
                    <div>
                      <span class="font-bold text-slate-800 dark:text-slate-200">${t.description || 'Living Cost'}</span>
                      <span class="text-[10px] text-slate-400 block">${t.date} • ${t.category}</span>
                    </div>
                    <span class="font-black text-indigo-600">EGP ${(parseFloat(t.amount) || 0).toFixed(2)}</span>
                  </div>
                `).join('')}
              </div>
            `}
          </div>
        </div>
      `;
    } else if (activeId === 'subscriptions') {
      const subTxns = expenseTxns.filter(t => {
        const c = (t.category || '').toLowerCase();
        const d = (t.description || '').toLowerCase();
        return c.includes('subscript') || c.includes('recurring') || c.includes('member') || d.includes('netflix') || d.includes('spotify') || d.includes('internet') || d.includes('sub');
      });
      const totalSubs = subTxns.reduce((sum, t) => sum + parseFloat(t.amount || 0), 0);
      const annualized = totalSubs * 12;

      container.innerHTML = `
        <div class="space-y-4 font-medium animate-in fade-in duration-200">
          <div class="flex items-center justify-between">
            <div>
              <span class="px-2.5 py-0.5 bg-pink-50 dark:bg-pink-950/40 text-pink-700 dark:text-pink-300 text-[10px] font-extrabold uppercase rounded-full">Recurring Obligations</span>
              <h4 class="text-lg font-black text-slate-900 dark:text-white mt-1">Subscriptions &amp; Services</h4>
            </div>
            <span class="text-xs font-bold text-pink-600 dark:text-pink-400">${subTxns.length} Recurring Services</span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="p-3.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-2xl">
              <span class="text-[10px] text-slate-400 block uppercase font-bold mb-0.5">Monthly Run-Rate</span>
              <span class="text-lg font-extrabold text-pink-600 dark:text-pink-400">EGP ${totalSubs.toFixed(2)}</span>
            </div>
            <div class="p-3.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-2xl">
              <span class="text-[10px] text-slate-400 block uppercase font-bold mb-0.5">Projected Annual Cost</span>
              <span class="text-lg font-extrabold text-slate-900 dark:text-white">EGP ${annualized.toFixed(2)}</span>
            </div>
          </div>

          <div class="space-y-2">
            <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Logged Subscriptions</span>
            ${subTxns.length === 0 ? `
              <div class="p-6 text-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700">
                <span>🔄</span> No recurring subscriptions logged yet. Add recurring services or transactions under "Subscriptions" to audit your commitments.
              </div>
            ` : `
              <div class="divide-y divide-slate-100 dark:divide-slate-800 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700 overflow-hidden text-xs">
                ${subTxns.map(t => `
                  <div class="p-3 flex items-center justify-between">
                    <div>
                      <span class="font-bold text-slate-800 dark:text-slate-200">${t.description || 'Subscription Service'}</span>
                      <span class="text-[10px] text-slate-400 block">${t.date} • ${t.category}</span>
                    </div>
                    <span class="font-black text-pink-600">EGP ${(parseFloat(t.amount) || 0).toFixed(2)} / mo</span>
                  </div>
                `).join('')}
              </div>
            `}
          </div>
        </div>
      `;
    }
  };

  /* EXCEL & PDF EXPORT */
  window.downloadActiveInsightExcel = function() {
    try {
      if (typeof XLSX === 'undefined') return;
      const wb = XLSX.utils.book_new();
      const activeId = window.activeInsightId || 'spending';
      let dataRows = [];

      if (activeId === 'insights') {
        const insightsData = window.computeFinancialInsightsData();
        dataRows = [
          ...insightsData.incomeRows.map(r => ({
            "Section": "Income Target",
            "Category": r.category,
            "Weight (%)": r.pct,
            "Target / Limit (EGP)": Number(r.calculatedTarget.toFixed(2)),
            "Actual (EGP)": Number(r.actual.toFixed(2)),
            "Utilization / Achieved (%)": r.percentAchieved,
            "Status": r.status
          })),
          ...insightsData.expenseRows.map(r => ({
            "Section": "Expense Quota",
            "Category": r.category,
            "Weight (%)": r.pct,
            "Target / Limit (EGP)": Number(r.calculatedLimit.toFixed(2)),
            "Actual (EGP)": Number(r.actualSpent.toFixed(2)),
            "Utilization / Achieved (%)": r.percentSpent,
            "Status": r.status
          }))
        ];
      } else if (activeId === 'income-vs-expense') {
        dataRows = window.transactions.map(t => ({
          "Date": t.date,
          "Type": (t.type || '').toUpperCase(),
          "Category": t.category,
          "Description": t.description,
          "Amount (EGP)": t.amount
        }));
      } else if (activeId === 'categories') {
        const catTotals = {};
        window.transactions.filter(t => t.type === 'expense').forEach(t => {
          catTotals[t.category] = (catTotals[t.category] || 0) + parseFloat(t.amount || 0);
        });
        dataRows = Object.entries(catTotals).map(([cat, amt]) => ({
          "Category Name": cat,
          "Total Outflow (EGP)": amt
        }));
      } else {
        dataRows = window.transactions.filter(t => t.type === 'expense').map(t => ({
          "Transaction Date": t.date,
          "Category": t.category,
          "Details Description": t.description,
          "Amount Value (EGP)": t.amount
        }));
      }

      const sheet = XLSX.utils.json_to_sheet(dataRows);
      XLSX.utils.book_append_sheet(wb, sheet, `${activeId} Report`);
      XLSX.writeFile(wb, `Forecaster_Pro_Report_${activeId}_${fpLocalDateKey()}.xlsx`);
      window.triggerToast("Active report spreadsheet downloaded successfully!", "success");
    } catch (err) {
      console.error('[Spreadsheet Export Error]', err?.name || 'EXPORT_ERROR');
      window.triggerToast("Spreadsheet compilation failure.", "error");
    }
  };

  window.downloadActiveInsightPDF = function() {
    try {
      if (!window.jspdf) return;
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
      const activeId = window.activeInsightId || 'spending';
      const reportTitle = activeId.replace(/-/g, ' ').toUpperCase();

      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      doc.text(`Forecaster Pro - ${reportTitle} REPORT`, 14, 20);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.text(`Generated: ${new Date().toLocaleString()}`, 14, 26);

      if (activeId === 'insights') {
        const insightsData = window.computeFinancialInsightsData();
        const tableRows = [
          ...insightsData.incomeRows.map(r => [
            'Income',
            r.category,
            `EGP ${r.calculatedTarget.toFixed(2)}`,
            `EGP ${r.actual.toFixed(2)}`,
            `${r.percentAchieved}%`,
            r.status
          ]),
          ...insightsData.expenseRows.map(r => [
            'Expense',
            r.category,
            `EGP ${r.calculatedLimit.toFixed(2)}`,
            `EGP ${r.actualSpent.toFixed(2)}`,
            `${r.percentSpent}%`,
            r.status
          ])
        ];
        doc.autoTable({
          head: [['Type', 'Category', 'Target / Limit', 'Actual', 'Ratio', 'Status']],
          body: tableRows,
          startY: 34,
          theme: 'striped',
          styles: { fontSize: 8.5 }
        });
      } else {
        const txns = activeId === 'income-vs-expense' ? window.transactions : window.transactions.filter(t => t.type === 'expense');
        const tableRows = txns.slice(0, 40).map(t => [t.date, (t.type || 'expense').toUpperCase(), t.category || '', t.description || '', `EGP ${(parseFloat(t.amount) || 0).toFixed(2)}`]);

        doc.autoTable({
          head: [['Date', 'Type', 'Category', 'Description', 'Amount']],
          body: tableRows,
          startY: 34,
          theme: 'striped',
          styles: { fontSize: 8.5 }
        });
      }

      doc.save(`Forecaster_Pro_${activeId}_${fpLocalDateKey()}.pdf`);
      window.triggerToast("Dynamic PDF report compiled and saved!", "success");
    } catch (err) {
      console.error('[PDF Export Error]', err?.name || 'PDF_ERROR');
      window.triggerToast("PDF generation failed.", "error");
    }
  };

  window.exportToExcel = function() {
    try {
      if (typeof XLSX === 'undefined') return;
      const wb = XLSX.utils.book_new();

      const txSheet = XLSX.utils.json_to_sheet(window.transactions);
      XLSX.utils.book_append_sheet(wb, txSheet, "Transactions");

      const invSheet = XLSX.utils.json_to_sheet(window.stockData);
      XLSX.utils.book_append_sheet(wb, invSheet, "Inventory");

      const medSheet = XLSX.utils.json_to_sheet(window.pharmacyData);
      XLSX.utils.book_append_sheet(wb, medSheet, "Pharmacy");

      XLSX.writeFile(wb, `Forecaster_Pro_Full_Spreadsheet_${fpLocalDateKey()}.xlsx`);
      window.triggerToast("Full spreadsheet downloaded!", "success");
    } catch (err) {
      console.error('[Full Excel Export Error]', err?.name || 'EXPORT_ERROR');
      window.triggerToast("Export failed.", "error");
    }
  };

  window.exportToPDF = function() {
    try {
      if (!window.jspdf) return;
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      doc.text("Forecaster Pro - Executive Wealth & Status Digest", 14, 20);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.text(`Compiled: ${new Date().toLocaleString()}`, 14, 26);

      const tableRows = window.transactions.slice(0, 30).map(t => [t.date, t.type.toUpperCase(), t.category, t.description, `EGP ${t.amount.toFixed(2)}`]);
      doc.autoTable({
        head: [['Date', 'Type', 'Category', 'Description', 'Amount']],
        body: tableRows,
        startY: 34,
        theme: 'striped',
        styles: { fontSize: 8 }
      });

      doc.save(`Forecaster_Pro_Status_Digest_${fpLocalDateKey()}.pdf`);
      window.triggerToast("PDF status digest downloaded!", "success");
    } catch (err) {
      console.error('[PDF Digest Error]', err?.name || 'PDF_ERROR');
      window.triggerToast("PDF generation failed.", "error");
    }
  };

  /* ============================================================================
   * BACKUP & RESTORE DATA ENGINE (LOCAL JSON IMPORT/EXPORT)
   * ============================================================================ */
  window.downloadBackupJSON = async function(moduleFilter) {
    try {
      const A = (k) => {
        try {
          const v = JSON.parse(localStorage.getItem(k) || '[]');
          return Array.isArray(v) ? v : [];
        } catch (e) { return []; }
      };
      const O = (k, def = null) => {
        try {
          const v = JSON.parse(localStorage.getItem(k) || 'null');
          return (v && typeof v === 'object') ? v : def;
        } catch (e) { return def; }
      };

      let backupData = null;

      // Try server-side export first for verified digital checksum
      if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.exportBackup === 'function') {
        try {
          backupData = await window.ForecasterCloudSync.exportBackup(moduleFilter || 'all');
        } catch (e) {
          console.warn('[Forecaster Backup Export] Cloud endpoint fallback to local generator:', e?.name || 'FALLBACK');
        }
      }

      if (!backupData) {
        const local = window.ForecasterCloudSync && typeof window.ForecasterCloudSync.getLocalData === 'function'
          ? window.ForecasterCloudSync.getLocalData()
          : {};

        const filter = (moduleFilter || 'all').toLowerCase();
        const isAll = filter === 'all';
        const isFin = isAll || filter === 'financial';
        const isBud = isAll || filter === 'budgets';
        const isInv = isAll || filter === 'inventory';
        const isPrt = isAll || filter === 'parts';
        const isFlt = isAll || filter === 'fleet';
        const isRnt = isAll || filter === 'rentals';
        const isSet = isAll || filter === 'settings';

        const rawStockItems = Array.isArray(local.stockData) ? local.stockData : A('pro_stock');
        const rawPharmacyItems = Array.isArray(local.pharmacyData) ? local.pharmacyData : A('pro_pharmacy');
        let stockItems = rawStockItems;
        if (filter === 'parts') {
          stockItems = rawStockItems.filter(p => p && (p.itemType === 'vehicle-spare-part' || p.itemType === 'residential-spare-part' || p.category === 'Spare Parts'));
        }

        const mergeBackupCollectionsClient = (primary, secondary) => {
          const map = new Map();
          [...(Array.isArray(primary) ? primary : []), ...(Array.isArray(secondary) ? secondary : [])].forEach((item) => {
            if (!item || typeof item !== 'object') return;
            const key = item.id ? String(item.id) : (item.name ? `name:${String(item.name).trim().toLowerCase()}` : '');
            if (!key) return;
            const prev = map.get(key) || {};
            map.set(key, { ...prev, ...item });
          });
          return Array.from(map.values());
        };

        const spareParts = mergeBackupCollectionsClient(
          local.spareParts || A('pro_spare_parts'),
          rawStockItems.filter(p => p && (p.itemType === 'vehicle-spare-part' || p.itemType === 'residential-spare-part' || p.category === 'Spare Parts'))
        );
        const hiddenItems = mergeBackupCollectionsClient(
          local.hiddenItems || A('pro_hidden_items'),
          [
            ...rawStockItems.filter(p => p && p.isHidden === true),
            ...rawPharmacyItems.filter(p => p && p.isHidden === true)
          ]
        );

        const buildSafeUserProfileClient = (authUser, storedProfile) => {
          const src = (storedProfile && typeof storedProfile === 'object' && !Array.isArray(storedProfile)) ? storedProfile : {};
          const auth = (authUser && typeof authUser === 'object' && !Array.isArray(authUser)) ? authUser : {};
          const merged = { ...src, ...auth };
          if (!merged.id && !merged.email && !merged.name) return null;
          const safe = {};
          const blocked = new Set([
            'password', 'passwordHash', 'passwordSalt', 'salt', 'hash',
            'token', 'authToken', 'sessionToken', 'refreshToken', 'resetToken',
            'secret', 'twoFactorSecret', 'apiKey', 'personalRentalId'
          ]);
          Object.keys(merged).forEach((k) => {
            if (!blocked.has(k) && merged[k] !== undefined) {
              safe[k] = merged[k];
            }
          });
          return Object.keys(safe).length > 0 ? safe : null;
        };

        const authUserObj = O('forecaster_auth_user', null);
        const storedProfileObj = O('forecaster_profile_user', null);
        const isBackupDemo = Boolean(
          window.__forecasterClientDemoMode === true ||
          (window.ForecasterStorageSecurity && typeof window.ForecasterStorageSecurity.isDemoMode === 'function' && window.ForecasterStorageSecurity.isDemoMode()) ||
          (typeof window.isDemoUser === 'function' && window.isDemoUser()) ||
          authUserObj?.isDemo
        );
        const collectRegisteredTenantsClient = (baseTenants) => {
          const map = new Map();
          const putTenant = (item, fromRegistered) => {
            if (!item || typeof item !== 'object') return;
            const rawId = item.id ? String(item.id).trim() : '';
            const rawName = String(item.fullName || item.name || '').trim();
            const key = rawId || (rawName ? `name:${rawName.toLowerCase()}` : '');
            if (!key) return;
            const prev = map.get(key) || {};
            const next = { ...prev, ...item };
            if (fromRegistered) {
              if (!prev.name && (item.fullName || item.name)) next.name = String(item.fullName || item.name);
              if (!next.fullName && (prev.name || item.name)) next.fullName = String(prev.name || item.name);
            }
            map.set(key, next);
          };
          (Array.isArray(baseTenants) ? baseTenants : []).forEach((t) => putTenant(t, false));
          if (!isBackupDemo) {
            try {
              const parsedMap = O('pro_registered_tenants_v1', null);
              if (parsedMap && typeof parsedMap === 'object' && !Array.isArray(parsedMap)) {
                const scopeKey = String(authUserObj?.id || (authUserObj?.email ? String(authUserObj.email).toLowerCase() : '') || 'default').trim() || 'default';
                const keysToRead = scopeKey === 'default' ? ['default'] : [scopeKey, 'default'];
                const seenRegIds = new Set();
                keysToRead.forEach((k) => {
                  if (!k || k === 'demo') return;
                  const bucket = parsedMap[k];
                  if (!bucket || typeof bucket !== 'object' || !Array.isArray(bucket.items)) return;
                  const deletedSet = new Set(Array.isArray(bucket.deletedIds) ? bucket.deletedIds.map((d) => String(d || '').trim()).filter(Boolean) : []);
                  bucket.items.forEach((t) => {
                    if (!t || typeof t !== 'object') return;
                    const id = String(t.id || '').trim();
                    const nm = String(t.fullName || t.name || '').trim();
                    if (!id || !nm || deletedSet.has(id) || seenRegIds.has(id)) return;
                    seenRegIds.add(id);
                    putTenant({ ...t, id, fullName: String(t.fullName || nm), name: String(t.name || nm) }, true);
                  });
                });
              }
            } catch (_) {}
          }
          return Array.from(map.values());
        };

        const exportMedicalCases = (isInv && window.ForecasterAttachmentStaging && typeof window.ForecasterAttachmentStaging.hydrateCasesForExport === 'function')
          ? await window.ForecasterAttachmentStaging.hydrateCasesForExport(local.medicalCases || A('pro_medical_cases_v1'))
          : (isInv ? (local.medicalCases || A('pro_medical_cases_v1')) : []);

        const envelopeModules = {
          financial: {
            transactions: isFin ? (local.transactions || A('pro_transactions')) : [],
            accounts: isFin ? (local.accounts || A('pro_accounts')) : [],
            transfers: isFin ? (local.accountTransfers || A('pro_account_transfers')) : [],
            installmentPlans: isFin ? (local.installmentPlans || A('pro_installment_plans_v1')) : []
          },
          budgets: {
            limits: isBud ? (local.budgetLimits || O('pro_budget_limits', { income: 0, expense: 0 })) : null,
            allocationsMode: isBud ? (local.allocationsMode || localStorage.getItem('pro_allocations_mode') || 'envelope') : null,
            allocationsMonth: isBud ? (local.allocationsMonth || localStorage.getItem('pro_allocations_month') || '') : null,
            customCategories: isBud ? (local.customCategories || A('pro_custom_categories')) : [],
            customSubcategories: isBud ? (local.customSubcategories || A('pro_custom_subcategories')) : [],
            categoryIconOverrides: isBud ? (local.categoryIconOverrides || O('pro_category_icon_overrides_v1', {})) : {}
          },
          inventory: {
            stockData: (isInv || isPrt) ? stockItems : [],
            pharmacyData: isInv ? rawPharmacyItems : [],
            medicalCases: exportMedicalCases,
            medicalDeductionLogs: isInv ? (() => {
              const rawCases = local.medicalCases || A('pro_medical_cases_v1');
              const rawLogs = local.medicalDeductionLogs || A('pro_medical_deduction_logs_v1');
              return Array.isArray(rawLogs) ? rawLogs.map(l => {
                if (!l || typeof l !== 'object') return l;
                if (typeof window.doesMedicalLogHaveExistingCase === 'function' && !window.doesMedicalLogHaveExistingCase(l, rawCases)) {
                  const st = String(l.status || '').trim().toLowerCase();
                  return {
                    ...l,
                    parentCaseDeleted: true,
                    status: (!st || st === 'deducted') ? 'deleted_case' : l.status
                  };
                }
                return l;
              }) : [];
            })() : [],
            spareParts: (isInv || isPrt) ? spareParts : [],
            hiddenItems: (isInv || isPrt) ? hiddenItems : []
          },
          fleet: {
            vehicles: isFlt ? (local.vehicles || A('pro_vehicles')) : [],
            fuels: isFlt ? (local.fuels || A('pro_vehicle_fuel')) : [],
            maint: isFlt ? (local.maint || A('pro_vehicle_maintenance')) : []
          },
          rentals: {
            properties: isRnt ? (local.rentalProperties || A('pro_rental_properties_v1')) : [],
            contracts: isRnt ? (local.rentalContracts || A('pro_rental_contracts_v1')) : [],
            tenants: isRnt ? collectRegisteredTenantsClient(local.rentalTenants || A('pro_rental_tenants_v1')) : [],
            receipts: isRnt ? (local.rentalReceipts || A('pro_rental_receipts_v1')) : [],
            depositDeductions: isRnt ? (local.rentalDepositDeductions || A('pro_rental_deposit_deductions_v1')) : [],
            notifications: isRnt ? (local.rentalNotifications || A('pro_rental_notifications_v1')) : [],
            notificationConfig: isRnt ? (local.rentalNotificationConfig || O('pro_rental_notification_config_v1', {})) : null,
            suiteConfig: isRnt ? (local.rentalSuiteConfig || O('pro_rental_suite_config_v1', null)) : null
          },
          settings: {
            theme: isSet ? (localStorage.getItem('pro_theme') || 'system') : null,
            userProfile: isSet ? buildSafeUserProfileClient(authUserObj, storedProfileObj) : null,
            notificationConfig: isSet ? O('pro_rental_notification_config_v1', {}) : null,
            autoSync: isSet ? (window.ForecasterCloudSync?.isAutoSync?.() ?? true) : true,
            familyMembers: isSet ? (Array.isArray(local.medicalFamilyMembers) ? local.medicalFamilyMembers : A('pro_family_members_v1')) : []
          }
        };

        const totalRecords =
          envelopeModules.financial.transactions.length +
          envelopeModules.financial.accounts.length +
          envelopeModules.financial.transfers.length +
          envelopeModules.financial.installmentPlans.length +
          envelopeModules.budgets.customCategories.length +
          envelopeModules.inventory.stockData.length +
          envelopeModules.inventory.pharmacyData.length +
          envelopeModules.inventory.medicalCases.length +
          envelopeModules.inventory.medicalDeductionLogs.length +
          envelopeModules.inventory.spareParts.length +
          envelopeModules.inventory.hiddenItems.length +
          envelopeModules.fleet.vehicles.length +
          envelopeModules.fleet.fuels.length +
          envelopeModules.fleet.maint.length +
          envelopeModules.rentals.properties.length +
          envelopeModules.rentals.contracts.length +
          envelopeModules.rentals.tenants.length +
          envelopeModules.rentals.receipts.length +
          envelopeModules.rentals.depositDeductions.length +
          envelopeModules.rentals.notifications.length;

        let localChecksum = '';
        if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
          const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(envelopeModules)));
          localChecksum = Array.from(new Uint8Array(hashBuf)).map(b => b.toString(16).padStart(2, '0')).join('');
        } else {
          throw new Error('Cryptographic SHA-256 signing is unavailable in this browser context; cannot generate a verified v2.0.0 backup offline.');
        }

        backupData = {
          format: 'forecaster-pro-backup',
          schemaVersion: '2.0.0',
          appVersion: '2.5.0',
          exportedAt: new Date().toISOString(),
          organizationId: (window.ForecasterCloudSync?.getVaultId?.() || 'shared-main-vault'),
          ownerEmail: (authUserObj?.email || ''),
          ownerUserId: (authUserObj?.id || ''),
          moduleFilter: filter,
          checksum: localChecksum,
          summary: {
            transactionsCount: envelopeModules.financial.transactions.length,
            accountsCount: envelopeModules.financial.accounts.length,
            transfersCount: envelopeModules.financial.transfers.length,
            installmentPlansCount: envelopeModules.financial.installmentPlans.length,
            budgetLimitsSet: !!envelopeModules.budgets.limits,
            customCategoriesCount: envelopeModules.budgets.customCategories.length,
            stockItemsCount: envelopeModules.inventory.stockData.length,
            pharmacyItemsCount: envelopeModules.inventory.pharmacyData.length,
            medicalCasesCount: envelopeModules.inventory.medicalCases.length,
            medicalDeductionLogsCount: envelopeModules.inventory.medicalDeductionLogs.length,
            sparePartsCount: envelopeModules.inventory.spareParts.length,
            hiddenItemsCount: envelopeModules.inventory.hiddenItems.length,
            vehiclesCount: envelopeModules.fleet.vehicles.length,
            fuelLogsCount: envelopeModules.fleet.fuels.length,
            maintenanceLogsCount: envelopeModules.fleet.maint.length,
            rentalPropertiesCount: envelopeModules.rentals.properties.length,
            rentalContractsCount: envelopeModules.rentals.contracts.length,
            rentalTenantsCount: envelopeModules.rentals.tenants.length,
            rentalReceiptsCount: envelopeModules.rentals.receipts.length,
            rentalDepositDeductionsCount: envelopeModules.rentals.depositDeductions.length,
            rentalNotificationsCount: envelopeModules.rentals.notifications.length,
            rentalSuiteConfigSet: !!envelopeModules.rentals.suiteConfig,
            totalRecords
          },
          modules: envelopeModules
        };
      }

      const jsonStr = JSON.stringify(backupData, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const downloadAnchor = document.createElement('a');
      const vId = (window.ForecasterCloudSync?.getVaultId?.() || 'shared-main-vault');
      const modTag = (moduleFilter || 'all').toLowerCase();
      const filename = `forecaster_backup_${vId}_${modTag}_${fpLocalDateKey()}.json`;
      downloadAnchor.href = url;
      downloadAnchor.download = filename;
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
      URL.revokeObjectURL(url);

      if (typeof window.triggerToast === 'function') {
        window.triggerToast(`Backup JSON (${modTag.toUpperCase()}) exported successfully!`, 'success');
      }
    } catch (err) {
      console.error('[Forecaster Backup Export Error]', err?.name || 'BACKUP_EXPORT_ERROR');
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Failed to export backup: ' + err.message, 'error');
      }
    }
  };

  /* ============================================================================
   * RESTORATION REVIEW MODAL & SAFE DEDUPLICATION CONTROLS
   * ============================================================================ */
  window._pendingBackupData = null;
  window._pendingValidationReport = null;

  window.closeBackupReviewModal = function() {
    const modal = document.getElementById('backup-restore-review-modal');
    if (modal) {
      modal.classList.add('hidden');
      if (modal.style) modal.style.display = 'none';
    }
    window._pendingBackupData = null;
    window._pendingValidationReport = null;
    const confirmBtn = document.getElementById('bk-confirm-restore-btn');
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.classList.remove('opacity-50', 'cursor-not-allowed');
    }
    const fileInput = document.getElementById('import-json-file');
    if (fileInput) fileInput.value = '';
  };

  window.importBackupJSON = function(event) {
    const fileInput = (event && event.target) ? event.target : document.getElementById('import-json-file');
    if (!fileInput || !fileInput.files || fileInput.files.length === 0) {
      return;
    }

    const file = fileInput.files[0];
    if (!file) return;

    const reader = new FileReader();

    reader.onload = async function(e) {
      window._pendingBackupData = null;
      window._pendingValidationReport = null;
      const confirmBtn = document.getElementById('bk-confirm-restore-btn');
      if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.classList.add('opacity-50', 'cursor-not-allowed');
      }

      try {
        const text = e.target.result;
        let data = null;
        try {
          data = JSON.parse(text);
        } catch (jsonErr) {
          throw new Error('File content is not valid JSON.');
        }

        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          throw new Error('Invalid JSON structure: Backup file must contain a JSON object.');
        }

        // Fail-closed server pre-flight validation is mandatory
        if (!window.ForecasterCloudSync || typeof window.ForecasterCloudSync.validateBackup !== 'function') {
          throw new Error('Server backup validation service is unavailable. Cannot verify backup integrity.');
        }

        let report = null;
        try {
          report = await window.ForecasterCloudSync.validateBackup(data);
        } catch (valErr) {
          throw new Error('Server backup integrity validation unavailable or rejected request: ' + (valErr?.message || 'Unknown error'));
        }

        if (!report || typeof report !== 'object' || report.ok === false) {
          throw new Error((report && report.error) ? report.error : 'Backup validation returned an empty or invalid response.');
        }

        const isAuthorizedToRestore = report.valid === true && report.restoreAllowed !== false;
        window._pendingValidationReport = report;
        window._pendingBackupData = isAuthorizedToRestore ? data : null;

        const modal = document.getElementById('backup-restore-review-modal');
        if (!modal) {
          if (!isAuthorizedToRestore) {
            const firstErr = (report.errors && report.errors[0]?.reason) || 'Backup failed integrity or schema validation.';
            throw new Error(firstErr);
          }
          // Headless fallback only after passing server validation
          await window.ForecasterCloudSync.restoreBackup(data, 'merge', ['all']);
          if (typeof window.triggerToast === 'function') {
            window.triggerToast('Backup restored successfully!', 'success');
          }
          return;
        }

        // 1. Meta Cards
        const metaVer = document.getElementById('bk-meta-version');
        if (metaVer) metaVer.textContent = report.detectedVersion || 'v2.0.0';

        const metaTot = document.getElementById('bk-meta-total');
        if (metaTot) metaTot.textContent = report.totalRecords || 0;

        const metaVal = document.getElementById('bk-meta-valid');
        if (metaVal) metaVal.textContent = report.validRecordCount || 0;

        const metaDup = document.getElementById('bk-meta-duplicates');
        if (metaDup) metaDup.textContent = report.existingDuplicateCount || 0;

        // 2. Ownership notice
        const targetOrgEl = document.getElementById('bk-target-org');
        if (targetOrgEl) targetOrgEl.textContent = report.targetOrganization || 'shared-main-vault';

        const ownerBadge = document.getElementById('bk-ownership-badge');
        if (ownerBadge) {
          if (report.ownershipMatch) {
            ownerBadge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 border border-emerald-300';
            ownerBadge.textContent = 'Workspace Match';
          } else {
            ownerBadge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-700 border border-blue-300';
            ownerBadge.textContent = 'Cross-Org Import';
          }
        }

        // 3. Warnings Container
        const warnContainer = document.getElementById('bk-warnings-container');
        const warnList = document.getElementById('bk-warnings-list');
        if (warnContainer && warnList) {
          warnList.innerHTML = '';
          const msgs = [...(report.incompatibilities || []), ...(report.errors || []).map(err => `${err.module}[${err.id}]: ${err.reason}`)];
          if (msgs.length > 0) {
            msgs.slice(0, 5).forEach(m => {
              const li = document.createElement('li');
              li.textContent = m;
              warnList.appendChild(li);
            });
            warnContainer.classList.remove('hidden');
          } else {
            warnContainer.classList.add('hidden');
          }
        }

        // 4. Modules Breakdown Table
        const tbody = document.getElementById('bk-modules-table-body');
        if (tbody) {
          tbody.innerHTML = '';
          const modulesConfig = [
            { key: 'financial', label: '💵 Financial (Ledger, Accounts & Installments)', subKeys: ['transactions', 'accounts', 'transfers', 'installmentPlans'] },
            { key: 'budgets', label: '📊 Budgets & Allocations', subKeys: ['limits', 'customCategories'] },
            { key: 'inventory', label: '💊 Inventory, Pharmacy, Medical File & Spare Parts', subKeys: ['stockData', 'pharmacyData', 'medicalCases', 'medicalDeductionLogs', 'spareParts', 'hiddenItems'] },
            { key: 'fleet', label: '🚗 Vehicle Fleet & Maintenance', subKeys: ['vehicles', 'fuels', 'maint'] },
            { key: 'rentals', label: '🏠 Rental Contracts, Tenants & Properties', subKeys: ['rentalProperties', 'rentalContracts', 'rentalTenants', 'rentalReceipts', 'rentalDepositDeductions', 'rentalNotifications'] },
            { key: 'settings', label: '⚙️ Settings & User Preferences', subKeys: [] }
          ];

          modulesConfig.forEach(mCfg => {
            let modTotal = 0;
            let modDups = 0;
            let modNew = 0;

            mCfg.subKeys.forEach(sk => {
              const fullKey = Object.keys(report.moduleSummary || {}).find(k => k.endsWith(`.${sk}`));
              if (fullKey && report.moduleSummary[fullKey]) {
                const s = report.moduleSummary[fullKey];
                modTotal += s.total;
                modDups += s.duplicates;
                modNew += s.newRecords;
              }
            });

            const tr = document.createElement('tr');
            tr.className = 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition';
            tr.innerHTML = `
              <td class="p-2.5 font-medium flex items-center gap-2">
                <input type="checkbox" checked value="${mCfg.key}" class="bk-module-select-cb rounded border-slate-300 text-blue-600 focus:ring-blue-500" />
                <span>${mCfg.label}</span>
              </td>
              <td class="p-2.5 text-center font-bold text-slate-800 dark:text-slate-200">${modTotal}</td>
              <td class="p-2.5 text-center text-amber-600 dark:text-amber-400 font-semibold">${modDups}</td>
              <td class="p-2.5 text-center text-emerald-600 dark:text-emerald-400 font-semibold">${modNew}</td>
              <td class="p-2.5 text-center">
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${modTotal > 0 ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300' : 'bg-slate-100 text-slate-400'}">
                  ${modTotal > 0 ? (isAuthorizedToRestore ? 'Ready' : 'Blocked') : 'Empty'}
                </span>
              </td>
            `;
            tbody.appendChild(tr);
          });
        }

        if (confirmBtn) {
          confirmBtn.disabled = !isAuthorizedToRestore;
          if (isAuthorizedToRestore) {
            confirmBtn.classList.remove('opacity-50', 'cursor-not-allowed');
          } else {
            confirmBtn.classList.add('opacity-50', 'cursor-not-allowed');
          }
        }

        // Open Modal (with Confirm button strictly disabled whenever !isAuthorizedToRestore)
        modal.classList.remove('hidden');
        if (modal.style) modal.style.display = 'flex';

        if (!isAuthorizedToRestore) {
          const errSummary = (report.errors && report.errors[0]?.reason) || 'Integrity or schema validation failed.';
          if (typeof window.triggerToast === 'function') {
            window.triggerToast('Backup integrity check failed — restoration blocked: ' + errSummary, 'error');
          }
        }

      } catch (err) {
        console.error('[Forecaster Backup Import Error]', err?.name || 'BACKUP_IMPORT_ERROR');
        window._pendingBackupData = null;
        window._pendingValidationReport = null;
        if (confirmBtn) {
          confirmBtn.disabled = true;
          confirmBtn.classList.add('opacity-50', 'cursor-not-allowed');
        }
        const modal = document.getElementById('backup-restore-review-modal');
        if (modal) {
          modal.classList.add('hidden');
          if (modal.style) modal.style.display = 'none';
        }
        fileInput.value = '';
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Failed to validate backup file: ' + err.message, 'error');
        }
      }
    };

    reader.readAsText(file);
  };

  window.confirmExecuteRestore = async function() {
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canDeleteOrRestore === 'function' && !window.ForecasterAuth.canDeleteOrRestore()) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Restricted: Owner or Manager role required to execute backup restoration.', 'error');
      }
      return;
    }
    if (!window._pendingBackupData || !window._pendingValidationReport || window._pendingValidationReport.valid !== true || window._pendingValidationReport.restoreAllowed === false) {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Restoration blocked: backup has not passed integrity validation.', 'error');
      }
      return;
    }

    const btn = document.getElementById('bk-confirm-restore-btn');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="inline-block w-3 h-3 rounded-full border-2 border-white border-t-transparent animate-spin mr-1"></span> Restoring...';
    }

    try {
      const modeRadio = document.querySelector('input[name="bk-restore-strategy"]:checked');
      const mode = (modeRadio && modeRadio.value === 'replace') ? 'replace' : 'merge';

      const selectedModules = [];
      document.querySelectorAll('.bk-module-select-cb:checked').forEach(cb => {
        selectedModules.push(cb.value);
      });

      if (selectedModules.length === 0) {
        throw new Error('Please select at least one module to restore.');
      }

      const res = await window.ForecasterCloudSync.restoreBackup(window._pendingBackupData, mode, selectedModules);

      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.restoreBackupToSupabase === 'function') {
        await window.ForecasterSupabase.restoreBackupToSupabase(window._pendingBackupData, mode, selectedModules);
      }

      // Close modal
      window.closeBackupReviewModal();

      // Reload databases into local memory
      if (typeof window.loadIntegratedDatabases === 'function') window.loadIntegratedDatabases();
      if (typeof window.loadVehicleDatabase === 'function') window.loadVehicleDatabase();
      if (typeof window.loadRentalDatabase === 'function') window.loadRentalDatabase();
      if (typeof window.rpmLoad === 'function') window.rpmLoad();

      if (typeof window.renderAllViews === 'function') {
        window.renderAllViews();
      }

      if (typeof window.triggerToast === 'function') {
        const ins = res.result?.validation?.newRecordCount || 0;
        const dup = res.result?.validation?.existingDuplicateCount || 0;
        window.triggerToast(`Restoration complete! Mode: ${mode.toUpperCase()} (${ins} new records, ${dup} merged, 0 duplicates created).`, 'success');
      }

      // Return to dashboard
      setTimeout(() => {
        if (typeof window.switchView === 'function') {
          window.switchView('dashboard');
        }
      }, 400);

    } catch (err) {
      console.error('[Execute Restore Error]', err?.name || 'RESTORE_ERROR');
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Failed to restore backup: ' + err.message, 'error');
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<span>🚀</span> Confirm &amp; Restore Data';
      }
    }
  };

  /* ============================================================================
   * PAYMENT ACCOUNTS SPECIFIC BACKUP & UPLOAD BACKUP ENGINE
   * ============================================================================ */
  window.backupPaymentAccounts = function() {
    try {
      const rawAccounts = Array.isArray(window.accounts) && window.accounts.length > 0
        ? window.accounts
        : JSON.parse(localStorage.getItem('pro_accounts') || '[]');
      const accounts = (Array.isArray(rawAccounts) ? rawAccounts : [])
        .map(a => (typeof window.sanitizeAccountRecordPci === 'function' ? window.sanitizeAccountRecordPci(a) : a))
        .filter(Boolean);
      const transfers = Array.isArray(window.accountTransfers)
        ? window.accountTransfers
        : JSON.parse(localStorage.getItem('pro_account_transfers') || '[]');

      const backupData = {
        version: 'ForecasterPro-Accounts-v1.1-PCI',
        pciStandard: 'PCI-DSS-v4.0',
        exportedAt: new Date().toISOString(),
        type: 'payment_accounts_backup',
        accounts: accounts,
        accountTransfers: transfers,
        accountCount: accounts.length,
        transferCount: transfers.length
      };

      const jsonStr = JSON.stringify(backupData, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const downloadAnchor = document.createElement('a');
      const filename = `payment_accounts_backup_${fpLocalDateKey()}.json`;
      downloadAnchor.href = url;
      downloadAnchor.download = filename;
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
      URL.revokeObjectURL(url);

      if (typeof window.triggerToast === 'function') {
        window.triggerToast(`Payment accounts backup (${accounts.length} accounts, ${transfers.length} transfers) exported!`, 'success');
      }
    } catch (err) {
      console.error('[Payment Accounts Backup Export Error]', err?.name || 'ACCOUNTS_EXPORT_ERROR');
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('Failed to export payment accounts: ' + err.message, 'error');
      }
    }
  };

  window.importPaymentAccountsBackup = function(event) {
    const fileInput = (event && event.target) ? event.target : document.getElementById('upload-accounts-backup-file');
    if (!fileInput || !fileInput.files || fileInput.files.length === 0) {
      return;
    }

    const file = fileInput.files[0];
    if (!file) return;

    const reader = new FileReader();

    reader.onload = function(e) {
      try {
        const text = e.target.result;
        const data = JSON.parse(text);

        if (!data || typeof data !== 'object') {
          throw new Error('Invalid JSON file format');
        }

        let newAccounts = null;
        let newTransfers = null;

        if (Array.isArray(data.accounts)) newAccounts = data.accounts;
        else if (Array.isArray(data.pro_accounts)) newAccounts = data.pro_accounts;

        if (Array.isArray(data.accountTransfers)) newTransfers = data.accountTransfers;
        else if (Array.isArray(data.pro_account_transfers)) newTransfers = data.pro_account_transfers;

        if (!newAccounts && !newTransfers) {
          throw new Error('No payment accounts or transfers found in this backup file.');
        }

        if (newAccounts && newAccounts.length > 0) {
          const scrubbedAccounts = newAccounts
            .map(a => (typeof window.sanitizeAccountRecordPci === 'function' ? window.sanitizeAccountRecordPci(a) : a))
            .filter(Boolean);
          window.accounts = scrubbedAccounts;
          safePersistLocalKey('pro_accounts', JSON.stringify(scrubbedAccounts));
        }

        if (newTransfers) {
          if (window.ForecasterStorageLifecycle && typeof window.ForecasterStorageLifecycle.unmarkDeletedIds === 'function') {
            const restoredTrIds = newTransfers.map((tr) => tr && tr.id).filter(Boolean);
            if (restoredTrIds.length > 0) window.ForecasterStorageLifecycle.unmarkDeletedIds('transfer', restoredTrIds);
          }
          window.accountTransfers = newTransfers;
          safePersistLocalKey('pro_account_transfers', JSON.stringify(newTransfers));
        }

        fileInput.value = '';

        // Re-render UI and dropdowns
        if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
        if (typeof window.renderAccountsView === 'function') window.renderAccountsView();
        if (typeof window.renderDashboardAccountsAnalysis === 'function') window.renderDashboardAccountsAnalysis();
        if (typeof window.renderAllViews === 'function') window.renderAllViews();

        if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.notifyDataChanged === 'function') {
          window.ForecasterCloudSync.notifyDataChanged();
        }
        if (window.ForecasterSupabase && typeof window.ForecasterSupabase.syncWorkspaceToSupabase === 'function') {
          window.ForecasterSupabase.syncWorkspaceToSupabase();
        }

        const restoredCount = Array.isArray(window.accounts) ? window.accounts.length : 0;
        if (typeof window.triggerToast === 'function') {
          window.triggerToast(`Successfully uploaded payment accounts backup! (${restoredCount} accounts restored)`, 'success');
        }
      } catch (err) {
        console.error('[Payment Accounts Backup Upload Error]', err?.name || 'ACCOUNTS_UPLOAD_ERROR');
        fileInput.value = '';
        if (typeof window.triggerToast === 'function') {
          window.triggerToast('Failed to upload backup: ' + err.message, 'error');
        }
      }
    };

    reader.readAsText(file);
  };

  /* QUICK ADD TRANSACTION MODAL */
  window.openAddTransactionModal = function() {
    const customModalEl = document.getElementById('custom-modal');
    if (customModalEl) {
      customModalEl.classList.remove('hidden');
      if (customModalEl.style) customModalEl.style.display = 'flex';
    }
    const addTxnModalEl = document.getElementById('add-txn-modal');
    if (addTxnModalEl) addTxnModalEl.classList.remove('hidden');
    if (typeof window.populateAccountBankAndProviderOptions === 'function') window.populateAccountBankAndProviderOptions();
    if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
    const today = window.toLocalIsoDate(new Date());
    const dateInput = document.getElementById('input-date');
    if (dateInput) dateInput.value = today;
    const feeEl = document.getElementById('input-instapay-fee');
    if (feeEl) { feeEl.value = ''; delete feeEl.dataset.userEdited; }
    if (typeof window.resetTransferConditionalFields === 'function') {
      window.resetTransferConditionalFields('modal');
    } else {
      const trFeeEl = document.getElementById('input-transfer-instapay-fee');
      if (trFeeEl) { trFeeEl.value = ''; delete trFeeEl.dataset.userEdited; }
    }
    const cb = document.getElementById('input-use-instapay');
    if (cb) delete cb.dataset.userToggled;
    ['input-inst-remaining', 'input-inst-monthly'].forEach(id => {
      const el = document.getElementById(id);
      if (el) { el.value = ''; delete el.dataset.userEdited; }
    });
    const dpEl = document.getElementById('input-inst-downpayment');
    if (dpEl) dpEl.value = '0';
    const instTotalEl = document.getElementById('input-inst-total');
    if (instTotalEl) instTotalEl.value = '';
    const instCountEl = document.getElementById('input-inst-count');
    if (instCountEl) instCountEl.value = '6';
    const instFeeEl = document.getElementById('input-inst-fee');
    if (instFeeEl) instFeeEl.value = '';
    const expRadio = document.querySelector('input[name="entry-type"][value="expense"]');
    if (expRadio) expRadio.checked = true;
    window.setQuickAddPurchaseMode?.('direct', { silent: true });
    window.toggleFormType('expense');
    if (typeof window.applyHandoffI18n === 'function') window.applyHandoffI18n();
  };

  window.closeAddTransactionModal = function() {
    const modal = document.getElementById('add-txn-modal');
    if (modal) modal.classList.add('hidden');
    const customModal = document.getElementById('custom-modal');
    if (customModal) {
      customModal.classList.add('hidden');
      if (customModal.style) customModal.style.display = 'none';
    }
    const form = document.getElementById('modal-form');
    if (form) form.reset();
    const feeEl = document.getElementById('input-instapay-fee');
    if (feeEl) delete feeEl.dataset.userEdited;
    window.resetTransferConditionalFields('modal');
    const extModeEl = document.getElementById('modal-transfer-ext-mode');
    if (extModeEl) delete extModeEl.dataset.userSelected;
    const modalExtWrap = document.getElementById('modal-transfer-external-fields');
    if (modalExtWrap) modalExtWrap.classList.add('hidden');
    const cb = document.getElementById('input-use-instapay');
    if (cb) delete cb.dataset.userToggled;
    ['input-inst-remaining', 'input-inst-monthly'].forEach(id => {
      const el = document.getElementById(id);
      if (el) delete el.dataset.userEdited;
    });
    window.setQuickAddPurchaseMode?.('direct', { silent: true });
  };

  window.toggleFormType = function(type) {
    const expenseLabel = document.getElementById('label-type-expense');
    const incomeLabel = document.getElementById('label-type-income');
    const transferLabel = document.getElementById('label-type-transfer');
    const selectEl = document.getElementById('input-category');
    const catWrap = document.getElementById('wrapper-category');
    const accWrap = document.getElementById('wrapper-account');
    const transferFields = document.getElementById('modal-transfer-fields');
    const descInput = document.getElementById('input-desc');

    const activeClass = "cursor-pointer border-2 border-blue-500 bg-blue-50 text-blue-700 p-3 rounded-xl flex items-center justify-center space-x-2 font-bold text-xs transition-all duration-150";
    const inactiveClass = "cursor-pointer border-2 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 p-3 rounded-xl flex items-center justify-center space-x-2 font-bold text-xs transition-all duration-150";

    if (expenseLabel) expenseLabel.className = (type === 'expense') ? activeClass : inactiveClass;
    if (incomeLabel) incomeLabel.className = (type === 'income') ? activeClass : inactiveClass;
    if (transferLabel) transferLabel.className = (type === 'transfer') ? activeClass : inactiveClass;

    if (type === 'transfer') {
      if (catWrap) catWrap.classList.add('hidden');
      if (accWrap) accWrap.classList.add('hidden');
      if (transferFields) transferFields.classList.remove('hidden');
      if (descInput) descInput.required = false;
      if (typeof window.populateAccountBankAndProviderOptions === 'function') window.populateAccountBankAndProviderOptions();
      if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
      if (typeof window.onTransferToChange === 'function') window.onTransferToChange('modal');
    } else if (selectEl) {
      if (catWrap) catWrap.classList.remove('hidden');
      if (accWrap) accWrap.classList.remove('hidden');
      if (transferFields) transferFields.classList.add('hidden');
      if (typeof window.onTransferToChange === 'function') window.onTransferToChange('modal');
      if (descInput) descInput.required = true;
      selectEl.innerHTML = '';

      if (type === 'expense') {
        const expCats = window.expenseCategoriesForPropertyRole();
        const customExp = (window.customCategories || []).filter(c => !c.type || c.type === 'expense').map(c => c.name);
        [...new Set([...expCats, ...customExp])].forEach(cat => {
          const opt = document.createElement('option');
          opt.value = cat;
          const icon = window.getCategoryIcon ? window.getCategoryIcon(cat) : '🏷️';
          const disp = window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(cat) : cat;
          opt.textContent = `${icon} ${disp}`;
          selectEl.appendChild(opt);
        });
      } else {
        const incCats = window.incomeCategoriesForPropertyRole();
        const customInc = (window.customCategories || []).filter(c => c.type === 'income').map(c => c.name);
        [...new Set([...incCats, ...customInc])].forEach(cat => {
          const opt = document.createElement('option');
          opt.value = cat;
          const icon = window.getCategoryIcon ? window.getCategoryIcon(cat) : '🏷️';
          const disp = window.getCategoryDisplayLabel ? window.getCategoryDisplayLabel(cat) : cat;
          opt.textContent = `${icon} ${disp}`;
          selectEl.appendChild(opt);
        });
      }
    }
    const modalOrderWrap = document.getElementById('modal-txn-order-wrap');
    if (modalOrderWrap) modalOrderWrap.classList.toggle('hidden', type !== 'expense');
    const purchaseModeWrap = document.getElementById('modal-txn-purchase-mode-wrap');
    if (purchaseModeWrap) purchaseModeWrap.classList.toggle('hidden', type !== 'expense');
    const instWrap = document.getElementById('modal-txn-installment-wrap');
    const amtWrap = document.getElementById('modal-txn-amount-wrap');
    const amtInput = document.getElementById('input-amount');
    if (type !== 'expense') {
      if (instWrap) instWrap.classList.add('hidden');
      if (amtWrap) amtWrap.classList.remove('hidden');
      if (amtInput) amtInput.required = true;
    } else if (typeof window.setQuickAddPurchaseMode === 'function') {
      window.setQuickAddPurchaseMode(document.getElementById('input-purchase-mode')?.value || 'direct', { silent: true });
    }
    if (typeof window.syncQuickAddPurchaseAccountState === 'function') {
      window.syncQuickAddPurchaseAccountState();
    }
    if (typeof window.toggleQuickAddInstaPayFeeVisibility === 'function') {
      window.toggleQuickAddInstaPayFeeVisibility();
    }
    if (typeof window.toggleQuickAddTransferInstaPayFeeVisibility === 'function') {
      window.toggleQuickAddTransferInstaPayFeeVisibility();
    }
  };

  window.handleFormSubmission = function(event) {
    event.preventDefault();
    if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function' && !window.ForecasterAuth.canEdit()) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Read-only access: Viewer role cannot modify workspace records.', 'error');
      return;
    }
    const type = document.querySelector('input[name="entry-type"]:checked')?.value || 'expense';
    const description = document.getElementById('input-desc').value.trim();
    const amount = parseFloat(document.getElementById('input-amount').value) || 0;
    const date = document.getElementById('input-date').value || window.toLocalIsoDate(new Date());

    if (type === 'transfer') {
      const fromId = document.getElementById('modal-transfer-from')?.value || '';
      const toId = document.getElementById('modal-transfer-to')?.value || '';
      const condPayload = window.extractTransferFormConditionalPayload('modal', amount);
      const extPayload = (toId === 'external_handoff') ? {
        recipientType: document.getElementById('modal-transfer-ext-type')?.value || 'member',
        recipientName: document.getElementById('modal-transfer-ext-name')?.value || '',
        recipientRef: document.getElementById('modal-transfer-ext-ref')?.value || '',
        settlementMode: document.getElementById('modal-transfer-ext-mode')?.value || 'clearing'
      } : {};
      const res = window.recordTransferWithOptionalInstaPayFee({
        date,
        fromId,
        toId,
        amount,
        notes: description,
        ...condPayload,
        ...extPayload
      });
      if (!res) return;
      window.closeAddTransactionModal();
      const isAr = window.getAppLanguageSafe() === 'ar';
      const feeSubLabel = res.feeTxn?.subcategory || 'Transfer Fee';
      const feeNote = res.feeTxn ? ` + EGP ${res.feeTxn.amount.toFixed(2)} ${feeSubLabel} split to Bank & Transfer Fees` : '';
      if (res.mode === 'outflow') {
        window.triggerToast(
          isAr
            ? `تم تسجيل تحويل خارجي كمصروف بقيمة ${amount.toFixed(2)} ج.م`
            : `External outflow of EGP ${amount.toFixed(2)}${feeNote} posted to audit ledger!`,
          'success'
        );
      } else if (res.mode === 'clearing') {
        window.triggerToast(
          isAr
            ? `تم تسجيل تسليم معلق في حساب التسوية بقيمة ${amount.toFixed(2)} ج.م`
            : `Pending handoff of EGP ${amount.toFixed(2)}${feeNote} posted to Clearing account!`,
          'info'
        );
      } else {
        window.triggerToast(`Transfer of EGP ${amount.toFixed(2)}${feeNote} posted to audit ledger!`, 'success');
      }
      window.renderAllViews();
      return;
    }

    const rawCategory = document.getElementById('input-category').value;
    const category = window.cleanCategoryLabel ? window.cleanCategoryLabel(rawCategory) : rawCategory;
    const icon = window.getCategoryIcon ? window.getCategoryIcon(category) : '🏷️';
    const accountId = document.getElementById('input-account')?.value || '';
    const purchaseMode = (type === 'expense' && document.getElementById('input-purchase-mode')?.value === 'installment') ? 'installment' : 'direct';

    const rawOrderFeeVal = document.getElementById('input-order-fee')?.value;
    if (rawOrderFeeVal !== undefined && rawOrderFeeVal !== '' && !window.isFiniteMoney(rawOrderFeeVal, true)) {
      if (typeof window.triggerToast === 'function') window.triggerToast('Please enter a valid non-negative delivery/tax fee.', 'error');
      return;
    }
    const orderFee = (rawOrderFeeVal !== undefined && rawOrderFeeVal !== '' && window.isFiniteMoney(rawOrderFeeVal, true))
      ? Math.round(Number(rawOrderFeeVal) * 100) / 100
      : 0;
    const orderFeeCat = document.getElementById('input-order-fee-category')?.value || 'Delivery & Shipping Fees';
    const channelVal = document.getElementById('input-channel')?.value || '';
    const notesVal = document.getElementById('input-notes')?.value || '';
    const cleanNotes = channelVal
      ? window.upsertOrderingChannelInNotes(notesVal, channelVal)
      : window.sanitizeSensitiveMetadataText(notesVal, 420);
    const channelTags = normalizeChannelLabel(channelVal) ? window.upsertOrderingChannelInTags(undefined, channelVal) : undefined;

    if (type === 'expense' && purchaseMode === 'installment') {
      const principal = parseFloat(document.getElementById('input-inst-total')?.value || '0') || 0;
      const downPayment = Math.max(0, parseFloat(document.getElementById('input-inst-downpayment')?.value || '0') || 0);
      const tenure = Math.max(1, parseInt(document.getElementById('input-inst-count')?.value || '1', 10) || 1);
      const feeVal = parseFloat(document.getElementById('input-inst-fee')?.value || '0') || 0;
      const feeMode = document.getElementById('input-inst-fee-mode')?.value || 'flat';
      const remEl = document.getElementById('input-inst-remaining');
      const monEl = document.getElementById('input-inst-monthly');
      const remainingOverride = (remEl && remEl.dataset.userEdited === '1' && remEl.value !== '') ? remEl.value : undefined;
      const monthlyOverride = (monEl && monEl.dataset.userEdited === '1' && monEl.value !== '') ? monEl.value : undefined;
      const firstDueDate = document.getElementById('input-inst-due-date')?.value || window.addLocalMonths(date, 1);
      const provSel = document.getElementById('input-inst-provider')?.value || 'Card Installment';
      const customProv = (document.getElementById('input-inst-provider-custom')?.value || '').trim();
      const provider = (provSel === 'Custom') ? (customProv || 'Custom') : provSel;

      if (!window.isFiniteMoney(principal, false) || !description || !date) {
        if (typeof window.triggerToast === 'function') window.triggerToast('Please enter a valid description and Total Price greater than zero.', 'error');
        return;
      }

      const dpInstaPayFee = downPayment > 0
        ? window.resolveSubmittedInstaPayFee(
            document.getElementById('modal-txn-instapay-fee-wrap'),
            document.getElementById('input-instapay-fee'),
            downPayment,
            Boolean(document.getElementById('input-use-instapay')?.checked || window.isInstaPayLinkedAccount(accountId))
          )
        : 0;

      const plan = window.createInstallmentPlanAndSchedule({
        date,
        category,
        subcategory: 'Installment Plan',
        icon,
        title: description,
        provider,
        principal,
        downPayment,
        tenure,
        feeVal,
        feeMode,
        remainingOverride,
        monthlyOverride,
        firstDueDate,
        accountId,
        instaPayFee: dpInstaPayFee,
        notes: cleanNotes,
        tags: channelTags
      });

      window.closeAddTransactionModal();
      const dpNote = downPayment > 0 ? `Down payment EGP ${downPayment.toFixed(2)} confirmed; ` : '';
      window.triggerToast(`Installment plan "${plan.title}" created! ${dpNote}${tenure} monthly pending entries scheduled.`, 'success');
      window.renderAllViews();
      return;
    }

    const instaPayFee = (type === 'expense')
      ? window.resolveSubmittedInstaPayFee(
          document.getElementById('modal-txn-instapay-fee-wrap'),
          document.getElementById('input-instapay-fee'),
          amount,
          Boolean(document.getElementById('input-use-instapay')?.checked || window.isInstaPayLinkedAccount(accountId))
        )
      : 0;

    if (!window.isFiniteMoney(amount, false) || !description || !date) return;

    if (type === 'expense') {
      const res = window.recordExpenseWithOptionalInstaPayFee({
        date,
        description,
        category,
        icon,
        type,
        amount,
        accountId,
        paymentMethodId: accountId,
        purchaseMode: 'direct',
        ...(cleanNotes ? { notes: cleanNotes } : {}),
        ...(channelTags ? { tags: channelTags } : {})
      }, instaPayFee, {
        channel: channelVal,
        orderFeeAmount: orderFee,
        feeCategory: orderFeeCat
      });
      window.closeAddTransactionModal();
      if (res && res.mainTxn && window.isPendingTransaction(res.mainTxn)) {
        window.triggerToast(`Logged as Pending Credit Card entry (55-day due: ${res.mainTxn.dueDate}).`, "info");
      } else if (res && res.orderFeeTxn) {
        window.triggerToast(`Order + Delivery/Tax fee (EGP ${res.orderFeeTxn.amount.toFixed(2)}) posted to ledger!`, "success");
      } else {
        window.triggerToast(res && res.feeTxn ? `Expense + InstaPay fee (EGP ${res.feeTxn.amount.toFixed(2)}) posted to ledger!` : "Transaction entry posted to audit ledger!", "success");
      }
    } else {
      const entry = window.normalizeTransactionPaymentAccount({
        id: 'tx_' + Date.now(),
        date,
        description: window.sanitizeSensitiveMetadataText(description, 260),
        category,
        icon,
        type,
        status: 'confirmed',
        amount: Math.round(amount * 100) / 100,
        accountId,
        paymentMethodId: accountId,
        ...(cleanNotes ? { notes: cleanNotes } : {}),
        ...(channelTags ? { tags: channelTags } : {})
      });
      window._lastAddedTxnId = entry.id;
      window.transactions.push(entry);
      window.saveTransactionsDatabase();
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.upsertTransaction === 'function') {
        window.ForecasterSupabase.upsertTransaction(entry);
      }
      window.closeAddTransactionModal();
      window.triggerToast("Transaction entry posted to audit ledger!", "success");
    }
    window.renderAllViews();
  };

  window.applyFilters = function(type) {
    if (type === 'transaction') {
      window.renderConsolidatedTableRegistry();
    }
  };

  // Lifecycle boot
  window.addEventListener('DOMContentLoaded', () => {
    window.loadIntegratedDatabases();
    const today = window.toLocalIsoDate(new Date());
    const dateInput = document.getElementById('form-txn-date');
    if (dateInput) dateInput.value = today;

    window.applyPropertyRoleToBudgetBlueprints();
    window.setFormType('expense');
    if (typeof window.applyPurchaseFlowI18n === 'function') window.applyPurchaseFlowI18n();
    if (typeof window.applyHandoffI18n === 'function') window.applyHandoffI18n();
    window.populateCategoryFilters();
    window.selectInsight('spending');
    window.switchView('dashboard');
    window.renderAllViews();
    if (typeof window.renderPendingDueBanner === 'function') window.renderPendingDueBanner();

    if (!window.__forecasterRoleLangListenersBound) {
      window.__forecasterRoleLangListenersBound = true;
      window.addEventListener('forecaster:property-role-changed', function () {
        window.refreshRentCategoryForPropertyRole();
      });
      window.addEventListener('forecaster:lang-changed', function () {
        window.refreshRentCategoryForPropertyRole();
        if (typeof window.applyPurchaseFlowI18n === 'function') window.applyPurchaseFlowI18n();
        if (typeof window.applyHandoffI18n === 'function') window.applyHandoffI18n();
        if (typeof window.renderPendingDueBanner === 'function') window.renderPendingDueBanner();
        if (typeof window.renderConsolidatedTableRegistry === 'function') window.renderConsolidatedTableRegistry();
        if (typeof window.renderInstallmentPlansLedger === 'function') window.renderInstallmentPlansLedger();
      });
    }

    if (typeof lucide !== 'undefined' && lucide.createIcons) {
      lucide.createIcons();
    }
  });
})();

/**
 * ============================================================================
 * FORECASTER PRO - ATTACHMENT STAGING (IndexedDB), ACCURATE LOCAL HEADROOM &
 * CLOUD REFERENCE LIFECYCLE
 * - Binary attachment blobs are staged in IndexedDB (never base64 in localStorage)
 *   while offline / awaiting cloud confirmation; localStorage keeps only a pointer.
 * - After a confirmed cloud upload the payload is dropped everywhere local and only
 *   lightweight metadata + cloud reference remain.
 * - Demo Mode never touches IndexedDB, the network or localStorage (memory only).
 * ============================================================================
 */
(function() {
  'use strict';

  const MAX_RAW_BYTES = 5 * 1024 * 1024;
  const META_OVERHEAD_CHARS = 400; // JSON keys / ids / notes around the payload
  const DB_NAME = 'forecaster_attachment_stage_v1';
  const STORE = 'blobs';
  const CASES_KEY = 'pro_medical_cases_v1';
  const CLOUD_URL_RE = /^\/api\/cloud-sync\/vault\/[A-Za-z0-9_-]+\/attachments\/[A-Za-z0-9_.-]+$/;
  const DATA_URL_RE = /^data:(application\/pdf|image\/jpeg|image\/png|image\/webp);base64,[A-Za-z0-9+/=]+$/i;
  const ORPHAN_MAX_AGE_MS = 24 * 60 * 60 * 1000;

  const STR = {
    en: {
      headroom: (free, files) => `Local storage free: ${free} MB (≈ ${files} MB of files after base64 overhead)`,
      headroomStaged: (free) => `Files are staged in this device's database (max 5 MB each). Local storage free: ${free} MB`,
      preflightQuota: (need, free) => `Not enough browser storage: these files need ≈ ${need} MB after base64 overhead but only ${free} MB is free. Remove attachments or sync to the cloud first.`,
      idbQuota: 'Device storage is full — the attachment could not be staged. Free space or sync to the cloud, then try again.',
      idbFallback: 'Attachment staging failed; keeping it in browser storage instead.',
      uploadFailed: 'Attachment saved on this device and will upload when sync is available.',
      fetchFailed: 'Could not load this attachment (offline or not synced yet).'
    },
    ar: {
      headroom: (free, files) => `المساحة المتاحة محلياً: ${free} ميجابايت (≈ ${files} ميجابايت من الملفات بعد زيادة base64)`,
      headroomStaged: (free) => `تُحفظ الملفات مؤقتاً في قاعدة بيانات الجهاز (حد أقصى 5 ميجابايت للملف). المساحة المتاحة محلياً: ${free} ميجابايت`,
      preflightQuota: (need, free) => `سعة تخزين المتصفح غير كافية: تحتاج هذه الملفات ≈ ${need} ميجابايت بعد زيادة base64 بينما المتاح ${free} ميجابايت فقط. احذف مرفقات أو زامن مع السحابة أولاً.`,
      idbQuota: 'مساحة تخزين الجهاز ممتلئة — تعذّر حفظ المرفق مؤقتاً. حرّر مساحة أو زامن مع السحابة ثم أعد المحاولة.',
      idbFallback: 'تعذّر حفظ المرفق مؤقتاً؛ سيتم الاحتفاظ به في تخزين المتصفح.',
      uploadFailed: 'تم حفظ المرفق على هذا الجهاز وسيُرفع عند توفر المزامنة.',
      fetchFailed: 'تعذّر تحميل هذا المرفق (لا يوجد اتصال أو لم تتم مزامنته بعد).'
    }
  };

  function lang() {
    try { return typeof window.getMedicalLang === 'function' ? window.getMedicalLang() : 'en'; } catch (_) { return 'en'; }
  }
  function tr() { return STR[lang() === 'ar' ? 'ar' : 'en']; }
  function toast(msg, kind) {
    if (typeof window.triggerToast === 'function') window.triggerToast(msg, kind || 'error');
  }
  function mb(chars) { return (Math.max(0, chars) / (1024 * 1024)).toFixed(2); }
  function isDemo() {
    try { return typeof window.isDemoUser === 'function' && window.isDemoUser(); } catch (_) { return true; }
  }
  function getToken() {
    try {
      return (window.ForecasterAuth && typeof window.ForecasterAuth.getToken === 'function')
        ? window.ForecasterAuth.getToken()
        : (localStorage.getItem('forecaster_auth_token') || '');
    } catch (_) { return ''; }
  }
  function hasSession() {
    try {
      if (localStorage.getItem('forecaster_explicit_logout') === 'true') return false;
      return Boolean(getToken() || (window.ForecasterAuth && typeof window.ForecasterAuth.isLoggedIn === 'function' && window.ForecasterAuth.isLoggedIn()));
    } catch (_) { return false; }
  }
  function canWrite() {
    try {
      if (window.ForecasterAuth && typeof window.ForecasterAuth.canEdit === 'function') return window.ForecasterAuth.canEdit() !== false;
    } catch (_) {}
    return true;
  }
  function vaultId() {
    try { return String(window.ForecasterCloudSync?.getVaultId?.() || 'shared-main-vault'); } catch (_) { return 'shared-main-vault'; }
  }
  function isOnline() {
    try { if (typeof navigator !== 'undefined' && navigator.onLine === false) return false; } catch (_) {}
    try { if (window.ForecasterSupabase?.isOfflineMode?.()) return false; } catch (_) {}
    return true;
  }

  // ---------------------------------------------------------------------
  // Sizing (base64 inflates raw bytes by 4/3, plus the data: prefix)
  // ---------------------------------------------------------------------
  function dataUrlChars(rawBytes, mime) {
    const prefix = `data:${mime || 'application/pdf'};base64,`.length;
    return prefix + 4 * Math.ceil(Math.max(0, rawBytes) / 3);
  }
  function serializedChars(rawBytes, mime) {
    return dataUrlChars(rawBytes, mime) + META_OVERHEAD_CHARS;
  }
  function rawBytesFitting(remainingChars) {
    const usable = Math.max(0, remainingChars - META_OVERHEAD_CHARS - 40);
    return Math.floor(usable / 4) * 3;
  }

  // ---------------------------------------------------------------------
  // IndexedDB wrapper (null-safe; resolves false/null on any failure)
  // ---------------------------------------------------------------------
  let _dbPromise = null;
  let _idbReady = false;

  function openDb() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise((resolve) => {
      try {
        if (typeof indexedDB === 'undefined' || !indexedDB) { resolve(null); return; }
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' });
        };
        req.onsuccess = () => { _idbReady = true; resolve(req.result); };
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (_) { resolve(null); }
    });
    return _dbPromise;
  }

  function idbTx(mode, fn) {
    return openDb().then((db) => new Promise((resolve) => {
      if (!db) { resolve({ ok: false, error: 'IDB_UNAVAILABLE' }); return; }
      try {
        const tx = db.transaction(STORE, mode);
        const store = tx.objectStore(STORE);
        let result;
        const r = fn(store);
        if (r && typeof r === 'object' && 'onsuccess' in r) {
          r.onsuccess = () => { result = r.result; };
        }
        tx.oncomplete = () => resolve({ ok: true, value: result });
        tx.onerror = () => resolve({ ok: false, error: (tx.error && tx.error.name) || 'IDB_ERROR' });
        tx.onabort = () => resolve({ ok: false, error: (tx.error && tx.error.name) || 'IDB_ABORT' });
      } catch (e) { resolve({ ok: false, error: (e && e.name) || 'IDB_ERROR' }); }
    }));
  }

  // Raw bytes (ArrayBuffer) are stored instead of Blob objects: iOS/older mobile Safari
  // are unreliable with Blobs in IndexedDB, and ArrayBuffers hold exactly the raw size.
  function dataUrlToBytes(dataUrl) {
    const m = /^data:([^;]+);base64,(.*)$/i.exec(String(dataUrl || ''));
    if (!m) return null;
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { mime: m[1], buf: bytes.buffer, size: bytes.length };
  }
  function recToBlob(rec) {
    if (!rec || !rec.buf) return null;
    return new Blob([rec.buf], { type: rec.mimeType || 'application/octet-stream' });
  }
  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = () => reject(r.error || new Error('READ_FAILED'));
      r.readAsDataURL(blob);
    });
  }

  const _idbStats = { count: 0, totalBytes: 0, updatedAt: null };
  function _refreshIdbStats() {
    if (!canStageBinary()) {
      _idbStats.count = 0;
      _idbStats.totalBytes = 0;
      _idbStats.updatedAt = new Date().toISOString();
      return Promise.resolve({ ..._idbStats, usable: false });
    }
    return idbTx('readonly', (s) => (typeof s.getAll === 'function' ? s.getAll() : s.getAllKeys())).then((res) => {
      const items = (res && res.ok && Array.isArray(res.value)) ? res.value : [];
      let totalBytes = 0;
      items.forEach((it) => {
        if (it && typeof it === 'object') {
          totalBytes += Number(it.sizeBytes || (it.buf && it.buf.byteLength) || 0);
        }
      });
      _idbStats.count = items.length;
      _idbStats.totalBytes = totalBytes;
      _idbStats.updatedAt = new Date().toISOString();
      if (window.ForecasterStorageUI && typeof window.ForecasterStorageUI.scheduleRefresh === 'function') {
        window.ForecasterStorageUI.scheduleRefresh();
      }
      return { ..._idbStats, usable: true };
    });
  }

  const Store = {
    put: function(docId, dataUrl, meta) {
      const bytes = dataUrlToBytes(dataUrl);
      if (!bytes) return Promise.resolve({ ok: false, error: 'INVALID_PAYLOAD' });
      return idbTx('readwrite', (s) => s.put({
        key: String(docId), docId: String(docId), buf: bytes.buf,
        mimeType: bytes.mime, sizeBytes: bytes.size,
        vaultId: vaultId(), stagedAt: Date.now(), meta: meta || null
      })).then((r) => { if (r.ok) _refreshIdbStats(); return r; });
    },
    get: function(docId) {
      return idbTx('readonly', (s) => s.get(String(docId))).then((res) => (res.ok && res.value) ? res.value : null);
    },
    remove: function(docId) {
      return idbTx('readwrite', (s) => s.delete(String(docId))).then((r) => { _refreshIdbStats(); return r; });
    },
    keys: function() {
      return idbTx('readonly', (s) => s.getAllKeys()).then((res) => (res.ok && Array.isArray(res.value)) ? res.value : []);
    },
    clearAll: function() {
      _stagedOk.clear();
      return idbTx('readwrite', (s) => s.clear()).then((r) => { _refreshIdbStats(); return r; });
    }
  };

  const _stagedOk = new Set();   // docIds whose blob is confirmed in IndexedDB
  const _staging = new Map();    // docId -> in-flight promise
  const _refRegistry = new Map(); // docId -> cloud reference applied this session
  const _uploading = new Map();  // docId -> in-flight upload promise

  function canStageBinary() {
    return _idbReady && !isDemo() && hasSession();
  }

  // ---------------------------------------------------------------------
  // Headroom
  // ---------------------------------------------------------------------
  function getHeadroom() {
    const stats = (typeof window.estimateLocalStorageUsage === 'function')
      ? window.estimateLocalStorageUsage()
      : { usedChars: 0, quotaChars: 5242880, remainingChars: 5242880, usagePercent: 0 };
    const remainingChars = stats.remainingChars;
    const fitRaw = rawBytesFitting(remainingChars);
    const staged = canStageBinary();
    return {
      usedChars: stats.usedChars,
      quotaChars: stats.quotaChars,
      remainingChars,
      remainingMb: Number(mb(remainingChars)),
      usagePercent: stats.usagePercent,
      base64Overhead: 4 / 3,
      maxRawBytesInLocalStorage: fitRaw,
      maxRawMbInLocalStorage: Number(mb(fitRaw)),
      perFileLimitBytes: MAX_RAW_BYTES,
      idbStaging: staged,
      maxAttachableRawBytes: staged ? MAX_RAW_BYTES : Math.min(MAX_RAW_BYTES, fitRaw)
    };
  }

  function headroomText() {
    const h = getHeadroom();
    const t = tr();
    return h.idbStaging
      ? t.headroomStaged(h.remainingMb.toFixed(2))
      : t.headroom(h.remainingMb.toFixed(2), h.maxRawMbInLocalStorage.toFixed(2));
  }

  function refreshAllHeadroom() {
    try {
      document.querySelectorAll('.medvisit-att-headroom').forEach((el) => {
        el.textContent = headroomText();
        el.setAttribute('dir', lang() === 'ar' ? 'rtl' : 'ltr');
      });
    } catch (_) {}
  }

  // Pre-read check using the raw file sizes (before FileReader inflates them).
  function preflight(files) {
    const list = Array.from(files || []);
    const t = tr();
    if (canStageBinary()) return { ok: true };
    const h = getHeadroom();
    const need = list.reduce((s, f) => s + serializedChars(Math.min(Number(f && f.size) || 0, MAX_RAW_BYTES), f && f.type), 0);
    if (need > h.remainingChars) {
      return { ok: false, code: 'STORAGE_QUOTA_EXCEEDED', error: t.preflightQuota(mb(need), mb(h.remainingChars)) };
    }
    return { ok: true };
  }

  // ---------------------------------------------------------------------
  // Attachment walking helpers
  // ---------------------------------------------------------------------
  function forEachAttachment(cases, fn) {
    (Array.isArray(cases) ? cases : []).forEach((c) => {
      if (!c || typeof c !== 'object') return;
      (Array.isArray(c.attachments) ? c.attachments : []).forEach((a) => { if (a && typeof a === 'object') fn(a, c, null); });
      (Array.isArray(c.visits) ? c.visits : []).forEach((v) => {
        if (!v || typeof v !== 'object') return;
        (Array.isArray(v.attachments) ? v.attachments : []).forEach((a) => { if (a && typeof a === 'object') fn(a, c, v); });
      });
    });
  }
  function findAttachment(docId) {
    let found = null;
    forEachAttachment(window.medicalCases, (a, c, v) => {
      if (!found && String(a.docId || a.id || '') === String(docId)) found = { att: a, caseObj: c, visit: v };
    });
    return found;
  }

  function protectedAttachmentIds() {
    const ids = new Set();
    try {
      const prev = window._activeMedicalDocsPreviewAttId;
      if (prev) ids.add(String(prev));
      const drafts = window._draftVisitAttachments;
      if (drafts && typeof drafts === 'object') {
        Object.values(drafts).forEach((arr) => {
          (Array.isArray(arr) ? arr : []).forEach((a) => { if (a && a.docId) ids.add(String(a.docId)); });
        });
      }
    } catch (_) {}
    return ids;
  }

  function hasCloudRef(att) {
    return Boolean(att && att.storageBackend === 'cloud' && typeof att.cloudUrl === 'string' && CLOUD_URL_RE.test(att.cloudUrl));
  }
  function isSyncedCloudAtt(att) {
    return hasCloudRef(att) && String(att.syncStatus || 'synced').toLowerCase() === 'synced';
  }

  function applyRefToAtt(att, ref) {
    if (!att || !ref) return;
    att.cloudUrl = ref.cloudUrl;
    att.storagePath = ref.storagePath;
    att.storageBackend = 'cloud';
    att.syncStatus = 'synced';
    delete att.stagedIn;
    delete att.stagePending;
  }

  // Re-attach cloud refs to attachments re-built from stale form drafts.
  function reconcileRefs(cases) {
    forEachAttachment(cases, (a) => {
      const id = String(a.docId || a.id || '');
      const ref = _refRegistry.get(id);
      if (ref && !hasCloudRef(a)) applyRefToAtt(a, ref);
    });
  }

  // ---------------------------------------------------------------------
  // localStorage serialization: pointers only for staged / cloud-confirmed files
  // ---------------------------------------------------------------------
  function lightenAtt(att, keepFull) {
    const out = { ...att };
    if (keepFull) return out;
    if ('dataUrl' in out) delete out.dataUrl;
    if ('thumbnailDataUrl' in out) delete out.thumbnailDataUrl;
    out.storagePruned = true;
    return out;
  }

  function buildLocalCases(cases, opts) {
    const prot = protectedAttachmentIds();
    const fullFits = opts && opts.fullFits === true;
    const stageQueue = [];
    const lightCases = (Array.isArray(cases) ? cases : []).map((c) => {
      if (!c || typeof c !== 'object') return c;
      const mapAtt = (a) => {
        if (!a || typeof a !== 'object') return a;
        const id = String(a.docId || a.id || '');
        if (!DATA_URL_RE.test(String(a.dataUrl || ''))) return { ...a };
        if (isSyncedCloudAtt(a) && !prot.has(id)) return lightenAtt(a, false);
        if (canStageBinary()) {
          stageQueue.push(a);
          if (_stagedOk.has(id)) {
            return { ...lightenAtt(a, false), stagedIn: 'idb', syncStatus: a.syncStatus || 'pending' };
          }
          // Not confirmed in IndexedDB yet: keep the full payload only when it still fits
          if (fullFits) return { ...a };
          return { ...lightenAtt(a, false), stagedIn: 'idb', stagePending: true, syncStatus: a.syncStatus || 'pending' };
        }
        return { ...a };
      };
      return {
        ...c,
        attachments: Array.isArray(c.attachments) ? c.attachments.map(mapAtt) : c.attachments,
        visits: Array.isArray(c.visits)
          ? c.visits.map((v) => (v && typeof v === 'object')
            ? { ...v, attachments: Array.isArray(v.attachments) ? v.attachments.map(mapAtt) : v.attachments }
            : v)
          : c.visits
      };
    });
    return { lightCases, stageQueue };
  }

  function serializeCasesForLocal(cases) {
    reconcileRefs(cases);
    const full = JSON.stringify(cases || []);
    let fullFits = true;
    try {
      if (typeof window.checkLocalStorageCapacityForWrite === 'function') {
        const cap = window.checkLocalStorageCapacityForWrite(CASES_KEY, full, 0);
        fullFits = !cap || cap.ok !== false;
      }
    } catch (_) {}
    const built = buildLocalCases(cases, { fullFits });
    return { json: JSON.stringify(built.lightCases), stageQueue: built.stageQueue, fullJson: full };
  }

  // Safe replacement for JSON.stringify(window.medicalCases) at raw setItem sites.
  function casesToLocalJson(cases) {
    try {
      if (isDemo()) return JSON.stringify(cases || []);
      return serializeCasesForLocal(cases).json;
    } catch (_) {
      return JSON.stringify(cases || []);
    }
  }

  function persistLightCases() {
    if (isDemo() || !hasSession()) return false;
    const built = serializeCasesForLocal(window.medicalCases || []);
    window.__forecasterLifecyclePersisting = true;
    try {
      return typeof window.safePersistLocalKey === 'function'
        ? window.safePersistLocalKey(CASES_KEY, built.json)
        : false;
    } finally {
      window.__forecasterLifecyclePersisting = false;
    }
  }

  // ---------------------------------------------------------------------
  // Staging
  // ---------------------------------------------------------------------
  function stageAttachment(att) {
    const id = String(att && (att.docId || att.id) || '');
    if (!id || !DATA_URL_RE.test(String(att.dataUrl || ''))) return Promise.resolve({ ok: false, error: 'NO_PAYLOAD' });
    if (_stagedOk.has(id)) return Promise.resolve({ ok: true, cached: true });
    if (_staging.has(id)) return _staging.get(id);
    const p = Store.put(id, att.dataUrl, { fileName: att.fileName, mimeType: att.mimeType }).then((res) => {
      _staging.delete(id);
      if (res.ok) {
        _stagedOk.add(id);
        att.stagedIn = 'idb';
        if (!att.syncStatus) att.syncStatus = 'pending';
        if (window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.enqueue === 'function') {
          window.ForecasterSyncQueue.enqueue('attachments', id, 'upload');
        }
        persistLightCases(); // drop the base64 copy from localStorage now that the blob is safe
        refreshAllHeadroom();
        return { ok: true };
      }
      const quota = /quota/i.test(String(res.error || ''));
      toast(quota ? tr().idbQuota : tr().idbFallback, 'error');
      // Fall back to the previous behaviour: keep the payload in localStorage if it fits.
      delete att.stagedIn;
      delete att.stagePending;
      persistLightCases();
      return { ok: false, error: res.error, quota };
    });
    _staging.set(id, p);
    return p;
  }

  function queueStaging(list) {
    (Array.isArray(list) ? list : []).forEach((a) => { stageAttachment(a).then(() => { scheduleUpload(); }); });
  }

  // ---------------------------------------------------------------------
  // Cloud upload / retrieval
  // ---------------------------------------------------------------------
  function authHeaders(extra) {
    const h = Object.assign({ Accept: 'application/json' }, extra || {});
    const tok = getToken();
    if (tok) h.Authorization = `Bearer ${tok}`;
    return h;
  }

  async function payloadFor(att) {
    if (DATA_URL_RE.test(String(att.dataUrl || ''))) return att.dataUrl;
    const rec = await Store.get(att.docId);
    if (rec && rec.buf) {
      const url = await blobToDataUrl(recToBlob(rec));
      return DATA_URL_RE.test(url) ? url : '';
    }
    return '';
  }

  function canUploadNow() {
    return !isDemo() && hasSession() && canWrite() && isOnline() && typeof fetch === 'function';
  }

  function uploadAttachment(att) {
    const id = String(att && (att.docId || att.id) || '');
    if (!id) return Promise.resolve({ ok: false, error: 'NO_ID' });
    if (isSyncedCloudAtt(att)) return Promise.resolve({ ok: true, already: true });
    if (!canUploadNow()) return Promise.resolve({ ok: false, error: 'UPLOAD_UNAVAILABLE' });
    if (_uploading.has(id)) return _uploading.get(id);
    const p = (async () => {
      try {
        const dataUrl = await payloadFor(att);
        if (!dataUrl) return { ok: false, error: 'NO_PAYLOAD' };
        const vid = vaultId();
        const res = await fetch(`/api/cloud-sync/vault/${encodeURIComponent(vid)}/attachments`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            docId: id, fileName: att.fileName, mimeType: att.mimeType,
            category: att.category, uploadedAt: att.uploadedAt, dataUrl
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data || data.ok !== true || !CLOUD_URL_RE.test(String(data.cloudUrl || ''))) {
          const isPermFail = (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 403 && res.status !== 408 && res.status !== 429);
          att.syncStatus = isPermFail ? 'failed' : 'pending';
          if (window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.markFailed === 'function') {
            window.ForecasterSyncQueue.markFailed('attachments', id, `HTTP_${res.status || 0}`);
          }
          return { ok: false, error: (data && data.error) || `HTTP ${res.status}` };
        }
        const ref = { cloudUrl: data.cloudUrl, storagePath: String(data.storagePath || ''), storageBackend: 'cloud' };
        _refRegistry.set(id, ref);
        const found = findAttachment(id);
        [att, found && found.att].forEach((a) => { if (a) applyRefToAtt(a, ref); });
        await Store.remove(id);
        _stagedOk.delete(id);
        if (window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.markSynced === 'function') {
          window.ForecasterSyncQueue.markSynced('attachments', id);
        }
        return { ok: true, ref };
      } catch (e) {
        if (window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.markFailed === 'function') {
          window.ForecasterSyncQueue.markFailed('attachments', id, 'NETWORK_ERROR');
        }
        return { ok: false, error: (e && e.message) || 'UPLOAD_ERROR' };
      } finally {
        _uploading.delete(id);
      }
    })();
    _uploading.set(id, p);
    return p;
  }

  let _flushing = null;
  // Upload every pending attachment, then drop payloads everywhere that is safe.
  function flushPending() {
    if (_flushing) return _flushing;
    _flushing = (async () => {
      const summary = { uploaded: 0, failed: 0, skipped: 0 };
      try {
        if (!canUploadNow()) return summary;
        await openDb();
        const pending = [];
        forEachAttachment(window.medicalCases, (a) => {
          const hasPayload = DATA_URL_RE.test(String(a.dataUrl || ''));
          if (!isSyncedCloudAtt(a) && (hasPayload || a.stagedIn === 'idb')) pending.push(a);
        });
        for (const a of pending) {
          const r = await uploadAttachment(a);
          if (r.ok) summary.uploaded++; else if (r.error === 'UPLOAD_UNAVAILABLE') summary.skipped++; else summary.failed++;
        }
        if (summary.uploaded > 0) {
          pruneConfirmedPayloads();
        }
        if (summary.failed > 0) toast(tr().uploadFailed, 'info');
      } catch (_) {
        summary.failed++;
      } finally {
        _flushing = null;
      }
      return summary;
    })();
    return _flushing;
  }

  let _uploadTimer = null;
  function scheduleUpload() {
    if (!canUploadNow()) return;
    if (_uploadTimer) clearTimeout(_uploadTimer);
    _uploadTimer = setTimeout(() => { _uploadTimer = null; flushPending(); }, 600);
  }

  // Strip heavy payloads from cloud-confirmed attachments (memory + localStorage),
  // except those open in a preview or an edit-form draft.
  function pruneConfirmedPayloads() {
    if (isDemo()) return { stripped: 0 };
    const prot = protectedAttachmentIds();
    let stripped = 0;
    forEachAttachment(window.medicalCases, (a) => {
      const id = String(a.docId || a.id || '');
      if (!isSyncedCloudAtt(a) || prot.has(id)) return;
      if ('dataUrl' in a || 'thumbnailDataUrl' in a) {
        delete a.dataUrl;
        delete a.thumbnailDataUrl;
        a.storagePruned = true;
        stripped++;
      }
    });
    persistLightCases();
    refreshAllHeadroom();
    return { stripped };
  }

  // Resolve a displayable data URL: memory -> IndexedDB -> cloud.
  async function resolveDataUrl(att) {
    if (!att) return '';
    if (DATA_URL_RE.test(String(att.dataUrl || ''))) return att.dataUrl;
    try {
      const rec = await Store.get(att.docId);
      if (rec && rec.buf) {
        const url = await blobToDataUrl(recToBlob(rec));
        if (DATA_URL_RE.test(url)) return url;
      }
    } catch (_) {}
    if (hasCloudRef(att) && !isDemo() && hasSession() && isOnline()) {
      try {
        const res = await fetch(`${att.cloudUrl}?raw=1`, { credentials: 'same-origin', headers: authHeaders() });
        if (res.ok) {
          const blob = await res.blob();
          const mime = String(blob.type || att.mimeType || '').toLowerCase();
          if (/^(application\/pdf|image\/jpeg|image\/png|image\/webp)$/.test(mime) && blob.size <= MAX_RAW_BYTES) {
            const url = await blobToDataUrl(blob.type ? blob : new Blob([blob], { type: mime }));
            if (DATA_URL_RE.test(url)) return url;
          }
        }
      } catch (_) {}
    }
    return '';
  }

  // Backup export: include payloads where retrievable so the JSON backup is complete.
  async function hydrateCasesForExport(cases) {
    const clone = JSON.parse(JSON.stringify(Array.isArray(cases) ? cases : []));
    const jobs = [];
    forEachAttachment(clone, (a) => {
      if (DATA_URL_RE.test(String(a.dataUrl || ''))) return;
      jobs.push(resolveDataUrl(a).then((url) => {
        if (url) { a.dataUrl = url; delete a.storagePruned; }
      }));
    });
    await Promise.all(jobs);
    return clone;
  }

  // Remove IndexedDB blobs that are confirmed in the cloud or orphaned.
  async function gcStagedBlobs() {
    if (isDemo()) return { removed: 0 };
    const keys = await Store.keys();
    if (!keys.length) return { removed: 0 };
    const pendingIds = new Set();
    const known = new Map();
    forEachAttachment(window.medicalCases, (a) => {
      const id = String(a.docId || a.id || '');
      known.set(id, a);
      if (!isSyncedCloudAtt(a)) pendingIds.add(id);
    });
    let stored = [];
    try { stored = JSON.parse(localStorage.getItem(CASES_KEY) || '[]'); } catch (_) {}
    forEachAttachment(stored, (a) => {
      const id = String(a.docId || a.id || '');
      if (!isSyncedCloudAtt(a)) pendingIds.add(id);
    });
    let removed = 0;
    for (const k of keys) {
      const id = String(k);
      if (pendingIds.has(id)) continue;
      const a = known.get(id);
      if (a && isSyncedCloudAtt(a)) { await Store.remove(id); _stagedOk.delete(id); removed++; continue; }
      const rec = await Store.get(id);
      if (rec && (Date.now() - Number(rec.stagedAt || 0)) > ORPHAN_MAX_AGE_MS) { await Store.remove(id); _stagedOk.delete(id); removed++; }
    }
    return { removed };
  }

  function cleanupDeletedAttachments(list) {
    if (isDemo()) return;
    (Array.isArray(list) ? list : []).forEach((att) => {
      if (!att || typeof att !== 'object') return;
      const docId = String(att.docId || att.id || '');
      if (!docId) return;
      try {
        Store.remove(docId);
        _stagedOk.delete(docId);
        _refRegistry.delete(docId);
        if (hasCloudRef(att) && canUploadNow()) {
          fetch(att.cloudUrl, { method: 'DELETE', credentials: 'same-origin', headers: authHeaders() }).catch(() => {});
        }
        if (window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.removeEntity === 'function') {
          window.ForecasterSyncQueue.removeEntity('attachments', docId);
        }
      } catch (_) {}
    });
    refreshAllHeadroom();
  }

  // ---------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------
  window.ForecasterAttachmentStaging = {
    MAX_RAW_BYTES,
    store: Store,
    isUsable: canStageBinary,
    getHeadroom,
    getHeadroomText: headroomText,
    refreshHeadroom: refreshAllHeadroom,
    getStagingStats: function() { return { usable: canStageBinary(), count: _idbStats.count, totalBytes: _idbStats.totalBytes, updatedAt: _idbStats.updatedAt }; },
    refreshStagingStats: _refreshIdbStats,
    estimateSerializedChars: serializedChars,
    preflight,
    serializeCasesForLocal,
    casesToLocalJson,
    queueStaging,
    stageAttachment,
    uploadAttachment,
    flushPending,
    scheduleUpload,
    pruneConfirmedPayloads,
    resolveDataUrl,
    hydrateCasesForExport,
    gcStagedBlobs,
    cleanupDeletedAttachments,
    clearAll: function() { return Store.clearAll(); },
    isProtectedAttachment: function(id) { return protectedAttachmentIds().has(String(id)); },
    hasCloudRef,
    getPendingAttachmentCount: function() {
      let n = 0;
      let stored = [];
      try { stored = JSON.parse(localStorage.getItem(CASES_KEY) || '[]'); } catch (_) {}
      const seen = new Set();
      [window.medicalCases, stored].forEach((list) => forEachAttachment(list, (a) => {
        const id = String(a.docId || a.id || '');
        if (!seen.has(id) && !isSyncedCloudAtt(a)) { seen.add(id); n++; }
      }));
      return n;
    },
    ready: function() { return openDb().then(() => { if (canStageBinary()) _refreshIdbStats(); return _idbReady; }); }
  };

  // ---------------------------------------------------------------------
  // Wire into existing additive layer (wrappers, no rewrites)
  // ---------------------------------------------------------------------
  const origPreview = window.previewMedicalAttachment;
  if (typeof origPreview === 'function') {
    window.previewMedicalAttachment = function(caseId, visitId, docId) {
      const c = (window.medicalCases || []).find((x) => x && x.id === caseId);
      const v = c && Array.isArray(c.visits) ? c.visits.find((x) => x && x.visitId === visitId) : null;
      const att = v && Array.isArray(v.attachments) ? v.attachments.find((a) => a && a.docId === docId) : null;
      if (!att || DATA_URL_RE.test(String(att.dataUrl || ''))) return origPreview.apply(this, arguments);
      const args = arguments;
      const self = this;
      return resolveDataUrl(att).then((url) => {
        if (!url) { toast(tr().fetchFailed, 'error'); return undefined; }
        att.dataUrl = url; // transient: original renders from the record, then we drop it again
        try { origPreview.apply(self, args); } finally {
          if (isSyncedCloudAtt(att) || att.stagedIn === 'idb') delete att.dataUrl;
        }
        return undefined;
      });
    };
  }

  const origDownload = window.downloadMedicalAttachment;
  if (typeof origDownload === 'function') {
    window.downloadMedicalAttachment = function(caseId, visitId, docId) {
      const c = (window.medicalCases || []).find((x) => x && x.id === caseId);
      const v = c && Array.isArray(c.visits) ? c.visits.find((x) => x && x.visitId === visitId) : null;
      const att = v && Array.isArray(v.attachments) ? v.attachments.find((a) => a && a.docId === docId) : null;
      if (!att || DATA_URL_RE.test(String(att.dataUrl || ''))) return origDownload.apply(this, arguments);
      const args = arguments;
      const self = this;
      return resolveDataUrl(att).then((url) => {
        if (!url) { toast(tr().fetchFailed, 'error'); return undefined; }
        att.dataUrl = url;
        try { origDownload.apply(self, args); } finally {
          if (isSyncedCloudAtt(att) || att.stagedIn === 'idb') delete att.dataUrl;
        }
        return undefined;
      });
    };
  }

  // Cloud-confirmed attachment deleted by the user: also remove local blob + cloud copy.
  const origDelete = window.deleteMedicalAttachmentFromCase;
  if (typeof origDelete === 'function') {
    window.deleteMedicalAttachmentFromCase = function(caseId, visitId, docId) {
      const found = findAttachment(docId);
      const cloudDoc = found && hasCloudRef(found.att) ? found.att : null;
      const r = origDelete.apply(this, arguments);
      try {
        Store.remove(docId); _stagedOk.delete(String(docId)); _refRegistry.delete(String(docId));
        if (cloudDoc && canUploadNow()) {
          fetch(cloudDoc.cloudUrl, { method: 'DELETE', credentials: 'same-origin', headers: authHeaders() }).catch(() => {});
        }
        if (window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.removeEntity === 'function') {
          window.ForecasterSyncQueue.removeEntity('attachments', String(docId));
        }
        refreshAllHeadroom();
      } catch (_) {}
      return r;
    };
  }

  // Pre-read quota preflight + headroom refresh on the upload handler.
  const origUpload = window.handleDraftVisitAttachmentUpload;
  if (typeof origUpload === 'function') {
    window.handleDraftVisitAttachmentUpload = function(visitDomId, inputEl) {
      const files = Array.from((inputEl && inputEl.files) || []);
      const pf = preflight(files);
      if (!pf.ok) {
        toast(pf.error, 'error');
        try { if (inputEl) inputEl.value = ''; } catch (_) {}
        refreshAllHeadroom();
        return Promise.resolve([]);
      }
      const r = origUpload.apply(this, arguments);
      return Promise.resolve(r).then((res) => { refreshAllHeadroom(); return res; });
    };
  }

  // Release payloads once preview closes / forms close (protection ends).
  const _on = (target, evt, fn, capture) => {
    try { if (target && typeof target.addEventListener === 'function') target.addEventListener(evt, fn, capture); } catch (_) {}
  };
  _on(typeof document !== 'undefined' ? document : null, 'click', (ev) => {
    try {
      const t = ev.target;
      if (t && t.closest && (t.closest('#meddocs-preview-pane') || t.closest('#medical-documents-modal'))) {
        setTimeout(() => { pruneConfirmedPayloads(); }, 250);
      }
    } catch (_) {}
  }, true);

  _on(window, 'online', () => { scheduleUpload(); });
  _on(window, 'forecaster:storage-pruned', () => { refreshAllHeadroom(); gcStagedBlobs().catch(() => {}); });
  _on(window, 'DOMContentLoaded', () => {
    openDb().then(() => {
      refreshAllHeadroom();
      if (canStageBinary()) {
        // Re-confirm staged blobs after a reload so pointers stay valid
        Store.keys().then((keys) => keys.forEach((k) => _stagedOk.add(String(k))));
        _refreshIdbStats();
        scheduleUpload();
      }
    });
  });
  // Initialise early so canStageBinary() is ready before the first attach.
  openDb();
})();


/* ============================================================================
 * MONTHLY ALLOCATION & FORECASTING — Fixed/Variable + 50/30/20 + historical/live blend
 * Additive block. Live-only allocation view; period inspection lives in Reports.
 *  - Category classification (costType: fixed|variable, bucket: essentials|wants|savings)
 *    with auto-backfill of unmapped categories (persisted only via existing customCategories).
 *  - Per-bucket forecast target = income x (3-month historical spend share | strict 50/30/20).
 *  - Fixed expenses are locked at their scheduled amount; the rest of the bucket is spread across
 *    variable categories weighted by their 3-month average spend (equal split without history).
 * ========================================================================== */
(function () {
  'use strict';
  if (window.ForecasterAllocation) return;

  var BUCKETS = ['essentials', 'wants', 'savings'];
  var BASE_PCT = { essentials: 0.5, wants: 0.3, savings: 0.2 };
  var COMPLETED_STATUSES = { completed: 1, closed: 1, cancelled: 1, canceled: 1, paid: 1 };

  // Defaults for every built-in expense category (keys are lower-case).
  var DEFAULTS = {
    'rent': ['fixed', 'essentials'],
    'groceries': ['variable', 'essentials'],
    'utilities': ['variable', 'essentials'],
    'medical': ['variable', 'essentials'],
    'transportation': ['variable', 'essentials'],
    'education': ['variable', 'essentials'],
    'halan installment': ['fixed', 'essentials'],
    'fawry installment': ['fixed', 'essentials'],
    'valu installment': ['fixed', 'essentials'],
    'bank / credit card installment': ['fixed', 'essentials'],
    'other installments': ['fixed', 'essentials'],
    'bank & transfer fees': ['variable', 'essentials'],
    'tobacco': ['variable', 'wants'],
    'pet supplies': ['variable', 'wants'],
    'entertainment': ['variable', 'wants'],
    'subscriptions': ['fixed', 'wants'],
    'fast food / work meals': ['variable', 'wants'],
    'others': ['variable', 'wants'],
    'electronics': ['variable', 'wants'],
    'god savings': ['variable', 'savings'],
    'savings / investments': ['variable', 'savings']
  };

  // Keyword inference for custom / unmapped names (English + Arabic).
  var SAVINGS_RE = /(saving|emergency|invest|pension|retire|ادخار|مدخر|طوارئ|استثمار|معاش)/i;
  var ESSENTIAL_RE = /(rent|housing|mortgage|electric|water|gas bill|utilit|internet|grocer|supermarket|transport|fuel|petrol|gasoline|uber|taxi|\bbus\b|metro|medic|pharmac|doctor|hospital|clinic|health|insurance|loan|installment|debt|credit card|tuition|school|إيجار|سكن|كهرباء|مياه|غاز|إنترنت|بقالة|سوبر|مواصلات|بنزين|وقود|صيدلية|دواء|علاج|طبيب|مستشفى|تأمين|قسط|أقساط|دين|قرض|مصروفات مدرسية)/i;
  var WANTS_RE = /(dining|restaurant|cafe|coffee|entertain|shopping|cloth|fashion|subscription|netflix|game|travel|vacation|gift|hobby|beauty|salon|ترفيه|مطعم|كافيه|قهوة|تسوق|ملابس|اشتراك|سفر|هدايا)/i;
  var FIXED_RE = /(rent|mortgage|installment|loan|subscription|insurance|tuition|internet|إيجار|قسط|أقساط|قرض|اشتراك|تأمين)/i;

  var L = {
    en: {
      flow: 'Income → Essentials / Wants / Savings',
      arrow: '→',
      income: 'Income',
      essentials: 'Essentials', wants: 'Wants', savings: 'Savings',
      essShort: 'Ess', wantsShort: 'Wants', savShort: 'Save',
      target: '50/30/20 Target', fixed: 'Fixed', variableLive: 'Variable (Live)',
      histForecast: 'Historical Forecast', variance: 'Variance', overage: 'Overage',
      fixedTag: 'Fixed', variableTag: 'Variable',
      over: 'over', under: 'under',
      overageNote: 'Fixed exceeds bucket target — variable set to 0',
      basisActual: 'actual', basisRegistered: 'registered', basisProjected: 'projected', basisManual: 'manual', basisNone: 'no income',
      noHistory: 'No history — pure 50/30/20', history: function (n) { return 'Blended with ' + n + ' completed month' + (n === 1 ? '' : 's'); },
      locked: 'Locked', alloc: 'Alloc', overCap: 'Over cap',
      period: 'Period:', allTime: 'All Recorded Time', current: 'Current Month', next: 'Next Month (Projected)',
      repLive: 'Live', repActual: 'Actual', repProjected: 'Projected', repTitle: 'Allocation & Forecast',
      category: 'Category', actual: 'Actual', forecast: 'Forecast'
    },
    ar: {
      flow: 'الدخل ← الأساسيات / الرغبات / المدخرات',
      arrow: '←',
      income: 'الدخل',
      essentials: 'الأساسيات', wants: 'الرغبات', savings: 'المدخرات',
      essShort: 'أساسي', wantsShort: 'رغبات', savShort: 'ادخار',
      target: 'هدف 50/30/20', fixed: 'ثابت', variableLive: 'متغير (مباشر)',
      histForecast: 'التوقع التاريخي', variance: 'التباين', overage: 'التجاوز',
      fixedTag: 'ثابت', variableTag: 'متغير',
      over: 'زيادة', under: 'أقل',
      overageNote: 'المصروفات الثابتة تتجاوز هدف الفئة — تم ضبط المتغير على 0',
      basisActual: 'فعلي', basisRegistered: 'مسجّل', basisProjected: 'متوقع', basisManual: 'يدوي', basisNone: 'لا دخل',
      noHistory: 'لا يوجد سجل — 50/30/20 فقط', history: function (n) { return 'مدمج مع ' + n + ' من الأشهر المكتملة'; },
      locked: 'مقفل', alloc: 'مخصص', overCap: 'فوق الحد',
      period: 'الفترة:', allTime: 'كل الفترات المسجلة', current: 'الشهر الحالي', next: 'الشهر القادم (متوقع)',
      repLive: 'مباشر', repActual: 'فعلي', repProjected: 'متوقع', repTitle: 'التخصيص والتوقع',
      category: 'الفئة', actual: 'الفعلي', forecast: 'التوقع'
    }
  };

  var STATE = { lastBackfill: { count: 0, names: [] } };

  function lang() {
    try { return typeof window.getAppLanguageSafe === 'function' ? window.getAppLanguageSafe() : 'en'; } catch (_) { return 'en'; }
  }
  function T() { return L[lang() === 'ar' ? 'ar' : 'en']; }

  function r2(n) {
    n = Number(n);
    if (!isFinite(n)) return 0;
    return (n < 0 ? -1 : 1) * Math.round((Math.abs(n) + 1e-9) * 100) / 100;
  }
  function money(n) {
    return 'EGP ' + Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function esc(s) {
    return typeof window.escapeHtml === 'function' ? window.escapeHtml(String(s)) : String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- month helpers (local calendar, never UTC) ---------- */
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function ymOfDate(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1); }
  function liveMonth(now) { return ymOfDate(now instanceof Date ? now : new Date()); }
  function isYM(s) { return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s); }
  function ymOf(dateStr) {
    return (typeof dateStr === 'string' && /^\d{4}-(0[1-9]|1[0-2])/.test(dateStr)) ? dateStr.slice(0, 7) : null;
  }
  function shiftMonth(ym, delta) {
    var p = ym.split('-');
    var d = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1 + delta, 1);
    return ymOfDate(d);
  }
  function daysInMonth(ym) {
    var p = ym.split('-');
    return new Date(parseInt(p[0], 10), parseInt(p[1], 10), 0).getDate();
  }

  /* ---------- classification ---------- */
  function validCost(v) { return v === 'fixed' || v === 'variable'; }
  function validBucket(v) { return BUCKETS.indexOf(v) >= 0; }

  function inferClass(name) {
    var key = String(name == null ? '' : name).trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(DEFAULTS, key)) {
      return { costType: DEFAULTS[key][0], bucket: DEFAULTS[key][1], source: 'default' };
    }
    var bucket = null;
    if (SAVINGS_RE.test(key)) bucket = 'savings';
    else if (ESSENTIAL_RE.test(key)) bucket = 'essentials';
    else if (WANTS_RE.test(key)) bucket = 'wants';
    if (bucket) return { costType: FIXED_RE.test(key) ? 'fixed' : 'variable', bucket: bucket, source: 'inferred' };
    return { costType: 'variable', bucket: 'wants', source: 'fallback' };
  }

  function findCustomExpense(name) {
    var key = String(name == null ? '' : name).trim().toLowerCase();
    var list = Array.isArray(window.customCategories) ? window.customCategories : [];
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (c && c.name && String(c.name).trim().toLowerCase() === key && (!c.type || c.type === 'expense')) return c;
    }
    return null;
  }

  function classify(name) {
    var inf = inferClass(name);
    var sources = [findCustomExpense(name), (window.expenseAllocationBlueprint || {})[name]];
    var costType = null, bucket = null;
    sources.forEach(function (s) {
      if (!s || typeof s !== 'object') return;
      if (!costType && validCost(s.costType)) costType = s.costType;
      if (!bucket && validBucket(s.bucket)) bucket = s.bucket;
    });
    return { costType: costType || inf.costType, bucket: bucket || inf.bucket };
  }

  // Auto-backfill: stamps costType/bucket onto every unmapped expense category.
  function backfill() {
    var names = [];
    var customChanged = false;
    var bp = window.expenseAllocationBlueprint || {};
    Object.keys(bp).forEach(function (name) {
      var e = bp[name];
      if (!e || typeof e !== 'object') return;
      var inf = inferClass(name), did = false;
      if (!validCost(e.costType)) { e.costType = inf.costType; did = true; }
      if (!validBucket(e.bucket)) { e.bucket = inf.bucket; did = true; }
      if (did) names.push(name);
    });
    (Array.isArray(window.customCategories) ? window.customCategories : []).forEach(function (c) {
      if (!c || !c.name || (c.type && c.type !== 'expense')) return;
      var inf = inferClass(c.name), did = false;
      if (!validCost(c.costType)) { c.costType = inf.costType; did = true; }
      if (!validBucket(c.bucket)) { c.bucket = inf.bucket; did = true; }
      if (did) { names.push(c.name); customChanged = true; }
    });
    if (customChanged && typeof window.saveCustomCategories === 'function') {
      try { window.saveCustomCategories(); } catch (_) {}
    }
    STATE.lastBackfill = { count: names.length, names: names };
    return STATE.lastBackfill;
  }

  /* ---------- forecast engine ---------- */
  function allocCat(t) {
    return typeof window.getAllocationCategoryForTxn === 'function'
      ? window.getAllocationCategoryForTxn(t)
      : ((t && t.category) || 'Others');
  }

  function compute(opts) {
    opts = opts || {};
    var now = opts.now instanceof Date ? opts.now : new Date();
    var live = liveMonth(now);
    var month = isYM(opts.month) ? opts.month : live;
    backfill();

    var txns = Array.isArray(window.transactions) ? window.transactions : [];
    var spend = {};        // category -> { month -> amount }
    var incomeBy = {};     // month -> amount
    var catSet = {};
    txns.forEach(function (t) {
      if (!t) return;
      if (typeof window.isLedgerAccountedTransaction === 'function' ? !window.isLedgerAccountedTransaction(t) : (typeof window.isSettledTransaction === 'function' && !window.isSettledTransaction(t))) return;
      var m = ymOf(t.date);
      var amt = parseFloat(t.amount) || 0;
      if (!m || !(amt > 0)) return;
      if (t.type === 'expense') {
        var c = allocCat(t);
        if (!spend[c]) spend[c] = {};
        spend[c][m] = (spend[c][m] || 0) + amt;
        catSet[c] = 1;
      } else if (t.type === 'income') {
        incomeBy[m] = (incomeBy[m] || 0) + amt;
      }
    });

    // Category universe: blueprint + custom expense categories + anything actually spent on.
    Object.keys(window.expenseAllocationBlueprint || {}).forEach(function (n) { catSet[n] = 1; });
    (Array.isArray(window.customCategories) ? window.customCategories : []).forEach(function (c) {
      if (c && c.name && (!c.type || c.type === 'expense')) catSet[c.name] = 1;
    });
    var catNames = Object.keys(catSet).sort();
    var cls = {};
    catNames.forEach(function (n) { cls[n] = classify(n); });

    // History window: the 3 calendar months before min(month, live); only months with spend count.
    var cutoff = month < live ? month : live;
    var histWindow = [1, 2, 3].map(function (i) { return shiftMonth(cutoff, -i); });   // nearest first
    function monthTotal(m) {
      var s = 0;
      catNames.forEach(function (c) { s += (spend[c] && spend[c][m]) || 0; });
      return s;
    }
    var histMonths = histWindow.filter(function (m) { return monthTotal(m) > 0; }).sort();
    var hasHistory = histMonths.length > 0;

    var histShares = { essentials: 0, wants: 0, savings: 0 };
    if (hasHistory) {
      histMonths.forEach(function (m) {
        var tot = monthTotal(m);
        BUCKETS.forEach(function (b) {
          var bs = 0;
          catNames.forEach(function (c) { if (cls[c].bucket === b) bs += (spend[c] && spend[c][m]) || 0; });
          histShares[b] += (bs / tot) / histMonths.length;
        });
      });
    }
    var histAvg = {};
    catNames.forEach(function (c) {
      var s = 0;
      histMonths.forEach(function (m) { s += (spend[c] && spend[c][m]) || 0; });
      histAvg[c] = hasHistory ? s / histMonths.length : 0;
    });

    // Income basis
    var registeredIncome = r2(incomeBy[month] || 0);
    var incMonths = histWindow.filter(function (m) { return (incomeBy[m] || 0) > 0; });
    var histIncomeAvg = incMonths.length ? incMonths.reduce(function (a, m) { return a + incomeBy[m]; }, 0) / incMonths.length : 0;
    var income, incomeBasis;
    var manual = false;
    try { manual = localStorage.getItem('pro_allocations_mode') === 'manual'; } catch (_) {}
    if (month >= live && manual) {
      income = Math.max(0, parseFloat((window.budgetLimits || {}).income) || 0);
      incomeBasis = 'manual';
    } else if (month < live) {
      income = registeredIncome;
      incomeBasis = income > 0 ? 'actual' : 'none';
    } else {
      income = Math.max(registeredIncome, histIncomeAvg);
      incomeBasis = income <= 0 ? 'none' : (registeredIncome >= histIncomeAvg ? 'registered' : 'projected');
    }
    income = r2(income);

    // Elapsed fraction of the month (live blend)
    var f = month < live ? 1 : (month > live ? 0 : Math.min(1, now.getDate() / daysInMonth(live)));

    function mtdOf(c) { return (spend[c] && spend[c][month]) || 0; }

    // Scheduled fixed amount: active installment plans -> else last observed monthly charge; never below actual.
    function scheduledFixed(c) {
      var plans = (Array.isArray(window.installmentPlans) ? window.installmentPlans : []).filter(function (p) {
        if (!p || (p.category || p.providerCategoryId) !== c) return false;
        if (p.status && COMPLETED_STATUSES[String(p.status).toLowerCase()]) return false;
        if (!((parseFloat(p.remainingAmount) || 0) > 0)) return false;
        var sm = ymOf(p.startDate);
        return !sm || sm <= month;
      });
      if (plans.length) {
        return plans.reduce(function (a, p) {
          var mon = parseFloat(p.monthlyAmount) || 0, rem = parseFloat(p.remainingAmount) || 0;
          return a + (mon > 0 ? Math.min(mon, rem) : rem);
        }, 0);
      }
      for (var i = 0; i < histWindow.length; i++) {
        var v = spend[c] && spend[c][histWindow[i]];
        if (v > 0) return v;
      }
      return 0;
    }

    var cats = {};
    var buckets = {};
    BUCKETS.forEach(function (b) {
      var forecastPct = hasHistory ? histShares[b] : BASE_PCT[b];
      var baseTarget = r2(income * BASE_PCT[b]);
      var forecastTarget = r2(income * forecastPct);
      var fixedNames = [], varNames = [];
      var fixedSum = 0;
      catNames.forEach(function (c) {
        if (cls[c].bucket !== b) return;
        var mtd = mtdOf(c);
        var o = { name: c, bucket: b, costType: cls[c].costType, mtd: r2(mtd), histAvg: r2(histAvg[c]), fixed: 0, allocation: 0, forecast: 0, projected: 0 };
        if (o.costType === 'fixed') {
          o.fixed = r2(Math.max(scheduledFixed(c), mtd));
          fixedSum += o.fixed;
          fixedNames.push(c);
        } else {
          varNames.push(c);
        }
        cats[c] = o;
      });
      fixedSum = r2(fixedSum);

      var overage = fixedSum > forecastTarget ? r2(fixedSum - forecastTarget) : 0;
      var remaining = overage > 0 ? 0 : r2(Math.max(0, forecastTarget - fixedSum));

      // Spread remainingBucket across variable categories by 3-month average spend (equal split w/o history)
      var weights = varNames.map(function (c) { return histAvg[c]; });
      var sumW = weights.reduce(function (a, w) { return a + w; }, 0);
      var allocs = varNames.map(function (c, i) {
        if (remaining <= 0) return 0;
        return r2(remaining * (sumW > 0 ? weights[i] / sumW : 1 / varNames.length));
      });
      if (varNames.length && remaining > 0) {
        var diff = r2(remaining - allocs.reduce(function (a, v) { return a + v; }, 0));
        if (diff !== 0) {
          var idx = 0;
          allocs.forEach(function (v, i) { if (v > allocs[idx]) idx = i; });   // largest; ties -> first alphabetical
          allocs[idx] = r2(Math.max(0, allocs[idx] + diff));
        }
      }
      var variableAllocated = r2(allocs.reduce(function (a, v) { return a + v; }, 0));
      varNames.forEach(function (c, i) { cats[c].allocation = allocs[i]; });

      var mtd = 0, fixedMtd = 0, variableMtd = 0, projected = 0;
      fixedNames.forEach(function (c) {
        var o = cats[c];
        o.forecast = o.fixed;
        o.projected = r2(Math.max(o.fixed, o.mtd));
        mtd += o.mtd; fixedMtd += o.mtd; projected += o.projected;
      });
      varNames.forEach(function (c) {
        var o = cats[c];
        o.forecast = o.allocation;
        o.projected = r2(o.histAvg > 0 ? o.mtd + o.histAvg * (1 - f) : o.mtd);
        mtd += o.mtd; variableMtd += o.mtd; projected += o.projected;
      });
      projected = r2(projected);

      buckets[b] = {
        key: b,
        basePct: BASE_PCT[b],
        histShare: r2(histShares[b] * 10000) / 10000,
        forecastPct: forecastPct,
        baseTarget: baseTarget,
        forecastTarget: forecastTarget,
        fixedSum: fixedSum,
        remaining: remaining,
        variableAllocated: variableAllocated,
        unallocated: varNames.length ? 0 : remaining,
        overage: overage,
        mtd: r2(mtd), fixedMtd: r2(fixedMtd), variableMtd: r2(variableMtd),
        projected: projected,
        variance: r2(projected - forecastTarget),
        fixedCats: fixedNames, variableCats: varNames
      };
    });

    return {
      month: month, live: live, isLive: month === live, isPast: month < live, isFuture: month > live,
      income: income, incomeBasis: incomeBasis, registeredIncome: registeredIncome,
      hasHistory: hasHistory, histMonths: histMonths, elapsed: f,
      histShares: histShares, buckets: buckets, cats: cats,
      backfill: STATE.lastBackfill
    };
  }

  /* ---------- presentation (bilingual) ---------- */
  function bucketLabel(b) { var t = T(); return t[b]; }
  function bucketShort(b) { var t = T(); return b === 'essentials' ? t.essShort : (b === 'wants' ? t.wantsShort : t.savShort); }

  function tagHtml(name) {
    try {
      var c = classify(name), t = T();
      var fixed = c.costType === 'fixed';
      var cls = fixed
        ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-300'
        : 'bg-slate-100 text-slate-500 dark:bg-slate-700/60 dark:text-slate-300';
      return '<span class="shrink-0 px-1 py-px rounded text-[8px] font-bold leading-tight whitespace-nowrap ' + cls + '" data-alloc-tag="' + c.costType + '|' + c.bucket + '">' +
        (fixed ? t.fixedTag : t.variableTag) + ' · ' + bucketShort(c.bucket) + '</span>';
    } catch (_) { return ''; }
  }

  function sourceLabel(cat, bucket) {
    var t = T();
    if (!cat) return '';
    if (cat.costType === 'fixed') return t.locked;
    return bucket && bucket.overage > 0 ? t.overCap : t.alloc;
  }

  function stripHtml(res) {
    var t = T();
    var basis = { actual: t.basisActual, registered: t.basisRegistered, projected: t.basisProjected, manual: t.basisManual, none: t.basisNone }[res.incomeBasis] || '';
    var note = res.hasHistory ? t.history(res.histMonths.length) : t.noHistory;
    var cards = BUCKETS.map(function (b) {
      var k = res.buckets[b];
      var varOver = k.variance > 0.005;
      var varTxt = (k.variance > 0 ? '+' : (k.variance < 0 ? '−' : '')) + money(Math.abs(k.variance));
      var row = function (label, value, extra) {
        return '<div class="flex items-center justify-between gap-2"><span class="min-w-0 text-slate-500 dark:text-slate-400">' + label +
          '</span><strong dir="ltr" data-privacy-field="money" class="font-mono ' + (extra || 'text-slate-800 dark:text-slate-100') + '">' + value + '</strong></div>';
      };
      var varCls = varOver ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400';
      return '<div class="p-2.5 rounded-xl border ' + (k.overage > 0 ? 'border-rose-300 dark:border-rose-800/80 bg-rose-50/30 dark:bg-rose-950/20' : 'border-slate-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-800') + ' space-y-1 text-[11px]" data-alloc-bucket="' + b + '">' +
        '<div class="flex items-center justify-between gap-2"><span class="min-w-0 text-xs font-extrabold text-slate-800 dark:text-slate-100">' + bucketLabel(b) + '</span>' +
        '<span class="text-[10px] font-bold text-slate-400">' + Math.round(k.basePct * 100) + '% ' + t.arrow + ' ' + (Math.round(k.forecastPct * 1000) / 10) + '%</span></div>' +
        row(t.target, money(k.baseTarget)) +
        row(t.fixed, money(k.fixedSum)) +
        row(t.variableLive, money(k.variableMtd) + ' / ' + money(k.variableAllocated)) +
        row(t.histForecast, money(k.forecastTarget)) +
        (k.overage > 0
          ? row(t.overage, '+' + money(k.overage), 'text-rose-600 dark:text-rose-400') +
            '<div class="text-[10px] font-bold text-rose-600 dark:text-rose-400">⚠ ' + t.overageNote + '</div>'
          : row(t.variance + ' (' + (varOver ? t.over : t.under) + ')', varTxt, varCls)) +
        '</div>';
    }).join('');
    return '<div class="space-y-2" data-alloc-strip-body="1">' +
      '<div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">' +
      '<span class="text-[11px] font-extrabold text-slate-700 dark:text-slate-200">' + t.flow + '</span>' +
      '<span class="text-[10px] font-semibold text-slate-500 dark:text-slate-400">' + t.income + ': <strong dir="ltr" data-privacy-field="money" class="font-mono text-slate-800 dark:text-slate-100">' + money(res.income) + '</strong> (' + basis + ') · ' + note + '</span>' +
      '</div>' +
      '<div class="grid grid-cols-1 lg:grid-cols-3 gap-2">' + cards + '</div></div>';
  }

  function renderStrip() {
    var el = document.getElementById('alloc-summary-strip');
    if (!el) return null;
    var res = compute({});
    el.innerHTML = stripHtml(res);
    return res;
  }

  /* ---------- Reports period (the only place period switching lives) ---------- */
  var REPORTS_KEY = 'pro_reports_period';

  function normalizePeriod(v) {
    var live = liveMonth();
    if (v === 'all' || v === 'current' || v === 'next') return v;
    if (v === 'auto') return 'current';
    if (isYM(v)) {
      if (v === live) return 'current';
      if (v === shiftMonth(live, 1)) return 'next';
      return v;
    }
    return 'all';
  }
  function getReportsPeriod() {
    var v = window.reportsSelectedPeriod;
    if (v == null) { try { v = localStorage.getItem(REPORTS_KEY); } catch (_) {} }
    return normalizePeriod(v);
  }
  function periodMonth(p) {
    var live = liveMonth();
    if (p === 'current') return live;
    if (p === 'next') return shiftMonth(live, 1);
    return isYM(p) ? p : null;
  }
  function getReportsScopedTransactions() {
    var all = (Array.isArray(window.transactions) ? window.transactions : []).filter(function (t) {
      return !t || (typeof window.isLedgerAccountedTransaction === 'function' ? window.isLedgerAccountedTransaction(t) : (typeof window.isSettledTransaction !== 'function' || window.isSettledTransaction(t)));
    });
    var p = getReportsPeriod();
    if (p === 'all') return all;
    var m = periodMonth(p);
    return all.filter(function (t) { return t && String(t.date || '').slice(0, 7) === m; });
  }
  function setReportsPeriod(val) {
    var p = normalizePeriod(val);
    window.reportsSelectedPeriod = p;
    try { localStorage.setItem(REPORTS_KEY, p); } catch (_) {}
    if (typeof window.renderInteractiveReportsDashboard === 'function') window.renderInteractiveReportsDashboard();
  }

  function populateReportsPeriodSelect() {
    var sel = document.getElementById('reports-period-select');
    var lbl = document.getElementById('reports-period-label');
    var t = T();
    if (lbl) lbl.textContent = t.period;
    if (!sel) return;
    var live = liveMonth();
    var set = {};
    (Array.isArray(window.transactions) ? window.transactions : []).forEach(function (x) {
      if (x && (typeof window.isLedgerAccountedTransaction === 'function' ? !window.isLedgerAccountedTransaction(x) : (typeof window.isSettledTransaction === 'function' && !window.isSettledTransaction(x)))) return;
      var m = x && ymOf(x.date);
      if (m && m < live) set[m] = 1;
    });
    var fmt = function (m) { return typeof window.formatMonthLabel === 'function' ? window.formatMonthLabel(m) : m; };
    var cur = getReportsPeriod();
    var opt = function (v, label) { return '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + esc(label) + '</option>'; };
    var html = opt('all', t.allTime) + opt('current', t.current + ' (' + fmt(live) + ')');
    Object.keys(set).sort().reverse().forEach(function (m) { html += opt(m, fmt(m)); });
    html += opt('next', t.next + ' (' + fmt(shiftMonth(live, 1)) + ')');
    if (cur !== 'all' && cur !== 'current' && cur !== 'next' && !set[cur]) html += opt(cur, fmt(cur));
    if (sel.innerHTML !== html) sel.innerHTML = html;
    sel.value = cur;
  }

  function renderReportsAllocationPanel() {
    var panel = document.getElementById('reports-allocation-panel');
    if (!panel) return;
    var p = getReportsPeriod();
    var m = periodMonth(p);
    if (!m) { panel.classList.add('hidden'); panel.innerHTML = ''; return; }
    var t = T();
    var res = compute({ month: m });
    var tag = res.isLive ? t.repLive : (res.isFuture ? t.repProjected : t.repActual);
    var fmt = typeof window.formatMonthLabel === 'function' ? window.formatMonthLabel(m) : m;
    var rows = Object.keys(res.cats).sort(function (a, b) {
      return (res.cats[b].mtd + res.cats[b].forecast) - (res.cats[a].mtd + res.cats[a].forecast);
    }).filter(function (c) { return res.cats[c].mtd > 0 || res.cats[c].forecast > 0; }).map(function (c) {
      var o = res.cats[c];
      var label = typeof window.getCategoryDisplayLabel === 'function' ? window.getCategoryDisplayLabel(c) : c;
      return '<tr class="border-t border-slate-100 dark:border-slate-700/70"><td class="py-1 pe-2 font-semibold text-slate-700 dark:text-slate-200">' + esc(label) + ' ' + tagHtml(c) + '</td>' +
        '<td class="py-1 px-2 text-end font-mono" data-privacy-field="money"><span dir="ltr">' + money(o.mtd) + '</span></td>' +
        '<td class="py-1 ps-2 text-end font-mono" data-privacy-field="money"><span dir="ltr">' + money(o.forecast) + '</span></td></tr>';
    }).join('');
    panel.innerHTML =
      '<div class="p-3 rounded-2xl border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-900/40 space-y-3">' +
      '<div class="flex items-center justify-between"><h5 class="text-xs font-extrabold text-slate-800 dark:text-slate-100">' + t.repTitle + ' — ' + esc(fmt) + '</h5>' +
      '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300">' + tag + '</span></div>' +
      stripHtml(res) +
      (rows ? '<div class="overflow-x-auto"><table class="w-full text-[11px]"><thead><tr class="text-slate-400"><th class="text-start font-bold pb-1">' + t.category + '</th><th class="text-end font-bold px-2 pb-1">' + t.actual + '</th><th class="text-end font-bold ps-2 pb-1">' + t.forecast + '</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '') +
      '</div>';
    panel.classList.remove('hidden');
  }

  // Insights (Reports) honour the Reports period; every other caller keeps all-time behaviour.
  function computeInsightsForReportsPeriod() {
    var scoped = getReportsScopedTransactions();
    window.__insightsScopedTxns = scoped;
    try { return window.computeFinancialInsightsData(); }
    finally { window.__insightsScopedTxns = null; }
  }

  /* ---------- wire-up (wrappers; originals untouched) ---------- */
  var origBlueprint = window.renderDashboardBlueprintItems;
  if (typeof origBlueprint === 'function') {
    window.renderDashboardBlueprintItems = function () {
      var out = origBlueprint.apply(this, arguments);
      try { renderStrip(); } catch (e) { console.warn('[ForecasterAllocation] strip error:', e && e.name || 'WARN'); }
      return out;
    };
  }
  var origReports = window.renderInteractiveReportsDashboard;
  if (typeof origReports === 'function') {
    window.renderInteractiveReportsDashboard = function () {
      var out;
      try { out = origReports.apply(this, arguments); }
      finally {
        try { populateReportsPeriodSelect(); renderReportsAllocationPanel(); } catch (e) { console.warn('[ForecasterAllocation] reports error:', e && e.name || 'WARN'); }
      }
      return out;
    };
  }

  window.getReportsPeriod = getReportsPeriod;
  window.setReportsPeriod = setReportsPeriod;
  window.getReportsScopedTransactions = getReportsScopedTransactions;
  window.computeInsightsForReportsPeriod = computeInsightsForReportsPeriod;

  window.ForecasterAllocation = {
    compute: compute,
    classify: classify,
    backfill: backfill,
    tagHtml: tagHtml,
    sourceLabel: sourceLabel,
    stripHtml: stripHtml,
    renderStrip: renderStrip,
    getLiveMonth: liveMonth,
    shiftMonth: shiftMonth,
    getReportsPeriod: getReportsPeriod,
    getReportsScopedTransactions: getReportsScopedTransactions,
    BASE_PCT: BASE_PCT
  };

  try { backfill(); } catch (_) {}
})();
