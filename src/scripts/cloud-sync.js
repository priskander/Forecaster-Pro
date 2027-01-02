/**
 * ============================================================================
 * FORECASTER PRO - LIGHTWEIGHT CROSS-DEVICE CLOUD DATABASE & SYNC ENGINE
 * Provides automatic, seamless cross-device synchronization for transactions,
 * payment accounts, and ledger data via the persistent backend Cloud Sync API.
 * ============================================================================
 */
(function() {
  'use strict';

  const VAULT_STORAGE_KEY = 'forecaster_cloud_vault_id';
  const AUTOSYNC_STORAGE_KEY = 'forecaster_cloud_autosync_enabled';
  const LAST_SYNC_KEY = 'forecaster_cloud_last_sync_time';
  const DIRTY_KEY = 'forecaster_cloud_pending_changes';
  const SYNC_QUEUE_KEY = 'forecaster_sync_queue_v1';
  const LOCAL_SAFETY_SNAPSHOT_KEY = 'forecaster_pre_pull_local_snapshot_v1';
  const LOCAL_SAFETY_SNAPSHOT_STAGING_KEY = 'forecaster_pre_pull_local_snapshot_staging_v1';
  const LOCAL_SAFETY_SNAPSHOT_PREV_KEY = 'forecaster_pre_pull_local_snapshot_prev_v1';
  const DELETED_TOMBSTONES_KEY = 'forecaster_deleted_tombstones_v1';
  const MAX_DELETED_TOMBSTONES = 250;
  const DEFAULT_VAULT_ID = 'shared-main-vault';
  const _demoDeletedTombstones = { txn: new Set(), transfer: new Set() };

  function isCloudSyncDemoMode() {
    if (typeof window !== 'undefined') {
      if (window.__forecasterClientDemoMode === true) return true;
      if (window.ForecasterStorageSecurity && typeof window.ForecasterStorageSecurity.isDemoMode === 'function' && window.ForecasterStorageSecurity.isDemoMode()) return true;
      if (typeof window.isDemoUser === 'function' && window.isDemoUser()) return true;
    }
    return false;
  }

  function scrubCloudStorageValue(val) {
    if (typeof window !== 'undefined' && window.ForecasterStorageSecurity && typeof window.ForecasterStorageSecurity.scrubSensitiveForStorage === 'function') {
      return window.ForecasterStorageSecurity.scrubSensitiveForStorage(val);
    }
    if (Array.isArray(val)) return val.map(scrubCloudStorageValue);
    if (!val || typeof val !== 'object') return val;
    const blocked = new Set(['nationalid', 'tenantnationalid', 'deednumber', 'contractreference', 'chassisnumber', 'enginenumber', 'compulsoryinsurancenumber', 'vin']);
    const out = {};
    Object.keys(val).forEach((k) => {
      if (!blocked.has(String(k).toLowerCase().replace(/[^a-z0-9]/g, '')) && val[k] !== undefined) {
        out[k] = scrubCloudStorageValue(val[k]);
      }
    });
    return out;
  }

  const REGISTERED_TENANTS_STORAGE_KEY = 'pro_registered_tenants_v1';

  function getRegisteredTenantsUserScope() {
    if (isCloudSyncDemoMode()) {
      return { isDemo: true, scopeKey: 'demo', userId: '', email: '' };
    }
    try {
      const rawUser = typeof localStorage !== 'undefined' ? localStorage.getItem('forecaster_auth_user') : null;
      const u = rawUser ? JSON.parse(rawUser) : null;
      if (u && typeof u === 'object') {
        if (u.isDemo) return { isDemo: true, scopeKey: 'demo', userId: String(u.id || ''), email: String(u.email || '') };
        const scopeKey = String(u.id || (u.email ? String(u.email).toLowerCase() : '') || 'default').trim() || 'default';
        return { isDemo: false, scopeKey, userId: u.id ? String(u.id) : undefined, email: u.email ? String(u.email) : undefined };
      }
    } catch (_) {}
    return { isDemo: false, scopeKey: 'default', userId: undefined, email: undefined };
  }

  function collectRegisteredTenantsForBackup() {
    if (isCloudSyncDemoMode()) return [];
    const scope = getRegisteredTenantsUserScope();
    if (scope.isDemo || scope.scopeKey === 'demo') return [];
    try {
      const rawMap = typeof localStorage !== 'undefined' ? localStorage.getItem(REGISTERED_TENANTS_STORAGE_KEY) : null;
      if (!rawMap) return [];
      const parsedMap = JSON.parse(rawMap);
      if (!parsedMap || typeof parsedMap !== 'object' || Array.isArray(parsedMap)) return [];
      const keysToRead = scope.scopeKey === 'default' ? ['default'] : [scope.scopeKey, 'default'];
      const out = [];
      const seenIds = new Set();
      keysToRead.forEach((k) => {
        if (!k || k === 'demo') return;
        const bucket = parsedMap[k];
        if (!bucket || typeof bucket !== 'object' || !Array.isArray(bucket.items)) return;
        const deletedSet = new Set(Array.isArray(bucket.deletedIds) ? bucket.deletedIds.map((d) => String(d || '').trim()).filter(Boolean) : []);
        bucket.items.forEach((t) => {
          if (!t || typeof t !== 'object') return;
          const id = String(t.id || '').trim();
          const name = String(t.fullName || t.name || '').trim();
          if (!id || !name || deletedSet.has(id) || seenIds.has(id)) return;
          seenIds.add(id);
          out.push({ ...t, id, fullName: String(t.fullName || name), name: String(t.name || name) });
        });
      });
      return out;
    } catch (_) {
      return [];
    }
  }

  function mergeTenantsForBackup(baseTenants, regTenants) {
    const map = new Map();
    const put = (item, isRegisteredSource) => {
      if (!item || typeof item !== 'object') return;
      const rawId = item.id ? String(item.id).trim() : '';
      const rawName = String(item.fullName || item.name || '').trim();
      const key = rawId || (rawName ? `name:${rawName.toLowerCase()}` : '');
      if (!key) return;
      const prev = map.get(key) || {};
      const next = { ...prev, ...item };
      if (isRegisteredSource) {
        if (!prev.name && (item.fullName || item.name)) next.name = String(item.fullName || item.name);
        if (!next.fullName && (prev.name || item.name)) next.fullName = String(prev.name || item.name);
      }
      map.set(key, next);
    };
    (Array.isArray(baseTenants) ? baseTenants : []).forEach((t) => put(t, false));
    (Array.isArray(regTenants) ? regTenants : []).forEach((t) => put(t, true));
    return Array.from(map.values());
  }

  function normalizeTenantForRegisteredStore(raw, idx) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const id = String(src.id || '').trim() || `ten_local_${Date.now()}_${idx || 0}`;
    const fullName = String(src.fullName || src.name || '').trim();
    const nationalId = String(src.nationalId || src.tenantNationalId || '').trim();
    const rawStatus = String(src.status || '').trim().toLowerCase();
    const hasReq = Boolean(id && fullName && nationalId);
    const status = (!hasReq || rawStatus === 'pending' || rawStatus === 'draft' || rawStatus === 'incomplete') ? 'pending' : 'active';
    return {
      id,
      fullName,
      nationalId,
      idIssuePlace: String(src.idIssuePlace || '').trim(),
      nationalityAR: String(src.nationalityAR || 'مصري الجنسية').trim() || 'مصري الجنسية',
      religionAR: String(src.religionAR || '').trim(),
      addressAR: String(src.addressAR || '').trim(),
      phone: String(src.phone || src.mobile || '').trim(),
      email: String(src.email || '').trim(),
      status,
      syncPending: false,
      updatedAt: String(src.updatedAt || '').trim() || new Date().toISOString()
    };
  }

  function hydrateRegisteredTenantsAfterRestore(tenantsList, mode) {
    if (isCloudSyncDemoMode() || typeof localStorage === 'undefined') return;
    const scope = getRegisteredTenantsUserScope();
    if (scope.isDemo || scope.scopeKey === 'demo') return;

    if (typeof window !== 'undefined' && window.ForecasterPersonalIdStore && typeof window.ForecasterPersonalIdStore.hydrateRegisteredTenantsFromBackup === 'function') {
      try {
        window.ForecasterPersonalIdStore.hydrateRegisteredTenantsFromBackup(
          tenantsList,
          mode === 'replace' ? 'replace' : 'merge',
          scope.userId,
          scope.email,
          false
        );
        return;
      } catch (_) {}
    }

    try {
      const incomingRaw = Array.isArray(tenantsList) ? tenantsList : [];
      const normalizedIncoming = [];
      for (let i = 0; i < incomingRaw.length; i++) {
        const raw = incomingRaw[i];
        if (!raw || typeof raw !== 'object') continue;
        const id = String(raw.id || '').trim();
        const name = String(raw.fullName || raw.name || '').trim();
        if (!id || !name) continue;
        normalizedIncoming.push(normalizeTenantForRegisteredStore(raw, i));
      }

      let map = {};
      try {
        const existingRaw = localStorage.getItem(REGISTERED_TENANTS_STORAGE_KEY);
        const parsed = existingRaw ? JSON.parse(existingRaw) : {};
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) map = parsed;
      } catch (_) {
        map = {};
      }

      if (mode === 'replace') {
        map[scope.scopeKey] = {
          items: normalizedIncoming,
          deletedIds: [],
          updatedAt: new Date().toISOString()
        };
        localStorage.setItem(REGISTERED_TENANTS_STORAGE_KEY, JSON.stringify(map));
        return;
      }

      const curBucket = (map[scope.scopeKey] && typeof map[scope.scopeKey] === 'object') ? map[scope.scopeKey] : { items: [], deletedIds: [] };
      const restoredIdSet = new Set(normalizedIncoming.map((t) => t.id));
      const nextDeletedIds = (Array.isArray(curBucket.deletedIds) ? curBucket.deletedIds : [])
        .map((d) => String(d || '').trim())
        .filter((d) => d && !restoredIdSet.has(d));
      const deletedSet = new Set(nextDeletedIds);
      const byId = new Map();

      normalizedIncoming.forEach((t) => {
        if (!deletedSet.has(t.id)) byId.set(t.id, t);
      });

      const localItems = Array.isArray(curBucket.items) ? curBucket.items : [];
      localItems.forEach((rawLocal, idx) => {
        const localItem = normalizeTenantForRegisteredStore(rawLocal, idx);
        const existing = byId.get(localItem.id);
        if (!existing) {
          byId.set(localItem.id, localItem);
          return;
        }
        const localTime = Date.parse(localItem.updatedAt || '') || 0;
        const remoteTime = Date.parse(existing.updatedAt || '') || 0;
        const preferLocal = Boolean(rawLocal?.syncPending) || localTime >= remoteTime;
        const base = preferLocal ? { ...existing, ...localItem } : { ...localItem, ...existing };
        const mergedNationalId = preferLocal
          ? (localItem.nationalId || existing.nationalId)
          : (existing.nationalId || localItem.nationalId);
        const eitherActive = localItem.status === 'active' || existing.status === 'active';
        const resolvedStatus = (base.fullName && mergedNationalId && (eitherActive || base.status !== 'pending')) ? 'active' : 'pending';
        byId.set(localItem.id, {
          ...base,
          fullName: base.fullName || localItem.fullName || existing.fullName,
          nationalId: mergedNationalId,
          status: resolvedStatus
        });
      });

      const mergedList = Array.from(byId.values()).sort((a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0));
      map[scope.scopeKey] = {
        items: mergedList,
        deletedIds: nextDeletedIds,
        updatedAt: new Date().toISOString()
      };
      localStorage.setItem(REGISTERED_TENANTS_STORAGE_KEY, JSON.stringify(map));
    } catch (_) {}
  }

  const REGISTERED_PROPERTIES_STORAGE_KEY = 'pro_registered_properties_v1';
  const REGISTERED_CONTRACTS_STORAGE_KEY = 'pro_registered_contracts_v1';
  const REGISTERED_RECEIPTS_STORAGE_KEY = 'pro_registered_receipts_v1';

  function scrubPersonalRentalIdOnly(val) {
    if (Array.isArray(val)) return val.map(scrubPersonalRentalIdOnly);
    if (!val || typeof val !== 'object') return val;
    const out = {};
    Object.keys(val).forEach((k) => {
      if (String(k).toLowerCase().replace(/[^a-z0-9]/g, '') === 'personalrentalid') return;
      if (val[k] !== undefined) out[k] = scrubPersonalRentalIdOnly(val[k]);
    });
    return out;
  }

  function collectRegisteredBucketForBackup(storageKey) {
    if (isCloudSyncDemoMode()) return { items: [], deletedSet: new Set() };
    const scope = getRegisteredTenantsUserScope();
    if (scope.isDemo || scope.scopeKey === 'demo') return { items: [], deletedSet: new Set() };
    try {
      const rawMap = typeof localStorage !== 'undefined' ? localStorage.getItem(storageKey) : null;
      if (!rawMap) return { items: [], deletedSet: new Set() };
      const parsedMap = JSON.parse(rawMap);
      if (!parsedMap || typeof parsedMap !== 'object' || Array.isArray(parsedMap)) return { items: [], deletedSet: new Set() };
      const keysToRead = scope.scopeKey === 'default' ? ['default'] : [scope.scopeKey, 'default'];
      const items = [];
      const seenIds = new Set();
      const deletedSet = new Set();
      keysToRead.forEach((k) => {
        if (!k || k === 'demo') return;
        const bucket = parsedMap[k];
        if (!bucket || typeof bucket !== 'object') return;
        if (Array.isArray(bucket.deletedIds)) {
          bucket.deletedIds.forEach((d) => {
            const clean = String(d || '').trim();
            if (clean) deletedSet.add(clean);
          });
        }
        if (Array.isArray(bucket.items)) {
          bucket.items.forEach((item) => {
            if (!item || typeof item !== 'object') return;
            const id = String(item.id || '').trim();
            if (!id || deletedSet.has(id) || seenIds.has(id)) return;
            seenIds.add(id);
            items.push(scrubPersonalRentalIdOnly({ ...item, id }));
          });
        }
      });
      return { items, deletedSet };
    } catch (_) {
      return { items: [], deletedSet: new Set() };
    }
  }

  function mergeRegisteredListForBackup(baseList, regBucket) {
    const map = new Map();
    const deletedSet = (regBucket && regBucket.deletedSet) ? regBucket.deletedSet : new Set();
    (Array.isArray(baseList) ? baseList : []).forEach((item) => {
      if (!item || typeof item !== 'object') return;
      const rawId = item.id ? String(item.id).trim() : '';
      if (rawId && deletedSet.has(rawId)) return;
      const rawName = String(item.nameEN || item.name || '').trim();
      const key = rawId || (rawName ? `name:${rawName.toLowerCase()}` : '');
      if (!key) return;
      map.set(key, scrubPersonalRentalIdOnly({ ...item }));
    });
    const regItems = (regBucket && Array.isArray(regBucket.items)) ? regBucket.items : [];
    regItems.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      const id = String(item.id || '').trim();
      if (!id || deletedSet.has(id)) return;
      const prev = map.get(id) || {};
      map.set(id, scrubPersonalRentalIdOnly({ ...prev, ...item, id }));
    });
    return Array.from(map.values());
  }

  function hydrateRegisteredBucketFallback(storageKey, incomingList, mode) {
    if (isCloudSyncDemoMode() || typeof localStorage === 'undefined') return;
    const scope = getRegisteredTenantsUserScope();
    if (scope.isDemo || scope.scopeKey === 'demo') return;
    try {
      const normalizedIncoming = (Array.isArray(incomingList) ? incomingList : [])
        .filter((it) => it && typeof it === 'object' && String(it.id || '').trim())
        .map((it) => ({
          ...scrubPersonalRentalIdOnly(it),
          id: String(it.id).trim(),
          syncPending: false,
          updatedAt: String(it.updatedAt || '').trim() || new Date().toISOString()
        }));

      let map = {};
      try {
        const existingRaw = localStorage.getItem(storageKey);
        const parsed = existingRaw ? JSON.parse(existingRaw) : {};
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) map = parsed;
      } catch (_) {
        map = {};
      }

      if (mode === 'replace') {
        map[scope.scopeKey] = {
          items: normalizedIncoming,
          deletedIds: [],
          updatedAt: new Date().toISOString()
        };
        localStorage.setItem(storageKey, JSON.stringify(map));
        return;
      }

      const curBucket = (map[scope.scopeKey] && typeof map[scope.scopeKey] === 'object')
        ? map[scope.scopeKey]
        : { items: [], deletedIds: [] };
      const restoredIdSet = new Set(normalizedIncoming.map((t) => t.id));
      const nextDeletedIds = (Array.isArray(curBucket.deletedIds) ? curBucket.deletedIds : [])
        .map((d) => String(d || '').trim())
        .filter((d) => d && !restoredIdSet.has(d));
      const deletedSet = new Set(nextDeletedIds);
      const byId = new Map();

      normalizedIncoming.forEach((it) => {
        if (!deletedSet.has(it.id)) byId.set(it.id, it);
      });

      const localItems = Array.isArray(curBucket.items) ? curBucket.items : [];
      localItems.forEach((rawLocal) => {
        if (!rawLocal || typeof rawLocal !== 'object') return;
        const id = String(rawLocal.id || '').trim();
        if (!id) return;
        const localItem = { ...scrubPersonalRentalIdOnly(rawLocal), id };
        const existing = byId.get(id);
        if (!existing) {
          byId.set(id, localItem);
          return;
        }
        const localTime = Date.parse(localItem.updatedAt || '') || 0;
        const remoteTime = Date.parse(existing.updatedAt || '') || 0;
        const preferLocal = Boolean(rawLocal.syncPending) || localTime >= remoteTime;
        byId.set(id, preferLocal ? { ...existing, ...localItem } : { ...localItem, ...existing });
      });

      const mergedList = Array.from(byId.values()).sort(
        (a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0)
      );
      map[scope.scopeKey] = {
        items: mergedList,
        deletedIds: nextDeletedIds,
        updatedAt: new Date().toISOString()
      };
      localStorage.setItem(storageKey, JSON.stringify(map));
    } catch (_) {}
  }

  function hydrateRegisteredPropertiesAfterRestore(propertiesList, mode) {
    if (isCloudSyncDemoMode() || typeof localStorage === 'undefined') return;
    const scope = getRegisteredTenantsUserScope();
    if (scope.isDemo || scope.scopeKey === 'demo') return;

    if (typeof window !== 'undefined' && window.ForecasterPropertyStore && typeof window.ForecasterPropertyStore.hydrateRegisteredPropertiesFromBackup === 'function') {
      try {
        window.ForecasterPropertyStore.hydrateRegisteredPropertiesFromBackup(
          propertiesList,
          mode === 'replace' ? 'replace' : 'merge',
          scope.userId,
          scope.email,
          false
        );
        return;
      } catch (_) {}
    }
    hydrateRegisteredBucketFallback(REGISTERED_PROPERTIES_STORAGE_KEY, propertiesList, mode === 'replace' ? 'replace' : 'merge');
  }

  function hydrateRegisteredContractsAfterRestore(contractsList, mode) {
    if (isCloudSyncDemoMode() || typeof localStorage === 'undefined') return;
    const scope = getRegisteredTenantsUserScope();
    if (scope.isDemo || scope.scopeKey === 'demo') return;

    if (typeof window !== 'undefined' && window.ForecasterContractStore && typeof window.ForecasterContractStore.hydrateRegisteredContractsFromBackup === 'function') {
      try {
        window.ForecasterContractStore.hydrateRegisteredContractsFromBackup(
          contractsList,
          mode === 'replace' ? 'replace' : 'merge',
          scope.userId,
          scope.email,
          false
        );
        return;
      } catch (_) {}
    }
    hydrateRegisteredBucketFallback(REGISTERED_CONTRACTS_STORAGE_KEY, contractsList, mode === 'replace' ? 'replace' : 'merge');
  }

  function hydrateRegisteredReceiptsAfterRestore(receiptsList, mode) {
    if (isCloudSyncDemoMode() || typeof localStorage === 'undefined') return;
    const scope = getRegisteredTenantsUserScope();
    if (scope.isDemo || scope.scopeKey === 'demo') return;

    if (typeof window !== 'undefined' && window.ForecasterReceiptStore && typeof window.ForecasterReceiptStore.hydrateRegisteredReceiptsFromBackup === 'function') {
      try {
        window.ForecasterReceiptStore.hydrateRegisteredReceiptsFromBackup(
          receiptsList,
          mode === 'replace' ? 'replace' : 'merge',
          scope.userId,
          scope.email,
          false
        );
        return;
      } catch (_) {}
    }
    hydrateRegisteredBucketFallback(REGISTERED_RECEIPTS_STORAGE_KEY, receiptsList, mode === 'replace' ? 'replace' : 'merge');
  }

  const LOCAL_SNAPSHOT_STORAGE_KEYS = [
    'pro_transactions',
    'pro_accounts',
    'pro_account_transfers',
    'pro_budget_limits',
    'pro_allocations_mode',
    'pro_allocations_month',
    'pro_custom_categories',
    'pro_custom_subcategories',
    'pro_installment_plans_v1',
    'pro_category_icon_overrides_v1',
    'pro_stock',
    'pro_pharmacy',
    'pro_medical_cases_v1',
    'pro_medical_deduction_logs_v1',
    'pro_family_members_v1',
    'pro_spare_parts',
    'pro_hidden_items',
    'pro_vehicles',
    'pro_vehicle_fuel',
    'pro_vehicle_maintenance',
    'pro_rental_properties_v1',
    'pro_rental_contracts_v1',
    'pro_rental_tenants_v1',
    'pro_rental_receipts_v1',
    'pro_rental_deposit_deductions_v1',
    'pro_rental_notifications_v1',
    'pro_rental_notification_config_v1',
    'pro_rental_suite_config_v1',
    'pro_theme'
  ];

  let isSyncing = false;
  let autoSyncTimer = null;
  let revisionsByVault = {};

  function getStoredVaultId() {
    try {
      // First check if a user session is active with an assigned vault
      const authUserStr = localStorage.getItem('forecaster_auth_user');
      if (authUserStr) {
        const u = JSON.parse(authUserStr);
        if (u && u.authProvider === 'supabase') {
          return (u.hasWorkspaceMembership && u.vaultId) ? u.vaultId.trim().toLowerCase() : 'local-only-no-workspace';
        }
        if (u && u.vaultId) {
          return u.vaultId.trim().toLowerCase();
        }
      }
      const v = localStorage.getItem(VAULT_STORAGE_KEY);
      return (v && v.trim()) ? v.trim().toLowerCase() : DEFAULT_VAULT_ID;
    } catch (e) {
      return DEFAULT_VAULT_ID;
    }
  }

  function isAutoSyncEnabled() {
    try {
      const v = localStorage.getItem(AUTOSYNC_STORAGE_KEY);
      return v === null ? true : v === 'true';
    } catch (e) {
      return true;
    }
  }

  function formatTimeAgo(isoString) {
    if (!isoString) return 'Never';
    const date = new Date(isoString);
    if (isNaN(date.getTime())) return 'Never';
    const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
    if (diffSec < 10) return 'Just now';
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    return date.toLocaleDateString() + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function canonicalizeForCompare(val) {
    if (val === null || val === undefined) return val === undefined ? undefined : null;
    if (val instanceof Date) return val.toISOString();
    if (Array.isArray(val)) {
      return val.map((item) => (item === undefined ? null : canonicalizeForCompare(item)));
    }
    if (typeof val === 'object') {
      const sorted = {};
      const keys = Object.keys(val).sort();
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (val[k] !== undefined) {
          sorted[k] = canonicalizeForCompare(val[k]);
        }
      }
      return sorted;
    }
    return val;
  }

  function areValuesDeepEqual(a, b) {
    try {
      return JSON.stringify(canonicalizeForCompare(a)) === JSON.stringify(canonicalizeForCompare(b));
    } catch (e) {
      return false;
    }
  }

  function verifySnapshotIntegrity(parsed, expectedSnapshot) {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, reason: 'Snapshot payload is missing or invalid.' };
    }
    if (!expectedSnapshot || typeof expectedSnapshot !== 'object') {
      return { ok: false, reason: 'Expected snapshot reference is invalid.' };
    }
    if (
      parsed.snapshotVersion !== expectedSnapshot.snapshotVersion ||
      parsed.reason !== expectedSnapshot.reason ||
      parsed.targetVaultId !== expectedSnapshot.targetVaultId ||
      parsed.capturedAt !== expectedSnapshot.capturedAt
    ) {
      return { ok: false, reason: 'Snapshot metadata mismatch.' };
    }
    if (!parsed.rawKeys || typeof parsed.rawKeys !== 'object' || Array.isArray(parsed.rawKeys)) {
      return { ok: false, reason: 'Snapshot raw storage keys missing or invalid.' };
    }
    const expectedRawKeys = expectedSnapshot.rawKeys || {};
    if (!areValuesDeepEqual(Object.keys(parsed.rawKeys).sort(), Object.keys(expectedRawKeys).sort())) {
      return { ok: false, reason: 'Snapshot raw storage key set mismatch.' };
    }
    for (let i = 0; i < LOCAL_SNAPSHOT_STORAGE_KEYS.length; i++) {
      const k = LOCAL_SNAPSHOT_STORAGE_KEYS[i];
      if (!Object.prototype.hasOwnProperty.call(parsed.rawKeys, k) || parsed.rawKeys[k] !== expectedRawKeys[k]) {
        return { ok: false, reason: `Snapshot raw storage key mismatch for "${k}".` };
      }
    }
    if (!parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
      return { ok: false, reason: 'Snapshot captured workspace data object is missing or invalid.' };
    }
    if (!areValuesDeepEqual(parsed.data, expectedSnapshot.data)) {
      return { ok: false, reason: 'Complete captured snapshot data did not match expected pre-pull state.' };
    }
    return { ok: true, reason: null };
  }

  function parseValidSnapshotObject(raw) {
    if (!raw || typeof raw !== 'string') return null;
    try {
      const parsed = JSON.parse(raw);
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed) ||
        !parsed.rawKeys ||
        typeof parsed.rawKeys !== 'object' ||
        Array.isArray(parsed.rawKeys) ||
        !parsed.capturedAt ||
        !parsed.data ||
        typeof parsed.data !== 'object' ||
        Array.isArray(parsed.data)
      ) {
        return null;
      }
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function inspectRecoveryKey(key) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw || typeof raw !== 'string') {
        return { raw: null, parsed: null, isValid: false };
      }
      const parsed = parseValidSnapshotObject(raw);
      if (!parsed) {
        return { raw, parsed: null, isValid: false };
      }
      const hasValidMeta =
        typeof parsed.snapshotVersion === 'string' &&
        typeof parsed.capturedAt === 'string' &&
        !isNaN(new Date(parsed.capturedAt).getTime());
      const hasValidRawKeys = Object.keys(parsed.rawKeys).length > 0;
      const hasValidData =
        Array.isArray(parsed.data.transactions) &&
        Array.isArray(parsed.data.accounts);
      const isValid = Boolean(hasValidMeta && hasValidRawKeys && hasValidData);
      return { raw, parsed: isValid ? parsed : null, isValid };
    } catch (e) {
      return { raw: null, parsed: null, isValid: false };
    }
  }

  function hasOtherValidRecoveryCopy(excludeKey) {
    const recoveryKeys = [
      LOCAL_SAFETY_SNAPSHOT_KEY,
      LOCAL_SAFETY_SNAPSHOT_PREV_KEY,
      LOCAL_SAFETY_SNAPSHOT_STAGING_KEY
    ];
    for (let i = 0; i < recoveryKeys.length; i++) {
      const k = recoveryKeys[i];
      if (k === excludeKey) continue;
      if (inspectRecoveryKey(k).isValid) return true;
    }
    return false;
  }

  window.ForecasterCloudSync = {
    getVaultId: function() {
      return getStoredVaultId();
    },

    setVaultId: function(newId, triggerSync = false) {
      const cleanId = (newId || DEFAULT_VAULT_ID).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');
      localStorage.setItem(VAULT_STORAGE_KEY, cleanId);
      this.updateUI();
      if (triggerSync) {
        this.syncNow(true);
      }
      return cleanId;
    },

    getUploadError: function() {
      try {
        const saved = JSON.parse(localStorage.getItem('forecaster_cloud_upload_error') || 'null');
        const user = JSON.parse(localStorage.getItem('forecaster_auth_user') || 'null');
        return saved && user && saved.orgId === user.organizationId ? saved.message : null;
      } catch (_) {
        return null;
      }
    },

    getSyncError: function() {
      return this._lastSyncError || this.getUploadError();
    },

    savePrePullLocalSnapshot: function(reason = 'cloud_snapshot_pull', targetVaultId = null) {
      this._lastSnapshotError = null;
      let stagingVerified = false;
      let stagedVerifiedRaw = null;
      let previousActiveRaw = null;
      let previousActiveParsed = null;
      let hasValidPreviousActive = false;
      let prevBackupStored = false;

      // Clean up ONLY an invalid entry created during this failed attempt, and ONLY when another valid recovery copy exists
      const cleanupInvalidRecoveryKey = (key) => {
        try {
          const current = inspectRecoveryKey(key);
          if (current.isValid) {
            // Never delete a valid recovery copy merely because it is temporary or older
            return false;
          }
          if (!hasOtherValidRecoveryCopy(key)) return false;
          localStorage.removeItem(key);
          return true;
        } catch (cleanupErr) {
          console.warn('[Forecaster CloudSync] Could not clean up invalid recovery key:', cleanupErr?.name || 'STORAGE_CLEANUP_WARN');
          return false;
        }
      };

      // Clean up temporary keys AFTER promotion ONLY if promoted active snapshot is verified and remains intact
      const cleanupPromotedTempKey = (key, expectedPromotedSnapshot) => {
        try {
          const activeCheckState = inspectRecoveryKey(LOCAL_SAFETY_SNAPSHOT_KEY);
          if (
            !activeCheckState.isValid ||
            !verifySnapshotIntegrity(activeCheckState.parsed, expectedPromotedSnapshot).ok
          ) {
            return false;
          }
          if (!hasOtherValidRecoveryCopy(key)) {
            return false;
          }
          localStorage.removeItem(key);
          return true;
        } catch (cleanupErr) {
          console.warn('[Forecaster CloudSync] Could not clean up temporary recovery key:', cleanupErr?.name || 'STORAGE_CLEANUP_WARN');
          return false;
        }
      };

      const verifyPreviousActiveAt = (key) => {
        try {
          const readRaw = localStorage.getItem(key);
          if (!readRaw || typeof readRaw !== 'string') return false;
          if (readRaw === previousActiveRaw) return true;
          const readParsed = parseValidSnapshotObject(readRaw);
          return Boolean(readParsed && previousActiveParsed && areValuesDeepEqual(readParsed, previousActiveParsed));
        } catch (_) {
          return false;
        }
      };

      const preserveOrRestorePriorKey = (key, priorState, cleanupUnverifiedAttempt = false) => {
        if (!priorState || !priorState.isValid || !priorState.raw) {
          if (cleanupUnverifiedAttempt) {
            try {
              if (hasOtherValidRecoveryCopy(key)) {
                localStorage.removeItem(key);
              }
            } catch (_) {}
            return;
          }
          cleanupInvalidRecoveryKey(key);
          return;
        }
        try {
          const curRaw = localStorage.getItem(key);
          if (curRaw === priorState.raw) return;
          const curInspect = inspectRecoveryKey(key);
          if (curInspect.isValid && areValuesDeepEqual(curInspect.parsed, priorState.parsed)) return;
          localStorage.setItem(key, priorState.raw);
        } catch (_) {
          // Do not delete key on restore failure
        }
      };

      const attemptRestorePreviousActive = (failureContextMsg) => {
        let restoredToActive = false;
        let restoreFailureMsg = '';

        if (hasValidPreviousActive) {
          if (verifyPreviousActiveAt(LOCAL_SAFETY_SNAPSHOT_KEY)) {
            restoredToActive = true;
          } else {
            try {
              localStorage.setItem(LOCAL_SAFETY_SNAPSHOT_KEY, previousActiveRaw);
              if (verifyPreviousActiveAt(LOCAL_SAFETY_SNAPSHOT_KEY)) {
                restoredToActive = true;
              } else {
                restoreFailureMsg = 'Restored active snapshot failed read-back verification.';
              }
            } catch (restoreErr) {
              restoreFailureMsg = restoreErr?.message || 'Active snapshot restoration write failed.';
            }
          }

          if (restoredToActive) {
            this._lastSnapshotError =
              `${failureContextMsg}. Previous active recovery snapshot was restored and verified intact; temporary recovery copies were preserved.`;
            return null;
          }

          // CRITICAL: Both promotion AND restoration to active key failed — retain best available recovery copies and never claim restoration succeeded
          const retainedLocations = [];
          if (inspectRecoveryKey(LOCAL_SAFETY_SNAPSHOT_PREV_KEY).isValid) {
            retainedLocations.push(LOCAL_SAFETY_SNAPSHOT_PREV_KEY);
          }
          if (inspectRecoveryKey(LOCAL_SAFETY_SNAPSHOT_STAGING_KEY).isValid || stagingVerified) {
            retainedLocations.push(LOCAL_SAFETY_SNAPSHOT_STAGING_KEY);
          }
          const locationText = retainedLocations.length > 0
            ? `Recoverable snapshot copies remain preserved in ${retainedLocations.join(' and ')}`
            : 'In-memory recovery state was preserved cleanly on abort';
          this._lastSnapshotError =
            `CRITICAL RECOVERY ERROR: ${failureContextMsg}, and automatic restoration of the active recovery key failed (${restoreFailureMsg}). ` +
            `${locationText}; manual recovery may be necessary.`;
          return null;
        }

        if (stagingVerified || inspectRecoveryKey(LOCAL_SAFETY_SNAPSHOT_STAGING_KEY).isValid) {
          this._lastSnapshotError =
            `CRITICAL RECOVERY ERROR: ${failureContextMsg}. No prior active snapshot existed, so the verified staged snapshot remains preserved in ${LOCAL_SAFETY_SNAPSHOT_STAGING_KEY}; manual recovery may be necessary.`;
        } else {
          this._lastSnapshotError = failureContextMsg;
        }
        return null;
      };

      try {
        // Step 0: Inspect & preserve existing valid recovery snapshots across ALL 3 keys BEFORE any write or cleanup
        const priorActive = inspectRecoveryKey(LOCAL_SAFETY_SNAPSHOT_KEY);
        previousActiveRaw = priorActive.raw;
        previousActiveParsed = priorActive.parsed;
        hasValidPreviousActive = priorActive.isValid;

        const priorStaging = inspectRecoveryKey(LOCAL_SAFETY_SNAPSHOT_STAGING_KEY);
        const priorPrev = inspectRecoveryKey(LOCAL_SAFETY_SNAPSHOT_PREV_KEY);

        const rawKeys = {};
        LOCAL_SNAPSHOT_STORAGE_KEYS.forEach((k) => {
          rawKeys[k] = localStorage.getItem(k);
        });
        const expectedLocalData = this.getLocalData();
        const snapshot = {
          snapshotVersion: '1.0.0',
          reason,
          targetVaultId: targetVaultId || this.getVaultId(),
          capturedAt: new Date().toISOString(),
          data: expectedLocalData,
          rawKeys
        };
        const serialized = JSON.stringify(snapshot);

        // Stage 1: Write candidate snapshot ONLY to staging key (active & previous snapshots untouched)
        try {
          localStorage.setItem(LOCAL_SAFETY_SNAPSHOT_STAGING_KEY, serialized);
        } catch (stageWriteErr) {
          preserveOrRestorePriorKey(LOCAL_SAFETY_SNAPSHOT_STAGING_KEY, priorStaging, false);
          this._lastSnapshotError = stageWriteErr?.message || 'Failed to write staged pre-pull recovery snapshot.';
          return null;
        }

        // Stage 2 & 3: Read back, parse, and verify staging snapshot completely BEFORE touching active/prev keys
        try {
          const stagedRaw = localStorage.getItem(LOCAL_SAFETY_SNAPSHOT_STAGING_KEY);
          if (!stagedRaw || typeof stagedRaw !== 'string') {
            throw new Error('Staged recovery snapshot read-back returned empty storage data.');
          }
          let stagedParsed;
          try {
            stagedParsed = JSON.parse(stagedRaw);
          } catch (parseErr) {
            throw new Error('Staged recovery snapshot read-back JSON could not be parsed.');
          }
          const stagingCheck = verifySnapshotIntegrity(stagedParsed, snapshot);
          if (!stagingCheck.ok) {
            throw new Error(`Staged recovery snapshot verification failed: ${stagingCheck.reason}`);
          }
          stagedVerifiedRaw = stagedRaw;
          stagingVerified = true;
        } catch (stageVerifyErr) {
          preserveOrRestorePriorKey(LOCAL_SAFETY_SNAPSHOT_STAGING_KEY, priorStaging, true);
          this._lastSnapshotError = stageVerifyErr?.message || 'Staged recovery snapshot verification failed.';
          return null;
        }

        // Stage 3b: Preserve previous valid active snapshot in temporary backup key BEFORE overwriting active key
        if (hasValidPreviousActive) {
          try {
            localStorage.setItem(LOCAL_SAFETY_SNAPSHOT_PREV_KEY, previousActiveRaw);
            if (!verifyPreviousActiveAt(LOCAL_SAFETY_SNAPSHOT_PREV_KEY)) {
              throw new Error('Temporary backup of previous recovery snapshot failed read-back verification.');
            }
            prevBackupStored = true;
          } catch (prevBackupErr) {
            preserveOrRestorePriorKey(LOCAL_SAFETY_SNAPSHOT_PREV_KEY, priorPrev, true);
            this._lastSnapshotError =
              `Could not back up previous recovery snapshot before promotion (${prevBackupErr?.message || 'storage error'}). Existing recovery snapshots remain preserved.`;
            return null;
          }
        }

        // Stage 4: Promote verified staged snapshot to active key while staging and backup copies remain intact
        try {
          localStorage.setItem(LOCAL_SAFETY_SNAPSHOT_KEY, stagedVerifiedRaw);
        } catch (promoteErr) {
          return attemptRestorePreviousActive(
            `Active recovery snapshot promotion write failed (${promoteErr?.message || 'storage write error'})`
          );
        }

        // Stage 5: Final read-back verification of promoted active recovery snapshot
        try {
          const activeRaw = localStorage.getItem(LOCAL_SAFETY_SNAPSHOT_KEY);
          if (!activeRaw || typeof activeRaw !== 'string') {
            throw new Error('Promoted active recovery snapshot final read-back returned empty storage data.');
          }
          let activeParsed;
          try {
            activeParsed = JSON.parse(activeRaw);
          } catch (parseErr) {
            throw new Error('Promoted active recovery snapshot final read-back JSON could not be parsed.');
          }
          const activeCheck = verifySnapshotIntegrity(activeParsed, snapshot);
          if (!activeCheck.ok) {
            throw new Error(`Promoted active recovery snapshot final verification failed: ${activeCheck.reason}`);
          }

          // Stage 6: Conservative post-promotion cleanup ONLY after verifying active snapshot remains valid & complete
          const finalPreCleanCheck = inspectRecoveryKey(LOCAL_SAFETY_SNAPSHOT_KEY);
          if (!finalPreCleanCheck.isValid || !verifySnapshotIntegrity(finalPreCleanCheck.parsed, snapshot).ok) {
            return attemptRestorePreviousActive(
              'Promoted active recovery snapshot failed pre-cleanup verification'
            );
          }
          cleanupPromotedTempKey(LOCAL_SAFETY_SNAPSHOT_STAGING_KEY, snapshot);
          cleanupPromotedTempKey(LOCAL_SAFETY_SNAPSHOT_PREV_KEY, snapshot);
          return activeParsed;
        } catch (finalVerifyErr) {
          return attemptRestorePreviousActive(
            finalVerifyErr?.message || 'Promoted active recovery snapshot final verification failed'
          );
        }
      } catch (err) {
        this._lastSnapshotError = err?.message || 'Unable to store or verify pre-pull local snapshot.';
        console.warn('[Forecaster CloudSync] Could not store pre-pull local snapshot:', err?.name || 'SNAPSHOT_WARN');
        return null;
      }
    },

    getPrePullLocalSnapshot: function() {
      try {
        const raw = localStorage.getItem(LOCAL_SAFETY_SNAPSHOT_KEY);
        return parseValidSnapshotObject(raw);
      } catch (e) {
        return null;
      }
    },

    restorePrePullLocalSnapshot: function(showFeedback = true, options = {}) {
      const snapshot = this.getPrePullLocalSnapshot();
      if (!snapshot) {
        if (showFeedback && typeof window.triggerToast === 'function') {
          window.triggerToast('No recoverable pre-pull local snapshot is available.', 'info');
        }
        return false;
      }

      if (!(options && options.skipConfirm) && typeof window.confirm === 'function') {
        const capturedLabel = new Date(snapshot.capturedAt).toLocaleString();
        const confirmed = window.confirm(
          `Restore your pre-pull local workspace snapshot captured at ${capturedLabel}?\n\n` +
          `This will revert local browser data back to the state saved before the cloud snapshot pull.`
        );
        if (!confirmed) return false;
      }

      this._isApplyingRemote = true;
      try {
        LOCAL_SNAPSHOT_STORAGE_KEYS.forEach((k) => {
          if (Object.prototype.hasOwnProperty.call(snapshot.rawKeys, k)) {
            const val = snapshot.rawKeys[k];
            if (val === null || val === undefined) {
              localStorage.removeItem(k);
            } else {
              localStorage.setItem(k, String(val));
            }
          }
        });

        const snapData = snapshot.data || {};
        const parseArr = (k, fallback) => {
          try {
            const raw = localStorage.getItem(k);
            if (!raw) return Array.isArray(fallback) ? fallback : [];
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
          } catch (e) {
            return Array.isArray(fallback) ? fallback : [];
          }
        };
        const parseObj = (k, fallback) => {
          try {
            const raw = localStorage.getItem(k);
            if (!raw) return (fallback && typeof fallback === 'object') ? fallback : { income: 0, expense: 0 };
            const parsed = JSON.parse(raw);
            return (parsed && typeof parsed === 'object') ? parsed : { income: 0, expense: 0 };
          } catch (e) {
            return { income: 0, expense: 0 };
          }
        };

        window.transactions = parseArr('pro_transactions', snapData.transactions);
        window.accounts = parseArr('pro_accounts', snapData.accounts)
          .map(a => (typeof window.normalizeAccountCycleFields === 'function' ? window.normalizeAccountCycleFields(a) : a));
        window.accountTransfers = parseArr('pro_account_transfers', snapData.accountTransfers);
        window.budgetLimits = parseObj('pro_budget_limits', snapData.budgetLimits);
        window.stockData = parseArr('pro_stock', snapData.stockData);
        window.pharmacyData = parseArr('pro_pharmacy', snapData.pharmacyData);
        window.medicalCases = parseArr('pro_medical_cases_v1', snapData.medicalCases);
        if (typeof window.normalizeAllMedicalCases === 'function') window.normalizeAllMedicalCases();
        window.medicalDeductionLogs = parseArr('pro_medical_deduction_logs_v1', snapData.medicalDeductionLogs);
        window.medicalFamilyMembers = parseArr('pro_family_members_v1', snapData.medicalFamilyMembers);

        if (typeof window.loadIntegratedDatabases === 'function') window.loadIntegratedDatabases();
        if (typeof window.loadVehicleDatabase === 'function') window.loadVehicleDatabase();
        if (typeof window.loadRentalDatabase === 'function') window.loadRentalDatabase();
        if (typeof window.rpmLoad === 'function') window.rpmLoad();
        if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
        if (typeof window.renderVehicleManagement === 'function') window.renderVehicleManagement();
        if (typeof window.renderAllViews === 'function') window.renderAllViews();
      } finally {
        this._isApplyingRemote = false;
      }

      this.updateUI();
      if (showFeedback && typeof window.triggerToast === 'function') {
        window.triggerToast('Pre-pull local snapshot restored cleanly.', 'success');
      }
      return true;
    },

    isSupabaseUser: function() {
      try {
        const u = (window.ForecasterAuth && typeof window.ForecasterAuth.getUser === 'function')
          ? window.ForecasterAuth.getUser()
          : JSON.parse(localStorage.getItem('forecaster_auth_user') || 'null');
        return Boolean(
          u &&
          u.authProvider === 'supabase' &&
          typeof window !== 'undefined' &&
          window.ForecasterSupabase &&
          window.ForecasterSupabase.isConfigured()
        );
      } catch (_) {
        return false;
      }
    },

    pullVault: async function(targetVaultId, forceReplace = false) {
      if (isCloudSyncDemoMode()) return false;
      const vaultId = (targetVaultId || this.getVaultId()).trim().toLowerCase();
      this._lastPullError = null;
      try {
        if (this.isSupabaseUser()) {
          if (typeof window.ForecasterSupabase.pullWorkspaceFromSupabase !== 'function') {
            this._lastPullError = 'Supabase pull handler unavailable.';
            this._lastSyncError = this._lastPullError;
            this.updateUI(false);
            return false;
          }
          const sbPull = await window.ForecasterSupabase.pullWorkspaceFromSupabase();
          if (!sbPull || sbPull.ok !== true || !sbPull.vault || typeof sbPull.vault !== 'object') {
            this._lastPullError =
              (sbPull && sbPull.error) ||
              (sbPull && sbPull.skipped
                ? 'Cloud workspace pull skipped (no active workspace membership or session).'
                : 'Cloud workspace pull failed.');
            this._lastSyncError = this._lastPullError;
            this.updateUI(false);
            return false;
          }
          this.applyRemoteData(sbPull.vault);
          const readError = Array.isArray(sbPull.readErrors) && sbPull.readErrors.length
            ? sbPull.readErrors.join('; ')
            : null;
          if (!this._preservedPendingLocal && !readError && !this.getUploadError()) {
            localStorage.setItem(LAST_SYNC_KEY, new Date().toISOString());
            try { localStorage.removeItem(DIRTY_KEY); } catch (_) {}
          }
          this._lastSyncError = readError;
          if (typeof window.ForecasterSupabase.disableOfflineMode === 'function') {
            window.ForecasterSupabase.disableOfflineMode();
          }
          if (!forceReplace && !this._preservedPendingLocal && !readError && !this.getUploadError() && localStorage.getItem(DIRTY_KEY) !== 'true') {
            if (window.ForecasterStorageLifecycle && typeof window.ForecasterStorageLifecycle.pruneSyncedLocalStorage === 'function') {
              window.ForecasterStorageLifecycle.pruneSyncedLocalStorage({ confirmed: true, source: 'supabase_pull' });
            }
          }
          this.updateUI(false);
          return true;
        }

        const token = (window.ForecasterAuth && typeof window.ForecasterAuth.getToken === 'function')
          ? window.ForecasterAuth.getToken()
          : (localStorage.getItem('forecaster_auth_token') || '');

        const headers = { 'Accept': 'application/json' };
        if (token) headers['Authorization'] = `Bearer ${token}`;

        const res = await fetch(`/api/cloud-sync/vault/${encodeURIComponent(vaultId)}`, {
          credentials: 'same-origin',
          headers
        });
        if (!res.ok) {
          let errMsg = `HTTP ${res.status}`;
          try {
            const errJson = await res.json();
            if (errJson && errJson.error) errMsg = `${errJson.error} (HTTP ${res.status})`;
          } catch (_) {}
          this._lastPullError = errMsg;
          throw new Error(errMsg);
        }
        const data = await res.json();
        if (!data || !data.ok || !data.vault) {
          this._lastPullError = (data && data.error) || 'Invalid vault response.';
          return false;
        }

        const remote = data.vault;
        if (typeof remote.revision === 'number') {
          revisionsByVault[vaultId] = remote.revision;
        }

        if (forceReplace) {
          // Capture complete expected pre-pull state before attempting staged snapshot save
          const expectedRawKeys = {};
          LOCAL_SNAPSHOT_STORAGE_KEYS.forEach((k) => {
            expectedRawKeys[k] = localStorage.getItem(k);
          });
          const expectedPrePullState = this.getLocalData();

          // Mandatory: stage, verify, promote, and final-verify pre-pull local snapshot BEFORE mutating local workspace
          const savedSnapshot = this.savePrePullLocalSnapshot('pull_vault_replace', vaultId);
          const readBackSnapshot = savedSnapshot ? this.getPrePullLocalSnapshot() : null;
          const finalPullCheck = (savedSnapshot && readBackSnapshot)
            ? verifySnapshotIntegrity(readBackSnapshot, {
                snapshotVersion: savedSnapshot.snapshotVersion,
                reason: 'pull_vault_replace',
                targetVaultId: vaultId,
                capturedAt: savedSnapshot.capturedAt,
                rawKeys: expectedRawKeys,
                data: expectedPrePullState
              })
            : { ok: false, reason: this._lastSnapshotError || 'Recovery snapshot missing or unreadable.' };

          if (!finalPullCheck.ok) {
            const reasonDetail = finalPullCheck.reason ? ` (${finalPullCheck.reason})` : '';
            this._lastPullError = `Pre-pull recovery snapshot could not be saved or verified${reasonDetail}. Cloud pull aborted and local data was preserved.`;
            return false;
          }

          this._isApplyingRemote = true;
          try {
            if (window.ForecasterStorageLifecycle) {
              if (Array.isArray(remote.deletedTransactionIds) && typeof window.ForecasterStorageLifecycle.recordDeletedIds === 'function') {
                window.ForecasterStorageLifecycle.recordDeletedIds('txn', remote.deletedTransactionIds);
              }
              if (Array.isArray(remote.deletedTransferIds) && typeof window.ForecasterStorageLifecycle.recordDeletedIds === 'function') {
                window.ForecasterStorageLifecycle.recordDeletedIds('transfer', remote.deletedTransferIds);
              }
            }
            const deletedTxnSet = (window.ForecasterStorageLifecycle && typeof window.ForecasterStorageLifecycle.getDeletedIds === 'function')
              ? window.ForecasterStorageLifecycle.getDeletedIds('txn')
              : new Set();
            const deletedTransferSet = (window.ForecasterStorageLifecycle && typeof window.ForecasterStorageLifecycle.getDeletedIds === 'function')
              ? window.ForecasterStorageLifecycle.getDeletedIds('transfer')
              : new Set();

            // Complete authoritative database synchronization for cross-device sign-in & admin snapshot pull
            window.transactions = (Array.isArray(remote.transactions) ? remote.transactions : [])
              .filter((t) => !(t && t.id && deletedTxnSet.has(String(t.id))));
            localStorage.setItem('pro_transactions', JSON.stringify(window.transactions));

            if (Array.isArray(remote.accounts) && remote.accounts.length > 0) {
              window.accounts = remote.accounts
                .map(a => (typeof window.normalizeAccountCycleFields === 'function' ? window.normalizeAccountCycleFields(a) : a));
              localStorage.setItem('pro_accounts', JSON.stringify(window.accounts));
            } else if (vaultId === 'demo-showcase-vault') {
              window.accounts = [
                { id: 'acc_cash_default', type: 'cash', label: '💵 Cash Wallet', initialBalance: 0, createdAt: new Date().toISOString() },
                { id: 'acc_bank_default', type: 'card', label: '💳 Main Bank Account', network: 'Visa', mode: 'Debit', bank: 'Primary Bank', initialBalance: 0, createdAt: new Date().toISOString() }
              ];
              localStorage.setItem('pro_accounts', JSON.stringify(window.accounts));
            } else {
              window.accounts = [];
              localStorage.setItem('pro_accounts', JSON.stringify([]));
            }

            window.accountTransfers = (Array.isArray(remote.accountTransfers) ? remote.accountTransfers : [])
              .filter((tr) => !(tr && tr.id && deletedTransferSet.has(String(tr.id))));
            localStorage.setItem('pro_account_transfers', JSON.stringify(window.accountTransfers));

            window.budgetLimits = (remote.budgetLimits && typeof remote.budgetLimits === 'object') ? remote.budgetLimits : { income: 0, expense: 0 };
            localStorage.setItem('pro_budget_limits', JSON.stringify(window.budgetLimits));

            if (remote.allocationsMode !== undefined) {
              localStorage.setItem('pro_allocations_mode', remote.allocationsMode);
            }
            if (remote.allocationsMonth !== undefined) {
              localStorage.setItem('pro_allocations_month', remote.allocationsMonth);
            }
            if (Array.isArray(remote.customCategories)) {
              localStorage.setItem('pro_custom_categories', JSON.stringify(remote.customCategories));
            }
            if (remote.customSubcategories && (Array.isArray(remote.customSubcategories) || typeof remote.customSubcategories === 'object')) {
              const normSubs = (typeof window.normalizeCustomSubcategoriesMap === 'function')
                ? window.normalizeCustomSubcategoriesMap(remote.customSubcategories)
                : (Array.isArray(remote.customSubcategories) ? {} : remote.customSubcategories);
              window.customSubcategories = normSubs;
              localStorage.setItem('pro_custom_subcategories', JSON.stringify(normSubs));
            }
            if (Array.isArray(remote.installmentPlans)) {
              const curLocalPlans = Array.isArray(window.installmentPlans) ? window.installmentPlans : [];
              const mergedPlanMap = new Map();
              remote.installmentPlans.forEach(p => { if (p && p.id) mergedPlanMap.set(String(p.id), p); });
              curLocalPlans.forEach(lp => {
                if (!lp || !lp.id) return;
                const pid = String(lp.id);
                const rem = mergedPlanMap.get(pid);
                if (!rem) {
                  mergedPlanMap.set(pid, lp);
                } else {
                  const lTs = Date.parse(lp.updatedAt || lp.createdAt || '') || 0;
                  const rTs = Date.parse(rem.updatedAt || rem.createdAt || '') || 0;
                  if (lTs > rTs) mergedPlanMap.set(pid, lp);
                }
              });
              window.installmentPlans = Array.from(mergedPlanMap.values());
              localStorage.setItem('pro_installment_plans_v1', JSON.stringify(window.installmentPlans));
            }
            if (remote.categoryIconOverrides && typeof remote.categoryIconOverrides === 'object') {
              window.categoryIconOverrides = remote.categoryIconOverrides;
              localStorage.setItem('pro_category_icon_overrides_v1', JSON.stringify(remote.categoryIconOverrides));
            }

            window.stockData = Array.isArray(remote.stockData) ? remote.stockData : [];
            localStorage.setItem('pro_stock', JSON.stringify(window.stockData));

            window.pharmacyData = Array.isArray(remote.pharmacyData) ? remote.pharmacyData : [];
            localStorage.setItem('pro_pharmacy', JSON.stringify(window.pharmacyData));

            window.medicalCases = Array.isArray(remote.medicalCases) ? remote.medicalCases : [];
            localStorage.setItem('pro_medical_cases_v1', (window.ForecasterAttachmentStaging && window.ForecasterAttachmentStaging.casesToLocalJson) ? window.ForecasterAttachmentStaging.casesToLocalJson(window.medicalCases) : JSON.stringify(window.medicalCases));

            window.medicalDeductionLogs = Array.isArray(remote.medicalDeductionLogs) ? remote.medicalDeductionLogs : [];
            localStorage.setItem('pro_medical_deduction_logs_v1', JSON.stringify(window.medicalDeductionLogs));

            window.medicalFamilyMembers = Array.isArray(remote.medicalFamilyMembers) ? remote.medicalFamilyMembers : [];
            localStorage.setItem('pro_family_members_v1', JSON.stringify(window.medicalFamilyMembers));

            localStorage.setItem('pro_spare_parts', JSON.stringify(Array.isArray(remote.spareParts) ? remote.spareParts : []));
            localStorage.setItem('pro_hidden_items', JSON.stringify(Array.isArray(remote.hiddenItems) ? remote.hiddenItems : []));

            localStorage.setItem('pro_vehicles', JSON.stringify(scrubCloudStorageValue(Array.isArray(remote.vehicles) ? remote.vehicles : [])));
            localStorage.setItem('pro_vehicle_fuel', JSON.stringify(Array.isArray(remote.fuels) ? remote.fuels : []));
            localStorage.setItem('pro_vehicle_maintenance', JSON.stringify(Array.isArray(remote.maint) ? remote.maint : []));

            // Rentals, Tenants, Receipts, Deductions & Contracts
            if (Array.isArray(remote.rentalProperties)) {
              localStorage.setItem('pro_rental_properties_v1', JSON.stringify(scrubCloudStorageValue(remote.rentalProperties)));
              if (!this._skipPropertyHydrationInApplyRemote) {
                hydrateRegisteredPropertiesAfterRestore(remote.rentalProperties, 'replace');
              }
            }
            if (Array.isArray(remote.rentalContracts)) {
              localStorage.setItem('pro_rental_contracts_v1', JSON.stringify(scrubCloudStorageValue(remote.rentalContracts)));
              if (!this._skipContractHydrationInApplyRemote) {
                hydrateRegisteredContractsAfterRestore(remote.rentalContracts, 'replace');
              }
            }
            if (Array.isArray(remote.rentalTenants)) {
              localStorage.setItem('pro_rental_tenants_v1', JSON.stringify(scrubCloudStorageValue(remote.rentalTenants)));
              if (!this._skipTenantHydrationInApplyRemote) {
                hydrateRegisteredTenantsAfterRestore(remote.rentalTenants, 'replace');
              }
            }
            if (Array.isArray(remote.rentalReceipts)) {
              localStorage.setItem('pro_rental_receipts_v1', JSON.stringify(scrubCloudStorageValue(remote.rentalReceipts)));
              if (!this._skipReceiptHydrationInApplyRemote) {
                hydrateRegisteredReceiptsAfterRestore(remote.rentalReceipts, 'replace');
              }
            }
            if (Array.isArray(remote.rentalDepositDeductions)) {
              localStorage.setItem('pro_rental_deposit_deductions_v1', JSON.stringify(remote.rentalDepositDeductions));
            }
            if (Array.isArray(remote.rentalNotifications)) {
              localStorage.setItem('pro_rental_notifications_v1', JSON.stringify(remote.rentalNotifications));
            }
            if (remote.rentalNotificationConfig) {
              localStorage.setItem('pro_rental_notification_config_v1', JSON.stringify(remote.rentalNotificationConfig));
            }
            if (remote.rentalSuiteConfig && typeof remote.rentalSuiteConfig === 'object') {
              localStorage.setItem('pro_rental_suite_config_v1', JSON.stringify(scrubCloudStorageValue(remote.rentalSuiteConfig)));
            }

            // User Settings & Sanitized Profile
            if (remote.userSettings && remote.userSettings.theme) {
              localStorage.setItem('pro_theme', remote.userSettings.theme);
            }
            if (remote.profileUser && typeof remote.profileUser === 'object') {
              localStorage.setItem('forecaster_profile_user', JSON.stringify(remote.profileUser));
            }

            localStorage.setItem(LAST_SYNC_KEY, new Date().toISOString());
            try { localStorage.removeItem(DIRTY_KEY); } catch (_) {}
            this._lastSyncError = null;
            window._forecasterHydratedFromCloud = true;
            if (typeof window.hydrateRentalMemoryFromCloud === 'function') window.hydrateRentalMemoryFromCloud(remote);
            if (typeof window.hydrateRpmMemoryFromCloud === 'function' && Array.isArray(remote.rentalProperties)) window.hydrateRpmMemoryFromCloud(remote.rentalProperties);

            if (typeof window.loadIntegratedDatabases === 'function') window.loadIntegratedDatabases();
            if (typeof window.loadVehicleDatabase === 'function') window.loadVehicleDatabase();
            if (typeof window.loadRentalDatabase === 'function') window.loadRentalDatabase();
            if (typeof window.rpmLoad === 'function') window.rpmLoad();
            if (typeof window.rpmRenderDropdown === 'function') window.rpmRenderDropdown();
            if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
            if (typeof window.applyPropertyRoleToBudgetBlueprints === 'function') window.applyPropertyRoleToBudgetBlueprints();
            if (typeof window.renderVehicleManagement === 'function') window.renderVehicleManagement();
            if (typeof window.renderAllViews === 'function') window.renderAllViews();
          } finally {
            this._isApplyingRemote = false;
          }
          this.updateUI();
          return true;
        } else {
          const appliedChanged = this.applyRemoteData(remote);
          if (!this._preservedPendingLocal && !this.getUploadError() && localStorage.getItem(DIRTY_KEY) !== 'true') {
            try { localStorage.setItem(LAST_SYNC_KEY, new Date().toISOString()); } catch (_) {}
            this._lastSyncError = null;
            if (window.ForecasterStorageLifecycle && typeof window.ForecasterStorageLifecycle.pruneSyncedLocalStorage === 'function') {
              window.ForecasterStorageLifecycle.pruneSyncedLocalStorage({ confirmed: true, source: 'cloud_pull' });
            }
          }
          return appliedChanged;
        }
      } catch (err) {
        if (!this._lastPullError) this._lastPullError = err?.message || 'Network error';
        console.warn('[Forecaster CloudSync] pullVault notice:', err?.name || 'PULL_VAULT_WARN');
        return false;
      }
    },

    isAutoSync: function() {
      return isAutoSyncEnabled();
    },

    setAutoSync: function(enabled) {
      localStorage.setItem(AUTOSYNC_STORAGE_KEY, enabled ? 'true' : 'false');
      this.updateUI();
      if (enabled) {
        this.scheduleAutoSync();
      } else if (autoSyncTimer) {
        clearInterval(autoSyncTimer);
        autoSyncTimer = null;
      }
    },

    getLocalData: function() {
      const A = (k) => { try { const v = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
      const O = (k, def = null) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return (v && typeof v === 'object') ? v : def; } catch (e) { return def; } };
      const mergeByKey = (primary, secondary) => {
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

      const stockItems = Array.isArray(window.stockData) ? window.stockData : A('pro_stock');
      const pharmacyItems = Array.isArray(window.pharmacyData) ? window.pharmacyData : A('pro_pharmacy');
      const spareFromStock = stockItems.filter((p) => p && (p.itemType === 'vehicle-spare-part' || p.itemType === 'residential-spare-part' || p.category === 'Spare Parts'));
      const hiddenFromStock = stockItems.filter((p) => p && p.isHidden === true);
      const hiddenFromPharm = pharmacyItems.filter((p) => p && p.isHidden === true);

      const rentalMem = (typeof window.getRentalInMemoryState === 'function') ? window.getRentalInMemoryState() : null;
      const rpmPropsMem = (typeof window.rpmGetProperties === 'function') ? window.rpmGetProperties() : null;

      const deletedTxnSet = (window.ForecasterStorageLifecycle && typeof window.ForecasterStorageLifecycle.getDeletedIds === 'function')
        ? window.ForecasterStorageLifecycle.getDeletedIds('txn')
        : new Set();
      const deletedTransferSet = (window.ForecasterStorageLifecycle && typeof window.ForecasterStorageLifecycle.getDeletedIds === 'function')
        ? window.ForecasterStorageLifecycle.getDeletedIds('transfer')
        : new Set();
      const localTransactions = (Array.isArray(window.transactions) ? window.transactions : A('pro_transactions'))
        .filter((t) => !(t && t.id && deletedTxnSet.has(String(t.id))));
      const localTransfers = (Array.isArray(window.accountTransfers) ? window.accountTransfers : A('pro_account_transfers'))
        .filter((tr) => !(tr && tr.id && deletedTransferSet.has(String(tr.id))));

      return {
        // 1. Financial
        transactions: localTransactions,
        accounts: Array.isArray(window.accounts) ? window.accounts : A('pro_accounts'),
        accountTransfers: localTransfers,
        deletedTransactionIds: Array.from(deletedTxnSet),
        deletedTransferIds: Array.from(deletedTransferSet),
        installmentPlans: Array.isArray(window.installmentPlans) ? window.installmentPlans : A('pro_installment_plans_v1'),
        // 2. Budgets
        budgetLimits: (window.budgetLimits && typeof window.budgetLimits === 'object') ? window.budgetLimits : O('pro_budget_limits', { income: 0, expense: 0 }),
        allocationsMode: localStorage.getItem('pro_allocations_mode') || 'envelope',
        allocationsMonth: localStorage.getItem('pro_allocations_month') || '',
        customCategories: A('pro_custom_categories'),
        customSubcategories: (() => {
          if (typeof window.serializeCustomSubcategoriesForBackup === 'function') {
            return window.serializeCustomSubcategoriesForBackup(O('pro_custom_subcategories', window.customSubcategories || {}));
          }
          const rawSubs = O('pro_custom_subcategories', window.customSubcategories || {});
          if (Array.isArray(rawSubs)) return rawSubs;
          if (rawSubs && typeof rawSubs === 'object') {
            return Object.entries(rawSubs)
              .filter(([cat, subs]) => cat && Array.isArray(subs) && subs.length > 0)
              .map(([cat, subs]) => ({ id: `subcat:${cat}`, category: cat, subcategories: [...subs] }));
          }
          return [];
        })(),
        categoryIconOverrides: (window.categoryIconOverrides && typeof window.categoryIconOverrides === 'object') ? window.categoryIconOverrides : O('pro_category_icon_overrides_v1', {}),
        // 3 & 4. Inventory, Stock, Spare Parts & Hidden Items
        stockData: stockItems,
        pharmacyData: pharmacyItems,
        medicalCases: Array.isArray(window.medicalCases) ? window.medicalCases : A('pro_medical_cases_v1'),
        medicalDeductionLogs: Array.isArray(window.medicalDeductionLogs) ? window.medicalDeductionLogs : A('pro_medical_deduction_logs_v1'),
        medicalFamilyMembers: Array.isArray(window.medicalFamilyMembers) ? window.medicalFamilyMembers : A('pro_family_members_v1'),
        spareParts: mergeByKey(A('pro_spare_parts'), spareFromStock),
        hiddenItems: mergeByKey(A('pro_hidden_items'), [...hiddenFromStock, ...hiddenFromPharm]),
        // 5, 6 & 7. Vehicles, Fuel, Maintenance
        vehicles: Array.isArray(window.vehicles) ? window.vehicles : A('pro_vehicles'),
        fuels: Array.isArray(window.fuels) ? window.fuels : A('pro_vehicle_fuel'),
        maint: Array.isArray(window.maint) ? window.maint : A('pro_vehicle_maintenance'),
        // 8. Rental properties, contracts, tenants, receipts, deductions & suite config
        rentalProperties: mergeRegisteredListForBackup(
          (Array.isArray(rpmPropsMem) && (rpmPropsMem.length > 0 || localStorage.getItem('pro_rental_properties_v1') === null)) ? rpmPropsMem : A('pro_rental_properties_v1'),
          collectRegisteredBucketForBackup(REGISTERED_PROPERTIES_STORAGE_KEY)
        ),
        rentalContracts: mergeRegisteredListForBackup(
          (rentalMem && Array.isArray(rentalMem.rentalContracts) && (rentalMem.rentalContracts.length > 0 || localStorage.getItem('pro_rental_contracts_v1') === null)) ? rentalMem.rentalContracts : A('pro_rental_contracts_v1'),
          collectRegisteredBucketForBackup(REGISTERED_CONTRACTS_STORAGE_KEY)
        ),
        rentalTenants: mergeTenantsForBackup(A('pro_rental_tenants_v1'), collectRegisteredTenantsForBackup()),
        rentalReceipts: mergeRegisteredListForBackup(
          A('pro_rental_receipts_v1'),
          collectRegisteredBucketForBackup(REGISTERED_RECEIPTS_STORAGE_KEY)
        ),
        rentalDepositDeductions: A('pro_rental_deposit_deductions_v1'),
        rentalSuiteConfig: O('pro_rental_suite_config_v1', null),
        // 9. Notifications and user settings
        rentalNotifications: (rentalMem && Array.isArray(rentalMem.rentalNotifications) && (rentalMem.rentalNotifications.length > 0 || localStorage.getItem('pro_rental_notifications_v1') === null)) ? rentalMem.rentalNotifications : A('pro_rental_notifications_v1'),
        rentalNotificationConfig: (rentalMem && rentalMem.rentalNotificationConfig && localStorage.getItem('pro_rental_notification_config_v1') === null) ? rentalMem.rentalNotificationConfig : O('pro_rental_notification_config_v1', {}),
        userSettings: {
          theme: localStorage.getItem('pro_theme') || 'system',
          autoSync: this.isAutoSync()
        }
      };
    },

    applyRemoteData: function(remoteVault) {
      if (isCloudSyncDemoMode()) return false;
      if (!remoteVault || typeof remoteVault !== 'object') return false;

      let changed = false;
      this._preservedPendingLocal = false;
      const isDiff = (a, b) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
      const hasPendingLocal = localStorage.getItem(DIRTY_KEY) === 'true';

      if (hasPendingLocal) {
        try { this.savePrePullLocalSnapshot('merge_with_pending_local', this.getVaultId()); } catch (_) {}
      }

      if (window.ForecasterStorageLifecycle) {
        if (Array.isArray(remoteVault.deletedTransactionIds) && typeof window.ForecasterStorageLifecycle.recordDeletedIds === 'function') {
          window.ForecasterStorageLifecycle.recordDeletedIds('txn', remoteVault.deletedTransactionIds);
        }
        if (Array.isArray(remoteVault.deletedTransferIds) && typeof window.ForecasterStorageLifecycle.recordDeletedIds === 'function') {
          window.ForecasterStorageLifecycle.recordDeletedIds('transfer', remoteVault.deletedTransferIds);
        }
      }

      const deletedTxnSet = new Set(
        window.ForecasterStorageLifecycle && typeof window.ForecasterStorageLifecycle.getDeletedIds === 'function'
          ? window.ForecasterStorageLifecycle.getDeletedIds('txn')
          : []
      );
      if (Array.isArray(remoteVault.deletedTransactionIds)) {
        remoteVault.deletedTransactionIds.forEach((did) => {
          if (did) deletedTxnSet.add(String(did));
        });
      }

      const deletedTransferSet = new Set(
        window.ForecasterStorageLifecycle && typeof window.ForecasterStorageLifecycle.getDeletedIds === 'function'
          ? window.ForecasterStorageLifecycle.getDeletedIds('transfer')
          : []
      );
      if (Array.isArray(remoteVault.deletedTransferIds)) {
        remoteVault.deletedTransferIds.forEach((did) => {
          if (did) deletedTransferSet.add(String(did));
        });
      }

      const mergePendingArray = (localArr, remoteArr, deletedIdSet = null) => {
        const isDeleted = (item) => Boolean(deletedIdSet && deletedIdSet.size > 0 && item && item.id && deletedIdSet.has(String(item.id)));
        const curList = (Array.isArray(localArr) ? localArr : []).filter((item) => !isDeleted(item));
        const remList = (Array.isArray(remoteArr) ? remoteArr : []).filter((item) => !isDeleted(item));
        if (!hasPendingLocal || curList.length === 0) return remList;
        const remoteMap = new Map();
        remList.forEach((item) => {
          if (item && item.id) remoteMap.set(String(item.id), item);
        });
        let merged = false;
        curList.forEach((localItem) => {
          if (!localItem || typeof localItem !== 'object') return;
          if (!localItem.id) {
            merged = true;
            return;
          }
          const id = String(localItem.id);
          const remoteItem = remoteMap.get(id);
          if (!remoteItem) {
            remoteMap.set(id, localItem);
            merged = true;
          } else {
            const lTs = Date.parse(localItem.updatedAt || localItem.createdAt || '') || 0;
            const rTs = Date.parse(remoteItem.updatedAt || remoteItem.createdAt || '') || 0;
            if (lTs >= rTs && isDiff(localItem, remoteItem)) {
              remoteMap.set(id, localItem);
              merged = true;
            }
          }
        });
        if (merged) {
          this._preservedPendingLocal = true;
          const result = Array.from(remoteMap.values());
          curList.forEach((localItem) => {
            if (localItem && typeof localItem === 'object' && !localItem.id) result.push(localItem);
          });
          return result;
        }
        return remList;
      };

      const mergePendingStorageList = (storageKey, remoteArr) => {
        if (!Array.isArray(remoteArr)) return;
        let curArr = [];
        try { curArr = JSON.parse(localStorage.getItem(storageKey) || '[]'); } catch (e) {}
        if (!Array.isArray(curArr)) curArr = [];
        const scrubbedRemote = scrubCloudStorageValue(remoteArr);
        const target = mergePendingArray(curArr, scrubbedRemote);
        if (isDiff(curArr, target)) {
          localStorage.setItem(storageKey, JSON.stringify(target));
          changed = true;
        }
      };

      // 1. Transactions - Preserve unsynced local additions/updates on dirty devices
      if (Array.isArray(remoteVault.transactions)) {
        let curTxns = Array.isArray(window.transactions) ? window.transactions : [];
        if (curTxns.length === 0) {
          try {
            const storedTxns = JSON.parse(localStorage.getItem('pro_transactions') || '[]');
            if (Array.isArray(storedTxns) && storedTxns.length > 0) curTxns = storedTxns;
          } catch (_) {}
        }
        const targetTxns = mergePendingArray(curTxns, remoteVault.transactions, deletedTxnSet);
        if (isDiff(window.transactions, targetTxns)) {
          window.transactions = targetTxns;
          localStorage.setItem('pro_transactions', JSON.stringify(window.transactions));
          changed = true;
        }
      }

      // 2. Payment Accounts (Protect unsynced local additions from accidental erasure)
      if (Array.isArray(remoteVault.accounts)) {
        let curAccounts = Array.isArray(window.accounts) ? window.accounts : [];
        if (curAccounts.length === 0) {
          try {
            const storedAcc = JSON.parse(localStorage.getItem('pro_accounts') || '[]');
            if (Array.isArray(storedAcc) && storedAcc.length > 0) curAccounts = storedAcc;
          } catch (_) {}
        }

        const rawTargetAccounts = mergePendingArray(curAccounts, remoteVault.accounts);
        const targetAccounts = rawTargetAccounts
          .map(a => (typeof window.normalizeAccountCycleFields === 'function' ? window.normalizeAccountCycleFields(a) : a));
        if (isDiff(window.accounts, targetAccounts)) {
          window.accounts = targetAccounts;
          localStorage.setItem('pro_accounts', JSON.stringify(window.accounts));
          changed = true;
        }
      }

      // 3. Account Transfers
      if (Array.isArray(remoteVault.accountTransfers)) {
        let curTransfers = Array.isArray(window.accountTransfers) ? window.accountTransfers : [];
        if (curTransfers.length === 0) {
          try {
            const storedTr = JSON.parse(localStorage.getItem('pro_account_transfers') || '[]');
            if (Array.isArray(storedTr) && storedTr.length > 0) curTransfers = storedTr;
          } catch (_) {}
        }
        const targetTransfers = mergePendingArray(curTransfers, remoteVault.accountTransfers, deletedTransferSet);
        if (isDiff(window.accountTransfers, targetTransfers)) {
          window.accountTransfers = targetTransfers;
          localStorage.setItem('pro_account_transfers', JSON.stringify(window.accountTransfers));
          changed = true;
        }
      }

      // 4. Budgets & Allocations
      if (remoteVault.budgetLimits && !hasPendingLocal && isDiff(window.budgetLimits, remoteVault.budgetLimits)) {
        window.budgetLimits = remoteVault.budgetLimits;
        localStorage.setItem('pro_budget_limits', JSON.stringify(window.budgetLimits));
        changed = true;
      }
      if (remoteVault.allocationsMode !== undefined && !hasPendingLocal && localStorage.getItem('pro_allocations_mode') !== remoteVault.allocationsMode) {
        localStorage.setItem('pro_allocations_mode', remoteVault.allocationsMode);
        changed = true;
      }
      if (remoteVault.allocationsMonth !== undefined && !hasPendingLocal && localStorage.getItem('pro_allocations_month') !== remoteVault.allocationsMonth) {
        localStorage.setItem('pro_allocations_month', remoteVault.allocationsMonth);
        changed = true;
      }
      if (Array.isArray(remoteVault.customCategories) && !hasPendingLocal) {
        let curCats = [];
        try { curCats = JSON.parse(localStorage.getItem('pro_custom_categories') || '[]'); } catch(e){}
        if (isDiff(curCats, remoteVault.customCategories)) {
          localStorage.setItem('pro_custom_categories', JSON.stringify(remoteVault.customCategories));
          changed = true;
        }
      }
      if (remoteVault.customSubcategories && (Array.isArray(remoteVault.customSubcategories) || typeof remoteVault.customSubcategories === 'object') && !hasPendingLocal) {
        let curSub = {};
        try {
          const parsedCur = JSON.parse(localStorage.getItem('pro_custom_subcategories') || '{}');
          curSub = (typeof window.normalizeCustomSubcategoriesMap === 'function')
            ? window.normalizeCustomSubcategoriesMap(parsedCur)
            : ((parsedCur && typeof parsedCur === 'object' && !Array.isArray(parsedCur)) ? parsedCur : {});
        } catch(e){}
        const remSub = (typeof window.normalizeCustomSubcategoriesMap === 'function')
          ? window.normalizeCustomSubcategoriesMap(remoteVault.customSubcategories)
          : (Array.isArray(remoteVault.customSubcategories) ? {} : remoteVault.customSubcategories);
        if (isDiff(curSub, remSub)) {
          window.customSubcategories = remSub;
          localStorage.setItem('pro_custom_subcategories', JSON.stringify(remSub));
          changed = true;
        }
      }
      if (Array.isArray(remoteVault.installmentPlans)) {
        const curPlans = Array.isArray(window.installmentPlans) ? window.installmentPlans : [];
        const planMap = new Map();
        remoteVault.installmentPlans.forEach(p => { if (p && p.id) planMap.set(String(p.id), p); });
        curPlans.forEach(lp => {
          if (!lp || !lp.id) return;
          const pid = String(lp.id);
          const rem = planMap.get(pid);
          if (!rem) {
            planMap.set(pid, lp);
          } else {
            const lTs = Date.parse(lp.updatedAt || lp.createdAt || '') || 0;
            const rTs = Date.parse(rem.updatedAt || rem.createdAt || '') || 0;
            if (hasPendingLocal ? lTs >= rTs : lTs > rTs) planMap.set(pid, lp);
          }
        });
        const targetPlans = Array.from(planMap.values());
        if (isDiff(window.installmentPlans, targetPlans)) {
          window.installmentPlans = targetPlans;
          localStorage.setItem('pro_installment_plans_v1', JSON.stringify(window.installmentPlans));
          changed = true;
        }
      }
      if (remoteVault.categoryIconOverrides && typeof remoteVault.categoryIconOverrides === 'object' && !hasPendingLocal) {
        let curOverrides = {};
        try { curOverrides = JSON.parse(localStorage.getItem('pro_category_icon_overrides_v1') || '{}'); } catch(e){}
        if (isDiff(curOverrides, remoteVault.categoryIconOverrides)) {
          window.categoryIconOverrides = remoteVault.categoryIconOverrides;
          localStorage.setItem('pro_category_icon_overrides_v1', JSON.stringify(remoteVault.categoryIconOverrides));
          changed = true;
        }
      }

      // 5. Stock, Pharmacy, Spare Parts & Hidden Items
      if (Array.isArray(remoteVault.stockData)) {
        const curStock = Array.isArray(window.stockData) ? window.stockData : [];
        const targetStock = mergePendingArray(curStock, remoteVault.stockData);
        if (isDiff(window.stockData, targetStock)) {
          window.stockData = targetStock;
          localStorage.setItem('pro_stock', JSON.stringify(window.stockData));
          changed = true;
        }
      }
      if (Array.isArray(remoteVault.pharmacyData)) {
        const curPharm = Array.isArray(window.pharmacyData) ? window.pharmacyData : [];
        const targetPharm = mergePendingArray(curPharm, remoteVault.pharmacyData);
        if (isDiff(window.pharmacyData, targetPharm)) {
          window.pharmacyData = targetPharm;
          localStorage.setItem('pro_pharmacy', JSON.stringify(window.pharmacyData));
          changed = true;
        }
      }
      if (Array.isArray(remoteVault.medicalCases)) {
        const curCases = Array.isArray(window.medicalCases) ? window.medicalCases : [];
        const targetCases = mergePendingArray(curCases, remoteVault.medicalCases);
        if (isDiff(window.medicalCases, targetCases)) {
          window.medicalCases = targetCases;
          localStorage.setItem('pro_medical_cases_v1', (window.ForecasterAttachmentStaging && window.ForecasterAttachmentStaging.casesToLocalJson) ? window.ForecasterAttachmentStaging.casesToLocalJson(window.medicalCases) : JSON.stringify(window.medicalCases));
          changed = true;
        }
      }
      if (Array.isArray(remoteVault.medicalDeductionLogs)) {
        const curLogs = Array.isArray(window.medicalDeductionLogs) ? window.medicalDeductionLogs : [];
        const targetLogs = mergePendingArray(curLogs, remoteVault.medicalDeductionLogs);
        if (isDiff(window.medicalDeductionLogs, targetLogs)) {
          window.medicalDeductionLogs = targetLogs;
          localStorage.setItem('pro_medical_deduction_logs_v1', JSON.stringify(window.medicalDeductionLogs));
          changed = true;
        }
      }
      if (Array.isArray(remoteVault.medicalFamilyMembers)) {
        const curFamily = Array.isArray(window.medicalFamilyMembers) ? window.medicalFamilyMembers : [];
        const targetFamily = mergePendingArray(curFamily, remoteVault.medicalFamilyMembers);
        if (isDiff(window.medicalFamilyMembers, targetFamily)) {
          window.medicalFamilyMembers = targetFamily;
          localStorage.setItem('pro_family_members_v1', JSON.stringify(window.medicalFamilyMembers));
          changed = true;
        }
      }
      mergePendingStorageList('pro_spare_parts', remoteVault.spareParts);
      mergePendingStorageList('pro_hidden_items', remoteVault.hiddenItems);

      // 6. Vehicles & Fleet
      mergePendingStorageList('pro_vehicles', remoteVault.vehicles);
      mergePendingStorageList('pro_vehicle_fuel', remoteVault.fuels);
      mergePendingStorageList('pro_vehicle_maintenance', remoteVault.maint);

      // 7. Rentals, Contracts, Tenants, Receipts & Suite Config
      mergePendingStorageList('pro_rental_properties_v1', remoteVault.rentalProperties);
      if (!this._skipPropertyHydrationInApplyRemote && Array.isArray(remoteVault.rentalProperties)) {
        hydrateRegisteredPropertiesAfterRestore(remoteVault.rentalProperties, 'merge');
      }
      mergePendingStorageList('pro_rental_contracts_v1', remoteVault.rentalContracts);
      if (!this._skipContractHydrationInApplyRemote && Array.isArray(remoteVault.rentalContracts)) {
        hydrateRegisteredContractsAfterRestore(remoteVault.rentalContracts, 'merge');
      }
      mergePendingStorageList('pro_rental_tenants_v1', remoteVault.rentalTenants);
      if (!this._skipTenantHydrationInApplyRemote && Array.isArray(remoteVault.rentalTenants)) {
        hydrateRegisteredTenantsAfterRestore(remoteVault.rentalTenants, 'merge');
      }
      mergePendingStorageList('pro_rental_receipts_v1', remoteVault.rentalReceipts);
      if (!this._skipReceiptHydrationInApplyRemote && Array.isArray(remoteVault.rentalReceipts)) {
        hydrateRegisteredReceiptsAfterRestore(remoteVault.rentalReceipts, 'merge');
      }
      mergePendingStorageList('pro_rental_deposit_deductions_v1', remoteVault.rentalDepositDeductions);
      mergePendingStorageList('pro_rental_notifications_v1', remoteVault.rentalNotifications);
      if (remoteVault.rentalNotificationConfig && !hasPendingLocal) {
        let curConfig = {};
        try { curConfig = JSON.parse(localStorage.getItem('pro_rental_notification_config_v1') || '{}'); } catch(e){}
        if (isDiff(curConfig, remoteVault.rentalNotificationConfig)) {
          localStorage.setItem('pro_rental_notification_config_v1', JSON.stringify(remoteVault.rentalNotificationConfig));
          changed = true;
        }
      }
      if (remoteVault.rentalSuiteConfig && typeof remoteVault.rentalSuiteConfig === 'object' && !hasPendingLocal) {
        let curSuiteCfg = null;
        try { curSuiteCfg = JSON.parse(localStorage.getItem('pro_rental_suite_config_v1') || 'null'); } catch(e){}
        if (isDiff(curSuiteCfg, remoteVault.rentalSuiteConfig)) {
          localStorage.setItem('pro_rental_suite_config_v1', JSON.stringify(remoteVault.rentalSuiteConfig));
          changed = true;
        }
      }
      if (remoteVault.profileUser && typeof remoteVault.profileUser === 'object' && !hasPendingLocal) {
        let curProfile = null;
        try { curProfile = JSON.parse(localStorage.getItem('forecaster_profile_user') || 'null'); } catch(e){}
        if (isDiff(curProfile, remoteVault.profileUser)) {
          localStorage.setItem('forecaster_profile_user', JSON.stringify(remoteVault.profileUser));
          changed = true;
        }
      }

      window._forecasterHydratedFromCloud = true;
      if (typeof window.hydrateRentalMemoryFromCloud === 'function') window.hydrateRentalMemoryFromCloud(remoteVault);
      if (typeof window.hydrateRpmMemoryFromCloud === 'function' && Array.isArray(remoteVault.rentalProperties)) window.hydrateRpmMemoryFromCloud(remoteVault.rentalProperties);

      if (changed) {
        this._isApplyingRemote = true;
        try {
          if (typeof window.loadIntegratedDatabases === 'function') window.loadIntegratedDatabases();
          if (typeof window.populateAccountSelects === 'function') window.populateAccountSelects();
          if (typeof window.loadVehicleDatabase === 'function') window.loadVehicleDatabase();
          if (typeof window.loadRentalDatabase === 'function') window.loadRentalDatabase();
          if (typeof window.rpmLoad === 'function') window.rpmLoad();
          if (typeof window.rpmRenderDropdown === 'function') window.rpmRenderDropdown();
          if (typeof window.applyPropertyRoleToBudgetBlueprints === 'function') window.applyPropertyRoleToBudgetBlueprints();
          if (typeof window.renderVehicleManagement === 'function') window.renderVehicleManagement();
          if (typeof window.renderAllViews === 'function') window.renderAllViews();
        } finally {
          this._isApplyingRemote = false;
        }
      }
      if (!this._preservedPendingLocal && !hasPendingLocal) {
        try { localStorage.removeItem(DIRTY_KEY); } catch (_) {}
        this._lastSyncError = null;
      }

      return changed;
    },

    exportBackup: async function(moduleFilter = 'all') {
      const vaultId = this.getVaultId();
      const token = (window.ForecasterAuth && typeof window.ForecasterAuth.getToken === 'function')
        ? window.ForecasterAuth.getToken()
        : (localStorage.getItem('forecaster_auth_token') || '');

      const headers = { 'Accept': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch(`/api/backup/export?vaultId=${encodeURIComponent(vaultId)}&module=${encodeURIComponent(moduleFilter)}`, {
        credentials: 'same-origin',
        headers
      });
      if (!res.ok) throw new Error(`Backup export failed with HTTP ${res.status}`);
      const data = await res.json();
      return data.backup;
    },

    validateBackup: async function(backupData) {
      const vaultId = this.getVaultId();
      const token = (window.ForecasterAuth && typeof window.ForecasterAuth.getToken === 'function')
        ? window.ForecasterAuth.getToken()
        : (localStorage.getItem('forecaster_auth_token') || '');

      const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch('/api/backup/validate', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify({ vaultId, backupData })
      });
      let data = null;
      try {
        data = await res.json();
      } catch (parseErr) {
        throw new Error(`Backup validation returned invalid response (HTTP ${res.status})`);
      }
      if (!res.ok) {
        throw new Error((data && data.error) ? data.error : `Backup validation failed with HTTP ${res.status}`);
      }
      return data;
    },

    restoreBackup: async function(backupData, mode = 'merge', selectedModules = ['all']) {
      const vaultId = this.getVaultId();
      const token = (window.ForecasterAuth && typeof window.ForecasterAuth.getToken === 'function')
        ? window.ForecasterAuth.getToken()
        : (localStorage.getItem('forecaster_auth_token') || '');

      const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch('/api/backup/restore', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify({ vaultId, backupData, mode, selectedModules })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      if (window.ForecasterStorageLifecycle) {
        const mods = Array.isArray(selectedModules) ? selectedModules : ['all'];
        const restoresFinancial = mods.includes('all') || mods.includes('financial');
        if (mode === 'replace' && restoresFinancial && typeof window.ForecasterStorageLifecycle.clearDeletedIds === 'function') {
          window.ForecasterStorageLifecycle.clearDeletedIds();
        } else if (backupData && typeof backupData === 'object' && typeof window.ForecasterStorageLifecycle.unmarkDeletedIds === 'function') {
          const fin = (backupData.modules && backupData.modules.financial) || {};
          const restoredTxns = (Array.isArray(fin.transactions) ? fin.transactions : (Array.isArray(backupData.transactions) ? backupData.transactions : []))
            .map((t) => t && t.id).filter(Boolean);
          const restoredTransfers = (Array.isArray(fin.transfers) ? fin.transfers : (Array.isArray(backupData.accountTransfers) ? backupData.accountTransfers : []))
            .map((t) => t && t.id).filter(Boolean);
          if (restoredTxns.length > 0) window.ForecasterStorageLifecycle.unmarkDeletedIds('txn', restoredTxns);
          if (restoredTransfers.length > 0) window.ForecasterStorageLifecycle.unmarkDeletedIds('transfer', restoredTransfers);
        }
      }

      // Re-hydrate local state from updated vault
      const mods = Array.isArray(selectedModules) ? selectedModules : ['all'];
      const restoresRentals = mods.includes('all') || mods.includes('rentals');
      if (data.vault) {
        if (typeof data.vault.revision === 'number') {
          revisionsByVault[vaultId] = data.vault.revision;
        }
        this._skipTenantHydrationInApplyRemote = true;
        this._skipPropertyHydrationInApplyRemote = true;
        this._skipContractHydrationInApplyRemote = true;
        this._skipReceiptHydrationInApplyRemote = true;
        try {
          this.applyRemoteData(data.vault);
        } finally {
          this._skipTenantHydrationInApplyRemote = false;
          this._skipPropertyHydrationInApplyRemote = false;
          this._skipContractHydrationInApplyRemote = false;
          this._skipReceiptHydrationInApplyRemote = false;
        }
      }
      if (!isCloudSyncDemoMode() && restoresRentals) {
        const restoredTenants = (data.vault && Array.isArray(data.vault.rentalTenants))
          ? data.vault.rentalTenants
          : (Array.isArray(backupData?.modules?.rentals?.tenants) ? backupData.modules.rentals.tenants : (Array.isArray(backupData?.rentalTenants) ? backupData.rentalTenants : []));
        hydrateRegisteredTenantsAfterRestore(restoredTenants, mode === 'replace' ? 'replace' : 'merge');

        const restoredProperties = (data.vault && Array.isArray(data.vault.rentalProperties))
          ? data.vault.rentalProperties
          : (Array.isArray(backupData?.modules?.rentals?.properties) ? backupData.modules.rentals.properties : (Array.isArray(backupData?.rentalProperties) ? backupData.rentalProperties : []));
        hydrateRegisteredPropertiesAfterRestore(restoredProperties, mode === 'replace' ? 'replace' : 'merge');

        const restoredContracts = (data.vault && Array.isArray(data.vault.rentalContracts))
          ? data.vault.rentalContracts
          : (Array.isArray(backupData?.modules?.rentals?.contracts) ? backupData.modules.rentals.contracts : (Array.isArray(backupData?.rentalContracts) ? backupData.rentalContracts : []));
        hydrateRegisteredContractsAfterRestore(restoredContracts, mode === 'replace' ? 'replace' : 'merge');

        const restoredReceipts = (data.vault && Array.isArray(data.vault.rentalReceipts))
          ? data.vault.rentalReceipts
          : (Array.isArray(backupData?.modules?.rentals?.receipts) ? backupData.modules.rentals.receipts : (Array.isArray(backupData?.rentalReceipts) ? backupData.rentalReceipts : []));
        hydrateRegisteredReceiptsAfterRestore(restoredReceipts, mode === 'replace' ? 'replace' : 'merge');
      }
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.restoreBackupToSupabase === 'function') {
        await window.ForecasterSupabase.restoreBackupToSupabase(backupData, mode, selectedModules);
      }
      return data;
    },

    syncNow: async function(showFeedback = false) {
      if (isCloudSyncDemoMode()) {
        this.updateUI(false);
        return false;
      }
      const token = (window.ForecasterAuth && typeof window.ForecasterAuth.getToken === 'function')
        ? window.ForecasterAuth.getToken()
        : (localStorage.getItem('forecaster_auth_token') || '');
      const hasSession = Boolean(token || (window.ForecasterAuth && typeof window.ForecasterAuth.isLoggedIn === 'function' && window.ForecasterAuth.isLoggedIn()));
      const role = (window.ForecasterAuth && typeof window.ForecasterAuth.getRole === 'function')
        ? window.ForecasterAuth.getRole()
        : null;

      if (!hasSession) {
        this._lastSyncError = 'Not signed in — data is saved in this browser only.';
        this.updateUI(false);
        if (showFeedback && typeof window.triggerToast === 'function') {
          window.triggerToast('Sign in to sync your data to the cloud (currently saved locally only).', 'info');
        }
        return false;
      }
      if (role === 'viewer') {
        if (showFeedback && typeof window.triggerToast === 'function') {
          window.triggerToast('Read-only Viewer accounts cannot push changes to Cloud Sync.', 'info');
        }
        return false;
      }

      if (isSyncing) return false;
      isSyncing = true;
      this.updateUI(true);

      const vaultId = this.getVaultId();

      try {
        if (this.isSupabaseUser()) {
          const authUser = (window.ForecasterAuth && typeof window.ForecasterAuth.getUser === 'function')
            ? window.ForecasterAuth.getUser()
            : null;
          if (authUser && authUser.hasWorkspaceMembership === false) {
            this._lastSyncError = 'Cloud Sync Blocked (Local Saved): Platform authority does not grant active workspace membership.';
            if (showFeedback && typeof window.triggerToast === 'function') {
              window.triggerToast(this._lastSyncError, 'info');
            }
            return false;
          }
          if (window.ForecasterAttachmentStaging && typeof window.ForecasterAttachmentStaging.flushPending === 'function') {
            try { await window.ForecasterAttachmentStaging.flushPending(); } catch (_) {}
          }
          const changeSeqAtStart = this._changeSeq || 0;
          const syncStartedAt = Date.now();
          if (typeof window.ForecasterSupabase.syncWorkspaceToSupabase === 'function') {
            const sbRes = await window.ForecasterSupabase.syncWorkspaceToSupabase();
            if (!sbRes || sbRes.ok !== true) {
              this._lastSyncError = (sbRes && sbRes.error) || 'Cloud Sync Blocked (Local Saved): Active workspace membership required.';
              if (window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.markAllPendingFailed === 'function') {
                window.ForecasterSyncQueue.markAllPendingFailed('SUPABASE_BLOCKED');
              }
              if (showFeedback && typeof window.triggerToast === 'function') {
                window.triggerToast(this._lastSyncError, 'info');
              }
              return false;
            }
          }
          localStorage.setItem(LAST_SYNC_KEY, new Date().toISOString());
          const noNewEditsDuringSync = (this._changeSeq || 0) === changeSeqAtStart;
          if (window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.markSyncedBefore === 'function') {
            window.ForecasterSyncQueue.markSyncedBefore(syncStartedAt);
          }
          if (noNewEditsDuringSync) {
            try { localStorage.removeItem(DIRTY_KEY); } catch (_) {}
          } else {
            setTimeout(() => this.syncNow(false), 1500);
          }
          this._lastSyncError = null;
          if (typeof window.ForecasterSupabase.disableOfflineMode === 'function') {
            window.ForecasterSupabase.disableOfflineMode();
          }
          if (noNewEditsDuringSync && window.ForecasterStorageLifecycle) {
            if (typeof window.ForecasterStorageLifecycle.clearPendingReversals === 'function') {
              window.ForecasterStorageLifecycle.clearPendingReversals();
            }
            if (typeof window.ForecasterStorageLifecycle.pruneSyncedLocalStorage === 'function') {
              window.ForecasterStorageLifecycle.pruneSyncedLocalStorage({ confirmed: true, source: 'supabase_sync' });
            }
          }
          if (showFeedback && typeof window.triggerToast === 'function') {
            window.triggerToast('Supabase cloud sync complete!', 'success');
          }
          return true;
        }

        // Step 0: upload staged/pending attachment binaries first so the vault JSON carries cloud references only
        if (window.ForecasterAttachmentStaging && typeof window.ForecasterAttachmentStaging.flushPending === 'function') {
          try { await window.ForecasterAttachmentStaging.flushPending(); } catch (_) {}
        }
        const legacyChangeSeqAtStart = this._changeSeq || 0;
        const legacySyncStartedAt = Date.now();

        // Step 1: Build RBAC-safe payload from local state to push/merge
        const fullLocal = this.getLocalData();
        let syncPayload = fullLocal;
        if (role === 'member' || role === 'contributor') {
          // Member role can push operational records only; omit owner/manager-restricted config fields so valid changes aren't rejected with 403
          syncPayload = {
            transactions: fullLocal.transactions,
            accountTransfers: fullLocal.accountTransfers,
            deletedTransactionIds: fullLocal.deletedTransactionIds,
            deletedTransferIds: fullLocal.deletedTransferIds,
            stockData: fullLocal.stockData,
            pharmacyData: fullLocal.pharmacyData,
            medicalCases: fullLocal.medicalCases,
            medicalDeductionLogs: fullLocal.medicalDeductionLogs,
            spareParts: fullLocal.spareParts,
            hiddenItems: fullLocal.hiddenItems,
            vehicles: fullLocal.vehicles,
            fuels: fullLocal.fuels,
            maint: fullLocal.maint
          };
        } else if (role === 'manager') {
          const { userSettings, profileUser, ...managerAllowed } = fullLocal;
          syncPayload = managerAllowed;
        }

        if (typeof revisionsByVault[vaultId] === 'number') {
          syncPayload = { ...syncPayload, baseRevision: revisionsByVault[vaultId] };
        }

        const headers = {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        };
        if (token) headers['Authorization'] = `Bearer ${token}`;

        const res = await fetch(`/api/cloud-sync/vault/${encodeURIComponent(vaultId)}`, {
          method: 'POST',
          credentials: 'same-origin',
          headers,
          body: JSON.stringify(syncPayload)
        });

        if (res.status === 409) {
          const conflictBody = await res.json().catch(() => ({}));
          if (conflictBody && typeof conflictBody.currentRevision === 'number') {
            revisionsByVault[vaultId] = conflictBody.currentRevision;
          }
          const hadPendingBeforePull = localStorage.getItem(DIRTY_KEY) === 'true';
          await this.pullVault(vaultId, false);
          if (hadPendingBeforePull) {
            try { localStorage.setItem(DIRTY_KEY, 'true'); } catch (_) {}
          }
          this._lastSyncError = conflictBody?.error || 'Newer cloud revision pulled to prevent overwrite.';
          if (window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.markAllPendingFailed === 'function') {
            window.ForecasterSyncQueue.markAllPendingFailed('HTTP_409_CONFLICT');
          }
          if (showFeedback && typeof window.triggerToast === 'function') {
            window.triggerToast('Cloud had a newer revision; merged latest data safely before syncing.', 'info');
          }
          return false;
        }

        if (!res.ok) {
          let errMsg = `HTTP ${res.status}`;
          try {
            const errJson = await res.json();
            if (errJson && errJson.error) errMsg = errJson.error;
          } catch (_) {}
          throw new Error(errMsg);
        }

        const data = await res.json();
        if (data && data.ok && data.vault) {
          if (typeof data.vault.revision === 'number') {
            revisionsByVault[vaultId] = data.vault.revision;
          }
          this.applyRemoteData(data.vault);
          const syncTime = new Date().toISOString();
          localStorage.setItem(LAST_SYNC_KEY, syncTime);
          const legacyNoNewEdits = (this._changeSeq || 0) === legacyChangeSeqAtStart;
          if (window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.markSyncedBefore === 'function') {
            window.ForecasterSyncQueue.markSyncedBefore(legacySyncStartedAt);
          }
          if (legacyNoNewEdits) {
            try { localStorage.removeItem(DIRTY_KEY); } catch (_) {}
          } else {
            // Edits landed while the push was in flight: keep them flagged pending and re-sync
            try { localStorage.setItem(DIRTY_KEY, 'true'); } catch (_) {}
            setTimeout(() => this.syncNow(false), 1500);
          }
          this._lastSyncError = null;

          if (window.ForecasterSupabase && typeof window.ForecasterSupabase.syncWorkspaceToSupabase === 'function') {
            window.ForecasterSupabase.syncWorkspaceToSupabase();
          }

          if (legacyNoNewEdits && !this._preservedPendingLocal && !this.getUploadError() && window.ForecasterStorageLifecycle) {
            if (typeof window.ForecasterStorageLifecycle.clearPendingReversals === 'function') {
              window.ForecasterStorageLifecycle.clearPendingReversals();
            }
            if (typeof window.ForecasterStorageLifecycle.pruneSyncedLocalStorage === 'function') {
              window.ForecasterStorageLifecycle.pruneSyncedLocalStorage({ confirmed: true, source: 'cloud_sync_push' });
            }
          }

          if (showFeedback && typeof window.triggerToast === 'function') {
            window.triggerToast(`Cloud sync complete! (${data.transactionCount || 0} txns, ${data.accountCount || 0} accounts)`, 'success');
          }
          return true;
        }
        return false;
      } catch (err) {
        this._lastSyncError = err?.message || 'Cloud sync failed.';
        if (window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.markAllPendingFailed === 'function') {
          const m = String(err?.message || '').match(/HTTP\s+(\d+)/i);
          window.ForecasterSyncQueue.markAllPendingFailed(m ? `HTTP_${m[1]}` : 'SYNC_FAILED');
        }
        console.warn('[Forecaster CloudSync] Background sync notice:', err?.name || 'BACKGROUND_SYNC_WARN');
        const now = Date.now();
        const isAuthOrPermError = /401|403|forbidden|session|auth/i.test(String(err?.message || ''));
        if (showFeedback && typeof window.triggerToast === 'function') {
          window.triggerToast(`Cloud sync issue (saved locally): ${err.message}`, 'error');
        } else if (isAuthOrPermError && (!this._lastSyncErrorToastAt || (now - this._lastSyncErrorToastAt) > 45000)) {
          this._lastSyncErrorToastAt = now;
          if (typeof window.triggerToast === 'function') {
            window.triggerToast(`Saved locally only — cloud sync blocked: ${err.message}`, 'info');
          }
        }
        return false;
      } finally {
        isSyncing = false;
        this.updateUI(false);
      }
    },

    notifyDataChanged: function() {
      // Prevent loopback cascade or Demo Mode persistence/network calls
      if (this._isApplyingRemote || isCloudSyncDemoMode()) return;
      this._changeSeq = (this._changeSeq || 0) + 1;
      try { localStorage.setItem(DIRTY_KEY, 'true'); } catch (_) {}
      this.updateUI(false);
      if (!this.isAutoSync()) return;
      if (this._debounceTimer) clearTimeout(this._debounceTimer);
      this._debounceTimer = setTimeout(() => {
        this.syncNow(false);
      }, 1500);
    },

    queueSync: function() {
      return this.notifyDataChanged();
    },

    updateUI: function(syncing = false) {
      const vaultId = this.getVaultId();
      const lastSync = localStorage.getItem(LAST_SYNC_KEY);
      const isAuto = this.isAutoSync();
      const token = (window.ForecasterAuth && typeof window.ForecasterAuth.getToken === 'function')
        ? window.ForecasterAuth.getToken()
        : (localStorage.getItem('forecaster_auth_token') || '');
      const hasSession = Boolean(token || (window.ForecasterAuth && typeof window.ForecasterAuth.isLoggedIn === 'function' && window.ForecasterAuth.isLoggedIn()));
      const role = (window.ForecasterAuth && typeof window.ForecasterAuth.getRole === 'function')
        ? window.ForecasterAuth.getRole()
        : null;
      const hasPending = localStorage.getItem(DIRTY_KEY) === 'true';
      const authUserObj = (window.ForecasterAuth && typeof window.ForecasterAuth.getUser === 'function')
        ? window.ForecasterAuth.getUser()
        : null;
      const isWorkspaceBlocked = Boolean(
        hasSession &&
        authUserObj &&
        authUserObj.authProvider === 'supabase' &&
        authUserObj.hasWorkspaceMembership === false
      );
      const effectiveSyncError = this.getSyncError() || (
        isWorkspaceBlocked
          ? 'Cloud Sync Blocked (Local Saved): Platform authority does not grant active workspace membership.'
          : null
      );

      // 1. Header Cloud Status Pill
      const headerBadge = document.getElementById('header-cloud-sync-pill');
      if (headerBadge) {
        if (syncing) {
          headerBadge.innerHTML = `<span class="inline-block w-2 h-2 rounded-full bg-blue-500 animate-ping mr-1.5"></span><span class="text-blue-600 dark:text-blue-400 font-bold">Syncing...</span>`;
          headerBadge.removeAttribute('title');
        } else if (!hasSession) {
          headerBadge.innerHTML = `<span class="inline-block w-2 h-2 rounded-full bg-amber-500 mr-1.5"></span><span class="text-amber-700 dark:text-amber-400 font-semibold">Local Only</span> <span class="text-slate-400 text-[10px]">(Sign in to sync)</span>`;
          headerBadge.title = 'Changes are stored only in this browser until you sign in.';
        } else if (effectiveSyncError) {
          const isBlocked = /blocked|membership/i.test(String(effectiveSyncError));
          headerBadge.innerHTML = `<span class="inline-block w-2 h-2 rounded-full bg-rose-500 mr-1.5"></span><span class="text-rose-600 dark:text-rose-400 font-semibold">${isBlocked ? 'Cloud Sync Blocked' : 'Sync Issue'}</span> <span class="text-slate-400 text-[10px]">(Local saved)</span>`;
          headerBadge.title = String(effectiveSyncError);
        } else if (role === 'viewer') {
          headerBadge.innerHTML = `<span class="inline-block w-2 h-2 rounded-full bg-purple-500 mr-1.5"></span><span class="text-purple-700 dark:text-purple-300 font-semibold">Read-Only</span> <span class="text-slate-400 text-[10px]">(${formatTimeAgo(lastSync)})</span>`;
          headerBadge.removeAttribute('title');
        } else if (hasPending || !lastSync) {
          headerBadge.innerHTML = `<span class="inline-block w-2 h-2 rounded-full bg-amber-500 animate-pulse mr-1.5"></span><span class="text-amber-700 dark:text-amber-400 font-semibold">Sync Pending</span> <span class="text-slate-400 text-[10px]">(${formatTimeAgo(lastSync)})</span>`;
          headerBadge.removeAttribute('title');
        } else {
          headerBadge.innerHTML = `<span class="inline-block w-2 h-2 rounded-full bg-emerald-500 mr-1.5"></span><span class="text-slate-700 dark:text-slate-300 font-semibold">Cloud Synced</span> <span class="text-slate-400 text-[10px]">(${formatTimeAgo(lastSync)})</span>`;
          headerBadge.removeAttribute('title');
        }
      }

      this._isSyncing = Boolean(syncing);
      if (typeof window !== 'undefined' && typeof window.updateHeaderSyncStatusPill === 'function') {
        window.updateHeaderSyncStatusPill(Boolean(syncing));
      }

      // 2. Database Sync Card UI in Reports & Backups
      const statusBadge = document.getElementById('cloud-sync-status-badge');
      if (statusBadge) {
        if (syncing) {
          statusBadge.className = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200';
          statusBadge.innerHTML = '<span class="w-2 h-2 rounded-full bg-blue-500 animate-ping"></span> Syncing with Cloud Database...';
        } else if (!hasSession) {
          statusBadge.className = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800';
          statusBadge.innerHTML = '<span class="w-2 h-2 rounded-full bg-amber-500"></span> Local Browser Only (Sign In to Cloud Sync)';
        } else if (effectiveSyncError) {
          statusBadge.className = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800';
          statusBadge.innerHTML = `<span class="w-2 h-2 rounded-full bg-rose-500"></span> ${/blocked|membership/i.test(String(effectiveSyncError)) ? 'Cloud Sync Blocked' : 'Sync Issue'} (Local Saved)`;
        } else if (role === 'viewer') {
          statusBadge.className = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-purple-50 text-purple-700 border border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800';
          statusBadge.innerHTML = '<span class="w-2 h-2 rounded-full bg-purple-500"></span> Read-Only Cloud View (Local Saved)';
        } else if (hasPending || !lastSync) {
          statusBadge.className = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800';
          statusBadge.innerHTML = '<span class="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span> Local Changes Pending Sync';
        } else {
          statusBadge.className = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';
          statusBadge.innerHTML = '<span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span> Cloud Database Connected';
        }
      }

      const lastSyncEl = document.getElementById('cloud-sync-last-time');
      if (lastSyncEl) {
        lastSyncEl.textContent = formatTimeAgo(lastSync);
      }

      const vaultInput = document.getElementById('cloud-sync-vault-input');
      if (vaultInput && document.activeElement !== vaultInput) {
        vaultInput.value = vaultId;
      }

      const txnCountEl = document.getElementById('cloud-sync-txn-count');
      if (txnCountEl) {
        const count = Array.isArray(window.transactions) ? window.transactions.length : 0;
        txnCountEl.textContent = `${count} transactions cross-device`;
      }

      const autoSyncCheck = document.getElementById('cloud-sync-autosync-toggle');
      if (autoSyncCheck) {
        autoSyncCheck.checked = isAuto;
      }

      const recoverBtn = document.getElementById('cloud-sync-recover-snapshot-btn');
      if (recoverBtn) {
        const snap = this.getPrePullLocalSnapshot();
        recoverBtn.classList.toggle('hidden', !snap);
        if (snap && snap.capturedAt) {
          recoverBtn.title = `Restore pre-pull local snapshot from ${new Date(snap.capturedAt).toLocaleString()}`;
        }
      }

      if (typeof window !== 'undefined' && window.ForecasterStorageUI && typeof window.ForecasterStorageUI.scheduleRefresh === 'function') {
        window.ForecasterStorageUI.scheduleRefresh();
      }
    },

    scheduleAutoSync: function() {
      if (autoSyncTimer) clearInterval(autoSyncTimer);
      if (!this.isAutoSync()) return;

      // Sync every 30 seconds
      autoSyncTimer = setInterval(() => {
        this.syncNow(false);
      }, 30000);
    },

    restoreHistory: async function(showFeedback = true, options = {}) {
      if (isCloudSyncDemoMode()) return false;
      try {
        const token = (window.ForecasterAuth && typeof window.ForecasterAuth.getToken === 'function')
          ? window.ForecasterAuth.getToken()
          : (localStorage.getItem('forecaster_auth_token') || '');
        const hasSession = Boolean(token || (window.ForecasterAuth && typeof window.ForecasterAuth.isLoggedIn === 'function' && window.ForecasterAuth.isLoggedIn()));

        if (!hasSession) {
          this._lastPullError = 'Authentication required to pull cloud snapshots.';
          if (showFeedback && typeof window.triggerToast === 'function') {
            window.triggerToast(this._lastPullError, 'error');
          }
          return false;
        }

        const vaultId = ((options && options.vaultId) || this.getVaultId()).trim().toLowerCase();
        const localData = this.getLocalData();
        const localTxnCount = Array.isArray(localData.transactions) ? localData.transactions.length : 0;

        if (!(options && options.skipConfirm) && typeof window !== 'undefined' && typeof window.confirm === 'function') {
          const confirmed = window.confirm(
            `Pull cloud snapshot from vault "${vaultId}" and replace your current local workspace data?\n\n` +
            `A recoverable local snapshot of your current workspace (${localTxnCount} local transaction${localTxnCount === 1 ? '' : 's'}) will be saved automatically before overwriting.\n\n` +
            `Click OK to pull snapshot, or Cancel to keep your local data.`
          );
          if (!confirmed) {
            if (showFeedback && typeof window.triggerToast === 'function') {
              window.triggerToast('Cloud snapshot pull cancelled. Local data was preserved.', 'info');
            }
            return false;
          }
        }

        const pulled = await this.pullVault(vaultId, true);
        if (!pulled) {
          if (showFeedback && typeof window.triggerToast === 'function') {
            window.triggerToast(`Unable to pull cloud snapshot: ${this._lastPullError || 'Check connection or permissions.'}`, 'error');
          }
          return false;
        }

        if (showFeedback && typeof window.triggerToast === 'function') {
          window.triggerToast(`Cloud snapshot pulled for "${vaultId}". A recoverable pre-pull local snapshot was saved.`, 'success');
        }
        return true;
      } catch (err) {
        this._lastPullError = err?.message || 'Unable to restore cloud snapshot.';
        console.warn('[Forecaster CloudSync] restoreHistory notice:', err?.name || 'RESTORE_HISTORY_WARN');
        if (showFeedback && typeof window.triggerToast === 'function') {
          window.triggerToast('Unable to pull cloud snapshot. Check connection.', 'error');
        }
        return false;
      }
    },

    init: function() {
      if (typeof window.cleanDemoDataIfNonDemo === 'function') {
        window.cleanDemoDataIfNonDemo();
      }
      this.updateUI(false);
      // Startup sync: pull latest cloud vault first when there are no unsynced local changes so stale/empty browser storage never overwrites newer cloud records
      setTimeout(async () => {
        if (isCloudSyncDemoMode()) {
          this.updateUI(false);
          return;
        }
        const token = (window.ForecasterAuth && typeof window.ForecasterAuth.getToken === 'function')
          ? window.ForecasterAuth.getToken()
          : (localStorage.getItem('forecaster_auth_token') || '');
        const hasSession = Boolean(token || (window.ForecasterAuth && typeof window.ForecasterAuth.isLoggedIn === 'function' && window.ForecasterAuth.isLoggedIn()));
        if (!hasSession) {
          this.updateUI(false);
          return;
        }
        const hasPendingLocal = localStorage.getItem(DIRTY_KEY) === 'true';
        const hasPriorSync = Boolean(localStorage.getItem(LAST_SYNC_KEY));
        const localData = this.getLocalData();
        const isLocalEmpty =
          (!localData.accounts || localData.accounts.length === 0) &&
          (!localData.accountTransfers || localData.accountTransfers.length === 0) &&
          (!localData.transactions || localData.transactions.length === 0) &&
          (!localData.vehicles || localData.vehicles.length === 0) &&
          (!localData.fuels || localData.fuels.length === 0) &&
          (!localData.maint || localData.maint.length === 0) &&
          (!localData.rentalContracts || localData.rentalContracts.length === 0) &&
          (!localData.stockData || localData.stockData.length === 0) &&
          (!localData.pharmacyData || localData.pharmacyData.length === 0);

        if (!hasPendingLocal && (this.isSupabaseUser() || hasPriorSync || isLocalEmpty)) {
          await this.pullVault(this.getVaultId(), false);
        } else {
          await this.syncNow(false);
        }
      }, 800);
      this.scheduleAutoSync();
    }
  };

  const _pendingReversals = {
    case: new Set(),
    medlog: new Set(),
    pharmacy: new Set(),
    stock: new Set(),
    maint: new Set(),
    txn: new Set(),
    transfer: new Set(),
    rental: new Set()
  };

  function _normalizeTombstoneKind(kind) {
    const raw = String(kind || '').trim().toLowerCase();
    if (raw === 'transfer' || raw === 'transfers') return 'transfer';
    if (raw === 'txn' || raw === 'transaction' || raw === 'transactions') return 'txn';
    return '';
  }

  function _readDeletedTombstones() {
    if (isCloudSyncDemoMode()) {
      return {
        txn: Array.from(_demoDeletedTombstones.txn),
        transfer: Array.from(_demoDeletedTombstones.transfer)
      };
    }
    try {
      const parsed = JSON.parse(localStorage.getItem(DELETED_TOMBSTONES_KEY) || '{}');
      return {
        txn: Array.isArray(parsed.txn) ? parsed.txn.map(String).filter(Boolean).slice(-MAX_DELETED_TOMBSTONES) : [],
        transfer: Array.isArray(parsed.transfer) ? parsed.transfer.map(String).filter(Boolean).slice(-MAX_DELETED_TOMBSTONES) : []
      };
    } catch (_) {
      return { txn: [], transfer: [] };
    }
  }

  function _writeDeletedTombstones(data) {
    if (isCloudSyncDemoMode()) {
      _demoDeletedTombstones.txn = new Set(Array.isArray(data.txn) ? data.txn.map(String).filter(Boolean) : []);
      _demoDeletedTombstones.transfer = new Set(Array.isArray(data.transfer) ? data.transfer.map(String).filter(Boolean) : []);
      return true;
    }
    const payload = {
      txn: Array.from(new Set((Array.isArray(data.txn) ? data.txn : []).map(String).filter(Boolean))).slice(-MAX_DELETED_TOMBSTONES),
      transfer: Array.from(new Set((Array.isArray(data.transfer) ? data.transfer : []).map(String).filter(Boolean))).slice(-MAX_DELETED_TOMBSTONES)
    };
    if (payload.txn.length === 0 && payload.transfer.length === 0) {
      try { localStorage.removeItem(DELETED_TOMBSTONES_KEY); } catch (_) {}
      return true;
    }
    try {
      localStorage.setItem(DELETED_TOMBSTONES_KEY, JSON.stringify(payload));
      return true;
    } catch (_) {
      return false;
    }
  }

  function _readInputVal(id) {
    try {
      if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return '';
      const el = document.getElementById(id);
      return el && typeof el.value === 'string' ? el.value.trim() : '';
    } catch (_) {
      return '';
    }
  }

  function _isPreviewOpen() {
    try {
      if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return false;
      const pane = document.getElementById('meddocs-preview-pane');
      const modal = document.getElementById('medical-documents-modal');
      const modalOpen = Boolean(modal && !modal.classList.contains('hidden') && (!modal.style || modal.style.display !== 'none'));
      const paneOpen = Boolean(pane && !pane.classList.contains('hidden'));
      return modalOpen || paneOpen;
    } catch (_) {
      return false;
    }
  }

  function _isPendingRecordStatus(rec) {
    if (!rec || typeof rec !== 'object') return false;
    if (rec.pendingSync === true || rec.syncPending === true || rec.localOnly === true || rec.syncFailed === true || rec.offline === true) {
      return true;
    }
    const st = String(rec.syncStatus || rec._syncStatus || '').trim().toLowerCase();
    return st === 'pending' || st === 'failed' || st === 'retry' || st === 'queued' || st === 'offline';
  }

  function _safeLifecyclePersist(key, val) {
    if (typeof window !== 'undefined' && typeof window.safePersistLocalKey === 'function') {
      return window.safePersistLocalKey(key, val);
    }
    try {
      localStorage.setItem(key, val);
      return true;
    } catch (_) {
      return false;
    }
  }

  function _safeReadJsonArray(key, memFallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
      }
    } catch (_) {}
    return Array.isArray(memFallback) ? memFallback : [];
  }

  function _stripConfirmedCaseAttachments(caseObj, protectedAttId, protectedCaseIds, protectedAttIds) {
    if (!caseObj || typeof caseObj !== 'object') return caseObj;
    const isCaseProtected = protectedCaseIds.has(String(caseObj.id || ''));
    const clone = JSON.parse(JSON.stringify(caseObj));
    const cleanAtt = (att) => {
      if (!att || typeof att !== 'object') return att;
      const attId = String(att.docId || att.id || '');
      const keepPayload = _isPendingRecordStatus(att) ||
        att.stagedIn === 'idb' ||
        (protectedAttId && attId === protectedAttId) ||
        Boolean(protectedAttIds && protectedAttIds.has(attId));
      if (!keepPayload) {
        if ('dataUrl' in att) delete att.dataUrl;
        if ('thumbnailDataUrl' in att) delete att.thumbnailDataUrl;
        att.storagePruned = true;
      }
      return att;
    };
    if (Array.isArray(clone.attachments)) {
      clone.attachments = clone.attachments.map(cleanAtt);
    }
    if (Array.isArray(clone.visits)) {
      clone.visits = clone.visits.map((v) => {
        if (!v || typeof v !== 'object') return v;
        if (Array.isArray(v.attachments)) v.attachments = v.attachments.map(cleanAtt);
        return v;
      });
    }
    if (!isCaseProtected) return clone;
    return clone;
  }

  window.ForecasterStorageLifecycle = {
    markPendingReversal: function(kind, id) {
      if (!kind || !id) return;
      const bucket = _pendingReversals[String(kind)];
      if (bucket) bucket.add(String(id));
    },

    clearPendingReversals: function(kind) {
      if (kind && _pendingReversals[String(kind)]) {
        _pendingReversals[String(kind)].clear();
        return;
      }
      Object.keys(_pendingReversals).forEach((k) => _pendingReversals[k].clear());
    },

    hasPendingReversal: function(kind, id) {
      if (!kind) {
        return Object.keys(_pendingReversals).some((k) => _pendingReversals[k].size > 0);
      }
      const bucket = _pendingReversals[String(kind)];
      if (!bucket) return false;
      return id ? bucket.has(String(id)) : bucket.size > 0;
    },

    getPendingReversals: function() {
      const out = {};
      Object.keys(_pendingReversals).forEach((k) => {
        out[k] = Array.from(_pendingReversals[k]);
      });
      return out;
    },

    recordDeletedId: function(kind, id) {
      return this.recordDeletedIds(kind, [id]);
    },

    recordDeletedIds: function(kind, ids) {
      const k = _normalizeTombstoneKind(kind);
      if (!k || !Array.isArray(ids) || ids.length === 0) return;
      const store = _readDeletedTombstones();
      const merged = new Set(store[k]);
      ids.forEach((id) => {
        if (id !== null && id !== undefined && String(id).trim()) {
          merged.add(String(id).trim());
        }
      });
      store[k] = Array.from(merged);
      _writeDeletedTombstones(store);
    },

    getDeletedIds: function(kind) {
      const k = _normalizeTombstoneKind(kind);
      if (!k) return new Set();
      const store = _readDeletedTombstones();
      return new Set(store[k]);
    },

    unmarkDeletedIds: function(kind, ids) {
      const k = _normalizeTombstoneKind(kind);
      if (!k || !Array.isArray(ids) || ids.length === 0) return;
      const removeSet = new Set(ids.map((id) => String(id || '').trim()).filter(Boolean));
      if (removeSet.size === 0) return;
      const store = _readDeletedTombstones();
      store[k] = store[k].filter((id) => !removeSet.has(id));
      _writeDeletedTombstones(store);
    },

    clearDeletedIds: function(kind) {
      if (kind) {
        const k = _normalizeTombstoneKind(kind);
        if (!k) return;
        const store = _readDeletedTombstones();
        store[k] = [];
        _writeDeletedTombstones(store);
        return;
      }
      _writeDeletedTombstones({ txn: [], transfer: [] });
    },

    // Per-module view of what is still unsynchronized (flags, dirty state, reversals, staged binaries, sync queue)
    getPendingSummary: function() {
      const countPending = (key, mem) => _safeReadJsonArray(key, mem).filter((i) => i && typeof i === 'object' && _isPendingRecordStatus(i)).length;
      const reversals = this.getPendingReversals();
      const qCounts = (window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.getModuleCounts === 'function')
        ? window.ForecasterSyncQueue.getModuleCounts()
        : {};
      let dirty = false;
      try { dirty = localStorage.getItem(DIRTY_KEY) === 'true'; } catch (_) {}
      return {
        dirty,
        medical: countPending('pro_medical_cases_v1', window.medicalCases) + (reversals.case || []).length + Number(qCounts.medical?.active || 0),
        pendingAttachments: ((window.ForecasterAttachmentStaging && typeof window.ForecasterAttachmentStaging.getPendingAttachmentCount === 'function')
          ? window.ForecasterAttachmentStaging.getPendingAttachmentCount() : 0) + Number(qCounts.attachments?.active || 0),
        inventory: countPending('pro_stock', window.stockData) + countPending('pro_pharmacy', window.pharmacyData) + countPending('pro_spare_parts', null) + (reversals.stock || []).length + (reversals.pharmacy || []).length + Number(qCounts.pharmacy_stock?.active || 0),
        vehicles: countPending('pro_vehicles', window.vehicles) + countPending('pro_vehicle_fuel', window.fuels) + countPending('pro_vehicle_maintenance', window.maint) + (reversals.maint || []).length + Number(qCounts.vehicles?.active || 0),
        property:
          countPending('pro_rental_properties_v1', null) +
          countPending('pro_rental_contracts_v1', null) +
          collectRegisteredBucketForBackup(REGISTERED_PROPERTIES_STORAGE_KEY).items.filter((i) => i && i.syncPending).length +
          collectRegisteredBucketForBackup(REGISTERED_CONTRACTS_STORAGE_KEY).items.filter((i) => i && i.syncPending).length +
          collectRegisteredBucketForBackup(REGISTERED_TENANTS_STORAGE_KEY).items.filter((i) => i && i.syncPending).length +
          collectRegisteredBucketForBackup(REGISTERED_RECEIPTS_STORAGE_KEY).items.filter((i) => i && i.syncPending).length +
          (reversals.rental || []).length +
          Number(qCounts.rentals?.active || 0),
        transactions: countPending('pro_transactions', window.transactions) + countPending('pro_account_transfers', window.accountTransfers) + (reversals.txn || []).length + (reversals.transfer || []).length + Number(qCounts.transactions?.active || 0),
        queueByModule: qCounts
      };
    },

    getProtectedLocalState: function() {
      const protectedCaseIds = new Set(_pendingReversals.case);
      const medEditId = _readInputVal('medcase-edit-id');
      if (medEditId) protectedCaseIds.add(medEditId);

      const previewCaseId = _isPreviewOpen()
        ? String(window._activeMedicalDocsPreviewCaseId || _readInputVal('meddocs-case-id') || '').trim()
        : '';
      if (previewCaseId) protectedCaseIds.add(previewCaseId);

      const previewAttId = _isPreviewOpen() && window._activeMedicalDocsPreviewAttId
        ? String(window._activeMedicalDocsPreviewAttId).trim()
        : '';

      const protectedTxnIds = new Set(_pendingReversals.txn);
      [_readInputVal('edit-expense-id'), _readInputVal('edit-income-id'), _readInputVal('edit-transfer-id')].forEach((id) => {
        if (id) protectedTxnIds.add(id);
      });

      const protectedPharmacyIds = new Set(_pendingReversals.pharmacy);
      const phmEditId = _readInputVal('edit-pharmacy-id');
      if (phmEditId) protectedPharmacyIds.add(phmEditId);

      const protectedStockIds = new Set(_pendingReversals.stock);
      const stkEditId = _readInputVal('edit-stock-id');
      if (stkEditId) protectedStockIds.add(stkEditId);

      const protectedVehicleIds = new Set();
      const vehEditId = _readInputVal('vehicle-edit-id');
      if (vehEditId) protectedVehicleIds.add(vehEditId);

      const protectedFuelIds = new Set();
      const fuelEditId = _readInputVal('vehicle-fuel-edit-id');
      if (fuelEditId) protectedFuelIds.add(fuelEditId);

      const protectedRentalIds = new Set(_pendingReversals.rental);
      const rentEditId = _readInputVal('rental-edit-id');
      if (rentEditId) protectedRentalIds.add(rentEditId);

      const protectedPropIds = new Set();
      const rpmEditId = _readInputVal('rpm-edit-property-id');
      if (rpmEditId) protectedPropIds.add(rpmEditId);

      // _draftVisitAttachments is a map { visitDomId: [attachments] } for open edit forms
      const protectedAttIds = new Set();
      try {
        const drafts = window._draftVisitAttachments;
        if (drafts && typeof drafts === 'object') {
          Object.values(drafts).forEach((arr) => {
            (Array.isArray(arr) ? arr : []).forEach((a) => {
              if (a && (a.docId || a.id)) protectedAttIds.add(String(a.docId || a.id));
            });
          });
        }
      } catch (_) {}
      const hasDraftAttachments = protectedAttIds.size > 0;

      return {
        protectedCaseIds,
        previewAttId,
        protectedAttIds,
        hasDraftAttachments,
        protectedTxnIds,
        protectedTransferIds: new Set(_pendingReversals.transfer),
        protectedPharmacyIds,
        protectedStockIds,
        protectedVehicleIds,
        protectedFuelIds,
        protectedMaintIds: new Set(_pendingReversals.maint),
        protectedMedLogIds: new Set(_pendingReversals.medlog),
        protectedRentalIds,
        protectedPropIds
      };
    },

    canPruneStorage: function(options = {}) {
      if (!options || options.confirmed !== true) {
        return { ok: false, reason: 'unconfirmed_sync' };
      }
      if (isCloudSyncDemoMode()) {
        return { ok: false, reason: 'demo_mode' };
      }
      const token = (window.ForecasterAuth && typeof window.ForecasterAuth.getToken === 'function')
        ? window.ForecasterAuth.getToken()
        : (localStorage.getItem('forecaster_auth_token') || '');
      const hasSession = Boolean(token || (window.ForecasterAuth && typeof window.ForecasterAuth.isLoggedIn === 'function' && window.ForecasterAuth.isLoggedIn()));
      if (!hasSession) {
        return { ok: false, reason: 'no_active_session' };
      }
      try {
        if (localStorage.getItem(DIRTY_KEY) === 'true') {
          return { ok: false, reason: 'pending_dirty_changes' };
        }
      } catch (_) {}
      if (window.ForecasterCloudSync) {
        if (window.ForecasterCloudSync._preservedPendingLocal) {
          return { ok: false, reason: 'preserved_pending_local' };
        }
        if (window.ForecasterCloudSync.getSyncError && window.ForecasterCloudSync.getSyncError()) {
          return { ok: false, reason: 'sync_error_present' };
        }
      }
      if (window.ForecasterSupabase && typeof window.ForecasterSupabase.isOfflineMode === 'function' && window.ForecasterSupabase.isOfflineMode()) {
        return { ok: false, reason: 'offline_mode' };
      }
      return { ok: true };
    },

    pruneSyncedLocalStorage: function(options = {}) {
      const guard = this.canPruneStorage(options);
      if (!guard.ok) {
        try { if (typeof window.estimateLocalStorageUsage === 'function') window.estimateLocalStorageUsage(); } catch (_) {}
        return { ok: false, pruned: false, reason: guard.reason, removedKeys: [], retainedKeys: [] };
      }

      const prot = this.getProtectedLocalState();
      const removedKeys = [];
      const retainedKeys = [];
      window.__forecasterLifecyclePersisting = true;
      try {
        return this._runPrune(options, prot, removedKeys, retainedKeys);
      } finally {
        window.__forecasterLifecyclePersisting = false;
      }
    },

    _runPrune: function(options, prot, removedKeys, retainedKeys) {

      const pruneArrayKey = (key, memList, shouldKeepFn) => {
        const currentRaw = (() => { try { return localStorage.getItem(key); } catch (_) { return null; } })();
        const sourceList = _safeReadJsonArray(key, memList);
        const kept = sourceList.filter((item) => {
          if (!item || typeof item !== 'object') return false;
          if (_isPendingRecordStatus(item)) return true;
          return Boolean(shouldKeepFn && shouldKeepFn(item));
        });
        if (kept.length === 0) {
          if (currentRaw !== null) {
            try { localStorage.removeItem(key); } catch (_) {}
          }
          removedKeys.push(key);
        } else {
          _safeLifecyclePersist(key, JSON.stringify(kept));
          retainedKeys.push(key);
        }
      };

      window._forecasterHydratedFromCloud = true;

      // 1. Transactions & legacy aliases
      pruneArrayKey('pro_transactions', window.transactions, (t) => prot.protectedTxnIds.has(String(t.id || '')));
      try {
        if (localStorage.getItem('pro_expenses') !== null) {
          localStorage.removeItem('pro_expenses');
          removedKeys.push('pro_expenses');
        }
        if (localStorage.getItem('pro_income') !== null) {
          localStorage.removeItem('pro_income');
          removedKeys.push('pro_income');
        }
      } catch (_) {}
      pruneArrayKey('pro_account_transfers', window.accountTransfers, (tr) => prot.protectedTxnIds.has(String(tr.id || '')) || (prot.protectedTransferIds && prot.protectedTransferIds.has(String(tr.id || ''))));
      pruneArrayKey('pro_installment_plans_v1', window.installmentPlans, () => false);

      // 2. Pharmacy, Inventory & Spare Parts
      pruneArrayKey('pro_pharmacy', window.pharmacyData, (m) => prot.protectedPharmacyIds.has(String(m.id || '')));
      pruneArrayKey('pro_stock', window.stockData, (s) => prot.protectedStockIds.has(String(s.id || '')));
      pruneArrayKey('pro_spare_parts', null, (p) => prot.protectedStockIds.has(String(p.id || '')));
      pruneArrayKey('pro_hidden_items', null, () => false);

      // 3. Vehicles, Fuel & Maintenance
      pruneArrayKey('pro_vehicles', window.vehicles, (v) => prot.protectedVehicleIds.has(String(v.id || '')));
      pruneArrayKey('pro_vehicle_fuel', window.fuels, (f) => prot.protectedFuelIds.has(String(f.id || '')));
      pruneArrayKey('pro_vehicle_maintenance', window.maint, (m) => prot.protectedMaintIds.has(String(m.id || '')));

      // 4. Rentals & Property Management
      const rentalMem = (typeof window.getRentalInMemoryState === 'function') ? window.getRentalInMemoryState() : null;
      const rpmPropsMem = (typeof window.rpmGetProperties === 'function') ? window.rpmGetProperties() : null;
      pruneArrayKey('pro_rental_properties_v1', rpmPropsMem, (p) => prot.protectedPropIds.has(String(p.id || '')));
      pruneArrayKey('pro_rental_contracts_v1', rentalMem && rentalMem.rentalContracts, (c) => prot.protectedRentalIds.has(String(c.id || '')));
      pruneArrayKey('pro_rental_tenants_v1', null, () => false);
      pruneArrayKey('pro_rental_receipts_v1', null, () => false);
      pruneArrayKey('pro_rental_deposit_deductions_v1', null, () => false);
      pruneArrayKey('pro_rental_notifications_v1', rentalMem && rentalMem.rentalNotifications, () => false);

      // 5. Medical Cases & Attachments + Deduction Logs
      const caseSource = _safeReadJsonArray('pro_medical_cases_v1', window.medicalCases);
      const retainedCases = [];
      const retainedCaseIds = new Set();
      caseSource.forEach((c) => {
        if (!c || typeof c !== 'object') return;
        const cid = String(c.id || '');
        const hasPendingAtt = (arr) => Array.isArray(arr) && arr.some((att) => _isPendingRecordStatus(att));
        const hasPendingVisitAtt = Array.isArray(c.visits) && c.visits.some((v) => _isPendingRecordStatus(v) || hasPendingAtt(v && v.attachments));
        const hasStagedAtt = (arr) => Array.isArray(arr) && arr.some((att) => att && att.stagedIn === 'idb');
        const hasStagedVisitAtt = Array.isArray(c.visits) && c.visits.some((v) => v && hasStagedAtt(v.attachments));
        const isProtected = _isPendingRecordStatus(c) ||
          hasStagedAtt(c.attachments) ||
          hasStagedVisitAtt ||
          prot.protectedCaseIds.has(cid) ||
          hasPendingAtt(c.attachments) ||
          hasPendingVisitAtt;
        if (isProtected) {
          retainedCaseIds.add(cid);
          retainedCases.push(_stripConfirmedCaseAttachments(c, prot.previewAttId, prot.protectedCaseIds, prot.protectedAttIds));
        }
      });
      if (retainedCases.length === 0) {
        try {
          if (localStorage.getItem('pro_medical_cases_v1') !== null) {
            localStorage.removeItem('pro_medical_cases_v1');
          }
        } catch (_) {}
        removedKeys.push('pro_medical_cases_v1');
      } else {
        _safeLifecyclePersist('pro_medical_cases_v1', JSON.stringify(retainedCases));
        retainedKeys.push('pro_medical_cases_v1');
      }

      pruneArrayKey('pro_medical_deduction_logs_v1', window.medicalDeductionLogs, (l) => {
        const lid = String(l.id || l.deductionId || '');
        const lCaseId = String(l.medicalCaseId || l.caseId || '');
        return prot.protectedMedLogIds.has(lid) || (lCaseId && retainedCaseIds.has(lCaseId));
      });

      let usageStats = null;
      try {
        if (typeof window.estimateLocalStorageUsage === 'function') {
          usageStats = window.estimateLocalStorageUsage();
        }
      } catch (_) {}
      try {
        if (window.ForecasterSyncQueue && typeof window.ForecasterSyncQueue.clearConfirmed === 'function') {
          window.ForecasterSyncQueue.clearConfirmed();
        }
      } catch (_) {}
      try {
        window.dispatchEvent(new CustomEvent('forecaster:storage-pruned', { detail: { removedKeys, retainedKeys, usageStats, source: options.source || 'sync' } }));
      } catch (_) {}
      try {
        if (window.ForecasterStorageUI && typeof window.ForecasterStorageUI.scheduleRefresh === 'function') {
          window.ForecasterStorageUI.scheduleRefresh();
        }
      } catch (_) {}

      return {
        ok: true,
        pruned: true,
        source: options.source || 'sync',
        removedKeys,
        retainedKeys,
        usageStats
      };
    }
  };

  // ---------------------------------------------------------------------------
  // SANITIZED SYNC QUEUE (Non-PII metadata only; Demo Mode isolated)
  // ---------------------------------------------------------------------------
  const QUEUE_MODULES = new Set(['medical', 'attachments', 'pharmacy_stock', 'vehicles', 'rentals', 'transactions']);
  const QUEUE_OPS = new Set(['upsert', 'delete', 'upload', 'sync']);
  const QUEUE_STATUSES = new Set(['pending', 'synced', 'failed']);

  function sanitizeQueueToken(val, maxLen = 64) {
    return String(val || '').replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, maxLen);
  }

  function mapStorageKeyToModule(key) {
    const k = String(key || '').toLowerCase();
    if (k.startsWith('pro_medical_') || k === 'pro_family_members_v1') return 'medical';
    if (k === 'pro_pharmacy' || k === 'pro_stock' || k === 'pro_spare_parts' || k === 'pro_hidden_items') return 'pharmacy_stock';
    if (k === 'pro_vehicles' || k === 'pro_vehicle_fuel' || k === 'pro_vehicle_maintenance') return 'vehicles';
    if (k.startsWith('pro_rental_')) return 'rentals';
    if (k === 'pro_transactions' || k === 'pro_accounts' || k === 'pro_account_transfers' || k === 'pro_installment_plans_v1' || k === 'pro_budget_limits' || k.startsWith('pro_custom_') || k === 'pro_category_icon_overrides_v1') return 'transactions';
    return '';
  }

  function sanitizeQueueEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const mod = QUEUE_MODULES.has(raw.module) ? raw.module : '';
    const entityKey = sanitizeQueueToken(raw.entityKey, 64);
    if (!mod || !entityKey) return null;
    const op = QUEUE_OPS.has(raw.op) ? raw.op : 'upsert';
    const status = QUEUE_STATUSES.has(raw.status) ? raw.status : 'pending';
    const retries = Math.max(0, Math.min(999, Number(raw.retries) || 0));
    const lastErrorCode = sanitizeQueueToken(raw.lastErrorCode, 40);
    const updatedAt = typeof raw.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt))
      ? raw.updatedAt
      : new Date().toISOString();
    const queueId = sanitizeQueueToken(raw.queueId || `${mod}:${entityKey}`, 80);
    return { queueId, module: mod, entityKey, op, status, retries, lastErrorCode, updatedAt };
  }

  function readQueueRaw() {
    if (isCloudSyncDemoMode()) return [];
    try {
      const str = localStorage.getItem(SYNC_QUEUE_KEY);
      if (!str) return [];
      const arr = JSON.parse(str);
      return Array.isArray(arr) ? arr.map(sanitizeQueueEntry).filter(Boolean) : [];
    } catch (_) {
      return [];
    }
  }

  function writeQueueRaw(list) {
    if (isCloudSyncDemoMode()) return false;
    const clean = (Array.isArray(list) ? list : []).map(sanitizeQueueEntry).filter(Boolean).slice(-200);
    window.__forecasterLifecyclePersisting = true;
    try {
      if (clean.length === 0) {
        try { localStorage.removeItem(SYNC_QUEUE_KEY); } catch (_) {}
        return true;
      }
      localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(clean));
      return true;
    } catch (_) {
      return false;
    } finally {
      window.__forecasterLifecyclePersisting = false;
    }
  }

  window.ForecasterSyncQueue = {
    STORAGE_KEY: SYNC_QUEUE_KEY,
    sanitizeEntry: sanitizeQueueEntry,
    mapKeyToModule: mapStorageKeyToModule,

    getAll: function() {
      return readQueueRaw();
    },

    enqueue: function(module, entityKey, op = 'upsert') {
      if (isCloudSyncDemoMode()) return null;
      const mod = QUEUE_MODULES.has(module) ? module : '';
      const cleanKey = sanitizeQueueToken(entityKey, 64);
      if (!mod || !cleanKey) return null;
      const list = readQueueRaw();
      const queueId = sanitizeQueueToken(`${mod}:${cleanKey}`, 80);
      const nowIso = new Date().toISOString();
      const idx = list.findIndex((x) => x.queueId === queueId);
      const next = sanitizeQueueEntry({
        queueId,
        module: mod,
        entityKey: cleanKey,
        op,
        status: 'pending',
        retries: idx >= 0 ? list[idx].retries : 0,
        lastErrorCode: '',
        updatedAt: nowIso
      });
      if (idx >= 0) list[idx] = next;
      else list.push(next);
      writeQueueRaw(list);
      if (window.ForecasterStorageUI && typeof window.ForecasterStorageUI.scheduleRefresh === 'function') {
        window.ForecasterStorageUI.scheduleRefresh();
      }
      return next;
    },

    enqueueKey: function(storageKey, op = 'upsert') {
      const mod = mapStorageKeyToModule(storageKey);
      if (!mod) return null;
      return this.enqueue(mod, storageKey, op);
    },

    markSynced: function(module, entityKey) {
      if (isCloudSyncDemoMode()) return;
      const mod = QUEUE_MODULES.has(module) ? module : '';
      const cleanKey = sanitizeQueueToken(entityKey, 64);
      if (!mod || !cleanKey) return;
      const queueId = sanitizeQueueToken(`${mod}:${cleanKey}`, 80);
      const list = readQueueRaw();
      let changed = false;
      list.forEach((it) => {
        if (it.queueId === queueId) {
          it.status = 'synced';
          it.lastErrorCode = '';
          it.updatedAt = new Date().toISOString();
          changed = true;
        }
      });
      if (changed) writeQueueRaw(list);
    },

    markFailed: function(module, entityKey, errorCode = 'FAILED') {
      if (isCloudSyncDemoMode()) return;
      const mod = QUEUE_MODULES.has(module) ? module : '';
      const cleanKey = sanitizeQueueToken(entityKey, 64);
      if (!mod || !cleanKey) return;
      const queueId = sanitizeQueueToken(`${mod}:${cleanKey}`, 80);
      const list = readQueueRaw();
      const idx = list.findIndex((x) => x.queueId === queueId);
      const code = sanitizeQueueToken(errorCode || 'FAILED', 40) || 'FAILED';
      if (idx >= 0) {
        list[idx].status = 'failed';
        list[idx].retries = Math.min(999, (Number(list[idx].retries) || 0) + 1);
        list[idx].lastErrorCode = code;
        list[idx].updatedAt = new Date().toISOString();
      } else {
        list.push(sanitizeQueueEntry({
          queueId,
          module: mod,
          entityKey: cleanKey,
          op: 'upsert',
          status: 'failed',
          retries: 1,
          lastErrorCode: code,
          updatedAt: new Date().toISOString()
        }));
      }
      writeQueueRaw(list);
      if (window.ForecasterStorageUI && typeof window.ForecasterStorageUI.scheduleRefresh === 'function') {
        window.ForecasterStorageUI.scheduleRefresh();
      }
    },

    markSyncedBefore: function(epochMs) {
      if (isCloudSyncDemoMode()) return;
      const cutoff = Number(epochMs) || Date.now();
      const list = readQueueRaw();
      let changed = false;
      list.forEach((it) => {
        if (it.module === 'attachments') return; // attachments are confirmed per-upload
        const ts = Date.parse(it.updatedAt || '');
        if ((it.status === 'pending' || it.status === 'failed') && (Number.isNaN(ts) || ts <= cutoff)) {
          it.status = 'synced';
          it.lastErrorCode = '';
          it.updatedAt = new Date().toISOString();
          changed = true;
        }
      });
      if (changed) writeQueueRaw(list);
    },

    markAllPendingFailed: function(errorCode = 'SYNC_FAILED') {
      if (isCloudSyncDemoMode()) return;
      const code = sanitizeQueueToken(errorCode || 'SYNC_FAILED', 40) || 'SYNC_FAILED';
      const list = readQueueRaw();
      let changed = false;
      list.forEach((it) => {
        if (it.status === 'pending') {
          it.status = 'failed';
          it.retries = Math.min(999, (Number(it.retries) || 0) + 1);
          it.lastErrorCode = code;
          it.updatedAt = new Date().toISOString();
          changed = true;
        }
      });
      if (changed) writeQueueRaw(list);
    },

    removeEntity: function(module, entityKey) {
      if (isCloudSyncDemoMode()) return;
      const queueId = sanitizeQueueToken(`${module}:${entityKey}`, 80);
      const list = readQueueRaw().filter((x) => x.queueId !== queueId);
      writeQueueRaw(list);
    },

    clearConfirmed: function() {
      if (isCloudSyncDemoMode()) return;
      const remaining = readQueueRaw().filter((x) => x.status !== 'synced');
      writeQueueRaw(remaining);
    },

    clearAll: function() {
      try { localStorage.removeItem(SYNC_QUEUE_KEY); } catch (_) {}
    },

    getModuleCounts: function() {
      const counts = {
        medical: { pending: 0, failed: 0, synced: 0, active: 0 },
        attachments: { pending: 0, failed: 0, synced: 0, active: 0 },
        pharmacy_stock: { pending: 0, failed: 0, synced: 0, active: 0 },
        vehicles: { pending: 0, failed: 0, synced: 0, active: 0 },
        rentals: { pending: 0, failed: 0, synced: 0, active: 0 },
        transactions: { pending: 0, failed: 0, synced: 0, active: 0 }
      };
      readQueueRaw().forEach((it) => {
        const b = counts[it.module];
        if (!b) return;
        if (it.status === 'pending') { b.pending++; b.active++; }
        else if (it.status === 'failed') { b.failed++; b.active++; }
        else if (it.status === 'synced') { b.synced++; }
      });
      return counts;
    }
  };

  // ---------------------------------------------------------------------------
  // STORAGE & SYNC HEALTH UI CONTROLLER (EN/AR + Demo Isolation + Safe DOM)
  // ---------------------------------------------------------------------------
  const STORAGE_UI_STRINGS = {
    en: {
      title: 'Device Storage & Sync Health',
      adminTitle: 'Workspace & Cloud Storage Health',
      subtitle: 'Live browser storage budget, attachment staging, and per-module sync status.',
      adminSubtitle: 'Cloud attachment footprint plus this device\'s local storage & sync queue telemetry.',
      demoBadge: 'Demo Mode — Memory Only (0 B Saved Locally)',
      usedLabel: 'Browser Storage Used',
      freeLabel: 'Available Space',
      rawHeadroomLabel: 'Raw File Headroom (~33% base64 overhead)',
      lowWarn: 'Browser storage is running low. Sync to cloud or clean synced cache before uploading large files.',
      idbLabel: 'IndexedDB Staged Files',
      idbReady: 'Active',
      idbUnavailable: 'Unavailable (Fallback)',
      serverAttLabel: 'Server Attachment Store',
      filesWord: 'file(s)',
      syncNowBtn: 'Sync Now',
      pruneBtn: 'Clean Synced Cache',
      pruneBlockedDirty: 'Sync pending changes first before cleaning browser cache.',
      pruneDone: 'Synced browser cache cleaned; active records preserved.',
      moduleBreakdownTitle: 'Storage by Module',
      syncQueueTitle: 'Sync Status by Module',
      statusSynced: 'Synced',
      statusPending: 'Pending',
      statusFailed: 'Failed',
      modules: {
        medical: 'Medical Cases',
        attachments: 'Attachments',
        pharmacy_stock: 'Pharmacy & Stock',
        vehicles: 'Vehicles & Fleet',
        rentals: 'Property & Rentals',
        transactions: 'Transactions & Accounts',
        settings_other: 'Settings & Metadata'
      }
    },
    ar: {
      title: 'حالة التخزين والمزامنة على الجهاز',
      adminTitle: 'صحة التخزين السحابي وتخزين الجهاز',
      subtitle: 'سعة تخزين المتصفح الحالية، تخزين المرفقات المؤقت، وحالة المزامنة لكل قسم.',
      adminSubtitle: 'حجم المرفقات على الخادم مع مؤشرات التخزين المحلي وطابور المزامنة على هذا الجهاز.',
      demoBadge: 'الوضع التجريبي — في الذاكرة فقط (0 بايت محفوظة محلياً)',
      usedLabel: 'المستخدم من تخزين المتصفح',
      freeLabel: 'المساحة المتاحة',
      rawHeadroomLabel: 'الحد الفعلي للملفات (بعد زيادة ~33% لـ base64)',
      lowWarn: 'مساحة تخزين المتصفح منخفضة. قم بالمزامنة أو تنظيف الذاكرة المؤقتة قبل رفع ملفات كبيرة.',
      idbLabel: 'المرفقات المحفوظة مؤقتاً (IndexedDB)',
      idbReady: 'نشط',
      idbUnavailable: 'غير متاح (وضع بديل)',
      serverAttLabel: 'مرفقات الخادم',
      filesWord: 'ملف',
      syncNowBtn: 'مزامنة الآن',
      pruneBtn: 'تنظيف الذاكرة المتزامنة',
      pruneBlockedDirty: 'قم بمزامنة التغييرات المعلقة أولاً قبل تنظيف الذاكرة.',
      pruneDone: 'تم تنظيف بيانات المتصفح المتزامنة مع الإبقاء على السجلات النشطة.',
      moduleBreakdownTitle: 'التخزين حسب القسم',
      syncQueueTitle: 'حالة المزامنة حسب القسم',
      statusSynced: 'متزامن',
      statusPending: 'قيد الانتظار',
      statusFailed: 'فشل',
      modules: {
        medical: 'الملف الطبي',
        attachments: 'المرفقات',
        pharmacy_stock: 'الصيدلية والمخزون',
        vehicles: 'المركبات والأسطول',
        rentals: 'العقارات والإيجارات',
        transactions: 'المعاملات والحسابات',
        settings_other: 'الإعدادات والبيانات'
      }
    }
  };

  let _serverTelemetry = { attachmentsDiskCount: null, attachmentsDiskBytes: null };
  let _uiRefreshTimer = null;

  function uiLang() {
    try {
      if (window.ForecasterI18n && typeof window.ForecasterI18n.getLang === 'function') {
        return window.ForecasterI18n.getLang() === 'ar' ? 'ar' : 'en';
      }
    } catch (_) {}
    return 'en';
  }

  function fmtBytes(bytes) {
    const b = Math.max(0, Number(bytes) || 0);
    if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
    if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${Math.round(b)} B`;
  }

  function elNode(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  function renderHealthCard(container, isAdminCard) {
    if (!container || typeof document === 'undefined') return;
    const lang = uiLang();
    const t = STORAGE_UI_STRINGS[lang];
    const isRtl = lang === 'ar';
    const demo = isCloudSyncDemoMode();
    const stats = (typeof window.estimateLocalStorageUsage === 'function')
      ? window.estimateLocalStorageUsage()
      : { usedChars: 0, quotaChars: 5242880, remainingChars: 5242880, usagePercent: 0, usedMb: 0, quotaMb: 5, remainingMb: 5, effectiveRawAttachmentHeadroomBytes: 3931830, storageLow: false, moduleBreakdown: {} };
    const idb = (window.ForecasterAttachmentStaging && typeof window.ForecasterAttachmentStaging.getStagingStats === 'function')
      ? window.ForecasterAttachmentStaging.getStagingStats()
      : { usable: false, count: 0, totalBytes: 0 };
    const summary = window.ForecasterStorageLifecycle.getPendingSummary();
    const qCounts = summary.queueByModule || {};

    container.setAttribute('dir', isRtl ? 'rtl' : 'ltr');
    container.innerHTML = '';

    // Header
    const header = elNode('div', 'flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-200/70 dark:border-slate-700');
    const titleWrap = elNode('div', '');
    const h4 = elNode('h4', 'text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2', (isAdminCard ? '🖥️ ' : '💾 ') + (isAdminCard ? t.adminTitle : t.title));
    const p = elNode('p', 'text-xs text-slate-500 dark:text-slate-400 mt-0.5', isAdminCard ? t.adminSubtitle : t.subtitle);
    titleWrap.appendChild(h4);
    titleWrap.appendChild(p);
    header.appendChild(titleWrap);

    if (demo) {
      header.appendChild(elNode('span', 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800 shrink-0', t.demoBadge));
    } else {
      const actions = elNode('div', 'flex flex-wrap items-center gap-2 shrink-0');
      const syncBtn = elNode('button', 'px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition cursor-pointer', '🔄 ' + t.syncNowBtn);
      syncBtn.type = 'button';
      syncBtn.onclick = () => { if (window.ForecasterCloudSync) window.ForecasterCloudSync.syncNow(true); };

      const pruneGuard = window.ForecasterStorageLifecycle.canPruneStorage({ confirmed: true });
      const pruneBtn = elNode('button', 'px-3 py-1.5 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed', '🧹 ' + t.pruneBtn);
      pruneBtn.type = 'button';
      if (!pruneGuard.ok) pruneBtn.title = t.pruneBlockedDirty;
      pruneBtn.onclick = () => { window.ForecasterStorageUI.cleanSyncedCache(); };

      actions.appendChild(pruneBtn);
      actions.appendChild(syncBtn);
      header.appendChild(actions);
    }
    container.appendChild(header);

    // Usage Bar + Summary KPIs
    const usedMbStr = demo ? '0.00' : (Number(stats.usedMb ?? (stats.usedChars / (1024 * 1024))).toFixed(2));
    const quotaMbStr = (Number(stats.quotaMb ?? (stats.quotaChars / (1024 * 1024))).toFixed(2));
    const pct = demo ? 0 : Math.min(100, Number(stats.usagePercent || 0));
    const remStr = demo ? quotaMbStr : (Number(stats.remainingMb ?? (stats.remainingChars / (1024 * 1024))).toFixed(2));
    const rawHeadroomStr = demo ? fmtBytes(stats.effectiveRawAttachmentHeadroomBytes || 3931830) : fmtBytes(stats.effectiveRawAttachmentHeadroomBytes || 0);

    const meterBox = elNode('div', 'bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2');
    const meterTop = elNode('div', 'flex flex-wrap items-center justify-between gap-2 text-xs');
    meterTop.appendChild(elNode('span', 'font-bold text-slate-700 dark:text-slate-200', t.usedLabel));
    meterTop.appendChild(elNode('span', 'font-extrabold tabular-nums text-slate-900 dark:text-white', `${usedMbStr} MB / ${quotaMbStr} MB (${pct}%)`));
    meterBox.appendChild(meterTop);

    const barOuter = elNode('div', 'w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden');
    const barColor = pct >= 85 ? 'bg-rose-500' : (pct >= 70 ? 'bg-amber-500' : 'bg-emerald-500');
    const barInner = elNode('div', `h-full rounded-full transition-all ${barColor}`);
    barInner.style.width = `${Math.max(pct > 0 ? 2 : 0, pct)}%`;
    barOuter.appendChild(barInner);
    meterBox.appendChild(barOuter);

    const meterMeta = elNode('div', 'grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-[11px]');
    meterMeta.appendChild(elNode('div', 'text-slate-600 dark:text-slate-300 tabular-nums', `${t.freeLabel}: ${remStr} MB`));
    meterMeta.appendChild(elNode('div', 'text-slate-600 dark:text-slate-300 tabular-nums', `${t.rawHeadroomLabel}: ${rawHeadroomStr}`));
    const idbStatusText = `${t.idbLabel}: ${idb.usable ? t.idbReady : t.idbUnavailable} (${idb.count} ${t.filesWord}, ${fmtBytes(idb.totalBytes)})`;
    meterMeta.appendChild(elNode('div', 'text-slate-600 dark:text-slate-300 tabular-nums', idbStatusText));
    meterBox.appendChild(meterMeta);

    if (isAdminCard && _serverTelemetry.attachmentsDiskCount !== null) {
      meterBox.appendChild(elNode('div', 'pt-1 border-t border-slate-100 dark:border-slate-800 text-[11px] font-semibold text-purple-700 dark:text-purple-300 tabular-nums', `${t.serverAttLabel}: ${_serverTelemetry.attachmentsDiskCount} ${t.filesWord} (${fmtBytes(_serverTelemetry.attachmentsDiskBytes || 0)})`));
    }
    container.appendChild(meterBox);

    if (!demo && stats.storageLow) {
      container.appendChild(elNode('div', 'p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-bold text-amber-800 dark:text-amber-200', '⚠️ ' + t.lowWarn));
    }

    // Per-module Storage + Sync Queue Grids
    const grids = elNode('div', 'grid grid-cols-1 lg:grid-cols-2 gap-3');

    // Module storage breakdown
    const mbWrap = elNode('div', 'bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2');
    mbWrap.appendChild(elNode('div', 'text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400', t.moduleBreakdownTitle));
    const mbGrid = elNode('div', 'grid grid-cols-2 gap-1.5');
    const breakdown = stats.moduleBreakdown || {};
    ['medical', 'pharmacy_stock', 'transactions', 'vehicles', 'rentals', 'settings_other'].forEach((modKey) => {
      const entry = breakdown[modKey] || { chars: 0 };
      const row = elNode('div', 'flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 text-[11px]');
      row.appendChild(elNode('span', 'text-slate-700 dark:text-slate-200 font-semibold truncate', t.modules[modKey] || modKey));
      row.appendChild(elNode('span', 'font-bold tabular-nums text-slate-900 dark:text-white shrink-0', demo ? '0 B' : fmtBytes(entry.chars || 0)));
      mbGrid.appendChild(row);
    });
    mbWrap.appendChild(mbGrid);
    grids.appendChild(mbWrap);

    // Per-module Sync Status
    const sqWrap = elNode('div', 'bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2');
    sqWrap.appendChild(elNode('div', 'text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400', t.syncQueueTitle));
    const sqGrid = elNode('div', 'grid grid-cols-2 gap-1.5');
    const modRows = [
      { key: 'medical', pending: summary.medical, failed: Number(qCounts.medical?.failed || 0) },
      { key: 'attachments', pending: summary.pendingAttachments, failed: Number(qCounts.attachments?.failed || 0) },
      { key: 'pharmacy_stock', pending: summary.inventory, failed: Number(qCounts.pharmacy_stock?.failed || 0) },
      { key: 'vehicles', pending: summary.vehicles, failed: Number(qCounts.vehicles?.failed || 0) },
      { key: 'rentals', pending: summary.property, failed: Number(qCounts.rentals?.failed || 0) },
      { key: 'transactions', pending: summary.transactions, failed: Number(qCounts.transactions?.failed || 0) }
    ];
    modRows.forEach((m) => {
      const row = elNode('div', 'flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 text-[11px]');
      row.appendChild(elNode('span', 'text-slate-700 dark:text-slate-200 font-semibold truncate', t.modules[m.key] || m.key));
      let badgeCls = 'px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 shrink-0';
      let badgeTxt = t.statusSynced;
      if (!demo && m.failed > 0) {
        badgeCls = 'px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 shrink-0 tabular-nums';
        badgeTxt = `${t.statusFailed} (${m.failed})`;
      } else if (!demo && m.pending > 0) {
        badgeCls = 'px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 shrink-0 tabular-nums';
        badgeTxt = `${t.statusPending} (${m.pending})`;
      }
      row.appendChild(elNode('span', badgeCls, badgeTxt));
      sqGrid.appendChild(row);
    });
    sqWrap.appendChild(sqGrid);
    grids.appendChild(sqWrap);

    container.appendChild(grids);
  }

  window.ForecasterStorageUI = {
    setServerTelemetry: function(tel) {
      if (!tel || typeof tel !== 'object') return;
      _serverTelemetry.attachmentsDiskCount = (typeof tel.attachmentsDiskCount === 'number') ? tel.attachmentsDiskCount : null;
      _serverTelemetry.attachmentsDiskBytes = (typeof tel.attachmentsDiskBytes === 'number') ? tel.attachmentsDiskBytes : null;
    },

    render: function() {
      if (typeof document === 'undefined') return;
      const devCard = document.getElementById('device-storage-sync-health-card');
      if (devCard) renderHealthCard(devCard, false);
      const adminCard = document.getElementById('admin-storage-sync-health-card');
      if (adminCard) renderHealthCard(adminCard, true);
    },

    scheduleRefresh: function() {
      if (typeof document === 'undefined') return;
      if (_uiRefreshTimer) return;
      _uiRefreshTimer = setTimeout(() => {
        _uiRefreshTimer = null;
        this.render();
      }, 60);
    },

    cleanSyncedCache: function() {
      const t = STORAGE_UI_STRINGS[uiLang()];
      const res = window.ForecasterStorageLifecycle.pruneSyncedLocalStorage({ confirmed: true, source: 'manual_ui_clean' });
      if (res && res.ok && res.pruned) {
        if (typeof window.triggerToast === 'function') window.triggerToast(t.pruneDone, 'success');
      } else {
        if (typeof window.triggerToast === 'function') window.triggerToast(t.pruneBlockedDirty, 'info');
      }
      this.render();
      return res;
    }
  };

  window.restoreMasterHistory = function(showFeedback = true, options = {}) {
    if (window.ForecasterCloudSync && typeof window.ForecasterCloudSync.restoreHistory === 'function') {
      return window.ForecasterCloudSync.restoreHistory(showFeedback, options);
    }
    return Promise.resolve(false);
  };

  // Wire into lifecycle
  window.addEventListener('DOMContentLoaded', () => {
    window.ForecasterCloudSync.init();
    if (window.ForecasterStorageUI) window.ForecasterStorageUI.render();
  });
  window.addEventListener('forecaster:storage-pruned', () => {
    if (window.ForecasterStorageUI) window.ForecasterStorageUI.scheduleRefresh();
  });
})();
