/**
 * The current session a fee's label names. "Session 1A · Standard" is Session
 * 1A's fee: the label starts with the session's name and " · ". The
 * crawler labels a fee read under one session this way ("Week 2: June 14-18 ·
 * tuition"), and staff do too. When several sessions match, the longest name
 * wins ("SIT Program · Session 1" over "Session 1" is never ambiguous, since
 * the label must start with it); two sessions with that same name link none.
 * A fee named only "Week" is not the session named "Week": a bare name is as
 * likely a rate for any week as for that one.
 */
export function sessionForFee(label: string, sessions: readonly { id: string; label: string }[]): string | null {
  const fee = label.trim();
  const named = sessions.filter((s) => {
    const name = s.label.trim();
    return name.length > 0 && fee.startsWith(name + ' · ');
  });
  if (!named.length) return null;
  const longest = Math.max(...named.map((s) => s.label.trim().length));
  const best = named.filter((s) => s.label.trim().length === longest);
  return best.length === 1 ? best[0]!.id : null;
}
