'use client';

import { useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Building2,
  CalendarCheck,
  CalendarClock,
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
  EyeOff,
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
import { groupFindings, pageGroups, upcoming, SOON_DAYS, UPCOMING_DAYS, type DateMark, type FindingTiming } from '@/lib/admin/catalog-priority';
import { areaName } from '@/lib/communities';
import { safeExternalHref } from '@/lib/admin/safe-url';
import type { VenueSnapshotResult } from '@/lib/admin/venue-snapshot';
import { checkVenueSnapshot } from './venue-snapshot-action';
import { WITHHELD_VENUE } from '@/lib/venue';
import { applyFix, markWithheld } from '../catalog-actions';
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

type Filter = Finding['kind'] | 'fix' | 'soon' | null;
const key = (f: Finding) => JSON.stringify([f.id, f.kind, f.url]);

const inDays = (days: number) => (days === 0 ? 'today' : days === 1 ? 'in 1 day' : 'in ' + days + ' days');

function DateChip({ mark, Icon, label }: { mark: DateMark; Icon: typeof Globe; label: string }) {
  const soon = mark.days <= SOON_DAYS;
  return (
    <li
      className={'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ' + (soon ? 'bg-amber-500/15 font-semibold' : 'bg-current/5')}
      title={label + ' ' + inDays(mark.days)}
    >
      <Icon size={13} aria-hidden /> <time dateTime={mark.date}>{mark.text}</time>
      {mark.days > 0 && <span className="opacity-75">· {mark.days}d</span>}
    </li>
  );
}

/** Next opening and session, in the camp's own zone. */
export function Dates({ timing, name }: { timing?: FindingTiming; name: string }) {
  if (!timing) return null;
  return (
    <ul className="mt-1 flex flex-wrap gap-1.5" aria-label={'Dates for ' + name}>
      {timing.opens && <DateChip mark={timing.opens} Icon={Ticket} label="Registration opens" />}
      {timing.session && (
        <DateChip mark={timing.session} Icon={timing.session.ongoing ? CalendarCheck : CalendarDays} label="Next session" />
      )}
    </ul>
  );
}

function VenueHintRow({ hint, name }: { hint: NonNullable<Finding['hint']>; name: string }) {
  const href = safeExternalHref(hint.source);
  const place = [hint.address, [hint.state, hint.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const Icon = hint.kind === 'shared' ? Building2 : ScanSearch;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs" role="group" aria-label={'Venue hint for ' + name}>
      <span className="inline-flex min-h-8 items-center gap-1 rounded-full bg-current/5 px-2 py-0.5 wrap-anywhere">
        <MapPin size={13} aria-hidden /> {place}
      </span>
      <span className="inline-flex items-center gap-1">
        <Icon size={13} aria-hidden /> {hint.label}
      </span>
      {hint.kind === 'shared' && /^\/admin\/camps\/[a-zA-Z0-9_-]+$/.test(hint.source) && (
        <Link prefetch={false} href={hint.source} className="inline-flex min-h-8 items-center gap-1 underline">
          View verified camp <ChevronRight size={12} aria-hidden />
        </Link>
      )}
      {href && (
        <a className="inline-flex min-h-8 items-center gap-1 px-1 underline" href={href} target="_blank" rel="noreferrer noopener">
          {new URL(href).hostname.replace(/^www[.]/, '')} <ExternalLink size={12} aria-hidden />
        </a>
      )}
    </div>
  );
}

function SavedVenue({ result }: { result: VenueSnapshotResult }) {
  if (result.status !== 'found') return {
    unavailable: 'Saved page unavailable.',
    ambiguous: 'Multiple or conflicting locations. Check the program page.',
    none: 'No clear venue on the saved page.',
  }[result.status];
  const href = safeExternalHref(result.source);
  return (
    <span className="inline-flex flex-wrap items-center gap-2 wrap-anywhere">
      <MapPin size={14} aria-hidden /> <strong>{result.venue}</strong>
      <time dateTime={result.checked}>Saved {result.checked}</time>
      {href && <a href={href} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-9 items-center gap-1 underline">
        Verify on program page <ExternalLink size={12} aria-hidden />
      </a>}
    </span>
  );
}

function FindingRow({ f }: { f: Finding }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [message, setMessage] = useState('');
  const [snapshot, setSnapshot] = useState<VenueSnapshotResult>();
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
          {f.kind === 'address' && f.hasSnapshot && (
            <button type="button" className={tool} disabled={busy} onClick={() => start(async () => {
              try {
                setSnapshot(await checkVenueSnapshot(f.id));
              } catch {
                setSnapshot({ status: 'unavailable' });
              }
            })}>
              <ScanSearch size={14} aria-hidden /> Check saved page
            </button>
          )}
          {f.withhold && (
            <button
              type="button"
              className={tool}
              disabled={busy}
              onClick={() => {
                if (window.confirm('Has the provider said it shares this location only after enrollment? Families will see “' + WITHHELD_VENUE + '”.'))
                  run(async () => outcome[(await markWithheld(f.id, f.withhold)).status]);
              }}
            >
              <EyeOff size={14} aria-hidden /> Private location
            </button>
          )}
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
      <Dates timing={f.timing} name={f.name} />
      {f.hint && f.kind === 'address' && <VenueHintRow hint={f.hint} name={f.name} />}
      {snapshot && f.hasSnapshot && <div role="status" className="mt-1 rounded-lg bg-current/5 px-2 py-1 text-sm">
        <SavedVenue result={snapshot} />
      </div>}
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

const SHOWN = 3;

/** One provider's findings. Long groups open on request so actions stay near the top. */
function ProviderGroup({ name, camps, findings }: { name: string; camps: number; findings: Finding[] }) {
  const [open, setOpen] = useState(false);
  // A ready fix is never folded away.
  const first = findings.filter((f, i) => i < SHOWN || (f.fix && !f.fix.held));
  const folded = findings.length - first.length;
  const shown = open ? findings : first;
  return (
    <li className="py-2" data-catalog-provider>
      <h3 className="flex flex-wrap items-center gap-x-2 text-sm font-semibold">
        <Building2 size={15} aria-hidden /> <span className="wrap-anywhere">{name}</span>
        <span className="font-normal opacity-75">
          {camps} {camps === 1 ? 'camp' : 'camps'} · {findings.length} checks
        </span>
      </h3>
      <ul className="ml-2 divide-y divide-current/10 border-l border-current/15 pl-3" aria-label={'Findings for ' + name}>
        {shown.map((f) => (
          <FindingRow key={key(f)} f={f} />
        ))}
      </ul>
      {(open || folded > 0) && (
        <button type="button" className="min-h-11 px-1 text-sm underline" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Show fewer' : 'Show ' + folded + ' more for ' + name}
        </button>
      )}
    </li>
  );
}

export function CatalogPanel({ report }: { report: Omit<Awaited<ReturnType<typeof catalogFindings>>, 'questions'> }) {
  const [kind, select] = useState<Filter>(null);
  const [limit, setLimit] = useState(25);
  useEffect(() => {
    if (window.location.hash === '#catalog')
      document.querySelector('details#catalog')?.setAttribute('open', '');
  }, []);
  const { findings, total, observed } = report;
  const ready = findings.filter((f) => f.fix && !f.fix.held).length;
  const soon = findings.filter(upcoming).length;
  const filtered =
    kind === 'fix' ? findings.filter((f) => f.fix && !f.fix.held)
      : kind === 'soon' ? findings.filter(upcoming)
        : kind ? findings.filter((f) => f.kind === kind) : findings;
  const visible = filtered.length ? filtered : findings;
  const { page, left } = pageGroups(groupFindings(visible), limit);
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
        {soon > 0 && (
          <span className="ml-2 inline-flex items-center gap-1 text-sm font-normal">
            <CalendarClock size={14} aria-hidden /> {soon} upcoming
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
        {chip('soon', CalendarClock, 'Upcoming', soon)}
        {chip('fix', Wand2, 'Ready to fix', ready)}
        {(Object.keys(groups) as Finding['kind'][]).map((k) => {
          const [name, Icon] = groups[k];
          return chip(k, Icon, name, findings.filter((f) => f.kind === k).length);
        })}
      </div>
      {kind === 'soon' && soon > 0 && <p className="mb-2 text-xs">
        Current sessions and the next {UPCOMING_DAYS} days of openings and start dates. Highlights mark the next {SOON_DAYS} days.
      </p>}
      <ul className="divide-y divide-current/15" aria-label="Catalog findings">
        {page.map((g) =>
          g.name && g.findings.length > 1 ? (
            <ProviderGroup key={g.key} name={g.name} camps={g.camps} findings={g.findings} />
          ) : (
            g.findings.map((f) => <FindingRow key={key(f)} f={f} />)
          ),
        )}
      </ul>
      {left > 0 && (
        <button className="btn-secondary mb-4 min-h-11 text-sm" type="button" onClick={() => setLimit(n => n + 25)}>
          Show more · {left} left
        </button>
      )}
    </details>
  );
}
