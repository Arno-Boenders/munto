'use client';
// Waiting, shown calmly. The page host: while the next page is on its way (components/navigation.jsx) the
// page you're on stays, dimmed, under a slim line; after PAGE_SLOW the next page's skeleton takes its place.
// Pages crossfade with React's <ViewTransition>, and a skeleton fades into the page it stood for.
// The skeletons are built from each page's own classes, so the page lands where its skeleton was. They are
// hidden from screen readers: the page announces "Loading …" once instead.
import { ViewTransition, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { useNavState } from './navigation.jsx';
import { Jar, markHydrated } from './ui.jsx';
import { msg, t } from '@/lib/i18n.js';

const TITLES = {
  '/': msg('Overview'), '/transactions': msg('Transactions'), '/review': msg('Unsorted'), '/budget': msg('Budget'), '/pots': msg('Pots'),
  '/trends': msg('Trends'), '/cut': msg('Where to cut'), '/subscriptions': msg('Recurring costs'), '/income': msg('Income'),
  '/savings': msg('Savings'), '/accounts': msg('Accounts'), '/rules': msg('Rules'), '/settings': msg('Settings'), '/welcome': msg('Set up'),
};

export function Main({ children }) {
  const { pending, waiting, to } = useNavState();
  const path = usePathname();
  useEffect(markHydrated, []);
  return (
    <main id="view" tabIndex={-1} className={pending ? 'loading' : undefined}>
      <span className="page-line" aria-hidden="true" />
      <p className="visually-hidden" role="status">{waiting ? (TITLES[to] ? t('Loading {page}…', { page: t(TITLES[to]) }) : t('Loading the page…')) : ''}</p>
      {waiting ? (
        <ViewTransition exit="page-out" default="none">
          <div className="view skeleton" aria-hidden="true"><PageSkeleton path={to} /></div>
        </ViewTransition>
      ) : null}
      {/* Keyed by the path: another page exits and enters (a crossfade); the same page with other filters or
          another month just updates, without fading the page you're working in. */}
      <ViewTransition key={path} enter="page-in" exit="page-out" default="none">
        <div className="view" hidden={waiting}>{children}</div>
      </ViewTransition>
    </main>
  );
}

// ---------- skeleton parts ----------

// A bar where text will be. It sits inside the real element, so the line keeps the height it will have.
export const Skel = ({ w = '6em', className = '' }) => <span className={`skel ${className}`.trim()} style={{ '--w': w }} aria-hidden="true" />;
// A block the size of what will be there: a button, a field, a chart. `round`: a pill (or a circle when square).
export const SkelBlock = ({ w = '100%', h, round = false, className = '' }) => (
  <span className={`skel is-block${round ? ' is-round' : ''} ${className}`.trim()} style={{ '--w': w, '--h': h }} aria-hidden="true" />
);
const times = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
// Widths that vary like real names do, the same on every render.
const WIDTHS = ['7em', '10em', '5.5em', '8.5em', '12em', '6.5em', '9em'];
const w = (i) => WIDTHS[i % WIDTHS.length];

const Stepper = () => <span className="stepper"><SkelBlock w="234px" h="34px" round /></span>;
const Swatch = ({ size = 30 }) => <SkelBlock w={`${size}px`} h={`${size}px`} round />;
const Button = ({ w: width = '120px', small = false }) => <SkelBlock w={width} h={small ? '30px' : '36px'} round className={small ? 'skel-btn-sm' : ''} />;
const Head = ({ title, sub, action }) => (
  <div className="page-head">
    <div>
      <h1>{title}</h1>
      {sub ? <p className="sub" style={{ marginTop: 4 }}><Skel w={sub} /></p> : null}
    </div>
    {action}
  </div>
);
const Lines = ({ n }) => (
  <ul className="lines">
    {times(n, (i) => (
      <li key={i}>
        <Swatch size={26} />
        <div><div className="who"><Skel w={w(i)} /></div><div className="what"><Skel w="5em" /></div></div>
        <span className="amt"><Skel w="4em" /></span>
      </li>
    ))}
  </ul>
);

// The setup guide's and the Pots page's list of pots, while it loads.
export const PotRowsSkeleton = ({ n = 8 }) => (
  <ul className="pot-rows skeleton" aria-hidden="true">
    {times(n, (i) => (
      <li key={i} className="pot-row">
        <Swatch size={36} />
        <span className="pot-row-text"><b><Skel w={w(i)} /></b><span className="sub"><Skel w="9em" /></span></span>
        <SkelBlock w="40px" h="24px" round />
      </li>
    ))}
  </ul>
);

// ---------- one per page ----------

function OverviewSkeleton() {
  const term = (label) => (
    <div className="eq-term"><span className="stamp">{label}</span><span className="eq-value"><Skel w="4.5em" /></span><span className="eq-note"><Skel w="7em" /></span></div>
  );
  return (
    <div>
      <div className="page-head">
        <div className="page-head-left"><h1>{t('Overview')}</h1><Stepper /><span className="sub"><Skel w="9em" /></span></div>
        <div className="sync-row"><span className="sub"><Skel w="7em" /></span><Button w="104px" small /></div>
      </div>
      <div className="overview">
        <div className="balance">
          <section className="ledger">
            <div className="equation">
              {term(t('Income'))}<span className="eq-op">−</span>{term(t('Spent'))}<span className="eq-op">−</span>{term(t('Saved'))}
              <span className="eq-op eq-op-result">=</span>
              <div className="eq-term eq-left"><span className="stamp">{t('Left')}</span><span className="eq-value"><Skel w="4em" /></span><span className="eq-note" /></div>
            </div>
          </section>
          <section className="room">
            <div className="room-main">
              <h2 className="stamp">{t('Free until payday')}</h2>
              <p className="room-figure"><span className="money"><Skel w="4em" /></span></p>
              <p className="room-when"><Skel w="14em" /></p>
            </div>
            <div className="room-rest"><p className="room-none"><Skel w="12em" /></p></div>
          </section>
        </div>
        <section className="section">
          <div className="section-head">
            <div className="section-head-left"><h2>{t('Pots')}</h2></div>
            <p className="sub"><Skel w="12em" /></p>
          </div>
          <div className="pots">
            {times(8, (i) => (
              <div key={i} className="pot">
                <div className="pot-name"><Swatch size={26} /><span><Skel w={w(i)} /></span></div>
                <Jar fill={0} />
                <div className="pot-amt"><Skel w="3.5em" /></div>
                <div className="pot-meta"><Skel w="8em" /></div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function TransactionsSkeleton() {
  return (
    <div>
      <div className="page-head"><div className="page-head-left"><h1>{t('Transactions')}</h1><Stepper /></div></div>
      <div className="toolbar">
        <span className="search"><SkelBlock w="280px" h="36px" round className="skel-search" /></span>
        <SkelBlock w="160px" h="36px" round /><SkelBlock w="150px" h="36px" round className="skel-segmented" />
      </div>
      <div className="summary-line"><span><Skel w="8em" /></span><span><Skel w="6em" /></span><span><Skel w="5em" /></span></div>
      <div className="daybook">
        {[3, 4, 2, 3].map((n, d) => (
          <section className="day" key={d}>
            <div className="day-head"><span className="stamp"><Skel w="7em" /></span><span className="money"><Skel w="4em" /></span></div>
            {times(n, (i) => (
              <div className="tx" key={i}>
                <Swatch />
                <div className="tx-main"><div className="tx-who"><Skel w={w(d + i)} /></div></div>
                <SkelBlock w="170px" h="30px" round className="tx-pick skel-chip" />
                <div className="tx-amt"><Skel w="4em" /></div>
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

function BudgetSkeleton() {
  return (
    <div>
      <Head title="Budget" sub="5em" action={<Button w="114px" />} />
      <section className="month-hero">
        <p className="month-hero-label"><Skel w="7em" /></p>
        <p className="month-hero-num"><Skel w="4.5em" /></p>
        <p className="month-hero-sub"><Skel w="16em" /></p>
        <div className="progress is-big" />
      </section>
      <section className="track">
        <h2>Spending</h2>
        <ul className="track-list">
          {times(6, (i) => (
            <li key={i} className="track-row">
              <span className="track-name"><Swatch size={26} /><span><Skel w={w(i)} /></span></span>
              <span className="track-amounts"><Skel w="7em" /></span>
              <Jar fill={0} className="jar-mini" />
              <div className="progress is-slider" />
              <span className="track-left"><Skel w="5em" /></span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function TrendsSkeleton() {
  return (
    <div>
      <div className="page-head">
        <div className="page-head-left"><h1>Trends</h1><Stepper /><span className="sub"><Skel w="9em" /></span></div>
      </div>
      <div className="trends">
        <div className="trends-main">
          <section className="trends-pace">
            <div className="pace">
              <div className="pace-head"><h2>Pace</h2><span className="legend"><Skel w="7em" /></span></div>
              <div className="pace-note"><Skel w="14em" /></div>
              <SkelBlock h="150px" />
            </div>
          </section>
          <section className="section">
            <div className="section-head trend-head"><h2>Month by month</h2><SkelBlock w="380px" h="36px" round /></div>
            <div className="trend"><div className="trend-top"><p className="trend-note"><Skel w="18em" /></p></div><SkelBlock h="260px" /></div>
          </section>
        </div>
        <aside className="rail">
          <section className="panel"><div className="panel-head"><h2>Money in</h2><span className="panel-total"><Skel w="4em" /></span></div><Lines n={3} /></section>
          <section className="panel"><div className="panel-head"><h2>Biggest spends</h2></div><Lines n={5} /></section>
        </aside>
      </div>
    </div>
  );
}

function SubscriptionsSkeleton() {
  const tile = (label, n = 1) => (
    <article className={`tile${n > 1 ? ' subs-upcoming' : ''}`}>
      <div className="tile-head"><span className="stamp">{label}</span></div>
      {n > 1 ? <ul>{times(n, (i) => <li key={i}><span><Skel w="3em" /></span><b><Skel w={w(i)} /></b><Skel w="4em" /></li>)}</ul>
        : <div className="tile-num"><Skel w="3.5em" /></div>}
    </article>
  );
  return (
    <div>
      <Head title={t('Recurring costs')} action={<Button w="128px" />} />
      <div className="subs-top">{tile(t('A month'))}{tile(t('A year'))}{tile(t('Still due before payday'), 3)}</div>
      <section className="panel">
        <div className="panel-head"><h2>{t('Your recurring costs')}</h2></div>
        <ul className="subs-list">
          {times(5, (i) => (
            <li key={i} className="subs-row">
              <Swatch size={26} />
              <div className="subs-main"><div className="subs-name"><Skel w={w(i)} /></div><p className="subs-status"><Skel w="14em" /></p></div>
              <div className="subs-amounts"><b><Skel w="3.5em" /></b><span><Skel w="4em" /></span></div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// The big figure with its facts beside it (Income, Savings).
const Story = ({ facts }) => (
  <div className="story-top">
    <div className="story-head"><h2><Skel w="11em" /></h2><div className="story-total"><Skel w="4em" /></div><p className="story-fun"><Skel w="16em" /></p></div>
    <dl className="story-facts">
      {facts.map((f) => <div key={f}><dt>{f}</dt><dd><Skel w="3.5em" /></dd><span><Skel w="7em" /></span></div>)}
    </dl>
  </div>
);

function IncomeSkeleton() {
  return (
    <div>
      <Head title="Income" />
      <section className="panel income-story">
        <Story facts={['Typical month', 'Best month', 'Extras']} />
        <div className="trend-top story-controls"><SkelBlock w="230px" h="36px" round /></div>
        <SkelBlock h="240px" />
      </section>
      <div className="income-layout">
        <section className="panel"><div className="panel-head"><h2>Who pays you</h2></div><Lines n={4} /></section>
        <div className="income-side">
          <section className="panel"><div className="panel-head"><h2>When your month starts</h2></div><SkelBlock h="72px" /></section>
          <section className="panel" style={{ marginTop: 18 }}><div className="panel-head"><h2>Expected income</h2></div><SkelBlock h="72px" /></section>
        </div>
      </div>
    </div>
  );
}

function SavingsSkeleton() {
  return (
    <div>
      <Head title="Savings" />
      <section className="panel savings-hero">
        <Story facts={['A month', 'In 10 years']} />
        <div className="story-controls"><SkelBlock w="330px" h="36px" round /></div>
        <SkelBlock h="260px" />
      </section>
    </div>
  );
}

function AccountsSkeleton() {
  return (
    <div>
      <div className="page-head">
        <div><h1>Accounts</h1></div>
        <div className="sync-row"><Button w="150px" /><Button w="124px" /><Button w="116px" /></div>
      </div>
      <div className="accounts">
        {times(2, (i) => (
          <section key={i} className="panel account">
            <div className="env-top"><Swatch /><div><div className="account-name"><Skel w={w(i)} /></div><div className="sub"><Skel w="12em" /></div></div></div>
            <div className="account-balance"><Skel w="4em" /></div>
            <div className="consent"><div className="gauge" /><span><Skel w="11em" /></span></div>
            <div className="account-meta"><span><Skel w="10em" /></span></div>
          </section>
        ))}
      </div>
    </div>
  );
}

function SettingsSkeleton() {
  return (
    <div className="setup">
      <Head title={t('Settings')} />
      <section className="panel setup-intro"><p><Skel w="100%" /></p><p><Skel w="60%" /></p></section>
      <ol className="setup-steps">
        {times(4, (i) => (
          <li key={i} className="panel setup-step">
            <div className="setup-step-head">
              <SkelBlock w="28px" h="28px" round />
              <span className="setup-title"><b><Skel w={w(i)} /></b><span><Skel w="16em" /></span></span>
              <span className="setup-state"><Skel w="3em" /></span>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function PotsSkeleton() {
  return (
    <div>
      <div className="page-head"><h1>Pots</h1><Button w="112px" /></div>
      <section>
        <h2 className="pots-list-h">Your pots</h2>
        <PotRowsSkeleton n={10} />
      </section>
    </div>
  );
}

// The AI bar on Unsorted and Where to cut, quiet: what it will say depends on the AI you chose.
const AiBar = () => (
  <div className="ai-bar is-quiet">
    <div className="ai-text"><strong><Skel w="16em" /></strong><p><Skel w="100%" /><Skel w="55%" /></p></div>
    <Button w="130px" />
  </div>
);

function ReviewSkeleton() {
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{t('Unsorted')}</h1>
          <p className="sub" style={{ marginTop: 4 }}><Skel w="16em" /></p>
          <p className="sub keys-hint"><Skel w="22em" /></p>
        </div>
      </div>
      <AiBar />
      <div className="sort-list">
        {times(3, (i) => (
          <div key={i} className="sort-slot">
            <article className="sort-card">
              <div>
                <div className="sort-who"><Skel w={w(i + 2)} /></div>
                <div className="sort-meta"><Skel w="10em" /></div>
                <ul className="sort-examples">{times(3, (k) => <li key={k}><Skel w="4em" /><Skel w="4em" /><Skel w={w(k)} /></li>)}</ul>
              </div>
              <div className="sort-side"><div className="sort-pick"><SkelBlock w="200px" h="36px" round /><Button w="64px" /></div></div>
            </article>
          </div>
        ))}
      </div>
    </div>
  );
}

function RulesSkeleton() {
  return (
    <div>
      <Head title="Rules" sub="28em" />
      <section className="panel">
        <div className="panel-head"><h2>Pots</h2></div>
        <div className="cat-chips">{times(10, (i) => <span key={i} className="cat-chip"><Swatch size={26} /><Skel w={['4em', '6.5em', '5em', '8em'][i % 4]} /></span>)}</div>
        <div className="inline-form"><SkelBlock w="200px" h="36px" round /><Button w="90px" /></div>
      </section>
      <section className="panel" style={{ marginTop: 18 }}>
        <div className="panel-head"><h2>Rules</h2><span className="search"><SkelBlock w="280px" h="36px" round /></span></div>
        <ol className="rule-list">
          {times(8, (i) => (
            <li key={i} className="rule-row">
              <span className="rule-n">{i + 1}</span>
              <span className="rule-words"><SkelBlock w={w(i)} h="24px" round /></span>
              <span className="rule-dir"><Skel w="3em" /></span>
              <span className="rule-pot"><Swatch size={26} /><Skel w="5em" /></span>
              <span />
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

function CutSkeleton() {
  return (
    <div>
      <Head title="Where to cut" />
      <section className="panel cut-hero">
        <div><span className="stamp">Up to</span><div className="story-total"><Skel w="4em" /></div><p className="story-fun"><Skel w="22em" /></p></div>
      </section>
      <AiBar />
      <ul className="cut-list">
        {times(3, (i) => (
          <li key={i} className="cut-tip">
            <SkelBlock w="36px" h="36px" round />
            <div className="cut-body"><div className="cut-title"><Skel w={w(i + 1)} /></div><p className="cut-text"><Skel w="90%" /></p><div className="cut-actions"><Button w="110px" small /><Button w="96px" small /></div></div>
            <div className="cut-amount"><b><Skel w="3.5em" /></b><span><Skel w="4em" /></span></div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PlainSkeleton({ title }) {
  return (
    <div>
      <Head title={title} />
      <section className="panel"><p><Skel w="90%" /></p><p><Skel w="70%" /></p><p><Skel w="80%" /></p></section>
    </div>
  );
}

const SKELETONS = {
  '/': OverviewSkeleton, '/transactions': TransactionsSkeleton, '/budget': BudgetSkeleton, '/trends': TrendsSkeleton,
  '/subscriptions': SubscriptionsSkeleton, '/income': IncomeSkeleton, '/savings': SavingsSkeleton, '/accounts': AccountsSkeleton,
  '/settings': SettingsSkeleton, '/pots': PotsSkeleton, '/review': ReviewSkeleton, '/rules': RulesSkeleton, '/cut': CutSkeleton,
};

function PageSkeleton({ path }) {
  const Page = SKELETONS[path];
  return Page ? <Page /> : <PlainSkeleton title={TITLES[path] ? t(TITLES[path]) : ''} />;
}
