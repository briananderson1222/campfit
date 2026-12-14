import { statewide } from "@/lib/communities";
import { sharedSlugs } from "@/lib/invite-links";
import type { Metadata } from "next";
import { Suspense } from "react";
import { getCampBySlug } from "@/lib/camp-repository";
import { CompareClient } from "@/components/compare-client";

export const dynamic = "force-dynamic";

export async function generateMetadata(
  props: {
    params: Promise<{ community: string }>;
  }
): Promise<Metadata> {
  const params = await props.params;
  const displayName =
    params.community.charAt(0).toUpperCase() + params.community.slice(1);

  return {
    robots: { index: false },
    openGraph: { title: `Compare camps in ${displayName}`, url: `/c/${params.community}/compare` },
    alternates: { canonical: `/c/${params.community}/compare` },
    title: `Compare Camps — ${displayName}`,
    description: `Compare up to 3 ${displayName} kids camps side by side — pricing, schedules, age groups, and more.`,
  };
}

export default async function CommunityComparePage(
  props: {
    params: Promise<{ community: string }>;
    searchParams: Promise<{ camps?: string | string[] }>;
  }
) {
  const { community } = await props.params;
  const searchParams = await props.searchParams;
  const slugList = sharedSlugs(searchParams.camps);

  const camps = await Promise.all(
    slugList.map((slug) => getCampBySlug(slug))
  );
  const validCamps = camps.filter(camp => camp && (community === statewide || camp.communitySlug === community)) as NonNullable<(typeof camps)[number]>[];

  return (
    <Suspense>
      <CompareClient initialCamps={validCamps} />
    </Suspense>
  );
}
