import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const botPath = path.resolve(process.cwd(), 'public/scripts/expense-assistant.js');
const botCode = fs.readFileSync(botPath, 'utf-8');

function createBotContext(opts: { lang?: 'en' | 'ar'; onLine?: boolean; localStorageData?: Record<string, string> } = {}) {
  const store = new Map<string, string>(Object.entries(opts.localStorageData || {}));
  const sandbox: any = {
    console,
    Math,
    Date,
    Number,
    String,
    Array,
    Object,
    RegExp,
    JSON,
    AbortController,
    setTimeout,
    clearTimeout,
    navigator: {
      onLine: opts.onLine !== false
    },
    localStorage: {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); }
    },
    window: null as any
  };
  sandbox.window = sandbox;
  sandbox.ForecasterI18n = {
    getLang: () => opts.lang || 'en',
    isRtl: () => (opts.lang || 'en') === 'ar'
  };
  vm.runInNewContext(botCode, sandbox);
  return { bot: sandbox.ForecasterExpenseBot, store, sandbox };
}

async function runTests() {
  let passed = 0;
  const check = (name: string, fn: () => void | Promise<void>) => Promise.resolve(fn()).then(() => {
    passed++;
    console.log(`PASS: ${name}`);
  });

  // 1. All 5 Time Horizons (EN + AR) & Partial Estimate Flag
  await check('Resolves all 5 time horizons (Daily, Monthly, Quarterly, Semi-Annual H1/H2, Annual) in EN and AR', () => {
    const { bot } = createBotContext();
    const refDate = '2026-12-27';

    // Daily (Today, Yesterday, Specific Date)
    const todayEn = bot.resolvePeriod("today's expenses", refDate);
    assert.equal(todayEn.horizon, 'daily');
    assert.equal(todayEn.startDate, '2026-12-27');
    assert.equal(todayEn.endDate, '2026-12-27');
    assert.equal(todayEn.prevStartDate, '2026-12-26');
    assert.equal(todayEn.isPartial, false);

    const todayAr = bot.resolvePeriod('مصروفات النهاردة', refDate);
    assert.equal(todayAr.horizon, 'daily');
    assert.equal(todayAr.startDate, '2026-12-27');

    const yestAr = bot.resolvePeriod('مصاريف امبارح', refDate);
    assert.equal(yestAr.horizon, 'daily');
    assert.equal(yestAr.startDate, '2026-12-26');

    const specificDate = bot.resolvePeriod('15/11/2026', refDate);
    assert.equal(specificDate.horizon, 'daily');
    assert.equal(specificDate.startDate, '2026-11-15');

    // Monthly (MTD partial + completed Nov)
    const mtd = bot.resolvePeriod('هذا الشهر', refDate);
    assert.equal(mtd.horizon, 'monthly');
    assert.equal(mtd.startDate, '2026-12-01');
    assert.equal(mtd.endDate, '2026-12-27');
    assert.equal(mtd.prevStartDate, '2026-11-01');
    assert.equal(mtd.prevEndDate, '2026-11-30');
    assert.equal(mtd.isPartial, true);
    assert.equal(mtd.elapsedDays, 27);
    assert.equal(mtd.totalDays, 31);

    const novAr = bot.resolvePeriod('مصاريف نوفمبر 2026', refDate);
    assert.equal(novAr.horizon, 'monthly');
    assert.equal(novAr.startDate, '2026-11-01');
    assert.equal(novAr.endDate, '2026-11-30');
    assert.equal(novAr.isPartial, false);

    // Quarterly (Q4 partial + Q1 explicit)
    const qtd = bot.resolvePeriod('This Quarter', refDate);
    assert.equal(qtd.horizon, 'quarterly');
    assert.equal(qtd.startDate, '2026-10-01');
    assert.equal(qtd.endDate, '2026-12-27');
    assert.equal(qtd.prevStartDate, '2026-07-01');
    assert.equal(qtd.prevEndDate, '2026-09-30');
    assert.equal(qtd.isPartial, true);

    const q1 = bot.resolvePeriod('الربع الأول 2026', refDate);
    assert.equal(q1.horizon, 'quarterly');
    assert.equal(q1.startDate, '2026-01-01');
    assert.equal(q1.endDate, '2026-03-31');
    assert.equal(q1.isPartial, false);

    // Semi-Annual (H1 / H2)
    const h1 = bot.resolvePeriod('H1 2026', refDate);
    assert.equal(h1.horizon, 'semiannual');
    assert.equal(h1.startDate, '2026-01-01');
    assert.equal(h1.endDate, '2026-06-30');
    assert.equal(h1.isPartial, false);

    const h2 = bot.resolvePeriod('النصف الثاني', refDate);
    assert.equal(h2.horizon, 'semiannual');
    assert.equal(h2.startDate, '2026-07-01');
    assert.equal(h2.endDate, '2026-12-27');
    assert.equal(h2.prevStartDate, '2026-01-01');
    assert.equal(h2.prevEndDate, '2026-06-30');
    assert.equal(h2.isPartial, true);

    // Annual (YTD + prior year)
    const ytd = bot.resolvePeriod('السنة دي', refDate);
    assert.equal(ytd.horizon, 'annual');
    assert.equal(ytd.startDate, '2026-01-01');
    assert.equal(ytd.endDate, '2026-12-27');
    assert.equal(ytd.prevStartDate, '2025-01-01');
    assert.equal(ytd.prevEndDate, '2025-12-31');
    assert.equal(ytd.isPartial, true);
  });

  // 2. Local Timezone Boundary Date Tests (Never raw UTC ISO slice)
  await check('Local timezone boundary dates map Date objects cleanly via local calendar getters', () => {
    const { bot } = createBotContext();
    // Create a local Date at 23:45:00 local time on 2026-12-31 and 00:15:00 local time on 2026-12-01
    const dec31Late = new Date(2026, 11, 31, 23, 45, 0, 0);
    const dec01Early = new Date(2026, 11, 1, 0, 15, 0, 0);
    assert.equal(bot.toLocalDateKey(dec31Late), '2026-12-31');
    assert.equal(bot.toLocalDateKey(dec01Early), '2026-12-01');
    assert.equal(bot.normalizeDateKey(dec31Late), '2026-12-31');
    assert.equal(bot.addLocalDays('2026-12-31', 1), '2027-01-01');
    assert.equal(bot.addLocalDays('2026-03-01', -1), '2026-02-28');
  });

  // 3. Core Accounting Separation (Confirmed, Pending, Installments, Transfers/Fees, Savings, Div-by-Zero)
  await check('Separates confirmed, pending, installments (no anchor double-count), transfers & paired fees, and savings', () => {
    const { bot } = createBotContext({ lang: 'en' });
    const mockState = {
      refDate: '2026-12-27',
      accounts: [
        { id: 'acc_cash', label: 'Wallet Cash', type: 'cash' },
        { id: 'acc_cib', label: 'CIB Checking', type: 'bank', last4: '4499' },
        { id: 'acc_cc', label: 'NBE Credit Card', type: 'credit', last4: '8812' }
      ],
      installmentPlans: [
        {
          id: 'plan_laptop',
          title: 'Secret Laptop Plan John Doe',
          category: 'Electronics',
          provider: 'ValU',
          totalAmount: 12000,
          downPayment: 2000,
          monthlyAmount: 1000,
          remainingAmount: 9000,
          nextDueDate: '2026-12-28',
          status: 'active',
          linkedTransactionIds: ['t_inst_anchor', 't_inst_1', 't_inst_2']
        }
      ],
      transactions: [
        // Confirmed consumption
        { id: 't_food_1', date: '2026-12-10', amount: 800, type: 'expense', category: 'Food & Dining', status: 'confirmed', description: 'Private Dinner with Ahmed' },
        { id: 't_groc_1', date: '2026-12-15', amount: 1200, type: 'expense', category: 'Groceries', status: 'confirmed', description: 'Carrefour receipt #99123' },
        // Prior month comparison data (Food spiked from 400 -> 800 = +100%; Groceries had 0 prior -> New)
        { id: 't_food_prev', date: '2026-11-12', amount: 400, type: 'expense', category: 'Food & Dining', status: 'confirmed' },

        // Plan Anchor with full principal 12000 & downPayment 2000 (cash outflow MUST be 2000, not 12000!)
        {
          id: 't_inst_anchor',
          date: '2026-12-01',
          amount: 12000,
          type: 'expense',
          category: 'Electronics',
          status: 'confirmed',
          purchaseMode: 'installment',
          installmentPlanId: 'plan_laptop',
          installmentMeta: { isPlanAnchor: true, downPayment: 2000 }
        },
        // Settled installment #1 in period (1000)
        {
          id: 't_inst_1',
          date: '2026-12-20',
          amount: 1000,
          type: 'expense',
          category: 'Electronics',
          status: 'confirmed',
          purchaseMode: 'installment',
          installmentPlanId: 'plan_laptop'
        },
        // Pending installment #2 due in Dec (1000) — scheduled 2026-12-28 (wait: MTD ends Dec 27! Let's also test Full Q4/Monthly)
        {
          id: 't_inst_2',
          date: '2026-12-22',
          dueDate: '2026-12-22',
          amount: 1000,
          type: 'expense',
          category: 'Electronics',
          status: 'pending',
          purchaseMode: 'installment',
          installmentPlanId: 'plan_laptop'
        },
        // Pending Credit Card cycle item inside period (pending, approaching/due)
        {
          id: 't_cc_1',
          date: '2026-11-05',
          dueDate: '2026-12-26',
          amount: 500,
          type: 'expense',
          category: 'Shopping & Clothing',
          status: 'pending',
          accountId: 'acc_cc',
          thresholdDays: 55
        },
        // Internal clearing handoff txn (must NEVER count as consumption)
        {
          id: 't_clearing',
          date: '2026-12-14',
          amount: 3000,
          type: 'expense',
          category: 'Others',
          status: 'confirmed',
          isHandoffClearing: true
        },
        // Paired InstaPay fee txn (15 EGP) — MUST NOT be double-counted with tr.fee!
        {
          id: 't_ip_fee',
          date: '2026-12-18',
          amount: 15,
          type: 'expense',
          category: 'Bank & Transfer Fees',
          status: 'confirmed',
          isInstaPayFee: true,
          transferGroupId: 'tg_1'
        },
        // Savings / Investments outflow (1500) — separated from consumption
        {
          id: 't_sav',
          date: '2026-12-05',
          amount: 1500,
          type: 'expense',
          category: 'Savings / Investments',
          status: 'confirmed'
        },
        // Income (10000)
        {
          id: 't_inc',
          date: '2026-12-01',
          amount: 10000,
          type: 'income',
          category: 'Salary',
          status: 'confirmed'
        }
      ],
      accountTransfers: [
        // Paired fee transfer (5000 transfer + 15 paired fee)
        { id: 'tr_1', date: '2026-12-18', fromId: 'acc_cib', toId: 'acc_cash', amount: 5000, fee: 15, transferGroupId: 'tg_1', linkedFeeTxnId: 't_ip_fee' },
        // Unpaired fee transfer (1000 transfer + 10 unpaired fee)
        { id: 'tr_2', date: '2026-12-19', fromId: 'acc_cib', toId: 'acc_cash', amount: 1000, fee: 10 }
      ]
    };

    const res = bot.analyzeQuery('This Month', mockState);
    // Confirmed consumption = 800 (Food) + 1200 (Groceries) + 2000 (Anchor DP only, NOT 12000!) + 1000 (Inst #1) = 5000
    assert.equal(res.confirmedConsumption, 5000);
    // Internal transfers excluded from consumption = 5000 + 1000 = 6000
    assert.equal(res.internalTransfersTotal, 6000);
    // Transfer fees = 15 (t_ip_fee) + 10 (unpaired tr_2.fee) = 25 (paired tr_1.fee NOT double counted!)
    assert.equal(res.transferFeesTotal, 25);
    // Savings separated = 1500
    assert.equal(res.savingsTotal, 1500);
    // Total outflows = 5000 + 25 + 1500 = 6525; Income = 10000; Net surplus = 3475
    assert.equal(res.confirmedIncome, 10000);
    assert.equal(res.netSurplus, 3475);
    // Pending total in period = t_inst_2 (1000) + t_cc_1 (500) = 1500
    assert.equal(res.pendingTotal, 1500);
    // Installments remaining principal = 12000 - (2000 + 1000) = 9000
    assert.equal(res.installments.remainingPrincipal, 9000);
    // Installments due in period = 1000 (t_inst_2 pending; plan_laptop covered by pending txn so NOT double-counted!)
    assert.equal(res.installments.dueInPeriod, 1000);
    // Run-rate Estimate for MTD (5000 / 27 * 31)
    assert.equal(res.period.isPartial, true);
    assert.ok(res.runRateEstimate && res.runRateEstimate > 5000);
    // Zero-division guard on Groceries (0 prior)
    const grocRow = res.categories.find((c: any) => c.category === 'Groceries');
    assert.equal(grocRow.priorAmount, 0);
    assert.equal(grocRow.pctDelta, null);
    // Food delta = +100%
    const foodRow = res.categories.find((c: any) => c.category === 'Food & Dining');
    assert.equal(foodRow.pctDelta, 100);
    // Max 2 data-backed alerts
    assert.ok(res.alerts.length >= 1 && res.alerts.length <= 2);

    // Payload anonymization check (NO names, account labels, last4, or descriptions leaked!)
    const anon = bot.buildAnonymizedPayload(res, 'en');
    const serialized = JSON.stringify(anon);
    for (const secret of ['John Doe', 'Private Dinner', 'Ahmed', 'Carrefour', '99123', '4499', '8812', 'CIB Checking', 't_food_1']) {
      assert.equal(serialized.includes(secret), false, `Anonymized payload leaked PII: ${secret}`);
    }
  });

  // 4. Empty Period Handling + Nearest Period Suggestion
  await check('Empty period clearly reports no records and suggests nearest actual period without fake numbers', () => {
    const { bot } = createBotContext({ lang: 'en' });
    const res = bot.analyzeQuery('Q1 2026', {
      refDate: '2026-12-27',
      transactions: [
        { id: 't1', date: '2026-08-14', amount: 450, type: 'expense', category: 'Groceries', status: 'confirmed' }
      ],
      accountTransfers: [],
      installmentPlans: [],
      accounts: []
    });
    assert.equal(res.isEmpty, true);
    assert.equal(res.confirmedConsumption, 0);
    assert.ok(res.nearestPeriod);
    assert.equal(res.nearestPeriod.query, 'Q3 2026');
  });

  // 5. Arabic RTL Rendering & LTR Currency Cells
  await check('Arabic RTL reply mirrors layout direction and isolates numeric/currency cells with dir="ltr"', () => {
    const { bot } = createBotContext({ lang: 'ar' });
    const res = bot.analyzeQuery('هذا الشهر', {
      lang: 'ar',
      refDate: '2026-12-27',
      transactions: [
        { id: 't1', date: '2026-12-10', amount: 1250.5, type: 'expense', category: 'Groceries', status: 'confirmed' }
      ],
      accountTransfers: [],
      installmentPlans: [],
      accounts: []
    });
    const html = bot.renderReplyHtml(res, 'm1');
    assert.ok(html.includes('تقدير'), 'Arabic partial-period run-rate must include تقدير (Estimate)');
    assert.ok(html.includes('البقالة'), 'Arabic category label rendered');
    assert.ok(html.includes('<span dir="ltr" data-privacy-field="money" class="tabular-nums inline-block">EGP 1,250.50</span>'), 'Currency cell kept dir="ltr"');
    assert.ok(html.includes('<th class="py-1.5 px-2 text-start font-bold">الفئة</th>'));
  });

  // 6. Optional Gemini Free-Tier Phrasing (Off by default, silent fallback on 429 & offline)
  await check('Optional Gemini phrasing is OFF by default and silently falls back on missing key, offline, and HTTP 429', async () => {
    const { bot } = createBotContext({ lang: 'en', onLine: true });
    assert.equal(bot.getGeminiSettings().enabled, false);

    const analysis = bot.analyzeQuery('Today', {
      refDate: '2026-12-27',
      transactions: [{ id: 't1', date: '2026-12-27', amount: 300, type: 'expense', category: 'Food & Dining', status: 'confirmed' }]
    });

    // Missing key / disabled -> local
    let gRes = await bot.enhanceHeadlineWithGemini(analysis, async () => { throw new Error('Should not fetch when disabled'); });
    assert.equal(gRes.usedGemini, false);
    assert.equal(gRes.headline, analysis.headlineEn);

    // Enable with key, simulate HTTP 429 rate limit -> silent fallback
    bot.setGeminiSettings({ enabled: true, apiKey: 'AIzaTestFreeTierKey123' });
    gRes = await bot.enhanceHeadlineWithGemini(analysis, async () => ({ ok: false, status: 429, json: async () => ({}) }));
    assert.equal(gRes.usedGemini, false);
    assert.equal(gRes.reason, 'rate_limited_429');
    assert.equal(gRes.headline, analysis.headlineEn);

    // Offline -> silent fallback without calling fetch
    const offlineCtx = createBotContext({
      lang: 'en',
      onLine: false,
      localStorageData: {
        forecaster_assistant_gemini_enabled: 'true',
        forecaster_assistant_gemini_key: 'AIzaTestFreeTierKey123'
      }
    });
    const offRes = await offlineCtx.bot.enhanceHeadlineWithGemini(analysis, async () => { throw new Error('Must not fetch when offline'); });
    assert.equal(offRes.usedGemini, false);
    assert.equal(offRes.reason, 'offline');
  });

  // 7. Mirror & Index Parity Check
  await check('Public and src mirrors match byte-for-byte and index.html includes assistant triggers', () => {
    const rootHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
    const pubHtml = fs.readFileSync(path.resolve(process.cwd(), 'public/index.html'), 'utf-8');
    const pubBot = fs.readFileSync(path.resolve(process.cwd(), 'public/scripts/expense-assistant.js'), 'utf-8');
    const srcBot = fs.readFileSync(path.resolve(process.cwd(), 'src/scripts/expense-assistant.js'), 'utf-8');

    assert.equal(rootHtml, pubHtml, 'index.html and public/index.html must match');
    assert.equal(pubBot, srcBot, 'public/scripts/expense-assistant.js and src/scripts/expense-assistant.js must match');
    assert.ok(rootHtml.includes('<script src="/scripts/expense-assistant.js"></script>'));
    assert.ok(rootHtml.includes('id="desktop-nav-assistant-btn"'));
    assert.ok(rootHtml.includes('id="expense-assistant-fab"'));
  });

  console.log(`\nAll ${passed} Expense Assistant checks passed!`);
}

runTests().catch((err) => {
  console.error('Expense Assistant QA test failed:', err);
  process.exit(1);
});
