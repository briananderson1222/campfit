import { nameKey } from './listing-title';

/**
 * Sessions grouped by the program their names share: "SIT Program · Session 1"
 * and "SIT Program · Session 2" go under "SIT Program" as "Session 1" and
 * "Session 2". Only when that separates programs: a prefix every session
 * shares, or the camp's own name, is no program. Sessions outside any
 * program come first; each list keeps the order it was given.
 */
export function sessionGroups<T extends { label: string }>(sessions: readonly T[], campName: string) {
  const prefix = (label: string) => (label.includes(' · ') ? label.split(' · ')[0]!.trim() : null);
  const counts = new Map<string, number>();
  for (const s of sessions) {
    const p = prefix(s.label);
    if (p) counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  const programs = new Set([...counts].filter(([p, n]) => n >= 2 && n < sessions.length && nameKey(p) !== nameKey(campName)).map(([p]) => p));
  const groups: { program: string | null; sessions: { session: T; label: string }[] }[] = [{ program: null, sessions: [] }];
  for (const session of sessions) {
    const p = prefix(session.label);
    if (!p || !programs.has(p)) {
      groups[0]!.sessions.push({ session, label: session.label });
      continue;
    }
    let group = groups.find((g) => g.program === p);
    if (!group) groups.push(group = { program: p, sessions: [] });
    group.sessions.push({ session, label: session.label.slice(session.label.indexOf(' · ') + 3).trim() });
  }
  return groups.filter((g) => g.sessions.length);
}

/** "3 weeks", "1 night" for an overnight, "4 days"; nothing for a single day. */
export function sessionLength(startDate: string, endDate: string | null, overnight: boolean): string | null {
  if (!endDate || endDate <= startDate) return null;
  const days = Math.round((Date.parse(endDate + 'T12:00:00Z') - Date.parse(startDate + 'T12:00:00Z')) / 86_400_000) + 1;
  if (!Number.isFinite(days) || days < 2) return null;
  if (days >= 6) {
    const weeks = Math.round(days / 7);
    return weeks === 1 ? '1 week' : `${weeks} weeks`;
  }
  if (overnight) return days - 1 === 1 ? '1 night' : `${days - 1} nights`;
  return `${days} days`;
}
