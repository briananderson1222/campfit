export function sharedSlugs(input: string | string[] | undefined) {
  if (typeof input !== 'string') return [];
  return [...new Set(input.split(',').map(value => value.trim())
    .filter(slug => /^[a-z0-9][a-z0-9_-]{0,199}$/i.test(slug)))].slice(0, 3);
}

export function invitePath(code: string | null, slugs: string[]) {
  const query = new URLSearchParams();
  if (code) query.set('ref', code);
  const camps = sharedSlugs(slugs.join(','));
  if (camps.length) query.set('camps', camps.join(','));
  return query.size ? '/invite?' + query.toString() : '/invite';
}
