import { applyColoradoInventionRelease } from './colorado-invention-2027';
import { queueRemainingCommunityLeads } from './community-leads-2027';
import { applyCatalogReview } from './catalog-review-2027';
import { applyVenueRepairs } from './venue-repairs-2027';
import { applyProviderRepairs } from './provider-repairs-2027';
import { applyCommunityFollowUp, applyCommunityRelease, queueCommunityLeads } from './communities-2027';
import { applyColoradoRelease, applyFrontRangeRelease } from './colorado-2027';
// Apply the account and catalog migrations, even on installations with
// historical migrations applied by hand. Record it in the normal ledger.
import { runner } from 'node-pg-migrate';
import { createPool } from '../lib/db';
import { migrationPgConfig } from '../lib/db-config';
import { MIGRATIONS_DIR, MIGRATIONS_TABLE } from './db-migrations';

const pool = createPool(migrationPgConfig());
const client = await pool.connect();
try {
  for (const file of ['024_parent_invitations', '025_directory_follows', '026_private_plans', '027_family_planning', '028_denver_hours', '029_catalog_release', '030_shared_season', '031_listing_access', '032_plan_cities', '033_search_recovery', '034_crawl_budget', '035_source_decisions', '036_date_watch', '037_provider_feedback', '038_audience_settings', '039_merge_sessions', '040_session_booking', '041_provider_icons', '042_program_heading', '043_registration_season', '044_confirmed_registration_season', '045_link_intake', '046_listing_image_links', '047_review_kept', '048_camp_suggestions', '049_model_evals', '050_chat_evals', '051_eval_case_read', '052_chat_eval_reply', '053_chat_page_keys', '054_more_pages', '055_session_grades', '056_link_session_fees', '057_payment_terms', '058_page_checks', '059_browser_crawls', '060_registration_prep', '061_registration_events', '062_care_quotes', '063_provider_season', '064_household_planner', '065_session_availability', '066_provider_insights', '067_billing', '068_growth_activity', '069_site_feedback', '070_registration_campaign', '071_catalog_checks', '072_staff_signals', '073_parent_feedback', '074_planned_crawl_spend', '075_provider_contacts', '076_ad_settings', '077_staff_crawls', '078_agent_keys']) {
    await runner({
      dbClient: client, dir: MIGRATIONS_DIR, migrationsTable: MIGRATIONS_TABLE,
      direction: 'up', file, checkOrder: false, verbose: false,
    });
  }
  await client.query('SELECT "userId", "communitySlug", filters, seen FROM "DirectoryFollow" LIMIT 0');
  await client.query('SELECT "userId","campId",year,answer,tags,"attestedAt" FROM "ParentFeedback" LIMIT 0');
  await client.query('SELECT staff FROM "CatalogPageCheck" LIMIT 0');
  await client.query('SELECT beat FROM "StaffCrawl" LIMIT 0');
  await client.query('SELECT status,email,decision FROM "ProviderContactCheck" LIMIT 0; SELECT asked,closed FROM "ProviderAsk" LIMIT 0');
  await client.query('SELECT enabled,slot,version FROM "AdSettings" LIMIT 0');
  await client.query('SELECT hash,"userId",email,"endedAt" FROM "AgentKey" LIMIT 0');
  await client.query('SELECT code, "signingKey" FROM "ParentInvite" LIMIT 0');
  await client.query('SELECT "recipientId", "inviterId", "signupNonce", "qualifiedAt" FROM "ParentReferral" LIMIT 0');
  await client.query('SELECT "plannedCents","responseBudget","retryModel" FROM "CrawlSchedule" LIMIT 0');
  await client.query('SELECT cities FROM "PlanChoice" LIMIT 0');
  await client.query('SELECT "programHeading","registrationSeason","reviewKept","morePages","paymentTerms" FROM "Camp" LIMIT 0');
  await client.query('SELECT url, area, status, outcome, browser FROM "LinkIntake" LIMIT 0');
  await client.query('SELECT "summerStart", partial, days FROM "SchoolCalendar" LIMIT 0; SELECT "expiresOn", "pickupsResolved" FROM "PlannerHousehold" LIMIT 0; SELECT weekdays, calendar FROM "PlannerCamper" LIMIT 0; SELECT kind FROM "CareOverride" LIMIT 0; SELECT status, seen FROM "CamperAssignment" LIMIT 0');
  await client.query(`SELECT 'keep_assigned_selection'::regproc, 'household_assignment_owner'::regproc`);
  await client.query('SELECT "statusMap", "permissionRef", "timeZone" FROM "AvailabilitySource" LIMIT 0; SELECT outcome, origin FROM "AvailabilityObservation" LIMIT 0; SELECT token, "changedAt" FROM "SessionWatch" LIMIT 0');
  await client.query('SELECT "premiumFromBilling" FROM "User" LIMIT 0; SELECT status, "allowedPrice", "currentPeriodEnd", "activatedAt" FROM "BillingSubscription" LIMIT 0; SELECT "seasonEndsAt", "sessionId" FROM "BillingCheckout" LIMIT 0; SELECT status, "endsAt" FROM "BillingSeasonPass" LIMIT 0; SELECT "paidAt", "failedAt" FROM "BillingInvoice" LIMIT 0; SELECT outcome, "processedAt" FROM "BillingEvent" LIMIT 0; SELECT day, event, total FROM "GrowthActivity" LIMIT 0; SELECT "createdAt" FROM "ParentReferral" LIMIT 0');
  const protectedTables = ['AgentKey','StaffCrawl','AdSettings','ProviderContactCheck','ProviderAsk','ParentFeedback','CatalogPageCheck','RegistrationSignup','GrowthActivity','BillingSubscription','BillingCheckout','BillingSeasonPass','BillingInvoice','BillingEvent','AvailabilitySource','AvailabilitySourceCamp','AvailabilityBinding','AvailabilityRun','AvailabilityObservation','AvailabilityReopening','SessionAvailability','SessionWatch','SessionAlertDelivery','ProviderSeasonBatch','ProviderSeasonCamp','ProviderSeasonChange','ProviderAttestation','ListingReferralDaily','AreaDemandDaily','InsightCollectionDay','RegistrationEvent','RegistrationEventSession','RegistrationEventLog','RegistrationReminder','RegistrationDeliveryBatch','RegistrationDelivery','SchoolCalendar','PlannerHousehold','PlannerCamper','CareOverride','CamperAssignment','CareSheet','CareOption','FeeRule','CareRuleSession','CareSheetLog','RegistrationPrep','RegistrationPrepLog','ChatEvalCase','ChatEvalResult','EvalCase','EvalRun','EvalResult','ListingImageLink','ProviderIcon','SessionBooking','AudienceSettings','DateWatch','CampSourceDecision','ListingAccess','CampReport','CatalogRelease','SavedSession', 'WeeklyDigest', 'SessionHours', 'FamilyPlan', 'PlanChoice', 'PlanSession', 'PrivateRequest', 'PublicActivity'];
  const protectedResult = await client.query(`
    SELECT relname FROM pg_class
    WHERE relnamespace = current_schema()::regnamespace AND relname = ANY($1::text[]) AND relrowsecurity
  `, [protectedTables]);
  if (protectedResult.rowCount !== protectedTables.length) {
    throw new Error('Missing tables or row level security for private plans, messages and counts.');
  }
  const { rows } = await client.query(`
    SELECT rolname FROM pg_roles
    WHERE rolname IN ('anon','authenticated') AND EXISTS (
      SELECT FROM (VALUES ('"AgentKey"'), ('"StaffCrawl"'), ('"AdSettings"'), ('"ProviderContactCheck"'), ('"ProviderAsk"'), ('"ParentFeedback"'), ('"CatalogPageCheck"'), ('"RegistrationSignup"'), ('"GrowthActivity"'), ('"BillingSubscription"'), ('"BillingCheckout"'), ('"BillingSeasonPass"'), ('"BillingInvoice"'), ('"BillingEvent"'), ('"AvailabilitySource"'), ('"AvailabilitySourceCamp"'), ('"AvailabilityBinding"'), ('"AvailabilityRun"'), ('"AvailabilityObservation"'), ('"AvailabilityReopening"'), ('"SessionAvailability"'), ('"SessionWatch"'), ('"SessionAlertDelivery"'), ('"ProviderSeasonBatch"'), ('"ProviderSeasonCamp"'), ('"ProviderSeasonChange"'), ('"ProviderAttestation"'), ('"ListingReferralDaily"'), ('"AreaDemandDaily"'), ('"InsightCollectionDay"'), ('"RegistrationEvent"'), ('"RegistrationEventSession"'), ('"RegistrationEventLog"'), ('"RegistrationReminder"'), ('"RegistrationDeliveryBatch"'), ('"RegistrationDelivery"'), ('"SchoolCalendar"'), ('"PlannerHousehold"'), ('"PlannerCamper"'), ('"CareOverride"'), ('"CamperAssignment"'), ('"CareSheet"'), ('"CareOption"'), ('"FeeRule"'), ('"CareRuleSession"'), ('"CareSheetLog"'), ('"RegistrationPrep"'), ('"RegistrationPrepLog"'), ('"ChatEvalCase"'), ('"ChatEvalResult"'), ('"EvalCase"'), ('"EvalRun"'), ('"EvalResult"'), ('"ListingImageLink"'), ('"ProviderIcon"'), ('"SessionBooking"'), ('"AudienceSettings"'), ('"DateWatch"'), ('"CampSourceDecision"'), ('"ListingAccess"'), ('"CampReport"'), ('"CatalogRelease"'), ('"SavedSession"'), ('"WeeklyDigest"'), ('"SessionHours"'), ('"PublicActivity"'), ('"PrivateRequest"'), ('"FamilyPlan"'), ('"PlanChoice"'), ('"PlanSession"'), ('"DirectoryFollow"'), ('"ParentInvite"'), ('"ParentReferral"'), ('"SavedCamp"'), ('"User"')) t(name)
      WHERE has_table_privilege(rolname, t.name, 'SELECT,INSERT,UPDATE,DELETE')
    )
  `);
  if (rows.length) throw new Error('Direct access to private account tables must be disabled before release.');
  // A disconnect increments the version too. Never reconnect on a later deployment.
  const initialStream = process.env.CAMPFIT_INITIAL_GA4_STREAM;
  if (initialStream) {
    if (!/^G-[A-Z0-9]{10}$/.test(initialStream)) throw new Error('Invalid initial GA4 measurement ID');
    await client.query(`
      UPDATE "AudienceSettings" SET stream=$1, version=1, "changedAt"=now(), "changedBy"='deployment'
      WHERE singleton AND version=0 AND stream IS NULL
    `, [initialStream]);
  }
  await applyColoradoRelease(pool,client);
  await applyFrontRangeRelease(pool,client);
  await applyCommunityRelease(client);
  await applyCommunityFollowUp(client);
  await applyColoradoInventionRelease(client);
  await applyCatalogReview(client);
  console.log('provider repairs', JSON.stringify(await applyProviderRepairs(client)));
  // Sequential, one marker per batch: a repeated deployment logs already-applied.
  for (const { release, counts } of await applyVenueRepairs(client)) console.log('venue repairs', release, JSON.stringify(counts));
  await queueCommunityLeads(client);
  for (const result of await queueRemainingCommunityLeads(client)) {
    if (result.outcome === 'queued') console.log(result.communitySlug, 'new leads', result.queued.length, 'skipped', result.skipped.length, 'covered', result.covered.length);
  }
} finally {
  client.release();
  await pool.end();
}
