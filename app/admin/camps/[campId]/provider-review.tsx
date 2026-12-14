'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { ProviderReview } from '@/lib/admin/provider-review';
import { CAMP_TYPE_LABELS, CATEGORY_LABELS } from '@/lib/types';

export function ProviderReviewPanel({ review, campId }: { review: ProviderReview; campId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/admin/camps/' + campId, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'confirm_provider_review', version: review.version,
          note: form.get('note'), confirmed: form.has('confirmed'),
          ...(review.overnight && { overnightConfirmed: form.has('overnightConfirmed'), overnightReason: form.get('overnightReason') }) }),
      });
      if (response.ok) {
        setMessage('Verified. Refreshing camp details…');
        router.refresh();
        return;
      }
      setMessage(response.status === 409
        ? 'The listing or its review status changed. Reload and check the latest details.'
        : 'Could not save your review. Check your access and source note.');
    } catch {
      setMessage('Could not confirm the result. Reload to check before trying again.');
    }
    setBusy(false);
  }
  return (
    <details className="glass-panel mb-4 p-4 text-sm">
      <summary className="cursor-pointer font-bold">Review camp and {review.schedules.length} {review.schedules.length === 1 ? 'session' : 'sessions'} together</summary>
      <p className="mt-3">Check every saved detail below against the <a className="underline" href={review.websiteUrl} target="_blank" rel="noreferrer">provider website</a>. If anything differs, edit it first or use the individual checks below.</p>
      <p className="mt-2 break-all">{review.websiteUrl}</p>
      <p className="mt-2 font-semibold">{review.name} · {review.city} · {review.campTypes.map(type => CAMP_TYPE_LABELS[type]).join(', ')} · {review.categories.map(category => CATEGORY_LABELS[category]).join(', ')}</p>
      <p>{review.description}</p>
      <p className="my-2">Registration · {review.registrationStatus.replaceAll('_', ' ')} {review.registrationOpenDate && <> · Opens {review.registrationOpenDate} {review.registrationOpenTime}</>} {review.registrationCloseDate && <> · Closes {review.registrationCloseDate}</>}</p>
      <ul className="list-disc pl-5">
        {review.ageGroups.map(g => <li key={g.id}>{g.label}
          {(g.minAge != null || g.maxAge != null) && <> · Ages {g.minAge ?? '?'}–{g.maxAge ?? '?'}</>}
          {(g.minGrade != null || g.maxGrade != null) && <> · Grades {g.minGrade ?? '?'}–{g.maxGrade ?? '?'}</>}
        </li>)}
        {review.pricing.filter(p=>!p.scheduleId).map(p => <li key={p.id}>{p.label} · ${p.amount} {p.unit.replaceAll('_', ' ').toLowerCase()}
          {p.durationWeeks && <> · {p.durationWeeks} weeks</>} {p.ageQualifier} {p.discountNotes}
        </li>)}
      </ul>
      <ul className="my-3 divide-y divide-cream-300">
        {review.schedules.map(s => <li key={s.id} className="py-2">
          <strong>{s.label}</strong> · {s.startDate} to {s.endDate} · {review.overnight ? 'Overnight' : `${s.startTime}–${s.endTime}`}
          {review.pricing.filter(p=>p.scheduleId===s.id).map(p=><p key={p.id}>{p.label} · ${p.amount} {p.unit.replaceAll('_',' ').toLowerCase()}
            {p.durationWeeks && <> · {p.durationWeeks} weeks</>} {p.ageQualifier} {p.discountNotes}</p>)}
          {s.earlyDropOff && <> · Early drop-off {s.earlyDropOff}</>}
          {s.latePickup && <> · Late pickup {s.latePickup}</>}
        </li>)}
      </ul>
      <form onSubmit={submit} className="space-y-3">
        <label className="block">Where did you confirm these details?
          <textarea name="note" required maxLength={1000} className="mt-1 block w-full rounded border bg-transparent p-2" placeholder="Provider page, schedule or phone call and date" />
        </label>
        {review.overnight && <fieldset className="space-y-2 rounded border p-3">
          <legend className="font-bold">Overnight sessions</legend>
          <label className="block"><input required name="overnightConfirmed" type="checkbox" /> I confirmed that none of these sessions has daily pickup or drop-off.</label>
          <label className="block">Why don’t daily hours apply?
            <textarea name="overnightReason" required maxLength={500} className="mt-1 block w-full rounded border bg-transparent p-2" />
          </label>
          <p>This records a reason on each session. Arrival and departure times stay separate.</p>
        </fieldset>}
        <label className="block"><input required name="confirmed" type="checkbox" /> I checked these camp details and every listed session’s dates{!review.overnight && ' and hours'}. Record my confirmation under my staff account.</label>
        <button disabled={busy} className="rounded bg-pine-700 px-3 py-2 text-white disabled:opacity-60">{busy ? 'Saving…' : 'Confirm camp and sessions'}</button>
        <p role="status">{message}</p>
      </form>
    </details>
  );
}
