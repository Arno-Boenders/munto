'use client';
// The Pots page: every pot, on or off; a form to make one or change it (with a preview of what its rules
// would sort); and the warnings before switching one off or deleting it.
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
      await api('/api/pots/switch', { method: 'POST', body: { name: pot.name, on: true } });
      toast(`${pot.name} is on again`);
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

function PotRow({ pot, busy, onSwitch, onEdit, onDelete }) {
  const l = look(pot.name);
  const meta = [
    groupName(pot.group),
    pot.on ? (pot.payments ? plural(pot.payments, 'payment') : 'no payments') : null,
    pot.rules.length ? plural(pot.rules.length, 'rule') : null,
    pot.own ? 'your pot' : null,
  ].filter(Boolean).join(' · ');
  return (
    <li className={`pot-row${pot.on ? '' : ' is-off'}`}>
      <span className="swatch" style={{ '--c': pot.on ? l.color : 'var(--muted)' }}><Icon name={l.icon} /></span>
      <span className="pot-row-text">
        <b>{pot.name}</b>
        {meta ? <span className="sub">{meta}</span> : null}
      </span>
      {pot.locked ? <span className="sub pot-row-always">Always on</span> : (
        <button className="switch" type="button" role="switch" aria-checked={pot.on} aria-label={pot.name}
          title={pot.on ? `Switch ${pot.name} off` : `Switch ${pot.name} on`} aria-disabled={busy || undefined} onClick={() => { if (!busy) onSwitch(); }}>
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
function Dialog({ labelledBy, alert = false, className = '', onClose, children }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const d = ref.current;
    const back = document.activeElement;
    if (!d.open) d.showModal();
    return () => {
      if (d.open) d.close();
      if (back?.isConnected && back !== document.body) back.focus();
    };
  }, []);
  return (
    <dialog ref={ref} className={`modal ${className}`.trim()} role={alert ? 'alertdialog' : undefined} aria-labelledby={labelledBy}
      onCancel={(e) => { e.preventDefault(); onClose(); }}>
      {children}
    </dialog>
  );
}

// ---------- the form ----------

function PotForm({ pot, names, onClose, onSaved, onDelete }) {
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
        toast(`${name.trim()} is a pot now${moves ? ` · ${plural(moves, 'payment')} sorted into it` : ''}`);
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
            <input type="text" value={name} maxLength={80} autoFocus autoComplete="off" onChange={(e) => setName(e.target.value)} /></label>
        )}
        <label className="field-col pot-field"><span>What goes in here? <i>Optional</i></span>
          <input type="text" value={description} maxLength={200} placeholder="e.g. Food, the vet and toys for the dog" onChange={(e) => setDescription(e.target.value)} />
          <span className="pot-note">{config.aiConfigured
            ? `Sent to ${config.aiSentTo ?? 'your AI'} with the pot’s name, to help it suggest this pot. It doesn’t sort anything by itself.`
            : 'Only for AI suggestions, which are off. It doesn’t sort anything by itself.'}</span>
        </label>

        <section className="pot-form-section" aria-labelledby={`${id}r`}>
          <h3 id={`${id}r`}>Sort automatically <i>Optional</i></h3>
          <p className="pot-form-lead">Add a shop or payee, or a word from the payment’s description. Any payment containing it goes into this pot.</p>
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

          <div className="pot-how">
            <b>How rules work</b>
            <ul>
              <li>The text can be anywhere in the payee name or description. Capitals don’t matter. At least 3 characters.</li>
              <li>One matching rule is enough. Your new rules go before older ones; rules with an amount still go first.</li>
              <li>They apply to money out and in, so a refund lands in the same pot.</li>
              <li>Payments you sorted by hand stay where they are. So do your subscriptions’ payments.</li>
            </ul>
          </div>
          <p className="pot-note">No rules? Sort payments yourself, or approve AI suggestions.</p>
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
              <span className="pot-note">Used by the budget check and savings tips.</span>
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
      {result?.stays ? <p className="pot-note">Sorted by hand, by a subscription or by a rule with an amount: those don’t move.</p> : null}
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
            {impact.subscriptions ? <li>{`${plural(impact.subscriptions, 'subscription')} lose${impact.subscriptions === 1 ? 's' : ''} its pot.`}</li> : null}
          </>
        ) : (
          <>
            <li>Its rules, budget and look are kept. Switch it on again and the rules sort matching payments again.</li>
            {impact.byHand ? <li><b>{`${plural(impact.byHand, 'payment')} you sorted by hand`}</b> won’t come back by themselves.</li> : null}
            {impact.fund ? <li>{'Its fund keeps '}<b>{fmtMoney(impact.fund.balance)}</b>{' and nothing goes in while it’s off.'}</li> : null}
            {impact.subscriptions ? <li>{`Its ${impact.subscriptions === 1 ? 'subscription doesn’t' : 'subscriptions don’t'} sort payments while it’s off.`}</li> : null}
          </>
        )}
      </ul>
      {del ? <p className="pot-warning-final">You can’t undo this.</p> : null}
      <p className="pot-note">Your data is backed up first.</p>
      {error ? <p className="pot-note is-error" role="alert">{error}</p> : null}
      <div className="pot-form-foot">
        <span className="pot-form-spacer" />
        <button className="btn" type="button" onClick={onCancel} autoFocus>Cancel</button>
        <button className={`btn ${del ? 'btn-over' : 'btn-ink'}${busy ? ' is-busy' : ''}`} type="button" disabled={busy} onClick={go}>
          {del ? 'Delete pot' : 'Switch off'}
        </button>
      </div>
    </Dialog>
  );
}
