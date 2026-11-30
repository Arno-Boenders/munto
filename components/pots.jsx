'use client';
// The Pots page: every pot, on or off; a form to make one or change it (with a preview of what its rules
// would sort); and the warnings before switching one off or deleting it. The setup guide's Pots step and the
// Overview's "+ New pot" use the row, the form and the summary of several switches from here.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { POT_COLORS, POT_ICONS, defaultLook, look } from '@/lib/look.js';
import { fmtMoney, fmtShort, plural, ruleWords, tidy } from '@/lib/format.js';
import { api, useApp } from './app.jsx';
import { Icon, Money, Segmented, Spinner } from './ui.jsx';

const GROUPS = [['needs', 'Need'], ['wants', 'Want']];
const groupName = (g) => (g === 'needs' ? 'Need' : g === 'wants' ? 'Want' : null);
const ruleText = (match) => ruleWords(match).map((w) => w.text).join(' or ');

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
      const { payments } = await api('/api/pots/switch', { method: 'POST', body: { name: pot.name, on: true } });
      toast(`${pot.name} is on${pot.firstOn ? '' : ' again'}${payments ? ` · ${plural(payments, 'payment')} in it` : ''}`);
      changed();
    } catch (err) { toast(err.message); }
    setBusy(null);
  }
  async function confirm() {
    const { pot, action } = warning;
    if (action === 'delete') await api('/api/pots/delete', { method: 'POST', body: { name: pot.name } });
    else await api('/api/pots/switch', { method: 'POST', body: { name: pot.name, on: false } });
    setWarning(null);
    toast(action === 'delete' ? `${pot.name} deleted` : `${pot.name} is switched off`);
    changed();
  }

  return (
    <div>
      <div className="page-head">
        <h1>Pots</h1>
        <button className="btn btn-ink" type="button" onClick={() => setForm({ pot: null })}><Icon name="plus" />New pot</button>
      </div>

      <section aria-labelledby="pots-on-h">
        <h2 id="pots-on-h" className="pots-list-h">Your pots</h2>
        <ul className="pot-rows">
          {on.map((p) => (
            <PotRow key={p.name} pot={p} busy={busy === p.name}
              onSwitch={() => ask(p, 'off')} onEdit={() => setForm({ pot: p })} />
          ))}
        </ul>
      </section>

      {off.length ? (
        <section className="section" aria-labelledby="pots-off-h">
          <h2 id="pots-off-h" className="pots-list-h">Switched off</h2>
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
  const meta = [
    groupName(pot.group),
    counts ? (pot.payments ? plural(pot.payments, 'payment') : 'no payments') : null,
    pot.rules.length ? plural(pot.rules.length, 'rule') : null,
    pot.own ? 'your pot' : null,
  ].filter(Boolean).join(' · ');
  return (
    <li className={`pot-row${on ? '' : ' is-off'}`}>
      <span className="swatch" style={{ '--c': on ? l.color : 'var(--muted)' }}><Icon name={l.icon} /></span>
      <span className="pot-row-text">
        <b>{pot.name}</b>
        {meta ? <span className="sub">{meta}</span> : null}
        {lines.filter((x) => x?.text).map((x) => <span key={x.text} className={`sub${x.strong ? ' pot-row-mark' : ''}`}>{x.text}</span>)}
      </span>
      {pot.locked ? <span className="sub pot-row-always">Always on</span> : (
        <button className="switch" type="button" role="switch" aria-checked={on} aria-label={pot.name}
          title={on ? `Switch ${pot.name} off` : `Switch ${pot.name} on`} aria-disabled={busy || undefined} onClick={() => { if (!busy) onSwitch(); }}>
          <span />
        </button>
      )}
      {onEdit ? <button className="btn btn-sm" type="button" aria-label={`Edit ${pot.name}`} onClick={onEdit}>Edit</button> : null}
      {onDelete ? <button className="btn btn-sm is-danger" type="button" aria-label={`Delete ${pot.name}`} aria-disabled={busy || undefined} onClick={() => { if (!busy) onDelete(); }}>Delete</button> : null}
    </li>
  );
}

// A native modal dialog: it keeps focus inside, Escape closes it, and focus goes back where it was. A layout
// effect, so it closes while still in the page (a passive effect's cleanup runs after React removed it, and
// focus would fall to the page itself).
export function Dialog({ labelledBy, alert = false, className = '', onClose, children }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const d = ref.current;
    const back = document.activeElement;
    if (!d.open) d.showModal();
    // The dialog would focus its first button, the ×: start where you'd type, or on Cancel.
    d.querySelector('[data-autofocus]')?.focus();
    return () => {
      if (d.open) d.close();
      if (back?.isConnected && back !== document.body) back.focus();
    };
  }, []);
  return (
    <dialog ref={ref} className={`modal ${className}`.trim()} role={alert ? 'alertdialog' : undefined} aria-labelledby={labelledBy}
      onCancel={(e) => { e.preventDefault(); onClose(); }}>
      {/* Stays in the corner while a long form scrolls. */}
      <div className="modal-close"><button className="btn btn-sm btn-icon" type="button" aria-label="Close" title="Close" onClick={onClose}>×</button></div>
      {children}
    </dialog>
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
  const rules = [...added, ...(draftText.length >= 3 && !added.some((r) => r.toLowerCase() === draftText.toLowerCase()) ? [draftText] : [])];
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
    if (draftText.length < 3) { setError('A rule needs at least 3 characters'); return; }
    if (!added.some((r) => r.toLowerCase() === draftText.toLowerCase())) setAdded((a) => [draftText, ...a]);
    setDraft('');
    setError(null);
  }

  async function save(e) {
    e.preventDefault();
    if (!editing && name.trim().length < 2) { setError('Give the pot a name'); return; }
    if (!editing && names.some((n) => n.toLowerCase() === name.trim().toLowerCase())) { setError(`There’s already a pot called ${name.trim()}`); return; }
    setSaving(true); setError(null);
    try {
      if (editing) {
        const body = { name: pot.name, addRules: rules, removeRules: removed };
        if ((description.trim() || null) !== (pot.description ?? null)) body.description = description.trim() || null;
        if (color !== pot.color) body.color = color;
        if (icon !== pot.icon) body.icon = icon;
        if (spending && group !== pot.group) body.group = group;
        await api('/api/pots/update', { method: 'POST', body });
        toast(`${pot.name} saved${moves ? ` · ${plural(moves, 'payment')} moved` : ''}`);
      } else {
        await api('/api/pots', { method: 'POST', body: { name: name.trim(), description: description.trim() || null, color, icon, group, rules } });
        if (onCreated) onCreated(name.trim(), moves);
        else toast(`${name.trim()} is a pot now${moves ? ` · ${plural(moves, 'payment')} sorted into it` : ''}`);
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
          <h2 id={`${id}h`}>{editing ? pot.name : 'New pot'}</h2>
        </div>

        {editing ? null : (
          <label className="field-col pot-field"><span>Name</span>
            <input type="text" value={name} maxLength={80} data-autofocus autoComplete="off" onChange={(e) => setName(e.target.value)} /></label>
        )}
        <label className="field-col pot-field"><span>What goes in here? <i>Optional</i></span>
          <input type="text" value={description} maxLength={200} data-autofocus={editing || undefined} placeholder="e.g. Food, the vet and toys for the dog" onChange={(e) => setDescription(e.target.value)} />
          <span className="pot-note">{config.aiConfigured
            ? `Sent to ${config.aiSentTo ?? 'your AI'} with the pot’s name, for its suggestions.`
            : 'For AI suggestions, which are off.'}</span>
        </label>

        <section className="pot-form-section" aria-labelledby={`${id}r`}>
          <h3 id={`${id}r`}>Sort automatically <i>Optional</i></h3>
          <p className="pot-form-lead">Payments containing a shop, payee or word go into this pot.</p>
          <div className="pot-rule-add">
            <input type="text" aria-label="Shop, payee or word" placeholder="Shop, payee or word" value={draft} maxLength={100} autoComplete="off"
              onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addRule(); } }} />
            <button className="btn" type="button" onClick={addRule} disabled={!draftText}>Add</button>
          </div>
          {draftText.length >= 3 && !added.some((r) => r.toLowerCase() === draftText.toLowerCase()) ? (
            <p className="pot-note pot-draft" aria-live="polite">
              {seen ? <><b>{draftText}</b>{` ${matchesText(seen.rules.at(-1))}. Press Add or Enter to keep it.`}</> : <><Spinner /> Looking…</>}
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
                  <span><s>{ruleText(r.match)}</s> <span className="sub">· removed when you save</span></span>
                  <button className="link-btn" type="button" onClick={() => setRemoved((x) => x.filter((y) => y !== r))}>Undo</button>
                </li>
              ))}
            </ul>
          ) : null}
          {seen && editing && seen.leaving ? <p className="pot-note">{`${plural(seen.leaving, 'payment')} leave this pot: back to Unsorted, or to the pot of another rule that matches.`}</p> : null}
          {preview.error && preview.key === key ? <p className="pot-note is-error" role="alert">{preview.error}</p> : null}
          {note && wanted ? <p className="pot-note">{note}</p> : null}

          <details className="pot-how">
            <summary><span className="pot-how-mark" aria-hidden="true">?</span>How rules work</summary>
            <ul>
              <li>Matches the payee name or description, ignoring capitals. At least 3 characters.</li>
              <li>One matching rule is enough. New rules go before older ones, but after rules with an amount.</li>
              <li>Works for money out and in, so refunds land here too.</li>
              <li>Hand-sorted and recurring cost payments don’t move.</li>
              <li>Without rules, sort by hand or approve AI suggestions.</li>
            </ul>
          </details>
        </section>

        <section className="pot-form-section" aria-labelledby={`${id}l`}>
          <h3 id={`${id}l`}>{spending ? 'Look and budget check' : 'Look'} <i>Optional</i></h3>
          <fieldset className="pot-pick">
            <legend>Colour</legend>
            <div className="pot-pick-row">
              {[[null, 'Default colour', base.color], ...POT_COLORS.filter(([hex]) => hex !== base.color).map(([hex, label]) => [hex, label, hex])].map(([value, label, hex]) => (
                <label key={label} className="pot-color" title={label}>
                  <input type="radio" name={`${id}c`} checked={color === value} aria-label={label} onChange={() => setColor(value)} />
                  <span style={{ '--c': hex }} />
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="pot-pick">
            <legend>Icon</legend>
            <div className="pot-pick-row">
              {[[null, 'Default icon', base.icon], ...POT_ICONS.filter(([key]) => key !== base.icon).map(([key, label]) => [key, label, key])].map(([value, label, key]) => (
                <label key={label} className="pot-icon" title={label}>
                  <input type="radio" name={`${id}i`} checked={icon === value} aria-label={label} onChange={() => setIcon(value)} />
                  <span><Icon name={key} /></span>
                </label>
              ))}
            </div>
          </fieldset>
          {spending ? (
            <div className="pot-pick">
              <span className="pot-pick-label" id={`${id}g`}>Need or want</span>
              <Segmented label="Need or want" options={GROUPS} value={group} onChange={setGroup} />
              <span className="pot-note">For the budget check and tips.</span>
            </div>
          ) : null}
        </section>

        {error ? <p className="pot-note is-error" role="alert">{error}</p> : null}
        <div className="pot-form-foot">
          {editing && pot.own ? <button className="btn is-danger" type="button" onClick={onDelete}>Delete pot</button> : null}
          <span className="pot-form-spacer" />
          <button className="btn" type="button" onClick={onClose}>Cancel</button>
          <button className={`btn btn-ink${saving ? ' is-busy' : ''}`} type="submit" disabled={saving || pending}>
            {pending ? 'Checking rules…' : `${editing ? 'Save' : 'Create pot'}${moves ? ` · moves ${plural(moves, 'payment')}` : ''}`}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function matchesText(result) {
  if (!result) return '';
  const main = result.count ? `matches ${plural(result.count, 'payment')}` : 'matches no payments yet';
  return result.stays ? `${main}; ${result.stays} more stay where they are` : main;
}
const fromText = (from) => from.map(({ pot, count }) => (pot === 'here' ? `${count} already here` : pot ? `${count} move from ${pot}` : `${count} from Unsorted`)).join(' · ');
const fromLabel = (from) => (from === 'here' ? 'Already here' : from ?? 'Unsorted');

function RuleCard({ text, rule, result, pending, onRemove }) {
  const [all, setAll] = useState(false);
  const payments = result?.payments ?? [];
  const extra = [rule?.direction === 'in' ? 'only money in' : rule?.direction === 'out' ? 'only money out' : null,
    rule?.amountCents != null ? `only ${fmtMoney(rule.amountCents)}` : null].filter(Boolean).join(', ');
  return (
    <li className="pot-rule">
      <div className="pot-rule-head">
        <span><b>{text}</b>{extra ? <span className="sub">{` (${extra})`}</span> : null}{' '}
          <span className="sub">{result ? `· ${matchesText(result)}` : pending ? '· checking…' : ''}</span></span>
        <button className="btn btn-sm btn-icon pot-rule-x" type="button" aria-label={`Remove rule ${text}`} onClick={onRemove}>×</button>
      </div>
      {result?.from.length ? <p className="pot-rule-from">{fromText(result.from)}</p> : null}
      {result?.stays ? <p className="pot-note">Sorted by hand, by a recurring cost or by a rule with an amount: those don’t move.</p> : null}
      {payments.length ? (
        <>
          <ul className="pot-rule-payments" aria-label={`Payments ${text} matches`}>
            {payments.slice(0, all ? payments.length : 3).map((p) => (
              <li key={p.id}>
                <span className="pot-rule-who">{`${tidy(p.who)} · ${fmtShort(p.date)}`}</span>
                <span className="sub">{fromLabel(p.from)}</span>
                <Money cents={p.cents} sign={p.cents > 0} />
              </li>
            ))}
          </ul>
          {result.count > 3 ? (
            <button className="link-btn" type="button" aria-expanded={all} onClick={() => setAll((a) => !a)}>
              {all ? 'Show fewer' : result.count > payments.length ? `Show the latest ${payments.length} of ${result.count}` : `Show all ${plural(result.count, 'payment')}`}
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
  const goes = (n) => `${n} ${n === 1 ? 'goes' : 'go'}`;
  const moved = impact.toPots.map(({ pot: p, count }) => `${goes(count)} to ${p}`);
  const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0]);
  async function go() {
    setBusy(true); setError(null);
    try { await onConfirm(); } catch (err) { setError(err.message); setBusy(false); }
  }
  return (
    <Dialog labelledBy={`${id}h`} alert className="pot-warning" onClose={onCancel}>
      <h2 id={`${id}h`}>{del ? `Delete “${pot.name}”?` : `Switch off “${pot.name}”?`}</h2>
      <ul>
        {impact.payments ? (
          <li>
            <b>{plural(impact.payments, 'payment')}</b>
            {moved.length
              ? ` leave it, including past months: ${list([impact.unsorted ? `${goes(impact.unsorted)} back to Unsorted` : null, ...moved].filter(Boolean))}. Another ${del ? '' : 'active '}rule matches those.`
              : ' go back to Unsorted, including past months.'}
          </li>
        ) : <li>It has no payments.</li>}
        {del ? (
          <>
            {impact.rules.length ? <li><b>{plural(impact.rules.length, 'rule')}</b>{` ${impact.rules.length === 1 ? 'is' : 'are'} deleted: ${impact.rules.map(ruleText).join(', ')}.`}</li> : null}
            {impact.budget ? <li>Its <b>{`budget of ${fmtMoney(impact.budget)} a month`}</b> and budget history are removed.</li> : null}
            {impact.fund ? <li>{'Its fund, holding '}<b>{fmtMoney(impact.fund.balance)}</b>, is removed.</li> : null}
            {impact.subscriptions ? <li>{`${plural(impact.subscriptions, 'recurring cost')} ${impact.subscriptions === 1 ? 'loses its' : 'lose their'} pot.`}</li> : null}
          </>
        ) : (
          <>
            <li>Its rules, budget and look are kept. Switch it on again and the rules sort matching payments again.</li>
            {impact.byHand ? <li><b>{`${plural(impact.byHand, 'payment')} you sorted by hand`}</b>{` won’t come back by ${impact.byHand === 1 ? 'itself' : 'themselves'}.`}</li> : null}
            {impact.fund ? <li>{'Its fund keeps '}<b>{fmtMoney(impact.fund.balance)}</b>{' and nothing goes in while it’s off.'}</li> : null}
            {impact.subscriptions ? <li>{`Its ${impact.subscriptions === 1 ? 'recurring cost doesn’t' : 'recurring costs don’t'} sort payments while it’s off.`}</li> : null}
          </>
        )}
      </ul>
      {del ? <p className="pot-warning-final">You can’t undo this.</p> : null}
      <p className="pot-note">Your data is backed up first.</p>
      {error ? <p className="pot-note is-error" role="alert">{error}</p> : null}
      <div className="pot-form-foot">
        <span className="pot-form-spacer" />
        <button className="btn" type="button" onClick={onCancel} data-autofocus>Cancel</button>
        <button className={`btn ${del ? 'btn-over' : 'btn-ink'}${busy ? ' is-busy' : ''}`} type="button" disabled={busy} onClick={go}>
          {del ? 'Delete pot' : 'Switch off'}
        </button>
      </div>
    </Dialog>
  );
}

// ---------- several switches at once (the setup guide) ----------

const listOf = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0]);
const goesTo = (n) => `${n} ${n === 1 ? 'goes' : 'go'}`;

// Before making the marked switches: what happens to payments, budgets, funds and recurring costs, counted for
// all of them together.
export function SwitchesSummary({ impact, onCancel, onConfirm }) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const { off, on } = impact;
  const few = off.length + on.length <= 4;
  const title = [off.length ? `switch off ${few ? listOf(off) : plural(off.length, 'pot')}` : null,
    on.length ? `switch on ${few ? listOf(on) : plural(on.length, 'pot')}` : null].filter(Boolean).join(', and ');
  const them = off.length === 1 ? 'it' : 'them';
  const moved = impact.toPots.map(({ pot: p, count }) => `${goesTo(count)} to ${p}`);
  async function go() {
    setBusy(true); setError(null);
    try { await onConfirm(); } catch (err) { setError(err.message); setBusy(false); }
  }
  return (
    <Dialog labelledBy={`${id}h`} alert className="pot-warning" onClose={onCancel}>
      <h2 id={`${id}h`}>{`${title[0].toUpperCase()}${title.slice(1)}?`}</h2>
      {few ? null : <p className="pot-switch-names">{[off.length ? `Off: ${off.join(', ')}.` : null, on.length ? `On: ${on.join(', ')}.` : null].filter(Boolean).join(' ')}</p>}
      <ul>
        {off.length ? (impact.payments ? (
          <li>
            <b>{plural(impact.payments, 'payment')}</b>
            {moved.length
              ? ` leave ${them}, including past months: ${listOf([impact.unsorted ? `${goesTo(impact.unsorted)} back to Unsorted` : null, ...moved].filter(Boolean))}. Another active rule matches those.`
              : ' go back to Unsorted, including past months.'}
          </li>
        ) : <li>{off.length === 1 ? 'It has no payments.' : 'They have no payments.'}</li>) : null}
        {impact.byHand ? <li><b>{`${plural(impact.byHand, 'payment')} you sorted by hand`}</b>{` won’t come back by ${impact.byHand === 1 ? 'itself' : 'themselves'}.`}</li> : null}
        {impact.into.map(({ pot: p, count, from }) => (
          <li key={p}><b>{plural(count, 'payment')}</b>{` ${count === 1 ? 'goes' : 'go'} into ${p}: ${from.map((f) => `${f.count} from ${f.pot ?? 'Unsorted'}`).join(', ')}. Its rules match them.`}</li>
        ))}
        {off.length ? (
          <li>{off.length === 1
            ? `Its rules, ${impact.budgets.length ? `budget of ${fmtMoney(impact.budgets[0].cents)} a month` : 'budget'} and look are kept. Switch it on again and its rules sort again.`
            : `Their rules, budgets and look are kept${impact.budgets.length
              ? `, including ${listOf(impact.budgets.map((b) => `${b.pot}’s budget of ${fmtMoney(b.cents)} a month`))}`
              : ''}. Switch one on again and its rules sort again.`}</li>
        ) : null}
        {impact.funds.map((f) => (
          <li key={f.pot}>{`${f.pot}’s fund keeps `}<b>{fmtMoney(f.balance)}</b>{' and nothing goes in while it’s off.'}</li>
        ))}
        {impact.subscriptions ? <li>{`${impact.subscriptions === 1 ? 'A recurring cost doesn’t' : `${impact.subscriptions} recurring costs don’t`} sort payments while ${off.length === 1 ? 'it’s' : impact.subscriptions === 1 ? 'its pot is' : 'their pot is'} off.`}</li> : null}
        {impact.restarted.length ? <li>{`The paused ${impact.restarted.length === 1 ? 'fund' : 'funds'} of ${listOf(impact.restarted)} ${impact.restarted.length === 1 ? 'starts' : 'start'} again.`}</li> : null}
      </ul>
      {off.length ? <p className="pot-note">Your data is backed up first.</p> : null}
      {error ? <p className="pot-note is-error" role="alert">{error}</p> : null}
      <div className="pot-form-foot">
        <span className="pot-form-spacer" />
        <button className="btn" type="button" onClick={onCancel} data-autofocus>Cancel</button>
        <button className={`btn btn-ink${busy ? ' is-busy' : ''}`} type="button" disabled={busy} onClick={go}>
          {on.length && off.length ? 'Switch and go on' : off.length ? 'Switch off and go on' : 'Switch on and go on'}
        </button>
      </div>
    </Dialog>
  );
}
