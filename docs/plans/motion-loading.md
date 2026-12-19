# Motion and loading

## Decided

1. All four pain points are in scope: page to page, syncing and AI, first start, and general polish.
2. Skeletons never flash. On a page change the current page stays, dimmed, with a slim progress line at once;
   only if the new page takes over about 300 ms does its skeleton take over.
3. Page changes crossfade (about 150 ms). A pot's jar morphs from the Overview into the same pot's jar on the
   page you open from it.
4. Slow actions wait in place: a busy button, skeleton rows where the result will land (suggestion cards,
   tips), and for a sync a slim progress line under the page title that ends with the existing toast.
5. One branch and one pull request.

Assumed, not confirmed:
- No new library: CSS and React's own `<ViewTransition>` (Next.js 16 and React 19.3 support it without
  configuration; read `node_modules/next/dist/docs/01-app/02-guides/view-transitions.md` first).
- Everything new follows the existing motion tokens (`--ease-out`, `--dur-fast`, `--dur-ui`) and
  `prefers-reduced-motion`: with it on, no movement, only short fades, and no morph.
- The jar morph goes from an Overview pot card to its jar on the Budget page and, filtered by that pot, to a
  jar in the Transactions header (added if missing). Other links just crossfade.
- First start means the app opening and a cold database: a calm fade-in of the page, plus a skeleton shell for
  the setup guide's lists. No splash screen.

## What exists

- Motion tokens, jar-fill and lid animations, side-panel slide, toast, save bar, reduced-motion rules
  (`app/globals.css`).
- Busy buttons and a `Spinner`; a `main.loading` style that nothing uses; no `loading.jsx` and no pending
  state on navigation (nav links, month steppers, charts and cards all call `router.push`).

## Work

1. Pending state for navigation: one place that knows a navigation is pending (links and `router.push`
   through a transition), dims `main` (reuse `main.loading`), shows the progress line, and after 300 ms shows
   the page's skeleton. Skeletons for each page, built from the page's real layout (Overview pots and
   totals, Transactions list, Budget rows, Trends charts, Subscriptions, Income, Savings, Accounts, Settings),
   with one shimmer that respects reduced motion and the theme.
2. Page crossfade and the jar morph with `<ViewTransition>`, including content that arrives after its
   skeleton fading in rather than popping.
3. In place waiting for Sync now, sorting suggestions (Unsorted), Where to cut, budget suggestions and the
   rate download on start: skeleton rows where the result appears, busy button, a progress line for a sync.
4. A polish pass over existing motion: audit hover, press, list, dialog and chart motion against the tokens,
   fix what is abrupt or inconsistent, remove motion that serves nothing (keyboard actions, high frequency
   surfaces).

## Done when

- A fast page change shows no skeleton and no flicker; a slow one (slowed on purpose in a test server) shows
  the dim and line at once and the skeleton after about 300 ms, then crossfades into the page.
- Sync, suggestions and Where to cut show their in place waiting state; nothing jumps when results arrive.
- The jar morph works from the Overview to Budget and filtered Transactions, and a reload or direct link
  doesn't break.
- With reduced motion on, nothing moves.
- Both themes, desktop and phone width; no layout shift between a skeleton and its page.
- `npm test` and `npm run build` pass; checked in a browser on sample data in a temporary data folder.
