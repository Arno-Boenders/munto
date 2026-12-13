# Home currency and number style (ROADMAP §5c)

## Decided

1. One home currency per install, any currency the ECB publishes a rate for, plus EUR.
2. Currency and number style follow the country chosen at setup; both can be changed in Settings.
   Existing installs stay on EUR and `nl-BE`.
3. Other currencies are converted at the ECB reference rate of the booking date. Balances use the latest
   rate. The original amount stays visible, and the converted one is marked "≈".
4. Changing the home currency converts the amounts you typed once, at the latest rate, after a warning
   and a backup.

Assumed, not confirmed:
- The interface and month names stay English (`en-GB` dates). Translations are a later step.
- Starter pot rules stay Belgian.
- A CSV row without a currency is in the home currency.
- Amounts stay stored in hundredths, also for currencies shown without decimals.

## Step 1: settings and formatting (no change for existing installs)

- Add `currency` and `locale` to the config, defaulting to `EUR` and `nl-BE`.
- A country → currency and locale table in `lib/`.
- `lib/format.js` takes both from the config, on the server and in client components. `parseEuros` becomes
  `parseAmount` and follows the locale's decimal and thousands separators.
- Replace every hand-written `€` and `nl-BE`: `components/` (income, funds, budget, savings,
  subscriptions, charts), `src/api.js` (messages and finding texts), `src/suggest.js` (AI prompts).
- Setup guide and Settings: choose country, currency and number style. CSV-only users get the same choice.

## Step 2: conversion

- Migration 2, adding only: `transactions.home_cents`, `accounts.balance_home_cents`, and a table
  `rates(date, currency, per_eur)`. Fill `home_cents` from `amount_cents` where the currency is EUR.
- `amount_cents` and `currency` stay the bank's original. Every total, budget, chart, rule amount and
  insight reads `home_cents`. `NULL` means not counted.
- `src/rates.js`: download the ECB history file, only when a foreign amount exists, and refresh it during
  sync. Convert through EUR. A weekend or holiday uses the last earlier rate.
- Convert after each sync and CSV import. If the download fails, amounts stay uncounted, the app says so,
  and the next sync tries again. A sync never fails because of rates.
- `src/wallets.js`: match in the home currency and write the bank's real amount to `home_cents`, no longer
  over the original.
- UI: the original and "≈ converted" in the list and side panel; a note on Accounts for currencies that
  can't be converted.
- README, `SECURITY.md` and Settings text: name the new connection to the ECB.

## Step 3: changing the home currency

- Warning with the numbers, then a backup.
- Convert the typed amounts: budgets and budget history, funds, savings plan, goals, expected income,
  recurring costs and rule amounts.
- Recompute `home_cents` and balances.
- Needs the latest rate. Without it, nothing changes.
- The warning says to check rules that match on an amount, since converted amounts are approximate.

## Done when

- Existing EUR data gives identical totals before and after (test on the fixture and on sample data).
- Tests cover: parsing and formatting per locale, weekend and missing rates, a currency the ECB doesn't
  publish, PayPal matching with a non-euro home, the currency change, and migration 2.
- A GBP install with a USD account shows correct totals in the browser.
- `npm test` and `npm run build` pass.

One branch and pull request per step.
