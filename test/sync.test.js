// What a sync says when the bank, or Enable Banking, answers with an error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup } from './fixture.js';

const { dir, db } = await setup({ today: '2026-10-16' });
const keyPath = join(dir, 'key.pem');
writeFileSync(keyPath, generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }));

const syncWith = (answer) => new Promise((resolve) => {
  execFile(process.execPath,
    ['--disable-warning=ExperimentalWarning', '--import', new URL('./fake-bank.mjs', import.meta.url).href, fileURLToPath(new URL('../src/sync.js', import.meta.url))],
    { env: { ...process.env, MUNTO_DATA_DIR: dir, EB_APP_ID: 'test-app', EB_PRIVATE_KEY_PATH: keyPath, FAKE_BANK: answer } },
    (error, stdout, stderr) => resolve({ ok: !error, output: stdout + stderr }));
});

test('a failure at the bank says what to do, without your IBAN or the account’s id', async () => {
  const { ok, output } = await syncWith('400 {"code":400,"message":"Error interacting with ASPSP","error":"ASPSP_ERROR","detail":null}');
  assert.equal(ok, false, 'still a failed sync');
  assert.match(output, /! Test bank: your bank didn’t respond properly\. Try again later\. If it keeps happening, connect it again: Accounts, then Connect a bank\./);
  assert.doesNotMatch(output, /BE11000000000011|accounts\/a1|ASPSP/);
  assert.equal(db.prepare("SELECT last_synced FROM accounts WHERE uid = 'a1'").get().last_synced, null);
});

test('other errors keep their own words', async () => {
  for (const answer of ['401 {"code":401,"error":"UNAUTHORIZED"}', '502 <html>Bad gateway</html>', '500 null']) {
    const { ok, output } = await syncWith(answer);
    assert.equal(ok, false);
    assert.match(output, new RegExp(`Enable Banking GET .* failed \\(${answer.slice(0, 3)}\\)`));
    assert.doesNotMatch(output, /didn’t respond properly/);
  }
});
