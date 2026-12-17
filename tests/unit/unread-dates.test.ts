import { expect, it } from 'vitest';
import { prepareAndChunk } from '@kontourai/traverse';
import { unreadDates, unreadDatesNote } from '@/lib/ingestion/unread-dates';

const now = new Date('2026-12-17T18:00:00Z');
const page = (main: string, extra = '') =>
  `<!DOCTYPE html><html><body><nav><a href="/">June 1, 2027 open house</a></nav>${extra}<main>${main}<p>Bring a hat. Camp runs 9am-3pm.</p></main><footer><p>Next gala: June 30, 2027</p></footer></body></html>`;
const read = (html: string) => prepareAndChunk(html, 'html').fullText;

it('names dated phrases a visitor sees that the extraction text does not contain', () => {
  // A sidebar and a form are left out of the text a model reads.
  const html = page(
    '<h1>Harvest Week</h1><aside><p>June 14-18, 2027 Ages 5-8</p><p>June 21 – 25, 2027 Ages 9-12</p></aside><form><p>Waitlist opens January 4th, 2027</p></form>',
  );
  const text = read(html);
  expect(text).not.toContain('June 14-18, 2027');
  expect(unreadDates(html, text, now)).toEqual(['June 14-18, 2027', 'June 21 – 25, 2027', 'January 4th, 2027']);
  expect(unreadDatesNote(['June 14-18, 2027', 'June 21 – 25, 2027', 'July 5-9, 2027', 'July 12-14, 2027'])).toBe(
    'The page mentions “June 14-18, 2027”, “June 21 – 25, 2027”, “July 5-9, 2027” and 1 more in a part of the page the crawler leaves out, such as a banner, sidebar, form or list of links. No session here comes from that text. Compare the provider page.',
  );
});

it('reports nothing when the extraction read the dates, however they were marked up', () => {
  const html = page('<h1>Harvest Week</h1><p><strong>June 14-18, 2027</strong> Ages 5-8</p><ul><li>June 28 &ndash; July 2, 2027</li></ul>');
  const text = read(html);
  expect(text).toContain('**June 14-18, 2027**');
  expect(unreadDates(html, text, now)).toEqual([]);
});

it('ignores footers, menus, the site banner, hidden text, past dates and dates without a year', () => {
  const html = page(
    '<h1>Harvest Week</h1><aside><p>March 3, 2026 recap</p><p>Starts June 14</p><p hidden>July 5-9, 2027</p><p>Opens February 8th</p><p>2027 season</p></aside>',
    '<header><ul><li>Winter gala (February 26-28, 2027)</li></ul></header>',
  );
  expect(unreadDates(html, read(html), now)).toEqual([]);
  // A header inside the main content is the page's own, not the site's.
  const banner = page('<header><p>Way Back Weeks</p><p>June 14-18, 2027 Ages 5-8</p></header>');
  expect(unreadDates(banner, read(banner), now)).toEqual(['June 14-18, 2027']);
});

it('keeps adjacent blocks apart and caps the list', () => {
  const weeks = Array.from({ length: 10 }, (_, i) => `<div>June ${i + 1}, 2027</div>`).join('');
  const html = page('<h1>Harvest Week</h1><aside>' + weeks + '</aside>');
  const found = unreadDates(html, read(html), now);
  expect(found).toHaveLength(8);
  expect(found[0]).toBe('June 1, 2027');
});

it('reads the page title block itself: a header in the main content that holds the h1 (Traverse 5.1.6)', () => {
  const html = page('<header><h1>Way Back Weeks</h1><p>June 14-18, 2027 Ages 5-8</p><p>July 12-14, 2027 Ages 9-12</p></header>');
  const text = read(html);
  expect(text).toContain('# Way Back Weeks');
  expect(text).toContain('June 14-18, 2027 Ages 5-8');
  expect(unreadDates(html, text, now)).toEqual([]);
});
