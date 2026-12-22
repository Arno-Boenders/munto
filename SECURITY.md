# Security

Munto handles bank data, so here is plainly what stays on your computer, what leaves it, and how the
app protects itself, including what it doesn't do.

## What stays on your computer

- **All your data**: transactions, accounts, pots, rules, budgets and settings live in one folder
  (`~/Library/Application Support/Munto` on macOS, `%APPDATA%\Munto` on Windows,
  `~/.local/share/munto` on Linux): `budget.db` (SQLite) and `categories.json`. The folder is readable
  only by your account (700, files 600). Backups go in `backups/` inside it, just as private.
- **Your Enable Banking key** is never sent anywhere; it only signs requests to Enable Banking. Set up on the
  Settings page, it's kept in your system's keychain, like the AI keys below (`src/settings.js`), under its own
  item per key (named by a fingerprint of the key), so saving or restoring another key never overwrites it.
  Without a keychain, or when the keychain won't take it, it stays in `enablebanking.pem` in your data folder
  (600), and the Settings page says so. A key file from an older version moves to the keychain the first time
  a newer one runs, and the file is only removed once the keychain gives back the same key. A key file you
  named in `.env` (`EB_PRIVATE_KEY_PATH`) stays where you put it.
- **AI API keys** (if you use the Claude API, OpenAI, Gemini or Perplexity) are kept in your system's keychain,
  never on a command line, and only ever sent to that provider (`src/keychain.js`). The app's pages only see
  their last 4 characters.
  - **macOS:** your login Keychain, under "Munto".
  - **Windows:** encrypted for your Windows account (DPAPI); the encrypted text is in `settings.json`, and only
    your account on that computer can decrypt it.
  - **Linux:** your keyring (GNOME Keyring or KWallet) through `secret-tool`. Without it, or when the keychain
    won't take the key, the key stays in `settings.json` in your data folder (600), and the Settings page
    says so.

  Each data folder has its own keys, so a copy of the folder (a backup, Time Machine, a cloud-synced folder)
  holds no AI key in plain text, and on another computer Munto asks for the key again. Keys saved by an older version move to the keychain the
  first time a newer one runs, and are only taken out of the file once the keychain gives them back.
- **Backup files you take with you** (`.mbak`, Settings → Backups, `src/bundle.js` and `src/cloud.js`) are
  encrypted with your passphrase: AES-256-GCM, with the key made by scrypt (128 MB, a random salt per file),
  and the header (format and Munto's version) authenticated too. They hold your database, `categories.json`,
  `settings.json` without your AI settings or anything tied to this computer, and the Enable Banking key (from
  the keychain or the file); never an AI key. **Export backup** in the browser (`npm run ui`, `npm start`) leaves
  the Enable Banking key out, since Munto can't tell there who is asking (see *Known limits*).
  - **The passphrase** is only kept in your system's keychain (as above; on Windows its DPAPI-encrypted text is
    in `settings.json`), never in a file, never on a command line, in a log, an error message or an address.
    Without a keychain it isn't kept at all: Munto asks for it each time and doesn't copy by itself. Nobody can
    recover a forgotten passphrase.
  - **The cloud folder** you choose must be a folder outside the data folder that Munto can write in. Munto
    only ever removes its own `munto-YYYY-MM-DD.mbak` files there. What's in the folder is then up to your
    cloud provider; without the passphrase it's unreadable.
  - **Restoring** treats a backup file as untrusted: only the four known files, a database that passes SQLite's
    integrity check with Munto's tables and no triggers or views, settings cleaned the way the Settings page
    would, and an RSA key. Of the sorting rules, only ones that can't run slow come back: plain text,
    a list of plain texts, and Munto's starter rules. Other regexes, also ones you wrote by hand, are left out.
    Only then is anything replaced, after a backup of what was there; files are written under a temporary name and renamed
    (600), and the open database is replaced through SQLite's own backup, in one transaction.
    A restore never changes where your data goes: this computer's AI settings stay (off on a new computer), and
    so does its Enable Banking setup. Only when it has none, and you tick the box for it, does the backup's
    Enable Banking application come back, with its key, which then goes into the keychain. Tick it only for a
    backup you made yourself: with someone else's, your next bank link would go through their application.
- There is no Munto server, account or telemetry. Nothing is uploaded, except the encrypted backup files to a
  cloud folder, if you choose one.

## What leaves your computer

- **To your bank, through Enable Banking** (PSD2, read-only): you approve access at your bank for at most
  90 to 180 days. Munto asks for balances and transactions, and can't make payments.
- **To the AI you choose, only once you've chosen one** (it's off until then, even if Claude Code is installed) (sorting suggestions, a suggested budget, ranking
  tips): Claude Code on your own subscription, the Claude API (Anthropic), the OpenAI API, the Google Gemini
  API, the Perplexity API (which passes it on to the maker of the model you pick, and doesn't search the web with it), or a local model through Ollama (then nothing leaves your computer). Or none. The Settings page says
  where your data goes. It receives:
  - for sorting: the names, amounts and descriptions of transactions that have no pot yet, and your pots'
    names with what you wrote under "What goes in here?" on the Pots page;
  - for a budget: monthly totals per pot, your expected income and savings plan;
  - for tips: merchant or pot names with amounts.

  Never IBANs or balances. Nothing the AI suggests is saved until you approve it, and everything works
  with AI off.
- **To GitHub, to check for updates:** a copy installed from source fetches from the repository it follows; a
  downloaded copy asks GitHub for this project's latest release (when Munto opens, once a day, and from Settings → Updates). Nothing about
  you or your money is sent, only the request itself.
- **To the European Central Bank, for exchange rates:** only when you have amounts in another currency than
  your own, or change your own currency, Munto downloads the ECB's public reference rates
  (`eurofxref-hist.xml`, or its last 90 days, from www.ecb.europa.eu over https), during a sync, when you
  change currency, or in the background, at most once an hour otherwise. Nothing about you or your money is
  sent, only the request itself. An answer that isn't the rate file (an error, a time-out, more than 20 MB)
  is thrown away, and a failed download only leaves those amounts uncounted (or the currency as it was).

## How the app protects itself

- **The server only listens on 127.0.0.1** and refuses requests addressed to any other host name, which
  stops DNS-rebinding attacks from websites (`proxy.js`).
- **Websites can't use it:** requests a browser marks as coming from another site are refused, and changes
  must come from the app's own origin as JSON.
- **The desktop app adds a secret per run:** it runs all the time on a port every account on the computer
  can reach, so it makes a random secret when it starts. Its window and background sync send it; without
  it, nothing is answered.
- **The app window is locked down:** context isolation, sandbox, no Node in the page. Only the app's own
  pages load in it; other links open in your browser, and only `http`/`https` links. Bank logins open in a
  separate window that only loads `https` pages; the redirect back is caught before it loads.
- **Bank links expire** after 15 minutes if not finished, and are tied to a random state value.
- **Tests never touch your data:** they run on a temporary database and config, and refuse to start
  without them.

## Known limits

- **`npm run ui` and `npm start` have no per-run secret.** They're for working on the code. While one runs,
  another account or program on the same computer could reach it on 127.0.0.1:4000, and read and change what
  you can in Munto. An exported backup leaves the Enable Banking key out there, and no new cloud folder
  can be set, since the copies to it have the key. A saved backup passphrase can't be replaced there either.
  A first one can be saved there, so save yours before someone else can.
  On a computer you share, use the desktop app. (`npm run ui` runs Next.js behind the same checks as the app, with Next's dev tools that could open a debugger
  switched off: `scripts/dev-server.mjs`.)
- **The database isn't encrypted** by Munto. It relies on your account's file permissions and on disk
  encryption (FileVault on macOS, BitLocker on Windows); turn that on.
- **The downloads aren't signed yet** (no Apple or Microsoft signature), so your system warns the first time.
  They're built by GitHub from this repository (the *Release* workflow). Built from source, the app is signed
  for your own computer only.
- **Updates aren't signed.** A downloaded copy never updates itself: it only tells you about a new release and
  opens its page on GitHub. For a copy from source, the Update button only pulls from a GitHub repository over https (the one this
  copy follows), with git's riskier options off, and never over changes of your own; but it trusts that
  repository. Releases signed with a key the app checks are on the roadmap.
- **On Linux without a keyring** (or wherever the keychain won't take them), the AI keys and the Enable
  Banking key are files in your data folder, readable only by you (see above). A key set up with `.env` is
  always a file.

## Reporting a problem

Please report security problems privately through GitHub: on this repository, open **Security → Report a
vulnerability**. Don't open a public issue for them. You'll get an answer as soon as I can.
