/**
 * What the line a fact cites settles on its own. A session whose first or
 * last day arrived alone takes the other from a line that writes both days in
 * full. A town cited from a P.O. Box line is not where the camp meets.
 */
import { describe, expect, it } from 'vitest';
import type { ExtractionProposal } from '@kontourai/traverse';

import { numericRangeLine } from '@/lib/ingestion/session-range-line';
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
