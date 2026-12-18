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

Decided while planning this step:
- PayPal payments already overwritten with euros get their original amount and currency back from the stored
  bank data; the euro figure becomes `home_cents`, so totals don't change. Rows without that data (CSV) stay
  as they are.
- A new PayPal payment without a bank match uses the ECB rate. The median-of-matches estimate goes.
- A rule with an exact amount (and a recurring cost matched by amount) matches the original **or** the
  converted amount.
- Uncounted amounts get one line on the Overview and the detail on Accounts.

Database (migration 2):
- Add `transactions.home_cents`, `accounts.balance_home_cents` and `rates(date, currency, per_eur)`.
- Restore the PayPal originals. This needs the home currency from the config, which may no longer be EUR.
- `amount_cents` and `currency` stay the bank's original. `home_cents NULL` means not counted.

Conversion (`src/rates.js`):
- `convert()` fills every `home_cents` that is NULL: same currency is copied, others go through EUR at the
  booking date (the last earlier rate on a weekend or holiday). It recomputes foreign balances at the latest
  rate. A converted amount is not recalculated later.
- The ECB history file is downloaded only when a foreign amount exists, and again during sync when a newer
  rate is needed. A failed download never fails a sync or an import.
- `convert()` runs after a sync, a CSV import and the sample data, and when the app starts (for rows from
  before the migration). In a sync it runs before wallet matching and the rules.
- `src/wallets.js` matches in the home currency and writes the bank's real amount to `home_cents`.

Reading:
- Every total, chart, budget, insight, pot preview, report and AI prompt uses `home_cents` and leaves out
  NULL. Code to go through: `src/api.js`, `insights.js`, `pots.js`, `categories.js`, `review.js`,
  `report.js`, `suggest.js`, and the day and filter totals in `components/transactions.jsx`.
- Uncounted rows still show in Transactions and Unsorted, with their original amount, and can be sorted.
- List and side panel: the original amount, with "≈ converted" for foreign rows.
- README, `SECURITY.md` and Settings text name the new connection to the ECB. The request sends nothing
  about you.

Tests, besides those under "Done when": restoring PayPal originals, an amount rule on a foreign charge, a
failed download, and a GBP install that gets GBP rows (`home_cents` filled without any download).

## Step 3: changing the home currency

Decided while planning this step:
- An amount used to find payments (exact-amount rules, recurring costs matched by amount) keeps the currency
  it was typed in and is never converted. The price shown for a recurring cost is converted.
- Converted budgets, goals, savings plan amounts and expected income are rounded to whole units.
  Recurring-cost prices and recorded balances stay exact.
- Switching back to the previous currency returns every amount not edited since to exactly what it was.

The change (Settings, and the setup guide):
- The currency lock goes. Saving a new currency shows a warning first: how many typed amounts and
  transactions change, and that a backup is made.
- Order: get the ECB rates (the full history, plus the latest), back up the database and config, recompute
  `home_cents` and balances in one database transaction, convert the typed amounts, save the config, apply
  the rules. If the rates can't be had, or anything fails, nothing changes.
- Typed amounts, at the latest rate: budgets and budget history, funds (start and history), savings plan,
  goals, expected income, recurring-cost prices.
- `home_cents` is worked out again at each booking date's rate. A PayPal payment matched to its bank payment
  counts as what the bank took, converted at that date (or its own amount when that is already the new
  currency).

Matching:
- A rule amount gets a `currency`; a rule without one is in the home currency. At a change, the old currency
  is written on those. It matches the payment's own amount in that currency, or, when it is in the home
  currency, the converted amount too (as in step 2).
- A recurring cost matched by amount keeps its match amount and currency apart from its displayed price.

Switching back:
- The change stores the previous currency and, per typed amount, the old and new figure. Changing back uses
  the old figure wherever the amount still equals the new one; the rest is converted.

Tests: a round trip returns identical typed amounts and totals; an edited amount is converted instead; exact
rules and recurring costs keep their payments; failed download and failed step change nothing; PayPal matches;
a currency the ECB doesn't publish stays uncounted; rounding.

## Done when

- Existing EUR data gives identical totals before and after (test on the fixture and on sample data).
- Tests cover: parsing and formatting per locale, weekend and missing rates, a currency the ECB doesn't
  publish, PayPal matching with a non-euro home, the currency change, and migration 2.
- A GBP install with a USD account shows correct totals in the browser.
- `npm test` and `npm run build` pass.

One branch and pull request per step.
