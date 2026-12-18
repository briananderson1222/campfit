import Link from 'next/link';
import { requireAdminAccess } from '@/lib/admin/access';
import { AdminHeading } from '@/components/admin/workspace';
import { areaName } from '@/lib/communities';
import { imageLinkPreview } from '@/lib/listing-images';
import { routes } from '@/lib/routes';
import { listingPicturesForEveryone } from '@/lib/listing-pictures-audience';

export const dynamic = 'force-dynamic';

// A look at what listings would be like with the provider's own picture.
// Staff only. The pictures load from the providers' sites in this browser:
// CampFit keeps the link, not the image, and families are shown neither.
export default async function ListingPicturesPage() {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;
  const { counts, listings } = await imageLinkPreview(auth.access.isAdmin ? undefined : auth.access.communities);
  const stats: Array<[string, number]> = [
    ['Public listings', counts.listings],
    ['Pages looked at', counts.checked],
    ['With a picture link', counts.linked],
    ['Page offers none', counts.none],
    ['Different pictures', counts.pictures],
  ];
  return (
    <div className="space-y-4">
      <AdminHeading
        title="Listing pictures (preview)"
        description={listingPicturesForEveryone()
          ? 'The picture each provider’s page offers for sharing, shown from the provider’s own site. CampFit keeps only the link. Everyone sees these on camp pages and in Explore.'
          : 'The picture each provider’s page offers for sharing, shown from the provider’s own site. CampFit keeps only the link. Admins see these on camp pages and in Explore. Families do not.'}
      />
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {stats.map(([label, value]) => (
          <div key={label} className="glass-panel p-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-bark-500">{label}</dt>
            <dd className="font-display text-2xl font-bold text-bark-700">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-bark-500">
        {counts.linked - counts.pictures > 0 &&
          `${counts.linked - counts.pictures} of these links repeat a picture another listing already uses, usually a provider’s logo or home page banner. `}
        Up to 40 pages are looked at each day, and each is looked at again after a month.
      </p>
      {listings.length === 0 ? (
        <p className="glass-panel p-6 text-center text-bark-500">No picture links have been recorded yet.</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {listings.map((listing) => (
            <li key={listing.id} className="glass-panel overflow-hidden">
              {/* The provider's file, never copied. No referrer is sent with the request. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={listing.url}
                alt={listing.alt ?? ''}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                className="aspect-video w-full bg-cream-200 object-cover"
              />
              <div className="p-3 text-sm [overflow-wrap:anywhere]">
                <Link href={routes.campDetail(listing.area, listing.slug)} className="font-semibold text-pine-700 hover:underline">
                  {listing.name}
                </Link>
                <p className="text-bark-500">
                  {[listing.organization !== listing.name && listing.organization, listing.city || areaName(listing.area)].filter(Boolean).join(' · ')}
                </p>
                <p className="mt-1 text-xs text-bark-500">
                  {new URL(listing.url).hostname}
                  {listing.shared > 1 && ` · same picture on ${listing.shared} listings`}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
