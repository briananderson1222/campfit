type Venue = { city?: string | null; neighborhood?: string | null };

// A legacy city can be the directory default. An explicit warning from
// the source takes precedence over that default.
export function venueCity(camp: Venue) {
  const city = camp.city?.trim() ?? '';
  return city && camp.neighborhood?.toLowerCase().includes('outside of ' + city.toLowerCase()) ? '' : city;
}

export function venueLabel(camp: Venue) {
  const city = venueCity(camp);
  const district = camp.neighborhood?.trim();
  return [city, district?.toLowerCase() === city.toLowerCase() ? '' : district].filter(Boolean).join(' · ');
}

export function venueCities(camps: Venue[]) {
  return [...new Set(camps.map(venueCity).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en'));
}

export function requestedCity(camps: Venue[], requested?: string | string[]) {
  if (typeof requested !== 'string') return;
  return venueCities(camps).find((city) => city.toLowerCase() === requested.trim().toLowerCase());
}

// Venue placeholders. A provider that has not named the venue yet says so in
// many ways: "Location TBD", "Site To Be Determined", "Austin field to be
// announced", "2027 dates and locations to be announced", "the district has
// yet to name the host school". A date or line-up still to be announced is
// not a venue placeholder.
const UNNAMED = String.raw`(?:t\.?b\.?d\.?|t\.?b\.?a\.?|to\s+be\s+(?:announced|determined|confirmed|named|decided)|(?:not\s+yet|yet\s+to\s+be)\s+(?:announced|named|confirmed|determined)|coming\s+soon|announced\s+later)`;
const PLACE = String.raw`(?:locations?|sites?|venues?|fields?|facility|facilities|campus(?:es)?|address(?:es)?|places?|schools?|gyms?)`;
// A town can separate the place and its status (“meeting location in
// Golden is still to be announced”). Do not swallow a different subject
// such as “in Golden. Dates are TBD”.
const townPending = new RegExp(String.raw`\b${PLACE}\s+in\s+[\p{L}'-]+(?:\s+(?!(?:and|or|dates?|fees?|times?|registration)\b)[\p{L}'-]+){0,3}\s+(?:is|are)\s+(?:still\s+)?(?:pending|${UNNAMED})(?![a-z])`, 'iu');
const pendingPlace = new RegExp(String.raw`\b${PLACE}\s+(?:is|are)\s+(?:still\s+)?pending\b`, 'i');
const placeAfter = new RegExp(String.raw`\b${PLACE}\b[\s:(\-–—]*(?:(?:is|are|will\s+be|listed\s+as|given\s+as|shown\s+as|as|still|currently)\s+)*${UNNAMED}(?![a-z])`, 'i');
const placeBefore = new RegExp(String.raw`(?<![a-z])${UNNAMED}\s+${PLACE}\b`, 'i');
const yetToName = new RegExp(String.raw`\b(?:yet\s+to\s+|has\s+not\s+(?:yet\s+)?|have\s+not\s+(?:yet\s+)?)(?:name|named|announce|announced|confirm|confirmed|choose|chosen|select|selected|pick|picked)\s+(?:the\s+|a\s+|an\s+|its\s+|their\s+)?(?:host\s+)?${PLACE}\b`, 'i');
const bareUnnamed = /^(?:tbd|tba|n\/a|unknown|none|pending|to be (?:announced|determined))\.?$/i;
const severalSites = /^(?:multiple|various|several|many|all|different|rotating|varied)\b(?:[\s,]+[\w.'-]+){0,3}?[\s,]+(?:locations|sites|venues|campuses|schools|parks|fields|centers|branches)\b|\b(?:locations?|sites?|venues?)\s+vary\b|\bvar(?:y|ies)\s+by\s+(?:location|site|week|session|camp)\b|^various\b/i;
const seeElsewhere = /\bsee\s+(?:(?:the|this|that|our)\s+)?(?:row|cell|column|sheet|tab|website|site|web\s*site|page|below|above|schedule|description|list)\b/i;
const poBox = /\bp\.?\s*o\.?\s+box\b/i;

/** The address of a camp whose provider tells only enrolled families where it meets. */
export const WITHHELD_VENUE = 'Location shared after enrollment';
const withheld = /^(?:(?:exact\s+)?(?:location|address|venue|site)\s+(?:is\s+)?)?(?:shared|given|sent|provided|released)\s+(?:only\s+)?(?:(?:after|upon|on)\s+(?:enrollment|registration)|(?:to|with)\s+(?:enrolled|registered)\s+families)\.?$/i;

const unnamedVenue = (text: string) => townPending.test(text) || pendingPlace.test(text) || placeAfter.test(text) || placeBefore.test(text) || yetToName.test(text);

/** The address names a street location a family can drive to. */
export const streetAddress = (address: string | null | undefined) => {
  const value = address?.trim() ?? '';
  return /\b\d{1,6}[a-z]?(?:-\d+)?\s+(?:\d+(?:st|nd|rd|th)|[a-z])/i.test(value) && !addressPlaceholder(value);
};

/** What a non-street address says instead of a venue. */
export function addressPlaceholder(address: string | null | undefined): 'pending' | 'multiple' | 'note' | 'mailing' | 'withheld' | undefined {
  const value = address?.trim() ?? '';
  if (!value) return;
  if (withheld.test(value)) return 'withheld';
  if (bareUnnamed.test(value) || unnamedVenue(value)) return 'pending';
  if (severalSites.test(value)) return 'multiple';
  if (seeElsewhere.test(value)) return 'note';
  if (poBox.test(value)) return 'mailing';
}

/**
 * The address to hand to a map, calendar or search engine. Empty for a
 * private location, whose text is for families to read, not a place to find.
 */
export const mappableAddress = (address: string | null | undefined) =>
  addressPlaceholder(address) === 'withheld' ? '' : address?.trim() ?? '';

/**
 * True when the provider has not named the venue yet: the address itself is a
 * placeholder, or there is no street address and the name or description says
 * the location is still to be announced. A real street address always wins,
 * so a multi-site description never hides a published venue.
 * Pure text check: no geocoding, no lookups, nothing is filled in.
 */
export function pendingVenue(name: string, description: string | null, address: string | null): boolean {
  const placeholder = addressPlaceholder(address);
  if (placeholder === 'pending') return true;
  if (placeholder === 'withheld') return false;
  if (streetAddress(address)) return false;
  return unnamedVenue([name, description ?? ''].join(' \n '));
}
