import { getProviders } from '@/lib/admin/provider-repository';
import Link from 'next/link';
import { requireAdminAccess } from '@/lib/admin/access';
import { ProvidersTable } from './providers-table';

export const dynamic = 'force-dynamic';

export default async function AdminProvidersPage(
  props: {
    searchParams: Promise<{ archived?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;
  const archived = searchParams.archived === '1' ? 'archived' : 'active';
  const providers = await getProviders(
    auth.access.isAdmin ? null : auth.access.communities,
    archived,
  );

  return (
    <div>
      {/* Header */}
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-extrabold text-bark-700">Providers</h1>
          <p className="text-bark-400 text-sm mt-1">
            {providers.length} provider{providers.length !== 1 ? 's' : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href={archived === 'archived' ? '/admin/providers' : '/admin/providers?archived=1'}
            className="btn-secondary flex-1 whitespace-nowrap px-3 text-sm sm:flex-none sm:px-5"
          >
            {archived === 'archived' ? 'View Active' : 'View Archived'}
          </Link>
          <Link
            href="/admin/providers/new"
            className="inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-pine-600 px-3 py-2.5 text-sm font-semibold text-cream-100 transition-colors hover:bg-pine-700 sm:flex-none sm:px-4"
          >
            <span aria-hidden="true" className="text-lg leading-none">+</span>
            New Provider
          </Link>
        </div>
      </div>

      <ProvidersTable providers={providers} archived={archived} />
    </div>
  );
}
