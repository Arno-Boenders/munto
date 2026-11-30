// Pots: make your own, change how one looks and what sorts into it, switch one off and on, delete one
// (the Pots page). In the config:
//   categories  the active pots: every menu, budget, fund and the AI only ever see these
//   offPots     the switched-off ones: their rules, budget and look are kept, but nothing sorts into them
//   pots        what you chose per pot: { color, icon, description }, only what you set
// The default pots are the categories in config/categories.example.json: they can be switched off, never
// deleted, and one in neither list shows as switched off. Income, the transfer pot, Subscriptions and Other
// are always on. Switching off and deleting back up your data first.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { db } from './db.js';
import { backup } from './backup.js';
import { PROJECT } from './paths.js';
import { ICONS, POT_COLORS } from '../lib/look.js';
import {
  applyRules, checkNewPot, compile, escapeRegex, loadConfig, matchFor, merchantKey, saveConfig, sortWith, sortableTransactions,
} from './categories.js';
import { budgetPeriods, funds, groupOf } from './api.js';

const today = () => process.env.BUDGET_TODAY || new Date().toISOString().slice(0, 10);
const fail = (status, message) => { throw Object.assign(new Error(message), { status, expose: true }); };

let defaults = null;
export function defaultPots() {
  defaults ??= JSON.parse(readFileSync(join(PROJECT, 'config', 'categories.example.json'), 'utf8')).categories;
  return defaults;
}
const lockedPots = (config) => new Set([...(config.incomeCategories ?? ['Income']), config.transferCategory, 'Subscriptions', 'Other'].filter(Boolean));
// Switched off: the ones you switched off, and default pots that aren't in your list at all.
const offList = (config) => {
  const off = [...(config.offPots ?? [])];
  for (const name of defaultPots()) if (!config.categories.includes(name) && !off.includes(name)) off.push(name);
  return off;
};
const kindOf = (config, name) => ((config.incomeCategories ?? ['Income']).includes(name) ? 'income' : name === config.transferCategory ? 'transfer' : 'spending');

// ---------- checks ----------

const RULE_MIN = 3;
const RULE_MAX = 100;
function ruleTexts(list) {
  if (list == null) return [];
  if (!Array.isArray(list)) fail(400, 'Rules should be a list');
  const texts = [];
  for (const raw of list) {
    const text = String(raw ?? '').trim();
    if (text.length < RULE_MIN) fail(400, `A rule needs at least ${RULE_MIN} characters`);
    if (text.length > RULE_MAX) fail(400, `A rule can have at most ${RULE_MAX} characters`);
    if (!texts.some((t) => t.toLowerCase() === text.toLowerCase())) texts.push(text);
  }
  return texts;
}
const asRule = (text, category) => ({ match: escapeRegex(text.toLowerCase()), category });
const sameRule = (a, b) => a.match === b.match && (a.direction ?? null) === (b.direction ?? null) && (a.amountCents ?? null) === (b.amountCents ?? null);

// Colour, icon and description: { key: value } to set, { key: null } to go back to the default.
function lookChanges(body) {
  const out = {};
  if ('color' in body) {
    if (body.color != null && !POT_COLORS.some(([hex]) => hex === body.color)) fail(400, 'Pick one of the colours');
    out.color = body.color ?? null;
  }
  if ('icon' in body) {
    if (body.icon != null && !(typeof body.icon === 'string' && Object.hasOwn(ICONS, body.icon))) fail(400, 'Pick one of the icons');
    out.icon = body.icon ?? null;
  }
  if ('description' in body) {
    const text = body.description == null ? '' : String(body.description).trim();
    if (text.length > 200) fail(400, 'Keep “What goes in here?” to 200 characters');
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
  if (group != null && group !== 'needs' && group !== 'wants') fail(400, 'A pot is a need or a want');
  return group ?? null;
}

// ---------- the list ----------

export function listPots() {
  const config = loadConfig();
  const builtIn = new Set(defaultPots());
  const locked = lockedPots(config);
  const payments = new Map(db.prepare('SELECT category, count(*) AS n FROM transactions WHERE category IS NOT NULL GROUP BY category').all().map((r) => [r.category, r.n]));
  const item = (name, on) => {
    const kind = kindOf(config, name);
    const chosen = config.pots?.[name] ?? {};
    return {
      name, on, kind,
      locked: locked.has(name),
      own: !builtIn.has(name),
      color: chosen.color ?? null,
      icon: chosen.icon ?? null,
      description: chosen.description ?? null,
      group: kind === 'spending' ? groupOf(name, config.budgetGroups) : null,
      payments: payments.get(name) ?? 0,
      rules: config.rules.filter((r) => r.category === name).map((r) => ({ match: r.match, direction: r.direction ?? null, amountCents: r.amountCents ?? null })),
      budget: config.budgets?.[name] ?? null,
    };
  };
  return { pots: [...config.categories.map((n) => item(n, true)), ...offList(config).map((n) => item(n, false))] };
}

// ---------- the form's preview ----------

const ALL = `SELECT id, booking_date, amount_cents, counterparty, counterparty_iban, description, category, category_source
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
      else if ((!rule.direction || rule.direction === direction(t)) && (rule.amountCents == null || Math.abs(t.amount_cents) === rule.amountCents) && re.test(textOf(t))) stays++;
    });
    const from = new Map();
    for (const t of matched) from.set(t.category ?? null, (from.get(t.category ?? null) ?? 0) + 1);
    return {
      count: matched.length,
      stays,
      from: [...from].map(([pot, count]) => ({ pot: pot === target ? 'here' : pot, count })).sort((a, b) => b.count - a.count),
      payments: matched.slice(0, 50).map((t) => ({ id: t.id, date: t.booking_date, who: merchantKey(t), cents: t.amount_cents, from: t.category === target ? 'here' : t.category ?? null })),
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
    current: rules.filter((r) => r.index >= texts.length).map((r) => ({ match: r.match, direction: r.direction ?? null, amountCents: r.amountCents ?? null, ...forRule(r) })),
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
    if (offList(config).includes(name)) fail(400, `${name} is switched off. Switch it on first`);
    fail(404, `There’s no pot called ${name}`);
  }
  const look = lookChanges(body);
  const texts = ruleTexts(body.addRules);
  const remove = Array.isArray(body.removeRules) ? body.removeRules.filter((r) => r && typeof r.match === 'string') : [];
  if ('group' in body) {
    const group = checkGroup(body.group);
    if (kindOf(config, name) !== 'spending') fail(400, `${name} isn’t spending, so it isn’t a need or a want`);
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
  if (!config.categories.includes(name) && !off.includes(name)) fail(404, `There’s no pot called ${name}`);
  if (action === 'on') {
    if (!off.includes(name)) fail(400, `${name} is already on`);
    return;
  }
  if (lockedPots(config).has(name)) fail(400, `${name} is always on`);
  if (action === 'off' && !config.categories.includes(name)) fail(400, `${name} is already off`);
  if (action === 'delete' && defaultPots().includes(name)) fail(400, `${name} comes with Munto: you can switch it off, not delete it`);
  if (action !== 'off' && action !== 'delete') fail(400, 'Switch off or delete?');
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

// The pot's payments, the ones you sorted by hand included, and where each goes once the change is made:
// the same rules code as the real change (clear them, save the config, apply the rules).
function whereTheyGo(next, name) {
  const byHand = db.prepare("SELECT id, booking_date, amount_cents, counterparty, counterparty_iban, description, category, category_source FROM transactions WHERE category = ? AND category_source = 'manual'").all(name);
  return sortWith(next, [...sortableTransactions().filter((t) => t.category === name), ...byHand]);
}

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

// Payments out of the pot (hand-sorted ones too) and, for a delete, its tips and look-back decisions gone.
function clearPayments(name, { forget }) {
  db.exec('BEGIN');
  try {
    db.prepare("UPDATE transactions SET category = NULL, category_source = NULL WHERE category = ? AND category_source IS NOT 'mirror'").run(name);
    if (forget) {
      const del = db.prepare('DELETE FROM insight_status WHERE id = ?');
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

// Off: back up, keep the fund's balance (worked out before the payments move), move the payments, save,
// sort again. If it stops between moving and saving, the pot is still there and doing it again finishes it.
// On: its kept rules sort again; payments you sorted by hand don't come back. A paused fund starts again
// this month with what it kept (in the month it was paused, it just carries on).
export function switchPot(name, on) {
  const config = loadConfig();
  checkAction(config, name, on ? 'on' : 'off');
  if (on) {
    if (config.offPots) config.offPots = config.offPots.filter((c) => c !== name);
    // A default pot goes back to its place among the others; your own one to the end.
    const order = defaultPots();
    const before = order.includes(name) ? config.categories.findIndex((c) => order.indexOf(c) > order.indexOf(name)) : -1;
    if (before >= 0) config.categories.splice(before, 0, name); else config.categories.push(name);
    const f = config.funds?.[name];
    const month = budgetPeriods().find((p) => p.end == null)?.month;
    if (f?.pausedCents != null && month) {
      const { pausedCents, pausedMonth, ...rest } = f;
      // Back in the same month: no payday was missed, so it carries on as it was. Starting it again would
      // count a payment from today twice: it's in what was kept, and it's in the pot again.
      config.funds[name] = pausedMonth === month ? rest : { ...rest, since: month, startDate: today(), startCents: pausedCents };
    }
    saveConfig(config);
    return { name, on: true, ...applyRules() };
  }
  backup('pots');
  const fund = fundOf(name);
  clearPayments(name, { forget: false });
  const next = switchedOff(config, name);
  if (fund) next.funds[name] = { ...next.funds[name], pausedCents: keptOf(fund), pausedMonth: budgetPeriods().find((x) => x.end == null)?.month };
  saveConfig(next);
  return { name, on: false, ...applyRules() };
}

// Only your own pots. Its rules, budget, budget history, need or want, look, description and fund go; its
// subscriptions lose their pot; its payments go back to Unsorted (or to another rule's pot).
export function deletePot(name) {
  const config = loadConfig();
  checkAction(config, name, 'delete');
  backup('pots');
  clearPayments(name, { forget: true });
  saveConfig(deleted(config, name));
  return { name, ...applyRules() };
}

// What the AI is told about each active pot, in your own words.
export function potDescriptions(config = loadConfig()) {
  return Object.fromEntries(config.categories.map((c) => [c, config.pots?.[c]?.description]).filter(([, d]) => d));
}
