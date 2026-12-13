-- Direct access is disabled. The application checks the verified account on
-- each request. Removing a participant deletes the shared plan for both.
CREATE TABLE "FamilyPlan" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  partner text REFERENCES "User"(id) ON DELETE CASCADE,
  area text NOT NULL,
  season int NOT NULL,
  invitation uuid UNIQUE DEFAULT gen_random_uuid(),
  recipient text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  CHECK (owner <> partner),
  CHECK ((partner IS NULL AND invitation IS NOT NULL AND recipient IS NOT NULL)
      OR (partner IS NOT NULL AND invitation IS NULL AND recipient IS NULL))
);
CREATE INDEX "FamilyPlan_owner" ON "FamilyPlan"(owner);
CREATE INDEX "FamilyPlan_partner" ON "FamilyPlan"(partner);
CREATE TABLE "PlanChoice" (
  plan uuid NOT NULL REFERENCES "FamilyPlan"(id) ON DELETE CASCADE,
  member text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  weeks text[] NOT NULL,
  activities text[] NOT NULL,
  "dropOff" text,
  "pickUp" text,
  PRIMARY KEY(plan,member)
);
CREATE TABLE "PlanSession" (
  plan uuid NOT NULL REFERENCES "FamilyPlan"(id) ON DELETE CASCADE,
  member text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  session text NOT NULL REFERENCES "CampSchedule"(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('interested','attending')),
  PRIMARY KEY(plan, member, session)
);
CREATE TABLE "PrivateRequest" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender text NOT NULL,
  email text NOT NULL,
  topic text NOT NULL CHECK (topic IN ('Privacy','Provider')),
  message text NOT NULL CHECK (length(message) BETWEEN 1 AND 4000),
  bucket bigint NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE(sender,bucket)
);
DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['FamilyPlan','PlanChoice','PlanSession','PrivateRequest'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',target);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC',target);
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN
      EXECUTE format('REVOKE ALL ON %I FROM anon',target);
    END IF;
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
      EXECUTE format('REVOKE ALL ON %I FROM authenticated',target);
    END IF;
  END LOOP;
END $$;

-- No per-visitor rows. The only dimensions are a day and a fixed event name.
CREATE TABLE "PublicActivity" (
  day date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Denver')::date,
  event text NOT NULL CHECK (event IN ('home','directory','detail','calendar','compare','provider_visit','calendar_export','open_filters')),
  total bigint NOT NULL DEFAULT 1,
  PRIMARY KEY (day,event)
);
ALTER TABLE "PublicActivity" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "PublicActivity" FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON "PublicActivity" FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON "PublicActivity" FROM authenticated;
  END IF;
END $$;
