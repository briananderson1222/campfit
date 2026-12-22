import Link from 'next/link';
import { publicMetadata } from '@/lib/seo/public-metadata';
import {
  formatCheckedDate,
  JANUARY_GUIDE_SLUG,
  WORKDAY_GUIDE_SLUG,
} from '@/lib/guides/catalog';
import { WORKDAY_CAMPS, WORKDAY_CHECKED_ON } from '@/lib/guides/workday-data';
import { routes } from '@/lib/routes';

export const metadata = publicMetadata(
  routes.guide(WORKDAY_GUIDE_SLUG),
  'Denver summer camps that cover a full workday',
  'Nine Denver-area summer day camps running to 5 PM or later, with verified extended care hours, five-day totals and registration dates.',
);

export default function WorkdayCampsGuidePage() {
  const checkedDate = formatCheckedDate(WORKDAY_CHECKED_ON);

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
          Denver summer camps that cover a full workday
        </h1>
        <p className="text-base leading-relaxed">
          Standard camp days often end at 3 or 3:30 PM. These nine Denver-area
          camps run to 5 PM or later: seven with paid care added on, two with
          the full day included in tuition.
        </p>
        <p className="text-sm text-bark-400 dark:text-cream-300">
          Checked {checkedDate} against each provider’s website.
        </p>
      </header>

      <section aria-label="Full-workday camps comparison">
        <div className="overflow-x-auto rounded-2xl border border-cream-400/60 dark:border-bark-500/60 bg-cream-50/80 dark:bg-bark-700/40">
          <table className="w-full text-left border-collapse text-sm">
            <caption className="px-4 py-3 text-left text-xs text-bark-400 dark:text-cream-300 border-b border-cream-400/50 dark:border-bark-500/50">
              Standard five-day week hours and total cost with before/after care
              (checked {checkedDate})
            </caption>
            <thead className="bg-cream-200/70 dark:bg-bark-700 text-bark-700 dark:text-cream-100 text-xs uppercase tracking-wide">
              <tr>
                <th scope="col" className="px-3 sm:px-4 py-3 font-semibold">
                  Camp
                </th>
                <th scope="col" className="px-3 sm:px-4 py-3 font-semibold whitespace-nowrap">
                  Longest day
                </th>
                <th scope="col" className="hidden sm:table-cell px-4 py-3 font-semibold whitespace-nowrap">
                  Ages / grades
                </th>
                <th scope="col" className="px-3 sm:px-4 py-3 font-semibold">
                  Full week with care
                </th>
                <th scope="col" className="hidden sm:table-cell px-4 py-3 font-semibold whitespace-nowrap">
                  Registration
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cream-400/40 dark:divide-bark-500/40">
              {WORKDAY_CAMPS.map((camp) => (
                <tr key={camp.slug} className="align-top">
                  <th scope="row" className="px-3 sm:px-4 py-3 font-semibold text-bark-700 dark:text-cream-100">
                    <Link
                      href={routes.campDetail(camp.communitySlug, camp.slug)}
                      className="text-pine-700 dark:text-pine-200 underline underline-offset-2 hover:text-pine-800 dark:hover:text-pine-100"
                    >
                      {camp.label}
                    </Link>
                    {/* Phones fold two columns into the others, so the cost stays on screen. */}
                    <span className="block text-xs font-normal sm:hidden">{camp.ages}</span>
                  </th>
                  <td className="px-3 sm:px-4 py-3 sm:whitespace-nowrap">
                    {camp.longestDay}
                  </td>
                  <td className="hidden sm:table-cell px-4 py-3 whitespace-nowrap">
                    {camp.ages}
                  </td>
                  <td className="px-3 sm:px-4 py-3">
                    {camp.fullWeekWithCare}
                    <span className="block text-xs sm:hidden">{camp.registration}</span>
                  </td>
                  <td className="hidden sm:table-cell px-4 py-3 whitespace-nowrap">
                    {camp.registration}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-xl font-bold text-bark-700 dark:text-cream-100">
          What the hours don’t tell you
        </h2>
        <ul className="list-disc pl-5 space-y-2 leading-relaxed">
          <li>
            <strong>Care spots can run out.</strong> Denver Zoo offers a limited
            number of late-care spots (4:15–5:30 PM) and no before care. Book
            camp and care together.
          </li>
          <li>
            <strong>Some care is all or nothing.</strong> The Urban Farm sells
            before and after care only by the full week (no drop-ins or
            prorating). Dream Big, Colorado Academy and ISDenver let you book or
            use care by the day.
          </li>
          <li>
            <strong>Age limits change the schedule.</strong> Colorado Academy’s
            4-year-old program runs 7:30 AM–5 PM rather than 7 AM–6 PM. At Avid4
            locations serving younger campers, extended care requires campers to
            be over 5.
          </li>
          <li>
            <strong>Fridays can end early.</strong> iD Tech at DU runs 8:30
            AM–5 PM Monday through Thursday with no extended care, and ends
            between 2 and 3 PM on Friday after the Family Showcase.
          </li>
          <li>
            <strong>Check whether the campus is finalized.</strong> Avid4 has
            not yet named its 2027 Golden drop-off location. Confirm the drive
            before counting on 6 PM pickup.
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-xl font-bold text-bark-700 dark:text-cream-100">
          Compare the whole week, not the base tuition
        </h2>
        <p className="leading-relaxed">
          A $469 week at Denver Zoo becomes $569 with late care ($599 for grades
          6–9). Camp Galileo’s $550–$570 five-day weeks at Lowry are $665–$685
          with morning and afternoon care ($115/week; four-day holiday weeks are
          less). Dream Big’s $750 week reaches $960 if you add both morning
          ($12/day) and afternoon ($30/day) care all five days. Colorado Academy’s
          $575 day camp is about $947 if you use every hour of before and after
          care. Steve &amp;
          Kate’s looks steep at $130/day ($650 for five days), but that already
          includes lunch, snacks and all ten hours, drops to $115/day when you
          buy 15 or more days, and automatically refunds unused passes at
          summer’s end.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-xl font-bold text-bark-700 dark:text-cream-100">
          Before you book
        </h2>
        <ol className="list-decimal pl-5 space-y-2 leading-relaxed">
          <li>
            <strong>Add your commute to pickup time.</strong> A 5:30 PM close
            can mean leaving work at 5 PM.
          </li>
          <li>
            <strong>Check late-pickup fees.</strong> Colorado Academy charges
            $3/minute; Camp Galileo charges $1/minute after 6 PM.
          </li>
          <li>
            <strong>Plan around the week of July 5.</strong> The Urban Farm is
            closed all week (July 5–9); Dream Big, Steve &amp; Kate’s, Camp
            Galileo and Denver Zoo close July 5 or run shortened weeks.
          </li>
        </ol>
      </section>

      <footer className="pt-4 border-t border-cream-400/50 dark:border-bark-500/50 text-sm space-y-2">
        <p>
          Prices above are for a standard five-day week. Confirm hours, care
          availability and exact rates with each camp before registering.
        </p>
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <Link
            href={routes.community('denver')}
            className="font-semibold text-pine-700 dark:text-pine-200 underline underline-offset-2"
          >
            Find more Denver camps by pickup time
          </Link>
          <Link
            href={routes.guide(JANUARY_GUIDE_SLUG)}
            className="font-semibold text-pine-700 dark:text-pine-200 underline underline-offset-2"
          >
            January 2027 registration dates
          </Link>
        </p>
      </footer>
    </article>
  );
}
