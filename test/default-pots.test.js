// The default pots Munto added later (Sports and Taxes): their starter rules on a new install, and a config from
// before them, which changes only when you switch one on (src/pots.js, defaultsIn() in src/categories.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup } from './fixture.js';

const EXAMPLE = JSON.parse(readFileSync(new URL('../config/categories.example.json', import.meta.url), 'utf8'));
const LATER = ['Sports', 'Taxes'];
const ruleFor = (pot) => new RegExp(EXAMPLE.rules.find((r) => r.category === pot).match, 'i');

// A config from before: the pots and rules Munto came with then (gym and fitness went to Subscriptions), plus
// rules of its own.
const OLD = {
  categories: EXAMPLE.categories.filter((c) => !LATER.includes(c)),
  addedDefaultPots: undefined,
  rules: [
    { match: 'my gym club', category: 'Health' }, // one of yours
    ...EXAMPLE.rules.filter((r) => !LATER.includes(r.category))
      .map((r) => (r.category === 'Subscriptions' ? { ...r, match: 'spotify|netflix|disney|basic-fit|youtube|icloud|apple\\.com|\\bgym\\b|fitness' } : r)),
  ],
};
const NEW = EXAMPLE; // a new install: the example as it is

const { api, categories, db, setConfig } = await setup({
  today: '2026-10-16',
  config: OLD,
  txs: [
    { date: '2026-10-02', cents: -2999, who: 'BASIC-FIT BELGIUM', desc: 'DOMICILIERING BASIC-FIT LIDMAATSCHAP' },
    { date: '2026-10-03', cents: -3500, who: 'THE GYM LEUVEN' },
    { date: '2026-10-04', cents: -4000, who: 'MY GYM CLUB' },
    { date: '2026-10-05', cents: -400, who: 'SPORTHAL DE KOUTER' },
    { date: '2026-10-06', cents: -2000, who: 'PADEL CLUB OOST' },
    { date: '2026-10-07', cents: -2500, who: 'VZW SPORTCLUB DE LOPERS', category: 'Leisure' }, // sorted by hand
    { date: '2026-10-08', cents: -15000, who: 'TRANSPORT JANSSENS' },
    { date: '2026-10-08', cents: -5000, who: 'INTERSPORT' },
    { date: '2026-10-09', cents: -2500, who: 'TAXI BRUSSELS' },
    { date: '2026-10-09', cents: -3000, who: 'TAX FREE SHOP SCHIPHOL' },
    { date: '2026-10-10', cents: -120000, who: 'FOD FINANCIEN', desc: 'PERSONENBELASTING AANSLAGJAAR 2026' },
    { date: '2026-10-11', cents: 35000, who: 'FOD FINANCIEN', desc: 'TERUGBETALING PERSONENBELASTING' },
    { date: '2026-10-12', cents: -8500, who: 'GEMEENTE VOORBEELDDORP', desc: 'AANSLAGBILJET GEMEENTEBELASTING 2026' },
    { date: '2026-10-13', cents: -9000, who: 'SPF FINANCES', desc: 'TAXE DE CIRCULATION' },
    { date: '2026-10-14', cents: -4230, who: 'AG INSURANCE', desc: 'VERZEKERINGSBELASTING' }, // your Insurance rule matches first
  ],
});
const pots = await import('../src/pots.js');
const post = (path, body) => api.api('POST', path, new URLSearchParams(), body);
const get = (path) => api.api('GET', path, new URLSearchParams(), null);
const config = () => categories.loadConfig();
const file = () => readFileSync(process.env.CONFIG_PATH, 'utf8');
const potOf = (who) => db.prepare('SELECT category FROM transactions WHERE counterparty = ? ORDER BY booking_date').all(who).map((r) => r.category);
const potsById = () => Object.fromEntries(db.prepare('SELECT id, category FROM transactions').all().map((r) => [r.id, r.category]));
const listed = (name) => pots.listPots().pots.find((p) => p.name === name);

function reset(changes = OLD) {
  setConfig(changes);
  db.exec("UPDATE transactions SET category = NULL, category_source = NULL WHERE category_source IS NOT 'manual'");
  categories.applyRules();
}

test('the starter rules: what they catch, and what only looks like it', () => {
  const sports = ruleFor('Sports');
  const taxes = ruleFor('Taxes');
  for (const text of ['BASIC-FIT BELGIUM', 'BASIC FIT', 'JIMS FITNESS GENT', 'THE GYM LEUVEN', 'CROSSFIT LEUVEN', 'VZW SPORTCLUB DE LOPERS',
    'SPORTVERENIGING ZWALUW', 'SPORTCENTRUM NOORD', 'SPORTSCHOOL ATLAS', 'SPORTHAL DE KOUTER', 'SPORTOASE', 'CENTRE SPORTIF DU PARC',
    'COMPLEXE SPORTIF', 'CLUB SPORTIF', 'SALLE DE SPORT', 'PADEL CLUB OOST', 'PADELHAL', 'TENNISCLUB DE LINDE', 'TENNIS CLUB']) {
    assert.match(text, sports, `${text} is Sports`);
  }
  for (const text of ['TRANSPORT JANSSENS', 'TRANSPORTS DUPONT', 'PASSPORT PHOTO', 'INTERSPORT', 'SPORT 2000', 'DECATHLON', 'GYMNASTIEKSCHOOL',
    'ENERGYM', 'SPORTCAFE DE KROON', 'SPORTS DIRECT', 'GYMKHANA', 'TAXI BRUSSELS', 'NETFLIX.COM']) {
    assert.doesNotMatch(text, sports, `${text} isn’t Sports`);
  }
  for (const text of ['FOD FINANCIEN', 'FOD FINANCIËN - INNING', 'SPF FINANCES', 'MINFIN', 'VLAAMSE BELASTINGDIENST', 'GEMEENTEBELASTING 2026',
    'PERSONENBELASTING AJ 2026', 'VERKEERSBELASTING', 'BELASTINGEN STAD', 'AFVALBELASTING', 'VLABEL', 'ONROERENDE VOORHEFFING',
    'PRECOMPTE IMMOBILIER', 'PRÉCOMPTE IMMOBILIER', 'IMPOTS', 'IMPÔT DES PERSONNES PHYSIQUES', 'TAXE DE CIRCULATION', 'TAXES COMMUNALES',
    'TAXE DE MISE EN CIRCULATION', 'BRUXELLES FISCALITE', 'SPW FISCALITÉ', 'BRUSSEL FISCALITEIT']) {
    assert.match(text, taxes, `${text} is Taxes`);
  }
  for (const text of ['TAXI BRUSSELS', 'TAXIS VERTS', 'TAX FREE SHOP', 'GLOBAL BLUE TAX FREE', 'TAXFREE', 'BELASTINGVRIJ', 'BELASTINGCONSULENT PEETERS',
    'BELASTINGADVIES', 'IMPORT EXPORT', 'SEAFOOD FINE', 'MYMINFIN', 'TAXE', 'SYNTAX', 'FISCALITEIT & BOEKHOUDING', 'TAXATIE IMMO']) {
    assert.doesNotMatch(text, taxes, `${text} isn’t Taxes`);
  }
});

test('a new install has Sports and Taxes on, sorting with their starter rules', () => {
  reset(NEW);
  assert.deepEqual(potOf('BASIC-FIT BELGIUM'), ['Sports'], 'gym and fitness moved from Subscriptions to Sports');
  assert.deepEqual(potOf('THE GYM LEUVEN'), ['Sports']);
  assert.deepEqual(potOf('SPORTHAL DE KOUTER'), ['Sports']);
  assert.deepEqual(potOf('PADEL CLUB OOST'), ['Sports']);
  assert.deepEqual(potOf('VZW SPORTCLUB DE LOPERS'), ['Leisure'], 'sorted by hand: stays');
  assert.deepEqual(potOf('FOD FINANCIEN'), ['Taxes', 'Taxes'], 'the refund too');
  assert.deepEqual(potOf('GEMEENTE VOORBEELDDORP'), ['Taxes']);
  assert.deepEqual(potOf('SPF FINANCES'), ['Taxes']);
  assert.deepEqual(potOf('AG INSURANCE'), ['Insurance']);
  for (const who of ['TRANSPORT JANSSENS', 'INTERSPORT', 'TAXI BRUSSELS', 'TAX FREE SHOP SCHIPHOL']) {
    assert.ok(!['Sports', 'Taxes'].includes(potOf(who)[0]), `${who} is in neither`);
  }
  for (const name of LATER) {
    const p = listed(name);
    assert.deepEqual([p.on, p.own, p.firstOn, p.rules.length], [true, false, undefined, 1], `${name}: a default pot, on`);
  }
  assert.equal(listed('Taxes').group, 'needs');
  assert.equal(listed('Sports').group, 'wants');
  assert.equal(api.groupOf('Taxi'), 'wants', 'a taxi isn’t a tax');
});

test('the default pots can’t be deleted, and a new pot can’t take their names', async () => {
  reset(NEW);
  await assert.rejects(post('/api/pots/delete', { name: 'Sports' }), /comes with Munto/);
  await assert.rejects(post('/api/pots', { name: 'taxes' }), /already a pot called Taxes/);
});

test('a config from before: loading, listing, sorting and the pages change nothing', async () => {
  reset();
  const before = file();
  const sorted = potsById();
  pots.listPots({ payees: true });
  categories.applyRules(); // what a sync does to the config and the payments
  for (const path of ['/api/pots', '/api/config', '/api/overview', '/api/budget', '/api/transactions', '/api/setup', '/api/review', '/api/insights', '/api/subscriptions', '/api/income']) await get(path);
  pots.switchesImpact([{ name: 'Sports', on: true }, { name: 'Taxes', on: true }]);
  pots.preview({ name: 'Sports', rules: ['padel'] });
  assert.equal(file(), before, 'the config is as it was');
  assert.deepEqual(potsById(), sorted, 'and every payment');
  assert.deepEqual(potOf('BASIC-FIT BELGIUM'), ['Subscriptions']);
  assert.deepEqual(potOf('FOD FINANCIEN'), [null, null]);

  // Both show as switched off, with the rules they'd get; your pots are as they were.
  for (const name of LATER) {
    const p = listed(name);
    assert.deepEqual([p.on, p.own, p.firstOn, p.payments], [false, false, true, 0], name);
    assert.deepEqual(p.rules.map((r) => r.match), [EXAMPLE.rules.find((r) => r.category === name).match], `${name}: its starter rule`);
  }
  assert.ok(!config().categories.includes('Sports'));
  // Not through a back door either: they're switched off until you switch them on under Pots.
  await assert.rejects(post('/api/categories', { name: 'Taxes' }), /Taxes is switched off\. Switch it on under Pots first/);
  await assert.rejects(post('/api/pots', { name: 'sports' }), /Sports is switched off/);
  await assert.rejects(post('/api/rules', { match: 'padel', category: 'Sports' }), /switched off/);
  assert.equal(file(), before);
});

test('switching one on the first time adds its starter rules after all of yours; the summary counts what happens', async () => {
  reset();
  const yours = config().rules;
  const summary = await post('/api/pots/switches/impact', { changes: [{ name: 'Sports', on: true }, { name: 'Taxes', on: true }] });
  assert.deepEqual([summary.on, summary.payments, summary.affected], [['Sports', 'Taxes'], 0, true]);
  assert.deepEqual(summary.into.map((p) => [p.pot, p.count]), [['Taxes', 4], ['Sports', 2]]);
  for (const p of summary.into) assert.deepEqual(p.from, [{ pot: null, count: p.count }], 'only payments no rule of yours sorts');

  const before = potsById();
  await post('/api/pots/switches', { changes: [{ name: 'Sports', on: true }, { name: 'Taxes', on: true }] });
  const after = potsById();
  for (const { pot, count } of summary.into) assert.equal(Object.keys(after).filter((id) => after[id] === pot && before[id] !== pot).length, count, `the summary said ${pot}`);
  assert.equal(Object.keys(after).filter((id) => after[id] !== before[id]).length, 6, 'nothing else moved');

  const c = config();
  assert.deepEqual(c.rules.slice(0, yours.length), yours, 'your rules: the same, in the same order, first');
  assert.deepEqual(c.rules.slice(yours.length).map((r) => r.category), ['Sports', 'Taxes'], 'then the starter rules');
  assert.deepEqual(c.addedDefaultPots, ['Sports', 'Taxes']);
  assert.equal(c.categories.indexOf('Taxes'), c.categories.indexOf('Insurance') + 1, 'in its place among the others');
  assert.deepEqual(potOf('BASIC-FIT BELGIUM'), ['Subscriptions'], 'your gym rule still wins');
  assert.deepEqual(potOf('THE GYM LEUVEN'), ['Subscriptions']);
  assert.deepEqual(potOf('MY GYM CLUB'), ['Health']);
  assert.deepEqual(potOf('VZW SPORTCLUB DE LOPERS'), ['Leisure'], 'sorted by hand: stays');
  assert.deepEqual(potOf('AG INSURANCE'), ['Insurance']);
  assert.deepEqual(potOf('SPORTHAL DE KOUTER'), ['Sports']);
  assert.deepEqual(potOf('FOD FINANCIEN'), ['Taxes', 'Taxes']);
  for (const name of LATER) assert.deepEqual([listed(name).own, listed(name).firstOn], [false, undefined], `${name} is a default pot now`);
});

test('the Pots page’s switch does the same, and says how many payments are in it', async () => {
  reset();
  const preview = pots.switchesImpact([{ name: 'Taxes', on: true }]);
  const result = await post('/api/pots/switch', { name: 'Taxes', on: true });
  assert.equal(result.payments, preview.into[0].count);
  assert.deepEqual(config().rules.at(-1), EXAMPLE.rules.find((r) => r.category === 'Taxes'));
});

test('off and on again, or a starter rule removed: they don’t come back twice, or at all', async () => {
  reset();
  await post('/api/pots/switch', { name: 'Sports', on: true });
  const once = config().rules;
  await post('/api/pots/switch', { name: 'Sports', on: false });
  await post('/api/pots/switch', { name: 'Sports', on: true });
  assert.deepEqual(config().rules, once, 'not added twice');

  const starter = once.find((r) => r.category === 'Sports');
  await post('/api/pots/update', { name: 'Sports', addRules: ['padel club'], removeRules: [{ match: starter.match }] });
  await post('/api/pots/switches', { changes: [{ name: 'Sports', on: false }] });
  await post('/api/pots/switches', { changes: [{ name: 'Sports', on: true }] });
  const sports = config().rules.filter((r) => r.category === 'Sports');
  assert.deepEqual(sports.map((r) => r.match), ['padel club'], 'the one you removed stays away');
  assert.deepEqual(listed('Sports').rules.length, 1);
});

test('a pot of your own with the same name stays yours: no second one, no starter rules, still deletable', async () => {
  for (const mine of ['sports', 'Sports']) {
    for (const where of ['on', 'off']) {
      reset({ ...OLD, categories: where === 'on' ? [...OLD.categories, mine] : OLD.categories, offPots: where === 'off' ? [mine] : [],
        rules: [...OLD.rules, { match: 'padel', category: mine }] });
      const list = pots.listPots().pots.filter((p) => p.name.toLowerCase() === 'sports');
      assert.equal(list.length, 1, `${mine}, ${where}: one pot`);
      assert.deepEqual([list[0].name, list[0].own, list[0].on, list[0].rules.length], [mine, true, where === 'on', 1]);
      await assert.rejects(post('/api/pots', { name: 'SPORTS' }), where === 'on' ? new RegExp(`already a pot called ${mine}`) : /switched off/);
      if (where === 'off') {
        await post('/api/pots/switch', { name: mine, on: true });
        assert.deepEqual(config().rules.filter((r) => r.category.toLowerCase() === 'sports').map((r) => r.match), ['padel'], 'no starter rules');
        assert.equal(config().addedDefaultPots, undefined);
        assert.equal(config().categories.at(-1), mine, 'your own pot goes to the end');
      }
      assert.equal(listed('Taxes').on, false, 'Taxes is still the default one');
      await post('/api/pots/delete', { name: mine });
      assert.ok(!config().categories.includes(mine));
      // Deleted, the default pot shows, switched off, and switching it on brings its starter rules.
      assert.deepEqual([listed('Sports').own, listed('Sports').firstOn], [false, true]);
    }
  }
});

test('a default pot from the first list that a config never had gets its starter rules too', async () => {
  reset({ ...OLD, categories: OLD.categories.filter((c) => c !== 'Cash'), rules: OLD.rules.filter((r) => r.category !== 'Cash') });
  assert.equal(listed('Cash').rules.length, 1);
  await post('/api/pots/switch', { name: 'Cash', on: true });
  assert.deepEqual(config().rules.at(-1), EXAMPLE.rules.find((r) => r.category === 'Cash'));
  assert.equal(config().addedDefaultPots, undefined, 'only the later ones are noted');
});
