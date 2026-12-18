// Backups of your data: budget.db and categories.json, copied into backups/ in the data folder. The database
// is copied by SQLite itself (VACUUM INTO), so the copy is consistent even while the app is using it.
// Daily ones (before the first sync of the day), the ones before an update and the ones before a new version
// changes the database (see migrations.js) are pruned to the last 14. The ones before a pot is switched off
// or deleted have 14 of their own, so a few pot changes in a row never push out your older days. The ones
// you make yourself are kept, and so are the ones before a new home currency (currency.js) and the ones
// before a restore (bundle.js). Those last ones also hold settings.json and enablebanking.pem when the key is
// a file (a key in the keychain stays there: a restore puts its key in an item of its own), since a restore
// replaces those too.
import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { configPath, dbPath, privateDir, privateFile } from './paths.js';

const KEEP = 14;
const stamp = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

export function backupsDir(db = dbPath()) {
  return join(dirname(db), 'backups');
}

// reason: 'daily' | 'update' | 'migration' | 'pots' | 'currency' | 'manual' | 'restore'. `db` is the database to copy (migrations.js
// passes the one it opened). Returns the folder it wrote, or null when there's nothing to back up.
export function backup(reason = 'manual', now = new Date(), db = dbPath()) {
  if (!existsSync(db)) return null;
  const folder = backupsDir(db);
  // Two in the same second (switching off one pot, then deleting another) each get their own folder.
  let dir = join(folder, `${stamp(now)}-${reason}`);
  for (let n = 2; existsSync(dir); n++) dir = join(folder, `${stamp(now)}_${n}-${reason}`);
  privateDir(folder);
  privateDir(dir);
  const conn = new DatabaseSync(db, { readOnly: true });
  try { conn.exec(`VACUUM INTO '${join(dir, 'budget.db').replace(/'/g, "''")}'`); } finally { conn.close(); }
  privateFile(join(dir, 'budget.db'));
  const config = configPath();
  if (existsSync(config)) { copyFileSync(config, join(dir, 'categories.json')); privateFile(join(dir, 'categories.json')); }
  if (reason === 'restore') {
    const settings = join(dirname(db), 'settings.json');
    const key = join(dirname(db), 'enablebanking.pem');
    if (existsSync(settings)) { copyFileSync(settings, join(dir, 'settings.json')); privateFile(join(dir, 'settings.json')); }
    if (existsSync(key)) { copyFileSync(key, join(dir, 'enablebanking.pem')); privateFile(join(dir, 'enablebanking.pem')); }
  }
  prune(folder);
  return dir;
}

// Has a daily backup been made today already?
export function backedUpToday(now = new Date()) {
  const today = stamp(now).slice(0, 10);
  return existsSync(backupsDir()) && readdirSync(backupsDir()).some((n) => n.startsWith(today) && n.endsWith('-daily'));
}

function prune(folder) {
  const names = readdirSync(folder).sort();
  for (const group of [/-(daily|update|migration)$/, /-pots$/]) {
    const automatic = names.filter((n) => group.test(n));
    for (const old of automatic.slice(0, Math.max(0, automatic.length - KEEP))) rmSync(join(folder, old), { recursive: true, force: true });
  }
}
