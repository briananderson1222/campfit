import { reviewedDestination, type ReviewedMove } from '@kontourai/directory';
import { load } from 'cheerio';
import { bookingPage, discoveryRoot, unrelatedSchedule } from './date-links';
import type { DatePage, Subject } from './date-discovery';

// Independently checked provider moves. A monitor can collect private leads
// only. The landing page may be a home page rather than the program itself.
type Monitor = ReviewedMove & {
  name: string;
  location: RegExp;
  markers: RegExp[];
};
const expires = Date.UTC(2027, 8, 1);
const moves: Monitor[] = [
  {
    subject: 'denver/speed-and-strength-summer-camps-with-mighty-movement-academy',
    name: 'Speed and Strength Summer Camps with Mighty Movement Academy',
    location: /2245\s+Kearney\b/i,
    from: 'https://mightymovementacademy.com/',
    landing: 'https://www.mightymovement.com/',
    page: 'https://mightymovement.com/programs/summer-camp-age-8-16/',
    markers: [/Mighty Movement/i, /Denver.{0,30}Athletic Summer Camp/i],
    expires,
  },
  {
    subject: 'denver/wake-surf-camp-grommet-surf-camp',
    name: 'Wake Surf Camp (Grommet Surf Camp)',
    location: /Cherry Creek[\s\S]*Horsetooth/i,
    from: 'https://www.ilmadventures.com/kids-surf-camp-denver-co',
    landing: 'https://www.islandlakeadventures.com/surf-camp',
    page: 'https://www.islandlakeadventures.com/surf-camp',
    markers: [/Grommet Surf Camp/i, /Island Lake Marine/i, /Cherry Creek/i, /Horsetooth/i],
    expires,
  },
];

// A stored host can schedule a check but cannot authorize a destination.
function matchingMove(from: string, subject: Subject, now: number, host: string) {
  return moves.find(
    (rule) =>
      rule.subject === subject.area + '/' + subject.slug &&
      rule.from === from &&
      now < rule.expires &&
      subject.name === rule.name &&
      subject.city === 'Denver' &&
      rule.location.test(subject.address) &&
      host === new URL(rule.landing).hostname,
  );
}

export function monitorEligible(from: string, subject: Subject, now: number, host: string) {
  return !!matchingMove(from, subject, now, host);
}

export function programMove(
  from: string,
  subject: Subject,
  now: number,
  observed: { host: string; landing: string },
) {
  const rule = matchingMove(from, subject, now, observed.host);
  if (!rule) return;
  const page = reviewedDestination(moves, { subject: rule.subject, from, landing: observed.landing, now });
  if (
    page === rule.page &&
    discoveryRoot(page) === page &&
    !bookingPage(page) &&
    !unrelatedSchedule(new URL(page).pathname)
  )
    return rule;
}

// Use current page text only. An older age or date is a review hint and
// cannot update the family listing or grant publication permission.
export function programSignals(rule: Monitor, html: string) {
  const $ = load(html);
  $('script,style,noscript,footer,template,[hidden],[aria-hidden="true"]').remove();
  const text = $('body').text().replace(/\s+/g, ' ');
  if (!rule.markers.every((marker) => marker.test(text))) return;
  const ages = new Set<string>();
  for (const [, lo, hi] of text.matchAll(/\bages?\s+(\d{1,2})\s*[-–]\s*(\d{1,2})\b/gi)) {
    if (+lo > 0 && +hi > +lo && +hi <= 18) ages.add(+lo + '–' + +hi);
  }
  const seasons = new Set([...text.matchAll(/\b(20\d\d)\s+(?:summer\s+)?camp dates/gi)].map((m) => m[1]));
  return {
    ...(ages.size === 1 ? { providerAges: [...ages][0] } : {}),
    ...(seasons.size === 1 ? { scheduleYear: Number([...seasons][0]) } : {}),
  };
}

export function monitoredPage(proof: DatePage[]) {
  return proof.find((p) => p.monitor && p.reviewOnly && !p.error && p.ref && p.hash && p.url === p.final);
}
