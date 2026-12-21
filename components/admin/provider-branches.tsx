import Link from 'next/link';
import { GitBranch, MapPin, Plus } from 'lucide-react';
import { areaName } from '@/lib/communities';

export interface BranchLink {
  id: string;
  communitySlug: string;
  name?: string;
}

/**
 * One row of chips for a multi-city provider: this record's community, then
 * a link to each other community branch the viewer may see. A branch the
 * viewer cannot see is never passed in, so it is never hinted at.
 */
export function ProviderBranches({
  communitySlug,
  branches,
  addBranchHref,
}: {
  communitySlug: string;
  branches: BranchLink[];
  /** Admin-only: start a branch of this provider in another community. */
  addBranchHref?: string | null;
}) {
  if (!branches.length && !addBranchHref) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5" aria-label="Community branches">
      <span className="inline-flex items-center gap-1 rounded-full bg-pine-600 px-2 py-0.5 text-xs font-semibold text-cream-50" title="This branch">
        <MapPin className="h-3 w-3" aria-hidden /> {areaName(communitySlug)}
      </span>
      {branches.map(branch => (
        <Link
          key={branch.id}
          href={`/admin/providers/${branch.id}`}
          title={branch.name ? `${branch.name} · ${areaName(branch.communitySlug)}` : areaName(branch.communitySlug)}
          className="inline-flex min-h-7 items-center gap-1 rounded-full border border-pine-300 px-2 py-0.5 text-xs font-semibold text-pine-700 hover:bg-pine-50"
        >
          <GitBranch className="h-3 w-3" aria-hidden /> {areaName(branch.communitySlug)}
        </Link>
      ))}
      {addBranchHref && (
        <Link
          href={addBranchHref}
          className="inline-flex min-h-7 items-center gap-1 rounded-full border border-dashed border-bark-300 px-2 py-0.5 text-xs font-semibold text-bark-500 hover:bg-cream-100"
        >
          <Plus className="h-3 w-3" aria-hidden /> Add branch
        </Link>
      )}
    </div>
  );
}
