'use client';

import { useCallback, useEffect, useId, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { ImageUp, Loader2, X } from 'lucide-react';
import { INVESTIGATE_INSTRUCTION_MAX } from '@/lib/admin/investigate-types';
import { cn } from '@/lib/utils';
import {
  evidenceTextProblem,
  formatBytes,
  MAX_EVIDENCE_CHARS,
  MAX_SCREENSHOT_BYTES,
  privateDetailCounts,
  SCREENSHOT_TYPES,
} from '@/lib/admin/screenshot';
import {
  checkScreenshot,
  OcrCancelled,
  readScreenshotText,
  ScreenshotProblem,
  type CheckedScreenshot,
  type OcrJob,
  type OcrProgress,
} from '@/lib/admin/screenshot-ocr';
import { adminTheme } from './theme';

type Preview = { url: string; name: string; size: number; width: number; height: number };
type Reading = { stage: OcrProgress['stage']; percent: number };

const primaryButton =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-pine-600 px-4 py-2 text-sm font-semibold text-cream-50 transition-colors hover:bg-pine-700 disabled:cursor-not-allowed disabled:opacity-60';
const quietButton =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors hover:border-pine-300 disabled:cursor-not-allowed disabled:opacity-60';

/** Longest question a reviewer can attach to provider evidence. */
export const MAX_EVIDENCE_INSTRUCTION_CHARS = INVESTIGATE_INSTRUCTION_MAX;

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * Provider evidence for the investigation chat: paste text, or add a
 * screenshot that is read on this device (English OCR, nothing uploaded).
 * The reviewer corrects the text, and only text sent with Extract leaves the
 * page, through `onExtract`.
 *
 * `pastedFile` hands in a screenshot the parent caught (for example pasted
 * into a chat composer). Each new File instance is read once, the same way as
 * a chosen screenshot, and its text is appended to anything already typed.
 *
 * `instruction` with `onInstructionChange` shows an editable “What should I
 * look for?” question. The parent owns it and reads it when `onExtract` fires;
 * Extract and Clear leave it alone.
 */
export function EvidenceInput({
  onExtract,
  busy,
  pastedFile,
  instruction,
  onInstructionChange,
}: {
  onExtract: (text: string) => void;
  busy: boolean;
  pastedFile?: File;
  instruction?: string;
  onInstructionChange?: (value: string) => void;
}) {
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const chooseButton = useRef<HTMLButtonElement>(null);
  const job = useRef<OcrJob | null>(null);
  // Bumped whenever a screenshot is replaced, cleared or unmounted, so late
  // checks or OCR results from an earlier screenshot are ignored.
  const generation = useRef(0);
  // The last screenshot taken (pasted by the parent, or pasted, dropped or
  // chosen here), so the same File instance is never read twice.
  const lastTaken = useRef<File | null>(null);
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const stopReading = useCallback(() => {
    generation.current += 1;
    job.current?.cancel();
    job.current = null;
    setReading(null);
    setChecking(false);
  }, []);

  // Revoke each preview URL once it is replaced or the component unmounts.
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview.url);
  }, [preview]);

  useEffect(() => () => {
    generation.current += 1;
    job.current?.cancel();
    job.current = null;
    // The read was cancelled, so a dev-mode remount may take the file again.
    lastTaken.current = null;
  }, []);

  const takeScreenshot = useCallback(async (file: File) => {
    stopReading();
    const run = generation.current;
    setProblem(null);
    setNotice(null);
    setPreview(null);
    setChecking(true);
    let checked: CheckedScreenshot;
    try {
      checked = await checkScreenshot(file);
    } catch (error) {
      if (run !== generation.current) return;
      setChecking(false);
      setProblem(error instanceof ScreenshotProblem ? error.message : 'This screenshot could not be opened.');
      return;
    }
    if (run !== generation.current) return;
    setChecking(false);
    setPreview({ url: URL.createObjectURL(file), name: file.name || 'Pasted screenshot', size: file.size, width: checked.width, height: checked.height });
    setReading({ stage: 'loading', percent: 0 });
    const current = readScreenshotText(checked, (progress) => {
      if (run !== generation.current) return;
      setReading({ stage: progress.stage, percent: Math.round(progress.progress * 100) });
    });
    job.current = current;
    try {
      const found = await current.result;
      if (run !== generation.current) return;
      if (!found) {
        setNotice('No text was found in this screenshot. Type or paste the provider text instead.');
      } else {
        setText((existing) => (existing.trim() ? `${existing.trimEnd()}\n\n${found}` : found));
        setNotice('Text read from the screenshot. Check it against the image and correct any mistakes before extracting.');
      }
    } catch (error) {
      if (run !== generation.current || error instanceof OcrCancelled) return;
      setProblem(error instanceof ScreenshotProblem ? error.message : 'Text could not be read from this screenshot.');
    } finally {
      if (run === generation.current) {
        job.current = null;
        setReading(null);
      }
    }
  }, [stopReading]);

  // Read each new pasted File instance once, however often it is re-passed.
  useEffect(() => {
    if (!pastedFile || pastedFile === lastTaken.current) return;
    lastTaken.current = pastedFile;
    void takeScreenshot(pastedFile);
  }, [pastedFile, takeScreenshot]);

  function takeLocal(file: File) {
    lastTaken.current = file;
    void takeScreenshot(file);
  }

  function cancelReading() {
    stopReading();
    setNotice('Reading cancelled. You can still type or paste the provider text.');
  }

  function removeScreenshot() {
    stopReading();
    setPreview(null);
    setProblem(null);
    setNotice(null);
    if (fileInput.current) fileInput.current.value = '';
    chooseButton.current?.focus();
  }

  function clearAll() {
    removeScreenshot();
    setText('');
  }

  function imageFrom(items: DataTransferItemList | null, files: FileList | null): File | null | 'unsupported' {
    const list = files && files.length ? Array.from(files) : Array.from(items ?? []).filter((item) => item.kind === 'file').map((item) => item.getAsFile()).filter((file): file is File => !!file);
    if (!list.length) return null;
    return list.find((file) => (SCREENSHOT_TYPES as readonly string[]).includes(file.type)) ?? 'unsupported';
  }

  function onPaste(event: ClipboardEvent<HTMLElement>) {
    // Office apps and browsers put a picture next to copied text; text wins.
    if (event.clipboardData.getData('text/plain').trim()) return;
    const file = imageFrom(event.clipboardData.items, event.clipboardData.files);
    if (!file) return; // plain text paste goes to the textarea as usual
    event.preventDefault();
    if (file === 'unsupported') setProblem('Paste a PNG, JPEG or WebP screenshot, or paste text.');
    else takeLocal(file);
  }

  function onDrop(event: DragEvent<HTMLElement>) {
    setDragging(false);
    const file = imageFrom(event.dataTransfer.items, event.dataTransfer.files);
    if (!file) return;
    event.preventDefault();
    if (file === 'unsupported') setProblem('Drop a PNG, JPEG or WebP screenshot.');
    else takeLocal(file);
  }

  const trimmedLength = text.trim().length;
  const textProblem = evidenceTextProblem(text);
  const over = trimmedLength > MAX_EVIDENCE_CHARS;
  const working = checking || !!reading;
  const { emails, phones } = privateDetailCounts(text);
  const asksQuestion = instruction !== undefined && !!onInstructionChange;
  const instructionLength = instruction?.length ?? 0;
  const instructionOver = instructionLength > MAX_EVIDENCE_INSTRUCTION_CHARS;
  const canExtract = !busy && !working && !textProblem && !(asksQuestion && instructionOver);
  const contactParts = [emails ? plural(emails, 'email address', 'email addresses') : '', phones ? plural(phones, 'phone number', 'phone numbers') : ''].filter(Boolean);

  return (
    <section
      aria-labelledby={`${id}-title`}
      onPaste={onPaste}
      onDragOver={(event) => {
        if (Array.from(event.dataTransfer.types).includes('Files')) {
          event.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={onDrop}
      className={cn('min-w-0 space-y-3 rounded-2xl p-3 sm:p-4', adminTheme.surface, dragging && 'border-pine-400 ring-2 ring-pine-300/50')}
    >
      <div className="space-y-1">
        <h3 id={`${id}-title`} className={cn('text-sm font-semibold', adminTheme.textStrong)}>Provider evidence</h3>
        <p id={`${id}-privacy`} className={cn('text-xs leading-relaxed', adminTheme.textMuted)}>
          Paste the provider’s text, or add a screenshot to read it on this device. Screenshots are not uploaded. Only the text you extract is sent to the crawler model, so remove names, emails, phone numbers and other private details first.
        </p>
      </div>

      {asksQuestion && (
        <div className="space-y-1">
          <label htmlFor={`${id}-instruction`} className={cn('block text-sm font-medium', adminTheme.textStrong)}>
            What should I look for?
          </label>
          <textarea
            id={`${id}-instruction`}
            value={instruction}
            onChange={(event) => onInstructionChange(event.target.value.slice(0, MAX_EVIDENCE_INSTRUCTION_CHARS))}
            rows={2}
            maxLength={MAX_EVIDENCE_INSTRUCTION_CHARS}
            spellCheck
            aria-invalid={instructionOver || undefined}
            aria-describedby={`${id}-instruction-count`}
            placeholder="For example: are the summer dates and prices current?"
            className={cn('block min-h-16 w-full resize-y rounded-xl', adminTheme.input, instructionOver && 'border-red-500')}
          />
          <p
            id={`${id}-instruction-count`}
            className={cn('text-xs tabular-nums', instructionOver ? 'font-medium text-red-700 dark:text-red-300' : adminTheme.textMuted)}
          >
            {instructionLength.toLocaleString('en-US')} / {MAX_EVIDENCE_INSTRUCTION_CHARS} characters
            {instructionOver && ` — shorten the question by ${(instructionLength - MAX_EVIDENCE_INSTRUCTION_CHARS).toLocaleString('en-US')} characters`}
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={fileInput}
          id={`${id}-file`}
          type="file"
          accept={SCREENSHOT_TYPES.join(',')}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            const file = event.target.files?.[0];
            // Reset so choosing the same file again still fires a change.
            event.target.value = '';
            if (file) takeLocal(file);
          }}
        />
        <button
          ref={chooseButton}
          type="button"
          onClick={() => fileInput.current?.click()}
          disabled={checking}
          aria-describedby={`${id}-file-hint`}
          className={cn(quietButton, adminTheme.chip)}
        >
          <ImageUp aria-hidden="true" className="h-4 w-4" />
          {preview ? 'Choose another screenshot' : 'Choose screenshot'}
        </button>
        <span id={`${id}-file-hint`} className={cn('text-xs', adminTheme.textMuted)}>
          or paste or drop one here. PNG, JPEG or WebP, up to {formatBytes(MAX_SCREENSHOT_BYTES)}.
        </span>
      </div>

      {checking && (
        <p role="status" className={cn('flex items-center gap-2 text-sm', adminTheme.textMuted)}>
          <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> Checking screenshot…
        </p>
      )}

      {preview && (
        <figure className={cn('space-y-2 rounded-xl p-2', adminTheme.panel)}>
          {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview, never optimised or uploaded */}
          <img
            src={preview.url}
            alt={`Screenshot preview: ${preview.name}`}
            className="max-h-72 w-full rounded-lg object-contain"
          />
          <figcaption className="flex flex-wrap items-center justify-between gap-2">
            <span className={cn('min-w-0 break-all text-xs', adminTheme.textMuted)}>
              {preview.name} · {formatBytes(preview.size)} · {preview.width} × {preview.height}
            </span>
            <button type="button" onClick={removeScreenshot} className={cn(quietButton, adminTheme.chip, 'min-h-9 px-2 py-1 text-xs')}>
              <X aria-hidden="true" className="h-3.5 w-3.5" /> Remove screenshot
            </button>
          </figcaption>
        </figure>
      )}

      {reading && (
        <div role="status" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={cn('flex items-center gap-2 text-sm', adminTheme.text)}>
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
              {reading.stage === 'loading' ? 'Preparing text reader…' : `Reading text… ${reading.percent}%`}
            </span>
            <button type="button" onClick={cancelReading} className={cn(quietButton, adminTheme.chip, 'min-h-9 px-3 py-1 text-xs')}>
              Cancel reading
            </button>
          </div>
          <progress
            className="h-2 w-full accent-pine-600"
            aria-label="Screenshot reading progress"
            max={100}
            value={reading.stage === 'reading' ? reading.percent : undefined}
          />
        </div>
      )}

      <div className="space-y-1">
        <label htmlFor={`${id}-text`} className={cn('block text-sm font-medium', adminTheme.textStrong)}>
          Provider text to extract
        </label>
        <textarea
          id={`${id}-text`}
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={8}
          spellCheck
          aria-invalid={over || undefined}
          aria-describedby={`${id}-count ${id}-privacy${contactParts.length ? ` ${id}-contacts` : ''}`}
          placeholder="Paste the provider’s dates, prices, ages and session details"
          className={cn('block min-h-40 w-full resize-y rounded-xl', adminTheme.input, over && 'border-red-500')}
        />
        <p
          id={`${id}-count`}
          className={cn('text-xs tabular-nums', over ? 'font-medium text-red-700 dark:text-red-300' : adminTheme.textMuted)}
        >
          {trimmedLength.toLocaleString('en-US')} / {MAX_EVIDENCE_CHARS.toLocaleString('en-US')} characters
          {over && ` — ${textProblem}`}
        </p>
        {contactParts.length > 0 && (
          <p id={`${id}-contacts`} className="text-xs text-amber-800 dark:text-amber-200">
            Contains {contactParts.join(' and ')}. Keep the provider’s public contact details; remove anything personal.
          </p>
        )}
      </div>

      <div aria-live="polite" className="text-sm">
        {notice && <p className={adminTheme.textMuted}>{notice}</p>}
      </div>
      {problem && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">{problem}</p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => canExtract && onExtract(text.trim())} disabled={!canExtract} className={primaryButton}>
          {busy && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}
          {busy ? 'Extracting…' : 'Extract'}
        </button>
        <button type="button" onClick={clearAll} disabled={!text && !preview && !problem && !working} className={cn(quietButton, adminTheme.chip)}>
          Clear
        </button>
        {working && <span className={cn('text-xs', adminTheme.textMuted)}>Extract is available when reading finishes.</span>}
      </div>
    </section>
  );
}
