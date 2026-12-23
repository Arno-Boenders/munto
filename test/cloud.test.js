// The backup passphrase in the keychain (never in a file), the copy in your cloud folder after each daily
// backup, and Export / Restore through the API. The keychain is an in-memory fake under node --test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setup } from './fixture.js';

const { api, dir } = await setup({ today: '2026-10-16', txs: [{ date: '2026-10-01', cents: -4000, who: 'BAKERY', category: 'Groceries' }] });
const kc = await import('../src/keychain.js');
const cloud = await import('../src/cloud.js');
const b = await import('../src/bundle.js');
const PASS = 'a passphrase with spaces & “quotes”';
const call = (method, path, body = {}) => api.api(method, path, new URLSearchParams(), body);
const raw = () => (existsSync(join(dir, 'settings.json')) ? readFileSync(join(dir, 'settings.json'), 'utf8') : '');
const fresh = (chain = kc.fakeKeychain()) => { kc.useKeychain(chain); writeFileSync(join(dir, 'settings.json'), '{}'); return chain; };
const newFolder = () => mkdtempSync(join(tmpdir(), 'munto-cloud-'));
const day = (d) => new Date(2026, 9, d, 7, 0, 0);

// As the desktop app runs: setting a cloud folder is only allowed with its secret (see api.js).
process.env.MUNTO_TOKEN = 'a'.repeat(64);

test('the passphrase goes into the keychain, never into settings.json or the status', async () => {
  const chain = fresh();
  const status = await call('POST', '/api/backup/passphrase', { passphrase: PASS });
  assert.ok(status.passphrase?.setAt);
  assert.equal(cloud.savedPassphrase(), PASS);
  const text = raw();
  assert.ok(!text.includes('spaces'), 'not in the file');
  assert.ok(!text.includes(Buffer.from(PASS).toString('base64url')), 'not even encoded');
  assert.equal([...chain.items.values()].length, 1);
  assert.ok(!JSON.stringify(status).includes('spaces'));
  await assert.rejects(call('POST', '/api/backup/passphrase', { passphrase: 'short' }), (err) => err.status === 400 && /at least 10/.test(err.message));
});

test('a passphrase changed by another process (the Settings page, while the app syncs) is read again', () => {
  const chain = fresh();
  cloud.savePassphrase(PASS);
  assert.equal(cloud.savedPassphrase(), PASS); // cached in this process now
  // What the other process does: a new value in the keychain, and a new version in settings.json.
  const s = JSON.parse(raw());
  chain.items.set(`${s.backup.id}:backup`, Buffer.from('changed elsewhere, later').toString('base64url'));
  s.backup.passphrase.version = 'from-elsewhere';
  writeFileSync(join(dir, 'settings.json'), JSON.stringify(s));
  assert.equal(cloud.savedPassphrase(), 'changed elsewhere, later');
});

test('a new passphrase is for new backups: older files still open with the old one', async () => {
  fresh();
  cloud.savePassphrase(PASS);
  const before = Buffer.from((await call('POST', '/api/backup/export')).data, 'base64');
  cloud.savePassphrase('another passphrase entirely');
  const after = Buffer.from((await call('POST', '/api/backup/export')).data, 'base64');
  await assert.doesNotReject(b.openBundle(before, PASS));
  await assert.rejects(b.openBundle(after, PASS), /doesn’t open/);
  await assert.doesNotReject(b.openBundle(after, 'another passphrase entirely'));
});

test('Export backup: with the saved passphrase, or one typed now; the file is named for today', async () => {
  fresh();
  await assert.rejects(call('POST', '/api/backup/export'), (err) => err.status === 400 && /Type the backup passphrase/.test(err.message));
  const typed = await call('POST', '/api/backup/export', { passphrase: PASS });
  assert.match(typed.name, /^munto-\d{4}-\d{2}-\d{2}\.mbak$/);
  const { files } = await b.openBundle(Buffer.from(typed.data, 'base64'), PASS);
  assert.ok(files['budget.db'].length > 0);
});

test('Restore through the API: the file and the passphrase in the body; a wrong one is a plain 400', async () => {
  fresh();
  const { data } = await call('POST', '/api/backup/export', { passphrase: PASS });
  await assert.rejects(call('POST', '/api/backup/restore', { data, passphrase: 'not the right one' }), (err) => err.status === 400 && /doesn’t open/.test(err.message) && !err.message.includes('not the right one'));
  await assert.rejects(call('POST', '/api/backup/restore', { data: 'not base64!', passphrase: PASS }), (err) => err.status === 400);
  const result = await call('POST', '/api/backup/restore', { data, passphrase: PASS });
  assert.equal(result.ok, true);
  assert.ok(result.safetyBackup.endsWith('-restore'));
});

test('without the desktop app’s secret no new cloud folder can be set; turning the copy off still works', async () => {
  fresh();
  cloud.savePassphrase(PASS);
  const token = process.env.MUNTO_TOKEN;
  try {
    delete process.env.MUNTO_TOKEN;
    const folder = newFolder();
    await assert.rejects(call('POST', '/api/backup/folder', { folder }), /desktop app/);
    assert.equal((await call('GET', '/api/backup')).cloud, null);
    assert.equal(readdirSync(folder).length, 0);
    assert.equal((await call('POST', '/api/backup/folder', { folder: null })).cloud, null);
    // The passphrase locks the copies to a folder: only the desktop app saves one, the first one included.
    await assert.rejects(call('POST', '/api/backup/passphrase', { passphrase: 'someone else’s words' }), /desktop app/);
    assert.equal(cloud.savedPassphrase(), PASS);
    fresh();
    await assert.rejects(call('POST', '/api/backup/passphrase', { passphrase: 'someone else’s words' }), /desktop app/);
    assert.equal((await call('GET', '/api/backup')).passphrase, null);
    process.env.MUNTO_TOKEN = 'a'.repeat(64);
    await assert.doesNotReject(call('POST', '/api/backup/passphrase', { passphrase: PASS }));
  } finally {
    if (token !== undefined) process.env.MUNTO_TOKEN = token;
  }
});

test('Export leaves the bank key out without the desktop app’s secret; the copy to the cloud folder has it', async () => {
  fresh();
  const { checkEnableBanking, saveEnableBanking } = await import('../src/settings.js');
  const keyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  saveEnableBanking(checkEnableBanking({ appId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', keyPem }));
  cloud.savePassphrase(PASS);
  const exported = async () => (await b.openBundle(Buffer.from((await call('POST', '/api/backup/export')).data, 'base64'), PASS)).files;
  const setup = async () => (await call('GET', '/api/setup')).enableBanking;
  const token = process.env.MUNTO_TOKEN;
  try {
    delete process.env.MUNTO_TOKEN;
    const files = await exported();
    assert.ok(files['budget.db'].length > 0);
    assert.equal('enablebanking.pem' in files, false);
    for (const [name, data] of Object.entries(files)) assert.ok(!data.includes('PRIVATE KEY'), name);
    assert.equal((await setup()).exportsKey, false, 'and Settings says so');

    const folder = newFolder();
    cloud.setCloudFolder(folder);
    assert.equal(await cloud.copyToCloud({ now: day(16) }), true);
    assert.ok((await b.openBundle(readFileSync(join(folder, 'munto-2026-10-16.mbak')), PASS)).files['enablebanking.pem']);

    process.env.MUNTO_TOKEN = 'a'.repeat(64);
    assert.ok((await exported())['enablebanking.pem'], 'the desktop app’s export has it');
    assert.equal((await setup()).exportsKey, true);
  } finally {
    if (token === undefined) delete process.env.MUNTO_TOKEN; else process.env.MUNTO_TOKEN = token;
    fresh();
  }
});

test('Restore through the API takes the backup’s bank setup only for bankSetup: true', async () => {
  const keyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  const enableBanking = { appId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', country: 'BE', redirectUrl: 'https://localhost:3443/callback' };
  const { files } = await b.openBundle(await b.makeBundle(PASS), PASS);
  const data = (await b.seal({ ...files, 'settings.json': Buffer.from(JSON.stringify({ enableBanking })), 'enablebanking.pem': Buffer.from(keyPem) }, PASS)).toString('base64');
  const setup = async () => (await call('GET', '/api/setup')).enableBanking;
  for (const bankSetup of [undefined, false, 'true', 1]) {
    fresh();
    assert.equal((await setup()).ownSetup, false);
    await call('POST', '/api/backup/restore', { data, passphrase: PASS, bankSetup });
    assert.equal((await setup()).configured, false, String(bankSetup));
  }
  await call('POST', '/api/backup/restore', { data, passphrase: PASS, bankSetup: true });
  const { configured, ownSetup } = await setup();
  assert.deepEqual([configured, ownSetup], [true, true]);
  fresh();
});

test('without a keychain: no saved passphrase and no automatic copy; Export asks each time', async () => {
  fresh(null);
  const status = await call('GET', '/api/backup');
  assert.deepEqual([status.keychain, status.canRemember, status.passphrase, status.cloud], ['file', false, null, null]);
  await assert.rejects(call('POST', '/api/backup/passphrase', { passphrase: PASS }), /no keychain/);
  await assert.rejects(call('POST', '/api/backup/folder', { folder: newFolder() }), /Export backup instead/);
  assert.ok(!raw().includes('spaces'));
  const typed = await call('POST', '/api/backup/export', { passphrase: PASS });
  await assert.doesNotReject(b.openBundle(Buffer.from(typed.data, 'base64'), PASS));
});

test('on Windows the DPAPI-sealed passphrase is in settings.json, and never in a backup file', async () => {
  fresh(kc.fakeKeychain('dpapi'));
  cloud.savePassphrase(PASS);
  const sealed = JSON.parse(raw()).backup.passphrase.sealed;
  assert.ok(sealed);
  assert.equal(cloud.savedPassphrase(), PASS);
  const { files } = await b.openBundle(await b.makeBundle(PASS), PASS);
  assert.ok(!files['settings.json'].includes(sealed));
});

test('the cloud folder is checked: whole path, there, a folder, outside the data folder', async () => {
  fresh();
  await assert.rejects(call('POST', '/api/backup/folder', { folder: newFolder() }), /Set a backup passphrase first/);
  cloud.savePassphrase(PASS);
  const file = join(newFolder(), 'a-file');
  writeFileSync(file, '');
  for (const [folder, error] of [['Dropbox/Munto', /whole path/], [join(newFolder(), 'missing'), /isn’t there/], [file, /not a folder/],
    [dir, /outside Munto’s data folder/], [join(dir, 'backups'), /outside|isn’t there/], ['/tmp/x\nnewline', /isn’t a folder path/]]) {
    await assert.rejects(call('POST', '/api/backup/folder', { folder }), error, folder);
  }
});

test('after each daily backup: munto-YYYY-MM-DD.mbak in the cloud folder, the last 14 kept, nothing else touched', async () => {
  fresh();
  cloud.savePassphrase(PASS);
  const folder = newFolder();
  writeFileSync(join(folder, 'munto-notes.txt'), 'mine');
  writeFileSync(join(folder, 'holiday.mbak'), 'mine too');
  cloud.setCloudFolder(folder);
  for (let d = 1; d <= 16; d++) await cloud.dailyBackup(day(d));
  const ours = readdirSync(folder).filter((n) => /^munto-.*\.mbak$/.test(n)).sort();
  assert.equal(ours.length, 14);
  assert.equal(ours[0], 'munto-2026-10-03.mbak');
  assert.equal(ours.at(-1), 'munto-2026-10-16.mbak');
  assert.ok(existsSync(join(folder, 'munto-notes.txt')) && existsSync(join(folder, 'holiday.mbak')), 'files that aren’t ours stay');
  assert.deepEqual(readdirSync(folder).filter((n) => n.includes('partial')), []);
  const { files } = await b.openBundle(readFileSync(join(folder, 'munto-2026-10-16.mbak')), PASS);
  assert.ok(files['budget.db'].length > 0);
  // Once a day: a second daily backup on the same day doesn't copy again.
  const status = cloud.backupStatus(day(16));
  assert.equal(status.cloud.daysAgo, 0);
  assert.equal(status.cloud.error, null);
  assert.equal(await cloud.copyToCloud({ now: day(16), due: true }), false);
});

test('a cloud folder that can’t be reached: the local backup still runs, and Settings says how long ago the last copy was', async () => {
  fresh();
  cloud.savePassphrase(PASS);
  const folder = newFolder();
  cloud.setCloudFolder(folder);
  await cloud.dailyBackup(day(17));
  rmSync(folder, { recursive: true, force: true }); // the drive is unplugged, the cloud app is gone
  const local = () => readdirSync(join(dir, 'backups')).filter((n) => n.startsWith('2026-10-20') && n.endsWith('-daily'));
  await assert.doesNotReject(cloud.dailyBackup(day(20)));
  assert.equal(local().length, 1, 'the local backup was made');
  const status = await call('GET', '/api/backup');
  assert.equal(status.cloud.folder.endsWith(folder.split('/').at(-1)), true);
  assert.match(status.cloud.error, /isn’t there/);
  assert.equal(cloud.backupStatus(day(20)).cloud.daysAgo, 3);
  // Back again: the next try copies, and the warning goes.
  mkdirSync(folder);
  await cloud.copyToCloud({ now: day(20), due: true });
  assert.equal(cloud.backupStatus(day(20)).cloud.error, null);
  assert.equal(cloud.backupStatus(day(20)).cloud.daysAgo, 0);
});

test('turning the copy off forgets the folder; the files in it stay', async () => {
  const folder = newFolder();
  fresh();
  cloud.savePassphrase(PASS);
  await call('POST', '/api/backup/folder', { folder });
  assert.equal(readdirSync(folder).filter((n) => n.endsWith('.mbak')).length, 1, 'the first copy right away');
  const status = await call('POST', '/api/backup/folder', { folder: null });
  assert.equal(status.cloud, null);
  assert.equal(readdirSync(folder).filter((n) => n.endsWith('.mbak')).length, 1);
});
