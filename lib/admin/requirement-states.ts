// Pure, so the client panel can show the mark without loading the database
// code that missing-requirements.ts needs on the server.
export type RequirementState = 'missing' | 'unchecked' | 'stale';

/** The mark beside a requirement: nothing saved, saved but unchecked, or checked too long ago. */
export const REQUIREMENT_STATES: Record<RequirementState, string> = {
  missing: 'Missing',
  unchecked: 'Unchecked',
  stale: 'Out of date',
};
