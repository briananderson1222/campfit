import Link from 'next/link';
import { notFound } from 'next/navigation';
import { MapPin } from 'lucide-react';
import { areaName } from '@/lib/communities';
import { requireAdminAccess } from '@/lib/admin/access';
import { providerPreview } from '@/lib/listing-access';
import { ProviderListing } from '../../provider-listing';
import { ProviderTools } from '../../provider-tools';

export const metadata = { title: 'Provider preview', robots: { index: false, follow: false } };
const views = { new: 'Before request', pending: 'Access pending', approved: 'Approved' } as const;
export default async function Preview({
  params,
  searchParams,
}: {
  params: Promise<{ providerId: string }>;
  searchParams: Promise<{ view?: string; camp?: string }>;
}) {
  const auth = await requireAdminAccess();
  if ('error' in auth || !auth.access.isAdmin) notFound();
  const { providerId } = await params;
  const { view = 'approved', camp } = await searchParams;
  if (
    (view !== 'approved' && view !== 'pending' && view !== 'new') ||
    (camp !== undefined && typeof camp !== 'string')
  )
    notFound();
  const data = await providerPreview(auth.access, providerId, view, camp);
  if (!data) notFound();
  const id = encodeURIComponent(providerId);
  const base = `/provider/preview/${id}?view=`;
  return (
    <>
      <aside
        aria-label="Provider preview"
        className="mx-auto mt-4 max-w-2xl p-4 rounded-xl border border-pine-500/50 space-y-3 wrap-anywhere bg-pine-50 text-pine-800 dark:border-pine-700/50 dark:bg-pine-900/30 dark:text-pine-100"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <strong>Read-only preview · {data.name}</strong>
            {/* Branches share a name and domain; the community tells them apart. */}
            <span className="inline-flex items-center gap-1 rounded-full border border-pine-500/50 px-2 py-0.5 text-xs font-semibold">
              <MapPin className="h-3 w-3" aria-hidden />
              <span className="sr-only">Community: </span>
              {areaName(data.community)}
            </span>
          </div>
          <Link className="underline" href={`/admin/providers/${id}`}>
            Exit preview
          </Link>
        </div>
        <p className="text-sm">
          Simulated access to this provider’s public listings. No personal inbox or past submissions are
          shown. Sending is disabled.
        </p>
        <nav aria-label="Preview access" className="flex flex-wrap gap-2">
          {Object.entries(views).map(([key, label]) => (
            <Link
              key={key}
              prefetch={false}
              aria-current={view === key ? 'page' : undefined}
              className={view === key ? 'btn-primary' : 'btn-secondary'}
              href={base + key + (camp ? '&camp=' + encodeURIComponent(camp) : '')}
            >
              {label}
            </Link>
          ))}
        </nav>
        {!data.listings.length && <p>No public listings with a website for this provider.</p>}
      </aside>
      {data.listing ? (
        <ProviderListing listing={data.listing} match={data.listing.match} actor={{ preview: base + view }} />
      ) : (
        <article className="mx-auto max-w-2xl px-4 py-10 space-y-6 text-bark-700 dark:text-cream-200 wrap-anywhere">
          <h1 className="font-display text-3xl font-bold">Add or manage a camp</h1>
          <ProviderTools preview={base + view} listings={data.listings} />
        </article>
      )}
    </>
  );
}
