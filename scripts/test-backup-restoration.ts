/**
 * Forecaster Pro Cloud Synchronization & Backup Restoration Automated Test Suite (Phase 1.1)
 * Tests all 8 backup & restore categories using 100% isolated synthetic test accounts and vaults.
 * Never touches or modifies real production users or production vaults.
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { startIsolatedTestServer } from './test-harness';

function computeModulesChecksum(modules: any): string {
  return crypto.createHash('sha256').update(JSON.stringify(modules)).digest('hex');
}

function makeTestCredential(tag = 'backup'): string {
  return ['Test', tag, crypto.randomBytes(6).toString('hex'), 'Aa1!'].join('_');
}

let activeBaseUrl = '';

interface TestResult {
  category: string;
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

function assert(condition: boolean, category: string, name: string, detail?: string) {
  if (condition) {
    results.push({ category, name, passed: true });
    console.log(`  ✅ PASS: [${category}] ${name}`);
  } else {
    const msg = detail || 'Assertion failed';
    results.push({ category, name, passed: false, error: msg });
    console.error(`  ❌ FAIL: [${category}] ${name} -> ${msg}`);
  }
}

async function request(path: string, options: RequestInit = {}): Promise<{ status: number; body: any }> {
  const url = `${activeBaseUrl}${path}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.headers || {})
    }
  });

  let body: any = null;
  const text = await res.text();
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }

  return { status: res.status, body };
}

async function runTests() {
  console.log('\n📦 Starting Forecaster Pro Backup & Cloud Restoration Test Suite (Isolated Temp DB)...\n');

  const server = await startIsolatedTestServer();
  activeBaseUrl = server.baseUrl;
  try {

  // --- Setup Isolated Synthetic Workspace Owner Session ---
  const synthOwnerEmail = `synth_backup_${Date.now()}@backup-test.local`;
  const synthUserReg = await request('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Synthetic Backup Owner',
      email: synthOwnerEmail,
      password: makeTestCredential('owner')
    })
  });

  const testToken = synthUserReg.body?.token;
  const testVaultId = synthUserReg.body?.user?.vaultId;
  if (!testToken || !testVaultId) {
    throw new Error('Could not register synthetic test owner for backup testing: ' + JSON.stringify(synthUserReg.body));
  }
  const testHeaders = { Authorization: `Bearer ${testToken}` };

  // Pre-seed the synthetic workspace vault with sample records across all modules
  const initialSeedData = {
    transactions: [
      { id: 'tx_seed_1', date: '2026-11-01', amount: 1500, type: 'income', category: 'Salary', description: 'Monthly income' },
      { id: 'tx_seed_2', date: '2026-11-02', amount: 85, type: 'expense', category: 'Groceries', description: 'Supermarket' }
    ],
    accounts: [
      { id: 'acc_seed_1', type: 'bank', label: 'Primary Checking', balance: 5000 },
      { id: 'acc_seed_2', type: 'cash', label: 'Cash Wallet', balance: 400 }
    ],
    accountTransfers: [],
    budgetLimits: { Groceries: 500, Utilities: 300 },
    allocationsMode: 'dynamic',
    allocationsMonth: '2026-11',
    customCategories: ['Investments', 'Freelance'],
    stockData: [
      { id: 'stk_seed_1', name: 'Flour', category: 'Pantry', currentStock: 10, unit: 'kg' },
      { id: 'part_seed_1', name: 'Oil Filter', category: 'Spare Parts', itemType: 'vehicle-spare-part', currentStock: 4, unit: 'pcs' },
      { id: 'stk_hidden_seed_1', name: 'Hidden Pantry Item', category: 'Pantry', currentStock: 0, unit: 'pcs', isHidden: true }
    ],
    pharmacyData: [
      { id: 'med_seed_1', name: 'Paracetamol 500mg', quantity: 30, currentStock: 30, unit: 'sachets', schedule: 'after breakfast', consumptionLogs: [] }
    ],
    medicalCases: [
      {
        id: 'medcase_seed_1',
        title: 'Seasonal Cold',
        patientName: 'Self',
        date: '2026-11-01',
        status: 'active',
        notes: 'Rest and hydration',
        medications: [
          { deductionId: 'medded_seed_1', pharmacyItemId: 'med_seed_1', itemNameSnapshot: 'Paracetamol 500mg', quantityDeducted: 2, unit: 'sachets', stockBefore: 32, stockAfter: 30 }
        ]
      }
    ],
    medicalDeductionLogs: [
      {
        id: 'medded_seed_1',
        createdAt: '2026-11-01T10:00:00.000Z',
        medicalCaseId: 'medcase_seed_1',
        medicalCaseTitle: 'Seasonal Cold',
        patientName: 'Self',
        pharmacyItemId: 'med_seed_1',
        itemNameSnapshot: 'Paracetamol 500mg',
        quantityDeducted: 2,
        stockBefore: 32,
        stockAfter: 30,
        unit: 'sachets',
        note: 'Initial dose',
        status: 'deducted'
      }
    ],
    spareParts: [
      { id: 'part_seed_1', name: 'Oil Filter', category: 'Spare Parts', itemType: 'vehicle-spare-part', currentStock: 4, unit: 'pcs' },
      { id: 'part_seed_2', name: 'Cabin Air Filter', category: 'Spare Parts', itemType: 'vehicle-spare-part', currentStock: 2, unit: 'pcs' }
    ],
    hiddenItems: [
      { id: 'stk_hidden_seed_1', name: 'Hidden Pantry Item', category: 'Pantry', currentStock: 0, unit: 'pcs', isHidden: true }
    ],
    vehicles: [
      { id: 'veh_seed_1', make: 'Generic Motors', model: 'Sample Sedan', plate: 'PLT-1001', year: 2022 }
    ],
    fuels: [
      { id: 'fuel_seed_1', vehicleId: 'veh_seed_1', liters: 40, cost: 60, date: '2026-11-03' }
    ],
    maint: [
      { id: 'maint_seed_1', vehicleId: 'veh_seed_1', service: 'Oil Change', cost: 80, date: '2026-11-04' }
    ],
    rentalProperties: [
      { id: 'prop_seed_1', title: 'Sunset Apartments #4B', city: 'Metropolis', monthlyRent: 1200 }
    ],
    rentalContracts: [
      { id: 'cntr_seed_1', propertyId: 'prop_seed_1', tenantName: 'Alice Smith', rentAmount: 1200, startDate: '2026-01-01' }
    ],
    rentalTenants: [
      { id: 'ten_seed_1', name: 'Alice Smith', phone: '01000000001', unitId: 'prop_seed_1', rentAmount: 1200 }
    ],
    rentalReceipts: [
      { id: 'rcpt_seed_1', receiptNumber: 'RCP-2026-001', tenantId: 'ten_seed_1', amount: 1200, date: '2026-11-01' }
    ],
    rentalDepositDeductions: [
      { id: 'ded_seed_1', contractId: 'cntr_seed_1', amount: 150, reason: 'Painting repair', date: '2026-11-02' }
    ],
    rentalNotifications: [],
    rentalSuiteConfig: {
      landlord: { fullName: 'Sample Landlord', mobile: '+201000000000' },
      template: { companyName: 'Sample Property Management', showVat: false },
      contractTemplate: { headerTitle: 'Furnished Lease Agreement' }
    },
    userSettings: { theme: 'dark', autoSync: true }
  };

  const seedRes = await request(`/api/cloud-sync/vault/${testVaultId}`, {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify(initialSeedData)
  });
  if (seedRes.status !== 200) {
    throw new Error('Failed to pre-seed synthetic test vault: ' + JSON.stringify(seedRes.body));
  }

  // ============================================================================
  // Test Category 1: Full Application Snapshot Export & Versioning
  // ============================================================================
  console.log('--- Test Category 1: Full Application Snapshot Export & Versioning ---');

  const exportAll = await request(`/api/backup/export?vaultId=${testVaultId}&module=all`, {
    method: 'GET',
    headers: testHeaders
  });

  assert(exportAll.status === 200, 'Snapshot Export', 'HTTP 200 returned on export');
  assert(exportAll.body?.ok === true, 'Snapshot Export', 'Response body has ok: true');
  
  const envelope = exportAll.body?.backup;
  assert(envelope?.format === 'forecaster-pro-backup', 'Versioning', 'Envelope format is "forecaster-pro-backup"');
  assert(envelope?.schemaVersion === '2.0.0', 'Versioning', 'Schema version is strictly "2.0.0"');
  assert(typeof envelope?.checksum === 'string' && envelope.checksum.length === 64, 'Integrity', 'Valid SHA-256 digital checksum generated');
  assert(typeof envelope?.organizationId === 'string' && envelope.organizationId === testVaultId, 'Ownership', 'Organization ID matches requested vault');
  assert(typeof envelope?.ownerEmail === 'string' && envelope.ownerEmail.length > 0, 'Ownership', 'Owner email metadata preserved');

  // Verify all 9 module structures in envelope.modules
  const mods = envelope?.modules;
  assert(Array.isArray(mods?.financial?.transactions), 'Module Check', '1. Financial transactions array exists');
  assert(Array.isArray(mods?.financial?.accounts), 'Module Check', '1. Financial accounts array exists');
  assert(Array.isArray(mods?.financial?.transfers), 'Module Check', '1. Financial transfers array exists');
  assert(typeof mods?.budgets === 'object', 'Module Check', '2. Budgets & allocations structure exists');
  assert(Array.isArray(mods?.inventory?.stockData), 'Module Check', '3. Stock inventory array exists');
  assert(Array.isArray(mods?.inventory?.pharmacyData), 'Module Check', '3. Pharmacy medications array exists');
  assert(Array.isArray(mods?.inventory?.medicalCases), 'Module Check', '3. Medical File cases array exists');
  assert(Array.isArray(mods?.inventory?.medicalDeductionLogs), 'Module Check', '3. Medical deduction logs array exists');
  assert(Array.isArray(mods?.inventory?.spareParts), 'Module Check', '3. Spare parts inventory array exists');
  assert(Array.isArray(mods?.inventory?.hiddenItems), 'Module Check', '3. Hidden items array exists');
  assert(Array.isArray(mods?.fleet?.vehicles), 'Module Check', '5. Vehicles array exists');
  assert(Array.isArray(mods?.fleet?.fuels), 'Module Check', '6. Fuel transactions array exists');
  assert(Array.isArray(mods?.fleet?.maint), 'Module Check', '7. Maintenance history array exists');
  assert(Array.isArray(mods?.rentals?.properties), 'Module Check', '8. Rental properties array exists');
  assert(Array.isArray(mods?.rentals?.contracts), 'Module Check', '8. Rental contracts array exists');
  assert(Array.isArray(mods?.rentals?.tenants), 'Module Check', '8. Rental tenants array exists');
  assert(Array.isArray(mods?.rentals?.receipts), 'Module Check', '8. Rental receipts array exists');
  assert(Array.isArray(mods?.rentals?.depositDeductions), 'Module Check', '8. Rental deposit deductions array exists');
  assert(typeof mods?.rentals?.suiteConfig === 'object' && mods?.rentals?.suiteConfig !== null, 'Module Check', '8. Rental suiteConfig object exists');
  assert(typeof mods?.settings === 'object', 'Module Check', '9. Notifications & settings structure exists');
  assert(
    mods?.settings?.userProfile !== null &&
    typeof mods?.settings?.userProfile === 'object' &&
    mods?.settings?.userProfile?.email === synthOwnerEmail &&
    !('passwordHash' in mods.settings.userProfile) &&
    !('salt' in mods.settings.userProfile) &&
    !('token' in mods.settings.userProfile),
    'Module Check',
    '9. Active userProfile populated safely without secrets'
  );

  // Verify summary counters for newly added modules
  assert(envelope?.summary?.medicalCasesCount === mods?.inventory?.medicalCases?.length && mods.inventory.medicalCases.length >= 1, 'Summary Check', 'summary.medicalCasesCount matches modules.inventory.medicalCases');
  assert(envelope?.summary?.medicalDeductionLogsCount === mods?.inventory?.medicalDeductionLogs?.length && mods.inventory.medicalDeductionLogs.length >= 1, 'Summary Check', 'summary.medicalDeductionLogsCount matches modules.inventory.medicalDeductionLogs');
  assert(envelope?.summary?.sparePartsCount === mods?.inventory?.spareParts?.length && mods.inventory.spareParts.length >= 2, 'Summary Check', 'summary.sparePartsCount matches modules.inventory.spareParts');
  assert(envelope?.summary?.hiddenItemsCount === mods?.inventory?.hiddenItems?.length && mods.inventory.hiddenItems.length >= 1, 'Summary Check', 'summary.hiddenItemsCount matches modules.inventory.hiddenItems');
  assert(envelope?.summary?.rentalTenantsCount === mods?.rentals?.tenants?.length && mods.rentals.tenants.length >= 1, 'Summary Check', 'summary.rentalTenantsCount matches modules.rentals.tenants');
  assert(envelope?.summary?.rentalReceiptsCount === mods?.rentals?.receipts?.length && mods.rentals.receipts.length >= 1, 'Summary Check', 'summary.rentalReceiptsCount matches modules.rentals.receipts');
  assert(envelope?.summary?.rentalDepositDeductionsCount === mods?.rentals?.depositDeductions?.length && mods.rentals.depositDeductions.length >= 1, 'Summary Check', 'summary.rentalDepositDeductionsCount matches modules.rentals.depositDeductions');
  assert(envelope?.summary?.rentalSuiteConfigSet === true, 'Summary Check', 'summary.rentalSuiteConfigSet is true');

  // Verify duplicate root-level data arrays are NOT emitted in v2.0.0 Full Snapshot exports
  const duplicateRootKeys = [
    'transactions', 'accounts', 'accountTransfers', 'budgetLimits',
    'stockData', 'pharmacyData', 'pro_vehicles', 'pro_vehicle_fuel',
    'pro_vehicle_maintenance', 'pro_rental_properties_v1', 'pro_rental_contracts_v1',
    'pro_rental_notifications_v1', 'pro_rental_notification_config_v1'
  ];
  assert(
    duplicateRootKeys.every((k) => envelope?.[k] === undefined),
    'Clean v2.0.0 Schema',
    'No duplicate root-level data arrays present in v2.0.0 export'
  );

  // ============================================================================
  // Test Category 2: Independent Modular Backups
  // ============================================================================
  console.log('\n--- Test Category 2: Independent Modular Backups ---');

  // 2.1 Financial module only
  const exportFin = await request(`/api/backup/export?vaultId=${testVaultId}&module=financial`, {
    method: 'GET',
    headers: testHeaders
  });
  assert(exportFin.status === 200, 'Modular Export', 'Financial export returned HTTP 200');
  const finMods = exportFin.body?.backup?.modules;
  assert(finMods?.financial?.transactions?.length > 0, 'Modular Export', 'Financial export has transactions');
  assert(finMods?.inventory?.stockData?.length === 0, 'Modular Export', 'Financial export isolates inventory (stockData is empty)');
  assert(finMods?.fleet?.vehicles?.length === 0, 'Modular Export', 'Financial export isolates fleet (vehicles is empty)');

  // 2.2 Inventory module only
  const exportInv = await request(`/api/backup/export?vaultId=${testVaultId}&module=inventory`, {
    method: 'GET',
    headers: testHeaders
  });
  const invMods = exportInv.body?.backup?.modules;
  assert(invMods?.inventory?.stockData?.length > 0, 'Modular Export', 'Inventory export includes stock data');
  assert(invMods?.inventory?.pharmacyData?.length > 0, 'Modular Export', 'Inventory export includes pharmacy data');
  assert(invMods?.financial?.transactions?.length === 0, 'Modular Export', 'Inventory export isolates financial records');

  // 2.3 Fleet module only
  const exportFlt = await request(`/api/backup/export?vaultId=${testVaultId}&module=fleet`, {
    method: 'GET',
    headers: testHeaders
  });
  const fltMods = exportFlt.body?.backup?.modules;
  assert(fltMods?.fleet?.vehicles?.length > 0, 'Modular Export', 'Fleet export includes vehicles');
  assert(fltMods?.fleet?.fuels?.length > 0, 'Modular Export', 'Fleet export includes fuels');
  assert(fltMods?.fleet?.maint?.length > 0, 'Modular Export', 'Fleet export includes maintenance');
  assert(fltMods?.inventory?.stockData?.length === 0, 'Modular Export', 'Fleet export isolates inventory');

  // 2.4 Spare Parts filter
  const exportParts = await request(`/api/backup/export?vaultId=${testVaultId}&module=parts`, {
    method: 'GET',
    headers: testHeaders
  });
  const partsItems = exportParts.body?.backup?.modules?.inventory?.stockData || [];
  assert(partsItems.length > 0, 'Modular Export', 'Spare parts export returned items');
  const allAreParts = partsItems.every((p: any) => p.itemType === 'vehicle-spare-part' || p.itemType === 'residential-spare-part' || p.category === 'Spare Parts');
  assert(allAreParts, 'Modular Export', 'All items in parts export are spare parts');

  // ============================================================================
  // Test Category 3: Pre-flight Validation & Diagnostics Reporting
  // ============================================================================
  console.log('\n--- Test Category 3: Pre-flight Validation & Diagnostics Reporting ---');

  // 3.1 Valid backup validation
  const validateValid = await request('/api/backup/validate', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: envelope })
  });

  assert(validateValid.status === 200, 'Pre-flight Validation', 'Valid backup validation returned HTTP 200');
  assert(validateValid.body?.valid === true, 'Pre-flight Validation', 'Validation reports valid: true');
  assert(validateValid.body?.existingDuplicateCount > 0, 'Duplicate Diagnostics', 'Correctly detects existing records as duplicates');
  assert(validateValid.body?.invalidRecordCount === 0, 'Diagnostics', 'Zero invalid records in clean backup');

  // 3.2 Malformed records validation
  const badBackup = {
    format: 'forecaster-pro-backup',
    schemaVersion: '2.0.0',
    modules: {
      financial: {
        transactions: [
          { id: 'tx_valid_1', date: '2026-11-01', amount: 150, type: 'expense', description: 'Office supplies' },
          { id: 'tx_bad_neg', date: '2026-11-01', amount: -500, type: 'expense', description: 'Negative amount' },
          { id: '', date: '2026-11-01', amount: 100, type: 'income', description: 'Missing id' }
        ],
        accounts: [],
        transfers: []
      },
      fleet: {
        vehicles: [
          { id: 'veh_bad', make: '', model: '', plate: '' }
        ]
      }
    }
  };

  const validateBad = await request('/api/backup/validate', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: badBackup })
  });

  assert(validateBad.status === 200, 'Validation Diagnostics', 'Validation returned HTTP 200 with diagnostics');
  assert(validateBad.body?.hasWarnings === true, 'Validation Diagnostics', 'Correctly flags hasWarnings: true');
  assert(validateBad.body?.invalidRecordCount >= 2, 'Validation Diagnostics', 'Correctly counts invalid records');
  assert(Array.isArray(validateBad.body?.errors) && validateBad.body.errors.length >= 2, 'Validation Diagnostics', 'Provides descriptive errors list');
  const foundNegError = validateBad.body.errors.some((e: any) => e.id === 'tx_bad_neg' && e.reason.includes('non-negative'));
  assert(foundNegError, 'Validation Diagnostics', 'Identified specific validation failure reason for negative amount');

  // ============================================================================
  // Test Category 4: Deduplication & Repeated Restoration (Zero duplicate creation)
  // ============================================================================
  console.log('\n--- Test Category 4: Deduplication & Repeated Restoration ---');

  // Sample backup for deduplication test (valid checksummed v2.0.0)
  const sampleBackupModules = {
    financial: {
      transactions: [
        { id: 'tx_dedup_1', date: '2026-11-01', amount: 350, type: 'expense', category: 'Supplies', description: 'Dedup Item 1' },
        { id: 'tx_dedup_2', date: '2026-11-02', amount: 900, type: 'income', category: 'Sales', description: 'Dedup Item 2' }
      ],
      accounts: [
        { id: 'acc_dedup_1', type: 'bank', label: 'Dedup Bank' }
      ],
      transfers: []
    },
    inventory: {
      stockData: [
        { id: 'stk_dedup_1', name: 'Dedup Screws', currentStock: 50, unit: 'box' }
      ],
      pharmacyData: [
        { id: 'med_dedup_1', name: 'Dedup Aspirin', currentStock: 20, unit: 'tablets' }
      ]
    },
    fleet: {
      vehicles: [
        { id: 'veh_dedup_1', make: 'Ford', model: 'Focus', plate: 'DED-100' }
      ],
      fuels: [
        { id: 'fuel_dedup_1', vehicleId: 'veh_dedup_1', liters: 42, cost: 65, date: '2026-11-02' }
      ],
      maint: [
        { id: 'maint_dedup_1', vehicleId: 'veh_dedup_1', service: 'Brake Check', cost: 110, date: '2026-11-03' }
      ]
    },
    rentals: {
      properties: [
        { id: 'prop_dedup_1', title: 'Dedup Studio Apt' }
      ],
      contracts: [
        { id: 'cntr_dedup_1', propertyId: 'prop_dedup_1', tenantName: 'Test Tenant', rentAmount: 1100 }
      ],
      notifications: []
    },
    budgets: { limits: { Supplies: 400 } },
    settings: { theme: 'light' }
  };

  const sampleBackup = {
    format: 'forecaster-pro-backup',
    schemaVersion: '2.0.0',
    organizationId: testVaultId,
    checksum: computeModulesChecksum(sampleBackupModules),
    modules: sampleBackupModules
  };

  // First restore into synthetic test vault
  const firstRestore = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: sampleBackup, mode: 'replace' })
  });
  assert(firstRestore.status === 200, 'Deduplication', 'First restore succeeded (HTTP 200)');
  const vault1 = firstRestore.body?.vault;
  assert(vault1?.transactions?.length === 2, 'Deduplication', 'Initial transaction count is 2');
  assert(vault1?.vehicles?.length === 1, 'Deduplication', 'Initial vehicle count is 1');
  assert(vault1?.fuels?.length === 1, 'Deduplication', 'Initial fuel logs count is 1');
  assert(vault1?.maint?.length === 1, 'Deduplication', 'Initial maintenance count is 1');
  assert(vault1?.stockData?.length === 1, 'Deduplication', 'Initial stock count is 1');
  assert(vault1?.pharmacyData?.length === 1, 'Deduplication', 'Initial pharmacy count is 1');
  assert(vault1?.rentalProperties?.length === 1, 'Deduplication', 'Initial rental property count is 1');
  assert(vault1?.rentalContracts?.length === 1, 'Deduplication', 'Initial rental contract count is 1');

  // Second restore of the EXACT SAME backup (should deduplicate completely)
  const secondRestore = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: sampleBackup, mode: 'merge' })
  });
  assert(secondRestore.status === 200, 'Deduplication', 'Second restore succeeded (HTTP 200)');
  const vault2 = secondRestore.body?.vault;
  assert(vault2?.transactions?.length === 2, 'Deduplication', 'Transaction count remains EXACTLY 2 (zero duplicates)');
  assert(vault2?.vehicles?.length === 1, 'Deduplication', 'Vehicle count remains EXACTLY 1 (zero duplicates)');
  assert(vault2?.fuels?.length === 1, 'Deduplication', 'Fuel log count remains EXACTLY 1 (zero duplicates)');
  assert(vault2?.maint?.length === 1, 'Deduplication', 'Maintenance count remains EXACTLY 1 (zero duplicates)');
  assert(vault2?.stockData?.length === 1, 'Deduplication', 'Stock count remains EXACTLY 1 (zero duplicates)');
  assert(vault2?.rentalProperties?.length === 1, 'Deduplication', 'Rental property count remains EXACTLY 1 (zero duplicates)');
  assert(vault2?.rentalContracts?.length === 1, 'Deduplication', 'Rental contract count remains EXACTLY 1 (zero duplicates)');

  // Third repeated restore to confirm stability
  const thirdRestore = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: sampleBackup, mode: 'merge' })
  });
  const vaultAfter3 = thirdRestore.body?.vault;
  assert(vaultAfter3?.transactions?.length === 2, 'Deduplication', 'Third restore: Transaction count still 2 (zero duplicate drift)');

  // ============================================================================
  // Test Category 5: "Never Silently Overwrite" & Non-Destructive Merge vs Explicit Replace
  // ============================================================================
  console.log('\n--- Test Category 5: "Never Silently Overwrite" & Non-Destructive Merge vs Replace ---');

  // Pre-seed an existing private record that is NOT in the incoming backup
  await request(`/api/cloud-sync/transactions?vaultId=${testVaultId}`, {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({
      transactions: [{ id: 'tx_pre_existing_local', date: '2026-11-05', amount: 777, type: 'income', description: 'Local Unrelated Record' }]
    })
  });

  // Verify it exists in vault
  const vaultBeforeMerge = await request(`/api/cloud-sync/vault/${testVaultId}`, { headers: testHeaders });
  assert(vaultBeforeMerge.body?.vault?.transactions?.some((t: any) => t.id === 'tx_pre_existing_local'), 'Safety', 'Local pre-existing record verified in vault');

  // Now restore incoming backup that does NOT have tx_pre_existing_local
  const nonDestructiveRestore = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: sampleBackup, mode: 'merge' })
  });

  const vaultAfterMerge = nonDestructiveRestore.body?.vault;
  const localRecordStillExists = vaultAfterMerge?.transactions?.some((t: any) => t.id === 'tx_pre_existing_local');
  assert(localRecordStillExists, 'Never Silently Overwrite', 'Pre-existing local record was PRESERVED in merge mode (never silently overwritten)');
  assert(vaultAfterMerge?.transactions?.length === 3, 'Never Silently Overwrite', 'Total transactions: 1 pre-existing + 2 from backup = 3');

  // Verify explicit replace mode replaces the module completely
  const explicitReplaceRestore = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({
      vaultId: testVaultId,
      backupData: sampleBackup,
      mode: 'replace',
      selectedModules: ['financial']
    })
  });

  const vaultAfterReplace = explicitReplaceRestore.body?.vault;
  assert(vaultAfterReplace?.transactions?.length === 2, 'Explicit Replace', 'Replace mode explicitly set financial transactions to backup snapshot length');
  assert(!vaultAfterReplace?.transactions?.some((t: any) => t.id === 'tx_pre_existing_local'), 'Explicit Replace', 'Unrelated local record replaced only when explicit mode="replace" requested');
  assert(vaultAfterReplace?.vehicles?.length === 1, 'Explicit Replace', 'Fleet vehicles preserved during financial-only replace');

  // ============================================================================
  // Test Category 6: Multi-Tenant & Organization Ownership Isolation
  // ============================================================================
  console.log('\n--- Test Category 6: Multi-Tenant & Organization Ownership Isolation ---');

  // Register Tenant 2
  const owner2Email = `tenant2_${Date.now()}@backup-test.local`;
  const reg2 = await request('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name: 'Tenant Two', email: owner2Email, password: makeTestCredential('tenant2') })
  });
  const token2 = reg2.body?.token;
  const vaultId2 = reg2.body?.user?.vaultId;

  // Tenant 2 attempts to restore into Tenant 1's vault
  const unauthorizedRestore = await request('/api/backup/restore', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token2}` },
    body: JSON.stringify({
      vaultId: testVaultId,
      backupData: sampleBackup,
      mode: 'merge'
    })
  });
  assert(unauthorizedRestore.status === 403, 'Tenant Isolation', 'Cross-tenant backup restore strictly FORBIDDEN with HTTP 403');

  // Tenant 2 attempts to export Tenant 1's backup
  const unauthorizedExport = await request(`/api/backup/export?vaultId=${testVaultId}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token2}` }
  });
  assert(unauthorizedExport.status === 403, 'Tenant Isolation', 'Cross-tenant backup export strictly FORBIDDEN with HTTP 403');

  // When Tenant 2 restores a backup into their own vault, records are scoped exclusively to vaultId2
  const tenant2OwnRestore = await request('/api/backup/restore', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token2}` },
    body: JSON.stringify({
      vaultId: vaultId2,
      backupData: sampleBackup,
      mode: 'merge'
    })
  });
  assert(tenant2OwnRestore.status === 200, 'Tenant Isolation', 'Tenant 2 can restore into their own vault');
  assert(tenant2OwnRestore.body?.vault?.vaultId === vaultId2, 'Tenant Isolation', 'Data is stored strictly in Tenant 2 vault');

  // Verify Tenant 1 vault was completely untouched
  const checkTenant1Vault = await request(`/api/cloud-sync/vault/${testVaultId}`, {
    headers: testHeaders
  });
  assert(checkTenant1Vault.body?.vault?.transactions?.length === 2, 'Tenant Isolation', 'Tenant 1 vault remains completely untouched');

  // ============================================================================
  // Test Category 7: Cross-Device Restoration Simulation
  // ============================================================================
  console.log('\n--- Test Category 7: Cross-Device Restoration Simulation ---');

  // Device 1 pushes complete 9-domain dataset to Tenant 1 vault
  const device1Data = {
    transactions: [{ id: 'tx_dev1_salary', amount: 5000, type: 'income', category: 'Salary', date: '2026-11-01' }],
    accounts: [{ id: 'acc_dev1_bank', type: 'card', label: 'Primary Bank' }],
    accountTransfers: [{ id: 'tr_dev1_1', fromAccountId: 'acc_dev1_bank', toAccountId: 'acc_dev1_cash', amount: 200 }],
    budgetLimits: { Rent: 1500, Groceries: 600 },
    allocationsMode: 'target_pct',
    allocationsMonth: '2026-11',
    customCategories: ['Tech', 'Subscriptions'],
    stockData: [{ id: 'stk_dev1_item', name: 'Wireless Router', currentStock: 5 }],
    pharmacyData: [{ id: 'med_dev1_item', name: 'Vitamin C 1000mg', currentStock: 60, unit: 'sachets', schedule: 'after breakfast' }],
    vehicles: [{ id: 'veh_dev1_car', make: 'Honda', model: 'Civic', plate: 'CIV-2026' }],
    fuels: [{ id: 'fuel_dev1_1', vehicleId: 'veh_dev1_car', liters: 45, cost: 80, date: '2026-11-02' }],
    maint: [{ id: 'maint_dev1_1', vehicleId: 'veh_dev1_car', service: 'Brake inspection', cost: 120 }],
    rentalProperties: [{ id: 'prop_dev1_condo', title: 'Skyline Condo 12A', city: 'Metropolis' }],
    rentalContracts: [{ id: 'cntr_dev1_1', propertyId: 'prop_dev1_condo', tenantName: 'David Lee', rentAmount: 1800 }],
    rentalNotifications: [{ id: 'notif_dev1_1', type: 'contract_expiry', message: 'Lease expiring soon', date: '2026-11-01' }],
    userSettings: { theme: 'dark', currency: 'EUR', autoSync: true }
  };

  const pushDev1 = await request(`/api/cloud-sync/vault/${testVaultId}`, {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify(device1Data)
  });
  assert(pushDev1.status === 200, 'Cross-Device Simulation', 'Device 1 pushed all 9 modules to cloud vault');

  // Device 2 logs in from fresh browser, pulls the vault
  const pullDev2 = await request(`/api/cloud-sync/vault/${testVaultId}`, {
    method: 'GET',
    headers: testHeaders
  });
  assert(pullDev2.status === 200, 'Cross-Device Simulation', 'Device 2 pulls vault from cloud');
  const d2Vault = pullDev2.body?.vault;

  // Verify all 9 domains are hydrated for Device 2
  assert(d2Vault?.transactions?.some((t: any) => t.id === 'tx_dev1_salary'), 'Cross-Device Simulation', '1. Financial transactions hydrated on Device 2');
  assert(d2Vault?.accounts?.some((a: any) => a.id === 'acc_dev1_bank'), 'Cross-Device Simulation', '1. Payment accounts hydrated on Device 2');
  assert(d2Vault?.accountTransfers?.some((tr: any) => tr.id === 'tr_dev1_1'), 'Cross-Device Simulation', '1. Transfers hydrated on Device 2');
  assert(d2Vault?.budgetLimits?.Rent === 1500, 'Cross-Device Simulation', '2. Budgets hydrated on Device 2');
  assert(d2Vault?.customCategories?.includes('Tech'), 'Cross-Device Simulation', '2. Custom categories hydrated on Device 2');
  assert(d2Vault?.stockData?.some((s: any) => s.id === 'stk_dev1_item'), 'Cross-Device Simulation', '3. Stock inventory hydrated on Device 2');
  assert(d2Vault?.pharmacyData?.some((p: any) => p.id === 'med_dev1_item'), 'Cross-Device Simulation', '3. Pharmacy stock hydrated on Device 2');
  assert(d2Vault?.vehicles?.some((v: any) => v.id === 'veh_dev1_car'), 'Cross-Device Simulation', '5. Vehicles fleet hydrated on Device 2');
  assert(d2Vault?.fuels?.some((f: any) => f.id === 'fuel_dev1_1'), 'Cross-Device Simulation', '6. Fuel logs hydrated on Device 2');
  assert(d2Vault?.maint?.some((m: any) => m.id === 'maint_dev1_1'), 'Cross-Device Simulation', '7. Maintenance history hydrated on Device 2');
  assert(d2Vault?.rentalProperties?.some((p: any) => p.id === 'prop_dev1_condo'), 'Cross-Device Simulation', '8. Rental properties hydrated on Device 2');
  assert(d2Vault?.rentalContracts?.some((c: any) => c.id === 'cntr_dev1_1'), 'Cross-Device Simulation', '8. Rental contracts hydrated on Device 2');
  assert(d2Vault?.rentalNotifications?.some((n: any) => n.id === 'notif_dev1_1'), 'Cross-Device Simulation', '9. Rental notifications hydrated on Device 2');
  assert(d2Vault?.userSettings?.currency === 'EUR', 'Cross-Device Simulation', '9. User settings hydrated on Device 2');

  // ============================================================================
  // Test Category 8: Backward Compatibility with Legacy v1 Backups
  // ============================================================================
  console.log('\n--- Test Category 8: Backward Compatibility with Legacy v1 Backups ---');

  const legacyV1Backup = {
    pro_transactions: [
      { id: 'tx_leg_1', amount: 320, type: 'expense', category: 'Hardware', date: '2026-09-15', description: 'Legacy router' }
    ],
    pro_accounts: [
      { id: 'acc_leg_1', type: 'bank', label: 'Legacy Bank' }
    ],
    pro_stock: [
      { id: 'stk_leg_1', name: 'Legacy Olive Oil', currentStock: 3, unit: 'Bottle' }
    ],
    pro_vehicles: [
      { id: 'veh_leg_1', make: 'Nissan', model: 'Sunny', plate: 'LEG-999' }
    ],
    pro_vehicle_fuel: [
      { id: 'fuel_leg_1', vehicleId: 'veh_leg_1', liters: 25, cost: 350 }
    ],
    pro_rental_contracts_v1: [
      { id: 'cntr_leg_1', propertyId: 'prop_leg_1', rentAmount: 850 }
    ],
    pro_rental_properties_v1: [
      { id: 'prop_leg_1', title: 'Legacy Downtown Studio' }
    ]
  };

  const validateLegacy = await request('/api/backup/validate', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: legacyV1Backup })
  });
  assert(validateLegacy.status === 200, 'Legacy Compatibility', 'Legacy backup validation returned HTTP 200');
  assert(validateLegacy.body?.valid === true, 'Legacy Compatibility', 'Legacy backup recognized as valid');
  assert(validateLegacy.body?.incompatibilities?.some((inc: string) => inc.includes('Legacy backup format')), 'Legacy Compatibility', 'Incompatibilities report flagged legacy format migration');

  const restoreLegacy = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: legacyV1Backup, mode: 'merge' })
  });
  assert(restoreLegacy.status === 200, 'Legacy Compatibility', 'Legacy backup successfully normalized and restored');
  const vaultWithLegacy = restoreLegacy.body?.vault;
  assert(vaultWithLegacy?.transactions?.some((t: any) => t.id === 'tx_leg_1'), 'Legacy Compatibility', 'Legacy transaction restored');
  assert(vaultWithLegacy?.vehicles?.some((v: any) => v.id === 'veh_leg_1'), 'Legacy Compatibility', 'Legacy vehicle restored');
  assert(vaultWithLegacy?.rentalContracts?.some((c: any) => c.id === 'cntr_leg_1'), 'Legacy Compatibility', 'Legacy rental contract restored');

  // ============================================================================
  // Test Category 9: Phase 1.1.2.5.1 Backup Integrity & Fail-Closed Validation
  // ============================================================================
  console.log('\n--- Test Category 9: Phase 1.1.2.5.1 Backup Integrity & Fail-Closed Validation ---');

  // Snapshot current vault state to verify no rejected restore mutates target vault
  const preCat9Res = await request(`/api/cloud-sync/vault/${testVaultId}`, { headers: testHeaders });
  const preCat9TxnCount = preCat9Res.body?.vault?.transactions?.length || 0;
  const preCat9AccCount = preCat9Res.body?.vault?.accounts?.length || 0;

  // Export clean baseline v2.0.0 backup envelope directly from server
  const baseExportRes = await request(`/api/backup/export?vaultId=${testVaultId}&module=all`, {
    method: 'GET',
    headers: testHeaders
  });
  const baseEnvelope = baseExportRes.body?.backup;

  // 9.1 Valid v2.0.0 backup passes checksum & integrity verification
  const val91 = await request('/api/backup/validate', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: baseEnvelope })
  });
  assert(
    val91.status === 200 && val91.body?.valid === true && val91.body?.checksumVerified === true && val91.body?.classification === 'v2_checksum_verified' && val91.body?.restoreAllowed === true,
    'Integrity 9.1',
    'Valid v2.0.0 backup passes SHA-256 verification and is classified as v2_checksum_verified'
  );

  // 9.2 Tampered transaction amount (without updating checksum) fails validate & restore independently
  const tamperedTxnAmountPayload = JSON.parse(JSON.stringify(baseEnvelope));
  tamperedTxnAmountPayload.modules.financial.transactions[0].amount = 9999999;
  const val92 = await request('/api/backup/validate', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: tamperedTxnAmountPayload })
  });
  assert(
    val92.status === 200 && val92.body?.valid === false && val92.body?.checksumVerified === false && val92.body?.restoreAllowed === false,
    'Integrity 9.2a',
    'Tampered transaction amount rejected by /api/backup/validate (checksumVerified=false)'
  );
  const res92 = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: tamperedTxnAmountPayload, mode: 'replace' })
  });
  assert(res92.status === 400 && res92.body?.ok === false, 'Integrity 9.2b', 'Tampered transaction amount rejected independently by /api/backup/restore (HTTP 400)');

  // 9.3 Tampered account balance / initialBalance fails checksum & invalid balance type fails record check
  const tamperedAccBalancePayload = JSON.parse(JSON.stringify(baseEnvelope));
  if (tamperedAccBalancePayload.modules.financial.accounts.length > 0) {
    tamperedAccBalancePayload.modules.financial.accounts[0].initialBalance = 88888888;
  } else {
    tamperedAccBalancePayload.modules.financial.accounts.push({ id: 'acc_tamper', type: 'bank', label: 'Tamper Bank', initialBalance: 88888888 });
  }
  const val93 = await request('/api/backup/validate', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: tamperedAccBalancePayload })
  });
  assert(
    val93.status === 200 && val93.body?.valid === false && val93.body?.checksumVerified === false,
    'Integrity 9.3a',
    'Tampered account balance rejected by /api/backup/validate'
  );
  const res93 = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: tamperedAccBalancePayload, mode: 'replace' })
  });
  assert(res93.status === 400 && res93.body?.ok === false, 'Integrity 9.3b', 'Tampered account balance rejected by /api/backup/restore (HTTP 400)');

  // 9.4 Missing v2.0.0 checksum rejected & NEVER silently classified as legacy v1.0.0
  const missingChecksumPayload = JSON.parse(JSON.stringify(baseEnvelope));
  delete missingChecksumPayload.checksum;
  const val94 = await request('/api/backup/validate', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: missingChecksumPayload })
  });
  assert(
    val94.status === 200 && val94.body?.valid === false && val94.body?.classification === 'rejected' && val94.body?.detectedVersion === '2.0.0',
    'Integrity 9.4a',
    'Missing v2.0.0 checksum rejected and NOT misclassified as legacy'
  );
  const res94 = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: missingChecksumPayload, mode: 'merge' })
  });
  assert(res94.status === 400 && res94.body?.ok === false, 'Integrity 9.4b', 'Missing v2.0.0 checksum rejected on /api/backup/restore (HTTP 400)');

  // 9.5 Truncated backup (missing module section & summary count mismatch) rejected fail-closed
  const truncatedPayload = JSON.parse(JSON.stringify(baseEnvelope));
  delete truncatedPayload.modules.fleet;
  truncatedPayload.checksum = computeModulesChecksum(truncatedPayload.modules);
  const val95 = await request('/api/backup/validate', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: truncatedPayload })
  });
  assert(
    val95.status === 200 && val95.body?.valid === false && val95.body?.errors?.some((e: any) => e.code?.includes('TRUNCATED')),
    'Integrity 9.5a',
    'Truncated backup missing required module section rejected'
  );
  const res95 = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: truncatedPayload, mode: 'merge' })
  });
  assert(res95.status === 400 && res95.body?.ok === false, 'Integrity 9.5b', 'Truncated backup rejected on /api/backup/restore (HTTP 400)');

  // 9.6 Invalid envelope format rejected
  const invalidFormatPayload = JSON.parse(JSON.stringify(baseEnvelope));
  invalidFormatPayload.format = 'evil-custom-format';
  const val96 = await request('/api/backup/validate', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: invalidFormatPayload })
  });
  assert(
    val96.status === 200 && val96.body?.valid === false && val96.body?.errors?.some((e: any) => e.code === 'UNSUPPORTED_FORMAT'),
    'Integrity 9.6a',
    'Invalid envelope format flagged with UNSUPPORTED_FORMAT and valid=false'
  );
  const res96 = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: invalidFormatPayload, mode: 'merge' })
  });
  assert(res96.status === 400 && res96.body?.ok === false, 'Integrity 9.6b', 'Invalid envelope format rejected on /api/backup/restore (HTTP 400)');

  // 9.7 Module vs top-level alias mismatch rejected even when modules checksum matches
  const aliasMismatchPayload = JSON.parse(JSON.stringify(baseEnvelope));
  aliasMismatchPayload.transactions = [
    ...(aliasMismatchPayload.transactions || []),
    { id: 'tx_injected_alias', date: '2026-11-20', amount: 12345, type: 'income', description: 'Injected alias only' }
  ];
  const val97 = await request('/api/backup/validate', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: aliasMismatchPayload })
  });
  assert(
    val97.status === 200 && val97.body?.valid === false && val97.body?.errors?.some((e: any) => e.code === 'ALIAS_MISMATCH'),
    'Integrity 9.7a',
    'Module vs top-level alias mismatch detected even when modules checksum matches'
  );
  const res97 = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: aliasMismatchPayload, mode: 'merge' })
  });
  assert(res97.status === 400 && res97.body?.ok === false, 'Integrity 9.7b', 'Module/top-level alias mismatch rejected on /api/backup/restore (HTTP 400)');

  // 9.8 Malformed record with freshly computed checksum is STILL rejected fail-closed (never silently discarded)
  const malformedModules = JSON.parse(JSON.stringify(sampleBackupModules));
  malformedModules.financial.transactions.push({ id: 'tx_malformed_fail_closed', date: '2026-11-21', amount: -42, type: 'expense', description: 'Bad negative' });
  const malformedSignedPayload = {
    format: 'forecaster-pro-backup',
    schemaVersion: '2.0.0',
    organizationId: testVaultId,
    checksum: computeModulesChecksum(malformedModules),
    modules: malformedModules
  };
  const val98 = await request('/api/backup/validate', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: malformedSignedPayload })
  });
  assert(
    val98.status === 200 && val98.body?.valid === false && val98.body?.invalidRecordCount === 1,
    'Integrity 9.8a',
    'Single malformed record marks entire backup valid=false (no partial silent pass)'
  );
  const res98 = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: malformedSignedPayload, mode: 'replace' })
  });
  assert(res98.status === 400 && res98.body?.ok === false, 'Integrity 9.8b', 'Restore fails closed (HTTP 400) instead of silently discarding malformed record');

  // 9.9 Unsupported version rejected
  const unsupportedVerPayload = JSON.parse(JSON.stringify(baseEnvelope));
  unsupportedVerPayload.schemaVersion = '3.5.0';
  const val99 = await request('/api/backup/validate', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: unsupportedVerPayload })
  });
  assert(
    val99.status === 200 && val99.body?.valid === false && val99.body?.errors?.some((e: any) => e.code === 'UNSUPPORTED_VERSION'),
    'Integrity 9.9a',
    'Unsupported schemaVersion rejected with UNSUPPORTED_VERSION'
  );
  const res99 = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: unsupportedVerPayload, mode: 'merge' })
  });
  assert(res99.status === 400 && res99.body?.ok === false, 'Integrity 9.9b', 'Unsupported version rejected on /api/backup/restore (HTTP 400)');

  // 9.10 Valid legacy v1.0.0 compatibility preserved under explicit policy, while corrupt legacy is rejected
  const val910Valid = await request('/api/backup/validate', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: legacyV1Backup })
  });
  assert(
    val910Valid.status === 200 && val910Valid.body?.valid === true && val910Valid.body?.classification === 'legacy_v1_unchecksummed' && val910Valid.body?.integrityStatus === 'legacy_exempt',
    'Integrity 9.10a',
    'Genuine legacy v1.0.0 classified explicitly as legacy_v1_unchecksummed'
  );
  const corruptLegacyPayload = {
    pro_transactions: [{ id: 'tx_leg_ok', amount: 50, type: 'expense', date: '2026-10-01' }],
    transactions: [{ id: 'tx_leg_conflict', amount: 999, type: 'income', date: '2026-10-01' }]
  };
  const res910Corrupt = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: corruptLegacyPayload, mode: 'merge' })
  });
  assert(res910Corrupt.status === 400 && res910Corrupt.body?.ok === false, 'Integrity 9.10b', 'Conflicting legacy alias payload rejected fail-closed');

  // 9.11 Verify target vault remained 100% untouched after all independent /api/backup/restore rejections
  const postCat9Res = await request(`/api/cloud-sync/vault/${testVaultId}`, { headers: testHeaders });
  assert(
    postCat9Res.body?.vault?.transactions?.length === preCat9TxnCount && postCat9Res.body?.vault?.accounts?.length === preCat9AccCount,
    'Integrity 9.11',
    'Vault remained completely untouched across all failed restore attempts (fail-closed)'
  );

  // 9.12 Client fail-closed behavior: validation API unavailable does NOT authorize restore
  const appCoreCode = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/app-core.js'), 'utf-8');
  const confirmBtnState = { disabled: false, classes: new Set<string>(), innerHTML: '' };
  const modalState = { classes: new Set<string>(['hidden']) };
  const toastCalls: Array<{ msg: string; type: string }> = [];
  let restoreCalls = 0;

  const mockClassList = (set: Set<string>) => ({
    add: (...c: string[]) => c.forEach(x => set.add(x)),
    remove: (...c: string[]) => c.forEach(x => set.delete(x)),
    contains: (c: string) => set.has(c)
  });

  const makeMockEl = (id: string) => {
    if (id === 'bk-confirm-restore-btn') {
      return {
        get disabled() { return confirmBtnState.disabled; },
        set disabled(v: boolean) { confirmBtnState.disabled = !!v; },
        classList: mockClassList(confirmBtnState.classes),
        innerHTML: ''
      };
    }
    if (id === 'backup-restore-review-modal') {
      return { classList: mockClassList(modalState.classes) };
    }
    return { textContent: '', innerHTML: '', value: '', className: '', appendChild: () => {}, classList: mockClassList(new Set()) };
  };

  const localStore = new Map<string, string>();
  const sandbox: any = {
    console,
    JSON,
    Array,
    Object,
    Number,
    String,
    Boolean,
    Math,
    Date,
    Promise,
    Error,
    Uint8Array,
    TextEncoder,
    crypto,
    setTimeout,
    clearTimeout,
    localStorage: {
      getItem: (k: string) => localStore.get(k) ?? null,
      setItem: (k: string, v: string) => localStore.set(k, String(v)),
      removeItem: (k: string) => localStore.delete(k)
    },
    document: {
      getElementById: makeMockEl,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ textContent: '', innerHTML: '', className: '', appendChild: () => {} })
    },
    addEventListener: () => {},
    triggerToast: (msg: string, type: string) => { toastCalls.push({ msg, type }); },
    ForecasterCloudSync: {
      getVaultId: () => testVaultId,
      validateBackup: async () => { throw new Error('Simulated /api/backup/validate 503 Unavailable'); },
      restoreBackup: async () => { restoreCalls++; return { ok: true }; }
    },
    FileReader: class MockFileReader {
      onload: any = null;
      readAsText(_file: any) {
        if (this.onload) {
          this.onload({ target: { result: JSON.stringify(baseEnvelope) } });
        }
      }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(appCoreCode, sandbox);
  sandbox.triggerToast = (msg: string, type: string) => { toastCalls.push({ msg, type }); };

  const mockFileInput = { files: [{ name: 'test-backup.json' }], value: 'test-backup.json' };
  sandbox.importBackupJSON({ target: mockFileInput });
  await new Promise(resolve => setTimeout(resolve, 40));

  assert(
    sandbox._pendingBackupData === null &&
    sandbox._pendingValidationReport === null &&
    confirmBtnState.disabled === true &&
    modalState.classes.has('hidden') &&
    restoreCalls === 0 &&
    toastCalls.some(t => t.type === 'error'),
    'Integrity 9.12a',
    'Client importBackupJSON() fails closed when validation API is unavailable (no fallback valid=true)'
  );

  // Also test confirmExecuteRestore() refuses to run when validation failed / missing
  await sandbox.confirmExecuteRestore();
  assert(restoreCalls === 0, 'Integrity 9.12b', 'confirmExecuteRestore() blocks restoration without passed validation');

  // And test when /api/backup/validate returns { ok: true, valid: false, restoreAllowed: false }
  sandbox.ForecasterCloudSync.validateBackup = async () => ({
    ok: true,
    valid: false,
    restoreAllowed: false,
    errors: [{ module: 'envelope', id: 'checksum', reason: 'Checksum mismatch' }],
    incompatibilities: [],
    moduleSummary: {}
  });
  sandbox.importBackupJSON({ target: { files: [{ name: 'tampered.json' }], value: 'tampered.json' } });
  await new Promise(resolve => setTimeout(resolve, 40));
  await sandbox.confirmExecuteRestore();
  assert(
    sandbox._pendingBackupData === null && confirmBtnState.disabled === true && restoreCalls === 0,
    'Integrity 9.12c',
    'Client blocks restore when server validation returns valid=false'
  );

  // ============================================================================
  // Test Category 10: Complete Module Restore, Offline Clean Export, & Auth Persistence
  // ============================================================================
  console.log('\n--- Test Category 10: Complete Module Restore, Offline Clean Export & Auth Persistence ---');

  // 10.1 Full v2.0.0 Restore Round-Trip with spareParts, hiddenItems, tenants, receipts, depositDeductions, suiteConfig, userProfile
  const fullRoundTripRes = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: envelope, mode: 'replace', selectedModules: ['all'] })
  });
  assert(fullRoundTripRes.status === 200 && fullRoundTripRes.body?.ok === true, 'Full Snapshot Restore', 'Full v2.0.0 snapshot with all modules restored successfully');
  const restoredVault = fullRoundTripRes.body?.vault;
  assert(restoredVault?.spareParts?.some((p: any) => p.id === 'part_seed_2'), 'Full Snapshot Restore', 'spareParts restored intact');
  assert(
    restoredVault?.hiddenItems?.some((h: any) => h.id === 'stk_hidden_seed_1') &&
    restoredVault?.stockData?.some((s: any) => s.id === 'stk_hidden_seed_1' && s.isHidden === true),
    'Full Snapshot Restore',
    'hiddenItems restored and isHidden flag synced onto inventory items'
  );
  assert(restoredVault?.medicalCases?.some((c: any) => c.id === 'medcase_seed_1'), 'Full Snapshot Restore', 'medicalCases restored intact');
  assert(restoredVault?.medicalDeductionLogs?.some((l: any) => l.id === 'medded_seed_1'), 'Full Snapshot Restore', 'medicalDeductionLogs restored intact');
  assert(restoredVault?.rentalTenants?.some((t: any) => t.id === 'ten_seed_1'), 'Full Snapshot Restore', 'rentalTenants restored intact');
  assert(restoredVault?.rentalReceipts?.some((r: any) => r.id === 'rcpt_seed_1'), 'Full Snapshot Restore', 'rentalReceipts restored intact');
  assert(restoredVault?.rentalDepositDeductions?.some((d: any) => d.id === 'ded_seed_1'), 'Full Snapshot Restore', 'rentalDepositDeductions restored intact');
  assert(restoredVault?.rentalSuiteConfig?.landlord?.fullName === 'Sample Landlord', 'Full Snapshot Restore', 'rentalSuiteConfig restored intact');
  assert(restoredVault?.profileUser?.email === synthOwnerEmail, 'Full Snapshot Restore', 'Sanitized userProfile restored into vault');

  // 10.2 Offline Client downloadBackupJSON() produces clean v2.0.0 envelope without duplicate root keys
  let downloadedJsonStr = '';
  const offlineStore = new Map<string, string>([
    ['forecaster_auth_user', JSON.stringify({ id: 'u_offline_1', name: 'Offline Owner', email: 'offline@test.local', role: 'owner', vaultId: testVaultId })],
    ['pro_stock', JSON.stringify([{ id: 'stk_off_1', name: 'Filter', category: 'Spare Parts', itemType: 'vehicle-spare-part', isHidden: true }])],
    ['pro_medical_cases_v1', JSON.stringify([{ id: 'medcase_off_1', title: 'Offline Clinic Visit', patientName: 'Self', date: '2026-11-05', status: 'active', medications: [] }])],
    ['pro_medical_deduction_logs_v1', JSON.stringify([{ id: 'medded_off_1', medicalCaseId: 'medcase_off_1', itemNameSnapshot: 'Panadol', quantityDeducted: 2, stockBefore: 10, stockAfter: 8, status: 'deducted' }])],
    ['pro_rental_tenants_v1', JSON.stringify([{ id: 'ten_off_1', name: 'Tenant One' }])],
    ['pro_rental_receipts_v1', JSON.stringify([{ id: 'rcp_off_1', receiptNumber: 'R-101', amount: 5000 }])],
    ['pro_rental_deposit_deductions_v1', JSON.stringify([{ id: 'ded_off_1', amount: 250, reason: 'Cleaning' }])],
    ['pro_rental_suite_config_v1', JSON.stringify({ landlord: { fullName: 'Sample Landlord' } })]
  ]);
  const offlineSandbox: any = {
    console, JSON, Array, Object, Number, String, Boolean, Math, Date, Promise, Error, Set, Map, Uint8Array, TextEncoder,
    crypto,
    setTimeout, clearTimeout,
    localStorage: {
      getItem: (k: string) => offlineStore.get(k) ?? null,
      setItem: (k: string, v: string) => offlineStore.set(k, String(v)),
      removeItem: (k: string) => offlineStore.delete(k)
    },
    Blob: class MockBlob {
      constructor(parts: any[]) { downloadedJsonStr = parts.join(''); }
    },
    URL: { createObjectURL: () => 'blob://mock', revokeObjectURL: () => {} },
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ href: '', download: '', click: () => {}, remove: () => {} }),
      body: { appendChild: () => {} }
    },
    addEventListener: () => {},
    triggerToast: () => {}
  };
  offlineSandbox.window = offlineSandbox;
  offlineSandbox.globalThis = offlineSandbox;
  vm.runInNewContext(appCoreCode, offlineSandbox);
  await offlineSandbox.downloadBackupJSON('all');
  const offlineExport = downloadedJsonStr ? JSON.parse(downloadedJsonStr) : null;
  assert(
    offlineExport?.schemaVersion === '2.0.0' &&
    offlineExport?.modules?.inventory?.medicalCases?.length === 1 &&
    offlineExport?.modules?.inventory?.medicalDeductionLogs?.length === 1 &&
    offlineExport?.modules?.inventory?.spareParts?.length === 1 &&
    offlineExport?.modules?.inventory?.hiddenItems?.length === 1 &&
    offlineExport?.modules?.rentals?.tenants?.length === 1 &&
    offlineExport?.modules?.rentals?.receipts?.length === 1 &&
    offlineExport?.modules?.rentals?.depositDeductions?.length === 1 &&
    offlineExport?.modules?.rentals?.suiteConfig?.landlord?.fullName === 'Sample Landlord' &&
    offlineExport?.modules?.settings?.userProfile?.email === 'offline@test.local' &&
    duplicateRootKeys.every((k) => offlineExport?.[k] === undefined),
    'Offline Client Export',
    'Client offline v2.0.0 Full Snapshot includes all missing modules, userProfile, and omits duplicate root arrays'
  );

  // 10.3 Auth Persistence on Reload & Non-Wiping Sign Out
  const indexHtmlContent = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
  const publicIndexHtmlContent = fs.readFileSync(path.resolve(process.cwd(), 'public/index.html'), 'utf-8');
  assert(
    !indexHtmlContent.includes('Guest User') && !indexHtmlContent.includes('Peter B.') &&
    !publicIndexHtmlContent.includes('Guest User') && !publicIndexHtmlContent.includes('Peter B.'),
    'Auth Persistence UI',
    'index.html and public/index.html do not hardcode Guest User or stale fallback labels'
  );

  const authManagerCode = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/auth-manager.js'), 'utf-8');
  const persistedUser = { id: 'u_persist_1', name: 'Sample Owner', email: 'owner@test.local', role: 'owner', vaultId: 'vault_owner' };
  const authStore = new Map<string, string>([
    ['forecaster_auth_user', JSON.stringify(persistedUser)],
    ['forecaster_auth_token', 'tok_persist_123'],
    ['pro_transactions', JSON.stringify([{ id: 'tx_keep_1', amount: 100 }])],
    ['pro_rental_properties_v1', JSON.stringify([{ id: 'prop_keep_1', title: 'Unit 101' }])],
    ['pro_vehicles', JSON.stringify([{ id: 'veh_sample_sedan_1', plate: 'PLT-1001' }])]
  ]);
  const authSandbox: any = {
    console, JSON, Object, Array, Promise, Error, Date, Set,
    setTimeout, clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    localStorage: {
      getItem: (k: string) => authStore.get(k) ?? null,
      setItem: (k: string, v: string) => authStore.set(k, String(v)),
      removeItem: (k: string) => authStore.delete(k)
    },
    document: {
      readyState: 'loading',
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ id: '', className: '', innerHTML: '', appendChild: () => {}, remove: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} }, style: {} }),
      body: { appendChild: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} } },
      addEventListener: () => {}
    },
    addEventListener: () => {},
    fetch: async () => { throw new Error('Simulated offline reload'); }
  };
  authSandbox.window = authSandbox;
  authSandbox.globalThis = authSandbox;
  vm.runInNewContext(authManagerCode, authSandbox);
  await authSandbox.ForecasterAuth.init();
  assert(
    authSandbox.ForecasterAuth.isLoggedIn() === true &&
    authSandbox.ForecasterAuth.getUser()?.email === 'owner@test.local' &&
    authStore.get('forecaster_auth_token') === 'tok_persist_123',
    'Auth Persistence Reload',
    'Cached localStorage auth session persists across reload even when network verification is unavailable'
  );

  // Include safe UI preferences alongside user caches to confirm Sign Out purges user data while keeping UI prefs
  authStore.set('pro_medical_cases_v1', JSON.stringify([{ id: 'mc_purge_1', title: 'Purge Test' }]));
  authStore.set('pro_medical_deduction_logs_v1', JSON.stringify([{ id: 'md_purge_1', quantityDeducted: 1 }]));
  authStore.set('pro_theme', 'dark');
  authStore.set('forecaster_lang', 'en');
  await authSandbox.ForecasterAuth.logout();
  assert(
    authSandbox.ForecasterAuth.isLoggedIn() === false &&
    authStore.get('forecaster_explicit_logout') === 'true' &&
    authStore.get('pro_theme') === 'dark' &&
    authStore.get('forecaster_lang') === 'en' &&
    !authStore.has('forecaster_auth_user') &&
    !authStore.has('forecaster_auth_token') &&
    !authStore.has('pro_transactions') &&
    !authStore.has('pro_medical_cases_v1') &&
    !authStore.has('pro_medical_deduction_logs_v1') &&
    !authStore.has('pro_rental_properties_v1') &&
    !authStore.has('pro_vehicles'),
    'Sign-Out Cache Purge',
    'Sign Out purges all cached user/workspace/vehicle/rental records while preserving explicit logout and UI prefs'
  );

  // 10.4 Unauthenticated Empty Hydration, Isolated In-Memory Demo Mode & Sensitive Field Scrubbing
  const unauthStore = new Map<string, string>([
    ['pro_transactions', JSON.stringify([{ id: 'tx_leaked_1', amount: 999 }])],
    ['pro_accounts', JSON.stringify([{ id: 'acc_leaked_1', label: 'Leaked Account' }])],
    ['pro_stock', JSON.stringify([{ id: 'stk_leaked_1', name: 'Leaked Stock' }])],
    ['pro_pharmacy', JSON.stringify([{ id: 'phm_leaked_1', name: 'Leaked Med' }])],
    ['pro_medical_cases_v1', JSON.stringify([{ id: 'medcase_leaked_1', title: 'Leaked Medical Case' }])],
    ['pro_medical_deduction_logs_v1', JSON.stringify([{ id: 'medded_leaked_1', quantityDeducted: 2 }])]
  ]);
  const unauthSandbox: any = {
    console, JSON, Array, Object, Number, String, Boolean, Math, Date, Promise, Error, Set, Map,
    crypto,
    setTimeout, clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    localStorage: {
      getItem: (k: string) => unauthStore.get(k) ?? null,
      setItem: (k: string, v: string) => unauthStore.set(k, String(v)),
      removeItem: (k: string) => unauthStore.delete(k)
    },
    document: {
      readyState: 'loading',
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ id: '', className: '', innerHTML: '', appendChild: () => {}, remove: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} }, style: {} }),
      body: { appendChild: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} } },
      addEventListener: () => {}
    },
    addEventListener: () => {},
    triggerToast: () => {}
  };
  unauthSandbox.window = unauthSandbox;
  unauthSandbox.globalThis = unauthSandbox;
  vm.runInNewContext(appCoreCode, unauthSandbox);
  unauthSandbox.loadIntegratedDatabases();
  assert(
    Array.isArray(unauthSandbox.transactions) && unauthSandbox.transactions.length === 0 &&
    Array.isArray(unauthSandbox.accounts) && unauthSandbox.accounts.length === 0 &&
    Array.isArray(unauthSandbox.stockData) && unauthSandbox.stockData.length === 0 &&
    Array.isArray(unauthSandbox.pharmacyData) && unauthSandbox.pharmacyData.length === 0 &&
    Array.isArray(unauthSandbox.medicalCases) && unauthSandbox.medicalCases.length === 0 &&
    Array.isArray(unauthSandbox.medicalDeductionLogs) && unauthSandbox.medicalDeductionLogs.length === 0,
    'Unauthenticated Empty Hydration',
    'Unauthenticated state does not hydrate leftover pro_* records from localStorage'
  );

  // Isolated In-Memory Demo Mode (zero localStorage writes + full memory clear on exit)
  const demoStore = new Map<string, string>();
  const demoSandbox: any = {
    console, JSON, Array, Object, Number, String, Boolean, Math, Date, Promise, Error, Set, Map,
    crypto,
    setTimeout, clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    localStorage: {
      getItem: (k: string) => demoStore.get(k) ?? null,
      setItem: (k: string, v: string) => demoStore.set(k, String(v)),
      removeItem: (k: string) => demoStore.delete(k),
      get length() { return demoStore.size; },
      key: (i: number) => Array.from(demoStore.keys())[i] ?? null
    },
    document: {
      readyState: 'loading',
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ id: '', className: '', innerHTML: '', appendChild: () => {}, remove: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} }, style: {} }),
      body: { appendChild: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} } },
      addEventListener: () => {}
    },
    addEventListener: () => {},
    triggerToast: () => {}
  };
  demoSandbox.window = demoSandbox;
  demoSandbox.globalThis = demoSandbox;
  vm.runInNewContext(appCoreCode, demoSandbox);
  vm.runInNewContext(authManagerCode, demoSandbox);
  demoSandbox.ForecasterAuth.enterDemoMode();
  demoSandbox.transactions.push({ id: 'tx_demo_user_added', amount: 123 });
  demoSandbox.saveTransactionsDatabase();
  const demoActiveOk =
    demoSandbox.ForecasterAuth.isDemoMode() === true &&
    demoSandbox.transactions.length > 0 &&
    demoSandbox.accounts.length > 0 &&
    Array.isArray(demoSandbox.medicalCases) && demoSandbox.medicalCases.length > 0 &&
    Array.isArray(demoSandbox.medicalDeductionLogs) && demoSandbox.medicalDeductionLogs.length > 0 &&
    demoStore.size === 0;

  // Test Medical File operations inside Demo Mode (0 localStorage writes, stock guard, deduction & restoration)
  const demoPanadol = demoSandbox.pharmacyData.find((m: any) => m.id === 'phm_med_panadol');
  const panadolBefore = Number(demoPanadol?.quantity || 0);
  const createdCaseRes = demoSandbox.saveMedicalCaseData({
    title: 'Demo Fever Check',
    patientName: 'Demo Child',
    date: '2026-11-10',
    status: 'active',
    notes: 'Dr. Demo',
    medications: [{ pharmacyItemId: 'phm_med_panadol', quantityDeducted: 4, note: 'After meals' }]
  });
  const panadolAfterDeduct = Number(demoPanadol?.quantity || 0);
  const currentStockAfterDeduct = Number(demoPanadol?.currentStock || 0);
  const createdMed = createdCaseRes.medicalCase?.medications?.[0];
  const editReduceRes = demoSandbox.saveMedicalCaseData({
    id: createdCaseRes.medicalCase?.id,
    title: 'Demo Fever Check',
    patientName: 'Demo Child',
    date: '2026-11-10',
    status: 'ongoing',
    notes: 'Reduced dose',
    medications: [{ deductionId: createdMed?.deductionId, pharmacyItemId: 'phm_med_panadol', quantityDeducted: 2, note: 'Reduced' }]
  }, { reconcileChoice: 'restore' });
  const panadolAfterEditRestore = Number(demoPanadol?.quantity || 0);
  const excessGuardRes = demoSandbox.dispenseMedicationToCase(createdCaseRes.medicalCase?.id, {
    pharmacyItemId: 'phm_med_panadol',
    quantityDeducted: 999
  });
  const clampedRes = demoSandbox.dispenseMedicationToCase(
    createdCaseRes.medicalCase?.id,
    { pharmacyItemId: 'phm_med_panadol', quantityDeducted: 999 },
    { clampInsufficient: true }
  );
  const panadolAfterClamp = Number(demoPanadol?.quantity || 0);
  const deleteRestoreRes = demoSandbox.deleteMedicalCaseById(createdCaseRes.medicalCase?.id, { restoreStock: true });
  const panadolAfterRestore = Number(demoPanadol?.quantity || 0);

  // Bilingual AR/EN check
  demoStore.set('forecaster_lang', 'ar');
  const arTabLabel = demoSandbox.getMedicalI18n().tabMedical;
  demoStore.delete('forecaster_lang');
  const enTabLabel = demoSandbox.getMedicalI18n().tabMedical;

  assert(
    createdCaseRes.ok === true && panadolAfterDeduct === panadolBefore - 4 && currentStockAfterDeduct === panadolAfterDeduct,
    'Medical File Auto-Deduction',
    'Creating a medical case deducts pharmacy quantity & currentStock accurately',
    `ok=${createdCaseRes.ok}, err=${createdCaseRes.error || createdCaseRes.code}, before=${panadolBefore}, after=${panadolAfterDeduct}, cur=${currentStockAfterDeduct}`
  );
  assert(
    editReduceRes.ok === true && panadolAfterEditRestore === panadolBefore - 2,
    'Medical File Edit Reconciliation',
    'Reducing a dispensed medication on edit restores difference back to Pharmacy Stock',
    `ok=${editReduceRes.ok}, before=${panadolBefore}, afterEdit=${panadolAfterEditRestore}`
  );
  assert(
    excessGuardRes.ok === false && excessGuardRes.code === 'INSUFFICIENT_STOCK' && clampedRes.ok === true && panadolAfterClamp === 0,
    'Medical File Insufficient Stock Guard',
    'Excess deduction is blocked cleanly and explicit clamp sets remaining stock to 0 without negative values',
    `excessCode=${excessGuardRes.code}, clampOk=${clampedRes.ok}, afterClamp=${panadolAfterClamp}`
  );
  assert(
    deleteRestoreRes.ok === true && panadolAfterRestore === panadolBefore &&
    demoSandbox.medicalDeductionLogs.some((l: any) => l.status === 'restored' && l.medicalCaseId === createdCaseRes.medicalCase?.id),
    'Medical File Delete Reconciliation',
    'Deleting a medical case with restore restores units to Pharmacy Stock and writes restoration audit log',
    `deleteOk=${deleteRestoreRes.ok}, before=${panadolBefore}, afterRestore=${panadolAfterRestore}`
  );
  assert(
    arTabLabel === 'الملف الطبي' && enTabLabel === 'Medical File' && demoStore.size === 0,
    'Medical File Bilingual & Demo Isolation',
    'Medical File supports AR/EN labels and performs 0 localStorage writes in Demo Mode',
    `ar=${arTabLabel}, en=${enTabLabel}, storeSize=${demoStore.size}`
  );

  demoSandbox.ForecasterAuth.exitDemoMode();
  const demoClearedOk =
    demoSandbox.ForecasterAuth.isDemoMode() === false &&
    demoSandbox.transactions.length === 0 &&
    demoSandbox.accounts.length === 0 &&
    demoSandbox.medicalCases.length === 0 &&
    demoSandbox.medicalDeductionLogs.length === 0 &&
    demoStore.size === 0;
  assert(
    demoActiveOk && demoClearedOk,
    'Isolated In-Memory Demo Mode',
    'Demo Mode uses synthetic memory-only data with zero localStorage writes and wipes cleanly on exit'
  );

  // Sensitive Fields Scrubbed from Plaintext Storage
  const sbBridgeCode = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/supabase-bridge.js'), 'utf-8');
  const scrubSandbox: any = {
    console, JSON, Array, Object, Set, Map, String, RegExp, Date, Promise, Error,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: { getElementById: () => null, addEventListener: () => {} },
    addEventListener: () => {}
  };
  scrubSandbox.window = scrubSandbox;
  scrubSandbox.globalThis = scrubSandbox;
  vm.runInNewContext(sbBridgeCode, scrubSandbox);
  const scrubbedSample = scrubSandbox.ForecasterStorageSecurity.scrubSensitiveForStorage({
    id: 'veh_1',
    make: 'Generic Motors',
    plate: 'PLT-100',
    chassisNumber: 'SECRET-CHS-999',
    engineNumber: 'SECRET-ENG-888',
    compulsoryInsuranceNumber: 'SECRET-INS-777',
    vin: 'SECRET-VIN-666',
    tenantNationalId: '29901010199999',
    nationalId: '29901010199999',
    deedNumber: 'DEED-999',
    contractReference: 'LC-999'
  });
  assert(
    scrubbedSample.plate === 'PLT-100' &&
    scrubbedSample.chassisNumber === undefined &&
    scrubbedSample.engineNumber === undefined &&
    scrubbedSample.compulsoryInsuranceNumber === undefined &&
    scrubbedSample.vin === undefined &&
    scrubbedSample.tenantNationalId === undefined &&
    scrubbedSample.nationalId === undefined &&
    scrubbedSample.deedNumber === undefined &&
    scrubbedSample.contractReference === undefined,
    'Sensitive Field Storage Scrub',
    'National IDs, deed/contract references, VIN, chassis, engine, and insurance numbers are omitted from plaintext storage'
  );

  // ============================================================================
  // Test Category 13: Fractional Dosages, Box/Strip Conversion & Cancel Rollback
  // ============================================================================
  console.log('\n--- Test Category 13: Fractional Dosages, Box/Strip Conversion & Cancel Rollback ---');

  const medFractionStore = new Map<string, string>();
  const medFractionSandbox: any = {
    console, Math, Number, parseFloat, parseInt, isNaN, isFinite,
    Date, JSON, Array, Object, Set, Map, String, RegExp, Error, Promise,
    encodeURIComponent, decodeURIComponent,
    setTimeout: () => 0, clearTimeout: () => {},
    localStorage: {
      getItem: (k: string) => medFractionStore.has(k) ? medFractionStore.get(k)! : null,
      setItem: (k: string, v: string) => { medFractionStore.set(k, String(v)); },
      removeItem: (k: string) => { medFractionStore.delete(k); }
    },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: {
      getElementById: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ id: '', className: '', innerHTML: '', dataset: {}, appendChild: () => {}, remove: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} }, style: {} }),
      body: { appendChild: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} } },
      addEventListener: () => {}
    },
    addEventListener: () => {},
    triggerToast: () => {}
  };
  medFractionSandbox.window = medFractionSandbox;
  medFractionSandbox.globalThis = medFractionSandbox;
  vm.runInNewContext(appCoreCode, medFractionSandbox);
  vm.runInNewContext(authManagerCode, medFractionSandbox);
  medFractionSandbox.ForecasterAuth.enterDemoMode();

  // Seed legacy 1:1 tablet item and 20-pill-per-box item in-memory
  medFractionSandbox.pharmacyData = [
    {
      id: 'phm_legacy_1to1',
      name: 'Legacy Tablet 10mg',
      quantity: 10,
      currentStock: 10,
      unit: 'tablets',
      threshold: 2,
      price: 5,
      consumptionLogs: []
    },
    {
      id: 'phm_box_20pills',
      name: 'Augmentin Box 20s',
      quantity: 2,
      currentStock: 2,
      unit: 'packs',
      trackingUnit: 'box',
      tabletsPerUnit: 20,
      threshold: 0.5,
      price: 180,
      consumptionLogs: []
    }
  ];
  medFractionSandbox.medicalCases = [];
  medFractionSandbox.medicalDeductionLogs = [];

  // 13.1 Unrestricted fractional and whole dosages on 1:1 item (0.125, 0.25, 0.5, 0.75, 1.0, 2.5)
  const legacyFracCase = medFractionSandbox.saveMedicalCaseData({
    title: 'Fractional Titration Protocol',
    patientName: 'Test Patient',
    date: '2026-12-01',
    status: 'active',
    medications: [
      { pharmacyItemId: 'phm_legacy_1to1', quantityDeducted: 0.125 },
      { pharmacyItemId: 'phm_legacy_1to1', quantityDeducted: 0.25 },
      { pharmacyItemId: 'phm_legacy_1to1', quantityDeducted: 0.5 },
      { pharmacyItemId: 'phm_legacy_1to1', quantityDeducted: 0.75 },
      { pharmacyItemId: 'phm_legacy_1to1', quantityDeducted: 1.0 },
      { pharmacyItemId: 'phm_legacy_1to1', quantityDeducted: 2.5 }
    ]
  });
  const legacyItem = medFractionSandbox.pharmacyData.find((m: any) => m.id === 'phm_legacy_1to1');
  const invalidZeroRes = medFractionSandbox.dispenseMedicationToCase(legacyFracCase.medicalCase?.id, {
    pharmacyItemId: 'phm_legacy_1to1',
    dosageRequested: 0
  });
  const invalidNegRes = medFractionSandbox.dispenseMedicationToCase(legacyFracCase.medicalCase?.id, {
    pharmacyItemId: 'phm_legacy_1to1',
    dosageRequested: -1
  });
  const invalidNanRes = medFractionSandbox.dispenseMedicationToCase(legacyFracCase.medicalCase?.id, {
    pharmacyItemId: 'phm_legacy_1to1',
    dosageRequested: 'abc'
  });
  assert(
    legacyFracCase.ok === true &&
    medFractionSandbox.getPharmacyTabletsPerUnit(legacyItem) === 1 &&
    legacyItem.quantity === 4.875 &&
    invalidZeroRes.ok === false && invalidZeroRes.code === 'VALIDATION' &&
    invalidNegRes.ok === false && invalidNegRes.code === 'VALIDATION' &&
    invalidNanRes.ok === false && invalidNanRes.code === 'VALIDATION',
    'Unrestricted Fractional Dosages',
    'Accepts 0.125/0.25/0.5/0.75/1.0/2.5 on legacy 1:1 item (10 - 5.125 = 4.875) and rejects 0, negative, and NaN',
    `ok=${legacyFracCase.ok}, qty=${legacyItem?.quantity}, zero=${invalidZeroRes.code}, neg=${invalidNegRes.code}, nan=${invalidNanRes.code}`
  );

  // 13.2 Box/Strip unit conversion (2 boxes * 20 pills/box = 40 pills)
  const boxCase = medFractionSandbox.saveMedicalCaseData({
    title: 'Box Conversion Case',
    patientName: 'Test Child',
    date: '2026-12-02',
    status: 'active',
    medications: [
      { pharmacyItemId: 'phm_box_20pills', dosageRequested: 0.25, deductionUnit: 'tablet', note: 'Quarter pill' }
    ]
  });
  const boxItem = medFractionSandbox.pharmacyData.find((m: any) => m.id === 'phm_box_20pills');
  const afterQuarterPill = Number(boxItem?.quantity || 0);
  const halfPillDispense = medFractionSandbox.dispenseMedicationToCase(boxCase.medicalCase?.id, {
    pharmacyItemId: 'phm_box_20pills',
    dosageRequested: 0.5,
    deductionUnit: 'tablet',
    note: 'Half pill'
  });
  const afterHalfPill = Number(boxItem?.quantity || 0);
  const fullPillDispense = medFractionSandbox.dispenseMedicationToCase(boxCase.medicalCase?.id, {
    pharmacyItemId: 'phm_box_20pills',
    dosageRequested: 1.0,
    deductionUnit: 'tablet',
    note: 'Whole pill mistake'
  });
  const afterOnePill = Number(boxItem?.quantity || 0);
  assert(
    boxCase.ok === true &&
    afterQuarterPill === 1.9875 &&
    halfPillDispense.ok === true && afterHalfPill === 1.9625 &&
    fullPillDispense.ok === true && afterOnePill === 1.9125 &&
    medFractionSandbox.formatStockQty(afterOnePill * 20) === '38.25',
    'Box/Strip to Tablet Conversion',
    'Deducts 0.25 -> 1.9875, +0.50 -> 1.9625, +1.0 -> 1.9125 boxes (38.25 pills remaining)',
    `after0.25=${afterQuarterPill}, after0.5=${afterHalfPill}, after1.0=${afterOnePill}`
  );

  // 13.3 Cancel / Remove mistaken medication restores exact batch stock and marks audit log cancelled
  const mistakeDeductionId = fullPillDispense.entry?.deductionId;
  const cancelRes = medFractionSandbox.removeMedicalCaseMedication(
    boxCase.medicalCase?.id,
    mistakeDeductionId,
    { restoreStock: true, cancelLog: true }
  );
  const afterCancelQty = Number(boxItem?.quantity || 0);
  const cancelledAuditLog = medFractionSandbox.medicalDeductionLogs.find((l: any) => l.id === mistakeDeductionId);
  const stillInCase = (boxCase.medicalCase?.medications || []).some((m: any) => m.deductionId === mistakeDeductionId);

  // Also verify graceful cancel when target pharmacy item was deleted
  const deletedBatchCase = medFractionSandbox.saveMedicalCaseData({
    title: 'Deleted Batch Rollback Guard',
    patientName: 'Test Guard',
    date: '2026-12-03',
    status: 'active',
    medications: [{ pharmacyItemId: 'phm_legacy_1to1', quantityDeducted: 0.375 }]
  });
  const delMedEntry = deletedBatchCase.medicalCase?.medications?.[0];
  medFractionSandbox.pharmacyData = medFractionSandbox.pharmacyData.filter((m: any) => m.id !== 'phm_legacy_1to1');
  const missingBatchCancelRes = medFractionSandbox.removeMedicalCaseMedication(
    deletedBatchCase.medicalCase?.id,
    delMedEntry?.deductionId,
    { restoreStock: true, cancelLog: true }
  );

  assert(
    cancelRes.ok === true &&
    cancelRes.restored === true &&
    afterCancelQty === 1.9625 &&
    !stillInCase &&
    cancelledAuditLog?.status === 'cancelled' &&
    typeof cancelledAuditLog?.cancelledAt === 'string' &&
    missingBatchCancelRes.ok === true &&
    missingBatchCancelRes.missingItem === true &&
    medFractionStore.size === 0,
    'Cancel / Remove Mistaken Medication Rollback',
    'Atomically removes medication from case, restores 0.05 boxes (1.9125 -> 1.9625), marks log cancelled, and handles deleted batch cleanly',
    `afterCancel=${afterCancelQty}, status=${cancelledAuditLog?.status}, missingItem=${missingBatchCancelRes.missingItem}, demoWrites=${medFractionStore.size}`
  );

  // 13.4 Backup export, validate, and restore round-trip with fractional balances & cancelled logs
  const fracVaultPayload = {
    pharmacyData: JSON.parse(JSON.stringify(medFractionSandbox.pharmacyData)),
    medicalCases: JSON.parse(JSON.stringify(medFractionSandbox.medicalCases)),
    medicalDeductionLogs: JSON.parse(JSON.stringify(medFractionSandbox.medicalDeductionLogs))
  };
  await request(`/api/cloud-sync/vault/${testVaultId}`, {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify(fracVaultPayload)
  });
  const fracExport = await request(`/api/backup/export?vaultId=${testVaultId}`, {
    method: 'GET',
    headers: testHeaders
  });
  const fracBackup = fracExport.body?.backup;
  const fracValidate = await request('/api/backup/validate', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: fracBackup })
  });
  const fracRestore = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: fracBackup, mode: 'replace', selectedModules: ['inventory'] })
  });
  const restoredBox = fracRestore.body?.vault?.pharmacyData?.find((m: any) => m.id === 'phm_box_20pills');
  const restoredCancelLog = fracRestore.body?.vault?.medicalDeductionLogs?.find((l: any) => l.id === mistakeDeductionId);
  assert(
    fracExport.status === 200 &&
    fracValidate.status === 200 &&
    fracValidate.body?.valid === true &&
    fracRestore.status === 200 &&
    restoredBox?.quantity === 1.9625 &&
    restoredBox?.trackingUnit === 'box' &&
    restoredBox?.tabletsPerUnit === 20 &&
    restoredCancelLog?.status === 'cancelled',
    'Fractional Pharmacy Backup & Restore Round-Trip',
    'v2.0.0 export, validate, and restore preserve fractional stock (1.9625), trackingUnit/tabletsPerUnit metadata, and cancelled logs',
    `qty=${restoredBox?.quantity}, tpu=${restoredBox?.tabletsPerUnit}, logStatus=${restoredCancelLog?.status}`
  );

  // ============================================================================
  // Test Category 14: Orphaned Stock Deduction History Cleanup & Sync
  // ============================================================================
  console.log('\n--- Test Category 14: Orphaned Stock Deduction History Cleanup & Sync ---');

  const domElements: Record<string, any> = {
    'medical-deduction-history-rows': { innerHTML: '' },
    'medhistory-tab-count': { textContent: '0' },
    'medfile-tab-count': { textContent: '0' },
    'medical-cases-list': { innerHTML: '' },
    'medical-file-header-stats': { innerHTML: '' },
    'medical-file-kpis': { innerHTML: '' },
    'medhistory-search': { value: '' },
    'medhistory-filter-status': { value: 'all' },
    'medhistory-filter-case': { value: 'all', innerHTML: '' }
  };
  const orphanStore = new Map<string, string>();
  const orphanSandbox: any = {
    console, Math, Number, parseFloat, parseInt, isNaN, isFinite,
    Date, JSON, Array, Object, Set, Map, String, RegExp, Error, Promise,
    encodeURIComponent, decodeURIComponent,
    setTimeout: () => 0, clearTimeout: () => {},
    localStorage: {
      getItem: (k: string) => orphanStore.has(k) ? orphanStore.get(k)! : null,
      setItem: (k: string, v: string) => { orphanStore.set(k, String(v)); },
      removeItem: (k: string) => { orphanStore.delete(k); }
    },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: {
      getElementById: (id: string) => domElements[id] || null,
      querySelectorAll: () => [],
      createElement: () => ({ id: '', className: '', innerHTML: '', dataset: {}, appendChild: () => {}, remove: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} }, style: {} }),
      body: { appendChild: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} } },
      addEventListener: () => {}
    },
    addEventListener: () => {},
    triggerToast: () => {}
  };
  orphanSandbox.window = orphanSandbox;
  orphanSandbox.globalThis = orphanSandbox;
  vm.runInNewContext(appCoreCode, orphanSandbox);
  vm.runInNewContext(authManagerCode, orphanSandbox);
  orphanSandbox.ForecasterAuth.enterDemoMode();

  orphanSandbox.pharmacyData = [
    { id: 'phm_orp_a', name: 'Ibuprofen 400mg', quantity: 10, currentStock: 10, unit: 'tablets', threshold: 2, price: 3, consumptionLogs: [] },
    { id: 'phm_orp_b', name: 'Amoxicillin Box 10s', quantity: 5, currentStock: 5, unit: 'packs', trackingUnit: 'box', tabletsPerUnit: 10, threshold: 1, price: 90, consumptionLogs: [] }
  ];
  orphanSandbox.medicalCases = [];
  orphanSandbox.medicalDeductionLogs = [];

  // 14.1 Create case with 2 medicines (whole + fractional box->pill conversion), remove 1 medicine
  const caseOneRes = orphanSandbox.saveMedicalCaseData({
    title: 'Ear Infection',
    patientName: 'Patient One',
    date: '2026-12-10',
    status: 'active',
    medications: [
      { pharmacyItemId: 'phm_orp_a', quantityDeducted: 1.5, note: 'Morning' },
      { pharmacyItemId: 'phm_orp_b', dosageRequested: 2.5, deductionUnit: 'tablet', note: 'Evening' }
    ]
  });
  const caseTwoRes = orphanSandbox.saveMedicalCaseData({
    title: 'Active Migraine',
    patientName: 'Patient Two',
    date: '2026-12-11',
    status: 'active',
    medications: [
      { pharmacyItemId: 'phm_orp_a', quantityDeducted: 0.5, note: 'Keep active' }
    ]
  });
  const itemA = orphanSandbox.pharmacyData.find((m: any) => m.id === 'phm_orp_a');
  const itemB = orphanSandbox.pharmacyData.find((m: any) => m.id === 'phm_orp_b');
  const medBEntry = caseOneRes.medicalCase?.medications?.find((m: any) => m.pharmacyItemId === 'phm_orp_b');

  // Remove only medicine B from Case One
  const singleRemoveRes = orphanSandbox.removeMedicalCaseMedication(
    caseOneRes.medicalCase?.id,
    medBEntry?.deductionId,
    { restoreStock: true, cancelLog: true }
  );
  orphanSandbox.renderMedicalFileViews();
  const activeAfterSingleRemove = orphanSandbox.getActiveMedicalDeductionLogs();
  const histHtmlAfterSingleRemove = domElements['medical-deduction-history-rows'].innerHTML;

  assert(
    singleRemoveRes.ok === true &&
    itemB.quantity === 5 &&
    itemA.quantity === 8 &&
    activeAfterSingleRemove.length === 2 &&
    !activeAfterSingleRemove.some((l: any) => l.id === medBEntry?.deductionId) &&
    !histHtmlAfterSingleRemove.includes('Amoxicillin Box 10s') &&
    histHtmlAfterSingleRemove.includes('Ear Infection') &&
    histHtmlAfterSingleRemove.includes('Active Migraine') &&
    domElements['medhistory-tab-count'].textContent === '2',
    'Single Medicine Removal History Cleanup',
    'Removing Amoxicillin from case restores only Amoxicillin stock (5 boxes) and removes its entry from active deduction history UI',
    `qtyB=${itemB.quantity}, qtyA=${itemA.quantity}, activeLen=${activeAfterSingleRemove.length}, tabCount=${domElements['medhistory-tab-count'].textContent}`
  );

  // 14.2 Delete Case One cleanly: restores only un-reversed Ibuprofen (1.5 -> 9.5) without double-restoring Amoxicillin, purges Case One from active history
  const delCaseOneRes = orphanSandbox.deleteMedicalCaseById(caseOneRes.medicalCase?.id, { restoreStock: true });
  orphanSandbox.renderMedicalFileViews();
  const activeAfterDeleteCase = orphanSandbox.getActiveMedicalDeductionLogs();
  const histHtmlAfterDeleteCase = domElements['medical-deduction-history-rows'].innerHTML;
  const caseOneDedLog = orphanSandbox.medicalDeductionLogs.find((l: any) => l.medicalCaseId === caseOneRes.medicalCase?.id && l.pharmacyItemId === 'phm_orp_a' && l.status === 'deleted_case');

  assert(
    delCaseOneRes.ok === true &&
    itemA.quantity === 9.5 &&
    itemB.quantity === 5 &&
    Boolean(caseOneDedLog) &&
    activeAfterDeleteCase.length === 1 &&
    activeAfterDeleteCase[0].medicalCaseId === caseTwoRes.medicalCase?.id &&
    !histHtmlAfterDeleteCase.includes('Ear Infection') &&
    histHtmlAfterDeleteCase.includes('Active Migraine') &&
    domElements['medhistory-tab-count'].textContent === '1',
    'Deleted Case Cascade History Cleanup',
    'Deleting Ear Infection restores only remaining Ibuprofen (8 -> 9.5) with zero double-restore and removes all Ear Infection rows from active history UI',
    `qtyA=${itemA.quantity}, qtyB=${itemB.quantity}, activeLen=${activeAfterDeleteCase.length}, hasDeletedMarker=${Boolean(caseOneDedLog)}`
  );

  // 14.3 Inject manual/imported stale orphan logs (with missing caseId AND legacy title-only orphan) + standalone historical log
  orphanSandbox.medicalDeductionLogs.push(
    {
      id: 'medded_stale_orphan_id',
      createdAt: '2026-12-01T10:00:00.000Z',
      medicalCaseId: 'medcase_non_existent_999',
      medicalCaseTitle: 'Ghost Deleted Visit',
      patientName: 'Ghost',
      pharmacyItemId: 'phm_orp_a',
      itemNameSnapshot: 'Ghost Medicine X',
      quantityDeducted: 1,
      stockBefore: 10,
      stockAfter: 9,
      unit: 'tablets',
      status: 'deducted'
    },
    {
      id: 'medded_legacy_orphan_title_only',
      createdAt: '2026-12-01T11:00:00.000Z',
      medicalCaseTitle: 'Legacy Deleted Case Without ID',
      patientName: 'Legacy',
      itemNameSnapshot: 'Legacy Orphan Syrup',
      quantityDeducted: 2,
      stockBefore: 5,
      stockAfter: 3,
      unit: 'ml',
      status: 'deducted'
    }
  );
  const recFirst = orphanSandbox.reconcileOrphanMedicalDeductionLogs({ persist: false });
  const recSecond = orphanSandbox.reconcileOrphanMedicalDeductionLogs({ persist: false });
  orphanSandbox.renderMedicalFileViews();
  const activeAfterOrphanClean = orphanSandbox.getActiveMedicalDeductionLogs();
  const histHtmlAfterOrphanClean = domElements['medical-deduction-history-rows'].innerHTML;
  const staleFlagged = orphanSandbox.medicalDeductionLogs.find((l: any) => l.id === 'medded_stale_orphan_id');
  const legacyFlagged = orphanSandbox.medicalDeductionLogs.find((l: any) => l.id === 'medded_legacy_orphan_title_only');

  assert(
    recFirst.changed === true &&
    recFirst.reconciledCount === 2 &&
    recSecond.changed === false &&
    staleFlagged?.status === 'deleted_case' &&
    legacyFlagged?.status === 'deleted_case' &&
    activeAfterOrphanClean.length === 1 &&
    !histHtmlAfterOrphanClean.includes('Ghost Medicine X') &&
    !histHtmlAfterOrphanClean.includes('Legacy Orphan Syrup') &&
    histHtmlAfterOrphanClean.includes('Active Migraine') &&
    orphanStore.size === 0,
    'Idempotent Orphan Reconciliation & UI Filtering',
    'Safely flags ID-based and legacy title-based orphan logs without touching valid cases, is idempotent, and excludes orphans from UI',
    `rec1=${recFirst.reconciledCount}, rec2=${recSecond.changed}, activeLen=${activeAfterOrphanClean.length}, demoWrites=${orphanStore.size}`
  );

  // 14.4 JSON backup export/restore keeps deduction history synced with existing medical cases
  await request(`/api/cloud-sync/vault/${testVaultId}`, {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({
      pharmacyData: JSON.parse(JSON.stringify(orphanSandbox.pharmacyData)),
      medicalCases: JSON.parse(JSON.stringify(orphanSandbox.medicalCases)),
      medicalDeductionLogs: JSON.parse(JSON.stringify(orphanSandbox.medicalDeductionLogs))
    })
  });
  const orpExport = await request(`/api/backup/export?vaultId=${testVaultId}`, {
    method: 'GET',
    headers: testHeaders
  });
  const orpBackup = orpExport.body?.backup;
  const orpRestore = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: orpBackup, mode: 'replace', selectedModules: ['inventory'] })
  });
  const restoredOrpCases = orpRestore.body?.vault?.medicalCases || [];
  const restoredOrpLogs = orpRestore.body?.vault?.medicalDeductionLogs || [];
  orphanSandbox.medicalCases = restoredOrpCases;
  orphanSandbox.medicalDeductionLogs = restoredOrpLogs;
  orphanSandbox.reconcileOrphanMedicalDeductionLogs({ persist: false });
  const activePostRestore = orphanSandbox.getActiveMedicalDeductionLogs();

  assert(
    orpExport.status === 200 &&
    orpRestore.status === 200 &&
    restoredOrpCases.length === 1 &&
    activePostRestore.length === 1 &&
    activePostRestore[0].medicalCaseId === caseTwoRes.medicalCase?.id &&
    restoredOrpLogs.some((l: any) => l.id === 'medded_stale_orphan_id' && l.status === 'deleted_case'),
    'Backup Export & Restore Sync for Deduction History',
    'Restoring v2.0.0 backup preserves synced active medicalCases & medicalDeductionLogs with zero re-activated orphans',
    `cases=${restoredOrpCases.length}, activePostRestore=${activePostRestore.length}`
  );

  // ============================================================================
  // Test Category 15: Insights Report Integration & Define Allocations Linkage
  // ============================================================================
  console.log('\n--- Test Category 15: Insights Report Integration & Define Allocations Linkage ---');

  const insightsIndexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  const hasNoStandaloneInsightsView = !insightsIndexHtml.includes('id="view-insights"') && !insightsIndexHtml.includes("switchView('insights'");
  const hasInsightsReportButton = insightsIndexHtml.includes('id="btn-insight-insights"') && insightsIndexHtml.includes("selectInsight('insights')") && insightsIndexHtml.includes('>Insights</h4>');
  assert(
    hasNoStandaloneInsightsView && hasInsightsReportButton,
    'Insights Standalone Tab Removed & Report Type Added',
    'Standalone Insights & Alerts tab is removed from navigation/views and "Insights" exists as a report type in Reports tab'
  );

  const reportDom: Record<string, any> = {
    'insight-report-content': { innerHTML: '' },
    'btn-insight-insights': { className: '' },
    'btn-insight-spending': { className: '' },
    'view-reports': { classList: { add: () => {}, remove: () => {}, toggle: () => {} }, style: {} },
    'view-dashboard': { classList: { add: () => {}, remove: () => {}, toggle: () => {} }, style: {} },
    'budget-income-input': { value: '10000' },
    'budget-expense-input': { value: '2000' }
  };
  const reportSandbox: any = {
    console, Math, Number, parseFloat, parseInt, isNaN, isFinite,
    Date, JSON, Array, Object, Set, Map, String, RegExp, Error, Promise,
    encodeURIComponent, decodeURIComponent,
    setTimeout: () => 0, clearTimeout: () => {},
    scrollTo: () => {},
    localStorage: {
      getItem: (k: string) => orphanStore.has(k) ? orphanStore.get(k)! : null,
      setItem: (k: string, v: string) => { orphanStore.set(k, String(v)); },
      removeItem: (k: string) => { orphanStore.delete(k); }
    },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: {
      getElementById: (id: string) => reportDom[id] || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ id: '', className: '', innerHTML: '', dataset: {}, appendChild: () => {}, remove: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} }, style: {} }),
      body: { appendChild: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} } },
      addEventListener: () => {}
    },
    addEventListener: () => {},
    triggerToast: () => {}
  };
  reportSandbox.window = reportSandbox;
  reportSandbox.globalThis = reportSandbox;
  vm.runInNewContext(appCoreCode, reportSandbox);
  reportSandbox.budgetLimits = { income: 10000, expense: 2000 };
  reportSandbox.transactions = [
    { id: 't_inc_1', date: '2026-12-01', type: 'income', category: 'Salary', amount: 3000, description: 'Partial salary' },
    { id: 't_exp_0', date: '2026-10-02', type: 'expense', category: 'Groceries', amount: 200, description: 'Prior groceries' },
    { id: 't_exp_1', date: '2026-12-02', type: 'expense', category: 'Groceries', amount: 1800, description: 'Groceries spike' }
  ];
  reportSandbox.updateMainBudgets();
  reportSandbox.selectInsight('insights');
  const renderedInsightsHtml = reportDom['insight-report-content'].innerHTML;
  const liveAlertsEvenWhenSpending = (() => {
    reportSandbox.selectInsight('spending');
    return reportSandbox.getFinancialAllocationAlertsHtml();
  })();
  reportSandbox.switchView('insights');

  assert(
    renderedInsightsHtml.includes('id="alerts-container"') &&
    renderedInsightsHtml.includes('id="insights-income-list"') &&
    renderedInsightsHtml.includes('id="insights-expense-list"') &&
    renderedInsightsHtml.includes('focusDefineAllocations()') &&
    renderedInsightsHtml.includes('Budget Ceiling Exceeded:') &&
    liveAlertsEvenWhenSpending.length > 0 &&
    reportSandbox.activeInsightId === 'insights',
    'Insights Report Preserves Define Allocations & Alert Functionality',
    'Insights report reflects budgetLimits from Define Allocations, links back via Adjust Ratios, preserves Notification Center alerts, and redirects legacy switchView("insights") to Reports'
  );

  // ============================================================================
  // 16. Multi-Visit Medical Cases, Umbrella Patients, Insurance Routing & Attachments
  // ============================================================================
  console.log('\n[Test Category 16] Multi-Visit Medical Cases, Family Umbrella, Ledger Routing & Security...');

  // 16.1 Demo Mode Zero-LocalStorage Isolation & Umbrella Options
  const mvDemoStore = new Map<string, string>();
  const mvDemoSandbox: any = {
    console, Math, Number, parseFloat, parseInt, isNaN, isFinite,
    Date, JSON, Array, Object, Set, Map, String, RegExp, Error, Promise,
    encodeURIComponent, decodeURIComponent,
    setTimeout: () => 0, clearTimeout: () => {},
    scrollTo: () => {},
    localStorage: {
      getItem: (k: string) => mvDemoStore.has(k) ? mvDemoStore.get(k)! : null,
      setItem: (k: string, v: string) => { mvDemoStore.set(k, String(v)); },
      removeItem: (k: string) => { mvDemoStore.delete(k); }
    },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ id: '', className: '', innerHTML: '', dataset: {}, appendChild: () => {}, remove: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} }, style: {} }),
      body: { appendChild: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} } },
      addEventListener: () => {}
    },
    addEventListener: () => {},
    triggerToast: () => {},
    isDemoUser: () => true,
    ForecasterAuth: {
      getUser: () => ({ id: 'usr_demo_primary', name: 'Demo Primary Holder', email: 'demo@forecaster.invalid' }),
      canEdit: () => true,
      canDeleteOrRestore: () => true
    }
  };
  mvDemoSandbox.window = mvDemoSandbox;
  mvDemoSandbox.globalThis = mvDemoSandbox;
  vm.runInNewContext(appCoreCode, mvDemoSandbox);
  mvDemoSandbox.medicalFamilyMembers = [{ id: 'fam_demo_1', name: 'Child Demo', relationship: 'child', note: 'Pediatric' }];
  mvDemoSandbox.__forecasterOrgMembersCache = [{ id: 'org_u2', name: 'Org Partner', email: 'partner@org.invalid' }];
  mvDemoSandbox.saveMedicalFamilyMembersDatabase();
  const umbrellaOpts = mvDemoSandbox.getMedicalPatientOptions();

  assert(
    umbrellaOpts.some((o: any) => o.source === 'primary' && o.name === 'Demo Primary Holder') &&
    umbrellaOpts.some((o: any) => o.source === 'family' && o.name === 'Child Demo') &&
    umbrellaOpts.some((o: any) => o.source === 'organization' && o.name === 'Org Partner') &&
    mvDemoStore.size === 0,
    'Umbrella Patient Options & Demo Zero-Storage Isolation',
    `Options count=${umbrellaOpts.length}, mvDemoStoreKeys=${mvDemoStore.size}`
  );

  // 16.2 Legacy Auto-Migration, Insurance 100%-Covered Zero-Tx Guard, Partial Co-Pay Routing & Cleanup
  const medStore = new Map<string, string>();
  medStore.set('forecaster_auth_token', 'tok_non_demo');
  medStore.set('forecaster_auth_user', JSON.stringify({ id: 'usr_med_1', name: 'Primary Parent', email: 'parent@med.local' }));
  const medSandbox: any = {
    console, Math, Number, parseFloat, parseInt, isNaN, isFinite,
    Date, JSON, Array, Object, Set, Map, String, RegExp, Error, Promise,
    encodeURIComponent, decodeURIComponent,
    setTimeout: () => 0, clearTimeout: () => {},
    scrollTo: () => {},
    localStorage: {
      getItem: (k: string) => medStore.has(k) ? medStore.get(k)! : null,
      setItem: (k: string, v: string) => { medStore.set(k, String(v)); },
      removeItem: (k: string) => { medStore.delete(k); }
    },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ id: '', className: '', innerHTML: '', dataset: {}, appendChild: () => {}, remove: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} }, style: {} }),
      body: { appendChild: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} } },
      addEventListener: () => {}
    },
    addEventListener: () => {},
    triggerToast: () => {},
    ForecasterAuth: {
      getUser: () => ({ id: 'usr_med_1', name: 'Primary Parent', email: 'parent@med.local' }),
      isLoggedIn: () => true,
      canEdit: () => true,
      canDeleteOrRestore: () => true
    }
  };
  medSandbox.window = medSandbox;
  medSandbox.globalThis = medSandbox;
  vm.runInNewContext(appCoreCode, medSandbox);

  // Legacy migration check
  const migratedLegacy = medSandbox.normalizeMedicalCaseRecord({
    id: 'medcase_legacy_1',
    title: 'Legacy Fever',
    patientName: 'Primary Parent',
    date: '2026-09-10',
    status: 'resolved',
    notes: 'Single-visit legacy notes',
    medications: [
      { deductionId: 'medded_leg_1', pharmacyItemId: 'phm_box_1', itemNameSnapshot: 'Panadol Box', quantityDeducted: 0.25, unit: 'boxes' }
    ]
  });
  assert(
    Array.isArray(migratedLegacy.visits) &&
    migratedLegacy.visits.length === 1 &&
    migratedLegacy.visits[0].visitDate === '2026-09-10' &&
    migratedLegacy.visits[0].prescriptions.length === 1 &&
    migratedLegacy.visits[0].prescriptions[0].source === 'home_stock' &&
    migratedLegacy.medications.length === 1,
    'Legacy Single-Visit Case Auto-Migrates to visits[]',
    `visits=${migratedLegacy.visits?.length}, meds=${migratedLegacy.medications?.length}`
  );

  // Seed accounts, pharmacy stock & clean transactions
  medSandbox.accounts = [{ id: 'acc_visa_1', type: 'card', label: 'Visa Medical', initialBalance: 5000 }];
  medSandbox.transactions = [];
  medSandbox.medicalCases = [];
  medSandbox.medicalDeductionLogs = [];
  medSandbox.pharmacyData = [
    { id: 'phm_box_1', name: 'Amoxil 500mg', currentStock: 2, quantity: 2, unit: 'boxes', tabletsPerUnit: 20, consumptionLogs: [] }
  ];

  // Step A: Save multi-visit case with 100% insurance coverage (netOutOfPocket === 0) => ZERO ledger txns
  const fullInsSave = medSandbox.saveMedicalCaseData({
    title: 'Annual Checkup',
    patientName: 'Primary Parent',
    status: 'active',
    visits: [{
      visitId: 'vis_100pct',
      visitDate: '2026-11-10',
      facilityType: 'clinic',
      doctorName: 'Dr. Nadia',
      specialty: 'Internal Medicine',
      billing: { grossAmount: 500, insuranceCovered: true, insuranceProvider: 'AXA', coverageMode: 'percent', coverageValue: 100, paymentMethodId: 'acc_visa_1' },
      labTests: [{ labId: 'lab_100pct', name: 'CBC', status: 'completed', grossAmount: 200, insuranceCovered: true, coverageMode: 'amount', coverageValue: 200, paymentMethodId: 'acc_visa_1' }],
      prescriptions: [
        { source: 'home_stock', pharmacyItemId: 'phm_box_1', dosageRequested: 5, deductionUnit: 'tablet', note: '1 pill every 8h' }
      ],
      attachments: [
        { docId: 'doc_ok_pdf', fileName: 'cbc.pdf', mimeType: 'application/pdf', sizeBytes: 1024, category: 'lab_result', dataUrl: 'data:application/pdf;base64,JVBERi0xLjQ=' },
        { docId: 'doc_bad_svg', fileName: 'xss.svg', mimeType: 'image/svg+xml', sizeBytes: 120, category: 'other', dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' }
      ]
    }]
  });

  const docsAfterNorm = medSandbox.getAllDocumentsForMedicalCase(fullInsSave.medicalCase);
  assert(
    fullInsSave.ok === true &&
    medSandbox.transactions.length === 0 &&
    medSandbox.pharmacyData[0].currentStock === 1.75 &&
    docsAfterNorm.length === 1 &&
    docsAfterNorm[0].docId === 'doc_ok_pdf' &&
    fullInsSave.medicalCase.totals.totalCovered === 700 &&
    fullInsSave.medicalCase.totals.totalOutOfPocket === 0,
    '100% Covered Case Creates Zero Ledger Transactions & Strips SVG Attachments',
    `txns=${medSandbox.transactions.length}, stock=${medSandbox.pharmacyData[0].currentStock}, docs=${docsAfterNorm.length}`
  );

  // Step B: Edit case to add Visit 2 with partial co-pay (80% covered of 600 => 120), uninsured lab (250), external Rx (300 gross, 200 covered => 100)
  const existingCase = fullInsSave.medicalCase;
  const homeRxBefore = existingCase.visits[0].prescriptions[0];
  const partialSave = medSandbox.saveMedicalCaseData({
    id: existingCase.id,
    title: 'Annual Checkup',
    patientName: 'Primary Parent',
    status: 'ongoing',
    visits: [
      { ...existingCase.visits[0], prescriptions: [homeRxBefore] },
      {
        visitId: 'vis_partial',
        visitDate: '2026-11-12',
        facilityType: 'hospital',
        doctorName: 'Dr. Kareem',
        specialty: 'Cardiology',
        billing: { grossAmount: 600, insuranceCovered: true, coverageMode: 'percent', coverageValue: 80, paymentMethodId: 'acc_visa_1' },
        labTests: [{ labId: 'lab_echo', name: 'Echo', status: 'ordered', approvalRequired: true, grossAmount: 250, insuranceCovered: false, paymentMethodId: 'acc_visa_1' }],
        prescriptions: [{ rxId: 'rx_ext_1', source: 'external_purchase', itemNameSnapshot: 'Concor 5mg', grossAmount: 300, insuranceCovered: true, coverageMode: 'amount', coverageValue: 200, paymentMethodId: 'acc_visa_1' }]
      }
    ]
  }, { reconcileChoice: 'keep' });

  const sumMedTxns = medSandbox.transactions.reduce((acc: number, tx: any) => acc + Number(tx.amount || 0), 0);
  assert(
    partialSave.ok === true &&
    medSandbox.transactions.length === 3 &&
    sumMedTxns === 470 &&
    medSandbox.transactions.every((tx: any) => tx.category === 'Medical' && tx.paymentMethodId === 'acc_visa_1') &&
    partialSave.medicalCase.totals.totalOutOfPocket === 470 &&
    partialSave.medicalCase.totals.totalCovered === 1380 &&
    medSandbox.pharmacyData[0].currentStock === 1.75,
    'Partial Coverage & External Rx Route Idempotently to Medical Ledger',
    `txns=${medSandbox.transactions.length}, sum=${sumMedTxns}, totalOOP=${partialSave.medicalCase.totals.totalOutOfPocket}, covered=${partialSave.medicalCase.totals.totalCovered}`
  );

  // Step C: Update Visit 2 consultation to 100% covered => removes stale consultation txn idempotently; then delete case => restores stock & cleans txns
  const updatedV2 = {
    ...partialSave.medicalCase.visits[1],
    billing: { ...partialSave.medicalCase.visits[1].billing, coverageValue: 100 }
  };
  const postEdit100 = medSandbox.saveMedicalCaseData({
    id: existingCase.id,
    title: 'Annual Checkup',
    patientName: 'Primary Parent',
    status: 'ongoing',
    visits: [partialSave.medicalCase.visits[0], updatedV2]
  }, { reconcileChoice: 'keep' });

  const txnsAfterEdit = medSandbox.transactions.length;
  const delRes = medSandbox.deleteMedicalCaseById(existingCase.id, { restoreStock: true });

  assert(
    postEdit100.ok === true &&
    txnsAfterEdit === 2 &&
    delRes.ok === true &&
    medSandbox.transactions.length === 0 &&
    medSandbox.pharmacyData[0].currentStock === 2,
    'Editing Coverage to 100% & Deleting Case Reconcile Transactions & Restore Stock',
    `txnsAfterEdit=${txnsAfterEdit}, txnsAfterDel=${medSandbox.transactions.length}, restoredStock=${medSandbox.pharmacyData[0].currentStock}`
  );

  // 16.3 Attachment Validator Enforces 5.00 MB Limit, Reports Actual vs Max MB, and Rejects SVG/HTML
  const svgCheck = medSandbox.validateMedicalAttachmentFile({ name: 'hack.svg', type: 'image/svg+xml', size: 200 });
  const htmlCheck = medSandbox.validateMedicalAttachmentFile({ name: 'index.html', type: 'text/html', size: 200 });
  const exact5MbCheck = medSandbox.validateMedicalAttachmentFile({ name: 'exact5mb.pdf', type: 'application/pdf', size: 5 * 1024 * 1024 });
  const over5MbCheck = medSandbox.validateMedicalAttachmentFile({ name: 'huge.pdf', type: 'application/pdf', size: 6 * 1024 * 1024 });
  const pngCheck = medSandbox.validateMedicalAttachmentFile({ name: 'rx.png', type: 'image/png', size: 4096 }, 'data:image/png;base64,iVBORw0KGgo=');
  assert(
    !svgCheck.ok &&
    !htmlCheck.ok &&
    exact5MbCheck.ok &&
    !over5MbCheck.ok &&
    /6\.00\s*MB/i.test(over5MbCheck.error || '') &&
    /5\.00\s*MB/i.test(over5MbCheck.error || '') &&
    pngCheck.ok,
    'Attachment Security Allowlist & 5.00 MB Limit Enforced With Actual vs Max MB Message',
    `svg=${svgCheck.ok}, html=${htmlCheck.ok}, exact5=${exact5MbCheck.ok}, over5=${over5MbCheck.ok}, msg=${over5MbCheck.error}, png=${pngCheck.ok}`
  );

  // 16.4 Server v2.0.0 Cloud Sync, RBAC, Backup Export/Validate/Restore Round-Trip for Multi-Visit, Imaging, File Links & Family Members
  const prePullRes = await request(`/api/cloud-sync/vault/${testVaultId}`, { headers: testHeaders });
  const curVault = prePullRes.body?.vault;
  const multiVisitServerCase = {
    id: 'medcase_mv_srv_1',
    title: 'Multi-Visit Ortho Followup',
    patientId: 'fam_srv_1',
    patientName: 'Spouse Member',
    date: '2026-11-15',
    latestVisitDate: '2026-11-15',
    status: 'ongoing',
    visits: [
      {
        visitId: 'vis_srv_1',
        visitDate: '2026-11-15',
        facilityType: 'clinic',
        doctorName: 'Dr. Hany',
        specialty: 'Orthopedics & Arthrology',
        billing: { grossAmount: 450, insuranceCovered: true, coverageMode: 'percent', coverageValue: 80, coveredAmount: 360, netOutOfPocket: 90, paymentMethodId: 'acc_seed_1' },
        labTests: [{ labId: 'lab_srv_1', name: 'Vitamin D Panel', status: 'completed', approvalRequired: true, attachmentIds: ['doc_srv_1'], grossAmount: 200, coveredAmount: 0, netOutOfPocket: 200 }],
        imagingTests: [{ imagingId: 'img_srv_1', name: 'رنين مغناطيسي / Raneen (MRI)', status: 'completed', approvalRequired: true, attachmentIds: ['doc_srv_1'], grossAmount: 1000, coveredAmount: 700, netOutOfPocket: 300 }],
        prescriptions: [{ rxId: 'rx_srv_1', source: 'external_purchase', itemNameSnapshot: 'Voltaren Gel', dosageInstructions: 'Apply twice daily', grossAmount: 120, coveredAmount: 0, netOutOfPocket: 120 }],
        attachments: [{ docId: 'doc_srv_1', fileName: 'mri-knee.png', mimeType: 'image/png', sizeBytes: 64, category: 'imaging', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }]
      }
    ],
    medications: [],
    totals: { totalGross: 1770, totalCovered: 1060, totalOutOfPocket: 710, totalVisitsCount: 1, totalLabsCount: 1, totalImagingCount: 1, totalDocsCount: 1 }
  };
  const srvFamilyList = [{ id: 'fam_srv_1', name: 'Spouse Member', relationship: 'spouse', note: 'Covered under corporate plan' }];

  const pushMvRes = await request(`/api/cloud-sync/vault/${testVaultId}`, {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({
      ...curVault,
      baseRevision: prePullRes.body?.revision,
      medicalCases: [multiVisitServerCase],
      medicalFamilyMembers: srvFamilyList
    })
  });

  const exportMvRes = await request(`/api/backup/export?vaultId=${testVaultId}&module=all`, { headers: testHeaders });
  const exportedEnvelope = exportMvRes.body?.backup;
  const validateMvRes = await request('/api/backup/validate', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: exportedEnvelope })
  });

  // Restore into a second isolated clean synthetic vault to verify full round-trip
  const synthTargetReg = await request('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Synthetic Medical Restore Target',
      email: `synth_med_target_${Date.now()}@backup-test.local`,
      password: makeTestCredential('med_target')
    })
  });
  const targetHeaders = { Authorization: `Bearer ${synthTargetReg.body?.token}` };
  const targetVaultId = synthTargetReg.body?.user?.vaultId;
  const restoreMvRes = await request('/api/backup/restore', {
    method: 'POST',
    headers: targetHeaders,
    body: JSON.stringify({ vaultId: targetVaultId, backupData: exportedEnvelope, mode: 'replace', selectedModules: ['all'] })
  });
  const restoredCase = restoreMvRes.body?.vault?.medicalCases?.[0];
  const restoredFamily = restoreMvRes.body?.vault?.medicalFamilyMembers;

  assert(
    pushMvRes.status === 200 &&
    exportMvRes.status === 200 &&
    validateMvRes.body?.valid === true &&
    validateMvRes.body?.checksumVerified === true &&
    restoreMvRes.status === 200 &&
    restoredCase?.visits?.length === 1 &&
    restoredCase?.visits?.[0]?.labTests?.[0]?.name === 'Vitamin D Panel' &&
    restoredCase?.visits?.[0]?.imagingTests?.[0]?.name === 'رنين مغناطيسي / Raneen (MRI)' &&
    restoredCase?.visits?.[0]?.imagingTests?.[0]?.attachmentIds?.[0] === 'doc_srv_1' &&
    restoredCase?.visits?.[0]?.attachments?.[0]?.fileName === 'mri-knee.png' &&
    Array.isArray(restoredFamily) &&
    restoredFamily.length === 1 &&
    restoredFamily[0].id === 'fam_srv_1',
    'Server Cloud Sync & v2.0.0 Backup Round-Trip Preserves Multi-Visit Cases, Imaging Tests, File Links & Family Members',
    `push=${pushMvRes.status}, valid=${validateMvRes.body?.valid}, restoredImaging=${restoredCase?.visits?.[0]?.imagingTests?.[0]?.name}, restoredFamily=${restoredFamily?.length}`
  );

  // 16.5 Imaging Ledger Routing, Exam-to-File Linking & Pruning, Examination View Rendering & Quota Rollback
  medSandbox.accounts = [{ id: 'acc_visa_1', type: 'card', label: 'Visa Medical', initialBalance: 5000 }];
  medSandbox.transactions = [];
  medSandbox.medicalCases = [];
  medSandbox.medicalDeductionLogs = [];
  medSandbox.pharmacyData = [
    { id: 'phm_box_1', name: 'Amoxil 500mg', currentStock: 3, quantity: 3, unit: 'boxes', tabletsPerUnit: 20, consumptionLogs: [] }
  ];

  const imgCaseSave = medSandbox.saveMedicalCaseData({
    title: 'Knee Injury & Imaging',
    patientName: 'Primary Parent',
    status: 'active',
    visits: [{
      visitId: 'vis_img_1',
      visitDate: '2026-11-20',
      facilityType: 'hospital_outpatient',
      doctorName: 'Dr. Tarek',
      specialty: 'Orthopedics & Arthrology',
      notes: 'Knee effusion; ordered MRI + CBC',
      billing: { grossAmount: 400, insuranceCovered: false, paymentMethodId: 'acc_visa_1' },
      labTests: [{
        labId: 'lab_crp_1',
        name: 'CRP Quantitative',
        status: 'completed',
        approvalRequired: true,
        attachmentIds: ['doc_lab_1', 'doc_missing_stale'],
        grossAmount: 150,
        insuranceCovered: false,
        paymentMethodId: 'acc_visa_1'
      }],
      imagingTests: [{
        imagingId: 'img_mri_1',
        name: 'رنين مغناطيسي / Raneen (MRI)',
        status: 'completed',
        approvalRequired: true,
        attachmentIds: ['doc_mri_1'],
        grossAmount: 1200,
        insuranceCovered: true,
        coverageMode: 'amount',
        coverageValue: 800,
        paymentMethodId: 'acc_visa_1'
      }],
      prescriptions: [
        { source: 'home_stock', pharmacyItemId: 'phm_box_1', dosageRequested: 10, deductionUnit: 'tablet', note: '1 pill twice daily' },
        { rxId: 'rx_ext_pain', source: 'external_purchase', itemNameSnapshot: 'Celebrex 200mg', dosageInstructions: '1 cap after dinner', grossAmount: 180, insuranceCovered: false, paymentMethodId: 'acc_visa_1' }
      ],
      attachments: [
        { docId: 'doc_lab_1', fileName: 'crp.pdf', mimeType: 'application/pdf', sizeBytes: 2048, category: 'lab_results', dataUrl: 'data:application/pdf;base64,JVBERi0xLjQ=' },
        { docId: 'doc_mri_1', fileName: 'knee-mri.png', mimeType: 'image/png', sizeBytes: 4096, category: 'imaging', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }
      ]
    }]
  });

  const savedImgCase = imgCaseSave.medicalCase;
  const imgTx = medSandbox.transactions.find((tx: any) => tx.medicalItemType === 'imaging_test');
  const docsWithLinks = medSandbox.getAllDocumentsForMedicalCase(savedImgCase);
  const mriDoc = docsWithLinks.find((d: any) => d.docId === 'doc_mri_1');

  // Verify deleting doc_mri_1 prunes attachmentIds on img_mri_1 automatically
  medSandbox.deleteMedicalAttachmentFromCase(savedImgCase.id, 'vis_img_1', 'doc_mri_1');
  const remainingImgAttIds = savedImgCase.visits[0].imagingTests[0].attachmentIds;

  // Verify renderMedicalFileViews & renderMedicalCasesList compute totals, approvalRequired, billing, Rx dosage & Full Exam View accurately
  const mockElements: Record<string, any> = {
    'medical-file-kpis': { innerHTML: '' },
    'medical-file-header-stats': { innerHTML: '' },
    'medical-cases-list': { innerHTML: '' }
  };
  const origGetEl = medSandbox.document.getElementById;
  medSandbox.document.getElementById = (id: string) => mockElements[id] || null;
  medSandbox.renderMedicalFileViews();
  medSandbox.document.getElementById = origGetEl;

  const kpiHtml = String(mockElements['medical-file-kpis'].innerHTML || '');
  const listHtml = String(mockElements['medical-cases-list'].innerHTML || '');

  // Verify localStorage quota exceedance triggers atomic rollback (pharmacy stock, transactions, medicalCases remain unchanged)
  medSandbox.__forecasterLocalStorageQuotaChars = 600;
  const preQuotaCasesLen = medSandbox.medicalCases.length;
  const preQuotaStock = medSandbox.pharmacyData[0].currentStock;
  const preQuotaTxLen = medSandbox.transactions.length;
  const quotaFailRes = medSandbox.saveMedicalCaseData({
    title: 'Should Rollback On Quota',
    patientName: 'Primary Parent',
    status: 'active',
    visits: [{
      visitId: 'vis_q_1',
      visitDate: '2026-11-22',
      facilityType: 'clinic',
      billing: { grossAmount: 300, insuranceCovered: false, paymentMethodId: 'acc_visa_1' },
      prescriptions: [{ source: 'home_stock', pharmacyItemId: 'phm_box_1', dosageRequested: 1, deductionUnit: 'native' }],
      attachments: [{ docId: 'doc_big', fileName: 'big.png', mimeType: 'image/png', sizeBytes: 1024, category: 'other', dataUrl: 'data:image/png;base64,' + 'A'.repeat(1200) }]
    }]
  });
  delete medSandbox.__forecasterLocalStorageQuotaChars;

  assert(
    imgCaseSave.ok === true &&
    imgTx?.subcategory === 'Imaging & Radiology' &&
    imgTx?.amount === 400 &&
    savedImgCase.totals.totalGross === 1930 &&
    savedImgCase.totals.totalCovered === 800 &&
    savedImgCase.totals.totalOutOfPocket === 1130 &&
    savedImgCase.totals.totalImagingCount === 1 &&
    savedImgCase.visits[0].labTests[0].attachmentIds.length === 1 &&
    mriDoc?.linkedExams?.length === 1 &&
    mriDoc.linkedExams[0].kind === 'imaging' &&
    remainingImgAttIds.length === 0 &&
    kpiHtml.includes('EGP 1130.00') &&
    kpiHtml.includes('EGP 800.00') &&
    listHtml.includes('Visit Examinations (Labs &amp; Imaging)') &&
    listHtml.includes('CRP Quantitative') &&
    listHtml.includes('Raneen (MRI)') &&
    listHtml.includes('Approval / Referral') &&
    listHtml.includes('1 cap after dinner') &&
    !listHtml.includes('medvisit-lab-results') &&
    quotaFailRes.ok === false &&
    quotaFailRes.code === 'STORAGE_QUOTA_EXCEEDED' &&
    medSandbox.medicalCases.length === preQuotaCasesLen &&
    medSandbox.pharmacyData[0].currentStock === preQuotaStock &&
    medSandbox.transactions.length === preQuotaTxLen,
    'Imaging Ledger Routing, Exam-to-File Linking & Pruning, Examination View Rendering & Quota Rollback Verified',
    `imgTxAmt=${imgTx?.amount}, oop=${savedImgCase.totals.totalOutOfPocket}, mriLinks=${mriDoc?.linkedExams?.length}, pruned=${remainingImgAttIds.length}, quotaCode=${quotaFailRes.code}, stockPreserved=${medSandbox.pharmacyData[0].currentStock === preQuotaStock}`
  );

  // 16.6 Multi-File Upload Append, Upload & Link Category, Non-Double-Counted Edit Quota, Docs Modal EN/AR & Legacy Hospital Mapping
  const normHospitalVisit = medSandbox.normalizeMedicalVisitRecord({ visitId: 'vis_hosp_legacy', visitDate: '2026-11-25', facilityType: 'hospital' });
  const uploadToasts: string[] = [];
  medSandbox.triggerToast = (msg: string) => { uploadToasts.push(String(msg || '')); };
  medSandbox.FileReader = class MockFileReader {
    result: string = '';
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL(file: any) {
      this.result = file?.name === 'big.pdf'
        ? 'data:application/pdf;base64,' + 'A'.repeat(4000)
        : `data:${file.type};base64,JVBERi0xLjQ=`;
      if (this.onload) this.onload();
    }
  };
  const visitDomId = 'medvisit-block-test-1';
  const imgRowDomId = 'mv-img-test-1';
  const docModalChildren: any[] = [];
  const docListEl: any = {
    innerHTML: '',
    appendChild: (el: any) => { docModalChildren.push(el); }
  };
  const previewPaneEl: any = {
    innerHTML: '',
    dataset: { previewDocId: '' },
    classList: {
      _set: new Set(['hidden']),
      add(c: string) { this._set.add(c); },
      remove(c: string) { this._set.delete(c); },
      contains(c: string) { return this._set.has(c); }
    },
    appendChild: () => {}
  };
  const docsModalWrap: any = {
    classList: {
      _set: new Set(['hidden']),
      add(c: string) { this._set.add(c); },
      remove(c: string) { this._set.delete(c); },
      contains(c: string) { return this._set.has(c); }
    },
    style: {}
  };
  const imgRowEl: any = {
    id: imgRowDomId,
    dataset: { attachmentIds: '[]' },
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const visitBlockEl: any = {
    id: visitDomId,
    dataset: { visitId: 'vis_img_1' },
    querySelector: (sel: string) => {
      if (sel === '.medvisit-att-cat') return { value: 'prescription' };
      if (sel === '.medvisit-att-note') return { value: 'Chest X-Ray note' };
      return null;
    },
    querySelectorAll: (sel: string) => sel.includes('.medvisit-imaging-row') ? [imgRowEl] : []
  };
  const docsMetaEl: any = { textContent: '' };
  const docsSearchEl: any = { value: '', placeholder: '' };
  const docsTitleEl: any = { textContent: '' };
  const docsCaseIdEl: any = { value: savedImgCase.id };
  const customModalEl: any = { classList: { add: () => {}, remove: () => {} }, style: {} };
  const editIdInputEl: any = { value: savedImgCase.id };
  const richElements: Record<string, any> = {
    'custom-modal': customModalEl,
    'medical-documents-modal': docsModalWrap,
    'meddocs-case-id': docsCaseIdEl,
    'meddocs-case-title': docsTitleEl,
    'meddocs-case-meta': docsMetaEl,
    'meddocs-filter-search': docsSearchEl,
    'meddocs-filter-category': { value: 'all' },
    'meddocs-filter-facility': { value: 'all' },
    'meddocs-preview-pane': previewPaneEl,
    'meddocs-list-container': docListEl,
    'medcase-edit-id': editIdInputEl,
    [visitDomId]: visitBlockEl,
    [imgRowDomId]: imgRowEl
  };
  const createMockNode = (tag: string): any => {
    const el: any = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      innerHTML: '',
      textContent: '',
      type: '',
      multiple: false,
      accept: '',
      dataset: {},
      style: {},
      children: [],
      classList: { add: () => {}, remove: () => {}, toggle: () => {} },
      appendChild(child: any) { this.children.push(child); return child; },
      remove() {}
    };
    return el;
  };
  const prevDocGetEl = medSandbox.document.getElementById;
  const prevDocQuerySel = medSandbox.document.querySelector;
  const prevDocQueryAll = medSandbox.document.querySelectorAll;
  const prevDocCreate = medSandbox.document.createElement;
  medSandbox.document.getElementById = (id: string) => richElements[id] || null;
  medSandbox.document.querySelector = () => null;
  medSandbox.document.querySelectorAll = (sel: string) => {
    if (sel === '#medcase-visits-builder .medcase-visit-block') return [visitBlockEl];
    return [];
  };
  medSandbox.document.createElement = createMockNode;

  // Seed existing attachment in draft (from saved case) & upload 2 more files via Upload & Link on imaging row
  medSandbox._draftVisitAttachments[visitDomId] = [
    { docId: 'doc_lab_1', fileName: 'crp.pdf', mimeType: 'application/pdf', sizeBytes: 2048, category: 'lab_results', dataUrl: 'data:application/pdf;base64,JVBERi0xLjQ=' }
  ];
  const fileInputMock: any = {
    value: 'C:\\fakepath\\scan1.png',
    files: [
      { name: 'scan1.png', type: 'image/png', size: 1024 },
      { name: 'scan2.webp', type: 'image/webp', size: 2048 }
    ]
  };
  const uploadedBatch = await medSandbox.handleDraftVisitAttachmentUpload(visitDomId, fileInputMock, imgRowDomId);
  const draftLenAfterUpload = medSandbox._draftVisitAttachments[visitDomId].length;
  const linkedToImgRow = medSandbox.getRowAttachmentIds(imgRowEl);

  // Verify edit-mode quota guard reports MB/MB and rejects oversized batch when quota tight
  medSandbox.__forecasterLocalStorageQuotaChars = 1200;
  const quotaBatchInput: any = {
    value: 'C:\\fakepath\\big.pdf',
    files: [{ name: 'big.pdf', type: 'application/pdf', size: 4500 }]
  };
  const quotaRejectedBatch = await medSandbox.handleDraftVisitAttachmentUpload(visitDomId, quotaBatchInput, '');
  const quotaMsgSample = medSandbox.formatMedicalQuotaExceededError({ projectedChars: 6 * 1024 * 1024, quotaChars: 5 * 1024 * 1024 });
  delete medSandbox.__forecasterLocalStorageQuotaChars;

  // Verify Arabic Docs modal i18n + deleteMedicalAttachmentFromCase syncs draft & preview pane
  medSandbox.ForecasterI18n = { getLang: () => 'ar' };
  medSandbox.openMedicalDocumentsModal(savedImgCase.id);
  const arMetaText = docsMetaEl.textContent;
  const arDocsPlaceholder = docsSearchEl.placeholder;
  medSandbox.previewMedicalAttachment(savedImgCase.id, 'vis_img_1', 'doc_lab_1');
  const previewWasVisible = !previewPaneEl.classList.contains('hidden');
  medSandbox.deleteMedicalAttachmentFromCase(savedImgCase.id, 'vis_img_1', 'doc_lab_1');
  const previewHiddenAfterDelete = previewPaneEl.classList.contains('hidden');
  const draftAfterModalDelete = medSandbox._draftVisitAttachments[visitDomId];

  medSandbox.document.getElementById = prevDocGetEl;
  medSandbox.document.querySelector = prevDocQuerySel;
  medSandbox.document.querySelectorAll = prevDocQueryAll;
  medSandbox.document.createElement = prevDocCreate;
  delete medSandbox.ForecasterI18n;

  assert(
    normHospitalVisit.facilityType === 'hospital_outpatient' &&
    uploadedBatch.length === 2 &&
    uploadedBatch.every((a: any) => a.category === 'imaging') &&
    draftLenAfterUpload === 3 &&
    linkedToImgRow.length === 2 &&
    fileInputMock.value === '' &&
    quotaRejectedBatch.length === 0 &&
    quotaBatchInput.value === '' &&
    /6\.00\s*MB\s*\/\s*5\.00\s*MB/i.test(quotaMsgSample) &&
    !arMetaText.includes('visit(s)') &&
    arMetaText.includes('زيارات') &&
    arDocsPlaceholder.includes('بحث') &&
    previewWasVisible &&
    previewHiddenAfterDelete &&
    draftAfterModalDelete.length === 2 &&
    !draftAfterModalDelete.some((a: any) => a.docId === 'doc_lab_1'),
    'Multi-File Append, Upload & Link Category, Quota MB Reporting, Arabic Docs Modal & Edit Draft Sync Verified',
    `fac=${normHospitalVisit.facilityType}, batch=${uploadedBatch.length}, draftAfterUpload=${draftLenAfterUpload}, quotaRej=${quotaRejectedBatch.length}, links=${linkedToImgRow.length}, arMeta="${arMetaText}", previewCleared=${previewHiddenAfterDelete}`
  );

  // 16.7 Post-Sync Automatic localStorage Cleanup Preserves In-Memory State, Hydrated Reloads & Full v2.0.0 Backup Export
  const postSyncStore = new Map<string, string>();
  postSyncStore.set('forecaster_auth_token', testHeaders.Authorization.replace('Bearer ', ''));
  postSyncStore.set('forecaster_auth_user', JSON.stringify({ id: 'usr_ps_1', email: 'ps@test.local', vaultId: testVaultId, role: 'owner' }));
  const psDocElMap: Record<string, any> = {};
  const psSandbox: any = {
    window: null as any,
    document: {
      readyState: 'complete',
      activeElement: null,
      getElementById: (id: string) => psDocElMap[id] || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ style: {}, classList: { add: () => {}, remove: () => {}, contains: () => false }, appendChild: () => {}, setAttribute: () => {}, remove: () => {}, click: () => {} }),
      body: { appendChild: () => {} }
    },
    localStorage: {
      getItem: (k: string) => (postSyncStore.has(k) ? postSyncStore.get(k)! : null),
      setItem: (k: string, v: string) => postSyncStore.set(k, String(v)),
      removeItem: (k: string) => postSyncStore.delete(k),
      clear: () => postSyncStore.clear(),
      key: (i: number) => Array.from(postSyncStore.keys())[i] ?? null,
      get length() { return postSyncStore.size; }
    },
    fetch: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    Blob: class { constructor(parts: any[]) { (this as any).parts = parts; } },
    crypto: globalThis.crypto,
    TextEncoder: globalThis.TextEncoder,
    CustomEvent: class { constructor(public type: string, public detail?: any) {} },
    console,
    Date, Math, JSON, Number, String, Array, Object, Set, Map, RegExp, Error, Promise, parseFloat, parseInt, isNaN,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    addEventListener: () => {}
  };
  psSandbox.window = psSandbox;
  psSandbox.window.addEventListener = () => {};

  const appCoreCodePs = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/app-core.js'), 'utf-8');
  const extFeatCodePs = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/extended-features.js'), 'utf-8');
  const cloudSyncCodePs = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/cloud-sync.js'), 'utf-8');
  vm.runInNewContext(appCoreCodePs, psSandbox);
  vm.runInNewContext(extFeatCodePs, psSandbox);
  vm.runInNewContext(cloudSyncCodePs, psSandbox);

  // Seed synced workspace via applyRemoteData
  psSandbox.ForecasterCloudSync.applyRemoteData({
    transactions: [{ id: 'tx_ps_1', date: '2026-12-01', category: 'Medical', amount: 300, description: 'Clinic', type: 'expense' }],
    accounts: [{ id: 'acc_ps_1', type: 'cash', label: 'Cash', initialBalance: 1000 }],
    stockData: [{ id: 'stk_ps_1', name: 'Brake Pad', category: 'Spare Parts', itemType: 'vehicle-spare-part', quantity: 2, price: 450 }],
    pharmacyData: [{ id: 'phm_ps_1', name: 'Amoxil', category: 'Medical', quantity: 4, unit: 'boxes', tabletsPerUnit: 20 }],
    medicalCases: [{
      id: 'case_ps_1',
      title: 'Post-Sync Case',
      patientName: 'Member One',
      visits: [{
        visitId: 'vis_ps_1',
        visitDate: '2026-12-01',
        attachments: [{ docId: 'doc_ps_1', fileName: 'lab.pdf', mimeType: 'application/pdf', sizeBytes: 1024, category: 'lab_results', dataUrl: 'data:application/pdf;base64,JVBERi0x' }]
      }]
    }],
    medicalDeductionLogs: [{ id: 'log_ps_1', medicalCaseId: 'case_ps_1', itemNameSnapshot: 'Amoxil' }],
    vehicles: [{ id: 'veh_ps_1', make: 'Maker', model: 'Sedan', plate: 'PLT 999', odometer: 12000 }],
    fuels: [{ id: 'fuel_ps_1', vehicleId: 'veh_ps_1', cost: 250, liters: 20 }],
    maint: [{ id: 'mnt_ps_1', vehicleId: 'veh_ps_1', totalCost: 600, description: 'Oil Service' }],
    rentalProperties: [{ id: 'prop_ps_1', name: 'Unit PS-1', monthlyRent: 5000 }],
    rentalContracts: [{ id: 'rc_ps_1', propertyId: 'prop_ps_1', property: 'Unit PS-1', tenantName: 'Tenant PS', rentAmount: 5000 }]
  });

  const pruneOut = psSandbox.ForecasterStorageLifecycle.pruneSyncedLocalStorage({ confirmed: true, source: 'backup_suite_test' });
  // Re-run loaders after pruning to verify hydrated memory is NEVER wiped by null localStorage
  psSandbox.loadIntegratedDatabases();
  psSandbox.loadVehicleDatabase();
  psSandbox.loadRentalDatabase();
  psSandbox.rpmLoad();

  const localBackupSnap = psSandbox.ForecasterCloudSync.getLocalData();
  let capturedDownloadBlob: any = null;
  psSandbox.URL.createObjectURL = (b: any) => { capturedDownloadBlob = b; return 'blob:ps'; };
  await psSandbox.downloadBackupJSON('all');
  const parsedExportedJson = capturedDownloadBlob ? JSON.parse(capturedDownloadBlob.parts.join('')) : null;

  assert(
    pruneOut.pruned === true &&
    !postSyncStore.has('pro_transactions') &&
    !postSyncStore.has('pro_medical_cases_v1') &&
    !postSyncStore.has('pro_pharmacy') &&
    !postSyncStore.has('pro_vehicles') &&
    !postSyncStore.has('pro_rental_contracts_v1') &&
    !postSyncStore.has('pro_rental_properties_v1') &&
    Boolean(psSandbox.lastLocalStorageUsageStats) &&
    psSandbox.medicalCases.length === 1 &&
    psSandbox.medicalCases[0].visits[0].attachments[0].dataUrl === 'data:application/pdf;base64,JVBERi0x' &&
    psSandbox.transactions.some((t: any) => t.id === 'tx_ps_1') &&
    psSandbox.getRentalContracts().length === 1 &&
    psSandbox.rpmGetProperties().length === 1 &&
    localBackupSnap.rentalProperties.length === 1 &&
    localBackupSnap.rentalContracts.length === 1 &&
    parsedExportedJson?.schemaVersion === '2.0.0' &&
    parsedExportedJson?.modules?.inventory?.medicalCases?.[0]?.visits?.[0]?.attachments?.[0]?.dataUrl === 'data:application/pdf;base64,JVBERi0x' &&
    parsedExportedJson?.modules?.rentals?.contracts?.[0]?.id === 'rc_ps_1' &&
    parsedExportedJson?.modules?.rentals?.properties?.[0]?.id === 'prop_ps_1' &&
    parsedExportedJson?.modules?.fleet?.maint?.[0]?.id === 'mnt_ps_1',
    'Post-Sync localStorage Pruning Preserves Live Memory Across Loaders & Full v2.0.0 JSON Backup Export',
    `pruned=${pruneOut.pruned} hasTx=${postSyncStore.has('pro_transactions')} hasCases=${postSyncStore.has('pro_medical_cases_v1')} hasPhm=${postSyncStore.has('pro_pharmacy')} hasVeh=${postSyncStore.has('pro_vehicles')} hasRc=${postSyncStore.has('pro_rental_contracts_v1')} hasRpm=${postSyncStore.has('pro_rental_properties_v1')} stats=${Boolean(psSandbox.lastLocalStorageUsageStats)} casesMem=${psSandbox.medicalCases.length} attUrl=${psSandbox.medicalCases?.[0]?.visits?.[0]?.attachments?.[0]?.dataUrl} txMem=${psSandbox.transactions.length} rcMem=${psSandbox.getRentalContracts().length} rpmMem=${psSandbox.rpmGetProperties().length} snapRpm=${localBackupSnap.rentalProperties.length} snapRc=${localBackupSnap.rentalContracts.length} expVer=${parsedExportedJson?.schemaVersion} expAtt=${parsedExportedJson?.modules?.inventory?.medicalCases?.[0]?.visits?.[0]?.attachments?.[0]?.dataUrl} expRc=${parsedExportedJson?.modules?.rentals?.contracts?.[0]?.id} expProp=${parsedExportedJson?.modules?.rentals?.properties?.[0]?.id} expMaint=${parsedExportedJson?.modules?.fleet?.maint?.[0]?.id}`
  );

  // 16.8 Module Storage Breakdown, 4/3 Base64 Headroom, IndexedDB Staging Lifecycle & EN/AR Storage Health Monitor
  const idbMemMap = new Map<string, any>();
  const mockIdbObjStore = {
    put: (rec: any) => { idbMemMap.set(String(rec.key), rec); const r: any = { result: rec.key }; setTimeout(() => r.onsuccess && r.onsuccess(), 0); return r; },
    get: (k: string) => { const r: any = { result: idbMemMap.get(String(k)) || undefined }; setTimeout(() => r.onsuccess && r.onsuccess(), 0); return r; },
    delete: (k: string) => { idbMemMap.delete(String(k)); const r: any = { result: undefined }; setTimeout(() => r.onsuccess && r.onsuccess(), 0); return r; },
    getAllKeys: () => { const r: any = { result: Array.from(idbMemMap.keys()) }; setTimeout(() => r.onsuccess && r.onsuccess(), 0); return r; },
    getAll: () => { const r: any = { result: Array.from(idbMemMap.values()) }; setTimeout(() => r.onsuccess && r.onsuccess(), 0); return r; },
    clear: () => { idbMemMap.clear(); const r: any = { result: undefined }; setTimeout(() => r.onsuccess && r.onsuccess(), 0); return r; }
  };
  const mockIndexedDB = {
    open: () => {
      const req: any = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => mockIdbObjStore,
          transaction: () => {
            const tx: any = { objectStore: () => mockIdbObjStore, oncomplete: null, onerror: null, onabort: null };
            setTimeout(() => { if (tx.oncomplete) tx.oncomplete(); }, 0);
            return tx;
          }
        }
      };
      setTimeout(() => { if (req.onsuccess) req.onsuccess(); }, 0);
      return req;
    }
  };

  const stgStore = new Map<string, string>();
  stgStore.set('forecaster_auth_token', testHeaders.Authorization.replace('Bearer ', ''));
  stgStore.set('forecaster_auth_user', JSON.stringify({ id: 'usr_stg_1', email: 'stg@test.local', vaultId: testVaultId, role: 'owner' }));

  const makeMockUiNode = (tag = 'div'): any => {
    const el: any = {
      tagName: tag.toUpperCase(),
      className: '',
      _textContent: '',
      _innerHTML: '',
      style: {},
      attributes: {} as Record<string, string>,
      children: [] as any[],
      setAttribute(k: string, v: string) { this.attributes[k] = String(v); },
      getAttribute(k: string) { return this.attributes[k] ?? null; },
      appendChild(c: any) { this.children.push(c); return c; },
      get textContent(): string { return this._textContent + this.children.map((c: any) => c.textContent).join(' '); },
      set textContent(v: string) { this._textContent = String(v || ''); this.children = []; },
      get innerHTML(): string { return this._innerHTML; },
      set innerHTML(v: string) { this._innerHTML = String(v || ''); if (!v) this.children = []; this._textContent = ''; }
    };
    return el;
  };
  const devHealthEl = makeMockUiNode('div');
  const adminHealthEl = makeMockUiNode('div');
  const stgDocMap: Record<string, any> = {
    'device-storage-sync-health-card': devHealthEl,
    'admin-storage-sync-health-card': adminHealthEl
  };

  const stgSandbox: any = {
    window: null as any,
    indexedDB: mockIndexedDB,
    Blob: globalThis.Blob,
    atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
    FileReader: class {
      result: string = '';
      onload: (() => void) | null = null;
      readAsDataURL(blob: Blob) {
        blob.arrayBuffer().then((buf) => {
          this.result = `data:${blob.type || 'application/pdf'};base64,${Buffer.from(buf).toString('base64')}`;
          if (this.onload) this.onload();
        });
      }
    },
    document: {
      readyState: 'complete',
      activeElement: null,
      getElementById: (id: string) => stgDocMap[id] || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: (tag: string) => makeMockUiNode(tag),
      body: makeMockUiNode('body')
    },
    localStorage: {
      getItem: (k: string) => (stgStore.has(k) ? stgStore.get(k)! : null),
      setItem: (k: string, v: string) => stgStore.set(k, String(v)),
      removeItem: (k: string) => stgStore.delete(k),
      clear: () => stgStore.clear(),
      key: (i: number) => Array.from(stgStore.keys())[i] ?? null,
      get length() { return stgStore.size; }
    },
    fetch: async (url: string, init?: any) => {
      const target = String(url || '').startsWith('http') ? String(url) : `${server.baseUrl}${url}`;
      return fetch(target, init);
    },
    URL: { createObjectURL: () => 'blob:stg', revokeObjectURL: () => {} },
    crypto: globalThis.crypto,
    TextEncoder: globalThis.TextEncoder,
    CustomEvent: class { constructor(public type: string, public detail?: any) {} },
    console,
    Date, Math, JSON, Number, String, Array, Object, Set, Map, Uint8Array, RegExp, Error, Promise, parseFloat, parseInt, isNaN,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    addEventListener: () => {}
  };
  stgSandbox.window = stgSandbox;
  stgSandbox.window.addEventListener = () => {};
  stgSandbox.ForecasterI18n = { getLang: () => 'en' };

  vm.runInNewContext(appCoreCodePs, stgSandbox);
  vm.runInNewContext(cloudSyncCodePs, stgSandbox);
  await stgSandbox.ForecasterAttachmentStaging.ready();

  // Save a medical case with an inline PDF attachment; staging should offload payload to IndexedDB and store a pointer in localStorage
  const pdfDataUrl = `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n%IDBTestPayload\n').toString('base64')}`;
  stgSandbox.medicalCases = [{
    id: 'case_stg_1',
    title: 'IDB Staging Test Case',
    patientName: 'Member Two',
    visits: [{
      visitId: 'vis_stg_1',
      visitDate: '2026-12-10',
      attachments: [{
        docId: 'doc_stg_1',
        fileName: 'scan_report.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 24,
        category: 'lab_results',
        dataUrl: pdfDataUrl
      }]
    }]
  }];
  stgSandbox.transactions = [{ id: 'tx_stg_1', amount: 125, category: 'Medical', type: 'expense', date: '2026-12-10' }];
  stgSandbox.saveTransactionsDatabase();
  stgSandbox.saveMedicalFileDatabases();
  // Wait for async IDB put + localStorage pointer rewrite
  await new Promise((r) => setTimeout(r, 40));

  const storedLightCases = JSON.parse(stgStore.get('pro_medical_cases_v1') || '[]');
  const storedLightAtt = storedLightCases[0]?.visits?.[0]?.attachments?.[0];
  const stagedInIdbCount = idbMemMap.size;

  // Flush pending uploads to server attachment endpoint
  const flushRes = await stgSandbox.ForecasterAttachmentStaging.flushPending();
  const uploadedAtt = stgSandbox.medicalCases[0]?.visits?.[0]?.attachments?.[0];
  const resolvedAfterCloud = await stgSandbox.ForecasterAttachmentStaging.resolveDataUrl(uploadedAtt);
  const hydratedCases = await stgSandbox.ForecasterAttachmentStaging.hydrateCasesForExport(stgSandbox.medicalCases);
  const usageCheck = stgSandbox.estimateLocalStorageUsage();

  // Render Storage & Sync Health UI in EN & AR
  stgSandbox.ForecasterStorageUI.setServerTelemetry({ attachmentsDiskCount: 1, attachmentsDiskBytes: 256 });
  stgSandbox.ForecasterStorageUI.render();
  const enDevText = devHealthEl.textContent;
  const enAdminText = adminHealthEl.textContent;
  stgSandbox.ForecasterI18n = { getLang: () => 'ar' };
  stgSandbox.ForecasterStorageUI.render();
  const arDevDir = devHealthEl.getAttribute('dir');
  const arDevText = devHealthEl.textContent;

  // Deleting case must clean up attachment from cloud too
  stgSandbox.deleteMedicalCaseById('case_stg_1', { restoreStock: false });
  await new Promise((r) => setTimeout(r, 40));

  assert(
    stagedInIdbCount === 1 &&
    storedLightAtt?.stagedIn === 'idb' &&
    !storedLightAtt?.dataUrl &&
    flushRes.uploaded === 1 &&
    uploadedAtt?.storageBackend === 'cloud' &&
    !uploadedAtt?.dataUrl &&
    resolvedAfterCloud === pdfDataUrl &&
    hydratedCases[0]?.visits?.[0]?.attachments?.[0]?.dataUrl === pdfDataUrl &&
    Boolean(usageCheck.moduleBreakdown?.medical) &&
    Boolean(usageCheck.moduleBreakdown?.transactions) &&
    usageCheck.effectiveRawAttachmentHeadroomBytes <= Math.floor(usageCheck.remainingChars * 3 / 4) &&
    enDevText.includes('Device Storage & Sync Health') &&
    enAdminText.includes('Server Attachment Store') &&
    arDevDir === 'rtl' &&
    arDevText.includes('حالة التخزين والمزامنة على الجهاز') &&
    idbMemMap.size === 0,
    'Module Breakdown, 4/3 Headroom, IndexedDB Staging -> Cloud Offloading -> Export Hydration & EN/AR Health UI Verified',
    `idb=${stagedInIdbCount} lightStaged=${storedLightAtt?.stagedIn} hasLightUrl=${Boolean(storedLightAtt?.dataUrl)} uploaded=${flushRes.uploaded} backend=${uploadedAtt?.storageBackend} resolvedMatch=${resolvedAfterCloud === pdfDataUrl} hydMatch=${hydratedCases[0]?.visits?.[0]?.attachments?.[0]?.dataUrl === pdfDataUrl} arDir=${arDevDir}`
  );

  // ============================================================================
  // Test Category 16: Cross-Workspace & External Member Transfer Support
  // ============================================================================
  console.log('\n--- Test Category 16: Cross-Workspace & External Member Transfer Support ---');

  const appModulesCodeHandoff = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/app-modules.js'), 'utf-8');
  const hoStore = new Map<string, string>();
  const makeSelectMock = (id: string, extraClass = '') => ({
    id,
    value: '',
    innerHTML: '',
    className: extraClass,
    required: false,
    dataset: {} as Record<string, string>,
    classList: mockClassList(new Set()),
    options: [] as any[],
    style: {}
  });
  const hoFromSel = makeSelectMock('form-transfer-from', 'payment-account-select');
  const hoToSel = makeSelectMock('form-transfer-to', 'payment-account-select');
  const hoModalToSel = makeSelectMock('modal-transfer-to', 'payment-account-select');
  const hoOtherSel = makeSelectMock('form-txn-account', 'payment-account-select');
  const hoFilterSel = makeSelectMock('filter-txn-account');
  const hoIncomeStat = { innerText: '', textContent: '' };
  const hoExpenseStat = { innerText: '', textContent: '' };
  const hoNetSavingsStat = { innerText: '', textContent: '' };
  const hoDocMap: Record<string, any> = {
    'form-transfer-from': hoFromSel,
    'form-transfer-to': hoToSel,
    'modal-transfer-to': hoModalToSel,
    'form-txn-account': hoOtherSel,
    'filter-txn-account': hoFilterSel,
    'stat-total-income': hoIncomeStat,
    'stat-total-expenses': hoExpenseStat,
    'stat-net-savings': hoNetSavingsStat,
    'dashboard-accounts-table-body': { innerHTML: '' }
  };

  let hoExportJson = '';
  const hoSandbox: any = {
    console, JSON, Array, Object, Number, String, Boolean, Math, Date, Promise, Error, Set, Map, Uint8Array, TextEncoder,
    crypto: globalThis.crypto,
    setTimeout, clearTimeout,
    Blob: class MockHoBlob {
      constructor(parts: any[]) { hoExportJson = parts.join(''); }
    },
    URL: { createObjectURL: () => 'blob:ho', revokeObjectURL: () => {} },
    localStorage: {
      getItem: (k: string) => hoStore.get(k) ?? null,
      setItem: (k: string, v: string) => hoStore.set(k, String(v)),
      removeItem: (k: string) => hoStore.delete(k)
    },
    document: {
      readyState: 'complete',
      activeElement: null,
      getElementById: (id: string) => hoDocMap[id] || null,
      querySelector: () => null,
      querySelectorAll: (sel: string) => (sel === '.payment-account-select' ? [hoFromSel, hoToSel, hoModalToSel, hoOtherSel] : []),
      createElement: () => ({ href: '', download: '', click: () => {}, remove: () => {}, className: '', style: {} }),
      body: { appendChild: () => {} },
      addEventListener: () => {}
    },
    addEventListener: () => {},
    triggerToast: () => {},
    ForecasterI18n: { getLang: () => 'en' }
  };
  // Local persistence (and therefore backup export) requires a signed-in session
  hoStore.set('forecaster_auth_user', JSON.stringify({ id: 'ho_owner' }));
  hoStore.set('forecaster_auth_token', 'ho_token');
  hoSandbox.window = hoSandbox;
  hoSandbox.globalThis = hoSandbox;
  vm.runInNewContext(appCoreCode, hoSandbox);
  vm.runInNewContext(appModulesCodeHandoff, hoSandbox);

  hoSandbox.accounts = [
    { id: 'acc_sender_1', type: 'bank_account', label: 'Sender CIB', initialBalance: 5000, instapayLinked: true },
    { id: 'acc_recip_priv_1', type: 'wallet', label: 'Recipient Vodafone Cash', initialBalance: 200 }
  ];
  hoSandbox.transactions = [
    { id: 'tx_seed_inc', type: 'income', category: 'Salary', amount: 5000, date: '2026-12-01', accountId: 'acc_sender_1', paymentMethodId: 'acc_sender_1', status: 'confirmed' }
  ];
  hoSandbox.accountTransfers = [];

  // Test 16.1: External transfer without destination account type (Case A Outflow with InstaPay fee + Case B Clearing)
  const resOutflow = hoSandbox.recordTransferWithOptionalInstaPayFee({
    date: '2026-12-15',
    fromId: 'acc_sender_1',
    toId: 'external_handoff',
    method: 'Instapay (EBC / Meeza)',
    amount: 1000,
    fee: 1,
    notes: 'Rent split external user',
    recipientType: 'external',
    recipientName: 'External Landlord',
    recipientRef: '@landlord.instapay',
    settlementMode: 'outflow'
  });

  hoSandbox.calculateOverallDashboardAggregates();
  const netAfterOutflow = hoNetSavingsStat.innerText;

  const resClearing = hoSandbox.recordTransferWithOptionalInstaPayFee({
    date: '2026-12-16',
    fromId: 'acc_sender_1',
    toId: 'external_handoff',
    method: 'Instapay (EBC / Meeza)',
    amount: 500,
    fee: 0.5,
    notes: 'Shared expense handoff',
    recipientType: 'member',
    recipientName: 'Ahmed - Workspace B',
    recipientRef: '01001234567',
    settlementMode: 'clearing'
  });

  hoSandbox.populateAccountSelects();
  hoSandbox.calculateOverallDashboardAggregates();
  const netAfterClearing = hoNetSavingsStat.innerText;

  // Compute sender & clearing balances directly from the ledger/transfer model
  const computeAccBalance = (sb: any, accId: string) => {
    const acc = (sb.accounts || []).find((a: any) => a.id === accId);
    const initBal = parseFloat(acc?.initialBalance || 0);
    const inc = (sb.transactions || [])
      .filter((t: any) => t && sb.isLedgerAccountedTransaction(t) && t.type === 'income' && (t.paymentMethodId || t.accountId) === accId)
      .reduce((s: number, t: any) => s + parseFloat(t.amount || 0), 0);
    const exp = (sb.transactions || [])
      .filter((t: any) => t && sb.isLedgerAccountedTransaction(t) && t.type === 'expense' && (t.paymentMethodId || t.accountId) === accId)
      .reduce((s: number, t: any) => s + parseFloat(t.amount || 0), 0);
    const tIn = (sb.accountTransfers || []).filter((tr: any) => tr.toId === accId).reduce((s: number, tr: any) => s + parseFloat(tr.amount || 0), 0);
    const tOut = (sb.accountTransfers || []).filter((tr: any) => tr.fromId === accId).reduce((s: number, tr: any) => s + parseFloat(tr.amount || 0), 0);
    return initBal + inc - exp + tIn - tOut;
  };

  const senderBalBeforeAccept = computeAccBalance(hoSandbox, 'acc_sender_1');
  const clearingAccId = 'clearing:Ahmed - Workspace B';
  const clearingAccObj = (hoSandbox.accounts || []).find((a: any) => a.id === clearingAccId);
  const clearingBalBeforeAccept = computeAccBalance(hoSandbox, clearingAccId);

  assert(
    resOutflow?.mode === 'outflow' &&
    resOutflow?.mainTxn?.category === 'Transfers Out / Settlements' &&
    resOutflow?.feeTxn?.category === 'Bank & Transfer Fees' &&
    netAfterOutflow === 'EGP 3999.00' &&
    resClearing?.mode === 'clearing' &&
    clearingAccObj?.type === 'clearing' &&
    !hoFromSel.innerHTML.includes(clearingAccId) &&
    !hoToSel.innerHTML.includes(clearingAccId) &&
    hoToSel.innerHTML.includes('external_handoff') &&
    hoModalToSel.innerHTML.includes('external_handoff') &&
    resClearing?.handoffTxn?.status === 'pending_confirmation' &&
    resClearing?.handoffTxn?.confirmed === false &&
    resClearing?.handoffTxn?.handoff?.recipientType === 'member' &&
    resClearing?.handoffTxn?.handoff?.recipientName === 'Ahmed - Workspace B' &&
    resClearing?.handoffTxn?.handoff?.status === 'pending_confirmation' &&
    senderBalBeforeAccept === 8498.5 &&
    clearingBalBeforeAccept === 500 &&
    netAfterClearing === 'EGP 3998.50',
    'Cross-Workspace Handoff 16.1',
    'External transfer supports Case A outflow + InstaPay fee split and Case B clearing virtual account without destination type or double-counting'
  );

  // Test 16.2: Accepting a pending handoff (same-workspace clearing settlement & isolated workspace) + Backup Round-Trip
  const acceptedSameWs = hoSandbox.acceptPendingHandoff(resClearing.handoffTxn.id, 'acc_recip_priv_1');
  const clearingBalAfterAccept = computeAccBalance(hoSandbox, clearingAccId);
  const recipBalAfterAccept = computeAccBalance(hoSandbox, 'acc_recip_priv_1');
  const senderBalAfterAccept = computeAccBalance(hoSandbox, 'acc_sender_1');

  // Isolated workspace acceptance (no linked accountTransfers row on recipient side)
  const isoSandbox: any = {
    console, JSON, Array, Object, Number, String, Boolean, Math, Date, Promise, Error, Set, Map, Uint8Array, TextEncoder,
    crypto: globalThis.crypto,
    setTimeout, clearTimeout,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({}) },
    addEventListener: () => {},
    triggerToast: () => {},
    ForecasterI18n: { getLang: () => 'en' }
  };
  isoSandbox.window = isoSandbox;
  isoSandbox.globalThis = isoSandbox;
  vm.runInNewContext(appCoreCode, isoSandbox);
  isoSandbox.accounts = [{ id: 'acc_iso_1', type: 'bank_account', label: 'My Private Bank', initialBalance: 100 }];
  isoSandbox.accountTransfers = [];
  isoSandbox.transactions = [{
    id: 'tx_iso_ho_1',
    date: '2026-12-16',
    type: 'expense',
    category: 'Transfers Out / Settlements',
    amount: 750,
    description: 'Incoming cross-workspace handoff',
    status: 'pending_confirmation',
    confirmed: false,
    isHandoffClearing: true,
    handoff: {
      recipientType: 'workspace',
      recipientName: 'Workspace B Treasury',
      recipientRef: 'ws_b',
      settlementMode: 'clearing',
      status: 'pending_confirmation'
    }
  }];
  const acceptedIsolated = isoSandbox.acceptPendingHandoff('tx_iso_ho_1', 'acc_iso_1');
  const isoBalAfterAccept = computeAccBalance(isoSandbox, 'acc_iso_1');

  // Backup export & validate round-trip preserving handoff metadata & clearing account
  await hoSandbox.downloadBackupJSON('all');
  const hoBackupPayload = hoExportJson ? JSON.parse(hoExportJson) : null;
  const hoValRes = await request('/api/backup/validate', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: hoBackupPayload })
  });
  const hoRestoreRes = await request('/api/backup/restore', {
    method: 'POST',
    headers: testHeaders,
    body: JSON.stringify({ vaultId: testVaultId, backupData: hoBackupPayload, mode: 'merge' })
  });
  const restoredClearingAcc = (hoRestoreRes.body?.vault?.accounts || []).find((a: any) => a.id === clearingAccId);
  const restoredHandoffTxn = (hoRestoreRes.body?.vault?.transactions || []).find((t: any) => t.id === resClearing.handoffTxn.id);

  assert(
    acceptedSameWs?.handoff?.status === 'accepted' &&
    acceptedSameWs?.status === 'confirmed' &&
    acceptedSameWs?.confirmed === true &&
    acceptedSameWs?.accountId === 'acc_recip_priv_1' &&
    clearingBalAfterAccept === 0 &&
    recipBalAfterAccept === 700 &&
    senderBalAfterAccept === 8498.5 &&
    acceptedIsolated?.handoff?.status === 'accepted' &&
    acceptedIsolated?.confirmed === true &&
    acceptedIsolated?.accountId === 'acc_iso_1' &&
    isoBalAfterAccept === 850 &&
    hoValRes.status === 200 && hoValRes.body?.valid === true &&
    hoRestoreRes.status === 200 && hoRestoreRes.body?.ok === true &&
    restoredClearingAcc?.type === 'clearing' &&
    restoredHandoffTxn?.handoff?.status === 'accepted' &&
    restoredHandoffTxn?.handoff?.acceptedAccountId === 'acc_recip_priv_1',
    'Cross-Workspace Handoff 16.2',
    `sameStatus=${acceptedSameWs?.handoff?.status} clBal=${clearingBalAfterAccept} recBal=${recipBalAfterAccept} sndBal=${senderBalAfterAccept} isoBal=${isoBalAfterAccept} val=${hoValRes.status}/${hoValRes.body?.valid} valErr=${JSON.stringify(hoValRes.body?.errors || [])} res=${hoRestoreRes.status}/${hoRestoreRes.body?.ok} resErr=${JSON.stringify(hoRestoreRes.body?.error || '')} clType=${restoredClearingAcc?.type} hoResSt=${restoredHandoffTxn?.handoff?.status}`
  );

  // ============================================================================
  // Summary & Evaluation
  // ============================================================================
  const passed = results.filter(r => r.passed).length;
  const total = results.length;
  const failed = results.filter(r => !r.passed).length;

  console.log('\n======================================================');
  if (failed === 0) {
    console.log(`🏆 ALL CLOUD SYNC & BACKUP RESTORATION TESTS PASSED: ${passed}/${total}`);
    console.log('======================================================\n');
  } else {
    console.error(`💥 TEST SUITE FAILED: ${failed} failure(s) out of ${total}`);
    console.log('======================================================\n');
    throw new Error(`${failed} backup restoration assertions failed.`);
  }
  } finally {
    await server.stop(true);
  }
}

runTests().catch(err => {
  console.error('Fatal test runner failure:', err);
  process.exit(1);
});
