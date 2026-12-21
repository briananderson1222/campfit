'use client';

import { useState } from 'react';
import { CalendarClock, ClipboardCheck, ExternalLink, History, Loader2, Pencil, Plus, RefreshCw, Trash2, Undo2 } from 'lucide-react';
import { useAdminSave } from '@/components/admin/use-admin-save';
import { formatCampDate, formatCampDateTime } from '@/lib/date-format';
import { safeExternalHref } from '@/lib/admin/safe-url';
import {
  addDays,
  parsePrepInput,
  PREP_DEFAULT_DAYS,
  PREP_MAX_DAYS,
  PREP_MAX_STEPS,
  PREP_STATE_LABELS,
  PREP_STATE_NOTES,
  PREP_STEP_MAX,
  stepsChanged,
  type PrepState,
  type PrepStep,
} from '@/lib/registration-prep';
import { registrationSeasonChoices, registrationSeasonLabel } from '@/lib/registration-season';
import type { Camp } from '@/lib/types';
import { cn } from '@/lib/utils';

/** One stored checklist as the staff page receives it (lib/registration-prep-repository.ts StaffPrep). */
export type StaffPrepView = {
  id: string;
  season: number;
  status: 'DRAFT' | 'PUBLISHED' | 'WITHDRAWN';
  steps: PrepStep[];
  sourceUrl: string;
  revision: number;
  reviewedOn: string;
  expiresOn: string;
  reviewedBy: string;
  version: number;
  state: PrepState;
  log: { action: string; revision: number; changedBy: string; changedAt: string }[];
};

type Program = Pick<Camp, 'campType' | 'campTypes'>;

const STATE_TONE: Record<PrepState, string> = {
  live: 'bg-pine-100 text-pine-800 dark:bg-pine-900/60 dark:text-pine-100',
  draft: 'bg-cream-200 text-bark-700 dark:bg-bark-600 dark:text-cream-100',
  withdrawn: 'bg-cream-200 text-bark-700 dark:bg-bark-600 dark:text-cream-100',
  source: 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100',
  expired: 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100',
  ended: 'bg-cream-200 text-bark-700 dark:bg-bark-600 dark:text-cream-100',
  upcoming: 'bg-cream-200 text-bark-700 dark:bg-bark-600 dark:text-cream-100',
  past: 'bg-cream-200 text-bark-700 dark:bg-bark-600 dark:text-cream-100',
};

const ACTION_LABELS: Record<string, string> = {
  DRAFT: 'Saved draft', PUBLISH: 'Published', RECHECK: 'Rechecked, no change', WITHDRAW: 'Withdrew',
};

const chip = 'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold';

export function RegistrationPrepPanel({ campId, program, records, audience, archived, today }: {
  campId: string;
  program: Program;
  records: StaffPrepView[] | 'unavailable';
  /** Who sees a live checklist on this listing. */
  audience: 'families' | 'pilot' | 'staff';
  archived: boolean;
  today: string;
}) {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const seasons = registrationSeasonChoices(program).map((choice) => choice.season);
  const taken = new Set(records === 'unavailable' ? [] : records.map((record) => record.season));
  const open = seasons.filter((season) => !taken.has(season));
  const audienceLabel = {
    families: 'Families see live checklists',
    pilot: 'Pilot accounts and staff see live checklists',
    staff: 'Staff preview only',
  }[audience];

  return (
    <div id="registration-prep" className="glass-panel scroll-mt-20 p-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-display text-sm font-bold uppercase tracking-wide text-bark-600 dark:text-cream-200">
          <ClipboardCheck className="h-4 w-4 text-pine-500" aria-hidden />
          Registration prep
        </h3>
        <span className={cn(chip, audience === 'families' ? STATE_TONE.live : STATE_TONE.draft)}>{audienceLabel}</span>
      </div>
      <p className="mb-3 max-w-2xl text-sm text-bark-500 dark:text-cream-300">
        What a family can do before registration opens, as the provider’s own page says it. Check each step there before
        you publish. Changing a step’s wording, link or date clears families’ check marks. Nothing here changes the
        listing’s registration dates, reminders or verification.
      </p>
      {records === 'unavailable' ? (
        <p role="alert" className="text-sm text-red-700">Registration prep could not be loaded. Has migration 060 been applied?</p>
      ) : (
        <div className="space-y-3">
          {records.map((record) =>
            editing === record.id ? (
              <PrepForm key={record.id} campId={campId} program={program} seasons={[record.season]} record={record}
                today={today} onDone={() => setEditing(null)} />
            ) : (
              <PrepCard key={record.id} campId={campId} program={program} record={record} today={today}
                busy={editing !== null} archived={archived} onEdit={() => setEditing(record.id)} />
            ))}
          {!records.length && editing !== 'new' && (
            <p className="text-sm text-bark-500 dark:text-cream-300">No checklist yet.</p>
          )}
          {editing === 'new' ? (
            <PrepForm campId={campId} program={program} seasons={open} today={today} onDone={() => setEditing(null)} />
          ) : !archived && open.length > 0 && editing === null ? (
            <button type="button" onClick={() => setEditing('new')} className="btn-secondary min-h-11 gap-1.5 px-3 text-sm">
              <Plus className="h-4 w-4" aria-hidden /> New checklist
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

function PrepCard({ campId, program, record, today, busy, archived, onEdit }: {
  campId: string; program: Program; record: StaffPrepView; today: string; busy: boolean; archived: boolean; onEdit: () => void;
}) {
  const { saving, error, saveJson } = useAdminSave();
  const [rechecking, setRechecking] = useState(false);
  const [expiresOn, setExpiresOn] = useState(addDays(today, PREP_DEFAULT_DAYS));
  const [checked, setChecked] = useState(false);
  const source = safeExternalHref(record.sourceUrl);
  const url = `/api/admin/camps/${encodeURIComponent(campId)}/registration-prep`;
  const act = async (action: 'recheck' | 'withdraw') => {
    if (action === 'withdraw' && !window.confirm('Withdraw this checklist? Families stop seeing it at once.')) return;
    const ok = await saveJson(url, { action, id: record.id, version: record.version, expiresOn, checked }, 'POST');
    if (ok) { setRechecking(false); setChecked(false); }
  };
  return (
    <article className="rounded-xl border border-current/15 p-4 text-sm" aria-labelledby={`prep-${record.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h4 id={`prep-${record.id}`} className="font-semibold text-bark-700 dark:text-cream-100">
          {registrationSeasonLabel(record.season, program)}
        </h4>
        <span className={cn(chip, STATE_TONE[record.state])}>{PREP_STATE_LABELS[record.state]}</span>
        <span className="text-xs text-bark-500 dark:text-cream-300">Revision {record.revision}</span>
      </div>
      <p className="mt-1 text-xs text-bark-500 dark:text-cream-300">{PREP_STATE_NOTES[record.state]}</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        {record.steps.map((step, i) => (
          <li key={i} className="[overflow-wrap:anywhere]">
            {step.text}
            {step.due && (
              <span className={cn('ml-2 inline-flex items-center gap-1 text-xs', step.due < today ? 'text-bark-400 line-through' : 'text-amber-800 dark:text-amber-200')}>
                <CalendarClock className="h-3 w-3" aria-hidden />by {formatCampDate(step.due)}
                {step.due < today && <span className="sr-only"> (passed)</span>}
              </span>
            )}
            {safeExternalHref(step.url) && (
              <a href={safeExternalHref(step.url)} target="_blank" rel="noopener noreferrer" className="ml-2 text-xs text-pine-700 underline dark:text-pine-200">
                Link ↗
              </a>
            )}
          </li>
        ))}
      </ol>
      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-bark-500 dark:text-cream-300">
        <span>Checked {formatCampDate(record.reviewedOn)} by {record.reviewedBy}</span>
        <span>Expires {formatCampDate(record.expiresOn)}</span>
        {source && (
          <a href={source} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline">
            Source <ExternalLink className="h-3 w-3" aria-hidden />
          </a>
        )}
      </p>
      {!archived && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={onEdit} disabled={busy || saving} className="btn-secondary min-h-11 gap-1.5 px-3 text-sm">
            <Pencil className="h-4 w-4" aria-hidden /> Edit
          </button>
          {record.status === 'PUBLISHED' && (
            <>
              <button type="button" onClick={() => setRechecking((v) => !v)} disabled={busy || saving} aria-expanded={rechecking}
                className="btn-secondary min-h-11 gap-1.5 px-3 text-sm">
                <RefreshCw className="h-4 w-4" aria-hidden /> Checked again, no change
              </button>
              <button type="button" onClick={() => act('withdraw')} disabled={busy || saving}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950">
                <Undo2 className="h-4 w-4" aria-hidden /> Withdraw
              </button>
            </>
          )}
        </div>
      )}
      {rechecking && (
        <div className="mt-3 flex flex-wrap items-end gap-3 rounded-xl bg-cream-100/70 p-3 dark:bg-bark-700/40">
          <label className="text-xs font-semibold">
            New expiry
            <input type="date" value={expiresOn} min={addDays(today, 1)} max={addDays(today, PREP_MAX_DAYS)}
              onChange={(event) => setExpiresOn(event.target.value)} className="input-field mt-1 block min-h-11 px-2 text-base" />
          </label>
          <label className="flex min-h-11 max-w-sm items-center gap-2 text-sm">
            <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} className="h-5 w-5" />
            I checked every step on the provider’s page today and nothing changed.
          </label>
          <button type="button" disabled={!checked || saving} onClick={() => act('recheck')} className="btn-primary min-h-11 px-3 text-sm">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : 'Save recheck'}
          </button>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-xs text-red-700">{error}</p>}
      {record.log.length > 0 && (
        <details className="mt-2 text-xs text-bark-500 dark:text-cream-300">
          <summary className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 font-semibold">
            <History className="h-3.5 w-3.5" aria-hidden /> History
          </summary>
          <ul className="space-y-0.5 pl-5">
            {record.log.map((entry, i) => (
              <li key={i}>
                {ACTION_LABELS[entry.action] ?? entry.action} · revision {entry.revision} · {entry.changedBy} ·{' '}
                <time dateTime={entry.changedAt}>{formatCampDateTime(entry.changedAt)} MT</time>
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}

const blankStep = (): PrepStep => ({ text: '', url: null, due: null });

function PrepForm({ campId, program, seasons, record, today, onDone }: {
  campId: string; program: Program; seasons: number[]; record?: StaffPrepView; today: string; onDone: () => void;
}) {
  const { saving, error, setError, saveJson } = useAdminSave();
  const [season, setSeason] = useState(record?.season ?? seasons[Math.min(1, seasons.length - 1)] ?? seasons[0]);
  const [steps, setSteps] = useState<PrepStep[]>(record?.steps.length ? record.steps : [blankStep()]);
  const [sourceUrl, setSourceUrl] = useState(record?.sourceUrl ?? '');
  const [reviewedOn, setReviewedOn] = useState(today);
  const [expiresOn, setExpiresOn] = useState(addDays(today, PREP_DEFAULT_DAYS));
  const [checked, setChecked] = useState(false);
  const published = record?.status === 'PUBLISHED';
  const newRevision = record && record.status !== 'DRAFT' &&
    stepsChanged(record.steps, steps.filter((s) => s.text.trim() || s.url || s.due).map((s) => ({ ...s, text: s.text.trim() })));
  const update = (i: number, patch: Partial<PrepStep>) =>
    setSteps((current) => current.map((step, j) => (j === i ? { ...step, ...patch } : step)));

  async function submit(action: 'draft' | 'publish') {
    const body = { season, steps, sourceUrl, reviewedOn, expiresOn };
    const parsed = parsePrepInput(body, { today, seasons });
    if ('error' in parsed) return setError(parsed.error);
    const ok = await saveJson(`/api/admin/camps/${encodeURIComponent(campId)}/registration-prep`,
      { action, ...parsed.value, checked, id: record?.id, version: record?.version }, 'POST');
    if (ok) onDone();
  }

  const label = 'block text-xs font-semibold text-bark-600 dark:text-cream-200';
  return (
    <form className="space-y-3 rounded-xl border border-pine-300/70 p-4 text-sm dark:border-pine-700"
      aria-label={record ? `Edit ${registrationSeasonLabel(record.season, program)} checklist` : 'New registration prep checklist'}
      onSubmit={(event) => { event.preventDefault(); submit('publish'); }}>
      {record ? (
        <p className="font-semibold">{registrationSeasonLabel(record.season, program)}</p>
      ) : (
        <label className={label}>
          Season
          <select value={season} onChange={(event) => setSeason(Number(event.target.value))} className="input-field mt-1 block min-h-11 px-2 text-base">
            {seasons.map((s) => <option key={s} value={s}>{registrationSeasonLabel(s, program)}</option>)}
          </select>
        </label>
      )}
      <fieldset className="space-y-2">
        <legend className={label}>Steps, in the order a family does them</legend>
        {steps.map((step, i) => (
          <div key={i} className="grid gap-2 rounded-lg bg-cream-100/60 p-2 dark:bg-bark-700/30 sm:grid-cols-[minmax(0,1fr)_auto]">
            <label className="sm:col-span-2">
              <span className="sr-only">Step {i + 1}</span>
              <input value={step.text} maxLength={PREP_STEP_MAX} onChange={(event) => update(i, { text: event.target.value })}
                placeholder={`Step ${i + 1}: what to do, in a short sentence`} className="input-field block min-h-11 w-full px-2 text-base" />
            </label>
            <label>
              <span className="sr-only">Link for step {i + 1} (optional)</span>
              <input type="url" value={step.url ?? ''} onChange={(event) => update(i, { url: event.target.value || null })}
                placeholder="https://… provider form or page (optional)" className="input-field block min-h-11 w-full px-2 text-base" />
            </label>
            <div className="flex items-center gap-2">
              <label className="text-xs">
                <span className="sr-only">Do-by date for step {i + 1} (optional)</span>
                <input type="date" value={step.due ?? ''} onChange={(event) => update(i, { due: event.target.value || null })}
                  title="Do-by date (optional)" className="input-field block min-h-11 px-2 text-base" />
              </label>
              <button type="button" aria-label={`Remove step ${i + 1}`} disabled={steps.length === 1}
                onClick={() => setSteps((current) => current.filter((_, j) => j !== i))}
                className="grid size-11 place-items-center rounded text-bark-400 hover:bg-cream-200 disabled:opacity-30 dark:hover:bg-bark-600">
                <Trash2 className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </div>
        ))}
        {steps.length < PREP_MAX_STEPS && (
          <button type="button" onClick={() => setSteps((current) => [...current, blankStep()])} className="btn-secondary min-h-11 gap-1.5 px-3 text-sm">
            <Plus className="h-4 w-4" aria-hidden /> Add a step
          </button>
        )}
      </fieldset>
      <label className={label}>
        Provider page you checked
        <input type="url" required value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)}
          placeholder="https://…" className="input-field mt-1 block min-h-11 w-full px-2 text-base" />
      </label>
      <div className="flex flex-wrap gap-3">
        <label className={label}>
          Checked on
          <input type="date" value={reviewedOn} max={today} min={addDays(today, -30)} onChange={(event) => setReviewedOn(event.target.value)}
            className="input-field mt-1 block min-h-11 px-2 text-base" />
        </label>
        <label className={label}>
          Hide after
          <input type="date" value={expiresOn} min={addDays(today, 1)} max={addDays(reviewedOn || today, PREP_MAX_DAYS)}
            onChange={(event) => setExpiresOn(event.target.value)} className="input-field mt-1 block min-h-11 px-2 text-base" />
        </label>
      </div>
      {newRevision && (
        <p role="status" className="rounded-lg bg-amber-100 px-3 py-2 text-xs text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
          Changed steps start revision {record!.revision + 1}. Families’ check marks will clear.
        </p>
      )}
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} className="h-5 w-5" />
        I checked every step on the provider’s page on the date above.
      </label>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={saving || !checked} className="btn-primary min-h-11 gap-1.5 px-3 text-sm">
          {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          {published ? 'Publish changes' : 'Publish'}
        </button>
        {!published && (
          <button type="button" disabled={saving} onClick={() => submit('draft')} className="btn-secondary min-h-11 px-3 text-sm">
            Save draft
          </button>
        )}
        <button type="button" disabled={saving} onClick={onDone} className="min-h-11 px-3 text-sm font-semibold underline">Cancel</button>
      </div>
    </form>
  );
}
