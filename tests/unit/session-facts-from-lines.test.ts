/**
 * What the line a fact cites settles on its own. A session whose first or
 * last day arrived alone takes the other from a line that writes both days in
 * full. A town cited from a P.O. Box line is not where the camp meets. A fee
 * is named by the line that states its amount. A link that is one of several
 * under the same words is not the camp's registration link.
 */
import { describe, expect, it } from 'vitest';
import type { ExtractionProposal } from '@kontourai/traverse';

import { numericRangeLine } from '@/lib/ingestion/session-range-line';
import { addressesUnderSameText } from '@/lib/ingestion/repeated-link';
import { assembleItems } from '@/lib/ingestion/traverse-item-grouping';

describe('a line that writes both days of a session', () => {
  it('reads two numeric dates joined by a dash or "to"', () => {
    expect(numericRangeLine('06/07/27 - 06/11/27')).toEqual({ start: '2027-06-07', end: '2027-06-11' });
    expect(numericRangeLine('  6/7/2027 to 6/11/2027 ')).toEqual({ start: '2027-06-07', end: '2027-06-11' });
    expect(numericRangeLine('Week 2: 06/28/27 – 07/02/27')).toEqual({ start: '2027-06-28', end: '2027-07-02' });
    // A session can cross New Year.
    expect(numericRangeLine('12/28/26 - 01/01/27')).toEqual({ start: '2026-12-28', end: '2027-01-01' });
  });

  it('reads nothing from a line that is not exactly one session', () => {
    for (const text of [
      '06/07/27',                               // one day
      '06/07 - 06/11',                          // no years
      '06/07/27 - 06/11',                       // one year only
      '06/11/27 - 06/07/27',                    // ends before it starts
      '06/07/27, 06/11/27',                     // a list, not a range
      '06/07/27 - 06/11/27 and 06/14/27 - 06/18/27',
      'June 1: 06/07/27 - 06/11/27',            // a third date
      '06/07/27 - 06/11/27\n06/14/27 - 06/18/27',
      '02/30/27 - 03/05/27',                    // not a calendar day
      '',
    ]) expect(numericRangeLine(text), text).toBeNull();
  });
});

describe('a session that arrived with one day only', () => {
  const fact = (fieldPath: string, value: unknown, excerpt: string, row: number): ExtractionProposal => ({
    fieldPath, pathIndices: [0, row], candidateValue: value,
    provenance: { excerpt, locator: `chars:${100 + row * 40}-${119 + row * 40}` }, extractor: 'test',
    producedBy: { model: 'fixture', requestDigest: `sha256:${'a'.repeat(64)}` },
  });
  const name: ExtractionProposal = {
    fieldPath: 'items[].name', pathIndices: [0], candidateValue: 'Paddling Camp',
    provenance: { excerpt: 'Paddling Camp', locator: 'chars:0-13' }, extractor: 'test',
    producedBy: { model: 'fixture', requestDigest: `sha256:${'a'.repeat(64)}` },
  };

  it('takes the first day from the line cited for the last day', () => {
    // The first day's own quote was not on the page, so only the last day arrived.
    const [item] = assembleItems([name,
      fact('items[].schedules[].endDate', '2027-06-11', '06/07/27 - 06/11/27', 0),
      fact('items[].schedules[].endDate', '2027-06-18', '06/14/27 - 06/18/27', 1),
    ]);
    expect(item!.schedules.map((row) => [row.startDate, row.endDate, row.label])).toEqual([
      ['2027-06-07', '2027-06-11', '06/07/27 - 06/11/27'],
      ['2027-06-14', '2027-06-18', '06/14/27 - 06/18/27'],
    ]);
    expect(item!.operatorWarnings.join(' ')).toContain('2 sessions arrived with one day only. The other day was read from the same line (e.g. "06/07/27 - 06/11/27")');
    expect(item!.operatorWarnings.join(' ')).not.toContain('dropped');
  });

  it('takes the last day from the line cited for the first day', () => {
    const [item] = assembleItems([name, fact('items[].schedules[].startDate', '2027-06-07', '06/07/27 - 06/11/27', 0)]);
    expect(item!.schedules).toMatchObject([{ startDate: '2027-06-07', endDate: '2027-06-11' }]);
  });

  it('leaves the session out when the line does not state the day that arrived', () => {
    // The last day given is not the one on the line: the line is not this session's.
    const [item] = assembleItems([name, fact('items[].schedules[].endDate', '2027-06-12', '06/07/27 - 06/11/27', 0)]);
    expect(item!.schedules).toEqual([]);
    expect(item!.operatorWarnings.join(' ')).toContain('1 session entry dropped');
  });

  it('changes nothing for a session that arrived whole', () => {
    const [item] = assembleItems([name,
      fact('items[].schedules[].startDate', '2027-06-07', '06/07/27 - 06/11/27', 0),
      fact('items[].schedules[].endDate', '2027-06-11', '06/07/27 - 06/11/27', 0),
    ]);
    expect(item!.schedules).toMatchObject([{ startDate: '2027-06-07', endDate: '2027-06-11' }]);
    expect(item!.operatorWarnings.join(' ')).not.toContain('one day only');
  });
});

describe('a mailing address in the page footer', () => {
  const fact = (fieldPath: string, value: unknown, excerpt: string): ExtractionProposal => ({
    fieldPath, pathIndices: [0], candidateValue: value,
    provenance: { excerpt, locator: 'chars:0-40' }, extractor: 'test',
    producedBy: { model: 'fixture', requestDigest: `sha256:${'a'.repeat(64)}` },
  });

  it('is not where the camp meets', () => {
    const box = '**Alder Adventures** PO Box 287, Boulder, CO 80306';
    const [item] = assembleItems([
      fact('items[].name', 'Alder Lake Overnight Camp', 'Alder Lake Overnight Camp'),
      fact('items[].city', 'Boulder', box), fact('items[].state', 'CO', box), fact('items[].zip', '80306', box),
      fact('items[].address', 'PO Box 287', box),
    ]);
    expect(item!.scalars.city).toBeUndefined();
    expect(item!.scalars.state).toBeUndefined();
    expect(item!.scalars.zip).toBeUndefined();
    expect(item!.scalars.address).toBeUndefined();
    expect(item!.refusedValues).toMatchObject({ city: ['Boulder'], state: ['CO'], zip: ['80306'], address: ['PO Box 287'] });
    expect(item!.operatorWarnings.join(' ')).toContain('a mailing address (a P.O. Box), not where the camp meets');
  });

  it('leaves a street address alone, however the box is written elsewhere', () => {
    const [item] = assembleItems([
      fact('items[].name', 'Alder Lake Overnight Camp', 'Alder Lake Overnight Camp'),
      fact('items[].city', 'Evergreen', 'Camp Alder Lake, 12 Boxelder Road, Evergreen, CO 80439'),
    ]);
    expect(item!.scalars.city?.candidateValue).toBe('Evergreen');
    for (const text of ['P.O. Box 9', 'P O Box 9', 'Post Office Box 9', 'po box 9']) {
      const [refused] = assembleItems([fact('items[].name', 'Alder Lake Overnight Camp', 'Alder Lake Overnight Camp'), fact('items[].city', 'Boulder', `${text}, Boulder, CO`)]);
      expect(refused!.scalars.city, text).toBeUndefined();
    }
  });
});

describe('a fee and the line that states it', () => {
  const fact = (fieldPath: string, value: unknown, excerpt: string, at: number, row?: number): ExtractionProposal => ({
    fieldPath, pathIndices: row === undefined ? [0] : [0, row], candidateValue: value,
    provenance: { excerpt, locator: `chars:${at}-${at + excerpt.length}` }, extractor: 'test',
    producedBy: { model: 'fixture', requestDigest: `sha256:${'a'.repeat(64)}` },
  });
  const name = fact('items[].name', 'Alder Lake Overnight Camp', 'Alder Lake Overnight Camp', 0);

  it('is named by its amount, whichever line the unit was read from', () => {
    // The unit arrived first, read from the line below the price.
    const [item] = assembleItems([name,
      fact('items[].pricing[].unit', 'PER_CAMP', '**Total Camp Hours** 145', 60, 0),
      fact('items[].pricing[].amount', 1505, '**Price** $1,505', 40, 0),
    ]);
    expect(item!.pricing).toMatchObject([{ amount: 1505, unit: 'PER_CAMP', label: '**Price** $1,505', locator: 'chars:40-56' }]);
  });
});

describe('a registration link on every row of a session table', () => {
  const page = [
    '# Alder Lake Overnight Camp',
    '[Financial help](https://alder.example/help)',
    '06/02/27 - 06/04/27 [Register Now](https://book.example/org?session=101)',
    '06/06/27 - 06/08/27 [**Register Now**](https://book.example/org?session=102)',
    '06/09/27 - 06/11/27 [register now](https://book.example/org?session=103)',
  ].join('\n');
  const fact = (fieldPath: string, value: unknown, excerpt: string): ExtractionProposal => ({
    fieldPath, pathIndices: [0], candidateValue: value,
    provenance: { excerpt, locator: 'chars:0-10' }, extractor: 'test',
    producedBy: { model: 'fixture', requestDigest: `sha256:${'a'.repeat(64)}` },
  });
  const name = fact('items[].name', 'Alder Lake Overnight Camp', 'Alder Lake Overnight Camp');

  it('counts the different addresses the page gives under one link text', () => {
    expect(addressesUnderSameText('https://book.example/org?session=101', page)).toEqual({ text: 'Register Now', addresses: 3 });
    expect(addressesUnderSameText('https://alder.example/help', page)).toEqual({ text: 'Financial help', addresses: 1 });
    expect(addressesUnderSameText('https://elsewhere.example/', page)).toBeNull();
    expect(addressesUnderSameText('https://book.example/org?session=101', undefined)).toBeNull();
  });

  it('is one session\'s sign-up, not the camp\'s registration link', () => {
    const link = '[Register Now](https://book.example/org?session=101)';
    const [item] = assembleItems([name, fact('items[].applicationUrl', 'https://book.example/org?session=101', link)], { preparedText: page });
    expect(item!.scalars.applicationUrl).toBeUndefined();
    expect(item!.refusedValues.applicationUrl).toEqual(['https://book.example/org?session=101']);
    expect(item!.operatorWarnings.join(' ')).toContain('3 different “Register Now” links, one for each session or option');
  });

  it('keeps a link that stands alone', () => {
    const [item] = assembleItems([name, fact('items[].applicationUrl', 'https://alder.example/help', '[Financial help](https://alder.example/help)')], { preparedText: page });
    expect(item!.scalars.applicationUrl?.candidateValue).toBe('https://alder.example/help');
    // The same address repeated under the same words is still one link.
    const twice = '[Register](https://alder.example/register)\n[Register](https://alder.example/register)';
    const [same] = assembleItems([name, fact('items[].applicationUrl', 'https://alder.example/register', '[Register](https://alder.example/register)')], { preparedText: twice });
    expect(same!.scalars.applicationUrl?.candidateValue).toBe('https://alder.example/register');
  });
});
