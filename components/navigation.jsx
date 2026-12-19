'use client';
// Going to another page, from a link or from code (month steppers, charts, cards: router.push through useApp).
// Every page change runs through go(), in one transition, so the page host (components/loading.jsx) knows a
// page is on its way: it dims the page you're on with a slim line at once, and only when the next page takes
// longer than PAGE_SLOW shows that page's skeleton instead. A fast change shows neither for long enough to see.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useTransition } from 'react';
import NextLink from 'next/link';
import { useRouter } from 'next/navigation';

export const PAGE_SLOW = 300; // ms before a page that's still on its way shows its skeleton

const NavContext = createContext(null);
const NavStateContext = createContext({ pending: false, waiting: false, to: null });
export const useNav = () => useContext(NavContext);
export const useNavState = () => useContext(NavStateContext);

export function NavProvider({ children }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [to, setTo] = useState(null); // the path being opened
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!pending) { setSlow(false); return undefined; }
    const t = setTimeout(() => setSlow(true), PAGE_SLOW);
    return () => clearTimeout(t);
  }, [pending]);

  const go = useCallback((href, { replace = false, scroll = true } = {}) => {
    const open = replace ? router.replace : router.push;
    const url = new URL(href, window.location.href);
    // Only the #part changes: the browser scrolls there, nothing to wait for.
    if (url.pathname === window.location.pathname && url.search === window.location.search) { open(href, { scroll }); return; }
    setTo(url.pathname);
    startTransition(() => open(href, { scroll }));
  }, [router]);

  const actions = useMemo(() => ({ go }), [go]);
  // `waiting`: slow enough for the skeleton. It ends in the same render that brings the new page.
  const state = useMemo(() => ({ pending, waiting: pending && slow, to }), [pending, slow, to]);
  return (
    <NavContext.Provider value={actions}>
      <NavStateContext.Provider value={state}>{children}</NavStateContext.Provider>
    </NavContext.Provider>
  );
}

// next/link, with its page change going through go(). A Cmd/Ctrl-click or a link to another site is the
// browser's as before (Next doesn't call onNavigate for those).
export function Link({ href, replace = false, scroll = true, ...props }) {
  const { go } = useNav();
  return (
    <NextLink href={href} replace={replace} scroll={scroll} {...props}
      onNavigate={(e) => { e.preventDefault(); go(href, { replace, scroll }); }} />
  );
}
