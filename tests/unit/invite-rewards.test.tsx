// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { InviteRewards } from '@/components/invite-rewards';
import { LangProvider } from '@/lib/i18n/lang-context';

const growth = vi.hoisted(() => vi.fn());
vi.mock('@/components/growth', () => ({ growth }));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute('open'); };
});
afterEach(() => {
  cleanup();
  growth.mockClear();
  vi.unstubAllGlobals();
  document.cookie = 'lang=; max-age=0; path=/';
});

const view = (props: Parameters<typeof InviteRewards>[0]) => render(<LangProvider><InviteRewards {...props} /></LangProvider>);

it('shows progress, the next reward and an invite button at the #invite anchor', () => {
  const { container } = view({ freeSaveLimit: 10, isPremium: false, camps: [{ name: 'Clay', slug: 'clay' }] });
  const section = container.querySelector('section#invite')!;
  expect(section).toBeTruthy();
  expect(section.textContent).toContain('10 of 25 free saves unlocked');
  expect(section.textContent).toContain('15 free saves for you, 5 extra for them');
  expect(section.querySelectorAll('ol[aria-hidden] .bg-pine-600')).toHaveLength(2);
  expect([...section.querySelectorAll('ol[aria-hidden] li')].map(li => li.textContent)).toEqual(['5', '10', '15', '20', '25']);
  expect(screen.getByRole('button', { name: 'Invite a friend' })).toBeTruthy();
});

it('says when all referral saves are earned, and for Premium hides the bar', () => {
  view({ freeSaveLimit: 25, isPremium: false });
  expect(screen.getByRole('heading', { name: 'All referral saves earned' })).toBeTruthy();
  cleanup();
  const { container } = view({ freeSaveLimit: 5, isPremium: true });
  expect(container.textContent).toContain('unlimited saves with Premium');
  expect(container.querySelector('ol[aria-hidden]')).toBeNull();
});

it('renders Spanish from the language cookie', async () => {
  document.cookie = 'lang=es; path=/';
  view({ freeSaveLimit: 15, isPremium: false });
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Gana más guardados gratis' })).toBeTruthy());
  expect(document.body.textContent).toContain('15 de 25 guardados gratis desbloqueados');
});

it('counts the invite steps, confirms a copy, and offers a retry when the link fails', async () => {
  const writeText = vi.fn(async () => {});
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response('{}', { status: 500 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ code: '0f8fad5b-d9cb-469f-a165-70867728950e' })));
  vi.stubGlobal('fetch', fetch);
  view({ freeSaveLimit: 5, isPremium: false });
  fireEvent.click(screen.getByRole('button', { name: 'Invite a friend' }));
  const dialog = within(screen.getByRole('dialog', { hidden: true }));
  await waitFor(() => expect(dialog.getByText('Could not make a link. Refresh and try again.')).toBeTruthy());
  expect(growth.mock.calls.map(call => call[0])).toEqual(['invite_open', 'invite_error']);
  fireEvent.click(dialog.getByRole('button', { name: 'Try again', hidden: true }));
  const link = await waitFor(() => dialog.getByLabelText('Invitation link') as HTMLInputElement);
  expect(link.value).toMatch(/\/invite\?ref=0f8fad5b-/);
  expect(dialog.getByText(/you each get 5 more free saves/)).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', { name: 'Copy link', hidden: true }));
  await waitFor(() => expect(dialog.getByText('Invite link copied.')).toBeTruthy());
  expect(writeText).toHaveBeenCalledWith(link.value);
  expect(growth).toHaveBeenLastCalledWith('invite_copy');
});
