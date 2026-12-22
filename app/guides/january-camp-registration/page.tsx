import Link from 'next/link';
import { publicMetadata } from '@/lib/seo/public-metadata';
import {
  formatCheckedDate,
  JANUARY_GUIDE_SLUG,
  WORKDAY_GUIDE_SLUG,
} from '@/lib/guides/catalog';
import { getGuideCampOpenings } from '@/lib/guides/guide-repository';
import {
  buildJanuaryOpeningRows,
  JANUARY_ALREADY_OPEN,
  JANUARY_CHECKED_ON,
  JANUARY_GUIDE_SLUGS,
  type OpeningPhase,
} from '@/lib/guides/january-registration';
import { routes } from '@/lib/routes';

export const dynamic = 'force-dynamic';

export const metadata = publicMetadata(
  routes.guide(JANUARY_GUIDE_SLUG),
  'Denver-area camp registration: what opens in January 2027',
  'Live opening dates and times for Denver-area summer camps opening in January 2027, plus member early-access windows, account prep and refund rules.',
);

const STATUS_BADGE: Record<Exclude<OpeningPhase, 'unknown'>, string> = {
  upcoming:
    'bg-pine-100 text-pine-700 dark:bg-pine-900/60 dark:text-pine-200',
  today:
    'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200',
  opened:
    'bg-cream-200 text-bark-500 dark:bg-bark-600 dark:text-cream-300',
};

export default async function JanuaryRegistrationGuidePage() {
  const checkedDate = formatCheckedDate(JANUARY_CHECKED_ON);
  const listings = await getGuideCampOpenings(JANUARY_GUIDE_SLUGS);
  const rows = buildJanuaryOpeningRows(listings, new Date());

  return (
    <article className="mx-auto max-w-3xl px-4 sm:px-6 py-10 sm:py-12 text-bark-600 dark:text-cream-200 space-y-8">
      <nav aria-label="Breadcrumb" className="text-sm">
        <Link
          href={routes.guides()}
          className="text-pine-700 dark:text-pine-200 underline underline-offset-2"
        >
          Parent guides
        </Link>
      </nav>

      <header className="space-y-3">
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-bark-700 dark:text-cream-100 tracking-tight [overflow-wrap:anywhere]">
          Denver-area camp registration: what opens in January 2027
        </h1>
        <p className="text-base leading-relaxed">
          These camps in and around Denver open summer registration in January,
          some at a set hour. Dates and times below come directly from live
          CampFit listings in each camp’s local time zone.
        </p>
        <p className="text-sm text-bark-400 dark:text-cream-300">
          Guide notes checked {checkedDate}.
        </p>
      </header>

      <section aria-label="January 2027 registration opening schedule">
        {rows.length > 0 ? (
          <div className="overflow-x-auto rounded-2xl border border-cream-400/60 dark:border-bark-500/60 bg-cream-50/80 dark:bg-bark-700/40">
            <table className="w-full text-left border-collapse text-sm">
              <caption className="px-4 py-3 text-left text-xs text-bark-400 dark:text-cream-300 border-b border-cream-400/50 dark:border-bark-500/50">
                General-public registration openings from live CampFit listings
                (times shown in each community’s time zone; “Check site” when no
                opening time is posted)
              </caption>
              <thead className="bg-cream-200/70 dark:bg-bark-700 text-bark-700 dark:text-cream-100 text-xs uppercase tracking-wide">
                <tr>
                  <th scope="col" className="px-3 sm:px-4 py-3 font-semibold whitespace-nowrap">
                    Date
                  </th>
                  <th scope="col" className="px-3 sm:px-4 py-3 font-semibold">
                    Camp
                  </th>
                  <th scope="col" className="px-3 sm:px-4 py-3 font-semibold whitespace-nowrap">
                    Time
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cream-400/40 dark:divide-bark-500/40">
                {rows.map((row) => (
                  <tr key={row.slug} className="align-top">
                    <td className="px-3 sm:px-4 py-3 whitespace-nowrap">
                      <div className="font-semibold text-bark-700 dark:text-cream-100">
                        {row.dateLabel}
                      </div>
                      {row.phase !== 'unknown' && row.statusLabel && (
                        <span
                          className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_BADGE[row.phase]}`}
                        >
                          {row.statusLabel}
                        </span>
                      )}
                    </td>
                    <th scope="row" className="px-3 sm:px-4 py-3 font-normal [overflow-wrap:anywhere]">
                      <Link
                        href={row.href}
                        className="font-semibold text-pine-700 dark:text-pine-200 underline underline-offset-2 hover:text-pine-800 dark:hover:text-pine-100"
                      >
                        {row.name}
                      </Link>
                      {row.qualifier && (
                        <span className="text-bark-400 dark:text-cream-300">
                          {', '}
                          {row.qualifier}
                        </span>
                      )}
                      {row.note && (
                        <p className="mt-0.5 text-xs text-bark-400 dark:text-cream-300">
                          {row.note}
                        </p>
                      )}
                    </th>
                    <td className="px-3 sm:px-4 py-3 whitespace-nowrap">
                      {row.timeLabel}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="rounded-2xl border border-cream-400/60 dark:border-bark-500/60 bg-cream-50/80 dark:bg-bark-700/40 p-5 text-sm">
            No published listings from this guide currently have an opening date
            on file.{' '}
            <Link
              href={routes.community('denver')}
              className="font-semibold text-pine-700 dark:text-pine-200 underline underline-offset-2"
            >
              Browse Denver camps
            </Link>{' '}
            for current schedules.
          </p>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-xl font-bold text-bark-700 dark:text-cream-100">
          Getting in earlier
        </h2>
        <ul className="list-disc pl-5 space-y-2 leading-relaxed">
          <li>
            <strong>Zoo and Botanic Gardens members</strong> go first: Denver
            Zoo members open one day early (Jan 12 at 9 AM) and Botanic Gardens
            members two days early (Jan 27 at 10 AM). The Gardens opens only
            remaining spots to the public.
          </li>
          <li>
            <strong>ISDenver families</strong> can register a week early, on
            January 6, before wider community enrollment opens January 13.
          </li>
          <li>
            <strong>JCC Camp Shai</strong> opens in three waves at 10 AM: J
            Perks Pass holders on January 11, returning 2026 camp families on
            January 14 and new families on January 20.
          </li>
          <li>
            <strong>Keystone Science School</strong> staggers January 13
            openings in Mountain Time windows: Summit School District day camp
            families at 7 AM, day camps and adventures at 10 AM, Discovery
            overnight camp at noon, and all remaining spots and waitlists at
            2 PM.
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-xl font-bold text-bark-700 dark:text-cream-100">
          Do this the week before
        </h2>
        <ol className="list-decimal pl-5 space-y-2 leading-relaxed">
          <li>
            <strong>Set up your account and forms early.</strong> Colorado
            Mountain Club recommends completing your camper’s profile before
            opening day. Keystone Science School lets you fill out pre-enrollment
            health forms ahead of time. Ta Da Gymnastics has moved to a new
            system, CampMinder.
          </li>
          <li>
            <strong>Pick a backup week.</strong> Several camps on this list open
            on the same mornings in mid-January (including January 12 and 13),
            so decide your second-choice weeks before logging in.
          </li>
          <li>
            <strong>Check scholarship deadlines first.</strong> Denver Botanic
            Gardens closes its 2027 camp scholarship application on January 8 at
            5 PM, nearly three weeks before general registration. Denver Zoo
            opens scholarship applications December 28 and begins reviewing them
            January 4.
          </li>
          <li>
            <strong>Know what you can undo.</strong> Denver Jewish Day Camp
            refunds tuition and fees in full until March 1. Denver Zoo refunds
            100% before January 31, then charges a $50 fee in February. ISDenver
            refunds in full for 24 hours after booking, then keeps $50 per
            canceled session through March 31. The Art Garage refunds 75%
            through May 1.
          </li>
        </ol>
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-xl font-bold text-bark-700 dark:text-cream-100">
          Already open
        </h2>
        <p className="leading-relaxed">
          You don’t have to wait for{' '}
          {JANUARY_ALREADY_OPEN.map((camp, index) => (
            <span key={camp.slug}>
              {index > 0 &&
                (index === JANUARY_ALREADY_OPEN.length - 1 ? ' or ' : ', ')}
              <Link
                href={routes.campDetail(camp.communitySlug, camp.slug)}
                className="font-semibold text-pine-700 dark:text-pine-200 underline underline-offset-2"
              >
                {camp.label}
              </Link>
            </span>
          ))}
          . Avid4 says its lowest prices of the season end December 31.
        </p>
      </section>

      <footer className="pt-4 border-t border-cream-400/50 dark:border-bark-500/50 text-sm space-y-2">
        <p>
          Dates can change. Confirm the opening day and time with each camp the
          day before you register.
        </p>
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <Link
            href={routes.community('denver')}
            className="font-semibold text-pine-700 dark:text-pine-200 underline underline-offset-2"
          >
            See every Denver camp
          </Link>
          <Link
            href={routes.guide(WORKDAY_GUIDE_SLUG)}
            className="font-semibold text-pine-700 dark:text-pine-200 underline underline-offset-2"
          >
            Denver full-workday camps
          </Link>
        </p>
      </footer>
    </article>
  );
}
