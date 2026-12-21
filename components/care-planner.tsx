'use client';

import { useHydrated } from '@/lib/use-hydrated';
import { useState } from 'react';
import { careWeek, type Care } from '@/lib/care-plan';
import { basketTotals, DEFAULT_CARE_REQUEST, type CareQuoteListing, type Weekday } from '@/lib/care-quote';
import { CATEGORY_LABELS } from '@/lib/types';
import { formatCurrency } from '@/lib/utils';

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const labels = { full: 'Covered', partial: 'Partial', unknown: 'Check hours', none: 'Gap' };
const time = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
export function CarePlanner({
  options,
  start,
  label,
  quotes,
}: {
  options: Parameters<typeof careWeek>[1];
  start: string;
  label: string;
  /** Care quote rules by camp ID. With them, savings and budget claims use complete final totals only. */
  quotes?: Record<string, CareQuoteListing>;
}) {
  const [care, setCare] = useState<Care>();
  const [error, setError] = useState('');
  // The browser's default GET would otherwise put family preferences in the URL.
  const hydrated = useHydrated();
  if (!hydrated) return null;
  const totals = care && quotes && Object.keys(quotes).length
    ? basketTotals(quotes, { ...DEFAULT_CARE_REQUEST, dropOff: care.start, pickUp: care.end, weekdays: care.days.map((d) => (d + 1) as Weekday) })
    : undefined;
  const result = care && careWeek(start, options, care, { totals });
  return (
    <details className="rounded-xl border border-pine-300 p-4 text-sm">
      <summary className="font-bold cursor-pointer">Check care gaps and compare tuition</summary>
      <p className="my-3">
        Try a schedule for one camper. These preferences stay on this page. They disappear when you leave.
      </p>
      <form
        autoComplete="off"
        className="grid grid-cols-2 gap-3 sm:grid-cols-3"
        onReset={() => {
          setCare(undefined);
          setError('');
        }}
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const number = (key: string) => (form.get(key) ? Number(form.get(key)) : null);
          const days = form.getAll('day').map(Number);
          const start = time(String(form.get('start'))),
            end = time(String(form.get('end')));
          if (!days.length || end <= start) {
            setError('Select a weekday and an end time after the start.');
            setCare(undefined);
            return;
          }
          setCare({
            days,
            start,
            end,
            age: number('age'),
            grade: number('grade'),
            budget: number('budget'),
            activity: String(form.get('activity')),
          });
          setError('');
        }}
      >
        <label>
          Age at camp
          <input className="input-field w-full" name="age" type="number" min="1" max="18" />
        </label>
        <label>
          Fall grade
          <select className="input-field w-full" name="grade">
            <option value="">Any</option>
            {Array.from({ length: 14 }, (_, i) => (
              <option key={i} value={i - 1}>
                {i === 0 ? 'Pre-K' : i === 1 ? 'K' : i - 1}
              </option>
            ))}
          </select>
        </label>
        <label>
          Activity
          <select className="input-field w-full" name="activity">
            <option value="">Any</option>
            {Object.entries(CATEGORY_LABELS).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Weekly budget ($)
          <input className="input-field w-full" name="budget" type="number" min="0" max="100000" />
        </label>
        <label>
          From
          <input className="input-field w-full min-w-0" name="start" type="time" defaultValue="09:00" required />
        </label>
        <label>
          Until
          <input className="input-field w-full min-w-0" name="end" type="time" defaultValue="15:00" required />
        </label>
        <fieldset className="col-span-full flex flex-wrap gap-3">
          <legend>Care needed</legend>
          {weekdays.map((day, i) => (
            <label key={day} className="py-2">
              <input name="day" type="checkbox" value={i} defaultChecked /> {day}
            </label>
          ))}
        </fieldset>
        <div className="col-span-full flex gap-4">
          <button className="btn-secondary">Check this week</button>
          <button className="underline" type="reset">
            Clear
          </button>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
      {care && result && (
        <div role="status" className="mt-4 space-y-2">
          <strong>{label} · Hours covered by current picks</strong>
          <div className="flex flex-wrap gap-2">
            {result.dayStatus.map((status, i) => (
              <span className="rounded border px-2 py-1" key={i}>
                {weekdays[care.days[i]]} · {labels[status]}
              </span>
            ))}
          </div>
          {result.best ? (
            <>
              <p className="font-bold">
                Lowest estimated tuition among matching saves · {formatCurrency(result.best.cost / 100)}
                {result.savings !== null && ' · Save ' + formatCurrency(result.savings)}
                {result.withinBudget !== null && (result.withinBudget ? ' · Within budget' : ' · Over budget')}
              </p>
              {result.best.items.map(({ session, camp }) => (
                <p key={session.id}>
                  {camp.name} · {session.label} · {session.startDate}
                </p>
              ))}
            </>
          ) : (
            <p>No priced combination of saved day camps covers your requested hours with these filters.</p>
          )}
          <p>
            Compares open or upcoming day camps contained in this week. If filtering by age or grade, enter both to
            include camps using either. Check session eligibility, closures and fees. Your picks stay unchanged.
          </p>
        </div>
      )}
    </details>
  );
}
