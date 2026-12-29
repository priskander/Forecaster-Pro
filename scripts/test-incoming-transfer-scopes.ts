/**
 * Incoming transfer scope tests (same_workspace, another_workspace, external).
 * Runs src/scripts/app-core.js and src/scripts/expense-assistant.js in a VM sandbox
 * and verifies backup round-trip against an isolated temp server.
 */
import assert from 'assert/strict';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { startIsolatedTestServer } from './test-harness';

const appCore = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/app-core.js'), 'utf-8');
const expenseAssistant = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/expense-assistant.js'), 'utf-8');

function makeSandbox(lang: 'en' | 'ar' = 'en') {
  const store = new Map<string, string>([
    ['forecaster_auth_user', JSON.stringify({ id: 'owner' })],
    ['forecaster_auth_token', 'tok']
  ]);
  const elements = new Map<string, any>();
  const makeEl = (id: string, init: Record<string, any> = {}) => {
    const el: any = {
      id,
      value: '',
      textContent: '',
      innerHTML: '',
      checked: false,
      required: false,
      dataset: {},
      options: [],
      classList: {
        _set: new Set<string>(),
        add(...cls: string[]) { cls.forEach(c => this._set.add(c)); },
        remove(...cls: string[]) { cls.forEach(c => this._set.delete(c)); },
        toggle(c: string, force?: boolean) {
          if (force === true) this._set.add(c);
          else if (force === false) this._set.delete(c);
          else if (this._set.has(c)) this._set.delete(c);
          else this._set.add(c);
        },
        contains(c: string) { return this._set.has(c); }
      },
      querySelector: () => null,
      addEventListener: () => {},
      ...init
    };
    elements.set(id, el);
    return el;
  };
  const toasts: Array<{ msg: string; type?: string }> = [];
  const out = { json: '' };
  const sb: any = {
    console, JSON, Array, Object, Number, String, Boolean, Math, Date, Promise, Error, Set, Map, Uint8Array, TextEncoder,
    crypto: globalThis.crypto, setTimeout, clearTimeout,
    Blob: class { constructor(parts: any[]) { out.json = parts.join(''); } },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} },
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k)
    },
    document: {
      readyState: 'complete',
      activeElement: null,
      documentElement: { dir: lang === 'ar' ? 'rtl' : 'ltr', lang },
      getElementById: (id: string) => elements.get(id) ?? null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ click: () => {}, remove: () => {}, style: {}, appendChild: () => {} }),
      body: { appendChild: () => {} },
      addEventListener: () => {}
    },
    addEventListener: () => {},
    triggerToast: (msg: string, type?: string) => toasts.push({ msg, type }),
    ForecasterI18n: { getLang: () => lang },
    closeModal: () => {},
    renderAllViews: () => {},
    makeEl
  };
  sb.window = sb;
  sb.globalThis = sb;
  vm.runInNewContext(appCore, sb);
  vm.runInNewContext(expenseAssistant, sb);
  sb.triggerToast = (msg: string, type?: string) => toasts.push({ msg, type });
  sb.accounts = [
    { id: 'acc_a', type: 'bank_account', label: 'Bank A', initialBalance: 5000, instapayLinked: true },
    { id: 'acc_b', type: 'wallet', label: 'Wallet B', initialBalance: 1000 }
  ];
  sb.transactions = [];
  sb.accountTransfers = [];
  return { sb, store, toasts, out, elements, makeEl };
}

function accountBalance(sb: any, id: string): number {
  const initial = Number(sb.accounts.find((a: any) => a.id === id)?.initialBalance || 0);
  const txns = sb.transactions
    .filter((t: any) => sb.isLedgerAccountedTransaction(t) && (t.paymentMethodId || t.accountId) === id)
    .reduce((s: number, t: any) => s + (t.type === 'income' ? 1 : -1) * Number(t.amount), 0);
  const transfers = sb.accountTransfers
    .reduce((s: number, tr: any) => s + (tr.toId === id ? Number(tr.amount) : 0) - (tr.fromId === id ? Number(tr.amount) : 0), 0);
  return Number((initial + txns + transfers).toFixed(2));
}

function earnedIncomeTotal(sb: any): number {
  return Number(
    sb.transactions
      .filter((t: any) => sb.isLedgerAccountedTransaction(t) && sb.isExternalEarnedIncomeTransaction(t))
      .reduce((s: number, t: any) => s + Number(t.amount || 0), 0)
      .toFixed(2)
  );
}

let failed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try { await fn(); console.log(`  ✅ PASS: ${name}`); }
  catch (e: any) { failed++; console.error(`  ❌ FAIL: ${name}\n     ${e.message}`); }
}

async function main() {
  console.log('\nIncoming transfer scope tests');

  await test('Same Workspace: internal transfer moves balance, leaves income unchanged, skips fee at 0', () => {
    const { sb, toasts } = makeSandbox();
    const res = sb.recordIncomingTransfer({
      date: '2026-12-20',
      incomingScope: 'same_workspace',
      fromAccountId: 'acc_a',
      toAccountId: 'acc_b',
      amount: 750,
      fee: 0,
      description: 'Top up wallet'
    });
    assert.equal(res.scope, 'same_workspace');
    assert.equal(res.mainTxn, null);
    assert.equal(res.feeTxn, null);
    assert.equal(res.transferEntry.direction, 'incoming');
    assert.equal(res.transferEntry.incomingScope, 'same_workspace');
    assert.equal(accountBalance(sb, 'acc_a'), 4250);
    assert.equal(accountBalance(sb, 'acc_b'), 1750);
    assert.equal(earnedIncomeTotal(sb), 0);
    assert.equal(sb.transactions.length, 0);
    assert.equal(toasts.filter(t => t.type === 'error').length, 0);
  });

  await test('Same Workspace: explicit fee > 0 routes to Bank & Transfer Fees on receiving account', () => {
    const { sb } = makeSandbox();
    const res = sb.recordIncomingTransfer({
      date: '2026-12-20',
      incomingScope: 'same_workspace',
      fromAccountId: 'acc_a',
      toAccountId: 'acc_b',
      amount: 1000,
      fee: 5.5,
      description: 'Wallet receive with fee'
    });
    assert.equal(res.feeTxn.category, 'Bank & Transfer Fees');
    assert.equal(res.feeTxn.amount, 5.5);
    assert.equal(res.feeTxn.accountId, 'acc_b');
    assert.equal(accountBalance(sb, 'acc_a'), 4000);
    assert.equal(accountBalance(sb, 'acc_b'), 1994.5);
    assert.equal(earnedIncomeTotal(sb), 0);
  });

  await test('Same Workspace: rejects identical sender and receiver accounts', () => {
    const { sb, toasts } = makeSandbox();
    const res = sb.recordIncomingTransfer({
      date: '2026-12-20',
      incomingScope: 'same_workspace',
      fromAccountId: 'acc_a',
      toAccountId: 'acc_a',
      amount: 100,
      fee: 0
    });
    assert.equal(res, null);
    assert.ok(toasts.some(t => t.type === 'error'));
  });

  await test('Another Workspace: credits balance, excluded from earned income and Expense Bot confirmedIncome', () => {
    const { sb } = makeSandbox();
    sb.recordIncomingTransfer({
      date: '2026-12-20',
      incomingScope: 'external',
      toAccountId: 'acc_a',
      category: 'Salary',
      amount: 10000,
      fee: 0,
      description: 'Monthly salary'
    });
    const wsRes = sb.recordIncomingTransfer({
      date: '2026-12-21',
      incomingScope: 'another_workspace',
      toAccountId: 'acc_b',
      sourceWorkspaceId: 'ws_rental',
      sourceWorkspaceName: 'Rental Property',
      amount: 3000,
      fee: 2,
      description: 'Transfer from Rental Property'
    });
    assert.equal(wsRes.scope, 'another_workspace');
    assert.equal(wsRes.mainTxn.category, 'Internal / Workspace Transfer');
    assert.equal(wsRes.mainTxn.subcategory, 'Cross-Workspace Transfer In');
    assert.equal(wsRes.mainTxn.isCrossWorkspaceTransferIn, true);
    assert.equal(wsRes.mainTxn.incomingScope, 'another_workspace');
    assert.equal(wsRes.mainTxn.transferDirection, 'incoming');
    assert.equal(wsRes.feeTxn.category, 'Bank & Transfer Fees');
    assert.equal(wsRes.feeTxn.accountId, 'acc_b');

    assert.equal(accountBalance(sb, 'acc_a'), 15000);
    assert.equal(accountBalance(sb, 'acc_b'), 3998);
    assert.equal(earnedIncomeTotal(sb), 10000);

    const botSummary = sb.ForecasterExpenseBot.analyzeQuery('December 2026', {
      transactions: sb.transactions,
      accountTransfers: sb.accountTransfers,
      lang: 'en',
      now: new Date(2026, 11, 25)
    });
    assert.equal(botSummary.confirmedIncome, 10000);
    assert.equal(botSummary.crossWorkspaceTransfersInTotal, 3000);
    assert.equal(botSummary.transferFeesTotal, 2);
  });

  await test('Another Workspace: links pending handoff without mutating confirmed outflows', () => {
    const { sb } = makeSandbox();
    const pendingRes = sb.recordTransferWithOptionalInstaPayFee({
      date: '2026-12-19',
      fromId: 'acc_a',
      toId: 'external_handoff',
      method: 'Instapay (EBC / Meeza)',
      amount: 400,
      fee: 0,
      recipientType: 'workspace',
      recipientName: 'Side Biz',
      settlementMode: 'clearing'
    });
    const acceptedRes = sb.recordTransferWithOptionalInstaPayFee({
      date: '2026-12-18',
      fromId: 'acc_a',
      toId: 'external_handoff',
      method: 'Instapay (EBC / Meeza)',
      amount: 250,
      fee: 0,
      recipientType: 'workspace',
      recipientName: 'Confirmed Outflow',
      settlementMode: 'clearing'
    });
    sb.acceptPendingHandoff(acceptedRes.handoffTxn.id, 'acc_b');
    const beforeConfirmed = JSON.stringify(sb.transactions.find((t: any) => t.id === acceptedRes.handoffTxn.id));
    const beforePending = JSON.stringify(sb.transactions.find((t: any) => t.id === pendingRes.handoffTxn.id));

    const linkedOk = sb.recordIncomingTransfer({
      date: '2026-12-20',
      incomingScope: 'another_workspace',
      toAccountId: 'acc_b',
      sourceWorkspaceName: 'Side Biz',
      linkedPendingHandoffTxnId: pendingRes.handoffTxn.id,
      amount: 400,
      fee: 0
    });
    assert.equal(linkedOk.mainTxn.linkedPendingHandoffTxnId, pendingRes.handoffTxn.id);
    assert.equal(JSON.stringify(sb.transactions.find((t: any) => t.id === pendingRes.handoffTxn.id)), beforePending);

    const linkedRejected = sb.recordIncomingTransfer({
      date: '2026-12-20',
      incomingScope: 'another_workspace',
      toAccountId: 'acc_b',
      sourceWorkspaceName: 'Confirmed Outflow',
      linkedPendingHandoffTxnId: acceptedRes.handoffTxn.id,
      amount: 250,
      fee: 0
    });
    assert.equal(linkedRejected.mainTxn.linkedPendingHandoffTxnId, undefined);
    assert.equal(JSON.stringify(sb.transactions.find((t: any) => t.id === acceptedRes.handoffTxn.id)), beforeConfirmed);
  });

  await test('External: standard income increases both income and balance with Reimbursement / Loan categories', () => {
    const { sb } = makeSandbox();
    const r1 = sb.recordIncomingTransfer({
      date: '2026-12-20',
      incomingScope: 'external',
      toAccountId: 'acc_a',
      category: 'Reimbursement / Refund',
      amount: 600,
      fee: 0,
      description: 'Order refund'
    });
    const r2 = sb.recordIncomingTransfer({
      date: '2026-12-21',
      incomingScope: 'external',
      toAccountId: 'acc_b',
      category: 'Loan / Gift',
      amount: 1200,
      fee: 0,
      description: 'Birthday gift'
    });
    assert.equal(r1.mainTxn.incomingScope, 'external');
    assert.equal(r1.mainTxn.category, 'Reimbursement / Refund');
    assert.equal(r2.mainTxn.category, 'Loan / Gift');
    assert.equal(earnedIncomeTotal(sb), 1800);
    assert.equal(accountBalance(sb, 'acc_a'), 5600);
    assert.equal(accountBalance(sb, 'acc_b'), 2200);
  });

  await test('Legacy hydration: Transfer -> same_workspace, Income -> external, Internal Transfer -> another_workspace', () => {
    const { sb } = makeSandbox();
    assert.equal(sb.resolveIncomingTransferScope({ fromId: 'acc_a', toId: 'acc_b', amount: 100 }), 'same_workspace');
    assert.equal(sb.resolveIncomingTransferScope({ type: 'transfer', amount: 100 }), 'same_workspace');
    assert.equal(sb.resolveIncomingTransferScope({ type: 'income', category: 'Salary', amount: 5000 }), 'external');
    assert.equal(sb.resolveIncomingTransferScope({ type: 'income', category: 'Internal / Workspace Transfer', amount: 300 }), 'another_workspace');
    assert.equal(sb.resolveIncomingTransferScope({ type: 'income', isCrossWorkspaceTransferIn: true, amount: 300 }), 'another_workspace');
  });

  await test('Edit flow: switching external -> another_workspace -> same_workspace preserves metadata & updates fee cleanly', () => {
    const { sb, makeEl } = makeSandbox();
    const created = sb.recordIncomingTransfer({
      date: '2026-12-20',
      incomingScope: 'external',
      toAccountId: 'acc_b',
      category: 'Freelance',
      amount: 1500,
      fee: 3,
      description: 'Design invoice'
    });
    const orig = sb.transactions.find((t: any) => t.id === created.mainTxn.id);
    orig.notes = 'Keep me';
    orig.tags = ['client-x'];

    makeEl('edit-income-id', { value: orig.id });
    makeEl('edit-income-date', { value: '2026-12-21' });
    makeEl('edit-income-category', { value: 'Freelance' });
    makeEl('edit-income-subcategory', { value: '' });
    makeEl('edit-income-amount', { value: '1500' });
    makeEl('edit-income-desc', { value: 'Design invoice' });
    makeEl('edit-income-account', { value: 'acc_b' });
    makeEl('edit-income-scope', { value: 'another_workspace' });
    makeEl('edit-income-from-account', { value: 'acc_a' });
    makeEl('edit-income-source-ws', { value: 'ws_agency' });
    makeEl('edit-income-source-ws-select', { value: '' });
    makeEl('edit-income-handoff-link', { value: '' });
    makeEl('edit-income-fee', { value: '0' });

    sb.handleEditIncomeSubmit({ preventDefault: () => {} });
    assert.equal(orig.incomingScope, 'another_workspace');
    assert.equal(orig.isCrossWorkspaceTransferIn, true);
    assert.equal(orig.notes, 'Keep me');
    assert.deepEqual(orig.tags, ['client-x']);
    assert.equal(earnedIncomeTotal(sb), 0);
    assert.equal(sb.transactions.filter((t: any) => t.isInstaPayFee).length, 0);

    // Now convert to same_workspace internal transfer with fee=4
    sb.document.getElementById('edit-income-scope')!.value = 'same_workspace';
    sb.document.getElementById('edit-income-fee')!.value = '4';
    sb.handleEditIncomeSubmit({ preventDefault: () => {} });
    assert.equal(sb.transactions.filter((t: any) => t.id === orig.id).length, 0);
    assert.equal(sb.accountTransfers.length, 1);
    assert.equal(sb.accountTransfers[0].direction, 'incoming');
    assert.equal(sb.accountTransfers[0].incomingScope, 'same_workspace');
    assert.equal(sb.transactions.filter((t: any) => t.isInstaPayFee && t.amount === 4 && t.accountId === 'acc_b').length, 1);
    assert.equal(earnedIncomeTotal(sb), 0);
    assert.equal(accountBalance(sb, 'acc_a'), 3500);
    assert.equal(accountBalance(sb, 'acc_b'), 2496);
  });

  await test('AR labels: dynamic helper captions return Arabic strings in ar mode', () => {
    const { sb } = makeSandbox('ar');
    assert.match(sb.getIncomingScopeHintText('same_workspace', true), /لا يؤثر على إجمالي الدخل/);
    assert.match(sb.getIncomingScopeHintText('another_workspace', true), /لا يُحتسب ضمن الدخل الخارجي/);
    assert.match(sb.getIncomingScopeHintText('external', true), /يزيد من إجمالي دخل مساحة العمل/);
  });

  const server = await startIsolatedTestServer();
  try {
    await test('Backup export & replace-restore preserve all 3 incoming scopes and legacy rows', async () => {
      const { sb, out } = makeSandbox();
      const tSame = sb.recordIncomingTransfer({
        date: '2026-12-20', incomingScope: 'same_workspace', fromAccountId: 'acc_a', toAccountId: 'acc_b', amount: 500, fee: 0
      });
      const tWs = sb.recordIncomingTransfer({
        date: '2026-12-21', incomingScope: 'another_workspace', toAccountId: 'acc_b', sourceWorkspaceName: 'Rental', amount: 800, fee: 0
      });
      const tExt = sb.recordIncomingTransfer({
        date: '2026-12-22', incomingScope: 'external', toAccountId: 'acc_a', category: 'Salary', amount: 9000, fee: 0
      });
      // Inject a legacy un-scoped income row
      sb.transactions.push({
        id: 'legacy_inc_1', date: '2026-11-01', type: 'income', category: 'Others',
        amount: 200, description: 'Legacy inflow', accountId: 'acc_a', paymentMethodId: 'acc_a', status: 'confirmed'
      });

      await sb.downloadBackupJSON('all');
      const backupData = JSON.parse(out.json);

      const post = async (url: string, body: unknown, token?: string) => {
        const r = await fetch(server.baseUrl + url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify(body)
        });
        return { status: r.status, body: await r.json() as any };
      };
      const throwaway = `Aa1!${crypto.randomUUID()}`;
      const reg = await post('/api/auth/register', {
        name: 'Incoming Scope Tester',
        email: `incoming_${Date.now()}@test.local`,
        password: throwaway
      });
      const restored = await post('/api/backup/restore',
        { vaultId: reg.body.user.vaultId, backupData, mode: 'replace' }, reg.body.token);
      assert.equal(restored.status, 200, restored.body.error);

      const vault = restored.body.vault;
      const rSame = vault.accountTransfers.find((t: any) => t.id === tSame.transferEntry.id);
      const rWs = vault.transactions.find((t: any) => t.id === tWs.mainTxn.id);
      const rExt = vault.transactions.find((t: any) => t.id === tExt.mainTxn.id);
      const rLegacy = vault.transactions.find((t: any) => t.id === 'legacy_inc_1');

      assert.equal(rSame.direction, 'incoming');
      assert.equal(rSame.incomingScope, 'same_workspace');
      assert.equal(rWs.incomingScope, 'another_workspace');
      assert.equal(rWs.isCrossWorkspaceTransferIn, true);
      assert.equal(rExt.incomingScope, 'external');
      assert.equal(sb.resolveIncomingTransferScope(rLegacy), 'external');
    });
  } finally {
    await server.stop();
  }

  console.log(failed ? `\n${failed} test(s) failed` : '\nAll incoming transfer scope tests passed');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
