import { getPool } from '@/lib/db';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { STAFF_SIGNALS, type StaffSignal } from '@/lib/ingestion/staff-signals';

export type StaffLead = {
  url: string;
  checked: string;
  signals: StaffSignal[];
  camps: { id: string; name: string }[];
  campCount: number;
};

// Review leads only. A page shared by many listings appears once, and
// nothing here writes a person, role or contact.
export async function staffLeads(limit = 60): Promise<StaffLead[]> {
  const { rows } = await getPool().query<StaffLead>(
    `
    WITH pages AS (
      SELECT DISTINCT ON (ck.key, c.id) ck.key, u.url, ck.checked, ck.staff, c.id, c.name
      FROM "Camp" c
      CROSS JOIN LATERAL unnest(array_cat(ARRAY[c."websiteUrl", c."applicationUrl"], c."morePages")) u(url)
      JOIN "CatalogPageCheck" ck ON ck.key = sha256(convert_to(u.url, 'UTF8'))
      WHERE ${PUBLIC_CAMP_SQL} AND u.url LIKE 'https://%'
        AND ck.status = 'read' AND ck.staff <> '{}' AND ck.checked > now() - interval '30 days'
    )
    SELECT min(url) url, to_char(max(checked), 'YYYY-MM-DD') checked, staff signals,
      to_json((array_agg(json_build_object('id', id, 'name', name) ORDER BY name, id))[1:3]) camps,
      count(*)::int "campCount"
    FROM pages GROUP BY key, staff ORDER BY max(checked) DESC, min(url) LIMIT $1`,
    [limit],
  );
  return rows.map((row) => ({ ...row, signals: STAFF_SIGNALS.filter((s) => row.signals.includes(s)) }));
}
