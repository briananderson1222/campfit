import { summerYear } from '@/lib/types';
import { publicMetadata } from '@/lib/seo/public-metadata';
import { getDistinctCommunities } from "@/lib/camp-repository";
import { CityPicker } from "@/components/city-picker";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const title = `Find Kids Camps for ${summerYear(new Date())} | CampFit`;
  return {
    ...publicMetadata('/', title, 'Compare camp dates, hours, ages and prices. Find programs by city and plan summer weeks around your family’s schedule.'),
    title: { absolute: title },
  };
}

export default async function HomePage() {
  const communities = await getDistinctCommunities();
  return <CityPicker communities={communities} />;
}
