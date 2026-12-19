// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { createElement } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { RegistrationPill, registrationEvidence, registrationNote } from '@/components/registration-pill';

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

it('says how CampFit knows: what the camp’s website showed and when, or that it isn’t loading', () => {
  const recent = new Date(Date.now() - 3 * 86400000).toISOString();
  const day = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', month: 'short', day: 'numeric' }).format(new Date(recent));
  expect(registrationEvidence(camp)).toBeNull();
  expect(registrationEvidence({ ...camp, registrationSeen: 'OPEN', registrationSeenAt: recent }))
    .toBe(`CampFit last saw this on the camp’s website on ${day}.`);
  expect(registrationEvidence({ ...camp, registrationSeen: 'FULL', registrationSeenAt: recent }))
    .toBe(`When CampFit read the camp’s website on ${day}, it showed “Full”. Confirm with the camp.`);
  // Registration can close or fill within weeks, so an old reading is not shown.
  expect(registrationEvidence({ ...camp, registrationSeen: 'OPEN', registrationSeenAt: new Date(Date.now() - 60 * 86400000).toISOString() })).toBeNull();
  expect(registrationEvidence({ ...camp, registrationSeen: 'OPEN', registrationSeenAt: recent, pageDownSince: recent }))
    .toBe(`The camp’s website hasn’t loaded since ${day}. Call the camp to confirm.`);

  const { getByRole } = render(createElement(RegistrationPill, { camp: { ...camp, registrationSeen: 'OPEN', registrationSeenAt: recent } }));
  fireEvent.click(getByRole('button', { name: 'Registration: Open' }));
  expect(getByRole('tooltip').textContent).toContain('CampFit last saw this on the camp’s website');
});
