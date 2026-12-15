import { expect, it } from 'vitest';
import { sessionDateRange } from '@/lib/date-format';

it('renders compact Denver date ranges with consistent spaces during hydration', () => {
  expect(sessionDateRange('2027-06-07', '2027-06-11')).toBe('Jun 7 – 11, 2027');
  expect(sessionDateRange('2027-06-28', '2027-07-02')).toBe('Jun 28 – Jul 2, 2027');
  expect(sessionDateRange('2026-12-30', '2027-01-02')).toBe('Dec 30, 2026 – Jan 2, 2027');
  expect(sessionDateRange('2027-07-01', '2027-07-01')).toBe('Jul 1, 2027');
});
