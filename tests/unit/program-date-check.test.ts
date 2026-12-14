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
  const text = '## **Mountain Leaders**\n## **Session 1 (9AM-4PM)**\n### **June 21-25, 2027**\n---\n## Another';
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
