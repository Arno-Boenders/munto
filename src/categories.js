// Rule-based categorisation. Rules live in config/categories.json so you can read and edit them;
// `npm run review` adds to them as you categorise new merchants.
//
// A rule is { match, category, direction? }:
//   match      case-insensitive regex, tested against "<counterparty> <description>"
//   direction  optional "in" (money received) or "out" (money spent)
// The first matching rule wins, so put specific rules above general ones.
// Transactions you categorise by hand (category_source = 'manual') are never overwritten.
// Money moving between your own accounts (linked ones, plus the IBANs in "ownIbans") goes to
// "transferCategory" and is left out of the report.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PROJECT, configPath, privateDir, privateFile } from './paths.js';
import { db, settleJournal } from './db.js';
import { DEFAULT_MONEY, isCountry, isCurrency, isNumberStyle } from '../lib/money.js';
import { isRuleText } from '../lib/format.js';
import { isLanguage } from '../lib/i18n.js';
import { tr, trPot } from './i18n.js';

if (process.env.NODE_TEST_CONTEXT && !process.env.CONFIG_PATH) throw new Error('Tests must set CONFIG_PATH (import test/fixture.js and await setup() first)');
const CONFIG_PATH = configPath(); // the app's data folder (see paths.js), or CONFIG_PATH for tests

// Your own config holds your rules and IBANs, so it isn't in git; start from the example.
export function loadConfig() {
  if (!existsSync(CONFIG_PATH)) { privateDir(dirname(CONFIG_PATH)); copyFileSync(join(PROJECT, 'config', 'categories.example.json'), CONFIG_PATH); privateFile(CONFIG_PATH); }
  return JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
}

export function saveConfig(config) {
  writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
}

// What counts as income and when the month starts. Older configs kept paydayFromDay at the top level.
//   salary                merchant keys whose payments start the month (empty: the biggest income payment)
//   paydayFromDay         the salary lands on or after this day of the month before; 0 = calendar months
//   expectedMonthlyCents  what you expect to earn a month, or null
export function incomeSettings(config = loadConfig()) {
  const income = config.income ?? {};
  return {
    salary: income.salary ?? [],
    paydayFromDay: income.paydayFromDay ?? config.paydayFromDay ?? 0,
    expectedMonthlyCents: income.expectedMonthlyCents ?? null,
  };
}

export function saveIncomeSettings(changes) {
  const config = loadConfig();
  config.income = { ...incomeSettings(config), ...changes };
  delete config.paydayFromDay;
  saveConfig(config);
  return config.income;
}

// The home currency and number style (ROADMAP §5c), and the country they came from (null: never chosen). A
// config from before there was a choice stays on euros written the Belgian way.
export function moneySettings(config = loadConfig()) {
  return {
    country: isCountry(config.country) ? config.country : null,
    currency: isCurrency(config.currency) ? config.currency : DEFAULT_MONEY.currency,
    locale: isNumberStyle(config.locale) ? config.locale : DEFAULT_MONEY.locale,
  };
}

// Checks a choice from Settings or the setup guide ({ country?, currency?, locale? }) and puts it in `config`.
// Returns the settings before and after. A new currency once there's data to convert goes through
// currency.js, which uses this too.
export function withMoneySettings(config, changes) {
  const now = moneySettings(config);
  const next = { ...now };
  if ('country' in changes) {
    if (changes.country != null && !isCountry(changes.country)) throw badRequest(tr('Pick a country from the list'));
    next.country = changes.country ?? null;
  }
  if ('currency' in changes) {
    if (!isCurrency(changes.currency)) throw badRequest(tr('Pick a currency from the list'));
    next.currency = changes.currency;
  }
  if ('locale' in changes) {
    if (!isNumberStyle(changes.locale)) throw badRequest(tr('Pick a number style from the list'));
    next.locale = changes.locale;
  }
  if (next.country) config.country = next.country; else delete config.country;
  config.currency = next.currency;
  config.locale = next.locale;
  return { now, next };
}

// The language of the pages, the server's messages and the AI's answers (lib/i18n.js), chosen in the setup guide
// or under Settings. A config without one stays in English.
export function saveLanguage(language) {
  if (!isLanguage(language)) throw badRequest(tr('Pick a language from the list'));
  const config = loadConfig();
  config.language = language;
  saveConfig(config);
  return { language };
}

// Pages you can switch off under Settings. A config from before there were features has them all on;
// a new one (from categories.example.json) starts with the ones not everyone needs off.
export const FEATURES = ['trends', 'savings', 'cut', 'rules'];
export function featureSettings(config = loadConfig()) {
  return Object.fromEntries(FEATURES.map((f) => [f, config.features?.[f] !== false]));
}

export function saveFeatures(changes) {
  const config = loadConfig();
  config.features = { ...featureSettings(config) };
  for (const f of FEATURES) if (typeof changes[f] === 'boolean') config.features[f] = changes[f];
  saveConfig(config);
  return config.features;
}

// A rule for one payer's incoming money, put first so it wins over the general rules.
// Returns false when the merchant name isn't in all its transactions (then they're set by hand).
export function setIncomingCategory(key, txs, category) {
  const match = key.toLowerCase();
  const config = withCategory(loadConfig(), category);
  const pattern = rulePattern(match) ?? escapeRegex(match.trim());
  config.rules = config.rules.filter((r) => !(r.match === pattern && r.direction === 'in'));
  const asRule = matchesAll(match, txs);
  if (asRule) config.rules.unshift({ match: pattern, category, direction: 'in' });
  saveConfig(config);
  // Hand-set ones (and, without a rule, all of them) are set directly.
  const byHand = txs.filter((t) => !asRule || t.category_source === 'manual').map((t) => t.id);
  if (byHand.length) setManualCategory(byHand, category);
  applyRules();
  return asRule;
}

export const normIban = (iban) => iban.replace(/\s/g, '').toUpperCase();

// Some payers carry many things: every PayPal payment just says "PayPal", an app store's one name is its cloud
// storage but also every app you buy. A subscription can then also be told apart by its amount (`byAmount`: within 5%, so
// €9,00 and €9,50 stay apart) and, for monthly and quarterly ones, the day of the month it's charged
// (`day`, give or take 4 days for weekends and bank delays). A payment in another currency fits by its own
// amount or by what it is in yours (`home_cents`). One typed in a currency that's no longer yours keeps it
// (`matchCents` in `matchCurrency`, see currency.js) and only fits payments in that currency.
const dayGap = (a, b) => { const d = Math.abs(a - b); return Math.min(d, 31 - d); };
export function fitsSub(sub, t) {
  const price = sub.matchCents ?? sub.amountCents;
  const near = (cents) => cents != null && Math.abs(-cents - price) <= Math.max(20, price * 0.05);
  const fits = sub.matchCurrency ? t.currency === sub.matchCurrency && near(t.amount_cents) : near(t.amount_cents) || near(t.home_cents);
  if (sub.byAmount && !fits) return false;
  if (sub.day && sub.every !== 'week' && sub.every !== 'year' && dayGap(Number(t.booking_date.slice(8, 10)), sub.day) > 4) return false;
  return true;
}

// The rules and subscriptions of a switched-off pot (`offPots`) are kept, but skipped. Only those: a rule
// for a pot that's merely missing from `categories` sorts as it always did.
export function compile(config) {
  const off = new Set(config.offPots ?? []);
  // Rules with an amount are the more specific ones, so they go first ("app store, €1,00" before
  // "app store"); otherwise the first match wins, in the order you added them. `index` is the rule's place
  // in the config, so a preview can tell which rule sorted a payment.
  const all = config.rules.map((rule, index) => ({ ...rule, index, re: new RegExp(rule.match, 'i') })).filter((r) => !off.has(r.category));
  const rules = [...all.filter((r) => r.amountCents != null), ...all.filter((r) => r.amountCents == null)];
  // A subscription sorts its own payments into its pot, before any rule: so a cloud storage
  // plan goes to Subscriptions while the apps you buy from the same store can go elsewhere.
  const subscriptions = (config.subscriptions ?? []).filter((s) => s.match && s.category && !off.has(s.category));
  const linked = db.prepare('SELECT iban FROM accounts WHERE iban IS NOT NULL').all().map((r) => r.iban);
  const ownIbans = new Set([...linked, ...(config.ownIbans ?? [])].map(normIban));
  return { rules, subscriptions, ownIbans, transferCategory: config.transferCategory };
}

// A rule's amount is the payment's own, or what it is in your currency (a charge in dollars, say). One typed
// before a change of home currency keeps the currency it was typed in (`currency`), and only matches
// payments in that one.
export const sameAmount = (tx, cents, currency = null) => (currency
  ? tx.currency === currency && Math.abs(tx.amount_cents) === cents
  : Math.abs(tx.amount_cents) === cents || (tx.home_cents != null && Math.abs(tx.home_cents) === cents));

// Where a transaction goes, and what sent it there (`by`: 'transfer', the subscription, the rule, or null).
export function matchFor(tx, { rules, subscriptions = [], ownIbans, transferCategory }) {
  // Money moving between your own accounts isn't spending; keep it out of budgets.
  if (transferCategory && tx.counterparty_iban && ownIbans.has(normIban(tx.counterparty_iban))) {
    return { category: transferCategory, by: 'transfer' };
  }
  const text = `${tx.counterparty ?? ''} ${tx.description ?? ''}`;
  const direction = tx.amount_cents < 0 ? 'out' : 'in';
  if (direction === 'out' && tx.booking_date) {
    const lower = text.toLowerCase();
    const sub = subscriptions.find((s) => hasText(lower, s.match.toLowerCase()) && fitsSub(s, tx));
    if (sub) return { category: sub.category, by: sub };
  }
  for (const rule of rules) {
    if (rule.direction && rule.direction !== direction) continue;
    if (rule.amountCents != null && !sameAmount(tx, rule.amountCents, rule.currency)) continue;
    if (rule.re.test(text)) return { category: rule.category, by: rule };
  }
  return { category: null, by: null };
}

// The transactions the rules may sort: everything not sorted by hand (and not a PayPal mirror).
export const sortableTransactions = () => db
  .prepare(`
    SELECT id, booking_date, amount_cents, currency, home_cents, counterparty, counterparty_iban, description, category, category_source FROM transactions
    WHERE category_source IS NULL OR category_source = 'rule'
  `)
  .all();

// What the rules in `config` make of each transaction, without saving anything: [{ tx, category, by }].
// applyRules() writes it; the Pots page's previews and warnings count it, so their numbers come from the
// same code as the real change.
export function sortWith(config, transactions = sortableTransactions()) {
  const compiled = compile(config);
  return transactions.map((tx) => ({ tx, ...matchFor(tx, compiled) }));
}

// (Re)applies the rules to every transaction that wasn't categorised by hand.
// Returns how many transactions are categorised by rules and how many are still uncategorised.
// The config and the transactions are read holding the write lock, so a new home currency (currency.js) made
// by another process at the same moment is either all before or all after.
export function applyRules() {
  db.exec('BEGIN IMMEDIATE');
  try {
    settleJournal();
    const result = writeRules(loadConfig());
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// The same inside a transaction the caller holds, with `config` (a new home currency, before it's saved).
export function writeRules(config) {
  const results = sortWith(config);
  const update = db.prepare('UPDATE transactions SET category = ?, category_source = ? WHERE id = ?');
  let matched = 0;
  for (const { tx, category } of results) {
    update.run(category, category ? 'rule' : null, tx.id);
    if (category) matched++;
  }
  return { matched, uncategorised: results.length - matched };
}

const BELGIAN_CITIES = new Set([
  'GENT', 'ANTWERPEN', 'BRUSSEL', 'BRUXELLES', 'LEUVEN', 'BRUGGE', 'MECHELEN', 'HASSELT',
  'KORTRIJK', 'AALST', 'GENK', 'OOSTENDE', 'SINT-NIKLAAS', 'ROESELARE', 'LIEGE', 'NAMUR',
]);

// Groups transactions from the same merchant, e.g. both of these become "CAFE EXAMPLE":
//   "BETALING MET DEBETKAART NUMMER 1234 56XX XXXX 1234 CAFE EXAMPLE LEUVEN 12-08-2026 OM 21.14 UUR"
//   "BETALING MET DEBETKAART NUMMER 1234 56XX XXXX 1234 CAFE EXAMPLE LEUVEN 30-09-2026 OM 22.40 UUR"
// Numbers go (a shop's or a terminal's), except in a name that has one: Q8, 3M, 7-ELEVEN, 2DEHANDS.BE.
const NAME_WITH_DIGIT = /^(?:\p{L}{1,2}\d|\d-?\p{L})[^\d]*$/u;
const REFERENCE = /\d\p{L}+\d/u; // "P2A1B3C": another one on every payment
export function merchantKey(tx) {
  if (tx.counterparty) return payerName(tx);
  const words = (tx.description ?? '')
    .toUpperCase()
    .replace(/^BETALING MET (DEBETKAART|BANKKAART|KREDIETKAART) NUMMER ([\dX]+(\s+|$))+/, '')
    .replace(/\d{2}[-/]\d{2}[-/]\d{4}.*$/, '') // date and everything after it
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((word, i) => (i === 0 && NAME_WITH_DIGIT.test(word) ? [word]
      : i > 0 && REFERENCE.test(word) ? []
      : word.replace(/\d+/g, ' ').split(' ').filter(Boolean)));
  return shortName(words);
}
// "ACME S.A." and "ACME SA" are the same payer: drop company-form suffixes.
function payerName(tx) {
  const name = tx.counterparty.trim().toUpperCase();
  return name.replace(/[\s,]+(S\.?A|N\.?V|B\.?V|BVBA|SRL|SPRL)\.?$/, '') || name;
}
function shortName(words) {
  if (words.length > 1 && BELGIAN_CITIES.has(words.at(-1))) words.pop();
  return words.slice(0, 4).join(' ') || '(no description)';
}

// The name as it was made before names kept their digits ("Q" for Q8). Salary payers, savings accounts without
// an IBAN and the tips you hid are saved under it, so what's looked up in those goes by this one.
export function storedKey(tx) {
  if (tx.counterparty) return payerName(tx);
  return shortName((tx.description ?? '')
    .toUpperCase()
    .replace(/^BETALING MET (DEBETKAART|BANKKAART|KREDIETKAART) NUMMER [\dX ]+/, '')
    .replace(/\d{2}[-/]\d{2}[-/]\d{4}.*$/, '')
    .replace(/\d+/g, ' ')
    .split(/\s+/)
    .filter(Boolean));
}

export const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Uncategorised transactions grouped by merchant, most frequent first.
export function groupUncategorised() {
  const groups = new Map();
  for (const tx of db.prepare('SELECT * FROM transactions WHERE category IS NULL ORDER BY booking_date DESC').all()) {
    const key = merchantKey(tx);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(tx);
  }
  return [...groups.entries()]
    .map(([key, txs]) => ({ key, txs }))
    .sort((a, b) => b.txs.length - a.txs.length);
}

const searchText = (tx) => `${tx.counterparty ?? ''} ${tx.description ?? ''}`.toLowerCase();

// A rule's text as the pattern it's saved as, or null when it's too short to be one. Two characters only count
// as a whole word, so "q8" finds the petrol station and not a reference with q8 in it.
export function rulePattern(text) {
  const word = String(text ?? '').trim().toLowerCase();
  if (!isRuleText(word)) return null;
  return word.length >= 3 ? escapeRegex(word) : `\\b${word}\\b`;
}

// Is a recurring cost's text in a payment's (both in lower case)? As in a rule, two characters only count as a whole word.
export const hasText = (text, match) => (match.length >= 3 ? text.includes(match) : new RegExp(rulePattern(match) ?? '(?!)').test(text));

// A custom match must appear in every transaction it's meant for, so a typo can't become a rule.
export function matchesAll(text, txs) {
  const pattern = rulePattern(text);
  return pattern != null && txs.every((tx) => new RegExp(pattern, 'i').test(searchText(tx)));
}

// The text a rule for this merchant needs: its name, or as much of it as every payment has (the numbers left
// out of a name break it up: "CARREFOUR EXPRESS 0123 TESTSTAD"). At least two words of it, as one alone soon means
// other shops too; null when there's no such text.
export function ruleText(key, txs) {
  const words = key.toLowerCase().split(' ');
  for (let n = words.length; n === words.length || n >= 2; n--) {
    const text = words.slice(0, n).join(' ');
    if (matchesAll(text, txs)) return text;
  }
  return null;
}

// ---------- the default pots ----------
// The default pots are the categories in config/categories.example.json, and a default pot's starter rules are
// that file's rules for it. `addedDefaultPots` there names the ones Munto added later (Sports, Taxes): a config
// lists the ones it has from Munto in its own `addedDefaultPots` (a new one starts with them; switching one on
// for the first time adds it). Until then, a pot of your own with the same name, in any capitals, stays yours
// and the default one isn't shown next to it.
let example = null;
const exampleConfig = () => (example ??= JSON.parse(readFileSync(join(PROJECT, 'config', 'categories.example.json'), 'utf8')));
export const defaultPots = () => exampleConfig().categories;
export const starterRules = (name) => exampleConfig().rules.filter((r) => r.category === name);
export const laterDefaults = () => exampleConfig().addedDefaultPots ?? [];
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

// The default pots in this config, in their order.
export function defaultsIn(config) {
  const later = laterDefaults();
  const mine = [...config.categories, ...(config.offPots ?? [])];
  return defaultPots().filter((name) => (mine.includes(name)
    ? !later.includes(name) || (config.addedDefaultPots ?? []).includes(name)
    : !mine.some((c) => sameName(c, name))));
}
// Switched off: the ones you switched off, and default pots that aren't in your list at all (never had: switching
// one on brings its starter rules).
export function switchedOffPots(config) {
  const off = [...(config.offPots ?? [])];
  for (const name of defaultsIn(config)) if (!config.categories.includes(name) && !off.includes(name)) off.push(name);
  return off;
}
export const neverHad = (config, name) => !config.categories.includes(name) && !(config.offPots ?? []).includes(name) && defaultsIn(config).includes(name);

// A pot name is plain text: not empty, not huge, and never a name that means something to JavaScript objects
// (budgets and funds are stored by pot name).
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
export function checkCategory(category) {
  if (typeof category !== 'string' || !category.trim() || category.length > 80 || RESERVED.has(category)) {
    throw Object.assign(new Error(tr('That isn’t a usable pot name')), { status: 400 });
  }
  return category;
}

const badRequest = (message) => Object.assign(new Error(message), { status: 400, expose: true });

// A new pot's name: 2 to 80 characters, not one Munto uses itself, and not already a pot, also ignoring
// capitals and also among the switched-off ones (a default pot you never had too: switched on under Pots, it
// comes with its starter rules).
const TAKEN = new Set(['unsorted', '__none', '__new']); // Unsorted is "no pot"; the others are values in the pot menus
export function checkNewPot(config, name) {
  checkCategory(name);
  if (name !== name.trim() || name.length < 2) throw badRequest(tr('A pot’s name needs 2 to 80 characters'));
  if (TAKEN.has(name.toLowerCase())) throw badRequest(tr('“{name}” is taken by Munto itself. Pick another name', { name }));
  const off = switchedOffPots(config);
  const same = [...config.categories, ...off].find((c) => sameName(c, name));
  if (same && off.includes(same)) throw badRequest(tr('{pot} is switched off. Switch it on under Pots first', { pot: trPot(same) }));
  if (same) throw badRequest(tr('There’s already a pot called {pot}', { pot: trPot(same) }));
  return name;
}

// Every route that sorts into a pot comes through here (rules, hand sorts, income, "+ New pot…"). A
// switched-off pot is refused, so nothing brings it back half on (nor a default pot you never had without its
// starter rules: checkNewPot); an unknown one is added.
function withCategory(config, category) {
  checkCategory(category);
  if ((config.offPots ?? []).includes(category)) throw badRequest(tr('{pot} is switched off. Switch it on under Pots first', { pot: trPot(category) }));
  if (!config.categories.includes(category)) config.categories.push(checkNewPot(config, category));
  return config;
}

export function addCategory(category) {
  saveConfig(withCategory(loadConfig(), category));
}

// Adds a "contains <text>" rule and re-applies all rules.
// amountCents (optional): only payments of exactly that amount, in or out.
export function addRule(text, category, { amountCents = null } = {}) {
  const config = withCategory(loadConfig(), category);
  config.rules.push({ match: rulePattern(text), category, ...(amountCents != null ? { amountCents } : {}) });
  saveConfig(config);
  return applyRules();
}

export function deleteRule(index) {
  const config = loadConfig();
  config.rules.splice(index, 1);
  saveConfig(config);
  return applyRules();
}

// Puts a deleted rule back at its old place (or at the end, if the list has since become shorter).
export function restoreRule(index, { match, category, direction, amountCents, currency }) {
  // Every rule runs on every sync: one that isn't a valid pattern would stop them all.
  try { new RegExp(match, 'i'); } catch { throw Object.assign(new Error('That rule can’t be put back'), { status: 400 }); }
  const config = withCategory(loadConfig(), category);
  const amount = Number.isInteger(amountCents) ? { amountCents, ...(isCurrency(currency) && currency !== moneySettings(config).currency ? { currency } : {}) } : {};
  const rule = { match, category, ...(direction === 'in' || direction === 'out' ? { direction } : {}), ...amount };
  config.rules.splice(Math.min(index, config.rules.length), 0, rule);
  saveConfig(config);
  return applyRules();
}

export function addOwnIbans(ibans) {
  const config = loadConfig();
  config.ownIbans = [...new Set([...(config.ownIbans ?? []), ...ibans.map(normIban)])];
  saveConfig(config);
  return applyRules();
}

export function removeOwnIbans(ibans) {
  const config = loadConfig();
  const gone = new Set(ibans.map(normIban));
  config.ownIbans = (config.ownIbans ?? []).filter((i) => !gone.has(normIban(i)));
  saveConfig(config);
  return applyRules();
}

// Categorises specific transactions by hand; rules will never overwrite these.
export function setManualCategory(ids, category) {
  if (category) saveConfig(withCategory(loadConfig(), category));
  const update = db.prepare('UPDATE transactions SET category = ?, category_source = ? WHERE id = ?');
  db.exec('BEGIN');
  try {
    for (const id of ids) update.run(category || null, category ? 'manual' : null, id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  // Clearing a category hands the transaction back to the rules.
  if (!category) applyRules();
}
