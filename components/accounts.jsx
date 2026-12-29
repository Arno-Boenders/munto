'use client';
import { useEffect, useRef, useState } from 'react';
import { daysUntil, fmtDate, fmtIban, tidy } from '@/lib/format.js';
import { api, useApp } from './app.jsx';
import { Icon, Jar, Money, Swatch, SyncButton, rich } from './ui.jsx';
import { Skel } from './loading.jsx';
import { ImportPanel } from './importer.jsx';
import { t } from '@/lib/i18n.js';

const isCsv = (a) => a.uid.startsWith('csv-'); // imported from a CSV export (see src/csvimport.js)

export function Accounts({ accounts, connect = false, importing: startImport = false }) {
  const { config } = useApp();
  const linkedBanks = [...new Set(accounts.filter((a) => !a.uid.startsWith('sample-') && !isCsv(a)).map((a) => a.bank))];
  const [log, setLog] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [linking, setLinking] = useState(connect ? '' : null); // null, or the bank to preselect ('' for none)
  const [attempt, setAttempt] = useState(0); // a new number starts the panel over, also when it was still waiting for a bank
  const openLink = (bank) => { setImporting(null); setLinking(bank); setAttempt((n) => n + 1); };
  const [importing, setImporting] = useState(startImport ? {} : null); // null, or { preset } for an account imported before
  return (
    <div>
      <div className="page-head">
        <div><h1>Accounts</h1></div>
        <div className="sync-row">
          <button className="btn" type="button" onClick={() => openLink('')}><Icon name="bank" />Connect a bank</button>
          <button className="btn" type="button" onClick={() => { setLinking(null); setImporting({}); }}>Import a CSV</button>
          <SyncButton onOutput={setLog} onBusy={setSyncing} />
        </div>
      </div>
      {linking != null ? <LinkPanel key={attempt} preselect={linking} linkedBanks={linkedBanks} onClose={() => setLinking(null)} /> : null}
      {importing != null ? <ImportPanel key={importing.preset?.name ?? ''} preset={importing.preset} onClose={() => setImporting(null)} /> : null}
      {accounts.length ? (
        <div className="accounts">
          {accounts.map((a) => {
            const days = daysUntil(a.valid_until);
            const cls = days <= 0 ? 'is-expired' : days <= 14 ? 'is-warn' : '';
            const label = days <= 0 ? 'Bank access expired: renew it to keep syncing'
              : `Access until ${fmtDate(a.valid_until.slice(0, 10))}`;
            return (
              <section className="panel account" key={a.uid}>
                <div className="env-top">
                  <Swatch category="Savings & transfers" />
                  <div><div className="account-name">{tidy(a.name) || a.bank}</div><div className="sub">{[a.bank, a.iban ? fmtIban(a.iban) : null].filter(Boolean).join(' · ')}</div></div>
                </div>
                <div className="account-balance">{a.balance_cents == null ? '—' : <Money cents={a.balance_cents} currency={a.currency ?? undefined} />}</div>
                {a.balance_cents != null && a.currency && a.currency !== config.currency ? (
                  <p className="sub account-converted">{a.balance_home_cents == null ? 'No exchange rate for it yet' : <>{'≈ '}<Money cents={a.balance_home_cents} />{' at the latest ECB rate'}</>}</p>
                ) : null}
                {a.uncounted.length ? <Uncounted list={a.uncounted} /> : null}
                {a.saves ? <p className="sub account-saves">{t('Money you move here counts as Saved')}</p> : null}
                {isCsv(a) ? (
                  <CsvAccount a={a} onImport={() => { setLinking(null); setImporting({ preset: { name: tidy(a.name) || a.bank, bank: a.bank } }); }} />
                ) : (
                  <>
                    <div className={`consent ${cls}`.trim()}>
                      <div className="gauge"><span className="gauge-fill" style={{ '--w': `${Math.max(2, Math.min(100, (days / 180) * 100))}%` }} /></div>
                      <span>{label}</span>
                    </div>
                    <div className="account-meta">
                      <span>{a.last_synced ? `Last synced ${fmtDate(a.last_synced.slice(0, 10))}` : 'Not synced yet'}</span>
                    </div>
                    {!a.uid.startsWith('sample-') && days <= 14 ? ( // only once it's due
                      <div className="account-renew">
                        <button className="btn btn-sm btn-need" type="button" onClick={() => openLink(a.bank)}>
                          {days <= 0 ? 'Renew access' : `Renew: ${t('{n} day|{n} days', { n: days })} left`}
                        </button>
                      </div>
                    ) : null}
                  </>
                )}
              </section>
            );
          })}
        </div>
      ) : linking == null && importing == null ? (
        <div className="empty"><Jar fill={0} className="jar-empty" /><strong>No accounts linked yet</strong>Connect your bank to bring in your transactions, or import a CSV export from it.
          <div className="empty-actions">
            <button className="btn btn-ink" type="button" onClick={() => openLink('')}><Icon name="bank" />Connect a bank</button>
            <button className="btn" type="button" onClick={() => setImporting({})}>Import a CSV</button>
          </div></div>
      ) : null}
      {/* While it syncs, the log's place waits for it. */}
      {syncing ? <pre className="log skeleton" aria-hidden="true">{['70%', '45%', '60%', '35%'].map((w) => <Skel key={w} w={w} />)}</pre>
        : log != null ? <pre className="log">{log}</pre> : null}
    </div>
  );
}

// Transactions in another currency that aren't in your totals: waiting for the ECB's rate (the next sync
// fetches it), or in a currency the ECB has no rate for.
function Uncounted({ list }) {
  return (
    <ul className="account-uncounted">
      {list.map((u) => {
        const [are, them] = u.count === 1 ? ['isn’t', 'it'] : ['aren’t', 'them'];
        return (
          <li key={u.currency}>
            <b>{`${t('{n} transaction|{n} transactions', { n: u.count })} in ${u.currency}`}</b>
            {u.convertible
              ? ` ${are} counted yet: Munto converts ${them} once it has the European Central Bank’s rate for that day. The next sync tries again.`
              : ` ${are} counted: the European Central Bank has no rate for ${u.currency}.`}
          </li>
        );
      })}
    </ul>
  );
}

// An account imported from a CSV: no bank access to renew. A newer export goes in with Import again (only
// what's new is added); Remove takes the account and its transactions out, after a second click.
function CsvAccount({ a, onImport }) {
  const { toast, refresh } = useApp();
  const [sure, setSure] = useState(false);
  async function remove() {
    try {
      const { removed } = await api('/api/import/remove', { method: 'POST', body: { uid: a.uid } });
      toast(`${tidy(a.name) || a.bank} removed · ${t('{n} transaction|{n} transactions', { n: removed })}`);
      refresh();
    } catch (err) { toast(err.message); }
  }
  return (
    <>
      <div className="account-meta">
        <span>{`Imported from a CSV · ${t('{n} transaction|{n} transactions', { n: a.tx_count })}${a.last_synced ? ` · last import ${fmtDate(a.last_synced.slice(0, 10))}` : ''}`}</span>
      </div>
      <div className="account-renew">
        <button className="btn btn-sm" type="button" onClick={onImport}>Import again</button>
        {sure ? (
          <>
            <button className="btn btn-sm btn-ghost is-danger" type="button" onClick={remove}>{`Remove ${t('{n} transaction|{n} transactions', { n: a.tx_count })}`}</button>
            <button className="btn btn-sm btn-ghost" type="button" onClick={() => setSure(false)}>Keep</button>
          </>
        ) : <button className="btn btn-sm btn-ghost" type="button" onClick={() => setSure(true)}>Remove</button>}
      </div>
    </>
  );
}

// Connect or renew a bank: pick it, approve access at your bank, and come back. In the desktop app the bank
// opens in an app window and the app notices by itself when you're done; in a browser it opens in a new tab,
// and you can paste the address you end up on if it doesn't come back on its own.
// The bank's login page, from Enable Banking: opened only when it really is an https page (never
// javascript: or another scheme). In the desktop app it opens in the app's own login window: one per link,
// each with a name of its own. A shared name would load the bank page into whatever window still had it (the control
// panel, often behind Munto's own), so nothing seemed to open. It's brought to the front, also when opened again.
// The name is a plain number: the opened page can read it, so it's never the link's secret state. In a browser,
// noopener keeps the bank's tab from steering Munto's.
function openBankPage(url, inApp, n) {
  try { if (new URL(url).protocol !== 'https:') return; } catch { return; }
  if (inApp) window.open(url, `munto-bank-${n}`)?.focus();
  else window.open(url, '_blank', 'noopener');
}

// embedded: inside the setup guide, which has its own heading and Back button.
export function LinkPanel({ preselect, linkedBanks, onClose, embedded = false }) {
  const { toast, refresh } = useApp();
  const [banks, setBanks] = useState(null);
  const [appId, setAppId] = useState(null);
  const [bank, setBank] = useState(preselect);
  const [step, setStep] = useState('choose'); // choose | prepare | waiting | syncing
  const [link, setLink] = useState(null); // { state, url }
  const [pasted, setPasted] = useState('');
  const [error, setError] = useState(null);
  const inApp = typeof navigator !== 'undefined' && /Electron/.test(navigator.userAgent);
  const poll = useRef(null);
  const gone = useRef(false); // the panel was closed or started over: a sync that ends later leaves the new one alone
  const windowNo = useRef(0); // which bank window: a new one per link

  useEffect(() => {
    gone.current = false;
    api('/api/link/banks').then((r) => { setBanks(r.banks); setAppId(r.app); }).catch((err) => setError(err.message));
    return () => { gone.current = true; clearInterval(poll.current); };
  }, []);
  useEffect(() => { setBank(preselect); }, [preselect]);

  async function done(result) {
    clearInterval(poll.current);
    setStep('syncing');
    const n = result.accounts?.length ?? 0;
    toast(`${t('{bank} connected', { bank: result.bank })} · ${result.accounts?.some((a) => a.renewed) ? t('{n} account renewed|{n} accounts renewed', { n }) : t('{n} account|{n} accounts', { n })} · ${t('syncing…')}`);
    const sync = await api('/api/sync', { method: 'POST' }).catch((err) => ({ ok: false, output: err.message }));
    toast(sync.ok ? t('{bank} is up to date', { bank: result.bank }) : t('Connected, but the sync failed: try Sync now'));
    refresh();
    if (!gone.current) onClose();
  }

  async function start() {
    setError(null);
    try {
      const r = await api('/api/link/start', { method: 'POST', body: { bank, browser: !inApp } });
      if (gone.current) return;
      setLink(r);
      setStep('waiting');
      windowNo.current = Date.now();
      openBankPage(r.url, inApp, windowNo.current);
      clearInterval(poll.current);
      poll.current = setInterval(async () => {
        const s = await api(`/api/link/status?state=${encodeURIComponent(r.state)}`).catch(() => null);
        if (s?.status === 'done') done({ bank: s.bank, accounts: s.accounts });
        if (s?.status === 'error') { clearInterval(poll.current); failed(s.error); }
      }, 2000);
    } catch (err) { setError(err.message); }
  }

  async function finishPasted() {
    setError(null);
    try { done(await api('/api/link/finish', { method: 'POST', body: { callbackUrl: pasted } })); } catch (err) { failed(err.message); }
  }
  // No accounts shared: in restricted mode the account has to be linked in the control panel first (the message
  // names its address in every language).
  function failed(message) {
    if (/enablebanking\.com\/cp/i.test(message)) { setError(null); setStep('prepare'); setRetry(true); return; }
    setError(message);
    setStep('choose');
  }
  const [retry, setRetry] = useState(false);
  // A bank you haven't connected before: first the control panel checklist. Renewing goes straight on.
  const go = () => (linkedBanks.includes(bank) || step === 'prepare' ? start() : (setError(null), setStep('prepare')));

  return (
    <section className={embedded ? 'link-panel is-embedded' : 'panel link-panel'} aria-labelledby={embedded ? undefined : 'link-h'} aria-label={embedded ? t('Connect a bank') : undefined}>
      {embedded ? null : (
        <div className="panel-head">
          <h2 id="link-h">{preselect ? t('Renew {bank}', { bank: preselect }) : t('Connect a bank')}</h2>
          <button className="btn btn-ghost btn-sm" type="button" onClick={() => { clearInterval(poll.current); onClose(); }}>{t('Cancel')}</button>
        </div>
      )}
      {step === 'choose' ? (
        <div className="link-step">
          {embedded ? null : <p className="sub">{t('Read-only access, approved at your bank, for up to 180 days.')}</p>}
          <div className="link-row">
            <label className="field">
              <span>{t('Bank')}</span>
              <select value={bank} onChange={(e) => setBank(e.target.value)} disabled={!banks}>
                <option value="">{banks ? t('Choose your bank…') : t('Loading the banks…')}</option>
                {(banks ?? []).map((b) => <option key={b.name} value={b.name}>{`${b.name}${b.beta ? ' (beta)' : ''}`}</option>)}
              </select>
            </label>
            <button className="btn btn-ink" type="button" onClick={go} disabled={!bank}><Icon name="bank" />{linkedBanks.includes(bank) || !bank ? t('Go to {bank}', { bank: bank || t('your bank') }) : t('Next')}</button>
          </div>
        </div>
      ) : step === 'prepare' ? (
        <ControlPanelSteps bank={bank} appId={appId} retry={retry} inApp={inApp} onReady={start} onBack={() => { setRetry(false); setStep('choose'); }} />
      ) : step === 'waiting' ? (
        <div className="link-step">
          <p><b>{inApp ? t('Approve access in the window that opened.') : t('Approve access in the new tab.')}</b>{' '}
            {inApp ? t('Munto notices by itself when you’re done.') : t('Come back here afterwards: it notices by itself.')}</p>
          {!inApp ? (
            <div className="link-paste">
              <p className="sub">{rich(t('If it doesn’t: after approving, your browser ends up on {url}, maybe with an error page. Copy that whole address and paste it here.', { url: <code>{link?.redirectUrl}</code> }))}</p>
              <div className="link-row">
                <input type="text" value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="https://localhost:3443/callback?code=…" aria-label={t('The address your browser ended up on')} />
                <button className="btn" type="button" onClick={finishPasted} disabled={!pasted.trim()}>{t('Connect')}</button>
              </div>
            </div>
          ) : null}
          <p className="sub"><button className="link-btn" type="button" onClick={() => openBankPage(link.url, inApp, windowNo.current)}>{t('Open the bank page again')}</button>{' · '}
            <button className="link-btn" type="button" onClick={() => { clearInterval(poll.current); setError(null); setStep('choose'); }}>{t('Choose another bank')}</button></p>
        </div>
      ) : (
        <p className="link-step"><b>{t('Connected.')}</b>{` ${t('Bringing in your transactions…')}`}</p>
      )}
      {error ? <p className="link-error" role="alert">{error}</p> : null}
    </section>
  );
}

// Enable Banking's free tier (restricted mode) only shares accounts you also linked to your application in its
// control panel. The app can't check or do that for you, so: what to do there, and a button that opens it
// (in the desktop app in an app window, in a browser in a new tab).
const CONTROL_PANEL = 'https://enablebanking.com/cp';
function ControlPanelSteps({ bank, appId, retry, inApp, onReady, onBack }) {
  return (
    <div className="link-step">
      <p><b>{retry ? t('{bank} didn’t share any accounts yet.', { bank }) : t('First, once: add {bank} to your Enable Banking application.', { bank })}</b>{' '}
        {t('Munto uses Enable Banking’s free tier for your own accounts. In that tier, an account only comes through after you’ve linked it to your application in Enable Banking’s control panel too.')}</p>
      <ol className="link-steps">
        <li>{rich(t('{open} and sign in to your Enable Banking account.', { open: <b>{t('Open the control panel')}</b> }))}
          {` ${inApp ? t('It opens in a window of Munto. (If Enable Banking emails you a sign-in link, that opens in your browser: carry on there.)') : t('It opens in a new tab.')}`}</li>
        <li>{rich(appId ? t('Go to {apps} and open your application (its ID ends in {id}).', { apps: <b>API applications</b>, id: <code>{appId}</code> })
          : t('Go to {apps} and open your application.', { apps: <b>API applications</b> }))}</li>
        <li>{rich(t('Find where you {link} to it (something like {example}). Pick {country} and {bank}, then approve at your bank, the same way you would here.', {
          link: <b>{t('link your own accounts')}</b>, example: <i>Link accounts</i>, country: <b>{t('Belgium')}</b>, bank: <b>{bank}</b> }))}</li>
        <li>{rich(t('Come back here and click {button}.', { button: <b>{t('Go to {bank}', { bank })}</b> }))}</li>
      </ol>
      <div className="link-row">
        <button className="btn" type="button" onClick={() => (inApp ? window.open(CONTROL_PANEL, 'munto-control-panel')?.focus() : window.open(CONTROL_PANEL, '_blank', 'noopener'))}>{t('Open the control panel')}</button>
        <button className="btn btn-ink" type="button" onClick={onReady}><Icon name="bank" />{retry ? t('Try {bank} again', { bank }) : t('I’ve done this · go to {bank}', { bank })}</button>
        {!retry ? <button className="btn btn-ghost" type="button" onClick={onReady}>{t('It’s already linked')}</button> : null}
        <button className="btn btn-ghost" type="button" onClick={onBack}>{t('Choose another bank')}</button>
      </div>
    </div>
  );
}
