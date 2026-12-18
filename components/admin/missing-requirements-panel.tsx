'use client';

/**
 * What keeps a camp from VERIFIED, in plain words, with the camp's own website
 * and phone so a steward can check the source or call. Values that can be
 * entered here are saved through POST /api/admin/camps/[campId]/steward-entry
 * and recorded as the steward's attestation (lib/admin/steward-entry.ts).
 * Shown on the admin camp page and the review page for a camp that is not
 * VERIFIED; the server decides what is listed (lib/admin/missing-requirements.ts).
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, ExternalLink, Loader2, Phone } from 'lucide-react';

import type { MissingCampRequirement, MissingRequirementsGuidance, MissingSessionRequirements } from '@/lib/admin/missing-requirements';
import { REQUIREMENT_STATES } from '@/lib/admin/requirement-states';
import { displayExternalUrl, safeExternalHref } from '@/lib/admin/safe-url';

/** A `tel:` link for the number itself; an extension ("ext. 12", "x12") is not dialled. */
export function telHref(phone: string): string | undefined {
  const number = phone.split(/\s*(?:ext\.?|extension|x|#)\s*\d+\s*$/i)[0] ?? phone;
  const digits = number.replace(/[^\d+]/g, '');
  return digits.replace(/\D/g, '').length >= 7 ? `tel:${digits}` : undefined;
}

function formatDate(value: string | null): string {
  if (!value) return '?';
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

async function postEntry(campId: string, body: Record<string, string>): Promise<string | null> {
  const res = await fetch(`/api/admin/camps/${campId}/steward-entry`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (res?.ok) return null;
  const payload = await res?.json().catch(() => null) as { error?: string } | null | undefined;
  return payload?.error ?? 'The request failed. Nothing was saved.';
}

function SaveButton({ busy, label = 'Save as checked' }: { busy: boolean; label?: string }) {
  return (
    <button type="submit" disabled={busy}
      className="inline-flex max-w-full shrink-0 items-center justify-center gap-1.5 whitespace-normal rounded-lg bg-pine-600 px-3 py-1.5 text-left text-xs font-semibold text-white hover:bg-pine-700 disabled:opacity-60">
      {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      {label}
    </button>
  );
}

function CampFieldEntry({ campId, item }: { campId: string; item: MissingCampRequirement }) {
  const router = useRouter();
  const entry = item.entry!;
  const [value, setValue] = useState(entry.current ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const failure = await postEntry(campId, { kind: 'camp-field', field: entry.field, value });
    setBusy(false);
    if (failure) setError(failure);
    else router.refresh();
  }

  const inputClass = 'w-full min-w-0 rounded-lg border border-cream-300 bg-white px-2.5 py-1.5 text-sm text-bark-700 dark:border-bark-500 dark:bg-bark-800 dark:text-cream-100';
  return (
    <form onSubmit={submit} className="mt-2 space-y-1.5" data-testid={`steward-entry-${entry.field}`}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        {entry.input === 'select' ? (
          <select aria-label={item.title} value={value} onChange={(e) => setValue(e.target.value)} className={inputClass}>
            <option value="">Choose…</option>
            {entry.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        ) : entry.input === 'textarea' ? (
          <textarea aria-label={item.title} value={value} onChange={(e) => setValue(e.target.value)} rows={3} className={inputClass} />
        ) : (
          <input aria-label={item.title} type={entry.input === 'url' ? 'url' : 'text'} value={value} onChange={(e) => setValue(e.target.value)} className={inputClass} />
        )}
        <SaveButton busy={busy} />
      </div>
      {error && <p role="alert" className="text-xs text-red-700 dark:text-red-300">{error}</p>}
    </form>
  );
}

/**
 * Confirm session dates or record why a value is absent, such as an empty
 * required list ("the camp is free") or a session with no fixed daily time
 * (overnight). The reason is required and kept with the attestation.
 */
function ReasonedAttestation({ campId, body, label, prompt, testId }: {
  campId: string; body: Record<string, string>; label: string; prompt: string; testId: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const failure = await postEntry(campId, { ...body, reason });
    setBusy(false);
    if (failure) setError(failure);
    else router.refresh();
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} data-testid={`${testId}-open`}
        className="mt-2 text-xs font-medium text-pine-700 underline underline-offset-2 hover:text-pine-800 dark:text-pine-300">
        {label}…
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="mt-2 space-y-1.5" data-testid={testId}>
      <label className="block text-xs text-bark-500 dark:text-cream-300">
        {prompt}
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} required maxLength={500}
          className="mt-1 w-full min-w-0 rounded-lg border border-cream-300 bg-white px-2.5 py-1.5 text-sm text-bark-700 dark:border-bark-500 dark:bg-bark-800 dark:text-cream-100" />
      </label>
      <div className="flex flex-wrap gap-2">
        <SaveButton busy={busy} label={label} />
        <button type="button" onClick={() => setOpen(false)} className="text-xs text-bark-400 hover:text-bark-600">Cancel</button>
      </div>
      {error && <p role="alert" className="text-xs text-red-700 dark:text-red-300">{error}</p>}
    </form>
  );
}

const EDITOR_LINKS: Record<string, [string, string]> = {
  pricing: ['pricing', 'Edit fees'],
  ageGroups: ['eligibility', 'Edit age groups'],
  'sessions-verified': ['schedules', 'Edit sessions'],
};

const EMPTY_LABELS: Record<string, string> = {
  ageGroups: 'Record that the camp has no age limits',
  pricing: 'Record that the camp charges nothing',
  schedules: 'Record that the camp runs no sessions',
};

function SessionTimeEntry({ campId, session }: { campId: string; session: MissingSessionRequirements }) {
  const router = useRouter();
  const [startTime, setStartTime] = useState(session.startTime ?? '');
  const [endTime, setEndTime] = useState(session.endTime ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const failure = await postEntry(campId, { kind: 'session-time', scheduleId: session.scheduleId, startTime, endTime });
    setBusy(false);
    if (failure) setError(failure);
    else router.refresh();
  }

  const inputClass = 'w-full min-w-0 rounded-lg border border-cream-300 bg-white px-2.5 py-1.5 text-sm text-bark-700 dark:border-bark-500 dark:bg-bark-800 dark:text-cream-100';
  return (
    <form onSubmit={submit} className="mt-2 space-y-1.5" data-testid={`session-time-entry-${session.scheduleId}`}>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
        <label className="text-xs text-bark-500 dark:text-cream-300">
          Starts
          <input value={startTime} onChange={(e) => setStartTime(e.target.value)} placeholder="e.g. 9:00 AM" className={inputClass} />
        </label>
        <label className="text-xs text-bark-500 dark:text-cream-300">
          Ends
          <input value={endTime} onChange={(e) => setEndTime(e.target.value)} placeholder="e.g. 3:00 PM" className={inputClass} />
        </label>
        <div className="col-span-2 sm:col-span-1 sm:self-end">
          <SaveButton busy={busy} label="Save time as checked" />
        </div>
      </div>
      {error && <p role="alert" className="text-xs text-red-700 dark:text-red-300">{error}</p>}
    </form>
  );
}

/**
 * `'unavailable'`: the list could not be worked out. Said so, never shown as
 * "nothing missing".
 */
export function MissingRequirementsPanel({ guidance }: { guidance: MissingRequirementsGuidance | 'unavailable' | null }) {
  const [search, setSearch] = useState('');
  const [requirement, setRequirement] = useState('');
  if (guidance === 'unavailable') {
    return (
      <p role="alert" data-testid="missing-requirements-unavailable"
        className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-800/50 dark:bg-red-950 dark:text-red-300">
        Could not work out which requirements are still missing. Reload the page to try again.
      </p>
    );
  }
  if (!guidance || guidance.dataConfidence === 'VERIFIED') return null;
  const website = safeExternalHref(guidance.websiteUrl);
  const phone = guidance.contactPhone ? telHref(guidance.contactPhone) : undefined;
  const count = guidance.camp.length;
  const filterSessions = guidance.sessions.length > 5 || !!search || !!requirement;
  const matches = new Set(guidance.sessions.filter(session => {
    const terms = [session.label, session.startDate, session.endDate, formatDate(session.startDate), formatDate(session.endDate),
      session.startTime, session.endTime].join(' ').toLowerCase();
    return (!requirement || session.missing.some(item => item.attribute === requirement)) &&
      terms.includes(search.trim().toLowerCase());
  }).map(session => session.scheduleId));

  return (
    <section data-testid="missing-requirements"
      className="admin-bleed rounded-2xl border border-amber-300/60 bg-amber-50/60 p-4 dark:border-amber-700/40 dark:bg-amber-900/10">
      {/* No icon column: the requirements below get the panel's full width. */}
      <div>
        <div className="min-w-0">
          <h3 className="flex items-start gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
            <AlertCircle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            Not verified yet: {count} requirement{count === 1 ? '' : 's'} still missing
          </h3>
          <p className="mt-1 text-xs text-amber-900/80 dark:text-amber-200/80">
            Check the source or call. What you save here is recorded as checked by you.
          </p>
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            {website ? (
              <a href={website} target="_blank" rel="noopener noreferrer" data-testid="missing-requirements-website"
                className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-pine-700 hover:text-pine-800 dark:bg-bark-800 dark:text-pine-300">
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{displayExternalUrl(guidance.websiteUrl!)}</span>
              </a>
            ) : (
              <span className="rounded-lg border border-amber-300 px-2.5 py-1 text-amber-900 dark:text-amber-200">No website on file</span>
            )}
            {phone ? (
              <a href={phone} data-testid="missing-requirements-phone"
                className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-pine-700 hover:text-pine-800 dark:bg-bark-800 dark:text-pine-300">
                <Phone className="h-3.5 w-3.5" />
                Call {guidance.contactPhone}
              </a>
            ) : (
              <span className="rounded-lg border border-amber-300 px-2.5 py-1 text-amber-900 dark:text-amber-200">No phone number on file</span>
            )}
          </div>

          <ul className="mt-3 space-y-3">
            {guidance.camp.map((item) => (
              <li key={item.requirementId} data-testid={`missing-${item.requirementId}`}
                className="rounded-xl border border-amber-200 bg-white/70 p-3 text-sm max-sm:-mx-4 max-sm:rounded-none max-sm:border-x-0 max-sm:px-4 dark:border-amber-800/40 dark:bg-bark-800/60">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-bark-700 dark:text-cream-100">
                  {item.title}
                  <span data-state={item.state}
                    className={'rounded-lg px-2 py-0.5 text-xs ' + (item.state === 'missing'
                      ? 'bg-red-50 text-red-700' : item.state === 'stale' ? 'bg-sky-50 text-sky-700' : 'bg-amber-50 text-amber-800')}>
                    {REQUIREMENT_STATES[item.state]}
                  </span>
                </p>
                <p className="mt-0.5 text-xs text-bark-500 dark:text-cream-300">{item.detail}</p>
                {EDITOR_LINKS[item.requirementId] && (
                  <a href={`/admin/camps/${encodeURIComponent(guidance.campId)}#${EDITOR_LINKS[item.requirementId][0]}`}
                    className="mr-3 mt-2 inline-block text-xs font-medium text-pine-700 underline dark:text-pine-300">
                    {EDITOR_LINKS[item.requirementId][1]}
                  </a>
                )}
                {item.entry && <CampFieldEntry campId={guidance.campId} item={item} />}
                {item.intentionallyEmpty && (
                  <ReasonedAttestation campId={guidance.campId}
                    body={{ kind: 'intentionally-empty', field: item.intentionallyEmpty.field }}
                    label={EMPTY_LABELS[item.intentionallyEmpty.field] ?? 'Record that this is intentionally empty'}
                    prompt="How do you know? (required, kept with the record)"
                    testId={`intentionally-empty-${item.intentionallyEmpty.field}`} />
                )}
                {item.requirementId === 'sessions-verified' && guidance.sessions.length > 0 && (
                  <>
                  {filterSessions && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                      <input type="search" aria-label="Find a session" placeholder="Session, date or time"
                        className="min-w-0 flex-auto rounded border border-cream-300 bg-transparent px-2 py-1.5"
                        value={search} onChange={e => setSearch(e.target.value)} />
                      <select value={requirement} aria-label="Session requirement"
                        className="rounded border border-cream-300 bg-transparent px-2 py-1.5"
                        onChange={e => setRequirement(e.target.value)}>
                        <option value="">All checks</option>
                        <option value="dates">Check dates</option>
                        <option value="time">Check hours</option>
                      </select>
                      <span role="status">{matches.size} of {guidance.sessions.length} sessions</span>
                      {(search || requirement) && <button type="button" onClick={() => { setSearch(''); setRequirement(''); }}
                        className="underline">Clear filters</button>}
                    </div>
                  )}
                  {/* Keep open notes and unsaved time edits while filtering. */}
                  <ul className="mt-2 space-y-2">
                    {guidance.sessions.map((session) => (
                      <li key={session.scheduleId} hidden={!matches.has(session.scheduleId)} data-testid={`missing-session-${session.scheduleId}`}
                        className="rounded-lg border border-cream-300 p-2.5 dark:border-bark-500">
                        <p className="text-xs font-semibold text-bark-700 dark:text-cream-100">
                          {session.label || 'Session'}
                          <span className="ml-1 font-normal text-bark-400">{formatDate(session.startDate)} – {formatDate(session.endDate)}</span>
                        </p>
                        <ul className="mt-1 space-y-0.5">
                          {session.missing.map((item) => (
                            <li key={item.attribute} className="text-xs text-bark-500 dark:text-cream-300">
                              <span className="font-medium text-bark-600 dark:text-cream-200">{item.title}:</span> {item.detail}
                            </li>
                          ))}
                        </ul>
                        {session.startDate && session.endDate && session.startDate <= session.endDate &&
                          session.missing.some(item => item.attribute === 'dates') && (
                          <ReasonedAttestation
                            key={JSON.stringify([session.label, session.startDate, session.endDate])}
                            campId={guidance.campId}
                            body={{ kind: 'session-dates', scheduleId: session.scheduleId, label: session.label,
                              startDate: session.startDate, endDate: session.endDate }}
                            label="Confirm these dates"
                            prompt="Where did you check the dates and year? Include the provider link or the details of your call. This records your confirmation for this session only."
                            testId={`session-dates-${session.scheduleId}`} />
                        )}
                        {session.timeEntry && <SessionTimeEntry campId={guidance.campId} session={session} />}
                        {session.timeEntry && (
                          <ReasonedAttestation campId={guidance.campId}
                            body={{ kind: 'session-no-fixed-time', scheduleId: session.scheduleId }}
                            label="Record that this session has no fixed daily time"
                            prompt="Why does it have no fixed daily time? (for example: overnight camp; required)"
                            testId={`no-fixed-time-${session.scheduleId}`} />
                        )}
                      </li>
                    ))}
                  </ul>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
