import { browseCamp } from '@/lib/browse-camp';
import { publicMetadata } from '@/lib/seo/public-metadata';
import { cache } from 'react';
import { getAllCamps } from "@/lib/camp-repository";
import { SUMMER_YEAR, SUMMER_WEEKS, scheduledInWeek } from "@/lib/types";
import { CalendarExplorer } from "@/components/calendar-explorer";

export const dynamic = "force-dynamic";

const loadCamps = cache(getAllCamps);

export async function generateMetadata({ params }: { params: Promise<{ community: string }> }) {
  const { community } = await params;
  const [camp] = await loadCamps(community);
  if (!camp) return {};
  return publicMetadata(`/c/${community}/calendar`, `${camp.displayName} Summer Camp Calendar ${SUMMER_YEAR}`,
    `Find summer camps by week in ${camp.displayName} for ${SUMMER_YEAR}. Compare dates and hours, then check availability with each provider.`);
}

export default async function CommunityCalendarPage(
  props: {
    params: Promise<{ community: string }>;
  }
) {
  const params = await props.params;
  const camps = await loadCamps(params.community);
  const summerCamps = camps.filter(camp => SUMMER_WEEKS.some(week => scheduledInWeek(camp, week)));

  return <CalendarExplorer camps={summerCamps.map(browseCamp)} />;
}
