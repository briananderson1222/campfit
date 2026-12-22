'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { AD_CLIENT } from '@/lib/ads';
import { useLang } from '@/lib/i18n/lang-context';
import { declined } from './insight-signals';

type Queue = unknown[] & { requestNonPersonalizedAds?: 0 | 1 };
declare global {
  interface Window {
    adsbygoogle?: Queue;
  }
}

const copy = {
  en: { label: 'Advertisements', hide: 'Free accounts don’t see ads' },
  es: { label: 'Publicidad', hide: 'Las cuentas gratis no ven anuncios' },
};

/**
 * One small, labelled ad above the footer. Nothing is requested until the
 * visitor scrolls near it, and nothing from Google loads unless the server
 * offers an ad unit (app/api/ads). An ad that is blocked, unanswered or
 * unfilled takes no space.
 */
export function AdSpot() {
  const path = usePathname();
  const { lang } = useLang();
  const box = useRef<HTMLElement>(null);
  const unit = useRef<HTMLModElement>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [empty, setEmpty] = useState(false);

  useEffect(() => {
    if (!box.current || declined()) return;
    const leave = new AbortController();
    const near = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        near.disconnect();
        fetch('/api/ads', { signal: leave.signal })
          .then((r) => (r.ok ? r.json() : null))
          .then((ad) => typeof ad?.slot === 'string' && setSlot(ad.slot))
          .catch(() => {});
      },
      { rootMargin: '400px' },
    );
    near.observe(box.current);
    return () => {
      near.disconnect();
      leave.abort();
    };
  }, []);

  useEffect(() => {
    const ins = unit.current;
    if (!slot || !ins || ins.dataset.adsbygoogleStatus) return;
    const settle = () => setEmpty(ins.dataset.adStatus !== 'filled');
    const seen = new MutationObserver(settle);
    const late = setTimeout(settle, 8000);
    seen.observe(ins, { attributes: true, attributeFilter: ['data-ad-status'] });
    const queue: Queue = (window.adsbygoogle ??= []);
    queue.requestNonPersonalizedAds = 1;
    queue.push({});
    if (!document.getElementById('campfit-ads')) {
      const script = document.createElement('script');
      script.id = 'campfit-ads';
      script.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + AD_CLIENT;
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.onerror = () => setEmpty(true);
      document.head.appendChild(script);
    }
    return () => {
      clearTimeout(late);
      seen.disconnect();
    };
  }, [slot]);

  const text = copy[lang];
  const shown = !!slot && !empty;
  return (
    <aside
      ref={box}
      aria-label={shown ? text.label : undefined}
      hidden={!!slot && empty}
      className={shown ? 'mx-auto w-full max-w-7xl px-4 py-6 text-center' : undefined}
    >
      {slot && (
        <>
          <p className="mb-1 flex flex-wrap items-center justify-center gap-x-2 text-xs text-bark-400 dark:text-cream-400">
            <span>{text.label}</span>
            <Link
              prefetch={false}
              className="inline-flex min-h-11 items-center underline"
              href={'/auth/login?next=' + encodeURIComponent(path)}
            >
              {text.hide}
            </Link>
          </p>
          <ins
            ref={unit}
            className="adsbygoogle inline-block h-[50px] w-[320px] max-w-full md:h-[90px] md:w-[728px]"
            data-ad-client={AD_CLIENT}
            data-ad-slot={slot}
          />
        </>
      )}
    </aside>
  );
}
