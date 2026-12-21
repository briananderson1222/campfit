/** Same person by name, ignoring case, spacing and punctuation. */
export function sameStaffName(a: string | null | undefined, b: string | null | undefined): boolean {
  const key = (v: string | null | undefined) => (v ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return Boolean(key(a)) && key(a) === key(b);
}
