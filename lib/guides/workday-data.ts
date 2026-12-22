export const WORKDAY_CHECKED_ON = '2026-12-21';

export interface WorkdayCamp {
  slug: string;
  communitySlug: string;
  label: string;
  longestDay: string;
  ages: string;
  fullWeekWithCare: string;
  registration: string;
}

/**
 * Hand-checked hours, extended care costs and registration status for
 * standard five-day weeks in Denver. Verified directly on each provider's
 * website on WORKDAY_CHECKED_ON.
 */
export const WORKDAY_CAMPS: readonly WorkdayCamp[] = [
  {
    slug: 'colorado-academy',
    communitySlug: 'denver',
    label: 'Colorado Academy',
    longestDay: '7 AM–6 PM',
    ages: 'Grades 1–9',
    fullWeekWithCare: '$575 + $17.50/hr care',
    registration: 'Opens Jan 21',
  },
  {
    slug: 'dream-big',
    communitySlug: 'denver',
    label: 'Dream Big',
    longestDay: '7:30 AM–6 PM',
    ages: 'Pre-K–grade 5',
    fullWeekWithCare: '$960',
    registration: 'Open',
  },
  {
    slug: 'steve-kates',
    communitySlug: 'denver',
    label: 'Steve & Kate’s, Lowry',
    longestDay: '8 AM–6 PM',
    ages: 'Ages 5–12',
    fullWeekWithCare: '$575–$650 (lunch included)',
    registration: 'Not open yet',
  },
  {
    slug: 'adventure-camp-2nd-7th',
    communitySlug: 'denver',
    label: 'Avid4, Golden',
    longestDay: '8 AM–6 PM',
    ages: 'Grades 2–7',
    fullWeekWithCare: '$830 (through Dec 31)',
    registration: 'Open',
  },
  {
    slug: 'camp-galileo-lowry',
    communitySlug: 'denver',
    label: 'Camp Galileo, Lowry',
    longestDay: '8 AM–6 PM',
    ages: 'Grades K–8',
    fullWeekWithCare: '$665–$685',
    registration: 'Open',
  },
  {
    slug: 'urban-farm',
    communitySlug: 'denver',
    label: 'The Urban Farm',
    longestDay: '8 AM–5 PM',
    ages: 'Ages 4–13',
    fullWeekWithCare: '$700',
    registration: 'Open',
  },
  {
    slug: 'international-school-of-denver',
    communitySlug: 'denver',
    label: 'ISDenver, Lowry',
    longestDay: '8:30 AM–5:30 PM',
    ages: 'Ages 3–14',
    fullWeekWithCare: 'From $575 + care (lunch included)',
    registration: 'Opens Jan 13',
  },
  {
    slug: 'id-tech-day-camp-at-the-university-of-denver',
    communitySlug: 'denver',
    label: 'iD Tech at DU',
    longestDay: '8:30 AM–5 PM (Mon–Thu)',
    ages: 'Ages 7–17',
    fullWeekWithCare: 'From $1,109',
    registration: 'Open',
  },
  {
    slug: 'denver-zoo',
    communitySlug: 'denver',
    label: 'Denver Zoo',
    longestDay: '9 AM–5:30 PM',
    ages: 'Grades K–9',
    fullWeekWithCare: '$569 (K–5), $599 (6–9)',
    registration: 'Opens Jan 13',
  },
];
