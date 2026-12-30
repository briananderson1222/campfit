import { expect, it } from 'vitest';
import { startDraft, revise } from '@/lib/admin/draft-versions';
import { descriptionIssue, unknownDetails } from '@/lib/admin/description-draft';

const diff = { old: 'Pottery camp', new: 'Join our pottery camp!', excerpt: 'Wheel throwing for ages 9 to 13.' };
const text = 'Campers ages 9 to 13 try wheel throwing.';
const reason = 'Explain what campers do.';

it('keeps parent versions and feedback locally, including an all-pass outcome', () => {
  const original = startDraft(diff.new);
  expect(revise(original, { type: 'rewrite' })).toBe(original);
  expect(revise(original, { type: 'pass' })).toBe(original);
  const request = revise(revise(original, { type: 'reason', reason }), { type: 'rewrite' });
  expect(request.versions[0].feedback).toEqual({ action: 'rewrite', reason });
  const editing = revise(request, { type: 'edit', text });
  expect(revise(editing, { type: 'save' })).toBe(editing);
  const saved = revise(revise(editing, { type: 'reason', reason }), { type: 'save' });
  expect(saved.versions[1]).toMatchObject({ text, parent: 0, reason });
  expect(revise(saved, { type: 'shortlist' })).toBe(saved);
  const selected = revise(revise(saved, { type: 'check', checked: true }), { type: 'shortlist' });
  expect(selected.shortlisted).toBe(true);
  expect(revise(selected, { type: 'reason', reason: 'Different' })).toMatchObject({ shortlisted: false, checked: false });
  const changed = revise(selected, { type: 'edit', text: 'Other words' });
  expect(changed).toMatchObject({ shortlisted: false, checked: false });
  expect(revise(changed, { type: 'select', index: 0 })).toBe(changed);
  const passed = revise(selected, { type: 'pass' });
  expect(passed.versions[1].feedback?.action).toBe('pass');
  expect(revise(revise(passed, { type: 'check', checked: true }), { type: 'shortlist' }).shortlisted).toBe(false);
  const back = revise(passed, { type: 'select', index: 0 });
  const sibling = revise(revise(revise(back, { type: 'edit', text: 'Another draft' }), { type: 'reason', reason }), { type: 'save' });
  expect(sibling.versions.map(v => v.parent)).toEqual([null, 0, 0]);
  expect(sibling.versions[1]).toEqual(passed.versions[1]);
});

it('flags unknowns and unsupported details without treating the generated proposal as evidence', () => {
  expect(unknownDetails(diff.excerpt)).toEqual(['dates', 'hours', 'fees', 'availability']);
  const issue = (wording: string) => descriptionIssue(diff, diff.old, wording, reason);
  expect(issue(text)).toBeNull();
  expect(issue(text + ' In July.')).toContain('dates');
  expect(descriptionIssue({ ...diff, excerpt: diff.excerpt + ' In June.' }, diff.old, text + ' In July.', reason)).toContain('dates');
  expect(issue(text + ' Morning sessions.')).toContain('hours');
  expect(issue(text + ' Ages 8 and up.')).toContain('8');
  expect(issue(text + ' Free.')).toContain('fees');
  expect(issue(text + ' Spots available.')).toContain('availability');
  expect(issue(diff.new)).toBeTruthy();
  expect(issue(diff.old)).toBeTruthy();
  expect(issue('a'.repeat(2001))).toBeTruthy();
  expect(descriptionIssue(diff, diff.old, text, '  ')).toBeTruthy();
  expect(descriptionIssue({ ...diff, excerpt: '' }, diff.old, text, reason)).toBeTruthy();
});
