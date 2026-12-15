/**
 * A camp proposal with no reported confidence stores 0 as its ordering key.
 * Provider averages must leave those out (and say how many they averaged),
 * and provider pages must show "Not reported" rather than 0%.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { getPool as getProductionPool } from '@/lib/db';
import { getPendingProviderProposalQueue, getPendingProviderProposals, getProvider, getProviders, getProviderCrawlContext, getProviderCamps, getProviderPendingProposals } from '@/lib/admin/provider-repository';
import { formatReportedConfidence, reportedOverallConfidence } from '@/lib/admin/proposal-extraction-status';

import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

beforeAll(async () => { await assertTestDatabase(); });
afterEach(async () => {
  const pool = getTestPool();
  await pool.query(`TRUNCATE "Camp" RESTART IDENTITY CASCADE;`);
  await pool.query(`TRUNCATE "Provider" RESTART IDENTITY CASCADE;`);
});
afterAll(async () => { await closeTestPool(); await getProductionPool().end(); });

async function seedProvider(proposals: { overall: number; confidence?: number }[]): Promise<string> {
  const pool = getTestPool();
  const providerId = randomUUID();
  await pool.query(`INSERT INTO "Provider" (id, name, slug, domain, "communitySlug") VALUES ($1, $2, $3, $4, 'denver')`,
    [providerId, `Provider ${providerId.slice(0, 6)}`, `provider-${providerId}`, `${providerId}.example.test`]);
  for (const [i, proposal] of proposals.entries()) {
    const campId = randomUUID();
    await pool.query(`INSERT INTO "Camp" (id, slug, name, "campType", category, description, "websiteUrl", "providerId", "communitySlug")
      VALUES ($1, $2, 'Camp', 'SUMMER_DAY', 'SPORTS', '', 'https://example.test', $3, 'denver')`, [campId, `camp-${campId}`, providerId]);
    const diff = { old: 'a', new: `b${i}`, mode: 'update', ...(proposal.confidence === undefined ? {} : { confidence: proposal.confidence }) };
    await pool.query(`INSERT INTO "CampChangeProposal" ("campId", "sourceUrl", "proposedChanges", "overallConfidence", "extractionModel")
      VALUES ($1, 'https://example.test', $2::jsonb, $3, 'test')`, [campId, JSON.stringify({ city: diff }), proposal.overall]);
  }
  return providerId;
}

describe('provider confidence', () => {
  it('averages only proposals that reported a confidence, and counts them', async () => {
    const mixed = await seedProvider([{ overall: 0.8, confidence: 0.8 }, { overall: 0 }, { overall: 0.6, confidence: 0.6 }]);
    const unreported = await seedProvider([{ overall: 0 }, { overall: 0 }]);

    expect(await getProvider(mixed)).toMatchObject({ avgConfidence: 0.7, avgConfidenceCount: 2 });
    expect(await getProvider(unreported)).toMatchObject({ avgConfidence: null, avgConfidenceCount: 0 });
    const listed = new Map((await getProviders('denver')).map((provider) => [provider.id, provider]));
    expect(listed.get(mixed)).toMatchObject({ avgConfidence: 0.7, avgConfidenceCount: 2 });
    expect(listed.get(unreported)).toMatchObject({ avgConfidence: null, avgConfidenceCount: 0 });
  });

  it('shows an unreported provider proposal confidence as Not reported', () => {
    const providerProposal = { overallConfidence: 0, proposedChanges: { name: { old: 'A', new: 'B' } } as Record<string, unknown> };
    expect(formatReportedConfidence(reportedOverallConfidence(providerProposal))).toBe('Not reported');
    expect(formatReportedConfidence(reportedOverallConfidence({ overallConfidence: 0.42, proposedChanges: { name: { confidence: 0.42 } } }))).toBe('42%');
  });
});

it('counts only active website targets in the provider community and shows crawls without proposals', async () => {
  const provider = await seedProvider([]);
  const pool = getTestPool();
  await pool.query(`INSERT INTO "Camp" (slug, name, "campType", category, "websiteUrl", "providerId", "communitySlug", "archivedAt", "lastCrawledAt")
    VALUES ('local', 'Active', 'SUMMER_DAY', 'SPORTS', 'https://local.example', $1, 'denver', null, now()),
           ('old', 'Old', 'SUMMER_DAY', 'SPORTS', 'https://old.example', $1, 'denver', now(), null),
           ('offline', 'Offline', 'SUMMER_DAY', 'SPORTS', '', $1, 'denver', null, null),
           ('other', 'Other', 'SUMMER_DAY', 'SPORTS', 'https://other.example', $1, 'boulder', null, null)`, [provider]);
  const stats = await getProvider(provider);
  expect(stats).toMatchObject({ campCount: 3, crawlableCampCount: 1, pendingProposals: 0 });
  expect(stats?.lastCrawledAt).toBeTruthy();
  expect((await getProviderCrawlContext(provider)).campIds).toHaveLength(1);
  expect((await getProviderCamps(provider)).map(c => c.name)).toEqual(['Active', 'Offline']);
  expect(await getProviderPendingProposals(provider)).toEqual([]);
});

it('keeps provider queue positions and neighbors scoped and stable past 500 tied timestamps', async () => {
  const providerId = await seedProvider([]);
  const pool = getTestPool();
  await pool.query(`INSERT INTO "ProviderChangeProposal" (id,"providerId","sourceUrl","proposedChanges","createdAt")
    SELECT 'item-' || n, $1, 'https://example.test', '{}', now() FROM generate_series(1001, 1502) n`, [providerId]);
  const scope = { providerId, communitySlugs: ['denver'] };
  const result = await getPendingProviderProposals({ ...scope, limit: 2, offset: 500 });
  expect(result.proposals.map(p => p.id)).toEqual(['item-1501', 'item-1502']);
  const currentId = 'item-1501';
  expect(await getPendingProviderProposalQueue({ ...scope, currentId })).toEqual({
    position: 501, total: 502, previousId: 'item-1500', nextId: 'item-1502',
  });
  expect(await getPendingProviderProposalQueue({ currentId, communitySlugs: ['boulder'] })).toEqual({
    position: 0, total: 0, previousId: null, nextId: null,
  });
});
