import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AlertTriangle, MousePointerClick, SearchX } from 'lucide-react';
import { areaName } from '@/lib/communities';
import { CAMP_CATEGORY_OPTIONS } from '@/lib/enums';
import { FLOOR, shownText } from '@/lib/insight-signals';
import { insightsRollout } from '@/lib/insight-store';
import { providerInsights } from '@/lib/provider-insights';
import { MISSING_LABELS, shortDate } from '@/lib/provider-season';
import { providerSees, seasonRollout } from '@/lib/provider-season-repository';
import { denverDate } from '@/lib/types';
import { account } from '../account';
import { ProviderNav } from '../provider-nav';

export const metadata = { title: 'Provider insights', robots: { index: false, follow: false } };
// Grants are rechecked on every read: never cache this page.
export const dynamic = 'force-dynamic';

const activity = (value: string) => CAMP_CATEGORY_OPTIONS.find((c) => c.value === value)?.label ?? 'Any activity';
const noYear = (date: string) => shortDate(date).replace(/, \d{4}$/, '');

export default async function InsightsPage() {
  if (insightsRollout().mode === 'off') notFound();
  const user = await account();
  if (!user) {
    return (
      <section className="mx-auto max-w-xl p-6 space-y-4 text-bark-700 dark:text-cream-200">
        <h1 className="text-xl font-bold">Insights</h1>
        <Link className="btn-primary" href="/auth/login?next=%2Fprovider%2Finsights">
          Sign in
        </Link>
      </section>
    );
  }
  if (!providerSees(insightsRollout(), user.id)) notFound();
  const data = await providerInsights(user, denverDate());
  if (!data) notFound();
  const season = providerSees(seasonRollout(), user.id);
  const fix = (camp: string, key: string) =>
    season ? `/provider/season?camp=${encodeURIComponent(camp)}&missing=${key}` : '/provider/' + encodeURIComponent(camp);
  return (
    <article className="mx-auto max-w-5xl px-4 py-8 space-y-5 text-bark-700 dark:text-cream-200 wrap-anywhere">
      <ProviderNav current="insights" season={season} insights />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-3xl font-bold">Insights</h1>
        <p className="text-sm font-semibold">
          {noYear(data.window.start)} – {shortDate(data.window.end)} · 4 weeks
        </p>
      </header>
      {data.unavailable || data.camps.some((c) => !c.covered) ? (
        <p role="status" className="glass-panel p-4">
          Not enough data yet for this period.
        </p>
      ) : null}
      {data.camps.length === 0 ? (
        <p role="status" className="glass-panel p-5">
          No approved listings here yet.{' '}
          <Link className="underline" href="/provider">
            Find your camp
          </Link>
        </p>
      ) : (
        <section aria-labelledby="clicks" className="space-y-3">
          <h2 id="clicks" className="flex items-center gap-2 font-display text-xl font-bold">
            <MousePointerClick aria-hidden className="h-5 w-5" /> Registration-link clicks
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {data.camps.map((camp) => {
              const max = Math.max(...(camp.weeks ?? [1]));
              return (
                <li key={camp.id} className="glass-panel p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-bold">{camp.name}</h3>
                    <p className="font-display text-3xl font-bold leading-none" aria-label={'Clicks: ' + shownText(camp.clicks)}>
                      {shownText(camp.clicks)}
                    </p>
                  </div>
                  {camp.weeks && (
                    <ol aria-label="By week" className="flex h-12 items-end gap-1.5">
                      {camp.weeks.map((n, i) => (
                        <li
                          key={i}
                          className="flex-1 rounded-t bg-pine-500/70"
                          style={{ height: `${Math.max(8, (n / max) * 100)}%` }}
                          aria-label={`Week of ${noYear(data.window.weeks[i].start)}: ${n}`}
                          title={`Week of ${noYear(data.window.weeks[i].start)}: ${n}`}
                        />
                      ))}
                    </ol>
                  )}
                  {camp.missing.length > 0 && (
                    <p className="flex flex-wrap items-center gap-1.5 text-sm">
                      <AlertTriangle aria-hidden className="h-4 w-4 text-amber-700" />
                      <span className="sr-only">Missing details:</span>
                      {camp.missing.map((m) => (
                        <Link
                          key={m.key}
                          href={fix(camp.id, m.key)}
                          className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 underline-offset-2 hover:underline dark:bg-amber-900/40 dark:text-amber-100"
                        >
                          {MISSING_LABELS[m.key]} · {m.sessions}
                        </Link>
                      ))}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="text-sm">Clicks can repeat and don’t show enrollment. Counts under {FLOOR} are hidden.</p>
        </section>
      )}
      {data.areas.length > 0 && (
        <section aria-labelledby="demand" className="space-y-3">
          <h2 id="demand" className="flex items-center gap-2 font-display text-xl font-bold">
            <SearchX aria-hidden className="h-5 w-5" /> Searches without matches
          </h2>
          <p className="text-sm">Area-wide family searches, not about your listings.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {data.areas.map((area) => (
              <div key={area.community} className="glass-panel p-4 space-y-2">
                <h3 className="font-bold">{areaName(area.community)}</h3>
                {area.rows.length ? (
                  <ul className="space-y-1 text-sm">
                    {area.rows.map((row) => (
                      <li key={row.week + row.activity} className="flex justify-between gap-3">
                        <span>
                          {row.week ? 'Week of ' + noYear(row.week) : 'Any week'} · {activity(row.activity)}
                        </span>
                        <strong>{row.total}</strong>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm">{area.covered ? `No combination reached ${FLOOR} searches.` : 'Not enough data.'}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </article>
  );
}
