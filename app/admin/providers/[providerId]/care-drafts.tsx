import { notFound, redirect } from 'next/navigation';
import { requireAdminAccess } from '@/lib/admin/access';
import { createCareDraft, availableCareDrafts } from '@/lib/admin/aftercare-drafts';
import type { Provider } from '@/lib/types';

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
  return (
    <section className="glass-panel p-5 space-y-4">
      <h2 className="font-bold text-lg">Summer 2027 drafts with aftercare</h2>
      <p>
        Prepared from provider pages on December 16, 2026. Check for existing listings first. Creating a draft
        keeps it private and unverified.
      </p>
      {remaining.map((d) => (
        <details key={d.slug} className="space-y-3">
          <summary className="cursor-pointer font-bold">
            {d.name} · {d.sessions.length} sessions
          </summary>
          <p>{d.note}</p>
          <a className="underline" href={d.url} target="_blank" rel="noopener noreferrer">
            Program and pickup hours ↗
          </a>
          {d.calendar !== d.url && (
            <a className="ml-3 underline" href={d.calendar} target="_blank" rel="noopener noreferrer">
              Class calendar ↗
            </a>
          )}
          <ul className="text-sm space-y-2">
            {d.sessions.map((s) => (
              <li key={s.startDate + s.label}>
                {s.label} · {s.startDate} – {s.endDate} · {s.startTime} – {s.endTime}
                {s.earlyDropOff && ` · Early drop-off ${s.earlyDropOff}`}
                {s.latePickup && ` · Pickup until ${s.latePickup}`}
              </li>
            ))}
          </ul>
          <form action={create.bind(null, provider.id, d.slug)} className="space-y-2">
            <label className="block">
              <input type="checkbox" required name="confirm" /> I checked this location, the schedule and
              pickup hours.
            </label>
            <button className="btn-secondary">Create private draft for {d.city}</button>
          </form>
        </details>
      ))}
    </section>
  );
}
