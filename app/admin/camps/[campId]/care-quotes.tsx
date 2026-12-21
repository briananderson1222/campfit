'use client';

import { useState } from 'react';
import { Clock, ExternalLink, History, Loader2, Pencil, Plus, Trash2, Undo2 } from 'lucide-react';
import { useAdminSave } from '@/components/admin/use-admin-save';
import { QuoteSummary } from '@/components/care-quote';
import { safeExternalHref } from '@/lib/admin/safe-url';
import {
  CARE_AVAILABILITY, CARE_KINDS, DEFAULT_CARE_REQUEST, ELIGIBILITY, FEE_ROLES, FEE_UNITS, WORKWEEK, clockLabel, fromHhmm, hhmm, quoteSession,
  type CareAvailability, type CareKind, type CareRules, type Eligibility, type FeeCondition, type FeeRole, type FeeUnit,
  type QuotePricing, type QuoteSession, type SessionScope, type Weekday,
} from '@/lib/care-quote';
import { centsFrom, parseSheetInput, type SheetState } from '@/lib/care-sheet';
import { formatCampDate, formatCampDateTime } from '@/lib/date-format';
import { cn } from '@/lib/utils';

/** One stored sheet as the staff page receives it (lib/care-quote-repository.ts StaffSheet). */
export type StaffSheetView = {
  id: string; season: number; status: 'DRAFT' | 'PUBLISHED' | 'WITHDRAWN'; state: SheetState; sourceUrl: string; reviewedOn: string;
  reviewedBy: string; revision: number; version: number; recheckReason: string | null; rules: CareRules;
  log: { action: string; revision: number; changedBy: string; changedAt: string }[];
};
export type StaffSessionView = { id: string; label: string; startDate: string; endDate: string; season: number;
  startTime: string | null; endTime: string | null; earlyDropOff: string | null; latePickup: string | null };

const chip = 'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold';
const TONE = {
  live: 'bg-pine-100 text-pine-800 dark:bg-pine-900/60 dark:text-pine-100',
  muted: 'bg-cream-200 text-bark-700 dark:bg-bark-600 dark:text-cream-100',
  warn: 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100',
};
const STATE: Record<SheetState, { label: string; note: string; tone: keyof typeof TONE }> = {
  live: { label: 'Live', note: 'Quoted wherever this listing is in the rollout.', tone: 'live' },
  draft: { label: 'Draft', note: 'Never quoted. Publish when every amount is checked.', tone: 'muted' },
  withdrawn: { label: 'Withdrawn', note: 'Not quoted. Edit and publish to quote it again.', tone: 'muted' },
  'website-changed': { label: 'Website changed', note: 'The listing’s website changed since review. Check the fees on the new site and publish again.', tone: 'warn' },
};
const ACTIONS: Record<string, string> = { DRAFT: 'Saved draft', PUBLISH: 'Published', WITHDRAW: 'Withdrew', APPLY: 'Applied a provider fee' };
const KIND = { EARLY: 'Early', LATE: 'Late', EXTENDED: 'Before + after' } as const;
const AVAIL = { OFFERED: 'Offered', UNAVAILABLE: 'Not offered', UNKNOWN: 'Unclear' } as const;
const ROLE: Record<FeeRole, string> = { CARE: 'Care', REGISTRATION: 'Registration', ANNUAL: 'Annual', MATERIALS: 'Materials', LUNCH: 'Lunch', TRANSPORT: 'Transport', DEPOSIT: 'Deposit', OTHER: 'Other' };
const UNIT: Record<FeeUnit, string> = { PER_DAY: 'per day attended', PER_WEEK: 'per full week', PER_SESSION: 'per session', PER_CHILD_SEASON: 'once per camper per season', PER_CALENDAR_YEAR: 'once per camper per year', PER_HOUSEHOLD: 'once per household' };
const ELIG: Record<Eligibility, string> = { ALL: 'Everyone', MEMBER: 'Members', NON_MEMBER: 'Non-members', RESIDENT: 'Residents', NON_RESIDENT: 'Non-residents' };
const DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const money = (cents: number | null) => (cents === null ? '? unknown' : `$${(cents / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`);

export function CareQuotesPanel({ campId, sheets, sessions, pricing, seasons, audience, archived, today }: {
  campId: string;
  sheets: StaffSheetView[] | 'unavailable';
  sessions: StaffSessionView[];
  pricing: QuotePricing[];
  seasons: number[];
  audience: 'families' | 'pilot' | 'staff';
  archived: boolean;
  today: string;
}) {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const taken = new Set(sheets === 'unavailable' ? [] : sheets.map((s) => s.season));
  const open = seasons.filter((s) => !taken.has(s));
  return (
    <div id="care-quotes" className="glass-panel scroll-mt-20 p-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-display text-sm font-bold uppercase tracking-wide text-bark-600 dark:text-cream-200">
          <Clock className="h-4 w-4 text-pine-500" aria-hidden /> Care and fees
        </h3>
        <span className={cn(chip, audience === 'families' ? TONE.live : TONE.muted)}>
          {{ families: 'Families see live quotes', pilot: 'Pilot accounts and staff see quotes', staff: 'Staff preview only' }[audience]}
        </span>
      </div>
      <p className="mb-3 max-w-2xl text-sm text-bark-500 dark:text-cream-300">
        Care options and every fee on top of tuition, as the provider’s own page states them, for the full-day cost families see.
        Leave an amount blank when the page doesn’t give it: it shows as unknown, never free. Tuition stays in Pricing.
      </p>
      {sheets === 'unavailable' ? (
        <p role="alert" className="text-sm text-red-700">Care and fees could not be loaded. Has migration 062 been applied?</p>
      ) : (
        <div className="space-y-3">
          {sheets.map((sheet) => editing === sheet.id ? (
            <SheetForm key={sheet.id} campId={campId} seasons={[sheet.season]} sheet={sheet} sessions={sessions} pricing={pricing} today={today} onDone={() => setEditing(null)} />
          ) : (
            <SheetCard key={sheet.id} campId={campId} sheet={sheet} sessions={sessions} busy={editing !== null} archived={archived} onEdit={() => setEditing(sheet.id)} />
          ))}
          {!sheets.length && editing !== 'new' && <p className="text-sm text-bark-500 dark:text-cream-300">No care or fees reviewed yet. Families see tuition with “Check fees”.</p>}
          {editing === 'new' ? (
            <SheetForm campId={campId} seasons={open} sessions={sessions} pricing={pricing} today={today} onDone={() => setEditing(null)} />
          ) : !archived && open.length > 0 && editing === null ? (
            <button type="button" onClick={() => setEditing('new')} className="btn-secondary min-h-11 gap-1.5 px-3 text-sm">
              <Plus className="h-4 w-4" aria-hidden /> Review care and fees
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

function scopeLabel(scope: SessionScope, sessions: StaffSessionView[]) {
  if (scope === 'ALL') return 'all sessions';
  if (!scope.length) return 'no sessions';
  return scope.map((id) => sessions.find((s) => s.id === id)?.label || 'removed session').join(', ');
}
const daysLabel = (days: Weekday[] | null) => (days ? days.map((d) => DAYS[d - 1]).join('') : '');

function SheetCard({ campId, sheet, sessions, busy, archived, onEdit }: {
  campId: string; sheet: StaffSheetView; sessions: StaffSessionView[]; busy: boolean; archived: boolean; onEdit: () => void;
}) {
  const { saving, error, saveJson } = useAdminSave();
  const state = STATE[sheet.state];
  const source = safeExternalHref(sheet.sourceUrl);
  const withdraw = async () => {
    if (!window.confirm('Withdraw these care rules? Families stop seeing quotes from them at once.')) return;
    await saveJson(`/api/admin/camps/${encodeURIComponent(campId)}/care-quotes`, { action: 'withdraw', id: sheet.id, version: sheet.version }, 'POST');
  };
  const { rules } = sheet;
  return (
    <article className="rounded-xl border border-current/15 p-4 text-sm" aria-labelledby={`care-${sheet.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h4 id={`care-${sheet.id}`} className="font-semibold text-bark-700 dark:text-cream-100">Summer {sheet.season}</h4>
        <span className={cn(chip, TONE[state.tone])}>{state.label}</span>
        <span className="text-xs text-bark-500 dark:text-cream-300">Revision {sheet.revision}</span>
      </div>
      <p className="mt-1 text-xs text-bark-500 dark:text-cream-300">{state.note}</p>
      {sheet.recheckReason && <p className={cn('mt-1', chip, TONE.warn)}>Recheck: {sheet.recheckReason}</p>}
      <ul className="mt-2 space-y-1">
        {rules.options.map((o) => (
          <li key={o.id} className="flex flex-wrap items-center gap-x-2">
            <span className={cn(chip, o.availability === 'OFFERED' ? TONE.live : o.availability === 'UNKNOWN' ? TONE.warn : TONE.muted)}>{KIND[o.kind]} · {AVAIL[o.availability]}</span>
            <span className="font-medium">{o.label}</span>
            {o.start !== null && o.end !== null && <span className="tabular-nums text-bark-500 dark:text-cream-300">{clockLabel(o.start)}–{clockLabel(o.end)}</span>}
            {o.weekdays && <span className="text-xs text-bark-500">{daysLabel(o.weekdays)}</span>}
            <span className="text-xs text-bark-500 dark:text-cream-300">· {scopeLabel(o.sessions, sessions)}{o.separateEnrollment ? ' · enrolled separately' : ''}</span>
          </li>
        ))}
        {rules.fees.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center gap-x-2">
            <span className={cn(chip, f.condition === 'REQUIRED' ? TONE.live : TONE.muted)}>{ROLE[f.role]}{f.condition === 'ELECTIVE' ? ' · optional' : ''}</span>
            <span className="font-medium">{f.label}</span>
            <span className={cn('tabular-nums', f.amountCents === null && 'font-semibold text-amber-800 dark:text-amber-200')}>{money(f.amountCents)}</span>
            <span className="text-xs text-bark-500 dark:text-cream-300">
              {UNIT[f.unit]}{f.eligibility !== 'ALL' ? ` · ${ELIG[f.eligibility]}` : ''}{f.creditedToTuition ? ' · credited to tuition' : ''}
              {f.billingKey ? ` · shared as ${f.billingKey}` : ''} · {scopeLabel(f.sessions, sessions)}
            </span>
          </li>
        ))}
      </ul>
      {rules.closedDates.length > 0 && <p className="mt-1 text-xs text-bark-500 dark:text-cream-300">Closed {rules.closedDates.map((d) => formatCampDate(d, { month: 'short', day: 'numeric' })).join(', ')}</p>}
      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-bark-500 dark:text-cream-300">
        <span>Checked {formatCampDate(sheet.reviewedOn)} by {sheet.reviewedBy}</span>
        {source && <a href={source} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline">Source <ExternalLink className="h-3 w-3" aria-hidden /></a>}
      </p>
      {!archived && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={onEdit} disabled={busy || saving} className="btn-secondary min-h-11 gap-1.5 px-3 text-sm">
            <Pencil className="h-4 w-4" aria-hidden /> Edit
          </button>
          {sheet.status === 'PUBLISHED' && (
            <button type="button" onClick={withdraw} disabled={busy || saving}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950">
              <Undo2 className="h-4 w-4" aria-hidden /> Withdraw
            </button>
          )}
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-xs text-red-700">{error}</p>}
      {sheet.log.length > 0 && (
        <details className="mt-2 text-xs text-bark-500 dark:text-cream-300">
          <summary className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 font-semibold"><History className="h-3.5 w-3.5" aria-hidden /> History</summary>
          <ul className="space-y-0.5 pl-5">
            {sheet.log.map((entry, i) => (
              <li key={i}>{ACTIONS[entry.action] ?? entry.action} · revision {entry.revision} · {entry.changedBy} · <time dateTime={entry.changedAt}>{formatCampDateTime(entry.changedAt)} MT</time></li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}

// ── editor ─────────────────────────────────────────────────────────────────

type OptionDraft = { key: string; kind: CareKind; availability: CareAvailability; label: string; start: string; end: string; weekdays: Weekday[] | null; exceptDates: string; sessions: SessionScope; separateEnrollment: boolean };
type FeeDraft = { id: string | null; role: FeeRole; label: string; amount: string; unit: FeeUnit; condition: FeeCondition; eligibility: Eligibility; careOption: string; sessions: SessionScope; validFrom: string; validTo: string; weekdays: Weekday[] | null; creditedToTuition: boolean; billingKey: string };

let counter = 0;
const newKey = () => `new-${++counter}`;
const blankOption = (kind: CareKind = 'LATE'): OptionDraft => ({ key: newKey(), kind, availability: 'OFFERED', label: '', start: kind === 'EARLY' ? '07:30' : '15:00', end: kind === 'EARLY' ? '09:00' : '17:30', weekdays: null, exceptDates: '', sessions: 'ALL', separateEnrollment: false });
const blankFee = (role: FeeRole = 'REGISTRATION', careOption = ''): FeeDraft => ({ id: null, role, label: role === 'CARE' ? 'Care' : '', amount: '', unit: role === 'CARE' ? 'PER_WEEK' : 'PER_SESSION', condition: role === 'CARE' ? 'ELECTIVE' : 'REQUIRED', eligibility: 'ALL', careOption, sessions: 'ALL', validFrom: '', validTo: '', weekdays: null, creditedToTuition: false, billingKey: '' });
const splitDates = (text: string) => text.split(/[\s,]+/).map((d) => d.trim()).filter(Boolean);

function draftsFrom(rules: CareRules) {
  return {
    options: rules.options.map((o): OptionDraft => ({ key: o.id, kind: o.kind, availability: o.availability, label: o.label, start: o.start === null ? '' : hhmm(o.start), end: o.end === null ? '' : hhmm(o.end), weekdays: o.weekdays, exceptDates: o.exceptDates.join(', '), sessions: o.sessions, separateEnrollment: o.separateEnrollment })),
    fees: rules.fees.map((f): FeeDraft => ({ id: f.id, role: f.role, label: f.label, amount: f.amountCents === null ? '' : String(f.amountCents / 100), unit: f.unit, condition: f.condition, eligibility: f.eligibility, careOption: f.careOption ?? '', sessions: f.sessions, validFrom: f.validFrom ?? '', validTo: f.validTo ?? '', weekdays: f.weekdays, creditedToTuition: f.creditedToTuition, billingKey: f.billingKey ?? '' })),
  };
}

function bodyFrom(d: { season: number; sourceUrl: string; reviewedOn: string; closedDates: string; operatingWeekdays: Weekday[]; options: OptionDraft[]; fees: FeeDraft[] }) {
  return {
    season: d.season, sourceUrl: d.sourceUrl, reviewedOn: d.reviewedOn, closedDates: splitDates(d.closedDates), operatingWeekdays: d.operatingWeekdays,
    options: d.options.map((o) => ({ ...o, start: o.start || null, end: o.end || null, exceptDates: splitDates(o.exceptDates) })),
    fees: d.fees.map((f) => ({ ...f, careOption: f.role === 'CARE' ? f.careOption || null : null, validFrom: f.validFrom || null, validTo: f.validTo || null, billingKey: f.billingKey || null })),
  };
}

function SheetForm({ campId, seasons, sheet, sessions, pricing, today, onDone }: {
  campId: string; seasons: number[]; sheet?: StaffSheetView; sessions: StaffSessionView[]; pricing: QuotePricing[]; today: string; onDone: () => void;
}) {
  const { saving, error, setError, saveJson } = useAdminSave();
  const initial = sheet ? draftsFrom(sheet.rules) : { options: [] as OptionDraft[], fees: [] as FeeDraft[] };
  const [season, setSeason] = useState(sheet?.season ?? seasons[Math.min(1, seasons.length - 1)] ?? seasons[0]);
  const [sourceUrl, setSourceUrl] = useState(sheet?.sourceUrl ?? '');
  const [reviewedOn, setReviewedOn] = useState(today);
  const [closedDates, setClosedDates] = useState(sheet?.rules.closedDates.join(', ') ?? '');
  const [operatingWeekdays, setOperatingWeekdays] = useState<Weekday[]>(sheet?.rules.operatingWeekdays ?? WORKWEEK);
  const [options, setOptions] = useState<OptionDraft[]>(initial.options);
  const [fees, setFees] = useState<FeeDraft[]>(initial.fees);
  const [checked, setChecked] = useState(false);
  const published = sheet?.status === 'PUBLISHED';
  const seasonSessions = sessions.filter((s) => s.season === season);
  const draft = { season, sourceUrl, reviewedOn, closedDates, operatingWeekdays, options, fees };
  const context = { today, seasons, sessions: { [season]: seasonSessions.map((s) => s.id) } };

  // What a family asking for 8:00–5:30, Monday to Friday, would see for the first session with these rules.
  // Cheap enough to recompute on every keystroke.
  const preview = (() => {
    const parsed = parseSheetInput(bodyFrom(draft), context);
    if ('error' in parsed || !seasonSessions.length) return null;
    const ids = new Map(parsed.value.options.map((o, i) => [o.key, `opt-${i}`]));
    const rules: CareRules = {
      campId, season, revision: 1, sourceUrl: parsed.value.sourceUrl, reviewedOn: parsed.value.reviewedOn, closedDates: parsed.value.closedDates,
      operatingWeekdays: parsed.value.operatingWeekdays,
      options: parsed.value.options.map((o) => ({ ...o, id: ids.get(o.key)!, start: fromHhmm(o.start), end: fromHhmm(o.end) })),
      fees: parsed.value.fees.map((f, i) => ({ ...f, id: `fee-${i}`, currency: 'USD', careOption: f.careOption ? ids.get(f.careOption)! : null })),
    };
    const s = seasonSessions[0];
    const session: QuoteSession = { id: s.id, startDate: s.startDate, endDate: s.endDate, startTime: s.startTime, endTime: s.endTime,
      earlyDropOff: s.earlyDropOff, latePickup: s.latePickup, label: s.label };
    return { session: s, quote: quoteSession({ campId, pricing, session, rules, request: DEFAULT_CARE_REQUEST }) };
  })();

  async function submit(action: 'draft' | 'publish') {
    const body = bodyFrom(draft);
    const parsed = parseSheetInput(body, context);
    if ('error' in parsed) return setError(parsed.error);
    const ok = await saveJson(`/api/admin/camps/${encodeURIComponent(campId)}/care-quotes`,
      { action, ...body, checked, id: sheet?.id, version: sheet?.version }, 'POST');
    if (ok) onDone();
  }
  const setOption = (i: number, patch: Partial<OptionDraft>) => setOptions((all) => all.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  const setFee = (i: number, patch: Partial<FeeDraft>) => setFees((all) => all.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const label = 'block text-xs font-semibold text-bark-600 dark:text-cream-200';
  const input = 'input-field mt-1 block min-h-11 px-2 text-base sm:min-h-9 sm:text-sm';
  const row = 'grid gap-2 rounded-lg bg-cream-100/60 p-2 dark:bg-bark-700/30';

  return (
    <form className="space-y-3 rounded-xl border border-pine-300/70 p-4 text-sm dark:border-pine-700" aria-label={sheet ? `Edit summer ${sheet.season} care and fees` : 'New care and fees'}
      onSubmit={(e) => { e.preventDefault(); submit('publish'); }}>
      <div className="flex flex-wrap gap-3">
        {sheet ? <p className="self-center font-semibold">Summer {sheet.season}</p> : (
          <label className={label}>Season
            <select value={season} onChange={(e) => setSeason(Number(e.target.value))} className={input}>{seasons.map((s) => <option key={s} value={s}>Summer {s}</option>)}</select>
          </label>
        )}
        <fieldset>
          <legend className={label}>Runs on</legend>
          <WeekdayPicker value={operatingWeekdays} onChange={(v) => v && v.length && setOperatingWeekdays(v)} />
        </fieldset>
        <label className={cn(label, 'min-w-48 flex-1')}>Closed days (YYYY-MM-DD, comma separated)
          <input value={closedDates} onChange={(e) => setClosedDates(e.target.value)} placeholder="2027-07-05" className={cn(input, 'w-full')} />
        </label>
      </div>

      <fieldset className="space-y-2">
        <legend className={label}>Care options</legend>
        {options.map((o, i) => (
          <div key={o.key} className={cn(row, 'sm:grid-cols-[auto_auto_minmax(0,1fr)_auto_auto_auto]')}>
            <select aria-label={`Care option ${i + 1} kind`} value={o.kind} onChange={(e) => setOption(i, { kind: e.target.value as CareKind })} className={input}>
              {CARE_KINDS.map((k) => <option key={k} value={k}>{KIND[k]}</option>)}
            </select>
            <select aria-label={`Care option ${i + 1} availability`} value={o.availability} onChange={(e) => setOption(i, { availability: e.target.value as CareAvailability })} className={input}>
              {CARE_AVAILABILITY.map((a) => <option key={a} value={a}>{AVAIL[a]}</option>)}
            </select>
            <input aria-label={`Care option ${i + 1} name`} value={o.label} placeholder={`${KIND[o.kind]} care`} maxLength={80} onChange={(e) => setOption(i, { label: e.target.value })} className={input} />
            <input aria-label={`Care option ${i + 1} starts`} type="time" step={300} value={o.start} onChange={(e) => setOption(i, { start: e.target.value })} className={input} />
            <input aria-label={`Care option ${i + 1} ends`} type="time" step={300} value={o.end} onChange={(e) => setOption(i, { end: e.target.value })} className={input} />
            <button type="button" aria-label={`Remove care option ${i + 1}`} onClick={() => { setOptions((all) => all.filter((_, j) => j !== i)); setFees((all) => all.filter((f) => f.careOption !== o.key)); }}
              className="grid size-11 place-items-center self-end rounded text-bark-400 hover:bg-cream-200 dark:hover:bg-bark-600"><Trash2 className="h-4 w-4" aria-hidden /></button>
            <div className="flex flex-wrap items-center gap-3 sm:col-span-6">
              <WeekdayPicker value={o.weekdays} nullable onChange={(v) => setOption(i, { weekdays: v })} />
              <input aria-label={`Care option ${i + 1} days without care`} value={o.exceptDates} onChange={(e) => setOption(i, { exceptDates: e.target.value })} placeholder="No care on (dates)" className={cn(input, 'mt-0 w-44')} />
              <ScopePicker value={o.sessions} sessions={seasonSessions} onChange={(v) => setOption(i, { sessions: v })} name={`Care option ${i + 1}`} />
              <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={o.separateEnrollment} onChange={(e) => setOption(i, { separateEnrollment: e.target.checked })} className="h-5 w-5" />Enrolled separately</label>
              <button type="button" onClick={() => setFees((all) => [...all, { ...blankFee('CARE', o.key), label: o.label || `${KIND[o.kind]} care` }])} className="min-h-11 text-xs font-semibold text-pine-700 underline dark:text-pine-200">+ Price it</button>
            </div>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {(['EARLY', 'LATE', 'EXTENDED'] as CareKind[]).map((k) => (
            <button key={k} type="button" onClick={() => setOptions((all) => [...all, k === 'EXTENDED' ? { ...blankOption(k), start: '07:30', end: '17:30' } : blankOption(k)])}
              className="btn-secondary min-h-11 gap-1.5 px-3 text-sm"><Plus className="h-4 w-4" aria-hidden /> {KIND[k]}</button>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className={label}>Fees on top of tuition</legend>
        {fees.map((f, i) => (
          <div key={f.id ?? `fee-${i}`} className={cn(row, 'sm:grid-cols-[auto_minmax(0,1fr)_7rem_auto_auto]')}>
            <select aria-label={`Fee ${i + 1} kind`} value={f.role} onChange={(e) => setFee(i, { role: e.target.value as FeeRole, careOption: e.target.value === 'CARE' ? f.careOption || options[0]?.key || '' : '' })} className={input}>
              {FEE_ROLES.map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}
            </select>
            <input aria-label={`Fee ${i + 1} name`} value={f.label} maxLength={80} placeholder="Name on the provider’s page" onChange={(e) => setFee(i, { label: e.target.value })} className={input} />
            <input aria-label={`Fee ${i + 1} amount in dollars`} inputMode="decimal" value={f.amount} placeholder="$ unknown" onChange={(e) => setFee(i, { amount: e.target.value })}
              className={cn(input, centsFrom(f.amount) === undefined && 'border-red-500')} />
            <select aria-label={`Fee ${i + 1} charged`} value={f.unit} onChange={(e) => setFee(i, { unit: e.target.value as FeeUnit })} className={input}>
              {FEE_UNITS.map((u) => <option key={u} value={u}>{UNIT[u]}</option>)}
            </select>
            <button type="button" aria-label={`Remove fee ${i + 1}`} onClick={() => setFees((all) => all.filter((_, j) => j !== i))}
              className="grid size-11 place-items-center self-end rounded text-bark-400 hover:bg-cream-200 dark:hover:bg-bark-600"><Trash2 className="h-4 w-4" aria-hidden /></button>
            <div className="flex flex-wrap items-center gap-3 sm:col-span-5">
              {f.role === 'CARE' && (
                <select aria-label={`Fee ${i + 1} care option`} value={f.careOption} onChange={(e) => setFee(i, { careOption: e.target.value })} className={cn(input, 'mt-0')}>
                  {options.map((o, j) => <option key={o.key} value={o.key}>{o.label || `${KIND[o.kind]} care`} ({j + 1})</option>)}
                </select>
              )}
              <select aria-label={`Fee ${i + 1} required`} value={f.condition} onChange={(e) => setFee(i, { condition: e.target.value as FeeCondition })} className={cn(input, 'mt-0')}>
                <option value="REQUIRED">Required</option><option value="ELECTIVE">Optional</option>
              </select>
              <select aria-label={`Fee ${i + 1} who pays`} value={f.eligibility} onChange={(e) => setFee(i, { eligibility: e.target.value as Eligibility })} className={cn(input, 'mt-0')}>
                {ELIGIBILITY.map((e) => <option key={e} value={e}>{ELIG[e]}</option>)}
              </select>
              <ScopePicker value={f.sessions} sessions={seasonSessions} onChange={(v) => setFee(i, { sessions: v })} name={`Fee ${i + 1}`} />
              {f.role === 'DEPOSIT' && <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={f.creditedToTuition} onChange={(e) => setFee(i, { creditedToTuition: e.target.checked })} className="h-5 w-5" />Credited to tuition</label>}
              <details className="text-xs">
                <summary className="min-h-11 cursor-pointer py-3 font-semibold">More</summary>
                <div className="flex flex-wrap items-end gap-2">
                  <label className={label}>From<input type="date" value={f.validFrom} onChange={(e) => setFee(i, { validFrom: e.target.value })} className={input} /></label>
                  <label className={label}>Until<input type="date" value={f.validTo} onChange={(e) => setFee(i, { validTo: e.target.value })} className={input} /></label>
                  <div><span className={label}>Days</span><WeekdayPicker value={f.weekdays} nullable onChange={(v) => setFee(i, { weekdays: v })} /></div>
                  <label className={label}>Shared billing key (same key on every listing billed together)
                    <input value={f.billingKey} placeholder="none" onChange={(e) => setFee(i, { billingKey: e.target.value })} className={input} />
                  </label>
                </div>
              </details>
            </div>
          </div>
        ))}
        <button type="button" onClick={() => setFees((all) => [...all, blankFee()])} className="btn-secondary min-h-11 gap-1.5 px-3 text-sm"><Plus className="h-4 w-4" aria-hidden /> Fee</button>
      </fieldset>

      <div className="flex flex-wrap gap-3">
        <label className={cn(label, 'min-w-64 flex-1')}>Provider page you checked
          <input type="url" required value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} placeholder="https://…" className={cn(input, 'w-full')} />
        </label>
        <label className={label}>Checked on
          <input type="date" value={reviewedOn} max={today} onChange={(e) => setReviewedOn(e.target.value)} className={input} />
        </label>
      </div>

      {preview && (
        <div className="rounded-xl bg-cream-100/70 p-3 dark:bg-bark-700/40">
          <p className="mb-2 text-xs font-semibold text-bark-600 dark:text-cream-200">Preview · {preview.session.label || 'first session'} · 8:00 AM–5:30 PM, Monday to Friday</p>
          <QuoteSummary quote={preview.quote} request={DEFAULT_CARE_REQUEST} compact />
        </div>
      )}
      {published && <p role="status" className="rounded-lg bg-amber-100 px-3 py-2 text-xs text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">Changing an option, fee, closure or scope starts revision {sheet!.revision + 1}.</p>}
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="h-5 w-5" />
        I checked every amount and time on the provider’s page on the date above.
      </label>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={saving || !checked} className="btn-primary min-h-11 gap-1.5 px-3 text-sm">
          {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{published ? 'Publish changes' : 'Publish'}
        </button>
        {!published && <button type="button" disabled={saving} onClick={() => submit('draft')} className="btn-secondary min-h-11 px-3 text-sm">Save draft</button>}
        <button type="button" disabled={saving} onClick={onDone} className="min-h-11 px-3 text-sm font-semibold underline">Cancel</button>
      </div>
    </form>
  );
}

function WeekdayPicker({ value, onChange, nullable = false }: { value: Weekday[] | null; onChange: (v: Weekday[] | null) => void; nullable?: boolean }) {
  const toggle = (d: Weekday) => {
    const base = value ?? WORKWEEK;
    const next = (base.includes(d) ? base.filter((x) => x !== d) : [...base, d].sort()) as Weekday[];
    onChange(next.length ? next : nullable ? null : base);
  };
  return (
    <span className="mt-1 inline-flex items-center gap-1">
      {([1, 2, 3, 4, 5, 6, 7] as Weekday[]).map((d) => (
        <button key={d} type="button" aria-pressed={value ? value.includes(d) : d <= 5} onClick={() => toggle(d)} aria-label={['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][d - 1]}
          className={cn('grid size-9 place-items-center rounded border text-xs font-bold', (value ? value.includes(d) : d <= 5) ? 'border-pine-500 bg-pine-500 text-white' : 'border-pine-200 text-bark-400 line-through')}>
          {DAYS[d - 1]}
        </button>
      ))}
      {nullable && value && <button type="button" onClick={() => onChange(null)} className="ml-1 text-xs underline">every day</button>}
    </span>
  );
}

function ScopePicker({ value, sessions, onChange, name }: { value: SessionScope; sessions: StaffSessionView[]; onChange: (v: SessionScope) => void; name: string }) {
  return (
    <details className="text-xs">
      <summary className="min-h-11 cursor-pointer py-3 font-semibold">{value === 'ALL' ? 'All sessions' : `${value.length} session${value.length === 1 ? '' : 's'}`}</summary>
      <div className="max-h-48 space-y-1 overflow-y-auto">
        <label className="flex min-h-9 items-center gap-2"><input type="radio" name={`${name}-scope`} checked={value === 'ALL'} onChange={() => onChange('ALL')} />All sessions</label>
        {sessions.map((s) => (
          <label key={s.id} className="flex min-h-9 items-center gap-2">
            <input type="checkbox" checked={value !== 'ALL' && value.includes(s.id)}
              onChange={(e) => { const list = value === 'ALL' ? [] : value; onChange(e.target.checked ? [...list, s.id] : list.filter((id) => id !== s.id)); }} />
            {s.label || 'Session'} · {formatCampDate(s.startDate, { month: 'short', day: 'numeric' })}
          </label>
        ))}
      </div>
    </details>
  );
}
