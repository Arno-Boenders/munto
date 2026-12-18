// Amounts in other currencies (ROADMAP §5c step 2): a payment in dollars, a PayPal balance in pounds. Every
// transaction keeps what the bank sent (`amount_cents`, `currency`); `home_cents` is what it is in your home
// currency, and only those count in totals, budgets and charts. NULL means not counted (yet).
//
// Other currencies go through the euro at the European Central Bank's reference rate of the booking date (on
// a weekend or holiday, the last rate before it). The rates come from the ECB's own file, downloaded only when
// an amount in another currency is waiting for one (or for a new home currency, currency.js). The request
// sends nothing about you; a failed download leaves those amounts uncounted until the next try, and never
// stops a sync or an import.
import { db, settleJournal } from './db.js';
import { applyRules, moneySettings } from './categories.js';
import { loadAppState, saveAppState } from './reminders.js';
import { isCurrency } from '../lib/money.js';

export const ECB_HISTORY = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml'; // every day since 1999
export const ECB_RECENT = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml'; // the last 90 days
const MAX_BYTES = 20_000_000; // the full history is about 8 MB; anything far bigger isn't the ECB's file
const TIMEOUT_MS = 30_000;
const RETRY_MS = 60 * 60_000; // outside a sync, one try an hour at most
const STALE_DAYS = 7; // the last rate before a date counts for it up to a week back (Christmas, Easter)
const DATE = "booking_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'";

// Tests swap in a fake fetch; under `node --test` nothing goes out unless they do.
let request = process.env.NODE_TEST_CONTEXT ? async () => { throw new Error('no network in tests'); } : (...args) => fetch(...args);
export const useFetch = (f) => { request = f; };

const today = () => process.env.BUDGET_TODAY || new Date().toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const isDay = (iso) => !Number.isNaN(Date.parse(iso + 'T00:00:00Z')) && new Date(iso + 'T00:00:00Z').toISOString().slice(0, 10) === iso;
// Is there a working day after `latest`, up to `day`? Then the ECB may still publish a rate for that day (it
// publishes Monday to Friday), so an amount booked on it waits for that.
function workingDayAfter(latest, day) {
  for (let d = addDays(latest, 1); d <= day; d = addDays(d, 1)) if (new Date(d + 'T00:00:00Z').getUTCDay() % 6 !== 0) return true;
  return false;
}
const latestRate = () => db.prepare('SELECT max(date) AS d FROM rates').get().d;

// How much of `currency` one euro bought on `day`, or on the last day before it with a rate; null without one.
function rates() {
  const find = db.prepare('SELECT per_eur FROM rates WHERE currency = ? AND date <= ? AND date >= ? ORDER BY date DESC LIMIT 1');
  const seen = new Map();
  return (currency, day) => {
    if (currency === 'EUR') return 1;
    const key = `${currency}|${day}`;
    if (!seen.has(key)) seen.set(key, find.get(currency, day, addDays(day, -STALE_DAYS))?.per_eur ?? null);
    return seen.get(key);
  };
}
const inHome = (rateOf, cents, currency, day, home) => {
  const from = rateOf(currency, day);
  const to = rateOf(home, day);
  return from && to ? Math.round((cents / from) * to) : null;
};

// Fills every home_cents that is still NULL: the same currency as it is, another one at the rate of its
// booking date, once the ECB's rate for that day is in. A converted amount stays as it is (PayPal payments
// matched to their bank payment get what the bank took, see wallets.js). Balances in another currency are
// worked out again each time, at the latest rate. Returns how many amounts now count.
// The home currency is read holding the write lock, so a new one (currency.js) made by another process at
// the same moment is never mixed with the old.
export function convert({ home } = {}) {
  db.exec('BEGIN IMMEDIATE');
  try {
    settleJournal();
    const converted = fill(home ?? moneySettings().currency);
    db.exec('COMMIT');
    return { converted };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function fill(home) {
  const rateOf = rates();
  const latest = latestRate();
  let converted = Number(db.prepare('UPDATE transactions SET home_cents = amount_cents WHERE home_cents IS NULL AND currency = ?').run(home).changes);
  if (latest) {
    const set = db.prepare('UPDATE transactions SET home_cents = ? WHERE id = ? AND home_cents IS NULL');
    const waiting = db.prepare(`SELECT id, amount_cents, currency, substr(booking_date, 1, 10) AS day FROM transactions
                                WHERE home_cents IS NULL AND currency != ? AND ${DATE}`).all(home);
    for (const t of waiting) {
      if (!isDay(t.day) || workingDayAfter(latest, t.day)) continue;
      const cents = inHome(rateOf, t.amount_cents, t.currency, t.day, home);
      if (cents != null) converted += Number(set.run(cents, t.id).changes);
    }
  }
  // An account without a currency was always shown in yours.
  const setBalance = db.prepare('UPDATE accounts SET balance_home_cents = ? WHERE uid = ?');
  for (const a of db.prepare('SELECT uid, currency, balance_cents FROM accounts').all()) {
    const currency = a.currency ?? home;
    const cents = a.balance_cents == null ? null
      : currency === home ? a.balance_cents
      : latest ? inHome(rateOf, a.balance_cents, currency, latest, home) : null;
    setBalance.run(cents, a.uid);
  }
  return converted;
}

// A new home currency (currency.js, inside its transaction): every amount worked out again, from what the
// bank sent, as fill() does for a new one. A PayPal payment matched to its bank payment counts as what the
// bank took, converted at that payment's date (or as its own amount, when that's in the new currency). An
// account without a currency was in the old one, and now says so.
export function rehome(from, to) {
  db.prepare('UPDATE accounts SET currency = ? WHERE currency IS NULL').run(from);
  db.prepare('UPDATE transactions SET home_cents = NULL').run();
  fill(to);
  const rateOf = rates();
  const latest = latestRate();
  const set = db.prepare('UPDATE transactions SET home_cents = ? WHERE id = ?');
  const paired = db.prepare(`SELECT w.id, b.amount_cents AS cents, b.currency, substr(b.booking_date, 1, 10) AS day
                             FROM transactions w JOIN transactions b ON b.mirror_of = w.id WHERE w.currency != ?`).all(to);
  for (const p of paired) {
    const cents = p.currency === to ? p.cents
      : latest && isDay(p.day) && !workingDayAfter(latest, p.day) ? inHome(rateOf, p.cents, p.currency, p.day, to) : null;
    if (cents != null) set.run(cents, p.id);
  }
}

// How much of `to` one of `from` is at the latest rate, or null without one for both.
export function latestFactor(from, to) {
  const latest = latestRate();
  if (!latest) return null;
  const rateOf = rates();
  const [a, b] = [rateOf(from, latest), rateOf(to, latest)];
  return a && b ? b / a : null;
}

// Transactions that don't count, per account and currency: [{ account, currency, count, convertible }].
// convertible: false for a currency the ECB has no rate for (those never count).
export const uncounted = () => db
  .prepare(`SELECT account_uid AS account, currency, count(*) AS count FROM transactions
            WHERE home_cents IS NULL AND category_source IS NOT 'mirror' GROUP BY 1, 2 ORDER BY 3 DESC, 2`)
  .all()
  .map((r) => ({ ...r, convertible: isCurrency(r.currency) }));

// Which file to download, or null: nothing in another currency waits for a rate the ECB has (or may have
// soon). The whole history the first time or after a long gap, otherwise the last 90 days.
export function wanted(home = moneySettings().currency, day = today()) {
  const pending = db.prepare(`SELECT DISTINCT currency, substr(booking_date, 1, 10) AS day FROM transactions
                              WHERE home_cents IS NULL AND currency != ? AND ${DATE}`).all(home).filter((r) => isCurrency(r.currency));
  const balances = db.prepare('SELECT currency FROM accounts WHERE balance_cents IS NOT NULL AND currency IS NOT NULL AND currency != ?').all(home)
    .filter((a) => isCurrency(a.currency));
  if (!pending.length && !balances.length) return null;
  const latest = latestRate();
  if (!latest) return ECB_HISTORY;
  const waiting = balances.length > 0 || pending.some((r) => workingDayAfter(latest, r.day));
  if (!waiting || !workingDayAfter(latest, day)) return null;
  return latest < addDays(day, -80) ? ECB_HISTORY : ECB_RECENT;
}

// The ECB's file: <Cube time="2026-12-11"><Cube currency="USD" rate="1.082"/>…</Cube>. Returns
// [[currency, date, per_eur]], only for currencies Munto knows and sound dates and rates.
export function parseRates(text, day = today()) {
  const out = [];
  let date = null;
  for (const m of String(text).matchAll(/<Cube\s+(?:time=["'](\d{4}-\d{2}-\d{2})["']|currency=["']([A-Z]{3})["']\s+rate=["']([0-9.]+)["'])/g)) {
    if (m[1]) { date = isDay(m[1]) && m[1] <= addDays(day, 1) ? m[1] : null; continue; }
    const rate = Number(m[3]);
    if (date && m[2] !== 'EUR' && isCurrency(m[2]) && Number.isFinite(rate) && rate > 0) out.push([m[2], date, rate]);
  }
  return out;
}

// The file's text, refusing an answer that isn't one: an error status, a time-out, or far too much.
async function download(url) {
  const res = await request(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`the ECB answered ${res.status}`);
  if (Number(res.headers?.get('content-length')) > MAX_BYTES) throw new Error('the file was far bigger than expected');
  if (!res.body) return '';
  const chunks = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) { await reader.cancel().catch(() => {}); throw new Error('the file was far bigger than expected'); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// Downloads the rates when something waits for one. Never throws: returns { stored } (how many rates came
// in, 0 when nothing was needed) or { stored: 0, error }. A sync always tries; anything else (the app
// starting, an import) at most once an hour, also across the app and the scheduled sync.
export async function refreshRates({ sync = false } = {}) {
  try {
    const url = wanted();
    if (!url) return { stored: 0 };
    const state = loadAppState();
    const tried = Date.parse(state.ratesTriedAt);
    if (!sync && Number.isFinite(tried) && Date.now() - tried < RETRY_MS) return { stored: 0 };
    saveAppState({ ...state, ratesTriedAt: new Date().toISOString() });
    return { stored: await fetchRates(url) };
  } catch (err) {
    return { stored: 0, error: String(err?.message ?? err) };
  }
}

// Downloads one of the ECB's files and keeps its rates. Returns how many; throws when there are none.
export async function fetchRates(url) {
  const found = parseRates(await download(url));
  if (!found.length) throw new Error('the file had no rates in it');
  const put = db.prepare('INSERT INTO rates (currency, date, per_eur) VALUES (?, ?, ?) ON CONFLICT(currency, date) DO UPDATE SET per_eur = excluded.per_eur');
  db.exec('BEGIN');
  try {
    for (const r of found) put.run(...r);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return found.length;
}

// For the app (a CSV import, the app starting): download in the background, then count what it made
// convertible and sort it by the rules (a rule can match on the converted amount). One at a time.
export function refreshInBackground() {
  globalThis.__muntoRates ??= refreshRates()
    .then(({ stored, error }) => {
      if (error) console.warn(`Exchange rates: couldn’t download them (${error}). Amounts in other currencies count once they’re in.`);
      if (stored && convert().converted) applyRules();
    })
    .catch((err) => console.warn(`Exchange rates: ${err.message}`))
    .finally(() => { globalThis.__muntoRates = null; });
  return globalThis.__muntoRates;
}

// When the app starts (instrumentation.js): count what an older Munto left uncounted, with the rates already
// here, and fetch newer ones in the background, so the start never waits on the network.
export function startRates() {
  try {
    if (convert().converted) applyRules();
  } catch (err) {
    console.warn(`Exchange rates: ${err.message}`);
  }
  refreshInBackground();
}
