# Using Munto, in detail

The [README](../README.md) is the short version. This page covers every part of Munto: the pages, how sorting
and months work, the command line, the desktop app and where your data lives.

- [How it reaches your bank](#how-it-reaches-your-bank)
- [Setting up Enable Banking by hand](#setting-up-enable-banking-by-hand)
- [The pages](#the-pages)
- [Sorting: rules, Unsorted and AI](#sorting-rules-unsorted-and-ai)
- [Months, income and savings](#months-income-and-savings)
- [PayPal](#paypal)
- [Importing a CSV](#importing-a-csv)
- [Syncing every day](#syncing-every-day)
- [The command line](#the-command-line)
- [The desktop app](#the-desktop-app)
- [Your data folder](#your-data-folder)
- [The database](#the-database)

## How it reaches your bank

```
your bank ──PSD2 API──▶ Enable Banking ──REST──▶ Munto (localhost) ──▶ budget.db (your data folder)
```

Enable Banking is the licensed go-between: individuals can't call the banks' PSD2 APIs directly. Your data
only passes through it, read-only, and everything is stored on your computer. You register an application of
your own with Enable Banking; its free *restricted mode* covers your own accounts.

## Setting up Enable Banking by hand

The setup guide (it opens on a first start, and from **Settings → Open the setup guide**) walks you through
this and checks your application ID and key file with Enable Banking before saving them in your data folder,
readable only by you. You can also do it by hand with a `.env` file; values there take priority.

1. **Create an Enable Banking account** at https://enablebanking.com → Control Panel.
2. **Register an application** under *API applications*:
   - Environment: **Production**. The sandbox only has fake banks.
   - Allowed redirect URL: `https://localhost:3443/callback`
   - Download the generated **private key** and save it as `secrets/enablebanking.pem`.
3. **Activate restricted mode** (the free tier for your own accounts). Link your own accounts to the
   application in the control panel, as it prompts you to. Only those accounts can be read.
4. Configure Munto:
   ```sh
   cp .env.example .env    # then fill in EB_APP_ID (and EB_COUNTRY if your banks aren't Belgian)
   npm run cert            # a self-signed certificate for the https://localhost callback
   ```

**About the localhost callback (browser only):** after you approve access, the bank sends your browser to
`https://localhost:3443/callback`. Your browser warns that the certificate is self-signed; that's expected,
because you made it yourself. If you'd rather skip the local server, or Enable Banking won't accept a
localhost address, register any https address and run `npm run link -- "Your bank" --manual`, then paste
the address from the address bar after the redirect, even if the page shows an error. The desktop app
doesn't need any of this: it catches the redirect itself.

**Access expires.** PSD2 consent lasts 90–180 days, depending on the bank. From a week before, the Overview
says so (and the scheduled sync or the desktop app notifies you). Renew it on the Accounts page, or run
`npm run link` again; your accounts and their transactions stay.

## The pages

Every category is a *pot*: a jar that fills as you spend. It works on a laptop and in a phone browser.

- **Overview:** the month as one line, *Income − Spent − Saved = Left*. Under it, **Free until payday**: what's
  left after the recurring costs still due or likely, the rest of your fixed savings plans and what your funds keep, and
  about how much you can spend a day. Each pot shows what it spent against
  your usual (the 3-month average) or its budget. What needs you sits above the pots: transactions to sort,
  bank access that's about to end, and last month's look-back. **+ New pot** beside the Pots heading opens the
  Pots page's form; a new pot shows here once it has payments this month.
- **Transactions:** grouped by day; filter by month, pot, in or out, or search. Change a pot inline and turn
  it into a rule with one click (*Always for …*). Click a transaction for all its details in a side panel:
  the full description, IBANs, dates, status, and what sorted it.
- **Unsorted:** everything no rule caught, one merchant at a time. Pick a pot and it becomes a rule, so next
  month sorts itself. With an AI chosen under Settings, every merchant gets a suggested pot with a short
  reason; check them and **Accept all**. Keys: `j`/`k` move between merchants, `Enter` saves. Click a
  merchant's name for all its transactions, or an example line for that one; a pot picked there sorts only
  that transaction.
- **Budget:** a monthly limit per pot. Each row shows the last 6 months and this month as small bars, what's
  typical, and a suggestion: from your own numbers (the latest amount for fixed costs, the median for
  flexible ones, the average for irregular ones), or from the AI with a reason. Once set, the pots count
  down from their budget. *Left to spend* leaves out the pots of bills; the amount per day is the same one as on
  the Overview.
  - **Needs, wants, savings** checks you against a budgeting rule (50/30/20, 60/20/20 or 70/20/10): every pot
    is a *need* or a *want*, and the page says per group how far over or under its share you are, which pots
    cause it, and what cut would close the gap.
  - **Funds** (sinking funds): a pot that keeps what's left over. Each payday its budget goes in, what isn't
    spent stays, and a big month (a trip, a yearly bill) is paid from it instead of showing as over.
  - **Looking back:** once a month is over, it's judged by the budgets it had then. A pot that went over in
    most months gets *Raise to €X*; one that never used 70% of its budget gets *Lower to €X*.
- **Trends:** the spending pace against last month, a breakdown of the month, and charts over 6 or 12 months:
  in and out, per pot, saved and left, and a calendar of what you spent each day. **Money in** separates
  income from money **paid back** (a refund, a friend paying you back), which lowers the pot it was for.
- **Where to cut:** tips from your last 12 months: subscriptions, price rises, pots that crept up, small
  payments that add up, possible double charges. Each has a yearly figure. Mark one *It's worth it*, *Hide*,
  or *I'll cancel it* (Munto then tells you if it's charged again). The AI can rank them.
- **Recurring costs:** rent, insurance, subscriptions and anything else you pay again and again, each linked to
  its payments by a bit of text in them: the total a month and a year, what's still due before payday, and a flag for a price change or one that stopped.
- **Income:** who pays you (salary, other income, not income), one-off payments, when your month starts, and
  the income you expect.
- **Savings:** a plan per savings account, its expected return, and a **Growth** chart of where the plan takes
  you in 1–20 years, with a likely range and a *what if I saved more* slider. **Goals** (an emergency fund, a
  car) show when your plan gets you there.
- **Accounts:** balances and how long bank access lasts, with **Connect a bank**, **Renew access**,
  **Import a CSV** and **Sync now**.
- **Pots:** every pot, on or off. **New pot** needs only a name; optionally what goes in it (sent to the AI to
  help it suggest the pot), rules ("any payment containing *tom&co*"), a colour, an icon, and need or want. The
  form shows, per rule, which payments it would sort and which pots they come from, before you save. New rules
  go before older ones, but rules with an amount and your recurring costs still win. **Edit** changes all of that
  except the name.
  - **Switch off** a pot you don't use: its payments, the ones you sorted by hand included, go back to Unsorted
    (or to the pot of another rule that matches them), and its rules, budget and look are kept for when you switch
    it on again. A fund keeps its balance while it's off and nothing goes in. Income, the transfer pot,
    Subscriptions and Other are always on.
  - **Delete** is only for your own pots: its rules, budget, budget history, fund and look go, and its
    recurring costs lose their pot. The pots Munto comes with can only be switched off.
  - **Sports** and **Taxes** came with a later version. A new install has them on, with starter rules: gyms,
    fitness and sports clubs for Sports; FOD Financiën, municipal, road and property tax (in Dutch and French) for
    Taxes. If you started before, they show as switched off and nothing changes until you switch one on. Then its
    starter rules are added after all of yours, so a rule of yours that matches the same payment (an older gym rule
    for Subscriptions, say) still wins, and payments you sorted by hand stay where they are. Switching it off and on
    again doesn't add them twice, and a starter rule you remove stays removed. A pot of your own called Sports or
    Taxes (in any capitals) stays yours: you keep it, it can still be deleted, and no second one is added.
  - Both say first what will happen, with the numbers, and back up your data before they do it (to `backups/`
    in your data folder).
  - **In the setup guide**, the Pots step (after your bank) lists every pot with its payments and the payees it
    has most. Its switches only mark a change, and **Next** makes them all at once: if anything is affected, it
    first says what happens to payments, budgets, funds and recurring costs, counted for all the changes together,
    and backs up your data once. **Back** keeps what you marked without making it; leaving the guide any other
    way drops it. **New pot** there saves the pot straight away.
- **Rules:** your pots, rules and own IBANs, to change by hand. Rules of a switched-off pot are marked *off*.
- **Settings:** Enable Banking, your bank, AI, income, which pages show, sample data and updates.

Trends, Where to cut, Savings and Rules can be switched off under Settings → Features.

The server only listens on `127.0.0.1`, so other devices on your network can't reach it. `PORT=5000 npm run ui`
picks another port.

## Sorting: rules, Unsorted and AI

`categories.json` (in your data folder) holds your pots and a list of rules. Each rule is a case-insensitive
pattern checked against the counterparty and description, for example `delhaize|colruyt|aldi` → Groceries.
The first rule that matches wins. Every sync applies the rules, so after the first round of sorting, new
transactions mostly sort themselves. On a first start, the file is copied from
`config/categories.example.json`, with common Belgian merchants already in: each pot's rules there are its
starter rules.

Manual choices are never overwritten by rules. **Transfers between your own accounts** aren't spending:
linked accounts are recognised automatically, and other IBANs you mark as yours are kept in `ownIbans`.

**AI (optional)** suggests a pot for what your rules don't sort, a budget, and a ranking of the tips. It's off
until you choose one under **Settings → Sorting with AI**: Claude Code (on your Claude subscription, no key),
the Claude API, OpenAI, Google Gemini, Perplexity (each with an API key), or a local model through Ollama
(nothing leaves your computer). Only merchant names and amounts (or monthly totals) are sent, with your pots'
names and what you wrote under *What goes in here?*, never IBANs or balances, and every answer is checked before you see it. You approve everything. See `src/ai.js`.

An API key is kept in your system's keychain: the Keychain on macOS, encrypted for your Windows account on
Windows, and your keyring through `secret-tool` on Linux. Under the key field, Settings says where yours is.
Without a keychain (Linux without `secret-tool`), it stays in `settings.json` in your data folder. Each data
folder has its own keys, so a test folder (`MUNTO_DATA_DIR`) never replaces your real one. An environment
variable (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `PERPLEXITY_API_KEY`) still works when no
key is saved.

## Months, income and savings

**Months run from payday to payday.** "November" starts the day your November salary lands (the biggest
payment from a *salary* payer on or after a day you choose) and ends the day before the next one. Income,
spending and savings all follow these months. Change it on the **Income** page, or switch to calendar months.

On the Income page, mark each payer as *Salary* (starts your month), *Other income*, or *Not income* (back
into a pot as paid back, like family chipping in for rent). Mark a bonus or holiday pay as a *one-off*: it
counts that month but not in your usual income. An optional *expected income* fills in what's left before
your salary lands.

**Saved** is what moved to your own savings or investment accounts that month (minus what came back). It
isn't spending, so pots ignore it, but the line subtracts it: Income − Spent − Saved = Left.

**Free until payday** is *Left* minus what already has somewhere to go: recurring costs due before the next
payday that haven't been charged yet, payments that look like one but aren't on your list (*Likely due*), what's
still to save under a fixed savings plan, and what your funds keep. Budgets aren't taken off: it's what you could
spend, not what you planned to. While your salary isn't in yet, it counts your expected income instead, and says so.

It would rather keep too much aside than too little. A cost that went up counts at what was last charged. A late
one stays reserved until it has missed a second charge as well (a monthly one for 38 days, a weekly one for 14, a
quarterly one for 45, a yearly one for 60); after that the card says it isn't counted, until you remove it. One you
marked *I'll cancel it* isn't waited for. The next payday is the day your salary usually lands, or usually so many
days before the end of the month. If it's late, the bills of the coming week count too. When that day is a weak
guess or a bill is late, there's no amount per day.

**The amount per day** is the same on the Overview and the Budget page: the lower of what's free and what your
budgets still allow, over the days to go. For the budgets it starts from *Left to spend* and takes off the bills
still due in those pots and what stays in your funds. Each page says when the other one is the limit. Once your
budget or what's free is used up there's no amount, and the page says which.

**Savings accounts you link** count too: money moved to one is *Saved*, even though both sides of the transfer
are in Munto. It has to have "savings", "investment" or "pension" in its name (or the Dutch or French word), or a
plan on the **Savings** page; *Not savings* there leaves it out. **Accounts** says which ones count. The two sides
are matched by amount, up to 10 days apart, if at least one of them names the other account.

## PayPal

Link PayPal like a bank. PayPal's transactions name the real merchant where the bank only says "PayPal
Europe". Every PayPal payment also shows up at your bank, so after each sync the two are matched (same
amount, within a week) and the bank's side is marked *counted in PayPal*: still listed, never counted twice.
See `src/wallets.js`.

## Importing a CSV

For a bank Enable Banking doesn't cover, or history from before you linked your bank (banks usually share
about 90 days): export your transactions as CSV in your bank's app or website, then use **Import a CSV** on
the Accounts page.

It works with any bank's export. Munto detects the separator, the decimal comma and the date format, guesses
the columns from their names (Dutch, French or English), and shows a preview where you can correct each one
before anything is saved. Your choice is remembered for that kind of file. Importing a newer export later
only adds what's new.

When the same account (by IBAN) is also linked through Enable Banking, the bank's own transactions take over
from the first day it has, so a CSV can fill in the months before that without anything counted twice.
Imported accounts are never synced and have no access to renew; *Remove* takes one out again.

## Syncing every day

The desktop app syncs by itself (see below). For `npm run ui`, `npm run schedule` has your computer sync every
day at 07:30, or when it wakes up after that: launchd on macOS, a systemd user timer on Linux, Task Scheduler
on Windows. It backs up your data first, notifies you of new transactions, and from a week before a bank's
access ends, reminds you to renew it. What it did goes in `sync.log` in your data folder.

```sh
npm run schedule                  # set it up (again after moving the project or changing Node)
npm run schedule -- --status      # is it set up?
npm run schedule -- --off         # remove it
```

## The command line

Everything the pages do with your bank also works from a terminal. The command-line tools need nothing but
Node 22.13 or newer: they use Node's built-in `node:sqlite`, `fetch` and `node:crypto`.

```sh
npm run banks                 # the banks Enable Banking has for your country, with their exact names
npm run link -- "Your bank"   # opens your bank's login; approve in the bank's app
npm run sync                  # fetch balances and transactions into your data folder
npm run accounts              # a quick look at what's stored
npm run categorise            # apply the rules again
npm run review                # sort what's left, one merchant at a time (add -- --ai for suggestions)
npm run report                # spending per pot per month
npm run seed                  # sample data, the last 3 months (npm run seed -- --remove takes it out)
```

`npm run sync` is safe to run as often as you like: transactions are de-duplicated.

## The desktop app

**Download** it from the [Releases](https://github.com/Arno-Boenders/munto/releases) page, or build it on your
own computer with `npm run app:install` (see the README). Built from source, it's a small launcher that runs
Munto from your project folder, so your `.env`, keys and code stay there: after `git pull`, run
`npm run app:install` again, or use **Update** under Settings. While working on the code, `npm run app` starts
it straight from source.

What it does by itself:
- **Syncs** when it opens (unless it did in the last half hour) and **every morning** from 07:00, or as soon
  as the computer wakes up after that. Closing the window keeps it running in the menu bar or tray.
- **Menu-bar icon:** when it last synced, how many to sort, *Sync now*, *Open at login* (starts quietly, no
  window), *Back up your data* and *Show data folder*.
- **Notifications:** new transactions after the morning sync, a failed sync, from a week before a bank's
  access ends, and when a new version is out. A downloaded copy can't update itself: it opens the new version's
  page on GitHub, and you install it over the old one (your data stays where it is). Built from source,
  **Update** does it for you.
- **Backups** in `backups/` in your data folder: one before the first sync of each day, one before each
  update and one before a new version changes how the database is laid out (the last 14 of these are kept),
  one before a pot is switched off or deleted (the last 14 of those, counted separately), plus the ones you
  make from the menu and the one before a restore (kept). With a cloud folder chosen (see *Backups to take
  with you* below), each daily backup is also copied there, encrypted.
- **Claude Code** is found the way your terminal finds it, even when Munto is opened from the Dock.

## Your data folder

Everything that's yours lives in one folder, shared by `npm run ui`, the command line and the desktop app:
`budget.db` (all transactions, accounts and decisions), `categories.json` (pots, rules, budgets,
subscriptions, funds) and `settings.json` (Enable Banking and AI, but not your AI keys: those are in your
system's keychain), with your Enable Banking key next to them.

| | |
|---|---|
| macOS | `~/Library/Application Support/Munto` |
| Windows | `%APPDATA%\Munto` |
| Linux | `~/.local/share/munto` (or `$XDG_DATA_HOME/munto`) |

Set `MUNTO_DATA_DIR` to use another folder. Back it up by copying the folder. Munto used to be called
Envelopes: an `…/Envelopes` folder is copied into the Munto folder once, the first time Munto starts.

## Backups to take with you

The daily backups stay in the data folder, so they're gone with it when a computer is lost. **Settings →
Backups** makes a backup that isn't: one encrypted file, `munto-YYYY-MM-DD.mbak`, with `budget.db`,
`categories.json`, your settings and your Enable Banking key, so on a new computer bank sync can work without
setting Enable Banking up again. AI settings and keys aren't in it (choose them again on a new computer), and
neither is what only works on this computer, like the cloud folder you chose.

- **The passphrase** locks every backup file (AES-256-GCM, with the key made from the passphrase by scrypt).
  Use at least 10 characters; a few words work well. **If you forget it, the backups can't be opened**, by you
  or anyone else, so print the recovery note Settings offers and keep it somewhere safe. The desktop app
  saves it in your system's keychain, like the AI keys, so the daily copy needs no prompt; in the browser,
  Export backup asks for it each time. A new passphrase only applies to new
  backups: older files still open with the one they were made with.
- **Copy to a cloud folder:** in the desktop app, choose a folder your cloud app keeps in sync (iCloud Drive,
  Dropbox, OneDrive…). After each daily backup, an encrypted copy goes there, and the last 14 are kept (only Munto's own
  `munto-….mbak` files are ever removed). When the folder can't be reached (a drive that isn't connected),
  the backup on this computer is still made, and Settings shows when the last copy was, as a warning.
- **Export backup** saves a backup file wherever you like. In the browser (`npm run ui`, `npm start`) it leaves
  your Enable Banking key out, because any program on the computer could ask for it there. Export from the
  desktop app to take the key along, or add it again on the new computer.
- **Restore from backup**, on the first screen of a new install or under Settings: choose the file and type
  its passphrase. Munto checks all of it before anything changes, keeps a copy of what's there now in
  `backups/` (`…-restore`), puts the backup in place, and brings a database from an older Munto up to date.
  A backup from a newer Munto is refused: update Munto first. Your AI settings stay as they are on this
  computer, and so does your Enable Banking setup. If there's none here yet, tick *Also restore the Enable
  Banking setup and its key* to use the one in the backup, but only for a backup you made yourself. Sorting
  rules come back only when they're plain text, a list of plain texts, or Munto's starter rules; other regexes,
  also ones you wrote by hand, are left out.

Without a keychain (Linux without `secret-tool`), Munto has nowhere safe to keep the passphrase: there's no
automatic copy, and Export backup asks for the passphrase each time. See `src/bundle.js` and `src/cloud.js`.

## The database

| table          | what                                                             |
|----------------|------------------------------------------------------------------|
| `sessions`     | each bank authorisation and when it expires                      |
| `accounts`     | your accounts (IBAN, name, latest balance)                       |
| `transactions` | amount in cents (negative = spent), counterparty, description, status (`BOOK` = booked; pending ones are refreshed every sync), `category` and `category_source` (`rule` or `manual`), and the bank's own data as JSON |

Open it with `sqlite3` or any SQLite app (TablePlus, DB Browser for SQLite).
