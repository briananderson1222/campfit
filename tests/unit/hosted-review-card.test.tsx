// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { buildCampSurveyReviewItems } from '@/lib/admin/survey-review-items';
import { HostedReviewCard, HOSTED_REVIEW_ARM_MS, HOSTED_REVIEW_SETTLE_MS, withCardPolicy, hostedReviewValueText }
  from '@/components/admin/hosted-review-card';

const [item] = buildCampSurveyReviewItems({
  id: 'fixture', campId: 'camp-1', status: 'PENDING', sourceUrl: 'https://camp.example/',
  crawlRunId: null, createdAt: '2026-01-01T00:00:00Z', reviewedAt: null, reviewedBy: null,
  rawExtraction: {}, proposedChanges: { ageMax: { old: 12, new: 14 } }, overallConfidence: 0.8,
  extractionModel: 'fixture', reviewerNotes: null, feedbackTags: null, priority: 0, appliedFields: [],
});

function binding() {
  return frame().srcdoc.match(/data-binding="([^"]+)"/)?.[1];
}

let uuid = 0;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  vi.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(
    () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}` as `${string}-${string}-${string}-${string}-${string}`,
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function mount(overrides: Partial<Parameters<typeof HostedReviewCard>[0]> = {}) {
  const onDecision = vi.fn();
  const onClose = vi.fn();
  const props = {
    item,
    campName: 'Pine Ridge Day Camp',
    label: 'Max age',
    current: 12,
    proposed: 14,
    onDecision,
    onClose,
    ...overrides,
  };
  const view = render(<HostedReviewCard {...props} />);
  return { ...view, props, onDecision, onClose };
}

function frame() {
  return screen.getByTestId('hosted-review-frame') as HTMLIFrameElement;
}

/** Load the card, let it settle, and focus it the way a click inside it would. */
function ready() {
  fireEvent.load(frame());
  act(() => vi.advanceTimersByTime(HOSTED_REVIEW_SETTLE_MS + 10));
  frame().focus();
}

function request(decision = 'accept', over: Record<string, unknown> = {}) {
  return {
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: {
      name: 'survey_review_request_decision',
      arguments: { binding: screen.queryByTestId('hosted-review-frame') ? binding() : '', itemName: item.metadata.name, decision, ...over },
    },
  };
}

function send(data: unknown, init: { origin?: string; source?: MessageEventSource | null } = {}) {
  const source = 'source' in init ? init.source : frame().contentWindow;
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data, origin: init.origin ?? 'null', source: source ?? null }));
  });
}

function phase() {
  return screen.getByTestId('hosted-review-card').dataset.phase;
}

it('renders the card in a fully sandboxed, titled iframe with a fresh binding per card', () => {
  const first = mount();
  const f = frame();
  expect(f.getAttribute('sandbox')).toBe('allow-scripts');
  expect(f.getAttribute('referrerpolicy')).toBe('no-referrer');
  expect(f.getAttribute('allow')).toBe('');
  expect(f.title).toBe('Review Max age for Pine Ridge Day Camp (review card)');
  expect(f.getAttribute('srcdoc')).toContain("connect-src 'none'");
  expect(f.srcdoc).toContain('data-decision="accept"');
  expect(f.srcdoc).toContain('data-decision="hold"');
  const firstBinding = binding();
  expect(firstBinding).toBeTruthy();
  first.unmount();
  mount();
  expect(binding()).not.toBe(firstBinding);
});

it('swaps the card for a parent-side confirmation built from trusted props, without deciding', () => {
  const { onDecision } = mount({ current: 'Ages 6–12', proposed: '<img src=x onerror=alert(1)>' });
  ready();
  send(request('accept'));
  expect(phase()).toBe('confirm');
  expect(screen.queryByTestId('hosted-review-frame')).toBeNull();
  expect(screen.getByText('Pine Ridge Day Camp')).toBeTruthy();
  expect(screen.getByText('Max age')).toBeTruthy();
  expect(screen.getByTestId('hosted-review-current').textContent).toBe('Ages 6–12');
  expect(screen.getByTestId('hosted-review-proposed').textContent).toBe('<img src=x onerror=alert(1)>');
  expect(document.querySelector('img')).toBeNull();
  expect(document.activeElement?.textContent).toBe('Use the suggested Max age?');
  expect(onDecision).not.toHaveBeenCalled();
});

it('ignores requests that are not from the live, focused, settled, visible card', () => {
  mount();
  fireEvent.load(frame());
  frame().focus();
  send(request()); // before it settles: click-through from the opener
  act(() => vi.advanceTimersByTime(HOSTED_REVIEW_SETTLE_MS + 10));

  send(request(), { source: window }); // not the iframe
  send(request(), { source: null });
  send(request(), { origin: window.location.origin }); // not the opaque sandbox origin
  send(request('accept', { binding: 'stale-binding' })); // another or replayed card
  send(request('accept', { itemName: 'camp-1.other' }));
  send(request('publish'));
  send('accept');

  frame().blur(); // a request without the person in the card
  send(request());
  frame().focus();

  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  send(request());
  visibility.mockRestore();

  const shown = vi.fn(() => false);
  Object.defineProperty(frame(), 'checkVisibility', { value: shown, configurable: true }); // e.g. chat panel collapsed
  send(request());
  expect(shown).toHaveBeenCalled();
  Reflect.deleteProperty(frame(), 'checkVisibility');

  expect(phase()).toBe('card');
  send(request());
  expect(phase()).toBe('confirm');
});

it('requires an explicit, armed confirm and decides exactly once', () => {
  const { onDecision, onClose } = mount();
  ready();
  send(request('hold'));
  const confirm = screen.getByRole('button', { name: /Confirm · Keep current/ }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.click(confirm); // a double click landing where the card was
  expect(onDecision).not.toHaveBeenCalled();

  act(() => vi.advanceTimersByTime(HOSTED_REVIEW_ARM_MS + 10));
  expect(confirm.disabled).toBe(false);
  act(() => {
    // Two clicks before React re-renders still decide once.
    confirm.click();
    confirm.click();
  });
  expect(onDecision).toHaveBeenCalledTimes(1);
  expect(onDecision).toHaveBeenCalledWith('hold');
  expect(phase()).toBe('done');

  send(request('accept'), { source: null });
  expect(onDecision).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
});

it('takes one request per card; later or repeated requests change nothing', () => {
  const { onDecision } = mount();
  ready();
  const f = frame();
  const win = f.contentWindow;
  send(request('hold'));
  send(request('accept'), { source: win });
  expect(screen.getByRole('button', { name: /Confirm · Keep current/ })).toBeTruthy();
  expect(onDecision).not.toHaveBeenCalled();
});

it('Cancel and Escape close without deciding, and the closed card ignores requests', () => {
  const first = mount();
  ready();
  send(request());
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(first.onClose).toHaveBeenCalledTimes(1);
  expect(first.onDecision).not.toHaveBeenCalled();
  expect(screen.queryByTestId('hosted-review-card')).toBeNull();
  first.unmount();

  const second = mount();
  ready();
  send(request());
  fireEvent.keyDown(screen.getByTestId('hosted-review-confirmation'), { key: 'Escape' });
  expect(second.onClose).toHaveBeenCalledTimes(1);
  expect(second.onDecision).not.toHaveBeenCalled();
});

it('closes the card when its document navigates', () => {
  const { onDecision } = mount();
  ready();
  const win = frame().contentWindow;
  fireEvent.load(frame()); // second load: the card navigated
  expect(phase()).toBe('unavailable');
  expect(screen.queryByTestId('hosted-review-frame')).toBeNull();
  send(request(), { source: win });
  expect(phase()).toBe('unavailable');
  expect(onDecision).not.toHaveBeenCalled();
});

it('goes stale when the field changes under an open card or confirmation', () => {
  const { rerender, props, onDecision } = mount();
  ready();
  send(request());
  act(() => vi.advanceTimersByTime(HOSTED_REVIEW_ARM_MS + 10));
  rerender(<HostedReviewCard {...props} proposed={15} />);
  expect(phase()).toBe('unavailable');
  expect(screen.queryByRole('button', { name: /Confirm/ })).toBeNull();
  expect(onDecision).not.toHaveBeenCalled();
});

it('formats values as plain text and inserts the card policy safely', () => {
  expect(hostedReviewValueText(null)).toBe('Not set');
  expect(hostedReviewValueText('  ')).toBe('Not set');
  expect(hostedReviewValueText(['a', 'b'])).toBe('a, b');
  expect(hostedReviewValueText(false)).toBe('false');
  expect(hostedReviewValueText({ a: 1 })).toBe('{"a":1}');
  expect(withCardPolicy('<!DOCTYPE html><p>x</p>')).toMatch(/^<!DOCTYPE html><meta http-equiv="Content-Security-Policy"/);
  expect(withCardPolicy('<p>x</p>')).toMatch(/^<meta http-equiv/);
  expect(withCardPolicy('<html><head lang="en"><title>t</title>')).toMatch(/<head lang="en"><meta http-equiv/);
});
