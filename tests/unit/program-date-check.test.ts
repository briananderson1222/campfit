import { it, expect } from 'vitest';
import { dateProgram } from '@/lib/ingestion/date-programs';
import { compareProgramDates } from '@/lib/ingestion/program-date-check';

const camp = {
  city: 'Denver',
  schedules: [
    {
      id: 's',
      label: 'Summer',
      startDate: '2027-06-21',
      endDate: '2027-06-25',
      startTime: null,
      endTime: null,
      earlyDropOff: null,
      latePickup: null,
    },
  ],
};
it('binds a unique program to an explicit season, age group, source and venue', () => {
  const url = 'https://www.denverartmuseum.org/en/summer-camps';
  const args = ['denver', 'creature-creations', 'Creature Creations'] as const;
  const program = dateProgram(url, ...args)!;
  expect(dateProgram(url + '/', ...args)).toBeUndefined();
  expect(dateProgram(url, 'boulder', args[1], args[2])).toBeUndefined();
  const text =
    '## 2027 Summer Camps\n## For Campers Ages 7-8\n### **Creature Creations**\n**June 21–25, 9:30 am–3:30 pm**';
  expect(compareProgramDates(text, program, camp)).toBe(1);
  expect(compareProgramDates(text, program, { ...camp, city: 'Aurora' })).toBeUndefined();
  for (const invalid of [
    text.replace('2027', '2026'),
    text.replace('7-8', '5-6'),
    text + '\n### Creature Creations',
    text + '\nRescheduled',
    text + '\nJuly 1, 2027',
    text.replace('21', '20'),
    text.replace('###', '## Other\n###'),
  ])
    expect(compareProgramDates(invalid, program, camp)).toBeUndefined();
});
it('requires every numbered session and a complete date set, ignoring adjacent camps', () => {
  const program = { city: 'Golden', heading: 'Mountain Leaders', ages: '' } as const;
  const text =
    '## **Mountain Leaders**\n## **Session 1 (9AM-4PM)**\n### **June 21-25, 2027**\n---\n## Another';
  const current = { ...camp, city: 'Golden' };
  expect(compareProgramDates(text, program, current)).toBe(1);
  for (const invalid of [
    text.replace('2027', '2026'),
    text.replace('1 (', '2 ('),
    text.replace('---', ''),
    text.replace('---', '## **Session 2 (9AM-4PM)**\n---'),
    text.replace('---', '## Another\n---'),
  ])
    expect(compareProgramDates(invalid, program, current)).toBeUndefined();
  expect(
    compareProgramDates(text, program, { ...current, schedules: [...camp.schedules, ...camp.schedules] }),
  ).toBeUndefined();
});
it('ignores years in image URLs but holds contradictory schedule text', () => {
  const program = { city: 'Woodland Park', heading: 'Winter Camp', ages: '' } as const;
  const current = {
    ...camp,
    city: program.city,
    schedules: [{ ...camp.schedules[0], startDate: '2027-01-29', endDate: '2027-01-31' }],
  };
  const text = '## Winter Camp\nJanuary 29-31, 2027\n![Snow](https://test.example/2026.jpg)';
  expect(compareProgramDates(text, program, current)).toBe(1);
  expect(compareProgramDates(text + '\nJanuary 29-31, 2026', program, current)).toBeUndefined();
});

it('keeps same-day expeditions distinct by trip, grade, departure and session code', () => {
  const program = dateProgram(
    'https://avid4.com/expedition-camps',
    'denver',
    'expedition-multi-sport',
    'Avid4 Expeditions • Multi-Sport',
  )!;
  const expedition = { ...camp.schedules[0], startDate: '2027-06-06', endDate: '2027-06-11' };
  const current = {
    city: 'Wheat Ridge',
    schedules: [
      { ...expedition, label: 'Steamboat · Grades 7–8 · COEX060627-1WEX' },
      { ...expedition, label: 'Curt Gowdy · Grades 9–12 · COEX060627-1WEX' },
    ],
  };
  const line = (grades: string, place: string, session: number) =>
    '**Expedition Multi-Sport ' +
    grades +
    ' ' +
    place +
    ' #COEX060627-1WEX** CO - Expedition Camp 06/06/27 - 06/11/27 ' +
    grades.replace('-', ' - ') +
    ' Open [Register Now](https://campscui.active.com/orgs/Avid4AdventureNew?season=1&session=' +
    session +
    ')';
  const first = line('7th-8th', 'Steamboat', 1);
  const second = line('9th-12th', 'Curt Gowdy', 2);
  const text = [
    '## Expedition FAQs',
    'Expeditions meet at [Peak Expeditionary School, 4617 Independence Street, Wheat Ridge Colorado 80033.]',
    '### Filter Available Camps',
    'SESSION LOCATION DATE GRADE STATUS REGISTRATION LINK',
    first,
    second,
    '## Expedition Multi-Sport',
  ].join('\n');
  expect(compareProgramDates(text, program, current)).toBe(2);
  for (const invalid of [
    text.replace('Wheat Ridge', 'Denver'),
    text.replace('Steamboat', 'Curt Gowdy'),
    text.replace('06/11/27', '06/11/26'),
    text.replace('7th - 8th', '5th - 6th'),
    text.replace('COEX060627', 'COEX060727'),
    text.replace(second, first),
    text.replace(first, first + '\n' + first),
    text.replace('Open', 'Canceled'),
    text.replace(first, '## Other dates\n' + first),
  ])
    expect(compareProgramDates(invalid, program, current)).toBeUndefined();
});

it('requires a unique grade-specific park and departure for an expedition with no location in its row', () => {
  const program = { city: 'Wheat Ridge', heading: 'Rock Climbing', ages: '' } as const;
  const schedule = { ...camp.schedules[0], label: 'Staunton · Grades 7–8 · COEX062127-1WEX' };
  const current = { city: program.city, schedules: [schedule] };
  const card =
    '## Expedition Rock Climbing\n**Location:** CO - Staunton State Park\n**Departure:** Wheat Ridge, CO\n**Grades:** 7th - 8th\n';
  const text = [
    '## Expedition FAQs',
    'Expeditions meet at [Peak Expeditionary School, 4617 Independence Street, Wheat Ridge Colorado 80033.]',
    '### Filter Available Camps',
    'SESSION LOCATION DATE GRADE STATUS REGISTRATION LINK',
    '**Expedition Rock Climbing 7th-8th #COEX062127-1WEX** CO - Expedition Camp 06/21/27 - 06/25/27 7th - 8th Open [Register Now](https://campscui.active.com/orgs/Avid4AdventureNew?season=1&session=2)',
    card,
  ].join('\n');
  expect(compareProgramDates(text, program, current)).toBe(1);
  for (const invalid of [
    text + card,
    text.replace('Staunton', 'Eldorado'),
    text.replace('Wheat Ridge, CO', 'Golden, CO'),
  ])
    expect(compareProgramDates(invalid, program, current)).toBeUndefined();
});
