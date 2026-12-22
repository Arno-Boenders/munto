# Dutch and French (ROADMAP §5c, Languages)

## Glossary

One word per idea, in every message file. Dutch is Belgian-neutral and says "je"; French is Belgian-neutral
and says "vous" (calm and plain, the way people expect software that handles their money to speak; "tu"
would read as chummy next to the short, quiet English). Typographic apostrophes (’) everywhere, and French
puts a no-break space before : ? ! ; and inside « ».

| English | Nederlands | Français |
|---|---|---|
| pot | potje (potjes) | pot (pots) |
| budget | budget (budgetten) | budget |
| Left (what's left) | Resterend | Reste |
| income | inkomen | revenus |
| spent | uitgegeven | dépensé |
| saved / savings | gespaard / sparen | épargné / épargne |
| sync, Sync now | synchroniseren, Nu synchroniseren | synchroniser, Synchroniser |
| sort (into a pot), Unsorted | indelen, Niet ingedeeld | classer, Non classées |
| recurring cost | vaste kost (vaste kosten) | frais récurrent (frais récurrents) |
| rule | regel | règle |
| backup, restore | back-up, terugzetten | sauvegarde, restaurer |
| passphrase | wachtwoordzin | phrase secrète |
| payment, transaction | betaling, transactie | paiement, transaction |
| merchant, payee | handelaar, begunstigde | commerçant, bénéficiaire |
| payday, salary | loondag, loon | jour de paie, salaire |
| need, want | nodig, wens | besoin, envie |
| fund | reserve | réserve |
| switch on, switch off | aanzetten, uitzetten | activer, désactiver |
| account (bank), connect a bank | rekening, een bank koppelen | compte, connecter une banque |
| currency, number style | munt, getalnotatie | devise, format des nombres |
| AI | AI | IA |
| Settings, setup guide | Instellingen, installatiegids | Paramètres, guide de configuration |
| save (a form) | bewaren | enregistrer |
| data folder, keychain | gegevensmap, sleutelhanger | dossier de données, trousseau |

## Decided

1. Language is its own setting: English, Nederlands or Français. It is chosen in the setup guide (starting
   from the browser's language) and under Settings, independent of country, currency and number style.
2. Built-in pot names (Groceries, Housing, Eating out, and so on) are translated on screen only. The stored
   name stays English, so data, rules, budgets and backups keep working. A pot you made or renamed shows
   exactly as typed.
3. Dutch is reviewed by the user; French ships marked unreviewed until a native speaker checks it. Each
   language is one plain message file anyone can fix.
4. Two pull requests: first the machinery with the setup guide, Settings and the navigation translated; then
   every other page.

Assumed, not confirmed:
- No new dependency: a small `t()` with message files and the browser's `Intl.PluralRules`.
- The AI's replies (reasons, tips, summaries) follow the language: the prompts ask for it.
- Dates and month names follow the language. Numbers and currency keep following the number style.
- Server messages that reach the screen (about 60 `HttpError`s, link and sync messages) are translated too.
- Not translated: README, docs, CHANGELOG, GitHub templates, the sample data's made-up names, the starter
  rules (already Dutch and French), and text that comes from banks.

## What exists

- English text written directly in about 25 files in `components/`, in `src/api.js` and the other `src/`
  files (messages that reach the screen), and in the AI prompts (`src/suggest.js`, which say "in English").
- `plural(n, word)` in `lib/format.js` adds an "s": English only (78 uses).
- Dates are fixed to `en-GB` (7 places); `<html lang="en">`.
- The language of money is already separate (`lib/money.js`, number style).

## PR 1: the machinery

- `config.language` (`en` | `nl` | `fr`, default `en`; an install that never chose stays English), saved
  with the money settings' route or its own, validated; the backup bundle keeps it.
- `lib/i18n.js`: `t(text, values?)`, plurals, the current language set the way `setMoneyStyle` is (while the
  page renders, on server and browser alike, so both print the same), a server-side `tr()` for `src/`.
  Message files `lib/messages/nl.json` and `fr.json`, keyed by the English text, English being the
  fallback. A test finds every `t()` key in the source and fails when nl or fr lacks one (and when a
  placeholder differs), so a missing translation can't slip in.
- Plurals through `Intl.PluralRules`, replacing `plural(n, word)` everywhere; French treats 0 and 1 as
  singular.
- Dates, month and weekday names, and `<html lang>` follow the language.
- Built-in pot names through one `potName()` used wherever a pot is shown; the stored name is untouched.
- Server messages and AI prompts follow the language.
- Language choice in the setup guide (first step, guessed from the browser), and in Settings.
- Translated in this PR: navigation, the setup guide, Settings (money, features, backups, updates), toasts
  and the shared pieces in `ui.jsx`.
- Checked in a browser in all three languages, including the longest text (French and Dutch run longer): no
  clipped buttons or broken layouts, on desktop and phone width.

## PR 2: the other pages

- Overview, Transactions, Unsorted, Budget, Pots, Trends, Recurring costs, Income, Savings, Where to cut,
  Accounts, Rules and the details panel, charts and their labels, skeleton labels.
- Messages from `src/` that reach those pages, and the AI-facing text.
- Same checks: no missing key, no layout breakage, all three languages, both themes.

## Done when

- Switching language changes every visible word, date and plural; nothing stays English except what is
  listed as not translated.
- English installs behave exactly as before.
- `npm test` and `npm run build` pass; checked in a browser on sample data in a temporary data folder.
