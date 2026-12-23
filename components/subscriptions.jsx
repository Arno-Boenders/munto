'use client';
import { useEffect, useState } from 'react';
import { Link } from './navigation.jsx';
import { amountText, currencySign, fmtDate, fmtMoney, fmtShort, isRuleText, parseAmount, tidy, txLink } from '@/lib/format.js';
import { api, useApp } from './app.jsx';
import { CategoryChip, Icon, Jar, Money, Segmented, Swatch } from './ui.jsx';
import { language, msg, t } from '@/lib/i18n.js';

const EVERY = [['week', msg('Week')], ['month', msg('Month')], ['quarter', msg('Quarter')], ['year', msg('Year')]];
const EVERY_LABEL = { week: msg('weekly'), month: msg('monthly'), quarter: msg('every 3 months'), year: msg('yearly') };
const A_TIME = { week: msg('a week'), month: msg('a month'), quarter: msg('a quarter'), year: msg('a year') };
const toText = (c) => amountText(c);
const blank = { id: null, name: '', amount: '', every: 'month', match: '', category: '', byAmount: false, day: '' };
// A day of the month as you'd say it: "the 5th", "de 5e", "le 5".
const ordinal = (d) => (language() === 'nl' ? `${d}e` : language() === 'fr' ? (d === 1 ? '1er' : String(d)) : `${d}${d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th'}`);
const usesDay = (every) => every === 'month' || every === 'quarter';

export function Subscriptions({ data }) {
  const [editing, setEditing] = useState(null); // a form draft, or null
  const startNew = (from = {}) => setEditing({ ...blank, ...from, id: null, amount: toText(from.amountCents), byAmount: !!from.byAmount, day: from.day ? String(from.day) : '' });
  const { toast, refresh } = useApp();
  async function notOne(x) {
    try { await api('/api/insights/status', { method: 'POST', body: { id: x.id, status: 'hidden' } }); toast(t('{name} won’t be suggested again', { name: x.name })); refresh(); } catch (err) { toast(err.message); }
  }
  const startEdit = (s) => setEditing({ id: s.id, name: s.name, amount: toText(s.amountCents), every: s.every, match: s.match ?? '', category: s.category ?? '', byAmount: !!s.byAmount, day: s.day ? String(s.day) : '' });

  return (
    <div>
      <div className="page-head">
        <h1>{t('Recurring costs')}</h1>
        {!editing ? <button className="btn btn-ink" type="button" onClick={() => startNew()}><Icon name="plus" />{t('Add a cost')}</button> : null}
      </div>

      {/* Without costs these would only say zero. */}
      {data.list.length ? (
        <div className="subs-top">
          <article className="tile">
            <div className="tile-head"><span className="stamp">{t('A month')}</span><span className="tile-target">{t('{n} cost|{n} costs', { n: data.list.length })}</span></div>
            <div className="tile-num"><Money cents={data.monthlyCents} /></div>
            <p className="tile-status">{t('yearly ones spread over 12 months')}</p>
          </article>
          <article className="tile">
            <div className="tile-head"><span className="stamp">{t('A year')}</span></div>
            <div className="tile-num"><Money cents={data.yearlyCents} /></div>
          </article>
          <article className="tile subs-upcoming">
            <div className="tile-head">
              <span className="stamp">{data.nextPayday.payday ? t('Still due before payday') : t('Still due this month')}</span>
              <span className="tile-target">{data.nextPayday.date > data.today ? t('until about {date}', { date: fmtShort(data.nextPayday.date) }) : t('payday is late')}</span>
            </div>
            {data.upcoming.length ? (
              <>
                <ul>
                  {data.upcoming.map((d) => <li key={`${d.id}:${d.date}`}><span>{fmtShort(d.date)}</span><b>{d.name}</b><Money cents={d.cents} /></li>)}
                </ul>
                {data.upcoming.length > 1 ? <p className="subs-upcoming-sum"><span>{t('Together')}</span><Money cents={data.upcoming.reduce((sum, d) => sum + d.cents, 0)} /></p> : null}
              </>
            ) : <p className="tile-status">{t('Nothing on your list is due before then.')}</p>}
          </article>
        </div>
      ) : null}

      {editing ? <Form draft={editing} setDraft={setEditing} onDone={() => setEditing(null)} /> : null}

      {data.list.length ? (
        <section className="panel" aria-labelledby="subs-h">
          <div className="panel-head"><h2 id="subs-h">{t('Your recurring costs')}</h2></div>
          <ul className="subs-list">
            {data.list.map((s) => <Row key={s.id} s={s} onEdit={() => startEdit(s)} />)}
          </ul>
        </section>
      ) : !editing ? (
        <div className="empty"><Jar fill={0} className="jar-empty" /><strong>{t('No recurring costs yet')}</strong>
          {data.suggestions.length ? t('Add the ones you pay for, or pick one found in your payments below.') : t('Add the ones you pay for, like the rent or a streaming service.')}</div>
      ) : null}

      {data.suggestions.length ? (
        <section className="panel" aria-labelledby="found-h" style={{ marginTop: 18 }}>
          <div className="panel-head"><h2 id="found-h">{t('Found in your payments')}</h2></div>
          <ul className="subs-found">
            {data.suggestions.map((x) => (
              <li key={`${x.match}:${x.byAmount ? x.amountCents : ''}`}>
                <Swatch category={x.category ?? 'Subscriptions'} size="sm" />
                <div><b>{x.name}</b><span className="sub">{`${fmtMoney(x.amountCents)} ${t(EVERY_LABEL[x.every])}${x.day ? `, ${t('around the {day}', { day: ordinal(x.day) })}` : ''} · ${t('last {date}', { date: fmtDate(x.lastDate) })}`}</span></div>
                <div className="subs-found-actions">
                  <button className="btn btn-sm btn-ghost" type="button" onClick={() => notOne(x)}>{t('Not recurring')}</button>
                  <button className="btn btn-sm" type="button" onClick={() => startNew(x)}>{t('Add')}</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Row({ s, onEdit }) {
  const { toast, refresh } = useApp();
  async function remove() {
    if (!confirm(t('Remove {name} from your recurring costs?', { name: s.name }))) return;
    try { await api(`/api/subscriptions/${s.id}`, { method: 'DELETE', body: {} }); toast(t('{name} removed', { name: s.name })); refresh(); } catch (err) { toast(err.message); }
  }
  async function useNewPrice() {
    try {
      await api('/api/subscriptions', { method: 'POST', body: { ...s, amountCents: s.lastCents } });
      toast(t('{name} is now {amount}', { name: s.name, amount: fmtMoney(s.lastCents) })); refresh();
    } catch (err) { toast(err.message); }
  }
  async function keepAmount() {
    try {
      await api('/api/subscriptions', { method: 'POST', body: { ...s, byAmount: true, day: s.mixed.day } });
      toast(t('{name} now links only its own payments', { name: s.name })); refresh();
    } catch (err) { toast(err.message); }
  }
  const status = !s.match ? { tone: 'muted', text: t('Not linked to payments yet') }
    : !s.lastDate ? { tone: 'over', text: t('No payments found with “{text}”', { text: s.match }) }
    : s.late ? { tone: 'over', text: t('Not charged since {date}: cancelled, or paid another way?', { date: fmtDate(s.lastDate) }) }
    : { tone: 'ok', text: t('Last charged {last} · next around {next}', { last: fmtDate(s.lastDate), next: fmtDate(s.nextDate) }) };
  return (
    <li className="subs-row">
      <Swatch category={s.category ?? 'Subscriptions'} size="sm" />
      <div className="subs-main">
        <div className="subs-name"><b>{s.name}</b></div>
        <p className={`subs-status is-${status.tone}`}>{status.text}</p>
        {s.mixed ? (
          <p className="subs-status is-need">
            {t('“{text}” links {n} payments from {low} to {high}, so it’s probably more than {name}.', { text: s.match, n: s.mixed.count, low: fmtMoney(s.mixed.low), high: fmtMoney(s.mixed.high), name: s.name })}{' '}
            <button className="link-btn" type="button" onClick={keepAmount}>
              {s.mixed.day ? t('Only link payments of {amount} around the {day}', { amount: fmtMoney(s.amountCents), day: ordinal(s.mixed.day) })
                : t('Only link payments of {amount}', { amount: fmtMoney(s.amountCents) })}
            </button>
          </p>
        ) : s.priceChanged && !s.late ? (
          <p className="subs-status is-over">
            {t('The last charge was {last}, not the {amount} you entered.', { last: fmtMoney(s.lastCents), amount: fmtMoney(s.amountCents) })}{' '}
            <button className="link-btn" type="button" onClick={useNewPrice}>{t('Use {amount}', { amount: fmtMoney(s.lastCents) })}</button>
          </p>
        ) : null}
        <div className="subs-actions">
          <button className="link-btn" type="button" onClick={onEdit}>{t('Edit')}</button>
          {s.match ? <Link className="link-btn" href={txLink({ q: s.match, direction: 'out' })}>{t('See transactions')}</Link> : null}
          <button className="link-btn is-danger" type="button" onClick={remove}>{t('Remove')}</button>
        </div>
      </div>
      <div className="subs-amounts">
        <b><Money cents={s.amountCents} /></b>
        <span>{t(A_TIME[s.every])}</span>
      </div>
    </li>
  );
}

// Add or edit: name, price and interval, and the payments it belongs to (searched as you type).
function Form({ draft, setDraft, onDone }) {
  const { toast, refresh } = useApp();
  const [results, setResults] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const q = draft.match.trim();
  useEffect(() => {
    if (q.length < 2) { setResults([]); return undefined; }
    const timer = setTimeout(() => {
      api(`/api/subscriptions/search?q=${encodeURIComponent(q)}`).then((r) => setResults(r.results)).catch(() => setResults([]));
    }, 200);
    return () => clearTimeout(timer);
  }, [q]);

  // Which payments it would link, as you fill it in.
  const amountNow = parseAmount(draft.amount);
  const day = Number(draft.day) || null;
  const [preview, setPreview] = useState(null);
  useEffect(() => {
    if (!isRuleText(q)) { setPreview(null); return undefined; }
    const params = new URLSearchParams({ id: draft.id ?? '', match: q, every: draft.every, amountCents: String(amountNow ?? 0), byAmount: draft.byAmount ? '1' : '', day: draft.byAmount && day ? String(day) : '' });
    const timer = setTimeout(() => {
      api(`/api/subscriptions/preview?${params}`).then(setPreview).catch(() => setPreview(null));
    }, 250);
    return () => clearTimeout(timer);
  }, [q, draft.id, draft.every, amountNow, draft.byAmount, day]);
  const picked = results.find((r) => r.match === draft.match) ?? results.find((r) => r.varied && r.match.includes(q.toLowerCase()));

  async function save(e) {
    e.preventDefault();
    const amountCents = parseAmount(draft.amount);
    if (!draft.name.trim()) { setError(t('Give it a name, like Rent')); return; }
    if (!(amountCents > 0)) { setError(t('Type what it costs, like {example}', { example: amountText(1099) })); return; }
    setBusy(true); setError(null);
    try {
      await api('/api/subscriptions', { method: 'POST', body: { id: draft.id, name: draft.name, amountCents, every: draft.every, match: draft.match, category: draft.category || null,
        byAmount: draft.byAmount, day: draft.byAmount && usesDay(draft.every) && day ? day : null } });
      toast(draft.id ? t('{name} updated', { name: draft.name }) : t('{name} added', { name: draft.name }));
      onDone();
      refresh();
    } catch (err) { setError(err.message); }
    setBusy(false);
  }

  const amount = parseAmount(draft.amount);
  const perYear = { week: 52, month: 12, quarter: 4, year: 1 }[draft.every];
  return (
    <section className="panel subs-form" aria-labelledby="form-h">
      <div className="panel-head"><h2 id="form-h">{draft.id ? t('Edit {name}', { name: draft.name }) : t('Add a recurring cost')}</h2></div>
      <form onSubmit={save}>
        <div className="subs-fields">
          <label className="field-col"><span>{t('Name')}</span>
            <input type="text" placeholder={t('Rent')} value={draft.name} onChange={(e) => set({ name: e.target.value })} autoFocus /></label>
          <label className="field-col"><span>{t('Price')}</span>
            <span className="money-input"><span aria-hidden="true">{currencySign()}</span>
              <input type="text" inputMode="decimal" placeholder={amountText(1099)} value={draft.amount} onChange={(e) => set({ amount: e.target.value })} aria-label={t('Price')} /></span></label>
          <div className="field-col"><span>{t('Charged every')}</span>
            <Segmented label={t('Charged every')} options={EVERY.map(([k, label]) => [k, t(label)])} value={draft.every} onChange={(every) => set({ every })} /></div>
          <div className="field-col"><span>{t('Pot')}</span>
            <CategoryChip label={t('Pot')} value={draft.category} onChange={(category) => set({ category })} placeholder={t('Choose…')} includeNone={false} /></div>
        </div>
        {amount > 0 ? (
          <p className="sub subs-calc">{t('That’s {month} a month, {year} a year.', { month: fmtMoney(Math.round((amount * perYear) / 12)), year: fmtMoney(amount * perYear) })}</p>
        ) : null}

        <label className="field-col subs-link"><span>{t('Linked payments: text that appears in them')}</span>
          <input type="search" placeholder={t('e.g. spotify')} value={draft.match} onChange={(e) => set({ match: e.target.value })} /></label>
        {results.length ? (
          <ul className="subs-results" aria-label={t('Payments that match')}>
            {results.map((r) => (
              <li key={r.key}>
                <button type="button" className={draft.match === r.match ? 'is-picked' : ''}
                  onClick={() => set({ match: r.match, name: draft.name || r.name, amount: draft.amount || toText(r.lastCents), category: draft.category || r.category || '' })}>
                  <b>{tidy(r.key)}</b>
                  <span>{`${t('{n} payment|{n} payments', { n: r.count })} · ${t('last {amount} on {date}', { amount: fmtMoney(r.lastCents), date: fmtShort(r.lastDate) })}`}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : q.length >= 2 ? <p className="sub">{t('No payments contain “{text}”.', { text: q })}</p> : null}

        {picked?.varied && picked.amounts.length ? (
          <div className="subs-amounts-pick">
            <p className="sub">{t('{name} pays for many different things. Which amount is it?', { name: tidy(picked.key) })}</p>
            <ul>
              {picked.amounts.map((a) => (
                <li key={a.cents}>
                  <button type="button" className={draft.byAmount && amountNow === a.cents ? 'is-picked' : ''}
                    onClick={() => set({ amount: toText(a.cents), byAmount: true, day: String(a.day), every: draft.every === 'week' ? 'month' : draft.every })}>
                    <b>{fmtMoney(a.cents)}</b><span>{`${a.count}× · ${t('around the {day}', { day: ordinal(a.day) })}`}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {isRuleText(q) ? (
          <div className="subs-narrow">
            <label className="check">
              <input type="checkbox" checked={draft.byAmount} onChange={(e) => set({ byAmount: e.target.checked })} />
              <span>{amountNow > 0 ? t('Only payments of about {amount}', { amount: fmtMoney(amountNow) }) : t('Only payments of about this price')}</span>
            </label>
            {draft.byAmount && usesDay(draft.every) ? (
              <label className="subs-day">
                <span>{t('around day')}</span>
                <input type="text" inputMode="numeric" placeholder={t('any')} value={draft.day} onChange={(e) => set({ day: e.target.value.replace(/\D/g, '').slice(0, 2) })} aria-label={t('Day of the month it’s charged')} />
                <span>{t('of the month')}</span>
              </label>
            ) : null}
          </div>
        ) : null}
        {preview ? (
          <p className={`sub subs-preview${preview.count ? '' : ' is-empty'}`}>
            {preview.count
              ? <>{t('Links {n} payment:|Links {n} payments:', { n: preview.count })}{' '}{preview.charges.map((c) => `${fmtShort(c.date)} ${fmtMoney(c.cents)}`).join(' · ')}{preview.count > preview.charges.length ? ' …' : ''}</>
              : t('No payments match yet. Check the amount or the day.')}
          </p>
        ) : null}

        {error ? <div className="error-text" role="alert">{error}</div> : null}
        <div className="inline-form">
          <button className={`btn btn-ink${busy ? ' is-busy' : ''}`} type="submit" disabled={busy}><Icon name="check" />{draft.id ? t('Save changes') : t('Add cost')}</button>
          <button className="btn btn-ghost" type="button" onClick={onDone}>{t('Cancel')}</button>
        </div>
      </form>
    </section>
  );
}
