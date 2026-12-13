import type { Metadata } from "next";
import { getAllCamps } from "@/lib/camp-repository";
import { SUMMER_WEEKS, scheduledInWeek } from "@/lib/types";
import { CalendarExplorer } from "@/components/calendar-explorer";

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
    alternates: { canonical: `/c/${params.community}/calendar` },
    title: `${displayName} Camp Calendar`,
    description: `Browse summer camp dates by week in ${displayName}. Confirm availability with each provider.`,
  };
}

export default async function CommunityCalendarPage(
  props: {
    params: Promise<{ community: string }>;
  }
) {
  const params = await props.params;
  const camps = await getAllCamps(params.community);
  const summerCamps = camps.filter(camp => SUMMER_WEEKS.some(week => scheduledInWeek(camp, week)));

  return <CalendarExplorer camps={summerCamps} />;
}
