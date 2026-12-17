// Exact provider journeys reviewed with the 2027 schedules. A new destination,
// extra hop or changed query requires another review even on the same site.
const routes = new Map<string, string[]>([
  ['https://www.shredderski.com/holiday-camps', ['https://shredderski.com/holiday-camps']],
  ['https://artgaragedenver.com/summer-camp', ['https://www.artgaragedenver.com/summer-camp']],
  [
    'https://aerialcirqueoverdenver.com/aerial-camps/',
    ['https://aerialcirqueoverdenver.com/aerial-dance-summer-camp/'],
  ],
  [
    'https://tadagymnastics.com/camps/',
    ['https://tadagymnastics.com/camps', 'https://www.tadagymnastics.com/camps'],
  ],
  ['https://fussbally.com/youth-summer-soccer-camps/', ['https://fussbally.com/summer-camps']],
  [
    'https://www.swimmingsimply.com/swim-camp',
    [
      'https://swimmingsimply.com/swim-camp',
      'https://swimmingsimply.com/swim-camp/',
      'https://swimmingsimply.com/camps/',
    ],
  ],
  [
    'https://curiousjane.fun/camp/locations/aspen-academy-2027',
    ['https://curiousjane.fun/camp/locations/aspen-academy-2027/'],
  ],
  [
    'https://curiousjane.fun/camp/locations/camp-arise-church-2027',
    ['https://curiousjane.fun/camp/locations/camp-arise-church-2027/'],
  ],
  ['https://www.cheley.com/about/rates', ['https://www.cheley.com/dates-tuition/']],
  [
    'https://www.denvercenter.org/education/child-teen-acting-classes/',
    ['https://www.denvercenter.org/child-acting-classes/'],
  ],
]);

export const changedRoute = 'traverse-recrawl:program-mismatch: Schedule page moved.';
export const changedFormat =
  'traverse-recrawl:program-mismatch: Schedule format or document integrity changed.';

export function retryReviewedRoute(url: string, error: string) {
  // Only the earlier format guard can be recovered. Never retry a session
  // difference, an edit conflict or a subsequent move as a redirect repair.
  return (
    routes.has(url) && error === 'traverse-recrawl:program-mismatch: Check the provider URL and page format.'
  );
}

export function matchesScheduleRoute(requested: string, snapshot: { url: string; redirects?: string[] }) {
  const expected = [requested, ...(routes.get(requested) ?? [])];
  const observed = [...(snapshot.redirects ?? []), snapshot.url];
  return observed.length === expected.length && expected.every((url, i) => observed[i] === url);
}
