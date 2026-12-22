'use client';

import { useState } from 'react';
import { useAdminSave } from '@/components/admin/use-admin-save';
import { formatCampDate } from '@/lib/date-format';
import { useHydrated } from '@/lib/use-hydrated';

type Row = {
  id: string;
  version?: string;
  label: string;
  startDate: string;
  startTime?: string | null;
  endTime?: string | null;
  earlyDropOff?: string | null;
  latePickup?: string | null;
};

/** Early drop-off and late pickup for many sessions at once. Providers usually publish one answer for the whole season. */
export function CareHours({ campId, sessions, verified }: { campId: string; sessions: Row[]; verified: boolean }) {
  const ready = useHydrated();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const { saving, error, setError, saveJson } = useAdminSave();
  const input = 'mt-1 block w-full rounded-lg border border-cream-300 p-2';
  if (!open)
    return (
      <button
        type="button"
        className="min-h-11 text-xs font-semibold underline"
        disabled={!ready}
        onClick={() => {
          const blank = sessions.filter((s) => !s.earlyDropOff && !s.latePickup);
          setPicked(new Set((blank.length ? blank : sessions).map((s) => s.id)));
          setOpen(true);
        }}
      >
        Set care hours
      </button>
    );
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };
  return (
    <form
      aria-label="Care hours"
      className="my-2 grid w-full min-w-0 basis-full gap-3 rounded-xl border border-cream-300 p-3 text-sm sm:grid-cols-2"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        if (
          await saveJson('/api/admin/camps/' + campId + '/season', {
            field: 'care',
            earlyDropOff: form.get('earlyDropOff'),
            latePickup: form.get('latePickup'),
            sessions: sessions.filter((s) => picked.has(s.id)).map(({ id, version }) => ({ id, version })),
          })
        )
          setOpen(false);
      }}
    >
      <label>
        Early drop-off from
        <input className={input} name="earlyDropOff" placeholder="8:00 AM" />
      </label>
      <label>
        Late pickup until
        <input className={input} name="latePickup" placeholder="5:30 PM" />
      </label>
      <p className="text-xs sm:col-span-2">
        Use the hours on the provider’s site. A blank time clears it.
        {verified && ' Saving removes the verified badge until someone checks this camp again.'}
      </p>
      <fieldset className="min-w-0 sm:col-span-2">
        <legend className="font-semibold">
          Sessions · {picked.size} of {sessions.length}
        </legend>
        <button
          type="button"
          className="min-h-11 underline"
          onClick={() => setPicked(new Set(picked.size === sessions.length ? [] : sessions.map((s) => s.id)))}
        >
          {picked.size === sessions.length ? 'Clear all' : 'Select all'}
        </button>
        <ul className="max-h-64 overflow-y-auto">
          {sessions.map((s) => (
            <li key={s.id}>
              <label className="flex min-h-11 items-center gap-2 wrap-anywhere">
                <input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} />
                <span>
                  {formatCampDate(s.startDate)} · {s.label}
                  {s.startTime && s.endTime && ` · ${s.startTime}–${s.endTime}`}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      {error && (
        <p className="text-red-700 sm:col-span-2" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <button className="btn-primary" disabled={saving || !picked.size}>
          Save care hours
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={saving}
          onClick={() => {
            setOpen(false);
            setError('');
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
