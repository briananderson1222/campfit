'use client';

import Link from 'next/link';
import { Clock, Flag, Lock, LogIn, Mail, ShieldAlert, Tent } from 'lucide-react';
import { useLang } from '@/lib/i18n/lang-context';
import { cn } from '@/lib/utils';
import { ContactForm } from './contact-form';
import { CONTACT_TOPICS, contactCopy, TOPIC_ICONS, type ContactSlug } from './copy';

/**
 * Contact. Guests pick a topic from icon tiles, and the sign-in link keeps it.
 * Signed in, there is one control: the form's topic dropdown, so nothing can
 * fall out of sync or discard a draft.
 */
export function ContactView({ topic, email, inbox }: { topic: ContactSlug | null; email: string | null; inbox: string | null }) {
  const copy = contactCopy(useLang().lang);
  const chosen = topic ?? 'privacy';
  const here = '/contact' + (topic ? '?topic=' + topic : '');
  return (
    <article className="mx-auto max-w-xl px-4 sm:px-5 py-10 sm:py-12 space-y-6 text-bark-700 dark:text-cream-200">
      <header className="space-y-1">
        <h1 className="font-display text-3xl font-bold">{copy.title}</h1>
        <p className="text-bark-500 dark:text-cream-300">{copy.intro}</p>
      </header>

      {email ? (
        <section className="glass-panel p-4 sm:p-5">
          <ContactForm topic={CONTACT_TOPICS[chosen]} email={email} />
        </section>
      ) : (
        <>
          <nav aria-label={copy.choose} className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-2">
            {(Object.keys(CONTACT_TOPICS) as ContactSlug[]).map(slug => {
              const Icon = TOPIC_ICONS[slug];
              const current = slug === chosen;
              return (
                <Link key={slug} href={`/contact?topic=${slug}`} prefetch={false} scroll={false} replace
                  aria-current={current ? 'true' : undefined}
                  className={cn('flex items-start gap-3 rounded-2xl border p-3 min-h-16 transition-colors', current
                    ? 'border-pine-500 bg-pine-50 dark:bg-pine-900/40'
                    : 'border-cream-400/60 dark:border-bark-600 hover:bg-cream-200/60 dark:hover:bg-bark-700/60')}>
                  <Icon className="w-5 h-5 mt-0.5 shrink-0 text-pine-600 dark:text-pine-300" aria-hidden />
                  <span className="min-w-0"><span className="block font-semibold">{copy.topics[slug].label}</span>
                    <span className="block text-xs text-bark-400 dark:text-cream-400">{copy.topics[slug].hint}</span></span>
                </Link>
              );
            })}
          </nav>
          <Link href={'/auth/login?next=' + encodeURIComponent(here)} prefetch={false} className="btn-primary gap-1.5 w-full sm:w-auto">
            <LogIn className="w-4 h-4" aria-hidden />{copy.signIn}
          </Link>
        </>
      )}

      <ul className="space-y-1.5 text-xs text-bark-500 dark:text-cream-400">
        <li className="flex items-start gap-1.5"><Lock className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden />{copy.adminsOnly}</li>
        <li className="flex items-start gap-1.5"><Clock className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden />{copy.retention}</li>
        <li className="flex items-start gap-1.5"><ShieldAlert className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden />{copy.leaveOut}</li>
      </ul>

      <nav aria-label={copy.more} className="flex flex-col gap-1 text-sm border-t border-cream-400/50 dark:border-bark-600 pt-4">
        <Link href="/provider" prefetch={false} className="inline-flex items-start gap-2 py-2">
          <Tent className="w-4 h-4 mt-0.5 shrink-0 text-terracotta-400" aria-hidden />
          <span><span className="font-semibold underline underline-offset-4">{copy.run.label}</span> <span className="text-bark-400 dark:text-cream-400">{copy.run.hint}</span></span>
        </Link>
        <Link href="/" prefetch={false} className="inline-flex items-start gap-2 py-2">
          <Flag className="w-4 h-4 mt-0.5 shrink-0 text-terracotta-400" aria-hidden />
          <span><span className="font-semibold underline underline-offset-4">{copy.fix.label}</span> <span className="text-bark-400 dark:text-cream-400">{copy.fix.hint}</span></span>
        </Link>
        {inbox && <p className="inline-flex items-center gap-2 py-2"><Mail className="w-4 h-4 shrink-0" aria-hidden />{copy.orEmail}{' '}
          <a className="underline" href={`mailto:${inbox}`}>{inbox}</a></p>}
      </nav>
    </article>
  );
}
