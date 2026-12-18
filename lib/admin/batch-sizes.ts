// How many listings the daily refresh may read, and how many date searches it
// may run, in one day. One list for the settings form, the settings route and
// the planner.
//
// The daily refresh runs as a scheduled job with hours to finish, so the
// ceiling is not a time limit. It is what the queue needs: listings are read
// every 3 to 28 days depending on what is known about them, which for a few
// hundred listings comes to about 16 to 23 reads a day. Ten a day cannot keep
// up with that; 25 can. A typical read costs under two cents (AI usage).
export const BATCH_SIZES = [5, 10, 25] as const;

export const isBatchSize = (value: unknown): value is (typeof BATCH_SIZES)[number] =>
  BATCH_SIZES.some((size) => size === value);
