import { test } from 'node:test';
import assert from 'node:assert/strict';
import { amountText, currencySign, fmtMoney, fmtTight, fmtWhole, moneyStyle, parseAmount, setMoneyStyle, signed } from '../lib/format.js';
import { COUNTRIES, CURRENCIES, DEFAULT_MONEY, NUMBER_STYLES, moneyFor } from '../lib/money.js';

test('parseAmount reads the ways people type amounts (nl-BE, as before)', () => {
  assert.equal(parseAmount('10,99'), 1099);
  assert.equal(parseAmount('€ 2.500'), 250000); // a dot between thousands
  assert.equal(parseAmount('2.500,50'), 250050);
  assert.equal(parseAmount('2 500'), 250000);
  assert.equal(parseAmount('12.5'), 1250); // a dot as decimal point when it can't be thousands
  assert.equal(parseAmount('100'), 10000);
  assert.equal(parseAmount('0,1'), 10);
});

test('parseAmount says null when it is not an amount', () => {
  assert.equal(parseAmount(''), null);
  assert.equal(parseAmount('abc'), null);
  assert.equal(parseAmount(null), null);
  assert.equal(parseAmount('1.234.5'), null);
  assert.equal(parseAmount('1,2,3'), null);
});

test('money is shown the Belgian way, with a real minus', () => {
  const clean = (s) => s.replace(/\s/g, ' ');
  assert.equal(clean(fmtMoney(123456)), '€ 1.234,56');
  assert.equal(clean(fmtMoney(-500)), '−€ 5,00');
  assert.equal(clean(signed(500)), '+€ 5,00');
});

test('money in another currency shows that currency', () => {
  const clean = (s) => s.replace(/\s/g, ' ');
  assert.equal(clean(signed(-1250, 'USD')), '−US$ 12,50');
  assert.equal(clean(fmtMoney(1250, 'EUR')), '€ 12,50');
  assert.equal(clean(fmtMoney(1250, 'not a code')), 'not a code 12,50');
});

test('ruleWords shows a rule as words, and anything more regex as written', async () => {
  const { ruleWords } = await import('../lib/format.js');
  assert.deepEqual(ruleWords('\\bloon\\b|salaris'), [{ text: 'loon', whole: true }, { text: 'salaris', whole: false }]);
  assert.deepEqual(ruleWords('booking\\.com|\\bhotel|octa\\+'), [{ text: 'booking.com', whole: false }, { text: 'hotel', whole: false }, { text: 'octa+', whole: false }]);
  assert.deepEqual(ruleWords('wizz ?air|\\bcaf[eé]\\b'), [{ text: 'wizz ?air', raw: true }, { text: '\\bcaf[eé]\\b', raw: true }]);
  assert.deepEqual(ruleWords('(a|b)c'), [{ text: '(a|b)c', raw: true }]);
  assert.deepEqual(ruleWords('immo '), [{ text: 'immo ', whole: false }]);
});

const clean = (s) => s.replace(/[\s\u200e\u200f]+/g, ' ');
const GB = { currency: 'GBP', locale: 'en-GB' };
const FR = { currency: 'EUR', locale: 'fr-FR' };
const CH = { currency: 'CHF', locale: 'de-CH' };
const IN = { currency: 'INR', locale: 'en-IN' };
const JP = { currency: 'JPY', locale: 'ja-JP' };

test('an install that never chose is on euros, the Belgian way', () => {
  assert.deepEqual(moneyStyle(), { currency: 'EUR', locale: 'nl-BE' });
  assert.deepEqual(DEFAULT_MONEY, { currency: 'EUR', locale: 'nl-BE' });
  assert.equal(clean(fmtWhole(250000)), '€ 2.500');
  assert.equal(clean(fmtWhole(1250)), '€ 12,50');
  assert.equal(fmtTight(2500), '€2.500');
  assert.equal(fmtTight(120, { suffix: 'k' }), '€120k');
  assert.equal(fmtTight(-2500), '−€2.500');
  assert.equal(amountText(250000), '2.500');
  assert.equal(amountText(250050), '2.500,50');
  assert.equal(amountText(null), '');
  assert.equal(currencySign(), '€');
});

test('each number style writes amounts its own way', () => {
  assert.equal(clean(fmtMoney(123456, undefined, GB)), '£1,234.56');
  assert.equal(clean(signed(-500, undefined, GB)), '−£5.00');
  assert.equal(clean(fmtMoney(123456, undefined, FR)), '1 234,56 €');
  assert.equal(clean(fmtWhole(250000, undefined, FR)), '2 500 €');
  assert.equal(clean(fmtTight(2500, {}, FR)), '2 500 €');
  assert.equal(clean(fmtMoney(123456, undefined, CH)), "CHF 1'234.56");
  assert.equal(clean(fmtTight(2500, {}, CH)), "CHF 2'500", 'a sign in letters keeps its space');
  assert.equal(amountText(1000000000, IN), '1,00,00,000');
  assert.equal(clean(fmtMoney(123456, undefined, JP)), '￥1,235', 'yen are shown without decimals, still stored in hundredths');
  assert.equal(clean(fmtMoney(1250, 'not a code', GB)), 'not a code 12.50');
  assert.equal(clean(fmtMoney(1250, 'USD', GB)), 'US$12.50', 'another currency still shows its own sign');
});

test('parseAmount follows the number style: its decimal mark, its thousands, and the other mark', () => {
  // en-GB: a dot for decimals, commas between thousands; a comma elsewhere is a decimal comma
  assert.equal(parseAmount('2,500', GB), 250000);
  assert.equal(parseAmount('2,500.50', GB), 250050);
  assert.equal(parseAmount('£2 500', GB), 250000);
  assert.equal(parseAmount('12.5', GB), 1250);
  assert.equal(parseAmount('12,5', GB), 1250);
  assert.equal(parseAmount('1,234,567', GB), 123456700);
  // fr-FR: a comma for decimals, spaces (often narrow, no-break) between thousands
  assert.equal(parseAmount('2 500,50', FR), 250050);
  assert.equal(parseAmount('2\u202f500,50 €', FR), 250050);
  assert.equal(parseAmount('2,500', FR), 250, 'in French a comma is the decimal mark');
  assert.equal(parseAmount('2.500', FR), 250000);
  // de-CH: apostrophes between thousands, and the sign in letters
  assert.equal(parseAmount("1'234.50", CH), 123450);
  assert.equal(parseAmount('CHF 1’234.50', CH), 123450);
  // en-IN: lakh grouping
  assert.equal(parseAmount('1,00,000', IN), 10000000);
  assert.equal(parseAmount('12,34,567.89', IN), 123456789);
  // whatever a style writes, it reads back
  for (const [locale] of NUMBER_STYLES) {
    for (const cents of [0, 5, 1099, 250000, 123456789]) {
      const style = { currency: 'EUR', locale };
      assert.equal(parseAmount(amountText(cents, style), style), cents, `${locale} ${cents}`);
    }
  }
});

test('the home style comes from setMoneyStyle, and only known values are taken', () => {
  try {
    setMoneyStyle(GB);
    assert.equal(clean(fmtMoney(123456)), '£1,234.56');
    assert.equal(parseAmount('2,500'), 250000);
    assert.equal(amountText(250050), '2,500.50');
    setMoneyStyle({ currency: 'XXX', locale: 'not-a-locale' });
    assert.deepEqual(moneyStyle(), { currency: 'EUR', locale: 'nl-BE' });
  } finally {
    setMoneyStyle(DEFAULT_MONEY);
  }
});

test('every country suggests an ECB currency (or the euro) and a number style on the list', () => {
  const currencies = new Set(CURRENCIES.map(([c]) => c));
  const styles = new Set(NUMBER_STYLES.map(([l]) => l));
  for (const [code, , currency, locale] of COUNTRIES) {
    assert.ok(currencies.has(currency), `${code}: ${currency}`);
    assert.ok(styles.has(locale), `${code}: ${locale}`);
  }
  for (const [locale] of NUMBER_STYLES) assert.equal(Intl.NumberFormat.supportedLocalesOf([locale]).length, 1, locale);
  for (const [code] of CURRENCIES) assert.doesNotThrow(() => new Intl.NumberFormat('en', { style: 'currency', currency: code }));
  assert.equal(new Set(COUNTRIES.map(([c]) => c)).size, COUNTRIES.length);
  assert.deepEqual(moneyFor('GB'), { currency: 'GBP', locale: 'en-GB' });
  assert.deepEqual(moneyFor('be'), { currency: 'EUR', locale: 'nl-BE' });
  assert.deepEqual(moneyFor('RU'), DEFAULT_MONEY, 'a country Munto doesn’t know gets euros');
  assert.deepEqual(moneyFor(null), DEFAULT_MONEY);
});
