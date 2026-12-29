// The app's data layer: queries over the SQLite database the CLI uses, and the JSON API the UI calls.
// Next.js server components call the query functions directly; app/api/[...path]/route.js serves api().
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { db } from './db.js';
import * as savingsMaths from '../lib/savings.js';
import { findInsights, PLATFORM } from './insights.js';
import { budgetIn, readiness, runFund } from './funds.js';
import {
  addCategory, addOwnIbans, addRule, applyRules, compile, deleteRule, groupUncategorised, incomeSettings, loadConfig,
  featureSettings, fitsSub, matchFor, matchesAll, merchantKey, normIban, removeOwnIbans, restoreRule, rulePattern, ruleText, saveConfig, saveFeatures, saveIncomeSettings, setIncomingCategory, setManualCategory,
  storedKey, hasText, moneySettings, saveLanguage,
} from './categories.js';
import { changeSummary, saveMoney } from './currency.js';
import { currencySign, fmtNumber, fmtTight, fmtWhole, isRuleText } from '../lib/format.js';
import { countryName, currencyUnit } from '../lib/money.js';
import { addDays, addMonths, daysBetween, medianDay, nextCharge, nextPayday, shiftMonth } from '../lib/dates.js';
import { spendable } from '../lib/spendable.js';
import { endingSoon } from './reminders.js';
import { SAMPLE_SESSION } from './sample.js';
import { startRates, uncounted } from './rates.js';
import { isLanguage, languageOf } from '../lib/i18n.js';
import { tr, trPot } from './i18n.js';

// Survives Next.js dev reloads, so asking Claude again isn't needed after every code change.
const suggestionCache = (globalThis.__budgetSuggestions ??= new Map()); // merchant key -> { category, reason }
// BUDGET_TODAY pins the date (tests, demos); otherwise it's today.
const today = () => process.env.BUDGET_TODAY || new Date().toISOString().slice(0, 10);

// An error worded for the person using Munto: its message is shown as it is (a crash's isn't).
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

// ---------- queries ----------
// Money is counted in your home currency: `home_cents`, which is NULL for an amount in another currency
// Munto has no rate for yet (see rates.js); those rows are left out of every total. Queries that only add
// up money read it as `home_cents AS amount_cents`.

// Budget months run from payday to payday. "October" starts on the day the salary for October lands
// (the biggest payment from a salary payer booked on or after day `paydayFromDay` of September, e.g. on
// the ~25th; with no salary payer chosen, the biggest income payment) and ends the day before the next
// payday. One-off income never starts a month. A month without a payday found starts on its 1st.
// The latest period stays open until the next salary arrives.
export function budgetPeriods() {
  const config = loadConfig();
  const { incomeCategories = ['Income'] } = config;
  const { paydayFromDay, salary } = incomeSettings(config);
  const salaryFrom = new Set(salary);
  const first = db.prepare('SELECT min(booking_date) AS d FROM transactions').get().d;
  if (!first) return [];
  const paydays = new Map(); // month it pays for -> booking date
  if (paydayFromDay > 0 && incomeCategories.length) {
    const rows = db
      .prepare(`
        SELECT booking_date, counterparty, description FROM transactions
        WHERE home_cents > 0 AND booking_date <= ? AND category IN (${incomeCategories.map(() => '?').join(', ')})
          AND CAST(substr(booking_date, 9, 2) AS INTEGER) >= ? AND NOT one_off
        ORDER BY home_cents DESC
      `)
      .all(today(), ...incomeCategories, paydayFromDay);
    for (const r of rows) {
      if (salaryFrom.size && !salaryFrom.has(storedKey(r))) continue;
      const m = shiftMonth(r.booking_date.slice(0, 7), 1);
      if (!paydays.has(m)) paydays.set(m, r.booking_date);
    }
  }
  const startOf = (m) => paydays.get(m) ?? `${m}-01`;
  const periods = [];
  for (let m = first.slice(0, 7); startOf(m) <= today(); m = shiftMonth(m, 1)) {
    const next = startOf(shiftMonth(m, 1));
    periods.push({ month: m, start: startOf(m), end: next <= today() ? addDays(next, -1) : null, payday: paydays.has(m) });
  }
  return periods.filter((p) => (p.end ?? today()) >= first).reverse(); // newest first
}

const periodOf = (periods, date) => periods.find((p) => p.start <= date && (p.end == null || date <= p.end))?.month ?? null;

// The accounts you linked, and which of them count as savings: the ones with a savings plan, or named like one,
// unless you said "Not savings".
const SAVES = /spaar|sparen|sparkonto|saving|epargn|épargn|livret|invest|beleg|pension|pensioen/i;
function linkedAccounts({ ownAccountNames = {}, savingsPlan = {} }) {
  return db.prepare('SELECT uid, iban, name FROM accounts').all().map((a) => {
    const iban = a.iban ? normIban(a.iban) : null;
    const plan = savingsPlan[iban]?.mode;
    return { ...a, iban, saves: plan ? plan !== 'off' : SAVES.test(`${ownAccountNames[iban] ?? ''} ${a.name ?? ''}`) };
  });
}

// Money moved between your own accounts, oldest first: [{ month, date, key, iban, who, cents }], where `key` is
// the account it went to (cents above 0) or came from. A payment to an account that's linked too is in the
// database twice, once on each side. Between your everyday accounts those cancel out, as they should: nothing
// was saved. To a linked savings account they mustn't, so its two sides are found and counted as one transfer.
// They can be booked days apart, and one of them may not say which account the other is.
const SIDES_APART = 10; // days
function ownTransfers(config, periods) {
  const { transferCategory, savingsPlan = {} } = config;
  if (!transferCategory) return [];
  const accounts = linkedAccounts(config);
  const byUid = new Map(accounts.map((a) => [a.uid, a]));
  const byIban = new Map(accounts.filter((a) => a.iban).map((a) => [a.iban, a]));
  const rows = db
    .prepare(`SELECT account_uid, booking_date, home_cents AS cents, counterparty, counterparty_iban, description FROM transactions
              WHERE booking_date <= ? AND category = ? AND category_source IS NOT 'mirror' AND home_cents IS NOT NULL ORDER BY booking_date, id`)
    .all(today(), transferCategory)
    .map((t) => ({ ...t, on: byUid.get(t.account_uid), iban: t.counterparty_iban ? normIban(t.counterparty_iban) : null }));

  // Does this side name that account? 1: yes, 0: it doesn't say, -1: it's another one.
  const names = (t, account) => (!t.iban ? 0 : account.iban ? (t.iban === account.iban ? 1 : -1) : byIban.has(t.iban) ? -1 : 0);
  const incoming = new Map(); // cents -> the rows that came in
  for (const t of rows) if (t.cents > 0) incoming.set(t.cents, [...(incoming.get(t.cents) ?? []), t]);
  const pairs = [];
  for (const out of rows) {
    if (out.cents >= 0) continue;
    for (const into of incoming.get(-out.cents) ?? []) {
      if (!out.on || !into.on || out.on === into.on || !(out.on.saves || into.on.saves)) continue;
      const apart = Math.abs(daysBetween(out.booking_date, into.booking_date));
      const said = [names(out, into.on), names(into, out.on)];
      // At least one side has to name the other: the same amount alone could be two different transfers.
      if (apart <= SIDES_APART && Math.min(...said) >= 0 && Math.max(...said) === 1) pairs.push({ out, into, apart, said: said[0] + said[1] });
    }
  }
  const paired = new Set();
  const moves = [];
  const move = (t, account, cents) => moves.push({ date: t.booking_date, cents, ...account });
  const whose = (account, other) => ({ key: account.iban ?? other.iban ?? account.name?.toUpperCase() ?? account.uid, iban: account.iban ?? other.iban, who: account.name || account.iban || account.uid });
  // The surest first, then the closest: the same amount every week is each time its own transfer.
  for (const { out, into } of pairs.sort((a, b) => b.said - a.said || a.apart - b.apart)) {
    if (paired.has(out) || paired.has(into)) continue;
    paired.add(out).add(into);
    if (out.on.saves && into.on.saves) {
      move(out, whose(out.on, into), out.cents);
      move(into, whose(into.on, out), into.cents);
      continue;
    }
    const [everyday, saving] = out.on.saves ? [into, out] : [out, into];
    // A plan made when only the everyday side was known is kept under the name on it.
    const name = everyday.iban ? null : storedKey(everyday);
    const byName = name && savingsPlan[name] && !savingsPlan[saving.on.iban];
    move(everyday, byName ? { key: name, iban: null, who: merchantKey(everyday) } : whose(saving.on, everyday), saving.cents);
  }
  for (const t of rows) {
    if (paired.has(t)) continue;
    const other = { key: t.iban ?? storedKey(t), iban: t.iban, who: byIban.get(t.iban)?.name || merchantKey(t) };
    if (!t.on?.saves) { move(t, other, -t.cents); continue; }
    // Only the savings side is there. From an everyday account it's saved; from another account of yours it
    // moved between the two; and when it doesn't say from where, it isn't counted at all.
    if (!t.iban) continue;
    move(t, whose(t.on, { iban: null }), t.cents);
    if (!byIban.has(t.iban) || byIban.get(t.iban).saves) move(t, other, -t.cents);
  }
  return moves.map((m) => ({ ...m, month: periodOf(periods, m.date) })).filter((m) => m.month).sort((a, b) => a.date.localeCompare(b.date));
}

// The month at a glance. Every non-income category is a "pot": its net is what went out minus
// what came back (people paying you back, refunds), so paid-back money lowers the category it belongs to.
// Transfers between your own accounts and future scheduled payments are left out.
export function overview(requestedMonth) {
  const config = loadConfig();
  const { incomeCategories = ['Income'], transferCategory, ownAccountNames = {}, savingsPlan = {} } = config;
  const { expectedMonthlyCents } = incomeSettings(config);
  const isIncome = (category) => incomeCategories.includes(category);
  const periods = budgetPeriods();
  const months = periods.map((p) => p.month);
  const month = months.includes(requestedMonth) ? requestedMonth : months[0];
  const uncategorised = db.prepare('SELECT count(*) AS n FROM transactions WHERE category IS NULL').get().n;
  if (!month) return { months, month: null, uncategorised };
  const period = periods.find((p) => p.month === month);
  const previousPeriod = periods.find((p) => p.month === shiftMonth(month, -1)) ?? null;

  const dayRows = db
    .prepare(`
      SELECT booking_date, category,
             sum(CASE WHEN home_cents < 0 THEN -home_cents ELSE 0 END) AS out_cents,
             sum(CASE WHEN home_cents > 0 THEN home_cents ELSE 0 END) AS in_cents,
             sum(CASE WHEN home_cents > 0 AND one_off THEN home_cents ELSE 0 END) AS one_off_cents,
             count(*) AS n
      FROM transactions
      WHERE booking_date <= ? AND category IS NOT ? AND home_cents IS NOT NULL
      GROUP BY 1, 2
    `)
    .all(today(), transferCategory ?? null);
  // Roll the per-day sums up into budget months.
  const byMonth = new Map();
  for (const r of dayRows) {
    const m = periodOf(periods, r.booking_date);
    if (!m) continue;
    const key = `${m}\u0000${r.category}`;
    const g = byMonth.get(key) ?? { month: m, category: r.category, out_cents: 0, in_cents: 0, one_off_cents: 0, n: 0 };
    g.out_cents += r.out_cents;
    g.in_cents += r.in_cents;
    g.one_off_cents += r.one_off_cents;
    g.n += r.n;
    byMonth.set(key, g);
  }
  const rows = [...byMonth.values()];

  // Money moved to your own savings or investment accounts. It isn't spending, but it does leave
  // the account, so the ledger shows it as its own line: Income − Spent − Saved = Left.
  // Each destination account is a savings pot, named in `ownAccountNames` (by IBAN or merchant).
  const savedByMonth = new Map();
  const savingsPots = new Map(); // `${month}\0${key}` -> { month, key, name, iban, put, took, count }
  for (const { month: m, key, iban, who, cents } of ownTransfers(config, periods)) {
    savedByMonth.set(m, (savedByMonth.get(m) ?? 0) + cents);
    const id = `${m}\u0000${key}`;
    const pot = savingsPots.get(id) ?? { month: m, key, iban, name: ownAccountNames[key] ?? null, who, put: 0, took: 0, count: 0 };
    if (cents > 0) pot.put += cents; else pot.took -= cents;
    pot.count += 1;
    savingsPots.set(id, pot);
  }

  const monthTotals = (m) => {
    const inMonth = rows.filter((r) => r.month === m);
    const income = inMonth.filter((r) => isIncome(r.category)).reduce((s, r) => s + r.in_cents - r.out_cents, 0);
    const spent = inMonth.filter((r) => !isIncome(r.category)).reduce((s, r) => s + r.out_cents - r.in_cents, 0);
    const paidBack = inMonth.filter((r) => !isIncome(r.category) && r.category).reduce((s, r) => s + r.in_cents, 0);
    const oneOff = inMonth.filter((r) => isIncome(r.category)).reduce((s, r) => s + r.one_off_cents, 0);
    const saved = savedByMonth.get(m) ?? 0;
    return { month: m, income, oneOff, spent, paidBack, saved, left: income - spent - saved };
  };

  // "Usual" for a pot = its average net over the three months before this one (months with data).
  const previous = [1, 2, 3].map((d) => shiftMonth(month, -d)).filter((m) => months.includes(m));
  const usualFor = (category) => {
    if (previous.length === 0) return null;
    const total = rows
      .filter((r) => previous.includes(r.month) && r.category === category)
      .reduce((s, r) => s + r.out_cents - r.in_cents, 0);
    return Math.round(total / previous.length);
  };

  const savings = [...savingsPots.values()]
    .filter((p) => p.month === month)
    .map((p) => {
      const before = previous.map((m) => savingsPots.get(`${m}\u0000${p.key}`)).filter(Boolean);
      const usual = previous.length ? Math.round(before.reduce((s, b) => s + b.put - b.took, 0) / previous.length) : null;
      const plan = savingsPlan[p.key];
      return {
        key: p.key, iban: p.iban, name: p.name, who: p.who, put: p.put, took: p.took, net: p.put - p.took, count: p.count, usual,
        planned: plan?.mode === 'fixed' ? plan.monthlyCents : null,
      };
    })
    .sort((a, b) => b.net - a.net);
  // Accounts with a fixed plan show up even before anything went in this month ("€ 300 to go").
  for (const [key, plan] of Object.entries(savingsPlan)) {
    if (plan.mode !== 'fixed' || savings.some((p) => p.key === key)) continue;
    const before = previous.map((m) => savingsPots.get(`${m}\u0000${key}`)).filter(Boolean);
    const iban = /^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(key) ? key : null;
    const who = before[0]?.who ?? key;
    savings.push({
      key, iban, name: ownAccountNames[key] ?? null, who, put: 0, took: 0, net: 0, count: 0,
      usual: previous.length ? Math.round(before.reduce((s, b) => s + b.put - b.took, 0) / previous.length) : null,
      planned: plan.monthlyCents,
    });
  }

  const pots = rows
    .filter((r) => r.month === month && !isIncome(r.category))
    .map((r) => ({
      category: r.category,
      out: r.out_cents,
      back: r.in_cents,
      net: r.out_cents - r.in_cents,
      count: r.n,
      usual: usualFor(r.category),
      budget: config.budgets?.[r.category] ?? null,
    }))
    .sort((a, b) => b.net - a.net);
  // Pots with a budget show up even before anything was spent in them this month (switched-off ones keep
  // their budget, but don't show).
  for (const [category, cents] of Object.entries(config.budgets ?? {})) {
    if (cents > 0 && config.categories.includes(category) && !pots.some((e) => e.category === category)) {
      pots.push({ category, out: 0, back: 0, net: 0, count: 0, usual: usualFor(category), budget: cents });
    }
  }

  // Funds: what the pot carried in from earlier months, and what the month keeps in (or takes out of) it.
  // Left minus what the funds keep is what's really free.
  let kept = null;
  for (const f of funds()) {
    const row = f.months.find((x) => x.month === month);
    if (!row) continue;
    let e = pots.find((x) => x.category === f.category);
    if (!e) pots.push((e = { category: f.category, out: 0, back: 0, net: 0, count: 0, usual: usualFor(f.category) }));
    e.budget = row.putIn;
    e.fund = { carried: row.carried, spent: row.spent, fromFund: row.fromFund, balance: row.balance }; // spent: from the day the fund started
    kept = (kept ?? 0) + row.putIn - row.spent;
  }

  // Individual transactions of this and last month, for the money-in lists, top merchants and the pace line.
  const txs = db
    .prepare(`
      SELECT booking_date, home_cents AS amount_cents, counterparty, description, category, one_off FROM transactions
      WHERE booking_date BETWEEN ? AND ? AND category IS NOT ? AND home_cents IS NOT NULL
    `)
    .all((previousPeriod ?? period).start, period.end ?? today(), transferCategory ?? null);
  const thisMonth = txs.filter((t) => periodOf(periods, t.booking_date) === month);

  const groupBy = (list, keyOf) => {
    const map = new Map();
    for (const t of list) {
      const key = keyOf(t);
      const g = map.get(key) ?? { cents: 0, count: 0 };
      g.cents += Math.abs(t.amount_cents);
      g.count += 1;
      map.set(key, g);
    }
    return map;
  };
  const incoming = thisMonth.filter((t) => t.amount_cents > 0);
  const incomeTxs = incoming.filter((t) => isIncome(t.category));
  const incomeFrom = [...groupBy(incomeTxs, merchantKey)]
    .map(([who, g]) => {
      const own = incomeTxs.filter((t) => merchantKey(t) === who);
      const dates = own.map((t) => t.booking_date).sort();
      const oneOff = own.filter((t) => t.one_off).reduce((s, t) => s + t.amount_cents, 0);
      return { who, key: storedKey(own[0]), ...g, oneOff, firstDate: dates[0], lastDate: dates.at(-1) };
    })
    .sort((a, b) => b.cents - a.cents);
  const paidBackFrom = [...groupBy(incoming.filter((t) => t.category && !isIncome(t.category)), (t) => `${merchantKey(t)}\u0000${t.category}`)]
    .map(([key, g]) => { const [who, category] = key.split('\u0000'); return { who, category, ...g }; })
    .sort((a, b) => b.cents - a.cents);

  const merchantCategory = new Map();
  for (const t of thisMonth) if (t.amount_cents < 0) merchantCategory.set(merchantKey(t), t.category);
  const topMerchants = [...groupBy(thisMonth.filter((t) => t.amount_cents < 0 && !isIncome(t.category)), merchantKey)]
    .map(([who, g]) => ({ who, category: merchantCategory.get(who) ?? null, ...g }))
    .sort((a, b) => b.cents - a.cents)
    .slice(0, 8);

  // Cumulative net spending per day since payday, this month and last month, for the pace chart.
  // An open period is drawn as long as a month from its start.
  const cumulative = (p) => {
    if (!p) return { start: null, days: 0, values: [] };
    const last = p.end ?? addDays(addMonths(p.start, 1), -1);
    const days = daysBetween(p.start, last) + 1;
    const perDay = new Array(days).fill(0);
    for (const t of txs) {
      if (t.booking_date < p.start || t.booking_date > last || isIncome(t.category)) continue;
      perDay[daysBetween(p.start, t.booking_date)] -= t.amount_cents;
    }
    const upTo = p.end ? days : Math.min(days, daysBetween(p.start, today()) + 1);
    let run = 0;
    return { start: p.start, days, values: perDay.slice(0, upTo).map((v) => (run += v)) };
  };

  // Up to twelve months ending at this one, for the trend charts, with each pot's net.
  const trendMonths = months.slice(months.indexOf(month), months.indexOf(month) + 12).reverse();
  const withPots = (m) => {
    const byCategory = {};
    for (const r of rows) if (r.month === m && !isIncome(r.category)) byCategory[r.category ?? ''] = r.out_cents - r.in_cents;
    return { ...monthTotals(m), byCategory };
  };
  return {
    months,
    month,
    period,
    isCurrent: period.end == null,
    expectedIncome: expectedMonthlyCents,
    totals: { ...monthTotals(month), kept },
    previousTotals: previousPeriod ? monthTotals(previousPeriod.month) : null,
    pots,
    savings,
    incomeFrom,
    paidBackFrom,
    topMerchants,
    pace: { current: cumulative(period), previous: cumulative(previousPeriod) },
    trend: trendMonths.map(withPots),
    uncategorised,
    uncounted: uncountedCount(),
    lastSynced: lastSynced(),
    accessEnding: endingSoon(bankAccess()),
  };
}

export function transactions({ month, day, category, q, account, direction, iban }) {
  const where = [];
  const params = [];
  if (direction === 'in') where.push('t.amount_cents > 0');
  if (direction === 'out') where.push('t.amount_cents < 0');
  if (month) {
    const period = budgetPeriods().find((p) => p.month === month);
    if (period) { where.push('t.booking_date BETWEEN ? AND ?'); params.push(period.start, period.end ?? today()); }
    else { where.push('substr(t.booking_date, 1, 7) = ?'); params.push(month); }
  }
  if (day) { where.push('t.booking_date = ?'); params.push(day); }
  if (category === '__none') where.push('t.category IS NULL');
  else if (category) { where.push('t.category = ?'); params.push(category); }
  if (account) { where.push('t.account_uid = ?'); params.push(account); }
  if (iban) { where.push("upper(replace(t.counterparty_iban, ' ', '')) = ?"); params.push(normIban(iban)); }
  if (q) {
    // Every word, wherever it is: a merchant's name leaves out the numbers between them. And as you type it:
    // SQLite only knows the capitals of A to Z, and reads % and _ as wildcards.
    for (const word of q.toLowerCase().split(/\s+/).filter(Boolean)) {
      where.push("instr(munto_lower(coalesce(t.counterparty, '') || ' ' || coalesce(t.description, '')), ?) > 0");
      params.push(word);
    }
  }
  return db
    .prepare(`
      SELECT t.id, t.booking_date, t.amount_cents, t.currency, t.home_cents, t.counterparty, t.description, t.status,
             t.category, t.category_source, t.one_off, a.name AS account_name, a.iban AS account_iban
      FROM transactions t JOIN accounts a ON a.uid = t.account_uid
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY t.booking_date DESC, t.id
      LIMIT 1000
    `)
    .all(...params)
    .map((t) => ({ ...t, merchant: merchantKey(t), ruleText: ruleText(merchantKey(t), [t]) }));
}

// Transactions in full, for the side panel on Transactions and Unsorted: every field a person can read, but
// never the bank's raw JSON. `sortedBy` says what put a rule-sorted one in its pot: { rule } (its pattern),
// { recurring } (the recurring cost's name) or { transfer: true } (your own account); null otherwise, and
// when the rules would no longer put it there.
export function transactionDetails(ids) {
  const compiled = compile(loadConfig());
  return db
    .prepare(`
      SELECT t.id, t.booking_date, t.value_date, t.amount_cents, t.currency, t.home_cents, t.counterparty, t.counterparty_iban, t.description,
             t.status, t.category, t.category_source, t.one_off, a.name AS account_name, a.iban AS account_iban
      FROM transactions t JOIN accounts a ON a.uid = t.account_uid
      WHERE t.id IN (SELECT value FROM json_each(?))
      ORDER BY t.booking_date DESC, t.id
    `)
    .all(JSON.stringify(ids))
    .map((t) => {
      const match = t.category_source === 'rule' ? matchFor(t, compiled) : null;
      const by = match?.category === t.category ? match.by : null;
      const sortedBy = by === 'transfer' ? { transfer: true } : by?.re ? { rule: by.match } : by?.name ? { recurring: by.name } : null;
      return { ...t, merchant: merchantKey(t), ruleText: ruleText(merchantKey(t), [t]), sortedBy };
    });
}

// Who pays you: every payer in an income pot over the last 6 months, plus anyone else who paid you
// in at least 3 of those months (family chipping in for rent, say), so they can be counted as income.
const median = (xs) => {
  const v = [...xs].sort((a, b) => a - b);
  return v.length ? (v.length % 2 ? v[(v.length - 1) / 2] : Math.round((v[v.length / 2 - 1] + v[v.length / 2]) / 2)) : null;
};
const incomingFrom = (key, transferCategory) => db
  .prepare('SELECT * FROM transactions WHERE amount_cents > 0 AND category IS NOT ?')
  .all(transferCategory ?? null)
  .filter((t) => storedKey(t) === key);

export function income() {
  const config = loadConfig();
  const { incomeCategories = ['Income'], transferCategory } = config;
  const settings = incomeSettings(config);
  const isIncome = (category) => incomeCategories.includes(category);
  const periods = budgetPeriods();
  const recent = periods.slice(0, 7); // this month and the six before it
  const since = recent.at(-1)?.start ?? today();
  const txs = db
    .prepare(`
      SELECT id, booking_date, home_cents AS amount_cents, counterparty, description, category, category_source, one_off
      FROM transactions WHERE home_cents > 0 AND booking_date BETWEEN ? AND ? AND category IS NOT ?
      ORDER BY booking_date DESC
    `)
    .all(since, today(), transferCategory ?? null);

  const groups = new Map();
  for (const t of txs) {
    const key = storedKey(t);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  let sources = [...groups].map(([key, list]) => {
    const months = new Set(list.map((t) => periodOf(periods, t.booking_date)));
    const inIncome = list.filter((t) => isIncome(t.category));
    const counts = new Map();
    for (const t of list) counts.set(t.category, (counts.get(t.category) ?? 0) + 1);
    return {
      key,
      name: merchantKey(list[0]),
      kind: settings.salary.includes(key) ? 'salary' : inIncome.length * 2 >= list.length ? 'other' : 'none',
      category: [...counts].sort((a, b) => b[1] - a[1])[0][0],
      count: list.length,
      months: months.size,
      totalCents: list.reduce((s, t) => s + t.amount_cents, 0),
      usualCents: median(list.filter((t) => !t.one_off).map((t) => t.amount_cents)),
      lastDate: list[0].booking_date,
      payments: list.slice(0, 12).map((t) => ({ id: t.id, date: t.booking_date, cents: t.amount_cents, oneOff: !!t.one_off })),
    };
  }).filter((s) => s.kind !== 'none' || s.months >= 3);

  // No salary payer chosen yet: the biggest income payer is the one that starts the month.
  const detected = settings.salary.length === 0
    ? sources.filter((s) => s.kind === 'other').sort((a, b) => b.totalCents - a.totalCents)[0]?.key ?? null
    : null;
  sources = sources
    .map((s) => (s.key === detected ? { ...s, kind: 'salary', detected: true } : s))
    .sort((a, b) => ['salary', 'other', 'none'].indexOf(a.kind) - ['salary', 'other', 'none'].indexOf(b.kind) || b.totalCents - a.totalCents);

  // A suggestion for expected income: the median regular income of the finished months.
  const regular = recent.filter((p) => p.end).map((p) => txs
    .filter((t) => isIncome(t.category) && !t.one_off && t.booking_date >= p.start && t.booking_date <= p.end)
    .reduce((s, t) => s + t.amount_cents, 0)).filter((c) => c > 0);

  // Every month so far, oldest first: salary, other income and one-offs, for the income chart.
  const salaryFrom = new Set(settings.salary.length ? settings.salary : [detected].filter(Boolean));
  const months = new Map([...periods].reverse().map((p) => [p.month, { month: p.month, salary: 0, other: 0, oneOff: 0, current: p.end == null }]));
  const allIncome = db
    .prepare(`SELECT booking_date, home_cents AS amount_cents, counterparty, description, one_off FROM transactions
              WHERE booking_date <= ? AND category IN (${incomeCategories.map(() => '?').join(', ')}) AND home_cents IS NOT NULL`)
    .all(today(), ...incomeCategories);
  for (const t of allIncome) {
    const m = months.get(periodOf(periods, t.booking_date));
    if (!m) continue;
    if (t.one_off && t.amount_cents > 0) m.oneOff += t.amount_cents;
    else if (salaryFrom.has(storedKey(t))) m.salary += t.amount_cents;
    else m.other += t.amount_cents;
  }
  return {
    ...settings,
    incomeCategory: incomeCategories[0],
    // From the first month with income (the months before it are just history before your first salary).
    history: [...months.values()].map((m) => ({ ...m, total: m.salary + m.other + m.oneOff }))
      .filter((m, i, all) => all.slice(0, i + 1).some((x) => x.salary + x.other + x.oneOff > 0)),
    period: periods[0] ?? null,
    sources,
    suggestedExpectedCents: median(regular),
  };
}

// Every savings account (each own account money moved to), month by month, with its plan from
// `savingsPlan` in the config: { mode: fixed | average | off, monthlyCents, annualReturn, balanceCents, balanceDate }.
const INVESTING = /saxo|bux|invest|beleg|degiro|bolero|etf|keytrade|trade republic|pension|pensioen/i;
export function savings() {
  const config = loadConfig();
  const { ownAccountNames = {}, savingsPlan = {} } = config;
  const periods = budgetPeriods();
  const months = [...periods].reverse().map((p) => p.month);
  const finished = periods.filter((p) => p.end).slice(0, 6).map((p) => p.month);
  const pots = new Map();
  for (const { month: m, date, key, iban, who, cents } of ownTransfers(config, periods)) {
    const pot = pots.get(key) ?? { key, iban, name: ownAccountNames[key] ?? null, who, byMonth: {}, count: 0, firstDate: date, lastDate: null };
    pot.byMonth[m] = (pot.byMonth[m] ?? 0) + cents;
    pot.count += 1;
    pot.lastDate = date;
    pots.set(key, pot);
  }
  const list = [...pots.values()].map((p) => {
    const net = Object.values(p.byMonth).reduce((a, b) => a + b, 0);
    const average = finished.length ? Math.round(finished.reduce((s, m) => s + (p.byMonth[m] ?? 0), 0) / finished.length) : 0;
    const label = p.name ?? p.who;
    const plan = savingsPlan[p.key] ?? null;
    return {
      ...p,
      net,
      average,
      thisMonth: p.byMonth[months.at(-1)] ?? 0,
      investing: INVESTING.test(label),
      plan,
      suggestedReturn: INVESTING.test(label) ? 0.06 : 0.02,
    };
  }).sort((a, b) => (a.plan?.mode === 'off') - (b.plan?.mode === 'off') || b.net - a.net);
  return { months, finished: finished.length, current: periods[0] ?? null, pots: list, goals: config.savingsGoals ?? [], today: today() };
}

// The budget page: per pot the net spend of the last 6 finished months, what kind of spending it
// is, a plain suggestion (no AI), and the budget you set (`budgets` in the config, in cents a month).
const roundUp = (cents, euros) => Math.ceil(cents / (euros * 100)) * euros * 100;
// The 50/30/20 rule: needs, wants and savings as a share of income. `budgetRule` in the config picks one.
export const BUDGET_RULES = { '50-30-20': [0.5, 0.3, 0.2], '60-20-20': [0.6, 0.2, 0.2], '70-20-10': [0.7, 0.2, 0.1] };
// Taxes are a need, a taxi isn't.
const NEEDS = /housing|rent|huur|utilit|energy|groceries|transport|health|insurance|\btax(?!i)|belasting|pets|child|kids|school|loan|mortgage/i;
export const groupOf = (category, groups = {}) => groups[category] ?? (NEEDS.test(category) ? 'needs' : 'wants');
// How much of a pot goes to bills: payees that come back month after month, as often (once or twice) and for
// about as much. Groceries can cost the same every month too, but in many visits, and five cafés once each are
// nobody's bill. `payees`: per payee, per month { times, cents }.
function billedShare(payees) {
  const months = payees[0]?.length ?? 0;
  const total = (list) => list.reduce((s, m) => s + m.cents, 0);
  const isBill = (list) => {
    const from = list.findIndex((m) => m.times);
    const paid = list.filter((m) => m.times);
    // With one month to go by, coming back can't be seen yet: a single payee then.
    if (paid.length < Math.min(3, months) || (months === 1 && payees.length > 1)) return false;
    if (list.findLastIndex((m) => m.times) - from + 1 - paid.length > 1) return false; // skipped more than one
    const times = [...paid.map((m) => m.times)].sort((a, b) => a - b)[Math.floor(paid.length / 2)];
    const mean = total(paid) / paid.length;
    const sd = Math.sqrt(paid.reduce((s, m) => s + (m.cents - mean) ** 2, 0) / paid.length);
    return times <= 2 && paid.filter((m) => m.times !== times).length <= 1 && sd / mean < 0.25;
  };
  return total(payees.filter(isBill).flat()) / Math.max(1, total(payees.flat()));
}

// Every pot with its last `finished` months, what kind of spending it is, its budget and what went out in the
// month of `ov`. For the Budget page, and for the amount per day.
function budgetPots(config, finished, ov) {
  const { incomeCategories = ['Income'], transferCategory, budgets = {}, budgetGroups = {} } = config;
  const isIncome = (c) => incomeCategories.includes(c);
  const rows = finished.length ? db
    .prepare(`SELECT booking_date, category, home_cents AS amount_cents, counterparty, description FROM transactions
              WHERE booking_date BETWEEN ? AND ? AND category IS NOT NULL AND category IS NOT ? AND home_cents IS NOT NULL`)
    .all(finished[0].start, finished.at(-1).end, transferCategory ?? null) : [];
  const net = new Map(); // category -> [cents per finished month]
  const payees = new Map(); // category -> payee -> per finished month { times, cents }
  for (const r of rows) {
    if (isIncome(r.category)) continue;
    const i = finished.findIndex((p) => r.booking_date >= p.start && r.booking_date <= p.end);
    if (i < 0) continue;
    if (!net.has(r.category)) net.set(r.category, new Array(finished.length).fill(0));
    net.get(r.category)[i] -= r.amount_cents;
    if (r.amount_cents < 0) {
      if (!payees.has(r.category)) payees.set(r.category, new Map());
      const of = payees.get(r.category);
      const who = merchantKey(r);
      if (!of.has(who)) of.set(who, finished.map(() => ({ times: 0, cents: 0 })));
      of.get(who)[i].times += 1;
      of.get(who)[i].cents -= r.amount_cents;
    }
  }
  const isBilled = (category) => billedShare([...(payees.get(category)?.values() ?? [])]) >= 0.8;
  const categories = config.categories.filter((c) => !isIncome(c) && c !== transferCategory);
  return categories.map((category) => {
    const months = (net.get(category) ?? new Array(finished.length).fill(0)).map((c) => Math.max(0, c));
    const sorted = [...months].sort((a, b) => a - b);
    const med = sorted.length ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : 0;
    const mean = months.length ? months.reduce((a, b) => a + b, 0) / months.length : 0;
    const active = months.filter((c) => c > 0).length;
    const sd = months.length ? Math.sqrt(months.reduce((s, c) => s + (c - mean) ** 2, 0) / months.length) : 0;
    const kind = mean < 1000 ? 'flexible'
      : active >= months.length - 1 && sd / mean < 0.2 && isBilled(category) ? 'fixed'
      : active <= Math.ceil(months.length / 2) || Math.max(...months) > 2.5 * Math.max(med, 1) ? 'irregular'
      : 'flexible';
    // Without AI: fixed = the latest typical amount, flexible = the median, irregular = the average.
    const plain = mean < 500 ? 0
      : kind === 'fixed' ? roundUp(months.filter((c) => c > 0).at(-1) ?? med, 5)
      : kind === 'irregular' ? roundUp(mean, 10)
      : roundUp(med, 10);
    const spentNow = Math.max(0, ov?.pots.find((e) => e.category === category)?.net ?? 0);
    return {
      category, kind, group: groupOf(category, budgetGroups), months, median: Math.round(med), average: Math.round(mean),
      low: sorted[0] ?? 0, high: sorted.at(-1) ?? 0, plain, budget: budgets[category] ?? null, spentNow,
    };
  }).sort((a, b) => b.average - a.average);
}
// The last 6 finished budget months, oldest first.
const finishedMonths = (periods) => periods.filter((p) => p.end).slice(0, 6).reverse();

export function budget() {
  const config = loadConfig();
  const rule = BUDGET_RULES[config.budgetRule] ? config.budgetRule : '50-30-20';
  const periods = budgetPeriods();
  const finished = finishedMonths(periods);
  const current = periods.find((p) => p.end == null) ?? null;
  const ov = periods.length ? overview(periods[0].month) : null;
  const pots = budgetPots(config, finished, ov);

  const sv = savings();
  const { monthlyDeposit } = savingsMaths;
  const plannedSavings = sv.pots.filter((p) => p.plan?.mode !== 'off').reduce((s, p) => s + monthlyDeposit(p), 0);
  const { expectedMonthlyCents } = incomeSettings(config);
  const typicalIncome = income().suggestedExpectedCents;
  // What actually went to savings: the average of the finished months, accounts left out of the plan excluded.
  const savedAverage = sv.pots.filter((p) => p.plan?.mode !== 'off').reduce((s, p) => s + p.average, 0);
  const savedMonths = finished.map((f) => sv.pots.filter((p) => p.plan?.mode !== 'off').reduce((s, p) => s + (p.byMonth[f.month] ?? 0), 0));
  return {
    months: finished.map((p) => p.month),
    current,
    pots,
    rule,
    rules: BUDGET_RULES,
    savedAverage,
    savedMonths,
    income: expectedMonthlyCents ?? typicalIncome ?? 0,
    incomeIsExpected: expectedMonthlyCents != null,
    plannedSavings,
    funds: funds(),
    lookback: lookback(),
    yearlyCosts: yearlyCosts(config).filter((y) => y.category),
    room: spendingRoom(ov, pots), // the days to go and the amount per day, as on the Overview
  };
}

// A subscription's pot. One that's switched off keeps its name in the config, but counts as no pot.
const potOf = (config, sub) => (sub.category && !(config.offPots ?? []).includes(sub.category) ? sub.category : null);

// Your yearly and quarterly subscriptions, with the pot they're in and when they're next due.
function yearlyCosts(config) {
  return (config.subscriptions ?? []).filter((s) => s.every === 'year' || s.every === 'quarter').map((sub) => {
    const charges = chargesFor(sub, config.transferCategory);
    const last = charges[0] ?? null;
    return { name: sub.name, every: sub.every, category: potOf(config, sub) ?? last?.category ?? null, cents: sub.amountCents, date: nextOf(sub, charges) };
  });
}

// Sinking funds (`funds` in the config, per pot: { since, startCents, history }): pots that keep
// what's left over. Per fund: every month since it started, the balance now, and the yearly or quarterly
// subscriptions in it that are coming up, with whether the fund will hold enough by then.
export function funds() {
  const config = loadConfig();
  const { budgets = {} } = config;
  const all = Object.entries(config.funds ?? {}).filter(([c]) => config.categories.includes(c));
  if (!all.length) return [];
  const periods = budgetPeriods();
  const current = periods.find((p) => p.end == null) ?? null;
  const labels = periods.map((p) => p.month).reverse(); // oldest first
  const since = all.reduce((m, [, f]) => (f.since < m ? f.since : m), all[0][1].since);
  // From the fund's start, or 6 months back for the everyday spending, whichever is earlier.
  const sixBack = periods[Math.min(6, periods.length - 1)]?.start;
  const startOf = periods.find((p) => p.month === since)?.start ?? `${since}-01`;
  const from = sixBack && sixBack < startOf ? sixBack : startOf;
  const spent = new Map(); // category -> { month: net }
  // A fund started mid-month only takes what's spent from that day on (`startDate`).
  const counts = (r, m) => { const f = config.funds[r.category]; return !(m === f.since && f.startDate && r.booking_date < f.startDate); };
  const everyday = new Map(); // category -> { month: net }, everything, for the median month
  for (const r of db.prepare(`SELECT booking_date, category, home_cents AS amount_cents FROM transactions
                              WHERE booking_date BETWEEN ? AND ? AND category IN (${all.map(() => '?').join(',')}) AND home_cents IS NOT NULL`)
    .all(from, today(), ...all.map(([c]) => c))) {
    const m = periodOf(periods, r.booking_date);
    if (!m) continue;
    const e = everyday.get(r.category) ?? {};
    e[m] = (e[m] ?? 0) - r.amount_cents;
    everyday.set(r.category, e);
    if (!counts(r, m)) continue;
    const s = spent.get(r.category) ?? {};
    s[m] = (s[m] ?? 0) - r.amount_cents;
    spent.set(r.category, s);
  }
  const yearly = yearlyCosts(config);
  return all.map(([category, f]) => {
    const history = f.history?.length ? f.history : [{ from: f.since, cents: budgets[category] ?? 0 }];
    const months = runFund({ months: labels.filter((m) => m >= f.since), spent: spent.get(category) ?? {}, history, startCents: f.startCents ?? 0 });
    const now = months.at(-1) ?? { carried: f.startCents ?? 0, balance: f.startCents ?? 0 };
    // Everyday spending: the median of the last 6 finished months, so the big ones don't count.
    const before = labels.filter((m) => m < (current?.month ?? today().slice(0, 7))).slice(-6).map((m) => Math.max(0, everyday.get(category)?.[m] ?? 0));
    const upcoming = yearly.filter((s) => s.category === category && s.date && s.date >= today() && daysBetween(today(), s.date) <= 366)
      .sort((a, b) => a.date.localeCompare(b.date));
    return {
      category, since: f.since, startDate: f.startDate ?? null, startCents: f.startCents ?? 0, budget: budgetIn(history, current?.month ?? f.since),
      months, balance: now.balance, carried: now.carried,
      upcoming: current ? readiness({ balance: now.balance, budget: budgets[category] ?? 0, everyday: median(before) ?? 0, upcoming, payday: current.start, today: today() }) : [],
    };
  });
}

// Budget history: `budgetHistory` in the config keeps, per pot, [{ from: 'YYYY-MM', cents }], so last month
// is judged by the budget it had then. A fund keeps its own (`funds[c].history`). Without any, the budget now applies.
function budgetAt(config, category, month) {
  const history = config.funds?.[category]?.history?.length ? config.funds[category].history : config.budgetHistory?.[category];
  return history?.length ? budgetIn(history, month) : (config.budgets?.[category] ?? null);
}
// Sets a budget from this month on (null removes it), remembering what it was before.
function setBudget(config, category, cents, month) {
  const before = config.budgets?.[category] ?? null;
  config.budgets = { ...(config.budgets ?? {}) };
  if (cents == null) delete config.budgets[category]; else config.budgets[category] = cents;
  if (!month || before === cents) return;
  const all = { ...(config.budgetHistory ?? {}) };
  const history = all[category]?.length ? all[category].filter((h) => h.from !== month) : [{ from: '0000-00', cents: before }];
  history.push({ from: month, cents });
  all[category] = history;
  config.budgetHistory = all;
  const f = config.funds?.[category];
  if (f) f.history = [...(f.history ?? []).filter((h) => h.from !== month), { from: month, cents: cents ?? 0 }];
}

// The look back at last month, once it's over: per pot with a budget, what it had and what went out.
// Over: raise the budget or keep it as a target. Well under three months running: lower it. Funds don't go
// over (a big month comes out of the fund), so they show what they kept or paid. Decisions are remembered per
// month in insight_status (`lookback:<month>:<pot>`), and `lookback:<month>` once it's done.
export function lookback() {
  const config = loadConfig();
  const { incomeCategories = ['Income'], transferCategory } = config;
  const periods = budgetPeriods();
  const finished = periods.filter((p) => p.end).slice(0, 6).reverse(); // oldest first
  const last = finished.at(-1);
  if (!last || !Object.entries(config.budgets ?? {}).some(([c, cents]) => cents > 0 && config.categories.includes(c))) return null;
  const net = new Map(); // category -> { month: net }
  for (const r of db.prepare(`SELECT booking_date, category, home_cents AS amount_cents FROM transactions
                              WHERE booking_date BETWEEN ? AND ? AND category IS NOT NULL AND category IS NOT ? AND home_cents IS NOT NULL`)
    .all(finished[0].start, last.end, transferCategory ?? null)) {
    if (incomeCategories.includes(r.category)) continue;
    const m = periodOf(periods, r.booking_date);
    const n = net.get(r.category) ?? {};
    n[m] = (n[m] ?? 0) - r.amount_cents;
    net.set(r.category, n);
  }
  const decided = new Map(db.prepare("SELECT id, status FROM insight_status WHERE id LIKE ?").all(`lookback:${last.month}%`).map((r) => [r.id, r.status]));
  const fundRows = new Map(funds().map((f) => [f.category, f.months.find((m) => m.month === last.month)]));
  const pots = config.categories.filter((c) => !incomeCategories.includes(c) && c !== transferCategory).map((category) => {
    const budget = budgetAt(config, category, last.month);
    if (!(budget > 0)) return null;
    const months = finished.map((p) => ({ month: p.month, budget: budgetAt(config, category, p.month), spent: Math.max(0, net.get(category)?.[p.month] ?? 0) }));
    const spent = months.at(-1).spent;
    const now = config.budgets?.[category] ?? null;
    const base = { category, budget, spent, now, months, overCount: months.filter((m) => m.budget > 0 && m.spent > m.budget).length };
    const row = fundRows.get(category);
    if (row) return { ...base, spent: row.spent, status: 'fund', fund: { kept: row.putIn - row.spent, fromFund: row.fromFund, balance: row.balance } };
    // Over: raise only to what would have been enough in 2 of every 3 months, so one big month (a one-off)
    // doesn't push the budget up. Well under: every month at most 70% of it, and at least 3 months to go by
    // (an irregular pot, €0 most months and then a big one, never counts as well under).
    const sorted = months.map((m) => m.spent).sort((a, b) => a - b);
    const typical = sorted[Math.ceil(sorted.length * 2 / 3) - 1];
    const slack = months.length >= 3 && months.every((m) => m.spent <= budget * 0.7);
    const status = spent > budget ? 'over' : slack ? 'slack' : 'within';
    const target = status === 'over' ? (roundUp(typical, 10) > budget ? roundUp(typical, 10) : null)
      : status === 'slack' ? roundUp(Math.max(sorted.at(-1), 500), 10) : null;
    // Already changed since then (on the Budget page): nothing left to decide.
    const decision = decided.get(`lookback:${last.month}:${category}`) ?? (now !== budget ? 'changed' : null);
    return { ...base, status, suggestion: target != null && target !== now ? target : null, decision };
  }).filter(Boolean).sort((a, b) => (b.spent - b.budget) - (a.spent - a.budget));
  const t = overview(last.month).totals;
  return {
    month: last.month, start: last.start, end: last.end,
    done: decided.has(`lookback:${last.month}`),
    pots,
    open: pots.filter((e) => (e.status === 'over' || e.status === 'slack') && e.suggestion != null && !e.decision).length,
    totals: { income: t.income, spent: t.spent, saved: t.saved, left: t.left, kept: t.kept },
  };
}

// What the open tips could save in a year, without counting a pot twice (crept up and a big want).
// What acting on the open tips could save in a year. Fixed costs (needs: rent, energy, insurance) aren't
// counted: they're there to compare offers, not to cancel.
function potential(open) {
  const perPot = new Map();
  let other = 0;
  for (const i of open) {
    if (i.group === 'needs') continue;
    if (i.kind === 'creep' || i.kind === 'want') perPot.set(i.category, Math.max(perPot.get(i.category) ?? 0, i.yearlyCents));
    else if (i.kind !== 'duplicate') other += i.yearlyCents;
  }
  return other + [...perPot.values()].reduce((a, b) => a + b, 0);
}

// How the AI's prompts write money: the home currency's sign before a plain number ("€12.99", "CHF 12.99"),
// what its units are called, and where you live (Belgium when it was never chosen, as before).
export function aiMoney(config = loadConfig()) {
  const style = moneySettings(config);
  const sign = currencySign(style);
  return { sign: /\p{L}$/u.test(sign) ? `${sign} ` : sign, units: currencyUnit(style.currency, true), country: countryName(style.country) ?? 'Belgium' };
}

// A one-line, numbers-only description of a finding for the AI.
function insightFacts(i, euros, { sign: m } = aiMoney()) {
  if (i.kind === 'subscription') return `${m}${(i.amountCents / 100).toFixed(2)} every ${i.interval}, ${i.count} charges since ${i.firstDate}`;
  if (i.kind === 'price') return `went from ${m}${(i.fromCents / 100).toFixed(2)} to ${m}${(i.amountCents / 100).toFixed(2)} a ${i.interval} (${i.since})`;
  if (i.kind === 'creep') return `${m}${euros(i.earlierCents)} a month before, ${m}${euros(i.recentCents)} the last 3 months; most of the rise: ${i.drivers.map((d) => `${d.who} +${m}${euros(d.deltaCents)}/month`).join(', ')}`;
  if (i.kind === 'frequent') return `${i.count} payments in 90 days, ${m}${(i.averageCents / 100).toFixed(2)} on average, ${m}${euros(i.monthlyCents)} a month`;
  if (i.kind === 'duplicate') return `two payments of ${m}${(i.amountCents / 100).toFixed(2)} on ${i.dates.join(' and ')}`;
  if (i.kind === 'want') return `${m}${euros(i.monthlyCents)} a month on average (${Math.round(i.shareOfIncome * 100)}% of income); its share of the wants overspend is ${m}${euros(i.cutCents)} a month`;
  return '';
}

// Checks one savings plan from the UI; `name` is used in error messages.
function savingsPlanFrom(body, name) {
  const { mode } = body ?? {};
  if (!['fixed', 'average', 'off'].includes(mode)) throw new HttpError(400, `Pick a plan for ${name}`);
  const cents = (v) => (v == null || v === '' ? null : Math.round(Number(v)));
  const plan = { mode };
  if (mode === 'fixed') {
    plan.monthlyCents = cents(body.monthlyCents);
    if (!(plan.monthlyCents > 0)) throw new HttpError(400, `Type how much you put aside in ${name} a month`);
  }
  if (body.annualReturn != null) {
    plan.annualReturn = Number(body.annualReturn);
    if (!Number.isFinite(plan.annualReturn) || plan.annualReturn < -0.5 || plan.annualReturn > 0.5) throw new HttpError(400, `Expected return for ${name} must be between −50% and 50%`);
  }
  if (body.balanceCents != null && body.balanceCents !== '') {
    plan.balanceCents = cents(body.balanceCents);
    if (!Number.isFinite(plan.balanceCents) || plan.balanceCents < 0) throw new HttpError(400, `The balance of ${name} can’t be negative`);
    plan.balanceDate = /^\d{4}-\d{2}-\d{2}$/.test(body.balanceDate ?? '') ? body.balanceDate : today();
  }
  return plan;
}

// "Where could I cut?": the findings, with what you decided about each. A subscription you said you'd
// cancel is followed up: charged again since then, or gone (a win).
const insightAiCache = (globalThis.__budgetInsightAi ??= new Map()); // ids joined -> { ranked, summary }
export function insights({ skipSubscriptions = false } = {}) {
  const config = loadConfig();
  const { incomeCategories = ['Income'], transferCategory, budgetGroups = {} } = config;
  const rule = BUDGET_RULES[config.budgetRule] ? config.budgetRule : '50-30-20';
  const { expectedMonthlyCents } = incomeSettings(config);
  const incomeCents = expectedMonthlyCents ?? income().suggestedExpectedCents ?? 0;
  const found = findInsights({
    today: today(),
    periods: budgetPeriods(),
    transferCategory,
    isIncome: (c) => incomeCategories.includes(c),
    groupOf: (c) => groupOf(c, budgetGroups),
    income: incomeCents,
    wantShare: BUDGET_RULES[rule][1],
  });
  // Subscriptions you entered replace the ones found automatically for the same payments.
  if (!skipSubscriptions && (config.subscriptions ?? []).length) {
    const mine = subscriptions().list;
    const isMine = (f) => mine.some((s) => s.match && hasText(f.key.toLowerCase(), s.match)
      && (!s.byAmount || !f.byAmount || fitsSub(atPrice(s), { amount_cents: -f.amountCents, booking_date: f.lastDate })));
    for (let i = found.length - 1; i >= 0; i--) if ((found[i].kind === 'subscription' || found[i].kind === 'price') && isMine(found[i])) found.splice(i, 1);
    for (const s of mine) {
      if (s.late) continue;
      found.push({
        id: `subscription:mine:${s.id}`, kind: 'subscription', key: s.name, category: s.category ?? 'Subscriptions', group: groupOf(s.category ?? 'Subscriptions', budgetGroups),
        interval: s.every, amountCents: s.amountCents, count: s.count, firstDate: s.charges.at(-1)?.date ?? s.lastDate ?? today(), lastDate: s.lastDate, yearlyCents: s.yearlyCents, mine: true,
      });
    }
    found.sort((a, b) => b.yearlyCents - a.yearlyCents);
  }
  const statuses = new Map(db.prepare('SELECT id, status, at FROM insight_status').all().map((r) => [r.id, r]));
  for (const f of found) if (f.oldId && statuses.has(f.oldId)) f.id = f.oldId; // decided under the name it had then
  const lastCharge = db.prepare('SELECT max(booking_date) AS d FROM transactions WHERE amount_cents < 0 AND booking_date > ? AND (upper(counterparty) LIKE ? OR upper(description) LIKE ?)');
  const items = found.map((f) => {
    const st = statuses.get(f.id);
    const item = { ...f, status: st?.status ?? 'new', statusAt: st?.at ?? null };
    if (st?.status === 'cancelling') {
      const like = `%${f.key.toUpperCase()}%`;
      item.chargedSince = lastCharge.get(st.at, like, like).d;
    }
    return item;
  });
  // Subscriptions you were cancelling that no longer show up (they stopped) count as wins.
  const wins = [...statuses.values()].filter((st) => st.status === 'cancelling' && !found.some((f) => f.id === st.id))
    .map((st) => ({ id: st.id, key: st.id.split(':').slice(1).join(':'), since: st.at }));
  const open = items.filter((i) => i.status === 'new' || i.status === 'cancelling');
  const key = open.map((i) => i.id).sort().join('|');
  return {
    items,
    wins,
    income: incomeCents,
    rule,
    potentialCents: potential(open),
    ai: insightAiCache.get(key) ?? null,
  };
}

// ---------- subscriptions ----------
// Ones you enter yourself (`subscriptions` in the config), each linked to its payments by a bit of text that
// appears in them ("spotify"). From those payments: when it was last charged, for how much, and when the next
// one is due. Every amount is also shown per month and per year, whatever the interval.
const PER_YEAR = { week: 52, month: 12, quarter: 4, year: 1 };
const DAYS = { week: 7, month: 30.44, quarter: 91.3, year: 365.25 };
const subId = () => Math.random().toString(36).slice(2, 10);
const paymentsWith = (match, transferCategory) => (match ? db
  .prepare(`SELECT id, booking_date, amount_cents, currency, home_cents, counterparty, description, category FROM transactions
            WHERE home_cents < 0 AND booking_date <= ? AND category IS NOT ?
              AND instr(munto_lower(coalesce(counterparty, '') || ' ' || coalesce(description, '')), ?) > 0
            ORDER BY booking_date DESC`)
  .all(today(), transferCategory ?? null, match.toLowerCase()) : []);

// fitsSub (in categories.js): a payment fits a subscription by amount and day, for payers that carry many things.
export { fitsSub };
// For an amount that's already in your currency (a tip's, a suggestion's): the price you see, not the one
// typed in an earlier home currency.
const atPrice = (sub) => ({ ...sub, matchCents: null, matchCurrency: null });
// Linked by amount, a payment only counts when it's spaced like the interval (a yearly one can't come back
// two months later: that's something else at a similar price).
function chargesFor(sub, transferCategory) {
  const fits = paymentsWith(sub.match, transferCategory).filter((t) => hasText(textOf(t), sub.match.toLowerCase()) && fitsSub(sub, t));
  if (!sub.byAmount) return fits.slice(0, 24);
  const kept = [];
  for (const t of fits) if (!kept.length || daysBetween(t.booking_date, kept.at(-1).booking_date) >= DAYS[sub.every] * 0.7) kept.push(t);
  return kept.slice(0, 24);
}
const nextOf = (sub, charges) => nextCharge(charges.map((t) => t.booking_date), sub.every, sub.day);
const textOf = (t) => `${t.counterparty ?? ''} ${t.description ?? ''}`.toLowerCase();

// How long after its day a charge may still come. Until then its money is kept aside; after that it has missed a
// second one too, so it probably stopped.
const MAY_STILL_COME = { week: 14, month: 38, quarter: 45, year: 60 };
const hasStopped = (s, cancelling) => s.nextDate != null
  && (daysBetween(s.nextDate, today()) > MAY_STILL_COME[s.every] || (cancelling && s.nextDate < today()));

// The ones on your list, with their payments.
function recurringList(config) {
  const { transferCategory } = config;
  const cancelling = new Set(db.prepare("SELECT id FROM insight_status WHERE status = 'cancelling'").all().map((r) => r.id));
  return (config.subscriptions ?? []).map((sub) => {
    const charges = chargesFor(sub, transferCategory);
    const last = charges[0] ?? null;
    const nextDate = nextOf(sub, charges);
    const lastCents = last ? -last.home_cents : null;
    const differs = (paid, price) => Math.abs(paid - price) > Math.max(10, price * 0.01);
    // Linked by name to a payer that carries many things (PayPal): offer to keep only this amount.
    const amounts = new Set(charges.map((t) => t.home_cents));
    const sameAmount = charges.filter((t) => fitsSub({ ...sub, byAmount: true, day: null }, t));
    const mixed = !sub.byAmount && amounts.size > 3 && sameAmount.length
      ? { count: charges.length, low: Math.min(...charges.map((t) => -t.home_cents)), high: Math.max(...charges.map((t) => -t.home_cents)),
          day: sub.every === 'month' || sub.every === 'quarter' ? medianDay(sameAmount.map((t) => t.booking_date)) : null, matches: sameAmount.length }
      : null;
    return {
      ...sub,
      mixed,
      monthlyCents: Math.round((sub.amountCents * PER_YEAR[sub.every]) / 12),
      yearlyCents: sub.amountCents * PER_YEAR[sub.every],
      charges: charges.slice(0, 6).map((t) => ({ date: t.booking_date, cents: -t.home_cents })),
      count: charges.length,
      lastDate: last?.booking_date ?? null,
      lastCents,
      category: potOf(config, sub) ?? last?.category ?? null,
      nextDate,
      // What the next charge will take: the last one if that was more than you typed. Not for a payer of many
      // things, where the last one can be anything.
      nextCents: mixed ? sub.amountCents : Math.max(sub.amountCents, lastCents ?? 0),
      cancelling: cancelling.has(`subscription:mine:${sub.id}`),
      stopped: hasStopped({ ...sub, nextDate }, cancelling.has(`subscription:mine:${sub.id}`)),
      // The last charge differs from what you entered: a price change, or a different plan. In the currency you
      // typed it in, when that's the charge's own (not an earlier home currency's rate against today's).
      priceChanged: last != null && (sub.matchCurrency && last.currency === sub.matchCurrency
        ? differs(-last.amount_cents, sub.matchCents) : differs(lastCents, sub.amountCents)),
      // Overdue by more than a week (or a month, for yearly ones): maybe cancelled, or paid another way.
      late: nextDate != null && daysBetween(nextDate, today()) > (sub.every === 'year' ? 30 : 7),
    };
  }).sort((a, b) => b.yearlyCents - a.yearlyCents);
}

// What's still to be paid before the next payday (`next`, from nextPayday; that day itself not included, as its
// money pays for it): [{ id, name, category, cents, date, late }], soonest first. A weekly one counts as often as
// it's charged. One whose day has gone by is still to come, `late` after a week, until it has clearly stopped.
// When payday is late, nobody knows how long it takes: the coming week counts too.
const AHEAD = 7; // days
function stillDue(list, next) {
  const overdue = next.date <= today();
  const until = [next.latest, overdue ? addDays(today(), AHEAD + 1) : next.date].sort().at(-1);
  const due = [];
  for (const s of list) {
    if (!s.nextDate || s.stopped) continue;
    for (let date = s.nextDate; date < until; date = nextCharge([date], s.every, s.day)) {
      due.push({ id: s.id, name: s.name, category: s.category, cents: s.nextCents, date, late: daysBetween(date, today()) > AHEAD });
    }
  }
  return due.sort((a, b) => a.date.localeCompare(b.date));
}

// What's free to spend until the next payday (lib/spendable.js says how it's counted), for the open month's
// Overview (`ov`): null for a month that's over. `due` are the payments it takes off, and `likely` the ones that
// look like recurring costs but aren't on the list. What it leaves out is named: `undated`, how many recurring
// costs were never matched to a payment, so nobody knows when they're due, and `stopped`, the ones that haven't
// been charged for so long that they probably won't be. `costs`: how many there are on the list.
// `pots`: from budgetPots, for the amount per day.
export function spendingRoom(ov, pots = null) {
  if (!ov?.month || !ov.isCurrent) return null;
  const config = loadConfig();
  const { salary } = incomeSettings(config);
  const periods = budgetPeriods();
  const next = nextPayday(periods);
  const list = recurringList(config);
  const due = stillDue(list, next);
  const likely = stillDue(suggestionsFor(config, list).map(asCost), next);
  const room = spendable({
    today: today(),
    next,
    totals: ov.totals,
    expected: ov.expectedIncome,
    salaryIn: ov.period.payday || (salary.length ? ov.incomeFrom.some((f) => salary.includes(f.key)) : ov.totals.income > 0),
    due,
    likely,
    plans: featureSettings(config).savings ? ov.savings.filter((p) => p.planned) : [],
    funds: ov.pots.filter((e) => e.fund).map((e) => ({ category: e.category, ...e.fund })),
    pots: pots ?? budgetPots(config, finishedMonths(periods), ov),
  });
  return {
    ...room, due, likely, costs: list.length,
    undated: list.filter((s) => !s.nextDate).length,
    stopped: list.filter((s) => s.stopped && !s.cancelling).map((s) => ({ name: s.name, cents: s.amountCents, lastDate: s.lastDate })),
  };
}

// Payments that look like recurring costs and aren't on your list yet: [{ id, name, match, amountCents, every, day,
// category, lastDate, nextDate, byAmount }].
function suggestionsFor(config, list) {
  const style = moneySettings(config); // a suggestion's name carries its amount, the home way
  const covered = (t) => list.some((s) => s.match && hasText(textOf(t), s.match.toLowerCase()) && fitsSub(s, t));
  // "Not a subscription" hides a suggestion for good (the same as hiding it on Where to cut).
  const tips = insights({ skipSubscriptions: true }).items.filter((i) => i.kind === 'subscription');
  const found = tips.filter((i) => i.status !== 'hidden');
  const hidden = new Set(db.prepare("SELECT id FROM insight_status WHERE status = 'hidden'").all().map((r) => r.id));
  // A whole merchant you said no to doesn't come back through its pot below.
  for (const i of tips) if (i.status === 'hidden' && !i.byAmount) hidden.add(`subscription:match:${shortMatch(i.key)}`);
  const suggestions = [];
  const suggest = (key, x) => {
    const person = x.byAmount && !PLATFORM.test(key);
    const match = person ? key.toLowerCase() : shortMatch(key);
    const same = (s) => s.match && (hasText(key.toLowerCase(), s.match) || hasText(s.match, match));
    // A payer like PayPal can hold several: then each amount is its own suggestion.
    if (x.byAmount) {
      if (suggestions.some((y) => y.match === match && y.amountCents === x.amountCents)) return;
      if (list.some((s) => same(s) && (!s.byAmount || fitsSub(atPrice(s), { amount_cents: -x.amountCents, booking_date: x.lastDate })))) return;
    } else if (suggestions.some((y) => y.match === match) || list.some(same)) return;
    const name = tidyName(person ? key : match.toUpperCase());
    suggestions.push({ name: x.byAmount && !person ? `${name} ${fmtNumber(x.amountCents / 100, { minimumFractionDigits: 2 }, style)}` : name, match, ...x });
  };
  for (const i of found) suggest(i.key, { id: i.id, amountCents: i.amountCents, every: i.interval, category: i.category, lastDate: i.lastDate, byAmount: !!i.byAmount, day: i.day ?? null, nextDate: i.nextDate, cancelling: i.status === 'cancelling' });
  // Plus anything in the Subscriptions pot that isn't covered yet.
  const inPot = db.prepare(`SELECT booking_date, amount_cents, currency, home_cents, counterparty, description, category FROM transactions
                                 WHERE home_cents < 0 AND category = 'Subscriptions' AND booking_date >= ? ORDER BY booking_date DESC`)
    .all(addDays(today(), -120));
  for (const t of inPot) {
    const match = shortMatch(merchantKey(t));
    if (covered(t) || [match, shortMatch(storedKey(t))].some((m) => hidden.has(`subscription:match:${m}`)) || suggestions.some((y) => y.match === match)) continue;
    suggest(merchantKey(t), { id: `subscription:match:${match}`, amountCents: -t.home_cents, every: 'month', category: t.category, lastDate: t.booking_date, once: true });
  }

  return suggestions;
}
// One as if it were on the list. Seen only once, it isn't waited for past its day.
const asCost = (x) => {
  const nextDate = x.nextDate ?? nextCharge([x.lastDate], x.every, x.day);
  const s = { ...x, nextDate, nextCents: x.amountCents };
  return { ...s, stopped: hasStopped(s, x.cancelling) || (x.once && daysBetween(nextDate, today()) > AHEAD) };
};

export function subscriptions() {
  const config = loadConfig();
  const list = recurringList(config);
  const next = nextPayday(budgetPeriods()) ?? { date: addDays(today(), 30), latest: addDays(today(), 30), payday: false };
  const suggestions = suggestionsFor(config, list);
  return {
    list,
    monthlyCents: list.reduce((t, s) => t + s.monthlyCents, 0),
    yearlyCents: list.reduce((t, s) => t + s.yearlyCents, 0),
    upcoming: stillDue(list, next),
    nextPayday: next,
    suggestions: suggestions.slice(0, 8).map(({ nextDate, cancelling, once, ...x }) => x),
    today: today(),
  };
}

// Payments to link a subscription to: merchants whose name or description contains the text.
export function subscriptionSearch(q) {
  const text = String(q ?? '').trim().toLowerCase();
  if (text.length < 2) return [];
  const { transferCategory } = loadConfig();
  const groups = new Map();
  for (const t of paymentsWith(text, transferCategory).slice(0, 24).concat(db
    .prepare(`SELECT id, booking_date, amount_cents, home_cents, counterparty, description, category FROM transactions
              WHERE home_cents < 0 AND category IS NOT ? AND instr(munto_lower(coalesce(counterparty, '') || ' ' || coalesce(description, '')), ?) > 0
              ORDER BY booking_date DESC LIMIT 200`).all(transferCategory ?? null, text))) {
    const key = merchantKey(t);
    const g = groups.get(key) ?? { key, count: 0, lastDate: t.booking_date, lastCents: -t.home_cents, category: t.category, ids: new Set(), txs: [], byCents: new Map() };
    if (!g.ids.has(t.id)) {
      g.ids.add(t.id); g.txs.push(t); g.count += 1;
      const same = g.byCents.get(-t.home_cents) ?? [];
      same.push(t.booking_date);
      g.byCents.set(-t.home_cents, same);
    }
    groups.set(key, g);
  }
  // Amounts that come back (at least twice) with the day of the month they usually land on: for a payer
  // like PayPal, that's how you pick which of its payments is the subscription.
  const amountsOf = (byCents) => [...byCents].filter(([, dates]) => dates.length >= 2)
    .map(([cents, dates]) => ({ cents, count: dates.length, lastDate: dates[0], day: medianDay(dates) }))
    .sort((a, b) => b.count - a.count || b.lastDate.localeCompare(a.lastDate)).slice(0, 8);
  return [...groups.values()].map(({ ids, txs, byCents, ...g }) => ({
    ...g, name: tidyName(g.key), match: ruleText(g.key, txs) ?? text, varied: byCents.size > 3, amounts: byCents.size > 3 ? amountsOf(byCents) : [],
  }))
    .sort((a, b) => b.count - a.count).slice(0, 8);
}

// What a subscription would link to, while you fill in the form.
export function subscriptionPreview(q) {
  const sub = { match: String(q.get('match') ?? '').trim().toLowerCase(), amountCents: Number(q.get('amountCents')) || 0,
    every: q.get('every') || 'month', byAmount: q.get('byAmount') === '1', day: Number(q.get('day')) || null };
  if (!isRuleText(sub.match)) return { count: 0, charges: [] };
  const config = loadConfig();
  const saved = (config.subscriptions ?? []).find((s) => s.id && s.id === q.get('id'));
  const all = chargesFor({ ...sub, ...typedPrice(saved, sub) }, config.transferCategory);
  return { count: all.length, charges: all.slice(0, 6).map((t) => ({ date: t.booking_date, cents: -t.home_cents })) };
}

// A short bit of text that finds a merchant's payments: its first word ("streamly", "cloudco"), or the
// first two when the first is too short to be distinctive.
function shortMatch(key) {
  const words = key.toLowerCase().split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}.]+$/u, '').replace(/^[^\p{L}\p{N}]+/u, '')).filter(Boolean);
  const first = words[0] ?? key.toLowerCase();
  return first.length >= 4 && !/^(the|mol|sumup|www|bvba|nv)$/.test(first) ? first : words.slice(0, 2).join(' ');
}

const tidyName = (key) => (key === key.toUpperCase() ? key.toLowerCase().replace(/(^|[\s\-'/(.&])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : key);

// The price as typed in an earlier home currency (see currency.js) stays with a recurring cost as long as its
// price isn't changed.
const typedPrice = (saved, sub) => (saved?.matchCurrency && saved.amountCents === sub.amountCents
  ? { matchCents: saved.matchCents, matchCurrency: saved.matchCurrency } : {});

function subscriptionFrom(body) {
  const name = String(body.name ?? '').trim();
  if (name.length < 2) throw new HttpError(400, tr('Give it a name'));
  const amountCents = Math.round(Number(body.amountCents));
  if (!(amountCents > 0)) throw new HttpError(400, tr('Type what it costs'));
  if (!PER_YEAR[body.every]) throw new HttpError(400, tr('Pick how often it’s charged'));
  const match = String(body.match ?? '').trim().toLowerCase();
  if (match && !isRuleText(match)) throw new HttpError(400, tr('The text to find its payments needs at least 3 characters'));
  const day = Math.round(Number(body.day));
  if (body.day != null && body.day !== '' && !(day >= 1 && day <= 31)) throw new HttpError(400, tr('The day of the month is 1 to 31'));
  return { id: body.id || subId(), name, amountCents, every: body.every, match: match || null, category: body.category || null,
    byAmount: !!(match && body.byAmount), day: match && day >= 1 && day <= 31 ? day : null };
}

export function reviewGroups() {
  applyRules();
  return groupUncategorised().map(({ key, txs }) => ({
    key,
    match: ruleText(key, txs), // the text for its rule; null: no text is in all of them, so it's sorted by hand
    ids: txs.map((t) => t.id),
    count: txs.length,
    totalCents: txs.reduce((s, t) => s + (t.home_cents ?? 0), 0), // what counts; each example in its own currency
    ibans: [...new Set(txs.map((t) => t.counterparty_iban).filter(Boolean).map(normIban))],
    examples: txs.slice(0, 3).map((t) => ({
      id: t.id, date: t.booking_date, cents: t.amount_cents, currency: t.currency, counterparty: t.counterparty, description: t.description,
    })),
  }));
}

// Each account, with whether money moved to it is Saved (`saves`) and what of it doesn't count (`uncounted`: [{ currency, count, convertible }], see rates.js).
export function accounts() {
  const missing = uncounted();
  const saving = new Set(linkedAccounts(loadConfig()).filter((a) => a.saves).map((a) => a.uid));
  return db
    .prepare(`
      SELECT a.uid, a.bank, a.iban, a.name, a.currency, a.balance_cents, a.balance_home_cents, a.balance_date, a.last_synced,
             s.valid_until, (SELECT count(*) FROM transactions t WHERE t.account_uid = a.uid) AS tx_count
      FROM accounts a JOIN sessions s ON s.id = a.session_id
      ORDER BY a.uid LIKE 'sample-%', a.bank, a.name
    `)
    .all()
    .map((a) => ({ ...a, saves: saving.has(a.uid), uncounted: missing.filter((m) => m.account === a.uid).map(({ account, ...m }) => m) }));
}

// Runs one of the scripts (sync, seed) in a child process, so an error can't take down the UI.
// In the desktop app, process.execPath is Electron itself: ELECTRON_RUN_AS_NODE makes it run as plain Node.
function runScript(script, args = []) {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      // (.env only in a copy from source: the downloaded app keeps its settings in the data folder)
      [...(existsSync('.env') ? ['--env-file=.env'] : []), '--disable-warning=ExperimentalWarning', script, ...args],
      { timeout: 120_000, env: process.versions.electron ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env },
      (error, stdout, stderr) => resolve({ ok: !error, output: (stdout + stderr).trim() }),
    );
  });
}

// Is it the desktop app's own window asking? Its secret per run (lib/gate.js) makes sure of that. In the
// browser (npm run ui, npm start) there's none, so it could be anything on this computer: there an exported
// backup leaves the Enable Banking key out, and no passphrase or new cloud folder can be saved, since the copies
// to the folder have the key.
const fromApp = () => !!process.env.MUNTO_TOKEN;

// What the Settings page shows: is Enable Banking set up, is a bank connected, sample data, AI, income.
async function setupState() {
  const { enableBanking, hasOwnSetup, isConfigured } = await import('./settings.js');
  const { aiStatus } = await import('./ai.js');
  const eb = enableBanking();
  const ai = aiStatus();
  const config = loadConfig();
  return {
    enableBanking: { configured: isConfigured(eb), source: eb.source, appIdEnd: eb.appId ? eb.appId.slice(-6) : null, country: eb.country, redirectUrl: eb.redirectUrl, keyStore: eb.keyStore, keychain: ai.keychain,
      ownSetup: hasOwnSetup(), exportsKey: fromApp() },
    banks: db.prepare("SELECT DISTINCT bank FROM accounts WHERE uid NOT LIKE 'sample-%' ORDER BY bank").all().map((r) => r.bank),
    sample: db.prepare("SELECT count(*) AS n FROM accounts WHERE uid LIKE 'sample-%'").get().n > 0,
    transactions: db.prepare("SELECT count(*) AS n FROM transactions WHERE account_uid NOT LIKE 'sample-%'").get().n,
    ai: ai.configured,
    aiName: ai.provider === 'off' ? null : ai.name,
    aiProvider: ai.provider,
    aiChosen: ai.chosen,
    income: { expected: incomeSettings(config).expectedMonthlyCents, payers: (config.income?.salary ?? []).length },
    money: { ...moneySettings(config), currencyChange: changeSummary(config) },
    language: isLanguage(config.language) ? config.language : null, // null: never chosen (the pages are in English)
    uncategorised: uncategorisedCount(),
  };
}

// The setup guide (/welcome) opens by itself on a first start: no bank of your own, no sample data, and the
// guide wasn't finished or skipped before.
export async function needsWelcome() {
  const { loadSettings } = await import('./settings.js');
  return !loadSettings().welcome?.done && db.prepare('SELECT count(*) AS n FROM accounts').get().n === 0;
}

// Runs the same sync as `npm run sync`.
const runSync = () => runScript('src/sync.js');

// ---------- routing ----------

export async function api(method, path, query, body) {
  const route = `${method} ${path}`;
  if (route === 'GET /api/overview') return overview(query.get('month'));
  if (route === 'GET /api/transactions') return transactions(Object.fromEntries(query));
  if (route === 'GET /api/review') return { groups: reviewGroups() };
  if (route === 'GET /api/accounts') return { accounts: accounts() };
  if (route === 'GET /api/config') return appConfig();
  if (route === 'POST /api/sync') return runSync();

  // The Settings page.
  if (route === 'GET /api/setup') return setupState();
  // The setup guide was finished or skipped: it no longer opens by itself (Settings still links to it).
  if (route === 'POST /api/setup/welcome') {
    const { loadSettings, saveSettings } = await import('./settings.js');
    saveSettings({ ...loadSettings(), welcome: { done: true } });
    return { ok: true };
  }
  if (route === 'POST /api/setup/enable-banking') {
    const { checkEnableBanking, saveEnableBanking } = await import('./settings.js');
    let creds;
    try { creds = checkEnableBanking(body ?? {}); } catch (err) { throw new HttpError(400, err.message); }
    // Only saved when Enable Banking accepts them: signed with the key, it lists the banks for the country.
    try {
      const { testCredentials } = await import('./enablebanking.js');
      await testCredentials(creds);
    } catch (err) {
      throw new HttpError(400, tr('Enable Banking didn’t accept these. Check the application ID and that the key file belongs to that application. ({reason})', { reason: String(err.message).slice(0, 200) }));
    }
    saveEnableBanking(creds);
    return setupState();
  }
  // Choosing the AI (Settings → Sorting with AI). Keys are never sent back, only their last 4 characters.
  if (path === '/api/ai' || path.startsWith('/api/ai/')) {
    const ai = await import('./ai.js');
    const { loadSettings } = await import('./settings.js');
    // A key typed in now, or else the one saved for that provider (or set in the environment).
    const withSaved = (b) => {
      const s = loadSettings().ai ?? {};
      if (!Object.hasOwn(ai.PROVIDERS, b.provider)) throw new Error(tr('Unknown AI provider'));
      return { provider: b.provider, model: b.model || s.models?.[b.provider] || null, key: b.key || ai.savedKey(b.provider) || process.env[ai.ENV_KEYS[b.provider]] || null,
        ollamaUrl: ai.checkOllamaUrl(b.ollamaUrl || s.ollamaUrl || 'http://127.0.0.1:11434') };
    };
    try {
      if (route === 'GET /api/ai') return ai.aiStatus();
      if (route === 'POST /api/ai') { ai.saveAi(body ?? {}); return ai.aiStatus(); }
      if (route === 'POST /api/ai/models') { const b = withSaved(body ?? {}); return { models: await ai.listModels(b.provider, b.key, b.ollamaUrl) }; }
      if (route === 'POST /api/ai/test') { await ai.testAi(withSaved(body ?? {})); return { ok: true }; }
    } catch (err) {
      throw new HttpError(400, err.message);
    }
  }

  // Backups to take to another computer (Settings → Backups, and Restore in the setup guide): the passphrase,
  // the cloud folder, Export backup and Restore. The passphrase only ever comes in a request's body, and never
  // goes back out; the backup file goes both ways as base64.
  if (path === '/api/backup' || path.startsWith('/api/backup/')) {
    const cloud = await import('./cloud.js');
    const bundle = await import('./bundle.js');
    const typed = (p) => (typeof p === 'string' && p ? p : null);
    try {
      if (route === 'GET /api/backup') return cloud.backupStatus();
      if (route === 'POST /api/backup/passphrase') {
        // The copies to a cloud folder have the bank key and are locked with this passphrase, so only the desktop
        // app saves one. In the browser, Export backup asks for it each time.
        if (!fromApp()) throw new HttpError(400, tr('Save the passphrase in the Munto desktop app.'));
        cloud.savePassphrase(body?.passphrase);
        return cloud.backupStatus();
      }
      if (route === 'POST /api/backup/export') {
        const passphrase = typed(body?.passphrase) ?? cloud.savedPassphrase();
        if (!passphrase) throw new HttpError(400, tr('Type the backup passphrase'));
        const file = await bundle.makeBundle(passphrase, { bankKey: fromApp() });
        return { name: bundle.bundleName(), data: file.toString('base64') };
      }
      if (route === 'POST /api/backup/restore') {
        const data = body?.data;
        if (typeof data !== 'string' || !data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new HttpError(400, tr('Choose the backup file (.mbak) to restore'));
        const passphrase = typed(body?.passphrase) ?? cloud.savedPassphrase();
        if (!passphrase) throw new HttpError(400, tr('Type the passphrase this backup was made with'));
        const result = await bundle.restoreBundle(Buffer.from(data, 'base64'), passphrase, { bankSetup: body.bankSetup === true });
        startRates(); // amounts in other currencies in an older backup count once converted
        suggestionCache.clear();
        insightAiCache.clear();
        return { ok: true, app: result.app, safetyBackup: result.safetyBackup };
      }
      // The desktop app's folder picker; the browser can't set a folder.
      if (route === 'POST /api/backup/folder/choose') {
        if (typeof globalThis.__muntoApp?.chooseFolder !== 'function') throw new HttpError(400, tr('Choose the backup folder in the Munto desktop app.'));
        return { folder: (await globalThis.__muntoApp.chooseFolder()) ?? null };
      }
      if (route === 'POST /api/backup/folder') {
        const folder = body?.folder == null || body.folder === '' ? null : body.folder;
        if (folder != null && !fromApp()) throw new HttpError(400, tr('Choose the backup folder in the Munto desktop app.'));
        cloud.setCloudFolder(folder);
        if (folder != null) await cloud.copyToCloud(); // the first copy right away, so you see it works
        return cloud.backupStatus();
      }
      if (route === 'POST /api/backup/copy') {
        await cloud.copyToCloud();
        return cloud.backupStatus();
      }
    } catch (err) {
      if (err instanceof bundle.BundleError) throw new HttpError(400, err.message);
      throw err;
    }
  }

  // Updates: is there a newer version on GitHub, and (in the desktop app) update and restart.
  if (route === 'GET /api/update') {
    const { checkForUpdate } = await import('./updates.js');
    const { PROJECT } = await import('./paths.js');
    const info = await checkForUpdate(PROJECT);
    return { ...info, inApp: !!globalThis.__muntoApp };
  }
  if (route === 'POST /api/update') {
    if (!globalThis.__muntoApp) throw new HttpError(400, tr('In the browser, update with git pull and restart npm run ui.'));
    // Checked again here, not just by the button: only when there's an update and nothing of yours in the way.
    const { checkForUpdate } = await import('./updates.js');
    const { PROJECT } = await import('./paths.js');
    const info = await checkForUpdate(PROJECT);
    if (!info.canUpdate) throw new HttpError(409, info.reason ?? tr('There’s nothing to update.'));
    if (!globalThis.__muntoApp.startUpdate()) throw new HttpError(409, tr('An update is already running.'));
    return { ok: true };
  }

  if (route === 'POST /api/setup/sample') {
    const { hasOwnBank } = await import('./sample.js');
    if (!body?.remove && hasOwnBank()) throw new HttpError(409, tr('Sample data is only for before your own bank is linked.'));
    const result = await runScript('src/seed.js', body?.remove ? ['--remove'] : []);
    if (!result.ok) throw new HttpError(500, result.output.split('\n').at(-1) || tr('The sample data couldn’t be made'));
    return setupState();
  }
  // For the desktop app's menu-bar icon and notifications: how many transactions, how many to sort, and
  // when each bank's access ends.
  if (route === 'GET /api/app-status') {
    return {
      transactions: db.prepare('SELECT count(*) AS n FROM transactions').get().n,
      uncategorised: uncategorisedCount(),
      access: bankAccess(),
      lastSynced: lastSynced(),
    };
  }

  // Importing a bank's CSV export (Accounts → Import a CSV, see csvimport.js): look first, then save.
  if (route === 'POST /api/import/preview' || route === 'POST /api/import' || route === 'POST /api/import/remove') {
    const csv = await import('./csvimport.js');
    if (route === 'POST /api/import/preview') return csv.preview(String(body?.text ?? ''), body?.mapping ?? null);
    if (route === 'POST /api/import') return csv.importCsv({ text: String(body?.text ?? ''), mapping: body?.mapping ?? null, name: body?.name, bank: body?.bank });
    return csv.removeCsvAccount(String(body?.uid ?? ''));
  }

  // Linking a bank from the UI (see linking.js). Errors the person can act on come back as 400s.
  if (path.startsWith('/api/link/')) {
    const linking = await import('./linking.js');
    try {
      if (route === 'GET /api/link/banks') {
        // The end of your application id, so you open the right one in Enable Banking's control panel.
        const { appId } = (await import('./settings.js')).enableBanking();
        const app = appId ? `…${appId.slice(-6)}` : null;
        return { banks: await linking.banks(), app };
      }
      if (route === 'POST /api/link/start') return await linking.startLink(String(body?.bank ?? ''), { browser: !!body?.browser });
      if (route === 'POST /api/link/finish') return await linking.finishFromAddress(body?.callbackUrl);
      if (route === 'POST /api/link/closed') { linking.closeLink(String(body?.url ?? '')); return { ok: true }; }
      if (route === 'GET /api/link/status') return linking.linkStatus(query.get('state'));
    } catch (err) {
      if (err instanceof linking.LinkError) throw new HttpError(400, err.message);
      throw new HttpError(502, `Enable Banking: ${err.message}`);
    }
  }
  if (route === 'POST /api/features') return saveFeatures(body ?? {});
  // The language (Settings, and the first step of the setup guide). The pages show it after a refresh.
  if (route === 'POST /api/language') {
    const saved = saveLanguage(body?.language);
    suggestionCache.clear(); // the AI's reasons and tips were written in the language before
    insightAiCache.clear();
    return saved;
  }
  // The home currency and number style (Settings, and the setup guide). Validated in withMoneySettings; a new
  // currency with data converts it (currency.js), once `convert` says the warning was seen.
  if (route === 'POST /api/money') {
    const b = body ?? {};
    const before = moneySettings().currency;
    const money = await saveMoney(Object.fromEntries(['country', 'currency', 'locale'].filter((k) => k in b).map((k) => [k, b[k]])), { convert: b.convert === true });
    if (money.currency !== before) insightAiCache.clear(); // its texts have amounts in them
    return { ...money, currencyChange: changeSummary() };
  }

  if (route === 'GET /api/income') return income();

  if (route === 'POST /api/income/settings') {
    const changes = {};
    if ('paydayFromDay' in body) {
      const day = Number(body.paydayFromDay);
      if (!Number.isInteger(day) || day < 0 || day > 28) throw new HttpError(400, tr('Pick a day between 1 and 28'));
      changes.paydayFromDay = day;
    }
    if ('expectedMonthlyCents' in body) {
      const cents = body.expectedMonthlyCents == null ? null : Math.round(Number(body.expectedMonthlyCents));
      if (cents != null && !(cents > 0)) throw new HttpError(400, tr('Expected income must be more than {amount}', { amount: fmtWhole(0, undefined, moneySettings()) }));
      changes.expectedMonthlyCents = cents;
    }
    return saveIncomeSettings(changes);
  }

  // Salary (starts the month), other income, or not income (back into a pot).
  if (route === 'POST /api/income/source') {
    const { key, kind, category } = body;
    if (!key || !['salary', 'other', 'none'].includes(kind)) throw new HttpError(400, 'Missing payer or kind');
    const config = loadConfig();
    const { incomeCategories = ['Income'], transferCategory } = config;
    const txs = incomingFrom(key, transferCategory);
    if (txs.length === 0) throw new HttpError(404, `No payments from ${key}`);
    // Make the detected salary payer explicit before changing anything else.
    let { salary } = incomeSettings(config);
    if (salary.length === 0) {
      const detected = income().sources.find((s) => s.detected)?.key;
      if (detected) salary = [detected];
    }
    salary = salary.filter((k) => k !== key);
    if (kind === 'salary') salary.push(key);
    let rule = true;
    if (kind === 'none') {
      if (!category || incomeCategories.includes(category)) throw new HttpError(400, 'Pick the pot this money belongs in');
      rule = setIncomingCategory(key, txs, category);
    } else if (txs.some((t) => !incomeCategories.includes(t.category))) {
      rule = setIncomingCategory(key, txs, incomeCategories[0]);
    }
    saveIncomeSettings({ salary });
    return { ok: true, rule };
  }

  if (route === 'GET /api/savings') return savings();
  if (route === 'GET /api/budget') return budget();
  if (route === 'GET /api/insights') return insights();
  if (route === 'GET /api/subscriptions') return subscriptions();
  if (route === 'GET /api/subscriptions/search') return { results: subscriptionSearch(query.get('q')) };
  if (route === 'GET /api/subscriptions/preview') return subscriptionPreview(query);

  if (route === 'POST /api/subscriptions') {
    const sub = subscriptionFrom(body);
    const config = loadConfig();
    const list = config.subscriptions ?? [];
    const i = list.findIndex((x) => x.id === sub.id);
    // Not into a switched-off pot (one that already had it may keep it, so you can still change the amount).
    if (sub.category && (config.offPots ?? []).includes(sub.category) && list[i]?.category !== sub.category) {
      throw new HttpError(400, tr('{pot} is switched off. Switch it on under Pots first', { pot: trPot(sub.category) }));
    }
    const saved = i >= 0 ? { ...sub, ...typedPrice(list[i], sub) } : sub;
    if (i >= 0) list[i] = saved; else list.push(saved);
    config.subscriptions = list;
    saveConfig(config);
    applyRules(); // its payments go into its pot
    return saved;
  }

  const subMatch = path.match(/^\/api\/subscriptions\/([a-z0-9]+)$/);
  if (method === 'DELETE' && subMatch) {
    const config = loadConfig();
    config.subscriptions = (config.subscriptions ?? []).filter((x) => x.id !== subMatch[1]);
    saveConfig(config);
    applyRules();
    return { ok: true };
  }

  // Keep (it's worth it), hide, or "I'll cancel"; status null puts a tip back.
  if (route === 'POST /api/insights/status') {
    const id = String(body.id ?? '');
    if (!id) throw new HttpError(400, 'Missing tip');
    if (body.status == null) db.prepare('DELETE FROM insight_status WHERE id = ?').run(id);
    else if (['kept', 'hidden', 'cancelling'].includes(body.status)) {
      db.prepare('INSERT INTO insight_status (id, status, at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, at = excluded.at').run(id, body.status, today());
    } else throw new HttpError(400, 'Unknown status');
    return { ok: true };
  }

  // Claude ranks and phrases the open tips. Sent: merchant or pot names and amounts, no descriptions or IBANs.
  if (route === 'POST /api/insights/ai') {
    const { rankInsights, aiConfigured, aiMissingMessage } = await import('./suggest.js');
    if (!aiConfigured()) throw new HttpError(400, aiMissingMessage());
    const data = insights();
    const open = data.items.filter((i) => i.status === 'new' || i.status === 'cancelling');
    if (!open.length) return { ranked: [], summary: 'Nothing to look at right now.' };
    const euros = (c) => Math.round(c / 100);
    const money = aiMoney();
    try {
      const result = await rankInsights({
        money,
        incomeEuros: euros(data.income),
        rule: data.rule,
        findings: open.map((i) => ({
          id: i.id, kind: i.kind, name: i.kind === 'creep' || i.kind === 'want' ? i.category : i.key, pot: i.category, group: i.group,
          yearlyEuros: euros(i.yearlyCents),
          facts: insightFacts(i, euros, money),
        })),
      });
      insightAiCache.set(open.map((i) => i.id).sort().join('|'), result);
      return result;
    } catch (err) {
      throw new HttpError(502, `AI tips failed: ${err.message}`);
    }
  }

  // Save budgets: { budgets: { category: cents | null } }; null removes one.
  if (route === 'POST /api/budget') {
    const config = loadConfig();
    if (body.rule != null) {
      if (!BUDGET_RULES[body.rule]) throw new HttpError(400, 'Unknown budget rule');
      config.budgetRule = body.rule;
    }
    if (body.groups) {
      const groups = { ...(config.budgetGroups ?? {}) };
      for (const [category, group] of Object.entries(body.groups)) {
        if (!config.categories.includes(category) || !['needs', 'wants'].includes(group)) throw new HttpError(400, `Can’t make ${category} a ${group}`);
        groups[category] = group;
      }
      config.budgetGroups = groups;
    }
    // Each change counts from this month on, so earlier months keep the budget they had.
    const month = budgetPeriods().find((p) => p.end == null)?.month;
    for (const [category, value] of Object.entries(body.budgets ?? {})) {
      if (!config.categories.includes(category)) throw new HttpError(400, tr('There’s no pot called {pot}', { pot: trPot(String(category ?? '')) }));
      const cents = value == null ? null : Math.round(Number(value));
      if (cents != null && (!Number.isFinite(cents) || cents < 0)) throw new HttpError(400, `A budget for ${category} can’t be negative`);
      setBudget(config, category, cents, month);
    }
    saveConfig(config);
    return { budgets: config.budgets };
  }

  // The look back at last month: { month, category, action: 'raise' | 'lower' | 'keep', cents? }, or
  // { month, action: 'done' } to put the month away.
  if (route === 'POST /api/lookback') {
    const { month, category, action } = body ?? {};
    if (!/^\d{4}-\d{2}$/.test(month ?? '')) throw new HttpError(400, 'Which month?');
    const save = (id, status) => db.prepare('INSERT INTO insight_status (id, status, at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, at = excluded.at').run(id, status, today());
    if (action === 'done') { save(`lookback:${month}`, 'done'); return { ok: true }; }
    const config = loadConfig();
    if (!config.categories.includes(category)) throw new HttpError(400, tr('There’s no pot called {pot}', { pot: trPot(String(category ?? '')) }));
    if (action === 'raise' || action === 'lower') {
      const cents = Math.round(Number(body.cents));
      if (!(cents > 0)) throw new HttpError(400, `Type a budget for ${category}`);
      setBudget(config, category, cents, budgetPeriods().find((p) => p.end == null)?.month);
      saveConfig(config);
    } else if (action !== 'keep') throw new HttpError(400, 'Unknown choice');
    save(`lookback:${month}:${category}`, action === 'raise' ? 'raised' : action === 'lower' ? 'lowered' : 'kept');
    return { ok: true };
  }

  // Make a pot a fund, or change what was already set aside: { category, startCents, budgetCents? }.
  // { category, stop: true } turns it back into a normal pot.
  if (route === 'POST /api/funds') {
    const config = loadConfig();
    const { category } = body ?? {};
    if (!config.categories.includes(category)) throw new HttpError(400, tr('There’s no pot called {pot}', { pot: trPot(String(category ?? '')) }));
    const all = { ...(config.funds ?? {}) };
    if (body.stop) {
      delete all[category];
    } else {
      const month = budgetPeriods().find((p) => p.end == null)?.month;
      if (!month) throw new HttpError(400, 'Sync your transactions first');
      if (body.budgetCents != null) {
        const cents = Math.round(Number(body.budgetCents));
        if (!Number.isFinite(cents) || cents <= 0) throw new HttpError(400, `Type how much goes into ${category} a month`);
        setBudget(config, category, cents, month);
      }
      const budget = config.budgets?.[category] ?? 0;
      if (!(budget > 0)) throw new HttpError(400, `Give ${category} a monthly budget first: that's what goes into the fund`);
      const startCents = body.startCents == null || body.startCents === '' ? 0 : Math.round(Number(body.startCents));
      if (!Number.isFinite(startCents)) throw new HttpError(400, 'Type what you already set aside, or leave it empty');
      const f = all[category];
      all[category] = f
        ? { ...f, startCents, history: body.budgetCents != null ? [...(f.history ?? []).filter((h) => h.from !== month), { from: month, cents: budget }] : f.history }
        : { since: month, startDate: today(), startCents, history: [{ from: month, cents: budget }] };
    }
    config.funds = all;
    saveConfig(config);
    return { funds: funds() };
  }

  // Ask Claude for a budget. Only the monthly totals per pot are sent, never transactions.
  if (route === 'POST /api/budget/suggest') {
    const { suggestBudget, aiConfigured, aiMissingMessage } = await import('./suggest.js');
    if (!aiConfigured()) throw new HttpError(400, aiMissingMessage());
    const b = budget();
    const euros = (c) => Math.round(c / 100);
    try {
      const groups = body.groups ?? {};
      const [needs, wants, save] = BUDGET_RULES[body.rule] ?? BUDGET_RULES[b.rule];
      const result = await suggestBudget({
        pots: b.pots.map((e) => ({ category: e.category, kind: e.kind, group: groups[e.category] ?? e.group, months: e.months.map(euros) })),
        incomeEuros: euros(b.income),
        savingsEuros: euros(b.plannedSavings),
        rule: { needs, wants, savings: save },
        money: aiMoney(),
      });
      return { budgets: Object.fromEntries(result.budgets.map((x) => [x.category, { cents: x.euros * 100, reason: x.reason }])), summary: result.summary };
    } catch (err) {
      throw new HttpError(502, `Budget suggestion failed: ${err.message}`);
    }
  }

  // Save the plans of several savings accounts at once: { plans: { key: { mode, monthlyCents, annualReturn,
  // balanceCents, balanceDate } } }. Mode "off" leaves an account out of the plan and the projection.
  if (route === 'POST /api/savings/plans') {
    if (!body.plans || typeof body.plans !== 'object') throw new HttpError(400, 'Nothing to save');
    const config = loadConfig();
    const ownNames = config.ownAccountNames ?? {};
    const next = { ...(config.savingsPlan ?? {}) };
    for (const [key, input] of Object.entries(body.plans)) next[key] = savingsPlanFrom(input, ownNames[key] ?? key);
    config.savingsPlan = next;
    saveConfig(config);
    return { savingsPlan: next };
  }

  // Savings goals: { name, targetCents, byDate?, accounts? (keys; empty = all accounts in the plan) }.
  if (route === 'POST /api/savings/goals') {
    const name = String(body.name ?? '').trim();
    if (name.length < 2) throw new HttpError(400, 'Give the goal a name');
    const targetCents = Math.round(Number(body.targetCents));
    if (!(targetCents > 0)) throw new HttpError(400, 'Type how much you want to have');
    const byDate = /^\d{4}-\d{2}(-\d{2})?$/.test(body.byDate ?? '') ? body.byDate.slice(0, 7) : null;
    if (byDate && byDate <= today().slice(0, 7)) throw new HttpError(400, 'Pick a month in the future');
    const goal = { id: body.id || subId(), name, targetCents, byDate, accounts: Array.isArray(body.accounts) ? body.accounts.map(String) : [] };
    const config = loadConfig();
    const goals = config.savingsGoals ?? [];
    const i = goals.findIndex((g) => g.id === goal.id);
    if (i >= 0) goals[i] = goal; else goals.push(goal);
    config.savingsGoals = goals;
    saveConfig(config);
    return goal;
  }
  const goalMatch = path.match(/^\/api\/savings\/goals\/([a-z0-9]+)$/);
  if (method === 'DELETE' && goalMatch) {
    const config = loadConfig();
    config.savingsGoals = (config.savingsGoals ?? []).filter((g) => g.id !== goalMatch[1]);
    saveConfig(config);
    return { ok: true };
  }

  if (route === 'POST /api/income/one-off') {
    const result = db.prepare('UPDATE transactions SET one_off = ? WHERE id = ? AND amount_cents > 0').run(body.oneOff ? 1 : 0, String(body.id ?? ''));
    if (result.changes === 0) throw new HttpError(404, 'No such payment');
    return { ok: true };
  }

  // The Pots page. Names go in the body: they can hold "&" and spaces. Every change can make a pot or
  // a payment's pot disappear, so the AI's suggestions and tips are asked again.
  if (path === '/api/pots' || path.startsWith('/api/pots/')) {
    const pots = await import('./pots.js');
    const name = String(body?.name ?? '');
    if (route === 'GET /api/pots') return pots.listPots({ payees: query.get('payees') === '1' });
    if (route === 'POST /api/pots/preview') return pots.preview(body ?? {});
    if (route === 'POST /api/pots/impact') return pots.impact(name, String(body?.action ?? ''));
    // The setup guide: several pots at once, { changes: [{ name, on }] }. All are checked before any changes.
    if (route === 'POST /api/pots/switches/impact') return pots.switchesImpact(body?.changes);
    const change = {
      'POST /api/pots': () => pots.createPot(body ?? {}),
      'POST /api/pots/update': () => pots.updatePot(body ?? {}),
      'POST /api/pots/switch': () => pots.switchPot(name, body?.on === true),
      'POST /api/pots/switches': () => pots.switchPots(body?.changes),
      'POST /api/pots/delete': () => pots.deletePot(name),
    }[route];
    if (change) {
      const result = change();
      suggestionCache.clear();
      insightAiCache.clear();
      return result;
    }
  }

  if (route === 'POST /api/categories') {
    const name = String(body.name ?? '').trim();
    if (name.length < 2) throw new HttpError(400, tr('A pot’s name needs 2 to 80 characters'));
    addCategory(name);
    return loadConfig();
  }

  if (route === 'POST /api/rules') {
    const text = String(body.match ?? '').trim();
    if (!rulePattern(text)) throw new HttpError(400, tr('A rule needs at least {n} characters', { n: 3 }));
    if (!body.category) throw new HttpError(400, tr('Pick a pot'));
    const amountCents = body.amountCents == null ? null : Number(body.amountCents);
    if (amountCents != null && !(Number.isInteger(amountCents) && amountCents > 0)) throw new HttpError(400, `The amount should be more than ${fmtTight(0, {}, moneySettings())}`);
    addRule(text, body.category, { amountCents });
    return loadConfig();
  }

  const ruleMatch = path.match(/^\/api\/rules\/(\d+)$/);
  if (method === 'DELETE' && ruleMatch) {
    deleteRule(Number(ruleMatch[1]));
    return loadConfig();
  }

  // Undo a delete: the rule goes back where it was, since the first match wins.
  if (route === 'POST /api/rules/restore') {
    const { index, rule } = body;
    if (!rule || typeof rule.match !== 'string' || typeof rule.category !== 'string' || !Number.isInteger(index) || index < 0) {
      throw new HttpError(400, 'Nothing to put back');
    }
    restoreRule(index, rule);
    return loadConfig();
  }

  // Set (or clear, with category: null) the category of specific transactions by hand.
  if (route === 'POST /api/transactions/category') {
    if (!Array.isArray(body.ids) || body.ids.length === 0) throw new HttpError(400, 'No transactions given');
    setManualCategory(body.ids, body.category ?? null);
    return { ok: true };
  }

  // The side panel: transactions in full, by id (POST, as a merchant on Unsorted can have many).
  if (route === 'POST /api/transactions/details') {
    const { ids } = body;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 5000 || !ids.every((id) => typeof id === 'string')) throw new HttpError(400, 'No transactions given');
    return { transactions: transactionDetails(ids) };
  }

  // Review: categorise a merchant group as a rule, by hand, or as transfers to your own accounts. With
  // orManual, a rule whose text isn't in every transaction sorts them by hand instead. Returns what it
  // did as `undo`, which POST /api/review/undo takes back.
  if (route === 'POST /api/review') {
    const { ids, category, match, orManual } = body;
    let { mode } = body;
    if (!Array.isArray(ids) || ids.length === 0 || !category) throw new HttpError(400, tr('Pick a pot'));
    const getTx = db.prepare('SELECT * FROM transactions WHERE id = ?');
    const txs = ids.map((id) => getTx.get(id)).filter(Boolean);
    if (mode === 'own') {
      const ibans = [...new Set(txs.map((t) => t.counterparty_iban).filter(Boolean))];
      if (ibans.length === 0) throw new HttpError(400, 'These transactions have no IBAN');
      addOwnIbans(ibans);
      return { ok: true, mode, undo: { mode, ibans } };
    }
    if (mode === 'rule' && !matchesAll(String(match ?? ''), txs)) {
      if (!orManual) throw new HttpError(400, tr('“{text}” isn’t in all of these transactions', { text: String(match ?? '') }));
      mode = 'manual';
    }
    if (mode === 'rule') {
      addRule(match, category);
      return { ok: true, mode, undo: { mode, match: rulePattern(match), category } };
    }
    setManualCategory(ids, category);
    return { ok: true, mode: 'manual', undo: { mode: 'manual', ids } };
  }

  // Takes back one sort from Unsorted: the rule it added (its last copy), the hand-sorted category, or
  // the IBANs it marked as your own.
  if (route === 'POST /api/review/undo') {
    const { mode, match, category, ids, ibans } = body;
    const texts = (list) => Array.isArray(list) && list.length > 0 && list.every((x) => typeof x === 'string');
    if (mode === 'rule' && typeof match === 'string' && typeof category === 'string') {
      const index = loadConfig().rules.findLastIndex((r) => r.match === match && r.category === category && r.amountCents == null);
      if (index >= 0) deleteRule(index);
    } else if (mode === 'own' && texts(ibans)) {
      removeOwnIbans(ibans);
    } else if (mode === 'manual' && texts(ids)) {
      setManualCategory(ids, null);
    } else {
      throw new HttpError(400, 'Nothing to undo');
    }
    return { ok: true };
  }

  // Accept several review groups at once (e.g. "Accept all AI suggestions"). Each group becomes a rule
  // when its merchant name appears in all its transactions, and is categorised by hand otherwise.
  if (route === 'POST /api/review/bulk') {
    if (!Array.isArray(body.items) || body.items.length === 0) throw new HttpError(400, 'Nothing to save');
    const getTx = db.prepare('SELECT * FROM transactions WHERE id = ?');
    const config = loadConfig();
    let rules = 0;
    for (const { key, ids, category } of body.items) {
      if (!category || !Array.isArray(ids) || ids.length === 0) continue;
      if (!config.categories.includes(category)) throw new HttpError(400, tr('There’s no pot called {pot}', { pot: trPot(category) }));
      const txs = ids.map((id) => getTx.get(id)).filter(Boolean);
      const match = ruleText(String(key ?? ''), txs);
      if (match) {
        config.rules.push({ match: rulePattern(match), category });
        rules++;
      } else {
        setManualCategory(ids, category);
      }
    }
    saveConfig(config);
    applyRules();
    return { ok: true, rules, saved: body.items.length };
  }

  if (route === 'POST /api/suggest') {
    const { suggestCategories, suggestionInput, aiConfigured, aiMissingMessage } = await import('./suggest.js');
    if (!aiConfigured()) throw new HttpError(400, aiMissingMessage());
    // Only ask about merchants we haven't asked about yet this run, so revisiting the page costs nothing.
    const groups = groupUncategorised();
    const missing = groups.filter((g) => !suggestionCache.has(g.key));
    try {
      if (missing.length) {
        const { aiSettings } = await import('./ai.js');
        const { potDescriptions } = await import('./pots.js');
        const config = loadConfig();
        const fresh = await suggestCategories(suggestionInput(missing, { amounts: aiSettings().sendAmounts }), config.categories, potDescriptions(config));
        for (const [key, value] of fresh) suggestionCache.set(key, value);
      }
      const suggestions = Object.fromEntries(groups.filter((g) => suggestionCache.has(g.key)).map((g) => [g.key, suggestionCache.get(g.key)]));
      return { suggestions };
    } catch (err) {
      throw new HttpError(502, `AI suggestions failed: ${err.message}`);
    }
  }

  throw new HttpError(404, `No route for ${route}`);
}

// Config plus what the UI needs to know about the machine (is Claude Code installed?).
export async function appConfig() {
  const { aiConfigured, aiName } = await import('./suggest.js');
  const { aiSettings, aiStatus } = await import('./ai.js');
  const ai = aiSettings();
  const sentTo = aiStatus().providers.find((p) => p.id === ai.provider)?.sentTo ?? null;
  const config = loadConfig();
  return { ...config, ...moneySettings(config), language: languageOf(config), features: featureSettings(config), aiConfigured: aiConfigured(), aiName: aiName(), aiAuto: ai.auto, aiSendsAmounts: ai.sendAmounts, aiSentTo: sentTo };
}

// Each bank of your own and when its access ends (its earliest consent), soonest first. Not the sample data,
// and not accounts imported from a CSV (no access to end).
export const bankAccess = () => db.prepare(`SELECT a.bank, min(s.valid_until) AS until FROM accounts a JOIN sessions s ON s.id = a.session_id
  WHERE s.id != ? AND a.uid NOT LIKE 'csv-%' GROUP BY a.bank ORDER BY until`).all(SAMPLE_SESSION);
export const lastSynced = () => db.prepare('SELECT max(last_synced) AS t FROM accounts').get().t;
export const uncategorisedCount = () => db.prepare('SELECT count(*) AS n FROM transactions WHERE category IS NULL').get().n;
// Transactions in another currency that aren't in the totals: no rate for them (yet).
export const uncountedCount = () => uncounted().reduce((n, r) => n + r.count, 0);
