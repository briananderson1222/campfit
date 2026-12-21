'use client';

import { useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Building2,
  CalendarCheck,
  CalendarDays,
  CalendarX,
  Check,
  ChevronRight,
  ClipboardCheck,
  Flag,
  GitPullRequest,
  History,
  Lock,
  MapPinOff,
  Rocket,
  UserSearch,
  ExternalLink,
  Globe,
  Hourglass,
  Link2,
  Link2Off,
  MapPin,
  Pencil,
  RefreshCw,
  ScanSearch,
  Ticket,
  Wand2,
} from 'lucide-react';
import type { catalogFindings, Finding } from '@/lib/admin/catalog-checks';
import type { Evidence } from '@/lib/admin/catalog-fix-rules';
import type { FindingNote, NoteIcon } from '@/lib/admin/catalog-venues';
import type { FixResult } from '@/lib/admin/catalog-fixes';
import { areaName } from '@/lib/communities';
import { safeExternalHref } from '@/lib/admin/safe-url';
import { applyFix } from '../catalog-actions';
import { checkLinks } from '../camps/[campId]/check-links';

const groups = {
  link: ['Broken links', Link2Off],
  booking: ['Old booking links', Ticket],
  weeks: ['Missing weeks', CalendarDays],
  provider: ['Providers', Building2],
  venue: ['Pending venues', MapPin],
  address: ['Addresses', MapPinOff],
  correction: ['Reviewed venues', ClipboardCheck],
} as const;

const noteIcon: Record<NoteIcon, typeof Globe> = {
  held: Lock,
  edit: Pencil,
  proposal: GitPullRequest,
  lead: UserSearch,
  provider: Building2,
  flag: Flag,
  history: History,
  release: Rocket,
};

function Notes({ notes, name }: { notes: FindingNote[]; name: string }) {
  const chip = 'inline-flex min-h-8 items-center gap-1 rounded-full px-2 py-0.5 text-xs wrap-anywhere';
  return (
    <ul className="mt-1 flex flex-wrap gap-1.5" aria-label={'Context for ' + name}>
      {notes.map((n) => {
        const Icon = noteIcon[n.icon];
        const look = chip + (n.held ? ' bg-amber-500/15 font-semibold' : ' bg-current/5');
        const body = (
          <>
            <Icon size={13} aria-hidden /> {n.text}
          </>
        );
        return (
          <li key={n.icon + n.text + (n.href ?? '')}>
            {n.href ? (
              <Link prefetch={false} href={n.href} className={look + ' underline'}>
                {body}
                {!n.href.startsWith('/admin/camps/') && <ChevronRight size={12} aria-hidden />}
              </Link>
            ) : (
              <span className={look}>{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const evidenceIcon: Record<Evidence['icon'], typeof Globe> = {
  domain: Globe,
  organization: Building2,
  community: MapPin,
  season: CalendarX,
  sessions: CalendarCheck,
  website: Link2,
};

const outcome: Record<FixResult['status'], string> = {
  applied: 'Applied',
  stale: 'Listing changed. Reload and check again.',
  held: 'A pending change review covers this field',
  missing: 'Listing is no longer public',
  forbidden: 'Not in your communities',
  invalid: 'Fix unavailable',
};

type Filter = Finding['kind'] | 'fix' | null;
const key = (f: Finding) => JSON.stringify([f.id, f.kind, f.url]);

function FindingRow({ f }: { f: Finding }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [message, setMessage] = useState('');
  const run = (work: () => Promise<string>) =>
    start(async () => {
      try {
        setMessage(await work());
      } catch {
        setMessage('Unavailable. Try again.');
      }
      router.refresh();
    });
  const fix = f.fix && !f.fix.held ? f.fix : undefined;
  const editor = '/admin/camps/' + encodeURIComponent(f.id);
  const source = safeExternalHref(f.url);
  const tool = 'inline-flex min-h-11 items-center gap-1 px-1 text-sm underline';
  return (
    <li className="py-2" data-catalog-kind={f.kind}>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <Link prefetch={false} href={editor} className="min-w-0 flex-1 basis-60 py-1 wrap-anywhere">
          <strong>
            {f.name} <ChevronRight className="inline" size={15} aria-hidden />
          </strong>
          <span className="block text-sm">
            {areaName(f.area)} · {f.detail}
          </span>
        </Link>
        <div className="flex flex-wrap items-center gap-x-2">
          {source && (
            <a className={tool} href={source} target="_blank" rel="noreferrer">
              Source {f.checked} <ExternalLink size={14} aria-hidden />
            </a>
          )}
          {f.url && f.kind !== 'correction' && (
            <button
              type="button"
              className={tool}
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const states = await checkLinks(f.id, f.url);
                  return !states?.length
                    ? 'No eligible public links'
                    : states.includes('missing')
                      ? 'Still missing'
                      : states.includes('unknown')
                        ? 'Could not be checked'
                        : 'Pages loaded';
                })
              }
            >
              <RefreshCw size={14} aria-hidden className={busy ? 'animate-spin' : ''} /> Recheck
            </button>
          )}
          <Link prefetch={false} className={tool} href={editor + f.edit} aria-label={'Edit ' + f.name}>
            <Pencil size={14} aria-hidden /> Edit
          </Link>
        </div>
      </div>
      {f.compare && (
        <table className="mt-1 w-full table-fixed text-xs" aria-label={'Current and reviewed venue for ' + f.name}>
          <thead>
            <tr className="text-left">
              <th className="w-14 font-semibold" scope="col">Field</th>
              <th className="font-semibold" scope="col">Listing now</th>
              <th className="font-semibold" scope="col">Reviewed</th>
            </tr>
          </thead>
          <tbody>
            {f.compare.map((c) => (
              <tr key={c.field} className="align-top">
                <th scope="row" className="font-normal">{c.field}</th>
                <td className="pr-2 wrap-anywhere line-through decoration-current/40">{c.current}</td>
                <td className="wrap-anywhere font-semibold">{c.proposed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {f.notes && <Notes notes={f.notes} name={f.name} />}
      {f.fix && (
        <div
          className="mt-1 flex flex-wrap items-center gap-2 rounded-xl border border-current/15 p-2 text-sm"
          aria-label={'Suggested fix for ' + f.name}
          role="group"
        >
          <span className="inline-flex items-center gap-1 font-semibold">
            <Wand2 size={15} aria-hidden /> {f.fix.label}
          </span>
          <ul className="flex flex-wrap gap-1.5" aria-label="Evidence">
            {f.fix.evidence.map((e) => {
              const Icon = evidenceIcon[e.icon];
              return (
                <li key={e.text} className="inline-flex items-center gap-1 rounded-full bg-current/5 px-2 py-0.5 text-xs">
                  <Icon size={13} aria-hidden /> {e.text}
                </li>
              );
            })}
          </ul>
          {fix ? (
            <button
              type="button"
              className="btn-primary ml-auto min-h-11 gap-1.5 text-sm"
              disabled={busy}
              aria-label={'Apply: ' + fix.label}
              onClick={() => run(async () => outcome[(await applyFix(f.id, fix.action, fix.version)).status])}
            >
              <Check size={16} aria-hidden /> {busy ? 'Applying…' : 'Apply'}
            </button>
          ) : (
            <span className="ml-auto inline-flex items-center gap-1 text-xs">
              <Hourglass size={13} aria-hidden /> {f.fix.held}
            </span>
          )}
        </div>
      )}
      <p role="status" className="text-sm">
        {message}
      </p>
    </li>
  );
}

export function CatalogPanel({ report }: { report: Awaited<ReturnType<typeof catalogFindings>> }) {
  const [kind, select] = useState<Filter>(null);
  const [limit, setLimit] = useState(25);
  useEffect(() => {
    if (window.location.hash === '#catalog')
      document.querySelector('details#catalog')?.setAttribute('open', '');
  }, []);
  const { findings, total, observed } = report;
  const ready = findings.filter((f) => f.fix && !f.fix.held).length;
  const filtered =
    kind === 'fix' ? findings.filter((f) => f.fix && !f.fix.held) : kind ? findings.filter((f) => f.kind === kind) : findings;
  const visible = filtered.length ? filtered : findings;
  const chip = (k: Exclude<Filter, null>, Icon: typeof Globe, name: string, count: number) =>
    count > 0 && (
      <button
        type="button"
        key={k}
        aria-pressed={kind === k}
        onClick={() => { select(kind === k ? null : k); setLimit(25); }}
        className={'min-h-11 text-sm gap-1.5 ' + (kind === k ? 'btn-primary' : 'btn-secondary')}
      >
        <Icon size={16} aria-hidden /> {name} · {count}
      </button>
    );
  return (
    <details id="catalog" className="glass-panel mb-4 px-4 sm:px-5">
      <summary className="cursor-pointer py-3 font-semibold text-bark-700 dark:text-cream-100">
        <ScanSearch className="inline mx-1" size={18} aria-hidden />
        Catalog checks · {findings.length} to review
        {ready > 0 && (
          <span className="ml-2 inline-flex items-center gap-1 text-sm font-normal">
            <Wand2 size={14} aria-hidden /> {ready} ready to fix
          </span>
        )}
      </summary>
      <p className="text-sm">
        Checked {total} public listings. {observed} have a recent page result. These checks use no AI. Nothing
        changes until you apply a fix.
      </p>
      <div className="my-3 flex flex-wrap gap-2" role="group" aria-label="Filter catalog checks">
        <Link prefetch={false} href="/admin/camps?view=venues" className="btn-secondary min-h-11 gap-1.5 text-sm">
          <MapPin size={16} aria-hidden /> Check addresses
        </Link>
        {chip('fix', Wand2, 'Ready to fix', ready)}
        {(Object.keys(groups) as Finding['kind'][]).map((k) => {
          const [name, Icon] = groups[k];
          return chip(k, Icon, name, findings.filter((f) => f.kind === k).length);
        })}
      </div>
      <ul className="divide-y divide-current/15" aria-label="Catalog findings">
        {visible.slice(0, limit).map((f) => (
          <FindingRow key={key(f)} f={f} />
        ))}
      </ul>
      {visible.length > limit && (
        <button className="btn-secondary mb-4 min-h-11 text-sm" type="button" onClick={() => setLimit(n => n + 25)}>
          Show more · {visible.length - limit} left
        </button>
      )}
    </details>
  );
}
