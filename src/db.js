import { DatabaseSync } from 'node:sqlite';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { migrate } from './migrations.js';
import { configPath, dbPath, privateDir, privateFile } from './paths.js';

// Under `node --test` (NODE_TEST_CONTEXT is set), never fall back to your real database: a test that imports
// this before test/fixture.js has set DB_PATH would otherwise write into it.
if (process.env.NODE_TEST_CONTEXT && !process.env.DB_PATH) throw new Error('Tests must set DB_PATH (import test/fixture.js and await setup() first)');
// One connection per process (Next.js dev reloads modules; reuse it instead of opening another). The path is
// only worked out when opening, so a reload never moves the database out from under an open connection.
function open() {
  const path = dbPath(); // the app's data folder (see paths.js), or DB_PATH
  privateDir(dirname(path));
  const db = new DatabaseSync(path);
  privateFile(path);
  return db;
}
export const db = (globalThis.__budgetDb ??= open());
// Several processes can open it at once (the build's workers, a sync while the app runs): wait for a lock
// instead of failing with "database is locked".
db.exec('PRAGMA busy_timeout = 5000');
// Lower case for searching: SQLite's own lower() only knows A to Z, so "CAFÉ" wouldn't be found as "café".
db.function('munto_lower', { deterministic: true }, (text) => (text == null ? null : String(text).toLowerCase()));

// The tables, brought up to date (see migrations.js).
migrate(db);

// A file that changes together with the database (the config, for a new home currency: see currency.js) is
// written into `journal` in the same transaction, then to the file. One still there while the file is as it
// was before means the database has the change and the file doesn't: it's written now. (A file that changed
// since already has it, or something newer.) Call it holding the write lock (BEGIN IMMEDIATE).
const JOURNAL = { 'categories.json': configPath };
export function settleJournal() {
  for (const { file, before, content } of db.prepare('SELECT file, before, content FROM journal').all()) {
    const path = JOURNAL[file]?.();
    let now = null;
    try { now = path ? readFileSync(path, 'utf8') : null; } catch { /* not there */ }
    if (path && now === before) {
      const tmp = `${path}.settling-${process.pid}`;
      writeFileSync(tmp, content, { mode: 0o600 });
      privateFile(tmp);
      renameSync(tmp, path);
    }
    db.prepare('DELETE FROM journal WHERE file = ?').run(file);
  }
}
// Munto stopped between the two last time: finish it before anything reads the config.
try {
  if (db.prepare('SELECT 1 FROM journal LIMIT 1').get()) {
    db.exec('BEGIN IMMEDIATE');
    try { settleJournal(); db.exec('COMMIT'); } catch (err) { db.exec('ROLLBACK'); throw err; }
  }
} catch (err) {
  console.warn(`Finishing the last change of currency: ${err.message}`);
}
