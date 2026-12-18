/**
 * missing-requirements.ts — what keeps a camp from VERIFIED, in plain words.
 *
 * The admin camp page and the review page show this list for a camp that is
 * not VERIFIED, with the camp's own website and phone, so a steward can check
 * the source or call. Where a value can be entered on the spot (a session's
 * time, a single-value camp requirement), the item says so and the entry is
 * recorded as the steward's attestation (steward-entry.ts).
 *
 * `describeMissingRequirements` is pure: every requirement the derivation
 * reports as not verified yields an item, and every session requirement not
 * verified is listed under its session. Nothing derived as missing is left
 * out of the list.
 */
import type { ClaimGroupRollup } from '@kontourai/surface';

import { getPool } from '@/lib/db';
import { ENUM_OPTIONS, labelFor } from '@/lib/enums';

import { STEWARD_CAMP_FIELDS, STEWARD_FIELD_OPTIONS, type IntentionallyEmptyField, type StewardCampField } from './steward-entry';
import { deriveCampAndSessionVerification, projectTrustStatusToDataConfidence } from './verification-authority';
import type { DataConfidence } from '@/lib/types';

export type RequirementState = 'missing' | 'unchecked' | 'stale';
export const REQUIREMENT_STATES: Record<RequirementState, string> = {
  missing: 'Missing',
  unchecked: 'Unchecked',
  stale: 'Out of date',
};

/** A camp-level requirement that is not verified. */
export interface MissingCampRequirement {
  readonly requirementId: string;
  readonly title: string;
  /** What to do next, in a few words. The state says what is wrong. */
  readonly detail: string;
  /** Shown as a mark beside the title: nothing saved, saved but unchecked, or checked too long ago. */
  readonly state: RequirementState;
  /** Present when a steward can enter this value in the panel. */
  readonly entry?: {
    readonly field: StewardCampField;
    readonly input: 'text' | 'textarea' | 'url' | 'select';
    readonly options?: readonly { value: string; label: string }[];
    readonly current: string | null;
  };
  /**
   * Present when the required list is empty: the steward can record, with a
   * reason, that the camp really has none. That explicit attestation is the
   * only way an empty list satisfies its requirement.
   */
  readonly intentionallyEmpty?: { readonly field: IntentionallyEmptyField };
}

/** One current session with at least one requirement not verified. */
export interface MissingSessionRequirements {
  readonly scheduleId: string;
  readonly label: string;
  readonly startDate: string | null;
  readonly endDate: string | null;
  readonly startTime: string | null;
  readonly endTime: string | null;
  readonly missing: readonly { readonly attribute: string; readonly title: string; readonly detail: string }[];
  /** True when the session's time is missing: the panel offers a time entry, or "no fixed daily time" with a reason. */
  readonly timeEntry: boolean;
}

export interface MissingRequirementsGuidance {
  readonly campId: string;
  /** Derived now, not the cached column. */
  readonly dataConfidence: DataConfidence;
  readonly websiteUrl: string | null;
  readonly contactPhone: string | null;
  readonly camp: readonly MissingCampRequirement[];
  readonly sessions: readonly MissingSessionRequirements[];
}

export interface CampValuesForGuidance {
  readonly websiteUrl?: string | null;
  readonly contactPhone?: string | null;
  readonly [field: string]: unknown;
}

export interface SessionForGuidance {
  readonly id: string;
  readonly label: string;
  readonly startDate: string | null;
  readonly endDate: string | null;
  readonly startTime: string | null;
  readonly endTime: string | null;
}

const CAMP_REQUIREMENT_TITLES: Record<string, string> = {
  description: 'Description',
  campType: 'Camp type',
  category: 'Category',
  registrationStatus: 'Registration status',
  city: 'City',
  websiteUrl: 'Website',
  ageGroups: 'Age groups',
  pricing: 'Pricing',
  'sessions-verified': 'Sessions',
};

const SESSION_ATTRIBUTE_TITLES: Record<string, string> = {
  dates: 'Dates',
  time: 'Start and end time',
  eligibility: 'Eligibility',
  'registration-status': 'Registration status',
  'price-options': 'Price options',
  'registration-path': 'Registration path',
};

/** The camp requirement an inherited session attribute follows. */
const INHERITED_FROM: Record<string, string> = {
  eligibility: 'ageGroups',
  'registration-status': 'registrationStatus',
  'price-options': 'pricing',
  'registration-path': 'websiteUrl',
};

const LIST_FIELDS = new Set(['ageGroups', 'pricing']);
/** Single values that follow a list (review apply keeps each a member of its list); checked through the list, not entered here. */
const LIST_TWINS: Record<string, string> = { campType: 'camp types', category: 'categories' };

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && value.length === 0);
}

function shortValue(field: string, value: unknown): string {
  if (typeof value !== 'string') return '';
  const shown = ENUM_OPTIONS[field] ? labelFor(field, value) : value;
  return shown.length > 60 ? `${shown.slice(0, 57)}…` : shown;
}

function campState(status: string, value: unknown): RequirementState {
  return isEmpty(value) ? 'missing' : status === 'stale' ? 'stale' : 'unchecked';
}

// The state mark already says what is wrong, and the field shows the saved
// value. This line only says what to do.
function campDetail(requirementId: string, status: string, value: unknown): string {
  const stale = status === 'stale';
  if (requirementId === 'pricing' && isEmpty(value)) {
    return 'Add a fee or review a proposed price. Record a free program only if the provider says it is free.';
  }
  if (LIST_FIELDS.has(requirementId)) {
    if (isEmpty(value)) return 'Add them in Details, or record here that the camp has none and how you know.';
    return stale
      ? 'Check the list against the source again, then attest it in Details.'
      : 'Approve it in review, or check it and attest it in Details.';
  }
  const list = LIST_TWINS[requirementId];
  if (list) {
    return isEmpty(value)
      ? `Set the camp's ${list} in Details and attest it.`
      : `Approve the proposed ${list} in review, or check them and attest in Details.`;
  }
  if (isEmpty(value)) return 'Find it on the source or call, then enter it here.';
  return stale ? 'Check it again, then confirm or correct it here.' : 'Check it, then confirm or correct it here.';
}

function sessionDetail(attribute: string, session: SessionForGuidance, campMissing: ReadonlySet<string>): string {
  if (attribute === 'time') {
    return session.startTime && session.endTime
      ? `${session.startTime}–${session.endTime} has not been checked against the source. Check it, then enter it here.`
      : 'The crawled page does not state when this session starts and ends. Check the website or call, then enter it here, or record that it has no fixed daily time (an overnight or residential session).';
  }
  if (attribute === 'dates') {
    return session.startDate && session.endDate && session.startDate <= session.endDate
      ? 'Check the program, location and year on the provider calendar. Resolve any pending schedule changes first.'
      : 'Dates are missing or out of order. Review a corrected schedule before confirming.';
  }
  const from = INHERITED_FROM[attribute];
  if (from) {
    const title = CAMP_REQUIREMENT_TITLES[from] ?? from;
    return campMissing.has(from)
      ? `Follows the camp's ${title.toLowerCase()}, which is not checked yet (listed above).`
      : `Follows the camp's ${title.toLowerCase()}.`;
  }
  return 'Not checked yet.';
}

/**
 * Plain-words guidance for every requirement the derivation reports as not
 * verified. `sessionRollups` holds each current session's own rollup.
 */
export function describeMissingRequirements(input: {
  readonly campId: string;
  readonly campRollup: Pick<ClaimGroupRollup, 'status' | 'requirements'>;
  readonly camp: CampValuesForGuidance;
  readonly sessions: readonly { readonly session: SessionForGuidance; readonly rollup: Pick<ClaimGroupRollup, 'requirements'> }[];
}): MissingRequirementsGuidance {
  const missingCamp = input.campRollup.requirements.filter((requirement) => requirement.status !== 'verified');
  const campMissingIds = new Set(missingCamp.map((requirement) => requirement.id));

  const sessions: MissingSessionRequirements[] = [];
  for (const { session, rollup } of input.sessions) {
    const missing = rollup.requirements
      .filter((requirement) => requirement.status !== 'verified')
      .map((requirement) => ({
        attribute: requirement.id,
        title: SESSION_ATTRIBUTE_TITLES[requirement.id] ?? requirement.title ?? requirement.id,
        detail: sessionDetail(requirement.id, session, campMissingIds),
      }));
    if (missing.length === 0) continue;
    sessions.push({
      scheduleId: session.id,
      label: session.label,
      startDate: session.startDate,
      endDate: session.endDate,
      startTime: session.startTime,
      endTime: session.endTime,
      missing,
      timeEntry: missing.some((item) => item.attribute === 'time'),
    });
  }

  const camp: MissingCampRequirement[] = missingCamp.map((requirement) => {
    const title = CAMP_REQUIREMENT_TITLES[requirement.id] ?? requirement.title ?? requirement.id;
    if (requirement.id === 'sessions-verified') {
      const count = sessions.length;
      if (input.sessions.length === 0) {
        return {
          requirementId: requirement.id,
          title,
          detail: 'Add a session or review proposed dates. An unpublished schedule does not mean the camp runs no sessions.',
          state: 'missing',
          intentionallyEmpty: { field: 'schedules' },
        } satisfies MissingCampRequirement;
      }
      return {
        requirementId: requirement.id,
        title,
        detail: count > 0
          ? `${count} session${count === 1 ? '' : 's'} to check, listed below.`
          : 'Check each session.',
        state: 'unchecked',
      };
    }
    const value = input.camp[requirement.id];
    const field = (STEWARD_CAMP_FIELDS as readonly string[]).includes(requirement.id) ? (requirement.id as StewardCampField) : null;
    const options = field ? STEWARD_FIELD_OPTIONS[field] : undefined;
    return {
      requirementId: requirement.id,
      title,
      detail: campDetail(requirement.id, requirement.status, value),
      state: campState(requirement.status, value),
      ...(LIST_FIELDS.has(requirement.id) && isEmpty(value) ? { intentionallyEmpty: { field: requirement.id as IntentionallyEmptyField } } : {}),
      ...(field
        ? {
            entry: {
              field,
              input: options ? 'select' : field === 'description' ? 'textarea' : field === 'websiteUrl' ? 'url' : 'text',
              ...(options ? { options } : {}),
              current: typeof value === 'string' ? value : null,
            },
          }
        : {}),
    } satisfies MissingCampRequirement;
  });

  return {
    campId: input.campId,
    dataConfidence: projectTrustStatusToDataConfidence(input.campRollup.status),
    websiteUrl: typeof input.camp.websiteUrl === 'string' && input.camp.websiteUrl.trim() ? input.camp.websiteUrl : null,
    contactPhone: typeof input.camp.contactPhone === 'string' && input.camp.contactPhone.trim() ? input.camp.contactPhone : null,
    camp,
    sessions,
  };
}

/**
 * Load the guidance for one camp, or null when the camp does not exist. Reads
 * through the pool and holds no connection across reads (a page render, not a
 * writer).
 */
export async function loadMissingRequirements(campId: string): Promise<MissingRequirementsGuidance | null> {
  const pool = getPool();
  const { rows: campRows } = await pool.query<CampValuesForGuidance>(`SELECT * FROM "Camp" WHERE id = $1`, [campId]);
  const campRow = campRows[0];
  if (!campRow) return null;
  const [ageGroups, pricing, sessionRows] = await Promise.all([
    pool.query(`SELECT id FROM "CampAgeGroup" WHERE "campId" = $1`, [campId]),
    pool.query(`SELECT id FROM "CampPricing" WHERE "campId" = $1`, [campId]),
    pool.query<SessionForGuidance>(
      `SELECT id, label, to_char("startDate", 'YYYY-MM-DD') AS "startDate", to_char("endDate", 'YYYY-MM-DD') AS "endDate", "startTime", "endTime"
         FROM "CampSchedule" WHERE "campId" = $1 AND "archivedAt" IS NULL ORDER BY "startDate" ASC NULLS LAST, id`,
      [campId],
    ),
  ]);
  // One bundle and one derivation for the camp and all its sessions.
  const derived = await deriveCampAndSessionVerification(campId);
  const campRollup = derived.camp;
  const sessions = sessionRows.rows.flatMap((session) => {
    const rollup = derived.sessions.get(session.id);
    // A session archived between the two reads is no longer the camp's.
    return rollup ? [{ session, rollup }] : [];
  });
  return describeMissingRequirements({
    campId,
    campRollup,
    camp: { ...campRow, ageGroups: ageGroups.rows, pricing: pricing.rows },
    sessions,
  });
}
