import { expect, it } from 'vitest';
import { programMatchIssue } from '@/lib/admin/program-match-issue';

it.each([
  ['Conflicting locations for one listing.', 'Location conflict', 'campus'],
  ['Missing program name.', 'Missing name', 'heading'],
  ['Not a program heading.', 'Unusable heading', 'payment option'],
  ['Listing inactive or source differs.', 'Listing conflict', 'archive status'],
  ['Missing name or conflicting listing.', 'Name conflict', 'missing or conflicted'],
  ['page has 4 items and 0 name-matched "Town"', 'No name match', '4 results'],
  ['page has 5 items and 2 name-matched "Town"', 'Multiple matches', '2 of 5'],
  ['The crawler combined 3 programs.', 'Mixed programs', '3 programs'],
  ['Could not pair every program heading with a single age range.', 'Age range unclear', 'age range'],
  ['The crawler left some fields without a program or row number.', 'Unassigned fields', 'which fields'],
  ['old error with arbitrary source content', 'Program unclear', 'this program'],
])('explains recorded evidence for %s', (message, label, excerpt) => {
  const issue = programMatchIssue('lookout-baseline:traverse-recrawl:ambiguous-multi-item: ' + message);
  expect(issue.label).toBe(label);
  expect(issue.detail).toContain(excerpt);
  expect(issue.detail).not.toContain('arbitrary source content');
});
