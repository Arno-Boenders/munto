# Plan: pots, step 1 (pot settings and the Pots tab)

Create, edit, switch on and off, and delete pots, in a tab of their own.

> **Status: built**, and so are steps 2 and 3 (see §5b of the [roadmap](../../ROADMAP.md)). This is the
> plan as written beforehand.

Later, each in its own pull request: **step 2**, the Pots step in the setup guide (after Bank) and a
"+ New pot" link on the Overview; **step 3**, the Sports and Taxes default pots with their starter rules.

## Decisions

- The tab is always visible, after Budget; on a phone it's under More.
- Default pots can be switched off, never deleted. Your own pots can be switched off or deleted.
- Always on: the income pots, the transfer pot, Subscriptions and Other.
- A new pot needs only a name. Optional: "What goes in here?" (sent to the AI), rules, colour, icon,
  need or want.
- No renaming.
- Deleting or switching off a pot in use is allowed, after a warning that lists what happens.
- Rules added in the pot form go before older rules. Rules with an amount, and subscriptions, still win.

## What each action does

| | Switch off | Delete (own pots only) |
|---|---|---|
| Its payments, hand-sorted and past ones too | Unsorted, or another active rule's pot | The same |
| Its rules | Kept, skipped | Removed |
| Budget, budget history, need/want, look, description | Kept, hidden | Removed |
| Fund | Paused (see below) | Removed |
| Subscriptions in it | Keep the pot's name but don't sort | Lose their pot |
| Tip and look-back decisions about it | Kept | Removed |

Switching on again applies the kept rules. Payments you sorted by hand don't come back.

**Paused fund:** when switching off, work out the balance *before* the payments move, and keep
it (without this month's budget). Switched on in a later month, the fund starts again with that. Switched
on in the same month, it carries on unchanged. Without this, the budget would
keep going in while the pot is off, and the balance would grow by money nobody set aside.

## Data

In `categories.json`:

- `categories` stays the list of **active** pots. Every current user of it (menus, budget, funds, AI,
  command line) then leaves out switched-off pots without changes.
- `offPots: [name]`: switched-off pots.
- `pots: { name: { color?, icon?, description? } }`: only what you set.
- `budgetGroups` already holds need or want.

No database change, and an existing config needs no migration.

The **default pots** are the `categories` in `config/categories.example.json`. A default pot that is in
neither list shows as switched off. A pot that isn't a default is your own.

## Changes

### 1. `src/pots.js` (new) and `src/categories.js`

- `listPots()`: name, on, locked, own, look, description, need or want, number of payments and rules.
- `createPot`, `updatePot`, `switchPot`, `deletePot`, and `impact(name, action)` for the warnings.
- Checks: 2 to 80 characters; not reserved; unique ignoring case, across active and switched-off pots;
  colour from a fixed palette; icon a key of `ICONS`; description at most 200 characters; rule text at
  least 3 characters. Rules are escaped with `escapeRegex`.
- `compile()` skips rules and subscriptions whose pot is in `offPots`. Only those: a rule for a pot
  that's merely missing from the list works as it does now.
- `withCategory()` refuses a switched-off pot ("Switch it on under Pots first"). Without this, a rule,
  a hand sort or an old tab would bring it back half on. This covers add, restore and income rules.
  Check every other route that saves a category, subscriptions included.
- Split the work in `applyRules()` so it can also run on a config that isn't saved. The previews and
  warnings use it, so their counts come from the same code as the real change.

**Both back up your data first** (approved, like the paused fund).

**Order for delete and switch off:**
1. Back up, with the new reason `pots` (add it to the pruned reasons in `src/backup.js`).
2. Work out the fund balance (switch off).
3. In one database transaction: clear `category` and `category_source` for the pot's payments, and for
   delete, remove its `want:`, `creep:` and `lookback:` rows in `insight_status`.
4. Save the config.
5. `applyRules()`.

If it stops between 3 and 4, the pot is still there and doing it again finishes the job.

PayPal's mirrored bank payments only use the transfer pot, which is locked, so they aren't affected.

### 2. Fix what assumes every pot with settings is active

- `overview()` adds every pot with a budget, even with nothing spent (`src/api.js`, "Pots with a budget
  show up"). It must skip pots that are off, or a switched-off pot stays on the Overview.
- `lookback()` returns early based on any budget. Check it with only switched-off budgets left.
- `yearlyCosts()` and `subscriptions()` show `sub.category`: treat a switched-off pot as no pot.
- Check the savings tips and the trend charts after a switch off.

### 3. API

| Route | Does |
|---|---|
| `GET /api/pots` | `listPots()` |
| `POST /api/pots` | Create, with rules |
| `POST /api/pots/update` | Look, description, need or want, add and remove rules |
| `POST /api/pots/preview` | `{ name, rules }`: per rule the matches, the pots they leave, and the payments |
| `POST /api/pots/impact` | `{ name, action }`: the numbers for the warning |
| `POST /api/pots/switch` | `{ name, on }` |
| `POST /api/pots/delete` | `{ name }` |

The server enforces locked and default pots, not only the buttons. Pot names go in the body, since they
can hold `&` and spaces. Every change clears the cached AI suggestions and AI tips.
`POST /api/categories` keeps working for "+ New pot…" in the menus.

### 4. AI

`suggestCategories` also gets the descriptions of the active pots. Say so under the field, in the AI
privacy text, and in `PRODUCT.md` and `SECURITY.md`. The budget suggestion doesn't need them.

### 5. Interface

- `app/pots/page.jsx` and `components/pots.jsx`: the list, the form (create and edit) and the warnings.
  Use a native `<dialog>` so focus and Escape work. Read the Next.js guide in `node_modules/next/dist/docs/`
  first (see `AGENTS.md`).
- `components/nav.jsx`: add Pots after Budget.
- `lib/look.js`: `look()` uses your colour and icon. It's a plain function used all over, so give it a
  small store that `AppProvider` fills from `config.pots`. Check that it's filled for the first render on
  the server too. Add a paw and a few other icons, and a palette that stays clear of the in, over and
  needs-you colours.
- The preview updates after a short pause in typing. Changing a rule disables Save until its preview is in.
- Rules page: mark rules of switched-off pots as "off".
- Check dark mode, phone width and keyboard use.

### 6. Docs

`docs/guide.md` and the roadmap (§5b).

## Tests (`test/pots.test.js`)

- Switch off: payments move or become Unsorted, hand-sorted ones too; rules stay but are skipped; its
  subscriptions don't sort; it's gone from the Overview even with a budget.
- Switch on: rules apply again; hand-sorted payments don't come back.
- Paused fund: the same balance after switching on, also a few months later.
- Delete: removes everything in the table; a new pot with the same name starts fresh; a backup exists.
- Locked pots can't be switched off or deleted, and default pots can't be deleted.
- A new pot's rule wins over an older general rule, but not over an amount rule or a subscription.
- The preview and warning counts equal what then happens.
- A switched-off pot can't be saved to through the other routes.
- Names: duplicates ignoring case, switched-off names, reserved names.
- A config from before this change loads unchanged.

## Order of work

1. Data, `src/pots.js`, the `compile()` and `withCategory()` changes, and tests.
2. The fixes in section 2, the API and the AI descriptions.
3. The tab, form and warnings; `look()`.
4. Docs, then `npm test`, `npm run build`, and a run through the app on sample data.

Try deleting and switching off only on sample or test data. `npm run ui` uses the same data folder as the
installed app, so run it with `DB_PATH` and `CONFIG_PATH` pointing to a temporary folder.
