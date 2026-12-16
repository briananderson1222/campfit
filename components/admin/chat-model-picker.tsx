'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { adminTheme } from './theme';

/** A catalog model id: `model@provider`, e.g. `glm-5.2@zai`. */
export type CustomChatModel = `${string}@${string}`;
export type ChatModelPickerValue = 'standard' | 'retry' | CustomChatModel;

/** One configured choice from GET /api/admin/chat/models. */
export type ChatModelOption = { id: CustomChatModel; label: string; provider: string };

type Catalog = { state: 'loading' | 'error' } | { state: 'ready'; models: ChatModelOption[] };

const CATALOG_URL = '/api/admin/chat/models';

export function isCustomChatModel(value: unknown): value is CustomChatModel {
  if (typeof value !== 'string') return false;
  const at = value.lastIndexOf('@');
  return at > 0 && at < value.length - 1;
}

export function isChatModelPickerValue(value: unknown): value is ChatModelPickerValue {
  return value === 'standard' || value === 'retry' || isCustomChatModel(value);
}

/** Keep only well-formed, distinct catalog entries; anything else is dropped. */
export function parseChatModelCatalog(data: unknown): ChatModelOption[] | null {
  const list = (data as { models?: unknown } | null)?.models;
  if (!Array.isArray(list)) return null;
  const seen = new Set<string>();
  const models: ChatModelOption[] = [];
  for (const entry of list) {
    const { id, label, provider } = (entry ?? {}) as Record<string, unknown>;
    if (!isCustomChatModel(id) || seen.has(id)) continue;
    if (typeof label !== 'string' || !label.trim() || typeof provider !== 'string' || !provider.trim()) continue;
    seen.add(id);
    models.push({ id, label: label.trim(), provider: provider.trim() });
  }
  return models;
}

/** `glm-5.2@zai` → `glm-5.2 (zai)`, for a selection the catalog does not list. */
function labelFromId(id: CustomChatModel) {
  const at = id.lastIndexOf('@');
  return `${id.slice(0, at)} (${id.slice(at + 1)})`;
}

/**
 * Compact per-request model choice for the chat header. The crawler default is
 * always offered; other models come from the server's configured catalog. A
 * selected model is never reset here: if the catalog is loading, fails, or no
 * longer lists it, it stays selected and is shown as-is.
 */
export function ChatModelPicker({
  value,
  onChange,
  disabled,
}: {
  value: ChatModelPickerValue;
  onChange: (value: ChatModelPickerValue) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const [catalog, setCatalog] = useState<Catalog>({ state: 'loading' });
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setCatalog({ state: 'loading' });
    try {
      const response = await fetch(CATALOG_URL, { cache: 'no-store', signal: controller.signal });
      const models = response.ok ? parseChatModelCatalog(await response.json()) : null;
      if (controller.signal.aborted) return;
      setCatalog(models ? { state: 'ready', models } : { state: 'error' });
    } catch {
      if (!controller.signal.aborted) setCatalog({ state: 'error' });
    }
  }, []);

  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);

  const models = catalog.state === 'ready' ? catalog.models : [];
  const labelCounts = new Map<string, number>();
  for (const model of models) labelCounts.set(model.label, (labelCounts.get(model.label) ?? 0) + 1);
  const optionLabel = (model: ChatModelOption) =>
    (labelCounts.get(model.label) ?? 0) > 1 ? `${model.label} (${model.provider})` : model.label;

  const listed = isCustomChatModel(value) ? models.find((model) => model.id === value) : undefined;
  // A custom selection the catalog does not (or cannot yet) confirm.
  const unlisted = isCustomChatModel(value) && !listed ? value : null;
  const unlistedLabel = unlisted
    ? `${labelFromId(unlisted)}${catalog.state === 'ready' ? ' – not available' : ''}`
    : '';

  const selectedLabel =
    value === 'standard' ? 'Crawler default' : value === 'retry' ? 'Crawler retry' : listed ? optionLabel(listed) : unlistedLabel;
  const note =
    catalog.state === 'error'
      ? 'Other models could not be loaded. Focus this list to try again.'
      : catalog.state === 'loading'
        ? 'Loading other models…'
        : unlisted
          ? 'The selected model is no longer offered. Choose another before sending.'
          : '';

  return (
    <div className="min-w-0 shrink">
      <label htmlFor={`${id}-select`} className="sr-only">
        Chat model
      </label>
      <select
        id={`${id}-select`}
        value={value}
        disabled={disabled}
        title={selectedLabel}
        aria-describedby={note ? `${id}-note` : undefined}
        aria-invalid={(catalog.state === 'ready' && !!unlisted) || undefined}
        onFocus={() => {
          if (catalog.state === 'error') void load();
        }}
        onChange={(event) => {
          const next = event.target.value;
          if (isChatModelPickerValue(next) && next !== value) onChange(next);
        }}
        className={cn(
          adminTheme.input,
          adminTheme.text,
          'block h-11 min-h-11 w-[min(42vw,166px)] max-w-full truncate rounded-lg py-0 pr-4 pl-2 text-xs disabled:cursor-not-allowed disabled:opacity-60',
        )}
      >
        <option value="standard">Crawler default</option>
        {value === 'retry' && <option value="retry">Crawler retry</option>}
        {unlisted && <option value={unlisted}>{unlistedLabel}</option>}
        {models.length > 0 && (
          <optgroup label="Other models">
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {optionLabel(model)}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {note && (
        <span id={`${id}-note`} className="sr-only" role={catalog.state === 'error' ? 'status' : undefined}>
          {note}
        </span>
      )}
    </div>
  );
}
