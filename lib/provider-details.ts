import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { aftercareEnd } from './aftercare';
import { CAMP_COLLECTIONS_SQL } from './camp-repository';
import { PUBLIC_CAMP_SQL } from './public-camp';
import { regularHours } from './public-availability';
import { SUMMER_YEAR, type Camp } from './types';

const fields = {
  description: 'Program description',
  address: 'Venue address and city',
  ages: 'Ages or grades',
  dates: 'Session dates, including year',
  hours: 'Regular hours by session',
  pickup: 'Aftercare pickup time, sessions and fees',
  early: 'Early drop-off time, sessions and fees',
  pricing: 'Tuition, unit and any discounts',
  registration: 'Registration status and opening date',
};
type Field = keyof typeof fields;
export type Details = { version: string; fields: { key: Field; label: string }[]; sessions: string[] };

// Return only the prompts that apply and public session labels, never the underlying record.
export async function missingDetails(db: Pick<PoolClient, 'query'>, camp: string) {
  const {
    rows: [row],
  } = await db.query<Camp>(
    `SELECT c.description,c.address,c.city,c."campType",c."registrationStatus",
    c."registrationOpenDate",c."websiteUrl",c."updatedAt",${CAMP_COLLECTIONS_SQL}
    FROM "Camp" c WHERE c.id=$1 AND ${PUBLIC_CAMP_SQL}`,
    [camp],
  );
  if (!row) return null;
  const sessions = row.schedules.filter((s) => s.startDate.startsWith(SUMMER_YEAR + '-'));
  const day = row.campType !== 'SLEEPAWAY' && row.campType !== 'VIRTUAL';
  const gaps: Record<Field, boolean> = {
    description: !row.description?.trim(),
    address: day && (!row.address?.trim() || !row.city?.trim()),
    ages: !row.ageGroups.some((a) => [a.minAge, a.maxAge, a.minGrade, a.maxGrade].some((v) => v != null)),
    dates: !sessions.length,
    hours:
      row.campType !== 'SLEEPAWAY' &&
      (!sessions.length ||
        sessions.some((s) => {
          const { start, end } = regularHours(s);
          return !s.hoursGuide && (start === null || end === null);
        })),
    pickup: day && (!sessions.length || sessions.some((s) => !aftercareEnd(s))),
    early: day && (!sessions.length || sessions.some((s) => !s.earlyDropOff?.trim())),
    pricing:
      !row.pricing.length ||
      sessions.some((s) => !row.pricing.some((p) => !p.scheduleId || p.scheduleId === s.id)),
    registration:
      row.registrationStatus === 'UNKNOWN' ||
      (row.registrationStatus === 'COMING_SOON' && !row.registrationOpenDate),
  };
  const version = createHash('sha256')
    .update(JSON.stringify([camp, SUMMER_YEAR, row]))
    .digest('hex');
  return {
    version,
    fields: (Object.keys(fields) as Field[])
      .filter((key) => gaps[key])
      .map((key) => ({ key, label: fields[key] })),
    sessions: sessions.map((s) =>
      [
        s.label,
        `${s.startDate} – ${s.endDate}`,
        s.startTime && s.endTime && `${s.startTime} – ${s.endTime}`,
        aftercareEnd(s) && `Pickup until ${aftercareEnd(s)}`,
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  };
}

export function detailAnswers(form: FormData) {
  return [...form.entries()]
    .filter(([key, value]) => key.startsWith('missing.') && (typeof value !== 'string' || value.trim()))
    .map(([key, value]) => [key.slice(8), value] as const);
}

export function describeDetails(
  details: Details | null,
  version: string,
  answers: ReturnType<typeof detailAnswers>,
) {
  if (!details || version !== details.version || !answers.length || answers.length > details.fields.length)
    return null;
  const seen = new Set<string>();
  const lines = [];
  for (const [key, value] of answers) {
    const field = details.fields.find((f) => f.key === key);
    if (
      !field ||
      seen.has(key) ||
      typeof value !== 'string' ||
      !value.trim() ||
      value.length > 350 ||
      /[\p{Cc}\p{Cf}]/u.test(value)
    )
      return null;
    seen.add(key);
    lines.push(`${field.label} · ${value.trim()}`);
  }
  return [
    seen.has('pickup') ? 'Missing details including aftercare' : 'Missing listing details',
    ...lines,
  ].join('\n');
}
