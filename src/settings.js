// App settings that aren't yours to budget with: how Munto talks to Enable Banking. They live in
// settings.json in your data folder (set on the Settings page), readable only by you. The private key goes
// into the system keychain (keychain.js), like the AI keys; without one, or when it won't take the key, it
// stays next to settings.json as enablebanking.pem (600), as before. Values in .env still win, so an existing
// setup keeps working, and a key file named in .env stays where you put it.
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { PROJECT, dbPath, privateDir, privateFile } from './paths.js';
import { readSecret, saveSecret, where as keychainWhere } from './keychain.js';
import { tr } from './i18n.js';

export const DEFAULT_REDIRECT = 'https://localhost:3443/callback';
const folder = () => dirname(dbPath());
const file = () => join(folder(), 'settings.json');
export const keyFile = () => join(folder(), 'enablebanking.pem');

export function loadSettings() {
  try { return JSON.parse(readFileSync(file(), 'utf8')); } catch { return {}; }
}

export function saveSettings(settings) {
  privateDir(folder());
  writeFileSync(file(), JSON.stringify(settings, null, 2) + '\n', { mode: 0o600 });
  privateFile(file());
}

// ---------- the key ----------
// In the keychain under "enablebanking:<keyId>", where keyId is a fingerprint of the key's public half: the
// same key always lands in the same item, and a new key in a new one, so saving or restoring a key never
// overwrites another key. settings.json keeps only where it is (keyStore), keyId and, on Windows, the
// encrypted key (sealedKey). The keychain takes one line of plain characters (keychain.js), so the key goes in
// as its DER bytes in base64url (about 1,600 characters for a 2048-bit key, 3,200 for 4096).

const KEY_ID = /^[0-9a-f]{16}$/;
const KEY_FIELDS = ['keyStore', 'keyId', 'sealedKey'];
export const keyIdOf = (pem) => createHash('sha256').update(createPublicKey(pem).export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16);
const keyItem = (id) => `enablebanking:${id}`;
const encodeKey = (pem) => createPrivateKey(pem).export({ type: 'pkcs8', format: 'der' }).toString('base64url');
const decodeKey = (text) => createPrivateKey({ key: Buffer.from(text, 'base64url'), format: 'der', type: 'pkcs8' }).export({ type: 'pkcs8', format: 'pem' });
const isRsaKey = (pem) => { try { return createPrivateKey(pem).asymmetricKeyType === 'rsa'; } catch { return false; } };

// Puts the key in the keychain, changing the `enableBanking` settings in place (saved by the caller). Returns
// true when the keychain has it (saved and read back the same), false when it must stay in the file.
function storeKey(s, pem) {
  const id = keyIdOf(pem);
  let stored = null;
  try { stored = saveSecret(keyItem(id), encodeKey(pem), { version: id }); } catch { /* no keychain, locked, refused or too long */ }
  s.keyId = id;
  s.keyStore = stored ? stored.where : 'file';
  if (stored?.sealed) s.sealedKey = stored.sealed; else delete s.sealedKey;
  return !!stored;
}

// A key an older version left in the data folder (no keyStore yet) moves to the keychain, once: it's saved,
// read back, and only then is the file removed. One the keychain won't take stays in the file, marked as such,
// until you save it again on the Settings page. A file that isn't a key is left alone.
function moveOldKey() {
  if (!existsSync(keyFile())) return;
  const settings = loadSettings();
  const s = settings.enableBanking;
  if (!s || typeof s !== 'object' || s.keyStore) return;
  let pem;
  try { pem = readFileSync(keyFile(), 'utf8'); } catch { return; }
  if (!isRsaKey(pem)) return;
  const kept = storeKey(s, pem);
  saveSettings(settings);
  // saveSecret has read it back from the keychain; it must also turn back into the same key.
  if (!kept) return;
  let back = null;
  try { back = keyIdOf(keychainKey(s)); } catch { /* not a key */ }
  if (back === s.keyId) rmSync(keyFile(), { force: true });
}

// The key saved for this data folder (keychain or file), never one from .env; null when there's none or the
// keychain won't give it (saved on another kind of system, or locked).
function keychainKey(s) {
  if (!s?.keyStore || s.keyStore === 'file' || s.keyStore !== keychainWhere() || !KEY_ID.test(s.keyId ?? '')) return null;
  const value = readSecret(keyItem(s.keyId), { sealed: s.sealedKey, version: s.keyId });
  try { return value ? decodeKey(value) : null; } catch { return null; }
}
export function storedKey(s, file = keyFile()) {
  const fromKeychain = keychainKey(s);
  if (fromKeychain) return fromKeychain;
  try { return existsSync(file) ? readFileSync(file, 'utf8') : null; } catch { return null; }
}

// The key to sign with: the file named in .env, or the saved one.
export function enableBankingKey(eb = enableBanking()) {
  if (eb.keyFromEnv) { try { return eb.keyPath ? readFileSync(eb.keyPath, 'utf8') : null; } catch { return null; } }
  return storedKey(loadSettings().enableBanking);
}

// What Enable Banking needs, and where each value came from. `keyStore` says where the key is: 'keychain',
// 'dpapi', 'secret-service', 'file' (the data folder), '.env', or null when there's none.
export function enableBanking(env = process.env) {
  moveOldKey();
  const s = loadSettings().enableBanking ?? {};
  const keyFromEnv = env.EB_PRIVATE_KEY_PATH ? (isAbsolute(env.EB_PRIVATE_KEY_PATH) ? env.EB_PRIVATE_KEY_PATH : join(PROJECT, env.EB_PRIVATE_KEY_PATH)) : null;
  // A key set up the .env way is a file you saved yourself, often readable by every account on the computer:
  // it gets the same 600 as the one saved from the Settings page.
  if (keyFromEnv) privateFile(keyFromEnv);
  const keyPath = keyFromEnv ?? (existsSync(keyFile()) ? keyFile() : null);
  const inKeychain = s.keyStore && s.keyStore !== 'file' && s.keyStore === keychainWhere();
  return {
    appId: env.EB_APP_ID || s.appId || null,
    keyPath,
    keyFromEnv: !!keyFromEnv,
    keyStore: keyFromEnv ? '.env' : inKeychain ? s.keyStore : keyPath ? 'file' : null,
    country: env.EB_COUNTRY || s.country || 'BE',
    redirectUrl: env.EB_REDIRECT_URL || s.redirectUrl || DEFAULT_REDIRECT,
    source: env.EB_APP_ID ? '.env' : s.appId ? 'settings' : null,
  };
}

export const isConfigured = (eb = enableBanking()) => !!(eb.appId && enableBankingKey(eb));

// Does this computer have an Enable Banking setup of its own? Then a restore keeps it (bundle.js). A saved one
// counts when it has an application ID and a key: one that can be read, or a note of where it is (a locked
// keychain mustn't make your setup look like none). An ID or a key from .env always counts:
// it wins over saved settings, so a backup's would do nothing, or mix its key or redirect URL with yours.
export function hasOwnSetup(env = process.env) {
  if (env.EB_APP_ID || env.EB_PRIVATE_KEY_PATH) return true;
  const s = loadSettings().enableBanking;
  return !!(s?.appId && (s.keyStore || storedKey(s)));
}

// Checks what you pasted and chose before anything is saved. Returns the cleaned-up values.
export function checkEnableBanking({ appId, keyPem, country, redirectUrl }) {
  const id = String(appId ?? '').trim().toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
    throw new Error(tr('The application ID looks like 8-4-4-4-12 letters and digits, e.g. aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'));
  }
  const pem = String(keyPem ?? '').trim();
  try {
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyType !== 'rsa') throw new Error('not RSA');
  } catch {
    throw new Error(tr('That file isn’t the private key from Enable Banking: choose the .pem file you downloaded when you registered the application'));
  }
  const cc = String(country ?? 'BE').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) throw new Error(tr('The country is a two-letter code, like BE'));
  let redirect = String(redirectUrl ?? '').trim() || DEFAULT_REDIRECT;
  try { if (new URL(redirect).protocol !== 'https:') throw new Error(); } catch { throw new Error(tr('The redirect URL must be an https address, the same as on your Enable Banking application')); }
  return { appId: id, keyPem: `${pem}\n`, country: cc, redirectUrl: redirect };
}

// Saves what was checked. The key goes into the keychain; only when it won't take it is it written to the file.
// settings.json is written after the key is safely somewhere, and an old file goes only after that.
export function saveEnableBanking({ appId, keyPem, country, redirectUrl }) {
  privateDir(folder());
  const eb = { appId, country, redirectUrl };
  const kept = storeKey(eb, keyPem);
  if (!kept) {
    writeFileSync(keyFile(), keyPem, { mode: 0o600 });
    privateFile(keyFile());
  }
  const settings = loadSettings();
  settings.enableBanking = eb;
  saveSettings(settings);
  if (kept) rmSync(keyFile(), { force: true });
}

// For backups (bundle.js): the key fields that only work on this computer.
export const KEY_SETTINGS = KEY_FIELDS;
