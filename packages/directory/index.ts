/** Host applications supply their own records, eligibility and persistence. */
export type Area = { slug: string; name: string; cities: readonly string[] };
export type Directory = {
  brand: string;
  origin: string;
  region: string;
  item: string;
  items: string;
  areas: readonly Area[];
};

export function validSlug(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 100 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

export function defineDirectory(config: Directory) {
  const { origin } = config;
  if (new URL(origin).origin !== origin || !origin.startsWith('https://')) throw new Error('Use an HTTPS origin');
  if (![config.brand, config.item, config.items, config.region].every(s => s.trim()))
    throw new Error('Missing directory labels');
  const bySlug = new Map(config.areas.map(area => [area.slug, area]));
  if (bySlug.size !== config.areas.length || config.areas.some(a => !a.name.trim() || !validSlug(a.slug)))
    throw new Error('Invalid or duplicate directory area');

  function canonical(path: string) {
    const url = new URL(path, origin);
    if (!path.startsWith('/') || url.origin !== origin || url.username || url.password)
      throw new Error('Expected a local directory path');
    return url.href;
  }

  return {
    ...config,
    canonical,
    name: (slug: string) => bySlug.get(slug)?.name ?? slug,
    includes: (slug: string, city: string) =>
      !!city.trim() && !!bySlug.get(slug)?.cities.some(c => normalize(c) === normalize(city)),
    countLabel: (count: number) => count + ' ' + (count === 1 ? config.item : config.items),
    options: (existing: string[] = []) => [...new Set([...bySlug.keys(), ...existing])],
    // Host selects and orders public records. Project only the two public fields.
    itemList: (rows: readonly { name: string; path: string }[]) => ({
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      numberOfItems: rows.length,
      itemListElement: rows.map(({ name, path }, i) => ({
        '@type': 'ListItem', position: i + 1, name, url: canonical(path),
      })),
    }),
  };
}

/** Preserve unrestricted access only for a caller already granted it.
 * An empty assignment or an out-of-scope selection grants no rows. */
export function selectedScope(allowed: readonly string[] | undefined, selected?: string) {
  if (!selected) return allowed ? [...allowed] : undefined;
  return !allowed || allowed.includes(selected) ? [selected] : [];
}

/** Compare stable identities, so reorderings and edits never create a
 * second notification. Pass only visible items matching this search. */
export function matchChanges<T>(matches: readonly T[], id: (item: T) => string, acknowledged: readonly string[]) {
  const seen = new Set(acknowledged);
  const current = new Map(matches.map(item => [id(item), item]));
  const added = [...current].filter(([key]) => !seen.has(key)).map(([, item]) => item);
  return { added, all: [...current.values()], ids: [...current.keys()] };
}

/** Persist only explicitly offered values. */
export type Facets = Record<string, readonly (string | number)[]>;
export function parseSelection<F extends Facets>(facets: F, input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const entries = Object.entries(input);
  for (const [key, value] of entries) {
    if (!Object.hasOwn(facets, key) || !facets[key].includes(value)) return null;
  }
  return Object.fromEntries(entries) as Partial<{ [K in keyof F]: F[K][number] }>;
}

export type AreaSummary = { communitySlug: string; displayName: string; cities?: string[]; count: number };

/** Search actual venues. Configured coverage alone cannot promise a result. */
export function areaCards(areas: readonly AreaSummary[], query: string, limit = 4) {
  const term = normalize(query);
  const hits = (text: string) => normalize(text).includes(term);
  return areas.flatMap(area => {
    const cities = area.cities ?? [];
    if (area.count < 1 || (!hits(area.displayName) && !cities.some(hits))) return [];
    const visible = [...cities].sort((a, b) => Number(hits(b)) - Number(hits(a))).slice(0, limit);
    return [{ ...area, visible, remaining: cities.length - visible.length }];
  });
}
