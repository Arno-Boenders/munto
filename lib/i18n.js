// Munto in English, Dutch or French (ROADMAP §5c). Every text is written in English in the code, and that
// English is its key in lib/messages/nl.json and fr.json; a text a file doesn't have yet shows in English.
// Placeholders are in braces ("{bank} connected"); a text with a count has its forms split by "|", singular
// first ("{n} pot|{n} pots"), and the language's own rules pick one (in French, 0 is singular too). The same
// English for two things gets a "#" and a word at its end, which English doesn't show ("Set up#done": the
// state, "Ingesteld", next to the page title "Set up", "Instellen").
// test/i18n.test.js finds every t(), tr() and msg() text in the code and fails when a file lacks one.
import nl from './messages/nl.json' with { type: 'json' };
import fr from './messages/fr.json' with { type: 'json' };

// [code, name]: each name in its own language, so you can find yours whatever the page is in.
export const LANGUAGES = [['en', 'English'], ['nl', 'Nederlands'], ['fr', 'Français']];
const MESSAGES = { nl, fr };
// An install that never chose stays in English.
export const DEFAULT_LANGUAGE = 'en';
export const isLanguage = (code) => LANGUAGES.some(([c]) => c === code);
export const languageOf = (config) => (isLanguage(config?.language) ? config.language : DEFAULT_LANGUAGE);

// The language of the page. In the pages, AppProvider sets it while it renders, on the server and in the
// browser alike (like setMoneyStyle in lib/format.js), so both print the same and a new choice shows on the
// next render. Code on the server (src/) uses tr() from src/i18n.js, which reads the config's own.
let current = DEFAULT_LANGUAGE;
export function setLanguage(code) { current = isLanguage(code) ? code : DEFAULT_LANGUAGE; }
export const language = () => current;

// Dates and month and weekday names. English keeps the British dates it always had; numbers and amounts
// follow the number style instead (lib/format.js).
const DATE_LOCALES = { en: 'en-GB', nl: 'nl-BE', fr: 'fr-BE' };
export const dateLocale = (lang = current) => DATE_LOCALES[lang] ?? DATE_LOCALES.en;

const plurals = new Map();
function form(lang, forms, n) {
  if (forms.length === 1) return forms[0];
  if (!plurals.has(lang)) plurals.set(lang, new Intl.PluralRules(dateLocale(lang)));
  return plurals.get(lang).select(n) === 'one' ? forms[0] : forms.at(-1);
}

// `text` in `lang`, with `values` put in its placeholders. A value that is markup (a React element) makes
// the result a list of pieces: put it in the page with rich() from components/ui.jsx.
export function translate(lang, text, values) {
  let out = (lang !== DEFAULT_LANGUAGE && MESSAGES[lang]?.[text]) || text.replace(/#[a-z]+$/, '');
  if (typeof values?.n === 'number' && out.includes('|')) out = form(lang, out.split('|'), values.n);
  if (!values) return out;
  const parts = out.split(/\{(\w+)\}/);
  if (!parts.some((p, i) => i % 2 && values[p] != null && typeof values[p] === 'object')) {
    return parts.map((p, i) => (i % 2 ? (Object.hasOwn(values, p) ? String(values[p]) : `{${p}}`) : p)).join('');
  }
  return parts.map((p, i) => (i % 2 ? (Object.hasOwn(values, p) ? values[p] : `{${p}}`) : p)).filter((p) => p !== '');
}

// In the language of the page: t('{n} pot|{n} pots', { n: 3 }) → "3 potten".
export const t = (text, values) => translate(current, text, values);

// Marks a text to translate where it's shown (with t(text)), for lists written once at the top of a file.
export const msg = (text) => text;

// The pots Munto comes with (config/categories.example.json) show in your language; their stored name stays
// English, so rules, budgets and backups keep working. A pot you made or renamed shows exactly as you typed it.
const BUILT_IN_POTS = new Set([
  msg('Income'), msg('Housing'), msg('Utilities'), msg('Groceries'), msg('Eating out'), msg('Transport'),
  msg('Subscriptions'), msg('Shopping'), msg('Health'), msg('Insurance'), msg('Taxes'), msg('Leisure'),
  msg('Sports'), msg('Travel'), msg('Friends & gifts'), msg('Cash'), msg('Savings & transfers'), msg('Other'),
]);
export const builtInPots = () => [...BUILT_IN_POTS];
export const potName = (name, lang = current) => (BUILT_IN_POTS.has(name) ? translate(lang, name) : name ?? '');
