import { expect, it } from 'vitest';
import {
  advertisedWeeks,
  datedBooking,
  publicScheduleLink,
  unlistedWeeks,
} from '@/lib/ingestion/catalog-checks';

it('reads eleven application choices and identifies the seven missing weeks without using a model', () => {
  const options = [
    'June 7–11',
    'June 14–18',
    'June 21–25',
    'June 28 – July 2',
    'July 5–9',
    'July 12–16',
    'July 19–23',
    'July 26–30',
    'Aug 2–6',
    'Aug 9–13',
    'Aug 16–20',
  ];
  const form =
    '<title>Sous Chef Camp 2027 Application</title>' +
    options
      .map(
        (option) =>
          `<label><span role="checkbox" aria-label="${option}, 1pm–4pm"></span>${option}, 1pm–4pm</label>`,
      )
      .join('');
  const found = advertisedWeeks(form, 2027);
  expect(found).toHaveLength(11);
  expect(found[3]).toBe('2027-06-28/2027-07-02');
  expect(unlistedWeeks(found, found.slice(0, 4))).toEqual(found.slice(4));
  expect(unlistedWeeks(found, found)).toEqual([]);
  expect(unlistedWeeks(found, found.slice(0, 1))).toEqual([]);
  expect(advertisedWeeks(form, 2028)).toEqual([]);
  expect(advertisedWeeks(form.replace('2027', '2026 and 2027'), 2027)).toEqual([]);
  expect(
    advertisedWeeks(
      '<h1>Camp 2027</h1><option>June 31–July 2</option><p>July 1-5</p><label>July 7–11, 2026</label>',
      2027,
    ),
  ).toEqual([]);
});

it('checks public forms only and avoids treating identifiers or current dates as old bookings', () => {
  const form = 'https://docs.google.com/forms/d/e/1FAIpQLabcdefghijklmn/viewform?usp=header';
  expect(publicScheduleLink(form)).toBe(true);
  for (const url of [
    form.replace('viewform', 'formResponse'),
    form.replace('google.com', 'google.com.example'),
    'https://user:pass@example.com/summer',
    'https://example.org/account',
    'https://example.org/pay?token=foo',
  ])
    expect(publicScheduleLink(url), url).toBe(false);
  expect(datedBooking('https://studio.example/ws?date=08/10/26', 2027)).toBe(2026);
  expect(datedBooking('https://studio.example/ws?date=2027-06-08&id=2025', 2027)).toBeUndefined();
});
