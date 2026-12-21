'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  CalendarClock,
  CheckCircle2,
  Clock,
  Hourglass,
  MessageCircleQuestion,
  Moon,
  Sunrise,
  XCircle,
} from 'lucide-react';
import {
  aging,
  campMissing,
  FIELD_LABELS,
  filterSeason,
  formatValue,
  fromClockInput,
  MISSING,
  MISSING_LABELS,
  missingSummary,
  nextRegistration,
  sessionMissing,
  shortDate,
  type ChangeRow,
  type Missing,
  type SeasonCamp,
  type SeasonFilters,
  type SeasonSession,
} from '@/lib/provider-season';
import { cn } from '@/lib/utils';
import { confirmUnchangedAction, previewSeasonAction, submitSeasonAction } from './actions';

type Camp = SeasonCamp & { version: string };
type Preview = Exclude<Awaited<ReturnType<typeof previewSeasonAction>>, { error: string }>;
type Receipts = Extract<Awaited<ReturnType<typeof submitSeasonAction>>, { receipts: unknown }>['receipts'];

const blankForm = {
  hours: { on: false, start: '', end: '' },
  early: { on: false, time: '' },
  pickup: { on: false, time: '' },
  careFee: { on: false, care: 'late' as 'early' | 'late', amount: '', unit: 'day' as 'day' | 'week' },
  deadline: { on: false, kind: 'closing' as 'opening' | 'closing', date: '', time: '' },
  link: { on: false, url: '' },
};
type Form = typeof blankForm;

function editOf(form: Form) {
  const edit: Record<string, unknown> = {};
  if (form.hours.on) edit.hours = { start: fromClockInput(form.hours.start), end: fromClockInput(form.hours.end) };
  if (form.early.on) edit.early = { time: fromClockInput(form.early.time) };
  if (form.pickup.on) edit.pickup = { time: fromClockInput(form.pickup.time) };
  if (form.careFee.on)
    edit.careFee = { care: form.careFee.care, unit: form.careFee.unit, cents: Math.round(parseFloat(form.careFee.amount) * 100) };
  if (form.deadline.on)
    edit.deadline = { kind: form.deadline.kind, date: form.deadline.date, time: form.deadline.time ? fromClockInput(form.deadline.time) : null };
  if (form.link.on) edit.link = { url: form.link.url.trim() };
  return edit;
}

function Chip({ tone = 'plain', icon: Icon, children, title }: {
  tone?: 'plain' | 'warn' | 'good' | 'info' | 'bad';
  icon?: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap',
        tone === 'plain' && 'bg-cream-200 text-bark-600 dark:bg-bark-700 dark:text-cream-200',
        tone === 'warn' && 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100',
        tone === 'good' && 'bg-pine-100 text-pine-800 dark:bg-pine-900/50 dark:text-pine-100',
        tone === 'info' && 'bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100',
        tone === 'bad' && 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-100',
      )}
    >
      {Icon && <Icon aria-hidden className="h-3.5 w-3.5 shrink-0" />}
      {children}
    </span>
  );
}

function CampStatus({ camp, today }: { camp: Camp; today: string }) {
  const { status } = camp;
  const next = nextRegistration(camp, today);
  return (
    <>
      {status.pending ? (
        <Chip tone="info" icon={Hourglass}>In review</Chip>
      ) : status.latest?.decision === 'APPLIED' ? (
        <Chip tone="good" icon={CheckCircle2}>Applied {shortDate(status.latest.at)}</Chip>
      ) : status.latest?.decision === 'CLARIFY' ? (
        <Chip tone="warn" icon={MessageCircleQuestion}>Staff question</Chip>
      ) : status.latest?.decision === 'REJECTED' ? (
        <Chip tone="bad" icon={XCircle}>Not applied</Chip>
      ) : null}
      {next && <Chip icon={CalendarClock}>{next.label} {shortDate(next.date)}</Chip>}
      {status.confirmedOn && !aging(status.confirmedOn, today) ? (
        <Chip tone="good" icon={BadgeCheck}>Checked {shortDate(status.confirmedOn)}</Chip>
      ) : (
        <Chip tone="warn" icon={Clock}>{status.confirmedOn ? 'Check due' : 'Not checked'}</Chip>
      )}
    </>
  );
}

function SessionValues({ camp, s }: { camp: Camp; s: SeasonSession }) {
  const missing = new Set(sessionMissing(camp, s));
  const hours = s.startTime && s.endTime ? `${s.startTime}–${s.endTime}` : s.hoursGuide?.start && s.hoursGuide.end ? `${s.hoursGuide.start}–${s.hoursGuide.end}` : null;
  return (
    <span className="flex flex-wrap gap-1.5">
      {hours && <Chip icon={Clock} title="Hours">{hours}</Chip>}
      {s.earlyDropOff && !missing.has('early') && <Chip icon={Sunrise} title="Early drop-off">{s.earlyDropOff}</Chip>}
      {s.latePickup && !missing.has('pickup') && <Chip icon={Moon} title="Late pickup">{s.latePickup}</Chip>}
      {[...missing].map((key) => (
        <Chip key={key} tone="warn" icon={AlertTriangle} title={'Missing ' + MISSING_LABELS[key].toLowerCase()}>
          <span className="sr-only">Missing </span>{MISSING_LABELS[key]}
        </Chip>
      ))}
    </span>
  );
}

function Toggle({ label, on, set, children }: { label: string; on: boolean; set: (on: boolean) => void; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
      <label className="inline-flex min-h-11 w-40 items-center gap-2 font-semibold sm:min-h-0">
        <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
        {label}
      </label>
      {on && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

const input = 'input-field !w-auto !py-2 !px-3';

function ValueCell({ row }: { row: ChangeRow }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <s className="text-bark-400 dark:text-cream-400" aria-label={'Before: ' + formatValue(row.field, row.before)}>
        {formatValue(row.field, row.before)}
      </s>
      <ArrowRight aria-hidden className="h-3.5 w-3.5" />
      <strong aria-label={'After: ' + formatValue(row.field, row.after)}>{formatValue(row.field, row.after)}</strong>
    </span>
  );
}

export function SeasonView({ season, today, camps, initial }: {
  season: number;
  today: string;
  camps: Camp[];
  initial: { camp?: string; missing?: Missing | '' };
}) {
  const router = useRouter();
  const [filters, setFilters] = useState<SeasonFilters>({ camp: initial.camp, missing: initial.missing });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [exceptions, setExceptions] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Form>(blankForm);
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<{ draft: string; key: string; result: Preview } | null>(null);
  const [sources, setSources] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const [receipts, setReceipts] = useState<Receipts | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const receiptHeading = useRef<HTMLHeadingElement>(null);

  const visible = useMemo(() => filterSeason(camps, filters), [camps, filters]);
  const cities = useMemo(() => [...new Set(camps.map((c) => c.city).filter((c): c is string => !!c))].sort(), [camps]);
  const sessionsShown = visible.reduce((n, c) => n + c.sessions.length, 0);
  const totals = useMemo(() => ({
    sessions: camps.reduce((n, c) => n + c.sessions.length, 0),
    missing: camps.reduce((n, c) => n + missingSummary(c).length, 0),
    review: camps.filter((c) => c.status.pending).length,
  }), [camps]);
  const exceptionCount = [...exceptions].filter((id) => selected.has(id)).length;
  const draft = JSON.stringify([[...selected].sort(), [...exceptions].filter((id) => selected.has(id)).sort(), editOf(form), note]);
  const current = preview?.draft === draft ? preview : null;

  useEffect(() => {
    if (current) previewHeading.current?.focus();
  }, [current]);
  useEffect(() => {
    if (receipts) receiptHeading.current?.focus();
  }, [receipts]);

  const toggle = (ids: string[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) on ? next.add(id) : next.delete(id);
      return next;
    });
  const toggleException = (id: string) =>
    setExceptions((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  const set = <K extends keyof Form>(key: K, value: Partial<Form[K]>) => setForm((f) => ({ ...f, [key]: { ...f[key], ...value } }));

  async function runPreview() {
    setBusy(true);
    setError('');
    setReceipts(null);
    try {
      const result = await previewSeasonAction({
        season,
        sessions: [...selected],
        exceptions: [...exceptions].filter((id) => selected.has(id)),
        edit: editOf(form),
        note,
      });
      if ('error' in result) setError(result.error ?? 'Check the details.');
      else {
        setPreview({ draft, key: crypto.randomUUID(), result });
        setSources(Object.fromEntries(result.camps.map((c) => [c.id, sources[c.id] ?? c.source])));
        setConfirm(false);
      }
    } catch {
      setError('Couldn’t preview. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (!current) return;
    setBusy(true);
    setError('');
    const ready = current.result.camps.filter((c) => c.rows.some((r) => r.status === 'change'));
    try {
      const result = await submitSeasonAction({
        season,
        sessions: [...selected],
        exceptions: [...exceptions].filter((id) => selected.has(id)),
        edit: editOf(form),
        note,
        key: current.key,
        confirm,
        versions: Object.fromEntries(ready.map((c) => [c.id, c.version])),
        sources: Object.fromEntries(ready.map((c) => [c.id, sources[c.id] ?? ''])),
      });
      if ('error' in result) setError(result.error ?? 'Couldn’t send.');
      else setReceipts(result.receipts);
    } catch {
      setError('Couldn’t send. Try again; nothing is sent twice.');
    } finally {
      setBusy(false);
    }
  }

  function finish() {
    setReceipts(null);
    setPreview(null);
    setSelected(new Set());
    setExceptions(new Set());
    setForm(blankForm);
    setNote('');
    setEditing(false);
    router.refresh();
  }

  async function attest(camp: Camp) {
    const ok = await confirmUnchangedAction(camp.id, season, camp.version).catch(() => false);
    setChecked((c) => ({ ...c, [camp.id]: ok }));
    if (ok) router.refresh();
  }

  const counts = current?.result.counts;
  const readyCamps = current?.result.camps.filter((c) => c.rows.some((r) => r.status === 'change')) ?? [];
  const sourcesOk = readyCamps.every((c) => {
    try {
      const url = new URL(sources[c.id] ?? '');
      return url.protocol === 'https:' && url.host === c.host && !url.search && !url.hash;
    } catch {
      return false;
    }
  });

  return (
    <div className="space-y-4 pb-24">
      <p className="flex flex-wrap gap-2" aria-label="Summary">
        <Chip>{camps.length} listing{camps.length === 1 ? '' : 's'}</Chip>
        <Chip>{totals.sessions} sessions</Chip>
        {totals.missing > 0 && <Chip tone="warn" icon={AlertTriangle}>{totals.missing} details missing</Chip>}
        {totals.review > 0 && <Chip tone="info" icon={Hourglass}>{totals.review} in review</Chip>}
      </p>

      <section aria-label="Filters" className="glass-panel flex flex-wrap items-end gap-3 p-4">
        <label className="text-sm font-semibold">
          Camp
          <select className={input + ' mt-1 block'} value={filters.camp ?? ''} onChange={(e) => setFilters({ ...filters, camp: e.target.value })}>
            <option value="">All</option>
            {camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        {cities.length > 1 && (
          <label className="text-sm font-semibold">
            Location
            <select className={input + ' mt-1 block'} value={filters.city ?? ''} onChange={(e) => setFilters({ ...filters, city: e.target.value })}>
              <option value="">All</option>
              {cities.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
        )}
        <label className="text-sm font-semibold">
          Missing
          <select className={input + ' mt-1 block'} value={filters.missing ?? ''} onChange={(e) => setFilters({ ...filters, missing: e.target.value as Missing | '' })}>
            <option value="">Any</option>
            {MISSING.map((m) => <option key={m} value={m}>{MISSING_LABELS[m]}</option>)}
          </select>
        </label>
        <label className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold">
          <input type="checkbox" checked={!!filters.pending} onChange={(e) => setFilters({ ...filters, pending: e.target.checked })} />
          In review
        </label>
        <span className="ml-auto flex flex-wrap items-center gap-2 text-sm" role="status">
          {sessionsShown} shown
          <button type="button" className="underline" onClick={() => toggle(visible.flatMap((c) => c.sessions.map((s) => s.id)), true)}>
            Select shown
          </button>
        </span>
      </section>

      {visible.length === 0 && <p role="status" className="glass-panel p-5">Nothing matches these filters.</p>}

      {visible.map((camp) => {
        const full = camps.find((c) => c.id === camp.id)!;
        const ids = camp.sessions.map((s) => s.id);
        const count = ids.filter((id) => selected.has(id)).length;
        return (
          <section key={camp.id} aria-labelledby={'camp-' + camp.id} className="glass-panel p-4 space-y-3">
            <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="inline-flex min-h-11 items-center gap-2 sm:min-h-0">
                <input
                  type="checkbox"
                  className="h-5 w-5"
                  aria-label={'Select all sessions of ' + camp.name}
                  checked={count > 0 && count === ids.length}
                  ref={(el) => { if (el) el.indeterminate = count > 0 && count < ids.length; }}
                  onChange={(e) => toggle(ids, e.target.checked)}
                  disabled={!ids.length}
                />
                <h2 id={'camp-' + camp.id} className="font-display text-lg font-bold">{camp.name}</h2>
              </span>
              {camp.city && <span className="text-sm">{camp.city}</span>}
              <span className="flex flex-wrap gap-1.5">
                <CampStatus camp={full} today={today} />
                {campMissing(full).map((key) => (
                  <Chip key={key} tone="warn" icon={AlertTriangle}><span className="sr-only">Missing </span>{MISSING_LABELS[key]}</Chip>
                ))}
              </span>
              <span className="ml-auto">
                {checked[camp.id] === true ? (
                  <Chip tone="good" icon={BadgeCheck}>Checked today</Chip>
                ) : (
                  <button type="button" className="btn-secondary !py-1.5 text-sm" disabled={full.status.pending} onClick={() => attest(full)}>
                    Confirm unchanged
                  </button>
                )}
                {checked[camp.id] === false && <span role="alert" className="ml-2 text-sm">Reload and try again.</span>}
              </span>
            </header>
            {full.status.latest?.decision === 'CLARIFY' && full.status.latest.note && (
              <p className="flex items-start gap-2 rounded-2xl bg-amber-50 p-3 text-sm dark:bg-amber-900/30">
                <MessageCircleQuestion aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
                {full.status.latest.note}
              </p>
            )}
            {camp.sessions.length === 0 ? (
              <p className="text-sm">No {season} sessions listed.</p>
            ) : (
              <ul className="divide-y divide-cream-300 dark:divide-bark-600">
                {camp.sessions.map((s) => {
                  const on = selected.has(s.id);
                  const except = on && exceptions.has(s.id);
                  return (
                    <li key={s.id} className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 py-2', except && 'opacity-60')}>
                      <label className="inline-flex min-h-11 min-w-0 flex-1 basis-56 items-center gap-2 sm:min-h-0">
                        <input type="checkbox" checked={on} onChange={(e) => toggle([s.id], e.target.checked)} />
                        <span className="min-w-0">
                          <span className="font-semibold">{s.label}</span>{' '}
                          <span className="text-sm whitespace-nowrap">{shortDate(s.startDate).replace(/, \d{4}$/, '')} – {shortDate(s.endDate).replace(/, \d{4}$/, '')}</span>
                        </span>
                      </label>
                      <SessionValues camp={full} s={s} />
                      {on && (
                        <button
                          type="button"
                          aria-pressed={except}
                          aria-label={(except ? 'Include ' : 'Leave unchanged: ') + s.label}
                          onClick={() => toggleException(s.id)}
                          className={cn('filter-chip text-xs', except ? 'filter-chip-active' : 'filter-chip-inactive')}
                        >
                          {except ? 'Exception' : 'Except'}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}

      {selected.size > 0 && editing && !receipts && (
        <section aria-labelledby="set-heading" className="glass-panel p-4 space-y-1">
          <h2 id="set-heading" className="font-display text-xl font-bold">Set for {selected.size - exceptionCount} sessions</h2>
          <Toggle label="Hours" on={form.hours.on} set={(on) => set('hours', { on })}>
            <input aria-label="Start time" type="time" className={input} value={form.hours.start} onChange={(e) => set('hours', { start: e.target.value })} />
            <span aria-hidden>–</span>
            <input aria-label="End time" type="time" className={input} value={form.hours.end} onChange={(e) => set('hours', { end: e.target.value })} />
          </Toggle>
          <Toggle label="Early drop-off" on={form.early.on} set={(on) => set('early', { on })}>
            <input aria-label="Early drop-off from" type="time" className={input} value={form.early.time} onChange={(e) => set('early', { time: e.target.value })} />
          </Toggle>
          <Toggle label="Late pickup" on={form.pickup.on} set={(on) => set('pickup', { on })}>
            <input aria-label="Late pickup until" type="time" className={input} value={form.pickup.time} onChange={(e) => set('pickup', { time: e.target.value })} />
          </Toggle>
          <Toggle label="Care fee" on={form.careFee.on} set={(on) => set('careFee', { on })}>
            <select aria-label="Care" className={input} value={form.careFee.care} onChange={(e) => set('careFee', { care: e.target.value as 'early' | 'late' })}>
              <option value="late">Late care</option>
              <option value="early">Early care</option>
            </select>
            <span className="inline-flex items-center gap-1">$<input aria-label="Fee in dollars" inputMode="decimal" className={input + ' w-24'} value={form.careFee.amount} onChange={(e) => set('careFee', { amount: e.target.value })} /></span>
            <select aria-label="Per" className={input} value={form.careFee.unit} onChange={(e) => set('careFee', { unit: e.target.value as 'day' | 'week' })}>
              <option value="day">per day</option>
              <option value="week">per week</option>
            </select>
          </Toggle>
          <Toggle label="Deadline" on={form.deadline.on} set={(on) => set('deadline', { on })}>
            <select aria-label="Deadline kind" className={input} value={form.deadline.kind} onChange={(e) => set('deadline', { kind: e.target.value as 'opening' | 'closing' })}>
              <option value="closing">Registration closes</option>
              <option value="opening">Registration opens</option>
            </select>
            <input aria-label="Deadline date" type="date" className={input} value={form.deadline.date} onChange={(e) => set('deadline', { date: e.target.value })} />
            <input aria-label="Deadline time (optional)" type="time" className={input} value={form.deadline.time} onChange={(e) => set('deadline', { time: e.target.value })} />
          </Toggle>
          <Toggle label="Official link" on={form.link.on} set={(on) => set('link', { on })}>
            <input aria-label="Registration link" type="url" placeholder="https://" className={input + ' min-w-64'} value={form.link.url} onChange={(e) => set('link', { url: e.target.value })} />
          </Toggle>
          <label className="block pt-2 text-sm font-semibold">
            Note for staff (optional)
            <input className="input-field mt-1 !py-2" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2 pt-3">
            <button type="button" className="btn-primary" disabled={busy} onClick={runPreview}>
              {busy && !current ? 'Checking…' : 'Preview'}
            </button>
          </div>
        </section>
      )}

      {error && <p role="alert" className="glass-panel p-4 font-semibold">{error}</p>}

      {current && !receipts && counts && (
        <section aria-labelledby="preview-heading" className="glass-panel p-4 space-y-4">
          <h2 id="preview-heading" ref={previewHeading} tabIndex={-1} className="font-display text-xl font-bold outline-none">Preview</h2>
          <p className="flex flex-wrap gap-2">
            <Chip tone="info">{counts.changes} changes</Chip>
            <Chip>{counts.sessions} sessions</Chip>
            <Chip>{readyCamps.length} camps</Chip>
            {exceptionCount > 0 && <Chip>{exceptionCount} unchanged</Chip>}
            {counts.invalid > 0 && <Chip tone="warn" icon={AlertTriangle}>{counts.invalid} skipped</Chip>}
            {current.result.unavailable > 0 && <Chip tone="bad">{current.result.unavailable} no longer available</Chip>}
          </p>
          {current.result.camps.map((camp) => {
            const changes = camp.rows.filter((r) => r.status === 'change');
            const same = camp.rows.filter((r) => r.status === 'same');
            const invalid = camp.rows.filter((r) => r.status === 'invalid');
            return (
              <div key={camp.id} className="space-y-2 border-t border-cream-300 pt-3 dark:border-bark-600">
                <h3 className="flex flex-wrap items-center gap-2 font-bold">
                  {camp.name}
                  {camp.pending && <Chip tone="info" icon={Hourglass}>Already in review</Chip>}
                </h3>
                {changes.length > 0 && (
                  <table className="w-full text-sm">
                    <caption className="sr-only">Changes for {camp.name}</caption>
                    <thead className="sr-only sm:not-sr-only">
                      <tr className="text-left text-xs uppercase tracking-wide text-bark-400">
                        <th className="py-1 pr-3 font-semibold">Session</th>
                        <th className="py-1 pr-3 font-semibold">Detail</th>
                        <th className="py-1 font-semibold">Change</th>
                      </tr>
                    </thead>
                    <tbody>
                      {changes.map((row) => (
                        <tr key={row.field + (row.session ?? '')} className="flex flex-wrap gap-x-3 border-b border-cream-200 py-1 sm:table-row dark:border-bark-700">
                          <td className="pr-3 font-semibold sm:py-1">{row.label}</td>
                          <td className="pr-3 sm:py-1">{FIELD_LABELS[row.field]}</td>
                          <td className="basis-full sm:py-1"><ValueCell row={row} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {invalid.map((row) => (
                  <p key={'x' + row.field + row.session} className="flex items-center gap-2 text-sm">
                    <AlertTriangle aria-hidden className="h-4 w-4 text-amber-700" />
                    {row.label} · {FIELD_LABELS[row.field]} skipped: {row.reason}
                  </p>
                ))}
                {same.length > 0 && <p className="text-sm">{same.length} already match</p>}
                {camp.exceptions.length > 0 && (
                  <p className="flex flex-wrap items-center gap-1.5 text-sm">
                    Unchanged: {camp.exceptions.map((e) => <Chip key={e.id}>{e.label}</Chip>)}
                  </p>
                )}
                {changes.length > 0 && (
                  <label className="block text-sm font-semibold">
                    Source on {camp.host}
                    <input
                      type="url"
                      required
                      className="input-field mt-1 !py-2"
                      value={sources[camp.id] ?? ''}
                      onChange={(e) => setSources({ ...sources, [camp.id]: e.target.value })}
                    />
                  </label>
                )}
              </div>
            );
          })}
          {readyCamps.length > 0 ? (
            <>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
                I represent these programs and have left out private family information.
              </label>
              <p className="text-sm">Staff review every change before it appears.</p>
              <button type="button" className="btn-primary" disabled={busy || !confirm || !sourcesOk} onClick={send}>
                {busy ? 'Sending…' : `Send ${counts.changes} changes for review`}
              </button>
            </>
          ) : (
            <p role="status">Nothing to change.</p>
          )}
        </section>
      )}

      {receipts && (
        <section aria-labelledby="receipt-heading" className="glass-panel p-4 space-y-3">
          <h2 id="receipt-heading" ref={receiptHeading} tabIndex={-1} className="font-display text-xl font-bold outline-none">Sent</h2>
          <ul className="space-y-2">
            {receipts.map((r) => (
              <li key={r.camp} className="flex flex-wrap items-center gap-2">
                <strong>{r.name || 'Listing'}</strong>
                {r.outcome === 'submitted' && <Chip tone="good" icon={CheckCircle2}>In review · {r.changes} changes</Chip>}
                {r.outcome === 'pending' && <Chip tone="info" icon={Hourglass}>Already in review</Chip>}
                {r.outcome === 'stale' && <Chip tone="warn" icon={AlertTriangle}>Changed since preview</Chip>}
                {r.outcome === 'rejected' && <Chip tone="bad" icon={XCircle}>Not sent</Chip>}
                {r.outcome === 'nothing' && <Chip>Nothing to change</Chip>}
              </li>
            ))}
          </ul>
          <button type="button" className="btn-secondary" onClick={finish}>Done</button>
        </section>
      )}

      {selected.size > 0 && !receipts && (
        <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-3xl bg-bark-700 px-4 py-3 text-cream-50 shadow-lg dark:bg-cream-100 dark:text-bark-800">
          <span className="font-semibold" role="status">
            {selected.size} selected{exceptionCount ? ` · ${exceptionCount} exception${exceptionCount === 1 ? '' : 's'}` : ''}
          </span>
          <button type="button" className="underline" onClick={() => { setSelected(new Set()); setExceptions(new Set()); }}>
            Clear
          </button>
          {!editing && (
            <button type="button" className="btn-primary ml-auto !py-2" onClick={() => setEditing(true)}>
              Set details
            </button>
          )}
        </div>
      )}
    </div>
  );
}
