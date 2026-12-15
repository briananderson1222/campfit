import type { ReactNode } from 'react';
import Link from 'next/link';
import { Archive, ArrowLeft, ChevronLeft, ChevronRight, List, Plus } from 'lucide-react';
import { Foothills } from './foothills';
import styles from './foothills.module.css';

export function AdminHeading({
  title,
  description,
  children,
}: {
  title: string;
  description: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className={styles.heading + ' ' + styles.landscape}>
      <div className={styles.banner}>
        <Foothills />
      </div>
      <div className={styles.copy}>
        <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-bark-700">{title}</h1>
        <p className="mt-1 max-w-xl text-sm text-bark-700">{description}</p>
      </div>
      {children && <div className={styles.actions}>{children}</div>}
    </header>
  );
}

export function RecordsHeading({
  kind,
  archived,
  count,
}: {
  kind: 'Camp' | 'Provider';
  archived: boolean;
  count: number;
}) {
  const base = '/admin/' + kind.toLowerCase() + 's';
  return (
    <header className={styles.heading + ' ' + styles.landscape + ' ' + styles.records}>
      <div className={styles.banner}>
        <Foothills />
      </div>
      <div className="relative flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-bark-700">{kind}s</h1>
        <p className={styles.recordCount}>
          {count} {archived ? 'archived' : 'active'}
        </p>
        <Link
          href={base + '/new'}
          aria-label={'New ' + kind}
          title={'New ' + kind.toLowerCase()}
          className={styles.create + ' btn-primary'}
        >
          <Plus aria-hidden />
          <span>New {kind.toLowerCase()}</span>
        </Link>
      </div>
      <nav aria-label={kind + ' records'} className={styles.recordViews}>
        {[false, true].map((isArchive) => (
          <Link
            key={String(isArchive)}
            href={isArchive ? base + '?archived=1' : base}
            aria-current={archived === isArchive ? 'page' : undefined}
            className="inline-flex min-h-11 items-center gap-1.5 border-b-[3px] border-transparent text-sm font-semibold text-bark-600 hover:underline aria-[current=page]:border-current aria-[current=page]:text-pine-700"
          >
            {isArchive ? <Archive aria-hidden size={16} /> : <List aria-hidden size={16} />}
            {isArchive ? 'Archived' : 'Active'}
            {archived === isArchive && (
              <span
                className={
                  styles.viewCount +
                  ' rounded-full bg-pine-100 px-2 text-xs leading-5 tabular-nums text-pine-700'
                }
              >
                {count}
              </span>
            )}
          </Link>
        ))}
      </nav>
    </header>
  );
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-pine-700 hover:underline"
    >
      <ArrowLeft size={17} aria-hidden />
      {children}
    </Link>
  );
}

export function ReviewNavigation({
  backHref,
  backLabel,
  order,
  position,
  total,
  previousHref,
  nextHref,
}: {
  backHref: string;
  backLabel: string;
  order: string;
  position: number;
  total: number;
  previousHref: string | null;
  nextHref: string | null;
}) {
  return (
    <nav
      aria-label="Review navigation"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 mb-5 border-b border-current/15 pb-3"
    >
      <BackLink href={backHref}>{backLabel}</BackLink>
      {position > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {previousHref && (
            <Link prefetch={false} href={previousHref} className="btn-secondary min-h-11 px-2 gap-1 text-sm">
              <ChevronLeft size={16} aria-hidden />
              Previous
            </Link>
          )}
          <div className="text-center">
            <p className="font-bold tabular-nums">
              {position} of {total}
            </p>
            <p className="text-xs text-bark-500">{order}</p>
          </div>
          {nextHref && (
            <Link prefetch={false} href={nextHref} className="btn-secondary min-h-11 px-2 gap-1 text-sm">
              Next
              <ChevronRight size={16} aria-hidden />
            </Link>
          )}
        </div>
      )}
    </nav>
  );
}
