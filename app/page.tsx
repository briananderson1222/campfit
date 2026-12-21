import { cache } from 'react';
import { summerYear } from '@/lib/types';
import { publicMetadata } from '@/lib/seo/public-metadata';
import { marketNames } from '@/lib/communities';
import { getDistinctCommunities } from "@/lib/camp-repository";
import { followShortcutRows } from '@/lib/follow-repository';
import { personalShortcuts } from '@/lib/home-personal';
import { createClient } from '@/lib/supabase/server';
import { CityPicker } from "@/components/city-picker";

export const dynamic = "force-dynamic";

const loadCommunities = cache(getDistinctCommunities);

export async function generateMetadata() {
  const title = `Find Kids Camps for ${summerYear(new Date())} | CampFit`;
  const markets = new Intl.ListFormat('en').format(marketNames(await loadCommunities()));
  return {
    ...publicMetadata('/', title, `Compare camp dates, hours, ages and prices${markets ? ' in ' + markets : ''}. Find programs by city and plan summer weeks around your family’s schedule.`),
    title: { absolute: title },
  };
}

// Anonymous visitors get the shared page. A signed-in parent also gets their
// own follows, read by their account id only and never cached across people.
async function signedInUser() {
  try {
    return (await (await createClient()).auth.getUser()).data.user;
  } catch {
    return null;
  }
}

export default async function HomePage() {
  const [communities, user] = await Promise.all([loadCommunities(), signedInUser()]);
  const personal = user && { account: user.id, ...personalShortcuts(await followShortcutRows(user.id), communities) };
  return <CityPicker communities={communities} personal={personal || undefined} />;
}
