// Database migrations: every older database opens in a newer Munto, once, with a backup first, and a failed
// step leaves it as it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { setup } from './fixture.js';

const { db, dir, setConfig } = await setup({ today: '2026-10-16', txs: [{ date: '2026-10-01', cents: -1234, who: 'Bakery' }] });
const { migrate, migrations } = await import('../src/migrations.js');
const latest = migrations.at(-1).version;

const version = (conn) => conn.prepare('PRAGMA user_version').get().user_version;
const columns = (conn, table) => conn.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
const tables = (conn) => conn.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((t) => t.name);
const migrationBackups = (folder) => (existsSync(join(folder, 'backups')) ? readdirSync(join(folder, 'backups')).filter((n) => n.endsWith('-migration')) : []);

function fresh() {
  const folder = mkdtempSync(join(tmpdir(), 'munto-migrate-'));
  const file = join(folder, 'budget.db');
  return { folder, file, conn: new DatabaseSync(file) };
}

// A database as Munto left it before categorisation: no category_source, one_off or mirror_of, and no version.
function oldShaped() {
  const world = fresh();
  world.conn.exec(`
    CREATE TABLE sessions (id TEXT PRIMARY KEY, bank TEXT NOT NULL, valid_until TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE accounts (uid TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id), bank TEXT NOT NULL, iban TEXT, name TEXT,
      currency TEXT, balance_cents INTEGER, balance_date TEXT, last_synced TEXT);
    CREATE TABLE transactions (id TEXT PRIMARY KEY, account_uid TEXT NOT NULL REFERENCES accounts(uid), booking_date TEXT, value_date TEXT,
      amount_cents INTEGER NOT NULL, currency TEXT NOT NULL, counterparty TEXT, counterparty_iban TEXT, description TEXT, status TEXT,
      category TEXT, raw TEXT NOT NULL);
    INSERT INTO sessions (id, bank, valid_until) VALUES ('s1', 'Test bank', '2099-01-01');
    INSERT INTO accounts (uid, session_id, bank, iban, name, currency) VALUES ('a1', 's1', 'Test bank', 'BE11000000000011', 'Main', 'EUR');
    INSERT INTO transactions (id, account_uid, booking_date, amount_cents, currency, counterparty, status, category, raw)
      VALUES ('t1', 'a1', '2026-10-01', -1234, 'EUR', 'Bakery', 'BOOK', 'Groceries', '{}');
  `);
  return world;
}

test('the database Munto opens is at the latest version, and a new one gets no backup', () => {
  assert.equal(version(db), latest);
  assert.deepEqual(migrationBackups(dir), []);
});

test('the migrations are numbered 1, 2, 3… in order', () => {
  assert.deepEqual(migrations.map((m) => m.version), migrations.map((_, i) => i + 1));
  for (const m of migrations) assert.ok(m.name && typeof m.up === 'function', `migration ${m.version} has a name and a step`);
});

test('a new database gets every table, and no backup', () => {
  const { folder, conn } = fresh();
  migrate(conn);
  assert.equal(version(conn), latest);
  assert.deepEqual(tables(conn), ['accounts', 'insight_status', 'journal', 'rates', 'sessions', 'transactions']);
  assert.ok(columns(conn, 'transactions').includes('mirror_of'));
  assert.equal(existsSync(join(folder, 'backups')), false);
});

test('an older database gets the new columns and keeps its transactions, with a backup of how it was', () => {
  const { folder, conn } = oldShaped();
  migrate(conn);
  assert.equal(version(conn), latest);
  for (const c of ['category_source', 'one_off', 'mirror_of']) assert.ok(columns(conn, 'transactions').includes(c), c);
  assert.deepEqual({ ...conn.prepare('SELECT amount_cents, home_cents, counterparty, category, one_off FROM transactions').get() },
    { amount_cents: -1234, home_cents: -1234, counterparty: 'Bakery', category: 'Groceries', one_off: 0 });

  const saved = migrationBackups(folder);
  assert.equal(saved.length, 1);
  const copy = new DatabaseSync(join(folder, 'backups', saved[0], 'budget.db'), { readOnly: true });
  assert.equal(version(copy), 0, 'the copy is from before the migration');
  assert.ok(!columns(copy, 'transactions').includes('one_off'));
  assert.equal(copy.prepare('SELECT count(*) AS n FROM transactions').get().n, 1);
  copy.close();

  // Again, as on every start: nothing changes and no second backup.
  migrate(conn);
  migrate(new DatabaseSync(join(folder, 'budget.db')));
  assert.equal(version(conn), latest);
  assert.equal(migrationBackups(folder).length, 1);
});

test('several processes opening an older database at once: one migrates, once', async () => {
  const { folder, file, conn } = oldShaped();
  conn.close();
  // Each worker has its own connection, as the build's workers do.
  const code = `
    const { DatabaseSync } = require('node:sqlite');
    const { workerData } = require('node:worker_threads');
    import(workerData.migrations).then(({ migrate }) => {
      const conn = new DatabaseSync(workerData.file);
      conn.exec('PRAGMA busy_timeout = 5000');
      migrate(conn);
      conn.close();
    });`;
  const migrations = new URL('../src/migrations.js', import.meta.url).href;
  await Promise.all(Array.from({ length: 6 }, () => new Promise((resolve, reject) => {
    const worker = new Worker(code, { eval: true, workerData: { file, migrations } });
    worker.on('error', reject);
    worker.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`worker exited with ${code}`))));
  })));
  const after = new DatabaseSync(file);
  assert.equal(version(after), latest);
  assert.ok(columns(after, 'transactions').includes('one_off'));
  assert.equal(migrationBackups(folder).length, 1);
});

test('a database from a newer Munto is opened as it is', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const { folder, conn } = fresh();
  migrate(conn);
  conn.exec(`PRAGMA user_version = ${latest + 5}`);
  assert.doesNotThrow(() => migrate(conn));
  assert.equal(version(conn), latest + 5);
  assert.equal(warn.mock.callCount(), 1);
  assert.deepEqual(migrationBackups(folder), []);
});

test('a migration that fails leaves the database as it was, and says which one', () => {
  const { conn } = fresh();
  migrate(conn, migrations.slice(0, 1));
  const failing = [...migrations.slice(0, 1), {
    version: 2,
    name: 'A step that breaks halfway',
    up(c) {
      c.exec('ALTER TABLE transactions ADD COLUMN half_done TEXT');
      throw new Error('made-up failure');
    },
  }];
  assert.throws(() => migrate(conn, failing), /migration 2, “A step that breaks halfway”.*made-up failure/);
  assert.equal(version(conn), 1);
  assert.ok(!columns(conn, 'transactions').includes('half_done'));
  // And it isn't left in a transaction: the next start can still migrate.
  migrate(conn, [...migrations.slice(0, 1), { version: 2, name: 'Fixed', up: (c) => c.exec('ALTER TABLE transactions ADD COLUMN half_done TEXT') }]);
  assert.equal(version(conn), 2);
});

// A database as 0.5.0 left it (migration 1), with what an older Munto did to PayPal payments in another
// currency: the euros the bank took written over their own amount.
function atVersion1(home) {
  const world = fresh();
  migrate(world.conn, migrations.slice(0, 1));
  const paid = (amount, currency) => JSON.stringify({ transaction_amount: { amount, currency }, credit_debit_indicator: 'DBIT' });
  const tx = world.conn.prepare(`INSERT INTO transactions (id, account_uid, booking_date, amount_cents, currency, counterparty, status, category, raw)
                                 VALUES (?, ?, '2026-10-01', ?, ?, ?, 'BOOK', 'Groceries', ?)`);
  world.conn.exec(`
    INSERT INTO sessions (id, bank, valid_until) VALUES ('s1', 'Test bank', '2099-01-01'), ('s2', 'PayPal', '2099-01-01');
    INSERT INTO accounts (uid, session_id, bank, name, currency, balance_cents) VALUES
      ('a1', 's1', 'Test bank', 'Main', '${home}', 250000), ('us', 's1', 'Test bank', 'Dollars', 'USD', 10000),
      ('old', 's1', 'Test bank', 'No currency', NULL, 500), ('pp', 's2', 'PayPal', 'Me', 'EUR', NULL);
  `);
  tx.run('bank', 'a1', -1234, home, 'Bakery', '{}');
  tx.run('csv', 'a1', -900, 'USD', 'Shop abroad', '{}'); // from a CSV: nothing to restore from
  tx.run('w-usd', 'pp', -1200, 'EUR', 'CloudCo', paid('13.00', 'USD')); // written over: $13,00 cost €12,00
  tx.run('w-eur', 'pp', -500, 'EUR', 'Streamly', paid('5.00', 'EUR')); // as PayPal sent it
  tx.run('w-odd', 'pp', -700, 'EUR', 'Broken', 'not json');
  return world;
}
const rowsOf = (conn) => Object.fromEntries(conn.prepare('SELECT id, amount_cents, currency, home_cents FROM transactions').all()
  .map((r) => [r.id, [r.amount_cents, r.currency, r.home_cents]]));
const balancesOf = (conn) => Object.fromEntries(conn.prepare('SELECT uid, balance_home_cents AS c FROM accounts').all().map((r) => [r.uid, r.c]));

test('migration 2: amounts in your currency count as they are; PayPal payments get their own amount back', () => {
  const { folder, conn } = atVersion1('EUR');
  migrate(conn);
  assert.equal(version(conn), latest);
  assert.ok(tables(conn).includes('rates'));
  assert.deepEqual(rowsOf(conn), {
    bank: [-1234, 'EUR', -1234],
    csv: [-900, 'USD', null], // converted later, at the ECB rate (src/rates.js)
    'w-usd': [-1300, 'USD', -1200], // its own dollars, counted as the euros it cost: totals stay the same
    'w-eur': [-500, 'EUR', -500],
    'w-odd': [-700, 'EUR', -700],
  });
  assert.deepEqual(balancesOf(conn), { a1: 250000, us: null, old: 500, pp: null });
  assert.equal(migrationBackups(folder).length, 1);
});

test('migration 2 in an install whose currency isn’t the euro: its own currency counts, euros wait for a rate', () => {
  setConfig({ currency: 'GBP', locale: 'en-GB' });
  try {
    const { conn } = atVersion1('GBP');
    migrate(conn);
    assert.deepEqual(rowsOf(conn), {
      bank: [-1234, 'GBP', -1234],
      csv: [-900, 'USD', null],
      'w-usd': [-1300, 'USD', -1200], // the bank's amount, in pounds
      'w-eur': [-500, 'EUR', null],
      'w-odd': [-700, 'EUR', null],
    });
    assert.deepEqual(balancesOf(conn), { a1: 250000, us: null, old: 500, pp: null });
  } finally {
    setConfig({});
  }
});

test('migration 3: an empty journal for the config, and the transactions as they were', () => {
  const { conn } = atVersion1('EUR');
  migrate(conn, migrations.filter((m) => m.version <= 2));
  const before = rowsOf(conn);
  migrate(conn);
  assert.equal(version(conn), latest);
  assert.deepEqual(columns(conn, 'journal'), ['file', 'before', 'content']);
  assert.equal(conn.prepare('SELECT count(*) AS n FROM journal').get().n, 0);
  assert.deepEqual(rowsOf(conn), before);
});
