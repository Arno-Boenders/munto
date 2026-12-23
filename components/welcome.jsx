'use client';
// The setup guide: a first start walks through Enable Banking, your bank, your pots, payday and AI one step at
// a time, in a page of its own without the menu. The same steps stay on the Settings page (and the Pots page)
// for later changes.
import { useEffect, useRef, useState } from 'react';
import { Link } from './navigation.jsx';
import { fmtMoney, tidy } from '@/lib/format.js';
import { countryName } from '@/lib/money.js';
import { api, useApp } from './app.jsx';
import { LANGUAGES, isLanguage, msg, t } from '@/lib/i18n.js';
import { BrandMark, Icon, rich } from './ui.jsx';
import { PotRowsSkeleton } from './loading.jsx';
import { PotForm, PotRow, SwitchesSummary } from './pots.jsx';
import { AiStep, CurrencyWarning, EnableBankingStep, LanguageChoice, MoneyFields, useLanguage, useMoneyDraft } from './setup.jsx';
import { RestoreForm } from './backups.jsx';
import { LinkPanel } from './accounts.jsx';
import { Expected, MonthStart, useIncomeDraft } from './income.jsx';

// [key, label in the progress line, heading]
const STEPS = [
  ['welcome', null, msg('Welcome to Munto')],
  ['language', msg('Language'), msg('Your language')],
  ['money', msg('Country'), msg('Your country and currency')],
  ['eb', 'Enable Banking', msg('Your Enable Banking application')],
  ['bank', msg('Your bank'), msg('Connect your bank')],
  ['pots', msg('Pots'), msg('Choose your pots')],
  ['income', msg('Payday'), msg('Payday and income')],
  ['ai', msg('AI'), msg('Sorting with AI')],
  ['done', null, msg('You’re set up')],
];

// The browser's first language Munto speaks, for a guide that never had one chosen.
const browserLanguage = () => (navigator.languages ?? [navigator.language]).map((l) => l?.split('-')[0]?.toLowerCase()).find(isLanguage);

export function Welcome({ state: initialState, income: initialIncome }) {
  const { toast, router, refresh, clearSuggestions } = useApp();
  const [state, setState] = useState(initialState);
  const [income, setIncome] = useState(initialIncome);
  const [step, setStep] = useState('welcome');
  const [restoring, setRestoring] = useState(false); // on the first screen: a backup from another computer
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const at = STEPS.findIndex(([key]) => key === step);
  const incomeDraft = useIncomeDraft(income);
  const money = useMoneyDraft(state.money, { guess: true });
  // The Language step starts from the browser's language until one is chosen; picking one saves it at once,
  // and the guide changes with it.
  const lang = useLanguage();
  const [guess, setGuess] = useState(null);
  useEffect(() => { if (!state.language) setGuess(browserLanguage() ?? null); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const langDraft = state.language ? lang.language : guess ?? lang.language;
  async function chooseLanguage(language) {
    if (await lang.save(language)) setState((s) => ({ ...s, language }));
  }
  const [moneyWarning, setMoneyWarning] = useState(false); // a new currency with data to convert
  // The Pots step: switches only mark a change (name → on); Next makes them all at once. Kept when you go
  // back a step, so nothing is made, or lost, without Next.
  const [pots, setPots] = useState(null);
  const [marks, setMarks] = useState({});
  const [summary, setSummary] = useState(null); // { impact, changes } while the summary is open
  const potChanges = (pots ?? []).filter((p) => Object.hasOwn(marks, p.name) && marks[p.name] !== p.on).map((p) => ({ name: p.name, on: marks[p.name] }));
  const loadPots = () => api('/api/pots?payees=1').then((d) => setPots(d.pots)).catch((err) => setError(err.message));

  // The new step's heading takes focus, so the keyboard and a screen reader start there.
  const heading = useRef(null);
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current) heading.current?.focus();
    moved.current = true;
    // A sync may have found your salary since the page loaded: the income step shows what's there now.
    if (step === 'income') api('/api/income').then(setIncome).catch(() => {});
    // The bank step may have brought in payments: each pot shows how many it has now.
    if (step === 'pots') loadPots();
  }, [step, restoring]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (key) => { setError(null); setBusy(null); setStep(key); };
  const next = () => go(STEPS[at + 1][0]);
  const back = () => go(STEPS[at - 1][0]);
  const reload = () => api('/api/setup').then((s) => { setState(s); return s; });
  // Where an earlier, unfinished setup stopped.
  const resume = !state.language ? 'language' : !state.money.country ? 'money' : !state.enableBanking.configured ? 'eb' : !state.banks.length ? 'bank' : 'pots';
  const started = !!state.money.country || state.enableBanking.configured || state.banks.length > 0;

  // Finished or skipped: the guide doesn't open by itself again.
  async function finish(href) {
    setBusy('finish');
    try {
      await api('/api/setup/welcome', { method: 'POST', body: {} });
      router.push(href);
    } catch (err) { setError(err.message); setBusy(null); }
  }
  async function trySample() {
    setBusy('sample'); setError(null);
    try {
      await api('/api/setup/sample', { method: 'POST', body: {} });
      toast(t('Sample data added · have a look around'));
      router.push('/');
    } catch (err) { setError(err.message); setBusy(null); }
  }
  // Next on the Language step: the guess is saved too (picking one saved it already).
  async function saveLanguage() {
    if (!state.language) {
      setBusy('language');
      await chooseLanguage(langDraft);
      setBusy(null);
    }
    next();
  }
  // Next on the Country step: saves the choice, and the pages show amounts that way from now on. A new currency
  // with data to convert asks first; from that warning (`confirmed`), it shows what goes wrong itself.
  async function saveMoney({ confirmed = false } = {}) {
    if (Object.keys(money.changes).length) {
      if (money.warn && !confirmed) return setMoneyWarning(true);
      setBusy('money');
      try {
        const saved = await money.save({ confirmed });
        setState((s) => ({ ...s, money: saved }));
        refresh();
      } catch (err) {
        setBusy(null);
        if (confirmed) throw err;
        setError(err.message);
        return;
      }
    }
    setMoneyWarning(false);
    next();
  }
  async function saveIncome() {
    const { changes, problem } = incomeDraft;
    if (problem) return setError(problem);
    if (Object.keys(changes).length) {
      setBusy('income');
      try {
        await api('/api/income/settings', { method: 'POST', body: changes });
        setIncome(await api('/api/income'));
      } catch (err) { setError(err.message); setBusy(null); return; }
    }
    next();
  }
  // Next on the Pots step: nothing marked, nothing to do; otherwise the summary first if anything is affected.
  async function savePots() {
    if (busy === 'pots') return;
    if (!potChanges.length) return next();
    setBusy('pots'); setError(null);
    try {
      const impact = await api('/api/pots/switches/impact', { method: 'POST', body: { changes: potChanges } });
      if (impact.affected) { setSummary({ impact, changes: potChanges }); setBusy(null); return; }
      await makeSwitches(potChanges);
    } catch (err) { setError(err.message); setBusy(null); }
  }
  async function makeSwitches(changes) {
    await api('/api/pots/switches', { method: 'POST', body: { changes } });
    clearSuggestions();
    setMarks({});
    setSummary(null);
    setPots(null);
    const off = changes.filter((c) => !c.on).length;
    toast([off ? t('{n} pot switched off|{n} pots switched off', { n: off }) : null, changes.length - off ? t('{n} pot switched on|{n} pots switched on', { n: changes.length - off }) : null].filter(Boolean).join(' · '));
    next();
  }
  function mark(pot) {
    setMarks((m) => {
      const on = !(Object.hasOwn(m, pot.name) ? m[pot.name] : pot.on);
      const { [pot.name]: _, ...rest } = m;
      return on === pot.on ? rest : { ...rest, [pot.name]: on };
    });
  }

  const done = { language: !!state.language, money: !!state.money.country, eb: state.enableBanking.configured, bank: state.banks.length > 0, ai: state.aiChosen };
  const title = step === 'done' && !done.bank ? t('The rest can wait') : step === 'welcome' && restoring ? t('Restore from a backup') : t(STEPS[at][2]);

  return (
    <div className="welcome">
      <header className="welcome-head">
        <span className="welcome-brand">
          <BrandMark />
          Munto
        </span>
        {STEPS[at][1] ? (
          <ol className="welcome-progress" aria-label={t('Setup steps')}>
            {STEPS.filter(([, label]) => label).map(([key, label], i) => (
              <li key={key} aria-current={key === step ? 'step' : undefined} className={done[key] ? 'is-done' : ''}>
                {done[key] && key !== step ? <Icon name="check" /> : <span className="welcome-num" aria-hidden="true">{i + 1}</span>}
                <span className="welcome-label">{t(label)}</span>
              </li>
            ))}
          </ol>
        ) : null}
      </header>

      <section className="welcome-step" aria-labelledby="welcome-h">
        <h1 id="welcome-h" ref={heading} tabIndex={-1}>{title}</h1>

        {step === 'welcome' && restoring ? (
          <div className="welcome-body">
            <RestoreForm ownSetup={state.enableBanking.ownSetup} onCancel={() => setRestoring(false)} />
          </div>
        ) : step === 'welcome' ? (
          <>
            <p className="welcome-lead">{t('Munto sorts your bank’s transactions into pots and shows what’s left until payday.')}</p>
            <ul className="welcome-facts">
              <li><Icon name="jar" /><span><b>{t('Everything stays on this computer.')}</b>{` ${t('No account, no server.')}`}</span></li>
              <li><Icon name="bank" /><span>{t('It reads your bank through Enable Banking: free for your own accounts, and about 15 minutes to set up.')}</span></li>
              <li><Icon name="sparkle" /><span>{t('Sorting with AI is optional, and you choose which AI.')}</span></li>
            </ul>
            <div className="welcome-actions">
              <button className="btn btn-ink" type="button" onClick={() => go(resume)}>{started ? t('Carry on with setup') : t('Set up Munto')}<Icon name="right" /></button>
              {!state.banks.length ? (
                <button className="btn" type="button" onClick={trySample} disabled={!!busy}>{busy === 'sample' ? t('One moment…') : t('Try with sample data first')}</button>
              ) : null}
              <button className="btn btn-ghost" type="button" onClick={() => finish('/')} disabled={!!busy}>{t('Skip, set up later')}</button>
            </div>
            {!state.banks.length ? (
              <p className="welcome-restore">{`${t('Used Munto on another computer?')} `}
                <button className="link-btn" type="button" onClick={() => setRestoring(true)} disabled={!!busy}>{t('Restore from backup')}</button></p>
            ) : null}
          </>
        ) : null}

        {step === 'language' ? (
          <div className="welcome-body">
            <p>{t('The language of Munto’s pages, its dates and what the AI writes. You can change it later under Settings.')}</p>
            <LanguageChoice value={langDraft} onChange={chooseLanguage} />
          </div>
        ) : null}

        {step === 'money' ? (
          <div className="welcome-body">
            <p>{t('Your country fills in the currency and how amounts are written. Change either if they don’t suit you.')}</p>
            <MoneyFields {...money} />
          </div>
        ) : null}

        {step === 'eb' ? (
          <div className="welcome-body">
            <EnableBankingStep state={state} onSaved={(s) => { setState(s); toast(t('Enable Banking is set up')); next(); }} />
          </div>
        ) : null}

        {step === 'bank' ? (
          <div className="welcome-body">
            {!done.eb ? (
              <>
                <p>{t('Set up your Enable Banking application first: Munto connects to your bank through it.')}</p>
                <p>{rich(t('No Enable Banking? {import} instead, and carry on here later from Settings.', { import: <Link className="link-btn" href="/accounts?import=1">{t('Import your bank’s CSV export')}</Link> }))}</p>
              </>
            ) : done.bank && busy !== 'another' ? (
              <>
                <p className="setup-note"><Icon name="check" />{`${t('{banks} connected', { banks: state.banks.join(', ') })} · ${t('{n} transaction|{n} transactions', { n: state.transactions })}`}</p>
                <div><button className="btn btn-sm" type="button" onClick={() => setBusy('another')}><Icon name="bank" />{t('Connect another bank')}</button></div>
              </>
            ) : (
              <>
                <p>{t('Read-only access, approved at your bank, for up to 180 days. Munto brings in your transactions right after.')}</p>
                <LinkPanel embedded preselect="" linkedBanks={state.banks}
                  onClose={async () => { const s = await reload(); setBusy(null); if (s.banks.length) next(); }} />
              </>
            )}
          </div>
        ) : null}

        {step === 'pots' ? (
          <PotsStep pots={pots} marks={marks} changes={potChanges} onMark={mark} onUndo={() => setMarks({})}
            onCreated={() => { clearSuggestions(); loadPots(); }} />
        ) : null}

        {step === 'income' ? (
          <div className="welcome-body welcome-income">
            <p>{rich(t('Your month runs from payday to payday, so {left} is what you have until the next salary.', { left: <i>{t('Left')}</i> }))}</p>
            <MonthStart data={income} draft={incomeDraft.draft} change={incomeDraft.change} />
            <Expected data={income} draft={incomeDraft.draft} change={incomeDraft.change} />
            <p className="sub">{t('Which payments count as your salary: on the Income page, once your transactions are in.')}</p>
          </div>
        ) : null}

        {step === 'ai' ? (
          <div className="welcome-body">
            <AiStep onSaved={() => reload().then(next)} />
          </div>
        ) : null}

        {step === 'done' ? (
          <>
            <ul className="welcome-summary">
              <Summary ok label={t('Language')} value={LANGUAGES.find(([code]) => code === lang.language)?.[1]} />
              <Summary ok label={t('Country')} value={`${state.money.country ? t(countryName(state.money.country)) : t('Not chosen')} · ${t('amounts like {amount}', { amount: fmtMoney(123456, state.money.currency, state.money) })}`} />
              <Summary ok={done.eb} label="Enable Banking" value={done.eb ? t('Set up#done') : t('Not yet: under Settings')} />
              <Summary ok={done.bank} label={t('Bank')} value={done.bank ? `${state.banks.join(', ')} · ${t('{n} transaction|{n} transactions', { n: state.transactions })}` : t('Not yet: under Accounts')} />
              <Summary ok label={t('Month')} value={income.paydayFromDay === 0 ? t('Starts on the 1st') : t('Starts on payday, on or after day {day}', { day: income.paydayFromDay })} />
              {income.expectedMonthlyCents ? <Summary ok label={t('Expected income')} value={t('{amount} a month', { amount: fmtMoney(income.expectedMonthlyCents) })} /> : null}
              <Summary ok={state.ai} label={t('AI')} value={state.ai ? state.aiName : t('Off: rules and sorting by hand')} />
            </ul>
            <div className="welcome-actions">
              {state.uncategorised > 0 ? (
                <>
                  <button className="btn btn-ink" type="button" onClick={() => finish('/review')} disabled={!!busy}>{t('Sort {n} transaction|Sort {n} transactions', { n: state.uncategorised })}<Icon name="right" /></button>
                  <button className="btn" type="button" onClick={() => finish('/')} disabled={!!busy}>{t('See the Overview')}</button>
                </>
              ) : (
                <button className="btn btn-ink" type="button" onClick={() => finish('/')} disabled={!!busy}>{t('See the Overview')}<Icon name="right" /></button>
              )}
            </div>
          </>
        ) : null}

        {error ? <p className="link-error" role="alert">{error}</p> : null}
      </section>

      {step !== 'welcome' && step !== 'done' ? (
        <footer className="welcome-foot">
          <button className="btn btn-ghost" type="button" onClick={back} disabled={busy === 'income' || busy === 'pots' || busy === 'money' || busy === 'language'}><Icon name="left" />{t('Back')}</button>
          <span className="welcome-count">{t('Step {step} of {steps}', { step: at, steps: STEPS.length - 2 })}</span>
          {step === 'pots' ? (
            // Not `disabled` while it asks: the button keeps focus, so it gets it back when the summary closes.
            <button className="btn btn-ink" type="button" onClick={savePots} aria-disabled={busy === 'pots' || undefined}>{busy === 'pots' ? t('One moment…') : t('Next')}<Icon name="right" /></button>
          ) : step === 'language' ? (
            <button className="btn btn-ink" type="button" onClick={saveLanguage} disabled={busy === 'language'}>{busy === 'language' ? t('Saving…') : t('Next')}<Icon name="right" /></button>
          ) : step === 'money' ? (
            <button className="btn btn-ink" type="button" onClick={() => saveMoney()} disabled={busy === 'money'}>{busy === 'money' ? t('Saving…') : t('Next')}<Icon name="right" /></button>
          ) : step === 'income' ? (
            <button className="btn btn-ink" type="button" onClick={saveIncome} disabled={busy === 'income'}>{busy === 'income' ? t('Saving…') : t('Next')}<Icon name="right" /></button>
          ) : done[step] ? (
            <button className="btn btn-ink" type="button" onClick={next}>{t('Next')}<Icon name="right" /></button>
          ) : (
            <button className="btn btn-ghost" type="button" onClick={next}>{step === 'ai' ? t('Skip: no AI for now') : t('Skip for now')}</button>
          )}
        </footer>
      ) : null}
      {summary ? <SwitchesSummary impact={summary.impact} onCancel={() => setSummary(null)} onConfirm={() => makeSwitches(summary.changes)} /> : null}
      {moneyWarning ? <CurrencyWarning from={money.saved.currency} to={money.draft.currency} summary={money.convert}
        onCancel={() => setMoneyWarning(false)} onConfirm={() => saveMoney({ confirmed: true })} /> : null}
    </div>
  );
}

// Every pot with a switch, its payments and the payees it has most, and the form to make your own. A switch
// only marks the change: the row says so, and Next makes them all.
function PotsStep({ pots, marks, changes, onMark, onUndo, onCreated }) {
  const [creating, setCreating] = useState(false);
  const counts = pots?.some((p) => p.payments > 0); // no payments yet (the bank step was skipped): no counts
  return (
    <div className="welcome-body welcome-pots">
      <div className="welcome-pots-head">
        <p>{t('Every payment goes into a pot. Switch off the ones you won’t use, or make your own. You can change this later under Pots.')}</p>
        <button className="btn btn-sm" type="button" disabled={!pots} onClick={() => setCreating(true)}><Icon name="plus" />{t('New pot')}</button>
      </div>
      <p className="visually-hidden" role="status">{pots ? '' : t('Loading your pots…')}</p>
      {/* Loading: the list's shape, so nothing jumps when the pots arrive. */}
      {!pots ? <PotRowsSkeleton n={8} /> : (
        <ul className="pot-rows">
          {pots.map((p) => {
            const on = Object.hasOwn(marks, p.name) ? marks[p.name] : p.on;
            return (
              <PotRow key={p.name} pot={p} on={on} counts={counts} onSwitch={() => onMark(p)}
                lines={[{ text: p.payees?.length ? p.payees.map(tidy).join(', ') : null },
                  { text: on === p.on ? null : on ? t('Comes on when you press Next') : t('Goes off when you press Next'), strong: true }]} />
            );
          })}
        </ul>
      )}
      <p className="welcome-pots-marked" aria-live="polite">
        {changes.length ? <>{`${t('{n} change, made when you press Next.|{n} changes, made when you press Next.', { n: changes.length })} `}<button className="link-btn" type="button" onClick={onUndo}>{t('Undo')}</button></> : null}
      </p>
      {creating ? (
        <PotForm pot={null} names={pots.map((p) => p.name)} onClose={() => setCreating(false)} onSaved={onCreated}
          note={changes.length ? t('Counted with your pots as they are now. The switches you changed are made when you press Next.') : null} />
      ) : null}
    </div>
  );
}

function Summary({ ok, label, value }) {
  return (
    <li className={ok ? '' : 'is-todo'}>
      {ok ? <Icon name="check" /> : <span className="welcome-dash" aria-hidden="true">–</span>}
      <b>{label}</b>
      <span>{value}</span>
    </li>
  );
}
