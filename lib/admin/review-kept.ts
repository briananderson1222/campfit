import type { CampChangeProposal } from './types';

type Db = { query: (text: string, values: unknown[]) => Promise<unknown> };

/**
 * Remember that a reviewer was shown a suggestion for these fields and kept
 * the listing's value, with the page text it was read from, so the same text
 * is not asked about again (decided-changes.ts). A proposal from a partial
 * read carries no fingerprint and is not remembered.
 */
export async function rememberKeptFields(
  client: Db,
  proposal: Pick<CampChangeProposal, 'campId' | 'rawExtraction'>,
  fields: readonly string[],
  reviewedAt: string,
): Promise<void> {
  const fingerprint = proposal.rawExtraction?.incomplete ? undefined : proposal.rawExtraction?.contentFingerprint;
  if (typeof fingerprint !== 'string' || !fingerprint || fields.length === 0) return;
  await client.query(
    `UPDATE "Camp" SET "reviewKept" = "reviewKept" || (
       SELECT jsonb_object_agg(field, $2::jsonb) FROM unnest($3::text[]) AS field)
     WHERE id = $1`,
    [proposal.campId, JSON.stringify({ at: reviewedAt, fingerprint }), [...new Set(fields)]],
  );
}

/** A field whose value has just changed is no longer the value the reviewer kept. */
export async function forgetKeptFields(client: Db, campId: string, fields: readonly string[]): Promise<void> {
  if (fields.length === 0) return;
  await client.query(`UPDATE "Camp" SET "reviewKept" = "reviewKept" - $2::text[] WHERE id = $1`, [campId, [...fields]]);
}
