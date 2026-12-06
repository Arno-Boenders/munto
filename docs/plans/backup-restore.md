# Backup and restore across computers

## Problem
Backups live in `backups/` inside the data folder, so when that folder is lost or you move to another PC, the backups go with it. A backup also holds only `budget.db` and `categories.json`, so the bank setup (`settings.json`, `enablebanking.pem`) has to be redone.

## Decisions
1. **No accounts, no server.** Data stays on the user's devices; the user's own cloud folder carries it between computers.
2. **Two ways out:** an automatic encrypted copy to a folder the user picks (iCloud Drive, Dropbox, OneDrive...), and a manual "Export backup" / "Restore from file".
3. **Always encrypted** with a user passphrase (both the cloud copy and the manual export). Local `backups/` stay as they are.
4. **Contents of the bundle:** `budget.db` (via `VACUUM INTO`), `categories.json`, `settings.json` without machine-bound values (DPAPI-sealed AI keys on Windows), `enablebanking.pem`. AI keys from the keychain are left out; the user re-enters them after a restore.
5. **Restore:** offered on the welcome screen for a fresh install, and in Settings for an install that has data. Restoring first makes a safety backup of the current data. Existing migrations run after restore; a backup from a newer Munto is refused with "update first".
6. **Cloud folder:** written after each daily backup, last 14 kept (`munto-YYYY-MM-DD.mbak`). If the folder is unreachable the local backup still runs, and Settings shows a warning with "last copied to cloud: N days ago".
7. **Passphrase storage:** in the system keychain (`src/keychain.js`) so the daily copy needs no prompt. Where there is no keychain (Linux without `secret-tool`), the automatic cloud copy is off and only the manual export is offered, which asks for the passphrase each time. Never stored in a plain file.

## Assumptions (not confirmed)
- Format: one file, AES-256-GCM, key from the passphrase with scrypt, Node's built-in `crypto`, a version byte in the header so the format can change later.
- Changing the passphrase applies to new backups only.
- Setting the passphrase shows a clear "if you forget it, backups can't be opened" warning and offers a printable recovery note.

## Work, in order
1. `src/bundle.js`: build and open the encrypted bundle (pack the files, encrypt/decrypt, header with format version and app version). Tests: round trip, wrong passphrase, corrupted file, newer-version file.
2. Manual export and restore: API routes, Settings UI, welcome-screen "Restore from backup", safety backup before replacing, migrations after restore.
3. Passphrase setup and storage in the keychain, including the no-keychain behaviour.
4. Cloud folder: folder setting, write after the daily backup, prune to 14, status and warning in Settings.
5. Docs: README, `docs/guide.md`, SECURITY.md, ROADMAP (tick "export/backup"), CHANGELOG.

## Verification
Test that backs up, restores into an empty data folder and compares the data. Then by hand: back up, delete the data folder, restore on the welcome screen, and check that bank sync works without redoing the Enable Banking setup.

## Branch
New `feature/backup-restore` from `origin/main` (the current `feature/keychain` is a separate piece of work).
