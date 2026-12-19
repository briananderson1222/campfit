import { listingTitle } from '@/lib/listing-title';
import type { Camp } from '@/lib/types';

type Named = Pick<Camp, 'organizationName' | 'name'> & Partial<Pick<Camp, 'providerName' | 'city' | 'neighborhood' | 'address' | 'namePlaces'>>;

/** The program's title. The provider goes on the line under it (ProviderName). */
export function ListingName({ camp }: { camp: Named }) {
  return <>{listingTitle(camp).title}</>;
}

/** The provider, once, under the program's title. Nothing when the title already says it. */
export function ProviderName({ camp }: { camp: Named }) {
  const { provider } = listingTitle(camp);
  if (!provider) return null;
  return <p className="text-sm font-semibold wrap-anywhere text-pine-700 dark:text-pine-200">{provider}</p>;
}
