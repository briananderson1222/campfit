'use client';
import { useState } from 'react';
import { useHydrated } from '@/lib/use-hydrated';
import { useAdminSave } from '@/components/admin/use-admin-save';
import { gradeName } from '@/lib/session-ages';

const GRADES = Array.from({ length: 14 }, (_, i) => i - 1);

type Row = {
  id: string;
  version?: string;
  hoursVersion?: string;
  label: string;
  startDate?: string;
  endDate?: string;
  startTime?: string | null;
  endTime?: string | null;
  scheduleId?:string|null;
  minGrade?: number | null;
  maxGrade?: number | null;
  minAge?: number | null;
  maxAge?: number | null;
  amount?: number;
  unit?: string;
};

export function SeasonOption({
  campId,
  field,
  row,
  sessions=[],
}: {
  campId: string;
  field: 'schedules' | 'pricing';
  row?: Row;
  sessions?: Row[];
}) {
  const ready = useHydrated();
  const [editing, setEditing] = useState(false);
  const [hoursVersion, setHoursVersion] = useState(row?.hoursVersion);
  const [version, setVersion] = useState(row?.version);
  const { saving, error, setError, saveJson } = useAdminSave();
  const noun = field === 'pricing' ? 'fee' : 'session';
  const input = 'mt-1 block w-full rounded-lg border border-cream-300 p-2';
  if (!editing)
    return (
      <button
        type="button"
        className="text-xs font-semibold underline"
        disabled={!ready}
        aria-label={row ? `Edit ${noun} · ${row.label}` : undefined}
        onClick={() => {
          setVersion(row?.version);
          setHoursVersion(row?.hoursVersion);
          setEditing(true);
        }}
      >
        {row ? 'Edit ' + noun : 'Add ' + noun}
      </button>
    );
  async function submit(action: string, data?: FormData) {
    if (
      await saveJson('/api/admin/camps/' + campId + '/season', {
        ...Object.fromEntries(data ?? []),
        field,
        action,
        id: row?.id,
        version,
        hoursVersion,
      })
    )
      setEditing(false);
  }
  return (
    <form
      className="my-2 grid w-full min-w-0 basis-full grid-cols-1 gap-3 rounded-xl border border-cream-300 p-3 text-sm sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(row ? 'update' : 'add', new FormData(event.currentTarget));
      }}
    >
      <label className="sm:col-span-2">
        Option name
        <input className={input} required name="label" defaultValue={row?.label} maxLength={160} />
      </label>
      {field === 'schedules' ? (
        <>
          <label>
            First day
            <input className={input} required type="date" name="startDate" defaultValue={row?.startDate} />
          </label>
          <label>
            Last day
            <input className={input} required type="date" name="endDate" defaultValue={row?.endDate} />
          </label>
          <label>
            Start time
            <input
              className={input}
              name="startTime"
              placeholder="9:00 AM"
              defaultValue={row?.startTime ?? ''}
            />
          </label>
          <label>
            End time
            <input className={input} name="endTime" placeholder="3:00 PM" defaultValue={row?.endTime ?? ''} />
          </label>
          <fieldset className="grid min-w-0 grid-cols-2 gap-3 sm:col-span-2">
            <legend className="mb-1 text-xs text-bark-500">
              Only when this session is for different grades or ages than the rest of the camp
            </legend>
            {(['min', 'max'] as const).map((end) => (
              <label key={end}>
                {end === 'min' ? 'Lowest grade' : 'Highest grade'}
                <select className={input} name={end + 'Grade'} defaultValue={row?.[`${end}Grade`] ?? ''}>
                  <option value="">Same as camp</option>
                  {GRADES.map((grade) => <option key={grade} value={grade}>{gradeName(grade)}</option>)}
                </select>
              </label>
            ))}
            {(['min', 'max'] as const).map((end) => (
              <label key={end}>
                {end === 'min' ? 'Youngest age' : 'Oldest age'}
                <input className={input} type="number" min="0" max="25" step="1" name={end + 'Age'}
                  placeholder="Same as camp" defaultValue={row?.[`${end}Age`] ?? ''} />
              </label>
            ))}
          </fieldset>
        </>
      ) : (
        <>
          <label className="sm:col-span-2 min-w-0">Applies to
            <select className={input} name="scheduleId" defaultValue={row?.scheduleId??''}>
              <option value="">All sessions</option>
              {sessions.map(s=><option key={s.id} value={s.id}>{s.startDate?.slice(0,10)} · {s.label}</option>)}
            </select>
          </label>
          <label>
            Fee in dollars
            <input
              className={input}
              required
              type="number"
              min="0"
              step="0.01"
              name="amount"
              defaultValue={row?.amount}
            />
          </label>
          <label>
            Unit
            <select className={input} name="unit" defaultValue={row?.unit ?? 'PER_WEEK'}>
              {['PER_WEEK', 'PER_DAY', 'PER_SESSION', 'PER_CAMP', 'FLAT'].map((v) => (
                <option key={v} value={v}>
                  {v.toLowerCase().replace('_', ' ')}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      {error && (
        <p className="text-red-700 sm:col-span-2" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <button className="btn-primary" disabled={saving}>
          Save {noun}
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={saving}
          onClick={() => {
            setEditing(false);
            setError('');
          }}
        >
          Cancel
        </button>
        {field === 'schedules' && hoursVersion && (
          <button type="button" className="underline" disabled={saving} onClick={() => {
            if (window.confirm('Withdraw this hours note from public pages and search? The original session and dates will stay in place.')) {
              void submit('withdrawHours');
            }
          }}>
            Withdraw hours note
          </button>
        )}
        {row && (
          <button
            type="button"
            className="text-red-700 underline"
            disabled={saving}
            onClick={() => {
              if (window.confirm('Remove ' + row.label + ' from this camp?')) void submit('remove');
            }}
          >
            Remove {noun}
          </button>
        )}
      </div>
    </form>
  );
}
