import { inDirectory } from "@/lib/communities";
import { sharedSlugs } from "@/lib/invite-links";
import type { Metadata } from "next";
import { Suspense } from "react";
import { getCampBySlug } from "@/lib/camp-repository";
import { CompareClient } from "@/components/compare-client";
import { careRulesFor } from "@/lib/care-quote-repository";
import { lazyViewer } from "@/lib/lazy-viewer";
import { denverDate } from "@/lib/types";
import { registrationTimelineFor } from "@/lib/registration-events-repository";
import { prepViewer } from "@/lib/registration-prep-repository";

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
  const validCamps = camps.filter(camp => camp && inDirectory(community, camp.communitySlug)) as NonNullable<(typeof camps)[number]>[];
  // Registration dates and care quotes read nothing while their switches are
  // off, and share one viewer lookup for this request.
  const viewer = lazyViewer(() => prepViewer());
  const [registrationDates, care] = await Promise.all([
    registrationTimelineFor(validCamps, viewer),
    careRulesFor(validCamps.map(camp => camp.id), viewer),
  ]);

  return (
    <Suspense>
      <CompareClient initialCamps={validCamps} registrationDates={registrationDates} care={care} today={denverDate()} />
    </Suspense>
  );
}
