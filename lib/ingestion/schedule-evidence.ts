import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { compareOccurrences } from '@kontourai/directory';
import type { Camp } from '../types';
import { scheduleEvidence } from './schedule-evidence-2027';

// Only for schedules published as static, visible HTML. Keep text order,
// hierarchy, table layout, visibility and date attributes. Ignore tracking
// nonces and scripts. A different page must be inspected, never auto-pinned.
export function scheduleDigest(html: string, selector = 'body', preparedText?: string) {
  const $ = load(html);
  $('style,script,noscript').remove();
  const hash = createHash('sha256');
  const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
  hash.update(JSON.stringify(clean($('title').text())));
  const sections = $(selector).filter('body,section');
  const body = sections[0];
  if (sections.length !== 1) return;
  if (preparedText !== undefined) {
    // Traverse expands public body modules. Bind the extracted text AND
    // the original module markup so cell changes cannot hide in flat text.
    if (!preparedText.includes('2027') || !sections.find('div[data-column-id="body"][data-options]').length)
      return;
    hash.update(JSON.stringify(clean(preparedText)));
  } else if (!sections.text().includes('2027')) return;
  function visit(el: typeof body) {
    if (el.type !== 'tag') return;
    const attrs = Object.entries(el.attribs)
      .filter(
        ([name]) =>
          (preparedText !== undefined &&
            name === 'data-options' &&
            el.attribs['data-column-id'] === 'body') ||
          /^(?:class|style|hidden|title|aria-label|aria-hidden|alt|colspan|rowspan|datetime|data-.*(?:day|month|year|date|time|price|session).*)$/.test(
            name,
          ),
      )
      .sort();
    hash.update(JSON.stringify([el.tagName, attrs]));
    for (const node of el.children) {
      if (node.type === 'tag') visit(node);
      if (node.type === 'text' && clean(node.data)) hash.update(JSON.stringify(clean(node.data)));
    }
    hash.update('/');
  }
  visit(body);
  return hash.digest('hex');
}

// A pin connects the previously read provider schedule to independent
// source evidence. Do not use the current listing to construct both sides.
export function compareScheduleEvidence(html: string, slug: string, schedules: Camp['schedules']) {
  // The announcements carousel rotates independently of the swim schedule.
  const selector = scheduleEvidence[slug]?.section ?? 'body';
  return compareEvidenceDigest(scheduleDigest(html, selector), slug, schedules);
}
// A provider hub can use the same button text for several locations.
// Verify the reviewed hub and each bound link before requesting child pages.
export function hasVenueLinks(
  html: string,
  base: string,
  program: { hubDigest: string; linkLabel: string; venues: readonly { url: string; linkIndex: number }[] },
) {
  if (scheduleDigest(html) !== program.hubDigest) return false;
  const $ = load(html);
  $('script,style,noscript').remove();
  const links = $('a[href]')
    .toArray()
    .filter((a) => $(a).text().trim().replace(/\s+/g, ' ') === program.linkLabel)
    .map((a) => URL.parse($(a).attr('href')!, base)?.href);
  return program.venues.every(
    ({ url, linkIndex }) => links[linkIndex] === url && links.filter((href) => href === url).length === 1,
  );
}

export function linkedCalendar(
  html: string,
  base: string,
  documentUrl: string,
  label: string,
  seasonHeading?: string,
) {
  const $ = load(html);
  $('script,style,noscript').remove();
  if (
    /cancelled|canceled|postponed|rescheduled/i.test($('body').text()) ||
    !$('body').text().includes('2027')
  )
    return;
  if (
    seasonHeading &&
    ($('main').length !== 1 || !$('main').text().trim().replace(/\s+/g, ' ').startsWith(seasonHeading))
  )
    return;
  const links = $(seasonHeading ? 'main a[href]' : 'a[href]').filter(
    (_, el) => $(el).text().trim().replace(/\s+/g, ' ') === label,
  );
  if (links.length === 1 && URL.parse(links.attr('href')!, base)?.href === documentUrl) return documentUrl;
}
export function compareEvidenceDigest(hash: string | undefined, slug: string, schedules: Camp['schedules']) {
  const evidence = scheduleEvidence[slug];
  if (!evidence || hash !== evidence.digest) return;
  const date = (key: string, start: string, end: string) => ({ key, start, end, from: null, to: null });
  const saved = schedules
    .filter((s) => s.startDate?.startsWith('2027-'))
    .map((s) => date(s.label, s.startDate, s.endDate));
  const observed = evidence.sessions.map(([key, start, end]) => date(key, '2027-' + start, '2027-' + end));
  const result = compareOccurrences(saved, observed, { complete: true });
  return result.exact ? result.matched : undefined;
}
