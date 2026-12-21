// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ParentFeedback } from '@/components/parent-feedback';

import type { FeedbackState as State } from '@/lib/parent-feedback';

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }) } }),
}));
const base: State = { signedIn: true, years: [2026, 2025], mine: [], summary: null };
const json = (s: State, status = 200) => new Response(JSON.stringify(s), { status, headers: { 'Content-Type': 'application/json' } });

let fetch: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetch = vi.fn(async () => json(base));
  vi.stubGlobal('fetch', fetch);
  Element.prototype.scrollIntoView = vi.fn();
  window.history.replaceState(null, '', '/c/denver/camps/trail%20camp');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const view = () => render(<ParentFeedback slug="trail camp" area="denver" />);
const loaded = () => waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());

it('loads with no-store from the encoded slug and is honest about self-reported attendance', async () => {
  fetch.mockResolvedValueOnce(json({ ...base, summary: { count: 7, yesPercent: 86, tags: ['pickup'] } }));
  view();
  await loaded();
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe('/api/camps/trail%20camp/feedback');
  expect(init).toMatchObject({ cache: 'no-store' });
  expect(screen.getByText('86%')).toBeTruthy();
  expect(screen.getByText(/7 parents · Attendance is self-reported/)).toBeTruthy();
  expect(screen.getByRole('list', { name: 'Parents liked' }).textContent).toBe('Pickup');
});

it('says when there are not enough answers and sends signed-out parents to sign in with a return link', async () => {
  fetch.mockResolvedValueOnce(json({ ...base, signedIn: false }));
  view();
  await loaded();
  expect(screen.getByText('Results appear after 5 parents answer.')).toBeTruthy();
  const link = screen.getByRole('link', { name: /Sign in to answer/ });
  expect(link.getAttribute('href')).toBe('/auth/login?next=' + encodeURIComponent('/c/denver/camps/trail camp#parent-feedback'));
  expect(screen.queryByRole('form')).toBeNull();
});

it('opens inline with nothing preselected and saves only after the parent confirms attendance', async () => {
  view();
  await loaded();
  fireEvent.click(screen.getByRole('button', { name: /Would you return\?/ }));
  for (const r of screen.getAllByRole('radio')) expect((r as HTMLInputElement).checked).toBe(false);
  for (const c of screen.getAllByRole('checkbox')) expect((c as HTMLInputElement).checked).toBe(false);
  const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
  fireEvent.click(screen.getByRole('radio', { name: '2025' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Maybe' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Communication' }));
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: /My child attended this camp in 2025/ }));
  expect(save.disabled).toBe(false);

  fetch.mockResolvedValueOnce(json({ ...base, mine: [{ year: 2025, answer: 'maybe', tags: ['communication'] }] }));
  await act(async () => { fireEvent.click(save); });
  const [, init] = fetch.mock.calls[1];
  expect(init.method).toBe('PUT');
  expect(JSON.parse(init.body)).toEqual({ year: 2025, answer: 'maybe', tags: ['communication'], attended: true });
  expect(screen.getByRole('status').textContent).toContain('saved');
  expect(screen.getByRole('list', { name: 'Your answers' }).textContent).toContain('2025 · Maybe · Communication');
});

it('edits and removes the parent’s own answer, and shows errors without losing the form', async () => {
  fetch.mockResolvedValueOnce(json({ ...base, mine: [{ year: 2026, answer: 'yes', tags: ['pickup'] }] }));
  view();
  await loaded();
  fireEvent.click(screen.getByRole('button', { name: 'Edit your 2026 answer' }));
  expect((screen.getByRole('radio', { name: 'Yes' }) as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole('checkbox', { name: /attended/ }) as HTMLInputElement).checked).toBe(false);
  expect(screen.getByText('Replaces your 2026 answer.')).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: /attended/ }));
  fetch.mockResolvedValueOnce(new Response('{}', { status: 500 }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
  expect(screen.getByRole('alert').textContent).toContain('Could not save');
  expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

  fetch.mockResolvedValueOnce(json(base));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove your 2026 answer' })); });
  const [, init] = fetch.mock.calls[2];
  expect(init.method).toBe('DELETE');
  expect(JSON.parse(init.body)).toEqual({ year: 2026 });
  expect(screen.queryByRole('list', { name: 'Your answers' })).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('2026 answer is removed');
});

it('reveals the form on arrival at #parent-feedback and offers a retry when loading fails', async () => {
  window.history.replaceState(null, '', '/c/denver/camps/trail%20camp#parent-feedback');
  view();
  await waitFor(() => expect(screen.getByRole('form', { name: 'Your feedback' })).toBeTruthy());
  expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  cleanup();

  window.history.replaceState(null, '', '/c/denver/camps/trail%20camp');
  fetch.mockRejectedValueOnce(new Error('offline'));
  view();
  await waitFor(() => expect(screen.getByText('Feedback is unavailable right now.')).toBeTruthy());
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); });
  expect(screen.getByText('Results appear after 5 parents answer.')).toBeTruthy();
});

it('requires fresh confirmation when switching years and explains blocked saves', async () => {
  view();
  await loaded();
  fireEvent.click(screen.getByRole('button', { name: /Would you return/ }));
  fireEvent.click(screen.getByLabelText('2026'));
  fireEvent.click(screen.getByLabelText('Yes'));
  fireEvent.click(screen.getByLabelText(/My child attended/));
  fireEvent.click(screen.getByLabelText('2025'));
  const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/My child attended/));
  for (const [status, error] of [[403, 'Confirm your email.'], [429, 'Try again later.']] as const) {
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ error }), { status }));
    await act(async () => { fireEvent.click(save); });
    expect(screen.getByRole('alert').textContent).toBe(error);
  }
});

it('limits edits to the original year and keeps older answers removable', async () => {
  fetch.mockResolvedValueOnce(json({ ...base, mine: [2026, 2025, 2024].map(year => ({ year, answer: 'yes', tags: [] })) }));
  view();
  await loaded();
  expect(screen.queryByText('Add another year')).toBeNull();
  expect(screen.queryByLabelText('Edit your 2024 answer')).toBeNull();
  expect(screen.getByLabelText('Remove your 2024 answer')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Edit your 2026 answer'));
  expect(screen.queryByLabelText('2025')).toBeNull();
});
