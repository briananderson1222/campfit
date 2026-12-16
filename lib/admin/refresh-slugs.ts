/** A malformed targeted request must never become a general queue refresh. */
export function parseRefreshSlugs(input: string | undefined, operation: string | undefined, limit: number) {
  if (!input && operation !== 'retry-empty' && operation !== 'retry-match' && operation !== 'stage-dates' && operation !== 'check-facts' && operation !== 'check-dates' && operation !== 'discover-dates') return undefined;
  const slugs = [...new Set((input ?? '').split(',').map(value => value.trim()))];
  if ((operation !== 'refresh' && operation !== 'stale-reviews' && operation !== 'retry-setup' && operation !== 'retry-extraction' && operation !== 'retry-empty' && operation !== 'retry-match' && operation !== 'stage-dates' && operation !== 'check-facts' && operation !== 'check-dates' && operation !== 'discover-dates') || slugs.length > limit ||
      slugs.some(slug => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))) {
    throw Object.assign(new Error('Check camp slugs, operation and limit'), { code: 'INVALID_REFRESH_SELECTION' });
  }
  return slugs;
}

// The preview and the run can see different rows. Never substitute another
// listing, or allow an ambiguous slug to consume a missing listing's spot.
export function exactDateSelection(
  requested: readonly string[] | undefined,
  selected: readonly { id: string }[],
  eligible: ReadonlyMap<string, string>,
) {
  if (!requested?.length || selected.length !== requested.length) return false;
  const missing = new Set(requested);
  for (const { id } of selected) {
    const slug = eligible.get(id);
    if (!slug || !missing.delete(slug)) return false;
  }
  return missing.size === 0;
}
