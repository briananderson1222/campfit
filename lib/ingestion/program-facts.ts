import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { matchReviewedFacts, type ReviewedFacts } from '@kontourai/directory';

export type ProgramFacts = {
  area: string;
  slug: string;
  name: string;
  city: string;
  type: string;
  page: string;
  ages: [string, number | null, number | null, number | null, number | null][];
  opens: string | null;
  time: string | null;
  status: string;
};
export type ProgramRule = ReviewedFacts & {
  scope: 'ages' | 'opening';
  slug: string;
  // Separate from the age check. The reviewed replacement has registration
  // instructions but gives no opening date. Never infer this from a missing row.
  replacedRegistration?: boolean;
};
function subject(row: Pick<ProgramFacts, 'area' | 'slug' | 'name' | 'city' | 'type'>) {
  return JSON.stringify([row.area, row.slug, row.name, row.city, row.type]);
}
function summer(slug: string, name: string, city = 'Denver', area = 'denver') {
  return { slug, subject: subject({ slug, name, city, area, type: 'SUMMER_DAY' }) };
}

// Reviewed 16 Dec 2026 against two independent reads per page. Pin all
// program text, including other seasons and qualifiers. No learning on fetch.
export const programRules: readonly ProgramRule[] = [
  {
    ...summer('denver-zoo', 'Denver Zoo'),
    scope: 'ages',
    page: 'https://denverzoo.org/safari-camps/',
    digest: '82b73d553cdd411fbc03955ef49574b43afc659048ae0a95ccca1bdee5e8ef89',
    // Summer Safari only. Registration weekdays are ambiguous across seasons.
    rows: [['Summer Safari · grades K–9', '-', '-', 0, 9]],
    expires: Date.parse('2027-01-05'),
  },
  {
    ...summer('friend-assembly-studio', 'Friend Assembly Studio'),
    scope: 'opening',
    page: 'https://friendassembly.com/kids-classes',
    digest: '8004c06178868302c360915039747dbd71fbdd6750ba55bc3d0e221e6371f79f',
    rows: [['2027-01-08', '9:00 AM', 'COMING_SOON']],
    expires: Date.parse('2027-01-01'),
  },
  {
    ...summer('capoeira-kids', 'Afro-Brazilian Arts Camp'),
    scope: 'ages',
    page: 'https://ucacolorado.com/kids/',
    digest: '54d5f5d909c8436c98e95a72d9882453239eb806b6ea0caa143901e7ea5af5c6',
    // July is estimated. The specific weeks on this page are from 2026.
    rows: [['Ages 7–12', 7, 12, '-', '-']],
    expires: Date.parse('2027-06-01'),
  },
  {
    ...summer('cmzoo-summer-camp', 'Cheyenne Mountain Zoo Summer Camps', 'Colorado Springs', 'pikes-peak'),
    scope: 'opening',
    page: 'https://www.cmzoo.org/events-programs/camps-classes/summer-camps/',
    digest: '0080ce2e0e361c6ec2fbd4e243e53afb7fd2f728c2cc490ef378c31b46dfd8b8',
    // Public opening. Members can register a week earlier. No time given.
    rows: [['2027-02-08', false, 'COMING_SOON']],
    expires: Date.parse('2027-02-01'),
  },
  {
    ...summer('park-hill-dance-academy', 'Park Hill Dance Academy'),
    scope: 'ages',
    page: 'https://www.parkhilldance.com/summer-camps-2027',
    digest: 'ab0733a02e913cebcc3a0f18c53ec159950fbacb4b0c4a408b64d8481cc9e574',
    replacedRegistration: true,
    expires: Date.parse('2027-05-01'),
    rows: [
      ['Themed dance', 3, 9, '-', '-'],
      ['Aerial dance', 8, 18, '-', '-'],
      ['Intermediate intensive and choreography lab', 10, 18, '-', '-'],
      ['Advanced intensive', 12, 18, '-', '-'],
    ],
  },
];

export function programDigest(html: string) {
  const $ = load(html);
  $('script,style,header,footer,nav,noscript,template,[hidden],[aria-hidden=true]').remove();
  const text = [$('title').text(), $('body').text()].map((t) => t.replace(/\s+/g, ' ').trim()).join('\n');
  return createHash('sha256').update(text).digest('hex');
}
export function programMatch(row: ProgramFacts, digest: string, now: number, rules = programRules) {
  const key = subject(row);
  const rule = rules.find((r) => r.subject === key && r.page === row.page && now < r.expires);
  if (!rule) return;
  const rows =
    rule.scope === 'opening'
      ? [[row.opens ?? false, row.time ?? false, row.status]]
      : row.ages.map((age) => age.map((v) => v ?? '-'));
  if (matchReviewedFacts(rules, { subject: key, page: row.page, now, digest, complete: true, rows }))
    return rule;
}
