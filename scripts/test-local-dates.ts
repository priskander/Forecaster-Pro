/** Regression tests for calendar dates in Africa/Cairo (UTC+2 / UTC+3). */
process.env.TZ = 'Africa/Cairo';
import assert from 'assert/strict';
import fs from 'fs';
import vm from 'vm';
import { toLocalDateKey } from '../src/utils/localDate';

// 00:30 on 1 July in Cairo is still 30 June in UTC
const NOW = new Date(2026, 6, 1, 0, 30).getTime();
class FakeDate extends Date {
  constructor(...args: any[]) { super(...((args.length ? args : [NOW]) as [number])); }
  static now() { return NOW; }
}

const store = new Map<string, string>([['forecaster_auth_user', '{"id":"u"}'], ['forecaster_auth_token', 't']]);
const sb: any = {
  console, JSON, Math, Date: FakeDate, setTimeout, clearTimeout, crypto: globalThis.crypto,
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) },
  document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {} },
  addEventListener: () => {}, triggerToast: () => {}
};
sb.window = sb.globalThis = sb;
vm.runInNewContext(fs.readFileSync('src/scripts/app-core.js', 'utf-8'), sb);
sb.accounts = [{ id: 'a', type: 'bank_account', label: 'Bank', initialBalance: 1000 }];
sb.transactions = [];

assert.equal(toLocalDateKey(new Date(NOW)), '2026-07-01');

// Default "today" on an automatic expense
sb.logAutomaticExpense('Milk', 10, 'Groceries', 'a');
assert.equal(sb.transactions.at(-1).date, '2026-07-01');

// A picked date is stored unchanged, in summer and winter time
for (const date of ['2026-04-01', '2026-04-24', '2026-10-30', '2026-12-31']) {
  const res = sb.recordExpenseWithOptionalInstaPayFee({ date, type: 'expense', category: 'Groceries', amount: 5, accountId: 'a' }, 0);
  assert.equal(res.mainTxn.date, date);
  assert.equal(JSON.parse(store.get('pro_transactions')!).at(-1).date, date);
}

assert.equal(sb.addLocalMonths('2026-04-01', 3), '2026-07-01');
console.log('All Cairo local date tests passed');
