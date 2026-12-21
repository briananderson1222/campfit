// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { RegistrationPreview } from '@/app/admin/registration-preview';
import { PREVIEW_END, PREVIEW_START } from '@/lib/registration-preview';
import type { PreviewMetrics } from '@/lib/admin/preview-metrics';

afterEach(cleanup);

const base: PreviewMetrics = { phase: 'upcoming', start: PREVIEW_START, end: PREVIEW_END, through: null, saves: null, signals: {}, trimmed: false };

it('says when the preview starts and shows no figures before it', () => {
  const { container } = render(<RegistrationPreview data={base} />);
  expect(container.querySelector('section#preview')).not.toBeNull();
  expect(screen.getByText(/Jan 1, 2027 – Feb 28, 2027/)).toBeTruthy();
  expect(screen.getByText(/Starts Jan 1/)).toBeTruthy();
  expect(screen.queryByText('Promotion')).toBeNull();
});

it('labels promotion reach and Premium use, records apart from browser steps', () => {
  render(<RegistrationPreview data={{
    ...base, phase: 'active', through: '2027-01-08T19:00:00.000Z',
    saves: { savers: 12, aboveLimit: 4, savesAboveLimit: 9 },
    signals: { preview_seen: 30, preview_open: 7, planner_suggestion_used: 5, planner_conflict_opened: 2, bulk_watch_success: 3 },
  }} />);
  expect(screen.getByText(/counted through Jan 8, 2027/)).toBeTruthy();
  expect(screen.getByText('Preview notice views').parentElement!.textContent).toMatch(/^30.*browser/);
  expect(screen.getByText('Preview details opens').parentElement!.textContent).toMatch(/^7/);
  expect(screen.getByText(/Accounts saving past their free limit \(of 12 saving\)/).parentElement!.textContent).toMatch(/^4.*records/);
  expect(screen.getByText('Watch full sessions succeeded').parentElement!.textContent).toMatch(/^3/);
  expect(screen.getByText(/saves past the free limit/).textContent).toMatch(/9/);
});

it('marks the final window after it ends and warns when early browser totals expired', () => {
  render(<RegistrationPreview data={{ ...base, phase: 'off', through: PREVIEW_END, saves: { savers: 0, aboveLimit: 0, savesAboveLimit: 0 }, trimmed: true }} />);
  expect(screen.getByText(/Ended · final window/)).toBeTruthy();
  expect(screen.getByText(/passed the retention period/)).toBeTruthy();
});
