// Dutch and French (lib/i18n.js): every text the code shows has a translation in both message files, with the
// same placeholders, and English shows exactly what it did before there were languages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES, builtInPots, isLanguage, languageOf, potName, setLanguage, t, translate } from '../lib/i18n.js';
import { COUNTRIES, CURRENCIES, NUMBER_STYLES } from '../lib/money.js';

const ROOT = join(import.meta.dirname, '..');
const messages = {
  nl: JSON.parse(readFileSync(join(ROOT, 'lib', 'messages', 'nl.json'), 'utf8')),
  fr: JSON.parse(readFileSync(join(ROOT, 'lib', 'messages', 'fr.json'), 'utf8')),
};

// Every file of the app's own code.
function sources(dir = ROOT, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (['node_modules', 'test', 'messages', 'dist', 'build', 'electron', 'scripts', 'docs', 'data', 'config'].includes(name) || name.startsWith('.')) continue;
    if (statSync(path).isDirectory()) out.push(...sources(path, []));
    else if (/\.(jsx?|mjs)$/.test(name) && dir !== ROOT) out.push(path);
  }
  return out;
}

// The texts in t('…'), tr('…'), msg('…') and translate(language, '…'): written as plain strings, so they can be
// found. A t() with a variable is fine when its texts are marked with msg() where they're written.
const CALL = /(?<![\w$.])(?:(?:t|tr|msg)\(|translate\([^,()]+,)\s*('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`)/g;
function keysIn(file) {
  const text = readFileSync(file, 'utf8');
  const keys = [];
  for (const m of text.matchAll(CALL)) {
    if (m[1] === '`') { keys.push({ template: true, at: `${file}:${text.slice(0, m.index).split('\n').length}` }); continue; }
    keys.push({ key: m[1].slice(1, -1).replace(/\\(.)/g, '$1'), at: `${file.slice(ROOT.length + 1)}:${text.slice(0, m.index).split('\n').length}` });
  }
  return keys;
}
const found = sources().flatMap(keysIn);
// What the money pickers show: the names in lib/money.js, translated where they're shown.
const fromData = [
  ...COUNTRIES.map((c) => c[1]), ...CURRENCIES.map((c) => c[1]), ...CURRENCIES.map((c) => c[3]), ...NUMBER_STYLES.map((s) => s[1]),
].map((key) => ({ key, at: 'lib/money.js' }));
const all = [...found, ...fromData];
const placeholders = (text) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();

test('the code finds its texts (the extractor works)', () => {
  const keys = new Set(found.map((k) => k.key));
  for (const k of ['Settings', 'Overview', '{n} transaction|{n} transactions', 'Groceries', 'Skip to the page', 'Pick a language from the list']) {
    assert.ok(keys.has(k), k);
  }
  assert.ok(found.length > 300);
});

test('every text is written as a plain string, not a template', () => {
  assert.deepEqual(found.filter((k) => k.template).map((k) => k.at), []);
});

test('a text with forms has two, singular first (the count is its {n} value)', () => {
  for (const { key, at } of all) if (key.includes('|')) assert.equal(key.split('|').length, 2, `${at}: ${key}`);
});

for (const lang of ['nl', 'fr']) {
  test(`${lang}.json has every text, with the same placeholders`, () => {
    const missing = [];
    const wrong = [];
    for (const { key, at } of all) {
      const text = messages[lang][key];
      if (typeof text !== 'string' || !text.trim()) { missing.push(`${at}: ${key}`); continue; }
      if (placeholders(text).join() !== placeholders(key).join()) wrong.push(`${at}: ${key} → ${text}`);
      if (key.includes('|') !== text.includes('|') || (text.includes('|') && text.split('|').length !== 2)) wrong.push(`${at}: forms differ: ${key} → ${text}`);
    }
    assert.deepEqual([...new Set(missing)], [], `missing in ${lang}.json`);
    assert.deepEqual([...new Set(wrong)], [], `placeholders differ in ${lang}.json`);
  });

  test(`${lang}.json: texts no code uses any more are reported`, (t) => {
    const used = new Set(all.map((k) => k.key));
    const unused = Object.keys(messages[lang]).filter((k) => !used.has(k));
    for (const k of unused) t.diagnostic(`unused in ${lang}.json: ${k}`);
  });
}

test('the built-in pots are the ones Munto comes with, each with its own name in every language', () => {
  const example = JSON.parse(readFileSync(join(ROOT, 'config', 'categories.example.json'), 'utf8'));
  assert.deepEqual([...builtInPots()].sort(), [...example.categories].sort());
  for (const lang of ['nl', 'fr']) {
    const names = builtInPots().map((p) => potName(p, lang));
    assert.equal(new Set(names).size, names.length, `two pots share a name in ${lang}`);
  }
});

test('a pot shows in the language, its stored name stays; your own pots show as typed', () => {
  assert.equal(potName('Groceries', 'nl'), messages.nl.Groceries);
  assert.equal(potName('Groceries', 'en'), 'Groceries');
  assert.equal(potName('Dog', 'nl'), 'Dog');
  assert.equal(potName('groceries', 'fr'), 'groceries'); // only the exact built-in name
});

test('plurals follow the language: French counts 0 as one', () => {
  const key = '{n} transaction|{n} transactions';
  assert.deepEqual([0, 1, 2].map((n) => translate('en', key, { n })), ['0 transactions', '1 transaction', '2 transactions']);
  assert.deepEqual([0, 1, 2].map((n) => translate('nl', key, { n })), ['0 transacties', '1 transactie', '2 transacties']);
  assert.deepEqual([0, 1, 2].map((n) => translate('fr', key, { n })), ['0 transaction', '1 transaction', '2 transactions']);
});

test('the language is a choice of three, English when there is none', () => {
  assert.deepEqual(LANGUAGES.map(([c]) => c), ['en', 'nl', 'fr']);
  assert.equal(languageOf({}), 'en');
  assert.equal(languageOf({ language: 'de' }), 'en');
  assert.equal(languageOf({ language: 'fr' }), 'fr');
  assert.equal(isLanguage('nl'), true);
  assert.equal(isLanguage('NL'), false);
});

test('a text a file lacks shows in English; placeholders it has no value for stay', () => {
  assert.equal(translate('nl', 'Not a text Munto has', { x: 1 }), 'Not a text Munto has');
  assert.equal(translate('en', 'Hello {name} and {other}', { name: 'Sam' }), 'Hello Sam and {other}');
});

test('markup in a placeholder makes pieces', () => {
  const b = { type: 'b' };
  assert.deepEqual(translate('en', 'Amounts look like {amount}.', { amount: b }), ['Amounts look like ', b, '.']);
});

// What English looked like before there were languages: these must not change.
test('English shows exactly what it did before', async () => {
  const { fmtDate, fmtDay, fmtMonth, fmtPeriod, fmtShort, weekdays } = await import('../lib/format.js');
  const { errorText } = await import('../lib/errors.js');
  const { look } = await import('../lib/look.js');
  setLanguage('en');
  const old = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`; // plural() as it was
  for (const n of [0, 1, 2, 12]) {
    for (const word of ['transaction', 'pot', 'payment', 'month', 'recurring cost', 'small or empty account']) {
      assert.equal(t(`{n} ${word}|{n} ${word}s`, { n }), old(n, word));
    }
  }
  assert.equal(fmtDate('2026-10-03'), '3 Oct 2026');
  assert.equal(fmtShort('2026-09-25'), '25 Sept');
  assert.equal(fmtDay('2026-10-03'), 'Sat 3 Oct');
  assert.equal(fmtMonth('2026-09'), 'September 2026');
  assert.equal(fmtMonth('2026-09', 'short'), 'Sept');
  assert.equal(fmtPeriod({ start: '2026-09-25', end: null }), 'since 25 Sept');
  assert.deepEqual(weekdays(), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  assert.equal(errorText('offline'), 'Munto isn’t answering. Is it still running? Open it again, then try once more.');
  assert.equal(look('Groceries').label, 'Groceries');
  assert.equal(look(null).label, 'Unsorted');
  assert.equal(t('Synced · {n} transaction to sort|Synced · {n} transactions to sort', { n: 3 }), 'Synced · 3 transactions to sort');
  assert.equal(t('Theme: {theme}', { theme: t('Match system').toLowerCase() }), 'Theme: match system');
  assert.equal(t('A rule with an amount keeps matching payments in {units}.|{n} rules with an amount keep matching payments in {units}.', { n: 1, units: 'euros' }),
    'A rule with an amount keeps matching payments in euros.');
  assert.equal(t('{n} unsorted transactions, all months|{n} unsorted transactions, all months', { n: 1 }), '1 unsorted transactions, all months');
  assert.equal(t('Step {step} of {steps}', { step: 2, steps: 7 }), 'Step 2 of 7');
});

test('Dutch and French dates, months and weekdays', async () => {
  const { fmtDate, fmtMonth, weekdays } = await import('../lib/format.js');
  try {
    setLanguage('nl');
    assert.match(fmtMonth('2026-09'), /^september 2026$/);
    assert.match(fmtDate('2026-10-03'), /^3 okt\.? 2026$/);
    assert.equal(weekdays()[0], 'ma');
    setLanguage('fr');
    assert.match(fmtMonth('2026-09'), /^septembre 2026$/);
    assert.equal(weekdays()[0], 'lun.');
  } finally { setLanguage('en'); }
});
