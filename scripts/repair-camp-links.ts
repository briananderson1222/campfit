// Public provider links checked on 2026-12-12. Each repair is conditional on
// the old value still matching. No aliases, inferred dates or prices.
import { getPool } from '@/lib/db';
import { ACTIVE_CAMP_SQL } from '@/lib/public-camp';
import { PENDING_SQL } from '@/lib/admin/crawl-queue';
import { updateAdminCampFields } from '@/lib/admin/camp-repository';

const repairs: { slug: string; old?: string; oldHash?: string; url: string }[] = [
  {
    slug: 'friend-assembly-studio',
    old: 'https://friendassembly.com/summer-camp-2024',
    url: 'https://friendassembly.com/kids-classes',
  },
  {
    slug: 'denver-center-for-the-performing-arts',
    old: 'https://www.denvercenter.org',
    url: 'https://www.denvercenter.org/education/child-teen-acting-classes/',
  },
  {
    slug: 'jcc-winter-break',
    old: 'https://jccdenver.campintouch.com/ui/forms/application/camper/App',
    url: 'https://www.jccdenver.org/camps/schools-out-camp/',
  },
  {
    slug: 'curious-jane',
    old: 'https://curiousjane.fun/camp/denver/',
    url: 'https://curiousjane.fun/colorado/',
  },
  {
    "slug": "odassy-7-9",
    "oldHash": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "url": "https://www.lakewood.org/Government/Departments/Community-Resources/Programs-and-Activities/Camps"
  },
  {
    "slug": "paddington-station-preschool",
    "oldHash": "32abbb66f3a3c9e83ccd9aebb3524602d919cbf1b1a2e1f0af1f8a06eb901613",
    "url": "https://www.paddingtonstation.org/summer-camp.html"
  },
  {
    "slug": "spot-gym",
    "oldHash": "68914ec7ed2e5ff184c9bb51f77fbb3ae4749f0abf102c6212623a5d5adb6857",
    "url": "https://www.thespotgym.com/programs/youth/camps/"
  },
  {
    "slug": "bluff-lake-camp",
    "oldHash": "1c50f7dd1647343ff19907d78f98ecee8192b0e56f859ac517a0596225c799dd",
    "url": "https://www.blufflake.org/camp-1"
  },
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
  for (const { slug, old, oldHash, url } of repairs) {
    const { rows } = await getPool().query<{id: string; websiteUrl: string | null}>(`
      SELECT c.id, c."websiteUrl" FROM "Camp" c WHERE ${ACTIVE_CAMP_SQL}
        AND c."communitySlug" = 'denver' AND c.slug = $1
        AND (btrim(COALESCE(c."websiteUrl", ''), E' \t\r\n') = $2 OR encode(sha256(convert_to(COALESCE(c."websiteUrl", ''), 'UTF8')), 'hex') = $3)
        AND NOT ${PENDING_SQL}`, [slug, old ?? null, oldHash ?? null]);
    if (rows.length !== 1) continue;
    matched++;
    if (dry) continue;
    const update = await updateAdminCampFields(rows[0].id, [['websiteUrl', url]], 'directory-link-repair',
      { expectedWebsite: rows[0].websiteUrl ?? '' });
    if (update) changed++;
  }
  console.log('Link repairs', JSON.stringify({ dry, candidates: repairs.length, matched, changed }));
}
repair().catch(error => {
  console.error('Link repair failed', error.code ?? 'unknown');
  process.exitCode = 1;
}).finally(() => getPool().end());
