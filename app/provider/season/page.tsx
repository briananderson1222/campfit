import Link from 'next/link';
import { notFound } from 'next/navigation';
import { providerSees, seasonRollout, seasonView } from '@/lib/provider-season-repository';
import { MISSING, type Missing } from '@/lib/provider-season';
import { insightsRollout } from '@/lib/insight-store';
import { denverDate, SUMMER_YEAR } from '@/lib/types';
import { account } from '../account';
import { ProviderNav } from '../provider-nav';
import { SeasonView } from './season-view';

export const metadata = { title: 'Season view', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function SeasonPage({
  searchParams,
}: {
  searchParams: Promise<{ season?: string; camp?: string; missing?: string }>;
}) {
  if (seasonRollout().mode === 'off') notFound();
  const params = await searchParams;
  const user = await account();
  if (!user) {
    return (
      <section className="mx-auto max-w-xl p-6 space-y-4 text-bark-700 dark:text-cream-200">
        <h1 className="text-xl font-bold">Season view</h1>
        <Link className="btn-primary" href="/auth/login?next=%2Fprovider%2Fseason">
          Sign in
        </Link>
      </section>
    );
  }
  if (!providerSees(seasonRollout(), user.id)) notFound();
  const seasons = [SUMMER_YEAR, SUMMER_YEAR + 1];
  const season = seasons.includes(Number(params.season)) ? Number(params.season) : SUMMER_YEAR;
  const camps = await seasonView(user, season);
  const missing = (MISSING as readonly string[]).includes(params.missing ?? '') ? (params.missing as Missing) : '';
  return (
    <article className="mx-auto max-w-5xl px-4 py-8 space-y-5 text-bark-700 dark:text-cream-200 wrap-anywhere">
      <ProviderNav current="season" insights={providerSees(insightsRollout(), user.id)} />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-3xl font-bold">Season {season}</h1>
        <nav aria-label="Season" className="flex gap-2">
          {seasons.map((year) => (
            <Link
              key={year}
              href={'/provider/season?season=' + year}
              aria-current={year === season ? 'page' : undefined}
              className={'filter-chip ' + (year === season ? 'filter-chip-active' : 'filter-chip-inactive')}
            >
              {year}
            </Link>
          ))}
        </nav>
      </header>
      {camps.length ? (
        <SeasonView
          key={season}
          season={season}
          today={denverDate()}
          camps={camps}
          initial={{ camp: camps.some((c) => c.id === params.camp) ? params.camp : '', missing }}
        />
      ) : (
        <p role="status" className="glass-panel p-5">
          No approved listings here yet.{' '}
          <Link className="underline" href="/provider">
            Find your camp
          </Link>
        </p>
      )}
    </article>
  );
}
