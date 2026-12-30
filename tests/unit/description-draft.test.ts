import { expect, it } from 'vitest';
import { supportedWording } from '@/lib/admin/rewrite-brief';
import { startDraft, revise, wordingChanges } from '@/lib/admin/draft-versions';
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
  expect(revise(saved, { type: 'shortlist', checked: false })).toEqual(saved);
  const selected = revise(saved, { type: 'shortlist', checked: true });
  expect(selected.shortlisted).toBe(true);
  expect(revise(selected, { type: 'reason', reason: 'Different' })).toMatchObject({ shortlisted: false });
  const changed = revise(selected, { type: 'edit', text: 'Other words' });
  expect(changed).toMatchObject({ shortlisted: false });
  expect(revise(changed, { type: 'select', index: 0 })).toBe(changed);
  const passed = revise(selected, { type: 'pass' });
  expect(passed.versions[1].feedback?.action).toBe('pass');
  expect(revise(passed, { type: 'shortlist', checked: true }).shortlisted).toBe(false);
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

it('adds an unselected child and ignores late or repeated suggestions', () => {
  const original = startDraft(diff.new);
  const action = { type: 'suggest', from: original, text, reason } as const;
  const next = revise(original, action);
  expect(next).toMatchObject({ text: diff.new, active: 0, shortlisted: false });
  expect(next.versions[1]).toEqual({ text, reason, parent: 0, suggested: true });
  expect(revise(next, { ...action, from: next })).toBe(next);
  const changed = revise(original, { type: 'reason', reason });
  expect(revise(changed, action)).toBe(changed);
  const edited = revise(original, { type: 'edit', text });
  const undone = revise(edited, { type: 'edit', text: diff.new });
  expect(revise(undone, action)).toBe(undone);
  const child = revise(next, { type: 'select', index: 1 });
  expect(revise(child, { ...action, from: child, text: 'Next' }).versions[2].parent).toBe(1);
});

it('keeps exact before and after wording, including punctuation and whitespace', () => {
  const before = 'Try art, art and music.';
  const after = 'Try art and\n music!';
  const changes = wordingChanges(before, after);
  expect(changes.map(c => c.same ?? c.remove).join('')).toBe(before);
  expect(changes.map(c => c.same ?? c.add).join('')).toBe(after);
  expect(changes.filter(c => c.same?.trim()).map(c => c.same)).toEqual(['Try', 'art', 'and', 'music']);
});

it('allows only restricted camp wording and age ranges from the quote', () => {
  expect(supportedWording(diff.excerpt, text)).toBe(true);
  expect(supportedWording('Campers play soccer and basketball.', 'Campers play basketball.')).toBe(true);
  for (const other of ['Jane Smith', '555-0123', 'art.camp', 'jane@example.test', 'No', 'ages 9 to 12', 'a'.repeat(501)]) {
    expect(supportedWording(diff.excerpt + ' ' + other, text)).toBe(false);
    expect(supportedWording(diff.excerpt, text + ' ' + other)).toBe(false);
  }
  expect(supportedWording(diff.excerpt, 'Campers play soccer.')).toBe(false);
});
