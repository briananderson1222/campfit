// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ResultsFeedback } from '@/components/results-feedback';
import { LangProvider } from '@/lib/i18n/lang-context';
import { isGrowthEvent } from '@/lib/growth-events';

let fetch: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  fetch = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.cookie = 'lang=; max-age=0; path=/';
});

const view = (active: boolean, settleKey = 'a') =>
  render(<LangProvider><ResultsFeedback active={active} settleKey={settleKey} /></LangProvider>);
const settle = () => act(() => { vi.advanceTimersByTime(1300); });

it('appears only after a filtered search settles, never idle or while it keeps changing', () => {
  const { rerender } = view(false);
  settle();
  expect(screen.queryByRole('group')).toBeNull();
  rerender(<LangProvider><ResultsFeedback active settleKey="a" /></LangProvider>);
  act(() => { vi.advanceTimersByTime(600); });
  rerender(<LangProvider><ResultsFeedback active settleKey="ab" /></LangProvider>);
  act(() => { vi.advanceTimersByTime(800); });
  expect(screen.queryByRole('group')).toBeNull();
  settle();
  expect(screen.getByRole('group', { name: 'Did you find what you needed?' })).toBeTruthy();
});

it('sends only feedback_no, thanks after the server accepts, and asks once per tab session', async () => {
  view(true);
  settle();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'No, I did not find it' })); });
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe('/api/growth');
  expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer', headers: { 'X-CampFit-Growth': 'feedback_no' } });
  expect(init).not.toHaveProperty('body');
  expect(screen.getByRole('status').textContent).toContain('Thanks!');
  expect(screen.getByRole('link', { name: 'Add a private note' }).getAttribute('href')).toBe('/contact?topic=feedback');
  cleanup();
  view(true, 'b');
  settle();
  expect(screen.queryByRole('group')).toBeNull();
});

it('never shows thanks when sending fails, and offers only a private note when analytics are declined', async () => {
  fetch.mockRejectedValueOnce(new Error('offline'));
  view(true);
  settle();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Yes, I found what I needed' })); });
  expect(screen.queryByText('Thanks!')).toBeNull();
  expect(screen.getByText('Could not send. Try again.')).toBeTruthy();
  cleanup();
  vi.stubGlobal('navigator', { ...navigator, globalPrivacyControl: true });
  view(true);
  settle();
  expect(screen.queryByRole('group')).toBeNull();
  expect(screen.getByRole('link', { name: 'Tell us privately' })).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('speaks Spanish and uses allowlisted events', () => {
  document.cookie = 'lang=es; path=/';
  view(true);
  settle();
  expect(screen.getByRole('button', { name: 'Sí, encontré lo que buscaba' })).toBeTruthy();
  expect(isGrowthEvent('feedback_yes') && isGrowthEvent('feedback_no')).toBe(true);
});
