// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MAX_EVIDENCE_CHARS } from '@/lib/admin/screenshot';

type Deferred = { resolve: (text: string) => void; reject: (error: unknown) => void; cancel: ReturnType<typeof vi.fn> };
const ocr = vi.hoisted(() => ({
  jobs: [] as Deferred[],
  checkProblem: null as string | null,
  progress: null as null | ((p: { stage: 'loading' | 'reading'; progress: number }) => void),
}));

vi.mock('@/lib/admin/screenshot-ocr', () => {
  class ScreenshotProblem extends Error {}
  class OcrCancelled extends Error {}
  return {
    ScreenshotProblem,
    OcrCancelled,
    checkScreenshot: async (file: File) => {
      if (ocr.checkProblem) throw new ScreenshotProblem(ocr.checkProblem);
      return { type: 'image/png', width: 1170, height: 2532, file };
    },
    readScreenshotText: (_: unknown, onProgress: typeof ocr.progress) => {
      ocr.progress = onProgress;
      let resolve!: Deferred['resolve'];
      let reject!: Deferred['reject'];
      const result = new Promise<string>((res, rej) => { resolve = res; reject = rej; });
      const job: Deferred = { resolve, reject, cancel: vi.fn(() => reject(new OcrCancelled())) };
      ocr.jobs.push(job);
      return { result, cancel: job.cancel };
    },
  };
});

const { EvidenceInput } = await import('@/components/admin/evidence-input');

beforeEach(() => {
  ocr.jobs = [];
  ocr.checkProblem = null;
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:preview-${++n}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

const textBox = () => screen.getByRole('textbox', { name: 'Provider text to extract' });
const extract = () => screen.getByRole('button', { name: 'Extract' });
const fileInput = (container: HTMLElement) => container.querySelector('input[type=file]') as HTMLInputElement;
const png = (name = 'camp.png') => new File([new Uint8Array([1, 2, 3])], name, { type: 'image/png' });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

it('sends trimmed reviewed text only when Extract is pressed', () => {
  const onExtract = vi.fn();
  render(<EvidenceInput onExtract={onExtract} busy={false} />);
  expect(screen.getByText(/remove names, emails, phone numbers and other private details/)).toBeTruthy();
  expect(extract()).toHaveProperty('disabled', true);

  fireEvent.change(textBox(), { target: { value: '  Week 1: June 9-13, ages 6-9, $350  ' } });
  expect(onExtract).not.toHaveBeenCalled();
  expect(screen.getByText(`${'Week 1: June 9-13, ages 6-9, $350'.length} / 12,000 characters`)).toBeTruthy();
  fireEvent.click(extract());
  expect(onExtract).toHaveBeenCalledWith('Week 1: June 9-13, ages 6-9, $350');
});

it('requires 1 to 12,000 characters and blocks Extract while busy', () => {
  const onExtract = vi.fn();
  const { rerender } = render(<EvidenceInput onExtract={onExtract} busy={false} />);
  fireEvent.change(textBox(), { target: { value: '   ' } });
  expect(extract()).toHaveProperty('disabled', true);

  fireEvent.change(textBox(), { target: { value: 'a'.repeat(MAX_EVIDENCE_CHARS + 1) } });
  expect(extract()).toHaveProperty('disabled', true);
  expect(textBox().getAttribute('aria-invalid')).toBe('true');
  expect(screen.getByText(/Shorten the text by 1 characters/)).toBeTruthy();

  fireEvent.change(textBox(), { target: { value: 'a'.repeat(MAX_EVIDENCE_CHARS) } });
  expect(extract()).toHaveProperty('disabled', false);

  rerender(<EvidenceInput onExtract={onExtract} busy />);
  const working = screen.getByRole('button', { name: /Extracting/ });
  expect(working).toHaveProperty('disabled', true);
  fireEvent.click(working);
  expect(onExtract).not.toHaveBeenCalled();
});

it('reads a chosen screenshot into editable text with a local preview', async () => {
  const onExtract = vi.fn();
  const { container } = render(<EvidenceInput onExtract={onExtract} busy={false} />);
  fireEvent.change(fileInput(container), { target: { files: [png()] } });
  await flush();

  expect(screen.getByRole('img', { name: 'Screenshot preview: camp.png' }).getAttribute('src')).toBe('blob:preview-1');
  expect(screen.getByText('Preparing text reader…')).toBeTruthy();
  act(() => ocr.progress?.({ stage: 'reading', progress: 0.42 }));
  expect(screen.getByText('Reading text… 42%')).toBeTruthy();
  expect(extract()).toHaveProperty('disabled', true);

  await act(async () => ocr.jobs[0].resolve('Spring Break Camp\nMarch 23-27'));
  expect((textBox() as HTMLTextAreaElement).value).toBe('Spring Break Camp\nMarch 23-27');
  expect(screen.getByText(/correct any mistakes before extracting/)).toBeTruthy();
  expect(onExtract).not.toHaveBeenCalled();

  fireEvent.change(textBox(), { target: { value: 'Spring Break Camp\nMarch 23-27, 2026' } });
  fireEvent.click(extract());
  expect(onExtract).toHaveBeenCalledWith('Spring Break Camp\nMarch 23-27, 2026');
});

it('keeps typed text and appends screenshot text', async () => {
  const { container } = render(<EvidenceInput onExtract={() => {}} busy={false} />);
  fireEvent.change(textBox(), { target: { value: 'From the email:' } });
  fireEvent.change(fileInput(container), { target: { files: [png()] } });
  await flush();
  await act(async () => ocr.jobs[0].resolve('Ages 5-8'));
  expect((textBox() as HTMLTextAreaElement).value).toBe('From the email:\n\nAges 5-8');
});

it('cancels reading and ignores results from replaced screenshots', async () => {
  const { container } = render(<EvidenceInput onExtract={() => {}} busy={false} />);
  fireEvent.change(fileInput(container), { target: { files: [png('first.png')] } });
  await flush();
  fireEvent.change(fileInput(container), { target: { files: [png('second.png')] } });
  await flush();
  expect(ocr.jobs[0].cancel).toHaveBeenCalled();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview-1');

  await act(async () => ocr.jobs[0].resolve('stale text'));
  expect((textBox() as HTMLTextAreaElement).value).toBe('');

  fireEvent.click(screen.getByRole('button', { name: 'Cancel reading' }));
  expect(ocr.jobs[1].cancel).toHaveBeenCalled();
  await flush();
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.getByText(/Reading cancelled/)).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('clears text, screenshot and pending reading', async () => {
  const { container, unmount } = render(<EvidenceInput onExtract={() => {}} busy={false} />);
  fireEvent.change(textBox(), { target: { value: 'something' } });
  fireEvent.change(fileInput(container), { target: { files: [png()] } });
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
  expect(ocr.jobs[0].cancel).toHaveBeenCalled();
  expect((textBox() as HTMLTextAreaElement).value).toBe('');
  expect(screen.queryByRole('img')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Choose screenshot' }));

  fireEvent.change(fileInput(container), { target: { files: [png()] } });
  await flush();
  unmount();
  expect(ocr.jobs[1].cancel).toHaveBeenCalled();
});

it('takes pasted screenshots but leaves text pastes to the text box', async () => {
  render(<EvidenceInput onExtract={() => {}} busy={false} />);
  const file = png('');
  fireEvent.paste(textBox(), { clipboardData: { files: [file], items: [], getData: () => '' } });
  await flush();
  expect(screen.getByRole('img', { name: 'Screenshot preview: Pasted screenshot' })).toBeTruthy();

  fireEvent.paste(textBox(), { clipboardData: { files: [png()], items: [], getData: () => 'copied text' } });
  await flush();
  expect(ocr.jobs).toHaveLength(1);

  fireEvent.paste(textBox(), { clipboardData: { files: [new File(['x'], 'a.gif', { type: 'image/gif' })], items: [], getData: () => '' } });
  expect(screen.getByRole('alert').textContent).toMatch(/PNG, JPEG or WebP/);
});

it('shows screenshot problems without a preview or upload', async () => {
  ocr.checkProblem = 'This screenshot is too large to read (20,000 × 100). Crop it, or split it into smaller screenshots.';
  const { container } = render(<EvidenceInput onExtract={() => {}} busy={false} />);
  fireEvent.change(fileInput(container), { target: { files: [png()] } });
  await flush();
  expect(screen.getByRole('alert').textContent).toMatch(/too large to read/);
  expect(screen.queryByRole('img')).toBeNull();
  expect(ocr.jobs).toHaveLength(0);
});

it('reports OCR failures and reminds about contact details', async () => {
  const { container } = render(<EvidenceInput onExtract={() => {}} busy={false} />);
  fireEvent.change(fileInput(container), { target: { files: [png()] } });
  await flush();
  const { ScreenshotProblem } = await import('@/lib/admin/screenshot-ocr');
  await act(async () => ocr.jobs[0].reject(new ScreenshotProblem('Text could not be read from this screenshot.')));
  expect(screen.getByRole('alert').textContent).toMatch(/could not be read/);

  fireEvent.change(textBox(), { target: { value: 'Questions? jo@example.com or 303-555-0142' } });
  expect(screen.getByText(/Contains 1 email address and 1 phone number/)).toBeTruthy();
});

it('reads each new pasted file once and keeps typed text', async () => {
  const first = png('pasted.png');
  const { rerender } = render(<EvidenceInput onExtract={() => {}} busy={false} />);
  fireEvent.change(textBox(), { target: { value: 'What the provider said:' } });

  rerender(<EvidenceInput onExtract={() => {}} busy={false} pastedFile={first} />);
  await flush();
  expect(screen.getByRole('img', { name: 'Screenshot preview: pasted.png' })).toBeTruthy();
  expect(ocr.jobs).toHaveLength(1);

  // Re-rendering with the same File instance does not read it again.
  rerender(<EvidenceInput onExtract={() => {}} busy />);
  rerender(<EvidenceInput onExtract={() => {}} busy={false} pastedFile={first} />);
  await flush();
  expect(ocr.jobs).toHaveLength(1);

  await act(async () => ocr.jobs[0].resolve('Ages 7-12'));
  expect((textBox() as HTMLTextAreaElement).value).toBe('What the provider said:\n\nAges 7-12');

  // Removing the screenshot does not bring the same instance back.
  fireEvent.click(screen.getByRole('button', { name: /Remove screenshot/ }));
  rerender(<EvidenceInput onExtract={() => {}} busy={false} pastedFile={first} />);
  await flush();
  expect(ocr.jobs).toHaveLength(1);

  // A new instance is a new paste.
  rerender(<EvidenceInput onExtract={() => {}} busy={false} pastedFile={png('again.png')} />);
  await flush();
  expect(ocr.jobs).toHaveLength(2);
  expect(screen.getByRole('img', { name: 'Screenshot preview: again.png' })).toBeTruthy();
});

it('never extracts a pasted file on its own and validates it like a chosen one', async () => {
  const onExtract = vi.fn();
  ocr.checkProblem = 'Choose a PNG, JPEG or WebP screenshot.';
  render(<EvidenceInput onExtract={onExtract} busy={false} pastedFile={png()} />);
  await flush();
  expect(screen.getByRole('alert').textContent).toMatch(/PNG, JPEG or WebP/);
  expect(screen.queryByRole('img')).toBeNull();
  expect(ocr.jobs).toHaveLength(0);
  expect(onExtract).not.toHaveBeenCalled();
});

it('reads a pasted file again after a dev-mode remount cancels the first read', async () => {
  const { StrictMode } = await import('react');
  render(<StrictMode><EvidenceInput onExtract={() => {}} busy={false} pastedFile={png()} /></StrictMode>);
  await flush();
  const live = ocr.jobs.filter((job) => !job.cancel.mock.calls.length);
  expect(live).toHaveLength(1);
  await act(async () => live[0].resolve('June 9-13'));
  expect((textBox() as HTMLTextAreaElement).value).toBe('June 9-13');
});

it('does not read a paste twice when the parent passes the same file on', async () => {
  const file = png();
  const { rerender } = render(<EvidenceInput onExtract={() => {}} busy={false} />);
  fireEvent.paste(textBox(), { clipboardData: { files: [file], items: [], getData: () => '' } });
  rerender(<EvidenceInput onExtract={() => {}} busy={false} pastedFile={file} />);
  await flush();
  expect(ocr.jobs).toHaveLength(1);
});

it('shows an editable question only when the parent provides it', () => {
  const onExtract = vi.fn();
  const onInstructionChange = vi.fn();
  const { rerender } = render(<EvidenceInput onExtract={onExtract} busy={false} />);
  expect(screen.queryByRole('textbox', { name: 'What should I look for?' })).toBeNull();

  rerender(<EvidenceInput onExtract={onExtract} busy={false} instruction="" onInstructionChange={onInstructionChange} />);
  const question = screen.getByRole('textbox', { name: 'What should I look for?' });
  expect(question.getAttribute('maxlength')).toBe('500');
  expect(screen.getByText('0 / 500 characters')).toBeTruthy();

  fireEvent.change(question, { target: { value: 'Are the July prices current?' } });
  expect(onInstructionChange).toHaveBeenLastCalledWith('Are the July prices current?');
  fireEvent.change(question, { target: { value: 'x'.repeat(600) } });
  expect(onInstructionChange).toHaveBeenLastCalledWith('x'.repeat(500));

  rerender(<EvidenceInput onExtract={onExtract} busy={false} instruction="Are the July prices current?" onInstructionChange={onInstructionChange} />);
  fireEvent.change(textBox(), { target: { value: 'July: $410/week' } });
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
  expect(onInstructionChange).toHaveBeenCalledTimes(2);

  fireEvent.change(textBox(), { target: { value: 'July: $410/week' } });
  fireEvent.click(extract());
  expect(onExtract).toHaveBeenCalledWith('July: $410/week');

  rerender(<EvidenceInput onExtract={onExtract} busy={false} instruction={'y'.repeat(501)} onInstructionChange={onInstructionChange} />);
  expect(extract()).toHaveProperty('disabled', true);
  expect(screen.getByText(/shorten the question by 1 characters/)).toBeTruthy();
});
