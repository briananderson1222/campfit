import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowRight } from 'lucide-react';
import styles from './record-sections.module.css';

// One shape for every record page. A camp and a provider show the same
// sections in the same order: what is waiting on a person, the details, the
// sessions (or the provider's camps), how it is crawled, and its history.
// The sections are anchors on one page, never tabs, so a reviewer can scan
// the whole record and a link to any field still lands on it.

export type RecordSectionLink = {
  id: string;
  label: string;
  /** Items waiting on a person. Shown beside the label when above zero. */
  count?: number;
};

export const CAMP_SECTIONS = [
  { id: 'open-work', label: 'Open work' },
  { id: 'details', label: 'Details' },
  { id: 'sessions', label: 'Sessions' },
  { id: 'crawling', label: 'Crawling' },
  { id: 'history', label: 'History' },
] as const satisfies readonly RecordSectionLink[];

export const PROVIDER_SECTIONS = [
  { id: 'open-work', label: 'Open work' },
  { id: 'details', label: 'Details' },
  { id: 'camps', label: 'Camps' },
  { id: 'crawling', label: 'Crawling' },
  { id: 'history', label: 'History' },
] as const satisfies readonly RecordSectionLink[];

/** The same sections with the open-work count filled in. */
export function recordSections(sections: readonly RecordSectionLink[], waiting: number): RecordSectionLink[] {
  return sections.map((section) => (section.id === 'open-work' ? { ...section, count: waiting } : section));
}

export function RecordNav({ sections }: { sections: readonly RecordSectionLink[] }) {
  return (
    <nav aria-label="Record sections" className={styles.nav}>
      <ul className={styles.list}>
        {sections.map((section) => (
          <li key={section.id} className="shrink-0">
            <a
              href={'#' + section.id}
              className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-sm font-semibold text-pine-700 hover:underline"
            >
              {section.label}
              {!!section.count && (
                <span className="rounded-full bg-pine-100 px-2 text-xs leading-5 tabular-nums text-pine-700">
                  {section.count}
                  <span className="sr-only"> waiting</span>
                </span>
              )}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function RecordSection({
  id,
  title,
  actions,
  children,
}: {
  id: string;
  title: string;
  /** Links or buttons that act on the whole section, beside its heading. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const heading = id + '-heading';
  return (
    <section id={id} aria-labelledby={heading} className="min-w-0 scroll-mt-20 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-current/15 pb-1">
        <h2 id={heading} className="font-display text-xl font-bold text-bark-700 dark:text-cream-100">
          {title}
        </h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

export type RecordWorkItem = {
  key: string;
  title: string;
  /** Why it is waiting, in one line. */
  why: string;
  action: { label: string; href: string };
};

/** Every waiting item in one row style: what, why, one action. */
export function RecordWorkList({ items }: { items: readonly RecordWorkItem[] }) {
  if (!items.length) return null;
  return (
    <ul className="glass-panel divide-y divide-current/10 overflow-hidden" data-testid="record-work">
      {items.map((item) => {
        const title = 'record-work-' + item.key.replace(/[^a-zA-Z0-9_-]/g, '-');
        return (
          <li
            key={item.key}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 text-sm [overflow-wrap:anywhere] sm:px-5"
          >
            <div className="min-w-[min(100%,12rem)] flex-1">
              <p id={title} className="font-semibold text-bark-700 dark:text-cream-100">
                {item.title}
              </p>
              <p className="text-xs text-bark-500">{item.why}</p>
            </div>
            {item.action.href.startsWith('#') ? (
              // Further down this page. A plain anchor moves focus with the view.
              <a
                href={item.action.href}
                aria-describedby={title}
                className="btn-secondary inline-flex min-h-11 items-center gap-1.5 px-3.5 py-2 text-sm"
              >
                {item.action.label}
                <ArrowDown aria-hidden size={15} />
              </a>
            ) : (
              // Opening a review starts a session, so these links are never prefetched.
              <Link
                href={item.action.href}
                prefetch={false}
                aria-describedby={title}
                className="btn-secondary inline-flex min-h-11 items-center gap-1.5 px-3.5 py-2 text-sm"
              >
                {item.action.label}
                <ArrowRight aria-hidden size={15} />
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The first section of a record. It is always present: with nothing waiting
 * it says so, so an empty record never reads as a page that failed to load.
 */
export function RecordOpenWork({
  kind,
  waiting,
  children,
}: {
  kind: 'camp' | 'provider';
  /** How many things are waiting on a person, rows and panels together. */
  waiting: number;
  children?: ReactNode;
}) {
  return (
    <RecordSection id="open-work" title="Open work">
      {waiting === 0 && (
        <p className="admin-bleed rounded-lg border border-current/15 p-4 text-sm" data-testid="record-work-empty">
          Nothing is waiting on you for this {kind}.
        </p>
      )}
      {children}
    </RecordSection>
  );
}

/** The links that lead to a record's past decisions and related records. */
export function RecordLinks({ links }: { links: readonly { label: string; href: string }[] }) {
  return (
    <nav aria-label="Record history" className="flex flex-wrap gap-x-5 text-sm">
      {links.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          className="inline-flex min-h-11 items-center font-semibold text-pine-700 underline"
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
