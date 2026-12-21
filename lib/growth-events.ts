/**
 * Growth counts: the fixed browser steps CampFit may count for invitations
 * and Premium (docs/growth-analytics.md, migration 068). Pure: shared by the
 * browser sender, the collection route and the admin funnels.
 *
 * Every event here is a browser-reported step ("signal"), stored only as a
 * daily total per name. None of them is a conversion: verified outcomes come
 * from the server's own records (ParentReferral for signups and qualified
 * referrals, billing records for activations and renewals), never from a
 * request a browser can repeat or forge.
 */
export const growthLabels = {
  // Invitations
  invite_open: 'Invite dialog opened',
  invite_copy: 'Invite link copied',
  invite_share: 'Invite shared (share sheet)',
  invite_email: 'Invite email drafted',
  invite_error: 'Invite link failed',
  invite_landing: 'Invite link opened by a new visitor',
  // Premium offer and checkout (wired from Saved, the save limit and plan views)
  limit_reached: 'Save blocked at the free limit (once per camp per tab)',
  premium_view: 'Premium page viewed (once per tab)',
  premium_from_limit: 'Premium opened from the save limit',
  premium_from_saved: 'Premium opened from Saved',
  monthly_selected: 'Monthly plan button chosen',
  season_selected: 'Season pass button chosen',
  checkout_started: 'Sent to Stripe Checkout',
  checkout_cancelled: 'Returned from Checkout cancelled',
  checkout_error: 'Checkout could not open',
  checkout_confirmed: 'Checkout return saw Premium active (browser report)',
  pending_saved: 'Intended camp saved after upgrade',
  portal_open: 'Sent to the billing portal',
  portal_error: 'Billing portal could not open',
  // Registration preview (Jan 1 - Feb 28 2027 free Premium for signed-in families)
  preview_seen: 'Registration preview notice shown (once per tab)',
  preview_open: 'Registration preview details opened',
  // Advanced use
  planner_premium: 'Premium opened from the household planner',
  availability_premium: 'Premium opened from availability alerts',
  planner_suggestion_used: 'Planner suggestion added to the plan',
  planner_conflict_opened: 'Planner conflict opened',
  bulk_watch_started: 'Watch full sessions started (one or all)',
  bulk_watch_success: 'Watch full sessions succeeded (one or all)',
  bulk_watch_error: 'Watch full sessions failed (one or all)',
  // Site feedback after a settled search or filter (one answer per tab session)
  feedback_yes: 'Search feedback: found what they needed',
  feedback_no: 'Search feedback: did not find it',
} as const;

export type GrowthEvent = keyof typeof growthLabels;

export function isGrowthEvent(value: unknown): value is GrowthEvent {
  return typeof value === 'string' && Object.hasOwn(growthLabels, value);
}

/** Error and abandonment steps, shown apart from progress so a spike stands out. */
export const growthProblems: readonly GrowthEvent[] = ['invite_error', 'checkout_cancelled', 'checkout_error', 'portal_error', 'bulk_watch_error'];

/** Days of daily totals kept, matching "PublicActivity" and the privacy page. */
export const GROWTH_RETENTION_DAYS = 90;
