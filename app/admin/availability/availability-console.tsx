'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Activity, AlertTriangle, Ban, CheckCircle2, Clock, Link2, Mail, Pause, Play, Power, RefreshCw, Upload, UserCheck } from 'lucide-react';
import { formatCampDateTime } from '@/lib/date-format';
import { alertableSource, AVAILABILITY_STATUSES, SHADOW_DAYS } from '@/lib/session-availability';
// Types only: the repository is server code.
import type { BindingRow, QuarantineRow, ShadowMetrics, SourceSummary } from '@/lib/session-availability-repository';
import { cn } from '@/lib/utils';

const chip = 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold';
const tone = {
  good: 'bg-pine-100 text-pine-800 dark:bg-pine-900/60 dark:text-pine-100',
  warn: 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100',
  idle: 'bg-cream-200 text-bark-700 dark:bg-bark-600 dark:text-cream-100',
};
const button = 'inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-current/25 px-3 text-sm font-semibold hover:bg-pine-100/50 disabled:opacity-50 dark:hover:bg-pine-400/10 sm:min-h-9';
const input = 'w-full rounded-lg border border-bark-200 bg-white px-2 py-1.5 text-sm dark:border-bark-500 dark:bg-bark-700';
const panel = 'rounded-2xl border border-bark-100 bg-white/70 p-4 dark:border-bark-600 dark:bg-bark-700/40';

type Modes = { display: string; ingest: string; alerts: string; live: boolean };

export function SwitchChips({ modes }: { modes: Modes }) {
  const item = (label: string, value: string, on: boolean) => (
    <span key={label} className={cn(chip, on ? tone.good : tone.idle)} title={`${label}: ${value}`}>
      {on ? <Power className="h-3 w-3" aria-hidden /> : <Ban className="h-3 w-3" aria-hidden />} {label} · {value}
    </span>
  );
  return (
    <div className="flex flex-wrap gap-1.5" aria-label="Switches">
      {item('Display', modes.display, modes.display !== 'off')}
      {item('Ingest', modes.ingest, modes.ingest !== 'off')}
      {item('Alerts', modes.alerts, modes.alerts !== 'off')}
      {item('Email', modes.live ? 'live' : 'shadow', modes.live)}
    </div>
  );
}

function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  async function run(body: Record<string, unknown>, done?: (json: Record<string, unknown>) => string) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/admin/availability', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof json.error === 'string' ? json.error : 'Could not save.');
      setMessage({ ok: true, text: done?.(json) ?? 'Saved' });
      router.refresh();
      return true;
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'Could not save.' });
      return false;
    } finally {
      setBusy(false);
    }
  }
  const note = message && (
    <p role={message.ok ? 'status' : 'alert'} className={cn('text-sm font-semibold', message.ok ? 'text-pine-700 dark:text-pine-200' : 'text-amber-800 dark:text-amber-200')}>{message.text}</p>
  );
  return { busy, run, note };
}

function Tile({ icon, label, value, warn }: { icon: ReactNode; label: string; value: ReactNode; warn?: boolean }) {
  return (
    <div className={cn(panel, 'flex min-w-0 flex-col gap-0.5 p-3')}>
      <span className="flex items-center gap-1 text-xs font-semibold text-bark-500 dark:text-cream-300">{icon}{label}</span>
      <span className={cn('font-display text-xl font-extrabold', warn ? 'text-amber-800 dark:text-amber-200' : 'text-bark-700 dark:text-cream-100')}>{value}</span>
    </div>
  );
}

const age = (m: number | null) => (m == null ? '–' : m < 120 ? `${m}m` : m < 2880 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`);
const counts = (c: Record<string, number>) => Object.entries(c).filter(([k, v]) => v && k !== 'rows').map(([k, v]) => `${v} ${k}`).join(' · ');

export function AvailabilityConsole({ sources, bindings, queue, metrics, canWrite }: {
  sources: SourceSummary[]; bindings: BindingRow[]; queue: QuarantineRow[]; metrics: ShadowMetrics; canWrite: boolean;
}) {
  const m = metrics;
  return (
    <div className="space-y-5">
      <section aria-labelledby="shadow-heading">
        <h2 id="shadow-heading" className="mb-2 text-sm font-bold uppercase tracking-wide text-bark-500 dark:text-cream-300">Last {m.days} days</h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Tile icon={<RefreshCw className="h-3.5 w-3.5" aria-hidden />} label="Runs ok" value={`${m.okRuns}/${m.runs}`} warn={m.okRuns < m.runs} />
          <Tile icon={<CheckCircle2 className="h-3.5 w-3.5" aria-hidden />} label="Rows applied" value={`${m.applied}/${m.rows}`} />
          <Tile icon={<AlertTriangle className="h-3.5 w-3.5" aria-hidden />} label="Match failures" value={m.matchFailures} warn={m.matchFailures > 0} />
          <Tile icon={<Clock className="h-3.5 w-3.5" aria-hidden />} label="Fresh now" value={`${m.freshTracked}/${m.tracked} · ${age(m.medianAgeMinutes)}`} warn={m.freshTracked < m.tracked} />
          <Tile icon={<Activity className="h-3.5 w-3.5" aria-hidden />} label="Reopenings" value={m.reopenings} />
          <Tile icon={<UserCheck className="h-3.5 w-3.5" aria-hidden />} label="Staff checks" value={m.corrections} />
          <Tile icon={<Mail className="h-3.5 w-3.5" aria-hidden />} label="Projected · sent" value={`${m.projectedEmails} · ${m.sent}`} />
          <Tile icon={<Ban className="h-3.5 w-3.5" aria-hidden />} label="Late · out of order" value={`${m.stale} · ${m.outOfOrder}`} />
        </div>
        {m.reopenings === 0 && <p className="mt-1 text-xs text-bark-500 dark:text-cream-300">No reopenings yet: accuracy is unproven.</p>}
      </section>

      <section aria-labelledby="sources-heading" className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 id="sources-heading" className="text-sm font-bold uppercase tracking-wide text-bark-500 dark:text-cream-300">Sources</h2>
        </div>
        {sources.map((s) => <SourceCard key={s.id} source={s} canWrite={canWrite} />)}
        {!sources.length && <p className="text-sm text-bark-500 dark:text-cream-300">No sources. Add one only with the operator’s written permission.</p>}
        {canWrite && (
          <details className={panel}>
            <summary className="cursor-pointer text-sm font-semibold">New source</summary>
            <SourceForm />
          </details>
        )}
      </section>

      <section aria-labelledby="queue-heading" className="space-y-2">
        <h2 id="queue-heading" className="text-sm font-bold uppercase tracking-wide text-bark-500 dark:text-cream-300">
          Needs a binding <span className={cn(chip, queue.length ? tone.warn : tone.idle)}>{queue.length}</span>
        </h2>
        <ul className="divide-y divide-bark-100 dark:divide-bark-600">
          {queue.map((q) => <QueueRow key={q.source + q.externalId} row={q} canWrite={canWrite} />)}
        </ul>
      </section>

      <section aria-labelledby="bindings-heading" className="space-y-2">
        <h2 id="bindings-heading" className="text-sm font-bold uppercase tracking-wide text-bark-500 dark:text-cream-300">Tracked sessions</h2>
        <ul className="divide-y divide-bark-100 dark:divide-bark-600">
          {bindings.map((b) => <BindingItem key={b.id} row={b} canWrite={canWrite} />)}
        </ul>
        {!bindings.length && <p className="text-sm text-bark-500 dark:text-cream-300">No sessions tracked yet.</p>}
      </section>
    </div>
  );
}

function SourceCard({ source: s, canWrite }: { source: SourceSummary; canWrite: boolean }) {
  const { busy, run, note } = useAction();
  // Going live shows the source to families: a feed after SHADOW_DAYS in test, an export after one reviewed import.
  const ready = s.kind === 'EXPORT' ? Boolean(s.firstRunAt)
    : Boolean(s.firstRunAt && Date.now() - Date.parse(s.firstRunAt) >= SHADOW_DAYS * 86400_000);
  const alerts = alertableSource(s);
  return (
    <article className={cn(panel, 'space-y-2')} aria-label={s.name}>
      <div className="flex flex-wrap items-center gap-1.5">
        <h3 className="mr-1 font-semibold text-bark-700 dark:text-cream-100">{s.name}</h3>
        <span className={cn(chip, s.state === 'ACTIVE' ? tone.good : s.state === 'PAUSED' ? tone.warn : tone.idle)}>
          {s.state === 'ACTIVE' ? 'Live' : s.state === 'PAUSED' ? 'Paused' : 'Test'}
        </span>
        <span className={cn(chip, alerts ? tone.good : tone.idle)} title={alerts ? 'Can offer reopen alerts' : 'Daily or slower, or an export: status and time only'}>
          {alerts ? 'Alerts possible' : 'Timestamp only'}
        </span>
        <span className={cn(chip, tone.idle)}>{s.kind === 'FEED' ? `Feed · ${age(s.refreshMinutes)}` : 'Operator export'}</span>
        <span className={cn(chip, tone.idle)}>{s.authoritative ? 'One read' : 'Two reads'}</span>
        <span className={cn(chip, tone.idle)}>Expires {age(s.ttlMinutes)}</span>
        {s.lastRun && (
          <span className={cn(chip, s.lastRun.ok ? tone.good : tone.warn)} title={counts(s.lastRun.counts)}>
            {s.lastRun.ok ? <CheckCircle2 className="h-3 w-3" aria-hidden /> : <AlertTriangle className="h-3 w-3" aria-hidden />}
            {formatCampDateTime(s.lastRun.at)}{s.lastRun.error ? ` · ${s.lastRun.error}` : ''}
          </span>
        )}
      </div>
      <p className="text-xs text-bark-500 dark:text-cream-300">
        {s.camps.map((c) => c.name).join(' · ')} — {s.contact} · permission: {s.permissionRef}
      </p>
      {canWrite && (
        <div className="flex flex-wrap gap-2">
          {s.state !== 'PAUSED'
            ? <button type="button" className={button} disabled={busy} onClick={() => run({ action: 'state', id: s.id, version: s.version, state: 'PAUSED' })}><Pause className="h-4 w-4" aria-hidden />Pause</button>
            : <button type="button" className={button} disabled={busy} onClick={() => run({ action: 'state', id: s.id, version: s.version, state: 'TEST' })}><Play className="h-4 w-4" aria-hidden />Resume in test</button>}
          {s.state === 'TEST' && (
            <button type="button" className={button} disabled={busy || !ready}
              title={ready ? undefined : s.kind === 'EXPORT' ? 'Import and review an export first' : `${SHADOW_DAYS} days in test first`}
              onClick={() => run({ action: 'state', id: s.id, version: s.version, state: 'ACTIVE' })}><Power className="h-4 w-4" aria-hidden />Go live</button>
          )}
          {s.state === 'ACTIVE' && (
            <button type="button" className={button} disabled={busy} onClick={() => run({ action: 'state', id: s.id, version: s.version, state: 'TEST' })}><Ban className="h-4 w-4" aria-hidden />Back to test</button>
          )}
        </div>
      )}
      {note}
      {canWrite && s.state !== 'PAUSED' && s.kind === 'EXPORT' && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold"><Upload className="mr-1 inline h-4 w-4" aria-hidden />Import operator export</summary>
          <ImportForm sourceId={s.id} />
        </details>
      )}
      {canWrite && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold">Edit</summary>
          <SourceForm source={s} />
        </details>
      )}
    </article>
  );
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block text-sm">
      <span className="font-semibold text-bark-700 dark:text-cream-100">{label}</span>
      {hint && <span className="ml-1 text-xs text-bark-400 dark:text-cream-400">{hint}</span>}
      <span className="mt-0.5 block">{children}</span>
    </label>
  );
}

function SourceForm({ source }: { source?: SourceSummary }) {
  const { busy, run, note } = useAction();
  const [kind, setKind] = useState<'EXPORT' | 'FEED'>(source?.kind ?? 'EXPORT');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    await run({
      action: source ? 'edit' : 'create', id: source?.id, version: source?.version,
      name: f.get('name'), kind, feedUrl: f.get('feedUrl'), refreshMinutes: Number(f.get('refreshMinutes')),
      ttlMinutes: Number(f.get('ttlMinutes')), statusMap: f.get('statusMap'), timeZone: f.get('timeZone'),
      contact: f.get('contact'), permissionRef: f.get('permissionRef'), camps: f.get('camps'),
      authoritative: f.get('authoritative') === 'on', permission: f.get('permission') === 'on',
    }, () => (source ? 'Saved. Current states will refresh on the next import.' : 'Source added in test.'));
  }
  return (
    <form onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-2">
      <Field label="Name"><input name="name" required maxLength={120} defaultValue={source?.name} className={input} /></Field>
      <fieldset className="text-sm">
        <legend className="font-semibold text-bark-700 dark:text-cream-100">Kind</legend>
        <div className="mt-1 flex gap-3">
          {(['EXPORT', 'FEED'] as const).map((k) => (
            <label key={k} className="inline-flex min-h-9 items-center gap-1.5">
              <input type="radio" name="kind" value={k} checked={kind === k} disabled={Boolean(source)} onChange={() => setKind(k)} />
              {k === 'EXPORT' ? 'Operator export' : 'Feed'}
            </label>
          ))}
        </div>
      </fieldset>
      {kind === 'FEED' && (
        <>
          <Field label="Feed address" hint="https, fixed after creation">
            <input name="feedUrl" type="url" required defaultValue={source?.feedUrl ?? ''} disabled={Boolean(source)} className={input} />
          </Field>
          <Field label="Permitted refresh" hint="minutes"><input name="refreshMinutes" type="number" min={30} max={10080} required defaultValue={source?.refreshMinutes ?? 360} className={input} /></Field>
        </>
      )}
      <Field label="Observations expire after" hint="minutes"><input name="ttlMinutes" type="number" min={30} max={20160} required defaultValue={source?.ttlMinutes ?? 720} className={input} /></Field>
      <Field label="Time zone"><input name="timeZone" defaultValue={source?.timeZone ?? 'America/Denver'} className={input} /></Field>
      <Field label="Status definitions" hint={`label = ${AVAILABILITY_STATUSES.join(' | ')}`}>
        <textarea name="statusMap" rows={4} required className={input}
          defaultValue={source ? Object.entries(source.statusMap).map(([k, v]) => `${k} = ${v}`).join('\n') : 'available = OPEN\nsold out = FULL\nwaitlist = WAITLIST'} />
      </Field>
      <Field label="Listings" hint="camp IDs, comma separated"><textarea name="camps" rows={2} required className={input} defaultValue={source?.camps.map((c) => c.id).join(', ')} /></Field>
      <Field label="Operator contact"><input name="contact" required maxLength={200} defaultValue={source?.contact} className={input} /></Field>
      <Field label="Where the written permission is kept"><input name="permissionRef" required maxLength={300} defaultValue={source?.permissionRef} className={input} /></Field>
      <label className="inline-flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" name="authoritative" defaultChecked={source?.authoritative} />One feed event is authoritative</label>
      <label className="inline-flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" name="permission" required />The operator gave written permission for this use</label>
      <div className="flex items-center gap-3 sm:col-span-2">
        <button type="submit" className={button} disabled={busy}>{source ? 'Save source' : 'Add source'}</button>
        {note}
      </div>
    </form>
  );
}

function ImportForm({ sourceId }: { sourceId: string }) {
  const { busy, run, note } = useAction();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    await run({
      action: 'import', id: sourceId, text: f.get('text'), evidence: f.get('evidence'), expiresOn: f.get('expiresOn'),
      confirmed: f.get('confirmed') === 'on',
    }, (json) => 'Imported: ' + counts((json.counts ?? {}) as Record<string, number>));
  }
  return (
    <form onSubmit={submit} className="mt-2 grid gap-3">
      <Field label="Export" hint="CSV: id,status,observed_at,start_date,end_date">
        <textarea name="text" rows={5} required className={cn(input, 'font-mono text-xs')} placeholder={'id,status,observed_at,start_date,end_date\nA-101,Sold out,2027-03-01T10:15:00-07:00,2027-06-08,2027-06-12'} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Where the export is kept"><input name="evidence" required maxLength={500} className={input} /></Field>
        <Field label="Export valid until"><input name="expiresOn" type="date" required className={input} /></Field>
      </div>
      <label className="inline-flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" name="confirmed" required />The operator confirmed this export</label>
      <div className="flex items-center gap-3"><button type="submit" className={button} disabled={busy}>Import</button>{note}</div>
    </form>
  );
}

function QueueRow({ row, canWrite }: { row: QuarantineRow; canWrite: boolean }) {
  const { busy, run, note } = useAction();
  // No preselection: binding is a deliberate staff decision.
  const [session, setSession] = useState('');
  return (
    <li className="flex flex-wrap items-center gap-2 py-2 text-sm">
      <span className={cn(chip, tone.warn)}>{row.reason.replaceAll('_', ' ').toLowerCase()}</span>
      <span className="font-mono text-xs">{row.externalId}</span>
      <span className="text-xs text-bark-500 dark:text-cream-300">{row.sourceName} · {row.rawStatus}{row.rowStart ? ` · ${row.rowStart}${row.rowEnd && row.rowEnd !== row.rowStart ? `–${row.rowEnd}` : ''}` : ''}</span>
      {canWrite && row.candidates.length > 0 && (
        <span className="ml-auto inline-flex flex-wrap items-center gap-2">
          <select aria-label={`Session for ${row.externalId}`} value={session} onChange={(e) => setSession(e.target.value)} className={cn(input, 'w-auto')}>
            <option value="">Choose a session</option>
            {row.candidates.map((c) => <option key={c.id} value={c.id}>{[c.camp, c.city, c.label, c.ages, c.startDate].filter(Boolean).join(' · ')}</option>)}
          </select>
          <button type="button" className={button} disabled={busy || !session}
            onClick={() => run({ action: 'bind', id: row.source, externalId: row.externalId, session }, () => 'Bound')}>
            <Link2 className="h-4 w-4" aria-hidden />Bind
          </button>
        </span>
      )}
      {note}
    </li>
  );
}

const STATUS_TONE: Record<string, string> = { OPEN: tone.good, FULL: tone.warn, WAITLIST: tone.warn };

function BindingItem({ row, canWrite }: { row: BindingRow; canWrite: boolean }) {
  const { busy, run, note } = useAction();
  const [status, setStatus] = useState('');
  const [evidence, setEvidence] = useState('');
  const expired = row.expiresAt && Date.parse(row.expiresAt) <= Date.now();
  return (
    <li className="flex flex-wrap items-center gap-2 py-2 text-sm">
      <span className="font-semibold text-bark-700 dark:text-cream-100">{row.camp}</span>
      <span className="text-xs text-bark-500 dark:text-cream-300">{row.label} · {row.startDate} · <span className="font-mono">{row.externalId}</span></span>
      {row.changed
        ? <span className={cn(chip, tone.warn)}>session changed</span>
        : <span className={cn(chip, expired ? tone.warn : STATUS_TONE[row.status ?? ''] ?? tone.idle)}>{expired ? 'expired' : (row.status ?? 'no reading').toLowerCase().replace('_', ' ')}</span>}
      {row.observedAt && <span className="text-xs text-bark-400 dark:text-cream-400">{formatCampDateTime(row.observedAt)}</span>}
      {row.watchers > 0 && <span className={cn(chip, tone.idle)}><Mail className="h-3 w-3" aria-hidden />{row.watchers}</span>}
      {canWrite && (
        <span className="ml-auto inline-flex flex-wrap items-center gap-2">
          <select aria-label={`Checked status for ${row.label}`} value={status} onChange={(e) => setStatus(e.target.value)} className={cn(input, 'w-auto')}>
            <option value="">Record a check…</option>
            {AVAILABILITY_STATUSES.map((s) => <option key={s} value={s}>{s.toLowerCase().replace('_', ' ')}</option>)}
          </select>
          {status && <input aria-label="Page you checked" placeholder="Page you checked" value={evidence} onChange={(e) => setEvidence(e.target.value)} className={cn(input, 'w-48')} />}
          {status && (
            <button type="button" className={button} disabled={busy || !evidence.trim()}
              onClick={async () => { if (await run({ action: 'check', session: row.session, status, evidence }, () => 'Recorded')) { setStatus(''); setEvidence(''); } }}>
              Save check
            </button>
          )}
          <button type="button" className={button} disabled={busy} onClick={() => run({ action: 'retire', binding: row.id }, () => 'Retired')}>Retire</button>
        </span>
      )}
      {note}
    </li>
  );
}
