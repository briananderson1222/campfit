'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, MessageSquare, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useLang } from '@/lib/i18n/lang-context';
import { growthDeclined, sendGrowth } from './growth';

const copy = {
  en: { ask: 'Did you find what you needed?', yes: 'Yes, I found what I needed', no: 'No, I did not find it', thanks: 'Thanks!', note: 'Add a private note', failed: 'Could not send. Try again.', privateNote: 'Tell us privately' },
  es: { ask: '¿Encontraste lo que buscabas?', yes: 'Sí, encontré lo que buscaba', no: 'No, no lo encontré', thanks: '¡Gracias!', note: 'Agrega una nota privada', failed: 'No se pudo enviar. Inténtalo de nuevo.', privateNote: 'Escríbenos en privado' },
} as const;

const KEY = 'cf:feedback:v1';
const SETTLE_MS = 1200;
const contact = '/contact?topic=feedback';

function answered() {
  try { return sessionStorage.getItem(KEY) === '1'; } catch { return false; }
}

/**
 * One compact line after settled search or filter results, including none:
 * thumbs up or down, counted only as a daily total of feedback_yes or
 * feedback_no. Appears after `settleKey` has stopped changing for a moment,
 * never while typing; one answer per tab session. A browser that declined
 * analytics sees only the private note link, never a pretend thank-you.
 */
export function ResultsFeedback({ active, settleKey }: { active: boolean; settleKey: string }) {
  const t = copy[useLang().lang];
  const [settled, setSettled] = useState('');
  const [state, setState] = useState<'ask' | 'busy' | 'done' | 'failed' | 'skip' | 'optout'>('ask');

  useEffect(() => {
    if (answered()) setState('skip');
    else if (growthDeclined()) setState('optout');
  }, []);
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setSettled(settleKey), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [active, settleKey]);

  if (state === 'skip' || !active || (state !== 'done' && settled !== settleKey)) return null;

  async function answer(yes: boolean) {
    setState('busy');
    if (await sendGrowth(yes ? 'feedback_yes' : 'feedback_no')) {
      try { sessionStorage.setItem(KEY, '1'); } catch { /* One answer per tab when storage allows. */ }
      setState('done');
    } else setState(growthDeclined() ? 'optout' : 'failed');
  }

  const button = 'inline-flex items-center justify-center size-11 rounded-full border border-current/20 hover:bg-pine-50 dark:hover:bg-pine-900 disabled:opacity-50';
  return (
    <div data-feedback className="mt-6 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm">
      {state === 'done' ? (
        <p role="status" className="inline-flex flex-wrap items-center gap-2">
          <Check aria-hidden className="size-4 text-pine-600 dark:text-pine-300" />{t.thanks}
          <Link prefetch={false} className="underline min-h-11 inline-flex items-center" href={contact}>{t.note}</Link>
        </p>
      ) : state === 'optout' ? (
        <Link prefetch={false} className="underline min-h-11 inline-flex items-center gap-1.5" href={contact}>
          <MessageSquare aria-hidden className="size-4" />{t.privateNote}
        </Link>
      ) : (
        <>
          <span id="results-feedback">{t.ask}</span>
          <span role="group" aria-labelledby="results-feedback" className="inline-flex gap-2">
            <button type="button" className={button} disabled={state === 'busy'} aria-label={t.yes} title={t.yes} onClick={() => answer(true)}>
              <ThumbsUp aria-hidden className="size-4" />
            </button>
            <button type="button" className={button} disabled={state === 'busy'} aria-label={t.no} title={t.no} onClick={() => answer(false)}>
              <ThumbsDown aria-hidden className="size-4" />
            </button>
          </span>
          {state === 'failed' && <span role="status" className="text-red-700 dark:text-red-300">{t.failed}</span>}
        </>
      )}
    </div>
  );
}
