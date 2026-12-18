// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { createElement } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { RegistrationPill, registrationNote } from '@/components/registration-pill';

afterEach(cleanup);
const camp = { registrationStatus: 'OPEN' as const, registrationOpenDate: null, registrationOpenTime: null };

it('says what each registration status means to a family', () => {
  expect(registrationNote(camp)).toMatch(/^Registration is open on the provider’s site\. CampFit can’t see how many spots are left/);
  expect(registrationNote({ ...camp, registrationStatus: 'COMING_SOON', registrationOpenDate: '2027-01-06' }))
    .toBe('Registration opens January 6, 2027. Follow the camp to hear if that date changes.');
  expect(registrationNote({ ...camp, registrationStatus: 'UNKNOWN' })).toMatch(/couldn’t confirm whether registration is open/);
});

it('names the pill as registration and explains it on a tap', () => {
  const { getByRole } = render(createElement(RegistrationPill, { camp }));
  const pill = getByRole('button', { name: 'Registration: Open' });
  fireEvent.click(pill);
  expect(getByRole('tooltip').textContent).toContain('Registration · Open');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(pill.getAttribute('aria-expanded')).toBe('false');
});
