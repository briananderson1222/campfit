'use client';

import Link from 'next/link';
import { ArrowLeft, CalendarArrowDown, Pencil, Plus, Trash2, TriangleAlert, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { GLYPH, householdCopy, type HouseholdCopy } from './household-copy';
import { DayDetail, ORDINAL, WeekGrid, dateLabel, worst } from './household-grid';
import { HouseholdPremium, HouseholdPremiumTeaser } from './household-premium';
import { householdFixes, type Signals } from '@/lib/household-premium';
import {
  addDays, applyAction, ASSIGNMENT_STATUSES, clock, defaultCamper, emptyHousehold, householdView, localDate, MAX_CAMPERS, parseCamper,
  type AssignmentStatus, type Camper, type CamperInput, type Household, type HouseholdAction, type OverrideKind,
  type PlanOption, type RulesByCamp, type SchoolCalendar,
} from '@/lib/household-plan';
import { useLang } from '@/lib/i18n/lang-context';
import { routes } from '@/lib/routes';
import type { Lang } from '@/lib/i18n/translations';
import { sessionAgesLabel } from '@/lib/session-ages';
import { sessionHours } from '@/lib/public-availability';
import { formatCurrency } from '@/lib/utils';

type Props = {
  season: number;
  options: PlanOption[];
  calendars: SchoolCalendar[];
  /** Null until the parent chooses to keep a plan. */
  initial: Household | null;
  rules: RulesByCamp;
  /** Communities with published camps. */
  markets: string[];
  /** Where "Find camps" goes when no school calendar names a community. */
  findHref: string;
  /**
   * Premium extras, decided on the server (getUserTier): ranked saved
   * alternatives, conflicts and reopen alerts. Null for Free, which sees a
   * one-line teaser when there is something to fix.
   */
  premium?: { signals: Signals } | null;
};

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : 'tmp-' + Math.random().toString(36).slice(2));

export function HouseholdPlanner({ season, options, calendars, initial, rules, markets, findHref, premium = null }: Props) {
  const { lang } = useLang();
  const copy = householdCopy(lang);
  const [household, setHousehold] = useState<Household>(initial ?? emptyHousehold(season));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<string | null>(initial?.campers.length ? null : 'new');
  const [picked, setPicked] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(!initial?.campers.length);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [labels, setLabels] = useState(false);

  const view = useMemo(() => householdView(household, calendars, options, { today: (tz) => localDate(tz), rules }),
    [household, calendars, options, rules]);
  const fixes = useMemo(() => (premium ? householdFixes(household, view, options, premium.signals) : null), [premium, household, view, options]);
  const campers = [...household.campers].sort((a, b) => a.ordinal - b.ordinal);
  const days = view.weeks.flatMap((w) => w.days);
  const firstOpen = days.find((d) => d.cells.some((c) => c.status === 'gap' || c.status === 'partial')) ?? days.find((d) => d.cells.some((c) => c.need));
  const day = days.find((d) => d.date === picked) ?? firstOpen ?? days[0];
  const week = day && view.weeks.find((w) => w.days.includes(day));
  const kept = household.id !== null;
  const overrides = new Map(household.overrides.map((o) => [o.camper + '|' + o.date, o.kind]));
  // Distinct dates with a gap for anyone; siblings on one day count once.
  const gapDays = days.filter((d) => d.cells.some((c) => c.status === 'gap' || c.status === 'partial')).length;
  // Find camps where the chosen calendars agree, when that community lists camps; mixed or empty goes home.
  const chosen = new Set(campers.flatMap((c) => calendars.find((k) => k.id === c.calendar)?.community ?? []));
  const [only] = chosen;
  const find = !chosen.size ? findHref : chosen.size === 1 && markets.includes(only) ? routes.community(only) : routes.home();
  // Keep the chosen week in view in the strip, scrolling only the strip.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = strip.current, button = box?.querySelector('[aria-pressed="true"]');
    if (!box || !button) return;
    const b = box.getBoundingClientRect(), r = button.getBoundingClientRect();
    if (r.left < b.left) box.scrollLeft -= b.left - r.left;
    else if (r.right > b.right) box.scrollLeft += r.right - b.right;
  }, [week?.start]);

  async function change(action: HouseholdAction) {
    setError('');
    if (!kept) {
      try { setHousehold((h) => applyAction(h, action, { options, calendars, newId })); return true; }
      catch (err) { setError(err instanceof Error ? err.message : copy.error); return false; }
    }
    return send('POST', { action });
  }

  async function send(method: 'POST' | 'DELETE', body?: unknown) {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/household', { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || copy.error);
      setHousehold(method === 'DELETE' ? emptyHousehold(season) : data.household);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.error);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const step = (by: -1 | 1) => {
    const i = days.indexOf(day!);
    const next = days[i + by];
    if (next) setPicked(next.date);
  };
  const weekOptions = week ? options.filter((o) => o.session.startDate <= addDays(week.start, 4) && (o.session.endDate || o.session.startDate) >= week.start) : [];
  const assignment = (c: Camper, o: PlanOption) => household.assignments.find((a) => a.camper === c.id && a.save === o.save && a.session === o.session.id);
  const unassign = (camper: string, save: string, session: string) => change({ type: 'assign', camper, save, session, status: null });
  const expires = household.expiresOn && dateLabel(household.expiresOn, lang, { month: 'long', day: 'numeric' });

  const notices = view.reviews.length + view.partialCalendars.length;
  const conflicts = view.totals.overlaps + view.totals.pickups;
  const costed = household.assignments.some((a) => a.status === 'PLANNED' || a.status === 'REGISTERED');
  const open = (id: string | null) => { setEditing(id); if (id) setSettingsOpen(true); };

  return (
    <div className="space-y-4">
      <header className="space-y-1">
        <Link href="/dashboard" prefetch={false} className="inline-flex items-center gap-1 text-sm underline py-1.5"><ArrowLeft aria-hidden className="w-4 h-4" />{copy.back}</Link>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold">{copy.title}</h1>
          <span className="text-xs sm:text-sm rounded-full border border-current/30 px-2.5 py-0.5">{kept && expires ? copy.kept(expires) : copy.temporary}</span>
        </div>
        <p className="hidden sm:block text-sm">{copy.intro}</p>
      </header>
      {error && <p role="alert" className="font-semibold"><TriangleAlert aria-hidden className="inline w-4 h-4 -mt-0.5" /> {error}</p>}

      {/* One line of totals. Unknown money is a dash, never $0. */}
      {campers.length > 0 && (
        <ul role="status" aria-label={copy.summary} className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <li><strong>✕ {gapDays}</strong> {copy.gaps(gapDays)}</li>
          {view.totals.check > 0 && <li><strong>? {view.totals.check}</strong> {copy.checks}</li>}
          {conflicts > 0 && <li><strong>⚠ {conflicts}</strong> {copy.conflicts}</li>}
          {costed && (view.cost.planned > 0
            ? <li><strong>{formatCurrency(view.cost.planned / 100)}{view.cost.complete ? '' : '+'}</strong> {copy.cost}
                {!view.cost.complete && <> · {copy.checkFees}</>}
                {view.cost.confirmed > 0 && <> · {formatCurrency(view.cost.confirmed / 100)} {copy.registered}</>}</li>
            : <li><strong>$ —</strong> {copy.checkFees}</li>)}
        </ul>
      )}
      {view.unset.length > 0 && <p role="alert" className="text-sm font-semibold"><TriangleAlert aria-hidden className="inline w-4 h-4 -mt-0.5" /> {copy.unset(view.unset.map((n) => copy.camper(n)).join(', '))}</p>}

      {fixes && (fixes.open.length > 0 || fixes.clashes.length > 0) && (
        <HouseholdPremium fixes={fixes} signals={premium!.signals} lang={lang} busy={busy} find={find} onShow={setPicked}
          onPlan={(c, o) => change({ type: 'assign', camper: c.id, save: o.save, session: o.session.id, status: 'PLANNED' })} />
      )}
      {!premium && campers.length > 0 && (gapDays > 0 || conflicts > 0) && <HouseholdPremiumTeaser lang={lang} />}

      {/* What needs a look: counted up top, details folded. Unresolved days also say "Check" in the grid. */}
      {notices > 0 && (
        <details className="rounded-xl border-2 border-current/40 text-sm">
          <summary className="cursor-pointer px-3 py-2 font-semibold"><TriangleAlert aria-hidden className="inline w-4 h-4 -mt-0.5" /> {copy.reviews} · {notices}</summary>
          <ul className="px-3 pb-3 space-y-2">
            {view.partialCalendars.map((c) => <li key={c.id}>{copy.partialCalendar(c.name)}</li>)}
            {view.reviews.map((r, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2">
                <span className="flex-1 basis-60">
                  {r.kind === 'moved' && copy.moved(r.camper, r.name, range(r.from, lang), range(r.to, lang))}
                  {r.kind === 'withdrawn' && copy.withdrawn(r.camper)}
                  {r.kind === 'calendar' && copy.calendarUpdate(r.camper, r.name, r.changed.length)}
                  {r.kind === 'eligibility' && copy.ineligible(r.camper, r.name)}
                  {r.kind === 'calendar' && r.changed.length > 0 && <span className="block text-xs">{r.changed.slice(0, 8).map((d) => dateLabel(d, lang)).join(' · ')}</span>}
                </span>
                {r.kind === 'moved' && <button type="button" className="btn-secondary text-xs" disabled={busy}
                  onClick={() => change({ type: 'keepMoved', camper: r.camperId, save: r.save, session: r.session })}>{copy.keep}</button>}
                {(r.kind === 'moved' || r.kind === 'withdrawn' || r.kind === 'eligibility') && <button type="button" className="underline text-xs py-2" disabled={busy}
                  onClick={() => unassign(r.camperId, r.save, r.session)}>{copy.unassign}</button>}
                {r.kind === 'calendar' && <button type="button" className="btn-secondary text-xs" disabled={busy}
                  onClick={() => change({ type: 'useCalendar', camper: r.camperId, calendar: r.to })}>{copy.useUpdate}</button>}
              </li>
            ))}
          </ul>
        </details>
      )}

      {campers.length > 0 && !view.weeks.length && <p className="text-sm">{copy.noWeeks}</p>}

      {week && day && (
        <section aria-labelledby="hh-weeks" className="space-y-3">
          <h2 id="hh-weeks" className="sr-only">{copy.weekPick}</h2>
          <div ref={strip} className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1" role="group" aria-label={copy.weekPick}>
            {view.weeks.map((w) => {
              const marks = campers.map((c, i) => ({ n: c.ordinal, status: worst(w.days.map((d) => d.cells[i])) }));
              return (
                <button key={w.start} type="button" className="plan-week shrink-0 min-w-18 !py-1.5 text-left" aria-pressed={w === week}
                  onClick={() => setPicked((w.days.find((d) => d.cells.some((c) => c.need)) ?? w.days[0]).date)}
                  aria-label={`${copy.week} ${dateLabel(w.start, lang, { month: 'long', day: 'numeric' })}: ${marks.map((m) => `${copy.camper(m.n)} ${copy.status[m.status]}`).join(', ')}`}>
                  <span className="block font-semibold">{dateLabel(w.start, lang, { month: 'short', day: 'numeric' })}</span>
                  <span aria-hidden className="block tracking-wide">{marks.map((m) => `${m.n}${GLYPH[m.status]}`).join(' ')}</span>
                </button>
              );
            })}
          </div>
          <WeekGrid week={week} campers={campers} selected={day.date} onSelect={setPicked} copy={copy} lang={lang} />
          <p className="hidden md:block text-xs">{copy.legend}</p>
          <DayDetail day={day} overrides={overrides} busy={busy} copy={copy} lang={lang}
            canStep={{ back: days.indexOf(day) > 0, forward: days.indexOf(day) < days.length - 1 }} onStep={step}
            onOverride={(camper, kind: OverrideKind | null) => change({ type: 'setOverride', camper, date: day.date, kind, start: null, end: null })}
            onResolve={(resolved) => change({ type: 'resolvePickup', date: day.date, resolved })} />

          <section aria-labelledby="hh-assign" className="space-y-2">
            <h3 id="hh-assign" className="font-display text-lg font-bold">{copy.sessionsThisWeek}</h3>
            {!weekOptions.length && <p className="text-sm">{copy.noSessions} <Link className="underline" prefetch={false} href={find}>{copy.findCamps}</Link></p>}
            {weekOptions.map((o) => (
              <article key={o.save + o.session.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-current/15 pt-2 text-sm wrap-anywhere">
                <div className="flex-1 basis-56 min-w-0">
                  <p className="font-semibold">{o.camp.name}</p>
                  <p className="text-xs">{[o.session.label !== o.camp.name && o.session.label, range(o.session, lang), sessionHours(o.session), sessionAgesLabel(o.session)].filter(Boolean).join(' · ')}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {campers.map((c) => (
                    <label key={c.id} className="flex items-center gap-1.5 text-xs">
                      <span aria-hidden className={ORDINAL}>{c.ordinal}</span>
                      <span className="sr-only">{copy.camper(c.ordinal)}, {o.camp.name}</span>
                      <select className="input-field !py-1 !text-xs" disabled={busy} value={assignment(c, o)?.status ?? ''}
                        onChange={(e) => change({ type: 'assign', camper: c.id, save: o.save, session: o.session.id, status: (e.target.value || null) as AssignmentStatus | null })}>
                        <option value="">{copy.notAssigned}</option>
                        {ASSIGNMENT_STATUSES.map((s) => <option key={s} value={s}>{copy.assignment[s]}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
              </article>
            ))}
          </section>
        </section>
      )}

      {/* Campers: folded once set up, so the days come first. */}
      <details className="rounded-xl border border-current/20 text-sm" open={settingsOpen} onToggle={(e) => setSettingsOpen(e.currentTarget.open)}>
        <summary className="cursor-pointer px-3 py-2 font-semibold flex flex-wrap items-center gap-2">
          <Pencil aria-hidden className="w-4 h-4" /> {copy.campersTitle}
          {campers.map((c) => <span key={c.id} aria-hidden className="font-normal"><span className={ORDINAL}>{c.ordinal}</span> {c.grade !== null ? `${copy.gradeShort} ${gradeText(c.grade, lang)}` : c.age !== null ? `${copy.ageShort} ${c.age}` : ''}</span>)}
        </summary>
        <section aria-label={copy.who} className="flex flex-wrap gap-2 items-start px-3 pb-3">
          {campers.map((c) => editing === c.id
            ? <CamperForm key={c.id} camper={c} season={season} calendars={calendars} copy={copy} lang={lang} busy={busy}
                onCancel={() => open(null)} onRemove={async () => { if (await change({ type: 'removeCamper', id: c.id })) open(null); }}
                onSave={async (input) => { if (await change({ type: 'updateCamper', id: c.id, camper: input })) open(null); }} />
            : <CamperChip key={c.id} camper={c} calendars={calendars} copy={copy} lang={lang} onEdit={() => open(c.id)} />)}
          {editing === 'new' && (
            <CamperForm camper={defaultCamper(household, calendars)} season={season} calendars={calendars} copy={copy} lang={lang} busy={busy}
              onCancel={campers.length ? () => open(null) : undefined}
              onSave={async (input) => { if (await change({ type: 'addCamper', camper: input })) open(null); }} />
          )}
          {editing !== 'new' && campers.length < MAX_CAMPERS && (
            <button type="button" className="btn-secondary text-sm" onClick={() => open('new')} disabled={busy}>
              <Plus aria-hidden className="w-4 h-4" /> {copy.addCamper}
            </button>
          )}
          {!campers.length && <p className="w-full">{copy.noCampers}</p>}
        </section>
        {campers.length > 0 && (
          <form className="flex flex-wrap items-end gap-2 px-3 pb-3" autoComplete="off" aria-label={copy.addDay}
            onSubmit={async (event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const date = String(form.get('date') ?? ''), who = String(form.get('who') ?? '');
              if (!date) return;
              for (const c of campers.filter((c) => !who || c.id === who)) {
                if (!await change({ type: 'setOverride', camper: c.id, date, kind: 'NEED', start: null, end: null })) return;
              }
              setPicked(date);
              event.currentTarget?.reset();
            }}>
            <label className="flex flex-col">{copy.addDay}
              <input name="date" type="date" required className="input-field min-w-0" min={`${season - 1}-07-01`} max={`${season}-09-30`} />
            </label>
            <label className="flex flex-col">{copy.forWho}
              <select name="who" className="input-field">
                <option value="">{copy.everyone}</option>
                {campers.map((c) => <option key={c.id} value={c.id}>{copy.camper(c.ordinal)}</option>)}
              </select>
            </label>
            <button className="btn-secondary" disabled={busy}>{copy.addDayButton}</button>
          </form>
        )}
      </details>

      {/* Keep, export, delete */}
      {campers.length > 0 && !kept && (
        <section aria-labelledby="hh-keep" className="glass-panel p-4 space-y-2 text-sm">
          <h2 id="hh-keep" className="font-bold">{copy.keepTitle}</h2>
          <p>{copy.keepBody} <Link className="underline" prefetch={false} href="/privacy#info-we-collect">{copy.privacy}</Link></p>
          <div className="flex flex-wrap gap-3 items-center">
            <button type="button" className="btn-primary" disabled={busy}
              onClick={() => send('POST', { keep: true, draft: { campers: household.campers, overrides: household.overrides, assignments: household.assignments, pickupsResolved: household.pickupsResolved } })}>
              {copy.keepButton}
            </button>
            <button type="button" className="underline py-2" disabled={busy} onClick={() => { setHousehold(emptyHousehold(season)); setEditing('new'); setPicked(null); }}>{copy.startOver}</button>
          </div>
        </section>
      )}
      {kept && (
        <section className="flex flex-wrap gap-x-5 gap-y-3 items-center text-sm border-t border-current/15 pt-4">
          {household.assignments.some((a) => a.status === 'PLANNED' || a.status === 'REGISTERED') && (
            <>
              <a className="btn-secondary" href={'/api/household/calendar' + (labels ? '?campers=1' : '')} download="campfit-household.ics">
                <CalendarArrowDown aria-hidden className="w-4 h-4" /> {copy.exportPlan}
              </a>
              <label className="flex items-center gap-2"><input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} /> {copy.exportLabels}</label>
            </>
          )}
          {confirmDelete ? (
            <span className="flex flex-wrap items-center gap-2" role="alert">
              {copy.deleteConfirm}
              <button type="button" className="btn-secondary" disabled={busy} onClick={async () => { if (await send('DELETE')) { setConfirmDelete(false); setEditing('new'); } }}>{copy.deleteYes}</button>
              <button type="button" className="underline py-2" onClick={() => setConfirmDelete(false)}>{copy.cancel}</button>
            </span>
          ) : (
            <button type="button" className="inline-flex items-center gap-1 underline py-2" onClick={() => setConfirmDelete(true)}>
              <Trash2 aria-hidden className="w-4 h-4" /> {copy.deletePlan}
            </button>
          )}
          <Link className="underline py-2" prefetch={false} href="/privacy#info-we-collect">{copy.privacy}</Link>
        </section>
      )}
    </div>
  );
}

function range(s: { startDate: string; endDate: string | null }, lang: Lang) {
  const end = s.endDate || s.startDate;
  return end === s.startDate ? dateLabel(s.startDate, lang, { month: 'short', day: 'numeric' })
    : `${dateLabel(s.startDate, lang, { month: 'short', day: 'numeric' })}–${dateLabel(end, lang, { month: 'short', day: 'numeric' })}`;
}

const weekdayText = (mask: number, names: string[]) => {
  if (mask === 31) return `${names[0]}–${names[4]}`;
  return names.filter((_, i) => (mask >> i) & 1).join(', ');
};
const gradeText = (g: number, lang: Lang) => (g < 0 ? (lang === 'es' ? 'Prekínder' : 'Pre-K') : g === 0 ? (lang === 'es' ? 'Kínder' : 'K') : String(g));

function CamperChip({ camper, calendars, copy, lang, onEdit }: { camper: Camper; calendars: SchoolCalendar[]; copy: HouseholdCopy; lang: Lang; onEdit: () => void }) {
  const calendar = calendars.find((c) => c.id === camper.calendar);
  const facts = [
    camper.grade !== null ? `${copy.gradeShort} ${gradeText(camper.grade, lang)}` : camper.age !== null ? `${copy.ageShort} ${camper.age}` : null,
    `${clock(camper.dropOff)}–${clock(camper.pickup)}`,
    weekdayText(camper.weekdays, copy.weekdays),
    calendar ? calendar.name : camper.summerStart ? range({ startDate: camper.summerStart, endDate: camper.summerEnd }, lang) : null,
  ].filter(Boolean);
  return (
    <div className="flex items-center gap-2 rounded-2xl border border-current/25 pl-3 pr-1 py-1 text-sm">
      <span aria-hidden className={ORDINAL}>{camper.ordinal}</span>
      <span><strong className="sr-only">{copy.camper(camper.ordinal)}: </strong>{facts.join(' · ')}</span>
      <button type="button" className="p-2 rounded-full" onClick={onEdit} aria-label={`${copy.edit} ${copy.camper(camper.ordinal)}`}><Pencil aria-hidden className="w-4 h-4" /></button>
    </div>
  );
}

const minutes = (value: FormDataEntryValue | null) => {
  const m = /^(\d{2}):(\d{2})$/.exec(String(value ?? ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};
const hhmm = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

function CamperForm({ camper, season, calendars, copy, lang, busy, onSave, onCancel, onRemove }: {
  camper: CamperInput & { ordinal?: number }; season: number; calendars: SchoolCalendar[]; copy: HouseholdCopy; lang: Lang; busy: boolean;
  onSave: (input: CamperInput) => void; onCancel?: () => void; onRemove?: () => void;
}) {
  const choices = calendars.filter((c) => c.status === 'PUBLISHED' && c.season === season);
  const [calendar, setCalendar] = useState(camper.calendar ?? '');
  const [error, setError] = useState('');
  return (
    <form className="w-full rounded-2xl border-2 border-current/30 p-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm" autoComplete="off"
      aria-label={camper.ordinal ? copy.camper(camper.ordinal) : copy.addCamper}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const num = (key: string) => (form.get(key) === '' || form.get(key) === null ? null : Number(form.get(key)));
        const result = parseCamper({
          age: num('age'), grade: num('grade'), calendar: calendar || null,
          summerStart: calendar ? null : (form.get('summerStart') || null), summerEnd: calendar ? null : (form.get('summerEnd') || null),
          dropOff: minutes(form.get('dropOff')), pickup: minutes(form.get('pickup')),
          weekdays: form.getAll('day').reduce<number>((mask, d) => mask | (1 << Number(d)), 0),
        }, season);
        if (typeof result === 'string') { setError(result); return; }
        setError('');
        onSave(result);
      }}>
      <p className="col-span-full font-semibold flex items-center gap-2">
        {camper.ordinal ? <><span aria-hidden className={ORDINAL}>{camper.ordinal}</span> {copy.camper(camper.ordinal)}</> : copy.addCamper}
      </p>
      <label>{copy.grade}
        <select name="grade" className="input-field w-full" defaultValue={camper.grade ?? ''}>
          <option value="">{copy.any}</option>
          {Array.from({ length: 14 }, (_, i) => i - 1).map((g) => <option key={g} value={g}>{gradeText(g, lang)}</option>)}
        </select>
      </label>
      <label>{copy.age}
        <input name="age" type="number" min={2} max={18} inputMode="numeric" className="input-field w-full" defaultValue={camper.age ?? ''} />
      </label>
      <label>{copy.dropOff}
        <input name="dropOff" type="time" required className="input-field w-full min-w-0" defaultValue={hhmm(camper.dropOff)} />
      </label>
      <label>{copy.pickup}
        <input name="pickup" type="time" required className="input-field w-full min-w-0" defaultValue={hhmm(camper.pickup)} />
      </label>
      <fieldset className="col-span-full flex flex-wrap gap-x-4">
        <legend>{copy.careDays}</legend>
        {copy.weekdays.map((d, i) => (
          <label key={i} className="py-2"><input type="checkbox" name="day" value={i} defaultChecked={Boolean((camper.weekdays >> i) & 1)} /> {d}</label>
        ))}
      </fieldset>
      <label className="col-span-full sm:col-span-2">{copy.calendar}
        <select className="input-field w-full" value={calendar} onChange={(e) => setCalendar(e.target.value)}>
          {choices.map((c) => <option key={c.id} value={c.id}>{c.name}{c.zone ? ` · ${c.zone}` : ''}</option>)}
          <option value="">{copy.ownDates}</option>
        </select>
      </label>
      {!calendar && <>
        <label>{copy.firstDay}<input name="summerStart" type="date" className="input-field w-full min-w-0" defaultValue={camper.summerStart ?? ''} min={`${season}-05-01`} max={`${season}-09-30`} /></label>
        <label>{copy.lastDay}<input name="summerEnd" type="date" className="input-field w-full min-w-0" defaultValue={camper.summerEnd ?? ''} min={`${season}-05-01`} max={`${season}-09-30`} /></label>
      </>}
      {error && <p role="alert" className="col-span-full font-semibold">{error}</p>}
      <div className="col-span-full flex flex-wrap gap-3 items-center">
        <button className="btn-primary" disabled={busy}>{copy.save}</button>
        {onCancel && <button type="button" className="underline py-2" onClick={onCancel}>{copy.cancel}</button>}
        {onRemove && <button type="button" className="ml-auto inline-flex items-center gap-1 underline py-2" onClick={onRemove} disabled={busy}><X aria-hidden className="w-4 h-4" />{copy.remove}</button>}
      </div>
    </form>
  );
}
