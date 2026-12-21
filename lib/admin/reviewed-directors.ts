import { ensurePerson, linkPersonToEntity } from './entity-admin-repository';
import { sameStaffName } from '@/lib/staff-name';
import { getPool } from '@/lib/db';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { staffingLead } from '@/lib/staffing';
import reviewed from '@/data/staffing/reviewed.json';

type Listing = { id: string; name: string; slug: string; websiteUrl: string; people: string[] };

export async function reviewedDirectors(today?: string) {
  const slugs = reviewed.flatMap(r => r.director ? r.slugs : []);
  const { rows } = await getPool().query<Listing>(
    `SELECT c.id,c.name,c.slug,c."websiteUrl",
        ARRAY(SELECT p."fullName" FROM "CampPersonRole" r JOIN "Person" p ON p.id=r."personId"
              WHERE r."campId"=c.id) people
     FROM "Camp" c WHERE c.slug=ANY($1) AND c."mergedIntoId" IS NULL AND ${PUBLIC_CAMP_SQL}
     ORDER BY c.name,c.id`, [slugs]);
  return rows.flatMap(camp => {
    const lead = staffingLead(camp, { today });
    if (lead?.status !== 'ok' || !lead.director || camp.people.some(name => sameStaffName(name, lead.director))) return [];
    return [{ id: camp.id, name: camp.name, director: lead.director }];
  });
}

// Approval must still match the reviewed source. Lock before reading existing
// roles so two reviewers cannot create the same director on this camp.
export async function confirmDirector(id: string, area: string, actor: string, request: Record<string, unknown>, today?: string) {
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    const { rows: [camp] } = await db.query(
      `SELECT c.slug,c."websiteUrl" FROM "Camp" c WHERE c.id=$1 AND c."communitySlug"=$2
         AND c."mergedIntoId" IS NULL AND ${PUBLIC_CAMP_SQL} FOR UPDATE OF c`, [id, area]);
    const lead = camp && staffingLead(camp, { today });
    if (lead?.status !== 'ok' || !lead.director || lead.director !== request.fullName ||
        lead.excerpt !== request.excerpt || lead.source !== request.sourceUrl) {
      await db.query('ROLLBACK');
      return false;
    }
    const { rows } = await db.query(
      `SELECT p."fullName" FROM "Person" p JOIN "CampPersonRole" r ON p.id=r."personId" WHERE r."campId"=$1`, [id]);
    if (!rows.some(p => sameStaffName(p.fullName, lead.director))) {
      const person = await ensurePerson({ fullName: lead.director }, db);
      await linkPersonToEntity({
        entityType: 'CAMP', entityId: id, personId: person.id, actor, title: 'Director', roleType: 'DIRECTOR',
        sourceUrl: lead.source, excerpt: lead.excerpt,
      }, db);
    }
    await db.query('COMMIT');
    return true;
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}
