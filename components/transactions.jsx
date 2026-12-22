'use client';
import { useEffect, useRef, useState } from 'react';
import { look } from '@/lib/look.js';
import { fmtDay, fmtMoney, tidy, txLink } from '@/lib/format.js';
import { useApp } from './app.jsx';
import { PotPick, TransactionPanel, usePot } from './details.jsx';
import { Converted, Icon, Jar, Money, MonthStepper, PotJar, Segmented, Swatch, useKey } from './ui.jsx';
import { jarOf } from './overview.jsx';
import { potName } from '@/lib/i18n.js';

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
  const counted = (t) => t.category_source !== 'mirror' && t.home_cents != null;
  const out = rows.filter((t) => t.home_cents < 0 && counted(t)).reduce((sum, t) => sum - t.home_cents, 0);
  const inn = rows.filter((t) => t.home_cents > 0 && counted(t)).reduce((sum, t) => sum + t.home_cents, 0);

  // Group by day, newest first.
  const days = new Map();
  for (const t of rows) {
    if (!days.has(t.booking_date)) days.set(t.booking_date, []);
    days.get(t.booking_date).push(t);
  }

  return (
    <div>
      <div className="page-head">
        <div className="page-head-left">
          <span className="tx-title">
            {/* Filtered by a pot: its jar, the one on its card on the Overview. */}
            {pot ? <PotJar category={pot.category} fill={jar.fill} usual={jar.usual} over={jar.over} className="jar-mini tx-jar" style={{ '--c': look(pot.category).color }} /> : null}
            <h1>Transactions</h1>
          </span>
          <MonthStepper months={months} month={filters.month} onPick={(month) => update({ month, day: '' })} allowAll />
        </div>
      </div>
      <div className="toolbar">
        <label className="search">
          <Icon name="search" />
          <input ref={searchInput} type="search" placeholder="Search merchant or description" aria-label="Search" aria-keyshortcuts="/" value={q}
            onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.stopPropagation(); setQ(''); update({ q: '' }); } }}
            onChange={(e) => {
              const value = e.target.value;
              setQ(value);
              clearTimeout(searchTimer.current);
              searchTimer.current = setTimeout(() => update({ q: value }), 350);
            }} />
          {q ? null : <kbd className="search-key" aria-hidden="true">/</kbd>}
        </label>
        <select aria-label="Category" value={filters.category} onChange={(e) => update({ category: e.target.value })}>
          <option value="">All categories</option>
          <option value="__none">Unsorted</option>
          {config.categories.map((c) => <option key={c} value={c}>{potName(c)}</option>)}
        </select>
        <Segmented label="Direction" options={[['', 'All'], ['out', 'Out'], ['in', 'In']]} value={filters.direction} onChange={(direction) => update({ direction })} />
        {hasFilters(filters) ? <button className="btn btn-ghost btn-sm" type="button" onClick={() => router.push('/transactions')}>Clear filters</button> : null}
      </div>
      <div className="summary-line">
        <span><b>{`${rows.length}${rows.length === 1000 ? '+' : ''}`}</b>{' transactions'}{filters.day ? ` on ${fmtDay(filters.day)}` : ''}</span>
        <span>Out <b>{fmtMoney(out)}</b></span>
        <span>In <b className="is-in">{fmtMoney(inn)}</b></span>
      </div>
      {rows.length === 0 ? (
        <div className="empty"><Jar fill={0} className="jar-empty" /><strong>No transactions match</strong>Try another month, category or search.</div>
      ) : (
        <div className="daybook">
          {[...days].map(([day, txs]) => (
            <section className="day" aria-label={fmtDay(day)} key={day}>
              <div className="day-head"><span className="stamp">{fmtDay(day)}</span><Money cents={txs.filter(counted).reduce((sum, t) => sum + t.home_cents, 0)} sign /></div>
              {txs.map((t) => <TransactionRow key={t.id} t={t} onOpen={() => { opened.current = rows.indexOf(t); setOpen(t.id); }} />)}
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
function TransactionRow({ t, onOpen }) {
  const [category, change] = usePot(t);
  const title = tidy(t.counterparty) || tidy(t.merchant);
  const click = (e) => { if (!e.target.closest('button, select, input, form') && !window.getSelection()?.toString()) onOpen(); };

  return (
    <div className={`tx${t.category_source === 'mirror' ? ' is-mirror' : ''}`} onClick={click}>
      <Swatch category={category || null} />
      <div className="tx-main">
        <button className="tx-who" type="button" aria-haspopup="dialog" title={t.description ? `${title}\n${t.description}` : title} onClick={onOpen}>
          {title}
          {t.status === 'RJCT' ? <span className="pill" title="PayPal reversed it; the refund is its own line">Reversed</span>
            : t.status !== 'BOOK' ? <span className="pill">{t.status === 'PDNG' ? 'Pending' : 'Scheduled'}</span> : null}
          {t.category_source === 'mirror' ? <span className="manual-mark" title="This only moved the money to PayPal. It counts once, as the PayPal payment with the real merchant.">counted in PayPal</span> : null}
          {t.one_off ? <span className="manual-mark" title="One-off income: left out of averages and paydays">one-off</span> : null}
        </button>
      </div>
      {t.category_source === 'mirror'
        ? <span className="tx-mirror">PayPal</span>
        : <PotPick className="tx-pick" label={`Category for ${title}`} value={category} onChange={change} />}
      <div className={`tx-amt${t.amount_cents > 0 ? ' is-in' : ''}`}>
        <Money cents={t.amount_cents} currency={t.currency} sign />
        <Converted t={t} />
      </div>
    </div>
  );
}
