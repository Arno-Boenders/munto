// Secrets (the AI keys, the backup passphrase, the Enable Banking key) in the system's own keychain, through the tools every system already has, so no
// new dependency:
//   macOS    the login Keychain, through /usr/bin/security
//   Windows  DPAPI through Windows PowerShell: encrypted for your Windows account, and the encrypted text is
//            what's saved (in settings.json); only your account on this computer can decrypt it
//   Linux    the Secret Service (GNOME Keyring, KWallet) through secret-tool, when it's installed
// Without any of those, `where()` is 'file' and the caller keeps the key in the data folder as before.
//
// A secret never goes on a command line (other accounts on the computer can see process arguments), only on
// stdin, and never into an error message. Each value is read once per process and kept in memory.
// Under `node --test` the keychain is an in-memory fake, so tests never touch yours.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';

export const SERVICE = 'Munto';

// Real API keys are printable ASCII without spaces; leaving out quotes and backslashes too means nothing in
// a key can break out of the quoting `security -i` reads.
const SAFE = /^[!#-&(-[\]-~]+$/;
const UNSAFE = 'That key has a space, quote, line break or another character API keys don’t have: copy it again from the provider';
export function checkSecret(value) {
  if (typeof value !== 'string' || !SAFE.test(value)) throw new Error(UNSAFE);
  if (value.length < 8) throw new Error('That key is too short to be an API key: copy all of it');
  if (value.length > 512) throw new Error('That key is too long to be an API key: copy only the key');
}
// What any secret is stored as: the same characters, and short enough for one line of `security -i`, which
// reads at most 4096 bytes a line (longer and it would keep a cut-off value). Longer or other values (an
// RSA key, a passphrase) are encoded by the caller first, as base64url.
export const MAX_STORED = 3800;
function checkStored(value) {
  if (typeof value !== 'string' || !SAFE.test(value)) throw new Error(UNSAFE);
  if (value.length < 8 || value.length > MAX_STORED) throw new Error('The keychain can’t take that value');
}
const NAME = /^[A-Za-z0-9:._-]{1,100}$/;
const checkName = (name, what = 'name') => { if (typeof name !== 'string' || !NAME.test(name)) throw new Error(`Not a valid keychain ${what}`); };

const OPTS = { encoding: 'utf8', timeout: 30_000, windowsHide: true };

// ---------- the backends: { where, write(name, value) → sealed text or undefined, read(name, sealed) → value or null } ----------

// The macOS Keychain. An item made by `security` can be read by `security` without a prompt, so the scheduled
// sync and the command line read it too. `service` is a parameter so a self-test never touches Munto's own.
export function macKeychain(service = SERVICE, { run = spawnSync, bin = '/usr/bin/security' } = {}) {
  checkName(service, 'service');
  return {
    where: 'keychain',
    write(name, value) {
      checkName(name); checkStored(value);
      // `security -i` reads the command from stdin, so the key isn't in the process list.
      const r = run(bin, ['-i'], { ...OPTS, input: `add-generic-password -U -s "${service}" -a "${name}" -w "${value}"\n` });
      if (r.error || r.status !== 0) throw new Error('The Keychain didn’t save the key');
    },
    read(name) {
      checkName(name);
      const r = run(bin, ['find-generic-password', '-s', service, '-a', name, '-w'], OPTS);
      if (r.status === 44) return null; // not there
      if (r.error || r.status !== 0) throw new Error('The Keychain didn’t give the key');
      return String(r.stdout).trim() || null;
    },
  };
}

// Windows: DPAPI for the current user (what Electron's safeStorage uses there too), in Windows PowerShell 5.1,
// which every Windows has. The script, with the value in base64, goes in on stdin.
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
export function windowsDpapi({ run = spawnSync, env = process.env } = {}) {
  const system = join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const bin = existsSync(system) ? system : 'powershell.exe';
  const ps = (action, base64) => {
    const script = `Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::${action}([Convert]::FromBase64String('${base64}'), $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser))\n`;
    const r = run(bin, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '-'], { ...OPTS, input: script });
    const out = r.error || r.status !== 0 ? '' : String(r.stdout).trim().split(/\r?\n/).at(-1).trim();
    if (!BASE64.test(out)) throw new Error('Windows didn’t encrypt or decrypt the key');
    return out;
  };
  return {
    where: 'dpapi',
    write(name, value) {
      checkName(name); checkStored(value);
      return ps('Protect', Buffer.from(value, 'utf8').toString('base64'));
    },
    read(name, sealed) {
      checkName(name);
      // From settings.json, so checked before it goes into the script.
      if (!sealed) return null;
      if (typeof sealed !== 'string' || !BASE64.test(sealed)) throw new Error('The encrypted key is damaged');
      return Buffer.from(ps('Unprotect', sealed), 'base64').toString('utf8') || null;
    },
  };
}

// Linux: the Secret Service through secret-tool (libsecret). `store` reads the secret from stdin.
export function secretService(service = SERVICE, { run = spawnSync, bin = 'secret-tool' } = {}) {
  checkName(service, 'service');
  return {
    where: 'secret-service',
    write(name, value) {
      checkName(name); checkStored(value);
      const r = run(bin, ['store', '--label', `${service} (${name})`, 'service', service, 'account', name], { ...OPTS, input: value });
      if (r.error || r.status !== 0) throw new Error('The keyring didn’t save the key');
    },
    read(name) {
      checkName(name);
      const r = run(bin, ['lookup', 'service', service, 'account', name], OPTS);
      if (r.error) throw new Error('The keyring didn’t give the key');
      return r.status === 0 ? String(r.stdout).trim() || null : null; // 1: not there (or the keyring said no)
    },
  };
}

// For tests: an in-memory keychain. `items` shows what's in it.
export function fakeKeychain(where = 'keychain') {
  const items = new Map();
  return {
    where, items,
    write(name, value) { checkName(name); checkStored(value); items.set(name, value); return where === 'dpapi' ? Buffer.from(value).toString('base64') : undefined; },
    read(name, sealed) { return where === 'dpapi' ? (sealed ? Buffer.from(sealed, 'base64').toString() : null) : items.get(name) ?? null; },
  };
}

const onPath = (file, env) => String(env.PATH ?? '').split(delimiter).some((dir) => dir && existsSync(join(dir, file)));

// The keychain this computer has, or null (then keys stay in the data folder).
export function systemKeychain(platform = process.platform, env = process.env) {
  if (env.NODE_TEST_CONTEXT || process.execArgv.includes('--test')) return fakeKeychain();
  if (platform === 'darwin') return existsSync('/usr/bin/security') ? macKeychain() : null;
  if (platform === 'win32') return windowsDpapi({ env });
  // secret-tool needs a session bus to reach the keyring; without one (a server, ssh) it can only fail.
  const bus = env.DBUS_SESSION_BUS_ADDRESS || (env.XDG_RUNTIME_DIR && existsSync(join(env.XDG_RUNTIME_DIR, 'bus')));
  return bus && onPath('secret-tool', env) ? secretService() : null;
}

// ---------- what the rest of Munto uses ----------

let backend;
const cache = new Map(); // name → { tag, value }
const current = () => (backend === undefined ? (backend = systemKeychain()) : backend);

// Tests swap in another keychain (null: none).
export function useKeychain(b) { backend = b; cache.clear(); }

export const where = () => current()?.where ?? 'file';

// Saves a secret and reads it back. Throws (without the value) when there's no keychain, it refuses, or what
// comes back isn't the same: then the caller keeps the key where it was. Returns where it went and, for
// DPAPI, the encrypted text to save. `version` (e.g. the key's last characters) tells other processes that
// their cached value is out of date.
export function saveSecret(name, value, { version } = {}) {
  checkName(name); checkStored(value);
  const b = current();
  if (!b) throw new Error('There’s no keychain on this computer');
  const sealed = b.write(name, value) ?? null;
  let back = null;
  try { back = b.read(name, sealed); } catch { /* counts as not kept */ }
  if (back !== value) throw new Error('The keychain didn’t keep the key');
  cache.set(name, { tag: `${sealed ?? ''}|${version ?? ''}`, value });
  return { where: b.where, sealed };
}

// The secret, or null when it isn't there or the keychain can't be read. Read once per process.
export function readSecret(name, { sealed, version } = {}) {
  const tag = `${sealed ?? ''}|${version ?? ''}`;
  const hit = cache.get(name);
  if (hit && hit.tag === tag) return hit.value;
  let value = null;
  try { const b = current(); if (b) value = b.read(name, sealed ?? null) ?? null; } catch { /* locked, refused or gone */ }
  cache.set(name, { tag, value });
  return value;
}
