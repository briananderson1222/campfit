import { notFound, redirect } from 'next/navigation';
import { requireAdminAccess } from '@/lib/admin/access';
import { createCareDraft, availableCareDrafts } from '@/lib/admin/aftercare-drafts';
import { audience, formatPrice, sessionSummary } from '@/lib/admin/session-drafts';
import { CAMP_TYPE_LABELS, type Provider } from '@/lib/types';

async function create(id: string, slug: string, form: FormData) {
  'use server';
  const auth = await requireAdminAccess();
  if ('error' in auth || form.get('confirm') !== 'on') notFound();
  const camp = await createCareDraft(auth.access, id, slug);
  redirect(
    camp
      ? '/admin/camps/' + encodeURIComponent(camp)
      : '/admin/providers/' + encodeURIComponent(id) + '?draft=conflict',
  );
}

export async function CareDrafts({ provider }: { provider: Provider }) {
  const remaining = await availableCareDrafts(provider);
  if (!remaining.length) return null;
  // Denver drafts are aftercare locations; pilot-area drafts are programs with sessions.
  const checked = remaining[0].checkedOn;
  const day = (d: string) =>
    new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return (
    <section className="glass-panel p-5 space-y-4">
      <h3 className="font-bold text-lg">{checked ? '2027 session drafts' : 'Summer 2027 drafts with aftercare'}</h3>
      <p>
        Prepared from provider pages on {day(checked ?? '2026-12-16')}. Check for existing listings first. Creating a
        draft keeps it private and unverified.
      </p>
      {remaining.map((d) => (
        <details key={d.slug} className="space-y-3">
          <summary className="cursor-pointer font-bold">
            {d.name} · {sessionSummary(d)}
          </summary>
          {d.checkedOn && (
            <p className="text-sm">
              {[
                d.campType && CAMP_TYPE_LABELS[d.campType],
                audience(d),
                [d.address, d.city, [d.state, d.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
          {d.description && <p>{d.description}</p>}
          <p>{d.note}</p>
          <a className="underline" href={d.url} target="_blank" rel="noopener noreferrer">
            {d.checkedOn ? 'Program page' : 'Program and pickup hours'} ↗
          </a>
          {d.calendar !== d.url && (
            <a className="ml-3 underline" href={d.calendar} target="_blank" rel="noopener noreferrer">
              {d.checkedOn ? 'Schedule' : 'Class calendar'} ↗
            </a>
          )}
          {d.datesPending && (
            <p className="font-semibold">
              2027 dates pending. The provider has not listed dates yet, so the draft is created with no sessions or
              prices.
            </p>
          )}
          <ul className="text-sm space-y-2">
            {d.sessions.map((s) => (
              <li key={s.startDate + s.label + s.startTime + s.minGrade}>
                {s.label} · {s.startDate} – {s.endDate}
                {s.minGrade !== undefined && ` · ${audience({ minGrade: s.minGrade, maxGrade: s.maxGrade })}`}
                {s.startTime && s.endTime && ` · ${s.startTime} – ${s.endTime}`}
                {s.earlyDropOff && ` · Early drop-off ${s.earlyDropOff}`}
                {s.latePickup && ` · Pickup until ${s.latePickup}`}
                {s.price && ` · ${formatPrice(s.price)}`}
              </li>
            ))}
          </ul>
          <form action={create.bind(null, provider.id, d.slug)} className="space-y-2">
            <label className="block">
              <input type="checkbox" required name="confirm" />{' '}
              {d.datesPending
                ? 'I checked this program and its location on the provider pages, and its 2027 dates are not listed yet.'
                : d.checkedOn
                ? 'I checked this program, its location, sessions and prices on the provider pages.'
                : 'I checked this location, the schedule and pickup hours.'}
            </label>
            <button className="btn-secondary">Create private draft {d.checkedOn ? 'program' : 'for ' + d.city}</button>
          </form>
        </details>
      ))}
    </section>
  );
}
