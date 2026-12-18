import { describe, expect, it } from 'vitest';
import { datesPageLink } from '@/lib/ingestion/dates-page-link';

const page = 'https://www.camp.example/sports-camp/';
const html = (links: string) => `<html><body><nav>${links}</nav><h1>Sports Camp</h1></body></html>`;

describe('the page a site keeps its dates and rates on', () => {
  it('is the one same-site link with that label, however the menu repeats it', () => {
    const menu = '<a href="/dnr">Dates &amp; Rates</a><a href="/about">About</a>';
    expect(datesPageLink(html(menu + menu), page)).toEqual({ url: 'https://www.camp.example/dnr', label: 'Dates & Rates' });
    for (const label of ['Dates and Rates', '2027 Dates & Tuition', 'Rates &amp; Dates', 'Session Dates and Fees', 'Dates + Pricing 2027']) {
      expect(datesPageLink(html(`<a href="https://camp.example/when/">${label}</a>`), page)?.url).toBe('https://camp.example/when/');
    }
  });

  it('is nothing when the label is about something else or the link leaves the site', () => {
    for (const links of [
      '<a href="/calendar">Calendar</a><a href="/register">Register</a>',
      '<a href="/rentals">Rental Dates &amp; Rates for Groups</a>',
      '<a href="/blog/1">Important dates and how our rates compare</a>',
      '<a href="https://booking.example/dates">Dates &amp; Rates</a>',
      '<a href="mailto:office@camp.example">Dates &amp; Rates</a>',
      '<a href="/sports-camp#rates">Dates &amp; Rates</a>',
    ]) expect(datesPageLink(html(links), page)).toBeNull();
    expect(datesPageLink(undefined, page)).toBeNull();
    expect(datesPageLink(html('<a href="/dnr">Dates &amp; Rates</a>'), 'not a url')).toBeNull();
  });

  it('is nothing when two different pages carry the label', () => {
    expect(datesPageLink(html('<a href="/day/dates">Dates &amp; Rates</a><a href="/overnight/dates">Dates &amp; Rates</a>'), page)).toBeNull();
  });
});
