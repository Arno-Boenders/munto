'use client';
import { useState } from 'react';
import { Link } from './navigation.jsx';
import { look } from '@/lib/look.js';
import { fmtDate, fmtMoney, fmtMonth, fmtNumber, fmtPeriod, fmtWhole, signed, tidy, txLink } from '@/lib/format.js';
import { api, useApp } from './app.jsx';
import { Icon, Jar, Money, MonthStepper, PotJar, Swatch, SyncButton, rich, useGrown } from './ui.jsx';
import { LookBackPrompt } from './lookback.jsx';
import { PotForm } from './pots.jsx';
import { Room } from './room.jsx';
import { t } from '@/lib/i18n.js';

// The month at a glance: what's left, what needs you, and the pots. Charts and lists live under Trends.
export function Overview({ data, room, unsorted, lookback }) {
  const { config, router, toast, refresh, clearSuggestions } = useApp();
  const grown = useGrown();
  const [creating, setCreating] = useState(false);
  if (!data.month) return <EmptyState />;
  const { totals, previousTotals } = data;
  const pots = data.pots.filter((e) => e.net > 0 || e.back > 0 || e.budget > 0);
  const budgeted = pots.filter((e) => e.budget != null && e.category);

  return (
    <div>
      <div className="page-head">
        <div className="page-head-left">
          <h1>{t('Overview')}</h1>
          <MonthStepper months={data.months} month={data.month} onPick={(m) => router.push(`/?month=${m}`)} />
          <span className="sub">{fmtPeriod(data.period)}</span>
        </div>
        <div className="sync-row">
          <span className="sub">{data.lastSynced ? t('Synced {date}', { date: fmtDate(data.lastSynced.slice(0, 10)).replaceAll(' ', '\u00a0') }) : t('Not synced yet')}</span>
          <SyncButton small />
        </div>
      </div>

      <div className="overview">
        <div className="balance">
          <section className="ledger" aria-label={t('This month')}>
            <Equation data={data} waiting={!!room?.waiting} totals={totals} previousTotals={previousTotals} transferCategory={config.transferCategory} trends={config.features.trends} />
            {data.uncounted > 0 ? ( // in another currency, without an exchange rate yet: Accounts says which
              <p className="sub">
                {t('{n} transaction in another currency isn’t in these totals yet.|{n} transactions in another currency aren’t in these totals yet.', { n: data.uncounted })}{' '}
                <Link href="/accounts">{t('See Accounts')}</Link>
              </p>
            ) : null}
          </section>
          {room ? <Room room={room} /> : null}
        </div>

        {unsorted > 0 || data.accessEnding.length || (data.isCurrent && lookback && !lookback.done) ? (
          <div className="todo">
            {data.accessEnding.map((a) => ( // from a week before a bank's access ends: renew it or syncing stops
              <Link key={a.bank} className="todo-unsorted" href="/accounts">
                <b>{a.title}</b>
                <span className="btn btn-need btn-sm">{t('Renew')}</span>
              </Link>
            ))}
            {unsorted > 0 ? (
              <Link className="todo-unsorted" href="/review">
                <b>{t('{n} transaction not in a pot yet|{n} transactions not in a pot yet', { n: unsorted })}</b>
                <span className="btn btn-need btn-sm">{t('Sort them')}</span>
              </Link>
            ) : null}
            {data.isCurrent ? <LookBackPrompt lb={lookback} /> : null}
          </div>
        ) : null}

        <section className="section sec-env" aria-labelledby="env-h">
          <div className="section-head">
            <div className="section-head-left">
              <h2 id="env-h">{t('Pots')}</h2>
              <button className="link-btn" type="button" onClick={() => setCreating(true)}>{`+ ${t('New pot')}`}</button>
            </div>
            <p className="sub">{budgeted.length
              ? rich(t('{spent} of {budget} used', {
                spent: fmtMoney(budgeted.reduce((sum, e) => sum + Math.max(0, e.net), 0)),
                budget: <Link href="/budget">{t('{amount} budget', { amount: fmtMoney(budgeted.reduce((sum, e) => sum + e.budget, 0)) })}</Link>,
              }))
              : <Link href="/budget">{t('Set a budget')}</Link>}</p>
          </div>
          {pots.length
            ? <PotGrid items={pots} render={(e, focus) => <PotCard key={e.category ?? ''} e={e} month={data.month} grown={grown} focus={focus} />} keyOf={(e) => e.category ?? ''} />
            : <p className="sub">{t('No spending this month yet.')}</p>}
        </section>

        {config.features.savings && data.savings.length ? (
          <section className="section sec-save" aria-labelledby="save-h">
            <div className="section-head">
              <h2 id="save-h">{t('Savings')}</h2>
              <p className="sub"><Link href="/savings">{t('Savings plan')}</Link></p>
            </div>
            <PotGrid items={data.savings} render={(p, focus) => <SavingsCard key={p.key} p={p} twin={data.savings.some((o) => o !== p && o.who === p.who)} month={data.month} grown={grown} focus={focus} />} keyOf={(p) => p.key} />
          </section>
        ) : null}
      </div>

      {/* Only making one here: a new pot shows on the Overview once it has payments, and the rest is under Pots. */}
      {creating ? (
        <PotForm pot={null} names={config.categories} onClose={() => setCreating(false)}
          onSaved={() => { clearSuggestions(); refresh(); }}
          onCreated={(name, moves) => toast(
            moves ? t('{pot} is a pot now · {n} payment sorted into it|{pot} is a pot now · {n} payments sorted into it', { pot: name, n: moves })
              : t('{pot} is a pot now · it shows here once it has payments', { pot: name }),
            { label: t('Open Pots'), run: () => router.push('/pots') },
          )} />
      ) : null}
    </div>
  );
}

function Equation({ data, waiting, totals, previousTotals, transferCategory, trends }) {
  const paidBack = t('after {amount} paid back', { amount: fmtMoney(totals.paidBack) });
  const spentNote = totals.paidBack <= 0 ? null : trends ? <Link href={`/trends?month=${data.month}#paid-back`}>{paidBack}</Link> : paidBack;
  const leftNote = previousTotals ? t('{month}: {amount}', { month: fmtMonth(previousTotals.month, 'long').split(' ')[0], amount: signed(previousTotals.left) }) : '';
  const savedLink = txLink({ month: data.month, category: transferCategory });
  const savedNote = totals.saved < 0 ? <Link href={savedLink}>{t('taken out of savings')}</Link>
    : totals.saved > 0 ? <Link href={savedLink}>{t('to savings')}</Link> : null;
  // Before the salary lands (`waiting`), expected income fills in, so Left says what the month will look like.
  const incomeCents = waiting ? data.expectedIncome : totals.income;
  const left = incomeCents - totals.spent - totals.saved;
  // A month that's over: what the funds kept of it (or paid) is part of Left, but wasn't free. In the running
  // month that's in the card below.
  const kept = data.isCurrent ? null : totals.kept;
  const incomeNote = waiting ? <Link href="/income">{t('expected, not in yet')}</Link>
    : data.incomeFrom.length
      ? tidy(data.incomeFrom[0].who) + (data.incomeFrom.length > 1 ? ` +${data.incomeFrom.length - 1}` : '')
      : null;
  // The ledger line: Income − Spent − Saved = Left, which reconciles exactly.
  return (
    <div className="equation" role="group" aria-label={t('Income minus spent minus saved equals left')}>
      <div className="eq-term"><span className="stamp">{t('Income')}</span><span className={`eq-value${waiting ? ' is-expected' : ''}`}><Money cents={incomeCents} /></span><span className="eq-note">{incomeNote}</span></div>
      <span className="eq-op" aria-hidden="true">−</span>
      <div className="eq-term"><span className="stamp">{t('Spent')}</span><span className="eq-value"><Money cents={totals.spent} /></span><span className="eq-note">{spentNote}</span></div>
      <span className="eq-op" aria-hidden="true">−</span>
      <div className="eq-term"><span className="stamp">{t('Saved')}</span><span className="eq-value"><Money cents={totals.saved} /></span><span className="eq-note">{savedNote}</span></div>
      <span className="eq-op eq-op-result" aria-hidden="true">=</span>
      <div className="eq-term eq-left">
        <span className="stamp">{t('Left')}</span>
        <span className={`eq-value ${left < 0 ? 'is-over' : 'is-in'}`}><Money cents={left} sign spaced /></span>
        <span className="eq-note">
          {kept != null
            ? <Link href="/budget#funds" title={kept >= 0 ? t('{amount} kept in funds', { amount: fmtMoney(kept) }) : t('{amount} paid from funds', { amount: fmtMoney(-kept) })}>
              {t('{amount} free after funds', { amount: signed(left - kept) })}</Link>
            : waiting ? t('once your salary lands') : leftNote}
        </span>
      </div>
    </div>
  );
}

// The first screen: set up your bank, or look around with sample data first (removed again under Settings,
// and by itself once you link your own bank).
export function EmptyState() {
  const { toast, refresh } = useApp();
  const [busy, setBusy] = useState(false);
  async function trySample() {
    setBusy(true);
    try {
      await api('/api/setup/sample', { method: 'POST', body: {} });
      toast(t('Sample data added · remove it any time under Settings'));
      refresh();
    } catch (err) { toast(err.message); setBusy(false); }
  }
  return (
    <div className="empty"><Jar fill={0} className="jar-empty" />
      <strong>{t('No transactions yet')}</strong>
      {t('Set up Munto and connect your bank, or try it first with sample data.')}
      <div className="empty-actions">
        <Link className="btn btn-ink" href="/settings"><Icon name="check" />{t('Set up Munto')}</Link>
        <button className="btn" type="button" disabled={busy} onClick={trySample}>{busy ? t('One moment…') : t('Try with sample data')}</button>
      </div>
    </div>
  );
}

// A grid of pots where hovering one fades the others. Only a mouse hovers: a tap would fade them just
// before the page changes.
function PotGrid({ items, render, keyOf }) {
  const [focused, setFocused] = useState(null);
  return (
    <div className={`pots${focused != null ? ' has-focus' : ''}`}>
      {items.map((item) => {
        const key = keyOf(item);
        return render(item, {
          active: focused === key,
          handlers: {
            onPointerEnter: (e) => { if (e.pointerType === 'mouse') setFocused(key); }, onPointerLeave: () => setFocused(null),
            onFocus: () => setFocused(key), onBlur: () => setFocused(null),
          },
        });
      })}
    </div>
  );
}

// Without a budget the jar holds this many times the usual, so a month above usual rises past its line
// instead of looking the same as one right on it.
const USUAL_HEADROOM = 1.5;

// A pot's jar: how full it is and whether it's over. The same on its card and in the Transactions header.
export function jarOf(e) {
  // Against the budget if there is one, otherwise the usual.
  const hasBudget = e.budget != null && !!e.category;
  const target = hasBudget ? e.budget : e.usual;
  // A fund can also spend what earlier months carried in, so the jar holds budget + carried.
  const room = e.fund ? target + Math.max(0, e.fund.carried) : hasBudget ? target : target * USUAL_HEADROOM;
  return {
    hasBudget,
    over: e.fund ? e.fund.balance < 0 : hasBudget && e.net > e.budget,
    fill: room > 0 ? e.net / room : e.net > 0 ? 1 : 0,
    usual: e.usual > 0 ? e.usual / room : null,
  };
}

function PotCard({ e, month, grown, focus }) {
  const l = look(e.category);
  const unsorted = !e.category;
  const jar = jarOf(e);
  const { hasBudget, over: overBudget } = jar;
  const diff = e.usual > 0 ? Math.round(((e.net - e.usual) / e.usual) * 100) : null;
  const aboveUsual = diff != null && diff > 15;
  const ratio = e.usual > 0 ? e.net / e.usual : 0;
  const usualText = diff == null ? t('no usual yet')
    : diff === 0 ? t('right on usual')
    : diff >= 200 ? t('{times}× usual', { times: fmtNumber(ratio, { minimumFractionDigits: ratio >= 10 ? 0 : 1, maximumFractionDigits: ratio >= 10 ? 0 : 1, useGrouping: false }) })
    : diff > 0 ? t('{percent}% above usual', { percent: diff }) : t('{percent}% below usual', { percent: -diff });
  const ofBudget = hasBudget ? t('{amount} of {total}', { amount: fmtMoney(Math.max(0, e.net)), total: fmtMoney(e.budget) }) : null;
  // The big figure: what's left of the budget (or the fund), or without a budget what went out.
  const left = e.fund ? (e.fund.balance < 0 ? e.fund.balance : e.budget - Math.max(0, e.fund.spent)) : hasBudget ? e.budget - e.net : null;
  // Read out in one sentence, with the figures the card shows.
  const label = [
    left == null ? `${l.label}: ${fmtMoney(e.net)}`
      : left < 0 ? `${t('{pot}, over budget', { pot: l.label })}: ${fmtMoney(left)}`
      : `${l.label}: ${fmtMoney(left)} ${t('left')}`,
    hasBudget ? ofBudget : diff != null ? usualText : null,
    e.fund ? (e.fund.balance < 0 ? t('fund empty') : t('fund {amount}', { amount: fmtMoney(e.fund.balance) })) : null,
    e.back ? t('{amount} paid back', { amount: fmtMoney(e.back) }) : null,
  ].filter(Boolean).join(', ');

  if (unsorted) {
    return (
      <Link className={`pot is-unsorted${focus.active ? ' is-focus' : ''}`} href="/review" {...focus.handlers} aria-label={label}>
        <div className="pot-name"><span>{l.label}</span><span className="pot-count">{`${e.count}×`}</span></div>
        <div className="pot-amt"><Money cents={e.net} /><em>{t('to sort')}</em></div>
        <div className="pot-meta">{`${t('Sort them')} →`}</div>
      </Link>
    );
  }
  return (
    <Link className={`pot${overBudget ? ' is-over' : ''}${focus.active ? ' is-focus' : ''}`}
      href={txLink({ month, category: e.category })} style={{ '--c': l.color }} {...focus.handlers} aria-label={label}>
      <div className="pot-name"><Swatch category={e.category} size="sm" /><span>{l.label}</span></div>
      <PotJar category={e.category} fill={jar.fill} usual={jar.usual} usualText={t('usual {amount}', { amount: fmtWhole(e.usual) })} over={overBudget} grown={grown} />
      {left != null ? (
        <div className={`pot-amt${left < 0 ? ' is-over' : ''}`}>
          <Money cents={left} sign={left < 0} />
          {left < 0 ? <span className="pot-stamp">{t('Over')}</span> : <em>{e.fund && e.fund.fromFund > 0 ? t('left, fund helping') : t('left')}</em>}
        </div>
      ) : (
        <div className={`pot-amt${e.net < 0 ? ' is-in' : ''}`}>
          {e.net < 0 ? <Money cents={-e.net} sign /> : <Money cents={e.net} />}<em>{e.net < 0 ? t('more came back') : t('spent')}</em>
        </div>
      )}
      <div className="pot-meta">
        {e.fund ? <>{ofBudget}{' · '}<span className="nowrap">{e.fund.balance < 0 ? t('fund empty') : t('fund {amount}', { amount: fmtMoney(e.fund.balance) })}</span></>
          : hasBudget ? ofBudget
          : <span className={aboveUsual ? 'is-over' : undefined}>{usualText}</span>}
      </div>
      {e.back > 0 ? <div className="pot-back">{t('{amount} paid back', { amount: signed(e.back) })}</div> : null}
    </Link>
  );
}

// A savings pot: what went into one of your own savings or investment accounts this month. Putting in more
// than usual is good, so it never turns red; with a fixed plan, the jar's shoulder is the plan.
function SavingsCard({ p, twin, month, grown, focus }) {
  // Two accounts in the same name (yours, usually) are told apart by the end of their IBAN.
  const name = p.name ?? (p.iban && twin ? `${tidy(p.who)} · …${p.iban.slice(-4)}` : tidy(p.who));
  const iconName = /saxo|bux|invest|beleg|degiro|bolero/i.test(name) ? 'growth' : /revolut|wallet|cash/i.test(name) ? 'wallet' : 'bank';
  const target = p.planned ?? p.usual;
  return (
    <Link className={`pot is-saving${focus.active ? ' is-focus' : ''}`} {...focus.handlers}
      href={txLink({ month, ...(p.iban ? { iban: p.iban } : { q: p.who.toLowerCase() }) })}
      aria-label={[`${name}: ${t('{amount} put in', { amount: fmtMoney(p.put) })}`, p.took ? t('{amount} taken out', { amount: fmtMoney(p.took) }) : null].filter(Boolean).join(', ')}>
      <div className="pot-name"><span className="swatch sm"><Icon name={iconName} /></span><span>{name}</span></div>
      <Jar fill={target > 0 ? p.net / target : p.net > 0 ? 1 : 0} usual={null} over={false} grown={grown} />
      <div className={`pot-amt${p.net > 0 ? ' is-in' : ''}`}><Money cents={p.net} sign /><em>{p.net < 0 ? t('taken out') : t('put aside')}</em></div>
      <div className="pot-meta">
        {p.planned
          ? (p.net >= p.planned ? <span className="is-in">{t('Plan done')}</span> : t('{amount} to go', { amount: fmtMoney(p.planned - Math.max(0, p.net)) }))
          : p.net >= 0 && p.usual > 0 && p.net < p.usual ? t('{amount} under usual', { amount: fmtMoney(p.usual - p.net) }) : null}
      </div>
      {p.took > 0 && p.put > 0 ? <div className="pot-back is-out">{p.net >= 0 ? t('{amount} taken out', { amount: fmtMoney(p.took) }) : t('{amount} put in', { amount: fmtMoney(p.put) })}</div> : null}
    </Link>
  );
}

