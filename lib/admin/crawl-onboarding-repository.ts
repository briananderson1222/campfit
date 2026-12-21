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
/**
 * What kind of camp a new draft is. A draft is a summer day camp until its
 * page says otherwise, but one named for a school break is taken at its word:
 * the first crawl checks the page against the listing's kind, and would
 * refuse "Winter Break Camp" as another program's page.
 */
export function draftCampType(name: string): 'SUMMER_DAY' | 'WINTER_BREAK' | 'SCHOOL_BREAK' {
  const text = name.toLowerCase().replace(/[’']/g, '');
  if (/\bsummer\b/.test(text)) return 'SUMMER_DAY';
  if (/\bwinter (?:break|camps?)\b/.test(text)) return 'WINTER_BREAK';
  if (/\b(?:spring|fall|autumn|holiday|school) break\b|\bschools out\b/.test(text)) return 'SCHOOL_BREAK';
  return 'SUMMER_DAY';
}

export async function storeDiscoveredPrograms({ domain, name, url, communitySlug, existingProviderId, stubs }: ProgramListing) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    // Two operators may submit the same listing before its provider exists.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`onboard:${domain}`]);
    // This community's own branch of a multi-city provider. A domain that
    // only another community's provider uses is never linked or copied here.
    const existing = existingProviderId ? null : await findProviderByDomain(domain, client, { communitySlug });
    if (existing && existing.communitySlug !== communitySlug) {
      await client.query('ROLLBACK');
      return { error: 'This site belongs to a provider in another community. An administrator can add a branch for this community first.', status: 409 } as const;
    }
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
    // A camp is already listed when a listing has its name, near enough. A
    // camp the page links to a page of its own is not the listing that has a
    // different page of its own, however alike the two are named: a provider's
    // baseball camp is not its basketball camp.
    const sameCamp = (stub: DiscoveredCampStub, row: (typeof listed)[number]) =>
      filterNewDiscoveries([stub], [row.name]).length === 0 &&
      !(stub.detailUrl && row.websiteUrl && linkKey(row.websiteUrl) !== linkKey(stub.detailUrl) && linkKey(row.websiteUrl) !== linkKey(url));
    const newStubs = new Set(stubs.filter(stub => !listed.some(row => sameCamp(stub, row))));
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
      const match = ownPage(stub) ?? listed.find(row => sameCamp(stub, row));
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
         VALUES ('DRAFT', '', $1, $2, $3, $4, 'PLACEHOLDER', $7::"CampType", 'OTHER', ARRAY[$7::text], ARRAY['OTHER'], $5, $6::jsonb)
         RETURNING id`,
        [stub.name, slug, stub.detailUrl ?? url, communitySlug, providerId, JSON.stringify(buildDiscoveryFieldSources(stub)), draftCampType(stub.name)],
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
