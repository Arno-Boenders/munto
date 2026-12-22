// Restoring a backup file: into an empty data folder (a new computer) and over data that's there (with a
// backup of it first). Nothing changes until the whole file checks out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { addTxs, setup } from './fixture.js';

const { db, dir } = await setup({ today: '2026-10-16', txs: [
  { date: '2026-10-01', cents: -4000, who: 'BAKERY', category: 'Groceries' },
  { date: '2026-10-02', cents: 250000, who: 'EMPLOYER NV', category: 'Income' },
] });
const b = await import('../src/bundle.js');
const { migrate, migrations } = await import('../src/migrations.js');
const PASS = 'correct horse battery staple';
const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const EB = { appId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', country: 'BE', redirectUrl: 'https://localhost:3443/callback' };
writeFileSync(join(dir, 'enablebanking.pem'), pem);
writeFileSync(join(dir, 'settings.json'), JSON.stringify({ enableBanking: EB, ai: { provider: 'ollama', ollamaUrl: 'http://127.0.0.1:11434' } }));

const home = { DB_PATH: process.env.DB_PATH, CONFIG_PATH: process.env.CONFIG_PATH };
const useFolder = (folder) => { process.env.DB_PATH = join(folder, 'budget.db'); process.env.CONFIG_PATH = join(folder, 'categories.json'); };
const useHome = () => Object.assign(process.env, home);
const rows = (file) => {
  const conn = new DatabaseSync(file, { readOnly: true });
  try { return Object.fromEntries(['sessions', 'accounts', 'transactions'].map((t) => [t, conn.prepare(`SELECT * FROM ${t} ORDER BY 1`).all().map((r) => ({ ...r }))])); } finally { conn.close(); }
};
const backupsOf = (folder, reason) => (existsSync(join(folder, 'backups')) ? readdirSync(join(folder, 'backups')).filter((n) => n.endsWith(`-${reason}`)) : []);

const made = await b.makeBundle(PASS);
const before = rows(home.DB_PATH);

test('into an empty data folder: the same data, pots, bank setup and key, private', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'munto-restore-'));
  useFolder(empty);
  try {
    const result = await b.restoreBundle(made, PASS);
    assert.equal(result.app, b.appVersion());
    assert.equal(result.safetyBackup, null, 'nothing there to back up');
    assert.deepEqual(rows(join(empty, 'budget.db')), before);
    assert.equal(readFileSync(join(empty, 'categories.json'), 'utf8'), readFileSync(home.CONFIG_PATH, 'utf8'));
    assert.equal(readFileSync(join(empty, 'enablebanking.pem'), 'utf8'), pem);
    const settings = JSON.parse(readFileSync(join(empty, 'settings.json'), 'utf8'));
    assert.deepEqual(settings.enableBanking, EB);
    assert.equal(settings.welcome.done, true, 'the setup guide doesn’t open again');
    if (process.platform !== 'win32') {
      for (const f of ['budget.db', 'categories.json', 'enablebanking.pem', 'settings.json']) assert.equal(statSync(join(empty, f)).mode & 0o777, 0o600, f);
    }
    const { enableBanking, enableBankingKey, isConfigured } = await import('../src/settings.js');
    assert.ok(isConfigured(enableBanking({})), 'bank sync works without setting Enable Banking up again');
    assert.equal(enableBanking({}).keyStore, 'keychain', 'the restored key moved to the keychain');
    assert.ok(!existsSync(join(empty, 'enablebanking.pem')), 'and out of the data folder');
    assert.equal(createPrivateKey(enableBankingKey(enableBanking({}))).export({ type: 'pkcs8', format: 'pem' }), createPrivateKey(pem).export({ type: 'pkcs8', format: 'pem' }));
    assert.deepEqual(readdirSync(empty).filter((n) => n.startsWith('.restoring')), [], 'no temporary files left');
  } finally { useHome(); }
});

test('over data that’s there: a backup of it first, then the open database shows the restored data', async () => {
  addTxs(db, [{ date: '2026-10-10', cents: -999, who: 'ADDED AFTER THE BACKUP' }]);
  const s = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));
  s.ai = { ...s.ai, keychainId: '0123456789abcdef', keyStore: { openai: 'keychain' }, keyHints: { openai: '…1234' } };
  s.backup = { id: 'fedcba9876543210', cloud: { folder: '/this/computer' } };
  writeFileSync(join(dir, 'settings.json'), JSON.stringify(s));

  const result = await b.restoreBundle(made, PASS, { now: new Date(2026, 9, 16, 9, 0, 0) });
  // The connection the app has open sees the restored database right away.
  assert.equal(db.prepare("SELECT count(*) AS n FROM transactions WHERE counterparty = 'ADDED AFTER THE BACKUP'").get().n, 0);
  assert.deepEqual(rows(home.DB_PATH), before);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, migrations.at(-1).version);

  const safety = result.safetyBackup;
  assert.ok(safety.endsWith('-restore'));
  assert.deepEqual(readdirSync(safety).sort(), ['budget.db', 'categories.json', 'enablebanking.pem', 'settings.json']);
  const kept = new DatabaseSync(join(safety, 'budget.db'), { readOnly: true });
  assert.equal(kept.prepare("SELECT count(*) AS n FROM transactions WHERE counterparty = 'ADDED AFTER THE BACKUP'").get().n, 1, 'what you had is in the safety backup');
  kept.close();

  // This computer's own settings stay: its AI keys' place in the keychain and its backup settings.
  const after = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));
  assert.equal(after.ai.provider, 'ollama');
  assert.equal(after.ai.keychainId, '0123456789abcdef');
  assert.deepEqual(after.backup, s.backup);
});

test('the wrong passphrase, a damaged file or a newer Munto’s backup changes nothing', async () => {
  const restores = backupsOf(dir, 'restore').length;
  const settings = readFileSync(join(dir, 'settings.json'), 'utf8');
  await assert.rejects(b.restoreBundle(made, 'not the passphrase at all'), /passphrase doesn’t open/);
  const cut = made.subarray(0, made.length - 10);
  await assert.rejects(b.restoreBundle(cut, PASS), /damaged/);
  const newer = await b.seal({ 'budget.db': readFileSync(home.DB_PATH) }, PASS, '99.0.0');
  await assert.rejects(b.restoreBundle(newer, PASS), /Update Munto first/);
  assert.equal(backupsOf(dir, 'restore').length, restores, 'no safety backup: nothing was about to change');
  assert.equal(readFileSync(join(dir, 'settings.json'), 'utf8'), settings);
  assert.deepEqual(rows(home.DB_PATH), before);
});

test('what’s inside is checked before anything is replaced', async () => {
  const restores = backupsOf(dir, 'restore').length;
  const world = mkdtempSync(join(tmpdir(), 'munto-odd-'));
  const dbWith = (sql) => {
    const file = join(world, `${Math.random()}.db`);
    const conn = new DatabaseSync(file);
    conn.exec(sql);
    conn.close();
    return readFileSync(file);
  };
  const munto = 'CREATE TABLE sessions (id TEXT); CREATE TABLE accounts (uid TEXT); CREATE TABLE transactions (id TEXT);';
  const cases = [
    [{ 'budget.db': Buffer.from('SQLite format 3\0 but not really') }, /damaged|can’t be opened/],
    [{ 'budget.db': dbWith('CREATE TABLE notes (x)') }, /isn’t a Munto database/],
    [{ 'budget.db': dbWith(`${munto} CREATE TRIGGER t AFTER INSERT ON sessions BEGIN DELETE FROM accounts; END;`) }, /never makes/],
    [{ 'budget.db': dbWith(`${munto} PRAGMA user_version = ${migrations.at(-1).version + 1};`) }, /Update Munto first/],
    [{ 'budget.db': dbWith(munto), 'categories.json': Buffer.from('[1, 2]') }, /pots and rules .* damaged/],
    [{ 'budget.db': dbWith(munto), 'enablebanking.pem': Buffer.from('not a key') }, /key in this backup is damaged/],
  ];
  for (const [files, error] of cases) await assert.rejects(b.restoreBundle(await b.seal(files, PASS), PASS), error);
  assert.equal(backupsOf(dir, 'restore').length, restores);
  assert.deepEqual(rows(home.DB_PATH), before);
});

test('settings from a backup are cleaned: an Ollama address on the internet or a broken bank setup is dropped', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'munto-restore-'));
  const settings = { enableBanking: { appId: 'nope', country: 'BE', redirectUrl: 'http://evil.example' }, ai: { provider: 'ollama', ollamaUrl: 'http://evil.example:11434' } };
  const files = { 'budget.db': readFileSync(home.DB_PATH), 'settings.json': Buffer.from(JSON.stringify(settings)) };
  useFolder(empty);
  try {
    await b.restoreBundle(await b.seal(files, PASS), PASS);
    const s = JSON.parse(readFileSync(join(empty, 'settings.json'), 'utf8'));
    assert.equal(s.enableBanking, undefined);
    assert.deepEqual(s.ai, { provider: 'ollama' });
  } finally { useHome(); }
});

test('a backup from an older Munto is brought up to date', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'munto-restore-'));
  const old = join(empty, 'old.db');
  const conn = new DatabaseSync(old);
  conn.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, bank TEXT NOT NULL, valid_until TEXT NOT NULL);
    CREATE TABLE accounts (uid TEXT PRIMARY KEY, session_id TEXT NOT NULL, bank TEXT NOT NULL, iban TEXT, name TEXT, currency TEXT, balance_cents INTEGER, balance_date TEXT, last_synced TEXT);
    CREATE TABLE transactions (id TEXT PRIMARY KEY, account_uid TEXT NOT NULL, booking_date TEXT, value_date TEXT, amount_cents INTEGER NOT NULL, currency TEXT NOT NULL,
      counterparty TEXT, counterparty_iban TEXT, description TEXT, status TEXT, category TEXT, raw TEXT NOT NULL);`);
  conn.close();
  useFolder(empty);
  try {
    await b.restoreBundle(await b.seal({ 'budget.db': readFileSync(old) }, PASS, '0.4.0'), PASS);
    const restored = new DatabaseSync(join(empty, 'budget.db'), { readOnly: true });
    assert.equal(restored.prepare('PRAGMA user_version').get().user_version, migrations.at(-1).version);
    assert.ok(restored.prepare('PRAGMA table_info(transactions)').all().some((c) => c.name === 'one_off'));
    restored.close();
  } finally { useHome(); }
});

test('a backup without the key keeps the one this computer has in its keychain', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'munto-restore-'));
  useFolder(empty);
  try {
    const { checkEnableBanking, enableBanking, enableBankingKey, isConfigured, keyIdOf, saveEnableBanking } = await import('../src/settings.js');
    await b.restoreBundle(made, PASS); // a first restore: there's data to keep
    saveEnableBanking(checkEnableBanking({ appId: EB.appId, keyPem: pem }));
    const settings = { enableBanking: { ...EB, country: 'NL' } };
    await b.restoreBundle(await b.seal({ 'budget.db': readFileSync(join(empty, 'budget.db')), 'settings.json': Buffer.from(JSON.stringify(settings)) }, PASS), PASS);
    const eb = enableBanking({});
    assert.equal(eb.country, 'NL', 'the restored settings');
    assert.ok(isConfigured(eb), 'and still the key');
    assert.equal(keyIdOf(enableBankingKey(eb)), keyIdOf(pem));
  } finally { useHome(); }
});

test('a backup from before conversion, made in pounds, counts its pounds (the pots and rules go in first)', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'munto-restore-'));
  const old = join(empty, 'old.db');
  const conn = new DatabaseSync(old);
  migrate(conn, migrations.slice(0, 1));
  conn.exec(`INSERT INTO sessions (id, bank, valid_until) VALUES ('s1', 'Bank', '2099-01-01');
    INSERT INTO accounts (uid, session_id, bank, currency) VALUES ('a1', 's1', 'Bank', 'GBP');
    INSERT INTO transactions (id, account_uid, booking_date, amount_cents, currency, raw) VALUES ('t1', 'a1', '2026-10-01', -1234, 'GBP', '{}');`);
  conn.close();
  const config = { ...JSON.parse(readFileSync(home.CONFIG_PATH, 'utf8')), currency: 'GBP', locale: 'en-GB' };
  useFolder(empty);
  try {
    await b.restoreBundle(await b.seal({ 'budget.db': readFileSync(old), 'categories.json': Buffer.from(JSON.stringify(config)) }, PASS), PASS);
    const restored = new DatabaseSync(join(empty, 'budget.db'), { readOnly: true });
    assert.equal(restored.prepare("SELECT home_cents FROM transactions WHERE id = 't1'").get().home_cents, -1234);
    restored.close();
  } finally { useHome(); }
});

test('the language travels in a backup; one Munto doesn’t speak is dropped', async () => {
  const mine = JSON.parse(readFileSync(home.CONFIG_PATH, 'utf8'));
  for (const [language, kept] of [['fr', true], ['de', false], [42, false]]) {
    const empty = mkdtempSync(join(tmpdir(), 'munto-restore-'));
    useFolder(empty);
    try {
      await b.restoreBundle(await b.seal({ 'budget.db': readFileSync(home.DB_PATH), 'categories.json': Buffer.from(JSON.stringify({ ...mine, language })) }, PASS), PASS);
      const restored = JSON.parse(readFileSync(join(empty, 'categories.json'), 'utf8'));
      assert.equal(restored.language, kept ? language : undefined, String(language));
    } finally { useHome(); }
  }
});

test('what a change of currency left in a backup is checked, and a database taken mid-change brings its own config', async () => {
  const mine = JSON.parse(readFileSync(home.CONFIG_PATH, 'utf8'));
  const config = {
    ...mine,
    rules: [{ match: 'app store', category: 'Leisure', amountCents: 199, currency: 'EUR' }, { match: 'odd', category: 'Other', amountCents: 100, currency: 'ABC' }],
    subscriptions: [{ id: 's1', name: 'Streamly', amountCents: 869, every: 'month', match: 'streamly', matchCents: 999, matchCurrency: 'ZZZ' }],
    currencyChange: { from: 'EUR', to: 'GBP', amounts: { '["budgets","Groceries"]': ['40000', 34800] } },
  };
  const empty = mkdtempSync(join(tmpdir(), 'munto-restore-'));
  useFolder(empty);
  try {
    await b.restoreBundle(await b.seal({ 'budget.db': readFileSync(home.DB_PATH), 'categories.json': Buffer.from(JSON.stringify(config)) }, PASS), PASS);
    const restored = JSON.parse(readFileSync(join(empty, 'categories.json'), 'utf8'));
    assert.deepEqual(restored.rules, [{ match: 'app store', category: 'Leisure', amountCents: 199, currency: 'EUR' }, { match: 'odd', category: 'Other', amountCents: 100 }]);
    assert.deepEqual(restored.subscriptions, [{ id: 's1', name: 'Streamly', amountCents: 869, every: 'month', match: 'streamly' }]);
    assert.equal('currencyChange' in restored, false);
  } finally { useHome(); }

  // Taken between the database's commit and the config's file: the journal's config is the one that goes with it.
  const world = mkdtempSync(join(tmpdir(), 'munto-restore-'));
  const copy = join(world, 'copy.db');
  db.exec(`VACUUM INTO '${copy.replace(/'/g, "''")}'`);
  const conn = new DatabaseSync(copy);
  conn.prepare("INSERT INTO journal (file, before, content) VALUES ('categories.json', ?, ?)").run(JSON.stringify(mine), JSON.stringify({ ...mine, currency: 'GBP' }));
  conn.close();
  useFolder(world);
  try {
    await b.restoreBundle(await b.seal({ 'budget.db': readFileSync(copy), 'categories.json': Buffer.from(JSON.stringify(mine)) }, PASS), PASS);
    assert.equal(JSON.parse(readFileSync(join(world, 'categories.json'), 'utf8')).currency, 'GBP');
    const restored = new DatabaseSync(join(world, 'budget.db'), { readOnly: true });
    assert.equal(restored.prepare('SELECT count(*) AS n FROM journal').get().n, 0);
    restored.close();
  } finally { useHome(); }
});
