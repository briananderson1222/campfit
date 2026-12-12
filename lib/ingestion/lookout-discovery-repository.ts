import { createHash } from 'node:crypto';
import { parseDomain } from '@/lib/admin/onboarding-validation';
import type { Pool, PoolClient } from 'pg';
import { filterNewDiscoveries } from './llm-discovery';
import type { DiscoveryPlaceholderInsert, DiscoveryPlaceholderRepository } from './lookout-discovery';
import { slugify } from './slug';

export interface DiscoveryAssociation {
  providerId: string | null;
  communitySlug: string;
  city: string | null;
}

/**
 * D1 repository for Lookout new-entity delivery. The transaction-level
 * advisory lock makes the canonical-name reread and insert one serializable
 * unit across concurrent crawl workers; the stable slug is a second durable
 * idempotency key for redelivery.
 */
export function createDiscoveryPlaceholderRepository(
  pool: Pool,
  association: DiscoveryAssociation,
): DiscoveryPlaceholderRepository {
  return {
    async insertIfNew(input: DiscoveryPlaceholderInsert): Promise<boolean> {
      return Boolean(await insertDiscoveryDraft(pool, association, input));
    },
    async recordObservationAndInsert(inputs, commitObservation) {
      const client = await pool.connect();
      let databaseCommitted = false;
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['campfit:lookout-discovery']);
        const canonicalNames = await discoveryNames(client, association, inputs[0]?.stub.sourceUrl);
        let inserted = 0;
        let ignored = 0;
        for (const input of inputs) {
          if (filterNewDiscoveries([input.stub], canonicalNames).length === 0) {
            ignored++;
            continue;
          }
          if (await insertPlaceholder(client, input, association)) {
            inserted++;
            canonicalNames.push(input.stub.name);
          } else ignored++;
        }
        await client.query('COMMIT');
        databaseCommitted = true;
        // DB first is intentional: inserts are idempotent, so an observation
        // failure is recovered by redelivery (DB no-op, observation catches
        // up). Advancing the append-only observation before COMMIT cannot be
        // compensated safely when the database commit fails.
        await commitObservation();
        return { inserted, ignored };
      } catch (error) {
        if (!databaseCommitted) await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

async function discoveryNames(client: PoolClient, association: DiscoveryAssociation, url?: string) {
  const { providerId, communitySlug } = association;
  if (
    providerId &&
    !(
      await client.query(
        'SELECT id FROM "Provider" WHERE id=$1 AND "communitySlug"=$2 AND "archivedAt" IS NULL FOR SHARE',
        [providerId, communitySlug],
      )
    ).rowCount
  ) {
    throw new Error('Discovery provider is unavailable in this community.');
  }
  const domain = parseDomain(url);
  const { rows } = await client.query(
    `SELECT name, "providerId", "websiteUrl", "sourceUrl" FROM "Camp"
    WHERE "communitySlug"=$1 AND ("providerId"=$2 OR "providerId" IS NULL OR $2 IS NULL)`,
    [communitySlug, providerId],
  );
  // Keep declined names in scope so another run cannot silently revive them.
  return rows
    .filter(
      (r) =>
        (providerId && r.providerId === providerId) ||
        (domain && [r.websiteUrl, r.sourceUrl].some((url) => parseDomain(url) === domain)),
    )
    .map((r) => r.name);
}
export async function insertDiscoveryDraft(
  pool: Pool,
  association: DiscoveryAssociation,
  input: DiscoveryPlaceholderInsert,
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['campfit:lookout-discovery']);
    const names = await discoveryNames(client, association, input.stub.sourceUrl);
    const result = filterNewDiscoveries([input.stub], names).length
      ? await insertPlaceholder(client, input, association)
      : null;
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function insertPlaceholder(
  client: PoolClient,
  input: DiscoveryPlaceholderInsert,
  association: DiscoveryAssociation,
) {
  const sourceUrl = input.stub.detailUrl ?? input.stub.sourceUrl;
  const key = JSON.stringify([
    association.communitySlug,
    association.providerId || parseDomain(input.stub.sourceUrl),
  ]);
  const slug =
    (slugify(input.stub.name) || 'discovered-camp') +
    '-' +
    createHash('sha256').update(key).digest('hex').slice(0, 12);
  const result = await client.query(
    `INSERT INTO "Camp" ("directoryStatus",
       name, slug, "websiteUrl", "communitySlug", city, "dataConfidence",
       "campType", category, "campTypes", categories, "providerId", "fieldSources", "sourceUrl", "sourceType"
     ) VALUES ('DRAFT',
       $1, $2, $3, $4, $5, 'PLACEHOLDER', 'SUMMER_DAY', 'OTHER',
       ARRAY['SUMMER_DAY'], ARRAY['OTHER'], $6, $7::jsonb, $8, 'SCRAPER'
     )
     ON CONFLICT (slug) DO NOTHING
     RETURNING id,name,slug,"websiteUrl","communitySlug",city,"fieldSources"`,
    [
      input.stub.name,
      slug,
      sourceUrl,
      association.communitySlug,
      association.city ?? '',
      association.providerId,
      JSON.stringify(input.fieldSources),
      input.stub.sourceUrl,
    ],
  );
  return result.rows[0] ?? null;
}
