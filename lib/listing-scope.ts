import { PUBLIC_CAMP_SQL } from './public-camp';

// Both aliases are required. A change of site, owner or community ends the match.
export const sameListing = `a.website=c."websiteUrl" AND a.area=c."communitySlug"
  AND a.provider IS NOT DISTINCT FROM c."providerId" AND ${PUBLIC_CAMP_SQL}`;
export const active = `a.closed IS NULL AND (a.approved > now()-interval '1 year'
  OR (a.approved IS NULL AND a.requested > now()-interval '30 days'))`;
export const managedListing = `EXISTS (SELECT FROM "ListingAccess" a
  JOIN "User" member ON member.id=a.member AND member.email=a.email WHERE a.camp=c.id
  AND a.approved IS NOT NULL AND ${active} AND ${sameListing})`;
