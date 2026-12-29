'use client';
// Small building blocks shared by every page.
import { Fragment, ViewTransition, createElement, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ICONS, look } from '@/lib/look.js';
import { fmtMoney, fmtMonth, moneyStyle, signed } from '@/lib/format.js';
import { msg, potName, t } from '@/lib/i18n.js';
import { api, useApp } from './app.jsx';

export function Icon({ name }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
      <path d={ICONS[name] ?? ICONS.other} />
    </svg>
  );
}

// Munto's mark: a jar with coins in it, the same in the browser tab and the app icon (build/icon.svg).
export function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
      <path className="coins" d="M5 19h22v7.5a3.5 3.5 0 0 1-3.5 3.5h-15A3.5 3.5 0 0 1 5 26.5z" />
      <path className="rows" d="M6 22.7h20M6 26.3h20" />
      <path className="glass" d="M10.5 7h11v1.5c0 1.5 5 3 5.5 6.5v11.5a3.5 3.5 0 0 1-3.5 3.5h-15A3.5 3.5 0 0 1 5 26.5V15c.5-3.5 5.5-5 5.5-6.5z" />
      <rect className="lid" x="9" y="2" width="14" height="4.5" rx="1.5" />
    </svg>
  );
}

// A translated text with markup in its placeholders (t() gives a list of pieces then), for the page: rich()
// around a t() whose {amount} is a <b>, say.
export const rich = (text) => (typeof text === 'string' ? text : createElement(Fragment, null, ...text));

// Something is working in the background. The words next to it say what.
export const Spinner = () => <span className="spinner" aria-hidden="true" />;

// An amount, with even-width digits so columns line up. The home currency, unless a `currency` says otherwise.
// `spaced` sets the plus or minus a little apart from the currency sign.
export function Money({ cents, sign = false, spaced = false, currency, className = '' }) {
  const mark = spaced && (cents < 0 ? '−' : sign && cents > 0 ? '+' : null);
  return (
    <span className={`money ${className}`.trim()}>
      {mark ? <><span className="money-sign">{mark}</span>{fmtMoney(Math.abs(cents), currency)}</> : sign ? signed(cents, currency) : fmtMoney(cents, currency)}
    </span>
  );
}

// Under an amount in another currency (`t`: a transaction): what it counts as in yours ("≈ € 12,30"), or that it
// doesn't count until Munto has the ECB's rate for it (or never, for a currency the ECB has no rate for).
export function Converted({ t: tx, className = '' }) {
  if (!tx.currency || tx.currency === moneyStyle().currency) return null;
  return tx.home_cents == null
    ? <span className={`converted ${className}`.trim()} title={t('Not in your totals: there’s no exchange rate for it yet')}>{t('not counted')}</span>
    : <span className={`converted ${className}`.trim()} title={t('Converted at the European Central Bank’s rate of that day')}>{`≈ ${fmtMoney(tx.home_cents)}`}</span>;
}

export function Swatch({ category, size = '' }) {
  const l = look(category);
  return <span className={`swatch ${size}`.trim()} style={{ '--c': l.color }}><Icon name={l.icon} /></span>;
}

export const Dot = ({ category, color }) => <span className="dot" style={{ '--c': color ?? look(category).color }} />;

// The jar: it fills as you spend, and its shoulder is the budget (or the usual, without one). A dashed line
// across it marks the usual, labelled (`usualText`) while the pot is hovered. Over budget, the lid no longer closes and coins pile up in the neck.
// The same jar shows a pot's fill everywhere: big on a pot card, small (`jar-mini`) in lists.
const JAR = 'M27 18h26v6c0 3 13 6 15 14v50a10 10 0 0 1-10 10H22a10 10 0 0 1-10-10V38c2-8 15-11 15-14z';
export function Jar({ fill, usual = null, usualText = null, over = false, grown = true, className = '', style }) {
  const id = useId();
  const top = 34, h = 62;
  // Over budget only shows once the jar has filled, so the coins rise first and then the lid pops.
  const popped = over && grown;
  const level = !grown ? 0 : over ? 1 : Math.max(0, Math.min(1, fill));
  return (
    <svg className={`jar${popped ? ' is-over' : ''} ${className}`.trim()} viewBox="0 0 80 100" aria-hidden="true" style={style}>
      <defs>
        <clipPath id={`${id}j`}><path d={JAR} /></clipPath>
        <pattern id={`${id}s`} width="8" height="6" patternUnits="userSpaceOnUse">
          <rect className="jar-coin" width="8" height="6" /><rect className="jar-stack" y="5" width="8" height="1" />
        </pattern>
      </defs>
      <path className="jar-glass" d={JAR} />
      {/* The coins: a full column moved down by how empty the jar is, clipped to the jar (the clip sits on the
          group so it doesn't move along). Moving it is a transform, which the browser doesn't repaint. */}
      <g clipPath={`url(#${id}j)`}>
        <rect className="jar-level" x="0" y="18" width="80" height="82" fill={`url(#${id}s)`}
          style={{ '--y': `${popped ? 0 : Math.min(82, top + h * (1 - level) - 18)}px` }} />
      </g>
      <path className="jar-edge" d={JAR} />
      {usual != null && !popped && usual > 0 && usual < 1 ? (
        <g className="jar-usual">
          <path clipPath={`url(#${id}j)`} d={`M0 ${top + h * (1 - usual)}H80`} />
          {usualText ? <text x="40" y={top + h * (1 - usual) - 5}>{usualText}</text> : null}
        </g>
      ) : null}
      {/* Always there, so going over can animate: CSS pops the lid and lets the coins spill (.is-over). */}
      <g className="jar-spill"><ellipse cx="33" cy="24" rx="7" ry="2.6" /><ellipse cx="46" cy="21" rx="7" ry="2.6" /><ellipse cx="40" cy="16.5" rx="7" ry="2.6" /></g>
      <rect className="jar-lid" x="20" y="6" width="40" height="10" rx="2.5" />
    </svg>
  );
}

// A pot's jar that is the same jar on another page: going from the Overview to the Budget page, or to the pot's
// transactions, it flies from the pot's card to its place there (.jar-morph in app/globals.css). The name is
// the pot's, made safe for CSS.
export const jarName = (category) => `jar-${[...category].map((c) => (/[a-z0-9]/i.test(c) ? c : `_${c.codePointAt(0).toString(16)}_`)).join('')}`;
export function PotJar({ category, ...props }) {
  return <ViewTransition name={jarName(category)} share="jar-morph" default="none"><Jar {...props} /></ViewTransition>;
}

// A segmented control: options is [[value, label], ...].
export function Segmented({ options, value, onChange, label, className = '' }) {
  return (
    <div className={`segmented ${className}`.trim()} role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={String(v === value)} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  );
}

// A native select dressed as a coloured category chip. Controlled: the parent owns `value`.
// "+ New category…" asks for a name, creates it, then selects it.
export function CategoryChip({ value, onChange, label, includeNone = true, wide = false, placeholder }) {
  const { config, refresh, toast } = useApp();
  const [extra, setExtra] = useState([]);
  const [adding, setAdding] = useState(false); // "+ New pot…" turns the chip into a field for its name
  const categories = [...config.categories, ...extra.filter((c) => !config.categories.includes(c))];
  const color = look(value || null).color;

  function change(e) {
    if (e.target.value === '__new') setAdding(true);
    else onChange(e.target.value);
  }
  async function add(name) {
    name = name.trim();
    if (!name) { setAdding(false); return; }
    try {
      await api('/api/categories', { method: 'POST', body: { name } });
    } catch (err) { toast(err.message); return; }
    setExtra((x) => [...x, name]);
    setAdding(false);
    refresh();
    onChange(name);
  }

  if (adding) {
    return (
      <form className="chip-new" onSubmit={(e) => { e.preventDefault(); add(e.currentTarget.elements.name.value); }}>
        <input name="name" type="text" autoFocus placeholder={t('Name of the new pot')} aria-label={t('New pot ({label})', { label })}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setAdding(false); } }} onBlur={(e) => { if (!e.target.value.trim()) setAdding(false); }} />
        <button className="btn btn-sm btn-ink" type="submit">{t('Add')}</button>
      </form>
    );
  }

  return (
    <span className={`chip-select${wide ? ' is-wide' : ''}${value ? '' : ' is-empty'}`} style={{ '--c': color }}>
      <span className="dot" style={{ '--c': color }} />
      <select aria-label={label} value={value ?? ''} onChange={change}>
        {placeholder ? <option value="">{placeholder}</option> : null}
        {includeNone ? <option value="">{t('Unsorted')}</option> : null}
        {categories.map((c) => <option key={c} value={c}>{potName(c)}</option>)}
        <option value="__new">{t('+ New pot…')}</option>
      </select>
    </span>
  );
}

// ‹ September 2026 ›  (months are newest first)
export function MonthStepper({ months, month, onPick, allowAll = false }) {
  const i = months.indexOf(month);
  const older = month ? months[i + 1] : null;
  const newer = month ? months[i - 1] : null;
  // ← and → step through the months from anywhere on the page.
  useKey('ArrowLeft', () => (older ? onPick(older) : false));
  useKey('ArrowRight', () => (newer ? onPick(newer) : false));
  return (
    <div className="stepper">
      <button className="btn btn-ghost btn-icon" type="button" aria-label={t('Previous month')} title={t('Previous month (←)')} aria-keyshortcuts="ArrowLeft" disabled={!older} onClick={() => onPick(older)}>
        <Icon name="left" />
      </button>
      <span className="stepper-label">
        {month ? fmtMonth(month) : t('All months')}
        <select aria-label={t('Month')} value={month ?? ''} onChange={(e) => onPick(e.target.value)}>
          {allowAll ? <option value="">{t('All months')}</option> : null}
          {months.map((m) => <option key={m} value={m}>{fmtMonth(m)}</option>)}
        </select>
      </span>
      <button className="btn btn-ghost btn-icon" type="button" aria-label={t('Next month')} title={t('Next month (→)')} aria-keyshortcuts="ArrowRight" disabled={!newer} onClick={() => onPick(newer)}>
        <Icon name="right" />
      </button>
    </div>
  );
}

// Runs the same thing as `npm run sync`: pulls new transactions from the bank and sorts them by your rules.
// onOutput receives the sync log; without it, errors point to the Accounts page. While it runs, a slim line
// runs under the page's title (.page-head:has(.sync-btn.is-busy)), and the toast says how it went.
// onBusy(true/false): the sync started or ended.
export function SyncButton({ small = false, onOutput, onBusy }) {
  const { toast, refresh, router } = useApp();
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    onBusy?.(true);
    try {
      const result = await api('/api/sync', { method: 'POST', body: {} });
      onOutput?.(result.output || t('Done.'));
      const unsorted = Number(result.output?.match(/(\d+) transactions need a category/)?.[1] ?? 0);
      if (!result.ok) toast(t('Sync had errors'), onOutput ? undefined : { label: t('See log'), run: () => router.push('/accounts') });
      else if (unsorted) toast(t('Synced · {n} transaction to sort|Synced · {n} transactions to sort', { n: unsorted }), { label: t('Sort them'), run: () => router.push('/review') });
      else toast(t('Synced · everything is sorted'));
      refresh();
    } catch (err) {
      toast(err.message);
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  }
  return (
    <button className={`btn btn-ink sync-btn${small ? ' btn-sm' : ''}${busy ? ' is-busy' : ''}`} type="button" disabled={busy}
      title={t('Fetch new transactions from your bank')} onClick={run}>
      <Icon name="sync" />{busy ? t('Syncing…') : t('Sync now')}
    </button>
  );
}

// A native modal dialog: it keeps focus inside, Escape closes it, and focus goes back where it was, without
// scrolling the page. A layout effect, so it closes while still in the page (a passive effect's cleanup runs
// after React removed it, and focus would fall to the page itself). Everything outside a modal dialog is
// under it and can't be clicked, so toasts show inside it while it's open (see AppProvider).
// `bar`: more in the row with the × (the side panel's Back); `dismiss`: a click outside closes it too;
// `fallback()`: where focus goes instead when what had it is gone (or nothing had it).
export function Dialog({ labelledBy, alert = false, className = '', bar = null, dismiss = false, fallback, onClose, children }) {
  const { setLayer } = useApp();
  const ref = useRef(null);
  const pressedOutside = useRef(false);
  const latest = useRef(fallback);
  latest.current = fallback;
  useLayoutEffect(() => {
    const d = ref.current;
    const back = document.activeElement;
    if (!d.open) d.showModal();
    setLayer(d);
    // The dialog would focus its first button, the ×: start where you'd type, or on Cancel.
    d.querySelector('[data-autofocus]')?.focus();
    return () => {
      setLayer((l) => (l === d ? null : l));
      if (d.open) d.close();
      const to = back?.isConnected && back !== document.body ? back : latest.current?.();
      if (to && to !== document.body) to.focus({ preventScroll: true });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Outside is the backdrop, which belongs to the dialog itself. Only a press that started there counts, so
  // selecting text in it and letting go outside doesn't close it.
  const outside = dismiss ? {
    onPointerDown: (e) => { pressedOutside.current = e.target === e.currentTarget; },
    onClick: (e) => { if (pressedOutside.current && e.target === e.currentTarget) onClose(); },
  } : {};
  return (
    <dialog ref={ref} className={`modal ${className}`.trim()} role={alert ? 'alertdialog' : undefined} aria-labelledby={labelledBy}
      onCancel={(e) => { e.preventDefault(); onClose(); }} {...outside}>
      {/* Stays in the corner while a long form scrolls. */}
      <div className="modal-close">{bar}<button className="btn btn-sm btn-icon" type="button" aria-label={t('Close')} title={t('Close')} onClick={onClose}>×</button></div>
      {children}
    </dialog>
  );
}

// ---------- theme ----------

export const THEMES = ['auto', 'light', 'dark'];
export const THEME_NAMES = { auto: msg('Match system'), light: msg('Light'), dark: msg('Dark') };

// The theme lives on <html data-theme> (set before first paint by the script in the layout).
export function useTheme() {
  const [theme, setThemeState] = useState('auto');
  useEffect(() => {
    const read = () => setThemeState(document.documentElement.dataset.theme ?? 'auto');
    read();
    window.addEventListener('themechange', read);
    return () => window.removeEventListener('themechange', read);
  }, []);
  const setTheme = (t) => {
    if (t === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
    try { t === 'auto' ? localStorage.removeItem('theme') : localStorage.setItem('theme', t); } catch { /* optional */ }
    window.__themeColor?.();
    window.dispatchEvent(new Event('themechange'));
  };
  return [theme, setTheme];
}

export function ThemeSegmented() {
  const [theme, setTheme] = useTheme();
  return <Segmented label={t('Theme')} options={THEMES.map((name) => [name, t(THEME_NAMES[name])])} value={theme} onChange={setTheme} />;
}

// ---------- hooks ----------

// A one-key shortcut for the page ("/", "ArrowLeft", "j"). It stays out of the way while you type or pick
// in a field, and ignores keys held with Ctrl, Cmd or Alt (those belong to the browser). While a dialog is
// open the page under it is out of reach, so its shortcuts wait.
export const typing = (el) => !!el?.closest?.('input, select, textarea, [contenteditable="true"], [role="slider"]');
export function useKey(key, fn, enabled = true) {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    if (!enabled) return undefined;
    const keys = [].concat(key);
    const down = (e) => {
      if (!keys.includes(e.key) || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || typing(e.target)) return;
      if (document.querySelector('dialog:modal')) return;
      if (latest.current(e) !== false) e.preventDefault();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [String(key), enabled]); // eslint-disable-line react-hooks/exhaustive-deps
}

// The element's width, kept up to date; charts draw at this width.
export function useWidth(fallback) {
  const ref = useRef(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth || fallback);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [fallback]);
  return [ref, width];
}

// False on first paint, true right after, so gauges can grow in.
// The jars fill from empty the first time they're shown in a visit; after that they're simply there
// (Overview is visited all the time), and only a real change, like stepping a month, moves them.
// Coming back from another page they're full from the first frame, so a jar flying in from the Budget page
// doesn't land empty. (Not while the page first loads: that render has to match the server's.)
let hydrated = false;
export const markHydrated = () => { hydrated = true; }; // by the page host, once the first page is in
const jarsSeen = () => { try { return sessionStorage.getItem('jars-grown') === '1'; } catch { return false; } };
export function useGrown() {
  const [grown, setGrown] = useState(() => hydrated && jarsSeen());
  useEffect(() => {
    hydrated = true;
    if (grown) return undefined;
    const seen = jarsSeen();
    const root = document.documentElement;
    if (seen) root.dataset.jarsStill = '';
    // Two frames so the empty jars are painted first (or, when seen, so the jump happens without a transition).
    const frames = [];
    const after = (n, fn) => { frames.push(requestAnimationFrame(() => (n > 1 ? after(n - 1, fn) : fn()))); };
    after(2, () => {
      setGrown(true);
      try { sessionStorage.setItem('jars-grown', '1'); } catch { /* optional */ }
      if (seen) after(2, () => delete root.dataset.jarsStill);
    });
    return () => { frames.forEach(cancelAnimationFrame); delete root.dataset.jarsStill; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return grown;
}

// A remembered per-browser preference (e.g. the chart you last looked at).
export function usePref(key, fallback) {
  const [value, setValue] = useState(fallback);
  useEffect(() => {
    try { const v = localStorage.getItem(key); if (v != null) setValue(v); } catch { /* optional */ }
  }, [key]);
  const set = (v) => { setValue(v); try { localStorage.setItem(key, v); } catch { /* optional */ } };
  return [value, set];
}

// The bar that appears at the bottom while a page has unsaved changes: one Save for everything.
export function SaveBar({ label, onSave, onUndo, busy = false, blocked = null }) {
  return (
    <div className="savebar" role="region" aria-label={t('Unsaved changes')}>
      <span>{label}</span>
      <button className="btn btn-ghost" type="button" disabled={busy} onClick={onUndo}>{t('Undo')}</button>
      <button className={`btn btn-ink${busy ? ' is-busy' : ''}`} type="button" disabled={busy || !!blocked} onClick={onSave}>
        <Icon name="check" />{blocked ?? (busy ? t('Saving…') : t('Save all'))}
      </button>
    </div>
  );
}
