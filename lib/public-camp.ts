// Older Camp rows can have Denver as the column default in any community.
export const COMMUNITY_LABEL_SQL = `COALESCE(
  CASE WHEN c."communitySlug" = 'denver' OR c."displayName" <> 'Denver'
    THEN NULLIF(trim(c."displayName"), '') END,
  initcap(replace(c."communitySlug", '-', ' ')))`;

/** Active listings only. The outer query must alias Camp as c. */
export const ACTIVE_CAMP_SQL = `c."archivedAt" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "Provider" owner WHERE owner.id = c."providerId" AND owner."archivedAt" IS NOT NULL)`;

/** Traverse assigns this label when no program name could be extracted.
 * Keep those records in staff queues until someone supplies the real name. */
export const NAMED_CAMP_SQL = `c.name !~* '^[[:space:]]*(Untitled item [0-9]+)?[[:space:]]*$'`;
export const PUBLIC_CAMP_SQL = `${ACTIVE_CAMP_SQL} AND ${NAMED_CAMP_SQL}`;
