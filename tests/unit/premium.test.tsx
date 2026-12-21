// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LangProvider } from '@/lib/i18n/lang-context';

// Free & Premium in the browser: prices only from the server, one Checkout at a
// time, a server-confirmed return that saves the intended camp exactly once,
// and the save-limit offer bound to the signed-in account.
const growth = vi.fn();
vi.mock('@/components/growth', () => ({ growth: (event: string) => growth(event) }));
let account: string | null = 'parent-1';
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { getSession: async () => ({ data: { session: account ? { user: { id: account } } : null } }) } }),
}));
const router = { replace: vi.fn(), refresh: vi.fn(), push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
const setSaved = vi.fn();
vi.mock('@/lib/saves-context', () => ({ useSaves: () => ({ setSaved }) }));

import {
  formatPrice, pendingSave, rememberPendingSave, safePath, type PlanStatus,
} from '@/components/premium/billing';
import { PlanCompare } from '@/components/premium/plan-compare';
import { CheckoutReturn } from '@/components/premium/checkout-return';
import { SaveLimitOffer } from '@/components/premium/limit-offer';
import { MembershipSummary } from '@/components/premium/membership';
import { PreviewChip } from '@/components/premium/preview';

const free: PlanStatus = {
  premium: false, source: 'free', status: 'none', canManage: false, canCheckout: true,
  endsAt: null, cancelAtPeriodEnd: false,
  offers: [
    { plan: 'monthly', amount: 800, currency: 'usd', interval: 'month' },
    { plan: 'season', amount: 2450, currency: 'usd', interval: 'season', endsAt: '2031-09-01T18:00:00Z' },
  ],
};
const premium: PlanStatus = { ...free, premium: true, source: 'subscription', status: 'active', canManage: true, canCheckout: false, offers: [], endsAt: '2031-07-15T12:00:00Z' };
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const withLang = (ui: React.ReactNode) => render(<LangProvider>{ui}</LangProvider>);

beforeEach(() => {
  account = 'parent-1';
  sessionStorage.clear();
  growth.mockClear();
  setSaved.mockReset();
  Object.values(router).forEach(fn => fn.mockClear());
});
afterEach(() => {
  cleanup();
  document.cookie = 'lang=; max-age=0; path=/';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('formats minor units in the offer currency and keeps stored paths on this site', () => {
  expect(formatPrice(800, 'usd', 'en')).toBe('$8');
  expect(formatPrice(799, 'usd', 'en')).toBe('$7.99');
  expect(formatPrice(800, 'jpy', 'en')).toBe('¥800');
  expect(safePath('/c/denver/camps/print?x=1')).toBe('/c/denver/camps/print?x=1');
  for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', 7]) expect(safePath(bad)).toBe('/dashboard');
});

it('keeps the intended camp only for the account that tried to save it', () => {
  rememberPendingSave('camp-a', '/c/denver/camps/a', 'parent-1');
  expect(pendingSave('parent-2')).toBeNull();
  expect(pendingSave(null)).toBeNull();
  expect(pendingSave('parent-1')).toMatchObject({ campId: 'camp-a', path: '/c/denver/camps/a' });
});

it('shows server prices and terms, and starts one Checkout however fast plans are clicked', async () => {
  const fetch = vi.fn(() => new Promise<Response>(() => {}));
  vi.stubGlobal('fetch', fetch);
  withLang(<PlanCompare status={free} failed={false} reload={() => {}} freeSaveLimit={5} />);
  expect(screen.getByText('$8 / month')).toBeTruthy();
  expect(screen.getByText('$24.50 for the season')).toBeTruthy();
  expect(screen.getByText(/Renews every month until you cancel/)).toBeTruthy();
  expect(screen.getByText(/^One payment\. Premium ends September 1, 2031(,| at) \d{1,2}:\d{2}\s?[AP]M [A-Z]{2,5}[^.]*\. Does not renew\.$/)).toBeTruthy();
  expect(screen.getByText('5 saves')).toBeTruthy();
  const monthly = screen.getByRole('button', { name: 'Choose Monthly' });
  const season = screen.getByRole('button', { name: 'Choose Season pass' });
  fireEvent.click(monthly);
  fireEvent.click(monthly);
  fireEvent.click(season);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(fetch).toHaveBeenCalledWith('/api/stripe/checkout', expect.objectContaining({ body: JSON.stringify({ plan: 'monthly' }) }));
  expect(growth.mock.calls.flat()).toEqual(['monthly_selected']);
  expect((season as HTMLButtonElement).disabled).toBe(true);
});

it('without a ready offer shows no price or paid button, only free ways to make room', () => {
  withLang(<PlanCompare status={{ ...free, canCheckout: false }} failed={false} reload={() => {}} freeSaveLimit={25} />);
  expect(screen.queryByRole('button', { name: /^Choose/ })).toBeNull();
  expect(screen.queryByText(/\$/)).toBeNull();
  expect(screen.getByRole('heading', { name: 'Premium sign-up is not open yet' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Manage saves' }).getAttribute('href')).toBe('/dashboard#saved-list');
  // At the 25-save cap, invites add nothing, so they are not offered.
  expect(screen.queryByRole('link', { name: /Invite/ })).toBeNull();
});

it('guests see real prices with a sign-in step; a paused or failed subscription goes to billing instead', () => {
  withLang(<PlanCompare status={{ ...free, canCheckout: false }} failed={false} reload={() => {}} signedIn={false} />);
  expect(screen.getByText('$8 / month')).toBeTruthy();
  expect(screen.getByText(`5, up to 25 with invites`)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Choose/ })).toBeNull();
  expect(screen.getByRole('link', { name: 'Sign in to choose a plan' }).getAttribute('href')).toBe('/auth/login?next=%2Fpremium');
  cleanup();
  withLang(<PlanCompare status={{ ...free, canCheckout: false, canManage: true, source: 'subscription', status: 'paused' }} failed={false} reload={() => {}} signedIn freeSaveLimit={10} />);
  expect(screen.queryByText('$8 / month')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Sign in to choose a plan' })).toBeNull();
  expect(screen.getByText('Your membership needs attention. Manage it in billing.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Manage billing' })).toBeTruthy();
  expect(screen.getByText('10 saves')).toBeTruthy();
});

it('lists household benefits only when the server says this viewer has them, with a link for members', () => {
  withLang(<PlanCompare status={free} failed={false} reload={() => {}} />);
  expect(screen.queryByText(/pickup conflicts/)).toBeNull();
  expect(screen.queryByText(/full sessions/)).toBeNull();
  cleanup();
  withLang(<PlanCompare status={free} failed={false} reload={() => {}} extras={{ household: true, bulkWatch: true }} />);
  expect(screen.getByRole('rowheader', { name: 'Fill open weeks and catch pickup conflicts across campers' })).toBeTruthy();
  expect(screen.getByRole('rowheader', { name: 'Watch eligible full sessions in one step' })).toBeTruthy();
  expect(screen.getAllByRole('img', { name: 'Not included' })).toHaveLength(2);
  expect(screen.getByText(/do not hold a spot or promise an email/)).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Open household plan' })).toBeNull();
  cleanup();
  withLang(<PlanCompare status={premium} failed={false} reload={() => {}} extras={{ household: true }} />);
  expect(screen.getByRole('link', { name: 'Open household plan' }).getAttribute('href')).toBe('/dashboard/household');
  expect(screen.queryByText(/full sessions/)).toBeNull();
});

it('labels complimentary access without billing and offers a card update when payment failed', () => {
  withLang(<MembershipSummary status={{ ...premium, source: 'complimentary', canManage: false }} used={12} freeSaveLimit={5} isPremium />);
  expect(screen.getByText('Premium · complimentary')).toBeTruthy();
  expect(screen.getByText('12 saves · Unlimited')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  cleanup();
  withLang(<MembershipSummary status={{ ...premium, premium: false, status: 'past_due' }} used={5} freeSaveLimit={5} isPremium={false} />);
  expect(screen.getByRole('button', { name: 'Update payment method' })).toBeTruthy();
  cleanup();
  withLang(<MembershipSummary status={premium} used={3} freeSaveLimit={5} isPremium />);
  expect(screen.getByText('July 15, 2031 UTC')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Manage billing' })).toBeTruthy();
});

it('shows a test-mode notice at plans and billing only when the server says so, in both languages', () => {
  withLang(<PlanCompare status={free} failed={false} reload={() => {}} />);
  expect(screen.queryByRole('note')).toBeNull();
  cleanup();
  withLang(<PlanCompare status={{ ...free, testMode: true }} failed={false} reload={() => {}} />);
  expect(screen.getByRole('note').textContent).toMatch(/Test mode: nothing is charged/);
  cleanup();
  withLang(<MembershipSummary status={{ ...premium, testMode: true }} used={3} freeSaveLimit={5} isPremium />);
  expect(screen.getByRole('note').textContent).toMatch(/never a real one/);
  cleanup();
  document.cookie = 'lang=es; path=/';
  withLang(<PlanCompare status={{ ...free, testMode: true }} failed={false} reload={() => {}} />);
  expect(screen.getByRole('note').textContent).toMatch(/Modo de prueba/);
});

it('confirms Premium with the server before saving the intended camp, exactly once', async () => {
  rememberPendingSave('camp-a', '/c/denver/camps/a', 'parent-1');
  let calls = 0;
  vi.stubGlobal('fetch', vi.fn(() => json(++calls < 2 ? free : premium)));
  // setSaved changes identity while pending, as the real context does.
  setSaved.mockImplementation(async () => true);
  const onStatus = vi.fn();
  const view = withLang(<CheckoutReturn checkout="upgraded" onStatus={onStatus} wait={5} />);
  expect(await screen.findByText('Confirming your membership…')).toBeTruthy();
  expect(await screen.findByText('Welcome to Premium. Your camp is saved.')).toBeTruthy();
  // Re-render as the page does after router.replace/refresh: no repeat save.
  view.rerender(<LangProvider><CheckoutReturn checkout={undefined} onStatus={vi.fn()} wait={5} /></LangProvider>);
  await act(() => new Promise(resolve => setTimeout(resolve, 30)));
  expect(setSaved).toHaveBeenCalledTimes(1);
  expect(setSaved).toHaveBeenCalledWith('camp-a', true);
  expect(onStatus).toHaveBeenCalledWith(premium);
  expect(growth.mock.calls.flat()).toEqual(['checkout_confirmed', 'pending_saved']);
  expect(pendingSave('parent-1')).toBeNull();
  expect(screen.getByRole('link', { name: 'Back to the camp' }).getAttribute('href')).toBe('/c/denver/camps/a');
  expect(router.replace).toHaveBeenCalledWith('/dashboard', { scroll: false });
});

it('never saves another account’s pending camp, and says when confirmation is slow', async () => {
  rememberPendingSave('camp-a', '/c/denver/camps/a', 'someone-else');
  vi.stubGlobal('fetch', vi.fn(() => json(free)));
  withLang(<CheckoutReturn checkout="upgraded" onStatus={() => {}} wait={1} />);
  expect(await screen.findByText('Still confirming. This can take a minute.')).toBeTruthy();
  expect(setSaved).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
  expect(growth).not.toHaveBeenCalled();
});

it('a closed Checkout keeps the camp and links back to it without claiming a charge outcome', async () => {
  rememberPendingSave('camp-a', '/c/denver/camps/a', 'parent-1');
  vi.stubGlobal('fetch', vi.fn());
  withLang(<CheckoutReturn checkout="cancelled" onStatus={() => {}} />);
  expect(await screen.findByText('Checkout closed. You can choose a plan anytime.')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Back to the camp' }).getAttribute('href')).toBe('/c/denver/camps/a');
  expect(pendingSave('parent-1')).not.toBeNull();
  expect(growth.mock.calls.flat()).toEqual(['checkout_cancelled']);
});

it('at the save limit offers free choices, links to Premium only when Checkout is ready, and remembers the camp', async () => {
  vi.stubGlobal('fetch', vi.fn(() => json({ ...free, canCheckout: false })));
  window.history.replaceState({}, '', '/c/denver/camps/a');
  withLang(<SaveLimitOffer campId="camp-a" limit={10} onClose={() => {}} />);
  expect(screen.getByRole('heading', { name: 'Your saves are full' })).toBeTruthy();
  expect(screen.getByRole('link', { name: /Invite a parent/ }).getAttribute('href')).toBe('/dashboard#invite');
  await waitFor(() => expect(pendingSave('parent-1')).toMatchObject({ campId: 'camp-a', path: '/c/denver/camps/a' }));
  expect(screen.getByRole('link', { name: 'Free & Premium' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'See Premium' })).toBeNull();
  expect(growth.mock.calls.flat()).toEqual(['limit_reached']);
  cleanup();
  vi.stubGlobal('fetch', vi.fn(() => json(free)));
  withLang(<SaveLimitOffer campId="camp-a" limit={10} onClose={() => {}} />);
  expect(await screen.findByRole('link', { name: 'See Premium' })).toBeTruthy();
  // Counted once per camp per tab.
  expect(growth.mock.calls.flat()).toEqual(['limit_reached']);
  window.history.replaceState({}, '', '/');
});

it('speaks Spanish', async () => {
  document.cookie = 'lang=es; path=/';
  withLang(<PlanCompare status={free} failed={false} reload={() => {}} />);
  expect(await screen.findByText(/\$8 \/ mes/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Elegir Mensual' })).toBeTruthy();
});

it('decides Premium extras from the switches: guests only sitewide, members by their own reach', async () => {
  const { guestExtras, memberExtras } = await import('@/components/premium/extras');
  const { readRollout } = await import('@/lib/rollout');
  const r = (env: Record<string, string>) => readRollout('X', env);
  const on = r({ X: 'on' });
  const scoped = r({ X: 'on', X_COMMUNITIES: 'denver' });
  const staff = r({ X: 'staff', X_ACCOUNTS: 'parent-1' });
  const off = r({});
  expect(guestExtras(on, { alerts: on, display: on })).toEqual({ household: true, bulkWatch: true });
  expect(guestExtras(scoped, { alerts: on, display: on })).toEqual({ household: false, bulkWatch: false });
  expect(guestExtras(on, { alerts: scoped, display: on })).toEqual({ household: true, bulkWatch: false });
  expect(guestExtras(staff, { alerts: on, display: on }).household).toBe(false);
  const parent = { staff: false, userId: 'parent-1' };
  expect(memberExtras(true, { alerts: staff, display: on }, parent)).toEqual({ household: true, bulkWatch: true });
  expect(memberExtras(true, { alerts: staff, display: on }, { staff: false, userId: 'other' }).bulkWatch).toBe(false);
  expect(memberExtras(true, { alerts: off, display: on }, parent).bulkWatch).toBe(false);
  expect(memberExtras(false, { alerts: on, display: on }, parent)).toEqual({ household: false, bulkWatch: false });
});

it('states a season cutoff at midnight as that exact moment, in the parent\'s language and zone', async () => {
  const { formatMoment } = await import('@/components/premium/billing');
  const midnight = '2031-09-01T06:00:00Z'; // 12:00 AM in Denver
  expect(formatMoment(midnight, 'en', 'America/Denver')).toMatch(/^September 1, 2031(,| at) 12:00\sAM MDT$/);
  expect(formatMoment(midnight, 'es', 'America/Denver')).toMatch(/^1 de septiembre de 2031.*12:00.*a\.\s?m\..*MDT$/);
  expect(formatMoment('not a date', 'en')).toBeNull();
});

// Stripe's portal showed Jan 21, 2027 for a period ending 2027-01-21T02:43:43Z,
// which is the evening of Jan 20 in Denver. Subscriptions show Stripe's UTC day.
const stripeEnd = '2027-01-21T02:43:43Z';
const dateLine = (el: HTMLElement) => el.closest('span')!.textContent!.replace(/\s+/g, ' ').trim();

it('shows a renewal on Stripe\'s UTC day, with the exact Denver moment for hover and screen readers', () => {
  withLang(<MembershipSummary status={{ ...premium, endsAt: stripeEnd }} used={3} freeSaveLimit={5} isPremium timeZone="America/Denver" />);
  const time = screen.getByText('January 21, 2027 UTC');
  expect(time.tagName).toBe('TIME');
  expect(time.getAttribute('datetime')).toBe(stripeEnd);
  expect(time.getAttribute('title')).toMatch(/^Your time: January 20, 2027(,| at) 7:43\sPM MST$/);
  expect(dateLine(time)).toMatch(/^Renews January 21, 2027 UTC \(Your time: January 20, 2027(,| at) 7:43\sPM MST\)$/);
  expect(time.nextElementSibling?.className).toBe('sr-only');
  expect(screen.queryByText(/January 20, 2027 UTC/)).toBeNull();
});

it('shows a scheduled cancellation on the same UTC day as the portal', () => {
  withLang(<MembershipSummary status={{ ...premium, endsAt: stripeEnd, cancelAtPeriodEnd: true }} used={3} freeSaveLimit={5} isPremium timeZone="America/Denver" />);
  expect(dateLine(screen.getByText('January 21, 2027 UTC'))).toMatch(/^Premium ends January 21, 2027 UTC \(Your time: January 20, 2027/);
  expect(screen.queryByText(/Renews/)).toBeNull();
});

it('shows subscription dates in UTC in Spanish too', () => {
  document.cookie = 'lang=es; path=/';
  withLang(<MembershipSummary status={{ ...premium, endsAt: stripeEnd }} used={3} freeSaveLimit={5} isPremium timeZone="America/Denver" />);
  const time = screen.getByText('21 de enero de 2027 UTC');
  expect(dateLine(time)).toMatch(/^Se renueva el 21 de enero de 2027 UTC \(Tu hora: 20 de enero de 2027.*7:43.*p\.\s?m\..*MST\)$/);
  cleanup();
  withLang(<MembershipSummary status={{ ...premium, endsAt: stripeEnd, cancelAtPeriodEnd: true }} used={3} freeSaveLimit={5} isPremium timeZone="America/Denver" />);
  expect(dateLine(screen.getByText('21 de enero de 2027 UTC'))).toMatch(/^Premium termina el 21 de enero de 2027 UTC/);
});

it('keeps a season pass on its exact local cutoff, not a UTC day', () => {
  const cutoff = '2031-09-01T06:00:00Z'; // 12:00 AM in Denver
  withLang(<MembershipSummary status={{ ...premium, source: 'season', canManage: false, endsAt: cutoff }} used={3} freeSaveLimit={5} isPremium timeZone="America/Denver" />);
  const time = screen.getByText(/^September 1, 2031(,| at) 12:00\sAM MDT$/);
  expect(time.tagName).toBe('TIME');
  expect(dateLine(time)).toMatch(/^Premium until September 1, 2031/);
  expect(screen.queryByText(/UTC/)).toBeNull();
});

it('formats a UTC day that differs from the local one', async () => {
  const { formatUtcDay } = await import('@/components/premium/billing');
  expect(formatUtcDay(stripeEnd, 'en')).toBe('January 21, 2027');
  expect(formatUtcDay(stripeEnd, 'es')).toBe('21 de enero de 2027');
  expect(formatUtcDay('not a date', 'en')).toBeNull();
  expect(formatUtcDay(null, 'en')).toBeNull();
});

// The free Premium preview: the server's phase decides what shows; no card,
// no checkout, no "not open yet", and paid or complimentary members stay as they are.
const previewMember: PlanStatus = {
  ...free, premium: true, source: 'preview', status: 'active', canManage: false, canCheckout: false, offers: [],
  endsAt: '2027-03-01T07:00:00Z', previewPhase: 'active',
};
const upcomingGuest: PlanStatus = { ...free, canCheckout: false, previewPhase: 'upcoming' };

it('shows preview members their free Premium with its end, and no checkout, billing or empty offer', () => {
  withLang(<PlanCompare status={previewMember} failed={false} reload={() => {}} signedIn freeSaveLimit={5} extras={{ household: true }} />);
  expect(screen.getByRole('heading', { name: 'You have Premium free' })).toBeTruthy();
  expect(screen.getByText(/^Free until/).querySelector('time')?.getAttribute('dateTime')).toBe('2027-03-01T07:00:00Z');
  for (const point of ['Unlimited saves', 'Household planner', 'No card, no charge', 'Saves stay after']) expect(screen.getByText(point)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Open household plan' }).getAttribute('href')).toBe('/dashboard/household');
  expect(screen.queryByRole('button', { name: /^Choose/ })).toBeNull();
  expect(screen.queryByText(/not open yet/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Manage billing' })).toBeNull();
});

it('announces an upcoming preview to guests with a sign-in that returns to Premium, and never promises the planner it lacks', () => {
  withLang(<PlanCompare status={upcomingGuest} failed={false} reload={() => {}} signedIn={false} />);
  expect(screen.getByRole('heading', { name: 'Free Premium preview · Jan 1 – Feb 28' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Sign in to get it' }).getAttribute('href')).toBe('/auth/login?next=' + encodeURIComponent('/premium?from=preview'));
  expect(screen.queryByText('Household planner')).toBeNull();
  expect(screen.queryByText(/not open yet/)).toBeNull();
  cleanup();
  withLang(<PlanCompare status={{ ...free, canCheckout: false, previewPhase: 'active' }} failed={false} reload={() => {}} signedIn={false} />);
  expect(screen.getByRole('heading', { name: 'Premium is free through Feb 28' })).toBeTruthy();
  expect(screen.queryByText('$8 / month')).toBeNull();
  cleanup();
  document.cookie = 'lang=es; path=/';
  withLang(<PlanCompare status={upcomingGuest} failed={false} reload={() => {}} signedIn />);
  expect(screen.getByText('Ya está. Se activa solo el 1 de enero.')).toBeTruthy();
});

it('keeps paid and complimentary members as they are while the preview runs', () => {
  withLang(<PlanCompare status={{ ...premium, previewPhase: 'active' }} failed={false} reload={() => {}} signedIn />);
  expect(screen.queryByRole('heading', { name: /free/i })).toBeNull();
  expect(screen.getByRole('button', { name: 'Manage billing' })).toBeTruthy();
  cleanup();
  withLang(<PreviewChip status={{ ...premium, source: 'complimentary', canManage: false, previewPhase: 'active' }} surface="home" />);
  expect(screen.queryByRole('link')).toBeNull();
});

it('labels a preview member on Saved without billing, and notes kept saves after it ends', () => {
  withLang(<MembershipSummary status={previewMember} used={9} freeSaveLimit={5} isPremium />);
  expect(screen.getByText('Premium · free preview')).toBeTruthy();
  expect(screen.getByText('9 saves · Unlimited')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  cleanup();
  withLang(<MembershipSummary status={{ ...free, canCheckout: false, offers: [], previewPhase: 'off' }} used={9} freeSaveLimit={5} isPremium={false} />);
  expect(screen.getByRole('note').textContent).toMatch(/Every camp you saved stays/);
  cleanup();
  withLang(<MembershipSummary status={upcomingGuest} used={2} freeSaveLimit={5} isPremium={false} />);
  expect(screen.getByRole('link', { name: 'Premium free Jan 1 – Feb 28' }).getAttribute('href')).toBe('/premium?from=preview');
});

it('counts the preview once when seen and once per surface when opened', () => {
  withLang(<><PreviewChip status={upcomingGuest} surface="home" /><PreviewChip status={upcomingGuest} surface="saved" /></>);
  const link = screen.getAllByRole('link')[0];
  link.addEventListener('click', event => event.preventDefault());
  fireEvent.click(link);
  fireEvent.click(link);
  expect(growth.mock.calls.flat()).toEqual(['preview_seen', 'preview_open']);
});

it('never confirms a checkout from the free preview', async () => {
  vi.stubGlobal('fetch', vi.fn(() => json(previewMember)));
  const onStatus = vi.fn();
  withLang(<CheckoutReturn checkout="upgraded" onStatus={onStatus} wait={1} />);
  expect(await screen.findByText('Still confirming. This can take a minute.')).toBeTruthy();
  expect(onStatus).not.toHaveBeenCalled();
  expect(growth).not.toHaveBeenCalled();
});

it('at the save limit, says the preview is coming instead of pitching a price', async () => {
  vi.stubGlobal('fetch', vi.fn(() => json(upcomingGuest)));
  withLang(<SaveLimitOffer campId="camp-a" limit={5} onClose={() => {}} />);
  expect(await screen.findByText('Coming Jan 1: unlimited saves, free through Feb 28. No card.')).toBeTruthy();
  expect(growth.mock.calls.flat()).toContain('preview_seen');
});
