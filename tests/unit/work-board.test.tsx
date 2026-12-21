// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextAction } from '@/app/admin/next-action';
import { WorkBoard, type WorkBoardProps } from '@/app/admin/work-board';
import { OperationOutcomes } from '@/app/admin/operation-outcomes';
import { ageSummary, type WorkItem } from '@/lib/admin/work-queue';
import type { OutcomeMetrics } from '@/lib/admin/outcome-metrics';

afterEach(cleanup);

const day = 86400000;
const item = (n: number, patch: Partial<WorkItem> = {}): WorkItem => ({
  key: 'proposal:' + n,
  kind: 'proposal',
  title: 'Camp ' + n,
  area: 'denver',
  why: 'Pricing',
  since: new Date(Date.now() - n * day),
  last: { at: new Date(Date.now() - n * day), label: 'Full crawl completed' },
  next: { kind: 'action', label: 'Review evidence', href: '/admin/changes/' + n + '?campId=c' + n },
  ...patch,
});

const props = (patch: Partial<WorkBoardProps> = {}): WorkBoardProps => ({
  lane: 'needs',
  needs: Array.from({ length: 10 }, (_, i) => item(i + 1)),
  handled: [
    item(0, {
      key: 'listing:m',
      kind: 'monitor',
      since: null,
      next: { kind: 'auto', label: 'Full crawl eligible', at: new Date(Date.now() + day) },
    }),
  ],
  resolved: [
    {
      key: 'proposal:done',
      kind: 'proposal',
      title: 'Clay',
      area: 'denver',
      outcome: 'Approved · 2 fields applied',
      by: 'mod@campfit.test',
      automatic: false,
      at: new Date(),
      detail: 'Checked the provider page.',
      evidence: { label: 'Source page', href: 'https://clay.example/' },
      trail: { label: 'Decision record', href: '/admin/changes/done' },
    },
    {
      key: 'recovery:r',
      kind: 'recovery',
      title: 'Paint',
      area: 'denver',
      outcome: 'Crawl succeeded after a failure',
      by: 'Automatic refresh',
      automatic: true,
      at: new Date(),
      detail: null,
      evidence: { label: 'Successful crawl', href: '/admin/crawls?runId=ok' },
      trail: { label: 'Earlier failure', href: '/admin/crawls?runId=bad' },
    },
  ],
  resolvedLimit: 60,
  scheduled: true,
  ...patch,
});

it('switches lanes with links that mark the current lane', () => {
  render(<WorkBoard {...props()} />);
  const nav = screen.getByRole('navigation', { name: 'Work status' });
  const links = within(nav).getAllByRole('link');
  expect(links.map((link) => link.textContent)).toEqual(['10Needs you', '1Being handled', '2Resolved']);
  expect(links[0].getAttribute('aria-current')).toBe('page');
  expect(links[2].getAttribute('href')).toBe('/admin?work=resolved#work');
  expect(screen.getByRole('heading', { name: 'Needs you' })).toBeTruthy();
});

it('previews each kind briefly, explains every item and offers the full list', () => {
  render(<WorkBoard {...props()} />);
  const group = screen.getByRole('region', { name: /Camp changes/ });
  const rows = within(group).getAllByRole('listitem');
  expect(rows).toHaveLength(3);
  const first = rows[0];
  expect(within(first).getByText('Why').nextSibling?.textContent).toBe('Pricing');
  expect(within(first).getByText('Last attempt').nextSibling?.textContent).toMatch(/^Full crawl completed · /);
  expect(within(first).getByText('Open for').nextSibling?.textContent).toBe('24 hours');
  // The action is the next step. It is not repeated as text.
  expect(within(first).queryByText('Next')).toBeNull();
  expect(within(first).queryByText(/Needs a person/)).toBeNull();
  expect(within(first).queryByText('Automatic next step')).toBeNull();
  const action = within(first).getByRole('link', { name: 'Review evidence' });
  expect(action.getAttribute('href')).toBe('/admin/changes/1?campId=c1');
  expect(action.getAttribute('aria-describedby')).toBe('work-item-proposal:1');
  expect(document.getElementById('work-item-proposal:1')?.textContent).toBe('Camp 1');
  for (const row of rows) expect(within(row).getAllByRole('link')).toHaveLength(1);
  expect(within(group).getByRole('link', { name: 'Open queue' }).getAttribute('href')).toBe('/admin/changes');
  expect(within(group).getByText('Showing 3 of 10')).toBeTruthy();
  expect(within(group).getByRole('link', { name: 'Show all 10 camp changes' }).getAttribute('href')).toBe(
    '/admin?work=needs&all=proposal#work-group-proposal',
  );
  expect(group.id).toBe('work-group-proposal');
  cleanup();
  render(<WorkBoard {...props({ expanded: 'proposal' })} />);
  const open = screen.getByRole('region', { name: /Camp changes/ });
  expect(within(open).getAllByRole('listitem')).toHaveLength(10);
  expect(within(open).getByText('Showing 10 of 10')).toBeTruthy();
  expect(within(open).queryByRole('link', { name: /^Show all/ })).toBeNull();
  expect(within(open).getByRole('link', { name: 'Show fewer camp changes' }).getAttribute('href')).toBe(
    '/admin?work=needs#work-group-proposal',
  );
});

it('keeps every kind in view and states the cap honestly', () => {
  const many = Array.from({ length: 205 }, (_, i) => item(i + 1));
  const flags = Array.from({ length: 2 }, (_, i) =>
    item(i + 1, {
      key: 'flag:' + i,
      kind: 'flag',
      next: { kind: 'action', label: 'Resolve flag', href: '/admin/flags' },
      last: null,
    }),
  );
  render(<WorkBoard {...props({ needs: [...many, ...flags] })} />);
  const changes = screen.getByRole('region', { name: /Camp changes/ });
  expect(within(changes).getAllByRole('listitem')).toHaveLength(3);
  expect(within(changes).getByRole('link', { name: 'Show the first 200 camp changes' })).toBeTruthy();
  const staff = screen.getByRole('region', { name: /Staff flags/ });
  expect(within(staff).getAllByRole('listitem')).toHaveLength(2);
  // A flag was never crawled, so it has no "Last attempt" line.
  expect(within(staff).queryByText('Last attempt')).toBeNull();
  // Nothing is hidden, so there is nothing to expand.
  expect(within(staff).queryByText(/^Showing/)).toBeNull();
  expect(within(staff).getByRole('link', { name: 'Open queue' }).getAttribute('href')).toBe('/admin/flags');
  cleanup();
  render(<WorkBoard {...props({ needs: many, expanded: 'proposal' })} />);
  const open = screen.getByRole('region', { name: /Camp changes/ });
  expect(within(open).getAllByRole('listitem')).toHaveLength(200);
  expect(within(open).getByText('Showing 200 of 205')).toBeTruthy();
  expect(within(open).getByRole('link', { name: 'Open the full queue for the other 5' }).getAttribute('href')).toBe(
    '/admin/changes',
  );
});

it('shows the next automatic step without an action for monitored camps', () => {
  render(<WorkBoard {...props({ lane: 'handled' })} />);
  const row = screen.getByRole('region', { name: /Monitored camps/ });
  expect(within(row).queryByRole('link', { name: 'Review evidence' })).toBeNull();
  expect(within(row).getAllByRole('link').map((link) => link.textContent)).toEqual(['Open queue']);
  expect(within(row).getByText('Automatic next step').nextSibling?.textContent).toMatch(/^Full crawl eligible · /);
  expect(within(row).getByText('Why').nextSibling?.textContent).toBe('Pricing');
  expect(within(row).queryByText('Open for')).toBeNull();
  expect(screen.queryByText(/Paused|subject to daily limits/)).toBeNull();
});

it('marks scheduled work as paused while the daily refresh is off', () => {
  render(<WorkBoard {...props({ lane: 'handled', scheduled: false })} />);
  const nav = screen.getByRole('navigation', { name: 'Work status' });
  expect(within(nav).getAllByRole('link').map((link) => link.textContent)).toEqual([
    '10Needs you',
    '1Being handledPaused',
    '2Resolved',
  ]);
  expect(screen.getByRole('heading', { name: 'Being handled' })).toBeTruthy();
  expect(screen.getByRole('status').textContent).toMatch(/^Daily refresh is off/);
  // The scheduled note would contradict the pause, so it is replaced.
  expect(screen.queryByText(/^Automatic\. Times are the earliest each may run, in Mountain time/)).toBeNull();
  expect(screen.getByText(/once it is back on, in Mountain time\.$/)).toBeTruthy();
  const row = screen.getByRole('region', { name: /Monitored camps/ });
  expect(within(row).getByText('Automatic next step').nextSibling?.textContent).toMatch(/^Paused · Full crawl eligible · /);
  expect(within(row).getByText('Paused ·').className).toBe('text-amber-800 dark:text-amber-200');
});

it('keeps lane link names stable and describes the paused lane', () => {
  render(<WorkBoard {...props()} />);
  let nav = screen.getByRole('navigation', { name: 'Work status' });
  expect(within(nav).getAllByRole('link').map((link) => link.getAttribute('aria-describedby'))).toEqual([null, null, null]);
  expect(within(nav).getByRole('link', { name: '1 Being handled', description: '' })).toBeTruthy();
  cleanup();

  render(<WorkBoard {...props({ lane: 'handled', scheduled: false })} />);
  nav = screen.getByRole('navigation', { name: 'Work status' });
  // Same names as when scheduled, so navigation by name does not depend on the pause.
  for (const name of ['10 Needs you', '1 Being handled', '2 Resolved']) expect(within(nav).getByRole('link', { name })).toBeTruthy();
  const handled = within(nav).getByRole('link', { name: '1 Being handled', description: 'Paused' });
  expect(handled.getAttribute('aria-current')).toBe('page');
  expect(within(nav).getByRole('link', { name: '10 Needs you', description: '' })).toBeTruthy();
  // On the selected lane the tag inherits the active chip's color.
  expect(within(handled).getByText('Paused').className).not.toMatch(/amber/);
  cleanup();

  render(<WorkBoard {...props({ scheduled: false })} />);
  nav = screen.getByRole('navigation', { name: 'Work status' });
  const idle = within(nav).getByRole('link', { name: '1 Being handled', description: 'Paused' });
  expect(idle.getAttribute('aria-current')).toBeNull();
  expect(within(idle).getByText('Paused').className).toMatch(/text-amber-800 dark:text-amber-200/);
});

it('keeps resolutions separate with evidence and audit links and no actions', () => {
  render(<WorkBoard {...props({ lane: 'resolved' })} />);
  expect(screen.getByText('2 · 1 by staff · 1 automatic')).toBeTruthy();
  expect(screen.queryByRole('link', { name: /Review evidence/ })).toBeNull();
  const source = screen.getByRole('link', { name: 'Source page ↗' });
  expect(source.getAttribute('target')).toBe('_blank');
  expect(source.getAttribute('rel')).toBe('noopener noreferrer');
  expect(screen.getByRole('link', { name: 'Decision record' }).getAttribute('href')).toBe('/admin/changes/done');
  expect(screen.getByRole('link', { name: 'Successful crawl' }).getAttribute('target')).toBeNull();
  expect(screen.getByText('Automatic refresh')).toBeTruthy();
  expect(screen.getByText('Staff · mod@campfit.test')).toBeTruthy();
  // Older decisions are one link away, and adding a record is the only other link.
  expect(screen.getByRole('link', { name: 'Full decision history' }).getAttribute('href')).toBe('/admin/drafts?tab=history');
  const add = screen.getByRole('navigation', { name: 'Add a record' });
  expect(within(add).getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
    ['Add camp', '/admin/camps/new'],
    ['Add provider', '/admin/providers/new'],
  ]);
});

it('names every kind and links it to its one full queue', () => {
  const kinds = [
    ['correction', 'Corrections', '/admin/changes?tab=corrections'],
    ['source', 'Source checks', '/admin/source-checks'],
    ['listing', 'Refresh problems', '/admin/crawls/refresh?view=problems'],
    ['draft', 'Camp drafts', '/admin/drafts?tab=drafts'],
    ['lead', 'Provider leads', '/admin/drafts?tab=leads'],
    ['request', 'Private requests', '/admin/requests'],
  ] as const;
  render(
    <WorkBoard
      {...props({
        needs: kinds.map(([kind], i) =>
          item(i + 1, { key: kind + ':' + i, kind, next: { kind: 'action', label: 'Open', href: '/admin/' + kind } }),
        ),
      })}
    />,
  );
  for (const [, title, queue] of kinds) {
    const group = screen.getByRole('region', { name: new RegExp('^' + title + ' ?1$') });
    expect(within(group).getByRole('link', { name: 'Open queue' }).getAttribute('href')).toBe(queue);
  }
});

it('states empty lanes plainly', () => {
  render(<WorkBoard {...props({ needs: [], resolved: [] })} />);
  expect(screen.getByText('Nothing needs a decision right now.')).toBeTruthy();
  cleanup();
  render(<WorkBoard {...props({ lane: 'resolved', resolved: [] })} />);
  expect(screen.getByText(/No decisions or automatic fixes/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Full decision history' })).toBeTruthy();
});

const metrics = (patch: Partial<OutcomeMetrics> = {}): OutcomeMetrics => ({
  days: 30,
  coverage: { reports: 4, closed: 3, reviewed: 2, dated: 1 },
  recovery: { failing: 4, auto: 2, staff: 1, open: 1, since: new Date(Date.now() - 40 * day) },
  providers: {
    providers: 3,
    repeated: 1,
    stillFailing: 1,
    top: [{ key: 'p', name: 'Arts Co', provider: 'p', checks: 4, failed: 3, listings: 2, failing: true, error: 'x', reason: 'Missing page' }],
  },
  cost: { successes: 6, modelSuccesses: 4, attempts: 5, calls: 10, reported: 8, tokens: 4000, since: new Date(Date.now() - 2 * day) },
  corrections: { decided: 10, accepted: 6, corrected: 2, rejected: 2, since: new Date(Date.now() - 4 * day) },
  ...patch,
});

it('shows outcome denominators, partial periods and the token floor', () => {
  render(<OperationOutcomes metrics={metrics()} age={ageSummary([item(3), item(40), item(0, { since: null })])} quality={null} />);
  expect(screen.getByTestId('metric-coverage').textContent).toContain('75% of 4 reports opened');
  expect(screen.getByTestId('metric-recovery').textContent).toContain('50% of 4 failing listings');
  expect(screen.getByTestId('metric-recovery').textContent).toContain('2 recovered automatically · 1 staff stepped in · 1 still failing');
  expect(screen.getByTestId('metric-repeat').textContent).toContain('1 of 3 providers with a failure');
  expect(screen.getByRole('link', { name: 'Arts Co' }).getAttribute('href')).toBe('/admin/providers/p');
  expect(screen.getByTestId('metric-cost').textContent).toContain('1,000 output tokens');
  expect(screen.getByTestId('metric-cost').textContent).toContain('2 of 10 calls reported no usage. This figure is a minimum.');
  expect(screen.getByTestId('metric-cost').textContent).toMatch(/Token records begin/);
  expect(screen.getByTestId('metric-corrections').textContent).toContain('20% of 10 field decisions');
  expect(screen.getByTestId('metric-corrections').textContent).toMatch(/Corrections are recorded separately from/);
  expect(screen.getByTestId('metric-age').textContent).toContain('1 listing check has no recorded start');
  expect(screen.getByTestId('metric-recovery').textContent).not.toMatch(/records begin/i);
});

it('hides model usage from moderators and never shows zero for missing data', () => {
  render(
    <OperationOutcomes
      metrics={metrics({
        cost: null,
        recovery: { failing: 0, auto: 0, staff: 0, open: 0, since: null },
        providers: { providers: 0, repeated: 0, stillFailing: 0, top: [] },
        corrections: { decided: 0, accepted: 0, corrected: 0, rejected: 0, since: new Date(Date.now() - 30 * day) },
      })}
      age={ageSummary([])}
      quality={null}
    />,
  );
  expect(screen.queryByTestId('metric-cost')).toBeNull();
  expect(screen.getByTestId('metric-recovery').textContent).toContain('— No failures');
  expect(screen.getByTestId('metric-corrections').textContent).toContain('— No decisions');
  expect(screen.getByText('Nothing is waiting for staff.')).toBeTruthy();
  expect(screen.queryByText(/Review and extraction quality/)).toBeNull();
});

it('starts at the scoped decision and keeps schedule controls admin-only', () => {
  const first = item(5, { urgent: true });
  const { rerender } = render(<NextAction first={first} scheduled={false} admin={false} catalogCount={4} ready={1} />);
  const next = within(screen.getByRole('region', { name: 'Next action' }));
  expect(next.getByText(/Urgent · Start here/)).toBeTruthy();
  expect(next.getByRole('link', { name: 'Review evidence' }).getAttribute('href')).toBe('/admin/changes/5?campId=c5');
  expect(next.getByRole('link', { name: 'Review catalog findings' }).getAttribute('href')).toBe('/admin/source-checks#catalog');
  expect(next.queryByRole('link', { name: 'Review schedule' })).toBeNull();
  rerender(<NextAction scheduled={false} admin catalogCount={0} ready={0} />);
  expect(next.getByRole('link', { name: 'Review schedule' }).getAttribute('href')).toBe('/admin/crawls#schedule');
  rerender(<NextAction scheduled admin first={props().handled[0]} catalogCount={0} ready={0} />);
  expect(screen.queryByRole('region', { name: 'Next action' })).toBeNull();
});
