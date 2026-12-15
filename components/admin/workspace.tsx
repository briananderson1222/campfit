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
  const Icon = archived ? List : Archive;
  return (
    <AdminHeading
      title={kind + 's'}
      description={archived ? count + ' archived · Open a record to restore it.' : count + ' active'}
    >
      <Link href={base + '/new'} className="btn-primary">
        <Plus size={17} aria-hidden />
        New {kind}
      </Link>
      <Link href={archived ? base : base + '?archived=1'} className="btn-secondary">
        <Icon size={16} aria-hidden />
        {archived ? 'View Active' : 'View Archived'}
      </Link>
    </AdminHeading>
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
