// Public provider links checked on 2026-12-12. Each repair is conditional on
// the old value still matching. No aliases, inferred dates or prices.
import { getPool } from '@/lib/db';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { PENDING_SQL } from '@/lib/admin/crawl-queue';
import { updateAdminCampFields } from '@/lib/admin/camp-repository';

const repairs = [
  {
    "slug": "dardanos",
    "old": "https://www.dardanosgym.com/camp/",
    "url": "https://www.dardanosgym.com/summer-camp/"
  },
  {
    "slug": "ubbergrippen",
    "old": "https://ugclimbing.com/youth/camps-2/",
    "url": "https://ugclimbing.com/denver/camps/"
  },
  {
    "slug": "university-denver",
    "old": "",
    "url": "https://www.lavnercampsandprograms.com/location/denver-co-summer-camps-tech-camps-stem-camps/"
  },
  {
    "slug": "craftsman-and-apprentice-days",
    "old": "https://craftsmanandapprentice.com/.../school-break-days",
    "url": "https://craftsmanandapprentice.com/pages/school-break-camps"
  },
  {
    "slug": "dmns",
    "old": "https://www.dmns.org/visit/events-and-activities/2022-winter-break-camp-teaser/",
    "url": "https://www.dmns.org/programs-and-events/science-camps/school-break-science-camps/"
  },
  {
    "slug": "grasshopper",
    "old": "http://www.grasshopperkids.com/camps",
    "url": "https://www.grasshopperkids.com/enrichment-camps"
  },
  {
    "slug": "lutheran-camp",
    "old": "https://lvr.org/summer-camp/",
    "url": "https://lvr.org/whatwedo/summer-camp/"
  },
  {
    "slug": "urban-farm",
    "old": "https://www.theurbanfarm.org/summer-camp-tuf",
    "url": "https://www.theurbanfarm.org/summercamp"
  },
  {
    "slug": "international-school-of-denver",
    "old": "https://www.isdenver.org/enrichment/camps",
    "url": "https://www.isdenver.org/summer-programs/summer-programs"
  },
  {
    "slug": "young-americans-center-for-financial-education-young-ameritowne-internationaltow",
    "old": "https://yacenter.org/summer-camps/",
    "url": "https://yacenter.org/summer-camp/"
  },
  {
    "slug": "worldmind-nature-immersion-school-city-park",
    "old": "https://worldmindeducation.org/programs/summer-camp",
    "url": "https://worldmindeducation.org/programs-zfpY9/summer-camp"
  }
];

async function repair() {
  const dry = process.env.DRY_RUN !== 'false';
  let matched = 0;
  let changed = 0;
  for (const { slug, old, url } of repairs) {
    const { rows } = await getPool().query<{id: string}>(`
      SELECT c.id FROM "Camp" c WHERE ${PUBLIC_CAMP_SQL}
        AND c."communitySlug" = 'denver' AND c.slug = $1
        AND COALESCE(c."websiteUrl", '') = $2 AND NOT ${PENDING_SQL}`, [slug, old]);
    if (rows.length !== 1) continue;
    matched++;
    if (dry) continue;
    const update = await updateAdminCampFields(rows[0].id, [['websiteUrl', url]], 'directory-link-repair',
      { expectedWebsite: old });
    if (update) changed++;
  }
  console.log('Link repairs', JSON.stringify({ dry, candidates: repairs.length, matched, changed }));
}
repair().catch(error => {
  console.error('Link repair failed', error.code ?? 'unknown');
  process.exitCode = 1;
}).finally(() => getPool().end());
