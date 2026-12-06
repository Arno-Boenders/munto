// AI keys in the system keychain. An in-memory keychain stands in for the real one (keychain.js does that by
// itself under node --test), and the real backends run against a recorder instead of the real tools, so
// nothing here touches your keychain. Only on Windows does a real DPAPI round trip run (it stores nothing).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setup } from './fixture.js';

const { dir } = await setup({ today: '2026-10-16' });
process.env.CLAUDE_BIN = process.execPath;
for (const k of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'PERPLEXITY_API_KEY']) delete process.env[k];
const ai = await import('../src/ai.js');
const kc = await import('../src/keychain.js');

const settingsFile = () => join(dir, 'settings.json');
const raw = () => readFileSync(settingsFile(), 'utf8');
const writeSettings = (s) => writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
const fresh = (b = kc.fakeKeychain()) => { kc.useKeychain(b); writeSettings({}); return b; };

test('under node --test the keychain is a fake one, never yours', () => {
  assert.equal(kc.systemKeychain().items instanceof Map, true);
});

test('a saved key is in the keychain, not in settings.json; the hint is its last 4', () => {
  const chain = fresh();
  ai.saveAi({ provider: 'anthropic', model: 'claude-x', key: '  sk-ant-made-up-9876 ' });
  assert.ok(!raw().includes('sk-ant-made-up'), 'not in the file');
  const s = JSON.parse(raw()).ai;
  assert.match(s.keychainId, /^[0-9a-f]{16}$/);
  assert.deepEqual([s.keyStore.anthropic, s.keyHints.anthropic, s.keys], ['keychain', '…9876', undefined]);
  assert.equal(chain.items.get(`${s.keychainId}:anthropic`), 'sk-ant-made-up-9876');
  assert.equal(ai.aiSettings().key, 'sk-ant-made-up-9876');
  assert.equal(ai.savedKey('anthropic'), 'sk-ant-made-up-9876');
  const status = ai.aiStatus();
  assert.deepEqual([status.keys.anthropic, status.keyStore.anthropic, status.keychain], ['…9876', 'keychain', 'keychain']);
  assert.ok(!JSON.stringify(status).includes('made-up'));
});

test('each value is read from the keychain once per process', () => {
  const chain = fresh();
  ai.saveAi({ provider: 'openai', key: 'sk-made-up-0001' });
  let reads = 0;
  const read = chain.read;
  chain.read = (...a) => { reads++; return read(...a); };
  kc.useKeychain(chain); // empties the cache, as a new process would have it
  for (let i = 0; i < 3; i++) assert.equal(ai.aiSettings().key, 'sk-made-up-0001');
  assert.equal(reads, 1);
  ai.saveAi({ provider: 'openai', key: 'sk-made-up-0002' }); // a save updates the cache
  assert.equal(ai.aiSettings().key, 'sk-made-up-0002');
  assert.equal(reads, 2, 'only the read-back after writing');
});

test('keys an older version left in settings.json move to the keychain, once', () => {
  const chain = fresh();
  writeSettings({ ai: { provider: 'openai', keys: { openai: 'sk-old-made-up-1111', gemini: 'fake-gemini-old-made-up-2222' } } });
  assert.equal(ai.aiSettings().key, 'sk-old-made-up-1111');
  const text = raw();
  assert.ok(!text.includes('old-made-up'), 'gone from the file');
  const s = JSON.parse(text).ai;
  assert.deepEqual(s.keyStore, { openai: 'keychain', gemini: 'keychain' });
  assert.deepEqual(s.keyHints, { openai: '…1111', gemini: '…2222' });
  assert.equal(chain.items.size, 2);
  assert.equal(ai.savedKey('gemini'), 'fake-gemini-old-made-up-2222');
});

test('a key the keychain won’t take, or gives back wrong, stays in the file', () => {
  const failing = { where: 'keychain', write() { throw new Error('locked'); }, read() { return null; } };
  fresh(failing);
  writeSettings({ ai: { provider: 'openai', keys: { openai: 'sk-old-made-up-3333' } } });
  assert.equal(ai.aiSettings().key, 'sk-old-made-up-3333');
  let s = JSON.parse(raw()).ai;
  assert.deepEqual([s.keys.openai, s.keyStore.openai], ['sk-old-made-up-3333', 'file']);
  const status = ai.aiStatus();
  assert.deepEqual([status.keys.openai, status.keyStore.openai, status.keychain], ['…3333', 'file', 'keychain']);

  const garbled = { where: 'keychain', write() {}, read() { return 'something-else'; } };
  fresh(garbled);
  writeSettings({ ai: { provider: 'openai', keys: { openai: 'sk-old-made-up-4444' } } });
  assert.equal(ai.aiSettings().key, 'sk-old-made-up-4444');
  s = JSON.parse(raw()).ai;
  assert.deepEqual([s.keys.openai, s.keyStore.openai], ['sk-old-made-up-4444', 'file']);

  // A new key typed in on the Settings page: the same.
  fresh(failing);
  ai.saveAi({ provider: 'perplexity', key: 'pplx-made-up-5555' });
  assert.equal(JSON.parse(raw()).ai.keys.perplexity, 'pplx-made-up-5555');
  assert.equal(ai.aiSettings().key, 'pplx-made-up-5555');
});

test('without any keychain the key stays in the file, and the Settings page can say so', () => {
  fresh(null);
  assert.equal(kc.where(), 'file');
  ai.saveAi({ provider: 'openai', key: 'sk-made-up-6666' });
  assert.equal(JSON.parse(raw()).ai.keys.openai, 'sk-made-up-6666');
  assert.equal(ai.aiSettings().key, 'sk-made-up-6666');
  assert.deepEqual([ai.aiStatus().keyStore.openai, ai.aiStatus().keychain], ['file', 'file']);
});

test('two data folders don’t share a key', () => {
  fresh();
  const own = process.env.DB_PATH;
  ai.saveAi({ provider: 'openai', key: 'sk-folder-one-7777' });
  const other = mkdtempSync(join(tmpdir(), 'munto-test-'));
  process.env.DB_PATH = join(other, 'test.db');
  try {
    assert.equal(ai.savedKey('openai'), null);
    ai.saveAi({ provider: 'openai', key: 'sk-folder-two-8888' });
    assert.equal(ai.aiSettings().key, 'sk-folder-two-8888');
  } finally { process.env.DB_PATH = own; }
  assert.equal(ai.aiSettings().key, 'sk-folder-one-7777');
});

test('a key saved on another kind of system isn’t looked for here', () => {
  fresh();
  writeSettings({ ai: { provider: 'openai', keychainId: '0123456789abcdef', keyStore: { openai: 'dpapi' }, keyHints: { openai: '…9999' }, sealedKeys: { openai: 'AAAA' } } });
  assert.equal(ai.aiSettings().key, null);
  assert.equal(ai.aiStatus().keys.openai, null);
});

test('keys with quotes, a line break or a space are refused, in plain words and without the key', () => {
  fresh();
  for (const bad of ['sk-made"up-1234', "sk-made'up-1234", 'sk-made-up\n-1234', 'sk-made up-1234', 'sk-made\\up-1234', 'sk-ü-made-up-1234']) {
    assert.throws(() => ai.saveAi({ provider: 'openai', key: bad }), (err) => /API keys don’t have/.test(err.message) && !err.message.includes('made'));
  }
  assert.throws(() => ai.saveAi({ provider: 'openai', key: 'sk-1' }), /too short/);
  assert.throws(() => ai.saveAi({ provider: 'openai', key: `sk-${'x'.repeat(600)}` }), /too long/);
  assert.equal(raw(), '{}', 'nothing saved');
});

// ---------- the real backends, against a recorder instead of the real tools ----------

const recorder = (answer = () => ({ status: 0, stdout: '' })) => {
  const calls = [];
  const run = (file, args, opts) => { calls.push({ file, args, input: opts.input }); return answer(file, args, opts); };
  return { calls, run };
};
const SECRET = 'sk-test-not-real-1234';

test('macOS: the key goes in on stdin to `security -i`, never as an argument', () => {
  const rec = recorder((file, args) => (args[0] === '-i' ? { status: 0, stdout: '' } : { status: 0, stdout: `${SECRET}\n` }));
  const mac = kc.macKeychain('Munto-selftest-abc', { run: rec.run });
  mac.write('0123456789abcdef:openai', SECRET);
  assert.equal(mac.read('0123456789abcdef:openai'), SECRET);
  assert.equal(rec.calls[0].file, '/usr/bin/security');
  assert.deepEqual(rec.calls[0].args, ['-i']);
  assert.equal(rec.calls[0].input, `add-generic-password -U -s "Munto-selftest-abc" -a "0123456789abcdef:openai" -w "${SECRET}"\n`);
  assert.deepEqual(rec.calls[1].args, ['find-generic-password', '-s', 'Munto-selftest-abc', '-a', '0123456789abcdef:openai', '-w']);
  for (const c of rec.calls) assert.ok(!c.args.join(' ').includes(SECRET));
  assert.equal(kc.macKeychain('Munto', { run: () => ({ status: 44, stdout: '' }) }).read('a:b'), null, 'not there');
  assert.equal(kc.macKeychain().where, 'keychain');
});

test('a key with a quote or a line break is refused before anything runs', () => {
  for (const backend of [kc.macKeychain, kc.secretService]) {
    const rec = recorder();
    const b = backend('Munto-selftest-abc', { run: rec.run });
    for (const bad of ['sk-test"; rm -rf ~; "1234', 'sk-test-not-real\n-1234', "sk-test-'not-real-1234"]) {
      assert.throws(() => b.write('a:b', bad), /API keys don’t have/);
    }
    assert.throws(() => b.write('a" -w "x', SECRET), /Not a valid keychain name/);
    assert.equal(rec.calls.length, 0, 'nothing was started');
  }
  const rec = recorder();
  assert.throws(() => kc.windowsDpapi({ run: rec.run }).write('a:b', 'sk-test"not-real-1234'), /API keys don’t have/);
  assert.throws(() => kc.macKeychain('Munto" -w "x'), /Not a valid keychain service/);
  assert.equal(rec.calls.length, 0);
});

test('a failing tool says so without the key', () => {
  const rec = recorder(() => ({ status: 1, stdout: '', stderr: `error with ${SECRET}` }));
  for (const b of [kc.macKeychain('Munto', { run: rec.run }), kc.windowsDpapi({ run: rec.run }), kc.secretService('Munto', { run: rec.run })]) {
    assert.throws(() => b.write('a:b', SECRET), (err) => !err.message.includes(SECRET) && !err.message.includes('not-real'));
  }
  const missing = recorder(() => ({ error: Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }) }));
  assert.throws(() => kc.secretService('Munto', { run: missing.run }).write('a:b', SECRET), /keyring didn’t save/);
  kc.useKeychain(kc.secretService('Munto', { run: missing.run }));
  assert.throws(() => kc.saveSecret('a:b', SECRET), (err) => !err.message.includes(SECRET));
  assert.equal(kc.readSecret('a:b'), null, 'a missing tool never throws on reading');
  kc.useKeychain(kc.fakeKeychain());
});

test('Windows: the key goes to PowerShell on stdin, base64-encoded, and the encrypted text is checked', () => {
  const sealedText = Buffer.from('made-up-encrypted').toString('base64');
  const rec = recorder((file, args, opts) => ({ status: 0, stdout: opts.input.includes('::Protect(') ? `${sealedText}\r\n` : `${Buffer.from(SECRET).toString('base64')}\r\n` }));
  const win = kc.windowsDpapi({ run: rec.run, env: { SystemRoot: join(tmpdir(), 'no-windows-here') } });
  assert.equal(win.where, 'dpapi');
  assert.equal(win.write('a:b', SECRET), sealedText);
  assert.equal(win.read('a:b', sealedText), SECRET);
  assert.equal(rec.calls[0].file, 'powershell.exe');
  assert.deepEqual(rec.calls[0].args, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '-']);
  assert.ok(rec.calls[0].input.includes(Buffer.from(SECRET).toString('base64')));
  assert.ok(!rec.calls[0].input.includes(SECRET), 'not even on stdin as it is');
  assert.ok(rec.calls[1].input.includes(sealedText));
  for (const c of rec.calls) assert.ok(!c.args.join(' ').includes(SECRET));
  assert.throws(() => win.read('a:b', "AAAA'); Remove-Item x; ('"), /damaged/);
  assert.equal(rec.calls.length, 2, 'a damaged encrypted key never reaches PowerShell');
  assert.equal(win.read('a:b', undefined), null);
});

test('Linux: secret-tool gets the key on stdin', () => {
  const rec = recorder((file, args) => (args[0] === 'store' ? { status: 0, stdout: '' } : { status: 0, stdout: SECRET }));
  const linux = kc.secretService('Munto-selftest-abc', { run: rec.run });
  linux.write('a:b', SECRET);
  assert.equal(linux.read('a:b'), SECRET);
  assert.deepEqual(rec.calls[0].args, ['store', '--label', 'Munto-selftest-abc (a:b)', 'service', 'Munto-selftest-abc', 'account', 'a:b']);
  assert.equal(rec.calls[0].input, SECRET);
  assert.deepEqual(rec.calls[1].args, ['lookup', 'service', 'Munto-selftest-abc', 'account', 'a:b']);
  assert.equal(kc.secretService('Munto', { run: () => ({ status: 1, stdout: '' }) }).read('a:b'), null);
});

test('which keychain each system gets (outside tests)', { skip: process.execArgv.includes('--test') && 'started with --test in this process' }, () => {
  assert.equal(kc.systemKeychain('win32', {}).where, 'dpapi');
  assert.equal(kc.systemKeychain('linux', { PATH: '' }), null, 'no secret-tool: the file');
  assert.equal(kc.systemKeychain('linux', { PATH: tmpdir(), DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere' }), null, 'secret-tool not on the PATH');
});

test('Windows: a real DPAPI round trip', { skip: process.platform !== 'win32' && 'only on Windows' }, () => {
  const win = kc.windowsDpapi();
  const sealed = win.write('0123456789abcdef:openai', SECRET);
  assert.ok(sealed && !sealed.includes(SECRET));
  assert.equal(win.read('0123456789abcdef:openai', sealed), SECRET);
});
