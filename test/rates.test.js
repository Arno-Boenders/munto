// Amounts in another currency: converted at the ECB rate of their booking date, counted only once converted,
// and a download that fails or isn't the rate file changes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fixture.js';

const { api, db, categories, setConfig } = await setup({
  today: '2026-10-16',
  txs: [{ date: '2026-10-05', cents: -5000, who: 'Bakery', category: 'Groceries' }],
});
const rates = await import('../src/rates.js');
const { convert, parseRates, refreshRates, uncounted, wanted, ECB_HISTORY, ECB_RECENT } = rates;

let seq = 0;
const add = (date, cents, currency, who = 'Shop') => {
  const id = `f${++seq}`;
  db.prepare(`INSERT INTO transactions (id, account_uid, booking_date, value_date, amount_cents, currency, counterparty, status, raw)
              VALUES (?, 'us', ?, ?, ?, ?, ?, 'BOOK', '{}')`).run(id, date, date, cents, currency, who);
  return id;
};
const home = (id) => db.prepare('SELECT home_cents FROM transactions WHERE id = ?').get(id).home_cents;

// The ECB's file, as it looks: newest day first.
const ecb = (days) => `<?xml version="1.0" encoding="UTF-8"?><gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref"><gesmes:subject>Reference rates</gesmes:subject><Cube>${
  Object.entries(days).map(([day, r]) => `<Cube time="${day}">${Object.entries(r).map(([c, v]) => `<Cube currency="${c}" rate="${v}"/>`).join('')}</Cube>`).join('')}</Cube></gesmes:Envelope>`;
const FILE = ecb({
  '2026-10-12': { USD: '1.10', GBP: '0.85' },
  '2026-10-09': { USD: '1.08', GBP: '0.86', JPY: '170.5' },
  '2026-10-08': { USD: '1.05', GBP: '0.87' },
  '2026-05-04': { USD: '1.20' },
  '2026-04-30': { USD: '1.25' }, // 1 May is a holiday: no rate
});
const calls = [];
let answer = () => new Response(FILE);
rates.useFetch(async (url) => { calls.push(String(url)); return answer(); });

test('the ECB file is read as it is, and only sound dates, rates and known currencies are kept', () => {
  const found = parseRates(FILE);
  assert.deepEqual(found.find(([c, d]) => c === 'USD' && d === '2026-10-09'), ['USD', '2026-10-09', 1.08]);
  assert.equal(found.length, 9);
  assert.deepEqual(parseRates(ecb({ '2026-02-30': { USD: '1.1' }, '2026-10-01': { USD: '-1', XYZ: '2', GBP: 'abc', EUR: '1' } })), []);
  assert.deepEqual(parseRates(ecb({ '2027-01-05': { USD: '1.1' } })), [], 'not a day still to come');
  assert.deepEqual(parseRates('<html>Service unavailable</html>'), []);
});

test('nothing in another currency: nothing is downloaded', async () => {
  assert.equal(wanted(), null);
  assert.deepEqual(await refreshRates({ sync: true }), { stored: 0 });
  assert.equal(calls.length, 0);
});

let fri, sat, mon, wed, holiday, odd;
test('without rates, amounts in another currency wait, uncounted; the ones in yours count', () => {
  db.exec("INSERT INTO accounts (uid, session_id, bank, name, currency, balance_cents) VALUES ('us', 's1', 'Test bank', 'Dollars', 'USD', 108000)");
  fri = add('2026-10-09', -1080, 'USD');
  sat = add('2026-10-10', -2160, 'USD'); // a weekend: Friday's rate
  mon = add('2026-10-12', -1100, 'USD');
  wed = add('2026-10-14', -500, 'USD'); // its rate isn't in the file yet
  holiday = add('2026-05-01', -1250, 'USD');
  odd = add('2026-10-09', -700, 'XXX'); // the ECB has no rate for it
  convert();
  for (const id of [fri, sat, mon, wed, holiday, odd]) assert.equal(home(id), null);
  assert.deepEqual(uncounted().map((u) => [u.account, u.currency, u.count, u.convertible]), [['us', 'USD', 5, true], ['us', 'XXX', 1, false]]);
  const overview = api.overview('2026-10');
  assert.equal(overview.totals.spent, 5000, 'only the bakery');
  assert.equal(overview.uncounted, 6);
  assert.equal(wanted(), ECB_HISTORY, 'the whole history the first time');
});

test('a failed download stores nothing, fails nothing, and leaves them uncounted', async () => {
  const failures = [
    [() => new Response('Service unavailable', { status: 503 }), /503/],
    [() => { throw new TypeError('fetch failed'); }, /fetch failed/],
    [() => new Response('<html>We moved</html>'), /no rates/],
    [() => new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1_000_000)); } })), /far bigger/], // never ends
    [() => new Response(FILE, { headers: { 'content-length': '900000000' } }), /far bigger/],
  ];
  for (const [fail, error] of failures) {
    answer = fail;
    const result = await refreshRates({ sync: true });
    assert.equal(result.stored, 0);
    assert.match(result.error, error);
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM rates').get().n, 0);
  convert();
  assert.equal(home(fri), null);
  assert.equal(calls.length, failures.length);
  // Outside a sync, not again within the hour.
  assert.deepEqual(await refreshRates(), { stored: 0 });
  assert.equal(calls.length, failures.length);
});

test('converted at the rate of the booking date: a weekend or holiday at the last rate before it', async () => {
  answer = () => new Response(FILE);
  const result = await refreshRates({ sync: true });
  assert.equal(result.stored, 9);
  assert.equal(calls.at(-1), ECB_HISTORY);
  convert();
  assert.equal(home(fri), -1000);
  assert.equal(home(sat), -2000, 'Saturday: Friday’s rate');
  assert.equal(home(mon), -1000);
  assert.equal(home(holiday), -1000, '1 May: the rate of 30 April');
  assert.equal(home(wed), null, 'Wednesday’s rate isn’t out yet: it waits for it');
  assert.equal(home(odd), null);
  assert.equal(db.prepare("SELECT balance_home_cents AS c FROM accounts WHERE uid = 'us'").get().c, 98182, 'the balance at the latest rate');
  assert.equal(db.prepare("SELECT balance_home_cents AS c FROM accounts WHERE uid = 'a1'").get().c, null, 'no balance, none in yours');
  assert.equal(api.overview('2026-10').totals.spent, 5000 + 1000 + 2000 + 1000);
  assert.equal(wanted(), ECB_RECENT, 'later on, only the last 90 days');
});

test('a converted amount stays as it was when the rates change', () => {
  db.prepare("UPDATE rates SET per_eur = per_eur * 2 WHERE currency = 'USD'").run();
  convert();
  assert.equal(home(fri), -1000);
  assert.equal(db.prepare("SELECT balance_home_cents AS c FROM accounts WHERE uid = 'us'").get().c, 49091, 'a balance does follow the latest rate');
  db.prepare("UPDATE rates SET per_eur = per_eur / 2 WHERE currency = 'USD'").run();
});

test('an amount rule matches the original amount or the converted one', () => {
  setConfig({ rules: [{ match: 'cloudco', category: 'Subscriptions', amountCents: 1000 }, { match: 'cloudco', category: 'Leisure', amountCents: 2160 }] });
  const a = add('2026-10-09', -1080, 'USD', 'CloudCo'); // €10,00
  const b = add('2026-10-09', -2160, 'USD', 'CloudCo'); // $21,60
  const c = add('2026-10-09', -3000, 'USD', 'CloudCo'); // neither
  convert();
  categories.applyRules();
  const pot = (id) => db.prepare('SELECT category FROM transactions WHERE id = ?').get(id).category;
  assert.deepEqual([pot(a), pot(b), pot(c)], ['Subscriptions', 'Leisure', null]);
  // A recurring cost matched by amount, the same way.
  assert.ok(categories.fitsSub({ byAmount: true, amountCents: 1000 }, { amount_cents: -1080, home_cents: -1000, booking_date: '2026-10-09' }));
  assert.ok(categories.fitsSub({ byAmount: true, amountCents: 1080 }, { amount_cents: -1080, home_cents: -1000, booking_date: '2026-10-09' }));
  assert.ok(!categories.fitsSub({ byAmount: true, amountCents: 1500 }, { amount_cents: -1080, home_cents: -1000, booking_date: '2026-10-09' }));
});

test('the list keeps the original amount and says what it counts as', () => {
  const row = api.transactions({ account: 'us' }).find((t) => t.id === fri);
  assert.deepEqual([row.amount_cents, row.currency, row.home_cents], [-1080, 'USD', -1000]);
  const [details] = api.transactionDetails([wed]);
  assert.deepEqual([details.amount_cents, details.currency, details.home_cents], [-500, 'USD', null]);
  const account = api.accounts().find((a) => a.uid === 'us');
  assert.deepEqual(account.uncounted, [{ currency: 'USD', count: 1, convertible: true }, { currency: 'XXX', count: 1, convertible: false }]);
});
