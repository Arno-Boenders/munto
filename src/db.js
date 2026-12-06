import { DatabaseSync } from 'node:sqlite';
import { dirname } from 'node:path';
import { migrate } from './migrations.js';
import { dbPath, privateDir, privateFile } from './paths.js';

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

// The tables, brought up to date (see migrations.js).
migrate(db);
