/**
 * traverse-schema.ts — the PER-ITEM schema-directed extraction target for
 * CampFit's ingestion pipeline, expressed as @kontourai/traverse
 * `TargetFieldSchema[]`.
 *
 * FULL CUTOVER (owner directive, 2026-07): this replaces the Slice-1b/2b
 * single-entity schema (one page-level record per source). Every field is
 * now nested under a top-level `items[]` array — `items[].name`,
 * `items[].ageGroups[].minAge`, `items[].schedules[].startDate`, etc. — so a
 * listing page with multiple camps/courses extracts as multiple per-camp
 * records instead of collapsing into one page-level record.
 *
 * This is what closes the structural gap the slice-2b adjudication flagged
 * (docs/traverse-adjudication-2026-07.md): ALL FOUR "ambiguous" verdicts
 * traced to the single-entity schema forcing the model to either pick one
 * item's fields (losing the others) or compose a field across multiple
 * items ("cross-band stitching" — e.g. Denver's age range 5–17 pulled minAge
 * from one age band and maxAge from an unrelated one). Traverse 0.4.0 makes
 * this schema-shape possible: when a provider emits an indexed source path
 * against a declared array field (e.g. `"items[2].ageGroups[0].minAge"`
 * against the declared `"items[].ageGroups[].minAge"`), `extract()`
 * normalizes it — rewriting `fieldPath` to the declared form and recording
 * the stripped indices on `ExtractionProposal.pathIndices` (outermost-first:
 * `[2, 0]` here) — instead of dropping it. `lib/ingestion/traverse-item-grouping.ts`
 * consumes `pathIndices[0]` to regroup proposals back into one record per
 * source item, and `pathIndices[1]` to keep a given age band's / schedule's /
 * price row's own fields together (killing cross-band stitching: a camp's
 * ages/dates/price come ONLY from its own item + sub-item group, never a
 * different one). See docs/adr/0003-indexed-path-normalization.md upstream.
 *
 * FIELD-SCHEMA PARITY (traverse-recrawl-cutover, 2026-07, AC5): the schema
 * below now covers the full legacy scalar set `lib/ingestion/llm-provider.ts`'s
 * retired `buildPrompt` used to request (see `lib/ingestion/diff-engine.ts:9-14`'s
 * `SCALAR_FIELDS` — the authoritative legacy field list this schema is kept in
 * sync with) plus `campTypes`/`categories` as per-item ENUM-ARRAY families
 * (`lib/ingestion/diff-engine.ts:18`'s `ENUM_ARRAY_FIELDS`) — distinct from the
 * `ageGroups`/`schedules`/`pricing` nested-ROW families below: these are lists
 * of enum strings on one item, not row objects with multiple sub-fields.
 * Before this cutover pass: 9 scalars / 0 enum-arrays. After: 19 scalars / 2
 * enum-arrays (the 10 added scalars are called out individually below).
 * `socialLinks` has since moved from an `object` leaf to `socialLinks[]` rows
 * (see `SOCIAL_PLATFORM_VALUES`): every target here is a scalar leaf, which is
 * the only shape the structured-output schema can express.
 *
 * Traverse itself defines zero field names (its own ADR 0001, referenced
 * above) — every path/enum here is caller-owned, so this is additive schema
 * authoring, not a traverse package change.
 */

import type { TargetFieldSchema } from "@kontourai/traverse";
import type { CampCategory, CampType, PricingUnit, RegistrationStatus } from "@/lib/types";

// Kept in sync with lib/types.ts — surfaced to the provider so it proposes
// only valid enum members rather than free text we'd have to reject downstream.
const CAMP_CATEGORY_VALUES: CampCategory[] = [
  "SPORTS", "ARTS", "STEM", "NATURE", "ACADEMIC",
  "MUSIC", "THEATER", "COOKING", "MULTI_ACTIVITY", "OTHER",
];

const CAMP_TYPE_VALUES: CampType[] = [
  "SUMMER_DAY", "SLEEPAWAY", "FAMILY", "VIRTUAL", "WINTER_BREAK", "SCHOOL_BREAK",
];

const REGISTRATION_STATUS_VALUES: RegistrationStatus[] = [
  "OPEN", "FULL", "WAITLIST", "CLOSED", "COMING_SOON", "UNKNOWN",
];

/** Every `PricingUnit`. Also the allow-list traverse-item-grouping.ts parses a proposed unit against. */
export const PRICING_UNIT_VALUES: readonly PricingUnit[] = [
  "PER_WEEK", "PER_SESSION", "PER_DAY", "FLAT", "PER_CAMP",
];

/**
 * Platforms a `socialLinks[]` entry may name. `Camp.socialLinks` is stored as
 * one `{ platform: url }` object; it is extracted as rows of two scalar leaves
 * (`platform`, `url`) because Traverse's structured-output schema carries
 * scalar proposal values only and refuses an `object` or `array` target
 * (`buildRelayExtractionSchema`). traverse-item-grouping.ts folds the rows
 * back into the stored object, and every link keeps its own cited excerpt.
 */
export const SOCIAL_PLATFORM_VALUES = [
  "instagram", "facebook", "x", "twitter", "tiktok", "youtube", "linkedin", "pinterest", "threads",
] as const;

/**
 * The per-item camp/program listing schema. Every path is scoped under
 * `items[]` — one array entry per distinct camp/course/program the page
 * lists, however many that is (one, few, or dozens). Scoped to the fields
 * the cutover brief calls out (name, dates, price, ages, location,
 * registration URL) plus the full set of scalars the legacy
 * `buildPrompt`-based extractor used to emit, so parity is measurable
 * field-for-field (AC5).
 */
export const CAMP_TARGET_SCHEMA: TargetFieldSchema[] = [
  {
    path: "items[].name",
    type: "string",
    required: true,
    description: "This specific camp/course/program's own name/title — NOT the page or site title. If the page lists multiple camps, each gets its own items[] entry with its own name.",
  },
  {
    path: "items[].organizationName",
    type: "string",
    description: "The hosting school, museum, nonprofit, or organization operating THIS camp/program, if the page states it separately from the camp's own name.",
  },
  { path: "items[].description", type: "string", description: "A short description of THIS camp/program (not the site/page in general)." },
  {
    path: "items[].category",
    type: "enum",
    enumValues: CAMP_CATEGORY_VALUES,
    description: "The single best-fitting activity category for this specific camp/program.",
  },
  {
    path: "items[].registrationStatus",
    type: "enum",
    enumValues: REGISTRATION_STATUS_VALUES,
    description: "Current registration status for this camp/program if stated; otherwise UNKNOWN. COMING_SOON = registration opens in the future; OPEN = currently open; FULL = at capacity; WAITLIST = full but waitlisting; CLOSED = registration period ended; UNKNOWN = no clear information.",
  },
  {
    path: "items[].registrationOpenDate",
    type: "date",
    description: "The date THIS camp/program's registration opens, as YYYY-MM-DD. Only set if an explicit date is stated on the page.",
  },
  {
    path: "items[].registrationCloseDate",
    type: "date",
    description: "The date THIS camp/program's registration closes, or the deadline to register, as YYYY-MM-DD. Only set if explicitly stated.",
  },
  {
    path: "items[].lunchIncluded",
    type: "boolean",
    description: "True only if the page explicitly states lunch/meals are included with THIS camp/program; false if explicitly stated as NOT included. Do not guess if unmentioned.",
  },
  { path: "items[].applicationUrl", type: "string", description: "The registration / sign-up / enroll link URL for this specific camp/program." },
  { path: "items[].websiteUrl", type: "string", description: "This camp/program's own detail/info page URL (its \"Learn more\" link), if different from the registration URL." },
  {
    path: "items[].contactEmail",
    type: "string",
    description: "The best camp-specific or organization contact email listed on the page for THIS camp/program.",
  },
  {
    path: "items[].contactPhone",
    type: "string",
    description: "The best camp-specific or organization contact phone number listed on the page for THIS camp/program.",
  },
  {
    path: "items[].socialLinks[].platform",
    type: "enum",
    enumValues: [...SOCIAL_PLATFORM_VALUES],
    description: "Which social platform ONE explicit social profile link on the page belongs to, for THIS camp/program's organization. Each linked profile gets its own socialLinks[] entry. Only platforms explicitly linked, never guessed.",
  },
  {
    path: "items[].socialLinks[].url",
    type: "string",
    description: "The SAME social profile link's full URL (at this socialLinks[] index), exactly as it appears on the page.",
  },
  { path: "items[].city", type: "string", description: "City where this camp/program takes place. Must be a real city name (e.g. \"Arvada\", \"Denver\") — NOT a state name." },
  { path: "items[].neighborhood", type: "string", description: "Neighborhood or district of this camp/program's location." },
  { path: "items[].address", type: "string", description: "Street address of this camp/program's location. Must be a street address only (e.g. \"4001 E Iliff Ave\") — NOT a neighborhood or park name." },
  {
    path: "items[].state",
    type: "string",
    description: "A 2-letter US state abbreviation (e.g. \"CO\") for THIS camp/program's location, if found on the page.",
  },
  {
    path: "items[].zip",
    type: "string",
    description: "A 5-digit US zip code for THIS camp/program's location, if found on the page.",
  },
  {
    path: "items[].interestingDetails",
    type: "string",
    description: "Any additional notable detail about THIS camp/program worth surfacing to a parent (e.g. a unique offering, notable instructor, or amenity) that isn't captured by the other fields.",
  },
  {
    path: "items[].paymentTerms",
    type: "string",
    description: "How a family pays for THIS camp/program, when the page states it: the deposit due at registration (its amount, per camper or per session, and whether it is refundable) and when the balance is due. Copy the page's terms in one or two sentences. Not tuition itself, and not discounts.",
  },
  {
    path: "items[].schedules[].startDate",
    type: "date",
    description: "One session's start date (ISO YYYY-MM-DD if possible) for THIS camp. A camp with multiple sessions gets multiple schedules[] entries — do not merge separate sessions into one date range.",
  },
  {
    path: "items[].schedules[].endDate",
    type: "date",
    description: "The SAME session's end date as the paired schedules[].startDate at this index — from the same excerpt, not a different session or the whole-summer season span.",
  },
  {
    path: "items[].schedules[].startTime",
    type: "string",
    description: "The SAME session's (at this schedules[] index) daily start time, as written on the page with its am/pm (e.g. \"9:00 AM\"). Only when the page states it; leave unset otherwise — never assume a usual camp day.",
  },
  {
    path: "items[].schedules[].endTime",
    type: "string",
    description: "The SAME session's daily end time, as written on the page with its am/pm (e.g. \"3:00 PM\"). Only when the page states it; leave unset otherwise.",
  },
  {
    path: "items[].ageGroups[].minAge",
    type: "number",
    description: "Explicit minimum age in years. Never infer an age from school grades. A camp with multiple age bands (e.g. separate camps for 5-6 and 7-9) gets multiple ageGroups[] entries — do not compose a single min..max spanning unrelated bands.",
  },
  {
    path: "items[].ageGroups[].maxAge",
    type: "number",
    description: "The SAME age band's maximum age as the paired ageGroups[].minAge at this index — from the same excerpt (e.g. the same \"Ages 7-9\" phrase), never a different band's number.",
  },
  {
    path: "items[].ageGroups[].minGrade",
    type: "number",
    description: "Lowest school grade explicitly stated for this program. Pre-K is -1, kindergarten is 0, grades 1–12 are 1–12. Never convert ages to grades.",
  },
  {
    path: "items[].ageGroups[].maxGrade",
    type: "number",
    description: "Highest school grade in the same range. Cite the same complete range as minGrade. For a single grade, use the same value for both.",
  },
  {
    path: "items[].pricing[].amount",
    type: "number",
    description: "One price amount in whole dollars for THIS camp. If member/nonmember or multiple tiers are listed, each gets its own pricing[] entry. Only set when the page states a number — never 0 for a price that is not given.",
  },
  {
    path: "items[].pricing[].unit",
    type: "enum",
    enumValues: [...PRICING_UNIT_VALUES],
    description: "What the SAME price entry's amount (at this index) buys, as stated on the page: PER_WEEK = one week, PER_SESSION = one session, PER_DAY = one day, PER_CAMP = the whole camp/program, FLAT = a one-time fee. Leave unset if the page does not say.",
  },
  {
    path: "items[].campTypes[]",
    type: "enum",
    enumValues: CAMP_TYPE_VALUES,
    description: "One camp-type tag that applies to THIS camp/program — list every tag that applies as its own campTypes[] entry (not a single composed value). SUMMER_DAY = drop-off day camp during summer, SLEEPAWAY = overnight/residential, FAMILY = parents attend with kids, VIRTUAL = fully online, WINTER_BREAK = runs during winter/holiday school break, SCHOOL_BREAK = spring break, fall break, or other non-summer school holiday.",
  },
  {
    path: "items[].categories[]",
    type: "enum",
    enumValues: CAMP_CATEGORY_VALUES,
    description: "One activity category that applies to THIS camp/program — list EVERY category that applies as its own categories[] entry, not just the single best fit (unlike the singular items[].category field above).",
  },
];

/**
 * Optional per-field hints passed through to the provider prompt. Kept small —
 * the schema `description`s above carry most of the per-item discipline; this
 * adds hints only where the legacy scrapers/parity runs historically tripped
 * (date range parsing, price shape, the item-grouping discipline itself, and
 * the field-parity additions below, mirrored from the retired `buildPrompt`'s
 * per-field prompt rules).
 */
export const CAMP_FIELD_HINTS: Record<string, string> = {
  "items[].schedules[].startDate": "Omit impossible dates such as April 31. Never repair or roll them forward. Sessions are often written as a range like 'June 9-13, 2026' — the start is the first date. A whole-summer span like 'June 8 to August 7' describing many sessions is NOT one session — only propose it as a schedule if the page genuinely offers a single continuous multi-week session, not a season overview.",
  "items[].schedules[].endDate": "For a range like 'June 9-13, 2026' the end date is 'June 13, 2026' — pair it with the SAME session's startDate.",
  "items[].schedules[].startTime": "Quote the one text that states this session's start and end time together, with its am/pm (e.g. 'Camp runs 9am-3pm'); cite that same text for startTime and endTime. When the page states one daily time for every session, give it on each session, citing that same text. Early drop-off and late pickup are not the session's start or end. A time the page does not state is left unset.",
  "items[].schedules[].endTime": "Pair it with the SAME session's startTime, from the text that states it. Leave unset if the page does not state an end time.",
  "items[].ageGroups[].minAge": "Ground each age band in its own excerpt (e.g. 'Ages 7-9') — do not pair a minAge from one excerpt with a maxAge from a different age band's excerpt.",
  "items[].ageGroups[].minGrade": "Use both grade fields for a school grade range, including written grades such as kindergarten through sixth grade. Quote only that range with its grade wording. Leave age fields empty unless ages in years are separately stated.",
  "items[].pricing[].amount": "Omit deposits and installment payments. Report the numeric dollar amount only, without the '$' sign or any unit suffix (the unit goes in pricing[].unit).",
  "items[].pricing[].unit": "Pair each unit with the SAME price entry's amount, from the same excerpt (e.g. '$450 per session' -> PER_SESSION). Do not assume PER_WEEK.",
  "items[].name": "Keep fieldPath as declared. Use pathIndices [program] for the name and [program, row] for each session, age group or fee, counting from zero. Retain the provider and site in program names. Ignore testimonials and customer reviews for all fields. Separate summer, winter and school breaks. Give leader or counselor training its own item, including grades and ages. Keep dates and fees with their program. Use the same item index for every field of that program.",
  "items[].paymentTerms": "Quote the sentences that state the deposit and the balance due date together, as written (e.g. 'Registration must be accompanied by a non-refundable deposit of $350, per camper, per session. The balance of the fees is due in full by April 1, 2027.'). Leave unset when the page states neither.",
  "items[].state": "Must be a 2-letter US state abbreviation only (e.g. 'CO'), not a full state name.",
  "items[].zip": "Must be a 5-digit US zip code only.",
  "items[].registrationOpenDate": "Quote the full registration opening date including its own year. Omit if the year is missing. Never borrow the year from session dates or another deadline.",
  "items[].registrationCloseDate": "Quote the full registration deadline including its own year. Omit if the year is missing. Never borrow the year from session dates or another deadline.",
  "items[].lunchIncluded": "Only set true/false when the page explicitly says whether lunch/meals are included — leave unset if not mentioned.",
  "items[].socialLinks[].url": "Only include platforms with an explicit URL on the page — never guess a handle or platform that isn't linked. Pair each url with the SAME entry's platform.",
  "items[].campTypes[]": "List every camp-type tag that genuinely applies to THIS camp/program — most camps have exactly one, but some (e.g. a day camp that also offers an overnight option) may have more than one.",
  "items[].categories[]": "List every activity category that applies to THIS camp/program, not just the single best fit — a multi-activity camp may span several categories at once.",
};

/** The declared items[] array field this schema enumerates. Every path is scoped under it. */
export const ITEMS_ARRAY_PREFIX = "items[].";

/**
 * Field paths (relative to one item, i.e. with the `items[].` prefix
 * already stripped) that map to a top-level scalar column on the Camp
 * record. Everything else in {@link CAMP_TARGET_SCHEMA} is a nested/array
 * field (ageGroups, schedules, pricing, campTypes, categories).
 */
export const SCALAR_SCHEMA_PATHS = [
  "name", "organizationName", "description", "category", "registrationStatus",
  "registrationOpenDate", "registrationCloseDate", "lunchIncluded",
  "applicationUrl", "websiteUrl", "contactEmail", "contactPhone",
  "city", "neighborhood", "address", "state", "zip", "interestingDetails", "paymentTerms",
] as const;

export type ScalarSchemaPath = (typeof SCALAR_SCHEMA_PATHS)[number];

/**
 * `socialLinks` is extracted as `socialLinks[]` rows and folded into one
 * object value by traverse-item-grouping.ts, so it reaches the diff as a
 * single per-item field like the scalars above without being a schema leaf.
 */
export const OBJECT_SCHEMA_PATHS = ["socialLinks"] as const;

export type ItemFieldPath = ScalarSchemaPath | (typeof OBJECT_SCHEMA_PATHS)[number];

/** Every per-item field that maps to one Camp column value: the scalar leaves plus the folded objects. */
export const ITEM_FIELD_PATHS: readonly ItemFieldPath[] = [...SCALAR_SCHEMA_PATHS, ...OBJECT_SCHEMA_PATHS];

/**
 * Field paths (relative to one item) for the enum-ARRAY families — lists of
 * enum strings on one item (`campTypes`, `categories`), distinct from the
 * nested-ROW families (`ageGroups`, `schedules`, `pricing`, each a list of
 * multi-field row objects). Mirrors `diff-engine.ts`'s `ENUM_ARRAY_FIELDS`.
 */
export const ENUM_ARRAY_SCHEMA_PATHS = ["campTypes", "categories"] as const;

export type EnumArraySchemaPath = (typeof ENUM_ARRAY_SCHEMA_PATHS)[number];
