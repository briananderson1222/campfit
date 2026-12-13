import { randomUUID } from 'node:crypto';
import { getPool } from '@/lib/db';
import { buildDiscoveryFieldSources, filterNewDiscoveries, type DiscoveredCampStub } from '@/lib/ingestion/llm-discovery';
import { parseDomain } from './onboarding-validation';
import { createProvider, findProviderByDomain } from './provider-repository';

interface ProgramListing {
  domain: string;
  name: string;
  url: string;
  communitySlug: string;
  existingProviderId?: string;
  stubs: DiscoveredCampStub[];
}

/** Only hold locks during the database write, after the network and extraction work. */
export async function storeDiscoveredPrograms({ domain, name, url, communitySlug, existingProviderId, stubs }: ProgramListing) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    // Two operators may submit the same listing before its provider exists.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`onboard:${domain}`]);
    const existing = existingProviderId ? null : await findProviderByDomain(domain, client);
    const providerCreated = !existingProviderId && !existing;
    const providerId = existingProviderId ?? existing?.id ?? (await createProvider({
      name, websiteUrl: url, crawlRootUrl: url, communitySlug,
    }, client)).id;

    // A provider can have several listing hosts. Serialize those imports too.
    const provider = await client.query(
      `SELECT id FROM "Provider" WHERE id = $1 AND "communitySlug" = $2 AND "archivedAt" IS NULL FOR UPDATE`,
      [providerId, communitySlug],
    );
    if (!provider.rowCount) {
      await client.query('ROLLBACK');
      return { error: 'Provider unavailable in this community.', status: 409 } as const;
    }

    const { rows } = await client.query<{ name: string; providerId: string | null; websiteUrl: string | null }>(
      `SELECT name, "providerId", "websiteUrl" FROM "Camp"
       WHERE "communitySlug" = $1 AND ("providerId" = $2 OR ("providerId" IS NULL AND "websiteUrl" IS NOT NULL))`,
      [communitySlug, providerId],
    );
    const names = rows.filter(row => row.providerId === providerId || parseDomain(row.websiteUrl) === domain).map(row => row.name);
    const newStubs = new Set(filterNewDiscoveries(stubs, names));
    const skippedNames = stubs.filter(stub => !newStubs.has(stub)).map(stub => stub.name);
    const createdNames: string[] = [];
    const newCampIds: string[] = [];
    for (const stub of newStubs) {
      const base = stub.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'camp';
      const slug = `${base}-${randomUUID().slice(0, 8)}`;
      const { rows: [camp] } = await client.query<{ id: string }>(
        `INSERT INTO "Camp" ("directoryStatus", city, name, slug, "websiteUrl", "communitySlug", "dataConfidence", "campType", category, "campTypes", "categories", "providerId", "fieldSources")
         VALUES ('DRAFT', '', $1, $2, $3, $4, 'PLACEHOLDER', 'SUMMER_DAY', 'OTHER', ARRAY['SUMMER_DAY'], ARRAY['OTHER'], $5, $6::jsonb)
         RETURNING id`,
        [stub.name, slug, stub.detailUrl ?? url, communitySlug, providerId, JSON.stringify(buildDiscoveryFieldSources(stub))],
      );
      newCampIds.push(camp.id);
      createdNames.push(stub.name);
    }
    await client.query('COMMIT');
    return {
      newCampIds,
      outcome: {
        providerId, providerCreated, discovered: stubs.length,
        created: createdNames.length, createdNames, skipped: skippedNames.length, skippedNames,
      },
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
