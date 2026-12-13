import { selectedScope } from '@kontourai/directory';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { requireAdminAccess } from '@/lib/admin/access';
import { getProviders } from '@/lib/admin/provider-repository';
import { NewCampForm } from './camp-new-form';

export const dynamic = 'force-dynamic';

export default async function NewCampPage(
  props: {
    searchParams: Promise<{ providerId?: string; community?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;

  const providers = await getProviders(
    selectedScope(auth.access.isAdmin ? undefined : auth.access.communities, searchParams.community) ?? null,
    'active',
  );

  return (
    <div className="space-y-6">
      <Link href="/admin/camps" className="inline-flex items-center gap-1.5 text-sm text-bark-300 hover:text-pine-500">
        <ArrowLeft className="h-4 w-4" />
        Back to camps
      </Link>

      <div>
        <h1 className="font-display text-3xl font-extrabold text-bark-700">New Camp</h1>
        <p className="mt-1 text-sm text-bark-400">New camps start as private drafts in the provider’s community. Check the city, source and program before publishing.</p>
      </div>

      <NewCampForm
        providers={providers.map((provider) => ({ id: provider.id, name: `${provider.name} · ${provider.communitySlug}` }))}
        defaultProviderId={searchParams.providerId ?? ''}
      />
    </div>
  );
}
