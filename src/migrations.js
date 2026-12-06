// The database's shape, as a numbered list of steps. A database records the last step it has had in
// `PRAGMA user_version` (0 before this list existed), and every start runs the ones it hasn't had yet.
//
// The rules, because every version of Munto out there has to open the database an older one left behind:
// - Only append. Never edit a migration that has shipped: databases that already ran it won't run it again.
// - Only add, never drop or rename what an older version reads. A failed update goes back to the old code
//   (scripts/update.mjs), and the new code's build has already opened, and so migrated, the database.
// - Each one gets a test in test/migrations.test.js.
import { backup } from './backup.js';

export const migrations = [
  {
    version: 1,
    name: 'The tables as of 0.5.0',
    // The baseline. It checks before it adds, so it fits every database from before this list: a new one, one
    // from before categorisation, and a current one. Only the migrations after it can be plain run-once steps.
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS sessions (
          id           TEXT PRIMARY KEY,
          bank         TEXT NOT NULL,
          valid_until  TEXT NOT NULL,
          created_at   TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS accounts (
          uid          TEXT PRIMARY KEY,
          session_id   TEXT NOT NULL REFERENCES sessions(id),
          bank         TEXT NOT NULL,
          iban         TEXT,
          name         TEXT,
          currency     TEXT,
          balance_cents INTEGER,
          balance_date TEXT,
          last_synced  TEXT
        );

        CREATE TABLE IF NOT EXISTS transactions (
          id            TEXT PRIMARY KEY,           -- bank id, or a content hash if the bank gives none
          account_uid   TEXT NOT NULL REFERENCES accounts(uid),
          booking_date  TEXT,
          value_date    TEXT,
          amount_cents  INTEGER NOT NULL,           -- negative = money out
          currency      TEXT NOT NULL,
          counterparty  TEXT,
          counterparty_iban TEXT,
          description   TEXT,
          status        TEXT,                       -- BOOK (booked) or PDNG (pending)
          category      TEXT,
          category_source TEXT,                     -- 'rule' (re-applied when rules change) or 'manual' (kept)
          raw           TEXT NOT NULL               -- full JSON from the API, in case you need more fields
        );

        CREATE INDEX IF NOT EXISTS idx_tx_account_date ON transactions(account_uid, booking_date);

        -- What you did with a "where could I cut" tip: kept (it's worth it), hidden, or cancelling (since "at").
        CREATE TABLE IF NOT EXISTS insight_status (
          id      TEXT PRIMARY KEY,
          status  TEXT NOT NULL,
          at      TEXT NOT NULL
        );
      `);

      // Databases created before categorisation existed lack this column.
      const txColumns = db.prepare('PRAGMA table_info(transactions)').all().map((c) => c.name);
      // An older Munto (without this list, and so without its lock) may add the same column at the same moment: that's fine.
      const addColumn = (name, type) => {
        if (txColumns.includes(name)) return;
        try { db.exec(`ALTER TABLE transactions ADD COLUMN ${name} ${type}`); } catch (err) { if (!/duplicate column/i.test(err.message)) throw err; }
      };
      addColumn('category_source', 'TEXT');
      // One-off income (a bonus, holiday pay): still income that month, but left out of averages and paydays.
      addColumn('one_off', 'INTEGER NOT NULL DEFAULT 0');
      // A bank payment that only moved money into a wallet (PayPal): the wallet transaction it mirrors (see wallets.js).
      addColumn('mirror_of', 'TEXT');
    },
  },
];

const versionOf = (db) => db.prepare('PRAGMA user_version').get().user_version;

// Brings the database up to the last migration in `list`. Safe on every start, and from several processes
// at once (the build's workers, a sync while the app runs): one migrates, the others wait (busy_timeout)
// and then find nothing left to do.
export function migrate(db, list = migrations) {
  const latest = list.at(-1)?.version ?? 0;
  const current = versionOf(db);
  if (current === latest) return;
  if (current > latest) {
    // After a failed update the older code is back on a database the newer one already migrated. The rules
    // above keep that readable, so open it as it is rather than lock you out.
    console.warn(`The database is at version ${current}, newer than this Munto knows (${latest}); opening it as it is.`);
    return;
  }

  // One writer at a time. Ask again inside the lock: another process may have migrated it meanwhile.
  db.exec('BEGIN IMMEDIATE');
  let doing = 'Getting the database ready to update';
  try {
    const from = versionOf(db);
    const pending = list.filter((m) => m.version > from);
    const hasTables = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get().n > 0;
    if (pending.length && hasTables) {
      // A copy from before the change, of this connection's own file. backup() reads it with a connection of
      // its own, which the lock held here still allows (nothing is written yet), so only the process that
      // actually migrates makes one. No copy, no migration: better to stop here than change it unsaved.
      doing = 'Backing up the database before updating it';
      const file = db.prepare('PRAGMA database_list').all().find((d) => d.name === 'main')?.file;
      if (file) backup('migration', new Date(), file);
    }
    for (const step of pending) {
      doing = `Updating the database (migration ${step.version}, “${step.name}”)`;
      step.up(db);
      db.exec(`PRAGMA user_version = ${Number(step.version)}`);
    }
    db.exec('COMMIT');
  } catch (err) {
    // SQLite's schema changes are part of the transaction, so this leaves the database exactly as it was.
    try { db.exec('ROLLBACK'); } catch { /* SQLite rolled back already */ }
    throw new Error(`${doing} failed: ${err.message}`, { cause: err });
  }
}
