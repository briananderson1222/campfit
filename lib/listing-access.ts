import { missingDetails, describeDetails, type detailAnswers } from './provider-details';
import { getPool } from './db';
import { lockCampClaims } from './admin/unreviewed-change';
import { PUBLIC_CAMP_SQL } from './public-camp';
import { upsertSaveUser } from './save-repository';
import type { AdminAccess } from './admin/access';

import { active, sameListing } from './listing-scope';
import { providerHost, domainMatches } from './provider';
import { providerProposal, type ProposalRow } from './provider-proposals';

const ownListing = `LEFT JOIN "ListingAccess" a ON a.camp=c.id AND a.member=$1 AND a.email=$2 AND ${active} AND ${sameListing}`;
const pendingUpdate = `EXISTS (SELECT FROM "CampReport" r WHERE r."listingAccess"=a.id AND r.status='PENDING'
  AND NOT r."recrawlRequest" AND r."providerProposal" IS NULL)`;
const recrawlHeld = `EXISTS (SELECT FROM "CampReport" r WHERE r."campId"=c.id AND r."recrawlRequest"
  AND (r.status='PENDING' OR r."createdAt">now()-interval '7 days'))`;

export async function providerListings(member: string, email: string) {
  const { rows } = await getPool().query<{
    id: string;
    name: string;
    organization: string | null;
    city: string | null;
    site: string;
    approved: boolean;
    requested: boolean;
    pending: boolean;
  }>(
    `
    SELECT c.id,c.name,c."organizationName" AS organization,c.city,c."websiteUrl" AS site,
      a.approved IS NOT NULL AS approved,a.requested IS NOT NULL AS requested,${pendingUpdate} AS pending
    FROM "Camp" c ${ownListing} WHERE c."websiteUrl" ~* '^https?://' AND ${PUBLIC_CAMP_SQL} ORDER BY c.name,c.id`,
    [member, email],
  );
  return rows.map(({ site, ...row }) => ({
    ...row,
    host: providerHost(site),
    match: domainMatches(email, site),
  }));
}

const visibleProposal = `p.status='PENDING' AND p."sourceUrl"=c."websiteUrl" AND p."crawlRunId" IS NOT NULL
  AND COALESCE(p."rawExtraction"->>'source','')<>'admin-assistant' AND p."extractionModel" NOT LIKE 'staff-investigation:%' AND p."extractionModel"<>'admin-assistant'`;

// A provider owns a camp in its own community; only public programs with a website can be simulated.
const ownedPreview = `JOIN "Provider" owner ON owner.id=c."providerId" AND owner."communitySlug"=c."communitySlug"
  WHERE c."websiteUrl" ~* '^https?://' AND ${PUBLIC_CAMP_SQL}`;

/** The provider whose preview opens this camp, or null when the preview could not show it. */
export async function previewProviderFor(admin: AdminAccess, campId: string) {
  if (!admin.isAdmin) return null;
  const {
    rows: [row],
  } = await getPool().query<{ id: string }>(
    `SELECT owner.id FROM "Camp" c ${ownedPreview} AND c.id=$1 AND owner."archivedAt" IS NULL`,
    [campId],
  );
  return row?.id ?? null;
}

// Simulate an access state without reading a representative's account, grants, or feedback.
// Only public programs belonging to the selected provider can be simulated as approved.
export async function providerPreview(
  admin: AdminAccess,
  providerId: string,
  state: 'new' | 'pending' | 'approved',
  camp?: string,
) {
  if (!admin.isAdmin) return null;
  const db = getPool();
  const {
    rows: [provider],
  } = await db.query<{ name: string; community: string; domain: string | null; website: string | null }>(
    `
    SELECT name,"communitySlug" AS community,domain,"websiteUrl" AS website FROM "Provider" WHERE id=$1 AND "archivedAt" IS NULL`,
    [providerId],
  );
  if (!provider) return null;
  const domain = providerHost('https://' + (provider.domain || '')) || providerHost(provider.website || '');
  const email = domain ? 'preview@' + domain : '';
  const owned = `${ownedPreview} AND owner.id=$1`;
  const { rows } = await db.query<{
    id: string;
    name: string;
    city: string | null;
    organization: string | null;
    site: string;
    held: boolean;
  }>(
    `
    SELECT c.id,c.name,c.city,c."organizationName" AS organization,c."websiteUrl" AS site,${recrawlHeld} AS held
    FROM "Camp" c ${owned} ORDER BY c.name,c.id`,
    [providerId],
  );
  const approved = state === 'approved';
  const requested = state !== 'new';
  const listings = rows.map(({ site, id, name, city, organization }) => ({
    id,
    name,
    city,
    organization,
    host: providerHost(site),
    match: domainMatches(email, site),
    approved,
    requested,
    pending: false,
  }));
  const row = rows.find((item) => item.id === camp);
  if (camp !== undefined && !row) return null;
  const proposals =
    row && approved
      ? (
          await db.query<ProposalRow>(
            `
    SELECT p.id,p."proposedChanges",p."appliedFields",false AS sent FROM "CampChangeProposal" p
    JOIN "Camp" c ON c.id=p."campId" ${owned} AND c.id=$2 AND c."websiteUrl"=$3 AND ${visibleProposal}
    ORDER BY p."createdAt" DESC`,
            [providerId, row.id, row.site],
          )
        ).rows
      : [];
  return {
    name: provider.name,
    community: provider.community,
    listings,
    listing: row && {
      name: row.name,
      website: row.site,
      approved,
      requested,
      pending: false,
      held: row.held,
      details: approved ? await missingDetails(db, row.id) : null,
      match: domainMatches(email, row.site),
      proposals: proposals.map(providerProposal).filter((p) => p !== null),
    },
  };
}

const proposalSql = `SELECT p.id,p."proposedChanges",p."appliedFields",
  EXISTS (SELECT FROM "CampReport" r WHERE r."providerProposal"=p.id AND r."listingAccess"=a.id AND r.status='PENDING') AS sent
  FROM "CampChangeProposal" p JOIN "Camp" c ON c.id=p."campId" JOIN "ListingAccess" a ON a.camp=c.id
  WHERE a.member=$1 AND a.email=$2 AND c.id=$3 AND a.approved IS NOT NULL AND ${active} AND ${sameListing}
  AND ${visibleProposal}`;

export async function listingFor(camp: string, member: string, email: string) {
  const params = [member, email, camp];
  const {
    rows: [listing],
  } = await getPool().query<{
    name: string;
    website: string;
    approved: Date | null;
    requested: Date | null;
    pending: boolean;
    held: boolean;
  }>(
    `
    SELECT c.name,c."websiteUrl" AS website,a.approved,a.requested,${pendingUpdate} AS pending,
      (a.approved IS NOT NULL AND ${recrawlHeld}) AS held FROM "Camp" c ${ownListing}
    WHERE c.id=$3 AND c."websiteUrl" ~* '^https?://' AND ${PUBLIC_CAMP_SQL}`,
    params,
  );
  if (!listing) return null;
  const proposals = listing.approved
    ? (await getPool().query<ProposalRow>(proposalSql + ' ORDER BY p."createdAt" DESC', params)).rows
    : [];
  return {
    ...listing,
    details: listing.approved ? await missingDetails(getPool(), camp) : null,
    proposals: proposals.map(providerProposal).filter((p) => p !== null),
  };
}

export async function requestListing(camp: string, account: { id: string; email: string; name: string }) {
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    await upsertSaveUser(account, db);
    const params = [camp, account.id, account.email];
    await db.query(
      `UPDATE "ListingAccess" a SET closed=now(),email=NULL,"closedBy"='expired'
      FROM "Camp" c WHERE c.id=$1 AND a.camp=c.id AND a.member=$2 AND a.closed IS NULL
      AND (${active} AND ${sameListing} AND a.email=$3) IS NOT TRUE`,
      params,
    );
    const result = await db.query(
      `INSERT INTO "ListingAccess"(camp,member,email,website,provider,area)
      SELECT c.id,$2,$3,c."websiteUrl",c."providerId",c."communitySlug" FROM "Camp" c
      WHERE c.id=$1 AND ${PUBLIC_CAMP_SQL} AND c."websiteUrl" ~* '^https?://'
        AND (SELECT count(*) FROM "ListingAccess" WHERE member=$2 AND requested>now()-interval '1 day')<5
        AND NOT EXISTS(SELECT FROM "ListingAccess" WHERE member=$2 AND camp=$1 AND closed>now()-interval '24 hours' AND "closedBy"<>'expired')
      ON CONFLICT DO NOTHING`,
      params,
    );
    await db.query('COMMIT');
    return result.rowCount === 1;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}

export async function listingRequests(admin: AdminAccess) {
  if (!admin.isAdmin) return [];
  return (
    await getPool().query<{
      id: string;
      email: string;
      name: string;
      website: string;
      approved: Date | null;
      area: string;
    }>(`
    SELECT a.id,a.email,c.name,a.website,a.approved,a.area FROM "ListingAccess" a JOIN "Camp" c ON c.id=a.camp
    WHERE ${active} ORDER BY a.approved NULLS FIRST,a.requested`)
  ).rows;
}

export function sourcePage(input: string, website: string) {
  try {
    const source = new URL(input),
      site = new URL(website);
    if (
      source.protocol !== 'https:' ||
      source.host !== site.host ||
      source.username ||
      source.password ||
      source.search ||
      source.hash ||
      source.href.length > 1000
    )
      return null;
    return source.href;
  } catch {
    return null;
  }
}

export async function decideListing(admin: AdminAccess, id: string, decision: string, source: string) {
  if (!admin.isAdmin) return false;
  const db = getPool();
  if (decision === 'close')
    return (
      (
        await db.query(
          `UPDATE "ListingAccess" SET closed=now(),email=NULL,"closedBy"=$2
    WHERE id::text=$1 AND closed IS NULL`,
          [id, admin.userId],
        )
      ).rowCount === 1
    );
  if (decision !== 'approve') return false;
  const {
    rows: [record],
  } = await db.query('SELECT website FROM "ListingAccess" WHERE id::text=$1', [id]);
  const evidence = record && sourcePage(source, record.website);
  if (!evidence) return false;
  return (
    (
      await db.query(
        `UPDATE "ListingAccess" a SET approved=now(),reviewer=$2,evidence=$3
    FROM "Camp" c WHERE a.id::text=$1 AND a.member<>$2 AND lower(a.email)<>lower($4) AND a.camp=c.id
    AND a.approved IS NULL AND ${active} AND ${sameListing}`,
        [id, admin.userId, evidence, admin.email],
      )
    ).rowCount === 1
  );
}

type Submission =
  | { kind: 'update' }
  | { kind: 'missing'; version: string; answers: ReturnType<typeof detailAnswers> }
  | { kind: 'recrawl' }
  | { kind: 'feedback'; proposal: string; version: string; verdict: string };
export async function suggestChange(
  camp: string,
  member: string,
  email: string,
  detail: string,
  source: string,
  submission: Submission = { kind: 'update' },
) {
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    // Serialize proposal feedback with refresh, retirement and staff edits before any row lock.
    if (submission.kind === 'feedback' || submission.kind === 'missing') await lockCampClaims(db, camp);
    const reject = async () => {
      await db.query('ROLLBACK');
      return false;
    };
    // Serialize requests by camp, including two different representatives.
    const {
      rows: [record],
    } = await db.query(
      `SELECT a.id,a.website FROM "ListingAccess" a JOIN "Camp" c ON c.id=a.camp
      WHERE a.camp=$1 AND a.member=$2 AND a.email=$3 AND ${sameListing} AND ${active}
      AND a.approved IS NOT NULL FOR UPDATE OF a,c`,
      [camp, member, email],
    );
    if (!record || detail.length > 900 || detail.includes('\0')) return await reject();
    const recrawl = submission.kind === 'recrawl';
    let proposal: string | null = null;
    let description = detail.trim();
    if (recrawl) {
      if (description.length < 10) return await reject();
      const busy = await db.query(`SELECT FROM "Camp" c WHERE c.id=$1 AND ${recrawlHeld}`, [camp]);
      if (busy.rowCount) return await reject();
      description = 'Website recheck requested. No crawl has started.\n' + description;
    } else if (submission.kind === 'feedback') {
      if (
        !['Looks accurate', 'Needs a correction', 'Unsure'].includes(submission.verdict) ||
        (submission.verdict !== 'Looks accurate' && description.length < 10)
      )
        return await reject();
      const {
        rows: [row],
      } = await db.query<ProposalRow>(proposalSql + ' AND p.id=$4 FOR UPDATE OF p', [
        member,
        email,
        camp,
        submission.proposal,
      ]);
      const preview = row && providerProposal(row);
      if (!preview || preview.sent || preview.version !== submission.version) return await reject();
      proposal = preview.id;
      description = `Provider feedback · ${submission.verdict}\n${description}`.trim();
    } else {
      const evidence = sourcePage(source, record.website);
      if (!evidence) return await reject();
      if (submission.kind === 'missing') {
        const additions = describeDetails(
          await missingDetails(db, camp),
          submission.version,
          submission.answers,
        );
        if (!additions) return await reject();
        description = [additions, description].filter(Boolean).join('\n');
      } else if (submission.kind !== 'update' || description.length < 10) return await reject();
      description += '\nSource ' + evidence;
    }
    const result = await db.query(
      `INSERT INTO "CampReport" ("campId",type,description,"listingAccess","providerProposal","recrawlRequest")
      SELECT $1,$2,$3,$4,$5,$6 WHERE NOT EXISTS(SELECT FROM "CampReport"
        WHERE "listingAccess"=$4 AND "providerProposal" IS NOT DISTINCT FROM $5 AND "recrawlRequest"=$6
        AND (status='PENDING' OR "createdAt">now()-interval '10 minutes'))`,
      [
        camp,
        recrawl || proposal ? 'OTHER' : submission.kind === 'missing' ? 'MISSING_INFO' : 'WRONG_INFO',
        description,
        record.id,
        proposal,
        recrawl,
      ],
    );
    await db.query('COMMIT');
    return result.rowCount === 1;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}
