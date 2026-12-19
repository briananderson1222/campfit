import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { sessionDateRange } from '@/lib/date-format';
import { nextSession, orderProviderListings } from '@/lib/provider-listings';
import { routes } from '@/lib/routes';
import { ListingName } from '@/components/provider-name';
import { CAMP_TYPE_LABELS, primaryCampType, type Camp } from '@/lib/types';

const shown = 6;

function Row({ listing }: { listing: Camp }) {
  const next = nextSession(listing);
  return (
    <li>
      <Link
        href={routes.campDetail(listing.communitySlug, listing.slug)}
        className="flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 hover:bg-pine-50 dark:hover:bg-pine-900/30"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-semibold wrap-anywhere text-bark-700 dark:text-cream-100"><ListingName camp={listing} /></span>
          <span className="block text-sm text-bark-400 dark:text-cream-400">
            {CAMP_TYPE_LABELS[primaryCampType(listing)]} ·{' '}
            {next ? 'Next session ' + sessionDateRange(next.startDate, next.endDate) : 'Dates not posted yet'}
          </span>
        </span>
        <ChevronRight className="w-4 h-4 shrink-0 text-pine-400" aria-hidden />
      </Link>
    </li>
  );
}

/** A provider's other listings. Each stays its own listing with its own dates and registration. */
export function ProviderListings({ camp, provider, listings }: { camp: Camp; provider: string; listings: Camp[] }) {
  const ordered = orderProviderListings(camp, listings);
  const rest = ordered.slice(shown);
  return (
    <section className="glass-panel p-6" aria-labelledby="provider-listings">
      <h2 id="provider-listings" className="font-display font-bold text-bark-700 dark:text-cream-100 text-lg mb-1">
        More from {provider}
      </h2>
      <p className="text-sm text-bark-400 dark:text-cream-400 mb-3">
        Each program has its own dates and registration.
      </p>
      <ul className="space-y-1">
        {ordered.slice(0, shown).map(listing => <Row key={listing.id} listing={listing} />)}
      </ul>
      {rest.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer min-h-11 flex items-center px-3 text-sm font-semibold text-pine-700 dark:text-pine-200">
            Show {rest.length} more
          </summary>
          <ul className="space-y-1">
            {rest.map(listing => <Row key={listing.id} listing={listing} />)}
          </ul>
        </details>
      )}
    </section>
  );
}
