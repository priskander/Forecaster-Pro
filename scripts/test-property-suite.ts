import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { hasAnyPrivilege, hasPrivilege } from '../src/utils/privileges.ts';
import { interpolateContractBody, numberToArabicWords } from '../src/utils/contractTemplate.ts';
import { AuditLoggerService } from '../src/services/auditLogger.ts';

function makeTestCredential(tag = 'prop'): string {
  return ['Test', tag, crypto.randomBytes(6).toString('hex'), 'Aa1!'].join('_');
}

function assert(cond: boolean, name: string, detail?: string) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED [${name}]${detail ? `: ${detail}` : ''}`);
  }
  console.log(`PASS: ${name}`);
}

async function waitForServer(url: string, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/public/system-status`);
      if (res.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('Timed out waiting for test server');
}

async function main() {
  // 1. Unit tests for dynamic privileges (no email hardcoding)
  const clerkUser = {
    id: 'u_clerk_1',
    name: 'Nadia Clerk',
    roles: ['Leasing Coordinator'],
    privileges: ['receipt:create', 'receipt:dispatch'] as any
  };
  assert(hasPrivilege(clerkUser, 'receipt:create'), 'Privileges: clerk can receipt:create');
  assert(hasPrivilege(clerkUser, 'receipt:dispatch'), 'Privileges: clerk can receipt:dispatch');
  assert(!hasPrivilege(clerkUser, 'receipt:edit_data'), 'Privileges: clerk cannot receipt:edit_data');
  assert(!hasPrivilege(clerkUser, 'template:customize'), 'Privileges: clerk cannot template:customize');
  assert(!hasPrivilege(clerkUser, 'admin:manage_roles'), 'Privileges: clerk cannot admin:manage_roles');
  assert(!hasAnyPrivilege(clerkUser, ['admin:manage_roles', 'audit:view']), 'Privileges: hasAnyPrivilege returns false for admin panels');

  // Ensure arbitrary email even matching landlord pattern has NO privileges if privileges array is empty
  const spoofAttempt = {
    id: 'u_spoof',
    name: 'Spoof User',
    email: 'PETER.W.BADIR@gmail.com',
    roles: ['Viewer'],
    privileges: [] as any
  };
  assert(!hasPrivilege(spoofAttempt, 'admin:manage_roles'), 'Privileges: never hardcoded to email address');

  // 2. Unit test for AuditLoggerService offline queue + payload shape
  const store = new Map<string, string>();
  (globalThis as any).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k)
    }
  };
  let activeToken = '';
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-prop-suite-'));
  const port = 3450 + Math.floor(Math.random() * 400);
  const baseUrl = `http://127.0.0.1:${port}`;
  const dbFile = path.join(tmpDir, 'db.json');

  const tsxBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'tsx');
  let srvLogs = '';
  const srv = spawn(tsxBin, ['server.ts', '--port', String(port), '--host', '127.0.0.1'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DB_FILE: dbFile,
      DISABLE_HMR: 'true',
      NODE_ENV: 'development',
      ENABLE_DEMO_MODE: 'true',
      INITIAL_ADMIN_EMAIL: 'admin.test@example.com',
      INITIAL_ADMIN_PASSWORD: makeTestCredential('admin')
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  srv.stdout.on('data', d => { srvLogs += String(d); });
  srv.stderr.on('data', d => { srvLogs += String(d); });

  try {
    await waitForServer(baseUrl);

    // Check 302 redirects for legacy standalone routes -> /?view=rentals&tab=...
    const pmRedirect = await fetch(`${baseUrl}/property-management`, { redirect: 'manual' });
    assert(
      pmRedirect.status === 302 && pmRedirect.headers.get('location') === '/?view=rentals&tab=overview',
      'Route Redirect: /property-management returns HTTP 302 to /?view=rentals&tab=overview'
    );
    const pmContractsRedirect = await fetch(`${baseUrl}/property-management.html?tab=contracts`, { redirect: 'manual' });
    assert(
      pmContractsRedirect.status === 302 && pmContractsRedirect.headers.get('location') === '/?view=rentals&tab=contracts',
      'Route Redirect: /property-management.html?tab=contracts preserves tab in 302 redirect'
    );
    const receiptsRedirect = await fetch(`${baseUrl}/receipts`, { redirect: 'manual' });
    assert(
      receiptsRedirect.status === 302 && receiptsRedirect.headers.get('location') === '/?view=rentals&tab=receipts',
      'Route Redirect: /receipts returns HTTP 302 to /?view=rentals&tab=receipts'
    );
    const embeddedRentalsPage = await fetch(`${baseUrl}/?view=rentals&tab=overview`);
    const embeddedRentalsHtml = await embeddedRentalsPage.text();
    assert(
      embeddedRentalsPage.status === 200 && embeddedRentalsHtml.includes('id="rental-suite-embed-root"'),
      'Embedded Route: /?view=rentals&tab=overview returns HTTP 200 with #rental-suite-embed-root'
    );

    // Offline AuditLoggerService queue test while unauthenticated
    const logger = new AuditLoggerService({
      endpoint: `${baseUrl}/api/audit-logs`,
      getToken: () => activeToken
    });
    const offlineRes = await logger.logEvent({
      actor: { id: 'offline_actor', name: 'Offline Clerk', roles: ['Leasing Coordinator'] },
      action: 'RECEIPT_CREATED',
      targetId: 'rcp_offline_1',
      changes: { before: null, after: { receiptNumber: 'PI-OFF-1' } }
    });
    assert(
      offlineRes.queuedOffline && !offlineRes.persistedRemote && logger.getOfflineQueue().length === 1,
      'AuditLoggerService: queues standardized payload offline when unauthenticated'
    );
    assert(
      Boolean(offlineRes.event.eventId && offlineRes.event.timestamp && offlineRes.event.actor.userId === 'offline_actor'),
      'AuditLoggerService: builds exact standardized payload schema'
    );

    // Register Landlord Owner
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sample Landlord Workspace',
        email: `owner.${Date.now()}@example.com`,
        password: makeTestCredential('landlord'),
        propertyRole: 'landlord'
      })
    });
    const regJson: any = await regRes.json();
    assert(regRes.status === 201 && regJson.ok && regJson.token, 'Auth: Landlord Owner registered');
    assert(
      Array.isArray(regJson.user.privileges) && regJson.user.privileges.includes('admin:manage_roles'),
      'RBAC: Newly registered owner dynamically receives full privilege set'
    );
    activeToken = regJson.token;

    // Flush queued offline audit event cleanly now that authenticated
    const flushRes = await logger.flushOfflineQueue();
    assert(flushRes.flushed === 1 && flushRes.remaining === 0, 'AuditLoggerService: flushes offline queue to backend');

    // Fetch workspace for non-demo owner -> starts clean with 0 demo units
    const wsRes = await fetch(`${baseUrl}/api/property-suite/workspace`, {
      headers: { Authorization: `Bearer ${activeToken}` }
    });
    const wsJson: any = await wsRes.json();
    assert(
      wsRes.ok && wsJson.workspace?.properties?.length === 0 && wsJson.workspace?.receipts?.length === 0,
      'Workspace: non-demo owner starts clean without demo sample units'
    );

    // Owner creates their own unit in Property Management & Receipt Generator
    const createPropRes = await fetch(`${baseUrl}/api/property-suite/properties`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${activeToken}` },
      body: JSON.stringify({
        code: 'OWN-101',
        nameEN: 'Heliopolis Owner Loft 101',
        nameAR: 'لوفت مصر الجديدة 101',
        addressEN: 'El-Korba, Heliopolis, Cairo',
        unitType: 'Residential',
        monthlyRent: 24000,
        currency: 'EGP',
        status: 'Occupied',
        tenantName: 'Mina Habib',
        tenantPhone: '+201012345678',
        tenantEmail: 'mina@example.com'
      })
    });
    const createPropJson: any = await createPropRes.json();
    assert(createPropRes.status === 201 && createPropJson.property?.id, 'Properties: Owner created property unit in Property Suite');
    const ownerPropId = createPropJson.property.id;

    // Refresh workspace so owner sees the added unit and template
    const wsAfterPropRes = await fetch(`${baseUrl}/api/property-suite/workspace`, {
      headers: { Authorization: `Bearer ${activeToken}` }
    });
    const wsAfterPropJson: any = await wsAfterPropRes.json();
    assert(wsAfterPropRes.ok && wsAfterPropJson.workspace?.properties?.length === 1, 'Workspace: Owner property persisted cleanly');

    // Create receipt -> edit -> dispatch -> customize template
    const createRcpRes = await fetch(`${baseUrl}/api/property-suite/receipts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${activeToken}` },
      body: JSON.stringify({
        propertyId: ownerPropId,
        tenantName: 'Mina Habib',
        tenantPhone: '+201012345678',
        tenantEmail: 'mina@example.com',
        baseRent: 24000,
        utilitiesAmount: 500,
        vatRate: 14,
        paymentMethod: 'Instapay',
        status: 'Paid'
      })
    });
    const createRcpJson: any = await createRcpRes.json();
    assert(
      createRcpRes.status === 201 && createRcpJson.receipt?.vatAmount === 3430 && createRcpJson.receipt?.totalAmount === 27930,
      'Receipts: server computes VAT (14%) and total accurately'
    );

    const rcpId = createRcpJson.receipt.id;
    await fetch(`${baseUrl}/api/property-suite/receipts/${rcpId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${activeToken}` },
      body: JSON.stringify({ utilitiesAmount: 1000 })
    });
    await fetch(`${baseUrl}/api/property-suite/receipts/${rcpId}/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${activeToken}` },
      body: JSON.stringify({ channel: 'WhatsApp', recipient: '+201012345678' })
    });
    await fetch(`${baseUrl}/api/property-suite/template`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${activeToken}` },
      body: JSON.stringify({
        ...wsJson.workspace.template,
        showVatModule: false
      })
    });

    // Provision Leasing Clerk with restricted privileges (receipt:create, receipt:dispatch only)
    const clerkEmail = `clerk.${Date.now()}@example.com`;
    const clerkTestInput = makeTestCredential('clerk');
    const provRes = await fetch(`${baseUrl}/api/property-suite/rbac/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${activeToken}` },
      body: JSON.stringify({
        name: 'Sarah Leasing Clerk',
        email: clerkEmail,
        password: clerkTestInput,
        roles: ['Leasing Coordinator'],
        responsibilities: ['Issue and dispatch rent receipts'],
        privileges: ['receipt:create', 'receipt:dispatch']
      })
    });
    const provJson: any = await provRes.json();
    assert(provRes.status === 201 && provJson.user?.id, 'Admin RBAC: Owner provisioned Leasing Clerk');
    const clerkId = provJson.user.id;

    // Login as Clerk
    const clerkLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: clerkEmail, password: clerkTestInput })
    });
    const clerkLoginJson: any = await clerkLoginRes.json();
    const clerkToken = clerkLoginJson.token;
    assert(Boolean(clerkToken), 'Auth: Leasing Clerk logged in');

    // Clerk CANNOT edit, delete, customize template, manage roles, or view audit logs
    const clerkEdit = await fetch(`${baseUrl}/api/property-suite/receipts/${rcpId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${clerkToken}` },
      body: JSON.stringify({ status: 'Overdue' })
    });
    assert(clerkEdit.status === 403, 'RBAC Server Enforcement: Clerk blocked from editing receipt (HTTP 403)');

    const clerkTpl = await fetch(`${baseUrl}/api/property-suite/template`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${clerkToken}` },
      body: JSON.stringify({ showVatModule: true })
    });
    assert(clerkTpl.status === 403, 'RBAC Server Enforcement: Clerk blocked from template customization (HTTP 403)');

    const clerkAudit = await fetch(`${baseUrl}/api/audit-logs`, {
      headers: { Authorization: `Bearer ${clerkToken}` }
    });
    assert(clerkAudit.status === 403, 'RBAC Server Enforcement: Clerk blocked from Audit Log history (HTTP 403)');

    // Clerk CAN create a receipt
    const clerkCreate = await fetch(`${baseUrl}/api/property-suite/receipts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${clerkToken}` },
      body: JSON.stringify({
        propertyId: ownerPropId,
        tenantName: 'Mina Habib',
        baseRent: 24000,
        paymentMethod: 'Cash'
      })
    });
    assert(clerkCreate.status === 201, 'RBAC Server Enforcement: Clerk permitted to create receipt (HTTP 201)');

    // Owner grants Clerk `audit:view` dynamically -> Clerk can now read audit logs
    const grantRes = await fetch(`${baseUrl}/api/property-suite/rbac/users/${clerkId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${activeToken}` },
      body: JSON.stringify({
        roles: ['Leasing Coordinator', 'Junior Auditor'],
        responsibilities: ['Issue receipts and inspect audit logs'],
        privileges: ['receipt:create', 'receipt:dispatch', 'audit:view']
      })
    });
    assert(grantRes.ok, 'Admin RBAC: Owner updated Clerk privileges dynamically');

    // Delete initial receipt as Owner to verify RECEIPT_DELETED audit event
    const delRes = await fetch(`${baseUrl}/api/property-suite/receipts/${rcpId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${activeToken}` }
    });
    assert(delRes.ok, 'Receipts: Owner deleted receipt (RECEIPT_DELETED logged)');

    // Clerk fetches audit logs with updated privilege
    const clerkAuditAfter = await fetch(`${baseUrl}/api/audit-logs`, {
      headers: { Authorization: `Bearer ${clerkToken}` }
    });
    const clerkAuditJson: any = await clerkAuditAfter.json();
    const recordedActions = new Set((clerkAuditJson.events || []).map((e: any) => e.action));
    assert(
      clerkAuditAfter.ok &&
      recordedActions.has('RECEIPT_CREATED') &&
      recordedActions.has('RECEIPT_DISPATCHED') &&
      recordedActions.has('RECEIPT_EDITED') &&
      recordedActions.has('RECEIPT_DELETED') &&
      recordedActions.has('TEMPLATE_UPDATED') &&
      recordedActions.has('ROLE_MODIFIED'),
      'Audit Log Service: all 6 standardized actions recorded and accessible dynamically after privilege grant'
    );

    // 3. Same-Account Cookie SSO & Vault Synchronization assertions
    const regCookies = typeof (regRes.headers as any).getSetCookie === 'function'
      ? (regRes.headers as any).getSetCookie()
      : [regRes.headers.get('set-cookie') || ''];
    const ownerCookieHeader = regCookies.find((c: string) => c.includes('fp_session='));
    assert(Boolean(ownerCookieHeader && ownerCookieHeader.includes('HttpOnly')), 'Auth Cookie SSO: /api/auth/register sets HttpOnly fp_session cookie');
    const ownerCookiePair = (ownerCookieHeader || '').split(';')[0];

    // Fetch /api/auth/me and /api/property-suite/workspace using ONLY the cookie (no Authorization header)
    const ssoMeRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: ownerCookiePair }
    });
    const ssoMeJson: any = await ssoMeRes.json();
    assert(ssoMeRes.ok && ssoMeJson.user?.id === regJson.user.id, 'Cookie SSO: /api/auth/me authenticates via fp_session cookie alone');

    const ssoWsRes = await fetch(`${baseUrl}/api/property-suite/workspace`, {
      headers: { Cookie: ownerCookiePair }
    });
    assert(ssoWsRes.ok, 'Cookie SSO: /api/property-suite/workspace authenticates via fp_session cookie alone');

    // Exchange Bearer token -> session cookie via /api/auth/establish-session-cookie
    const estRes = await fetch(`${baseUrl}/api/auth/establish-session-cookie`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${clerkToken}` }
    });
    const estCookies = typeof (estRes.headers as any).getSetCookie === 'function'
      ? (estRes.headers as any).getSetCookie()
      : [estRes.headers.get('set-cookie') || ''];
    const clerkCookiePair = (estCookies.find((c: string) => c.includes('fp_session=')) || '').split(';')[0];
    assert(estRes.ok && Boolean(clerkCookiePair), 'Cookie SSO: /api/auth/establish-session-cookie issues fp_session cookie from Bearer token');
    const clerkCookieMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: clerkCookiePair }
    });
    const clerkCookieMeJson: any = await clerkCookieMe.json();
    assert(clerkCookieMe.ok && clerkCookieMeJson.user?.id === clerkId, 'Cookie SSO: Clerk cookie resolves to Clerk account');

    // Push rental property + active contract to main Forecaster Pro vault, then verify import into Property Suite
    const vaultId = regJson.user.vaultId;
    const syncPushRes = await fetch(`${baseUrl}/api/cloud-sync/vault/${encodeURIComponent(vaultId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookiePair },
      body: JSON.stringify({
        rentalProperties: [
          {
            id: 'vault_prop_99',
            name: 'Nile Tower Suite 12A',
            code: 'NT-12A',
            location: 'Maadi Corniche, Cairo',
            unitType: 'Residential Apartment'
          }
        ],
        rentalContracts: [
          {
            id: 'vault_rc_99',
            propertyId: 'vault_prop_99',
            tenantName: 'Hany Fouad',
            rentAmount: 31000
          }
        ]
      })
    });
    assert(syncPushRes.ok, 'Vault Integration: Pushed rental property & contract to account vault');

    const mergedWsRes = await fetch(`${baseUrl}/api/property-suite/workspace`, {
      headers: { Cookie: ownerCookiePair }
    });
    const mergedWsJson: any = await mergedWsRes.json();
    const importedProp = (mergedWsJson.workspace?.properties || []).find(
      (p: any) => p.id === 'vault_prop_99' || p.unitCode === 'NT-12A'
    );
    assert(
      Boolean(importedProp && importedProp.tenantName === 'Hany Fouad' && importedProp.monthlyRent === 31000),
      'Vault Integration: Existing vault rental property and tenant contract auto-imported into Property Suite'
    );

    // Issue a Paid receipt for the imported property and verify income transaction mirrors into vault.transactions
    const paidMirrorRes = await fetch(`${baseUrl}/api/property-suite/receipts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookiePair },
      body: JSON.stringify({
        propertyId: importedProp.id,
        tenantName: 'Hany Fouad',
        baseRent: 31000,
        utilitiesAmount: 0,
        vatRate: 0,
        paymentMethod: 'Bank Transfer',
        status: 'Paid'
      })
    });
    const paidMirrorJson: any = await paidMirrorRes.json();
    assert(paidMirrorRes.status === 201 && paidMirrorJson.receipt?.id, 'Vault Integration: Issued Paid receipt via cookie session');

    const vaultAfterRes = await fetch(`${baseUrl}/api/cloud-sync/vault/${encodeURIComponent(vaultId)}`, {
      headers: { Cookie: ownerCookiePair }
    });
    const vaultAfterJson: any = await vaultAfterRes.json();
    const mirroredTx = (vaultAfterJson.vault?.transactions || []).find(
      (t: any) => t.id === `tx_${paidMirrorJson.receipt.id}`
    );
    assert(
      Boolean(mirroredTx && mirroredTx.type === 'income' && Number(mirroredTx.amount) === 31000),
      'Vault Integration: Paid receipt automatically mirrored into main account vault.transactions'
    );

    // 3b. Lease Contract Terms & Conditions + National ID Auto-Fill tests
    const updLandlordRes = await fetch(`${baseUrl}/api/property-suite/landlord`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookiePair },
      body: JSON.stringify({
        nameAR: 'المالك التجريبي الأول',
        nationalId: '29001010100111',
        nationalityAR: 'مصري الجنسية',
        religionAR: 'الديانة',
        addressAR: 'شارع النيل التجريبي - القاهرة',
        instapayPhone: '01000000009'
      })
    });
    assert(updLandlordRes.ok, 'Landlord Registry: Saved Landlord National ID & address');

    const regTenantRes = await fetch(`${baseUrl}/api/property-suite/tenants`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookiePair },
      body: JSON.stringify({
        fullName: 'المستأجر التجريبي الأول',
        nationalId: '29102020200222',
        idIssuePlace: 'قسم أول تجريبي',
        nationalityAR: 'مصري الجنسية',
        religionAR: 'الديانة',
        addressAR: 'حي تجريبي - مدينة نصر - القاهرة',
        phone: '+201099887766'
      })
    });
    const regTenantJson: any = await regTenantRes.json();
    assert(regTenantRes.status === 201 && regTenantJson.tenant?.id, 'Tenant Registry: Registered Tenant National ID record');

    // Update Master Contract Terms & Conditions (Clause 15 + default notice period)
    const tplRes = await fetch(`${baseUrl}/api/property-suite/contract-template`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookiePair },
      body: JSON.stringify({
        ...mergedWsJson.workspace.contractTemplate,
        terminationNoticePeriod: 'شهرين',
        clauses: mergedWsJson.workspace.contractTemplate.clauses.map((c: any) =>
          c.id === 'clause_15'
            ? { ...c, bodyAR: 'يلتزم المستأجر بدفع مبلغ صيانة العقار وقيمة فواتير المياه والكهرباء والغاز والإنترنت.' }
            : c
        )
      })
    });
    assert(tplRes.ok, 'Contract Terms Editor: Updated master 17-clause contract template');

    // Update unit with Apt #303, Floor, and Inventory, then auto-fill Contract
    await fetch(`${baseUrl}/api/property-suite/properties/${encodeURIComponent(ownerPropId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookiePair },
      body: JSON.stringify({
        unitNumber: '101',
        floorNumber: 'الأول فوق الأرضي',
        addressAR: 'حي تجريبي - مدينة نصر - القاهرة',
        monthlyRent: 9000,
        defaultSecurityDeposit: 9000,
        inventoryItems: ['حجرة سفرة كاملة', 'غرفة نوم رئيسية بتكييف 2.25 حصان']
      })
    });

    const createCtrRes = await fetch(`${baseUrl}/api/property-suite/contracts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookiePair },
      body: JSON.stringify({
        propertyId: ownerPropId,
        tenantId: regTenantJson.tenant.id,
        startDate: '2026-03-01',
        endDate: '2027-02-28'
      })
    });
    const createCtrJson: any = await createCtrRes.json();
    const ctr = createCtrJson.contract;
    assert(
      createCtrRes.status === 201 &&
      ctr?.landlordSnapshot?.nationalId === '29001010100111' &&
      ctr?.tenantSnapshot?.nationalId === '29102020200222' &&
      ctr?.unitSnapshot?.unitNumber === '101' &&
      ctr?.unitSnapshot?.monthlyRentWords === numberToArabicWords(9000, 'جنيه') &&
      ctr?.terminationNoticePeriod === 'شهرين',
      'Contracts Auto-Fill: Generated contract populated Landlord ID, Tenant ID, Apt #101, Arabic rent words, and custom terms'
    );

    const renderedClause3 = interpolateContractBody(
      ctr.clauses.find((c: any) => c.id === 'clause_3').bodyAR,
      ctr
    );
    const renderedClause12 = interpolateContractBody(
      ctr.clauses.find((c: any) => c.id === 'clause_12').bodyAR,
      ctr
    );
    assert(
      renderedClause3.includes('9,000') &&
      renderedClause3.includes('01000000009') &&
      renderedClause12.includes('حجرة سفرة كاملة'),
      'Contract Interpolation: Populated Clause 3 Instapay/rent & Clause 12 inventory checklist accurately'
    );

    const vaultAfterCtrRes = await fetch(`${baseUrl}/api/cloud-sync/vault/${encodeURIComponent(vaultId)}`, {
      headers: { Cookie: ownerCookiePair }
    });
    const vaultAfterCtrJson: any = await vaultAfterCtrRes.json();
    assert(
      Array.isArray(vaultAfterCtrJson.vault?.rentalContracts) &&
      vaultAfterCtrJson.vault.rentalContracts.some((rc: any) => rc.id === ctr.id),
      'Vault Integration: Generated lease contract mirrored into main account vault.rentalContracts'
    );

    const delCtrRes = await fetch(`${baseUrl}/api/property-suite/contracts/${encodeURIComponent(ctr.id)}`, {
      method: 'DELETE',
      headers: { Cookie: ownerCookiePair }
    });
    assert(delCtrRes.ok, 'Contracts: Deleted generated lease contract cleanly');

    // Deterministic tx_<receiptId> server receipt creation & vault deduplication
    const detReceiptId = `rcp_linked_${Date.now()}`;
    const detRcpRes = await fetch(`${baseUrl}/api/property-suite/receipts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookiePair },
      body: JSON.stringify({
        id: detReceiptId,
        propertyId: ownerPropId,
        tenantName: 'Mina Habib',
        baseRent: 15000,
        utilitiesAmount: 0,
        vatRate: 0,
        paymentMethod: 'Instapay',
        accountId: 'acc_bank_1',
        contractId: 'rent_det_1',
        status: 'Paid'
      })
    });
    const detRcpJson: any = await detRcpRes.json();
    assert(
      detRcpRes.status === 201 &&
        detRcpJson.receipt?.id === detReceiptId &&
        detRcpJson.linkedTransactionId === `tx_${detReceiptId}`,
      'Server Deterministic Link: POST /api/property-suite/receipts preserves rcp_ ID and returns tx_<receiptId>'
    );

    const { mirrorReceiptTransactionToVault } = await import('../server/property-suite.ts');
    const mockDb: any = { vaults: { test_vault: { transactions: [] } } };
    mirrorReceiptTransactionToVault(mockDb, 'test_vault', detRcpJson.receipt, false);
    mirrorReceiptTransactionToVault(mockDb, 'test_vault', { ...detRcpJson.receipt, totalAmount: 16000 }, false);
    assert(
      mockDb.vaults.test_vault.transactions.length === 1 &&
        mockDb.vaults.test_vault.transactions[0].id === `tx_${detReceiptId}` &&
        mockDb.vaults.test_vault.transactions[0].amount === 16000,
      'Server Deterministic Link: mirrorReceiptTransactionToVault updates tx_<receiptId> in-place without double-counting'
    );

    // Logout clears cookie and revokes session
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: ownerCookiePair }
    });
    assert(logoutRes.ok, 'Auth Cookie SSO: Logout succeeded');
    const meAfterLogout = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: ownerCookiePair }
    });
    assert(meAfterLogout.status === 401, 'Auth Cookie SSO: Revoked cookie rejected with HTTP 401 after logout');

    // 4. Demo account holds the 3 sample units in BOTH demoVault & /api/property-suite/workspace
    const demoRes = await fetch(`${baseUrl}/api/auth/demo-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    const demoJson: any = await demoRes.json();
    assert(
      demoRes.ok &&
      Array.isArray(demoJson.demoVault?.rentalProperties) &&
      demoJson.demoVault.rentalProperties.length === 3 &&
      demoJson.demoVault.rentalProperties.some((p: any) => p.id === 'prop_pi_101'),
      'Demo Account: demoVault contains the 3 sample property units'
    );
    const demoWsRes = await fetch(`${baseUrl}/api/property-suite/workspace`, {
      headers: { Authorization: `Bearer ${demoJson.token}` }
    });
    const demoWsJson: any = await demoWsRes.json();
    assert(
      demoWsRes.ok &&
      Array.isArray(demoWsJson.workspace?.properties) &&
      demoWsJson.workspace.properties.length === 3 &&
      demoWsJson.workspace.receipts.length >= 2,
      'Demo Account: Property Management & Receipt Generator workspace holds the 3 sample units'
    );

    // 5. Rental Income & Property Role (tenant / landlord / both) Business Logic + Monthly Allocations per Category
    const vm = await import('vm');
    const appCoreCode = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/app-core.js'), 'utf8');
    const mockStorage = new Map<string, string>();
    const elements: Record<string, any> = {};
    const makeEl = (id: string) => {
      if (!elements[id]) {
        elements[id] = {
          id,
          value: '',
          innerHTML: '',
          innerText: '',
          textContent: '',
          className: '',
          classList: {
            add: () => {},
            remove: () => {},
            toggle: () => {},
            contains: () => true
          },
          options: [],
          selectedIndex: 0,
          querySelector: () => null,
          querySelectorAll: () => [],
          appendChild: () => {},
          insertBefore: () => {},
          setAttribute: () => {},
          removeAttribute: () => {}
        };
      }
      return elements[id];
    };
    const sandbox: any = {
      console,
      Math,
      Date,
      JSON,
      Number,
      String,
      Array,
      Object,
      Set,
      Map,
      RegExp,
      parseFloat,
      parseInt,
      isNaN,
      setTimeout: () => 0,
      clearTimeout: () => {},
      document: {
        getElementById: (id: string) => makeEl(id),
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => makeEl('tmp_' + Math.random()),
        documentElement: { classList: { contains: () => false } }
      },
      localStorage: {
        getItem: (k: string) => (mockStorage.has(k) ? mockStorage.get(k)! : null),
        setItem: (k: string, v: string) => { mockStorage.set(k, String(v)); },
        removeItem: (k: string) => { mockStorage.delete(k); }
      }
    };
    sandbox.window = sandbox;
    sandbox.window.addEventListener = () => {};
    vm.runInNewContext(appCoreCode, sandbox);

    const setRoleAndTxns = (role: 'landlord' | 'both' | 'tenant', txns: any[]) => {
      mockStorage.set('forecaster_auth_user', JSON.stringify({ id: 'u_test', propertyRole: role }));
      mockStorage.set('forecaster_profile_user', JSON.stringify({ propertyRole: role }));
      mockStorage.set('pro_transactions', JSON.stringify(txns));
      sandbox.transactions = txns;
      sandbox.budgetLimits = { income: 50000, expense: 30000 };
      sandbox.applyPropertyRoleToBudgetBlueprints();
    };

    const sampleRentalTxns = [
      { id: 'tx_pm_1', date: '2026-10-05', category: 'Rental Income', subcategory: 'Monthly Rent', type: 'income', amount: 24000, source: 'property-suite' },
      { id: 'tx_ctr_1', date: '2026-10-08', category: 'Investments', subcategory: 'Rental Yield', type: 'income', amount: 6000, contractId: 'ctr_1' },
      { id: 'tx_rent_manual', date: '2026-10-10', category: 'Rent', type: 'income', amount: 3000 },
      { id: 'tx_rent_exp', date: '2026-10-12', category: 'Rent', subcategory: 'Monthly Lease', type: 'expense', amount: 9000 }
    ];

    // 5a. Landlord role
    setRoleAndTxns('landlord', sampleRentalTxns);
    const llClass = sandbox.classifyFinancialTransaction({ role: 'landlord', registrationMethod: 'rental_contract', type: 'income' });
    assert(llClass.type === 'income' && llClass.category === 'Rental Income', 'Classifier (Landlord): rental_contract income classifies as Rental Income');
    assert(
      Boolean(sandbox.incomeAllocationBlueprint['Rental Income']) && !sandbox.expenseAllocationBlueprint['Rent'],
      'Blueprints (Landlord): Rental Income in incomeAllocationBlueprint and Rent removed from expenseAllocationBlueprint'
    );
    sandbox.renderDashboardBlueprintItems();
    const llIncHtml = makeEl('blueprint-income-items').innerHTML;
    assert(
      llIncHtml.includes('Rental Income') && llIncHtml.includes('33,000.00'),
      'Allocations (Landlord): Monthly Allocations aggregates all rental income (24k + 6k + 3k = 33,000.00) under Rental Income'
    );

    // 5b. Both role
    setRoleAndTxns('both', sampleRentalTxns);
    const bothInc = sandbox.classifyFinancialTransaction({ role: 'both', registrationMethod: 'rental_contract', type: 'income' });
    const bothExp = sandbox.classifyFinancialTransaction({ role: 'both', registrationMethod: 'rental_contract', type: 'expense', manualSubcategory: 'Security Deposit' });
    assert(
      bothInc.category === 'Rental Income' && bothExp.category === 'Rent' && bothExp.subcategory === 'Security Deposit',
      'Classifier (Both): routes rental income to Rental Income and rental expense to Rent'
    );
    assert(
      Boolean(sandbox.incomeAllocationBlueprint['Rental Income']) && Boolean(sandbox.expenseAllocationBlueprint['Rent']),
      'Blueprints (Both): tracks both Rental Income and Rent expense allocations'
    );
    sandbox.renderDashboardBlueprintItems();
    assert(
      makeEl('blueprint-income-items').innerHTML.includes('Rental Income') &&
      makeEl('blueprint-income-items').innerHTML.includes('33,000.00') &&
      makeEl('blueprint-expense-items').innerHTML.includes('Rent') &&
      makeEl('blueprint-expense-items').innerHTML.includes('9,000.00'),
      'Allocations (Both): renders both Rental Income (33,000.00) and Rent expense (9,000.00) in Monthly Allocations per Category'
    );

    // 5c. Tenant role
    setRoleAndTxns('tenant', [{ id: 'tx_exp_only', date: '2026-10-12', category: 'Rent', type: 'expense', amount: 9000 }]);
    assert(
      !sandbox.incomeAllocationBlueprint['Rental Income'] && Boolean(sandbox.expenseAllocationBlueprint['Rent']),
      'Blueprints (Tenant): omits Rental Income target quota when no rental income is recorded'
    );
    sandbox.renderDashboardBlueprintItems();
    assert(
      !makeEl('blueprint-income-items').innerHTML.includes('Rental Income') &&
      makeEl('blueprint-expense-items').innerHTML.includes('9,000.00'),
      'Allocations (Tenant without rental income): shows Rent expense only'
    );

    // Tenant WITH recorded rental income transactions (e.g. Property Suite Paid Receipt) -> must STILL appear in Monthly Allocations!
    setRoleAndTxns('tenant', sampleRentalTxns);
    sandbox.renderDashboardBlueprintItems();
    const tenantIncWithReceipts = makeEl('blueprint-income-items').innerHTML;
    assert(
      tenantIncWithReceipts.includes('Rental Income') &&
      tenantIncWithReceipts.includes('33,000.00') &&
      tenantIncWithReceipts.includes('Role: Tenant'),
      'Allocations (Tenant with recorded rental income): dynamically renders Rental Income (33,000.00) in Monthly Allocations per Category'
    );

    // 6. Bilingual Receipt rendering, normalization & ErrorBoundary regression tests
    process.env.VITE_SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://example.supabase.co';
    process.env.VITE_SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_test';
    const { createServer } = await import('vite');
    const viteServer = await createServer({
      configFile: false,
      server: { middlewareMode: true, hmr: false },
      appType: 'custom'
    });
    try {
      const React = (await import('react')).default;
      const { renderToStaticMarkup } = await import('react-dom/server');
      const { PrivacyProvider } = await viteServer.ssrLoadModule('/src/components/MaskedValue.tsx');
      const { ReceiptPreviewSheet } = await viteServer.ssrLoadModule('/src/components/ReceiptPreviewSheet.tsx');
      const { ReceiptWorkspace } = await viteServer.ssrLoadModule('/src/components/ReceiptWorkspace.tsx');
      const { TemplateCustomizer } = await viteServer.ssrLoadModule('/src/components/TemplateCustomizer.tsx');
      const { ReceiptErrorBoundary } = await viteServer.ssrLoadModule('/src/components/ReceiptErrorBoundary.tsx');
      const { createSyntheticDemoSession, createSyntheticDemoWorkspace } = await viteServer.ssrLoadModule('/src/utils/storageSecurity.ts');
      const { normalizePropertyWorkspace, normalizeReceiptTemplate, normalizePropertyReceipt } = await viteServer.ssrLoadModule('/src/utils/receiptNormalizer.ts');

      const demoWs = createSyntheticDemoWorkspace();
      const demoUser = createSyntheticDemoSession();
      assert(
        Boolean(demoWs.template?.labels?.receiptNo?.en) && Array.isArray(demoWs.template?.customFields) && demoWs.template.customFields.length >= 2,
        'Bilingual Receipt Demo Workspace: template includes full bilingual labels and customFields'
      );

      const demoPreviewHtml = renderToStaticMarkup(
        React.createElement(
          PrivacyProvider,
          null,
          React.createElement(ReceiptPreviewSheet, {
            receipt: demoWs.receipts[0],
            template: demoWs.template
          })
        )
      );
      assert(
        demoPreviewHtml.includes(demoWs.receipts[0].receiptNumber) && demoPreviewHtml.includes('إيصال سداد إيجار'),
        'Bilingual Receipt Preview: renders cleanly in Demo Mode with bilingual labels'
      );

      const demoWorkspaceHtml = renderToStaticMarkup(
        React.createElement(
          PrivacyProvider,
          null,
          React.createElement(ReceiptWorkspace, {
            token: '__demo_memory__',
            user: demoUser,
            properties: demoWs.properties,
            receipts: demoWs.receipts,
            template: demoWs.template,
            onReceiptCreated: () => {},
            onReceiptUpdated: () => {},
            onReceiptDeleted: () => {},
            onNotify: () => {}
          })
        )
      );
      assert(
        demoWorkspaceHtml.includes(demoWs.receipts[0].receiptNumber) && demoWorkspaceHtml.includes('Saved Receipts'),
        'ReceiptWorkspace: renders cleanly in Demo Mode'
      );

      // Authenticated fallback / empty workspace + malformed / partial receipt & template
      const malformedReceipt = normalizePropertyReceipt({
        id: 'rcp_malformed',
        status: undefined as any,
        totalAmount: undefined as any,
        baseRent: undefined as any,
        currency: undefined as any,
        customFieldValues: null as any,
        dispatchHistory: null as any
      });
      const malformedTemplate = normalizeReceiptTemplate({
        labels: undefined as any,
        customFields: null as any,
        landlordNameEN: undefined as any
      });
      const malformedHtml = renderToStaticMarkup(
        React.createElement(
          PrivacyProvider,
          null,
          React.createElement(ReceiptPreviewSheet, {
            receipt: { ...malformedReceipt, status: undefined as any, totalAmount: undefined as any },
            template: { ...malformedTemplate, labels: undefined as any, customFields: undefined as any }
          })
        )
      );
      assert(
        malformedHtml.includes('RCP-1') && malformedHtml.includes('PAID'),
        'Bilingual Receipt Preview: handles malformed/partial/undefined receipt and template fields without crashing'
      );

      const nullReceiptHtml = renderToStaticMarkup(
        React.createElement(
          PrivacyProvider,
          null,
          React.createElement(ReceiptPreviewSheet, {
            receipt: null,
            template: null
          })
        )
      );
      assert(
        nullReceiptHtml.includes('No receipt selected'),
        'Bilingual Receipt Preview: renders graceful empty state when receipt/template are null'
      );

      const authEmptyWs = normalizePropertyWorkspace({
        vaultId: 'org_real_123',
        properties: [],
        receipts: [],
        template: { labels: {}, customFields: [] } as any
      });
      const authEmptyWsHtml = renderToStaticMarkup(
        React.createElement(
          PrivacyProvider,
          null,
          React.createElement(ReceiptWorkspace, {
            token: 'real_token',
            user: { ...demoUser, isDemo: false, workspaceRole: 'owner', roles: ['Landlord Owner'] },
            properties: authEmptyWs.properties,
            receipts: authEmptyWs.receipts,
            template: authEmptyWs.template,
            onReceiptCreated: () => {},
            onReceiptUpdated: () => {},
            onReceiptDeleted: () => {},
            onNotify: () => {}
          })
        )
      );
      assert(
        authEmptyWsHtml.includes('No matching receipts'),
        'ReceiptWorkspace: renders cleanly for empty authenticated workspace'
      );

      const customizerHtml = renderToStaticMarkup(
        React.createElement(
          PrivacyProvider,
          null,
          React.createElement(TemplateCustomizer, {
            token: 'real_token',
            user: { ...demoUser, isDemo: false, workspaceRole: 'owner', privileges: ['template:customize'] },
            template: undefined as any,
            sampleReceipt: undefined,
            onTemplateSaved: () => {},
            onNotify: () => {}
          })
        )
      );
      assert(
        customizerHtml.includes('Receipt Template Customizer'),
        'TemplateCustomizer: renders cleanly with missing template and undefined sampleReceipt'
      );

      // Verify ReceiptErrorBoundary derives error state cleanly and renders recoverable fallback UI
      const derived = ReceiptErrorBoundary.getDerivedStateFromError(new Error('Simulated masked receipt crash'));
      assert(
        derived.hasError === true && derived.errorMessage === 'Simulated masked receipt crash',
        'ReceiptErrorBoundary: captures runtime exceptions into recoverable fallback state'
      );
      const boundaryInstance = new ReceiptErrorBoundary({ children: null });
      boundaryInstance.state = derived;
      const boundaryHtml = renderToStaticMarkup(boundaryInstance.render() as React.ReactElement);
      assert(
        boundaryHtml.includes('Unable to render Bilingual Receipt preview') &&
          boundaryHtml.includes('Simulated masked receipt crash') &&
          boundaryHtml.includes('Retry Preview'),
        'ReceiptErrorBoundary: renders recoverable fallback alert card instead of white screen'
      );

      // Verify ContractsTermsWorkspace renders with draftFromMainContract & requestedSubTab props without throwing
      const { ContractsTermsWorkspace } = await viteServer.ssrLoadModule('/src/components/ContractsTermsWorkspace.tsx');
      const ctDraftHtml = renderToStaticMarkup(
        React.createElement(
          PrivacyProvider,
          null,
          React.createElement(ContractsTermsWorkspace, {
            token: '__demo_memory__',
            user: demoUser,
            landlord: demoWs.landlord,
            tenants: demoWs.tenants,
            properties: demoWs.properties,
            contractTemplate: demoWs.contractTemplate,
            contracts: demoWs.contracts,
            requestedSubTab: { subTab: 'parties', nonce: 1 },
            draftFromMainContract: {
              contractId: 'rc_demo_101',
              tenantName: 'Sample Tenant A',
              propertyId: 'prop_demo_101',
              propertyName: 'Sample Residence — Unit 101',
              monthlyRent: 24000,
              nonce: 1
            },
            onLandlordUpdated: () => {},
            onTenantAdded: () => {},
            onTenantUpdated: () => {},
            onTenantDeleted: () => {},
            onContractTemplateSaved: () => {},
            onContractCreated: () => {},
            onContractUpdated: () => {},
            onContractDeleted: () => {},
            onNotify: () => {}
          })
        )
      );
      assert(
        ctDraftHtml.includes('Landlord') || ctDraftHtml.includes('Contracts'),
        'ContractsTermsWorkspace: renders cleanly with requestedSubTab and draftFromMainContract props'
      );

      // Verify ContractDocumentSheet & ReceiptWorkspace/ReceiptPreviewSheet render co-tenants in EN/AR + merged properties
      const { ContractDocumentSheet } = await viteServer.ssrLoadModule('/src/components/ContractDocumentSheet.tsx');
      const coTenantContract = {
        ...demoWs.contracts[0],
        tenantId: 'ten_co_1',
        tenantIds: ['ten_co_1', 'ten_co_2'],
        tenantSnapshot: {
          id: 'ten_co_1',
          nameAR: 'أحمد سامي علي',
          nationalId: '29501011234561',
          idIssuePlace: 'قسم المعادي',
          nationalityAR: 'مصري الجنسية',
          religionAR: '',
          addressAR: 'المعادي، القاهرة',
          phone: '01011112222',
          email: 'ahmed@example.com'
        },
        tenantSnapshots: [
          {
            id: 'ten_co_1',
            nameAR: 'أحمد سامي علي',
            nationalId: '29501011234561',
            idIssuePlace: 'قسم المعادي',
            nationalityAR: 'مصري الجنسية',
            religionAR: '',
            addressAR: 'المعادي، القاهرة',
            phone: '01011112222',
            email: 'ahmed@example.com'
          },
          {
            id: 'ten_co_2',
            nameAR: 'منى طارق حسن',
            nationalId: '29602021234562',
            idIssuePlace: 'قسم التجمع',
            nationalityAR: 'مصري الجنسية',
            religionAR: '',
            addressAR: 'التجمع الخامس، القاهرة',
            phone: '01033334444',
            email: 'mona@example.com'
          }
        ]
      };
      const contractBilingualHtml = renderToStaticMarkup(
        React.createElement(
          PrivacyProvider,
          null,
          React.createElement(ContractDocumentSheet, { contract: coTenantContract, viewMode: 'bilingual' })
        )
      );
      const contractEnHtml = renderToStaticMarkup(
        React.createElement(
          PrivacyProvider,
          null,
          React.createElement(ContractDocumentSheet, { contract: coTenantContract, viewMode: 'en' })
        )
      );
      assert(
        contractBilingualHtml.includes('أحمد سامي علي') &&
          contractBilingualHtml.includes('29501011234561') &&
          contractBilingualHtml.includes('01011112222') &&
          contractBilingualHtml.includes('منى طارق حسن') &&
          contractBilingualHtml.includes('29602021234562') &&
          contractBilingualHtml.includes('01033334444') &&
          contractEnHtml.includes('منى طارق حسن') &&
          contractEnHtml.includes('29602021234562') &&
          contractEnHtml.includes('01033334444'),
        'ContractDocumentSheet: renders all co-tenants (name, National ID, phone) in both AR and EN views'
      );

      const coTenantReceipt = {
        ...demoWs.receipts[0],
        tenantName: 'أحمد سامي علي & منى طارق حسن',
        tenantIds: ['ten_co_1', 'ten_co_2'],
        coTenants: [
          { id: 'ten_co_1', fullName: 'أحمد سامي علي', nationalId: '29501011234561', phone: '01011112222' },
          { id: 'ten_co_2', fullName: 'منى طارق حسن', nationalId: '29602021234562', phone: '01033334444' }
        ]
      };
      const coTenantPreviewHtml = renderToStaticMarkup(
        React.createElement(
          PrivacyProvider,
          null,
          React.createElement(ReceiptPreviewSheet, { receipt: coTenantReceipt, template: demoWs.template })
        )
      );
      const receiptWsWithContractsHtml = renderToStaticMarkup(
        React.createElement(
          PrivacyProvider,
          null,
          React.createElement(ReceiptWorkspace, {
            token: '__demo_memory__',
            user: demoUser,
            properties: demoWs.properties,
            contracts: [coTenantContract],
            tenants: demoWs.tenants,
            receipts: [coTenantReceipt],
            template: demoWs.template,
            onReceiptCreated: () => {},
            onReceiptUpdated: () => {},
            onReceiptDeleted: () => {},
            onNotify: () => {}
          })
        )
      );
      assert(
        coTenantPreviewHtml.includes('أحمد سامي علي') &&
          coTenantPreviewHtml.includes('29501011234561') &&
          coTenantPreviewHtml.includes('01011112222') &&
          coTenantPreviewHtml.includes('منى طارق حسن') &&
          coTenantPreviewHtml.includes('29602021234562') &&
          coTenantPreviewHtml.includes('01033334444') &&
          receiptWsWithContractsHtml.includes('Saved Receipts'),
        'ReceiptWorkspace & ReceiptPreviewSheet: render linked co-tenants with National ID and phone cleanly'
      );

      // Verify rental-embed module safely detects missing env vars without throwing synchronously
      const rentalEmbedMod = await viteServer.ssrLoadModule('/src/rental-embed.tsx');
      assert(
        typeof rentalEmbedMod.isEmbedSupabaseConfigured === 'function' &&
          rentalEmbedMod.isEmbedSupabaseConfigured({ VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' }) === false &&
          rentalEmbedMod.isEmbedSupabaseConfigured({ VITE_SUPABASE_URL: 'https://demo.supabase.co', VITE_SUPABASE_ANON_KEY: 'sb_publishable_123' }) === true,
        'Rental Embed Entry: safely validates Supabase config without throwing when env vars are missing'
      );
    } finally {
      await viteServer.close();
    }

    // 7. extended-features.js VM tests: Pay, deterministic tx_<receiptId>, viewer block, contributor change_requests, Demo Mode zero localStorage writes
    const extCode = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/extended-features.js'), 'utf8');
    const extStorage = new Map<string, string>();
    let extStorageWrites = 0;
    const extElements: Record<string, any> = {};
    const makeExtEl = (id: string) => {
      if (!extElements[id]) {
        extElements[id] = {
          id,
          value: '',
          checked: false,
          disabled: false,
          innerHTML: '',
          textContent: '',
          className: '',
          style: {},
          dataset: {},
          classList: {
            _set: new Set<string>(),
            add(...cls: string[]) { cls.forEach(c => this._set.add(c)); },
            remove(...cls: string[]) { cls.forEach(c => this._set.delete(c)); },
            toggle(c: string, force?: boolean) {
              if (force === undefined) this._set.has(c) ? this._set.delete(c) : this._set.add(c);
              else if (force) this._set.add(c);
              else this._set.delete(c);
            },
            contains(c: string) { return this._set.has(c); }
          },
          getAttribute(attr: string) { return this[`__attr_${attr}`] ?? null; },
          setAttribute(attr: string, v: string) { this[`__attr_${attr}`] = v; },
          appendChild() {},
          removeChild() {},
          insertBefore() {},
          querySelector(sel: string) { return makeExtEl(`${id}_qs_${sel}`); },
          querySelectorAll() { return []; },
          addEventListener() {},
          removeEventListener() {},
          closest() { return null; },
          focus() {},
          reset() {},
          children: [],
          options: [],
          scrollIntoView() {}
        };
      }
      return extElements[id];
    };
    const changeRequestsSubmitted: any[] = [];
    const directUpserts: any[] = [];
    const directDeletes: string[] = [];
    const demoReceiptsAdded: any[] = [];
    let currentTestUser: any = { id: 'owner_1', workspaceRole: 'owner', role: 'owner' };
    let currentCanEdit = true;
    let currentIsViewer = false;
    let currentCanDelete = true;
    let currentIsDemo = false;

    let selectedRentalPayType: 'income' | 'expense' = 'income';
    const rentalPayTypeRadios = {
      income: {
        value: 'income',
        get checked() { return selectedRentalPayType === 'income'; },
        set checked(v: boolean) { if (v) selectedRentalPayType = 'income'; }
      },
      expense: {
        value: 'expense',
        get checked() { return selectedRentalPayType === 'expense'; },
        set checked(v: boolean) { if (v) selectedRentalPayType = 'expense'; }
      }
    };

    const extSandbox: any = {
      console,
      Math,
      Date,
      JSON,
      Number,
      String,
      Array,
      Object,
      Set,
      Map,
      RegExp,
      URLSearchParams,
      parseFloat,
      parseInt,
      isNaN,
      crypto: { randomUUID: () => `uuid_${Math.random().toString(36).slice(2, 10)}` },
      CustomEvent: class CustomEvent { type: string; detail: any; constructor(t: string, init?: any) { this.type = t; this.detail = init?.detail; } },
      fetch: async () => ({ ok: true, json: async () => ({ ok: true }) }),
      confirm: () => true,
      prompt: (_msg: string, defVal?: string) => (defVal && defVal.includes('-') ? '2028-12-31' : '30000'),
      setTimeout: () => 0,
      clearTimeout: () => {},
      location: { search: '' },
      navigator: { onLine: true },
      transactions: [],
      toasts: [] as any[],
      triggerToast(msg: string, type: string) { extSandbox.toasts.push({ msg, type }); },
      closeModal() {},
      saveTransactionsDatabase() {},
      renderAllViews() {},
      switchView() {},
      populatePaymentAccountSelects() {},
      getPropertyRole: () => 'landlord',
      classifyFinancialTransaction: ({ type, manualSubcategory }: any) => ({
        type: type || 'income',
        category: type === 'expense' ? 'Rent' : 'Rental Income',
        subcategory: type === 'expense' ? (manualSubcategory || 'Monthly Lease') : 'Monthly Rent',
        icon: '🏠'
      }),
      isDemoUser: () => currentIsDemo,
      hasActiveClientSession: () => true,
      ForecasterAuth: {
        getUser: () => currentTestUser,
        canEdit: () => currentCanEdit,
        isViewer: () => currentIsViewer,
        canDeleteOrRestore: () => currentCanDelete
      },
      ForecasterSupabase: {
        upsertTransaction() {},
        upsertRentalContract(c: any) { directUpserts.push(c); },
        deleteRentalContract(id: string) { directDeletes.push(id); },
        async submitChangeRequest(req: any) {
          changeRequestsSubmitted.push(req);
          return { ok: true, data: req };
        }
      },
      __forecasterRentalEmbed: {
        openTab() {},
        addDemoReceipt(r: any) {
          demoReceiptsAdded.push(r);
          return r;
        }
      },
      document: {
        readyState: 'complete',
        getElementById: (id: string) => makeExtEl(id),
        querySelector: (sel: string) => {
          if (sel.includes('rental-pay-type')) {
            if (sel.includes('[value="expense"]')) return rentalPayTypeRadios.expense;
            if (sel.includes('[value="income"]')) return rentalPayTypeRadios.income;
            return rentalPayTypeRadios[selectedRentalPayType];
          }
          return null;
        },
        querySelectorAll: () => [],
        createElement: () => makeExtEl('tmp_' + Math.random()),
        documentElement: { classList: { contains: () => false } }
      },
      localStorage: {
        getItem: (k: string) => (extStorage.has(k) ? extStorage.get(k)! : null),
        setItem: (k: string, v: string) => { extStorageWrites++; extStorage.set(k, String(v)); },
        removeItem: (k: string) => { extStorage.delete(k); }
      }
    };
    Object.defineProperty(extSandbox, '__forecasterClientDemoMode', { get: () => currentIsDemo });
    extSandbox.window = extSandbox;
    extSandbox.window.addEventListener = () => {};
    extSandbox.window.dispatchEvent = () => true;
    vm.runInNewContext(extCode, extSandbox);

    // 8a. Owner creates a contract & logs Pay with blank nextDue -> auto-advance, lastPaidDate/Amount, paymentHistory, deterministic tx_<receiptId>
    extStorage.set('forecaster_auth_user', JSON.stringify({ id: 'owner_1' }));
    extStorage.set('forecaster_auth_token', 'tok_1');
    makeExtEl('rental-edit-id').value = '';
    makeExtEl('rental-tenant-name').value = 'Nour El-Din';
    makeExtEl('rental-tenant-phone').value = '+201055556666';
    makeExtEl('rental-tenant-email').value = 'nour@example.com';
    makeExtEl('rental-property').value = 'Zamalek Suite 5B';
    makeExtEl('rental-start-date').value = '2026-01-01';
    makeExtEl('rental-end-date').value = '2026-12-31';
    makeExtEl('rental-rent').value = '18000';
    makeExtEl('rental-deposit').value = '18000';
    makeExtEl('rental-frequency').value = 'Quarterly';
    makeExtEl('rental-next-payment').value = '2026-04-01';
    makeExtEl('rental-status').value = 'Active';
    makeExtEl('rental-alert-days').value = '60';
    makeExtEl('rental-notes').value = '';
    extSandbox.handleRentalSubmit({ preventDefault() {} });

    const createdCtr = extSandbox.getRentalContracts()[0];
    assert(Boolean(createdCtr && createdCtr.id), 'Rental Register: Owner created rental contract cleanly');

    extSandbox.openRentalPaymentModal(createdCtr.id);
    makeExtEl('rental-pay-amount').value = '18000';
    makeExtEl('rental-pay-date').value = '2026-04-01';
    makeExtEl('rental-pay-account').value = 'acc_main';
    makeExtEl('rental-pay-desc').value = 'Q2 Rent';
    makeExtEl('rental-pay-next-due').value = ''; // Blank -> should auto-advance Quarterly (+3m -> 2026-07-01)
    makeExtEl('rental-pay-issue-receipt').checked = true;
    extSandbox.handleRentalPaymentSubmit({ preventDefault() {} });

    const updatedCtrAfterPay = extSandbox.getRentalContracts()[0];
    const payTx = extSandbox.transactions[0];
    assert(
      extSandbox.transactions.length === 1 &&
        payTx.id.startsWith('tx_rcp_') &&
        payTx.id === `tx_${payTx.receiptId}`,
      'Pay + Bilingual Receipt: creates 1 transaction with deterministic tx_<receiptId> (zero double-counting)'
    );
    assert(
      updatedCtrAfterPay.lastPaidDate === '2026-04-01' &&
        updatedCtrAfterPay.lastPaidAmount === 18000 &&
        Array.isArray(updatedCtrAfterPay.paymentHistory) &&
        updatedCtrAfterPay.paymentHistory.length === 1 &&
        updatedCtrAfterPay.nextPaymentDate === '2026-07-01',
      'Pay Contract Update: sets lastPaidDate, lastPaidAmount, paymentHistory, and auto-advances Quarterly nextPaymentDate (+3 months)'
    );

    // 8b. Viewer read-only enforcement
    currentTestUser = { id: 'viewer_1', workspaceRole: 'viewer', role: 'viewer' };
    currentCanEdit = false;
    currentIsViewer = true;
    currentCanDelete = false;
    const txCountBeforeViewer = extSandbox.transactions.length;
    const ctrCountBeforeViewer = extSandbox.getRentalContracts().length;
    extSandbox.handleRentalPaymentSubmit({ preventDefault() {} });
    extSandbox.renewRentalContract(createdCtr.id);
    extSandbox.flagRentalNonRenewal(createdCtr.id);
    extSandbox.deleteRentalContract(createdCtr.id);
    assert(
      extSandbox.transactions.length === txCountBeforeViewer &&
        extSandbox.getRentalContracts().length === ctrCountBeforeViewer &&
        extSandbox.getRentalContracts()[0].renewalDecision !== 'non-renew',
      'RBAC Viewer Block: blocks Pay, Renew, Non-Renew, and Delete on rental contracts'
    );

    // 8c. Contributor routes contract updates/deletes to change_requests instead of direct upsert/delete
    currentTestUser = { id: 'contrib_1', workspaceRole: 'contributor', role: 'contributor' };
    currentCanEdit = true;
    currentIsViewer = false;
    currentCanDelete = false;
    directUpserts.length = 0;
    directDeletes.length = 0;
    changeRequestsSubmitted.length = 0;

    makeExtEl('rental-edit-id').value = createdCtr.id;
    extSandbox.handleRentalSubmit({ preventDefault() {} });
    extSandbox.renewRentalContract(createdCtr.id);
    extSandbox.flagRentalNonRenewal(createdCtr.id);
    extSandbox.deleteRentalContract(createdCtr.id);
    assert(
      changeRequestsSubmitted.length === 4 &&
        changeRequestsSubmitted.some(r => r.action === 'update') &&
        changeRequestsSubmitted.some(r => r.action === 'delete') &&
        directUpserts.length === 0 &&
        directDeletes.length === 0,
      'RBAC Contributor Routing: routes contract edit, renew, non-renew, and delete through change_requests without direct mutations'
    );

    // 8d. Demo Mode: zero localStorage writes across Pay + bilingual receipt + row actions
    currentTestUser = { id: 'demo_explorer', workspaceRole: 'owner', role: 'owner', isDemo: true };
    currentIsDemo = true;
    currentCanEdit = true;
    currentIsViewer = false;
    currentCanDelete = true;
    extSandbox.loadSyntheticDemoRentals();
    const demoCtr = extSandbox.getRentalContracts()[0];
    extStorageWrites = 0;
    extSandbox.openRentalPaymentModal(demoCtr.id);
    makeExtEl('rental-pay-amount').value = '24000';
    makeExtEl('rental-pay-date').value = '2026-12-01';
    makeExtEl('rental-pay-next-due').value = '';
    makeExtEl('rental-pay-issue-receipt').checked = true;
    extSandbox.handleRentalPaymentSubmit({ preventDefault() {} });
    extSandbox.openContractReceiptsTab(demoCtr.id);
    extSandbox.openContractCopyTab(demoCtr.id, 'parties');
    extSandbox.createBilingualContractCopyFromRow(demoCtr.id);
    assert(
      extStorageWrites === 0 && demoReceiptsAdded.length === 1 && demoReceiptsAdded[0].linkedTransactionId === `tx_${demoReceiptsAdded[0].id}`,
      'Demo Mode Isolation: Pay with bilingual receipt and row actions execute in memory with 0 localStorage writes'
    );

    // 8e. Security Deposit payment + Unit Pay + Merged Portfolio & Contracts tab
    extSandbox.rpmSeedDemo();
    const demoUnit = extSandbox.rpmGetProperties()[0];
    const demoCtrBeforeDep = extSandbox.getRentalContracts().find((c: any) => c.propertyId === demoUnit.id);
    const prevDueDate = demoCtrBeforeDep.nextPaymentDate;
    const prevTxCount = extSandbox.transactions.length;
    extStorageWrites = 0;

    extSandbox.openRentalPaymentModalForUnit(demoUnit.id);
    extSandbox.setRentalPaySubcategory('Security Deposit');
    makeExtEl('rental-pay-subcategory').value = 'Security Deposit';
    makeExtEl('rental-pay-amount').value = '24000';
    makeExtEl('rental-pay-date').value = '2026-12-05';
    makeExtEl('rental-pay-desc').value = '';
    makeExtEl('rental-pay-next-due').value = '';
    makeExtEl('rental-pay-issue-receipt').checked = true;
    extSandbox.handleRentalPaymentSubmit({ preventDefault() {} });

    const depTx = extSandbox.transactions.find((t: any) => t.subcategory === 'Security Deposit');
    const depReceipt = demoReceiptsAdded.find((r: any) => r.category === 'Security Deposit');
    const demoCtrAfterDep = extSandbox.getRentalContracts().find((c: any) => c.propertyId === demoUnit.id);
    assert(
      extSandbox.transactions.length === prevTxCount + 1 &&
        Boolean(depTx) &&
        depTx.category === 'Rental Income' &&
        depTx.subcategory === 'Security Deposit' &&
        depTx.propertyId === demoUnit.id &&
        demoCtrAfterDep.nextPaymentDate === prevDueDate &&
        demoCtrAfterDep.lastDepositPaidAmount === 24000 &&
        Boolean(depReceipt) &&
        depReceipt.securityDepositAmount === 24000 &&
        depReceipt.baseRent === 0 &&
        extStorageWrites === 0,
      'Security Deposit & Unit Pay: records Security Deposit transaction + linked receipt without advancing next rent due date (0 localStorage writes in Demo Mode)'
    );

    extSandbox.openRentalSubTab('overview');
    const portfolioHtml = makeExtEl('rental-portfolio-directory-body').innerHTML;
    assert(
      portfolioHtml.includes(demoUnit.name) &&
        portfolioHtml.includes(`openRentalPaymentModalForUnit('${demoUnit.id}')`) &&
        makeExtEl('rental-register-panel').classList.contains('hidden') === false,
      'Merged Portfolio & Contracts: overview routes into register panel and renders unit rows with Pay action'
    );

    // 9. Role-Aware Rental Tax Calculation, Auto-Split, Edit/Delete Sync & Multi-Contract Isolation
    currentIsDemo = false;
    currentTestUser = { id: 'owner_1', workspaceRole: 'owner', role: 'owner' };
    currentCanEdit = true;
    currentIsViewer = false;
    currentCanDelete = true;
    extSandbox.transactions.length = 0;
    extSandbox.loadRentalDatabase();
    let activeTestPropRole: 'landlord' | 'tenant' | 'both' = 'landlord';
    extSandbox.getPropertyRole = () => activeTestPropRole;

    // 9a. Landlord profile with taxPaidBy: 'landlord' (14% of 9,000 = 1,260)
    makeExtEl('rental-edit-id').value = '';
    makeExtEl('rental-tenant-name').value = 'Landlord Tax Tenant';
    makeExtEl('rental-tenant-phone').value = '+201011112222';
    makeExtEl('rental-tenant-email').value = 'tax-ll@example.com';
    makeExtEl('rental-property').value = 'Maadi Villa A';
    makeExtEl('rental-start-date').value = '2026-01-01';
    makeExtEl('rental-end-date').value = '2026-12-31';
    makeExtEl('rental-rent').value = '9000';
    makeExtEl('rental-deposit').value = '9000';
    makeExtEl('rental-frequency').value = 'Monthly';
    makeExtEl('rental-next-payment').value = '2026-05-01';
    makeExtEl('rental-status').value = 'Active';
    makeExtEl('rental-alert-days').value = '60';
    makeExtEl('rental-tax-rate').value = '14';
    makeExtEl('rental-tax-paid-by').value = 'landlord';
    makeExtEl('rental-contract-role').value = 'landlord';
    extSandbox.handleRentalSubmit({ preventDefault() {} });
    const ctrLLTax = extSandbox.getRentalContracts()[0];

    extSandbox.openRentalPaymentModal(ctrLLTax.id);
    makeExtEl('rental-pay-amount').value = '9000';
    makeExtEl('rental-pay-date').value = '2026-05-01';
    makeExtEl('rental-pay-account').value = 'acc_bank_1';
    makeExtEl('rental-pay-desc').value = 'May Rent Maadi';
    makeExtEl('rental-pay-issue-receipt').checked = false;
    extSandbox.handleRentalPaymentSubmit({ preventDefault() {} });

    const llMain = extSandbox.transactions.find((t: any) => t.contractId === ctrLLTax.id && !t.isRentalTax);
    const llTax = extSandbox.transactions.find((t: any) => t.contractId === ctrLLTax.id && t.isRentalTax);
    assert(
      Boolean(llMain && llTax) &&
        llMain.type === 'income' &&
        llMain.category === 'Rental Income' &&
        llMain.amount === 9000 &&
        llTax.type === 'expense' &&
        llTax.category === 'Property / Rental Taxes' &&
        llTax.amount === 1260 &&
        llTax.accountId === 'acc_bank_1' &&
        llTax.rentalGroupId === llMain.rentalGroupId,
      'Rental Tax Split (Landlord pays tax): credits +9,000 Rental Income and deducts -1,260 Property / Rental Taxes on same account'
    );

    // 9b. Landlord profile when taxPaidBy: 'tenant' -> ONLY Rental Income (+9,000), ZERO landlord tax expense
    makeExtEl('rental-edit-id').value = '';
    makeExtEl('rental-tenant-name').value = 'Tenant Covers Tax';
    makeExtEl('rental-property').value = 'Dokki Office B';
    makeExtEl('rental-rent').value = '9000';
    makeExtEl('rental-tax-rate').value = '14';
    makeExtEl('rental-tax-paid-by').value = 'tenant';
    makeExtEl('rental-contract-role').value = 'landlord';
    extSandbox.handleRentalSubmit({ preventDefault() {} });
    const ctrLLNoTax = extSandbox.getRentalContracts()[0];

    const countBeforeLLNoTax = extSandbox.transactions.length;
    extSandbox.openRentalPaymentModal(ctrLLNoTax.id);
    makeExtEl('rental-pay-amount').value = '9000';
    makeExtEl('rental-pay-date').value = '2026-05-02';
    makeExtEl('rental-pay-account').value = 'acc_bank_1';
    extSandbox.handleRentalPaymentSubmit({ preventDefault() {} });
    assert(
      extSandbox.transactions.length === countBeforeLLNoTax + 1 &&
        !extSandbox.transactions.some((t: any) => t.contractId === ctrLLNoTax.id && t.isRentalTax),
      'Rental Tax Split (Landlord role, tenant pays tax): creates ONLY +9,000 Rental Income without landlord tax expense'
    );

    // 9c. Tenant profile (and Both profile with tenant contract) when taxPaidBy: 'tenant' -> Rent expense + Rental / Property Taxes
    activeTestPropRole = 'both';
    makeExtEl('rental-edit-id').value = '';
    makeExtEl('rental-tenant-name').value = 'My Leased Flat';
    makeExtEl('rental-property').value = 'Heliopolis Apt C';
    makeExtEl('rental-rent').value = '9000';
    makeExtEl('rental-tax-rate').value = '14';
    makeExtEl('rental-tax-paid-by').value = 'tenant';
    makeExtEl('rental-contract-role').value = 'tenant';
    extSandbox.handleRentalSubmit({ preventDefault() {} });
    const ctrTenant = extSandbox.getRentalContracts()[0];

    extSandbox.openRentalPaymentModal(ctrTenant.id);
    makeExtEl('rental-pay-amount').value = '9000';
    makeExtEl('rental-pay-date').value = '2026-05-03';
    makeExtEl('rental-pay-account').value = 'acc_wallet_1';
    extSandbox.handleRentalPaymentSubmit({ preventDefault() {} });
    const tenMain = extSandbox.transactions.find((t: any) => t.contractId === ctrTenant.id && !t.isRentalTax);
    const tenTax = extSandbox.transactions.find((t: any) => t.contractId === ctrTenant.id && t.isRentalTax);
    assert(
      Boolean(tenMain && tenTax) &&
        tenMain.type === 'expense' &&
        tenMain.category === 'Rent' &&
        tenMain.amount === 9000 &&
        tenTax.type === 'expense' &&
        tenTax.category === 'Rental / Property Taxes' &&
        tenTax.amount === 1260 &&
        tenTax.accountId === 'acc_wallet_1',
      'Rental Tax Split (Both/Tenant role, tenant pays tax): deducts 9,000 Rent and 1,260 Rental / Property Taxes from same wallet'
    );

    // 9d. Rental payment edit & delete synchronization
    const updPayRes = extSandbox.updateRentalPayment(ctrTenant.id, tenMain.id, { amount: 10000, taxRate: 14 });
    const tenTaxAfterUpd = extSandbox.transactions.find((t: any) => t.contractId === ctrTenant.id && t.isRentalTax);
    assert(
      Boolean(updPayRes) && tenMain.amount === 10000 && tenTaxAfterUpd.amount === 1400 && updPayRes.contract.lastPaidAmount === 10000,
      'Rental Payment Edit Sync: recalculates and updates linked tax transaction and contract summary'
    );

    // Edit payment taxRate -> 0 removes tax transaction cleanly
    extSandbox.updateRentalPayment(ctrTenant.id, tenMain.id, { amount: 10000, taxRate: 0 });
    assert(
      !extSandbox.transactions.some((t: any) => t.contractId === ctrTenant.id && t.isRentalTax),
      'Rental Payment Edit Sync (0% tax): removes orphaned tax transaction when tax becomes 0'
    );

    // Restore tax and verify deleteRentalPayment removes both primary + tax
    extSandbox.updateRentalPayment(ctrTenant.id, tenMain.id, { amount: 9000, taxRate: 14 });
    extSandbox.deleteRentalPayment(ctrTenant.id, tenMain.id);
    const ctrTenantAfterDel = extSandbox.getRentalContracts().find((c: any) => c.id === ctrTenant.id);
    assert(
      !extSandbox.transactions.some((t: any) => t.contractId === ctrTenant.id) &&
        ctrTenantAfterDel.paymentHistory.length === 0 &&
        ctrTenantAfterDel.lastPaidAmount === 0,
      'Rental Payment Delete Sync: removes both rent and linked tax transactions and updates contract paymentHistory/summary'
    );

    // Contract delete cleanly detaches historical ledger transactions without broken contractId references
    extSandbox.deleteRentalContract(ctrLLTax.id, { skipConfirm: true });
    assert(
      llMain.contractId === null && llMain.detachedContractId === ctrLLTax.id && llMain.contractDetached === true,
      'Rental Contract Delete Sync: detaches linked ledger transactions cleanly without broken references'
    );

    // 10. app-core.js Ordering Channels, Order Fee/Tax Auto-Split & Edit/Delete Sync VM Tests
    const coreCode = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/app-core.js'), 'utf8');
    const coreElements: Record<string, any> = {};
    const makeCoreEl = (id: string) => {
      if (!coreElements[id]) {
        coreElements[id] = {
          id,
          value: '',
          innerHTML: '',
          innerText: '',
          textContent: '',
          checked: false,
          dataset: {},
          style: {},
          classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
          appendChild() {},
          addEventListener() {},
          querySelector: () => null,
          querySelectorAll: () => [],
          reset() {}
        };
      }
      return coreElements[id];
    };
    const coreStorage = new Map<string, string>();
    coreStorage.set('forecaster_auth_user', JSON.stringify({ id: 'owner_core', role: 'owner', workspaceRole: 'owner' }));
    coreStorage.set('forecaster_auth_token', 'tok_core');
    let syncedEditCalls = 0;
    let syncedDeleteCalls = 0;
    const coreSandbox: any = {
      console,
      Math,
      Date,
      JSON,
      Number,
      String,
      Array,
      Object,
      Set,
      Map,
      RegExp,
      WeakMap,
      parseFloat,
      parseInt,
      isNaN,
      setTimeout: () => 0,
      clearTimeout: () => {},
      requestAnimationFrame: () => 0,
      fetch: async () => ({ ok: true, json: async () => ({ ok: true }) }),
      localStorage: {
        getItem: (k: string) => (coreStorage.has(k) ? coreStorage.get(k)! : null),
        setItem: (k: string, v: string) => { coreStorage.set(k, String(v)); },
        removeItem: (k: string) => { coreStorage.delete(k); }
      },
      document: {
        readyState: 'complete',
        getElementById: (id: string) => makeCoreEl(id),
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => makeCoreEl('tmp'),
        documentElement: { classList: { contains: () => false } }
      },
      ForecasterAuth: {
        canEdit: () => true,
        canDeleteOrRestore: () => true,
        getToken: () => 'tok_core'
      },
      ForecasterSupabase: {
        isConnected: () => false,
        upsertTransaction() {},
        deleteTransaction() {}
      },
      syncRentalPaymentOnTransactionEdit() { syncedEditCalls++; },
      syncRentalContractOnTransactionDelete() { syncedDeleteCalls++; },
      triggerToast() {},
      closeModal() {},
      renderAllViews() {}
    };
    coreSandbox.window = coreSandbox;
    coreSandbox.window.addEventListener = () => {};
    vm.runInNewContext(coreCode, coreSandbox);

    coreSandbox.accounts = [
      { id: 'acc_card_1', label: 'Credit Card', type: 'card', initialBalance: 5000 },
      { id: 'acc_cash_1', label: 'Cash Wallet', type: 'cash', initialBalance: 2000 }
    ];
    coreSandbox.transactions = [];

    // 10a. Ordering Channel extraction, case-normalized filtering, redaction & read-only summary
    const talabatRes = coreSandbox.recordOrderTransactionWithOptionalFeeSplit({
      date: '2026-06-01',
      category: 'Groceries',
      subcategory: 'Fresh Produce',
      description: 'Weekly groceries pin=9988 card=4111111111111111',
      itemAmount: 450,
      feeAmount: 35,
      feeCategory: 'Delivery & Shipping Fees',
      accountId: 'acc_card_1',
      channel: 'Talabat',
      notes: 'Bearer secret_jwt_token_here fast delivery'
    });
    const carrefourRes = coreSandbox.recordOrderTransactionWithOptionalFeeSplit({
      date: '2026-06-02',
      category: 'Groceries',
      description: 'Carrefour pantry',
      itemAmount: 300,
      feeAmount: 0,
      accountId: 'acc_cash_1',
      channel: 'Carrefour'
    });
    const directRes = coreSandbox.recordExpenseWithOptionalInstaPayFee({
      date: '2026-06-03',
      category: 'Others',
      description: 'Neighborhood kiosk',
      amount: 50,
      accountId: 'acc_cash_1'
    }, 0);

    assert(
      Boolean(talabatRes?.mainTxn && talabatRes?.orderFeeTxn) &&
        talabatRes.mainTxn.amount === 450 &&
        talabatRes.orderFeeTxn.amount === 35 &&
        talabatRes.orderFeeTxn.category === 'Delivery & Shipping Fees' &&
        talabatRes.mainTxn.accountId === 'acc_card_1' &&
        talabatRes.orderFeeTxn.accountId === 'acc_card_1' &&
        talabatRes.mainTxn.orderGroupId === talabatRes.orderFeeTxn.orderGroupId &&
        carrefourRes?.mainTxn && !carrefourRes?.orderFeeTxn &&
        directRes?.mainTxn && !directRes?.orderFeeTxn,
      'Order Fee Auto-Split: feeAmount > 0 creates 2 linked entries on same account; feeAmount == 0 creates 1 entry'
    );
    assert(
      !talabatRes.mainTxn.description.includes('9988') &&
        !talabatRes.mainTxn.description.includes('4111111111111111') &&
        !talabatRes.mainTxn.notes.includes('secret_jwt_token_here'),
      'Security Metadata Hygiene: redacts PINs, full PAN digits, and Bearer tokens from transaction descriptions and notes'
    );

    const talabatFiltered = coreSandbox.filterTransactionsByChannel('  tAlAbAt ');
    const unspecifiedFiltered = coreSandbox.filterTransactionsByChannel('Unspecified / Direct');
    const channelSummary = coreSandbox.summarizeTransactionsByChannel(coreSandbox.transactions);
    assert(
      talabatFiltered.length === 2 &&
        unspecifiedFiltered.length === 1 &&
        coreSandbox.extractOrderingChannel(directRes.mainTxn) === 'Unspecified / Direct' &&
        channelSummary.byChannel['Talabat'].totalAmount === 485 &&
        channelSummary.byChannel['Talabat'].categories['Groceries'].total === 450 &&
        channelSummary.byChannel['Talabat'].categories['Delivery & Shipping Fees'].total === 35 &&
        channelSummary.byChannel['Carrefour'].totalAmount === 300,
      'Ordering Channel Read-Only Helpers: case-normalized filtering, Unspecified / Direct default, and non-mutating summaries'
    );

    // 10b. Order edit & delete synchronization + XSS escaping in consolidated table
    makeCoreEl('edit-expense-id').value = talabatRes.mainTxn.id;
    makeCoreEl('edit-expense-date').value = '2026-06-01';
    makeCoreEl('edit-expense-category').value = 'Groceries';
    makeCoreEl('edit-expense-subcategory').value = 'Fresh Produce';
    makeCoreEl('edit-expense-amount').value = '500';
    makeCoreEl('edit-expense-desc').value = '<img src=x onerror=alert(1)> Edited Groceries';
    makeCoreEl('edit-expense-account').value = 'acc_cash_1';
    makeCoreEl('edit-expense-order-fee').value = '45';
    coreSandbox.handleEditExpenseSubmit({ preventDefault() {} });
    assert(
      talabatRes.mainTxn.amount === 500 &&
        talabatRes.orderFeeTxn.amount === 45 &&
        talabatRes.orderFeeTxn.accountId === 'acc_cash_1' &&
        !talabatRes.mainTxn.description.includes('<img'),
      'Transaction Edit Sync: updates primary + linked order fee entry account/amount and strips raw HTML tags'
    );

    coreSandbox.renderConsolidatedTableRegistry();
    const renderedTableHtml = makeCoreEl('transactions-table-body').innerHTML;
    assert(
      !renderedTableHtml.includes('<script>') && !renderedTableHtml.includes('<img '),
      'XSS Protection: transactions table safely escapes HTML payloads'
    );

    // Prototype pollution guard check
    const pollutedSrc = JSON.parse('{"__proto__":{"polluted":true},"safeKey":123}');
    const mergedObj = coreSandbox.safeMergeNoProto({}, pollutedSrc);
    assert(
      mergedObj.safeKey === 123 && ({} as any).polluted === undefined,
      'Prototype Pollution Guard: safeMergeNoProto blocks __proto__ injection'
    );

    // Delete primary order txn cascades to linked order fee entry
    coreSandbox.deleteTransaction(talabatRes.mainTxn.id);
    assert(
      !coreSandbox.transactions.some((t: any) => t.id === talabatRes.mainTxn.id || t.id === talabatRes.orderFeeTxn.id) &&
        syncedDeleteCalls >= 1,
      'Transaction Delete Sync: deleting primary order removes linked order fee entry with zero orphans'
    );

    // =========================================================================
    // 11. PHASE 3 — LANDLORD & TENANT NATIONAL ID REGISTRATION VERIFICATION
    // =========================================================================
    const idLocalStore = new Map<string, string>();
    const idSessionStore = new Map<string, string>();
    const prevWin = (globalThis as any).window;
    const prevFetch = globalThis.fetch;

    const makeMockStorage = (backing: Map<string, string>) => ({
      getItem: (k: string) => (backing.has(k) ? backing.get(k)! : null),
      setItem: (k: string, v: string) => {
        backing.set(k, String(v));
      },
      removeItem: (k: string) => {
        backing.delete(k);
      },
      clear: () => {
        backing.clear();
      }
    });

    (globalThis as any).window = {
      ...(prevWin || {}),
      location: { origin: baseUrl },
      localStorage: makeMockStorage(idLocalStore),
      sessionStorage: makeMockStorage(idSessionStore),
      ForecasterSupabase: {
        URL: 'https://test.supabase.invalid',
        ANON_KEY: 'sb_publishable_test_local_only',
        getClient: () => ({
          from: () => ({}),
          auth: {
            getSession: async () => ({ data: { session: null } }),
            signOut: async () => ({})
          }
        })
      }
    };

    const {
      normalizeRegistrationStatus,
      resolveLandlordRegistrationStatus,
      resolveTenantRegistrationStatus,
      savePersonalRentalIdentity,
      loadPersonalRentalIdentity,
      hydrateLandlordWithPersonalId,
      loadLocalTenants,
      upsertLocalTenant,
      mergeWorkspaceTenants
    } = await import('../src/utils/personalIdStore.ts');
    const { normalizePropertyWorkspace } = await import('../src/utils/receiptNormalizer.ts');
    const { propertyApi } = await import('../src/services/propertyApi.ts');

    // Route relative /api/* fetches inside propertyApi to the running test server when online
    const onlineFetch: typeof fetch = (input: any, init?: any) => {
      const url = typeof input === 'string' && input.startsWith('/') ? `${baseUrl}${input}` : input;
      return prevFetch(url, init);
    };
    const offlineFetch: typeof fetch = async () => {
      throw new TypeError('Failed to fetch (network offline simulation)');
    };

    // Reuse owner auth user created in earlier steps or log in fresh for isolated workspace test
    const idTestEmail = `idtest.${Date.now()}@example.com`;
    const idTestPass = makeTestCredential('id');
    const idRegRes = await prevFetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'ID Test Owner', email: idTestEmail, password: idTestPass })
    });
    const idRegData = (await idRegRes.json()) as any;
    const idToken: string = idRegData.token;
    const idUser = idRegData.user;
    const idScope = { id: idUser.id, email: idUser.email, isDemo: false };

    idLocalStore.set('forecaster_auth_user', JSON.stringify(idUser));
    idLocalStore.set('forecaster_profile_user', JSON.stringify(idUser));
    idLocalStore.set('forecaster_auth_token', idToken);

    // 11a. Validation guardrails: missing required fields never falsely transition to active
    assert(
      normalizeRegistrationStatus('active', false) === 'pending' &&
        resolveLandlordRegistrationStatus({ nameAR: 'المالك', nationalId: '', status: 'active' }) === 'pending' &&
        resolveTenantRegistrationStatus({ fullName: 'مستأجر', nationalId: '', status: 'active' }) === 'pending' &&
        resolveTenantRegistrationStatus({ fullName: '', nationalId: '29901011234567', status: 'active' }) === 'pending',
      'Validation Guard: missing National ID or name keeps status pending (never fake active)'
    );

    // 11b. Pause/Resume draft + Online Landlord ID registration -> immediate Active + persists across refresh
    globalThis.fetch = onlineFetch;
    const draftKey = `pro_contracts_workspace_draft_v1:${idUser.id}`;
    idLocalStore.set(
      draftKey,
      JSON.stringify({
        landlord: {
          nameAR: 'طارق المنصور',
          nameEN: 'Tarek El-Mansour',
          nationalId: '',
          addressAR: 'المعادي، القاهرة'
        },
        tenant: {
          fullName: 'سارة علي',
          nationalId: '',
          phone: '01012345678'
        }
      })
    );
    const pausedDraft = JSON.parse(idLocalStore.get(draftKey)!);
    assert(
      resolveLandlordRegistrationStatus(pausedDraft.landlord, true) === 'pending' &&
        pausedDraft.landlord.addressAR === 'المعادي، القاهرة' &&
        pausedDraft.tenant.fullName === 'سارة علي',
      'Pause/Resume Draft: preserves entered Landlord & Tenant fields in pending draft without data loss'
    );

    const landlordUpdateOnline = await propertyApi.updateLandlord(
      idToken,
      {
        ...pausedDraft.landlord,
        nationalId: '28505051234567',
        status: 'active'
      },
      idScope
    );
    assert(
      landlordUpdateOnline.ok &&
        landlordUpdateOnline.landlord.status === 'active' &&
        resolveLandlordRegistrationStatus(landlordUpdateOnline.landlord) === 'active',
      'Landlord ID (Online): transitions immediately to active without refresh'
    );

    // Simulated refresh + check across landlord/tenant/both roles
    const refreshedOnlineWs = await propertyApi.fetchWorkspace(idToken, idScope);
    assert(
      refreshedOnlineWs.workspace.landlord.nationalId === '28505051234567' &&
        resolveLandlordRegistrationStatus(refreshedOnlineWs.workspace.landlord) === 'active',
      'Landlord ID (Online Refresh): remains active after simulated page reload'
    );

    // 11c. Online Tenant ID registration (resuming paused draft + National ID) -> immediate Active + persists after refresh
    const tenantCreateOnline = await propertyApi.createTenant(
      idToken,
      {
        ...pausedDraft.tenant,
        nationalId: '29508121234567',
        status: 'active'
      },
      idScope
    );
    assert(
      tenantCreateOnline.ok &&
        tenantCreateOnline.tenant.status === 'active' &&
        resolveTenantRegistrationStatus(tenantCreateOnline.tenant) === 'active',
      'Tenant ID (Online): transitions immediately to active without refresh'
    );
    const refreshedWithTenantWs = await propertyApi.fetchWorkspace(idToken, idScope);
    const foundOnlineTenant = (refreshedWithTenantWs.workspace.tenants || []).find(
      (t: any) => t.id === tenantCreateOnline.tenant.id
    );
    assert(
      Boolean(foundOnlineTenant) &&
        foundOnlineTenant?.nationalId === '29508121234567' &&
        resolveTenantRegistrationStatus(foundOnlineTenant) === 'active',
      'Tenant ID (Online Refresh): remains active after simulated page reload'
    );

    // 11d. Stuck pending tenant completion (existing record without National ID completed cleanly)
    const stuckPendingTenant = upsertLocalTenant(
      { id: 'ten_stuck_legacy_1', fullName: 'خالد حسن', nationalId: '', status: 'pending' },
      idScope.id,
      idScope.email,
      false
    );
    assert(
      resolveTenantRegistrationStatus(stuckPendingTenant) === 'pending',
      'Stuck Pending Record: existing tenant missing National ID resolves to pending cleanly'
    );
    const completedPendingTenant = await propertyApi.updateTenant(
      idToken,
      stuckPendingTenant.id,
      { fullName: stuckPendingTenant.fullName, nationalId: '29103031234567', status: 'active' },
      idScope
    );
    assert(
      completedPendingTenant.ok &&
        completedPendingTenant.tenant.status === 'active' &&
        resolveTenantRegistrationStatus(completedPendingTenant.tenant) === 'active',
      'Stuck Pending Record: adding missing National ID activates tenant immediately'
    );

    // 11e. OFFLINE / DISCONNECTED TEST (network throws TypeError) — both roles finalize locally to active!
    globalThis.fetch = offlineFetch;
    const offlineLandlordRes = await propertyApi.updateLandlord(
      idToken,
      {
        nameAR: 'مالك أوفلاين',
        nameEN: 'Offline Owner',
        nationalId: '28001011234567',
        status: 'active'
      },
      idScope
    );
    assert(
      offlineLandlordRes.ok &&
        offlineLandlordRes.landlord.status === 'active' &&
        resolveLandlordRegistrationStatus(offlineLandlordRes.landlord) === 'active' &&
        loadPersonalRentalIdentity(idScope.id, idScope.email, false)?.status === 'active',
      'Landlord ID (Offline): completes to active immediately locally without network sync'
    );

    const offlineTenantRes = await propertyApi.createTenant(
      idToken,
      {
        fullName: 'مستأجر أوفلاين',
        nationalId: '29707071234567',
        phone: '01122334455',
        status: 'active'
      },
      idScope
    );
    assert(
      offlineTenantRes.ok &&
        offlineTenantRes.tenant.status === 'active' &&
        resolveTenantRegistrationStatus(offlineTenantRes.tenant) === 'active' &&
        loadLocalTenants(idScope.id, idScope.email, false).some(
          t => t.id === offlineTenantRes.tenant.id && t.status === 'active'
        ),
      'Tenant ID (Offline): completes to active immediately locally without network sync'
    );

    // Offline reload via fetchWorkspace offline cache fallback + role checks ('landlord' | 'tenant' | 'both')
    const offlineReloadedWs = await propertyApi.fetchWorkspace(idToken, idScope);
    const offlineTenantReloaded = (offlineReloadedWs.workspace.tenants || []).find(
      (t: any) => t.id === offlineTenantRes.tenant.id
    );
    assert(
      offlineReloadedWs.workspace.landlord.nationalId === '28001011234567' &&
        resolveLandlordRegistrationStatus(offlineReloadedWs.workspace.landlord) === 'active' &&
        Boolean(offlineTenantReloaded) &&
        resolveTenantRegistrationStatus(offlineTenantReloaded) === 'active',
      'Offline Page Refresh: both Landlord ID and Tenant ID remain active after simulated offline reload'
    );

    for (const roleFilter of ['landlord', 'tenant', 'both'] as const) {
      idLocalStore.set('pro_property_role', roleFilter);
      const normWs = normalizePropertyWorkspace(offlineReloadedWs.workspace);
      const hydLandlord = hydrateLandlordWithPersonalId(normWs.landlord, idScope.id, idScope.email, false);
      const mergedTenants = mergeWorkspaceTenants(normWs.tenants, idScope.id, idScope.email, false);
      const tCheck = mergedTenants.find(t => t.id === offlineTenantRes.tenant.id);
      assert(
        resolveLandlordRegistrationStatus(hydLandlord) === 'active' &&
          Boolean(tCheck) &&
          resolveTenantRegistrationStatus(tCheck) === 'active',
        `Role Filter (${roleFilter}): status hydration stays consistent active for both roles`
      );
    }

    // 11f. Demo mode isolation: saves to sessionStorage with zero localStorage writes
    const localSnapshotBeforeDemo = new Map(idLocalStore);
    const demoScope = { id: 'demo_user_1', email: 'demo@example.invalid', isDemo: true };
    savePersonalRentalIdentity(
      { nameAR: 'تجريبي', nameEN: 'Demo Owner', nationalId: '28808081234567' },
      demoScope.id,
      demoScope.email,
      true
    );
    upsertLocalTenant(
      { id: 'ten_demo_1', fullName: 'Demo Tenant', nationalId: '29809091234567', status: 'active' },
      demoScope.id,
      demoScope.email,
      true
    );
    assert(
      loadPersonalRentalIdentity(demoScope.id, demoScope.email, true)?.status === 'active' &&
        loadLocalTenants(demoScope.id, demoScope.email, true).some(
          t => t.id === 'ten_demo_1' && t.status === 'active'
        ) &&
        idLocalStore.get('pro_personal_rental_id_v1') === localSnapshotBeforeDemo.get('pro_personal_rental_id_v1') &&
        idLocalStore.get('pro_registered_tenants_v1') === localSnapshotBeforeDemo.get('pro_registered_tenants_v1'),
      'Demo Mode Isolation: personal & tenant ID stores use sessionStorage only with zero localStorage leakage'
    );

    // 12. Unified Property/Unit hydration (offline/401/Demo Mode) + Multi-Tenant Lease Contracts
    const {
      loadLocalProperties,
      mergeWorkspaceProperties,
      upsertLocalProperty
    } = await import('../src/utils/propertyStore.ts');

    // Track CustomEvent dispatch on property register
    let propRefreshDispatched = 0;
    (globalThis as any).window.dispatchEvent = (ev: any) => {
      if (ev?.type === 'forecaster:rental-workspace-refresh') propRefreshDispatched++;
      return true;
    };
    if (typeof (globalThis as any).CustomEvent === 'undefined') {
      (globalThis as any).CustomEvent = class MockCustomEvent {
        type: string;
        constructor(type: string) {
          this.type = type;
        }
      };
    }

    // 12a. Offline property registration succeeds locally, merges into fetchWorkspace immediately, and emits refresh event
    globalThis.fetch = offlineFetch;
    const offlinePropRes = await propertyApi.createProperty(
      idToken,
      {
        code: 'UNIT-OFF-401',
        nameEN: 'Offline Nile Suite',
        nameAR: 'جناح النيل أوفلاين',
        monthlyRent: 14500,
        currency: 'EGP',
        status: 'Occupied'
      },
      idScope
    );
    const offlineWsWithProp = await propertyApi.fetchWorkspace(idToken, idScope);
    assert(
      offlinePropRes.ok &&
        Boolean(offlinePropRes.property?.id) &&
        propRefreshDispatched > 0 &&
        loadLocalProperties(idScope.id, idScope.email, false).some(p => p.id === offlinePropRes.property.id) &&
        offlineWsWithProp.workspace.properties.some((p: any) => p.id === offlinePropRes.property.id && p.code === 'UNIT-OFF-401'),
      'Unified Property Store (Offline): createProperty saves locally without failing and hydrates into fetchWorkspace immediately'
    );

    // 12b. 401 unauthorized response falls back gracefully to offline property persistence without throwing
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' }
      });
    const fallback401PropRes = await propertyApi.createProperty(
      idToken,
      {
        code: 'UNIT-401-FB',
        nameEN: 'Zamalek Fallback Unit',
        nameAR: 'وحدة الزمالك',
        monthlyRent: 19000,
        currency: 'EGP'
      },
      idScope
    );
    const mergedAfter401 = mergeWorkspaceProperties([], idScope.id, idScope.email, false);
    assert(
      fallback401PropRes.ok &&
        mergedAfter401.some(p => p.id === fallback401PropRes.property.id && p.code === 'UNIT-401-FB'),
      'Unified Property Store (401 Fallback): createProperty degrades cleanly to local scoped store on HTTP 401'
    );

    // 12c. Demo Mode property isolation: writes to sessionStorage only with zero localStorage mutations
    const localSnapshotForProps = new Map(idLocalStore);
    const demoPropSaved = upsertLocalProperty(
      {
        id: 'prop_demo_isolated_1',
        code: 'DEMO-99',
        nameEN: 'Demo Isolated Loft',
        nameAR: 'لوفت تجريبي',
        monthlyRent: 11000,
        currency: 'EGP'
      },
      demoScope.id,
      demoScope.email,
      true
    );
    assert(
      loadLocalProperties(demoScope.id, demoScope.email, true).some(p => p.id === demoPropSaved.id) &&
        idSessionStore.has('pro_demo_registered_properties_v1') &&
        idLocalStore.get('pro_registered_properties_v1') === localSnapshotForProps.get('pro_registered_properties_v1') &&
        idLocalStore.get('pro_rental_properties_v1') === localSnapshotForProps.get('pro_rental_properties_v1'),
      'Unified Property Store (Demo Isolation): writes to sessionStorage only with zero localStorage writes'
    );

    // 12d. Multi-tenant Lease Contract API + template interpolation
    globalThis.fetch = onlineFetch;
    const secondOnlineTenant = await propertyApi.createTenant(
      idToken,
      {
        fullName: 'يوسف كريم نبيل',
        nationalId: '29404041234568',
        phone: '01299887766',
        addressAR: 'مصر الجديدة، القاهرة',
        status: 'active'
      },
      idScope
    );
    const multiTenantIds = [tenantCreateOnline.tenant.id, secondOnlineTenant.tenant.id];
    const multiContractRes = await prevFetch(`${baseUrl}/api/property-suite/contracts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({
        propertyId: offlinePropRes.property.id,
        tenantIds: multiTenantIds,
        tenantSnapshot: {
          id: tenantCreateOnline.tenant.id,
          nameAR: tenantCreateOnline.tenant.fullName,
          nationalId: tenantCreateOnline.tenant.nationalId,
          phone: '01012345678',
          addressAR: 'المعادي'
        },
        tenantSnapshots: [
          {
            id: tenantCreateOnline.tenant.id,
            nameAR: tenantCreateOnline.tenant.fullName,
            nationalId: tenantCreateOnline.tenant.nationalId,
            phone: '01012345678',
            addressAR: 'المعادي'
          },
          {
            id: secondOnlineTenant.tenant.id,
            nameAR: secondOnlineTenant.tenant.fullName,
            nationalId: secondOnlineTenant.tenant.nationalId,
            phone: '01299887766',
            addressAR: 'مصر الجديدة، القاهرة'
          }
        ],
        unitSnapshot: {
          unitCode: 'UNIT-OFF-401',
          unitNumber: '401',
          floorNumber: '4',
          addressAR: 'النيل، القاهرة',
          usagePurposeAR: 'كسكن عائلي',
          monthlyRent: 14500,
          securityDeposit: 14500,
          currency: 'EGP'
        }
      })
    });
    const multiContractData = (await multiContractRes.json()) as any;
    const normMultiContract = normalizePropertyWorkspace({
      ...(await propertyApi.fetchWorkspace(idToken, idScope)).workspace,
      contracts: [multiContractData.contract]
    }).contracts![0];
    const interpolatedMultiBody = interpolateContractBody(
      'المستأجر: {{tenantName}} — قومي: {{tenantNationalId}} — هاتف: {{tenantPhone}}',
      normMultiContract
    );
    assert(
      multiContractRes.ok &&
        Array.isArray(normMultiContract.tenantIds) &&
        normMultiContract.tenantIds.length === 2 &&
        normMultiContract.tenantId === tenantCreateOnline.tenant.id &&
        (normMultiContract.tenantSnapshots?.length || 0) === 2 &&
        interpolatedMultiBody.includes(tenantCreateOnline.tenant.fullName) &&
        interpolatedMultiBody.includes(secondOnlineTenant.tenant.fullName) &&
        interpolatedMultiBody.includes('29404041234568') &&
        interpolatedMultiBody.includes('01299887766'),
      'Multi-Tenant Contracts: saves tenantIds[], preserves backward-compatible tenantId=tenantIds[0], and interpolates all co-tenants'
    );

    globalThis.fetch = prevFetch;
    (globalThis as any).window = prevWin;

    console.log('\nALL PROPERTY SUITE & RBAC TESTS PASSED');
  } finally {
    srv.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
