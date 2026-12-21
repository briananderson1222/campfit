'use client';

import { useState } from 'react';
import { Bell, CalendarDays, ExternalLink, History, Pencil, Plus, ShieldAlert, ShieldCheck, TriangleAlert, Undo2 } from 'lucide-react';
import { useAdminSave } from '@/components/admin/use-admin-save';
import { formatCampDate } from '@/lib/date-format';
import { safeExternalHref } from '@/lib/admin/safe-url';
import {
  COMMON_ZONES,
  EVENT_KINDS,
  EVENT_STATE_LABELS,
  EVENT_STATE_NOTES,
  eventTitle,
  formatEventDay,
  formatEventTime,
  inputInstant,
  REVIEW_NOTES,
  type EventKind,
  type EventState,
} from '@/lib/registration-events';
import type { StaffEvent, StaffEvents } from '@/lib/registration-events-repository';
import { registrationSeasonChoices, registrationSeasonLabel } from '@/lib/registration-season';
import type { Camp } from '@/lib/types';
import { cn } from '@/lib/utils';

type Program = Pick<Camp, 'campType' | 'campTypes'>;

const chip = 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold';
const muted = 'bg-cream-200 text-bark-700 dark:bg-bark-600 dark:text-cream-100';
const good = 'bg-pine-100 text-pine-800 dark:bg-pine-900/60 dark:text-pine-100';
const warn = 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100';
const TONE: Record<EventState, string> = { live: good, disputed: warn, scope: warn, draft: muted, withdrawn: muted, ended: muted, later: muted };
const ACTIONS: Record<string, string> = { DRAFT: 'Saved draft', PUBLISH: 'Published', DISPUTE: 'Disputed', WITHDRAW: 'Withdrew', APPLY: 'Applied from review' };
const KIND_LABEL: Record<EventKind, string> = {
  OPENING: 'Opening', CLOSING: 'Closing', AID_DEADLINE: 'Aid deadline', LOTTERY_APPLICATION: 'Lottery entry due', LOTTERY_RESULT: 'Lottery results',
};

export function RegistrationEventsPanel({ campId, program, data, audience, reminders, archived, today }: {
  campId: string;
  program: Program;
  data: StaffEvents | 'unavailable';
  /** Who sees live dates on this listing. */
  audience: 'families' | 'pilot' | 'staff';
  /** Who can get reminders on this listing. */
  reminders: 'off' | 'pilot' | 'families';
  archived: boolean;
  today: string;
}) {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  return (
    <div id="registration-dates" className="glass-panel scroll-mt-20 p-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-display text-sm font-bold uppercase tracking-wide text-bark-600 dark:text-cream-200">
          <CalendarDays className="h-4 w-4 text-pine-500" aria-hidden />
          Registration dates
        </h3>
        <span className="flex flex-wrap gap-1.5">
          <span className={cn(chip, audience === 'families' ? good : muted)}>
            {{ families: 'Families see live dates', pilot: 'Pilot accounts and staff', staff: 'Staff preview only' }[audience]}
          </span>
          <span className={cn(chip, reminders === 'off' ? muted : good)}>
            <Bell className="h-3 w-3" aria-hidden />
            {{ off: 'Reminders off', pilot: 'Reminders: pilot accounts', families: 'Reminders on' }[reminders]}
          </span>
        </span>
      </div>
      <p className="mb-3 max-w-2xl text-sm text-bark-500 dark:text-cream-300">
        Openings, closings, aid and lottery dates as the provider’s page states them, in the provider’s time zone. Leave the
        time blank when the page gives none. Changing a date, time, zone, group or sessions starts a new revision.
      </p>
      {data === 'unavailable' ? (
        <p role="alert" className="text-sm text-red-700">Registration dates could not be loaded. Has migration 061 been applied?</p>
      ) : (
        <div className="space-y-2">
          <Listed data={data} />
          {data.events.map((event) => editing === event.id ? (
            <EventForm key={event.id} campId={campId} program={program} data={data} event={event} today={today} onDone={() => setEditing(null)} />
          ) : (
            <EventCard key={event.id} campId={campId} program={program} event={event} busy={editing !== null} archived={archived}
              onEdit={() => setEditing(event.id)} />
          ))}
          {editing === 'new' ? (
            <EventForm campId={campId} program={program} data={data} today={today} onDone={() => setEditing(null)} />
          ) : !archived && editing === null ? (
            <button type="button" onClick={() => setEditing('new')} className="btn-secondary min-h-11 gap-1.5 px-3 text-sm">
              <Plus className="h-4 w-4" aria-hidden /> New date
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

function Listed({ data }: { data: StaffEvents }) {
  const { opening, openingTime, closing } = data.listed;
  if (!opening && !closing) return null;
  const replaced = (kind: EventKind) => data.events.some((e) => e.kind === kind && e.audience === '' && e.allSessions && ['live', 'disputed'].includes(e.state));
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-cream-100/70 px-3 py-2 text-xs text-bark-600 dark:bg-bark-700/40 dark:text-cream-200">
      <span className="font-semibold">Listing fields</span>
      {opening && <span className={cn(replaced('OPENING') && 'line-through')}>Opens {formatCampDate(opening)}{openingTime ? ` · ${openingTime}` : ''}</span>}
      {closing && <span className={cn(replaced('CLOSING') && 'line-through')}>Closes {formatCampDate(closing)}</span>}
      <span>Shown as a general date until a general, all-sessions date of the same kind is live.</span>
    </p>
  );
}

function EventCard({ campId, program, event, busy, archived, onEdit }: {
  campId: string; program: Program; event: StaffEvent; busy: boolean; archived: boolean; onEdit: () => void;
}) {
  const { saving, error, saveJson } = useAdminSave();
  const [checked, setChecked] = useState(false);
  const url = `/api/admin/camps/${encodeURIComponent(campId)}/registration-events`;
  const act = async (action: 'dispute' | 'confirm' | 'withdraw') => {
    if (action === 'withdraw' && !window.confirm('Withdraw this date? Families stop seeing it and pending reminders are cancelled.')) return;
    await saveJson(url, { action, id: event.id, version: event.version, checked }, 'POST');
  };
  const time = formatEventTime({ ...event, timeZone: event.timeZone });
  const source = safeExternalHref(event.sourceUrl);
  return (
    <article className="rounded-xl border border-current/15 p-3 text-sm" aria-labelledby={`event-${event.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h4 id={`event-${event.id}`} className="font-semibold text-bark-700 dark:text-cream-100">{eventTitle(event)}</h4>
        <span className={cn(chip, TONE[event.state])} title={EVENT_STATE_NOTES[event.state]}>{EVENT_STATE_LABELS[event.state]}</span>
        <span className="text-xs text-bark-500 dark:text-cream-300">{registrationSeasonLabel(event.season, program)} · r{event.revision}</span>
      </div>
      <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-bark-600 dark:text-cream-200">
        <span>{formatEventDay(event.localDate, 'en', true)}{time ? ` · ${time}` : event.localTime ? ` · ${event.localTime} (needs review)` : ' · no time given'}</span>
        <span>{event.timeZone}</span>
        <span>{event.allSessions ? 'All sessions' : `${event.sessionIds.length} session${event.sessionIds.length === 1 ? '' : 's'}`}</span>
        {source && <a href={source} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline">Source <ExternalLink className="h-3 w-3" aria-hidden /></a>}
        <span>Checked {formatCampDate(event.reviewedOn)} by {event.reviewedBy}</span>
      </p>
      <p className="mt-1 text-xs text-bark-500 dark:text-cream-300">{EVENT_STATE_NOTES[event.state]}</p>
      {event.reviewNote && (
        <p className="mt-1 flex items-start gap-1.5 text-xs text-amber-900 dark:text-amber-100">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{REVIEW_NOTES[event.reviewNote]}
        </p>
      )}
      {!archived && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" onClick={onEdit} disabled={busy || saving} className="btn-secondary min-h-11 gap-1.5 px-3 text-sm">
            <Pencil className="h-4 w-4" aria-hidden /> Edit
          </button>
          {event.status === 'PUBLISHED' && (
            <button type="button" onClick={() => act('dispute')} disabled={busy || saving} className="btn-secondary min-h-11 gap-1.5 px-3 text-sm">
              <ShieldAlert className="h-4 w-4" aria-hidden /> Mark unconfirmed
            </button>
          )}
          {event.status === 'DISPUTED' && (
            <>
              <label className="flex min-h-11 items-center gap-2 text-xs">
                <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="h-5 w-5" />
                Checked on the provider’s page
              </label>
              <button type="button" onClick={() => act('confirm')} disabled={busy || saving || !checked} className="btn-secondary min-h-11 gap-1.5 px-3 text-sm">
                <ShieldCheck className="h-4 w-4" aria-hidden /> Confirm
              </button>
            </>
          )}
          {(event.status === 'PUBLISHED' || event.status === 'DISPUTED') && (
            <button type="button" onClick={() => act('withdraw')} disabled={busy || saving}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950">
              <Undo2 className="h-4 w-4" aria-hidden /> Withdraw
            </button>
          )}
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
      {event.log.length > 0 && (
        <details className="mt-2 text-xs text-bark-500 dark:text-cream-300">
          <summary className="inline-flex min-h-8 cursor-pointer items-center gap-1"><History className="h-3.5 w-3.5" aria-hidden /> History</summary>
          <ul className="mt-1 space-y-0.5 pl-5">
            {event.log.map((l, i) => <li key={i}>{ACTIONS[l.action] ?? l.action} · r{l.revision} · {l.changedBy} · {formatCampDate(l.changedAt)}</li>)}
          </ul>
        </details>
      )}
    </article>
  );
}

function EventForm({ campId, program, data, event, today, onDone }: {
  campId: string; program: Program; data: StaffEvents; event?: StaffEvent; today: string; onDone: () => void;
}) {
  const { saving, error, saveJson } = useAdminSave();
  const seasons = event ? [event.season] : registrationSeasonChoices(program).map((c) => c.season);
  const [form, setForm] = useState({
    season: event?.season ?? seasons[1] ?? seasons[0],
    kind: event?.kind ?? ('OPENING' as EventKind),
    audience: event?.audience ?? '',
    localDate: event?.localDate ?? '',
    localTime: event?.localTime ?? '',
    timeZone: event?.timeZone ?? data.defaultZone ?? 'America/Denver',
    allSessions: event?.allSessions ?? true,
    sessionIds: event?.sessionIds ?? ([] as string[]),
    sourceUrl: event?.sourceUrl ?? '',
    officialUrl: event?.officialUrl ?? '',
  });
  const [checked, setChecked] = useState(false);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));
  const dst = form.localDate && form.localTime ? inputInstant({ localDate: form.localDate, localTime: form.localTime, timeZone: form.timeZone }).note : null;
  const zones = [...new Set([...COMMON_ZONES, form.timeZone])];
  const url = `/api/admin/camps/${encodeURIComponent(campId)}/registration-events`;
  const submit = async (action: 'draft' | 'publish') => {
    const ok = await saveJson(url, { action, ...form, id: event?.id, version: event?.version, checked }, 'POST');
    if (ok) onDone();
  };
  const field = 'input-field mt-1 block min-h-11 w-full px-2 text-base';
  const label = 'text-xs font-semibold text-bark-600 dark:text-cream-200';
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit('publish'); }}
      className="space-y-3 rounded-xl border border-pine-300/60 bg-cream-50/70 p-3 dark:bg-bark-700/30" aria-label={event ? 'Edit date' : 'New date'}>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={label}>Kind
          <select value={form.kind} onChange={(e) => set('kind', e.target.value as EventKind)} className={field}>
            {EVENT_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </label>
        <label className={label}>Group <span className="font-normal">(blank: everyone)</span>
          <input value={form.audience} maxLength={60} placeholder="Members" onChange={(e) => set('audience', e.target.value)} className={field} />
        </label>
        <label className={label}>Season
          <select value={form.season} onChange={(e) => set('season', Number(e.target.value))} className={field} disabled={Boolean(event)}>
            {seasons.map((s) => <option key={s} value={s}>{registrationSeasonLabel(s, program)}</option>)}
          </select>
        </label>
        <label className={label}>Date
          <input type="date" required value={form.localDate} onChange={(e) => set('localDate', e.target.value)} className={field} />
        </label>
        <label className={label}>Time <span className="font-normal">(blank: none given)</span>
          <input type="time" value={form.localTime} onChange={(e) => set('localTime', e.target.value)} className={field} />
        </label>
        <label className={label}>Provider’s time zone
          <select value={form.timeZone} onChange={(e) => set('timeZone', e.target.value)} className={field}>
            {zones.map((z) => <option key={z} value={z}>{z}</option>)}
          </select>
        </label>
      </div>
      {dst && (
        <p role="alert" className="flex items-start gap-1.5 text-xs text-amber-900 dark:text-amber-100">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{REVIEW_NOTES[dst]}
        </p>
      )}
      <fieldset className="text-sm">
        <legend className={label}>Applies to</legend>
        <label className="mr-4 inline-flex min-h-11 items-center gap-2">
          <input type="radio" name="scope" checked={form.allSessions} onChange={() => set('allSessions', true)} className="h-5 w-5" /> All sessions
        </label>
        <label className="inline-flex min-h-11 items-center gap-2">
          <input type="radio" name="scope" checked={!form.allSessions} onChange={() => set('allSessions', false)} className="h-5 w-5" /> Chosen sessions
        </label>
        {!form.allSessions && (
          <div className="mt-1 grid max-h-48 gap-1 overflow-y-auto sm:grid-cols-2">
            {data.sessions.length ? data.sessions.map((s) => (
              <label key={s.id} className="inline-flex min-h-11 items-center gap-2 text-xs">
                <input type="checkbox" className="h-5 w-5" checked={form.sessionIds.includes(s.id)}
                  onChange={(e) => set('sessionIds', e.target.checked ? [...form.sessionIds, s.id] : form.sessionIds.filter((id) => id !== s.id))} />
                {s.label} · {formatCampDate(s.startDate, { month: 'short', day: 'numeric' })}
              </label>
            )) : <p className="text-xs text-bark-500">No current sessions.</p>}
          </div>
        )}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>Provider page you checked
          <input type="url" required value={form.sourceUrl} onChange={(e) => set('sourceUrl', e.target.value)} className={field} placeholder="https://" />
        </label>
        <label className={label}>Registration link <span className="font-normal">(optional)</span>
          <input type="url" value={form.officialUrl} onChange={(e) => set('officialUrl', e.target.value)} className={field} placeholder="https://" />
        </label>
      </div>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="h-5 w-5" />
        I checked this date on the provider’s page today ({formatCampDate(today)}).
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={saving || !checked || Boolean(dst)} className="btn-primary min-h-11 px-4 text-sm">{event && event.status !== 'DRAFT' ? 'Publish changes' : 'Publish'}</button>
        {(!event || event.status === 'DRAFT') && (
          <button type="button" onClick={() => submit('draft')} disabled={saving} className="btn-secondary min-h-11 px-4 text-sm">Save draft</button>
        )}
        <button type="button" onClick={onDone} disabled={saving} className="min-h-11 px-3 text-sm font-semibold text-bark-500">Cancel</button>
      </div>
    </form>
  );
}
