import { expect, it } from 'vitest';
import { spamLinks, spamLinksNote } from '@/lib/ingestion/spam-links';

const page = 'https://rink.example/';
const tampered = `<main><h1>Learn to Skate</h1>
  <p>Schedules are available. <a href="https://first.example/x">slot deposit 5k</a> <a href="https://second.example/">Slot  Depo 10k</a></p>
  <p>Adult Skate <a href="https://third.example/">toto 4d</a> Hockey Skills</p>
  <p>Book a drop-in slot for private lessons. <a href="/register">Register here</a></p></main>`;

it('finds gambling-spam links to other sites and quotes their text, not where they go', () => {
  const found = spamLinks(tampered, page)!;
  expect(found).toEqual({ phrases: ['slot deposit 5k', 'slot depo 10k', 'toto 4d'], sites: 3 });
  const note = spamLinksNote(found);
  expect(note).toContain('“slot deposit 5k”');
  expect(note).toContain('3 other sites');
  expect(note).not.toMatch(/first\.example|second\.example/);
});

it('leaves an honest camp page alone', () => {
  const honest = [
    // Ordinary words that also appear in spam.
    `<a href="https://booking.example/">Book a time slot</a> <a href="https://tickets.example/">Casino Night fundraiser</a> <a href="https://x.example/">Jackpot bonus week</a>`,
    // One stray link is not a pattern, and neither are two links to one site.
    `<a href="https://first.example/">slot gacor</a>`,
    `<a href="https://first.example/a">slot gacor</a> <a href="https://first.example/b">togel</a>`,
    // The provider's own pages and subdomains.
    `<a href="/a">slot online</a> <a href="https://shop.rink.example/">togel</a> <a href="https://www.rink.example/b">judi online</a>`,
    // Spam words in text that is not a link, or in a long paragraph that is one.
    `<p>slot gacor togel toto 4d</p>`,
    `<a href="https://first.example/">${'We wrote an article about why sites get filled with slot gacor links. '.repeat(2)}</a><a href="https://second.example/">togel</a>`,
    `<a href="mailto:a@first.example">slot gacor</a> <a href="javascript:void(0)">togel</a>`,
  ];
  for (const html of honest) expect(spamLinks(html, page), html.slice(0, 60)).toBeUndefined();
  expect(spamLinks(tampered, 'not a url')).toBeUndefined();
});
