-- 058_page_checks.sql — what CampFit's last reads of a camp's website found,
-- so the camp page can tell a family in plain words when CampFit last looked
-- and what it saw. Observations with dates, never a verification: none of
-- these changes "lastVerifiedAt", "dataConfidence" or any listed value.
--
-- "pageReachedAt": the last read that loaded the camp's main page.
-- "pageDownSince" / "pageDownUrl" / "pageDownChecks": the camp's main page
--   stopped loading (missing, a server error, no answer). The address is kept
--   so a page that staff have since replaced is never reported as down, and
--   the count lets one slow answer pass: a missing page counts two, anything
--   else one, and the camp page says so from two. A read that loads the page
--   clears all three.
-- "registrationSeen" / "registrationSeenAt": the registration status the
--   camp's own pages stated for this season in the last read that stated one,
--   recorded whether or not it matches the listing. A read of an unchanged
--   page renews the date.
ALTER TABLE "Camp" ADD COLUMN IF NOT EXISTS "pageReachedAt" TIMESTAMPTZ;
ALTER TABLE "Camp" ADD COLUMN IF NOT EXISTS "pageDownSince" TIMESTAMPTZ;
ALTER TABLE "Camp" ADD COLUMN IF NOT EXISTS "pageDownUrl" TEXT;
ALTER TABLE "Camp" ADD COLUMN IF NOT EXISTS "pageDownChecks" SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE "Camp" ADD COLUMN IF NOT EXISTS "registrationSeen" "RegistrationStatus";
ALTER TABLE "Camp" ADD COLUMN IF NOT EXISTS "registrationSeenAt" TIMESTAMPTZ;
