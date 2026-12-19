// How a listing is titled wherever it is shown: the program as the title, and
// the provider once, on the line under it. No server imports: client
// components use this.

type Named = {
  name: string;
  organizationName?: string | null;
  /** The provider record's name. Often derived from a domain, so it is matched against, never shown. */
  providerName?: string | null;
  city?: string | null;
  neighborhood?: string | null;
  address?: string | null;
  /**
   * Places anywhere in the directory (cities, neighborhoods, streets) that the
   * name mentions: "Lowry" in "Camp Galileo – Lowry" even when this listing's
   * own neighborhood is blank. Matched whole, so "Moab Adventure" stays a program.
   */
  namePlaces?: readonly string[] | null;
};

const SEPARATOR = /\s+[•·–—|-]\s+/;

/** Letters and digits only, lower case, "&" read as "and". */
export function nameKey(text: string) {
  return text.toLowerCase().replace(/&/g, 'and').replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * The program title and the provider line. A name written "Provider – Program"
 * or "Program · Provider" is split when that part names the provider exactly
 * (its organization or provider record), and the rest is more than the place
 * it meets ("Swimming Simply – Wheat Ridge" and "Camp Galileo – Lowry" stay
 * whole). The provider line is
 * left out when the title already says it.
 */
export function listingTitle(camp: Named): { title: string; provider: string | null } {
  const name = camp.name.trim();
  const organization = camp.organizationName?.trim() || null;
  const owners = [organization, camp.providerName?.trim()].filter((value): value is string => !!value).map(nameKey);
  const places = [camp.city, camp.neighborhood].filter((value): value is string => !!value?.trim()).map(nameKey);
  const parts = name.split(SEPARATOR);
  if (parts.length >= 2 && owners.length) {
    const first = parts[0]!;
    const last = parts[parts.length - 1]!;
    for (const [brand, rest] of [
      [first, name.slice(first.length).replace(/^\s*[•·–—|-]\s*/, '')],
      [last, name.slice(0, name.length - last.length).replace(/\s*[•·–—|-]\s*$/, '')],
    ] as const) {
      const restKey = nameKey(rest);
      const atPlace = places.some((place) => restKey === place || restKey.startsWith(place)) ||
        (camp.namePlaces ?? []).some((place) => nameKey(place) === restKey) ||
        (!!camp.address && restKey.length > 3 && nameKey(camp.address).includes(restKey));
      if (owners.includes(nameKey(brand)) && restKey && !atPlace) {
        return { title: rest, provider: organization ?? brand.trim() };
      }
    }
  }
  const shown = organization && !nameKey(name).includes(nameKey(organization)) ? organization : null;
  return { title: name, provider: shown };
}
