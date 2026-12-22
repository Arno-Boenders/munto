// A backup you can take to another computer: one encrypted file (.mbak) with everything Munto needs to carry
// on there. The local backups (backup.js) stay in the data folder; this one goes wherever you put it (a cloud
// folder, a USB stick) and opens only with your passphrase.
//
// In the file: budget.db (copied by SQLite itself, VACUUM INTO, as in backup.js), categories.json,
// settings.json without what only works on this computer (see portableSettings), and enablebanking.pem (the
// Enable Banking key, from the keychain or the data folder, wherever this computer keeps it), so the bank
// setup can come along. Export in the browser leaves the key out (see makeBundle). AI settings and keys are
// never in it: you choose them on each computer.
//
// The format, so it can change later:
//   "MUNTOBAK"        8 bytes
//   format version    1 byte (FORMAT)
//   Munto's version   1 byte length, then that many bytes of text ("0.5.0")
//   salt, iv          16 and 12 random bytes
//   the files         AES-256-GCM, with the key from the passphrase through scrypt; everything before it is
//                     authenticated too, so the version can't be changed without the passphrase
//   tag               16 bytes
// Inside, gzipped: for each file, its name (1 byte length + text), its size (4 bytes) and its bytes.
//
// Restoring treats the file as someone else's: every name is one of the four, the database has to be a sound
// SQLite database with Munto's tables, and only when all of it checks out is anything of yours replaced, after
// a backup of how it was (backup('restore')). Where your data goes stays this computer's choice: its AI
// settings and its Enable Banking setup are kept, and the backup's Enable Banking setup is only used when this
// computer has none and you said so (`bankSetup`), since someone else's would put their application on your
// next bank link.
import * as sqlite from 'node:sqlite';
import { createCipheriv, createDecipheriv, createPrivateKey, randomBytes, scrypt } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { backup } from './backup.js';
import { migrate, migrations } from './migrations.js';
import { PROJECT, configPath, dbPath, privateDir, privateFile } from './paths.js';
import { KEY_SETTINGS, hasOwnSetup, storedKey } from './settings.js';
import { compareVersions } from './updates.js';
import { isCurrency } from '../lib/money.js';
import { isLanguage } from '../lib/i18n.js';
import { tr } from './i18n.js';

const { DatabaseSync } = sqlite;
const MAGIC = Buffer.from('MUNTOBAK');
export const FORMAT = 1;
const SALT = 16;
const IV = 12;
const TAG = 16;
// scrypt at 128 MB and about half a second: slow enough that guessing passphrases for a copy in the cloud is
// expensive, quick enough for a daily copy.
const KDF = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const MAX_UNPACKED = 2 * 1024 ** 3;
// What can be in a bundle, and how big each may be. Anything else and the file isn't ours.
const FILES = { 'budget.db': MAX_UNPACKED, 'categories.json': 5 * 1024 ** 2, 'settings.json': 1024 ** 2, 'enablebanking.pem': 20_000 };

// A problem with the backup file or the passphrase, worded for the person restoring it.
export class BundleError extends Error {}

export const appVersion = () => JSON.parse(readFileSync(join(PROJECT, 'package.json'), 'utf8')).version;
const keyFrom = (passphrase, salt) => promisify(scrypt)(Buffer.from(passphrase.normalize('NFC'), 'utf8'), salt, 32, KDF);

// ---------- settings that travel ----------

// Used on the way out and on the way in (backups made by 0.6.0 have AI settings in them). The AI settings
// decide where your transactions are sent, so each computer has its own choice (and its own keys); the backup
// settings (where the passphrase is, the cloud folder) belong to this computer too.
export function portableSettings(settings) {
  const s = structuredClone(settings ?? {});
  delete s.backup;
  delete s.ai;
  // Where this computer keeps the Enable Banking key: the key itself travels as enablebanking.pem.
  if (s.enableBanking && typeof s.enableBanking === 'object') for (const k of KEY_SETTINGS) delete s.enableBanking[k];
  return s;
}

// ---------- packing ----------

function pack(files) {
  const parts = [];
  for (const [name, data] of Object.entries(files)) {
    const n = Buffer.from(name, 'utf8');
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    parts.push(Buffer.from([n.length]), n, size, data);
  }
  return Buffer.concat(parts);
}

function unpack(buf) {
  const files = {};
  let at = 0;
  const damaged = () => new BundleError(tr('The backup file is damaged: it doesn’t hold what a Munto backup holds'));
  while (at < buf.length) {
    const len = buf[at]; at += 1;
    if (at + len + 4 > buf.length) throw damaged();
    const name = buf.subarray(at, at + len).toString('utf8'); at += len;
    const size = buf.readUInt32BE(at); at += 4;
    if (!Object.hasOwn(FILES, name) || Object.hasOwn(files, name) || size > FILES[name] || at + size > buf.length) throw damaged();
    files[name] = buf.subarray(at, at + size); at += size;
  }
  if (!files['budget.db']) throw damaged();
  return files;
}

// ---------- the header ----------

function header(version, salt, iv) {
  const v = Buffer.from(version, 'utf8');
  if (v.length > 255) throw new Error('Version too long');
  return Buffer.concat([MAGIC, Buffer.from([FORMAT, v.length]), v, salt, iv]);
}

// What the header says, read without the passphrase. Refuses a file that isn't a Munto backup, and one a
// newer Munto made (this one may not understand it).
export function bundleInfo(buf) {
  const notOurs = () => new BundleError(tr('This isn’t a Munto backup file (.mbak)'));
  if (!Buffer.isBuffer(buf) || buf.length < MAGIC.length + 2 || !buf.subarray(0, MAGIC.length).equals(MAGIC)) throw notOurs();
  const format = buf[MAGIC.length];
  const len = buf[MAGIC.length + 1];
  const start = MAGIC.length + 2;
  const app = buf.subarray(start, start + len).toString('utf8');
  if (format > FORMAT || (/^\d+(\.\d+)*/.test(app) && compareVersions(app, appVersion()) > 0)) {
    throw new BundleError(/^[\w.-]{1,40}$/.test(app) ? tr('This backup was made by a newer Munto ({version}). Update Munto first, then restore it.', { version: app }) : tr('This backup was made by a newer Munto. Update Munto first, then restore it.'));
  }
  if (format < 1 || !/^[\w.-]{1,40}$/.test(app)) throw notOurs();
  const bodyAt = start + len + SALT + IV;
  if (buf.length < bodyAt + TAG) throw new BundleError(tr('The backup file is damaged: it’s cut short'));
  return { format, app, headerEnd: bodyAt };
}

// ---------- the passphrase ----------

// Any characters (spaces too: a few words work well), at least 10 of them.
export function checkPassphrase(passphrase) {
  if (typeof passphrase !== 'string' || !passphrase.length) throw new BundleError(tr('Type the backup passphrase'));
  if (/[\0-\x1f\x7f]/.test(passphrase)) throw new BundleError(tr('The passphrase can’t have line breaks or tabs in it'));
  if ([...passphrase].length < 10) throw new BundleError(tr('Use at least 10 characters for the passphrase: a few words you’ll remember work well'));
  if (Buffer.byteLength(passphrase, 'utf8') > 300) throw new BundleError(tr('That passphrase is too long: keep it under 200 characters'));
}

// ---------- encrypt and decrypt ----------

export async function seal(files, passphrase, version = appVersion()) {
  checkPassphrase(passphrase);
  const salt = randomBytes(SALT);
  const iv = randomBytes(IV);
  const head = header(version, salt, iv);
  const key = await keyFrom(passphrase, salt);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(head);
  const body = Buffer.concat([cipher.update(await promisify(gzip)(pack(files))), cipher.final()]);
  return Buffer.concat([head, body, cipher.getAuthTag()]);
}

// The files in a bundle, by name. Throws a BundleError for a wrong passphrase, a damaged file or one from a
// newer Munto.
export async function openBundle(buf, passphrase) {
  const info = bundleInfo(buf);
  if (typeof passphrase !== 'string' || !passphrase) throw new BundleError(tr('Type the passphrase this backup was made with'));
  const head = buf.subarray(0, info.headerEnd);
  const salt = head.subarray(head.length - SALT - IV, head.length - IV);
  const iv = head.subarray(head.length - IV);
  const key = await keyFrom(passphrase, salt);
  let packed;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(head);
    decipher.setAuthTag(buf.subarray(buf.length - TAG));
    packed = Buffer.concat([decipher.update(buf.subarray(info.headerEnd, buf.length - TAG)), decipher.final()]);
  } catch {
    // GCM can't tell the two apart: either way, not one byte of it is trusted.
    throw new BundleError(tr('That passphrase doesn’t open this backup, or the file is damaged'));
  }
  let raw;
  try { raw = await promisify(gunzip)(packed, { maxOutputLength: MAX_UNPACKED }); } catch { throw new BundleError(tr('The backup file is damaged: it can’t be unpacked')); }
  return { app: info.app, format: info.format, files: unpack(raw) };
}

// ---------- making one from your data ----------

// The bundle of what's in the data folder now. The database is copied by SQLite (consistent even while the
// app uses it), into a private folder next to it that's removed afterwards. `bankKey: false` leaves the Enable
// Banking key out, for a caller that may not be you (Export in the browser, see api.js).
export async function makeBundle(passphrase, { db = dbPath(), config = configPath(), bankKey = true } = {}) {
  checkPassphrase(passphrase);
  const folder = dirname(db);
  const files = {};
  const tmp = join(folder, `.bundle-${process.pid}-${randomBytes(4).toString('hex')}`);
  privateDir(tmp);
  try {
    const copy = join(tmp, 'budget.db');
    const conn = new DatabaseSync(db, { readOnly: true });
    try { conn.exec(`VACUUM INTO '${copy.replace(/'/g, "''")}'`); } finally { conn.close(); }
    privateFile(copy);
    files['budget.db'] = readFileSync(copy);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  if (existsSync(/*turbopackIgnore: true*/ config)) files['categories.json'] = readFileSync(/*turbopackIgnore: true*/ config);
  const settingsFile = join(folder, 'settings.json');
  let settings = {};
  if (existsSync(settingsFile)) {
    try { settings = JSON.parse(readFileSync(settingsFile, 'utf8')); } catch { /* unreadable: left out */ }
    files['settings.json'] = Buffer.from(JSON.stringify(portableSettings(settings), null, 2) + '\n');
  }
  const pem = bankKey ? storedKey(settings.enableBanking, join(folder, 'enablebanking.pem')) : null;
  if (pem) files['enablebanking.pem'] = Buffer.from(pem);
  return seal(files, passphrase);
}

export const bundleName = (now = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `munto-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.mbak`;
};

// ---------- checking what's in one ----------

const REQUIRED_TABLES = ['sessions', 'accounts', 'transactions'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The database, written to `file`, must be a sound SQLite database with Munto's tables, from this Munto or an
// older one, and without triggers or views (Munto makes none, and they'd run code on every change).
function checkDatabase(file) {
  let conn;
  try { conn = new DatabaseSync(file, { readOnly: true }); } catch { throw new BundleError(tr('The database in this backup can’t be opened')); }
  try {
    let ok = false;
    try { ok = conn.prepare('PRAGMA integrity_check').all().map((r) => Object.values(r)[0]).join() === 'ok'; } catch { /* not a database */ }
    if (!ok) throw new BundleError(tr('The database in this backup is damaged'));
    const objects = conn.prepare('SELECT type, name FROM sqlite_master').all();
    const tables = objects.filter((o) => o.type === 'table').map((o) => o.name);
    if (!REQUIRED_TABLES.every((t) => tables.includes(t))) throw new BundleError(tr('The database in this backup isn’t a Munto database'));
    if (objects.some((o) => o.type === 'trigger' || o.type === 'view')) throw new BundleError(tr('The database in this backup has things in it Munto never makes; it isn’t restored'));
    const version = conn.prepare('PRAGMA user_version').get().user_version;
    if (version > (migrations.at(-1)?.version ?? 0)) throw new BundleError(tr('This backup was made by a newer Munto. Update Munto first, then restore it.'));
  } finally {
    conn.close();
  }
}

function parseJson(buf, damaged) {
  let value;
  try { value = JSON.parse(buf.toString('utf8')); } catch { throw new BundleError(damaged); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BundleError(damaged);
  return value;
}

// What a change of home currency left (currency.js) is only kept when it checks out: a rule's or recurring
// cost's currency would otherwise match the wrong payments, and the record of the change put back wrong amounts.
const isRecord = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const soundChange = (c) => isRecord(c) && isCurrency(c.from) && isCurrency(c.to) && isRecord(c.amounts)
  && Object.values(c.amounts).every((v) => Array.isArray(v) && v.length === 2 && v.every(Number.isSafeInteger));

// Every rule runs on every payment, inside the app: one that doesn't compile stops all sorting, and one that
// backtracks without end freezes Munto. Rules the app made are kept (text with its special characters escaped,
// at most TEXT_MAX long: the regex engine refuses to run one of around 10,000), and so are the starter rules.
// Any other pattern has to be short, compile as categories.js does it, and have no quantifier on a group with
// a quantifier in it, like (a+)+. That's the usual shape of a slow pattern, not the only one: overlapping
// choices, (a|a)+, and several wide quantifiers in a row, .*.*.*x, get through. Such a rule can be deleted on
// the Rules page, which doesn't run them.
const RULE_MAX = 200;
const TEXT_MAX = 5000;
const PLAIN_TEXT = /^(?:[^.*+?^${}()|[\]\\]|\\[.*+?^${}()|[\]\\])*$/; // what escapeRegex (categories.js) makes
function nestedQuantifier(pattern) {
  // Escapes and character classes count as one letter, and (?: (?= (?<name> as a plain bracket.
  const shape = pattern.replace(/\\.|\[(?:\\.|[^\]\\])*\]/gs, 'a').replace(/\(\?(?:[a-z-]*:|<?[=!]|<[^>]*>)/g, '(');
  const groups = [false]; // for each group we're in: is there a quantifier in it?
  for (const [token] of shape.matchAll(/\(|\)(?:[*+?]|\{\d+(?:,\d*)?\})?|[*+?]|\{\d+(?:,\d*)?\}/g)) {
    if (token === '(') { groups.push(false); continue; }
    const inside = token[0] === ')' && groups.pop();
    if (inside && token.length > 1) return true;
    if (inside || token !== ')') groups[groups.length - 1] = true;
  }
  return false;
}
function soundRule(rule, starters) {
  const match = isRecord(rule) ? rule.match : null;
  if (typeof match !== 'string') return false;
  if (starters.has(match) || (match.length <= TEXT_MAX && PLAIN_TEXT.test(match))) return true;
  if (match.length > RULE_MAX) return false;
  try { new RegExp(match, 'i'); } catch { return false; }
  return !nestedQuantifier(match);
}
const starterPatterns = () => new Set(JSON.parse(readFileSync(join(PROJECT, 'config', 'categories.example.json'), 'utf8')).rules.map((r) => r.match));

function checkCategories(buf) {
  const config = parseJson(buf, tr('The pots and rules in this backup are damaged'));
  if (!Array.isArray(config.categories) || !config.categories.every((c) => typeof c === 'string')) throw new BundleError(tr('The pots and rules in this backup are damaged'));
  let cleaned = false;
  const starters = starterPatterns();
  const rules = Array.isArray(config.rules) ? config.rules.filter((r) => soundRule(r, starters)) : [];
  if (!Array.isArray(config.rules) || rules.length !== config.rules.length) { config.rules = rules; cleaned = true; }
  for (const r of rules) {
    if ('currency' in r && !isCurrency(r.currency)) { delete r.currency; cleaned = true; }
  }
  for (const sub of Array.isArray(config.subscriptions) ? config.subscriptions : []) {
    if (isRecord(sub) && ('matchCents' in sub || 'matchCurrency' in sub) && !(isCurrency(sub.matchCurrency) && Number.isSafeInteger(sub.matchCents) && sub.matchCents > 0)) {
      delete sub.matchCents; delete sub.matchCurrency; cleaned = true;
    }
  }
  if ('currencyChange' in config && !soundChange(config.currencyChange)) { delete config.currencyChange; cleaned = true; }
  if ('language' in config && !isLanguage(config.language)) { delete config.language; cleaned = true; }
  return cleaned ? Buffer.from(JSON.stringify(config, null, 2) + '\n') : buf;
}

// A backup made in the moment between a new home currency's database change and its config (see db.js): the
// config that goes with this database is the one in its journal. Taken out, so it's checked like any other.
function takeJournal(file) {
  const conn = new DatabaseSync(file);
  try {
    if (!conn.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'journal'").get()) return null;
    const row = conn.prepare("SELECT content FROM journal WHERE file = 'categories.json'").get();
    conn.exec('DELETE FROM journal');
    return row ? Buffer.from(row.content) : null;
  } finally {
    conn.close();
  }
}

// Settings from the backup, cleaned the way the Settings page would have saved them: only what checks out
// is kept.
function checkSettings(buf) {
  const s = portableSettings(parseJson(buf, tr('The settings in this backup are damaged')));
  const eb = s.enableBanking;
  if (eb != null) {
    const fine = typeof eb === 'object' && UUID.test(eb.appId ?? '') && /^[A-Z]{2}$/.test(eb.country ?? '')
      && (() => { try { return new URL(eb.redirectUrl).protocol === 'https:'; } catch { return false; } })();
    if (fine) s.enableBanking = { appId: eb.appId, country: eb.country, redirectUrl: eb.redirectUrl };
    else delete s.enableBanking;
  }
  return s;
}

function checkKey(buf) {
  try {
    if (createPrivateKey(buf.toString('utf8')).asymmetricKeyType !== 'rsa') throw new Error();
  } catch { throw new BundleError(tr('The Enable Banking key in this backup is damaged')); }
  return buf;
}

// ---------- restoring ----------

// Written under a temporary name first and then renamed, so there's never half a file under the real name.
function replaceFile(file, data) {
  const tmp = `${file}.restoring-${process.pid}`;
  writeFileSync(tmp, data, { mode: 0o600 });
  privateFile(tmp);
  renameSync(tmp, file);
  privateFile(file);
}

// Puts the backup in place of your data. Everything in it is checked first; then a backup of your current
// data (with its settings and key), then the database, the files, and the migrations a database from an older
// Munto needs. This computer's AI settings and Enable Banking setup stay; `bankSetup: true` takes the backup's
// Enable Banking setup and key when there's none here. Returns { app, safetyBackup }.
export async function restoreBundle(buf, passphrase, { now = new Date(), bankSetup = false } = {}) {
  if (typeof sqlite.backup !== 'function') throw new BundleError(tr('Restoring needs a newer Node.js (22.16 or later)'));
  const { app, files } = await openBundle(buf, passphrase);
  const db = dbPath();
  const folder = dirname(db);
  privateDir(folder);
  const tmp = join(folder, `.restoring-${process.pid}-${randomBytes(4).toString('hex')}`);
  privateDir(tmp);
  try {
    const newDb = join(tmp, 'budget.db');
    writeFileSync(newDb, files['budget.db'], { mode: 0o600 });
    privateFile(newDb);
    checkDatabase(newDb);
    const config = takeJournal(newDb) ?? files['categories.json'];
    const categories = config ? checkCategories(config) : null;
    const restored = files['settings.json'] ? checkSettings(files['settings.json']) : {};
    const key = files['enablebanking.pem'] ? checkKey(files['enablebanking.pem']) : null;
    // Only whole: an application without its key, or the other way round, wouldn't work.
    const takeBank = bankSetup === true && !!restored.enableBanking && !!key && !hasOwnSetup();

    // All of it checks out: from here on your data changes, after a copy of how it is now.
    const safetyBackup = backup('restore', now, db);

    if (existsSync(db)) {
      // The app has this database open: SQLite's own backup copies the pages into it, in one transaction, so
      // every open connection sees the restored data at once (renaming a file over it would leave them on
      // the old one).
      const source = new DatabaseSync(newDb, { readOnly: true });
      try { await sqlite.backup(source, db, { rate: -1 }); } finally { source.close(); }
    } else {
      renameSync(newDb, db);
    }
    privateFile(db);
    // The config first: a migration may read it (the home currency, for an older database's amounts).
    if (categories) replaceFile(configPath(), categories);
    const conn = new DatabaseSync(db);
    try { conn.exec('PRAGMA busy_timeout = 5000'); migrate(conn); } finally { conn.close(); }

    // The key is written as a file, as an older Munto would have; the next time the settings are read it moves
    // to the keychain (settings.js), under its own item, so the key you had stays in the keychain too.
    if (takeBank) replaceFile(join(folder, 'enablebanking.pem'), key);
    // This computer's own: its AI settings, its Enable Banking setup, where its backup passphrase is, its cloud
    // folder.
    const settingsFile = join(folder, 'settings.json');
    let current = {};
    try { current = JSON.parse(readFileSync(settingsFile, 'utf8')); } catch { /* none yet */ }
    const merged = { ...restored, welcome: { done: true } };
    for (const k of ['ai', 'backup', ...(takeBank ? [] : ['enableBanking'])]) {
      if (current[k]) merged[k] = current[k]; else delete merged[k];
    }
    replaceFile(settingsFile, JSON.stringify(merged, null, 2) + '\n');
    return { app, safetyBackup };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
