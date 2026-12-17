import { randomUUID } from 'node:crypto';
import { getPool } from '@/lib/db';
import { buildDiscoveryFieldSources, filterNewDiscoveries, type DiscoveredCampStub } from '@/lib/ingestion/llm-discovery';
import { parseDomain } from './onboarding-validation';
import { createProvider, findProviderByDomain } from './provider-repository';
import { linkKey } from './link-text';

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

    const { rows } = await client.query<{ id: string; name: string; providerId: string | null; websiteUrl: string | null }>(
      `SELECT id, name, "providerId", "websiteUrl" FROM "Camp"
       WHERE "communitySlug" = $1 AND ("providerId" = $2 OR ("providerId" IS NULL AND "websiteUrl" IS NOT NULL))`,
      [communitySlug, providerId],
    );
    // Archived and merged listings count too, so a draft staff turned down does not come back.
    const listed = rows.filter(row => row.providerId === providerId || parseDomain(row.websiteUrl) === domain);
    const newStubs = new Set(filterNewDiscoveries(stubs, listed.map(row => row.name)));
    // A camp read from its own page is already listed when a listing has that
    // page, whatever each is called. A shared listing page proves nothing.
    const pages = new Map<string, typeof listed>();
    for (const row of listed) {
      if (!row.websiteUrl) continue;
      const key = linkKey(row.websiteUrl);
      pages.set(key, [...(pages.get(key) ?? []), row]);
    }
    const ownPage = (stub: DiscoveredCampStub) => {
      const matches = pages.get(linkKey(stub.detailUrl ?? url)) ?? [];
      return (stub.detailUrl || stubs.length === 1) && matches.length === 1 ? matches[0] : undefined;
    };
    for (const stub of [...newStubs]) if (ownPage(stub)) newStubs.delete(stub);
    const skippedCamps = stubs.filter(stub => !newStubs.has(stub)).map(stub => {
      const match = ownPage(stub) ?? listed.find(row => filterNewDiscoveries([stub], [row.name]).length === 0);
      return { name: stub.name, ...(match ? { campId: match.id, listedAs: match.name } : {}) };
    });
    const skippedNames = skippedCamps.map(camp => camp.name);
    const createdNames: string[] = [];
    const createdCamps: { id: string; name: string; url: string }[] = [];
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
      createdCamps.push({ id: camp.id, name: stub.name, url: stub.detailUrl ?? url });
    }
    const { rows: [named] } = await client.query<{ name: string }>(`SELECT name FROM "Provider" WHERE id = $1`, [providerId]);
    await client.query('COMMIT');
    return {
      newCampIds,
      outcome: {
        providerId, providerName: named?.name ?? name, providerCreated, discovered: stubs.length,
        created: createdNames.length, createdNames, createdCamps,
        skipped: skippedNames.length, skippedNames, skippedCamps,
      },
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
