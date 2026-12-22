import { describe, expect, it } from 'vitest';
import {
  askKey, draftMessage, groupQuestions, mailLink, noteKey, noteQuestions, startingPicks, targetKey, venueQuestion, type CampQuestions,
} from '@/lib/admin/provider-questions';

const place = { address: '', city: 'Denver', state: 'CO', zip: null };
const camp = (id: string, over: Partial<CampQuestions> = {}): CampQuestions => ({
  id, slug: id, name: 'Camp ' + id, area: 'denver', asks: ['What street address?'], notes: [], email: 'hi@river.example',
  group: { key: 'river', name: 'River Arts' }, ...over,
});

describe('venueQuestion', () => {
  it('asks only what the provider alone can answer', () => {
    expect(venueQuestion([], true, place, 2027)).toBe('Has the 2027 location been set? If so, what is the street address?');
    expect(venueQuestion(['No address'], false, place, 2027)).toContain('only after enrollment');
    expect(venueQuestion(['Venue name only'], false, { ...place, address: 'Cook Park' }, 2027)).toBe('What is the street address for Cook Park?');
    expect(venueQuestion(['Address ZIP 80206, recorded 80401'], false, { ...place, address: '1 Main St', zip: '80401' }, 2027))
      .toBe('Is this the right address? 1 Main St, Denver, CO 80401');
    // Staff can look these up.
    expect(venueQuestion(['State missing', 'ZIP missing'], false, { ...place, address: '1 Main St' }, 2027)).toBeUndefined();
    expect(venueQuestion([], false, place, 2027)).toBeUndefined();
  });
});

describe('provider messages', () => {
  const note = { id: 'f1', opened: '2026-12-12', text: 'Owner was rude. Call back.', asks: [] as string[] };

  it('puts one provider’s camps in one message and keeps other communities and unlinked camps apart', () => {
    const groups = groupQuestions([camp('a'), camp('b'), camp('c', { area: 'austin' }), camp('d', { group: undefined })]);
    expect(groups.map((g) => [g.name, g.camps.map((c) => c.id)])).toEqual([
      ['River Arts', ['a', 'b']], ['River Arts', ['c']], ['Camp d', ['d']],
    ]);
  });

  it('leaves staff notes out until someone picks one', () => {
    const [group] = groupQuestions([camp('a', { notes: [note] }), camp('b', { asks: [], notes: [{ ...note, id: 'f2' }] })]);
    const picks = startingPicks(group);
    const draft = draftMessage(group, picks);
    expect(draft).toContain('Camp a\n- What street address?\nhttps://camp.fit/c/denver/camps/a');
    expect(draft).not.toContain('rude');
    expect(draft).not.toContain('Camp b');
    picks.add(noteKey('b', 'f2'));
    expect(draftMessage(group, picks)).toContain('Camp b\n- Owner was rude. Call back.');
    picks.clear();
    expect(draftMessage(group, picks)).toBe('');
    expect(startingPicks(group).has(askKey('a', 0))).toBe(true);
  });

  it('links only to a usable address and a message short enough for mail apps', () => {
    const [group] = groupQuestions([camp('a', { email: 'office@river.example' }), camp('b'), camp('c')]);
    expect(group.email).toBe('hi@river.example');
    const link = mailLink(group, 'One\nTwo & three')!;
    expect(link).toBe('mailto:hi@river.example?subject=Your%20CampFit%20listing%3A%20River%20Arts&body=One%0D%0ATwo%20%26%20three');
    expect(mailLink(group, 'x'.repeat(2000))).toBeUndefined();
    expect(mailLink(group, ' ')).toBeUndefined();
    for (const email of [null, 'call us', 'a@b.example?bcc=c@d.example', 'a@b.example,c@d.example'])
      expect(groupQuestions([camp('a', { email })])[0].email).toBeNull();
  });
});

describe('staff notes', () => {
  it('turns a note’s topics into plain questions, without its wording', () => {
    const ask = (note: string) => noteQuestions(note, 2027);
    expect(ask('The ticket shows $210 and the program description shows $225.')).toEqual(['What are the 2027 fees?']);
    expect(ask('Confirm daily hours and registration availability.')).toEqual(['What are the daily start and end times?']);
    expect(ask('Confirm partner registration date. The location row and enrollment form give different openings.')).toEqual(['When does 2027 registration open?']);
    expect(ask('Ask Movement to correct the March 27–April 31 range and confirm tuition.')).toEqual(['What are the 2027 camp dates?', 'What are the 2027 fees?']);
    expect(ask('YMCA lists ages 6–8 and 6–9 on different Explorers pages.')).toEqual(['Which ages or grades can attend?']);
    // Already settled, or nothing a provider can answer.
    expect(ask('2027 dates are now on file. Keep the new dates and fees when completing the older review. https://x.example/dates')).toEqual([]);
    expect(ask('Check the new studio page.')).toEqual([]);
  });

  it('starts each topic once, ticked, and names who is asked', () => {
    const fee = 'What are the 2027 fees?';
    const [group] = groupQuestions([camp('a', { asks: [], notes: [
      { id: 'n1', opened: '2026-12-12', text: 'Fees differ.', asks: [fee] }, { id: 'n2', opened: '2026-12-13', text: 'Fee?', asks: [fee] }] })]);
    const draft = draftMessage(group, startingPicks(group));
    expect(draft.split(fee)).toHaveLength(2);
    expect(draft).not.toContain('Fees differ');
    expect(targetKey(group.target)).toBe('provider:river');
    expect(targetKey(groupQuestions([camp('d', { group: undefined })])[0].target)).toBe('camp:d');
  });
});
