import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import { clockMinutes } from '@/lib/ingestion/session-time';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { denverDate } from '@/lib/types';
import { campfitSessionVocabulary, campfitVocabulary } from '@/lib/trust-vocabulary';
import { getAdminCampDetail, type AdminCampDetail } from './camp-repository';
import { recordEvidenceOnLockedClient } from './claim-store';
import { isValidHttpUrl } from './onboarding-validation';
import { campCanonicalClaimId } from './trust-projection';
import { lockCampForClaimWrites, nextClaimEventTime } from './unreviewed-change';
import { refreshCampVerificationCacheOnLockedClient } from './verification-authority';
import { sessionClaimId, VERIFIED_CAMP_FIELDS } from './verification-policy';

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Only offer a single confirmation when every session can be reviewed here.
// Only an overnight listing with no daily hours on any session can use the explicit exception.
export async function getProviderReview(campId: string, community: string, options: {
  db?: Pick<PoolClient, 'query'>;
  loaded?: AdminCampDetail;
} = {}) {
  const { db = getPool(), loaded } = options;
  const { rows } = await db.query<{ revision: string }>(`
    SELECT c.xmin::text AS revision FROM "Camp" c
    WHERE c.id=$1 AND c."communitySlug"=$2 AND ${PUBLIC_CAMP_SQL}
      AND c."dataConfidence" <> 'VERIFIED'
      AND NOT EXISTS (SELECT 1 FROM "CampChangeProposal" WHERE "campId"=c.id AND status='PENDING')
      AND NOT EXISTS (SELECT 1 FROM "CampReport" WHERE "campId"=c.id AND status='PENDING')
      AND NOT EXISTS (SELECT 1 FROM "ReviewFlag" WHERE "entityId" IN (c.id,c."providerId") AND status='OPEN')
      AND NOT EXISTS (
        SELECT 1 FROM "SurfaceClaimDefinition" d
        JOIN LATERAL (SELECT status FROM "SurfaceVerificationEvent" WHERE "claimId"=d.id
          ORDER BY "createdAt" DESC, id DESC LIMIT 1) latest ON true
        WHERE (d."subjectId"=c.id OR d."subjectId" IN
          (SELECT id FROM "CampSchedule" WHERE "campId"=c.id AND "archivedAt" IS NULL))
        AND latest.status='disputed')
  `, [campId, community]);
  if (!rows.length) return null;
  const camp = loaded ?? await getAdminCampDetail(campId, db);
  if (!camp || camp.communitySlug !== community || !camp.description?.trim() || !camp.city?.trim() ||
      !camp.websiteUrl || !isValidHttpUrl(camp.websiteUrl) || camp.registrationStatus === 'UNKNOWN' ||
      !camp.registrationStatus || !camp.campTypes.includes(camp.campType) || !camp.categories.includes(camp.category) ||
      !camp.ageGroups.length || !camp.pricing.length || !camp.schedules.length ||
      camp.ageGroups.some(g => !g.label?.trim() ||
        (g.minAge != null && g.maxAge != null && g.minAge > g.maxAge) ||
        (g.minGrade != null && g.maxGrade != null && g.minGrade > g.maxGrade)) ||
      camp.pricing.some(p => !p.label?.trim() || !p.unit || p.amount == null || !Number.isFinite(Number(p.amount)) || p.amount < 0)) return null;
  if(camp.pricing.some(p=>p.scheduleId && !camp.schedules.some(s=>s.id===p.scheduleId)) ||
      camp.schedules.some(s=>!camp.pricing.some(p=>!p.scheduleId || p.scheduleId===s.id))) return null;
  const today = denverDate();
  if ((camp.registrationOpenDate && camp.registrationCloseDate && camp.registrationOpenDate > camp.registrationCloseDate) ||
      (camp.registrationOpenDate && camp.registrationOpenDate > today && camp.registrationStatus !== 'COMING_SOON') ||
      (camp.registrationStatus === 'COMING_SOON' && camp.registrationOpenDate && camp.registrationOpenDate < today) ||
      (camp.registrationCloseDate && camp.registrationCloseDate < today && camp.registrationStatus !== 'CLOSED')) return null;
  const overnight = camp.campType === 'SLEEPAWAY' && camp.schedules.every(s =>
    s.startTime === null && s.endTime === null && !s.earlyDropOff && !s.latePickup && s.startDate < s.endDate);
  for (const s of camp.schedules) {
    const from = clockMinutes(s.startTime);
    const to = clockMinutes(s.endTime);
    if (!s.label?.trim() || !s.startDate || !s.endDate || s.startDate === '1970-01-01' ||
        s.endDate < today || s.endDate < s.startDate) return null;
    if (!overnight && (from === null || to === null || from >= to)) return null;
  }
  const { name, city, websiteUrl, description, category, categories, campType, campTypes, registrationStatus,
    registrationOpenDate, registrationOpenTime, registrationCloseDate, ageGroups, pricing, schedules } = camp;
  const details = { overnight, name, city, websiteUrl, description, category, categories, campType, campTypes, registrationStatus,
    registrationOpenDate, registrationOpenTime, registrationCloseDate, ageGroups, pricing, schedules };
  return { ...details, version: digest([campId, community, rows[0].revision, details]) };
}

export type ProviderReview = NonNullable<Awaited<ReturnType<typeof getProviderReview>>>;

export async function confirmProviderReview(campId: string, community: string, reviewer: string, version: string, note: string, overnightReason?: string) {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
    await lockCampForClaimWrites(client, campId);
    const review = await getProviderReview(campId, community, { db: client });
    if (!review || review.version !== version || !note.trim() || note.length > 1000 ||
        (review.overnight ? !overnightReason?.trim() || overnightReason.length > 500 : overnightReason !== undefined)) {
      await client.query('ROLLBACK');
      return false;
    }
    const now = await nextClaimEventTime(client, campId);
    const at = now.toISOString();
    const claims = VERIFIED_CAMP_FIELDS.map(field => ({
      id: campCanonicalClaimId(campId, field), subjectId: campId, subjectType: campfitVocabulary.subjectType,
      facet: campfitVocabulary.facet, fieldOrBehavior: field,
      claimType: field === 'pricing' || field === 'ageGroups'
        ? campfitVocabulary.claimTypes.repeatedField : campfitVocabulary.claimTypes.scalarField,
      value: review[field],
    }));
    const sessions = review.schedules.flatMap(s => (['dates', 'time'] as const).map(field => ({
      id: sessionClaimId(s.id, field), subjectId: s.id, subjectType: campfitSessionVocabulary.subjectType,
      facet: campfitSessionVocabulary.facet, fieldOrBehavior: field,
      claimType: campfitSessionVocabulary.claimTypes[field], value: s,
    })));
    for (const { value, ...claim } of [...claims, ...sessions]) {
      const id = `evidence.${claim.id}.provider-review.${at}`;
      const exception = review.overnight && claim.fieldOrBehavior === 'time';
      const method = exception ? 'no-fixed-time' : 'provider-review';
      const reason = exception ? overnightReason!.trim() : note.trim();
      // The signed-in person checked the provider. This is human-only evidence,
      // with the same status semantics as an individual steward entry.
      await recordEvidenceOnLockedClient(pool, client, {
        claim,
        evidence: {
          id, claimId: claim.id, evidenceType: 'human_attestation', method: 'attestation',
          collectedBy: reviewer, observedAt: at, sourceRef: review.websiteUrl,
          excerptOrSummary: note.trim(), integrityRef: 'sha256:' + digest(value),
          metadata: { reviewKind: method, version, mode: 'override', reason },
        },
        event: {
          id: 'event.' + id, claimId: claim.id, actor: reviewer, createdAt: at, status: 'assumed',
          type: 'verification', method, evidenceIds: [id], notes: reason,
        },
      });
    }
    const result = await refreshCampVerificationCacheOnLockedClient(client, campId, { now });
    if (result.dataConfidence !== 'VERIFIED') {
      await client.query('ROLLBACK');
      return false;
    }
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if ((error as { code?: string }).code === '40001') return false;
    throw error;
  } finally {
    client.release();
  }
}
