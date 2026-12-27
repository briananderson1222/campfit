// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CampFieldValue } from '@/components/admin/camp-field-controls';
import { ReviewPanel } from '@/app/admin/changes/[id]/review-panel';
import { AggregatorDiscovery } from '@/app/admin/discovery/[id]/candidates-panel';
import { BatchAcceptPanel } from '@/app/admin/changes/batch-accept-panel';
import { UsersTable } from '@/app/admin/users/users-table';
import { SchedulePanel } from '@/app/admin/crawls/schedule-panel';
import { UrlEditor } from '@/app/admin/camps/url-editor';
import { ReportActions } from '@/app/admin/changes/report-actions';
import { CrawlModal } from '@/app/admin/crawl-modal';
import { SiteHints } from '@/components/admin/site-hints';
import { surveyReviewFixtureProposal as proposal } from '@/lib/admin/survey-review-fixture';
import { buildCampSurveyReviewQueueSession } from '@/lib/admin/survey-review-items';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function button(name: string) {
  return screen.getByRole<HTMLButtonElement>('button', { name });
}

it('keeps Survey decisions mounted and blocks stale actions until a save succeeds', async () => {
  const session = buildCampSurveyReviewQueueSession(proposal, {
    actorId: 'mod@campfit.test', reviewedAt: '2026-06-08T16:00:00.000Z',
  });
  const pending = Promise.withResolvers<Response>();
  const fetch = vi.fn().mockReturnValueOnce(pending.promise).mockImplementation(async (_url, init) =>
    Response.json({ ok: true, count: JSON.parse(init.body).events?.length }));
  vi.stubGlobal('fetch', fetch);
  render(<ReviewPanel proposal={proposal} trustDisplays={{}} surveyReviewSession={session} surveyReviewSessionId="session" />);
  expect(screen.queryByText('Add a crawl hint')).toBeNull();
  const field = screen.getAllByTestId('review-field')[0];
  fireEvent.click(within(field).getByTestId('use-proposed'));
  await screen.findByText('Saving decisions…');
  expect(button('Reject All').disabled).toBe(true);
  expect(button('Recrawl').disabled).toBe(true);
  fireEvent.click(button('Hide Survey'));
  pending.resolve(Response.json({ ok: true, count: 0 }));
  await screen.findByText(/Your latest decisions could not be saved/);
  expect(button('Apply & Keep Reviewing').disabled).toBe(true);
  fireEvent.click(button('Show Survey'));
  expect(screen.getAllByTestId('review-field')[0].dataset.state).toBe('accepted');
  fireEvent.click(within(screen.getAllByTestId('review-field')[1]).getByTestId('use-proposed'));
  await waitFor(() => expect(button('Reject All').disabled).toBe(false));
  expect(JSON.parse(fetch.mock.calls[1][1].body).expectedEventCount).toBe(0);
  expect(button('Apply & Keep Reviewing').disabled).toBe(false);
  fetch.mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json({ success: true }));
  fireEvent.click(button('Apply & Keep Reviewing'));
  await screen.findByText(/Could not confirm the approval/);
  expect(refresh).not.toHaveBeenCalled();
  fireEvent.click(button('Apply & Keep Reviewing'));
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  await waitFor(() => expect(button('Reject All').disabled).toBe(false));
});

it('preserves a correction note after a failed request and closes only after confirmation', async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetch);
  render(<ReportActions reportId="r" campName="Clay" campSlug="clay" communitySlug="denver" description="June dates changed." />);
  fireEvent.click(button('Mark reviewed'));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText('June dates changed.')).toBeTruthy();
  fireEvent.change(dialog.getByLabelText(/Internal note/), { target: { value: 'Fixed dates' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Mark reviewed' }));
  await dialog.findByRole('alert');
  expect(refresh).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'Mark reviewed' }));
  await screen.findByText('Reviewed');
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ status: 'REVIEWED', adminNotes: 'Fixed dates' });
});

it('loads retry targets across assigned communities and respects removals', async () => {
  const camps = ['Clay', 'Paint'].map(name => ({ name, id: name, communitySlug: 'boulder' }));
  const fetch = vi.fn(async (url: string, _options?: RequestInit) => {
    if (url === '/api/admin/crawl/models') return Response.json({ readiness: { ready: true } });
    if (url.startsWith('/api/admin/crawl/preview?')) return Response.json({ camps });
    if (url === '/api/admin/crawl/start') return Response.json({ runId: 'r' });
    throw new Error('Unexpected request');
  });
  vi.stubGlobal('fetch', fetch);
  render(<CrawlModal communities={['denver', 'boulder']} forceOpen retryWithCampIds={['Clay', 'Paint']} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Remove Paint' }));
  const previewUrl = fetch.mock.calls.find(([url]) => url.includes('/preview?'))?.[0];
  expect(previewUrl).toBeDefined();
  expect(previewUrl).not.toContain('community=denver');
  expect((screen.getByLabelText('Community') as HTMLSelectElement).value).toBe('boulder');
  fireEvent.click(button('Crawl 1 camp'));
  await screen.findByText('Crawl in progress…');
  const body = fetch.mock.calls.find(([url]) => url === '/api/admin/crawl/start')?.[1]?.body;
  expect(JSON.parse(String(body)).campIds).toEqual(['Clay']);
});

it('keeps the crawl hint draft on failure and records its review source', async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(Response.json({ id: 'h', active: true, hint: 'Read dates' }));
  vi.stubGlobal('fetch', fetch);
  render(<SiteHints domain="camp.test" proposalId="p" />);
  fireEvent.change(screen.getByLabelText('New hint'), { target: { value: 'Read dates' } });
  fireEvent.click(button('Save hint'));
  await screen.findByRole('alert');
  fireEvent.click(button('Save hint'));
  await screen.findByText('Hint saved.');
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ source: 'from_review', sourceId: 'p', domain: 'camp.test' });
});

it('shows the last confirmed schedule after an invalid save response and can retry', async () => {
  const schedule = { enabled: false, priority: 'stale', batchSize: 5 };
  const data = { schedule, lastRun: null, nextRun: '2027-06-01T09:00:00Z' };
  const fetch = vi.fn().mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(Response.json(data))
    .mockResolvedValueOnce(new Response('sign in'))
    .mockResolvedValueOnce(Response.json({ ...data, schedule: { ...schedule, enabled: true } }));
  vi.stubGlobal('fetch', fetch);
  render(<SchedulePanel />);
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  fireEvent.click(await screen.findByRole('button', { name: /Schedule and AI settings/ }));
  const toggle = await screen.findByRole('button', { name: 'Scheduled crawl' });
  fireEvent.click(toggle);
  await screen.findByRole('alert');
  expect(toggle.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle.getAttribute('aria-pressed')).toBe('true'));
  expect(JSON.parse(fetch.mock.calls[3][1].body)).toEqual({ enabled: true });
});

it('saves moderator assignments independently of global admin access', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetch);
  render(<UsersTable initialUsers={[{
    id: 'u', email: 'admin@camp.test', createdAt: '2026-01-01', lastSignInAt: null,
    name: 'Admin', tier: 'FREE', isAdmin: true, configuredAdmin: true, savedCount: 0,
    premium: { subscription: false, season: false, complimentary: false },
    assignments: [{ communitySlug: 'denver', role: 'MODERATOR' }],
  }]} communities={['denver', 'boulder']} />);
  expect(screen.queryByText('Revoke admin')).toBeNull();
  fireEvent.click(button('Edit communities'));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.click(dialog.getByLabelText('Denver'));
  fireEvent.click(dialog.getByLabelText('Boulder'));
  fireEvent.click(button('Save communities'));
  await screen.findByText(/Saved changes for/);
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
    email: 'admin@camp.test', assignments: [{ communitySlug: 'boulder', role: 'MODERATOR' }],
  });
});

it('shows where Premium comes from and offers only complimentary changes', () => {
  const row = (id: string, premium: { subscription: boolean; season: boolean; complimentary: boolean }) => ({
    id, email: `${id}@camp.test`, createdAt: '2026-01-01', lastSignInAt: null, name: id,
    tier: premium.subscription || premium.complimentary ? 'PREMIUM' as const : 'FREE' as const,
    isAdmin: false, savedCount: 0, assignments: [], premium,
  });
  render(<UsersTable initialUsers={[
    row('payer', { subscription: true, season: false, complimentary: false }),
    row('pass', { subscription: false, season: true, complimentary: false }),
    row('gift', { subscription: true, season: false, complimentary: true }),
    row('free', { subscription: false, season: false, complimentary: false }),
  ]} communities={[]} />);
  const cells = (name: string) => within(screen.getByText(`${name}@camp.test`).closest('tr')!);
  expect(cells('payer').getByText('Subscription')).toBeTruthy();
  expect(cells('payer').getByText('Grant complimentary')).toBeTruthy();
  expect(cells('payer').queryByText('Remove complimentary')).toBeNull();
  expect(cells('pass').getByText('Season pass')).toBeTruthy();
  expect(cells('pass').queryByText('Remove complimentary')).toBeNull();
  expect(cells('gift').getByText('Complimentary')).toBeTruthy();
  expect(cells('gift').getByText('Remove complimentary')).toBeTruthy();
  expect(cells('free').getByText('FREE')).toBeTruthy();
  expect(cells('free').getByText('Upgrade')).toBeTruthy();
});

it('validates the website before saving and keeps the URL after a failed save', async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetch);
  render(<UrlEditor campId="c" />);
  fireEvent.click(button('Add URL'));
  const input = screen.getByLabelText('Camp website') as HTMLInputElement;
  fireEvent.change(input, { target: { value: 'httpbad' } });
  fireEvent.click(button('Save website'));
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: 'https://camp.test' } });
  fireEvent.click(button('Save website'));
  await screen.findByText(/Check your connection/);
  expect(input.value).toBe('https://camp.test');
  expect(refresh).not.toHaveBeenCalled();
  fireEvent.click(button('Save website'));
  await screen.findByText('Saved');
  expect(refresh).toHaveBeenCalledOnce();
});

it('refreshes candidates after approved discovery and counts only pending providers', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json({ discoveredCandidates: 1, discoveredPages: 1, enqueuedNew: 1,
      enqueuedNearDuplicate: 0, skippedDuplicate: 0, pageErrors: [] }))
    .mockResolvedValueOnce(Response.json([{ id: 'x', name: 'Art Club' }]))
    .mockResolvedValueOnce(Response.json({ results: [{ candidateId: 'x', status: 'created', providerId: 'p' }] }));
  vi.stubGlobal('fetch', fetch);
  render(<AggregatorDiscovery aggregatorId="a" tosApproved />);
  await screen.findByText(/No pending candidates/);
  fireEvent.click(button('Run discovery'));
  fireEvent.click(await screen.findByLabelText('Select Art Club'));
  fireEvent.click(button('Onboard selected (1)'));
  await screen.findByText('(0 pending)');
  expect(screen.getByRole('link', { name: /first crawl/ }).getAttribute('href')).toBe('/admin/providers/p?created=1');
  expect(JSON.parse(fetch.mock.calls[3][1].body)).toEqual({ candidateIds: ['x'] });
});

it('shows both values before batch approval and keeps the selection on a failed request', async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(Response.json({
    results: [{ proposalId: proposal.id, field: 'city', status: 'applied' }],
  }));
  vi.stubGlobal('fetch', fetch);
  render(<BatchAcceptPanel proposals={[{
    ...proposal, campName: 'Art Club', communitySlug: 'denver', batchEligibleFieldCount: 1, shadowAutoAccept: false,
    proposedChanges: { city: { old: 'Denver', new: 'Boulder', confidence: 0.9, excerpt: 'Boulder', sourceUrl: proposal.sourceUrl } },
    fieldCorroboration: { city: { field: 'city', value: 'Boulder', exact: true,
      corroboratingProposalIds: ['other'], corroboratingSourceUrls: ['https://two.test'], sameSourceUrl: false } },
  }]} />);
  screen.getByText('Denver');
  screen.getByText('Boulder');
  fireEvent.click(screen.getByLabelText('Accept city for Art Club'));
  fireEvent.click(button('Batch accept (1 selected)'));
  await screen.findByRole('alert');
  fireEvent.click(button('Batch accept (1 selected)'));
  await screen.findByText('city: Applied.');
  expect(refresh).toHaveBeenCalledOnce();
});

it('shows the affected pages and next steps after an incomplete discovery without exposing raw errors', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json({ pageErrors: [] }))
    .mockResolvedValueOnce(Response.json({ discoveredCandidates: 3, discoveredPages: 2, enqueuedNew: 1,
      enqueuedNearDuplicate: 1, skippedDuplicate: 0, skippedSelf: 1, truncated: true,
      pageErrors: [{ kind: 'ambiguous', url: 'https://source.example/camps', error: 'raw provider text' },
        { kind: 'fetch', url: 'javascript:invalid', error: 'private diagnostic' }] }))
    .mockResolvedValueOnce(Response.json([])));
  render(<AggregatorDiscovery aggregatorId="a" tosApproved />);
  await screen.findByText(/No pending candidates/);
  fireEvent.click(button('Run discovery'));
  await screen.findByText(/Could not confirm discovery/);
  fireEvent.click(button('Run discovery'));
  await screen.findByText(/Pages to check \(2\)/);
  screen.getByText(/reached its page limit/);
  screen.getByText(/provider details were mixed/);
  screen.getByText(/This page did not load/);
  screen.getByText(/Excluded 1 listing for the directory itself/);
  expect(screen.getByRole('link', { name: 'source.example/camps' }).getAttribute('href')).toBe('https://source.example/camps');
  expect(document.body.textContent).not.toMatch(/private diagnostic|raw provider text|javascript:/);
});

it('shows session years and keeps impossible legacy dates visible without rolling them forward', () => {
  const { container } = render(<CampFieldValue field="schedules" value={[
    { startDate: '2027-02-31', endDate: 'bad' }, { startDate: '2027-06-14', endDate: '2027-06-18' },
  ]} />);
  expect(container.textContent).toContain('Check date · 2027-02-31');
  expect(container.textContent).toContain('Check date · bad');
  expect(container.textContent).toContain('Jun 14, 2027');
});

it('keeps a pending and then acknowledged choice across stale refreshes of the same session', async () => {
  const session = buildCampSurveyReviewQueueSession(proposal, {
    actorId: 'mod@campfit.test', reviewedAt: '2026-06-08T16:00:00.000Z',
  });
  const pending = Promise.withResolvers<Response>();
  const request = vi.fn().mockReturnValueOnce(pending.promise);
  vi.stubGlobal('fetch', request);
  const panel = (id: string) => <ReviewPanel proposal={proposal} trustDisplays={{}}
    surveyReviewSession={session} surveyReviewSessionId={id} surveyReviewEvents={[]} />;
  const { rerender } = render(panel('original'));
  fireEvent.click(within(screen.getAllByTestId('review-field')[0]).getByTestId('use-proposed'));
  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  const { events } = JSON.parse(request.mock.calls[0][1].body);
  rerender(panel('original'));
  expect(button('Reject All').disabled).toBe(true);
  pending.resolve(Response.json({ ok: true, count: events.length }));
  await waitFor(() => expect(button('Apply & Keep Reviewing').disabled).toBe(false));
  rerender(panel('original'));
  expect(button('Apply & Keep Reviewing').disabled).toBe(false);
  expect(screen.getAllByTestId('review-field')[0].dataset.state).toBe('accepted');
  rerender(panel('replacement'));
  expect(button('Apply & Keep Reviewing').disabled).toBe(true);
  expect(screen.getAllByTestId('review-field')[0].dataset.state).not.toBe('accepted');
});

it('ignores a late acknowledgement from a replaced review session', async () => {
  const session = buildCampSurveyReviewQueueSession(proposal, {
    actorId: 'mod@campfit.test', reviewedAt: '2026-06-08T16:00:00.000Z',
  });
  const pending = Promise.withResolvers<Response>();
  const request = vi.fn().mockReturnValueOnce(pending.promise);
  vi.stubGlobal('fetch', request);
  const panel = (id: string) => <ReviewPanel proposal={proposal} trustDisplays={{}}
    surveyReviewSession={session} surveyReviewSessionId={id} surveyReviewEvents={[]} />;
  const { rerender } = render(panel('original'));
  fireEvent.click(within(screen.getAllByTestId('review-field')[0]).getByTestId('use-proposed'));
  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  rerender(panel('replacement'));
  const { events } = JSON.parse(request.mock.calls[0][1].body);
  await act(async () => pending.resolve(Response.json({ ok: true, count: events.length })));
  expect(button('Apply & Keep Reviewing').disabled).toBe(true);
});
