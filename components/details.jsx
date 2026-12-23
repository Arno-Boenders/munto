'use client';
// The side panel with a transaction in full, opened from a row on Transactions or a card on Unsorted. For a
// merchant on Unsorted it lists all of its transactions first; one of them opens with Back to the list.
// Also the pot picker for one transaction, shared with the rows on Transactions.
import { useEffect, useId, useRef, useState } from 'react';
import { cleanDesc, fmtDate, fmtIban, fmtShort, ruleWords, tidy } from '@/lib/format.js';
import { api, useApp } from './app.jsx';
import { CategoryChip, Converted, Dialog, Dot, Icon, Money, Spinner } from './ui.jsx';
import { msg, potName, t } from '@/lib/i18n.js';

// Puts one transaction in a pot by hand, or back in Unsorted (the rules apply to it again). It shows at once,
// and goes back if saving fails. The toast offers a rule, so the merchant's next payments go there too.
export function usePot(tx) {
  const { toast, refresh } = useApp();
  const [category, setCategory] = useState(tx.category ?? '');
  useEffect(() => setCategory(tx.category ?? ''), [tx.category]);

  async function change(next) {
    const previous = category;
    setCategory(next);
    const name = tidy(tx.merchant);
    try {
      await api('/api/transactions/category', { method: 'POST', body: { ids: [tx.id], category: next || null } });
      refresh();
      if (!next) return toast(t('Back to Unsorted; your rules apply again'));
      // No rule to offer when its name isn't in the payment as one piece of text: it would find nothing.
      toast(t('Put in {pot}', { pot: potName(next) }), tx.ruleText ? {
        label: t('Always for {name}', { name }),
        run: async () => {
          try {
            await api('/api/rules', { method: 'POST', body: { match: tx.ruleText, category: next } });
            toast(t('Rule added: {name} → {pot}', { name, pot: potName(next) }));
            refresh();
          } catch (err) { toast(err.message); }
        },
      } : undefined);
    } catch (err) {
      setCategory(previous);
      toast(err.message);
    }
  }
  return [category, change];
}

// "21 Sep", with the year only when it isn't this year.
export const shortDate = (iso) => (iso.slice(0, 4) === String(new Date().getFullYear()) ? fmtShort(iso) : fmtDate(iso));
const day = (iso) => iso?.slice(0, 10) ?? '';

// `ids`: the transactions it's about; `group`: the merchant on Unsorted they're from ({ count, totalCents }),
// kept up to date by the page and null once it's all sorted; `name`: that merchant's name. `start`: the one
// to show first (none: the list, or the only one). `stamp`: the page's data, so the panel reads its
// transactions again after every refresh. `fallback`: where focus goes on closing when what opened it is gone.
export function TransactionPanel({ ids, group = null, name = '', start = null, stamp, fallback, onClose }) {
  const id = useId();
  const [view, setView] = useState(start ?? (ids.length === 1 ? ids[0] : null)); // null: the list
  const [listed] = useState(!!group && group.count > 1); // a group of one opens on it, without Back
  const [data, setData] = useState(null); // id → transaction
  const [error, setError] = useState(null);
  const body = useRef(null);
  const moved = useRef(null); // after Back or picking one: where focus goes

  const wanted = [...new Set([...ids, ...(view ? [view] : [])])];
  const key = wanted.join('\n');
  useEffect(() => {
    let alive = true;
    api('/api/transactions/details', { method: 'POST', body: { ids: wanted } })
      .then(({ transactions }) => { if (alive) { setData(Object.fromEntries(transactions.map((x) => [x.id, x]))); setError(null); } })
      .catch((err) => { if (alive) setError(err.message); });
    return () => { alive = false; };
  }, [key, stamp]); // eslint-disable-line react-hooks/exhaustive-deps

  // The view changes under the focused button: focus goes to Back, or back to the one you came from.
  useEffect(() => {
    if (!moved.current) return;
    body.current?.closest('dialog')?.querySelector(moved.current)?.focus();
    moved.current = null;
  }, [view, data]);
  const show = (txId) => { moved.current = '.detail-back'; setView(txId); };
  const back = () => { moved.current = `[data-id="${CSS.escape(view)}"]`; setView(null); };

  const tx = view ? data?.[view] : null;
  const list = ids.map((x) => data?.[x]).filter(Boolean);
  const bar = view && listed && group
    ? <button className="btn btn-ghost btn-sm detail-back" type="button" onClick={back}><Icon name="left" />{t('Back')}</button>
    : null;
  const waiting = error ? <p className="error-text" role="alert">{error}</p> : <p className="sub detail-wait"><Spinner />{t('Loading…')}</p>;

  return (
    <Dialog labelledBy={`${id}h`} className="detail-panel" bar={bar} dismiss fallback={fallback} onClose={onClose}>
      <div className="detail-body" ref={body}>
        {view ? (tx ? <Details tx={tx} labelId={`${id}h`} /> : data ? <p className="sub" id={`${id}h`}>{t('This transaction is gone.')}</p> : waiting) : (
          <>
            <header className="detail-head">
              <h2 id={`${id}h`}>{name}</h2>
              {group ? (
                <>
                  <Money cents={group.totalCents} sign className={`detail-amt${group.totalCents > 0 ? ' is-in' : ''}`} />
                  <p className="sub">{t('{n} transaction|{n} transactions', { n: group.count })}</p>
                </>
              ) : <p className="sub">{t('All sorted.')}</p>}
            </header>
            {group ? (data ? (
              <ul className="detail-list">
                {list.map((x) => (
                  <li key={x.id}>
                    <button className="detail-row" type="button" data-id={x.id} onClick={() => show(x.id)}>
                      <span className="date">{shortDate(day(x.booking_date))}</span>
                      <span className="desc">{cleanDesc(x.description) || tidy(x.counterparty)}</span>
                      <Money cents={x.amount_cents} currency={x.currency} sign className={x.amount_cents > 0 ? 'is-in' : ''} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : waiting) : null}
          </>
        )}
      </div>
    </Dialog>
  );
}

const STATUS = {
  BOOK: [msg('Booked'), null],
  PDNG: [msg('Pending'), msg('Your bank hasn’t booked it yet, so it can still change.')],
  RJCT: [msg('Reversed'), msg('PayPal reversed it; the refund is its own line.')],
};
const SCHEDULED = [msg('Scheduled'), msg('A payment your bank will make later; it can still change.')];

// What put it in its pot, in words.
function sortedText(tx) {
  const by = tx.sortedBy;
  if (tx.category_source === 'manual') return t('By you. Rules leave it where it is.');
  if (tx.category_source === 'mirror') return t('Counted in PayPal. This only moved the money to PayPal: it counts once, as the PayPal payment with the real merchant.');
  if (tx.category_source !== 'rule') return null; // unsorted: the pot says so
  if (by?.transfer) return t('Your own account. Money between your own accounts isn’t spending.');
  if (by?.recurring) return t('By the recurring cost {name}', { name: by.recurring });
  if (by?.rule) return t('By the rule “{rule}”', { rule: ruleWords(by.rule).map((w) => w.text).join(` ${t('or')} `) });
  return t('By a rule');
}

const Field = ({ label, children }) => (children ? <div><dt>{label}</dt><dd>{children}</dd></div> : null);

function Details({ tx, labelId }) {
  const who = tidy(tx.counterparty) || tidy(tx.merchant);
  const [status, explain] = STATUS[tx.status] ?? SCHEDULED; // as on the row: anything not booked, pending or reversed
  return (
    <>
      <header className="detail-head">
        <h2 id={labelId}>{who}</h2>
        <Money cents={tx.amount_cents} currency={tx.currency} sign className={`detail-amt${tx.amount_cents > 0 ? ' is-in' : ''}`} />
        <Converted t={tx} />
        {tx.one_off ? <p className="detail-note"><b>{t('One-off.')}</b>{` ${t('Left out of averages and paydays.')}`}</p> : null}
      </header>
      <dl className="detail-fields">
        <Field label={t('Description')}>{tx.description}</Field>
        <Field label={t('Their IBAN')}>{tx.counterparty_iban ? fmtIban(tx.counterparty_iban) : null}</Field>
        <Field label={t('Your account')}>
          {tx.account_name || tx.account_iban ? <>{tx.account_name}{tx.account_iban ? <span className="sub">{fmtIban(tx.account_iban)}</span> : null}</> : null}
        </Field>
        <Field label={t('Booking date')}>{fmtDate(day(tx.booking_date))}</Field>
        <Field label={t('Value date')}>{tx.value_date && day(tx.value_date) !== day(tx.booking_date) ? fmtDate(day(tx.value_date)) : null}</Field>
        <Field label={t('Status')}><>{t(status)}{explain ? <span className="sub">{t(explain)}</span> : null}</></Field>
        <Field label={t('Pot')}>
          {tx.category_source === 'mirror'
            ? <span className="detail-pot"><Dot category={tx.category} />{potName(tx.category)}</span>
            : <DetailPot key={tx.id} tx={tx} name={who} />}
        </Field>
        <Field label={t('Sorted')}>{sortedText(tx)}</Field>
      </dl>
    </>
  );
}

function DetailPot({ tx, name }) {
  const [category, change] = usePot(tx);
  return <PotPick className="detail-pick" label={t('Pot for {name}', { name })} value={category} onChange={change} wide />;
}

// A pot picker that saves (`onChange`) for one transaction: in its panel, and on its row on Transactions. A
// click or tap saves at once; from the keyboard a <select> changes as you arrow through it (on Windows and
// Linux), so there the pick waits for Enter or Save.
export function PotPick({ className, label, value, onChange, wide = false }) {
  const [draft, setDraft] = useState(null);
  const keyed = useRef(false);
  const pick = (next) => {
    if (!keyed.current) { setDraft(null); onChange(next); }
    else setDraft(next === value ? null : next);
  };
  const save = () => { if (draft != null) { onChange(draft); setDraft(null); } };
  return (
    <div className={className}
      onPointerDownCapture={() => { keyed.current = false; }}
      onKeyDownCapture={(e) => {
        // Typing a new pot's name and pressing Add is a choice already made.
        if (e.target.tagName !== 'SELECT') { keyed.current = false; return; }
        if (e.key === 'Enter' && draft != null) { e.preventDefault(); save(); return; }
        if (e.key !== 'Tab') keyed.current = true;
      }}>
      <CategoryChip label={label} value={draft ?? value} onChange={pick} wide={wide} />
      {draft != null ? <button className={`btn btn-ink${wide ? '' : ' btn-sm'}`} type="button" onClick={save}><Icon name="check" />{t('Save')}</button> : null}
    </div>
  );
}
