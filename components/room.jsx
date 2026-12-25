'use client';
// "Free until payday", under the balance box: what's Left minus what already has somewhere to go before then
// (lib/spendable.js counts it, and the amount per day it shares with the Budget page). Only for the month that's
// running.
import { Fragment } from 'react';
import { Link } from './navigation.jsx';
import { fmtMoney, fmtPerDay, fmtShort } from '@/lib/format.js';
import { Money } from './ui.jsx';
import { t } from '@/lib/i18n.js';

export function Room({ room }) {
  const { next, days, overdue, waiting, known, left, free, perDay, limit, budget, due, dueCents, bills, likely, likelyBills, toSave, kept } = room;
  const short = known && free < 0;
  const late = next.payday && overdue;
  const title = !known ? (next.payday ? t('Until payday') : t('This month'))
    : late ? (short ? t('Short until your salary lands') : t('Free until your salary lands'))
    : next.payday ? (short ? t('Short until payday') : t('Free until payday'))
    : (short ? t('Short this month') : t('Free this month'));
  const toGo = t('{n} day to go|{n} days to go', { n: days });
  const when = late ? t('Payday was expected around {date}', { date: fmtShort(next.date) })
    : next.payday && !next.sure ? t('Payday maybe around {date} · {days}', { date: fmtShort(next.date), days: toGo })
    : next.payday ? t('Payday around {date} · {days}', { date: fmtShort(next.date), days: toGo })
    : toGo;

  // The first two by name; a weekly one is there once, with its first date. One that's late says so.
  const named = (list) => {
    const once = [...new Map([...list].reverse().map((d) => [d.id, d])).values()].reverse();
    return [
      ...once.slice(0, 2).map((d) => (d.late ? t('{name}, expected {date}', { name: d.name, date: fmtShort(d.date) }) : `${d.name} ${fmtShort(d.date)}`)),
      once.length > 2 ? `+${once.length - 2}` : null,
    ];
  };
  const fromFunds = dueCents - bills;
  const rows = [
    due.length ? {
      key: 'due', href: '/subscriptions', label: t('Still due'), cents: -bills, about: t('On your list, due before then'),
      names: [...named(due), fromFunds > 0 ? t('{amount} from funds', { amount: fmtMoney(fromFunds) }) : null].filter(Boolean),
    } : null,
    likely.length ? {
      key: 'likely', href: '/subscriptions#found-h', label: t('Likely due'), cents: -likelyBills,
      about: t('Looks recurring, not on your list yet'), names: named(likely).filter(Boolean),
    } : null,
    toSave > 0 ? { key: 'save', href: '/savings', label: t('Still to save'), cents: -toSave, about: t('What your plan hasn’t moved yet') } : null,
    kept !== 0 ? {
      key: 'kept', href: '/budget#funds', label: kept > 0 ? t('Kept in funds') : t('Paid from funds'), cents: -kept,
      about: kept > 0 ? t('Leftover your funds hold on to') : t('Spending your funds already covered'),
    } : null,
  ].filter(Boolean);
  // What the figure doesn't know about, so it never quietly says more than there is.
  const stopped = room.stopped.slice(0, 2).map((s) => `${s.name} (${fmtMoney(s.cents)})`).join(', ') + (room.stopped.length > 2 ? ` +${room.stopped.length - 2}` : '');
  const hints = !known ? [['/income', t('Set the income you expect')]] : [
    room.costs === 0 && !likely.length ? ['/subscriptions', t('Add your recurring costs to count what’s still due')] : null,
    room.undated > 0 ? ['/subscriptions', t('{n} recurring cost has no payment yet, so it isn’t counted|{n} recurring costs have no payments yet, so they aren’t counted', { n: room.undated })] : null,
    stopped ? ['/subscriptions', t('Not charged for a while, so not counted: {names}', { names: stopped })] : null,
  ].filter(Boolean);

  return (
    <section className={`room${short ? ' is-short' : ''}`} aria-labelledby="room-h">
      <div className="room-main">
        <h2 className="stamp" id="room-h">{title}</h2>
        {known || perDay ? (
          <p className="room-figure">
            {known ? <Money cents={Math.abs(free)} className={short ? 'is-over' : ''} /> : null}
            {perDay ? (
              <span>
                {t('about {amount} a day', { amount: fmtPerDay(perDay) })}
                {limit === 'budget' ? <>{' '}<Link href="/budget">{t('within your budget')}</Link></> : null}
              </span>
            ) : null}
          </p>
        ) : null}
        <p className="room-when">{when}{waiting ? ` · ${t('counting the income you expect')}` : ''}</p>
        {budget?.cents <= 0 ? (
          <p className="room-hint"><Link href="/budget">{budget.left < 0 ? t('{amount} over budget', { amount: fmtMoney(-budget.left) }) : t('Nothing left to spend in your budget')}</Link></p>
        ) : null}
      </div>
      <div className="room-rest">
        {/* The whole sum, so the figure can be checked: what it starts from, what comes off, what's left. */}
        {known || rows.length ? (
          <ul>
            {known ? (
              <li>
                <div><b>{t('Left')}</b><span>{t('Income − spent − saved, from the top of this page')}</span></div>
                <Money cents={left} spaced />
              </li>
            ) : null}
            {rows.map((r) => (
              <li key={r.key}>
                <Link href={r.href}>
                  <b>{r.label}</b><span>{r.about}</span>
                  {r.names?.length ? <span>{r.names.map((n, i) => <Fragment key={n}>{i ? ' · ' : ''}<span className="nowrap">{n}</span></Fragment>)}</span> : null}
                </Link>
                <Money cents={r.cents} sign spaced />
              </li>
            ))}
            {known ? <li className="room-total"><b>{title}</b><Money cents={free} spaced className={short ? 'is-over' : ''} /></li> : null}
          </ul>
        ) : null}
        {!rows.length && room.costs > 0 ? <p className="room-none">{t('Nothing on your list is due before then.')}</p> : null}
        {hints.map(([href, text]) => <p className="room-hint" key={text}><Link href={href}>{text}</Link></p>)}
      </div>
    </section>
  );
}
