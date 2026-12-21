/**
 * Free save limits, pure so client components can show progress without
 * importing server code. Free saves: 5, plus 5 for each distinct qualified
 * referral connection the account is part of, as inviter or as the invited
 * parent, up to 25 in all (lib/tier.ts, lib/referrals.ts).
 */
export const FREE_SAVE_LIMIT = 5;
export const REFERRAL_BONUS = 5;
export const MAX_FREE_SAVE_LIMIT = 25;
export const MAX_REWARDED_CONNECTIONS = (MAX_FREE_SAVE_LIMIT - FREE_SAVE_LIMIT) / REFERRAL_BONUS;

export function freeSaveLimitFor(connections: number) {
  const counted = Math.max(0, Math.floor(Number.isFinite(connections) ? connections : 0));
  return Math.min(MAX_FREE_SAVE_LIMIT, FREE_SAVE_LIMIT + REFERRAL_BONUS * counted);
}

/** Progress toward the next referral reward, from a free save limit. */
export function rewardProgress(freeSaveLimit: number) {
  const limit = Math.min(MAX_FREE_SAVE_LIMIT, Math.max(FREE_SAVE_LIMIT, Number.isFinite(freeSaveLimit) ? freeSaveLimit : FREE_SAVE_LIMIT));
  const earned = Math.floor((limit - FREE_SAVE_LIMIT) / REFERRAL_BONUS);
  const maxed = earned >= MAX_REWARDED_CONNECTIONS;
  return { limit, earned, steps: MAX_REWARDED_CONNECTIONS, maxed, next: maxed ? null : FREE_SAVE_LIMIT + REFERRAL_BONUS * (earned + 1) };
}
