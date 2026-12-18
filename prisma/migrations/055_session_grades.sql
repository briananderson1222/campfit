-- Who a session is for, when it differs from the rest of the camp: the
-- grades a provider lists beside one session's dates and price ("Session 1A,
-- Fall 2027 Grade 2nd - 6th"). Empty means the camp's age groups apply.
-- Grades use the CampAgeGroup scale: Pre-K is -1, kindergarten is 0.
ALTER TABLE "CampSchedule"
  ADD COLUMN IF NOT EXISTS "minGrade" integer CHECK ("minGrade" BETWEEN -1 AND 12),
  ADD COLUMN IF NOT EXISTS "maxGrade" integer CHECK ("maxGrade" BETWEEN -1 AND 12),
  ADD COLUMN IF NOT EXISTS "minAge" integer CHECK ("minAge" BETWEEN 0 AND 25),
  ADD COLUMN IF NOT EXISTS "maxAge" integer CHECK ("maxAge" BETWEEN 0 AND 25);
ALTER TABLE "CampSchedule"
  ADD CONSTRAINT "CampSchedule_grades_pair" CHECK (("minGrade" IS NULL) = ("maxGrade" IS NULL) AND ("minGrade" IS NULL OR "minGrade" <= "maxGrade")),
  ADD CONSTRAINT "CampSchedule_ages_pair" CHECK (("minAge" IS NULL) = ("maxAge" IS NULL) AND ("minAge" IS NULL OR "minAge" <= "maxAge"));
