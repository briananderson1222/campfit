-- Link each fee whose label names one current session to that session, the
-- way an approved crawl now does (lib/admin/fee-session.ts): "Session 1A ·
-- Standard" is Session 1A's fee. The label must start with the session's name
-- and " · "; the longest name wins, and a tie links nothing. Fees saved before
-- links existed stayed camp-wide, so the camp page listed them apart from the
-- sessions they belong to.
--
-- A camp is linked only when no session loses a price by it: some fee stays
-- camp-wide, or every current session gets one of its own. Verification lets a
-- session inherit the camp's price only while a camp-wide fee exists
-- (verification-authority.ts), so a linked-only camp needs a fee per session.
WITH candidate AS (
  SELECT p.id AS fee, p."campId", s.id AS session, length(btrim(s.label)) AS len
  FROM "CampPricing" p
  JOIN "CampSchedule" s ON s."campId" = p."campId" AND s."archivedAt" IS NULL
  WHERE p."scheduleId" IS NULL
    AND btrim(s.label) <> ''
    AND left(btrim(p.label), length(btrim(s.label)) + 3) = btrim(s.label) || ' · '
), longest AS (
  SELECT c.* FROM candidate c
  WHERE c.len = (SELECT max(o.len) FROM candidate o WHERE o.fee = c.fee)
), link AS (
  SELECT fee, "campId", min(session) AS session
  FROM longest GROUP BY fee, "campId" HAVING count(*) = 1
), safe AS (
  SELECT DISTINCT l."campId" FROM link l
  WHERE EXISTS (
      SELECT FROM "CampPricing" p
      WHERE p."campId" = l."campId" AND p."scheduleId" IS NULL
        AND NOT EXISTS (SELECT FROM link k WHERE k.fee = p.id))
    OR NOT EXISTS (
      SELECT FROM "CampSchedule" s
      WHERE s."campId" = l."campId" AND s."archivedAt" IS NULL
        AND NOT EXISTS (SELECT FROM "CampPricing" p WHERE p."scheduleId" = s.id)
        AND NOT EXISTS (SELECT FROM link k WHERE k.session = s.id))
)
UPDATE "CampPricing" p SET "scheduleId" = l.session
FROM link l
WHERE p.id = l.fee AND l."campId" IN (SELECT "campId" FROM safe);
