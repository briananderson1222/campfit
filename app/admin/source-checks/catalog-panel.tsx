'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Building2,
  CalendarDays,
  ChevronRight,
  ExternalLink,
  Link2Off,
  MapPin,
  ScanSearch,
  Ticket,
} from 'lucide-react';
import type { catalogFindings, Finding } from '@/lib/admin/catalog-checks';
import { areaName } from '@/lib/communities';
import { safeExternalHref } from '@/lib/admin/safe-url';

const groups = {
  link: ['Broken links', Link2Off],
  booking: ['Old booking links', Ticket],
  weeks: ['Missing weeks', CalendarDays],
  provider: ['Providers', Building2],
  venue: ['Venues', MapPin],
} as const;

export function CatalogPanel({ report }: { report: Awaited<ReturnType<typeof catalogFindings>> }) {
  const [kind, select] = useState<Finding['kind'] | null>(null);
  useEffect(() => {
    if (window.location.hash === '#catalog')
      document.querySelector('details#catalog')?.setAttribute('open', '');
  }, []);
  const { findings, total, observed } = report;
  const visible = kind ? findings.filter((f) => f.kind === kind) : findings;
  return (
    <details id="catalog" className="glass-panel mb-4 px-4 sm:px-5">
      <summary className="cursor-pointer py-3 font-semibold text-bark-700 dark:text-cream-100">
        <ScanSearch className="inline mx-1" size={18} aria-hidden />
        Catalog checks · {findings.length} to review
      </summary>
      <p className="text-sm">
        Checked {total} public listings. {observed} have a recent page result. These checks use no AI and make
        no changes to listings.
      </p>
      <div className="my-3 flex flex-wrap gap-2" role="group" aria-label="Filter catalog checks">
        {(Object.keys(groups) as Finding['kind'][]).map((k) => {
          const count = findings.filter((f) => f.kind === k).length;
          const [name, Icon] = groups[k];
          return (
            count > 0 && (
              <button
                type="button"
                key={k}
                aria-pressed={kind === k}
                onClick={() => select(kind === k ? null : k)}
                className={'min-h-11 text-sm gap-1.5 ' + (kind === k ? 'btn-primary' : 'btn-secondary')}
              >
                <Icon size={16} aria-hidden /> {name} · {count}
              </button>
            )
          );
        })}
      </div>
      <ul className="divide-y divide-current/15" aria-label="Catalog findings">
        {visible.map((f) => (
          <li
            key={JSON.stringify([f.id, f.kind, f.url])}
            className="flex flex-wrap items-center justify-between gap-x-3 py-2"
          >
            <Link
              prefetch={false}
              href={'/admin/camps/' + encodeURIComponent(f.id)}
              className="min-w-0 flex-1 basis-60 py-1 wrap-anywhere"
            >
              <strong>
                {f.name} <ChevronRight className="inline" size={15} aria-hidden />
              </strong>
              <span className="block text-sm">
                {areaName(f.area)} · {f.detail}
              </span>
            </Link>
            {safeExternalHref(f.url) && (
              <a
                className="inline-flex min-h-11 gap-1 items-center underline text-sm"
                href={safeExternalHref(f.url)}
                target="_blank"
                rel="noreferrer"
              >
                Source {f.checked} <ExternalLink size={14} aria-hidden />
              </a>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
