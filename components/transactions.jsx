'use client';
import { useEffect, useRef, useState } from 'react';
import { look } from '@/lib/look.js';
import { fmtDay, fmtMoney, tidy, txLink } from '@/lib/format.js';
import { useApp } from './app.jsx';
import { PotPick, TransactionPanel, usePot } from './details.jsx';
import { Converted, Icon, Jar, Money, MonthStepper, PotJar, Segmented, Swatch, rich, useKey } from './ui.jsx';
import { jarOf } from './overview.jsx';
import { potName, t } from '@/lib/i18n.js';

const hasFilters = (f) => Boolean(f.month || f.category || f.q || f.direction || f.iban || f.day);

export function Transactions({ filters, months, rows, pot }) {
  const { config, router } = useApp();
  const update = (changes) => router.push(txLink({ ...filters, ...changes }));
  const jar = pot ? jarOf(pot) : null;
  const [q, setQ] = useState(filters.q);
  const searchTimer = useRef();
  const searchInput = useRef(null);
  useKey('/', () => searchInput.current?.focus()); // / jumps to the search field
  useEffect(() => setQ(filters.q), [filters.q]);
  const [open, setOpen] = useState(null); // the transaction in the side panel
  const opened = useRef(0); // its place in the list

  // A bank payment that only moved money to PayPal is counted as the PayPal payment, so not in the sums. Sums
  // are in your currency: an amount in another one that has no rate yet isn't in them.
  const counted = (tx) => tx.category_source !== 'mirror' && tx.home_cents != null;
  const out = rows.filter((tx) => tx.home_cents < 0 && counted(tx)).reduce((sum, tx) => sum - tx.home_cents, 0);
  const inn = rows.filter((tx) => tx.home_cents > 0 && counted(tx)).reduce((sum, tx) => sum + tx.home_cents, 0);

  // Group by day, newest first.
  const days = new Map();
  for (const tx of rows) {
    if (!days.has(tx.booking_date)) days.set(tx.booking_date, []);
    days.get(tx.booking_date).push(tx);
  }
  const count = <b>{`${rows.length}${rows.length === 1000 ? '+' : ''}`}</b>;

  return (
    <div>
      <div className="page-head">
        <div className="page-head-left">
          <span className="tx-title">
            {/* Filtered by a pot: its jar, the one on its card on the Overview. */}
            {pot ? <PotJar category={pot.category} fill={jar.fill} usual={jar.usual} over={jar.over} className="jar-mini tx-jar" style={{ '--c': look(pot.category).color }} /> : null}
            <h1>{t('Transactions')}</h1>
          </span>
          <MonthStepper months={months} month={filters.month} onPick={(month) => update({ month, day: '' })} allowAll />
        </div>
      </div>
      <div className="toolbar">
        <label className="search">
          <Icon name="search" />
          <input ref={searchInput} type="search" placeholder={t('Search merchant or description')} aria-label={t('Search')} aria-keyshortcuts="/" value={q}
            onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.stopPropagation(); setQ(''); update({ q: '' }); } }}
            onChange={(e) => {
              const value = e.target.value;
              setQ(value);
              clearTimeout(searchTimer.current);
              searchTimer.current = setTimeout(() => update({ q: value }), 350);
            }} />
          {q ? null : <kbd className="search-key" aria-hidden="true">/</kbd>}
        </label>
        <select aria-label={t('Pot')} value={filters.category} onChange={(e) => update({ category: e.target.value })}>
          <option value="">{t('All pots')}</option>
          <option value="__none">{t('Unsorted')}</option>
          {config.categories.map((c) => <option key={c} value={c}>{potName(c)}</option>)}
        </select>
        <Segmented label={t('In or out')} options={[['', t('All')], ['out', t('Out')], ['in', t('In')]]} value={filters.direction} onChange={(direction) => update({ direction })} />
        {hasFilters(filters) ? <button className="btn btn-ghost btn-sm" type="button" onClick={() => router.push('/transactions')}>{t('Clear filters')}</button> : null}
      </div>
      <div className="summary-line">
        <span>{rich(filters.day ? t('{count} transaction on {day}|{count} transactions on {day}', { n: rows.length, count, day: fmtDay(filters.day) })
          : t('{count} transaction|{count} transactions', { n: rows.length, count }))}</span>
        <span>{t('Out')} <b>{fmtMoney(out)}</b></span>
        <span>{t('In')} <b className="is-in">{fmtMoney(inn)}</b></span>
      </div>
      {rows.length === 0 ? (
        <div className="empty"><Jar fill={0} className="jar-empty" /><strong>{t('No transactions match')}</strong>{t('Try another month, pot or search.')}</div>
      ) : (
        <div className="daybook">
          {[...days].map(([day, txs]) => (
            <section className="day" aria-label={fmtDay(day)} key={day}>
              <div className="day-head"><span className="stamp">{fmtDay(day)}</span><Money cents={txs.filter(counted).reduce((sum, tx) => sum + tx.home_cents, 0)} sign /></div>
              {txs.map((tx) => <TransactionRow key={tx.id} tx={tx} onOpen={() => { opened.current = rows.indexOf(tx); setOpen(tx.id); }} />)}
            </section>
          ))}
        </div>
      )}
      {/* A row can leave while it's open (a pot filter): then focus goes to the row now in its place. */}
      {open ? <TransactionPanel ids={[open]} stamp={rows} onClose={() => setOpen(null)}
        fallback={() => { const names = document.querySelectorAll('.daybook .tx-who'); return names[opened.current] ?? names[names.length - 1]; }} /> : null}
    </div>
  );
}

// The name is the row's button (keyboard, screen readers); a click anywhere else on the row opens it too,
// except on the pot picker, or when it ends a text selection.
function TransactionRow({ tx, onOpen }) {
  const [category, change] = usePot(tx);
  const title = tidy(tx.counterparty) || tidy(tx.merchant);
  const click = (e) => { if (!e.target.closest('button, select, input, form') && !window.getSelection()?.toString()) onOpen(); };

  return (
    <div className={`tx${tx.category_source === 'mirror' ? ' is-mirror' : ''}`} onClick={click}>
      <Swatch category={category || null} />
      <div className="tx-main">
        <button className="tx-who" type="button" aria-haspopup="dialog" title={tx.description ? `${title}\n${tx.description}` : title} onClick={onOpen}>
          {title}
          {tx.status === 'RJCT' ? <span className="pill" title={t('PayPal reversed it; the refund is its own line.')}>{t('Reversed')}</span>
            : tx.status !== 'BOOK' ? <span className="pill">{tx.status === 'PDNG' ? t('Pending') : t('Scheduled')}</span> : null}
          {tx.category_source === 'mirror' ? <span className="manual-mark" title={t('This only moved the money to PayPal. It counts once, as the PayPal payment with the real merchant.')}>{t('counted in PayPal')}</span> : null}
          {tx.one_off ? <span className="manual-mark" title={t('One-off income: left out of averages and paydays')}>{t('one-off')}</span> : null}
        </button>
      </div>
      {tx.category_source === 'mirror'
        ? <span className="tx-mirror">PayPal</span>
        : <PotPick className="tx-pick" label={t('Pot for {name}', { name: title })} value={category} onChange={change} />}
      <div className={`tx-amt${tx.amount_cents > 0 ? ' is-in' : ''}`}>
        <Money cents={tx.amount_cents} currency={tx.currency} sign />
        <Converted t={tx} />
      </div>
    </div>
  );
}
