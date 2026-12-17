'use client';

import { useEffectEvent, useLayoutEffect } from 'react';

// The browser owns navigation. Record a list on its own history entry,
// never a shared "last filters" value that could override a new link.
// Free text and staff controls live in memory only.
const entries = new Map<string, { path: string; scope: string; value: unknown; at: number; y: number }>();
const lifetime = 30 * 60 * 1000;

// Switching views explicitly is a new history entry. Seed it from the last
// visit to that view in this area, while keeping Back/Forward independent.
let resume: { path: string; at: number } | undefined;
export function resumeAreaList(href: string) {
  const area = location.pathname.match(/^\/c\/[^/]+/)?.[0];
  const target = href.split('?')[0];
  resume =
    area && target !== location.pathname && (target === area || target === area + '/calendar')
      ? { path: href, at: Date.now() }
      : undefined;
}

export function useListHistory<T extends { query: string }>(scope: string, value: T, restore: (saved: T) => void) {
  const read = useEffectEvent(() => value);
  const apply = useEffectEvent(restore);
  useLayoutEffect(() => {
    const path = location.pathname + location.search;
    const previous = history.state?.campfitList;
    const entry =
      window.navigation?.currentEntry?.key ?? previous?.id ?? crypto.randomUUID?.() ?? String(Math.random());
    const key = scope + ':' + entry;
    const memory = entries.get(key);
    const recent =
      resume?.path === path && !location.hash && Date.now() - resume.at < 15000
        ? Array.from(entries.values())
            .reverse()
            .find((e) => e.scope === scope && (e.path === path ||
              (scope.startsWith('camps:colorado:') && e.path.split('?')[0] !== location.pathname)))
        : undefined;
    resume = undefined;
    const saved = memory ?? (previous?.scope === scope && previous.id === entry ? previous : recent);
    let frame = 0;
    if (saved && Date.now() - saved.at < lifetime) {
      apply(saved.value as T);
      if (saved.y > 0 && (!saved.path || saved.path === path)) {
        frame = requestAnimationFrame(() => {
          if (path === location.pathname + location.search) window.scrollTo({ top: saved.y, behavior: 'instant' });
        });
      }
    }

    function remember(persist = true) {
      if (
        path !== location.pathname + location.search ||
        (window.navigation?.currentEntry && window.navigation.currentEntry.key !== entry)
      )
        return;
      const snapshot = { path, scope, at: Date.now(), value: read(), y: window.scrollY };
      entries.delete(key);
      entries.set(key, snapshot);
      if (entries.size > 40) entries.delete(entries.keys().next().value!);
      if (!persist) return;
      const marker = scope.startsWith('admin:')
        ? { id: entry }
        : { at: snapshot.at, y: snapshot.y, id: entry, scope, value: { ...snapshot.value, query: '', near: undefined } };
      try {
        history.replaceState({ ...history.state, campfitList: marker }, '');
      } catch {
        /* A browser may restrict history writes. The list stays usable. */
      }
    }
    function leaving(e: MouseEvent) {
      if (e.target instanceof Element && e.target.closest('a[href]')) remember();
    }
    function onExit() {
      remember();
    }
    function onNavigate(event: NavigateEvent) {
      if (event.navigationType !== 'replace') remember(false);
    }
    // Capture before a client-side link moves the router to the next entry.
    document.addEventListener('click', leaving, true);
    window.addEventListener('pagehide', onExit);
    window.navigation?.addEventListener('navigate', onNavigate);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('click', leaving, true);
      window.removeEventListener('pagehide', onExit);
      window.navigation?.removeEventListener('navigate', onNavigate);
    };
  }, [scope]);
}
