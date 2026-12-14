'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2, MessageCircle, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { adminTheme } from './theme';

type Message = {
  role: 'user' | 'assistant';
  content: string;
  relatedCamps?: { id: string; name: string }[];
};

type PendingConfirmation = {
  action: string;
  payload: Record<string, unknown>;
  label: string;
};

type AssistantResponse = {
  error?: string;
  reply?: string;
  relatedCamps?: Message['relatedCamps'];
  output?: { runId?: string };
  requiresConfirmation?: boolean;
  confirmation?: {
    action: string;
    payload?: Record<string, unknown>;
    label?: string;
  };
  contextChanged?: boolean;
};

const STARTERS = [
  'Show related camps',
  'What trust data is stale here?',
  'Summarize pending flags and attestations',
  'Trigger a recrawl for this record',
];

export function AdminCopilot({
  inline = false,
  entityType,
  entityId,
  onContextChanged,
}: {
  inline?: boolean;
  entityType: 'CAMP' | 'PROVIDER';
  entityId: string;
  onContextChanged?: () => Promise<void> | void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'assistant',
      content: 'Check related camps and flags, or request a change. You’ll confirm changes before they run.',
    },
  ]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingConfirmation, setPendingConfirmation] = useState<PendingConfirmation | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function sendMessage(message: string, confirm?: PendingConfirmation) {
    const trimmed = message.trim();
    if (!trimmed && !confirm) return;

    if (!confirm) {
      setMessages((current) => [...current, { role: 'user', content: trimmed }]);
      setInput('');
      setPendingConfirmation(null);
    }
    setBusy(true);
    setError(null);

    const payload = confirm
      ? { action: confirm.action, entityType, entityId, payload: confirm.payload, confirmed: true }
      : { action: 'chat_entity', entityType, entityId, payload: { message: trimmed } };

    const res = await fetch('/api/admin/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => null);
    const rawText = await res?.text().catch(() => '') ?? '';
    const data = rawText
      ? (() => {
          try {
            return JSON.parse(rawText) as AssistantResponse;
          } catch {
            return null;
          }
        })()
      : null;
    setBusy(false);

    if (!res?.ok || !data || data.error) {
      if (!confirm) setInput(trimmed);
      const errorMessage = typeof data?.error === 'string'
        ? data.error
        : 'Request failed. Try again.';
      setError(errorMessage);
      return;
    }

    if (confirm) {
      setPendingConfirmation(null);
      await onContextChanged?.();
      router.refresh();
      setMessages((current) => [
        ...current,
        {
          role: 'assistant',
          content: typeof data.reply === 'string'
            ? data.reply
            : typeof (data.output as { runId?: unknown } | undefined)?.runId === 'string'
              ? `Action started. Run id: ${(data.output as { runId: string }).runId}`
              : 'Action completed.',
        },
      ]);
      return;
    }

    if (data.requiresConfirmation) {
      setPendingConfirmation({
        action: data.confirmation?.action ?? '',
        payload: data.confirmation?.payload ?? {},
        label: data.confirmation?.label ?? 'Confirm action',
      });
    } else {
      setPendingConfirmation(null);
    }

    setMessages((current) => [
      ...current,
      { role: 'assistant', relatedCamps: data.relatedCamps, content: typeof data.reply === 'string' ? data.reply : 'I reviewed the current admin context.' },
    ]);

    if (data.contextChanged) {
      await onContextChanged?.();
      router.refresh();
    }
  }

  return (
    <>
      <div className={cn('flex flex-col items-end gap-3', inline ? 'mt-4' : 'fixed bottom-[calc(1.25rem+var(--safe-bottom))] right-[calc(1.25rem+var(--safe-right))] z-50')}>
        {open && (
          <div className={cn('w-[min(calc(100vw-2.5rem-var(--safe-left)-var(--safe-right)),420px)] max-h-[calc(100dvh-7rem-var(--safe-top)-var(--safe-bottom))] overflow-y-auto rounded-2xl shadow-2xl backdrop-blur', adminTheme.panel)}>
            <div className="flex items-center justify-between border-b border-cream-300/70 px-4 py-3">
              <h2 className={cn('text-sm font-semibold', adminTheme.textStrong)}>Record tools</h2>
              <div>
                <button
                  onClick={() => setOpen(false)}
                  className="rounded-full p-2 text-bark-400 transition-colors hover:bg-cream-100 hover:text-bark-600"
                  title="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="space-y-3 p-4">
              <div className={cn('max-h-[48vh] space-y-2 overflow-y-auto rounded-2xl p-3', adminTheme.surface)}>
                {messages.map((message, index) => (
                  <div
                    key={`${message.role}-${index}`}
                    className={cn(
                      'max-w-[92%] rounded-2xl px-3 py-2 text-sm',
                      message.role === 'assistant' ? 'admin-surface-raised shadow-sm' : 'ml-auto bg-pine-600 text-cream-50',
                    )}
                  >
                    <p className="whitespace-pre-wrap">{message.content}</p>
                    {message.relatedCamps?.map(camp => <Link className="block underline" key={camp.id} href={`/admin/camps/${camp.id}`}>{camp.name}</Link>)}
                  </div>
                ))}
                {busy && (
                  <div className={cn('flex items-center gap-2 text-sm', adminTheme.textMuted)}>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Thinking…
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {STARTERS.map((starter) => (
                  <button
                    key={starter}
                    onClick={() => sendMessage(starter)}
                    disabled={busy}
                    className={cn('rounded-full px-3 py-1.5 text-xs font-medium transition-colors hover:border-pine-300 hover:text-pine-600', adminTheme.chip)}
                  >
                    {starter}
                  </button>
                ))}
              </div>

              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                rows={3}
                aria-label="Record request" disabled={busy}
                placeholder="Add flag because the registration link is broken"
                className={cn('w-full rounded-2xl', adminTheme.input)}
              />

              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => sendMessage(input)}
                  disabled={busy || !input.trim()}
                  className="btn-secondary"
                >
                  Send
                </button>
                {pendingConfirmation && (
                  <button
                    onClick={() => sendMessage('', pendingConfirmation)}
                    disabled={busy}
                    className="rounded-lg bg-pine-600 px-3 py-2 text-sm font-semibold text-cream-50 transition-colors hover:bg-pine-700"
                  >
                    {pendingConfirmation.label}
                  </button>
                )}
              </div>

              {pendingConfirmation && (
                <button className="text-xs underline" disabled={busy} onClick={() => setPendingConfirmation(null)}>Cancel request</button>
              )}
              {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            </div>
          </div>
        )}

        <button
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          className={cn(
            'flex items-center gap-2 rounded-full px-4 py-3 text-sm font-semibold shadow-lg transition-colors',
            open ? 'bg-bark-700 text-cream-50' : 'bg-pine-600 text-cream-50 hover:bg-pine-700',
          )}
        >
          <MessageCircle className="h-4 w-4" />
          {open ? 'Hide tools' : 'Record tools'}
        </button>
      </div>
    </>
  );
}
