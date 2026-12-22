import Link from 'next/link';
import { publicMetadata } from '@/lib/seo/public-metadata';
import { formatCheckedDate, GUIDES } from '@/lib/guides/catalog';
import { routes } from '@/lib/routes';

export const metadata = publicMetadata(
  routes.guides(),
  'Denver Summer Camp Parent Guides',
  'Practical guides for Denver parents comparing full-workday camp hours, extended care fees and January registration dates.',
);

export default function GuidesIndexPage() {
  return (
    <article className="mx-auto max-w-3xl px-4 sm:px-6 py-10 sm:py-12 text-bark-600 dark:text-cream-200 space-y-8">
      <header className="space-y-3">
        <h1 className="font-display text-3xl font-bold text-bark-700 dark:text-cream-100 tracking-tight">
          Parent guides
        </h1>
        <p className="text-base leading-relaxed">
          Short, fact-checked notes for Denver-area families planning summer camp
          around work schedules and registration windows.
        </p>
      </header>

      <ul className="space-y-4">
        {GUIDES.map((guide) => (
          <li
            key={guide.slug}
            className="rounded-2xl border border-cream-400/60 dark:border-bark-500/60 bg-cream-50/80 dark:bg-bark-700/40 p-5 space-y-2"
          >
            <h2 className="font-display text-xl font-bold text-bark-700 dark:text-cream-100">
              <Link
                href={guide.path}
                className="text-pine-700 dark:text-pine-200 underline underline-offset-2 hover:text-pine-800 dark:hover:text-pine-100"
              >
                {guide.title}
              </Link>
            </h2>
            <p className="text-sm sm:text-base leading-relaxed">
              {guide.description}
            </p>
            <p className="text-xs text-bark-400 dark:text-cream-300">
              Checked {formatCheckedDate(guide.checkedOn)}
            </p>
          </li>
        ))}
      </ul>

      <p className="text-sm">
        Looking for every program?{' '}
        <Link
          href={routes.community('denver')}
          className="font-semibold text-pine-700 dark:text-pine-200 underline underline-offset-2"
        >
          Browse Denver-area camps
        </Link>
        .
      </p>
    </article>
  );
}
