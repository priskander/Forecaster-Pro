/** Regression tests for calendar dates. Defaults to Africa/Cairo (UTC+2 / UTC+3); set TZ to override. */
process.env.TZ = process.env.TZ || 'Africa/Cairo';
import assert from 'assert/strict';
import fs from 'fs';
import vm from 'vm';
import { addMonthsClamped, toLocalDateKey } from '../src/utils/localDate';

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

// Month-end clamping: run both the TS helper and the copy rent payments use in extended-features.js
const extSource = fs.readFileSync('src/scripts/extended-features.js', 'utf-8');
const pick = (name: string) => {
  const found = new RegExp(`^( *)function ${name}\\([\\s\\S]*?\\r?\\n\\1\\}`, 'm').exec(extSource);
  assert.ok(found, `${name} not found in extended-features.js`);
  return found[0];
};
const rent = vm.runInNewContext(
  ['fpLocalDateKey', 'rentalDate', 'rentalToday', 'rentalDateInput', 'addMonthsClamped', 'advanceDateByFrequency']
    .map(pick).join('\n') + '\n({ advanceDateByFrequency })'
);
for (const [from, months, frequency, expected] of [
  ['2026-01-31', 1, 'Monthly', '2026-02-28'],
  ['2024-01-31', 1, 'Monthly', '2024-02-29'],
  ['2026-03-31', 1, 'Monthly', '2026-04-30'],
  ['2026-08-31', 1, 'Monthly', '2026-09-30'],
  ['2026-01-31', 3, 'Quarterly', '2026-04-30'],
  ['2026-08-31', 6, 'Semi-Annual', '2027-02-28'],
  ['2024-02-29', 12, 'Annual', '2025-02-28'],
  ['2026-12-31', 1, 'Monthly', '2027-01-31'],
  ['2026-04-01', 3, 'Quarterly', '2026-07-01']
] as const) {
  assert.equal(addMonthsClamped(from, months), expected, `helper ${from} +${months}`);
  assert.equal(rent.advanceDateByFrequency(from, frequency), expected, `rent ${from} ${frequency}`);
}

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
console.log(`All local date tests passed (TZ=${process.env.TZ})`);
