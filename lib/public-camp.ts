// Spreadsheet line wraps break Markdown headings and calendar summaries.
export const PUBLIC_NAME_SQL = `trim(regexp_replace(c.name, '[[:space:]]+', ' ', 'g'))`;

// Older Camp rows can have Denver as the column default in any community.
export const COMMUNITY_LABEL_SQL = `COALESCE(
  CASE WHEN c."communitySlug" = 'denver' OR c."displayName" <> 'Denver'
    THEN NULLIF(trim(c."displayName"), '') END,
  initcap(replace(c."communitySlug", '-', ' ')))`;

/** Active listings only. The outer query must alias Camp as c. */
export const ACTIVE_CAMP_SQL = `c."archivedAt" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "Provider" owner WHERE owner.id = c."providerId" AND owner."archivedAt" IS NOT NULL)`;

/** Retain unnamed rows, checkout options and spreadsheet cross-references for staff repair. */
export const NAMED_CAMP_SQL = `(c.name !~* '^[[:space:]]*(Untitled item [0-9]+)?[[:space:]]*$'
  AND c.name !~* '^[[:space:]]*camp[[:space:]]*[-–—:][[:space:]]*(deposit|full[[:space:]]+payment)[[:space:]]*$'
  AND c.name !~* '(^|[^[:alpha:]])see (that|this|the) (row|cell|column|sheet|tab)([^[:alpha:]]|$)')`;
export const PUBLIC_CAMP_SQL = `${ACTIVE_CAMP_SQL} AND c."directoryStatus" = 'PUBLISHED' AND ${NAMED_CAMP_SQL}`;
