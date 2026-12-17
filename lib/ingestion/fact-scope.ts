import { providerHeading } from './program-headings';
import { venueHeading } from './venue-programs';

// An early scheduled recheck asks only for the facts that expired. Each fact
// maps to the exact schema paths a full extraction uses for it. The program
// name and enrollment link are context for selecting this listing's item on
// the page and for the program check. They are never proposed from a
// focused read.
const factPaths: Record<string, RegExp> = {
  schedules: /^items\[\]\.schedules\[\]\./,
  ageGroups: /^items\[\]\.ageGroups\[\]\./,
  pricing: /^items\[\]\.pricing\[\]\./,
  registrationStatus: /^items\[\]\.registrationStatus$/,
  registrationOpenDate: /^items\[\]\.registrationOpenDate$/,
  registrationCloseDate: /^items\[\]\.registrationCloseDate$/,
  description: /^items\[\]\.description$/,
};
const contextPaths = new Set(['items[].name', 'items[].applicationUrl']);

/** Facts a focused read can ask for, or null when any requested field is unsupported. */
export function supportedFacts(facts: readonly string[] | null | undefined): string[] | null {
  if (!facts?.length) return null;
  const unique = [...new Set(facts)];
  if (unique.length !== facts.length || unique.some((f) => !Object.hasOwn(factPaths, f))) return null;
  return unique.sort();
}

/** Whether a schema path belongs to the requested facts (context excluded). */
export function inFactScope(path: string, facts: readonly string[]) {
  return facts.some((f) => factPaths[f]?.test(path));
}

/** Whether a schema path may be sent with a focused read. */
export function sentWithFacts(path: string, facts: readonly string[]) {
  return contextPaths.has(path) || inFactScope(path, facts);
}

// Raw proposals use indexed paths (`items[0].schedules[1].startDate`).
export function unindexedPath(path: string) {
  return path.replace(/\[\d+\]/g, '[]');
}

// Reviewed deterministic readers select their own fields and cannot answer
// an arbitrary subset. Those listings keep their ordinary schedule.
// A listing matched by a staff heading is read whole for the same reason.
export function specialReader(row: { websiteUrl: string | null; area?: string | null; slug?: string | null; name: string; heading?: string | null }) {
  if (!row.websiteUrl || row.heading?.trim()) return true;
  // Both match an exact community, page, slug and listing name.
  const [area, slug] = [row.area ?? '', row.slug ?? ''];
  return !!(venueHeading(row.websiteUrl, area, slug, row.name) || providerHeading(row.websiteUrl, area, slug, row.name));
}
