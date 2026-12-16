'use client';

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Loader2, PencilLine, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { adminTheme } from './theme';
import {
  CHAT_EDIT_FIELDS,
  CHAT_EDIT_LABELS,
  CHAT_EDIT_MAX,
  CHAT_EDIT_STATUSES,
  CHAT_EDIT_STATUS_LABELS,
  checkChatEditValue,
  displayChatEditValue,
  parseChatEdit,
  type ChatEditField,
  type ChatEditPreview,
} from '@/lib/admin/chat-edit';

const ENDPOINT = '/api/admin/chat/edit';
const GENERIC = 'Could not reach CampFit. Nothing was changed.';

export type ChatEditCardProps = {
  campId: string;
  /** The person's typed request. Empty opens the form with nothing chosen. */
  command: string;
  onClose: () => void;
  onSaved: () => void;
};

type Phase = 'form' | 'previewing' | 'preview' | 'saving' | 'saved';

function serverError(data: unknown, fallback: string): string {
  const error = (data as { error?: unknown } | null)?.error;
  return typeof error === 'string' && error.length > 0 && error.length <= 200 ? error : fallback;
}

function clip(text: string, max = 80) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * One field edit for one camp, asked for in the admin chat. The card reads
 * the typed request without a model, shows the stored and new value side by
 * side, and saves only after an explicit confirmation of that preview.
 */
export function ChatEditCard({ campId, command, onClose, onSaved }: ChatEditCardProps) {
  const id = useId();
  const parsed = useMemo(() => (command.trim() ? parseChatEdit(command) : null), [command]);
  const [field, setField] = useState<ChatEditField | ''>(parsed?.field ?? '');
  const [value, setValue] = useState(parsed?.value ?? '');
  const [phase, setPhase] = useState<Phase>('form');
  const [preview, setPreview] = useState<ChatEditPreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedName, setSavedName] = useState<string | null>(null);
  const busy = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    if (phase === 'preview') previewHeading.current?.focus();
  }, [phase]);

  const unread = command.trim() !== '' && !parsed;

  // Any change to what is being saved retires the preview.
  function reset() {
    setPreview(null);
    setConfirmed(false);
    setError(null);
    if (phase !== 'saved') setPhase('form');
  }

  async function post(body: object) {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    return { res, data };
  }

  async function requestPreview(event: FormEvent) {
    event.preventDefault();
    if (busy.current || !field) return;
    const checked = checkChatEditValue(field, value);
    if ('error' in checked) {
      setError(checked.error);
      return;
    }
    busy.current = true;
    setError(null);
    setPreview(null);
    setConfirmed(false);
    setPhase('previewing');
    try {
      const { res, data } = await post({ action: 'preview', campId, field, value: checked.value });
      const next = (data as { preview?: ChatEditPreview } | null)?.preview;
      if (!res.ok || !next || next.campId !== campId || next.field !== field) {
        setError(serverError(data, 'Could not preview this edit.'));
        setPhase('form');
        return;
      }
      setPreview(next);
      setPhase('preview');
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setError(GENERIC);
      setPhase('form');
    } finally {
      busy.current = false;
    }
  }

  async function save() {
    if (busy.current || !preview || !confirmed) return;
    busy.current = true;
    setError(null);
    setPhase('saving');
    try {
      const { res, data } = await post({
        action: 'commit',
        campId: preview.campId,
        field: preview.field,
        value: preview.proposed,
        currentHash: preview.currentHash,
        ticket: preview.ticket,
        confirmed: true,
      });
      if (!res.ok || (data as { ok?: unknown } | null)?.ok !== true) {
        // The ticket is spent or stale either way: start again from a fresh preview.
        setError(serverError(data, 'Could not save the edit. Nothing was changed.'));
        setPreview(null);
        setConfirmed(false);
        setPhase('form');
        return;
      }
      setSavedName(preview.campName);
      setPhase('saved');
      onSaved();
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setError('Could not confirm the save. Reload the listing to check before trying again.');
      setPreview(null);
      setConfirmed(false);
      setPhase('form');
    } finally {
      busy.current = false;
    }
  }

  const label = field ? CHAT_EDIT_LABELS[field] : 'Value';
  const working = phase === 'previewing' || phase === 'saving';
  const control = cn('block min-h-11 w-full rounded-xl', adminTheme.input);

  return (
    <section
      aria-labelledby={`${id}-title`}
      data-testid="chat-edit-card"
      className={cn('w-full min-w-0 max-w-full space-y-3 rounded-2xl p-3 text-sm [overflow-wrap:anywhere]', adminTheme.panel)}
    >
      <div className="flex items-start gap-2">
        <PencilLine aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-pine-500 admin-link" />
        <h3 id={`${id}-title`} className={cn('min-w-0 flex-1 font-semibold', adminTheme.textStrong)}>
          Edit one field
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close edit"
          className={cn('-m-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full', adminTheme.textMuted)}
        >
          <X aria-hidden className="h-4 w-4" />
        </button>
      </div>

      {phase === 'saved' ? (
        <div role="status" className="space-y-3">
          <p className={adminTheme.text}>
            Saved. The new value is live on <strong>{savedName}</strong> and is not reviewed yet.
          </p>
          <button type="button" onClick={onClose} className="btn-secondary min-h-11 w-full">
            Done
          </button>
        </div>
      ) : (
        <>
          {unread && (
            <p className={cn('text-xs', adminTheme.textMuted)} data-testid="chat-edit-unread">
              I couldn&apos;t read one safe edit from that message. Choose a field and enter the new value.
            </p>
          )}

          <form onSubmit={requestPreview} className="space-y-2.5" noValidate>
            <div className="space-y-1">
              <label htmlFor={`${id}-field`} className={cn('block text-xs font-medium', adminTheme.textMuted)}>
                Field
              </label>
              <select
                id={`${id}-field`}
                value={field}
                disabled={working}
                onChange={(e) => {
                  setField(e.target.value as ChatEditField | '');
                  setValue('');
                  reset();
                }}
                className={control}
              >
                <option value="">Choose a field</option>
                {CHAT_EDIT_FIELDS.map((f) => (
                  <option key={f} value={f}>
                    {CHAT_EDIT_LABELS[f]}
                  </option>
                ))}
              </select>
            </div>

            {field && (
              <div className="space-y-1">
                <label htmlFor={`${id}-value`} className={cn('block text-xs font-medium', adminTheme.textMuted)}>
                  New {label.toLowerCase()}
                </label>
                {field === 'registrationStatus' ? (
                  <select
                    id={`${id}-value`}
                    value={value}
                    disabled={working}
                    onChange={(e) => {
                      setValue(e.target.value);
                      reset();
                    }}
                    className={control}
                  >
                    <option value="">Choose a status</option>
                    {CHAT_EDIT_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {CHAT_EDIT_STATUS_LABELS[s]}
                      </option>
                    ))}
                  </select>
                ) : field === 'description' ? (
                  <textarea
                    id={`${id}-value`}
                    value={value}
                    rows={4}
                    maxLength={CHAT_EDIT_MAX.description}
                    disabled={working}
                    onChange={(e) => {
                      setValue(e.target.value);
                      reset();
                    }}
                    className={cn(control, 'resize-y')}
                  />
                ) : (
                  <input
                    id={`${id}-value`}
                    value={value}
                    type={field === 'websiteUrl' ? 'url' : 'text'}
                    inputMode={field === 'websiteUrl' ? 'url' : field === 'zip' ? 'numeric' : undefined}
                    autoComplete="off"
                    spellCheck={field === 'name' || field === 'address' ? undefined : false}
                    maxLength={CHAT_EDIT_MAX[field]}
                    disabled={working}
                    onChange={(e) => {
                      setValue(e.target.value);
                      reset();
                    }}
                    className={control}
                  />
                )}
              </div>
            )}

            {phase !== 'preview' && phase !== 'saving' && (
              <button type="submit" disabled={!field || !value.trim() || working} className="btn-secondary min-h-11 w-full">
                {phase === 'previewing' ? (
                  <>
                    <Loader2 aria-hidden className="h-4 w-4 motion-safe:animate-spin" /> Checking the listing…
                  </>
                ) : (
                  'Preview edit'
                )}
              </button>
            )}
          </form>

          {error && (
            <p
              role="alert"
              className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-100"
            >
              {error}
            </p>
          )}

          {preview && (phase === 'preview' || phase === 'saving') && (
            <div className={cn('space-y-2.5 rounded-xl p-3', adminTheme.surface)} data-testid="chat-edit-preview">
              <h4 ref={previewHeading} tabIndex={-1} className={cn('text-xs font-semibold uppercase tracking-wide outline-none', adminTheme.textMuted)}>
                Preview · nothing saved yet
              </h4>
              <dl className="space-y-2">
                <div>
                  <dt className={cn('text-xs', adminTheme.textMuted)}>Listing</dt>
                  <dd className={cn('font-semibold', adminTheme.textStrong)} data-testid="chat-edit-camp">{preview.campName}</dd>
                </div>
                <div>
                  <dt className={cn('text-xs', adminTheme.textMuted)}>Current {preview.label.toLowerCase()}</dt>
                  <dd className={cn('max-h-28 overflow-y-auto whitespace-pre-wrap', adminTheme.text)} data-testid="chat-edit-current">
                    {displayChatEditValue(preview.field, preview.current)}
                  </dd>
                </div>
                <div>
                  <dt className={cn('text-xs', adminTheme.textMuted)}>New {preview.label.toLowerCase()}</dt>
                  <dd className={cn('max-h-28 overflow-y-auto whitespace-pre-wrap font-medium', adminTheme.textStrong)} data-testid="chat-edit-proposed">
                    {displayChatEditValue(preview.field, preview.proposed)}
                  </dd>
                </div>
              </dl>
              <ul className={cn('list-disc space-y-1 pl-4 text-xs', adminTheme.textMuted)} data-testid="chat-edit-cautions">
                <li>
                  Saving changes the live listing now. The new value is not reviewed, so this field&apos;s verification is
                  withdrawn{preview.listingVerified ? ' and the listing may stop reading as verified' : ''}.
                </li>
                {preview.pendingReviews > 0 && (
                  <li>
                    {preview.pendingReviews === 1 ? '1 pending review also proposes' : `${preview.pendingReviews} pending reviews also propose`} a{' '}
                    {preview.label.toLowerCase()}. It may be out of date after this edit.
                  </li>
                )}
                <li>
                  If the listing changes before you save, preview again. This preview expires in {preview.expiresInMinutes} minutes.
                </li>
              </ul>
              <label className="flex min-h-11 cursor-pointer items-start gap-2.5 text-xs">
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={phase === 'saving'}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 accent-pine-600"
                />
                <span className={adminTheme.text}>
                  I checked that the {preview.label.toLowerCase()} of {preview.campName} should be “
                  {clip(displayChatEditValue(preview.field, preview.proposed))}”.
                </span>
              </label>
              <div className="flex flex-col gap-2">
                <button type="button" onClick={save} disabled={!confirmed || phase === 'saving'} className="btn-primary min-h-11 w-full">
                  {phase === 'saving' ? (
                    <>
                      <Loader2 aria-hidden className="h-4 w-4 motion-safe:animate-spin" /> Saving…
                    </>
                  ) : (
                    `Save ${preview.label.toLowerCase()}`
                  )}
                </button>
                <button type="button" onClick={reset} disabled={phase === 'saving'} className="btn-secondary min-h-11 w-full">
                  Change the value
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
