import { getPool } from '@/lib/db';
import { priorityLead, careDrafts } from './aftercare-drafts';
import { active } from '@/lib/listing-scope';

// Only use authenticated provider reports. A family can submit the same words.
export const providerReport = `r."listingAccess" IS NOT NULL`;
export const missingReport = `(${providerReport} AND r.type='MISSING_INFO')`;
export const pickupReport = `(${missingReport} AND starts_with(r.description, E'Missing details including aftercare\\n'))`;

export async function privateProviderCounts() {
  const db = getPool();
  const [
    {
      rows: [counts],
    },
    { rows: leads },
  ] = await Promise.all([
    db.query<{ access: number; additions: number }>(`
    SELECT (SELECT count(*)::int FROM "ListingAccess" a WHERE ${active} AND a.approved IS NULL) AS access,
      (SELECT count(*)::int FROM "PrivateRequest" WHERE topic IN ('Provider','Camp') AND "createdAt">=now()-interval '30 days') AS additions`),
    db.query<Parameters<typeof priorityLead>[0]>(
      `SELECT "communitySlug","sourceKey",name,"websiteUrl" FROM "ProviderCandidate"
      WHERE status='PENDING' AND "communitySlug"='denver' AND "websiteUrl"=ANY($1::text[])`,
      [careDrafts.map((d) => d.site)],
    ),
  ]);
  return { ...counts, leads: leads.filter(priorityLead).length };
}
