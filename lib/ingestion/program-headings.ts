// Reviewed headings on a shared program page. Never strip a venue or
// provider from arbitrary names (many branches run the same program).
const lakewoodPages = new Set([
  'https://www.lakewood.org/Government/Departments/Community-Resources/Programs-and-Activities/Camps',
  'https://www.lakewoodco.gov/Local-Government/Departments/Community-Resources/Programs-and-Activities/Camps',
]);

const headings = new Map([
  ['summer-day-camp', 'Camp E.C.O.'],
  ['galaxy-5-6', 'Camp Galaxy'],
  ['odassy-7-9', 'Camp Odyssey'],
]);

export const lakewoodHeadings = [...headings.values()];
export const venueReader = 'brighton-day-programs-v1';
export const sectionReader = 'lakewood-program-ages-v1';

export function providerHeading(url: string, community: string, slug: string, listing: string) {
  if (community !== 'denver' || !lakewoodPages.has(url)) return;
  const heading = headings.get(slug);
  if (heading && listing === 'Lakewood • ' + heading) return heading;
}

export const ageCheck = 'traverse:program-ages-v1';
export const openingCheck = 'traverse:registration-opening-v1';
export function factLabel(model?: string | null) {
  if (model === ageCheck) return 'Program ages or grades only';
  if (model === openingCheck) return 'Public registration opening only';
}
