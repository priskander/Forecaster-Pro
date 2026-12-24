/**
 * External / cross-workspace transfer (handoff) tests.
 * Runs src/scripts/app-core.js in a VM sandbox against an isolated temp server.
 */
import assert from 'assert/strict';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { startIsolatedTestServer } from './test-harness';

const appCore = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/app-core.js'), 'utf-8');

function makeSandbox() {
  const store = new Map<string, string>([
    ['forecaster_auth_user', JSON.stringify({ id: 'owner' })],
    ['forecaster_auth_token', 'tok']
  ]);
  const toasts: string[] = [];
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
      readyState: 'complete', activeElement: null,
      getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
      createElement: () => ({ click: () => {}, remove: () => {}, style: {} }),
      body: { appendChild: () => {} }, addEventListener: () => {}
    },
    addEventListener: () => {},
    triggerToast: (msg: string, type?: string) => { if (type === 'error') toasts.push(msg); },
    ForecasterI18n: { getLang: () => 'en' }
  };
  sb.window = sb;
  sb.globalThis = sb;
  vm.runInNewContext(appCore, sb);
  sb.accounts = [
    { id: 'acc_from', type: 'bank_account', label: 'Sender', initialBalance: 5000, instapayLinked: true },
    { id: 'acc_to', type: 'wallet', label: 'Recipient', initialBalance: 200 }
  ];
  sb.transactions = [];
  sb.accountTransfers = [];
  return { sb, store, toasts, out };
}

function balance(sb: any, id: string): number {
  const initial = Number(sb.accounts.find((a: any) => a.id === id)?.initialBalance || 0);
  const txns = sb.transactions
    .filter((t: any) => sb.isLedgerAccountedTransaction(t) && (t.paymentMethodId || t.accountId) === id)
    .reduce((s: number, t: any) => s + (t.type === 'income' ? 1 : -1) * Number(t.amount), 0);
  const transfers = sb.accountTransfers
    .reduce((s: number, tr: any) => s + (tr.toId === id ? Number(tr.amount) : 0) - (tr.fromId === id ? Number(tr.amount) : 0), 0);
  return Number((initial + txns + transfers).toFixed(2));
}

const send = (sb: any, extra: Record<string, unknown>) => sb.recordTransferWithOptionalInstaPayFee({
  date: '2026-12-16', fromId: 'acc_from', toId: 'external_handoff', method: 'Instapay (EBC / Meeza)',
  amount: 500, fee: 0, recipientType: 'member', recipientName: 'Ahmed', recipientRef: '01001234567', ...extra
});

let failed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try { await fn(); console.log(`  ✅ PASS: ${name}`); }
  catch (e: any) { failed++; console.error(`  ❌ FAIL: ${name}\n     ${e.message}`); }
}

async function main() {
  console.log('\nHandoff transfer tests');

  await test('Outflow without fee: debits From account, Settlements category, no missing-account error', () => {
    const { sb, toasts } = makeSandbox();
    const res = send(sb, { recipientType: 'external', settlementMode: 'outflow' });
    assert.equal(res.mode, 'outflow');
    assert.equal(res.mainTxn.category, 'Transfers Out / Settlements');
    assert.equal(res.feeTxn, null);
    assert.equal(balance(sb, 'acc_from'), 4500);
    assert.equal(sb.accountTransfers.length, 0);
    assert.equal(sb.accounts.length, 2);
    assert.deepEqual(toasts, []);
  });

  await test('Outflow with InstaPay fee: fee is a separate Bank & Transfer Fees entry', () => {
    const { sb } = makeSandbox();
    const res = send(sb, { recipientType: 'external', settlementMode: 'outflow', fee: 2.5 });
    assert.equal(res.mainTxn.amount, 500);
    assert.equal(res.feeTxn.amount, 2.5);
    assert.equal(res.feeTxn.category, 'Bank & Transfer Fees');
    assert.equal(balance(sb, 'acc_from'), 4497.5);
  });

  await test('Pending handoff: clearing account created then reused, pending metadata stored and persisted', () => {
    const { sb, store } = makeSandbox();
    const first = send(sb, { settlementMode: 'clearing' });
    const second = send(sb, { settlementMode: 'clearing', amount: 100 });
    assert.equal(first.clearingAccount.id, 'clearing:Ahmed');
    assert.equal(second.clearingAccount.id, 'clearing:Ahmed');
    assert.equal(sb.accounts.filter((a: any) => a.type === 'clearing').length, 1);
    const t = first.handoffTxn;
    assert.equal(t.confirmed, false);
    assert.equal(t.status, 'pending_confirmation');
    assert.equal(t.handoff.recipientType, 'member');
    assert.equal(t.handoff.recipientName, 'Ahmed');
    assert.equal(t.handoff.recipientRef, '01001234567');
    assert.equal(t.handoff.status, 'pending_confirmation');
    assert.equal(balance(sb, 'acc_from'), 4400);
    assert.equal(balance(sb, 'clearing:Ahmed'), 600);
    assert.ok(JSON.parse(store.get('pro_accounts')!).some((a: any) => a.id === 'clearing:Ahmed'));
    assert.equal(JSON.parse(store.get('pro_transactions')!).length, 2);
  });

  await test('Accept: assigns target account, settles clearing once, rejects clearing as target', () => {
    const { sb } = makeSandbox();
    const res = send(sb, { settlementMode: 'clearing' });
    assert.equal(sb.acceptPendingHandoff(res.handoffTxn.id, 'clearing:Ahmed'), null);
    const done = sb.acceptPendingHandoff(res.handoffTxn.id, 'acc_to');
    assert.equal(done.handoff.status, 'accepted');
    assert.equal(done.accountId, 'acc_to');
    assert.equal(done.confirmed, true);
    sb.acceptPendingHandoff(res.handoffTxn.id, 'acc_to');
    assert.equal(sb.accountTransfers.filter((t: any) => t.isClearingSettlement).length, 1);
    assert.equal(balance(sb, 'acc_from'), 4500);
    assert.equal(balance(sb, 'clearing:Ahmed'), 0);
    assert.equal(balance(sb, 'acc_to'), 700);
  });

  const server = await startIsolatedTestServer();
  try {
    await test('Backup export and replace-restore keep handoff metadata and clearing account', async () => {
      const { sb, out } = makeSandbox();
      const res = send(sb, { settlementMode: 'clearing' });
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
      // Random per run, for a throwaway user on the isolated local test server.
      const throwaway = `Aa1!${crypto.randomUUID()}`;
      const reg = await post('/api/auth/register', {
        name: 'Handoff Tester',
        email: `handoff_${Date.now()}@test.local`,
        password: throwaway
      });
      const restored = await post('/api/backup/restore',
        { vaultId: reg.body.user.vaultId, backupData, mode: 'replace' }, reg.body.token);
      assert.equal(restored.status, 200, restored.body.error);

      const vault = restored.body.vault;
      assert.equal(vault.accounts.find((a: any) => a.id === 'clearing:Ahmed')?.type, 'clearing');
      const txn = vault.transactions.find((t: any) => t.id === res.handoffTxn.id);
      assert.deepEqual(txn.handoff, JSON.parse(JSON.stringify(res.handoffTxn.handoff)));
      assert.equal(txn.confirmed, false);
      const transfer = vault.accountTransfers.find((t: any) => t.id === res.transferEntry.id);
      assert.equal(transfer.toId, 'clearing:Ahmed');
      assert.equal(transfer.handoff.recipientName, 'Ahmed');
    });
  } finally {
    await server.stop();
  }

  console.log(failed ? `\n${failed} test(s) failed` : '\nAll handoff tests passed');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
