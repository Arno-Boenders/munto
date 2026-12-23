// Formatting shared by every page. Dates are ISO strings (YYYY-MM-DD), money is integer cents.
import { DEFAULT_MONEY, isCurrency, isNumberStyle } from './money.js';
import { dateLocale, t } from './i18n.js';

// The home currency and number style (from the config). In the pages, AppProvider sets them while it
// renders, on the server and in the browser alike, so both print the same and a changed setting shows on the
// next render. Code on the server (src/) passes the config's own as `style` instead of relying on this.
let home = { ...DEFAULT_MONEY };
export function setMoneyStyle(style) {
  home = {
    currency: isCurrency(style?.currency) ? style.currency : DEFAULT_MONEY.currency,
    locale: isNumberStyle(style?.locale) ? style.locale : DEFAULT_MONEY.locale,
  };
}
export const moneyStyle = () => home;

// Another currency (a PayPal payment in dollars, a CSV export) gets its own sign, or its code when it isn't one.
const formats = new Map();
const formatter = (locale, currency, whole = false) => {
  const key = `${locale}|${currency}|${whole}`;
  if (!formats.has(key)) {
    try { formats.set(key, new Intl.NumberFormat(locale, { style: 'currency', currency, ...(whole ? { minimumFractionDigits: 0 } : {}) })); } catch { formats.set(key, null); }
  }
  return formats.get(key);
};
// Unsigned amounts read as spend ("€ 24,00"); signed ones put a true minus or plus before the currency sign.
export const fmtMoney = (cents, currency, style = home) => {
  const value = Math.abs(cents ?? 0) / 100;
  const code = currency ?? style.currency;
  const f = formatter(style.locale, code);
  return (cents < 0 ? '−' : '') + (f ? f.format(value) : `${code} ${fmtNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }, style)}`);
};
export const signed = (cents, currency, style = home) => (cents > 0 ? '+' : '') + fmtMoney(cents, currency, style);
// Without the cents when there are none: "€ 250", but "€ 12,50".
export const fmtWhole = (cents, currency, style = home) => {
  if (Math.round(cents ?? 0) % 100 !== 0) return fmtMoney(cents, currency, style);
  const f = formatter(style.locale, currency ?? style.currency, true);
  return f ? (cents < 0 ? '−' : '') + f.format(Math.abs(cents ?? 0) / 100) : fmtMoney(cents, currency, style);
};
// An amount per day: whole, rounded down so it never promises more than there is; under 1 the cents too.
export const fmtPerDay = (cents) => (cents >= 100 ? fmtWhole(Math.floor(cents / 100) * 100) : fmtMoney(cents));
// A plain number the home way ("1.234,5"): Number.toLocaleString in the home number style.
export const fmtNumber = (n, options, style = home) => n.toLocaleString(style.locale, options);
// An amount as you'd type it, for a field: "2.500", "12,50"; empty for none.
export const amountText = (cents, style = home) =>
  (cents == null ? '' : fmtNumber(cents / 100, { minimumFractionDigits: cents % 100 ? 2 : 0 }, style));
// The home currency's sign ("€", "£", "CHF"), and whether it goes before the number.
const signs = new Map();
function signOf(style) {
  const key = `${style.locale}|${style.currency}`;
  if (!signs.has(key)) {
    const parts = formatter(style.locale, style.currency)?.formatToParts(1) ?? [];
    const at = parts.findIndex((p) => p.type === 'currency');
    signs.set(key, { sign: parts[at]?.value ?? style.currency, before: at >= 0 && at < parts.findIndex((p) => p.type === 'integer') });
  }
  return signs.get(key);
}
export const currencySign = (style = home) => signOf(style).sign;
// A short label for a chart's axis, with the sign tight against the number: "€2.500", "€120k", "£1.2M",
// "2 500 €". `units` is whole currency (not cents); `suffix` goes after the number ("k").
export function fmtTight(units, { suffix = '', ...options } = {}, style = home) {
  const { sign, before } = signOf(style);
  const n = fmtNumber(Math.abs(units), options, style) + suffix;
  return (units < 0 ? '−' : '') + (!before ? `${n} ${sign}` : /\p{L}$/u.test(sign) ? `${sign} ${n}` : sign + n);
}
// Dates in the language you chose (lib/i18n.js): "3 Oct 2026", "3 okt. 2026", "3 oct. 2026".
export const fmtDate = (iso) =>
  iso ? new Date(iso + 'T00:00:00').toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '';
export const fmtShort = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' });
// "25 Sep – 24 Oct", or "since 25 Sep" while the month is still running (it ends on the next payday).
export const fmtPeriod = (p) => (p.end ? `${fmtShort(p.start)} – ${fmtShort(p.end)}` : t('since {date}', { date: fmtShort(p.start) }));
export const fmtDay = (iso) =>
  new Date(iso + 'T00:00:00').toLocaleDateString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short' });
export const fmtMonth = (ym, style = 'long') =>
  new Date(ym + '-01T00:00:00').toLocaleDateString(dateLocale(), { month: style, year: style === 'long' ? 'numeric' : undefined });
// The days of the week, Monday first, short: "Mon", "ma", "lun.".
export const weekdays = () => Array.from({ length: 7 }, (_, i) =>
  new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(dateLocale(), { weekday: 'short', timeZone: 'UTC' }));
// Drops the boilerplate some banks put in front of card payments: "BETALING MET DEBETKAART NUMMER 1234 56XX XXXX 1234 ".
export const cleanDesc = (text) => (text ?? '').replace(/^(BETALING MET (DEBETKAART|BANKKAART|KREDIETKAART) NUMMER [\dX ]+)/i, '').trim();
export const fmtIban = (iban) => (iban ?? '').replace(/(.{4})/g, '$1 ').trim();
export const daysUntil = (iso) => Math.ceil((new Date(iso) - new Date()) / 86400000);
// "DOE JANE" -> "Doe Jane"; leaves mixed-case names alone.
export const tidy = (name) => (name && name === name.toUpperCase()
  ? name.toLowerCase().replace(/(^|[\s\-'/(.&])(\p{L})/gu, (_, a, b) => a + b.toUpperCase())
  : name ?? '');

export const txLink = (params) => `/transactions?${new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== ''))}`;
export const addDaysIso = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
export const previousMonth = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
};
export const avg = (list) => (list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : 0);
export function niceStep(max, targetTicks = 4) {
  const raw = max / targetTicks;
  const magnitude = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 2.5, 5, 10].map((f) => f * magnitude).find((step) => raw <= step);
}
// Database rows have no prototype; a JSON round trip makes them plain objects for client components.
export const plain = (value) => JSON.parse(JSON.stringify(value));
// An amount you typed -> cents; null when it isn't an amount. It follows the home number style: in nl-BE
// "2.500", "2500,50" and "€ 2 500"; in en-GB "2,500", "2500.50" and "£2 500". The other mark (a dot in
// nl-BE, a comma in en-GB) also works: between groups of three digits it separates thousands ("2.500"),
// anywhere else it's the decimal point ("12.5"). Spaces, apostrophes ("1'234") and the currency's sign are
// left out.
const separators = new Map();
function separatorsOf(locale) {
  if (!separators.has(locale)) {
    const parts = new Intl.NumberFormat(locale).formatToParts(123456789.5);
    const decimal = parts.find((p) => p.type === 'decimal')?.value ?? '.';
    // Indian numbering groups by two above the thousands: "12,34,56,789".
    const lakh = parts.filter((p) => p.type === 'integer').length > 3;
    separators.set(locale, { decimal: decimal === ',' ? ',' : '.', lakh });
  }
  return separators.get(locale);
}
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function parseAmount(text, style = home) {
  const { decimal, lakh } = separatorsOf(style.locale);
  const other = decimal === ',' ? '.' : ',';
  const { sign } = signOf(style);
  let t = String(text ?? '').replace(new RegExp(`\\p{Sc}|\\p{Cf}|\\s|['’]|${escape(sign)}|${escape(style.currency)}`, 'giu'), '').replace('−', '-');
  const groups = new RegExp(`^[-+]?\\d{1,3}(${escape(other)}\\d{3})+$`);
  const indian = new RegExp(`^[-+]?\\d{1,2}(${escape(other)}\\d{2})+${escape(other)}\\d{3}$`);
  if (t.includes(decimal)) t = t.replaceAll(other, '').replace(decimal, '.');
  else if (groups.test(t) || (lakh && indian.test(t))) t = t.replaceAll(other, '');
  else t = t.replace(other, '.');
  const n = Number(t);
  return t && Number.isFinite(n) ? Math.round(n * 100) : null;
}

// What can be a rule's text: 3 characters or more, or 2 plain ones as a whole word ("q8"; see rulePattern in
// src/categories.js).
export const isRuleText = (text) => { const word = text.trim(); return word.length >= 3 || /^[a-z\d]{2}$/i.test(word); };

// A rule's pattern as the words a person reads: "\bloon\b|salaris" → [{ text: 'loon', whole: true },
// { text: 'salaris' }]. A part that uses more of regex than word edges and escaped characters is shown as
// written (raw), so nothing is hidden.
export function ruleWords(match) {
  const parts = [];
  let depth = 0, start = 0;
  for (let i = 0; i < match.length; i++) {
    const c = match[i];
    if (c === '\\') { i++; continue; }
    if (c === '(' || c === '[') depth++;
    else if ((c === ')' || c === ']') && depth) depth--;
    else if (c === '|' && !depth) { parts.push(match.slice(start, i)); start = i + 1; }
  }
  parts.push(match.slice(start));
  return parts.filter(Boolean).map((part) => {
    const lead = part.startsWith('\\b');
    const tail = part.endsWith('\\b') && !part.endsWith('\\\\b');
    const core = part.slice(lead ? 2 : 0, tail ? -2 : undefined);
    if (/(^|[^\\])[[\](){}*+?^$.|]/.test(core) || /\\[^.*+?^${}()|[\]\\/&\-]/.test(core)) return { text: part, raw: true };
    return { text: core.replace(/\\(.)/g, '$1'), whole: lead && tail };
  });
}
