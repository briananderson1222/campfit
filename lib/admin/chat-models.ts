/**
 * chat-models.ts — the crawler models staff may pick for one admin chat
 * request (operations chat, website read, question, screenshot text).
 *
 * The catalog is read live from the same Datum registry the crawler uses
 * (`loadConfig(crawlConfig())`) and offers only:
 *
 *  - `anthropic-compatible` providers, because chat runs the model through
 *    Relay's Anthropic runtime and never a CLI runtime;
 *  - providers whose key is obtainable right now (checked without reading it);
 *  - models listed for that provider, as `<model>@<provider>`. A request may
 *    name exactly one of these ids. Never a role name, a bare model, or a
 *    model the provider does not list: Datum resolves any `x@provider` it is
 *    handed, so the allowlist here is the only gate.
 *
 * Operator overrides narrow the catalog rather than being bypassed:
 *
 *  - `TRAVERSE_RUNTIME_PROFILES` with no `anthropic` profile means the crawler
 *    only runs CLI runtimes, so no model is offered.
 *  - An `anthropic` profile's model, `TRAVERSE_MODEL` or `ANTHROPIC_BASE_URL`
 *    pins the crawler to the Datum role's provider (`TRAVERSE_ROLE`, else
 *    `extraction-default`). Only that provider is offered, only the pinned
 *    model when one is set. `ANTHROPIC_BASE_URL` is applied only to that
 *    provider, as the crawler does, so no key is ever sent to another
 *    provider's endpoint.
 *
 * Each provider's key goes only to its own base URL (or Datum's own
 * `DATUM_BASEURL_<PROVIDER>` override for it). A choice that was valid when
 * the picker loaded but is not now is refused; it never falls back to a
 * different, possibly more expensive model.
 */
import { defaultSecretRunner, describeAuth, loadConfig, resolve, resolveRef, type DatumConfig } from '@kontourai/datum';
import { parseModelRuntimeProfile } from '@kontourai/relay/runtime-profile';
import { crawlConfig } from '@/lib/ingestion/crawl-config';
import { resolveCrawlerApiModel, type ResolvedCrawlerApiModel } from '@/lib/ingestion/resolve-extraction-provider';

export type ChatModelRef = `${string}@${string}`;
export type ChatModelChoice = 'standard' | 'retry' | ChatModelRef;

export type ChatModelOption = {
  /** `<model>@<provider>`, the only value a request may send back. */
  id: ChatModelRef;
  label: string;
  provider: string;
};

export type ChatModelsResponse = { models: ChatModelOption[] };

/** Longest model id a request may carry. */
export const CHAT_MODEL_ID_MAX = 160;

const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/+~[\]-]{0,94}$/;
const PROVIDER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Thrown by `resolveChatApiModel` when a custom choice is not in the current catalog. */
export class ChatModelUnavailableError extends Error {
  constructor() {
    super('That model is not available. Choose another.');
    this.name = 'ChatModelUnavailableError';
  }
}

type Scope = { provider?: string; model?: string; baseUrl?: string };
type Entry = ChatModelOption & { model: string };
type Catalog = { config: DatumConfig; scope: Scope; entries: Entry[] };

/**
 * What the operator's crawler overrides allow. Null when the crawler only
 * runs CLI runtimes. Throws on a malformed profile list or a broken role,
 * which callers treat as "nothing available".
 */
function overrideScope(config: DatumConfig): Scope | null {
  const profiles = (process.env.TRAVERSE_RUNTIME_PROFILES || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => parseModelRuntimeProfile(value));
  const api = profiles.find((spec) => spec.profile === 'anthropic');
  if (profiles.length && !api) return null;
  // With profiles configured, the API profile's model is what the crawler
  // calls, ahead of TRAVERSE_MODEL (see resolve-extraction-provider.ts).
  const model = api ? api.model : process.env.TRAVERSE_MODEL || undefined;
  const baseUrl = process.env.ANTHROPIC_BASE_URL || undefined;
  if (!profiles.length && !model && !baseUrl) return {};
  const role = resolveRef(process.env.TRAVERSE_ROLE || 'extraction-default', { config });
  return { provider: role.provider, ...(model ? { model } : {}), ...(baseUrl ? { baseUrl } : {}) };
}

function readCatalog(): Catalog {
  const { config } = loadConfig(crawlConfig());
  const scope = overrideScope(config);
  if (!scope) return { config, scope: {}, entries: [] };
  const entries: Entry[] = [];
  const seen = new Set<string>();
  for (const [provider, settings] of Object.entries(config.providers ?? {})) {
    if (settings.kind !== 'anthropic-compatible' || !PROVIDER.test(provider)) continue;
    if (scope.provider !== undefined && provider !== scope.provider) continue;
    if (!describeAuth(settings.auth, process.env, defaultSecretRunner).available) continue;
    for (const model of settings.models) {
      if (typeof model !== 'string' || !MODEL.test(model)) continue;
      if (scope.model !== undefined && model !== scope.model) continue;
      const id: ChatModelRef = `${model}@${provider}`;
      if (seen.has(id)) continue;
      seen.add(id);
      entries.push({ id, label: model, provider, model });
    }
  }
  return { config, scope, entries };
}

/** The models staff may pick now. Empty when none is configured, credentialed and allowed. Never reads a key. */
export function listChatModels(): ChatModelOption[] {
  try {
    return readCatalog().entries.map(({ id, label, provider }) => ({ id, label, provider }));
  } catch {
    return [];
  }
}

/** True only for a custom `<model>@<provider>` id that is in the current catalog. Never for `standard`/`retry`. */
export function isAvailableChatModel(value: unknown): value is ChatModelRef {
  if (typeof value !== 'string' || value.length > CHAT_MODEL_ID_MAX || !value.includes('@')) return false;
  try {
    return readCatalog().entries.some((entry) => entry.id === value);
  } catch {
    return false;
  }
}

/**
 * The API-key target for a chat request. `standard` and `retry` are the
 * crawler's own choices, unchanged. A custom id must be in the current
 * catalog; otherwise `ChatModelUnavailableError`. Reads the selected
 * provider's key only. Throws `DatumError` when that key cannot be read.
 */
export function resolveChatApiModel(choice: ChatModelChoice, retryModel?: string): ResolvedCrawlerApiModel {
  if (choice === 'standard') return resolveCrawlerApiModel(false);
  if (choice === 'retry') return resolveCrawlerApiModel(true, retryModel);
  if (typeof choice !== 'string' || choice.length > CHAT_MODEL_ID_MAX) throw new ChatModelUnavailableError();
  let catalog: Catalog;
  try {
    catalog = readCatalog();
  } catch {
    throw new ChatModelUnavailableError();
  }
  const entry = catalog.entries.find((item) => item.id === choice);
  if (!entry) throw new ChatModelUnavailableError();
  const target = resolve(entry.id, { config: catalog.config });
  if (target.provider !== entry.provider || target.model !== entry.model || target.kind !== 'anthropic-compatible')
    throw new ChatModelUnavailableError();
  // A scope base URL exists only alongside a provider pin, so it never applies to another provider.
  const baseUrl = catalog.scope.provider === entry.provider && catalog.scope.baseUrl ? catalog.scope.baseUrl : target.baseUrl;
  return { datumProvider: target.provider, model: target.model, ...(baseUrl ? { baseUrl } : {}), apiKey: target.apiKey };
}
