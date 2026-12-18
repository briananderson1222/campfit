import { expect, it } from 'vitest';
import { sessionForFee } from '@/lib/admin/fee-session';

const sessions = [
  { id: 's1', label: 'Session 1' }, { id: 's1a', label: 'Session 1A' },
  { id: 'sit1', label: 'SIT Program · Session 1' }, { id: 'w2', label: 'Week 2: June 14-18' },
  { id: 'dup1', label: 'Mini Camp' }, { id: 'dup2', label: 'Mini Camp' },
];

it('links a fee to the one session its label names', () => {
  expect(sessionForFee('Session 1 · Standard', sessions)).toBe('s1');
  expect(sessionForFee('Session 1A · Temple Emanuel member', sessions)).toBe('s1a');
  expect(sessionForFee('SIT Program · Session 1 · Standard', sessions)).toBe('sit1');
  expect(sessionForFee('Week 2: June 14-18 · tuition', sessions)).toBe('w2');
});

it('leaves a fee for the whole camp when no single session is named', () => {
  expect(sessionForFee('SIT Program · Session 1 or 2 · Standard', sessions)).toBeNull();
  expect(sessionForFee('Session 12 · Standard', sessions)).toBeNull();
  expect(sessionForFee('Per week', sessions)).toBeNull();
  expect(sessionForFee('Mini Camp · Standard', sessions)).toBeNull();
  expect(sessionForFee('Session 1A', sessions)).toBeNull();
});
