import type { ClientBase } from 'pg';
import type { CampInput } from './adapter';

/** Use a dedicated connection. A draft and its child rows must commit together.
 * Never replace a reviewed camp, archived slug or previous draft on re-import. */
export async function stageCsvDraft(client: ClientBase, camp: CampInput): Promise<string | null> {
  if (!camp.slug) throw new Error('Camp name has no usable slug');
  await client.query('BEGIN');
  try {
    const id = await insertDraft(client, camp);
    await client.query('COMMIT');
    return id;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function insertDraft(client: ClientBase, camp: CampInput): Promise<string | null> {
  const campResult = await client.query(
    `INSERT INTO "Camp" (
      id, slug, name, description, notes, "campType", category,
      "websiteUrl", "interestingDetails", city, region, neighborhood,
      address, latitude, longitude, "lunchIncluded",
      "registrationOpenDate", "registrationOpenTime", "registrationStatus",
      "sourceType", "sourceUrl", "dataConfidence", "directoryStatus", "campTypes", categories
    ) VALUES (
      gen_random_uuid()::text, $1, $2, $3, $4, $5::"CampType", $6::"CampCategory",
      $7, $8, $9, $10, $11,
      $12, $13, $14, $15,
      $16::date, $17, $18::"RegistrationStatus",
      'CSV', $19, 'PLACEHOLDER', 'DRAFT', ARRAY[$5]::"CampType"[], ARRAY[$6]::"CampCategory"[]
    )
    ON CONFLICT (slug) DO NOTHING
    RETURNING id`,
    [
      camp.slug,
      camp.name,
      camp.description,
      camp.notes,
      camp.campType,
      camp.category,
      camp.websiteUrl,
      camp.interestingDetails,
      camp.city,
      camp.region,
      camp.neighborhood,
      camp.address,
      camp.latitude,
      camp.longitude,
      camp.lunchIncluded,
      camp.registrationOpenDate,
      camp.registrationOpenTime,
      camp.registrationStatus,
      camp.sourceUrl,
    ]
  );

  const campId = campResult.rows[0]?.id;
  if (!campId) return null;

  // Insert age groups
  for (const ag of camp.ageGroups) {
    await client.query(
      `INSERT INTO "CampAgeGroup" (id, "campId", label, "minAge", "maxAge", "minGrade", "maxGrade")
       VALUES (gen_random_uuid()::text, $1, $2, $3, $4, $5, $6)`,
      [campId, ag.label, ag.minAge, ag.maxAge, ag.minGrade, ag.maxGrade]
    );
  }

  // Insert schedules
  for (const s of camp.schedules) {
    await client.query(
      `INSERT INTO "CampSchedule" (id, "campId", label, "startDate", "endDate", "startTime", "endTime", "earlyDropOff", "latePickup")
       VALUES (gen_random_uuid()::text, $1, $2, $3::date, $4::date, $5, $6, $7, $8)`,
      [campId, s.label, s.startDate, s.endDate, s.startTime, s.endTime, s.earlyDropOff, s.latePickup]
    );
  }

  // Insert pricing
  for (const p of camp.pricing) {
    await client.query(
      `INSERT INTO "CampPricing" (id, "campId", label, amount, unit, "durationWeeks", "ageQualifier", "discountNotes")
       VALUES (gen_random_uuid()::text, $1, $2, $3, $4::"PricingUnit", $5, $6, $7)`,
      [campId, p.label, p.amount, p.unit, p.durationWeeks, p.ageQualifier, p.discountNotes]
    );
  }

  return campId;
}
