/**
 * A provider's hub page lists its camps at one place, each linked to a page
 * of its own and named almost alike: "Nike Baseball Camp at Regis University"
 * and "Nike Basketball Camp Regis University". Link intake kept two of five.
 */
import { expect, it } from 'vitest';
import type { ExtractionProposal } from '@kontourai/traverse';
import { groupDiscoveryItems } from '@/lib/ingestion/discovery-item-grouping';
import { draftCampType } from '@/lib/admin/crawl-onboarding-repository';

const HUB = 'https://sports.example.test/welcome/regis';
const CAMPS = [
  ['Nike Basketball Camp Regis University', 'https://sports.example.test/basketball/regis'],
  ['Nike Baseball Camp at Regis University', 'https://sports.example.test/baseball/regis1'],
  ['Nike Girls Lacrosse Camp at Regis University', 'https://sports.example.test/lacrosse/girls-regis'],
  ['Nike Boys Lacrosse Camp at Regis University', 'https://sports.example.test/lacrosse/boys-regis'],
  ['Nike Soccer Camp at Regis University', 'https://sports.example.test/soccer/regis'],
] as const;
const page = CAMPS.map(([name, url]) => `-   [${name}](${url})`).join('\n');
const at = (text: string) => `chars:${page.indexOf(text)}-${page.indexOf(text) + text.length}`;
const say = (fieldPath: string, candidateValue: string, excerpt: string, pathIndices?: number[]): ExtractionProposal =>
  ({ fieldPath, candidateValue, confidence: 0.9, provenance: { excerpt, locator: at(excerpt) }, extractor: 'test', ...(pathIndices ? { pathIndices } : {}) });

it('keeps every camp the page links to a page of its own, however alike the names', () => {
  const numbered = CAMPS.flatMap(([name, url], index) => [
    say('items[].name', name, `[${name}](${url})`, [index]),
    say('items[].detailUrl', url, `[${name}](${url})`, [index]),
  ]);
  const { items } = groupDiscoveryItems(numbered, HUB);
  expect(items.map(item => [item.name, item.detailUrl])).toEqual(CAMPS.map(([name, url]) => [name, url]));
});

it('binds an address quoted on its own to the name it is written straight after', () => {
  // The model gave every program under one unnumbered item, and quoted each address bare.
  const unnumbered = [...CAMPS.map(([name]) => say('items[].name', name, name)), ...CAMPS.map(([, url]) => say('items[].detailUrl', url, url))];
  const { items } = groupDiscoveryItems(unnumbered, HUB);
  expect(items.map(item => [item.name, item.detailUrl])).toEqual(CAMPS.map(([name, url]) => [name, url]));
});

it('still reads one program named twice, with one page or none, as one', () => {
  const twice = [
    say('items[].name', 'Nike Soccer Camp at Regis University', 'Nike Soccer Camp at Regis University', [0]),
    say('items[].detailUrl', CAMPS[4][1], `[Nike Soccer Camp at Regis University](${CAMPS[4][1]})`, [0]),
    { ...say('items[].name', 'Nike Soccer Camp at Regis University', 'Nike Soccer Camp at Regis University', [1]), candidateValue: 'Nike Soccer Camp at Regis University' },
    say('items[].detailUrl', CAMPS[4][1], `[Nike Soccer Camp at Regis University](${CAMPS[4][1]})`, [1]),
  ];
  expect(groupDiscoveryItems(twice, HUB).items).toHaveLength(1);
  const unlinked = [say('items[].name', CAMPS[0][0], CAMPS[0][0], [0]), say('items[].name', CAMPS[1][0], CAMPS[1][0], [1])];
  // No page of their own to tell them apart: the near-duplicate rule stands.
  expect(groupDiscoveryItems(unlinked, HUB).items).toHaveLength(1);
});

it('drafts a camp named for a school break as that kind, so its first crawl reads its own page', () => {
  expect(draftCampType('Winter Break Camp')).toBe('WINTER_BREAK');
  expect(draftCampType('Dream Big Winter Camp')).toBe('WINTER_BREAK');
  expect(draftCampType('Spring Break Nature Camp')).toBe('SCHOOL_BREAK');
  expect(draftCampType('School’s Out! Camp')).toBe('SCHOOL_BREAK');
  expect(draftCampType('Nike Soccer Camp at Regis University')).toBe('SUMMER_DAY');
  expect(draftCampType('Winter Park Summer Camp')).toBe('SUMMER_DAY');
});
