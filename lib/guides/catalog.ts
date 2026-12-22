import { routes } from '@/lib/routes';

export const WORKDAY_GUIDE_SLUG = 'denver-full-workday-camps';
export const JANUARY_GUIDE_SLUG = 'january-camp-registration';

export interface GuideSummary {
  slug: string;
  path: string;
  title: string;
  description: string;
  checkedOn: string;
}

export const GUIDES: readonly GuideSummary[] = [
  {
    slug: WORKDAY_GUIDE_SLUG,
    path: routes.guide(WORKDAY_GUIDE_SLUG),
    title: 'Denver summer camps that cover a full workday',
    description:
      'Nine Denver-area day camps that run to 5 PM or later, comparing full-week hours, extended care fees and registration dates.',
    checkedOn: '2026-12-21',
  },
  {
    slug: JANUARY_GUIDE_SLUG,
    path: routes.guide(JANUARY_GUIDE_SLUG),
    title: 'Denver-area camp registration: what opens in January 2027',
    description:
      'January 2027 opening dates and times for Denver-area summer camps, early-access windows, account prep and refund rules.',
    checkedOn: '2026-12-21',
  },
];

export const GUIDE_PATHS: readonly string[] = [
  routes.guides(),
  ...GUIDES.map((guide) => guide.path),
];

/** Format a civil YYYY-MM-DD date ("December 21, 2026") without timezone drift. */
export function formatCheckedDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}
