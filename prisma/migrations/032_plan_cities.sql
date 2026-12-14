-- Optional venue choices inherit the private plan's access controls.
ALTER TABLE "PlanChoice" ADD COLUMN cities text[] NOT NULL DEFAULT '{}';
