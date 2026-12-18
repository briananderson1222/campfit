-- A reviewer who keeps the listing's value for a field has answered the
-- question for the page text they were shown. Without a record of that, the
-- next read of the same text asks again, and the review queue never empties.
-- Per field: when it was kept, and the fingerprint of the page text the
-- declined suggestion was read from. A changed page asks again.
ALTER TABLE "Camp" ADD COLUMN "reviewKept" jsonb NOT NULL DEFAULT '{}'
  CHECK (jsonb_typeof("reviewKept") = 'object');
