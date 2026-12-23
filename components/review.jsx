'use client';
import { Link } from './navigation.jsx';
import { useEffect, useRef, useState } from 'react';
import { cleanDesc, fmtIban, fmtMoney, signed, tidy } from '@/lib/format.js';
import { currencyUnit } from '@/lib/money.js';
import { api, useApp } from './app.jsx';
import { TransactionPanel, shortDate } from './details.jsx';
import { CategoryChip, Icon, Jar, Money, rich, useKey } from './ui.jsx';
import { Skel, SkelBlock } from './loading.jsx';
import { potName, t } from '@/lib/i18n.js';

const PAGE = 20;

export function Review({ groups }) {
  const { config, suggestions, aiError, aiLoading, loadSuggestions, acceptGroups, toast, refresh, skipped } = useApp();
  // The pot currently shown on each card, so "Accept all" respects changes made by hand.
  const [picked, setPicked] = useState({});
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  // Merchants sorted on this page: hidden straight away, before the refreshed list arrives.
  const [done, setDone] = useState(() => new Set());
  // The merchant in the side panel, and the transaction it opened on (null: the list).
  const [open, setOpen] = useState(null);
  const shown = open && groups.find((g) => g.key === open.key);
  const list = useRef(null);
  useEffect(() => { loadSuggestions(groups); }, [groups]); // eslint-disable-line react-hooks/exhaustive-deps

  const visible = groups.filter((g) => !skipped.has(g.key) && !done.has(g.key));
  const setDoneFor = (key, on) => setDone((d) => { const next = new Set(d); if (on) next.add(key); else next.delete(key); return next; });

  // j and k move between the cards' pot pickers, so a sit-down sort needs no mouse.
  const step = (by) => {
    const pickers = [...(list.current?.querySelectorAll('.sort-pick select') ?? [])];
    if (!pickers.length) return false;
    const at = pickers.findIndex((p) => p.closest('.sort-card')?.contains(document.activeElement));
    pickers[at < 0 ? 0 : Math.max(0, Math.min(pickers.length - 1, at + by))].focus();
    return true;
  };
  useKey('j', () => step(1));
  useKey('k', () => step(-1));

  // A card has left: if focus was in it, it moves on to the pot picker of the card that took its place.
  function gone(index, hadFocus) {
    if (!hadFocus) return;
    requestAnimationFrame(() => {
      const pickers = list.current?.querySelectorAll('.sort-pick select') ?? [];
      (pickers[index] ?? pickers[pickers.length - 1])?.focus();
    });
  }
  const remaining = groups.reduce((n, g) => n + g.count, 0);
  const categoryOf = (g) => picked[g.key] ?? suggestions[g.key]?.category ?? '';
  // From the panel a transaction is sorted on its own, and leaves its merchant: the page's refreshed groups
  // keep the panel and the card up to date, and the panel stays when the last one is sorted.
  const panel = open ? (
    <TransactionPanel ids={shown?.ids ?? []} group={shown ?? null} name={tidy(open.key)} start={open.start}
      stamp={groups} onClose={() => setOpen(null)} fallback={() => {
        // Its card left: focus goes to the card that took its place.
        const names = list.current?.querySelectorAll('.sort-card button.sort-who') ?? [];
        return names[open.index] ?? names[names.length - 1];
      }} />
  ) : null;

  const head = (
    <div className="page-head">
      <div>
        <h1>{t('Unsorted')}</h1>
        <p className="sub" style={{ marginTop: 4 }}>
          {groups.length ? t('{transactions} from {merchants}', {
            transactions: t('{n} transaction|{n} transactions', { n: remaining }), merchants: t('{n} merchant|{n} merchants', { n: groups.length }),
          }) : t('Nothing left to sort')}
        </p>
        {groups.length ? <p className="sub keys-hint">{rich(t('{j} {k} move between merchants, {enter} saves the pot you picked', { j: <kbd>j</kbd>, k: <kbd>k</kbd>, enter: <kbd>Enter</kbd> }))}</p> : null}
      </div>
    </div>
  );

  if (groups.length === 0) {
    return (
      <div>
        {head}
        <div className="empty"><Jar fill={1} className="jar-empty" /><strong>{t('Every {unit} is in a pot', { unit: currencyUnit(config.currency) })}</strong>{t('New transactions are sorted by your rules when you sync. Anything new ends up here.')}</div>
        {panel}
      </div>
    );
  }

  const suggested = visible.filter((g) => suggestions[g.key]);
  const waiting = visible.length - suggested.length;
  async function acceptAll() {
    setBusy(true);
    const items = suggested.map((g) => ({ group: g, category: categoryOf(g) })).filter((i) => i.category && i.category !== '__new');
    try {
      const { rules } = await acceptGroups(items);
      toast(`${t('Sorted {n} merchant|Sorted {n} merchants', { n: items.length })} · ${t('{n} rule saved for next time|{n} rules saved for next time', { n: rules })}`);
      refresh();
    } catch (err) { toast(err.message); }
    setBusy(false);
  }

  const ai = config.aiName ?? t('AI');
  const sentTo = config.aiSentTo ?? t('the AI you chose');
  let aiBar;
  if (!config.aiConfigured) {
    aiBar = <><span className="ai-mark is-quiet"><Icon name="sparkle" /></span><div className="ai-text"><strong>{t('Let an AI pre-sort these')}</strong><MissingAiHelp /></div></>;
  } else if (aiLoading && waiting) {
    // Accept all waits, busy, where it will be once the suggestions are in.
    aiBar = (
      <><span className="ai-mark"><Icon name="sparkle" /></span>
        <div className="ai-text"><strong>{t('{ai} is suggesting pots for {n} merchant…|{ai} is suggesting pots for {n} merchants…', { ai, n: waiting })}</strong>
          <p>{config.aiSendsAmounts
            ? t('You can already sort them yourself. Only the names, amounts and descriptions of these unsorted transactions are sent, to {to}.', { to: sentTo })
            : t('You can already sort them yourself. Only the names, in or out and descriptions of these unsorted transactions are sent, to {to}.', { to: sentTo })}</p></div>
        <button className="btn btn-need is-busy" type="button" disabled><Icon name="sparkle" />{t('Suggesting…')}</button></>
    );
  } else if (!config.aiAuto && !suggested.length) {
    aiBar = (
      <><span className="ai-mark"><Icon name="sparkle" /></span>
        <div className="ai-text"><strong>{t('Ask {ai} to pre-sort {n} merchant?|Ask {ai} to pre-sort {n} merchants?', { ai, n: groups.length })}</strong>
          <p>{config.aiSendsAmounts
            ? t('It sees their names, amounts and descriptions. Sent to {to}.', { to: sentTo })
            : t('It sees their names, whether money went in or out and descriptions. Sent to {to}.', { to: sentTo })}</p></div>
        <button className="btn btn-sm" type="button" onClick={() => loadSuggestions(groups, { force: true })}><Icon name="sparkle" />{t('Ask')}</button></>
    );
  } else if (aiError) {
    aiBar = (
      <><span className="ai-mark"><Icon name="sparkle" /></span>
        <div className="ai-text"><strong>{t('AI suggestions aren’t available right now')}</strong><p>{aiError}</p></div>
        <button className="btn btn-sm" type="button" onClick={() => loadSuggestions(groups, { force: true })}>{t('Try again')}</button></>
    );
  } else {
    aiBar = (
      <><span className="ai-mark"><Icon name="sparkle" /></span>
        <div className="ai-text">
          <strong>{t('{ai} suggested a pot for {count} of {n} merchant|{ai} suggested a pot for {count} of {n} merchants', { ai, count: suggested.length, n: visible.length })}</strong>
          <p>{t('Check the ones that look off, then accept. Each one becomes a rule, so next month sorts itself.')}</p>
        </div>
        <button className={`btn btn-need${busy ? ' is-busy' : ''}`} type="button" disabled={!suggested.length || busy} onClick={acceptAll}>
          <Icon name="check" />{suggested.length ? t('Accept all {n}', { n: suggested.length }) : t('No suggestions')}
        </button></>
    );
  }

  return (
    <div>
      {head}
      <div className="ai-bar" role="region" aria-label={t('AI suggestions')} aria-busy={(aiLoading && waiting > 0) || undefined}>{aiBar}</div>
      <div className="sort-list" ref={list}>
        {visible.slice(0, limit).map((g, i) => (
          <SortCard key={g.key} group={g} category={categoryOf(g)}
            onPick={(c) => setPicked((p) => ({ ...p, [g.key]: c }))}
            onGone={(hadFocus) => gone(i, hadFocus)} setDone={(on) => setDoneFor(g.key, on)}
            onOpen={(start) => setOpen({ key: g.key, start, index: i })} />
        ))}
      </div>
      {visible.length > limit || skipped.size ? (
        <p className="sub sort-more">
          {visible.length > limit ? (
            <button className="btn btn-sm" type="button" onClick={() => setLimit((n) => n + PAGE)}>
              {t('Show {n} more', { n: Math.min(PAGE, visible.length - limit) })}
            </button>
          ) : null}
          {skipped.size ? t('{n} skipped for now', { n: skipped.size }) : null}
        </p>
      ) : null}
      {panel}
    </div>
  );
}

const MissingAiHelp = () => (
  <p>
    {rich(t('An AI can suggest a pot for every merchant; you approve. Choose one under {settings}, or keep sorting them yourself.', { settings: <Link href="/settings">{t('Settings')}</Link> }))}
  </p>
);

// One merchant to sort. Picking a pot saves it (the toast can undo it); a pot the AI suggested is
// taken with Accept. Only a transfer to what may be your own account asks first, with Save. The name opens
// all its transactions in the side panel (`onOpen()`), an example line that one (`onOpen(id)`).
function SortCard({ group, category, onPick, onGone, setDone, onOpen }) {
  const { config, suggestions, aiLoading, toast, refresh, skip, unskip } = useApp();
  const { transferCategory } = config;
  const suggestion = suggestions[group.key];
  const incoming = group.totalCents > 0;
  // No text that's in all of them: then there's no rule to make, unless you type one.
  const [always, setAlways] = useState(group.match != null);
  const [match, setMatch] = useState(group.match ?? '');
  const [editing, setEditing] = useState(false);
  const [own, setOwn] = useState(true);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const card = useRef(null);
  const name = tidy(group.key);

  const asksFirst = (c) => c === transferCategory && group.ibans.length > 0;
  const isTransfer = asksFirst(category);
  const isOwn = isTransfer && own;

  // Fades the card out and closes its gap, then hands it to `then` (hide it, or skip it).
  function leave(then) {
    const hadFocus = card.current?.contains(document.activeElement);
    setLeaving(true);
    setTimeout(() => { then(); onGone(hadFocus); }, 320);
  }

  async function save(pot = category) {
    if (!pot) { setError(t('Choose a pot first')); return; }
    const mode = asksFirst(pot) && own ? 'own' : always ? 'rule' : 'manual';
    setSaving(true);
    try {
      const { mode: done, undo } = await api('/api/review', { method: 'POST', body: { ids: group.ids, category: pot, mode, match, orManual: true } });
      leave(() => { setDone(true); refresh(); });
      toast(done === 'rule' ? t('“{text}” goes in {pot} from now on', { text: match, pot: potName(pot) })
        : done === 'own' ? t('{name} saved as your own account', { name }) : t('{name} put in {pot}', { name, pot: potName(pot) }), {
        label: t('Undo'),
        run: async () => {
          try {
            await api('/api/review/undo', { method: 'POST', body: undo });
            setDone(false);
            refresh();
          } catch (err) { toast(err.message); }
        },
      });
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  // A click or tap on a pot saves it at once. From the keyboard a <select> changes as you arrow through it
  // (on Windows and Linux), so there the pick waits for Enter or Save.
  const keyed = useRef(false);
  function pick(pot) {
    setError(null);
    onPick(pot);
    if (pot && !asksFirst(pot) && !keyed.current) save(pot);
  }
  const fromPicker = {
    onPointerDownCapture: () => { keyed.current = false; },
    onKeyDownCapture: (e) => {
      if (e.target.tagName !== 'SELECT') return;
      if (e.key === 'Enter' && category && !asksFirst(category)) { e.preventDefault(); save(); return; }
      if (e.key !== 'Tab') keyed.current = true;
    },
  };

  function skipIt() {
    leave(() => skip(group.key));
    toast(t('Skipped {name}', { name }), { label: t('Undo'), run: () => unskip(group.key) });
  }

  const showSave = isTransfer || (category && (suggestion || keyed.current));
  // The AI is still looking: its pot, its Accept and its reason will land here, so their places wait for them.
  const looking = aiLoading && !suggestion && !category;
  return (
    <div className={`sort-slot${leaving ? ' is-leaving' : ''}`}>
      <article className="sort-card" aria-label={name} ref={card} inert={leaving || undefined}>
        <div>
          <button className="sort-who" type="button" aria-haspopup="dialog" onClick={() => onOpen(null)}>{name}</button>
          <div className="sort-meta">
            {t('{n} transaction|{n} transactions', { n: group.count })}{' · '}
            <span className={incoming ? 'is-in' : ''}>{incoming ? t('{amount} came in', { amount: signed(group.totalCents) }) : t('{amount} out', { amount: fmtMoney(-group.totalCents) })}</span>
          </div>
          <ul className="sort-examples">
            {group.examples.map((e) => (
              // A pointer shortcut to one of them; from the keyboard, the name opens the list with all of them.
              <li key={e.id} onClick={() => { if (!window.getSelection()?.toString()) onOpen(e.id); }}>
                <span className="date">{shortDate(e.date)}</span>
                <Money cents={e.cents} currency={e.currency} sign className={e.cents > 0 ? 'is-in' : ''} />
                <span className="desc" title={e.description ?? ''}>{cleanDesc(e.description)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="sort-side">
          <div className="sort-pick" {...fromPicker}>
            <CategoryChip label={t('Pot for {name}', { name })} includeNone={false} wide placeholder={t('Choose pot…')} value={category} onChange={pick} />
            {showSave ? (
              <button className={`btn btn-ink${saving ? ' is-busy' : ''}`} type="button" disabled={saving} onClick={() => save()}>
                <Icon name="check" />{isTransfer || !suggestion || category !== suggestion.category ? t('Save') : t('Accept')}
              </button>
            ) : looking ? <SkelBlock w="100px" h="36px" round /> : null}
            <button className="btn btn-ghost" type="button" onClick={skipIt}>{t('Skip')}</button>
          </div>
          {suggestion ? (
            <div className="sort-reason"><span className="ai-mark"><Icon name="sparkle" />{t('Suggested')}</span>{' · '}{suggestion.reason || potName(suggestion.category)}</div>
          ) : looking ? (
            <div className="sort-reason is-waiting"><span className="visually-hidden">{t('Looking for a pot…')}</span><Skel w="16em" /></div>
          ) : null}
          {incoming ? <div className="hint">{t('Paid back? Pick the pot it was for.')}</div> : null}
          {isTransfer ? (
            <label className="check sort-own">
              <input type="checkbox" checked={own} onChange={(e) => setOwn(e.target.checked)} />
              {t('{iban} is my own account|These {n} IBANs are my own accounts', { n: group.ibans.length, iban: fmtIban(group.ibans[0]) })}
            </label>
          ) : null}
          {isOwn ? null : editing ? (
            <div className="sort-options">
              <label className="check"><input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />{t('Always sort')}</label>
              <input type="text" className="match" value={match} disabled={!always} aria-label={t('Text the rule matches')} onChange={(e) => setMatch(e.target.value)} />
            </div>
          ) : (
            <div className="sort-rule">
              {always ? rich(t('Next time, {text} sorts itself', { text: <q>{match}</q> })) : t('Only these ones')}
              <span className="nowrap">{' · '}<button className="link-btn" type="button" onClick={() => setEditing(true)}>{t('Change')}</button></span>
            </div>
          )}
          {error ? <div className="error-text" role="alert">{error}</div> : null}
        </div>
      </article>
    </div>
  );
}
