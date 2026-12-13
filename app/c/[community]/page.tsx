import type { Metadata } from "next";
import { getAllCamps } from "@/lib/camp-repository";
import { CampExplorer } from "@/components/camp-explorer";

// Registration can open at any minute of the day.
export const dynamic = "force-dynamic";

export async function generateMetadata(
  props: {
    params: Promise<{ community: string }>;
  }
): Promise<Metadata> {
  const params = await props.params;
  // Capitalize first letter of community slug as a fallback display name
  const displayName =
    params.community.charAt(0).toUpperCase() + params.community.slice(1);

  return {
    alternates: { canonical: `/c/${params.community}` },
    title: `${displayName} Kids Camps`,
    description: `Browse the best kids camps in ${displayName}. Filter by age, activity, and weekly availability.`,
  };
}

export default async function CommunityPage(
  props: {
    params: Promise<{ community: string }>;
  }
) {
  const params = await props.params;
  const camps = await getAllCamps(params.community);

  return <CampExplorer camps={camps} totalCount={camps.length} />;
}
