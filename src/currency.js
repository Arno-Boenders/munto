// A new home currency once there's data (ROADMAP §5c step 3). The totals are worked out again from what the
// banks sent, each amount at the ECB's rate of its day (rates.js); the amounts you typed (budgets and their
// history, funds, the savings plan, goals, expected income, recurring costs) are converted once, at the latest
// rate. Budgets, goals, savings plan amounts and expected income are rounded to whole units; a recurring cost's
// price and a balance you recorded stay exact. An amount that finds payments (a rule's "only €9,99", a
// recurring cost's price) keeps the currency it was typed in, so it keeps finding them.
//
// Changing back to the previous currency puts back every typed amount you haven't changed since: the change
// keeps, per amount, what it was and what it became (`currencyChange` in the config).
//
// All or nothing. The rates are downloaded first; without them nothing changes. Then, holding the database's
// write lock from the first read to the last write: a backup, the new totals, the rules and the new config, in
// one transaction. The config goes into the database's journal in that same transaction, and to its file right
// after, so Munto stopping in between still ends with both changed (db.js finishes it on the next start). A
// sync running at the same moment waits for the lock and then sees the new currency (rates.js, wallets.js,
// categories.js read it holding the lock too).
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { db, settleJournal } from './db.js';
import { backup } from './backup.js';
import { configPath, privateFile } from './paths.js';
import { loadConfig, moneySettings, saveConfig, withMoneySettings, writeRules } from './categories.js';
import { ECB_HISTORY, ECB_RECENT, fetchRates, latestFactor, rehome } from './rates.js';
import { tr } from './i18n.js';

const fail = (status, message) => { throw Object.assign(new Error(message), { status, expose: true }); };
const isRecord = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

// Every amount you typed, in the home currency: [{ key, cents, set(cents), whole, history?, typed? }]. `key` names it
// for changing back; `whole`: rounded to whole units when converted; `history`: a budget's earlier months
// (not counted separately in the warning); `typed`: a recurring cost's price as typed, [currency, cents].
// Switched-off pots keep theirs, so they're here too.
export function typedAmounts(config) {
  const out = [];
  const add = (key, obj, field, whole, extra = {}) => {
    if (isRecord(obj) && Number.isSafeInteger(obj[field])) out.push({ key: JSON.stringify(key), cents: obj[field], set: (c) => { obj[field] = c; }, whole, ...extra });
  };
  const each = (x) => (isRecord(x) ? Object.entries(x) : []);
  const list = (x) => (Array.isArray(x) ? x : []);
  for (const [pot] of each(config.budgets)) add(['budgets', pot], config.budgets, pot, true);
  for (const [pot, history] of each(config.budgetHistory)) for (const h of list(history)) add(['budgetHistory', pot, h?.from], h, 'cents', true, { history: true });
  for (const [pot, f] of each(config.funds)) {
    add(['funds', pot, 'startCents'], f, 'startCents', false);
    add(['funds', pot, 'pausedCents'], f, 'pausedCents', false); // what a switched-off pot's fund keeps
    for (const h of list(f?.history)) add(['funds', pot, 'history', h?.from], h, 'cents', true, { history: true });
  }
  for (const [account, plan] of each(config.savingsPlan)) {
    add(['savingsPlan', account, 'monthlyCents'], plan, 'monthlyCents', true);
    add(['savingsPlan', account, 'balanceCents'], plan, 'balanceCents', false);
  }
  for (const g of list(config.savingsGoals)) add(['savingsGoals', g?.id, 'targetCents'], g, 'targetCents', true);
  add(['income', 'expectedMonthlyCents'], config.income, 'expectedMonthlyCents', true);
  for (const s of list(config.subscriptions)) {
    add(['subscriptions', s?.id, 'amountCents'], s, 'amountCents', false, s?.matchCurrency ? { typed: [s.matchCurrency, s.matchCents] } : {});
  }
  return out;
}

// What a new currency changes, for the warning: { amounts, transactions, rules } (`rules`: those with an amount,
// which keep their currency). null when there's nothing to convert: then it's only a setting, as it always was.
export function changeSummary(config = loadConfig()) {
  const typed = typedAmounts(config);
  const transactions = db.prepare('SELECT count(*) AS n FROM transactions').get().n;
  const rules = (config.rules ?? []).filter((r) => r.amountCents != null).length;
  return typed.length || transactions || rules ? { amounts: typed.filter((a) => !a.history).length, transactions, rules } : null;
}

// The typed amounts in `config` (changed in place) from `from` into `to`, of which one `from` buys `factor`.
// One that's still what the last change made of it, when that change was from `to`, gets back what it was.
export function convertAmounts(config, from, to, factor) {
  const last = config.currencyChange;
  const back = isRecord(last) && last.from === to && last.to === from && isRecord(last.amounts) ? last.amounts : {};
  const subscriptions = Array.isArray(config.subscriptions) ? config.subscriptions.filter(isRecord) : [];
  // A recurring cost keeps its price as typed, to find its payments by (fitsSub) …
  for (const s of subscriptions) if (!s.matchCurrency && Number.isSafeInteger(s.amountCents)) Object.assign(s, { matchCents: s.amountCents, matchCurrency: from });
  const amounts = {};
  for (const a of typedAmounts(config)) {
    const was = Object.hasOwn(back, a.key) ? back[a.key] : null;
    const cents = a.typed?.[0] === to && Number.isSafeInteger(a.typed[1]) ? a.typed[1] // … and in that currency, it's the price again
      : Array.isArray(was) && was[1] === a.cents && Number.isSafeInteger(was[0]) ? was[0]
      : a.whole ? Math.round((a.cents * factor) / 100) * 100
      : Math.round(a.cents * factor);
    amounts[a.key] = [a.cents, cents];
    a.set(cents);
  }
  for (const s of subscriptions) if (s.matchCurrency === to) { delete s.matchCents; delete s.matchCurrency; }
  // A rule's amount is never converted: it says which currency it's in, unless that's the home one.
  for (const r of Array.isArray(config.rules) ? config.rules : []) {
    if (r?.amountCents == null) continue;
    if (!r.currency) r.currency = from;
    else if (r.currency === to) delete r.currency;
  }
  config.currencyChange = { from, to, amounts };
  return config;
}

// Saves a choice from Settings or the setup guide: { country?, currency?, locale? }. A new currency with data to
// convert needs `convert` (the person saw the warning) and the ECB's rates. Returns the settings now.
export async function saveMoney(changes, { convert = false } = {}) {
  const config = loadConfig();
  const { now, next } = withMoneySettings(config, changes);
  const summary = next.currency !== now.currency ? changeSummary(config) : null;
  if (!summary) {
    saveConfig(config);
    return moneySettings(config);
  }
  if (!convert) fail(409, tr('A new currency converts your amounts: confirm it first'));
  try {
    // The whole history when there are transactions to work out again (it ends with the latest day).
    await fetchRates(summary.transactions ? ECB_HISTORY : ECB_RECENT);
  } catch (err) {
    fail(502, tr('Munto couldn’t get the exchange rates from the European Central Bank, so nothing changed ({reason})', { reason: err.message }));
  }
  change(now.currency, changes);
  return moneySettings();
}

function change(from, changes) {
  const path = configPath();
  const tmp = `${path}.changing-${process.pid}`;
  db.exec('BEGIN IMMEDIATE');
  try {
    settleJournal();
    // Read again inside the lock: something may have changed while the rates came in.
    const config = loadConfig();
    const before = readFileSync(path, 'utf8');
    const { now, next } = withMoneySettings(config, changes);
    if (now.currency !== from) fail(409, tr('The currency changed in the meantime. Look again, and save once more'));
    const factor = latestFactor(from, next.currency);
    if (!factor) fail(502, tr('The European Central Bank has no recent rate for {from} and {to}, so nothing changed', { from, to: next.currency }));
    backup('currency');
    rehome(from, next.currency);
    convertAmounts(config, from, next.currency, factor);
    writeRules(config);
    const content = JSON.stringify(config, null, 2) + '\n';
    db.prepare("INSERT OR REPLACE INTO journal (file, before, content) VALUES ('categories.json', ?, ?)").run(before, content);
    writeFileSync(tmp, content, { mode: 0o600 }); // so all that's left after the commit is a rename
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* not in a transaction any more */ }
    try { rmSync(tmp, { force: true }); } catch { /* not a file of ours */ }
    throw err;
  }
  // The database has it: now the file. Should Munto stop before it, db.js writes it on the next start.
  privateFile(tmp);
  renameSync(tmp, path);
  // Left behind (another process holding the lock too long), it's harmless: the file isn't what it was before.
  try { db.prepare("DELETE FROM journal WHERE file = 'categories.json'").run(); } catch { /* see above */ }
}
