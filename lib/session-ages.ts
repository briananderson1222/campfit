// Who one session is for, when the provider lists it beside that session
// (migration 055). Grades use the CampAgeGroup scale: Pre-K -1, K 0.

export type SessionAges = { minGrade?: number | null; maxGrade?: number | null; minAge?: number | null; maxAge?: number | null };

/** "Pre-K", "K", "5th". */
export function gradeName(grade: number) {
  if (grade < 0) return 'Pre-K';
  if (grade === 0) return 'K';
  const tens = grade % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[grade % 10] ?? 'th';
  return grade + suffix;
}

/** "Grades 5th–10th", "Grade 11th", "Ages 6–9", or both; null when the session lists neither. */
export function sessionAgesLabel(session: SessionAges): string | null {
  const parts: string[] = [];
  const { minGrade, maxGrade, minAge, maxAge } = session;
  if (minGrade != null && maxGrade != null) {
    parts.push(minGrade === maxGrade ? `Grade ${gradeName(minGrade)}` : `Grades ${gradeName(minGrade)}–${gradeName(maxGrade)}`);
  }
  if (minAge != null && maxAge != null) parts.push(minAge === maxAge ? `Age ${minAge}` : `Ages ${minAge}–${maxAge}`);
  return parts.length ? parts.join(' · ') : null;
}
