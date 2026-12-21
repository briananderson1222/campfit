import { createHash, randomUUID } from 'node:crypto';
import { explainFit, planOverview, selectedValues, sharedSlots } from '@kontourai/directory';
import { getPool } from './db';
import { upsertSaveUser } from './save-repository';
import { PUBLIC_CAMP_SQL } from './public-camp';
import { getDirectoryCamps } from './camp-repository';
import { CATEGORY_LABELS, SUMMER_WEEKS, SUMMER_YEAR, denverDate, type Camp } from './types';
import { venueCity, venueCities } from './venue';
import { listedArea, outsideColorado, statewide } from './communities';
import { regularHours } from './public-availability';
import { mayConflict, sessionEstimate } from './summer-plan';

export type Parent = { id: string; email: string; name: string };
export type Choice = { cities?:string[]; weeks: string[]; activities: string[]; dropOff: string | null; pickUp: string | null };
type Plan = { id: string; area: string; invitation: string | null; joined: boolean; trio:boolean; extra:string|null };
type Pick = { session: string; mine: boolean; status: 'interested' | 'attending' };
const recipient = (code: string, email: string) =>
  createHash('sha256').update(code + ':' + email.trim().toLowerCase()).digest('hex');
const trio = '(guest IS NOT NULL OR "guestCode" IS NOT NULL)';
const projection = `id,area,${trio} AS trio,
  CASE WHEN owner=$1 THEN (CASE WHEN ${trio} THEN 'group-' ELSE '' END)||invitation::text END AS invitation,
  CASE WHEN owner=$1 THEN 'third-'||"guestCode"::text END AS extra,
  (partner IS NOT NULL AND "guestCode" IS NULL) AS joined`;
const active = `season=$2 AND ((partner IS NOT NULL AND "guestCode" IS NULL) OR "createdAt" > now() - interval '7 days')`;
const member = `(owner=$1 OR partner=$1 OR guest=$1) AND ${active}`;
const calendar = SUMMER_WEEKS.map(w => w.start);

export function readChoice(form: FormData): Choice | null {
  const weeks = form.getAll('week').map(String);
  const activities = form.getAll('activity').map(String);
  const dropOff = String(form.get('dropOff') || '') || null;
  const pickUp = String(form.get('pickUp') || '') || null;
  if (weeks.some(w => !calendar.includes(w)) || activities.some(a => !Object.hasOwn(CATEGORY_LABELS,a))) return null;
  if ([dropOff,pickUp].some(t => t && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t))) return null;
  if (dropOff && pickUp && dropOff >= pickUp) return null;
  return { weeks: [...new Set(weeks)], activities: [...new Set(activities)], dropOff, pickUp };
}

export async function inviteOrJoin(parent: Parent, input: { code: string } | { area: string; email: string; extra?:string }) {
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    await upsertSaveUser(parent, db);
    let id: string | undefined;
    const params = [parent.id, SUMMER_YEAR];
    if ('code' in input) {
      const raw = input.code.trim().toLowerCase();
      const third = raw.startsWith('third-');
      const group = third || raw.startsWith('group-');
      const code = raw.replace(/^(third|group)-/,'');
      const assignment = third ? 'guest=$1, "guestCode"=NULL, "guestHash"=NULL'
        : 'partner=$1, invitation=NULL, recipient=NULL';
      const slot = third ? '"guestCode"::text=$3 AND "guestHash"=$4' : 'invitation::text=$3 AND recipient=$4';
      const { rows } = await db.query(`UPDATE "FamilyPlan" SET ${assignment}
        WHERE owner<>$1 AND season=$2 AND ${slot} AND ${trio}=$5
        AND partner IS DISTINCT FROM $1 AND guest IS DISTINCT FROM $1
        AND "createdAt" > now() - interval '7 days' RETURNING id`, [...params, code, recipient(code,parent.email),group]);
      id = rows[0]?.id;
    } else {
      const email = input.email.trim().toLowerCase();
      const extra = input.extra?.trim().toLowerCase();
      const valid = (value:string) => value!==parent.email.toLowerCase() && value.length<=254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);
      if (listedArea(input.area) && valid(email) && (!extra || (valid(extra) && extra!==email))) {
        const code = randomUUID(), third = randomUUID();
        const { rows } = await db.query(`INSERT INTO "FamilyPlan"(owner,season,area,invitation,recipient,"guestCode","guestHash")
          SELECT $1,$2,$3,$4,$5,$6,$7 WHERE (SELECT count(*) FROM "FamilyPlan" WHERE owner=$1 AND ${active}) < 10
          RETURNING id`, [...params,input.area,code,recipient(code,email),extra?third:null,extra?recipient(third,extra):null]);
        id = rows[0]?.id;
      }
    }
    await db.query(id ? 'COMMIT' : 'ROLLBACK');
    return id;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { db.release(); }
}

export async function changePlan(user: string, id: string, form: FormData) {
  const params = [user, SUMMER_YEAR, id];
  const plan = `SELECT id FROM "FamilyPlan" WHERE ${member} AND id::text=$3`;
  const action = form.get('action');
  const db = getPool();
  if (action === 'end' && form.get('confirm') === 'on') {
    return (await db.query(`DELETE FROM "FamilyPlan" WHERE ${member} AND id::text=$3`,params)).rowCount === 1;
  }
  if (action === 'preferences') {
    const choice = readChoice(form);
    if (!choice) return false;
    const requested = form.getAll('city');
    let cities:string[] = [];
    if (requested.length) {
      const owned = await db.query(`SELECT area FROM "FamilyPlan" WHERE id IN (${plan})`,params);
      const area = owned.rows[0]?.area;
      if (!area) return false;
      const selected = selectedValues(venueCities(await getDirectoryCamps(area)),requested);
      if (!selected) return false;
      cities = selected;
    }
    return (await db.query(`INSERT INTO "PlanChoice"(plan,member,weeks,activities,"dropOff","pickUp",cities)
      SELECT id,$1,$4,$5,$6,$7,$8 FROM (${plan}) p
      ON CONFLICT (plan,member) DO UPDATE SET weeks=EXCLUDED.weeks,activities=EXCLUDED.activities,
        "dropOff"=EXCLUDED."dropOff","pickUp"=EXCLUDED."pickUp",cities=EXCLUDED.cities`,
      [...params,choice.weeks,choice.activities,choice.dropOff,choice.pickUp,cities])).rowCount === 1;
  }
  const session = String(form.get('session') || '');
  if (action === 'clear') {
    return (await db.query(`DELETE FROM "PlanSession" WHERE plan IN (${plan}) AND member=$1 AND session=$4`,
      [...params,session])).rowCount === 1;
  }
  if (action !== 'attending' && action !== 'interested') return false;
  return (await db.query(`INSERT INTO "PlanSession"(plan,member,session,status)
    SELECT p.id,$1,s.id,$5 FROM "FamilyPlan" p JOIN "Camp" c ON (c."communitySlug"=p.area OR (p.area=$9 AND c."communitySlug"<>ALL($10::text[])))
    JOIN "CampSchedule" s ON s."campId"=c.id
    WHERE p.id IN (${plan}) AND s.id=$4 AND s."archivedAt" IS NULL AND ${PUBLIC_CAMP_SQL}
      AND s."startDate" <= $6::date AND coalesce(s."endDate",s."startDate") >= greatest($7::date,$8::date,s."startDate")
    ON CONFLICT (plan,member,session) DO UPDATE SET status=EXCLUDED.status`,
    [...params,session,action,SUMMER_WEEKS.at(-1)!.end,calendar[0],denverDate(),statewide,outsideColorado])).rowCount === 1;
}

export async function plansFor(user: string) {
  const { rows } = await getPool().query<Plan>(`SELECT ${projection}
    FROM "FamilyPlan" WHERE ${member} ORDER BY "createdAt" DESC`, [user,SUMMER_YEAR]);
  return rows;
}

export async function boardFor(user: string, id: string) {
  const params = [user,SUMMER_YEAR,id];
  const db = getPool();
  const { rows: [plan] } = await db.query<Plan>(`SELECT ${projection}
    FROM "FamilyPlan" WHERE ${member} AND id::text=$3`,params);
  if (!plan) return null;
  const [choices,picks,camps] = await Promise.all([
    db.query<Choice & { mine: boolean }>(`SELECT weeks,activities,cities,"dropOff","pickUp",member=$1 mine
      FROM "PlanChoice" WHERE plan IN (SELECT id FROM "FamilyPlan" WHERE ${member} AND id::text=$3)`,params),
    db.query<Pick>(`SELECT session,member=$1 mine,status
      FROM "PlanSession" WHERE plan IN (SELECT id FROM "FamilyPlan" WHERE ${member} AND id::text=$3)`,params),
    getDirectoryCamps(plan.area),
  ]);
  const mine = choices.rows.find(c => c.mine);
  const other = choices.rows.find(c => !c.mine);
  const others = choices.rows.filter(c=>!c.mine);
  const shared = plan.joined && choices.rows.length === (plan.trio?3:2)
    ? sharedSlots(calendar,choices.rows.map(c=>c.weeks)) : [];
  const sessions = matchSessions(camps, choices.rows, picks.rows, shared);
  const attendance = planOverview(mine?.weeks ?? [], sessions.filter(item => item.mine === 'attending'), {
    id: item => item.s.id,
    cost: item => item.estimate === null ? null : Math.round(item.estimate * 100),
    covers: (item, start) => item.weeks.includes(start),
    conflicts: (a,b) => mayConflict(a.s,b.s),
  });
  return { plan, cities:venueCities(camps), mine, other, others, shared, sessions, attendance };
}

export function matchSessions(camps: Camp[], choices: Choice[], picks: Pick[], shared: string[]) {
  const today = denverDate();
  const time = (t: string) => Number(t.slice(0,2))*60 + Number(t.slice(3));
  const attending = new Set(picks.filter(p => p.mine && p.status === 'attending').map(p => p.session));
  const bySession = new Map<string, Pick[]>();
  for (const pick of picks) {
    const group = bySession.get(pick.session) ?? [];
    group.push(pick);
    bySession.set(pick.session, group);
  }
  const booked = camps.flatMap(c => c.schedules.filter(s => attending.has(s.id)));
  return camps.flatMap(c => c.schedules.flatMap(s => {
    const end = s.endDate || s.startDate;
    if (end < today || !s.startDate) return [];
    const weeks = SUMMER_WEEKS.filter(w => w.start <= end && w.end >= s.startDate);
    if (!weeks.length) return [];
    const group = bySession.get(s.id) ?? [];
    const selected = weeks.some(w => choices.some(p => p.weeks.includes(w.start)));
    if (!group.length && !selected) return [];
    const common = weeks.some(w => shared.includes(w.start));
    const { start:startTime, end:endTime } = regularHours(s);
    const tags = c.categories?.length ? c.categories : [c.category];
    const activities = choices.every(p => !p.activities.length || tags.some(t => p.activities.includes(t)));
    const hours = choices.every(p => (!p.dropOff || (startTime !== null && startTime <= time(p.dropOff)))
      && (!p.pickUp || (endTime !== null && endTime >= time(p.pickUp))));
    const mine = group.find(p => p.mine)?.status;
    const other = group.find(p => !p.mine)?.status;
    const allWeeks = weeks.every(w => shared.includes(w.start));
    const unavailable = ['CLOSED','FULL','WAITLIST'].includes(c.registrationStatus);
    const conflict = booked.some(b => mayConflict(b,s));
    const city = venueCity(c);
    const location = choices.every(p => !p.cities?.length || p.cities.includes(city));
    const { fits, missing } = explainFit({
      city: !location && !city ? null : location,
      hours: !hours && (startTime === null || endTime === null) ? null : hours,
      weeks: allWeeks, activities, available: !unavailable, schedule: !conflict,
    });
    const reasons = [
      choices.some(p => p.cities?.length) && (location ? 'Matches city choices' : missing.includes('city') ? 'Venue unconfirmed' : 'Outside selected cities'),
      allWeeks ? 'All weeks in common' : common ? 'Some weeks outside shared dates' : 'No shared week',
      choices.some(p => p.activities.length) && (activities ? 'Matches activity choices' : 'Different activity'),
      choices.some(p => p.pickUp || p.dropOff) && (hours ? 'Covers requested hours'
        : missing.includes('hours') ? 'Hours unconfirmed' : 'Outside requested hours'),
      conflict && 'Possible overlap with your attendance',
      unavailable && 'Check registration with the provider',
    ].filter(Boolean).join(' · ');
    const estimate = sessionEstimate({ session: s, pricing: c.pricing ?? [] });
    return [{ estimate, weeks: weeks.map(w => w.start), marks:group.filter(p=>!p.mine).map(p=>p.status), name: c.name, slug: c.slug, communitySlug:c.communitySlug, city, age: c.ageGroups.map(a => a.label).join(', '), s, mine, other,
      fits, common, reasons, status: c.registrationStatus, rank: mine || other ? 10 : fits ? 9 : (common ? 4 : 0) + Number(location) + Number(activities) + Number(hours) - Number(conflict || unavailable) }];
  })).sort((a,b) => b.rank-a.rank || a.s.startDate.localeCompare(b.s.startDate) || a.name.localeCompare(b.name));
}
