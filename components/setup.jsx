'use client';
import { useEffect, useId, useState } from 'react';
import { Link } from './navigation.jsx';
import { fmtMoney } from '@/lib/format.js';
import { COUNTRIES as HOME_COUNTRIES, CURRENCIES, NUMBER_STYLES, countryName, currencyName, currencyUnit, isCountry, moneyFor } from '@/lib/money.js';
import { api, useApp } from './app.jsx';
import { LANGUAGES, language, msg, t } from '@/lib/i18n.js';
import { Dialog, Icon, Segmented, rich } from './ui.jsx';
import { Skel, SkelBlock } from './loading.jsx';
import { Backups } from './backups.jsx';

const CONTROL_PANEL = 'https://enablebanking.com/cp';
const COUNTRIES = ['BE', 'NL', 'LU', 'FR', 'DE', 'ES', 'IT', 'AT', 'PT', 'IE', 'FI', 'SE', 'DK', 'NO', 'PL', 'EE', 'LV', 'LT'];

// First start, and whenever something isn't set up yet: what stays on your computer, then four steps.
export function Setup({ state: initial }) {
  const { toast, refresh } = useApp();
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(null);
  const eb = state.enableBanking;
  const steps = [
    { key: 'eb', done: eb.configured, title: t('Your Enable Banking application'),
      summary: eb.configured ? `${t('Application …{id}', { id: eb.appIdEnd })}${eb.source === '.env' ? ` ${t('(from .env)')}` : ''} · ${eb.country}` : t('Free for your own accounts, about 10 minutes') },
    { key: 'bank', done: state.banks.length > 0, title: t('Connect your bank'),
      summary: state.banks.length ? `${state.banks.join(', ')} · ${t('{n} transaction|{n} transactions', { n: state.transactions })}` : t('Read-only access, approved at your bank.') },
    { key: 'ai', done: state.ai, optional: true, title: t('Sorting with AI (optional)'),
      summary: state.ai ? `${state.aiName}` : t('Off') },
    { key: 'income', done: state.income.expected != null || state.income.payers > 0, optional: true, title: t('Your income and payday (optional)'),
      summary: state.income.expected != null ? t('{amount} a month expected', { amount: fmtMoney(state.income.expected) }) : state.income.payers ? t('Salary payer chosen') : t('Months run from payday to payday') },
  ];
  const next = steps.find((s) => !s.done && !s.optional)?.key ?? steps.find((s) => !s.done)?.key ?? null;
  const [open, setOpen] = useState(next);

  async function sample(remove) {
    setBusy('sample');
    try {
      setState(await api('/api/setup/sample', { method: 'POST', body: { remove } }));
      toast(remove ? t('Sample data removed') : t('Sample data added · have a look around'));
      refresh();
    } catch (err) { toast(err.message); }
    setBusy(null);
  }

  return (
    <div className="setup">
      <div className="page-head">
        <div>
          <h1>{t('Settings')}</h1>
        </div>
      </div>

      <section className="panel setup-intro">
        <p><b>{t('Everything stays on this computer.')}</b>{` ${t('No account, no server.')} ${t('Only AI suggestions you ask for send merchant names out.')} `}
          <Link className="link-btn" href="/welcome">{t('Open the setup guide')}</Link></p>
        {state.sample || !state.banks.length ? ( // only useful before your own bank is in
          <div className="setup-sample">
            <span>{state.sample ? t('Sample data is in.') : t('Want to look around first?')}</span>
            <button className="btn btn-sm" type="button" disabled={busy === 'sample'} onClick={() => sample(state.sample)}>
              {busy === 'sample' ? t('One moment…') : state.sample ? t('Remove the sample data') : t('Try with sample data')}
            </button>
            {state.sample ? <Link className="btn btn-sm btn-ghost" href="/">{t('See the Overview')}</Link> : null}
          </div>
        ) : null}
      </section>

      <ol className="setup-steps">
        {steps.map((s, i) => (
          <li key={s.key} className={`panel setup-step${s.done ? ' is-done' : ''}${open === s.key ? ' is-open' : ''}`}>
            <button className="setup-step-head" type="button" onClick={() => setOpen(open === s.key ? null : s.key)} aria-expanded={open === s.key}>
              <span className="setup-num" aria-hidden="true">{s.done ? <Icon name="check" /> : i + 1}</span>
              <span className="setup-title"><b>{s.title}</b><span>{s.summary}</span></span>
              <span className="setup-state">{s.done ? t('Done') : s.optional ? t('Optional') : t('To do')}</span>
            </button>
            {open === s.key ? (
              <div className="setup-body">
                {s.key === 'eb' ? <EnableBankingStep state={state} onSaved={(st) => { setState(st); setOpen('bank'); toast(t('Enable Banking is set up')); }} /> : null}
                {s.key === 'bank' ? <BankStep state={state} /> : null}
                {s.key === 'ai' ? <AiStep onSaved={(st) => setState((x) => ({ ...x, ai: st.configured, aiName: st.provider === 'off' ? null : st.name, aiProvider: st.provider, aiChosen: st.chosen }))} /> : null}
                {s.key === 'income' ? <IncomeStep /> : null}
              </div>
            ) : null}
          </li>
        ))}
      </ol>

      <LanguagePanel />
      <MoneyPanel money={state.money} />
      <Features />
      <Backups bank={state.enableBanking} />
      <Updates />
    </div>
  );
}

// The language of the pages (lib/i18n.js), each named in its own. Saved as soon as you pick one, and the
// page changes with it.
export function useLanguage() {
  const { config, toast, refresh } = useApp();
  const [chosen, setChosen] = useState(null); // until the refresh brings the saved one
  async function save(language) {
    setChosen(language);
    try {
      await api('/api/language', { method: 'POST', body: { language } });
      refresh();
      return true;
    } catch (err) { setChosen(null); toast(err.message); return false; }
  }
  return { language: chosen ?? config.language, save };
}

export const LanguageChoice = ({ value, onChange }) => <Segmented label={t('Language')} options={LANGUAGES} value={value} onChange={onChange} />;

function LanguagePanel() {
  const { language: current, save } = useLanguage();
  return (
    <section className="panel setup-language" aria-labelledby="language-h">
      <div className="panel-head"><h2 id="language-h">{t('Language')}</h2></div>
      <LanguageChoice value={current} onChange={(l) => { if (l !== current) save(l); }} />
      <p className="sub" style={{ marginTop: 10 }}>{t('For every page, the dates and what the AI writes. Amounts keep your number style.')}</p>
    </section>
  );
}

// The home currency and number style, and the country that suggests them: choosing a country fills in the
// other two, and either can be changed after. Saved with save(); `changes` is what differs from the saved.
// `guess`: with no country chosen yet, start from the browser's language region (en-GB: the United Kingdom).
// With data, a new currency converts it (`convert`: what it changes), so a country doesn't change it by itself,
// and `warn` says to show CurrencyWarning before save({ confirmed: true }).
export function useMoneyDraft(money, { guess = false } = {}) {
  const [saved, setSaved] = useState(money);
  const [draft, setDraft] = useState({ country: money.country ?? '', currency: money.currency, locale: money.locale });
  const convert = saved.currencyChange;
  const pick = (country) => setDraft((d) => {
    const s = moneyFor(country);
    return { country, locale: country ? s.locale : d.locale, currency: country && !convert ? s.currency : d.currency };
  });
  useEffect(() => {
    if (!guess || money.country) return;
    const region = (navigator.languages ?? [navigator.language]).map((l) => l?.split('-')[1]?.toUpperCase()).find(isCountry);
    if (region) pick(region);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const changes = Object.fromEntries(['country', 'currency', 'locale']
    .filter((k) => (draft[k] || null) !== (saved[k] ?? null)).map((k) => [k, draft[k] || null]));
  async function save({ confirmed = false } = {}) {
    const next = await api('/api/money', { method: 'POST', body: confirmed ? { ...changes, convert: true } : changes });
    setSaved(next);
    setDraft({ country: next.country ?? '', currency: next.currency, locale: next.locale });
    return next;
  }
  const warn = 'currency' in changes && !!convert;
  return { draft, pick, change: (patch) => setDraft((d) => ({ ...d, ...patch })), changes, saved, convert, warn, save };
}

// [code, name] in the language of the page, in its alphabetical order (English keeps the lists' own).
const byName = (list) => (language() === 'en' ? list.map(([code, name]) => [code, name])
  : list.map(([code, name]) => [code, t(name)]).sort((a, b) => a[1].localeCompare(b[1], language())));

export function MoneyFields({ draft, pick, change, warn }) {
  return (
    <div className="setup-form">
      <label className="field-col"><span>{t('Country')}</span>
        <select value={draft.country} onChange={(e) => pick(e.target.value)}>
          {draft.country ? null : <option value="">{t('Choose…')}</option>}
          {byName(HOME_COUNTRIES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select></label>
      <label className="field-col"><span>{t('Currency')}</span>
        <select value={draft.currency} onChange={(e) => change({ currency: e.target.value })}>
          {CURRENCIES.map(([code, name]) => <option key={code} value={code}>{`${t(name)} (${code})`}</option>)}
        </select>
        {warn ? <span>{t('Your amounts are converted to it. You see what changes before anything does.')}</span> : null}</label>
      <label className="field-col"><span>{t('Number style')}</span>
        <select value={draft.locale} onChange={(e) => change({ locale: e.target.value })}>
          {byName(NUMBER_STYLES).map(([locale, name]) => <option key={locale} value={locale}>{name}</option>)}
        </select></label>
      <p className="sub">{rich(t('Amounts look like {amount}.', { amount: <b className="money">{fmtMoney(123456, draft.currency, draft)}</b> }))}</p>
    </div>
  );
}

function MoneyPanel({ money }) {
  const { toast, refresh } = useApp();
  const m = useMoneyDraft(money);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [warning, setWarning] = useState(false);
  async function save() {
    if (m.warn) return setWarning(true);
    setBusy(true); setError(null);
    try { await m.save(); toast(t('Country and currency saved')); refresh(); } catch (err) { setError(err.message); }
    setBusy(false);
  }
  // From the warning, which shows what goes wrong itself.
  async function convert() {
    const next = await m.save({ confirmed: true });
    setWarning(false);
    toast(t('Your amounts are in {units} now', { units: t(currencyUnit(next.currency, true)) }));
    refresh();
  }
  return (
    <section className="panel setup-money" aria-labelledby="money-h">
      <div className="panel-head"><h2 id="money-h">{t('Country and currency')}</h2></div>
      <MoneyFields {...m} />
      <p className="sub">
        {t('Amounts in other currencies (a card payment abroad, PayPal in dollars) count at the European Central Bank’s rate of their day. When there are any, and when you change your currency, Munto downloads the ECB’s rate file from ecb.europa.eu; the request sends nothing about you or your money.')}
      </p>
      <div className="link-row" style={{ marginTop: 10 }}>
        <button className="btn btn-sm btn-ink" type="button" onClick={save} disabled={busy || !Object.keys(m.changes).length}><Icon name="check" />{busy ? t('Saving…') : t('Save')}</button>
      </div>
      {error ? <p className="link-error" role="alert">{error}</p> : null}
      {warning ? <CurrencyWarning from={m.saved.currency} to={m.draft.currency} summary={m.convert} onCancel={() => setWarning(false)} onConfirm={convert} /> : null}
    </section>
  );
}

// Before a new currency converts your data (src/currency.js): what changes, and that a backup comes first.
// `summary`: { amounts, transactions, rules }.
export function CurrencyWarning({ from, to, summary, onCancel, onConfirm }) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [old, units] = [t(currencyUnit(from, true)), t(currencyUnit(to, true))];
  async function go() {
    setBusy(true); setError(null);
    try { await onConfirm(); } catch (err) { setError(err.message); setBusy(false); }
  }
  return (
    <Dialog labelledBy={`${id}h`} alert className="pot-warning" onClose={onCancel}>
      <h2 id={`${id}h`}>{t('Change your currency to {currency} ({code})?', { currency: t(currencyName(to)), code: to })}</h2>
      <ul>
        {summary.amounts ? (
          <li>{rich(t('{count} you typed (budgets, funds, goals, your savings plan, expected income and recurring costs) is converted at today’s rate, also for past months. Budgets, goals, savings and income are rounded to whole {units}.|{count} you typed (budgets, funds, goals, your savings plan, expected income and recurring costs) are converted at today’s rate, also for past months. Budgets, goals, savings and income are rounded to whole {units}.',
            { n: summary.amounts, count: <b>{t('{n} amount|{n} amounts', { n: summary.amounts })}</b>, units }))}</li>
        ) : null}
        {summary.transactions ? (
          <li>{rich(t('{count} count in {units}, each at the rate of its day. What the bank sent stays as it is.',
            { count: <b>{t('{n} transaction|{n} transactions', { n: summary.transactions })}</b>, units }))}</li>
        ) : null}
        {summary.rules ? <li>{t('A rule with an amount keeps matching payments in {units}.|{n} rules with an amount keep matching payments in {units}.', { n: summary.rules, units: old })}</li> : null}
        <li>{t('Change back to {units} later, and amounts you haven’t edited in between return to exactly what they are now.', { units: old })}</li>
      </ul>
      <p className="pot-note">{t('Munto gets the European Central Bank’s rates and backs up your data first. Without the rates, nothing changes.')}</p>
      {error ? <p className="pot-note is-error" role="alert">{error}</p> : null}
      <div className="pot-form-foot">
        <span className="pot-form-spacer" />
        <button className="btn" type="button" onClick={onCancel} data-autofocus>{t('Cancel')}</button>
        <button className={`btn btn-ink${busy ? ' is-busy' : ''}`} type="button" disabled={busy} onClick={go}>{busy ? t('Converting…') : t('Change to {code}', { code: to })}</button>
      </div>
    </Dialog>
  );
}

const LOADING_CHOICES = [0, 1, 2, 3, 4, 5, 6]; // one per AI on offer, while they load

const FEATURE_LIST = [
  ['trends', msg('Trends'), msg('Spending pace, charts over the months, money in and the biggest spends')],
  ['savings', msg('Savings'), msg('Your savings accounts on the Overview, and a savings plan')],
  ['cut', msg('Where to cut'), msg('Bills and subscriptions you could pay less for')],
  ['rules', msg('Rules'), msg('The rules that sort your transactions, to change by hand')],
];

// Pages not everyone needs: switched off, they leave the menu (and Savings the Overview).
function Features() {
  const { config, toast, refresh } = useApp();
  const [on, setOn] = useState(config.features);
  async function toggle(key, value) {
    const before = on;
    setOn({ ...on, [key]: value });
    try { await api('/api/features', { method: 'POST', body: { [key]: value } }); refresh(); } catch (err) { setOn(before); toast(err.message); }
  }
  return (
    <section className="panel setup-features" aria-labelledby="features-h">
      <div className="panel-head"><h2 id="features-h">{t('Features')}</h2></div>
      <ul className="feature-list">
        {FEATURE_LIST.map(([key, label, what]) => (
          <li key={key}>
            <label className="check">
              <input type="checkbox" checked={on[key]} onChange={(e) => toggle(key, e.target.checked)} />
              <span><b>{t(label)}</b><span className="sub">{t(what)}</span></span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Is there a newer version on GitHub? In the desktop app: update and restart (backed up first, and back to the
// version you had if anything fails). In a browser: git pull, then restart npm run ui.
function Updates() {
  const { toast } = useApp();
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  async function check() {
    setBusy('check'); setError(null);
    try { setInfo(await api('/api/update')); } catch (err) { setError(err.message); }
    setBusy(null);
  }
  useEffect(() => { check(); }, []);
  async function update() {
    setBusy('update');
    try { await api('/api/update', { method: 'POST' }); toast(t('Updating: Munto closes and opens again in a minute or two')); } catch (err) { setError(err.message); setBusy(null); }
  }
  return (
    <section className="panel setup-updates" id="updates" aria-labelledby="updates-h">
      <div className="panel-head">
        <h2 id="updates-h">{t('Updates')}</h2>
        <span className="sub">{info ? `${t('Version {version}', { version: info.version })}${info.local ? ` · ${info.local}` : ''}` : ''}</span>
      </div>
      {!info ? <p className="sub">{busy === 'check' ? t('Checking GitHub…') : ''}</p>
        : info.download ? ( // a downloaded copy: the new version is downloaded by hand
          <div className="setup-body" style={{ padding: 0 }}>
            <p><b>{t('Munto {version} is out', { version: info.download.version })}</b>{info.download.changes.length ? ':' : '.'}</p>
            {info.download.changes.length ? <ul className="setup-changes">{info.download.changes.map((c, i) => <li key={i}>{c}</li>)}</ul> : null}
            <p className="sub">{t('Download it and install it over this one. Your data stays where it is.')}</p>
          </div>
        ) : info.behind ? (
          <div className="setup-body" style={{ padding: 0 }}>
            <p><b>{t('{n} change since your version|{n} changes since your version', { n: info.changeCount ?? info.behind })}</b>{info.changes.length ? ':' : '.'}</p>
            {info.changes.length ? <ul className="setup-changes">{info.changes.map((c, i) => <li key={i}>{c}</li>)}</ul> : null}
            {info.reason ? <p className="sub">{info.reason}</p>
              : info.inApp ? <p className="sub">{t('Munto backs up your data, updates and reopens.')}</p>
              : <p className="sub">{rich(t('In the browser: run {pull}, then restart {ui}. (The desktop app does this with one button.)', { pull: <code>git pull</code>, ui: <code>npm run ui</code> }))}</p>}
          </div>
        ) : <p className="setup-note"><Icon name="check" />{info.reason ?? t('You have the latest version.')}</p>}
      <div className="link-row" style={{ marginTop: 10 }}>
        <button className="btn btn-sm" type="button" onClick={check} disabled={!!busy}>{busy === 'check' ? t('Checking…') : t('Check for updates')}</button>
        {info?.download ? <button className="btn btn-sm btn-ink" type="button" onClick={() => window.open(info.download.url, '_blank', 'noopener')}>{t('Download {version}', { version: info.download.version })}</button> : null}
        {info?.canUpdate && info.inApp ? <button className="btn btn-sm btn-ink" type="button" onClick={update} disabled={!!busy}><Icon name="sync" />{busy === 'update' ? t('Updating…') : t('Update and restart')}</button> : null}
      </div>
      {error ? <p className="link-error" role="alert">{error}</p> : null}
    </section>
  );
}

export function EnableBankingStep({ state, onSaved }) {
  const eb = state.enableBanking;
  const [appId, setAppId] = useState('');
  const [key, setKey] = useState(null); // { name, text }
  // Not set up yet: the country you chose for your money, when Enable Banking covers it.
  const home = state.money?.country;
  const [country, setCountry] = useState(!eb.configured && COUNTRIES.includes(home) ? home : eb.country || 'BE');
  const [redirectUrl, setRedirectUrl] = useState(eb.redirectUrl);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);
  const inApp = typeof navigator !== 'undefined' && /Electron/.test(navigator.userAgent);

  async function pick(file) {
    setError(null);
    if (!file) return setKey(null);
    if (file.size > 20_000) return setError(t('That file is too big to be a key: choose the .pem file from Enable Banking'));
    setKey({ name: file.name, text: await file.text() });
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    try { onSaved(await api('/api/setup/enable-banking', { method: 'POST', body: { appId, keyPem: key?.text, country, redirectUrl } })); } catch (err) { setError(err.message); }
    setBusy(false);
  }
  const copy = () => navigator.clipboard?.writeText(redirectUrl).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });

  return (
    <>
      {eb.configured ? (
        <>
          <p className="setup-note"><Icon name="check" />{eb.source === '.env' ? t('Set up with application …{id}, from your .env file.', { id: eb.appIdEnd }) : t('Set up with application …{id}.', { id: eb.appIdEnd })}</p>
          {eb.keyStore && eb.keyStore !== '.env' ? <p className="sub">{bankKeyPlace(eb.keyStore, eb.keychain)}</p> : null}
        </>
      ) : null}
      <p>{rich(t("Munto reads your bank through {eb}, a licensed service. It's free for your own accounts, with an application of your own.", { eb: <b>Enable Banking</b> }))}</p>
      <ol className="link-steps">
        <li>{rich(t('{create} at Enable Banking and sign in to the control panel.', { create: <b>{t('Create a free account')}</b> }))}{' '}
          <button className="link-btn" type="button" onClick={() => (inApp ? window.open(CONTROL_PANEL, 'munto-control-panel')?.focus() : window.open(CONTROL_PANEL, '_blank', 'noopener'))}>{t('Open the control panel')}</button></li>
        <li>{rich(t('Under {apps}, register a new application: environment {production}, any name (e.g. “Munto”), and as allowed redirect URL exactly {url}', { apps: <b>API applications</b>, production: <b>Production</b>, url: <code>{redirectUrl}</code> }))}{' '}
          <button className="link-btn" type="button" onClick={copy}>{copied ? t('Copied ✓') : t('Copy')}</button>.</li>
        <li>{rich(t('Enable Banking gives you a {file} ({pem}) to download, and an {id}. Keep the file safe.', { file: <b>{t('private key file')}</b>, pem: <code>.pem</code>, id: <b>{t('application ID')}</b> }))}</li>
        <li>{rich(t('{activate} (restricted mode, free): the control panel asks you to link the accounts you want to use.', { activate: <b>{t('Activate it for your own accounts')}</b> }))}</li>
        <li>{t('Fill in the ID and choose the key file here. Munto checks them with Enable Banking before saving.')}</li>
      </ol>
      <form className="setup-form" onSubmit={save}>
        <label className="field-col"><span>{t('Application ID')}</span>
          <input type="text" value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" spellCheck={false} autoComplete="off" /></label>
        <label className="field-col"><span>{t('Private key file')}</span>
          <input type="file" accept=".pem,application/x-pem-file,text/plain" onChange={(e) => pick(e.target.files?.[0])} /></label>
        <label className="field-col"><span>{t('Country of your banks')}</span>
          <select value={country} onChange={(e) => setCountry(e.target.value)}>
            {COUNTRIES.map((code) => <option key={code} value={code}>{t(countryName(code))}</option>)}
          </select></label>
        <details className="setup-advanced">
          <summary>{t('Redirect URL')}</summary>
          <label className="field-col"><span>{t('Must be exactly the one on your application')}</span>
            <input type="text" value={redirectUrl} onChange={(e) => setRedirectUrl(e.target.value)} spellCheck={false} /></label>
        </details>
        <div className="link-row">
          <button className="btn btn-ink" type="submit" disabled={busy || !appId.trim() || !key}><Icon name="check" />{busy ? t('Checking with Enable Banking…') : t('Check and save')}</button>
          {key ? <span className="sub">{key.name}</span> : null}
        </div>
        <p className="sub">{t('Saved in your data folder, readable only by you.')}</p>
        {error ? <p className="link-error" role="alert">{error}</p> : null}
      </form>
    </>
  );
}

function BankStep({ state }) {
  if (!state.enableBanking.configured) return <p>{t('First set up your Enable Banking application (step 1).')}</p>;
  return (
    <>
      <p>{t('Approve read-only access at your bank, for up to 180 days. PayPal works the same way.')}</p>
      <div className="link-row"><Link className="btn btn-ink" href="/accounts?connect=1"><Icon name="bank" />{state.banks.length ? t('Connect another bank') : t('Connect a bank')}</Link></div>
    </>
  );
}

// Which AI sorts what your rules don't: Claude Code, the Claude API, OpenAI, Gemini, Perplexity, Ollama, or off. Keys are
// saved in the system keychain (or the data folder without one) and only ever sent to that provider; the page
// only ever sees their last 4 characters.
export function AiStep({ onSaved }) {
  const { toast } = useApp();
  const [status, setStatus] = useState(null);
  const [provider, setProvider] = useState(null);
  const [key, setKey] = useState('');
  const [model, setModel] = useState('');
  const [models, setModels] = useState(null);
  const [ollamaUrl, setOllamaUrl] = useState('');
  const [sendAmounts, setSendAmounts] = useState(true);
  const [auto, setAuto] = useState(true);
  const [busy, setBusy] = useState(null);
  const [result, setResult] = useState(null); // { ok, text }

  useEffect(() => {
    api('/api/ai').then((st) => { setStatus(st); setProvider(st.chosen ? st.provider : null); setModel(st.model ?? ''); setOllamaUrl(st.ollamaUrl); setSendAmounts(st.sendAmounts); setAuto(st.auto); }).catch((err) => setResult({ ok: false, text: err.message }));
  }, []);
  const p = status?.providers.find((x) => x.id === provider);
  const body = () => ({ provider, model: model.trim(), key: key.trim() || undefined, ollamaUrl, sendAmounts, auto });

  async function loadModels() {
    setBusy('models'); setResult(null);
    try {
      const { models: list } = await api('/api/ai/models', { method: 'POST', body: body() });
      setModels(list);
      if (!list.includes(model)) setModel(status.models[provider] && list.includes(status.models[provider]) ? status.models[provider] : (list[0] ?? ''));
      if (!list.length) setResult({ ok: false, text: provider === 'ollama' ? t('Ollama has no models yet: run `ollama pull llama3.2` (or another) first') : t('No models found for this key') });
    } catch (err) { setResult({ ok: false, text: err.message }); }
    setBusy(null);
  }
  useEffect(() => {
    setModels(null); setResult(null); setKey('');
    if (!status || !provider || provider === 'off') return;
    setModel(status.models[provider] ?? (provider === 'claude-code' ? 'sonnet' : provider === 'anthropic' ? 'claude-opus-5-5' : ''));
    const hasKey = !p?.needsKey || status.keys[provider];
    if (hasKey && provider !== 'claude-code') loadModels();
    if (provider === 'claude-code') setModels(['sonnet', 'opus', 'haiku']);
  }, [provider, status]); // eslint-disable-line react-hooks/exhaustive-deps

  async function test() {
    setBusy('test'); setResult(null);
    try { await api('/api/ai/test', { method: 'POST', body: body() }); setResult({ ok: true, text: t('It works: it answered in the right format.') }); } catch (err) { setResult({ ok: false, text: err.message }); }
    setBusy(null);
  }
  async function save() {
    setBusy('save');
    try { const st = await api('/api/ai', { method: 'POST', body: body() }); setStatus(st); setKey(''); onSaved(st); toast(provider === 'off' ? t('AI is off') : t('{ai} sorts what your rules don’t', { ai: st.name })); } catch (err) { setResult({ ok: false, text: err.message }); }
    setBusy(null);
  }

  const intro = (
    <p>{t('Suggests pots, a budget and where to cut. It sees merchant names and amounts, and your pots with what you wrote under “What goes in here?”, never your IBAN or balances. Nothing is saved until you approve it. Ollama keeps it all on this computer.')}</p>
  );
  // Loading: the choices' shape, so nothing jumps when they arrive.
  if (!status) {
    return (
      <>
        {intro}
        <div className="ai-choices skeleton" aria-hidden="true">
          {LOADING_CHOICES.map((i) => (
            <span key={i} className="ai-choice"><SkelBlock w="13px" h="13px" round /><span><b><Skel w="6em" /></b><span><Skel w="11em" /></span></span></span>
          ))}
        </div>
      </>
    );
  }
  const needsKey = p?.needsKey;
  const savedKey = status.keys[provider];
  const ready = !!provider && (provider === 'off' || (provider === 'claude-code' ? status.claudeCode : (!needsKey || key.trim() || savedKey) && model.trim()));
  return (
    <>
      {intro}
      <div className="ai-choices" role="radiogroup" aria-label={t('AI provider')}>
        {status.providers.map((x) => (
          <label key={x.id} className={`ai-choice${provider === x.id ? ' is-on' : ''}`}>
            <input type="radio" name="ai-provider" value={x.id} checked={provider === x.id} onChange={() => setProvider(x.id)} />
            <span><b>{x.name}</b>
              <span>{x.id === 'claude-code' ? (status.claudeCode ? t('Installed · on your Claude subscription, no key') : t('Not installed on this computer'))
                : x.id === 'off' ? t('Rules and sorting by hand do everything')
                : x.id === 'ollama' ? t('Free, runs on this computer: nothing leaves it')
                : `${t('With an API key · pay per use (cents a month here)')}${status.keys[x.id] ? ` · ${t('key …{end} saved', { end: status.keys[x.id].slice(-4) })}` : ''}`}</span></span>
          </label>
        ))}
      </div>

      {provider && provider !== 'off' ? (
        <div className="setup-form">
          <p className="setup-sent">{t('Sent to: {who}.', { who: p.sentTo })}</p>
          {provider === 'claude-code' && !status.claudeCode ? (
            <p>{rich(t('Install Claude Code from claude.com/claude-code, run {claude} once to log in with your Claude subscription, then restart Munto.', { claude: <code>claude</code> }))}</p>
          ) : null}
          {needsKey ? (
            <label className="field-col"><span>{t('{provider} key', { provider: p.name })}</span>
              <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={savedKey ? t('Saved (…{end}): type a new one to replace it', { end: savedKey.slice(-4) }) : p.keyHint} autoComplete="off" spellCheck={false} />
              {status.keyStore?.[provider] ? <span className="sub">{keyPlace(status.keyStore[provider], status.keychain)}</span> : null}
              {p.keysUrl ? <button className="link-btn" type="button" onClick={() => window.open(p.keysUrl, '_blank', 'noopener')} style={{ justifySelf: 'start' }}>{t('Get a key')}</button> : null}
            </label>
          ) : null}
          {provider === 'ollama' ? (
            <label className="field-col"><span>{t('Ollama address')}</span>
              <input type="text" value={ollamaUrl} onChange={(e) => setOllamaUrl(e.target.value)} spellCheck={false} /></label>
          ) : null}
          {provider !== 'claude-code' || status.claudeCode ? (
            <label className="field-col"><span>{t('Model')}</span>
              {models?.length ? (
                <select value={model} onChange={(e) => setModel(e.target.value)}>{models.map((m) => <option key={m} value={m}>{m}</option>)}</select>
              ) : (
                <input type="text" value={model} onChange={(e) => setModel(e.target.value)} placeholder={t('the model’s name')} spellCheck={false} />
              )}
              {provider !== 'claude-code' ? <button className="link-btn" type="button" onClick={loadModels} disabled={busy === 'models' || (needsKey && !key.trim() && !savedKey)} style={{ justifySelf: 'start' }}>
                {busy === 'models' ? t('Loading the models…') : t('Load the models')}</button> : null}
            </label>
          ) : null}
          <fieldset className="setup-privacy">
            <legend>{t('When sorting')}</legend>
            <label className="check"><input type="checkbox" checked={sendAmounts} onChange={(e) => setSendAmounts(e.target.checked)} />
              <span>{t('Include the amounts')} <span className="sub">{t('(off: only names, descriptions, and whether money went in or out)')}</span></span></label>
            <label className="check"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
              <span>{t('Ask as soon as there’s something to sort')} <span className="sub">{t('(off: only when you click Ask)')}</span></span></label>
          </fieldset>
        </div>
      ) : null}

      <div className="link-row">
        {provider && provider !== 'off' ? <button className="btn" type="button" onClick={test} disabled={!ready || !!busy}>{busy === 'test' ? t('Testing…') : t('Test')}</button> : null}
        <button className="btn btn-ink" type="button" onClick={save} disabled={!ready || !!busy}><Icon name="check" />{busy === 'save' ? t('Saving…') : t('Save')}</button>
      </div>
      {result ? <p className={result.ok ? 'setup-note' : 'link-error'} role={result.ok ? 'status' : 'alert'}>{result.ok ? <Icon name="check" /> : null}{result.text}</p> : null}
      <p className="sub">{t('Keys stay on this computer and only go to that provider.')}</p>
    </>
  );
}

// Where a saved key is kept (src/keychain.js).
function keyPlace(store, keychain) {
  if (store === 'keychain') return t('Saved in your Keychain');
  if (store === 'dpapi') return t('Saved encrypted for your Windows account');
  if (store === 'secret-service') return t('Saved in your keyring');
  return keychain === 'file' ? t('Saved in a file in your data folder (no keychain found)')
    : t('Saved in a file in your data folder: the keychain didn’t take it. Save the key again to try again.');
}

// Where the Enable Banking key is kept (src/settings.js).
function bankKeyPlace(store, keychain) {
  if (store === 'file') {
    return keychain === 'file' ? t('The private key is in a file in your data folder (no keychain found).')
      : t('The private key is in a file in your data folder: the keychain didn’t take it. Choose the key file again to try again.');
  }
  if (store === 'keychain') return t('The private key is saved in your Keychain.');
  if (store === 'dpapi') return t('The private key is saved encrypted for your Windows account.');
  return t('The private key is saved in your keyring.');
}

function IncomeStep() {
  return (
    <>
      <p>{t('Who pays your salary, so months run from payday to payday.')}</p>
      <div className="link-row"><Link className="btn" href="/income"><Icon name="income" />{t('Income settings')}</Link></div>
    </>
  );
}
