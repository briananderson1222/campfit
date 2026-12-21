-- Category flags only: which kinds of staff facts a public page states.
-- No names, contact details, snippets or page text.
ALTER TABLE "CatalogPageCheck" ADD COLUMN IF NOT EXISTS staff text[] NOT NULL DEFAULT '{}'
  CONSTRAINT "CatalogPageCheck_staff_check"
  CHECK (staff <@ ARRAY['director','contact','ratio','qualifications']::text[]);
