// Pots: make your own, change how one looks and what sorts into it, switch one off and on, delete one
// (the Pots page), and switch several at once (the setup guide's Pots step). In the config:
//   categories  the active pots: every menu, budget, fund and the AI only ever see these
//   offPots     the switched-off ones: their rules, budget and look are kept, but nothing sorts into them
//   pots        what you chose per pot: { color, icon, description }, only what you set
//   addedDefaultPots  the default pots Munto added later (Sports, Taxes) that you have from Munto
// The default pots are the categories in config/categories.example.json (see defaultsIn() in categories.js):
// they can be switched off, never deleted, and one in neither list shows as switched off. Switched on for the
// first time, it gets its starter rules. Income, the transfer pot, Subscriptions and Other are always on.
// Switching off and deleting back up your data first.
import { db } from './db.js';
import { backup } from './backup.js';
import { ICONS, POT_COLORS } from '../lib/look.js';
import {
  applyRules, checkNewPot, compile, defaultPots, defaultsIn, laterDefaults, loadConfig, matchFor, merchantKey, neverHad, rulePattern,
  sameAmount, saveConfig, sortWith, sortableTransactions, starterRules, switchedOffPots as offList,
} from './categories.js';
import { budgetPeriods, funds, groupOf } from './api.js';
import { isRuleText } from '../lib/format.js';
import { tr, trPot } from './i18n.js';

export { defaultPots };
const today = () => process.env.BUDGET_TODAY || new Date().toISOString().slice(0, 10);
const fail = (status, message) => { throw Object.assign(new Error(message), { status, expose: true }); };

const lockedPots = (config) => new Set([...(config.incomeCategories ?? ['Income']), config.transferCategory, 'Subscriptions', 'Other'].filter(Boolean));
const kindOf = (config, name) => ((config.incomeCategories ?? ['Income']).includes(name) ? 'income' : name === config.transferCategory ? 'transfer' : 'spending');

// ---------- checks ----------

const RULE_MIN = 3;
const RULE_MAX = 100;
function ruleTexts(list) {
  if (list == null) return [];
  if (!Array.isArray(list)) fail(400, tr('Rules should be a list'));
  const texts = [];
  for (const raw of list) {
    const text = String(raw ?? '').trim();
    if (!isRuleText(text)) fail(400, tr('A rule needs at least {n} characters', { n: RULE_MIN }));
    if (text.length > RULE_MAX) fail(400, tr('A rule can have at most {n} characters', { n: RULE_MAX }));
    if (!texts.some((t) => t.toLowerCase() === text.toLowerCase())) texts.push(text);
  }
  return texts;
}
const asRule = (text, category) => ({ match: rulePattern(text), category });
const sameRule = (a, b) => a.match === b.match && (a.direction ?? null) === (b.direction ?? null) && (a.amountCents ?? null) === (b.amountCents ?? null);

// The rules once a default pot you never had is switched on: yours, then its starter rules (any you already
// have aren't added twice). After all of yours, so yours win: the starter rules only sort payments none of
// yours does, and never a payment you sorted by hand.
const withStarters = (rules, name) => [...rules, ...starterRules(name).filter((s) => !rules.some((r) => r.category === name && sameRule(r, s)))];

// Colour, icon and description: { key: value } to set, { key: null } to go back to the default.
function lookChanges(body) {
  const out = {};
  if ('color' in body) {
    if (body.color != null && !POT_COLORS.some(([hex]) => hex === body.color)) fail(400, tr('Pick one of the colours'));
    out.color = body.color ?? null;
  }
  if ('icon' in body) {
    if (body.icon != null && !(typeof body.icon === 'string' && Object.hasOwn(ICONS, body.icon))) fail(400, tr('Pick one of the icons'));
    out.icon = body.icon ?? null;
  }
  if ('description' in body) {
    const text = body.description == null ? '' : String(body.description).trim();
    if (text.length > 200) fail(400, tr('Keep “What goes in here?” to 200 characters'));
    out.description = text || null;
  }
  return out;
}
function applyLook(config, name, changes) {
  const own = { ...(config.pots?.[name] ?? {}) };
  for (const [key, value] of Object.entries(changes)) if (value == null) delete own[key]; else own[key] = value;
  const pots = { ...(config.pots ?? {}) };
  if (Object.keys(own).length) pots[name] = own; else delete pots[name];
  if (Object.keys(pots).length || config.pots) config.pots = pots;
}
function checkGroup(group) {
  if (group != null && group !== 'needs' && group !== 'wants') fail(400, tr('A pot is a need or a want'));
  return group ?? null;
}

// ---------- the list ----------

// { payees: true } adds each pot's three most frequent payees (the setup guide shows them, to help choose).
export function listPots({ payees = false } = {}) {
  const config = loadConfig();
  const builtIn = new Set(defaultsIn(config));
  const locked = lockedPots(config);
  const payments = new Map(db.prepare('SELECT category, count(*) AS n FROM transactions WHERE category IS NOT NULL GROUP BY category').all().map((r) => [r.category, r.n]));
  const top = payees ? topPayees() : null;
  const item = (name, on) => {
    const kind = kindOf(config, name);
    const chosen = config.pots?.[name] ?? {};
    // A default pot you never had: the rules it gets when you switch it on.
    const firstOn = neverHad(config, name);
    return {
      name, on, kind,
      locked: locked.has(name),
      own: !builtIn.has(name),
      ...(firstOn ? { firstOn } : {}),
      color: chosen.color ?? null,
      icon: chosen.icon ?? null,
      description: chosen.description ?? null,
      group: kind === 'spending' ? groupOf(name, config.budgetGroups) : null,
      payments: payments.get(name) ?? 0,
      rules: (firstOn ? withStarters(config.rules, name) : config.rules).filter((r) => r.category === name).map((r) => ({ match: r.match, direction: r.direction ?? null, amountCents: r.amountCents ?? null, currency: r.currency ?? null })),
      budget: config.budgets?.[name] ?? null,
      ...(top ? { payees: top.get(name) ?? [] } : {}),
    };
  };
  return { pots: [...config.categories.map((n) => item(n, true)), ...offList(config).map((n) => item(n, false))] };
}

function topPayees(n = 3) {
  const counts = new Map(); // pot → Map(payee → count)
  for (const t of db.prepare("SELECT category, counterparty, description FROM transactions WHERE category IS NOT NULL AND category_source IS NOT 'mirror'").all()) {
    const pot = counts.get(t.category) ?? new Map();
    const key = merchantKey(t);
    if (key.length < 2) continue; // one letter left of a name says nothing
    pot.set(key, (pot.get(key) ?? 0) + 1);
    counts.set(t.category, pot);
  }
  return new Map([...counts].map(([pot, m]) => [pot, [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([who]) => who)]));
}

// ---------- the form's preview ----------

const ALL = `SELECT id, booking_date, amount_cents, currency, home_cents, counterparty, counterparty_iban, description, category, category_source
             FROM transactions ORDER BY booking_date DESC, id`;
const sortable = (t) => t.category_source == null || t.category_source === 'rule';
const textOf = (t) => `${t.counterparty ?? ''} ${t.description ?? ''}`;

// The config with the form's rules: new ones before every older rule (rules with an amount and
// subscriptions still win), removed ones gone.
function withFormRules(config, name, texts, remove) {
  const next = structuredClone(config);
  next.rules = [...texts.map((t) => asRule(t, name)), ...next.rules.filter((r) => !(r.category === name && remove.some((x) => sameRule(x, r))))];
  return next;
}

// { name, rules: [text], remove: [rule] } → per new rule: the payments it would sort here, the pots they leave,
// and how many contain the text but stay where they are (sorted by hand, a subscription, a stronger rule).
// The same for the pot's rules that stay, and how many payments come in and go out in all.
export function preview(body = {}) {
  const config = loadConfig();
  const name = String(body.name ?? '').trim();
  const target = name || '\u0000new pot'; // a name no payment has
  const texts = ruleTexts(body.rules);
  const remove = Array.isArray(body.remove) ? body.remove.filter((r) => r && typeof r.match === 'string') : [];
  const next = withFormRules(config, target, texts, remove);
  const compiled = compile(next);
  const txs = db.prepare(ALL).all();
  const results = txs.map((tx) => (sortable(tx) ? matchFor(tx, compiled) : null));
  const forRule = (rule) => {
    if (!rule) return { count: 0, stays: 0, from: [], payments: [] }; // a switched-off pot's rules sort nothing
    const re = new RegExp(rule.match, 'i');
    const direction = (t) => (t.amount_cents < 0 ? 'out' : 'in');
    let stays = 0;
    const matched = [];
    txs.forEach((t, i) => {
      if (results[i]?.by?.index === rule.index) matched.push(t);
      else if ((!rule.direction || rule.direction === direction(t)) && (rule.amountCents == null || sameAmount(t, rule.amountCents, rule.currency)) && re.test(textOf(t))) stays++;
    });
    const from = new Map();
    for (const t of matched) from.set(t.category ?? null, (from.get(t.category ?? null) ?? 0) + 1);
    return {
      count: matched.length,
      stays,
      from: [...from].map(([pot, count]) => ({ pot: pot === target ? 'here' : pot, count })).sort((a, b) => b.count - a.count),
      payments: matched.slice(0, 50).map((t) => ({ id: t.id, date: t.booking_date, who: merchantKey(t), cents: t.amount_cents, currency: t.currency, from: t.category === target ? 'here' : t.category ?? null })),
    };
  };
  const rules = compiled.rules.filter((r) => r.category === target);
  let entering = 0;
  let leaving = 0;
  txs.forEach((t, i) => {
    if (!results[i]) return;
    if (results[i].category === target && t.category !== target) entering++;
    if (t.category === target && results[i].category !== target) leaving++;
  });
  return {
    rules: texts.map((text, i) => ({ text, ...forRule(rules.find((r) => r.index === i)) })),
    current: rules.filter((r) => r.index >= texts.length).map((r) => ({ match: r.match, direction: r.direction ?? null, amountCents: r.amountCents ?? null, currency: r.currency ?? null, ...forRule(r) })),
    entering, leaving, moves: entering + leaving,
  };
}

// ---------- create and change ----------

export function createPot(body = {}) {
  const config = loadConfig();
  const name = checkNewPot(config, String(body.name ?? '').trim());
  const look = lookChanges(body);
  const group = checkGroup(body.group);
  const texts = ruleTexts(body.rules);
  config.categories.push(name);
  applyLook(config, name, look);
  if (group) config.budgetGroups = { ...(config.budgetGroups ?? {}), [name]: group };
  if (texts.length) config.rules = [...texts.map((t) => asRule(t, name)), ...config.rules];
  saveConfig(config);
  return { name, ...applyRules() };
}

// Look, description, need or want, and rules to add or remove. No renaming.
export function updatePot(body = {}) {
  const config = loadConfig();
  const name = String(body.name ?? '');
  if (!config.categories.includes(name)) {
    if (offList(config).includes(name)) fail(400, tr('{pot} is switched off. Switch it on first', { pot: trPot(name) }));
    fail(404, tr('There’s no pot called {pot}', { pot: trPot(name) }));
  }
  const look = lookChanges(body);
  const texts = ruleTexts(body.addRules);
  const remove = Array.isArray(body.removeRules) ? body.removeRules.filter((r) => r && typeof r.match === 'string') : [];
  if ('group' in body) {
    const group = checkGroup(body.group);
    if (kindOf(config, name) !== 'spending') fail(400, tr('{pot} isn’t spending, so it isn’t a need or a want', { pot: trPot(name) }));
    const groups = { ...(config.budgetGroups ?? {}) };
    if (group) groups[name] = group; else delete groups[name];
    config.budgetGroups = groups;
  }
  applyLook(config, name, look);
  const before = config.rules.length;
  const next = withFormRules(config, name, texts, remove);
  config.rules = next.rules;
  saveConfig(config);
  const rulesChanged = texts.length || config.rules.length !== before;
  return { name, ...(rulesChanged ? applyRules() : {}) };
}

// ---------- switch off, switch on, delete ----------

function checkAction(config, name, action) {
  const off = offList(config);
  if (!config.categories.includes(name) && !off.includes(name)) fail(404, tr('There’s no pot called {pot}', { pot: trPot(name) }));
  if (action === 'on') {
    if (!off.includes(name)) fail(400, tr('{pot} is already on', { pot: trPot(name) }));
    return;
  }
  if (lockedPots(config).has(name)) fail(400, tr('{pot} is always on', { pot: trPot(name) }));
  if (action === 'off' && !config.categories.includes(name)) fail(400, tr('{pot} is already off', { pot: trPot(name) }));
  if (action === 'delete' && defaultsIn(config).includes(name)) fail(400, tr('{pot} comes with Munto: you can switch it off, not delete it', { pot: trPot(name) }));
  if (action !== 'off' && action !== 'delete') fail(400, tr('Switch off or delete?'));
}

const switchedOff = (config, name) => {
  const next = structuredClone(config);
  next.categories = next.categories.filter((c) => c !== name);
  next.offPots = [...(next.offPots ?? []).filter((c) => c !== name), name];
  return next;
};
const deleted = (config, name) => {
  const next = structuredClone(config);
  next.categories = next.categories.filter((c) => c !== name);
  if (next.offPots) next.offPots = next.offPots.filter((c) => c !== name);
  next.rules = next.rules.filter((r) => r.category !== name);
  for (const key of ['budgets', 'budgetHistory', 'budgetGroups', 'funds', 'pots']) if (next[key]) delete next[key][name];
  if (next.subscriptions) next.subscriptions = next.subscriptions.map((s) => (s.category === name ? { ...s, category: null } : s));
  return next;
};

// On again: out of `offPots`; a default pot goes back to its place among the others, your own one to the end.
// A default pot you never had (in neither list) gets its starter rules, once: after that it's in one of the
// lists, so switching it off and on again, or removing a starter rule, never brings them back. One Munto added
// later is noted in `addedDefaultPots`, so it stays a default pot (see defaultsIn()).
// A paused fund starts again this month with what it kept (in the month it was paused, it just carries on).
const switchedOn = (config, name, month) => {
  const next = structuredClone(config);
  const order = defaultsIn(config);
  if (neverHad(config, name)) {
    next.rules = withStarters(next.rules, name);
    if (laterDefaults().includes(name)) next.addedDefaultPots = [...(next.addedDefaultPots ?? []).filter((n) => n !== name), name];
  }
  if (next.offPots) next.offPots = next.offPots.filter((c) => c !== name);
  const before = order.includes(name) ? next.categories.findIndex((c) => order.indexOf(c) > order.indexOf(name)) : -1;
  if (before >= 0) next.categories.splice(before, 0, name); else next.categories.push(name);
  const f = next.funds?.[name];
  if (f?.pausedCents != null && month) {
    const { pausedCents, pausedMonth, ...rest } = f;
    // Back in the same month: no payday was missed, so it carries on as it was. Starting it again would
    // count a payment from today twice: it's in what was kept, and it's in the pot again.
    next.funds[name] = pausedMonth === month ? rest : { ...rest, since: month, startDate: today(), startCents: pausedCents };
  }
  return next;
};

// Every payment the rules may sort, plus the ones you sorted by hand into the pots in `cleared` (those are
// cleared first), and where each goes once the change is made: the same rules code as the real change
// (clear them, save the config, apply the rules).
function resorted(next, cleared) {
  const byHand = cleared.length
    ? db.prepare(`SELECT id, booking_date, amount_cents, currency, home_cents, counterparty, counterparty_iban, description, category, category_source FROM transactions
                  WHERE category_source = 'manual' AND category IN (${cleared.map(() => '?').join(', ')})`).all(...cleared)
    : [];
  return sortWith(next, [...sortableTransactions(), ...byHand]);
}
const whereTheyGo = (next, name) => resorted(next, [name]).filter((m) => m.tx.category === name);

const fundOf = (name) => funds().find((f) => f.category === name) ?? null;
// What a fund keeps while its pot is off: its balance before this month's budget went in (that goes in again
// the month it's switched back on), so switching off and on never changes it and the months off add nothing.
const keptOf = (f) => { const now = f.months.at(-1); return now ? now.balance - now.putIn : f.startCents; };

// The numbers for the warning before switching off or deleting.
export function impact(name, action) {
  const config = loadConfig();
  checkAction(config, name, action);
  const next = action === 'delete' ? deleted(config, name) : switchedOff(config, name);
  const moves = whereTheyGo(next, name);
  const to = new Map();
  for (const m of moves) to.set(m.category, (to.get(m.category) ?? 0) + 1);
  const fund = config.categories.includes(name) ? fundOf(name) : null;
  return {
    name, action,
    payments: db.prepare("SELECT count(*) AS n FROM transactions WHERE category = ? AND category_source IS NOT 'mirror'").get(name).n,
    byHand: moves.filter((m) => m.tx.category_source === 'manual').length,
    unsorted: to.get(null) ?? 0,
    toPots: [...to].filter(([pot]) => pot).map(([pot, count]) => ({ pot, count })).sort((a, b) => b.count - a.count),
    rules: config.rules.filter((r) => r.category === name).map((r) => r.match),
    budget: config.budgets?.[name] ?? null,
    fund: fund ? { balance: fund.balance } : null,
    subscriptions: (config.subscriptions ?? []).filter((s) => s.category === name).length,
  };
}

// Payments out of the pots (hand-sorted ones too) and, for a delete, its tips and look-back decisions gone.
function clearPayments(names, { forget }) {
  db.exec('BEGIN');
  try {
    const clear = db.prepare("UPDATE transactions SET category = NULL, category_source = NULL WHERE category = ? AND category_source IS NOT 'mirror'");
    const del = db.prepare('DELETE FROM insight_status WHERE id = ?');
    for (const name of names) {
      clear.run(name);
      if (!forget) continue;
      for (const { id } of db.prepare('SELECT id FROM insight_status').all()) {
        const creep = id.startsWith(`creep:${name}:`) && /^\d{4}-\d{2}$/.test(id.slice(`creep:${name}:`.length));
        const lookback = /^lookback:\d{4}-\d{2}:/.test(id) && id.slice(17) === name;
        if (id === `want:${name}` || creep || lookback) del.run(id);
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

const thisMonth = () => budgetPeriods().find((p) => p.end == null)?.month;

// [{ name, on }] → the same list, every entry checked before anything changes: one bad entry and nothing does.
function checkSwitches(config, list) {
  if (!Array.isArray(list)) fail(400, tr('Which pots?'));
  if (list.length > 500) fail(400, tr('That’s too many pots at once'));
  const seen = new Set();
  return list.map((c) => {
    const name = String(c?.name ?? '');
    if (typeof c?.on !== 'boolean') fail(400, tr('Switch {pot} on or off?', { pot: trPot(name) }));
    if (seen.has(name)) fail(400, tr('{pot} is in the list twice', { pot: trPot(name) }));
    seen.add(name);
    checkAction(config, name, c.on ? 'on' : 'off');
    return { name, on: c.on };
  });
}

// The config once every change is made. A pot switched off keeps its fund's balance, worked out now, before
// its payments move (without this month's budget: that goes in again the month it's switched back on).
function planSwitches(config, changes) {
  const month = thisMonth();
  const off = changes.filter((c) => !c.on).map((c) => c.name);
  const all = off.length ? funds() : [];
  let next = config;
  for (const { name, on } of changes) {
    if (on) { next = switchedOn(next, name, month); continue; }
    next = switchedOff(next, name);
    const fund = all.find((f) => f.category === name);
    if (fund) next.funds[name] = { ...next.funds[name], pausedCents: keptOf(fund), pausedMonth: month };
  }
  return { next, off, on: changes.filter((c) => c.on).map((c) => c.name), fundsBefore: all };
}

// The numbers for the setup guide's summary, for all the changes at once (a payment never "moves" to a pot
// that is being switched off too): the payments that leave the pots going off and where each goes, the
// payments the pots coming on take, and what happens to budgets, funds and subscriptions.
export function switchesImpact(list) {
  const config = loadConfig();
  const changes = checkSwitches(config, list);
  const { next, off, on, fundsBefore } = planSwitches(config, changes);
  const goingOff = new Set(off);
  const comingOn = new Set(on);
  const moves = changes.length ? resorted(next, off) : [];
  const leaving = moves.filter((m) => goingOff.has(m.tx.category));
  const entering = moves.filter((m) => comingOn.has(m.category) && m.tx.category !== m.category);
  const count = (list, key) => {
    const to = new Map();
    for (const m of list) to.set(key(m), (to.get(key(m)) ?? 0) + 1);
    return [...to].map(([pot, n]) => ({ pot, count: n })).sort((a, b) => b.count - a.count || String(a.pot).localeCompare(String(b.pot)));
  };
  const toPots = count(leaving.filter((m) => m.category), (m) => m.category);
  const result = {
    off, on,
    payments: leaving.length,
    byHand: leaving.filter((m) => m.tx.category_source === 'manual').length,
    unsorted: leaving.filter((m) => !m.category).length,
    toPots,
    into: count(entering, (m) => m.category).map(({ pot, count: n }) => ({ pot, count: n, from: count(entering.filter((m) => m.category === pot), (m) => m.tx.category ?? null) })),
    budgets: off.filter((n) => config.budgets?.[n] != null).map((n) => ({ pot: n, cents: config.budgets[n] })),
    funds: off.map((n) => fundsBefore.find((f) => f.category === n)).filter(Boolean).map((f) => ({ pot: f.category, balance: f.balance })),
    restarted: on.filter((n) => config.funds?.[n]?.pausedCents != null), // paused funds that start again
    subscriptions: (config.subscriptions ?? []).filter((s) => goingOff.has(s.category)).length,
  };
  // Worth a word before going on: payments that move, or a budget, fund or subscription that's affected.
  result.affected = !!(result.payments || entering.length || result.budgets.length || result.funds.length || result.restarted.length || result.subscriptions);
  return result;
}

// Switch several pots off and on at once: every entry is checked first; one backup if any goes off; the
// funds' balances worked out before anything moves; then, as for one pot, the payments of the pots going
// off cleared in one database transaction, the config saved and the rules applied. No changes, nothing
// happens (no backup either). If it stops between clearing and saving, doing it again finishes it.
// On: kept rules sort again; payments you sorted by hand don't come back.
export function switchPots(list) {
  const config = loadConfig();
  const changes = checkSwitches(config, list);
  if (!changes.length) return { changed: 0 };
  const { next, off } = planSwitches(config, changes);
  if (off.length) {
    backup('pots');
    clearPayments(off, { forget: false });
  }
  saveConfig(next);
  return { changed: changes.length, ...applyRules() };
}

// `payments`: how many it holds now (for a default pot you never had, what its starter rules sorted into it).
export function switchPot(name, on) {
  const { matched, uncategorised } = switchPots([{ name, on }]);
  const payments = db.prepare("SELECT count(*) AS n FROM transactions WHERE category = ? AND category_source IS NOT 'mirror'").get(name).n;
  return { name, on, matched, uncategorised, payments };
}

// Only your own pots. Its rules, budget, budget history, need or want, look, description and fund go; its
// subscriptions lose their pot; its payments go back to Unsorted (or to another rule's pot).
export function deletePot(name) {
  const config = loadConfig();
  checkAction(config, name, 'delete');
  backup('pots');
  clearPayments([name], { forget: true });
  saveConfig(deleted(config, name));
  return { name, ...applyRules() };
}

// What the AI is told about each active pot, in your own words.
export function potDescriptions(config = loadConfig()) {
  return Object.fromEntries(config.categories.map((c) => [c, config.pots?.[c]?.description]).filter(([, d]) => d));
}
