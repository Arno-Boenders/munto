'use client';
import { useEffect, useRef, useState } from 'react';
import { Link } from './navigation.jsx';
import { usePathname } from 'next/navigation';
import { useApp } from './app.jsx';
import { BrandMark, Icon, THEMES, THEME_NAMES, useTheme } from './ui.jsx';
import { msg, t } from '@/lib/i18n.js';

// [href, key, icon, label, onPhone]: on a phone, the last ones move under "More". Trends, Where to cut,
// Savings and Rules only show when they're switched on under Settings; Pots always shows.
const LINKS = [
  ['/', 'overview', 'jar', msg('Overview'), true],
  ['/transactions', 'transactions', 'list', msg('Transactions'), true],
  ['/review', 'review', 'inbox', msg('Unsorted'), true],
  ['/budget', 'budget', 'budget', msg('Budget'), true],
  ['/pots', 'pots', 'pots', msg('Pots'), false],
  ['/trends', 'trends', 'chart', msg('Trends'), false],
  ['/cut', 'cut', 'scissors', msg('Where to cut'), false],
  ['/subscriptions', 'subscriptions', 'subscriptions', msg('Recurring costs'), false],
  ['/income', 'income', 'income', msg('Income'), false],
  ['/savings', 'savings', 'growth', msg('Savings'), false],
  ['/accounts', 'accounts', 'bank', msg('Accounts'), false],
  ['/rules', 'rules', 'sliders', msg('Rules'), false],
  ['/settings', 'settings', 'gear', msg('Settings'), false],
];

export function Nav() {
  const pathname = usePathname();
  const { config, uncategorised } = useApp();
  // The Unsorted badge ticks once when its count goes down: the sort you just did landed.
  const before = useRef(uncategorised);
  const [tick, setTick] = useState(false);
  useEffect(() => {
    const fewer = uncategorised < before.current;
    before.current = uncategorised;
    if (!fewer) return undefined;
    setTick(true);
    const t = setTimeout(() => setTick(false), 260);
    return () => clearTimeout(t);
  }, [uncategorised]);
  const links = LINKS.filter(([, key]) => config.features[key] !== false);
  const [theme, setTheme] = useTheme();
  const themeLabel = t('Theme: {theme}', { theme: t(THEME_NAMES[theme]).toLowerCase() });
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => { setMoreOpen(false); }, [pathname]);
  // Close "More" on a tap outside it, or Escape.
  useEffect(() => {
    if (!moreOpen) return undefined;
    const outside = (e) => { if (!e.target.closest('.nav-sheet, .nav-more')) setMoreOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setMoreOpen(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', esc); };
  }, [moreOpen]);
  const inMore = links.some(([href, , , , onPhone]) => !onPhone && href === pathname);
  if (pathname === '/welcome') return null; // the setup guide is a page of its own

  // (The badge's title has always said "transactions", also for one: English keeps it; the others get it right.)
  const link = ([href, key, icon, label, onPhone]) => (
    <Link key={key} href={href} data-nav={key} data-more={onPhone ? undefined : ''} aria-current={pathname === href ? 'page' : undefined}>
      <Icon name={icon} />
      <span>{t(label)}</span>
      {key === 'review' && uncategorised > 0 ? (
        <> <b className={`badge${tick ? ' is-tick' : ''}`} title={t('{n} unsorted transactions, all months|{n} unsorted transactions, all months', { n: uncategorised })}>{uncategorised > 999 ? '999+' : uncategorised}</b></>
      ) : null}
    </Link>
  );

  return (
    <nav className={`nav${moreOpen ? ' is-more-open' : ''}`} aria-label={t('Main')}>
      <Link className="brand" href="/" aria-label={t('Munto, overview')}>
        <BrandMark />
        <span>Munto</span>
      </Link>
      {links.map(link)}
      <button className="nav-more" type="button" aria-expanded={moreOpen} aria-controls="nav-more-sheet"
        data-current={inMore ? '' : undefined} onClick={() => setMoreOpen((o) => !o)}>
        <Icon name="more" />
        <span>{t('More')}</span>
      </button>
      {moreOpen ? (
        <>
          <div className="nav-sheet" id="nav-more-sheet" role="menu">
            {links.filter((l) => !l[4]).map(([href, key, icon, label]) => (
              <Link key={key} href={href} role="menuitem" aria-current={pathname === href ? 'page' : undefined}>
                <Icon name={icon} /><span>{t(label)}</span>
              </Link>
            ))}
            <button type="button" role="menuitem" onClick={() => setTheme(THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length])}>
              <Icon name={theme === 'dark' ? 'moon' : theme === 'light' ? 'sun' : 'auto'} /><span>{themeLabel}</span>
            </button>
          </div>
        </>
      ) : null}
      <button className="theme-toggle" type="button" onClick={() => setTheme(THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length])}>
        <Icon name={theme === 'dark' ? 'moon' : theme === 'light' ? 'sun' : 'auto'} />
        {themeLabel}
      </button>
    </nav>
  );
}
