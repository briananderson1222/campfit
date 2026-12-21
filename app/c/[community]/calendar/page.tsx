import { venuePoint } from '@/lib/geo/venue-point';
import { communityLabel, statewide } from '@/lib/communities';
import { DirectoryView } from '@/components/directory-view';
import type { PlaceQuery } from '@/lib/places';
import { calendarCamp } from '@/lib/browse-camp';
import { publicMetadata } from '@/lib/seo/public-metadata';
import { cache } from 'react';
import { getAllCamps } from "@/lib/camp-repository";
import { SUMMER_YEAR } from "@/lib/types";
import { CalendarExplorer } from "@/components/calendar-explorer";

export const dynamic = "force-dynamic";

const loadCamps = cache(getAllCamps);

export async function generateMetadata({ params }: { params: Promise<{ community: string }> }) {
  const { community } = await params;
  if (community === statewide) return publicMetadata('/c/colorado/calendar',`Colorado Summer Camp Calendar ${SUMMER_YEAR}`,
    'Compare summer camp weeks and venues across Colorado cities and regions.');
  const [camp] = await loadCamps(community);
  if (!camp) return {};
  const name = communityLabel(community, camp.displayName);
  return publicMetadata(`/c/${community}/calendar`, `${name} Summer Camp Calendar ${SUMMER_YEAR}`,
    `Find summer camps by week in ${name} for ${SUMMER_YEAR}. Compare dates and hours, then check availability with each provider.`);
}

export default async function CommunityCalendarPage(
  props: {
    params: Promise<{ community: string }>;
    searchParams: Promise<PlaceQuery & {week?:string}>;
  }
) {
  const params = await props.params;
  if (params.community === statewide)
    return <DirectoryView community={statewide} query={await props.searchParams} calendar />;
  const camps = await loadCamps(params.community);
  const summerCamps = camps.map(camp => calendarCamp({ ...camp, location: venuePoint(camp) })).filter(camp => camp.anchors.some(Boolean));

  return <CalendarExplorer camps={summerCamps} />;
}
