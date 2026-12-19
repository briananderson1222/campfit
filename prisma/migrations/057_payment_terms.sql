-- How a family pays for a camp, as the provider states it: a deposit due at
-- registration, whether it is refundable, and when the balance is due ("A
-- $350 non-refundable deposit per camper, per session. The balance is due in
-- full by April 1, 2027."). Fees themselves stay in CampPricing; a deposit is
-- not a price.
ALTER TABLE "Camp" ADD COLUMN IF NOT EXISTS "paymentTerms" text;
