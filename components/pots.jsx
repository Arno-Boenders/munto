'use client';
// The Pots page: every pot, on or off; a form to make one or change it (with a preview of what its rules
// would sort); and the warnings before switching one off or deleting it. The setup guide's Pots step and the
// Overview's "+ New pot" use the row, the form and the summary of several switches from here.
import { useEffect, useId, useState } from 'react';
import { POT_COLORS, POT_ICONS, defaultLook, look } from '@/lib/look.js';
import { fmtMoney, fmtShort, isRuleText, ruleWords, tidy } from '@/lib/format.js';
import { msg, potName, t } from '@/lib/i18n.js';
import { api, useApp } from './app.jsx';
import { Dialog, Icon, Money, Segmented, Spinner, rich } from './ui.jsx';

const GROUPS = [['needs', msg('Need')], ['wants', msg('Want')]];
const groupName = (g) => (g === 'needs' ? t('Need') : g === 'wants' ? t('Want') : null);
const ruleText = (match) => ruleWords(match).map((w) => w.text).join(` ${t('or')} `);
const payments = (n) => t('{n} payment|{n} payments', { n });

export function Pots({ data }) {
  const { toast, refresh, clearSuggestions } = useApp();
  const [form, setForm] = useState(null); // { pot } to edit, { pot: null } for a new one
  const [warning, setWarning] = useState(null); // { pot, action, impact }
  const [busy, setBusy] = useState(null); // the pot being switched or asked about
  const on = data.pots.filter((p) => p.on);
  const off = data.pots.filter((p) => !p.on);

  const changed = () => { clearSuggestions(); refresh(); };
  async function ask(pot, action) {
    setBusy(pot.name);
    try {
      const impact = await api('/api/pots/impact', { method: 'POST', body: { name: pot.name, action } });
      setForm(null);
      setWarning({ pot, action, impact });
    } catch (err) { toast(err.message); }
    setBusy(null);
  }
  async function switchOn(pot) {
    setBusy(pot.name);
    try {
      const { payments: count } = await api('/api/pots/switch', { method: 'POST', body: { name: pot.name, on: true } });
      toast(`${pot.firstOn ? t('{pot} is on', { pot: potName(pot.name) }) : t('{pot} is on again', { pot: potName(pot.name) })}${count ? ` · ${t('{n} payment in it|{n} payments in it', { n: count })}` : ''}`);
      changed();
    } catch (err) { toast(err.message); }
    setBusy(null);
  }
  async function confirm() {
    const { pot, action } = warning;
    if (action === 'delete') await api('/api/pots/delete', { method: 'POST', body: { name: pot.name } });
    else await api('/api/pots/switch', { method: 'POST', body: { name: pot.name, on: false } });
    setWarning(null);
    toast(action === 'delete' ? t('{pot} deleted', { pot: potName(pot.name) }) : t('{pot} is switched off', { pot: potName(pot.name) }));
    changed();
  }

  return (
    <div>
      <div className="page-head">
        <h1>{t('Pots')}</h1>
        <button className="btn btn-ink" type="button" onClick={() => setForm({ pot: null })}><Icon name="plus" />{t('New pot')}</button>
      </div>

      <section aria-labelledby="pots-on-h">
        <h2 id="pots-on-h" className="pots-list-h">{t('Your pots')}</h2>
        <ul className="pot-rows">
          {on.map((p) => (
            <PotRow key={p.name} pot={p} busy={busy === p.name}
              onSwitch={() => ask(p, 'off')} onEdit={() => setForm({ pot: p })} />
          ))}
        </ul>
      </section>

      {off.length ? (
        <section className="section" aria-labelledby="pots-off-h">
          <h2 id="pots-off-h" className="pots-list-h">{t('Switched off')}</h2>
          <ul className="pot-rows">
            {off.map((p) => (
              <PotRow key={p.name} pot={p} busy={busy === p.name}
                onSwitch={() => switchOn(p)} onDelete={p.own ? () => ask(p, 'delete') : null} />
            ))}
          </ul>
        </section>
      ) : null}

      {form ? <PotForm pot={form.pot} names={data.pots.map((p) => p.name)} onClose={() => setForm(null)}
        onSaved={changed} onDelete={() => ask(form.pot, 'delete')} /> : null}
      {warning ? <Warning {...warning} onCancel={() => setWarning(null)} onConfirm={confirm} /> : null}
    </div>
  );
}

// `on`: what the switch shows (the setup guide marks a change before making it); `counts`: show the number of
// payments; `lines`: more lines under the name, e.g. [{ text, strong }].
export function PotRow({ pot, on = pot.on, counts = on, lines = [], busy, onSwitch, onEdit, onDelete }) {
  const l = look(pot.name);
  const name = potName(pot.name);
  const meta = [
    groupName(pot.group),
    counts ? (pot.payments ? payments(pot.payments) : t('no payments')) : null,
    pot.rules.length ? t('{n} rule|{n} rules', { n: pot.rules.length }) : null,
    pot.own ? t('your pot') : null,
  ].filter(Boolean).join(' · ');
  return (
    <li className={`pot-row${on ? '' : ' is-off'}`}>
      <span className="swatch" style={{ '--c': on ? l.color : 'var(--muted)' }}><Icon name={l.icon} /></span>
      <span className="pot-row-text">
        <b>{name}</b>
        {meta ? <span className="sub">{meta}</span> : null}
        {lines.filter((x) => x?.text).map((x) => <span key={x.text} className={`sub${x.strong ? ' pot-row-mark' : ''}`}>{x.text}</span>)}
      </span>
      {pot.locked ? <span className="sub pot-row-always">{t('Always on')}</span> : (
        <button className="switch" type="button" role="switch" aria-checked={on} aria-label={name}
          title={on ? t('Switch {pot} off', { pot: name }) : t('Switch {pot} on', { pot: name })} aria-disabled={busy || undefined} onClick={() => { if (!busy) onSwitch(); }}>
          <span />
        </button>
      )}
      {onEdit ? <button className="btn btn-sm" type="button" aria-label={t('Edit {pot}', { pot: name })} onClick={onEdit}>{t('Edit')}</button> : null}
      {onDelete ? <button className="btn btn-sm is-danger" type="button" aria-label={t('Delete {pot}', { pot: name })} aria-disabled={busy || undefined} onClick={() => { if (!busy) onDelete(); }}>{t('Delete')}</button> : null}
    </li>
  );
}

// ---------- the form ----------

// `note`: a line under the rules' numbers (the setup guide says they don't count switches not made yet).
// `onCreated(name, moves)`: instead of the usual toast after making a pot.
export function PotForm({ pot, names, note, onClose, onSaved, onDelete, onCreated }) {
  const { config, toast } = useApp();
  const editing = !!pot;
  const id = useId();
  const [name, setName] = useState('');
  const [description, setDescription] = useState(pot?.description ?? '');
  const [color, setColor] = useState(pot?.color ?? null);
  const [icon, setIcon] = useState(pot?.icon ?? null);
  const [group, setGroup] = useState(pot?.group ?? null);
  const [added, setAdded] = useState([]); // rule texts, newest first
  const [removed, setRemoved] = useState([]); // existing rules to remove
  const [draft, setDraft] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  const draftText = draft.trim();
  const rules = [...added, ...(isRuleText(draftText) && !added.some((r) => r.toLowerCase() === draftText.toLowerCase()) ? [draftText] : [])];
  // The preview: after a short pause in typing; Save waits for it, so its numbers are what you save.
  const key = JSON.stringify([rules, removed]);
  const wanted = editing || rules.length > 0;
  const [preview, setPreview] = useState({ key: null, data: null, error: null });
  useEffect(() => {
    if (!wanted) return undefined;
    const t = setTimeout(() => {
      api('/api/pots/preview', { method: 'POST', body: { name: pot?.name ?? '', rules, remove: removed } })
        .then((data) => setPreview({ key, data, error: null }))
        .catch((err) => setPreview({ key, data: null, error: err.message }));
    }, 350);
    return () => clearTimeout(t);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const pending = wanted && preview.key !== key;
  const seen = preview.key === key ? preview.data : null;

  const shown = editing ? pot.name : name.trim();
  const base = shown ? defaultLook(shown) : { color: POT_COLORS[0][0], icon: 'other' };
  const lookNow = { color: color ?? base.color, icon: icon ?? base.icon };
  const spending = !editing || pot.kind === 'spending';
  const moves = seen ? (editing ? seen.moves : seen.entering) : 0;

  function addRule() {
    if (!isRuleText(draftText)) { setError(t('A rule needs at least {n} characters', { n: 3 })); return; }
    if (!added.some((r) => r.toLowerCase() === draftText.toLowerCase())) setAdded((a) => [draftText, ...a]);
    setDraft('');
    setError(null);
  }

  async function save(e) {
    e.preventDefault();
    if (!editing && name.trim().length < 2) { setError(t('Give the pot a name')); return; }
    const taken = names.find((n) => n.toLowerCase() === name.trim().toLowerCase());
    if (!editing && taken) { setError(t('There’s already a pot called {pot}', { pot: potName(taken) })); return; }
    setSaving(true); setError(null);
    try {
      if (editing) {
        const body = { name: pot.name, addRules: rules, removeRules: removed };
        if ((description.trim() || null) !== (pot.description ?? null)) body.description = description.trim() || null;
        if (color !== pot.color) body.color = color;
        if (icon !== pot.icon) body.icon = icon;
        if (spending && group !== pot.group) body.group = group;
        await api('/api/pots/update', { method: 'POST', body });
        toast(`${t('{pot} saved', { pot: potName(pot.name) })}${moves ? ` · ${t('{n} payment moved|{n} payments moved', { n: moves })}` : ''}`);
      } else {
        await api('/api/pots', { method: 'POST', body: { name: name.trim(), description: description.trim() || null, color, icon, group, rules } });
        if (onCreated) onCreated(name.trim(), moves);
        else toast(`${t('{pot} is a pot now', { pot: name.trim() })}${moves ? ` · ${t('{n} payment sorted into it|{n} payments sorted into it', { n: moves })}` : ''}`);
      }
      onClose();
      onSaved();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  const current = seen?.current ?? pot?.rules.filter((r) => !removed.some((x) => x.match === r.match && x.direction === r.direction && x.amountCents === r.amountCents)) ?? [];
  return (
    <Dialog labelledBy={`${id}h`} className="pot-form" onClose={onClose}>
      <form onSubmit={save} noValidate>
        <div className="pot-form-head">
          <span className="swatch" style={{ '--c': lookNow.color }} aria-hidden="true"><Icon name={lookNow.icon} /></span>
          <h2 id={`${id}h`}>{editing ? potName(pot.name) : t('New pot')}</h2>
        </div>

        {editing ? null : (
          <label className="field-col pot-field"><span>{t('Name')}</span>
            <input type="text" value={name} maxLength={80} data-autofocus autoComplete="off" onChange={(e) => setName(e.target.value)} /></label>
        )}
        <label className="field-col pot-field"><span>{t('What goes in here?')} <i>{t('Optional')}</i></span>
          <input type="text" value={description} maxLength={200} data-autofocus={editing || undefined} placeholder={t('e.g. Food, the vet and toys for the dog')} onChange={(e) => setDescription(e.target.value)} />
          <span className="pot-note">{config.aiConfigured
            ? t('Sent to {who} with the pot’s name, for its suggestions.', { who: config.aiSentTo ?? t('your AI') })
            : t('For AI suggestions, which are off.')}</span>
        </label>

        <section className="pot-form-section" aria-labelledby={`${id}r`}>
          <h3 id={`${id}r`}>{t('Sort automatically')} <i>{t('Optional')}</i></h3>
          <p className="pot-form-lead">{t('Payments containing a shop, payee or word go into this pot.')}</p>
          <div className="pot-rule-add">
            <input type="text" aria-label={t('Shop, payee or word')} placeholder={t('Shop, payee or word')} value={draft} maxLength={100} autoComplete="off"
              onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addRule(); } }} />
            <button className="btn" type="button" onClick={addRule} disabled={!draftText}>{t('Add')}</button>
          </div>
          {isRuleText(draftText) && !added.some((r) => r.toLowerCase() === draftText.toLowerCase()) ? (
            <p className="pot-note pot-draft" aria-live="polite">
              {seen ? <><b>{draftText}</b>{` ${matchesText(seen.rules.at(-1))}. ${t('Press Add or Enter to keep it.')}`}</> : <><Spinner />{` ${t('Looking…')}`}</>}
            </p>
          ) : null}

          {added.length || current.length || removed.length ? (
            <ul className="pot-rules">
              {added.map((text, i) => (
                <RuleCard key={`new:${text}`} text={text} result={seen?.rules[i]} pending={pending}
                  onRemove={() => setAdded((a) => a.filter((r) => r !== text))} />
              ))}
              {current.map((r) => (
                <RuleCard key={`old:${r.match}:${r.direction}:${r.amountCents}`} text={ruleText(r.match)} rule={r} result={seen ? r : null} pending={pending}
                  onRemove={() => setRemoved((x) => [...x, { match: r.match, direction: r.direction, amountCents: r.amountCents }])} />
              ))}
              {removed.map((r) => (
                <li key={`gone:${r.match}`} className="pot-rule is-removed">
                  <span><s>{ruleText(r.match)}</s> <span className="sub">{`· ${t('removed when you save')}`}</span></span>
                  <button className="link-btn" type="button" onClick={() => setRemoved((x) => x.filter((y) => y !== r))}>{t('Undo')}</button>
                </li>
              ))}
            </ul>
          ) : null}
          {seen && editing && seen.leaving ? <p className="pot-note">{t('{n} payment leave this pot: back to Unsorted, or to the pot of another rule that matches.|{n} payments leave this pot: back to Unsorted, or to the pot of another rule that matches.', { n: seen.leaving })}</p> : null}
          {preview.error && preview.key === key ? <p className="pot-note is-error" role="alert">{preview.error}</p> : null}
          {note && wanted ? <p className="pot-note">{note}</p> : null}

          <details className="pot-how">
            <summary><span className="pot-how-mark" aria-hidden="true">?</span>{t('How rules work')}</summary>
            <ul>
              <li>{t('Matches the payee name or description, ignoring capitals. At least 3 characters.')}</li>
              <li>{t('One matching rule is enough. New rules go before older ones, but after rules with an amount.')}</li>
              <li>{t('Works for money out and in, so refunds land here too.')}</li>
              <li>{t('Hand-sorted and recurring cost payments don’t move.')}</li>
              <li>{t('Without rules, sort by hand or approve AI suggestions.')}</li>
            </ul>
          </details>
        </section>

        <section className="pot-form-section" aria-labelledby={`${id}l`}>
          <h3 id={`${id}l`}>{spending ? t('Look and budget check') : t('Look')} <i>{t('Optional')}</i></h3>
          <fieldset className="pot-pick">
            <legend>{t('Colour')}</legend>
            <div className="pot-pick-row">
              {[[null, msg('Default colour'), base.color], ...POT_COLORS.filter(([hex]) => hex !== base.color).map(([hex, label]) => [hex, label, hex])].map(([value, label, hex]) => (
                <label key={label} className="pot-color" title={t(label)}>
                  <input type="radio" name={`${id}c`} checked={color === value} aria-label={t(label)} onChange={() => setColor(value)} />
                  <span style={{ '--c': hex }} />
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="pot-pick">
            <legend>{t('Icon')}</legend>
            <div className="pot-pick-row">
              {[[null, msg('Default icon'), base.icon], ...POT_ICONS.filter(([key]) => key !== base.icon).map(([key, label]) => [key, label, key])].map(([value, label, key]) => (
                <label key={label} className="pot-icon" title={t(label)}>
                  <input type="radio" name={`${id}i`} checked={icon === value} aria-label={t(label)} onChange={() => setIcon(value)} />
                  <span><Icon name={key} /></span>
                </label>
              ))}
            </div>
          </fieldset>
          {spending ? (
            <div className="pot-pick">
              <span className="pot-pick-label" id={`${id}g`}>{t('Need or want')}</span>
              <Segmented label={t('Need or want')} options={GROUPS.map(([g, label]) => [g, t(label)])} value={group} onChange={setGroup} />
              <span className="pot-note">{t('For the budget check and tips.')}</span>
            </div>
          ) : null}
        </section>

        {error ? <p className="pot-note is-error" role="alert">{error}</p> : null}
        <div className="pot-form-foot">
          {editing && pot.own ? <button className="btn is-danger" type="button" onClick={onDelete}>{t('Delete pot')}</button> : null}
          <span className="pot-form-spacer" />
          <button className="btn" type="button" onClick={onClose}>{t('Cancel')}</button>
          <button className={`btn btn-ink${saving ? ' is-busy' : ''}`} type="submit" disabled={saving || pending}>
            {pending ? t('Checking rules…') : `${editing ? t('Save') : t('Create pot')}${moves ? ` · ${t('moves {n} payment|moves {n} payments', { n: moves })}` : ''}`}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function matchesText(result) {
  if (!result) return '';
  const main = result.count ? t('matches {n} payment|matches {n} payments', { n: result.count }) : t('matches no payments yet');
  return result.stays ? `${main}; ${t('{n} more stay where they are', { n: result.stays })}` : main;
}
const fromText = (from) => from.map(({ pot, count }) => (pot === 'here' ? t('{n} already here', { n: count })
  : pot ? t('{n} move from {pot}', { n: count, pot: potName(pot) }) : t('{n} from Unsorted', { n: count }))).join(' · ');
const fromLabel = (from) => (from === 'here' ? t('Already here') : from ? potName(from) : t('Unsorted'));

function RuleCard({ text, rule, result, pending, onRemove }) {
  const [all, setAll] = useState(false);
  const list = result?.payments ?? [];
  const extra = [rule?.direction === 'in' ? t('only money in') : rule?.direction === 'out' ? t('only money out') : null,
    rule?.amountCents != null ? t('only {amount}', { amount: fmtMoney(rule.amountCents, rule.currency) }) : null].filter(Boolean).join(', ');
  return (
    <li className="pot-rule">
      <div className="pot-rule-head">
        <span><b>{text}</b>{extra ? <span className="sub">{` (${extra})`}</span> : null}{' '}
          <span className="sub">{result ? `· ${matchesText(result)}` : pending ? `· ${t('checking…')}` : ''}</span></span>
        <button className="btn btn-sm btn-icon pot-rule-x" type="button" aria-label={t('Remove rule {rule}', { rule: text })} onClick={onRemove}>×</button>
      </div>
      {result?.from.length ? <p className="pot-rule-from">{fromText(result.from)}</p> : null}
      {result?.stays ? <p className="pot-note">{t('Sorted by hand, by a recurring cost or by a rule with an amount: those don’t move.')}</p> : null}
      {list.length ? (
        <>
          <ul className="pot-rule-payments" aria-label={t('Payments {rule} matches', { rule: text })}>
            {list.slice(0, all ? list.length : 3).map((p) => (
              <li key={p.id}>
                <span className="pot-rule-who">{`${tidy(p.who)} · ${fmtShort(p.date)}`}</span>
                <span className="sub">{fromLabel(p.from)}</span>
                <Money cents={p.cents} currency={p.currency} sign={p.cents > 0} />
              </li>
            ))}
          </ul>
          {result.count > 3 ? (
            <button className="link-btn" type="button" aria-expanded={all} onClick={() => setAll((a) => !a)}>
              {all ? t('Show fewer') : result.count > list.length ? t('Show the latest {shown} of {n}', { shown: list.length, n: result.count }) : t('Show all {n} payment|Show all {n} payments', { n: result.count })}
            </button>
          ) : null}
        </>
      ) : null}
    </li>
  );
}

// ---------- the warnings ----------

function Warning({ pot, action, impact, onCancel, onConfirm }) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const del = action === 'delete';
  const name = potName(pot.name);
  const moved = impact.toPots.map(({ pot: p, count }) => goesTo(count, p));
  async function go() {
    setBusy(true); setError(null);
    try { await onConfirm(); } catch (err) { setError(err.message); setBusy(false); }
  }
  return (
    <Dialog labelledBy={`${id}h`} alert className="pot-warning" onClose={onCancel}>
      <h2 id={`${id}h`}>{del ? t('Delete “{pot}”?', { pot: name }) : t('Switch off “{pot}”?', { pot: name })}</h2>
      <ul>
        {impact.payments ? (
          <li>
            <b>{payments(impact.payments)}</b>
            {moved.length
              ? ` ${(del ? t('leave it, including past months: {where}. Another rule matches those.', { where: listOf([impact.unsorted ? goesBack(impact.unsorted) : null, ...moved].filter(Boolean)) })
                : t('leave it, including past months: {where}. Another active rule matches those.', { where: listOf([impact.unsorted ? goesBack(impact.unsorted) : null, ...moved].filter(Boolean)) }))}`
              : ` ${t('go back to Unsorted, including past months.')}`}
          </li>
        ) : <li>{t('It has no payments.')}</li>}
        {del ? (
          <>
            {impact.rules.length ? <li>{rich(t('{rules} is deleted: {list}.|{rules} are deleted: {list}.', { n: impact.rules.length, rules: <b>{t('{n} rule|{n} rules', { n: impact.rules.length })}</b>, list: impact.rules.map(ruleText).join(', ') }))}</li> : null}
            {impact.budget ? <li>{rich(t('Its {budget} and budget history are removed.', { budget: <b>{t('budget of {amount} a month', { amount: fmtMoney(impact.budget) })}</b> }))}</li> : null}
            {impact.fund ? <li>{rich(t('Its fund, holding {amount}, is removed.', { amount: <b>{fmtMoney(impact.fund.balance)}</b> }))}</li> : null}
            {impact.subscriptions ? <li>{t('{n} recurring cost loses its pot.|{n} recurring costs lose their pot.', { n: impact.subscriptions })}</li> : null}
          </>
        ) : (
          <>
            <li>{t('Its rules, budget and look are kept. Switch it on again and the rules sort matching payments again.')}</li>
            {impact.byHand ? <li>{byHand(impact.byHand)}</li> : null}
            {impact.fund ? <li>{rich(t('Its fund keeps {amount} and nothing goes in while it’s off.', { amount: <b>{fmtMoney(impact.fund.balance)}</b> }))}</li> : null}
            {impact.subscriptions ? <li>{t('Its recurring cost doesn’t sort payments while it’s off.|Its recurring costs don’t sort payments while it’s off.', { n: impact.subscriptions })}</li> : null}
          </>
        )}
      </ul>
      {del ? <p className="pot-warning-final">{t('You can’t undo this.')}</p> : null}
      <p className="pot-note">{t('Your data is backed up first.')}</p>
      {error ? <p className="pot-note is-error" role="alert">{error}</p> : null}
      <div className="pot-form-foot">
        <span className="pot-form-spacer" />
        <button className="btn" type="button" onClick={onCancel} data-autofocus>{t('Cancel')}</button>
        <button className={`btn ${del ? 'btn-over' : 'btn-ink'}${busy ? ' is-busy' : ''}`} type="button" disabled={busy} onClick={go}>
          {del ? t('Delete pot') : t('Switch off')}
        </button>
      </div>
    </Dialog>
  );
}

// "Groceries and Health", "Groceries, Health and Travel".
const listOf = (xs) => (xs.length > 1 ? t('{list} and {last}', { list: xs.slice(0, -1).join(', '), last: xs.at(-1) }) : xs[0]);
// "3 go to Groceries", "1 goes back to Unsorted"
const goesTo = (n, pot) => t('{n} goes to {pot}|{n} go to {pot}', { n, pot: potName(pot) });
const goesBack = (n) => t('{n} goes back to Unsorted|{n} go back to Unsorted', { n });
const byHand = (n) => rich(t('{payments} won’t come back by itself.|{payments} won’t come back by themselves.',
  { n, payments: <b>{t('{n} payment you sorted by hand|{n} payments you sorted by hand', { n })}</b> }));

// ---------- several switches at once (the setup guide) ----------

// Before making the marked switches: what happens to payments, budgets, funds and recurring costs, counted for
// all of them together.
export function SwitchesSummary({ impact, onCancel, onConfirm }) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const { off, on } = impact;
  const few = off.length + on.length <= 4;
  const names = (list) => list.map((p) => potName(p));
  const title = off.length && on.length
    ? t('Switch off {off}, and switch on {on}?', { off: few ? listOf(names(off)) : t('{n} pot|{n} pots', { n: off.length }), on: few ? listOf(names(on)) : t('{n} pot|{n} pots', { n: on.length }) })
    : off.length ? t('Switch off {pots}?', { pots: few ? listOf(names(off)) : t('{n} pot|{n} pots', { n: off.length }) })
    : t('Switch on {pots}?', { pots: few ? listOf(names(on)) : t('{n} pot|{n} pots', { n: on.length }) });
  const moved = impact.toPots.map(({ pot: p, count }) => goesTo(count, p));
  async function go() {
    setBusy(true); setError(null);
    try { await onConfirm(); } catch (err) { setError(err.message); setBusy(false); }
  }
  const where = listOf([impact.unsorted ? goesBack(impact.unsorted) : null, ...moved].filter(Boolean));
  return (
    <Dialog labelledBy={`${id}h`} alert className="pot-warning" onClose={onCancel}>
      <h2 id={`${id}h`}>{title}</h2>
      {few ? null : <p className="pot-switch-names">{[off.length ? t('Off: {pots}.', { pots: names(off).join(', ') }) : null, on.length ? t('On: {pots}.', { pots: names(on).join(', ') }) : null].filter(Boolean).join(' ')}</p>}
      <ul>
        {off.length ? (impact.payments ? (
          <li>
            <b>{payments(impact.payments)}</b>
            {moved.length
              ? ` ${off.length === 1 ? t('leave it, including past months: {where}. Another active rule matches those.', { where }) : t('leave them, including past months: {where}. Another active rule matches those.', { where })}`
              : ` ${t('go back to Unsorted, including past months.')}`}
          </li>
        ) : <li>{off.length === 1 ? t('It has no payments.') : t('They have no payments.')}</li>) : null}
        {impact.byHand ? <li>{byHand(impact.byHand)}</li> : null}
        {impact.into.map(({ pot: p, count, from }) => (
          <li key={p}>{rich(t('{payments} goes into {pot}: {from}. Its rules match them.|{payments} go into {pot}: {from}. Its rules match them.', {
            n: count, payments: <b>{payments(count)}</b>, pot: potName(p),
            from: from.map((f) => (f.pot ? t('{n} from {pot}', { n: f.count, pot: potName(f.pot) }) : t('{n} from Unsorted', { n: f.count }))).join(', '),
          }))}</li>
        ))}
        {off.length ? (
          <li>{off.length === 1
            ? (impact.budgets.length
              ? t('Its rules, budget of {amount} a month and look are kept. Switch it on again and its rules sort again.', { amount: fmtMoney(impact.budgets[0].cents) })
              : t('Its rules, budget and look are kept. Switch it on again and its rules sort again.'))
            : impact.budgets.length
              ? t('Their rules, budgets and look are kept, including {budgets}. Switch one on again and its rules sort again.', {
                budgets: listOf(impact.budgets.map((b) => t('{pot}’s budget of {amount} a month', { pot: potName(b.pot), amount: fmtMoney(b.cents) }))),
              })
              : t('Their rules, budgets and look are kept. Switch one on again and its rules sort again.')}</li>
        ) : null}
        {impact.funds.map((f) => (
          <li key={f.pot}>{rich(t('{pot}’s fund keeps {amount} and nothing goes in while it’s off.', { pot: potName(f.pot), amount: <b>{fmtMoney(f.balance)}</b> }))}</li>
        ))}
        {impact.subscriptions ? <li>{off.length === 1
          ? t('A recurring cost doesn’t sort payments while it’s off.|{n} recurring costs don’t sort payments while it’s off.', { n: impact.subscriptions })
          : t('A recurring cost doesn’t sort payments while its pot is off.|{n} recurring costs don’t sort payments while their pot is off.', { n: impact.subscriptions })}</li> : null}
        {impact.restarted.length ? <li>{t('The paused fund of {pots} starts again.|The paused funds of {pots} start again.', { n: impact.restarted.length, pots: listOf(names(impact.restarted)) })}</li> : null}
      </ul>
      {off.length ? <p className="pot-note">{t('Your data is backed up first.')}</p> : null}
      {error ? <p className="pot-note is-error" role="alert">{error}</p> : null}
      <div className="pot-form-foot">
        <span className="pot-form-spacer" />
        <button className="btn" type="button" onClick={onCancel} data-autofocus>{t('Cancel')}</button>
        <button className={`btn btn-ink${busy ? ' is-busy' : ''}`} type="button" disabled={busy} onClick={go}>
          {on.length && off.length ? t('Switch and go on') : off.length ? t('Switch off and go on') : t('Switch on and go on')}
        </button>
      </div>
    </Dialog>
  );
}
