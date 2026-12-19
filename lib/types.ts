export type CampType =
  | "SUMMER_DAY"
  | "SLEEPAWAY"
  | "FAMILY"
  | "VIRTUAL"
  | "WINTER_BREAK"
  | "SCHOOL_BREAK";

export type CampCategory =
  | "SPORTS"
  | "ARTS"
  | "STEM"
  | "NATURE"
  | "ACADEMIC"
  | "MUSIC"
  | "THEATER"
  | "COOKING"
  | "MULTI_ACTIVITY"
  | "OTHER";

export type RegistrationStatus =
  | "OPEN"
  | "FULL"       // at capacity — may open if someone drops
  | "WAITLIST"   // full but accepting waitlist
  | "CLOSED"     // registration period ended
  | "COMING_SOON"
  | "UNKNOWN";

export type DataConfidence = "VERIFIED" | "PLACEHOLDER" | "STALE";

export type PricingUnit =
  | "PER_WEEK"
  | "PER_SESSION"
  | "PER_DAY"
  | "FLAT"
  | "PER_CAMP";

export interface CampAgeGroup {
  id: string;
  label: string;
  minAge: number | null;
  maxAge: number | null;
  minGrade: number | null;
  maxGrade: number | null;
}

export interface HoursGuide {
  note: string;
  // The regular time window covered on every program day by one stated option.
  start?: string;
  end?: string;
}

export interface CampSchedule {
  hoursGuide?: HoursGuide | null;
  /** Whether the provider's calendar offered this session when last read (Denver date). Not a seat count. */
  booking?: { bookable: boolean; observed: string } | null;
  id: string;
  label: string;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  earlyDropOff: string | null;
  latePickup: string | null;
  /** Who this session is for, when the provider lists it with the session (migration 055). */
  minGrade?: number | null;
  maxGrade?: number | null;
  minAge?: number | null;
  maxAge?: number | null;
}

export interface CampPricing {
  scheduleId?: string | null;
  id: string;
  label: string;
  amount: number;
  unit: PricingUnit;
  durationWeeks: number | null;
  ageQualifier: string | null;
  discountNotes: string | null;
}

export interface FieldSource {
  excerpt: string | null;
  sourceUrl: string | null;
  correctedBy?: string;
  approvedAt: string; // ISO
}

export interface Camp {
  id: string;
  slug: string;
  name: string;
  description: string;
  notes: string | null;
  campType: CampType;
  category: CampCategory;
  campTypes: CampType[];
  categories: CampCategory[];
  state: string | null;
  zip: string | null;
  websiteUrl: string;
  applicationUrl?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  socialLinks?: Record<string, string> | null;
  interestingDetails: string | null;
  /** Deposit and balance terms as the provider states them. */
  paymentTerms?: string | null;

  city: string;
  region: string | null;
  communitySlug: string;
  displayName: string;
  neighborhood: string;
  address: string;
  latitude: number | null;
  longitude: number | null;

  lunchIncluded: boolean;

  registrationOpenDate: string | null;
  registrationOpenTime: string | null;
  registrationCloseDate?: string | null;
  registrationStatus: RegistrationStatus;
  /** The season these registration facts describe, named for the year it ends in. */
  registrationSeason?: number | null;

  dataConfidence: DataConfidence;
  lastVerifiedAt: string | null;
  lastCrawledAt?: string | null;
  /** The last time CampFit loaded the camp's website (ISO). Not a verification. */
  pageReachedAt?: string | null;
  /** Since when the camp's website has not been loading (ISO), when CampFit is sure of it. */
  pageDownSince?: string | null;
  /** The registration status the camp's website stated when CampFit last saw one, and when. */
  registrationSeen?: RegistrationStatus | null;
  registrationSeenAt?: string | null;
  archivedAt?: string | null;
  archivedBy?: string | null;
  archiveReason?: string | null;
  sourceUrl: string | null;
  fieldSources?: Record<string, FieldSource> | null;

  organizationName?: string | null;
  providerId?: string | null;
  /** Staff only: this program's heading on the provider's page. Never selected by public queries. */
  programHeading?: string | null;
  /** Staff only: the camp's further source pages (lib/ingestion/source-pages.ts). */
  morePages?: string[];

  ageGroups: CampAgeGroup[];
  schedules: CampSchedule[];
  pricing: CampPricing[];
  /** Path of the provider's copied site icon on CampFit, when one is on file. */
  providerIcon?: string | null;
  /** The provider record's name. Matched against to title a listing, never shown (lib/listing-title.ts). */
  providerName?: string | null;
  /** Directory places the name mentions, so a "Provider – Place" name is not titled by the place (listing-title.ts). */
  namePlaces?: string[];
}

export interface Provider {
  id: string;
  name: string;
  slug: string;
  websiteUrl: string | null;
  domain: string | null;
  logoUrl: string | null;
  address: string | null;
  city: string | null;
  neighborhood: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  applicationUrl?: string | null;
  socialLinks?: Record<string, string> | null;
  notes: string | null;
  crawlRootUrl: string | null;
  communitySlug: string;
  archivedAt?: string | null;
  archivedBy?: string | null;
  archiveReason?: string | null;
  lastVerifiedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * When true, this provider's page requires headless-Chromium rendering to
   * extract real content (campfit#53, spa-ingestion) — threaded into the
   * camp-strategy recrawl path (traverse-recrawl-adapter.ts ->
   * traverse-pipeline.ts's IngestionSourceConfig.render). Only the GitHub
   * Actions sweep script (scripts/scrape.ts) configures a real renderImpl;
   * every Vercel-route recrawl of a requiresRender provider fails closed with
   * a typed invalid-config FetchError instead of silently serving an
   * empty-shell fetch. Defaults to false (migration 019).
   */
  requiresRender: boolean;
}

export interface ReviewFlag {
  id: string;
  entityType: 'CAMP' | 'PROVIDER' | 'PERSON';
  entityId: string;
  comment: string;
  status: 'OPEN' | 'RESOLVED' | 'DISMISSED';
  createdBy: string;
  createdAt: string;
  resolvedBy?: string | null;
  resolvedAt?: string | null;
}

export interface FieldAttestation {
  id: string;
  entityType: 'CAMP' | 'PROVIDER' | 'PERSON';
  entityId: string;
  fieldKey: string;
  valueSnapshot?: unknown;
  excerpt?: string | null;
  sourceUrl?: string | null;
  observedAt: string;
  approvedAt?: string | null;
  approvedBy?: string | null;
  status: 'ACTIVE' | 'STALE' | 'INVALIDATED';
  lastRecheckedAt?: string | null;
  invalidatedAt?: string | null;
  invalidationReason?: string | null;
  notes?: string | null;
  createdAt: string;
}

export interface AccreditationBody {
  id: string;
  name: string;
  slug: string;
  websiteUrl?: string | null;
  createdAt: string;
}

export interface CampAccreditation {
  id: string;
  campId: string;
  bodyId: string;
  bodyName?: string;
  status: string;
  scope?: string | null;
  sourceUrl?: string | null;
  excerpt?: string | null;
  observedAt: string;
  approvedAt?: string | null;
  approvedBy?: string | null;
  lastVerifiedAt?: string | null;
  expiresAt?: string | null;
  notes?: string | null;
  createdAt: string;
}

export interface Person {
  id: string;
  fullName: string;
  slug: string;
  bio?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PersonContactMethod {
  id: string;
  personId: string;
  type: string;
  value: string;
  label?: string | null;
  createdAt: string;
}

export interface EntityPersonRole {
  id: string;
  personId: string;
  title?: string | null;
  roleType: string;
  notes?: string | null;
  sourceUrl?: string | null;
  excerpt?: string | null;
  observedAt: string;
  approvedAt?: string | null;
  approvedBy?: string | null;
  createdAt: string;
}

export interface AiActionLog {
  id: string;
  capability: 'READ' | 'PROPOSE' | 'WRITE';
  action: string;
  entityType?: 'CAMP' | 'PROVIDER' | 'PERSON' | null;
  entityId?: string | null;
  status: 'REQUESTED' | 'CONFIRMED' | 'REJECTED' | 'COMPLETED' | 'FAILED';
  requestedBy: string;
  confirmedBy?: string | null;
  requiresConfirmation: boolean;
  input?: unknown;
  output?: unknown;
  error?: string | null;
  createdAt: string;
  completedAt?: string | null;
}

export interface ProviderWithStats extends Provider {
  crawlableCampCount: number;
  campCount: number;
  pendingProposals: number;
  lastCrawledAt: string | null;
  /** Mean over proposals that reported a confidence; null when none did. */
  avgConfidence: number | null;
  /** How many proposals {@link avgConfidence} averages. */
  avgConfidenceCount: number;
}

export interface Community {
  cities?: string[];
  communitySlug: string;
  displayName: string;
  count: number;
}

export interface SavedCamp {
  selectedSessions?: string[];
  id: string;
  campId: string;
  camp: Camp;
  notes: string | null;
  savedAt: string;
  notifyEmail: boolean;
  notifyPush: boolean;
  notifySms: boolean;
}

export interface CampFilters {
  cities?: string[];
  areas?: string[];
  city?: string;
  dayHours?: '09-16';
  aftercare?: import('./aftercare').PickupTime;
  sessionYear?: number;
  dateView?: 'summer' | 'upcoming' | 'pending';
  query?: string;
  category?: CampCategory;
  campType?: CampType;
  neighborhood?: string;
  ageGroup?: { minAge: number; maxAge: number; minGrade: number; maxGrade: number };
  week?: string;
  maxCost?: number;
  lunchIncluded?: boolean;
  earlyDropOff?: boolean;
}

export const AGE_RANGES = [
  { label: "PreK (3-4)", minAge: 3, maxAge: 4, minGrade: -1, maxGrade: -1 },
  { label: "K-2nd (5-8)", minAge: 5, maxAge: 8, minGrade: 0, maxGrade: 2 },
  { label: "3rd-5th (8-11)", minAge: 8, maxAge: 11, minGrade: 3, maxGrade: 5 },
  { label: "6th-8th (11-14)", minAge: 11, maxAge: 14, minGrade: 6, maxGrade: 8 },
  { label: "9th+ (14-18)", minAge: 14, maxAge: 18, minGrade: 9, maxGrade: 12 },
];

export const CAMP_TYPE_LABELS: Record<CampType, string> = {
  SUMMER_DAY: "Summer Day Camp",
  SLEEPAWAY: "Sleepaway",
  FAMILY: "Family Camp",
  VIRTUAL: "Virtual",
  WINTER_BREAK: "Winter Break",
  SCHOOL_BREAK: "School Break",
};

export const CAMP_TYPE_DESCRIPTIONS: Record<CampType, string> = {
  SUMMER_DAY: "Drop-off camp during summer. Kids go home each evening.",
  SLEEPAWAY: "Overnight residential camp. Kids stay on-site for the session.",
  FAMILY: "Parents and kids attend together.",
  VIRTUAL: "Fully online — no travel required.",
  WINTER_BREAK: "Runs during winter/holiday school break (Dec–Jan).",
  SCHOOL_BREAK: "Runs during spring break, fall break, or other non-summer school holidays.",
};

export const CATEGORY_LABELS: Record<CampCategory, string> = {
  SPORTS: "Sports",
  ARTS: "Arts & Crafts",
  STEM: "STEM",
  NATURE: "Nature & Outdoors",
  ACADEMIC: "Academic",
  MUSIC: "Music",
  THEATER: "Theater & Drama",
  COOKING: "Cooking",
  MULTI_ACTIVITY: "Multi-Activity",
  OTHER: "Other",
};

export const CATEGORY_COLORS: Record<CampCategory, string> = {
  SPORTS: "bg-terracotta-600 text-white",
  ARTS: "bg-amber-300 text-bark-700",
  STEM: "bg-sky-300 text-bark-700",
  NATURE: "bg-pine-500 text-white",
  ACADEMIC: "bg-bark-400 text-white",
  MUSIC: "bg-purple-700 text-white",
  THEATER: "bg-rose-700 text-white",
  COOKING: "bg-orange-800 text-white",
  MULTI_ACTIVITY: "bg-pine-200 text-pine-700",
  OTHER: "bg-clay-300 text-bark-700",
};

export const STATUS_CONFIG: Record<
  RegistrationStatus,
  { label: string; color: string }
> = {
  OPEN: { label: "Open", color: "bg-emerald-100 text-emerald-800" },
  FULL: { label: "Full", color: "bg-orange-100 text-orange-800" },
  WAITLIST: { label: "Waitlist", color: "bg-amber-100 text-amber-800" },
  CLOSED: { label: "Closed", color: "bg-red-100 text-red-800" },
  COMING_SOON: {
    label: "Coming Soon",
    color: "bg-sky-100 text-sky-800",
  },
  UNKNOWN: { label: "Check Website", color: "bg-gray-100 text-gray-600" },
};

/** Primary category for display (first element or fall back to singular). */
export function primaryCategory(camp: Pick<Camp, 'category' | 'categories'>): CampCategory {
  return camp.categories?.[0] ?? camp.category;
}

/** Primary campType for display (first element or fall back to singular). */
export function primaryCampType(camp: Pick<Camp, 'campType' | 'campTypes'>): CampType {
  return camp.campTypes?.[0] ?? camp.campType;
}

export function summerWeeks(year: number) {
  // Include the week containing June 1 and all weeks starting in August.
  const monday = new Date(Date.UTC(year, 5, 1));
  monday.setUTCDate(1 - (monday.getUTCDay() + 6) % 7);
  const weeks = [];
  const month = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });
  while (monday.getUTCMonth() < 8) {
    const friday = new Date(monday);
    friday.setUTCDate(monday.getUTCDate() + 4);
    const secondMonth = monday.getUTCMonth() !== friday.getUTCMonth() ? month.format(friday) + ' ' : '';
    weeks.push({
      label: `${month.format(monday)} ${monday.getUTCDate()}-${secondMonth}${friday.getUTCDate()}`,
      start: monday.toISOString().slice(0, 10), end: friday.toISOString().slice(0, 10),
    });
    monday.setUTCDate(monday.getUTCDate() + 7);
  }
  return weeks;
}

export function scheduledInWeek(camp: { schedules: { startDate: string; endDate: string | null }[] }, week: { start: string; end: string }) {
  return camp.schedules.some(s => s.startDate && s.startDate <= week.end && (s.endDate || s.startDate) >= week.start);
}

const todayInDenver = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Denver' });
export function denverDate(date = new Date()) {
  return todayInDenver.format(date);
}
export function summerYear(date: Date) {
  const [year, month] = todayInDenver.format(date).split('-').map(Number);
  return month >= 9 ? year + 1 : year;
}
export const SUMMER_YEAR = summerYear(new Date());
export const SUMMER_WEEKS = summerWeeks(SUMMER_YEAR);
