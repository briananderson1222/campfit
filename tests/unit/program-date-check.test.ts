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

it('requires both Ouray layouts to agree within a unique season and match every stored session', () => {
  const program = dateProgram(
    'https://campchiefouray.org/Summer-Camps-Programs/Availability-Registration',
    'denver',
    'camp-chief-ouray-day-camp',
    'Camp Chief Ouray • Day Camp',
  )!;
  const header = 'Age\nDates\nRates\nAvailability\n(Male Identifying)\nAvailability\n(Female Identifying)';
  const row = [
    '### Session C "Time Travel"',
    '5-14',
    'June 21-25 (M-F)',
    '$300',
    'Closed',
    'Open',
    'Age',
    '5-14',
    'Dates',
    'June 21-25 (M-F)',
    'Rates',
    '$300',
    'Availability (Male Identifying)',
    'Closed',
    'Availability (Female Identifying)',
    'Open',
  ].join('\n');
  const text = [
    '## 2027 Youth Day Camp Sessions',
    '### Day Camps',
    header,
    row,
    '## About the Waitlist',
  ].join('\n');
  const session = { ...camp.schedules[0], label: 'Session C Time Travel · Ages 5–14' };
  const current = { city: 'Granby', schedules: [session] };
  expect(compareProgramDates(text, program, current)).toBe(1);
  for (const invalid of [
    text.replace('2027', '2026'),
    text.replace('June 21', 'June 22'),
    text.replaceAll('June 21', 'June 22'),
    text.replace('Time Travel', 'Olympics'),
    text.replace('Closed', 'Open'),
    text.replace('Day Camps', 'Overnight'),
    text.replace('## About', 'Cancelled\n## About'),
    text.replace(row, row + '\n' + row),
    text + '\n## 2027 Youth Day Camp Sessions',
    text.replace('## About', '### About'),
  ])
    expect(compareProgramDates(invalid, program, current)).toBeUndefined();
  expect(compareProgramDates(text, program, { ...current, city: 'Denver' })).toBeUndefined();
  expect(compareProgramDates(text, program, { ...current, schedules: [session, session] })).toBeUndefined();
});

it('reads the whole 2027 Audubon schedule and excludes the holiday for both programs', () => {
  const url = 'https://www.denveraudubon.org/summer-camp';
  const text = [
    '-   ### Camp Themes & Weeks',
    '2027 Themes (for BOTH Full & Half Day Camps):',
    '-   June 28-July 2 - Survive the Wild',
    '-   No camp - July 5-9',
    '-   Aug 2-6 - Epic Animal Adventures',
    '-   ### Camp Descriptions',
  ].join('\n');
  const june = {
    ...camp.schedules[0],
    label: 'Survive the Wild',
    startDate: '2027-06-28',
    endDate: '2027-07-02',
  };
  const august = { ...june, label: 'Epic Animal Adventures', startDate: '2027-08-02', endDate: '2027-08-06' };
  const current = { city: 'Littleton', schedules: [june, august] };
  for (const part of ['Full', 'Half']) {
    const program = dateProgram(
      url,
      'denver',
      'denver-audubon-' + part.toLowerCase() + '-day-nature-camp',
      'Denver Audubon – ' + part + '-day Nature Camp',
    )!;
    expect(compareProgramDates(text, program, current)).toBe(2);
    for (const invalid of [
      text + text,
      text.replace('2027', '2026'),
      text.replace('BOTH', 'Only'),
      text.replace('2027', 'Sessions postponed\n2027'),
      text.replace('Aug 2', 'Aug 3'),
      text.replace('Epic Animal Adventures', 'Survive the Wild'),
      text.replace('Aug 2', 'Aug 32'),
      text.replace('No camp', 'Cancelled'),
      text.replace('June 28-July 2', 'July 5-9'),
    ])
      expect(compareProgramDates(invalid, program, current)).toBeUndefined();
    const holiday = { ...june, startDate: '2027-07-05', endDate: '2027-07-09' };
    expect(
      compareProgramDates(text.replace('June 28-July 2', 'July 5-9'), program, {
        ...current,
        schedules: [holiday, august],
      }),
    ).toBeUndefined();
  }
});

it('keeps the final two Yampatika weeks in their original columns and rejects changed table shapes', () => {
  const groups = ['Yampatykes', 'Nature Explorers', 'Routt Finders', 'Wilderness Rangers'];
  const html =
    '<h2>2027 Sessions at a Glance:</h2><table><tr>' +
    groups.map((name) => '<td>' + name.toUpperCase() + '</td>').join('') +
    '</tr>' +
    Array.from({ length: 10 }, (_, i) => {
      const span = i === 9 ? 2 : 3;
      const range =
        i === 9 ? 'August 9th-13th' : i === 8 ? 'August 2nd-6th' : 'June ' + (i + 1) + '-' + (i + 2);
      const other = i === 4 ? 'Wilderness Rangers 1' : 'No Camp Offered';
      return (
        '<tr><td colspan="' +
        span +
        '">Week ' +
        (i + 1) +
        ' – ' +
        range +
        ' – Theme ' +
        i +
        '</td><td colspan="' +
        (4 - span) +
        '" rowspan="2">' +
        other +
        '</td></tr>' +
        '<tr><td colspan="' +
        span +
        '">Details</td></tr>'
      );
    }).join('') +
    '</table>';
  const schedules = Array.from({ length: 10 }, (_, i) => ({
    ...camp.schedules[0],
    label: 'Theme ' + i,
    startDate: i === 9 ? '2027-08-09' : i === 8 ? '2027-08-02' : '2027-06-0' + (i + 1),
    endDate: i === 9 ? '2027-08-13' : i === 8 ? '2027-08-06' : '2027-06-0' + (i + 2),
  }));
  const check = (name: string, rows: typeof schedules, source = html) => {
    const program = dateProgram(
      'https://yampatika.org/camp-groups-session-information/',
      'yampa-valley',
      'yampatika-' + name.toLowerCase().replace(' ', '-'),
      'Yampatika · ' + name,
    )!;
    return compareProgramDates(
      'flattened text',
      program,
      { city: 'Steamboat Springs', schedules: rows },
      source,
    );
  };
  for (const group of groups.slice(0, 2)) expect(check(group, schedules)).toBe(10);
  expect(check(groups[3], [{ ...schedules[4], label: 'Wilderness Rangers 1' }])).toBe(1);
  expect(check(groups[3], [schedules[4]])).toBeUndefined();
  expect(check(groups[2], schedules)).toBeUndefined();
  const nine = schedules.slice(0, 9);
  expect(check(groups[2], nine)).toBe(9);
  for (const invalid of [
    '',
    html + html,
    html.replace('2027', '2026'),
    html.replace('rowspan="2"', 'rowspan="3"'),
    html.replace('colspan="2">Week 10', 'colspan="3">Week 10'),
    html.replace('Week 10', 'Week 9'),
    html.replace('ROUTT FINDERS', 'NATURE EXPLORERS'),
    html.replace('No Camp Offered', 'Unknown'),
    html.replace('Details', 'Cancelled'),
    html.replace('Theme 8', 'Different theme'),
    html.replace('August 2nd', 'August 3rd'),
  ])
    expect(check(groups[2], nine, invalid)).toBeUndefined();
});
