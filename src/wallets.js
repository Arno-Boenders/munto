// Wallets (PayPal): a payment through PayPal shows up twice, once in PayPal with the real merchant
// ("Streamly AB") and once at your bank as "PayPal Europe". The PayPal side is what you spent; the bank side
// only moved the money there. After every sync, each PayPal transaction is matched to its bank payment
// (same amount, within a week), and the bank side becomes a mirror: in the transfer pot, but never
// counted as spending or as saving (`category_source = 'mirror'`, `mirror_of` = the PayPal transaction).
// Matching is in your home currency. A PayPal payment in another one keeps its own amount, and counts as what
// the bank took (its home_cents); without a bank match, at the ECB rate (see rates.js). Bank payments without a
// match (from before PayPal's history starts) stay as they are.
import { db, settleJournal } from './db.js';
import { loadConfig, moneySettings } from './categories.js';

export const WALLET_BANKS = /paypal/i;
const PAYER = /paypal/i; // who the bank says the payment is to or from (the counterparty, not free text)
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
// What the bank took for a payment in another currency, next to the ECB's conversion: PayPal's own rate and a
// few days' difference stay well within this.
const NEAR = 0.1;

// wallet: [{ id, date, cents, currency, home }] (home: in the home currency, null without a rate),
// bank: [{ id, date, cents }] (in the home currency). Returns [{ wallet, bank, cents, foreign? }]: cents is
// what the bank took, in the home currency.
export function matchWallet(wallet, bank, home = moneySettings().currency) {
  const free = new Set(bank.map((b) => b.id));
  const pairs = [];
  const closest = (w, ok) => bank
    .filter((b) => free.has(b.id) && Math.sign(b.cents) === Math.sign(w.cents) && days(w.date, b.date) >= -2 && days(w.date, b.date) <= 7 && ok(b))
    .sort((a, b) => Math.abs(days(w.date, a.date)) - Math.abs(days(w.date, b.date)))[0];
  // Your own currency first: the same amount.
  for (const w of wallet.filter((x) => x.currency === home)) {
    const b = closest(w, (x) => x.cents === w.cents);
    if (b) { free.delete(b.id); pairs.push({ wallet: w.id, bank: b.id, cents: b.cents }); }
  }
  // Then other currencies: what's left, near the ECB's conversion.
  for (const w of wallet.filter((x) => x.currency !== home && x.home)) {
    const b = closest(w, (x) => Math.abs(x.cents / w.home - 1) <= NEAR);
    if (b) { free.delete(b.id); pairs.push({ wallet: w.id, bank: b.id, cents: b.cents, foreign: true }); }
  }
  return pairs;
}

// Runs the matching on the database. Returns how many pairs were found this time. Read and written holding
// the write lock, so a new home currency (currency.js) made by another process at the same moment is either
// all before or all after.
export function linkWallets() {
  db.exec('BEGIN IMMEDIATE');
  try {
    settleJournal();
    const pairs = link();
    db.exec('COMMIT');
    return pairs;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function link() {
  const { transferCategory } = loadConfig();
  if (!transferCategory) return 0;
  // A mirror whose PayPal transaction is gone (PayPal stopped returning it) counts again, sorted by the rules.
  db.prepare(`UPDATE transactions SET category = NULL, category_source = NULL, mirror_of = NULL
              WHERE mirror_of IS NOT NULL AND mirror_of NOT IN (SELECT id FROM transactions)`).run();
  const walletUids = db.prepare('SELECT uid, bank FROM accounts').all().filter((a) => WALLET_BANKS.test(a.bank)).map((a) => a.uid);
  if (!walletUids.length) return 0;
  const inList = walletUids.map(() => '?').join(',');
  const linked = new Set(db.prepare('SELECT mirror_of FROM transactions WHERE mirror_of IS NOT NULL').all().map((r) => r.mirror_of));
  const wallet = db.prepare(`SELECT id, booking_date AS date, amount_cents AS cents, currency, home_cents AS home FROM transactions WHERE account_uid IN (${inList})`)
    .all(...walletUids).filter((t) => !linked.has(t.id));
  if (!wallet.length) return 0;
  const from = wallet.reduce((d, t) => (t.date < d ? t.date : d), wallet[0].date);
  const bank = db.prepare(`SELECT id, booking_date AS date, home_cents AS cents, counterparty, description FROM transactions
                           WHERE account_uid NOT IN (${inList}) AND mirror_of IS NULL AND home_cents IS NOT NULL AND booking_date >= date(?, '-3 days')`)
    .all(...walletUids, from).filter((t) => PAYER.test(t.counterparty ?? ''));
  const pairs = matchWallet(wallet, bank);
  const mirror = db.prepare("UPDATE transactions SET category = ?, category_source = 'mirror', mirror_of = ? WHERE id = ?");
  const tookAtBank = db.prepare('UPDATE transactions SET home_cents = ? WHERE id = ?');
  for (const p of pairs) {
    mirror.run(transferCategory, p.wallet, p.bank);
    if (p.foreign) tookAtBank.run(p.cents, p.wallet);
  }
  return pairs.length;
}
