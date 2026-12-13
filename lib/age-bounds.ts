/** CampAgeGroup stores whole years and grades. Keep month cutoffs in the label. */
export function validAgeBounds(row: unknown): boolean {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  const { minAge, maxAge, minGrade, maxGrade } = row as Record<string, unknown>;
  function range(min: unknown, max: unknown, floor: number) {
    const valid = (n: unknown) => n == null ||
      (typeof n === 'number' && Number.isInteger(n) && n >= floor && n <= 2147483647);
    return valid(min) && valid(max) && (min == null || max == null || min <= max);
  }
  return range(minAge, maxAge, 0) && range(minGrade, maxGrade, -1);
}
