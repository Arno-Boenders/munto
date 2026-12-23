// Backups that survive losing this computer: the backup passphrase, kept in the system keychain, and a copy
// of every daily backup as an encrypted file (bundle.js) in a folder you choose, such as iCloud Drive,
// Dropbox or OneDrive, which takes it to your other computers. No account and no server of ours.
//
// The passphrase is only ever in the keychain (keychain.js), never in a file. Without a keychain (Linux
// without secret-tool) there's nowhere safe to keep it: then there's no automatic copy, and Export backup
// asks for the passphrase each time.
//
// settings.json keeps this computer's part, under `backup` (never in a backup file itself):
//   id          random, names the keychain item, so a test data folder never overwrites yours
//   passphrase  { store, version, sealed?, setAt }: where it is, a tag that tells other processes it changed,
//               and on Windows the DPAPI-encrypted text
//   cloud       { folder, lastCopy, lastTry, error }: the folder and how the last copy went
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { backedUpToday, backup } from './backup.js';
import { BundleError, bundleName, checkPassphrase, makeBundle } from './bundle.js';
import { readSecret, saveSecret, where } from './keychain.js';
import { dbPath } from './paths.js';
import { loadSettings, saveSettings } from './settings.js';
import { tr } from './i18n.js';

export const KEEP = 14;
const OURS = /^munto-\d{4}-\d{2}-\d{2}\.mbak$/;
const DAY = 24 * 60 * 60_000;

const section = (settings) => (settings.backup && typeof settings.backup === 'object' ? settings.backup : (settings.backup = {}));
const itemName = (b) => `${b.id}:backup`;
// The keychain takes printable ASCII without spaces or quotes (keychain.js): a passphrase can have any
// character, so it goes in as base64url.
const encode = (p) => Buffer.from(p, 'utf8').toString('base64url');
const decode = (v) => Buffer.from(v, 'base64url').toString('utf8');

// Can this computer keep the passphrase (and so copy to the cloud folder by itself)?
export const canRemember = () => where() !== 'file';

// ---------- the passphrase ----------

// Saves the passphrase in the keychain, replacing the one before. Only new backups use it: older files still
// open with the passphrase they were made with.
export function savePassphrase(passphrase) {
  checkPassphrase(passphrase);
  if (!canRemember()) throw new BundleError(tr('This computer has no keychain to keep the passphrase in: Munto asks for it each time you export instead'));
  const settings = loadSettings();
  const b = section(settings);
  if (!/^[0-9a-f]{16}$/.test(b.id ?? '')) b.id = randomBytes(8).toString('hex');
  const version = randomBytes(6).toString('hex');
  let stored;
  try { stored = saveSecret(itemName(b), encode(passphrase), { version }); } catch { throw new BundleError(tr('The keychain didn’t keep the passphrase. Unlock it and try again.')); }
  b.passphrase = { store: stored.where, version, ...(stored.sealed ? { sealed: stored.sealed } : {}), setAt: new Date().toISOString() };
  saveSettings(settings);
}

// Is one recorded, readable right now or not (a locked keychain mustn't make it look like there's none)?
export const hasPassphrase = () => !!loadSettings().backup?.passphrase;

// The saved passphrase, or null (none set, set on another kind of system, or the keychain won't give it).
export function savedPassphrase(settings = loadSettings()) {
  const b = settings.backup;
  const p = b?.passphrase;
  if (!p || !/^[0-9a-f]{16}$/.test(b.id ?? '') || p.store !== where()) return null;
  const value = readSecret(itemName(b), { sealed: p.sealed, version: p.version });
  return value ? decode(value) : null;
}

// ---------- the cloud folder ----------

// A folder you chose (typed or picked): absolute, there, a folder, not inside Munto's data folder (a copy
// there is lost with it), and one Munto can write in. Returns its real path.
export function checkFolder(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) throw new BundleError(tr('Choose a folder'));
  if (text.length > 1024 || /[\0-\x1f]/.test(text)) throw new BundleError(tr('That isn’t a folder path'));
  if (!isAbsolute(text)) throw new BundleError(tr('Type the whole path of the folder, starting from the top (like /Users/you/Dropbox/Munto)'));
  let real;
  try { real = realpathSync(text); } catch { throw new BundleError(tr('That folder isn’t there. Create it first, or choose another.')); }
  if (!statSync(real).isDirectory()) throw new BundleError(tr('That’s a file, not a folder'));
  let data = dirname(dbPath());
  try { data = realpathSync(data); } catch { /* not made yet */ }
  const inside = relative(data, real);
  if (!inside || (!inside.startsWith('..') && !isAbsolute(inside))) throw new BundleError(tr('Choose a folder outside Munto’s data folder: the copy is for when that folder is lost'));
  const probe = join(real, `.munto-check-${process.pid}`);
  try { writeFileSync(probe, ''); rmSync(probe, { force: true }); } catch { throw new BundleError(tr('Munto can’t write in that folder. Choose one that’s yours.')); }
  return real;
}

// Turns the copy on (with a folder) or off (null).
export function setCloudFolder(folder) {
  const settings = loadSettings();
  const b = section(settings);
  if (folder == null) {
    delete b.cloud;
  } else {
    if (!canRemember()) throw new BundleError(tr('Without a keychain Munto can’t copy by itself: use Export backup instead'));
    if (!savedPassphrase(settings)) throw new BundleError(tr('Set a backup passphrase first'));
    const real = checkFolder(folder);
    b.cloud = real === b.cloud?.folder ? b.cloud : { folder: real, lastCopy: null, lastTry: null, error: null };
  }
  saveSettings(settings);
}

// Why a copy didn't work, in a sentence (the folder's path is shown next to it on the Settings page).
function reason(err) {
  if (err instanceof BundleError) return err.message;
  if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return tr('The folder isn’t there. Is the drive connected, or the cloud app running?');
  if (err?.code === 'EACCES' || err?.code === 'EPERM' || err?.code === 'EROFS') return tr('Munto isn’t allowed to write in the folder');
  if (err?.code === 'ENOSPC' || err?.code === 'EDQUOT') return tr('The disk is full');
  return err?.code ? tr('The copy didn’t work ({code})', { code: err.code }) : tr('The copy didn’t work');
}

const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Writes today's munto-YYYY-MM-DD.mbak into the cloud folder and keeps the last 14 of them (only files with
// exactly that name are ever removed). Never throws: how it went is saved for the Settings page. `due`: only
// when there's no copy from today yet. Returns true when a copy was written.
export async function copyToCloud({ now = new Date(), due = false } = {}) {
  const settings = loadSettings();
  const cloud = settings.backup?.cloud;
  if (!cloud?.folder || !canRemember()) return false;
  if (due && cloud.lastCopy && localDay(new Date(cloud.lastCopy)) === localDay(now)) return false;
  let error = null;
  try {
    const passphrase = savedPassphrase(settings);
    if (!passphrase) throw new BundleError(tr('The backup passphrase isn’t in the keychain any more: set it again under Settings → Backups'));
    if (!statSync(cloud.folder).isDirectory()) throw Object.assign(new Error('not a folder'), { code: 'ENOTDIR' });
    const data = await makeBundle(passphrase);
    const name = bundleName(now);
    const tmp = join(cloud.folder, `.${name}.partial-${process.pid}`);
    try {
      writeFileSync(tmp, data, { mode: 0o600 });
      renameSync(tmp, join(cloud.folder, name));
    } finally {
      rmSync(tmp, { force: true });
    }
    const ours = readdirSync(cloud.folder).filter((n) => OURS.test(n)).sort();
    for (const old of ours.slice(0, Math.max(0, ours.length - KEEP))) rmSync(join(cloud.folder, old), { force: true });
  } catch (err) {
    error = reason(err);
  }
  // Saved again from what's on disk now: making the bundle took a moment, and the Settings page may have
  // changed something meanwhile.
  const fresh = loadSettings();
  const c = fresh.backup?.cloud;
  if (c?.folder !== cloud.folder) return false;
  c.lastTry = now.toISOString();
  c.error = error;
  if (!error) c.lastCopy = now.toISOString();
  saveSettings(fresh);
  return !error;
}

// The daily backup (before the first sync of the day), then the copy to the cloud folder when today's isn't
// there yet. A cloud folder that can't be reached never stops the local backup or the sync.
export async function dailyBackup(now = new Date()) {
  if (!backedUpToday(now)) backup('daily', now);
  await copyToCloud({ now, due: true });
}

// What the Settings page shows. Never the passphrase.
export function backupStatus(now = new Date()) {
  const settings = loadSettings();
  const b = settings.backup ?? {};
  const cloud = b.cloud?.folder ? b.cloud : null;
  const days = (iso) => (iso ? Math.max(0, Math.round((new Date(localDay(now)) - new Date(localDay(new Date(iso)))) / DAY)) : null);
  return {
    keychain: where(),
    canRemember: canRemember(),
    passphrase: savedPassphrase(settings) ? { setAt: b.passphrase.setAt ?? null } : null,
    cloud: cloud && canRemember() ? {
      folder: cloud.folder, lastCopy: cloud.lastCopy ?? null, daysAgo: days(cloud.lastCopy), error: cloud.error ?? null,
      there: existsSync(cloud.folder),
    } : null,
    // The desktop app can show a folder picker (the browser can't tell Munto a folder's path).
    canChoose: typeof globalThis.__muntoApp?.chooseFolder === 'function',
  };
}
