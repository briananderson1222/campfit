import { createHash } from 'node:crypto';
import { PUBLIC_CAMP_SQL } from './public-camp';
import { getPool } from '@/lib/db';

export type UpcomingRegistrationCamp = {
  id: string;
  slug: string;
  communitySlug: string;
  name: string;
  websiteUrl: string | null;
  registrationOpenDate: string;
  registrationOpenTime: string | null;
};

export type RegistrationAlertRecipient = {
  userId: string;
  email: string;
};

export async function getUpcomingRegistrationCamps(): Promise<UpcomingRegistrationCamp[]> {
  const { rows } = await getPool().query<UpcomingRegistrationCamp>(
    `SELECT id, slug, "communitySlug", name, "websiteUrl", "registrationOpenTime", "registrationOpenDate"::text AS "registrationOpenDate"
     FROM "Camp" c
     WHERE ${PUBLIC_CAMP_SQL}
     AND "registrationOpenDate" BETWEEN (now() AT TIME ZONE 'America/Denver')::date
       AND (now() AT TIME ZONE 'America/Denver')::date + 7
     AND "registrationStatus" IN ('COMING_SOON', 'UNKNOWN')`
  );
  return rows;
}

export async function getRegistrationAlertRecipients(
  campId: string,
): Promise<RegistrationAlertRecipient[]> {
  const { rows } = await getPool().query<RegistrationAlertRecipient>(
    `SELECT u.id AS "userId", u.email
     FROM "SavedCamp" sc
     JOIN "User" u ON u.id = sc."userId"
     WHERE sc."campId" = $1
     AND sc."notifyEmail" AND u."notifyEmail"
     AND u.email != ''`,
    [campId]
  );
  return rows;
}

type RegistrationClaim = { id: string; scheduledFor: string };

// One alert per family, camp and opening date. Use the existing primary key to
// arbitrate concurrent runs and the same key at Resend for ambiguous retries.
export async function claimRegistrationAlert(camp: UpcomingRegistrationCamp, user: RegistrationAlertRecipient) {
  const id = 'registration-' + createHash('sha256')
    .update(JSON.stringify([user.userId, camp.id, camp.registrationOpenDate])).digest('hex');
  const { rows } = await getPool().query<RegistrationClaim>(
    `INSERT INTO "Notification" (id, "userId", "campId", type, channel, title, body, "scheduledFor")
     SELECT $1, u.id, c.id, 'REGISTRATION_OPENS', 'EMAIL', c.name,
            'Registration opens ' || c."registrationOpenDate"::text, now() AT TIME ZONE 'UTC'
     FROM "SavedCamp" sc
     JOIN "User" u ON u.id = sc."userId"
     JOIN "Camp" c ON c.id = sc."campId"
     WHERE u.id = $2 AND u.email = $3 AND u."notifyEmail" AND sc."notifyEmail"
       AND c.id = $4 AND c."registrationOpenDate" = $5::date
       AND c."registrationOpenTime" IS NOT DISTINCT FROM $6
       AND c."registrationStatus" IN ('COMING_SOON', 'UNKNOWN') AND ${PUBLIC_CAMP_SQL}
     ON CONFLICT (id) DO UPDATE
       SET status = 'PENDING', "scheduledFor" = EXCLUDED."scheduledFor"
       WHERE "Notification".status = 'FAILED'
          OR ("Notification".status = 'PENDING'
              AND "Notification"."scheduledFor" < EXCLUDED."scheduledFor" - INTERVAL '30 minutes')
     RETURNING id, "scheduledFor"::text`,
    [id, user.userId, user.email, camp.id, camp.registrationOpenDate, camp.registrationOpenTime],
  );
  return rows[0];
}

export async function finishRegistrationAlert(claim: RegistrationClaim, status: 'SENT' | 'FAILED') {
  await getPool().query(
    `UPDATE "Notification" SET status = $3::"NotificationStatus",
       "sentAt" = CASE WHEN $3::"NotificationStatus" = 'SENT' THEN now() AT TIME ZONE 'UTC' END
     WHERE id = $1 AND "scheduledFor" = $2::timestamp AND status = 'PENDING'`,
    [claim.id, claim.scheduledFor, status],
  );
}

/** Current outcome of each registration alert, counted once even after retries. */
export async function registrationAlertSummary() {
  const { rows } = await getPool().query<{ accepted: number; failed: number; pending: number }>(`
    SELECT count(*) FILTER (WHERE status = 'SENT')::int AS accepted,
           count(*) FILTER (WHERE status = 'FAILED')::int AS failed,
           count(*) FILTER (WHERE status = 'PENDING')::int AS pending
      FROM "Notification"
     WHERE type = 'REGISTRATION_OPENS' AND channel = 'EMAIL'
       AND "scheduledFor" BETWEEN (now() AT TIME ZONE 'UTC') - interval '7 days' AND (now() AT TIME ZONE 'UTC')`);
  return rows[0]!;
}
