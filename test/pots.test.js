// Pots: making your own, switching one off and on, deleting one, and what each does to payments, rules,
// budgets, funds, subscriptions and tips (the Pots page, src/pots.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setup } from './fixture.js';

const BASE = {
  income: { salary: [], paydayFromDay: 0, expectedMonthlyCents: null },
  rules: [
    { match: 'salaris', category: 'Income', direction: 'in' },
    { match: 'delhaize', category: 'Groceries' },
    { match: 'ryanair', category: 'Travel' },
    { match: 'kinepolis', category: 'Leisure' },
    { match: 'kinepolis|bowling', category: 'Other' }, // a later rule that also matches
    { match: 'tom', category: 'Shopping' }, // an older, general rule
    { match: 'tom&co', category: 'Shopping', amountCents: 1850 }, // a rule with an amount
  ],
  subscriptions: [
    { id: 'streamly', name: 'Streamly', amountCents: 999, every: 'month', match: 'streamly', category: 'Leisure' },
    { id: 'petbox', name: 'Pet box', amountCents: 2500, every: 'month', match: 'tom&co', byAmount: true, category: 'Subscriptions' },
  ],
  budgets: { Leisure: 5000 },
};
const BY_HAND = { 'BOWLING STAR': 'Leisure', 'ESCAPE ROOM': 'Leisure' };

const { api, categories, db, dir, setConfig } = await setup({
  today: '2026-10-16',
  config: BASE,
  txs: [
    { date: '2026-08-20', cents: -999, who: 'STREAMLY' },
    { date: '2026-09-20', cents: -999, who: 'STREAMLY' },
    { date: '2026-09-12', cents: -1200, who: 'KINEPOLIS LEUVEN' },
    { date: '2026-10-03', cents: -1500, who: 'KINEPOLIS GENT' },
    { date: '2026-10-04', cents: -2000, who: 'BOWLING STAR', category: 'Leisure' }, // by hand; another rule matches it
    { date: '2026-10-05', cents: -3000, who: 'ESCAPE ROOM', category: 'Leisure' }, // by hand; no rule matches it
    { date: '2026-09-14', cents: -1850, who: 'TOM&CO MECHELEN' },
    { date: '2026-10-02', cents: -4290, who: 'TOM&CO LEUVEN' },
    { date: '2026-10-06', cents: -2500, who: 'TOM&CO LEUVEN' }, // the pet box subscription
    { date: '2026-10-07', cents: -6000, who: 'DIERENARTS PEETERS' },
    { date: '2026-10-08', cents: -4000, who: 'DELHAIZE' },
    { date: '2026-09-10', cents: -30000, who: 'RYANAIR' },
    { date: '2026-10-10', cents: -2000, who: 'RYANAIR' },
    { date: '2026-10-09', cents: 1500, who: 'FRIEND JAN' },
    { date: '2026-10-01', cents: 250000, who: 'EMPLOYER', desc: 'salaris oktober' },
  ],
});
const pots = await import('../src/pots.js');
const post = (path, body) => api.api('POST', path, new URLSearchParams(), body);
const config = () => categories.loadConfig();
const potOf = (who) => db.prepare('SELECT category FROM transactions WHERE counterparty = ? ORDER BY booking_date').all(who).map((r) => r.category);
const inPot = (name) => db.prepare('SELECT id FROM transactions WHERE category = ?').all(name).map((r) => r.id);
const categoryById = (ids) => Object.fromEntries(ids.map((id) => [id, db.prepare('SELECT category FROM transactions WHERE id = ?').get(id).category]));

// Back to the start: the base config, hand-sorted payments where they were, everything else by the rules.
function reset(changes = {}) {
  setConfig(changes);
  db.exec('UPDATE transactions SET category = NULL, category_source = NULL');
  for (const [who, pot] of Object.entries(BY_HAND)) db.prepare("UPDATE transactions SET category = ?, category_source = 'manual' WHERE counterparty = ?").run(pot, who);
  db.exec('DELETE FROM insight_status');
  categories.applyRules();
}

// Checks that what the warning said is what happened to the pot's payments.
function assertImpactHappened(before, ids, after) {
  const moved = Object.values(after);
  assert.equal(ids.length, before.payments, 'every payment in the pot is counted');
  assert.equal(moved.filter((c) => c == null).length, before.unsorted, 'as many went to Unsorted as it said');
  for (const { pot, count } of before.toPots) assert.equal(moved.filter((c) => c === pot).length, count, `as many went to ${pot} as it said`);
  assert.equal(before.unsorted + before.toPots.reduce((s, p) => s + p.count, 0), before.payments);
}

test('a config from before pots could be switched off loads unchanged', () => {
  reset();
  const file = readFileSync(process.env.CONFIG_PATH, 'utf8');
  const { pots: list } = pots.listPots();
  assert.equal(readFileSync(process.env.CONFIG_PATH, 'utf8'), file, 'reading changes nothing');
  assert.ok(!('offPots' in config()) && !('pots' in config()));
  assert.deepEqual(list.filter((p) => p.on).map((p) => p.name), config().categories, 'every pot in the list is on');
  assert.deepEqual(list.filter((p) => !p.on), [], 'none is off');
  assert.ok(list.every((p) => !p.own), 'they are the default pots');
  const leisure = list.find((p) => p.name === 'Leisure');
  assert.equal(leisure.payments, 6);
  assert.equal(leisure.rules.length, 1);
  assert.equal(list.find((p) => p.name === 'Income').locked, true);
  // A rule for a pot that is only missing from the list still sorts, as it did.
  reset({ rules: [...BASE.rules, { match: 'dierenarts', category: 'Vet' }] });
  assert.deepEqual(potOf('DIERENARTS PEETERS'), ['Vet']);
  reset();
});

test('names: unique ignoring capitals, also among switched-off pots, and not reserved', async () => {
  reset();
  await assert.rejects(post('/api/pots', { name: 'groceries' }), /already a pot called Groceries/);
  await assert.rejects(post('/api/pots', { name: 'Unsorted' }), /taken by Munto/);
  await assert.rejects(post('/api/pots', { name: '__proto__' }), /usable pot name/);
  await assert.rejects(post('/api/pots', { name: 'x' }), /2 to 80/);
  await assert.rejects(post('/api/pots', { name: 'x'.repeat(81) }), /usable pot name/);
  await assert.rejects(post('/api/pots', { name: 'Pets', color: 'red' }), /colours/);
  await assert.rejects(post('/api/pots', { name: 'Pets', icon: 'constructor' }), /icons/);
  await assert.rejects(post('/api/pots', { name: 'Pets', description: 'x'.repeat(201) }), /200 characters/);
  await assert.rejects(post('/api/pots', { name: 'Pets', rules: ['to'] }), /at least 3/);
  await post('/api/pots/switch', { name: 'Leisure', on: false });
  await assert.rejects(post('/api/pots', { name: 'leisure' }), /Leisure is switched off\. Switch it on under Pots first/);
  await assert.rejects(post('/api/categories', { name: 'LEISURE' }), /switched off/, 'nor from "+ New pot…"');
  assert.ok(!config().categories.includes('Pets'), 'nothing was made');
});

test('the always-on pots can’t be switched off or deleted, and default pots can’t be deleted', async () => {
  reset();
  for (const name of ['Income', 'Savings & transfers', 'Subscriptions', 'Other']) {
    await assert.rejects(post('/api/pots/switch', { name, on: false }), /always on/);
    await assert.rejects(post('/api/pots/delete', { name }), /always on/);
    await assert.rejects(post('/api/pots/impact', { name, action: 'off' }), /always on/);
  }
  await assert.rejects(post('/api/pots/delete', { name: 'Groceries' }), /switch it off, not delete it/);
  await assert.rejects(post('/api/pots/impact', { name: 'Groceries', action: 'delete' }), /not delete it/);
  await assert.rejects(post('/api/pots/delete', { name: 'Nope' }), /no pot called/);
  assert.deepEqual(config().categories, pots.defaultPots(), 'nothing changed');
});

test('switching off: payments move on or go to Unsorted, hand-sorted ones too; rules and subscriptions are kept but skipped', async () => {
  reset();
  assert.ok(api.overview('2026-10').pots.some((e) => e.category === 'Leisure'));
  assert.ok(api.lookback(), 'last month is judged by the Leisure budget');
  const ids = inPot('Leisure');
  const warning = await post('/api/pots/impact', { name: 'Leisure', action: 'off' });
  assert.deepEqual([warning.payments, warning.byHand, warning.unsorted, warning.budget, warning.subscriptions], [6, 2, 3, 5000, 1]);
  assert.deepEqual(warning.toPots, [{ pot: 'Other', count: 3 }]);

  await post('/api/pots/switch', { name: 'Leisure', on: false });
  assertImpactHappened(warning, ids, categoryById(ids));
  assert.deepEqual(potOf('KINEPOLIS GENT'), ['Other'], 'the next rule that matches takes it');
  assert.deepEqual(potOf('BOWLING STAR'), ['Other'], 'hand-sorted, and now sorted by that rule');
  assert.deepEqual(potOf('ESCAPE ROOM'), [null], 'hand-sorted, and nothing else matches');
  assert.deepEqual(potOf('STREAMLY'), [null, null], 'its subscription doesn’t sort');
  const c = config();
  assert.ok(!c.categories.includes('Leisure'));
  assert.deepEqual(c.offPots, ['Leisure']);
  assert.ok(c.rules.some((r) => r.match === 'kinepolis' && r.category === 'Leisure'), 'its rule is kept');
  assert.equal(c.budgets.Leisure, 5000, 'its budget is kept');
  assert.equal(c.subscriptions.find((s) => s.id === 'streamly').category, 'Leisure', 'the subscription keeps its pot’s name');
  assert.ok(!api.overview('2026-10').pots.some((e) => e.category === 'Leisure'), 'gone from the Overview, budget and all');
  assert.equal(api.lookback(), null, 'no look-back with only a switched-off pot’s budget');
  assert.equal(api.subscriptions().list.find((s) => s.id === 'streamly').category, null, 'shown without a pot');
  assert.ok(!api.budget().pots.some((e) => e.category === 'Leisure'));
  const listed = pots.listPots().pots.find((p) => p.name === 'Leisure');
  assert.deepEqual([listed.on, listed.payments], [false, 0]);
  assert.ok(readdirSync(join(dir, 'backups')).some((n) => n.endsWith('-pots')), 'your data was backed up first');
});

test('a switched-off pot can’t be saved to through any other route', async () => {
  reset();
  await post('/api/pots/switch', { name: 'Leisure', on: false });
  const escape = db.prepare("SELECT id FROM transactions WHERE counterparty = 'ESCAPE ROOM'").get().id;
  const off = /Leisure is switched off/;
  await assert.rejects(post('/api/rules', { match: 'escape', category: 'Leisure' }), off);
  await assert.rejects(post('/api/rules/restore', { index: 0, rule: { match: 'escape', category: 'Leisure' } }), off);
  await assert.rejects(post('/api/transactions/category', { ids: [escape], category: 'Leisure' }), off);
  await assert.rejects(post('/api/review', { ids: [escape], category: 'Leisure', mode: 'manual' }), off);
  await assert.rejects(post('/api/review', { ids: [escape], category: 'Leisure', mode: 'rule', match: 'escape' }), off);
  await assert.rejects(post('/api/review/bulk', { items: [{ key: 'ESCAPE ROOM', ids: [escape], category: 'Leisure' }] }), /Unknown category/);
  await assert.rejects(post('/api/income/source', { key: 'FRIEND JAN', kind: 'none', category: 'Leisure' }), off);
  await assert.rejects(post('/api/subscriptions', { name: 'Cinema club', amountCents: 1500, every: 'month', match: 'cinema', category: 'Leisure' }), off);
  await post('/api/subscriptions', { id: 'streamly', name: 'Streamly', amountCents: 1099, every: 'month', match: 'streamly', category: 'Leisure' }); // one already in it may keep it
  await assert.rejects(post('/api/budget', { budgets: { Leisure: 6000 } }), /Unknown pot/);
  await assert.rejects(post('/api/budget', { groups: { Leisure: 'needs' } }), /Can’t make Leisure/);
  await assert.rejects(post('/api/funds', { category: 'Leisure', budgetCents: 5000 }), /Unknown pot/);
  await assert.rejects(post('/api/pots/update', { name: 'Leisure', color: '#a84a2e' }), /switched off/);
  assert.ok(!config().categories.includes('Leisure'), 'still off');
  assert.deepEqual(potOf('ESCAPE ROOM'), [null]);
});

test('switching on: its rules sort again, payments you sorted by hand don’t come back', async () => {
  reset();
  await post('/api/pots/switch', { name: 'Leisure', on: false });
  await post('/api/pots/switch', { name: 'Leisure', on: true });
  const c = config();
  assert.deepEqual(c.categories, pots.defaultPots(), 'back in its place among the others');
  assert.deepEqual(c.offPots, []);
  assert.deepEqual(potOf('KINEPOLIS LEUVEN'), ['Leisure']);
  assert.deepEqual(potOf('STREAMLY'), ['Leisure', 'Leisure'], 'its subscription sorts again');
  assert.deepEqual(potOf('BOWLING STAR'), ['Other'], 'sorted by hand before: now where the rules put it');
  assert.deepEqual(potOf('ESCAPE ROOM'), [null]);
  assert.ok(api.overview('2026-10').pots.some((e) => e.category === 'Leisure'));
  await assert.rejects(post('/api/pots/switch', { name: 'Leisure', on: true }), /already on/);
});

test('a default pot missing from your list shows as switched off, and switching it on adds it', async () => {
  reset({ categories: pots.defaultPots().filter((c) => c !== 'Cash') });
  assert.equal(pots.listPots().pots.find((p) => p.name === 'Cash').on, false);
  await post('/api/pots/switch', { name: 'Cash', on: true });
  assert.ok(config().categories.includes('Cash'));
});

test('a paused fund: the same balance after switching on, also months later', async () => {
  const fundConfig = {
    budgets: { Travel: 10000 },
    funds: { Travel: { since: '2026-08', startCents: 50000, history: [{ from: '2026-08', cents: 10000 }] } },
  };
  const travel = () => api.funds().find((f) => f.category === 'Travel');
  for (const later of [null, '2027-01-10']) {
    process.env.BUDGET_TODAY = '2026-10-16';
    reset(fundConfig);
    const before = travel().balance;
    assert.equal(before, 50000 + 3 * 10000 - 30000 - 2000);
    const warning = await post('/api/pots/impact', { name: 'Travel', action: 'off' });
    assert.equal(warning.fund.balance, before);
    await post('/api/pots/switch', { name: 'Travel', on: false });
    assert.equal(travel(), undefined, 'no fund while the pot is off');
    if (later) process.env.BUDGET_TODAY = later;
    await post('/api/pots/switch', { name: 'Travel', on: true });
    const after = travel();
    assert.equal(after.balance, before, later ? 'nothing went in while it was off' : 'switching off and on changes nothing');
    assert.equal(after.since, later ? later.slice(0, 7) : '2026-08', later ? 'it starts again this month' : 'it carries on as it was');
    assert.deepEqual(potOf('RYANAIR'), ['Travel', 'Travel'], 'its payments are back, without counting again');
    assert.ok(!('pausedCents' in config().funds.Travel) && !('pausedMonth' in config().funds.Travel));
  }
  process.env.BUDGET_TODAY = '2026-10-16';
});

test('a paused fund: a payment from today isn’t taken out twice', async () => {
  reset({ budgets: { Travel: 10000 }, funds: { Travel: { since: '2026-08', startCents: 50000, history: [{ from: '2026-08', cents: 10000 }] } } });
  db.exec("INSERT INTO transactions (id, account_uid, booking_date, amount_cents, currency, counterparty, raw) VALUES ('today', 'a1', '2026-10-16', -5000, 'EUR', 'RYANAIR', '{}')");
  categories.applyRules();
  const balance = () => api.funds().find((f) => f.category === 'Travel').balance;
  const before = balance();
  await post('/api/pots/switch', { name: 'Travel', on: false });
  await post('/api/pots/switch', { name: 'Travel', on: true });
  assert.equal(balance(), before);
  db.exec("DELETE FROM transactions WHERE id = 'today'");
});

test('a new pot’s rule wins over an older general rule, not over a rule with an amount or a subscription', async () => {
  reset();
  assert.deepEqual(potOf('TOM&CO LEUVEN'), ['Shopping', 'Subscriptions']);
  const seen = await post('/api/pots/preview', { name: 'Pets', rules: ['tom&co', 'dierenarts'] });
  assert.deepEqual(seen.rules.map((r) => [r.text, r.count, r.stays]), [['tom&co', 1, 2], ['dierenarts', 1, 0]]);
  assert.deepEqual(seen.rules[0].from, [{ pot: 'Shopping', count: 1 }]);
  assert.deepEqual(seen.rules[1].from, [{ pot: null, count: 1 }]);
  assert.equal(seen.rules[0].payments[0].who, 'TOM&CO LEUVEN');
  assert.deepEqual([seen.entering, seen.leaving], [2, 0]);

  await post('/api/pots', { name: 'Pets', rules: ['tom&co', 'dierenarts'], description: 'Food and the vet', color: '#a84a2e', icon: 'paw', group: 'wants' });
  assert.equal(inPot('Pets').length, seen.entering, 'the preview said how many');
  assert.deepEqual(potOf('TOM&CO MECHELEN'), ['Shopping'], 'the rule with an amount still wins');
  assert.deepEqual(potOf('TOM&CO LEUVEN'), ['Pets', 'Subscriptions'], 'the subscription still wins');
  assert.deepEqual(potOf('DIERENARTS PEETERS'), ['Pets']);
  const c = config();
  assert.deepEqual(c.rules.slice(0, 2), [{ match: 'tom&co', category: 'Pets' }, { match: 'dierenarts', category: 'Pets' }], 'before every older rule');
  assert.deepEqual(c.pots.Pets, { color: '#a84a2e', icon: 'paw', description: 'Food and the vet' });
  assert.equal(c.budgetGroups.Pets, 'wants');
  const listed = pots.listPots().pots.find((p) => p.name === 'Pets');
  assert.deepEqual([listed.own, listed.on, listed.payments, listed.rules.length, listed.group], [true, true, 2, 2, 'wants']);
  assert.deepEqual(pots.potDescriptions(), { Pets: 'Food and the vet' }, 'what the AI is told');

  // Editing: a rule removed and one added, with the preview counting what then happens.
  const edit = await post('/api/pots/preview', { name: 'Pets', rules: ['kinepolis gent', 'bowling'], remove: [{ match: 'dierenarts' }] });
  assert.deepEqual(edit.rules.map((r) => [r.count, r.stays]), [[1, 0], [0, 1]], 'the hand-sorted bowling stays where it is');
  assert.deepEqual(edit.rules[0].from, [{ pot: 'Leisure', count: 1 }]);
  assert.deepEqual([edit.entering, edit.leaving, edit.current.length, edit.current[0].count], [1, 1, 1, 1]);
  await post('/api/pots/update', { name: 'Pets', addRules: ['kinepolis gent', 'bowling'], removeRules: [{ match: 'dierenarts' }], color: null, group: 'needs' });
  assert.equal(inPot('Pets').length, 2 + edit.entering - edit.leaving, 'the preview said how many');
  assert.deepEqual(potOf('KINEPOLIS GENT'), ['Pets']);
  assert.deepEqual(potOf('DIERENARTS PEETERS'), [null]);
  assert.deepEqual(potOf('BOWLING STAR'), ['Leisure'], 'sorted by hand: stays');
  assert.deepEqual(config().pots.Pets, { icon: 'paw', description: 'Food and the vet' });
  assert.equal(config().budgetGroups.Pets, 'needs');
});

test('deleting your own pot removes everything about it, after a backup; a new pot with that name starts fresh', async () => {
  reset();
  await post('/api/pots', { name: 'Pets', rules: ['tom&co', 'dierenarts'], description: 'Food and the vet', icon: 'paw', group: 'wants' });
  await post('/api/budget', { budgets: { Pets: 6000 } });
  await post('/api/funds', { category: 'Pets', startCents: 1000 });
  await post('/api/subscriptions', { id: 'vetplan', name: 'Vet plan', amountCents: 1500, every: 'month', match: 'vetplan', category: 'Pets' });
  for (const id of ['want:Pets', 'creep:Pets:2026-09', 'lookback:2026-09:Pets', 'lookback:2026-09', 'want:Pets & co', 'lookback:2026-09:Leisure']) {
    db.prepare("INSERT INTO insight_status (id, status, at) VALUES (?, 'kept', '2026-10-01')").run(id);
  }
  // Hand-sorted into it too.
  await post('/api/transactions/category', { ids: [db.prepare("SELECT id FROM transactions WHERE counterparty = 'FRIEND JAN'").get().id], category: 'Pets' });
  const backupsBefore = readdirSync(join(dir, 'backups')).length;
  const ids = inPot('Pets');
  const warning = await post('/api/pots/impact', { name: 'Pets', action: 'delete' });
  assert.deepEqual([warning.payments, warning.byHand, warning.unsorted, warning.budget, warning.subscriptions], [3, 1, 2, 6000, 1]);
  assert.deepEqual(warning.toPots, [{ pot: 'Shopping', count: 1 }], 'the older general rule takes the pet shop back');
  assert.deepEqual(warning.rules, ['tom&co', 'dierenarts']);
  assert.equal(warning.fund.balance, 1000 + 6000, 'the fund started today, after these payments');

  await post('/api/pots/delete', { name: 'Pets' });
  assertImpactHappened(warning, ids, categoryById(ids));
  const c = config();
  assert.ok(!c.categories.includes('Pets') && !(c.offPots ?? []).includes('Pets'));
  assert.ok(!c.rules.some((r) => r.category === 'Pets'));
  for (const key of ['budgets', 'budgetHistory', 'budgetGroups', 'funds', 'pots']) assert.ok(!(c[key] && 'Pets' in c[key]), `no ${key}`);
  assert.equal(c.subscriptions.find((s) => s.id === 'vetplan').category, null, 'the subscription lost its pot');
  assert.deepEqual(db.prepare('SELECT id FROM insight_status ORDER BY id').all().map((r) => r.id), ['lookback:2026-09', 'lookback:2026-09:Leisure', 'want:Pets & co']);
  assert.equal(readdirSync(join(dir, 'backups')).length, backupsBefore + 1, 'a backup first');
  const latest = readdirSync(join(dir, 'backups')).filter((n) => n.endsWith('-pots')).sort().at(-1);
  assert.ok(existsSync(join(dir, 'backups', latest, 'budget.db')));
  assert.ok(JSON.parse(readFileSync(join(dir, 'backups', latest, 'categories.json'), 'utf8')).categories.includes('Pets'), 'the backup has the pot');

  await post('/api/pots', { name: 'Pets' });
  const fresh = pots.listPots().pots.find((p) => p.name === 'Pets');
  assert.deepEqual([fresh.payments, fresh.rules.length, fresh.budget, fresh.description, fresh.icon], [0, 0, null, null, null]);
  assert.equal(api.funds().find((f) => f.category === 'Pets'), undefined);
  assert.ok(!('Pets' in (config().budgetGroups ?? {})));
});

test('a switched-off own pot can be deleted; switching off and on again doesn’t move hand-sorted payments of other pots', async () => {
  reset();
  await post('/api/pots', { name: 'Pets', rules: ['dierenarts'] });
  await post('/api/pots/switch', { name: 'Pets', on: false });
  const warning = await post('/api/pots/impact', { name: 'Pets', action: 'delete' });
  assert.deepEqual([warning.payments, warning.rules], [0, ['dierenarts']]);
  await post('/api/pots/delete', { name: 'Pets' });
  assert.ok(!(config().offPots ?? []).includes('Pets'));
  assert.deepEqual(potOf('BOWLING STAR'), ['Leisure']);
});

// ---------- several at once (the setup guide's Pots step) ----------

const snapshot = () => ({
  config: readFileSync(process.env.CONFIG_PATH, 'utf8'),
  txs: db.prepare('SELECT id, category, category_source FROM transactions ORDER BY id').all(),
  backups: readdirSync(join(dir, 'backups')).length,
});
const potsById = () => Object.fromEntries(db.prepare('SELECT id, category FROM transactions').all().map((r) => [r.id, r.category]));

// Checks the summary against what happened: every payment that left a pot going off, and every payment a pot
// coming on took.
function assertSwitchesHappened(summary, before, after) {
  const off = new Set(summary.off);
  const left = Object.keys(before).filter((id) => off.has(before[id]));
  assert.equal(left.length, summary.payments, 'every payment in the pots going off is counted');
  assert.equal(left.filter((id) => after[id] == null).length, summary.unsorted, 'as many went to Unsorted as it said');
  for (const { pot, count } of summary.toPots) assert.equal(left.filter((id) => after[id] === pot).length, count, `as many went to ${pot} as it said`);
  assert.equal(summary.unsorted + summary.toPots.reduce((s, p) => s + p.count, 0), summary.payments);
  assert.ok(left.every((id) => !off.has(after[id])), 'none went to a pot that was switched off too');
  for (const { pot, count, from } of summary.into) {
    const came = Object.keys(after).filter((id) => after[id] === pot && before[id] !== pot);
    assert.equal(came.length, count, `as many came into ${pot} as it said`);
    for (const f of from) assert.equal(came.filter((id) => (before[id] ?? null) === f.pot).length, f.count, `from ${f.pot ?? 'Unsorted'}`);
  }
  const moved = Object.keys(after).filter((id) => after[id] !== before[id]).length;
  assert.equal(moved, summary.payments + summary.into.reduce((s, p) => s + p.count, 0) - left.filter((id) => after[id] === before[id]).length, 'nothing else moved');
}

const TRAVEL_FUND = {
  budgets: { Leisure: 5000, Travel: 10000 },
  funds: { Travel: { since: '2026-08', startCents: 50000, history: [{ from: '2026-08', cents: 10000 }] } },
  // Travel's rule also matches the cinema, before the later rule for Other.
  rules: [...BASE.rules.slice(0, 4), { match: 'kinepolis', category: 'Travel' }, ...BASE.rules.slice(4)],
};

test('several at once: the summary counts all the changes together, and it is what then happens, after one backup', async () => {
  reset(TRAVEL_FUND);
  // Sorted by hand into a pot that stays on: a guide run again on your data leaves it alone.
  db.prepare("UPDATE transactions SET category = 'Shopping', category_source = 'manual' WHERE counterparty = 'DIERENARTS PEETERS'").run();
  const travel = () => api.funds().find((f) => f.category === 'Travel');
  const fundBefore = travel().balance;

  // Alone, Leisure's cinema payments would go to Travel; with Travel going off too, they go on to Other.
  const alone = await post('/api/pots/switches/impact', { changes: [{ name: 'Leisure', on: false }] });
  assert.deepEqual(alone.toPots, [{ pot: 'Travel', count: 2 }, { pot: 'Other', count: 1 }]);
  const summary = await post('/api/pots/switches/impact', { changes: [{ name: 'Leisure', on: false }, { name: 'Travel', on: false }] });
  assert.deepEqual([summary.off, summary.on], [['Leisure', 'Travel'], []]);
  assert.deepEqual([summary.payments, summary.byHand, summary.unsorted], [8, 2, 5]);
  assert.deepEqual(summary.toPots, [{ pot: 'Other', count: 3 }], 'never to Travel, which goes off too');
  assert.deepEqual(summary.into, []);
  assert.deepEqual(summary.budgets, [{ pot: 'Leisure', cents: 5000 }, { pot: 'Travel', cents: 10000 }]);
  assert.deepEqual(summary.funds, [{ pot: 'Travel', balance: fundBefore }]);
  assert.equal(summary.subscriptions, 1);
  assert.equal(summary.affected, true);

  const before = potsById();
  const backups = readdirSync(join(dir, 'backups')).length;
  await post('/api/pots/switches', { changes: [{ name: 'Leisure', on: false }, { name: 'Travel', on: false }] });
  assertSwitchesHappened(summary, before, potsById());
  assert.equal(readdirSync(join(dir, 'backups')).length, backups + 1, 'one backup for both');
  const c = config();
  assert.deepEqual(c.offPots, ['Leisure', 'Travel']);
  assert.ok(!c.categories.includes('Leisure') && !c.categories.includes('Travel'));
  assert.deepEqual([c.budgets.Leisure, c.budgets.Travel], [5000, 10000], 'budgets kept');
  assert.ok(c.rules.some((r) => r.category === 'Travel'), 'rules kept');
  assert.equal(typeof c.funds.Travel.pausedCents, 'number', 'the fund is paused');
  assert.deepEqual(potOf('DIERENARTS PEETERS'), ['Shopping'], 'hand-sorted into a pot that stays: untouched');

  // Both on again, in one go: their rules sort again, the fund carries on with the same balance.
  const back = await post('/api/pots/switches/impact', { changes: [{ name: 'Travel', on: true }, { name: 'Leisure', on: true }] });
  assert.deepEqual([back.payments, back.restarted], [0, ['Travel']]);
  assert.deepEqual(back.into.map((p) => [p.pot, p.count]), [['Leisure', 4], ['Travel', 2]]);
  assert.deepEqual(back.into[0].from, [{ pot: null, count: 2 }, { pot: 'Other', count: 2 }]);
  const before2 = potsById();
  await post('/api/pots/switches', { changes: [{ name: 'Travel', on: true }, { name: 'Leisure', on: true }] });
  assertSwitchesHappened(back, before2, potsById());
  assert.equal(readdirSync(join(dir, 'backups')).length, backups + 1, 'switching on needs no backup, as for one pot');
  assert.deepEqual(config().categories, pots.defaultPots(), 'each back in its place');
  assert.equal(travel().balance, fundBefore, 'the fund is as it was');
  assert.deepEqual(potOf('ESCAPE ROOM'), [null], 'hand-sorted payments don’t come back');
  assert.deepEqual(potOf('DIERENARTS PEETERS'), ['Shopping']);
});

test('several at once: one bad entry and nothing changes', async () => {
  reset();
  const start = snapshot();
  const bad = [
    [[{ name: 'Leisure', on: false }, { name: 'Income', on: false }], /Income is always on/],
    [[{ name: 'Leisure', on: false }, { name: 'Nope', on: false }], /no pot called Nope/],
    [[{ name: 'Leisure', on: false }, { name: 'Leisure', on: false }], /twice/],
    [[{ name: 'Leisure', on: false }, { name: 'Groceries', on: true }], /Groceries is already on/],
    [[{ name: 'Leisure', on: 'off' }], /on or off/],
    ['Leisure', /Which pots/],
    [undefined, /Which pots/],
  ];
  for (const [changes, error] of bad) {
    await assert.rejects(post('/api/pots/switches/impact', { changes }), error);
    await assert.rejects(post('/api/pots/switches', { changes }), error);
  }
  assert.deepEqual(snapshot(), start, 'the config, every payment and the backups are as they were');
});

test('several at once: nothing marked changes nothing; changes that affect nothing need no word', async () => {
  reset();
  const start = snapshot();
  const none = await post('/api/pots/switches/impact', { changes: [] });
  assert.deepEqual([none.affected, none.payments, none.off, none.on], [false, 0, [], []]);
  assert.deepEqual(await post('/api/pots/switches', { changes: [] }), { changed: 0 });
  assert.deepEqual(snapshot(), start, 'no backup, no change');

  const cash = await post('/api/pots/switches/impact', { changes: [{ name: 'Cash', on: false }] });
  assert.equal(cash.affected, false, 'no payments, budget, fund or subscription');
  await post('/api/pots/switches', { changes: [{ name: 'Cash', on: false }] });
  assert.deepEqual(config().offPots, ['Cash']);
  assert.deepEqual(snapshot().txs, start.txs);
});

test('the guide’s list names each pot’s most frequent payees', () => {
  reset();
  const listed = pots.listPots({ payees: true }).pots;
  assert.deepEqual(listed.find((p) => p.name === 'Leisure').payees, ['STREAMLY', 'BOWLING STAR', 'ESCAPE ROOM']);
  assert.deepEqual(listed.find((p) => p.name === 'Cash').payees, []);
  assert.ok(!('payees' in pots.listPots().pots[0]), 'only when asked');
});
