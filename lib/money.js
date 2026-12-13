// The home currency and number style (ROADMAP §5c), and the countries that suggest them. Shared by the
// server (validation, src/categories.js) and the pages (the choices on Settings and in the setup guide).
// Names are written out here, not asked of Intl.DisplayNames, so the server and the browser show the same.

// An install that never chose: what Munto always used.
export const DEFAULT_MONEY = { currency: 'EUR', locale: 'nl-BE' };

// [code, name, one, many]: the euro and every currency the ECB publishes a daily reference rate for (the
// only ones Munto will be able to convert, ROADMAP §5c step 2).
export const CURRENCIES = [
  ['EUR', 'Euro', 'euro', 'euros'],
  ['AUD', 'Australian dollar', 'dollar', 'dollars'],
  ['BRL', 'Brazilian real', 'real', 'reais'],
  ['GBP', 'British pound', 'pound', 'pounds'],
  ['CAD', 'Canadian dollar', 'dollar', 'dollars'],
  ['CNY', 'Chinese yuan', 'yuan', 'yuan'],
  ['CZK', 'Czech koruna', 'koruna', 'korunas'],
  ['DKK', 'Danish krone', 'krone', 'kroner'],
  ['HKD', 'Hong Kong dollar', 'dollar', 'dollars'],
  ['HUF', 'Hungarian forint', 'forint', 'forints'],
  ['ISK', 'Icelandic króna', 'króna', 'krónur'],
  ['INR', 'Indian rupee', 'rupee', 'rupees'],
  ['IDR', 'Indonesian rupiah', 'rupiah', 'rupiah'],
  ['ILS', 'Israeli shekel', 'shekel', 'shekels'],
  ['JPY', 'Japanese yen', 'yen', 'yen'],
  ['MYR', 'Malaysian ringgit', 'ringgit', 'ringgit'],
  ['MXN', 'Mexican peso', 'peso', 'pesos'],
  ['NZD', 'New Zealand dollar', 'dollar', 'dollars'],
  ['NOK', 'Norwegian krone', 'krone', 'kroner'],
  ['PHP', 'Philippine peso', 'peso', 'pesos'],
  ['PLN', 'Polish złoty', 'złoty', 'złoty'],
  ['RON', 'Romanian leu', 'leu', 'lei'],
  ['SGD', 'Singapore dollar', 'dollar', 'dollars'],
  ['ZAR', 'South African rand', 'rand', 'rand'],
  ['KRW', 'South Korean won', 'won', 'won'],
  ['SEK', 'Swedish krona', 'krona', 'kronor'],
  ['CHF', 'Swiss franc', 'franc', 'francs'],
  ['THB', 'Thai baht', 'baht', 'baht'],
  ['TRY', 'Turkish lira', 'lira', 'lira'],
  ['USD', 'US dollar', 'dollar', 'dollars'],
];

// [code, name, currency, number style]: a country's money and how it writes amounts.
export const COUNTRIES = [
  ['AD', 'Andorra', 'EUR', 'ca-AD'],
  ['AU', 'Australia', 'AUD', 'en-AU'],
  ['AT', 'Austria', 'EUR', 'de-AT'],
  ['BE', 'Belgium', 'EUR', 'nl-BE'],
  ['BR', 'Brazil', 'BRL', 'pt-BR'],
  ['BG', 'Bulgaria', 'EUR', 'bg-BG'],
  ['CA', 'Canada', 'CAD', 'en-CA'],
  ['CN', 'China', 'CNY', 'zh-CN'],
  ['HR', 'Croatia', 'EUR', 'hr-HR'],
  ['CY', 'Cyprus', 'EUR', 'el-CY'],
  ['CZ', 'Czechia', 'CZK', 'cs-CZ'],
  ['DK', 'Denmark', 'DKK', 'da-DK'],
  ['EE', 'Estonia', 'EUR', 'et-EE'],
  ['FI', 'Finland', 'EUR', 'fi-FI'],
  ['FR', 'France', 'EUR', 'fr-FR'],
  ['DE', 'Germany', 'EUR', 'de-DE'],
  ['GR', 'Greece', 'EUR', 'el-GR'],
  ['HK', 'Hong Kong', 'HKD', 'en-HK'],
  ['HU', 'Hungary', 'HUF', 'hu-HU'],
  ['IS', 'Iceland', 'ISK', 'is-IS'],
  ['IN', 'India', 'INR', 'en-IN'],
  ['ID', 'Indonesia', 'IDR', 'id-ID'],
  ['IE', 'Ireland', 'EUR', 'en-IE'],
  ['IL', 'Israel', 'ILS', 'he-IL'],
  ['IT', 'Italy', 'EUR', 'it-IT'],
  ['JP', 'Japan', 'JPY', 'ja-JP'],
  ['LV', 'Latvia', 'EUR', 'lv-LV'],
  ['LI', 'Liechtenstein', 'CHF', 'de-LI'],
  ['LT', 'Lithuania', 'EUR', 'lt-LT'],
  ['LU', 'Luxembourg', 'EUR', 'fr-LU'],
  ['MY', 'Malaysia', 'MYR', 'ms-MY'],
  ['MT', 'Malta', 'EUR', 'en-MT'],
  ['MX', 'Mexico', 'MXN', 'es-MX'],
  ['MC', 'Monaco', 'EUR', 'fr-MC'],
  ['NL', 'the Netherlands', 'EUR', 'nl-NL'],
  ['NZ', 'New Zealand', 'NZD', 'en-NZ'],
  ['NO', 'Norway', 'NOK', 'nb-NO'],
  ['PH', 'the Philippines', 'PHP', 'en-PH'],
  ['PL', 'Poland', 'PLN', 'pl-PL'],
  ['PT', 'Portugal', 'EUR', 'pt-PT'],
  ['RO', 'Romania', 'RON', 'ro-RO'],
  ['SM', 'San Marino', 'EUR', 'it-SM'],
  ['SG', 'Singapore', 'SGD', 'en-SG'],
  ['SK', 'Slovakia', 'EUR', 'sk-SK'],
  ['SI', 'Slovenia', 'EUR', 'sl-SI'],
  ['ZA', 'South Africa', 'ZAR', 'en-ZA'],
  ['KR', 'South Korea', 'KRW', 'ko-KR'],
  ['ES', 'Spain', 'EUR', 'es-ES'],
  ['SE', 'Sweden', 'SEK', 'sv-SE'],
  ['CH', 'Switzerland', 'CHF', 'de-CH'],
  ['TH', 'Thailand', 'THB', 'th-TH'],
  ['TR', 'Türkiye', 'TRY', 'tr-TR'],
  ['GB', 'the United Kingdom', 'GBP', 'en-GB'],
  ['US', 'the United States', 'USD', 'en-US'],
];

// [locale, label]: every country's number style, plus the other languages of a few of them.
const MORE_STYLES = [
  ['fr-BE', 'Belgium (French)'], ['de-BE', 'Belgium (German)'], ['fr-CA', 'Canada (French)'],
  ['fr-CH', 'Switzerland (French)'], ['it-CH', 'Switzerland (Italian)'], ['de-LU', 'Luxembourg (German)'],
];
const label = (name) => name.replace(/^the /, '').replace(/^./, (c) => c.toUpperCase());
export const NUMBER_STYLES = [
  ...COUNTRIES.map(([code, name, , locale]) => [locale, code === 'BE' ? 'Belgium (Dutch)' : code === 'CH' ? 'Switzerland (German)' : code === 'CA' ? 'Canada (English)' : label(name)]),
  ...MORE_STYLES,
].sort((a, b) => a[1].localeCompare(b[1], 'en'));

const currencies = new Map(CURRENCIES.map((c) => [c[0], c]));
const countries = new Map(COUNTRIES.map((c) => [c[0], c]));
const styles = new Set(NUMBER_STYLES.map(([l]) => l));

export const isCurrency = (code) => currencies.has(code);
export const isNumberStyle = (locale) => styles.has(locale);
export const isCountry = (code) => countries.has(code);
export const countryName = (code) => countries.get(code)?.[1] ?? null;

// What a country suggests: its currency and number style. A country Munto doesn't know gets the defaults.
export function moneyFor(country) {
  const c = countries.get(String(country ?? '').toUpperCase());
  return c ? { currency: c[2], locale: c[3] } : { ...DEFAULT_MONEY };
}

// "euros", "pounds": for sentences ("Every euro is in a pot") and the AI's prompts.
export const currencyUnit = (code, many = false) => currencies.get(code)?.[many ? 3 : 2] ?? code;
export const currencyName = (code) => currencies.get(code)?.[1] ?? code;
