import type { Pool } from 'pg';
import { parseDomain, isValidHttpUrl, isProviderDomain } from '@/lib/admin/onboarding-validation';
import { writeChangeLogs } from '@/lib/admin/changelog-repository';
import { normalizeName } from './dedupe';

export async function matchCampProvider(
  pool: Pool,
  camp: {
    id: string;
    websiteUrl: string;
    communitySlug: string;
    providerId: string | null;
  },
): Promise<string | null> {
  const domain = parseDomain(camp.websiteUrl);
  if (camp.providerId || !isProviderDomain(domain) || !isValidHttpUrl(camp.websiteUrl)) return null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`onboard:${domain}`]);
    const { rows: providers } = await client.query(
      `SELECT id,name,"archivedAt","communitySlug" FROM "Provider" WHERE domain=$1 FOR SHARE`,
      [domain],
    );
    const {
      rows: [row],
    } = await client.query(
      `SELECT city,"organizationName" FROM "Camp" WHERE id=$1 AND "communitySlug"=$2 AND "websiteUrl"=$3
        AND "providerId" IS NULL AND "archivedAt" IS NULL FOR UPDATE`,
      [camp.id, camp.communitySlug, camp.websiteUrl],
    );
    let action = null;
    // A multi-city provider has one branch per community. Only the camp's own
    // community branch may claim it; another community's branch, or any row at
    // all on the domain, still stops a new suggestion (the global safeguard).
    const active = providers.filter((p) => !p.archivedAt && p.communitySlug === camp.communitySlug);
    if (row && active.length === 1) {
      const provider = active[0];
      await client.query('UPDATE "Camp" SET "providerId"=$1,"updatedAt"=now() WHERE id=$2', [
        provider.id,
        camp.id,
      ]);
      await writeChangeLogs(
        [
          {
            campId: camp.id,
            proposalId: null,
            fieldName: 'providerId',
            oldValue: null,
            newValue: provider.id,
            changedBy: 'crawler-domain-match',
            changeType: 'FIELD_POPULATED',
          },
        ],
        client,
      );
      action = `matched → ${provider.name}`;
    } else if (row && !providers.length) {
      const name = row.organizationName?.trim() || domain;
      const result = await client.query(
        `INSERT INTO "ProviderCandidate"
        (name,"normalizedName","websiteUrl",domain,city,"communitySlug","sourceKey","sourceLabel","retrievedAt")
        SELECT $1,$2,$3,$4,$5,$6,'camp-crawl','Unlinked camp website',now()
        WHERE NOT EXISTS (SELECT 1 FROM "ProviderCandidate" WHERE "communitySlug"=$6 AND
          (domain=$4 OR "normalizedName"=$2))`,
        [name, normalizeName(name), camp.websiteUrl, domain, row.city, camp.communitySlug],
      );
      if (result.rowCount) action = `suggested → ${name}`;
    }
    await client.query('COMMIT');
    return action;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
