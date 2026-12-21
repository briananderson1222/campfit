'use client';

import { ChevronLeft, ChevronRight, TriangleAlert } from 'lucide-react';
import { GLYPH, type HouseholdCopy } from './household-copy';
import { clock, type Cell, type CellStatus, type Day, type OverrideKind, type Placement, type Week } from '@/lib/household-plan';
import type { Lang } from '@/lib/i18n/translations';
import { cn } from '@/lib/utils';

const locale = (lang: Lang) => (lang === 'es' ? 'es-US' : 'en-US');
export const dateLabel = (date: string, lang: Lang, opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }) =>
  new Intl.DateTimeFormat(locale(lang), { ...opts, timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'));

const SEVERITY: CellStatus[] = ['gap', 'partial', 'check', 'planned', 'covered', 'outside', 'none'];
/** The status a week shows for one camper: its most urgent day. */
export const worst = (cells: Cell[]): CellStatus => SEVERITY.find((s) => cells.some((c) => c.status === s)) ?? 'none';

const span = ([s, e]: [number, number]) => `${clock(s)}–${clock(e)}`;
const nameOf = (p: Placement) => [p.option.camp.name, p.option.session.label !== p.option.camp.name && p.option.session.label].filter(Boolean).join(' · ');

/** "Gap 12 PM–5 PM", "Check · hours not listed", "Family care". */
export function cellDetail(cell: Cell, copy: HouseholdCopy) {
  if (cell.status === 'outside') return copy.override[cell.need?.outside ?? 'FAMILY'];
  if (cell.status === 'partial') return `${copy.status.gap} ${cell.gaps.map(span).join(', ')}`;
  if (cell.status === 'check') return `${copy.status.check} · ${cell.check.map((r) => copy.check[r]).join(', ')}`;
  return copy.status[cell.status];
}

const HATCH = '[background-image:repeating-linear-gradient(135deg,rgb(127_127_127/0.25)_0_2px,transparent_2px_8px)]';
/** A camper's number in a ring, beside "Camper 1". */
export const ORDINAL = 'inline-grid place-items-center w-5 h-5 rounded-full border border-current text-xs font-bold';

/** Visual cues besides color: hatching for an open gap, a dashed edge for planned, a solid edge for covered. */
const tone: Record<CellStatus, string> = {
  covered: 'border-2 border-solid border-current',
  planned: 'border-2 border-dashed border-current',
  partial: `border border-current ${HATCH}`,
  gap: `border-2 border-current ${HATCH} font-semibold`,
  check: 'border border-dotted border-current',
  outside: 'border border-current/30',
  none: 'border border-transparent opacity-60',
};

export function WeekGrid({ week, campers, selected, onSelect, copy, lang }: {
  week: Week; campers: { ordinal: number }[]; selected: string; onSelect: (date: string) => void; copy: HouseholdCopy; lang: Lang;
}) {
  const pickups = week.days.some((d) => d.pickup);
  return (
    <table className="hidden md:table w-full table-fixed border-separate border-spacing-1 text-sm">
      <caption className="sr-only">{copy.week} {dateLabel(week.start, lang, { month: 'long', day: 'numeric' })}</caption>
      <thead>
        <tr>
          <th scope="col" className="w-24"><span className="sr-only">{copy.who}</span></th>
          {week.days.map((d) => <th key={d.date} scope="col" className="text-left font-semibold px-1">{dateLabel(d.date, lang)}</th>)}
        </tr>
      </thead>
      <tbody>
        {campers.map((camper, row) => (
          <tr key={camper.ordinal}>
            <th scope="row" className="text-left font-semibold align-top pt-2">
              <span aria-hidden className={ORDINAL}>{camper.ordinal}</span> {copy.camper(camper.ordinal)}
            </th>
            {week.days.map((d) => {
              const cell = d.cells[row];
              const names = [...cell.confirmed, ...cell.planned].map(nameOf);
              const detail = cellDetail(cell, copy);
              return (
                <td key={d.date} className="align-top">
                  <button type="button" onClick={() => onSelect(d.date)} aria-pressed={selected === d.date}
                    aria-label={`${copy.camper(camper.ordinal)}, ${dateLabel(d.date, lang, { weekday: 'long', month: 'long', day: 'numeric' })}: ${detail}${names.length ? '. ' + names.join(', ') : ''}${cell.overlap ? '. ' + copy.overlap : ''}`}
                    className={cn('hh-cell w-full min-h-16 rounded-lg p-1.5 text-left leading-tight', tone[cell.status])}>
                    <span aria-hidden className="block font-semibold">
                      <span className="mr-1">{GLYPH[cell.status]}</span>{cell.status === 'partial' ? copy.status.partial : cell.status === 'check' ? copy.status.check : detail}
                      {cell.overlap && <TriangleAlert className="inline w-3.5 h-3.5 ml-1 -mt-0.5" />}
                    </span>
                    {cell.status === 'partial' && <span aria-hidden className="block text-xs">{cell.gaps.map(span).join(', ')}</span>}
                    {names[0] && <span aria-hidden className="block text-xs truncate">{names[0]}{names.length > 1 ? ` +${names.length - 1}` : ''}</span>}
                  </button>
                </td>
              );
            })}
          </tr>
        ))}
        {pickups && (
          <tr>
            <th scope="row" className="text-left font-semibold">{copy.pickups}</th>
            {week.days.map((d) => (
              <td key={d.date} className="text-xs px-1">
                {d.pickup && (d.resolved ? <span>✓ {clock(d.pickup.time)}</span>
                  : <span className="font-semibold"><TriangleAlert aria-hidden className="inline w-3.5 h-3.5 -mt-0.5" /> {clock(d.pickup.time)}</span>)}
              </td>
            ))}
          </tr>
        )}
      </tbody>
    </table>
  );
}

const OVERRIDES: (OverrideKind | 'DEFAULT')[] = ['DEFAULT', 'NEED', 'NONE', 'FAMILY', 'TRAVEL'];

/** One day with every camper: the whole view on a phone, the detail under the grid on a wider screen. */
export function DayDetail({ day, overrides, onStep, canStep, onOverride, onResolve, busy, copy, lang }: {
  day: Day;
  overrides: Map<string, OverrideKind>;
  onStep: (by: -1 | 1) => void;
  canStep: { back: boolean; forward: boolean };
  onOverride: (camper: string, kind: OverrideKind | null) => void;
  onResolve: (resolved: boolean) => void;
  busy: boolean;
  copy: HouseholdCopy;
  lang: Lang;
}) {
  return (
    <section aria-labelledby="hh-day" className="rounded-2xl border border-current/15 p-3 sm:p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <button type="button" className="btn-secondary !px-3" onClick={() => onStep(-1)} disabled={!canStep.back} aria-label={copy.prevDay}>
          <ChevronLeft aria-hidden className="w-4 h-4" />
        </button>
        <h3 id="hh-day" className="font-display text-lg font-bold text-center" aria-live="polite">
          {dateLabel(day.date, lang, { weekday: 'long', month: 'long', day: 'numeric' })}
        </h3>
        <button type="button" className="btn-secondary !px-3" onClick={() => onStep(1)} disabled={!canStep.forward} aria-label={copy.nextDay}>
          <ChevronRight aria-hidden className="w-4 h-4" />
        </button>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {day.cells.map((cell) => {
          const id = `hh-${cell.camper.id}-${day.date}`;
          const extra = [...cell.backups.map((p) => ({ p, tag: copy.backup })), ...cell.waitlisted.map((p) => ({ p, tag: copy.waitlist }))];
          return (
            <li key={cell.camper.id} className={cn('hh-cell rounded-xl p-3 space-y-1.5 text-sm', tone[cell.status])}>
              <p className="font-semibold">
                <span aria-hidden className={ORDINAL}>{cell.camper.ordinal}</span> <span>{copy.camper(cell.camper.ordinal)}</span>
                <span className="ml-2"><span aria-hidden>{GLYPH[cell.status]} </span>{cellDetail(cell, copy)}</span>
              </p>
              {cell.aftercare && <p className="text-xs">{copy.aftercare}</p>}
              {cell.overlap && <p className="text-xs font-semibold"><TriangleAlert aria-hidden className="inline w-3.5 h-3.5 -mt-0.5" /> {copy.overlap}</p>}
              {[...cell.confirmed, ...cell.planned].map((p) => (
                <p key={p.option.session.id} className="text-xs wrap-anywhere">
                  {nameOf(p)} · {copy.assignment[p.assignment.status]}{p.hours ? ` · ${span(p.hours)}` : ''}
                </p>
              ))}
              {extra.map(({ p, tag }) => <p key={p.option.session.id} className="text-xs wrap-anywhere opacity-80">{tag}: {nameOf(p)}</p>)}
              <label htmlFor={id} className="flex items-center gap-2 text-xs pt-1">
                {copy.needs}
                <select id={id} className="input-field !py-1 !text-xs flex-1 min-w-0" disabled={busy}
                  value={overrides.get(cell.camper.id + '|' + day.date) ?? 'DEFAULT'}
                  onChange={(e) => onOverride(cell.camper.id, e.target.value === 'DEFAULT' ? null : (e.target.value as OverrideKind))}>
                  {OVERRIDES.map((k) => <option key={k} value={k}>{copy.override[k]}</option>)}
                </select>
              </label>
            </li>
          );
        })}
      </ul>
      {day.pickup && (
        <div className="rounded-xl border border-current/30 p-3 text-sm space-y-2">
          <p><TriangleAlert aria-hidden className="inline w-4 h-4 -mt-0.5" /> {copy.pickupConflict(day.pickup.campers[0], day.pickup.campers[1], clock(day.pickup.time))}</p>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={day.resolved} disabled={busy} onChange={(e) => onResolve(e.target.checked)} /> {copy.separate}
          </label>
        </div>
      )}
    </section>
  );
}
