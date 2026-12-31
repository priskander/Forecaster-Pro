/**
 * Comprehensive verification tests for the Forecaster Pro audit fixes:
 *  1. Property receipt normalization (legacy defaults + VAT/tax splits + coverage rows)
 *  2. Idempotent receipt-to-ledger backfill (orphaned receipt backfilled once; same-amount siblings kept separate)
 *  3. All 3 tenant scopes (same_workspace, another_workspace, external) + edit/delete rollback
 *  4. Multiple vehicle/fueling installment plans on same vehicle, same day, same amount
 *  5. Lump-sum 5,000 EGP multi-item allocation with partial coverage of last item, reload persistence, and edit/delete rollback
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { normalizePropertyReceipt } from '../src/utils/receiptNormalizer.ts';

function createMockElement(id = '', tag = 'div') {
  const attrs = new Map<string, string>();
  const classes = new Set<string>();
  const el: any = {
    id,
    tagName: tag.toUpperCase(),
    value: '',
    checked: false,
    disabled: false,
    textContent: '',
    innerHTML: '',
    dataset: {} as Record<string, string>,
    style: {} as Record<string, string>,
    classList: {
      add: (...cs: string[]) => cs.forEach((c) => classes.add(c)),
      remove: (...cs: string[]) => cs.forEach((c) => classes.delete(c)),
      toggle: (c: string, force?: boolean) => {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) {
          classes.add(c);
        } else {
          classes.delete(c);
        }
      },
      contains: (c: string) => classes.has(c)
    },
    get className() { return Array.from(classes).join(' '); },
    set className(val: string) { classes.clear(); String(val || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
    getAttribute: (k: string) => attrs.get(k) ?? null,
    setAttribute: (k: string, v: string) => attrs.set(k, String(v)),
    removeAttribute: (k: string) => attrs.delete(k),
    appendChild: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    focus: () => {}
  };
  return el;
}

function createSandbox() {
  const lsMap = new Map<string, string>();
  const els = new Map<string, any>();
  const getEl = (id: string) => {
    if (!els.has(id)) els.set(id, createMockElement(id));
    return els.get(id);
  };

  // Pre-create key modal elements used in lump-sum tests
  ['pay-inst-alloc-section', 'pay-inst-alloc-list', 'pay-inst-amount', 'pay-inst-date', 'pay-inst-account', 'pay-inst-method', 'pay-inst-plan-id', 'pay-inst-txn-id', 'pay-inst-instapay-fee', 'pay-inst-instapay-fee-wrap', 'pay-inst-use-instapay', 'pay-inst-alloc-payment-total', 'pay-inst-alloc-selected-total', 'pay-inst-alloc-diff-label', 'pay-inst-alloc-diff-total', 'pay-inst-alloc-validation', 'installment-plans-ledger-card', 'installment-plans-list', 'inst-total-remaining', 'inst-active-count', 'inst-provider-breakdown'].forEach(getEl);

  const localStorage = {
    getItem: (k: string) => lsMap.get(k) ?? null,
    setItem: (k: string, v: string) => lsMap.set(k, String(v)),
    removeItem: (k: string) => lsMap.delete(k),
    clear: () => lsMap.clear()
  };

  const doc: any = {
    readyState: 'loading',
    documentElement: createMockElement('html', 'html'),
    head: createMockElement('head', 'head'),
    body: createMockElement('body', 'body'),
    getElementById: (id: string) => getEl(id),
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: (tag: string) => createMockElement('', tag),
    addEventListener: () => {},
    dispatchEvent: () => true
  };

  const win: any = {
    document: doc,
    localStorage,
    console,
    Math,
    Date,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    Error,
    parseFloat,
    parseInt,
    isFinite,
    isNaN,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    location: { origin: 'http://localhost:3000', pathname: '/', search: '', hash: '' },
    navigator: { language: 'en-US' },
    CustomEvent: class CustomEvent { type: string; detail: any; constructor(type: string, init?: any) { this.type = type; this.detail = init?.detail; } },
    dispatchEvent: () => true,
    addEventListener: () => {},
    removeEventListener: () => {},
    fetch: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    transactions: [] as any[],
    installmentPlans: [] as any[],
    accounts: [
      { id: 'acc_bank_1', label: 'CIB Bank', type: 'bank', name: 'CIB Bank' },
      { id: 'acc_cash_1', label: 'Cash Wallet', type: 'cash', name: 'Cash Wallet' }
    ],
    getAppLanguageSafe: () => 'en',
    triggerToast: () => {},
    closeModal: () => {},
    renderAllViews: () => {},
    saveTransactionsDatabase: () => {
      localStorage.setItem('pro_transactions', JSON.stringify(win.transactions));
    },
    saveInstallmentPlansDatabase: () => {
      localStorage.setItem('pro_installment_plans_v1', JSON.stringify(win.installmentPlans));
    }
  };
  win.window = win;
  win.self = win;
  win.globalThis = win;

  const ctx = vm.createContext(win);
  const appCoreCode = fs.readFileSync(path.resolve('src/scripts/app-core.js'), 'utf8');
  const extCode = fs.readFileSync(path.resolve('src/scripts/extended-features.js'), 'utf8');

  vm.runInContext(appCoreCode, ctx, { filename: 'src/scripts/app-core.js' });
  vm.runInContext(extCode, ctx, { filename: 'src/scripts/extended-features.js' });

  // Override renderAllViews so unit assertions stay fast and deterministic
  win.renderAllViews = () => {};
  win.saveTransactionsDatabase = () => {
    localStorage.setItem('pro_transactions', JSON.stringify(win.transactions));
  };
  win.saveInstallmentPlansDatabase = () => {
    localStorage.setItem('pro_installment_plans_v1', JSON.stringify(win.installmentPlans));
  };
  win.ForecasterAuth = {
    canEdit: () => true,
    canDeleteOrRestore: () => true
  };
  win.populateAccountSelects = () => {};

  return { win, els, localStorage };
}

function run() {
  // 1. Legacy receipt normalization defaults without dropping VAT/tax or coverage rows
  const legacyNorm = normalizePropertyReceipt({
    id: 'rcpt_legacy_1',
    receiptNumber: 'REC-LEGACY-001',
    tenantName: 'Ahmed Legacy',
    baseRent: 10000,
    utilitiesAmount: 500,
    securityDepositAmount: 0,
    vatRate: 14,
    vatAmount: 1400,
    totalAmount: 11900,
    paymentDate: '2026-01-05',
    paymentMethod: 'Bank Transfer',
    coverageStart: '2026-01-01',
    coverageEnd: '2026-01-31',
    coverageMode: 'advance',
    status: 'Paid'
  });
  assert.equal(legacyNorm.tenantScope, 'external');
  assert.equal(legacyNorm.sourceReceiptId, 'rcpt_legacy_1');
  assert.equal(legacyNorm.vatRate, 14);
  assert.equal(legacyNorm.vatAmount, 1400);
  assert.equal(legacyNorm.coverageStart, '2026-01');
  assert.equal(legacyNorm.coverageEnd, '2026-01');

  const otherWsNorm = normalizePropertyReceipt({
    id: 'rcpt_ws_2',
    tenantName: 'Cross WS Tenant',
    sourceWorkspaceId: 'ws_tenant_99',
    baseRent: 8000,
    totalAmount: 8000,
    paymentDate: '2026-02-01'
  });
  assert.equal(otherWsNorm.tenantScope, 'another_workspace');

  const { win, els, localStorage } = createSandbox();

  // Verify hoisted receipt helpers exist immediately on load (no prior submit required)
  assert.equal(typeof win.onRentalPayTenantScopeChange, 'function');
  assert.equal(typeof win.upsertTransactionForRentalReceipt, 'function');
  assert.equal(typeof win.reconcileMissingRentalReceiptTransactions, 'function');

  // 2. Idempotent backfill + same-amount siblings kept separate
  const orphanedReceipt = {
    id: 'rcpt_orphan_1',
    sourceReceiptId: 'rcpt_orphan_1',
    receiptNumber: 'REC-2026-010',
    tenantName: 'External Tenant A',
    propertyId: 'prop_1',
    unitCode: 'Apt-101',
    baseRent: 10000,
    utilitiesAmount: 250,
    vatRate: 14,
    vatAmount: 1400,
    totalAmount: 11650,
    paymentDate: '2026-03-01',
    accountId: 'acc_bank_1',
    accountName: 'CIB Bank',
    paymentMethod: 'InstaPay',
    tenantScope: 'external',
    externalTenantRef: 'EXT-77',
    status: 'Paid'
  };
  // Same date and exact same amount, DIFFERENT receipt ID
  const siblingSameAmount = {
    ...orphanedReceipt,
    id: 'rcpt_sibling_2',
    sourceReceiptId: 'rcpt_sibling_2',
    receiptNumber: 'REC-2026-011',
    tenantName: 'External Tenant B',
    unitCode: 'Apt-102'
  };
  localStorage.setItem('pro_registered_receipts_v1', JSON.stringify([orphanedReceipt, siblingSameAmount]));
  win.transactions = [];

  const firstRun = win.reconcileMissingRentalReceiptTransactions({ silent: true });
  assert.equal(firstRun.inserted, 2);
  assert.equal(win.transactions.length, 2);

  const secondRun = win.reconcileMissingRentalReceiptTransactions({ silent: true });
  assert.equal(secondRun.inserted, 0);
  assert.equal(secondRun.updated, 0);
  assert.equal(win.transactions.length, 2, 'Idempotent backfill must never duplicate on rerun or collapse same-amount receipts');

  // 3. All 3 tenant scopes + live update in place + scoped delete
  const sameWsReceipt = {
    id: 'rcpt_same_ws',
    receiptNumber: 'REC-SAME-1',
    tenantName: 'Internal Tenant',
    totalAmount: 5000,
    paymentDate: '2026-03-05',
    accountId: 'acc_bank_1',
    accountName: 'CIB Bank',
    paymentMethod: 'Internal Transfer',
    tenantScope: 'same_workspace',
    rentalGroupId: 'rg_same_1',
    status: 'Paid'
  };
  const otherWsReceipt = {
    id: 'rcpt_other_ws',
    receiptNumber: 'REC-OTHER-1',
    tenantName: 'Remote Tenant',
    totalAmount: 7500,
    paymentDate: '2026-03-06',
    accountId: 'acc_bank_1',
    accountName: 'CIB Bank',
    paymentMethod: 'Bank Transfer',
    tenantScope: 'another_workspace',
    sourceWorkspaceId: 'ws_alpha_2',
    sourceWorkspaceName: 'Alpha Branch',
    status: 'Paid'
  };
  const extReceipt = {
    id: 'rcpt_ext_1',
    receiptNumber: 'REC-EXT-1',
    tenantName: 'Non-App Tenant',
    totalAmount: 9000,
    paymentDate: '2026-03-07',
    accountId: 'acc_cash_1',
    accountName: 'Cash Wallet',
    paymentMethod: 'Cash',
    tenantScope: 'external',
    externalTenantRef: 'ID-9921',
    rentalGroupId: 'rg_ext_1',
    status: 'Paid'
  };

  win.upsertTransactionForRentalReceipt(sameWsReceipt);
  win.upsertTransactionForRentalReceipt(otherWsReceipt);
  win.upsertTransactionForRentalReceipt(extReceipt);

  const txSame = win.transactions.find((t: any) => t.sourceReceiptId === 'rcpt_same_ws');
  const txOther = win.transactions.find((t: any) => t.sourceReceiptId === 'rcpt_other_ws');
  const txExt = win.transactions.find((t: any) => t.sourceReceiptId === 'rcpt_ext_1');
  assert.equal(txSame.isInternalTransfer, true);
  assert.equal(txSame.excludeFromIncomeTotals, true);
  assert.equal(txOther.tenantScope, 'another_workspace');
  assert.equal(txOther.sourceWorkspaceId, 'ws_alpha_2');
  assert.equal(txExt.tenantScope, 'external');
  assert.equal(txExt.isInternalTransfer, false);
  assert.equal(txExt.paymentMethod, 'Cash');
  assert.equal(txExt.accountName, 'Cash Wallet');

  // Edit in place
  win.upsertTransactionForRentalReceipt({ ...extReceipt, totalAmount: 9250, paymentMethod: 'InstaPay' });
  const txExtEdited = win.transactions.filter((t: any) => t.sourceReceiptId === 'rcpt_ext_1');
  assert.equal(txExtEdited.length, 1);
  assert.equal(txExtEdited[0].amount, 9250);
  assert.equal(txExtEdited[0].paymentMethod, 'InstaPay');

  // Scoped delete removes ONLY linked receipt + its tax row, leaving sibling receipts untouched
  win.transactions.push({
    id: 'tx_tax_ext_1',
    type: 'expense',
    amount: 900,
    isRentalTax: true,
    rentalGroupId: 'rg_ext_1',
    linkedMainTxnId: txExtEdited[0].id
  });
  win.upsertTransactionForRentalReceipt(extReceipt, { removeOnly: true });
  assert.equal(win.transactions.some((t: any) => t.sourceReceiptId === 'rcpt_ext_1'), false);
  assert.equal(win.transactions.some((t: any) => t.id === 'tx_tax_ext_1'), false);
  assert.equal(win.transactions.some((t: any) => t.sourceReceiptId === 'rcpt_other_ws'), true);
  assert.equal(win.transactions.some((t: any) => t.sourceReceiptId === 'rcpt_same_ws'), true);

  // 4. Multiple vehicle/fueling installment plans (same vehicle, same day, same amount)
  win.transactions = [];
  win.installmentPlans = [];

  const planA = win.createInstallmentPlanAndSchedule({
    date: '2026-04-01',
    category: 'Transportation',
    subcategory: 'Fuel',
    icon: '⛽',
    title: 'Shell Fuel Fill #1',
    provider: 'ValU',
    principal: 6000,
    downPayment: 0,
    tenure: 2,
    feeVal: 0,
    feeMode: 'flat',
    feeHandling: 'financed',
    firstDueDate: '2026-04-01',
    accountId: 'acc_bank_1',
    isFuelInstallment: true,
    fuelId: 'fuel_1001_aaa',
    vehicleId: 'veh_1'
  });

  const planB = win.createInstallmentPlanAndSchedule({
    date: '2026-04-01',
    category: 'Transportation',
    subcategory: 'Fuel',
    icon: '⛽',
    title: 'Shell Fuel Fill #2',
    provider: 'ValU',
    principal: 6000,
    downPayment: 0,
    tenure: 2,
    feeVal: 0,
    feeMode: 'flat',
    feeHandling: 'financed',
    firstDueDate: '2026-04-01',
    accountId: 'acc_bank_1',
    isFuelInstallment: true,
    fuelId: 'fuel_1001_bbb',
    vehicleId: 'veh_1'
  });

  assert.notEqual(planA.id, planB.id, 'Same-day same-amount fuel plans must have unique planId');
  assert.equal(planA.fuelLogId, 'fuel_1001_aaa');
  assert.equal(planB.fuelLogId, 'fuel_1001_bbb');
  assert.equal(planA.status, 'pending');
  assert.equal(planB.status, 'pending');
  assert.equal(win.installmentPlans.length, 2);

  // Rehydration test: wipe plans array and rebuild from transactions
  win.installmentPlans = [];
  const rehydrated = win.rehydrateMissingInstallmentPlansFromTransactions({ silent: true });
  assert.equal(rehydrated, 2, 'Both plans must rehydrate cleanly from transactions');
  assert.equal(win.installmentPlans.length, 2);

  // 5. Lump-sum 5,000 EGP allocation across items (3,000 EGP full + 2,000 EGP partial on second 3,000 EGP item)
  const pendingItems = win.getPendingInstallmentAllocationItems('');
  assert.equal(pendingItems.length, 4); // 2 plans x 2 months x 3,000 each = 12,000
  const item1 = pendingItems[0]; // 3,000
  const item2 = pendingItems[1]; // 3,000

  els.get('pay-inst-amount').value = '5000';
  els.get('pay-inst-date').value = '2026-04-02';
  els.get('pay-inst-account').value = 'acc_bank_1';
  els.get('pay-inst-method').value = 'InstaPay';
  els.get('pay-inst-plan-id').value = '';
  els.get('pay-inst-txn-id').value = '';
  els.get('pay-inst-alloc-section').classList.remove('hidden');

  const cbs = [item1, item2].map((it) => {
    const cb = createMockElement('', 'input');
    cb.checked = true;
    cb.setAttribute('data-alloc-item-id', it.installmentItemId);
    cb.setAttribute('data-alloc-plan-id', it.planId);
    cb.setAttribute('data-alloc-remaining', it.remainingBalance.toFixed(2));
    return cb;
  });
  els.get('pay-inst-alloc-list').querySelectorAll = () => cbs;

  const preview = win.computeCheckedInstallmentAllocations();
  assert.equal(preview.amount, 5000);
  assert.equal(preview.selectedTotal, 6000);
  assert.equal(preview.diff, -1000);
  assert.equal(preview.allocations.length, 2);
  assert.equal(preview.allocations[0].amountApplied, 3000);
  assert.equal(preview.allocations[1].amountApplied, 2000);

  // Submit lump-sum payment
  win.handlePayInstallmentSubmit({ preventDefault: () => {} });

  const lumpTxn = win.transactions.find((t: any) => t.isLumpSumInstallmentPayment === true);
  assert.ok(lumpTxn, 'One lump-sum payment transaction must be created');
  assert.equal(lumpTxn.amount, 5000);
  assert.equal(lumpTxn.paymentMethod, 'InstaPay');
  assert.equal(lumpTxn.allocations.length, 2);

  const txItem1 = win.transactions.find((t: any) => t.id === item1.installmentItemId);
  const txItem2 = win.transactions.find((t: any) => t.id === item2.installmentItemId);
  assert.equal(txItem1.remainingBalance, 0);
  assert.equal(txItem1.paymentStatus, 'paid');
  assert.equal(txItem2.remainingBalance, 1000);
  assert.equal(txItem2.amountPaid, 2000);
  assert.equal(txItem2.paymentStatus, 'partial');

  // Verify reload persistence via localStorage
  const savedTxns = JSON.parse(localStorage.getItem('pro_transactions') || '[]');
  const savedPlans = JSON.parse(localStorage.getItem('pro_installment_plans_v1') || '[]');
  const totalRemAfter = savedPlans.reduce((s: number, p: any) => s + p.remainingAmount, 0);
  assert.equal(totalRemAfter, 7000, '12,000 total - 5,000 lump sum = 7,000 remaining');
  assert.ok(savedTxns.some((t: any) => t.id === lumpTxn.id && t.allocations.length === 2));

  // Reverse via deleteTransaction -> restores exact prior balances!
  win.deleteTransaction(lumpTxn.id);
  const txItem1Restored = win.transactions.find((t: any) => t.id === item1.installmentItemId);
  const txItem2Restored = win.transactions.find((t: any) => t.id === item2.installmentItemId);
  assert.equal(txItem1Restored.remainingBalance, 3000);
  assert.equal(txItem1Restored.paymentStatus, 'pending');
  assert.equal(txItem1Restored.status, 'pending');
  assert.equal(txItem2Restored.remainingBalance, 3000);
  assert.equal(txItem2Restored.paymentStatus, 'pending');
  const totalRemRestored = win.installmentPlans.reduce((s: number, p: any) => s + p.remainingAmount, 0);
  assert.equal(totalRemRestored, 12000, 'Deleting lump-sum payment must restore full 12,000 remaining balance');

  // Deleting ONE plan's unpaid items leaves the OTHER plan completely intact
  const planBId = win.installmentPlans.find((p: any) => p.fuelLogId === 'fuel_1001_bbb')?.id;
  const planAId = win.installmentPlans.find((p: any) => p.fuelLogId === 'fuel_1001_aaa')?.id;
  assert.ok(planAId && planBId);
  win.deleteInstallmentPlan(planAId);
  assert.equal(win.installmentPlans.length, 1);
  assert.equal(win.installmentPlans[0].id, planBId);
  assert.equal(win.transactions.filter((t: any) => t.installmentPlanId === planBId).length, 2);

  console.log('AUDIT_FIXES_TESTS_PASSED');
}

run();
