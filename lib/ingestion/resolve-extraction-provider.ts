/**
 * resolve-extraction-provider.ts — datum-backed resolution of the traverse
 * Relay-backed extraction provider, for LIVE (non-CI) paths only.
 *
 * `@kontourai/datum@^0.3.0`'s `resolve(ref)` reads `.datum/config.json`
 * (repo, committed — see that file for the `zai` / `anthropic` providers and
 * the `extraction-default` role) deep-merged under `~/.config/kontour/datum.json`
 * (user), and returns `{ provider, kind, baseUrl?, apiKey, model }` — which
 * lines up 1:1 with `createAnthropicExtractionProvider`'s options (see
 * datum's README, "Wire it into traverse"). This module is that wiring.
 *
 * `.datum/config.json` (not `.kontour/datum.json`) is the portfolio
 * convention for a product's durable, committed config in a *consuming*
 * repo — `.kontour*` is reserved for gitignored runtime state. `resolve()`
 * discovers `.datum/config.json` by default as of datum 0.3.0.
 *
 * Which ref resolves is controlled by (highest precedence first):
 *   1. `TRAVERSE_ROLE` (this repo's env var, read here) — picks a different
 *      datum ref/role entirely, e.g. `TRAVERSE_ROLE=anthropic-default`.
 *   2. `DATUM_ROLE_<ROLE>` (datum-native escape hatch, read inside
 *      `resolve()`) — overrides what a given role name points at without
 *      touching `TRAVERSE_ROLE` or the config file. See datum's README.
 *   3. the `extraction-default` role in `.datum/config.json`.
 *
 * `TRAVERSE_MODEL` / `ANTHROPIC_BASE_URL` remain supported as explicit,
 * final overrides on top of whatever datum resolves — e.g. pinning a model
 * for one run without editing config or exporting `DATUM_ROLE_*`. Prefer
 * datum-native mechanisms (`DATUM_ROLE_*`, `DATUM_BASEURL_*`, or just editing
 * `.datum/config.json`) for anything more than a one-off override.
 *
 * `TRAVERSE_MAX_TOKENS` overrides the per-call response budget. A page with
 * no history of its own starts at 16384 (response-budget.ts has the
 * production numbers behind that). The July 2026 cutover found a 2048 cap helped one long listing
 * finish (docs/cutover-report-2026-07.md); 2048 is still a fixed setting.
 * A focused retry asks for fewer fields with 6000 character input chunks.
 * In the December 2026 GLM-5.2 benchmark the four-program fixture truncated
 * at 2048 and matched all dates and weekly fees at both 4096 and 8192.
 * See scripts/benchmark-extraction.ts and Actions run 49361832164.
 *
 * Used by live scripts and the admin crawler —
 * never by `test:traverse-replay`, which supplies its own stub
 * `ExtractionProvider` (tests/fixtures/traverse/stub-provider.ts), so CI needs
 * no datum config and no key.
 */
import type { providerCooldown } from "@kontourai/directory";
import { measured } from './meter-extraction';
import { numberingListEntries } from './list-positions';
import { standardLimit, retryLimit } from './response-budget';
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { crawlConfig } from './crawl-config';
import { resolve, resolveRef } from "@kontourai/datum";
import { createDispatchRuntime, type DispatchReceipt } from "@kontourai/dispatch";
import type { ModelRuntime } from "@kontourai/relay";
import { createModelRuntimeProfile, parseModelRuntimeProfile, type ModelRuntimeProfileSpec } from "@kontourai/relay/runtime-profile";
import { createRelayExtractionProvider } from "@kontourai/traverse/relay";
import type { ExtractionProvider } from "@kontourai/traverse";

/**
 * Output budgets per call. Full pages and focused catalog retries use
 * different schemas and input chunk sizes.
 */
export const DEFAULT_EXTRACTION_MAX_TOKENS = standardLimit;
export const CATALOG_RETRY_MAX_TOKENS = retryLimit;

/**
 * Provider-request retries for the `anthropic` runtime profile. Relay 0.7
 * turned the Anthropic SDK's own retries off by default (`maxRetries: 0`), so
 * one overloaded or rate-limited response would now cost the chunk it served
 * and leave the run incomplete. Crawls are unattended batches, so the SDK's
 * earlier default of 2 is restored explicitly. A Dispatch plan (several
 * candidates, or a receipt/attempt setting) still retries across candidates on
 * top of this, as it did before.
 */
export const DEFAULT_EXTRACTION_MAX_RETRIES = 2;

export interface ResolvedExtractionProvider {
  /** The traverse ExtractionProvider, ready to pass to runTraverseExtraction/extract. */
  provider: ExtractionProvider;
  /** The datum ref that was resolved (TRAVERSE_ROLE or "extraction-default"). */
  ref: string;
  /** Provider id datum resolved to (e.g. "zai", "anthropic"), or the first runtime profile's name when no API-key provider is in use. */
  datumProvider: string;
  /** Model id actually passed to the SDK (after TRAVERSE_MODEL override, if any). */
  model: string;
  /** Base URL actually passed to the SDK (after ANTHROPIC_BASE_URL override, if any). */
  baseUrl?: string;
  /** Output token budget actually passed to the SDK (after TRAVERSE_MAX_TOKENS override, if any). */
  maxTokens: number;
}

function persistDispatchReceipt(receiptPath: string, receipt: DispatchReceipt): void {
  const resolved = path.resolve(receiptPath);
  mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
  appendFileSync(resolved, `${JSON.stringify(receipt)}\n`, { encoding: "utf8", mode: 0o600 });
}

/**
 * Resolve the extraction provider for a live traverse run via datum. Throws
 * `DatumError` (see `@kontourai/datum`'s `DatumErrorCode`) when no role/config
 * resolves or the referenced key is unset — callers on live paths (e.g.
 * `scripts/traverse-parity.ts`) are expected to catch it and print
 * NOT_VERIFIED-style run instructions rather than crash.
 */
export function resolveExtractionProvider(
  focusedRetry = false,
  responseBudget?: number,
  retryModel?: string,
  cooldown?: ReturnType<typeof providerCooldown>,
): ResolvedExtractionProvider {
  const ref = process.env.TRAVERSE_ROLE || "extraction-default";
  const maxTokens = process.env.TRAVERSE_MAX_TOKENS
    ? Number(process.env.TRAVERSE_MAX_TOKENS)
    : responseBudget ?? (focusedRetry ? CATALOG_RETRY_MAX_TOKENS : DEFAULT_EXTRACTION_MAX_TOKENS);

  if (!Number.isSafeInteger(maxTokens) || maxTokens < 1) {
    throw new Error("TRAVERSE_MAX_TOKENS must be a positive integer");
  }
  const configuredSpecs = configuredRuntimeSpecs();
  // The datum role names the API-key provider behind the `anthropic` profile.
  // It is resolved only when that profile is in use, so a run whose profiles
  // are all CLI runtimes needs no API key (and none is read).
  const resolved = usesApiKeyProvider(configuredSpecs) ? resolve(ref, crawlConfig()) : undefined;

  const { model, baseUrl } = pickCrawlerModel(focusedRetry, retryModel, configuredSpecs, resolved);
  const profileSpecs = configuredSpecs.length > 0
    ? configuredSpecs
    : [parseModelRuntimeProfile(`anthropic:${model}`)];
  const allowPromptedStructuredOutput = process.env.TRAVERSE_ALLOW_PROMPTED_STRUCTURED_OUTPUT === "true";
  const candidates = profileSpecs.map((spec, index) => {
    const runtime = createModelRuntimeProfile({
      ...spec,
      ...(spec.profile === "opencode"
        ? {
            // Keep crawled content out of the repository context and disable tools.
            openCodeCliMode: process.env.TRAVERSE_OPENCODE_CLI_MODE === "pure" ? "pure" as const : "standalone" as const,
            environment: { NODE_ENV: process.env.NODE_ENV, OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission: { "*": "deny" } }) },
          }
        : { cwd: process.cwd() }),
      allowPromptedStructuredOutput,
      ...(spec.profile === "anthropic"
        ? { apiKey: resolved!.apiKey, maxRetries: DEFAULT_EXTRACTION_MAX_RETRIES, ...(baseUrl ? { baseUrl } : {}) }
        : {}),
    });
    return { id: `candidate-${index}`, runtime };
  });
  const receiptPath = process.env.TRAVERSE_DISPATCH_RECEIPT_PATH;
  const maxAttemptsValue = process.env.TRAVERSE_DISPATCH_MAX_ATTEMPTS;
  const maxAttempts = maxAttemptsValue ? Number(maxAttemptsValue) : undefined;
  if (maxAttempts !== undefined && (!Number.isInteger(maxAttempts) || maxAttempts < 1)) {
    throw new Error("TRAVERSE_DISPATCH_MAX_ATTEMPTS must be a positive integer");
  }
  const runtime = candidates.length === 1 && !receiptPath && maxAttempts === undefined
    ? candidates[0]!.runtime
    : createCampfitDispatchRuntime(candidates, {
        allowPromptedStructuredOutput,
        ...(receiptPath ? { receiptPath } : {}),
        ...(maxAttempts === undefined ? {} : { maxAttempts }),
      });
  const dispatched = !(candidates.length === 1 && !receiptPath && maxAttempts === undefined);
  // A Dispatch runtime's own id names no model, and the provider name is the
  // identity recorded on proposals and hashed into the content fingerprint.
  // Carry the configured profiles and models in it, so changing any of them
  // is a different extractor. Traverse refuses a provider name outside
  // `[A-Za-z0-9._:@/+~-]` before any model call, so the list is joined with
  // `/` and `+` (brackets and commas made every Dispatch crawl fail).
  // Guard the single API runtime outside metering and SDK retries. Explicit
  // Dispatch plans own their own failover, and CLI profiles have other quotas.
  const adapter = numberingListEntries(measured(runtime));
  const guarded: ModelRuntime = cooldown && !dispatched && profileSpecs[0]!.profile === "anthropic"
    ? {
        ...adapter,
        invoke: (...args) => cooldown.run(() => adapter.invoke(...args)),
        ...(adapter.invokeBatch ? {
          invokeBatch: (...args) => cooldown.run(() => adapter.invokeBatch!(...args)),
        } : {}),
      }
    : adapter;
  const provider = createRelayExtractionProvider({
    runtime: guarded,
    maxTokens,
    ...(dispatched
      ? { name: `relay-extraction-provider:${runtime.id}/${profileSpecs.map((spec) => `${spec.profile}:${spec.model}`).join("+")}` }
      : {}),
  });

  return { provider, ref, datumProvider: resolved?.provider ?? profileSpecs[0]!.profile, model, baseUrl, maxTokens };
}

/**
 * A provider for one named API model at one answer limit, for evaluation
 * runs. The same adapter, retries and list numbering as a crawl, so a
 * candidate model is measured on the path a crawl would take. Not metered
 * against the crawl budget.
 */
export function extractionProviderFor(api: { model: string; apiKey: string; baseUrl?: string }, maxTokens: number): ExtractionProvider {
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 1) throw new Error("The answer limit must be a positive integer");
  const runtime = createModelRuntimeProfile({
    ...parseModelRuntimeProfile(`anthropic:${api.model}`),
    cwd: process.cwd(),
    allowPromptedStructuredOutput: false,
    apiKey: api.apiKey,
    maxRetries: DEFAULT_EXTRACTION_MAX_RETRIES,
    ...(api.baseUrl ? { baseUrl: api.baseUrl } : {}),
  });
  return createRelayExtractionProvider({ runtime: numberingListEntries(runtime), maxTokens });
}

function configuredRuntimeSpecs() {
  return (process.env.TRAVERSE_RUNTIME_PROFILES || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => parseModelRuntimeProfile(value));
}

function usesApiKeyProvider(specs: readonly ModelRuntimeProfileSpec[]) {
  return specs.length === 0 || specs.some((spec) => spec.profile === "anthropic");
}

/**
 * The one model choice every crawler path makes: the Datum role's model,
 * the configured retry model for a focused retry (Z.ai only), then the
 * explicit TRAVERSE_MODEL / ANTHROPIC_BASE_URL overrides on top.
 */
function pickCrawlerModel(
  focusedRetry: boolean,
  retryModel: string | undefined,
  configuredSpecs: readonly ModelRuntimeProfileSpec[],
  resolved: { provider: string; model: string; baseUrl?: string } | undefined,
) {
  const selected = focusedRetry && !configuredSpecs.length && resolved?.provider === 'zai' && retryModel === 'glm-5.4' ? retryModel : undefined;
  const model = process.env.TRAVERSE_MODEL || selected || resolved?.model || configuredSpecs[0]!.model;
  const baseUrl = resolved ? process.env.ANTHROPIC_BASE_URL || resolved.baseUrl : undefined;
  return { model, baseUrl };
}

/** The model an `anthropic` runtime profile would call for this crawler choice. */
function apiProfileModel(configuredSpecs: readonly ModelRuntimeProfileSpec[], model: string) {
  return configuredSpecs.length === 0 ? model : configuredSpecs.find((spec) => spec.profile === "anthropic")?.model;
}

export interface CrawlerModelDescription {
  /** Model the crawler extracts with for this choice (after overrides). */
  model: string;
  /** Model an API-key (`anthropic` profile) runtime would call, or undefined when every configured profile is a CLI runtime. */
  apiModel?: string;
  /** Whether the API key behind the Datum role can be obtained. Never reads it. */
  credentialAvailable: boolean;
}

/**
 * Describe the crawler's standard or focused-retry model WITHOUT reading a
 * secret or calling a model. Throws `DatumError` on a broken role/config.
 */
export function describeCrawlerModel(focusedRetry = false, retryModel?: string): CrawlerModelDescription {
  const ref = process.env.TRAVERSE_ROLE || "extraction-default";
  const configuredSpecs = configuredRuntimeSpecs();
  const target = usesApiKeyProvider(configuredSpecs) ? resolveRef(ref, crawlConfig()) : undefined;
  const { model } = pickCrawlerModel(focusedRetry, retryModel, configuredSpecs, target);
  const apiModel = target ? apiProfileModel(configuredSpecs, model) : undefined;
  return { model, ...(apiModel ? { apiModel } : {}), credentialAvailable: !!target?.auth.available };
}

export interface ResolvedCrawlerApiModel {
  datumProvider: string;
  model: string;
  baseUrl?: string;
  apiKey: string;
}

/**
 * Resolve the crawler's standard or focused-retry model as an API-key
 * (`anthropic` runtime profile) target, for callers that must never run a
 * CLI runtime. Reads the secret. Throws `DatumError` when the role or key is
 * missing, and a plain Error when every configured profile is a CLI runtime.
 */
export function resolveCrawlerApiModel(focusedRetry = false, retryModel?: string): ResolvedCrawlerApiModel {
  const ref = process.env.TRAVERSE_ROLE || "extraction-default";
  const configuredSpecs = configuredRuntimeSpecs();
  if (!usesApiKeyProvider(configuredSpecs)) throw new Error("The crawler model only runs through a CLI runtime.");
  const resolved = resolve(ref, crawlConfig());
  const picked = pickCrawlerModel(focusedRetry, retryModel, configuredSpecs, resolved);
  const model = apiProfileModel(configuredSpecs, picked.model)!;
  return { datumProvider: resolved.provider, model, ...(picked.baseUrl ? { baseUrl: picked.baseUrl } : {}), apiKey: resolved.apiKey };
}

function createCampfitDispatchRuntime(
  candidates: readonly { id: string; runtime: ModelRuntime }[],
  options: { allowPromptedStructuredOutput: boolean; receiptPath?: string; maxAttempts?: number },
): ModelRuntime {
  const runtimes = new Map(candidates.map(({ id, runtime }) => [id, runtime]));
  return createDispatchRuntime({
    id: "campfit-extraction-dispatch",
    capabilities: { structuredTools: true, streaming: false, abort: true, usage: true },
    runtimes,
    plan: {
      schemaVersion: 1,
      role: "campfit-extraction",
      candidates: candidates.map(({ id, runtime }) => ({
        id,
        runtimeId: id,
        evidence: {
          level: "declared" as const,
          capabilities: ["structured-tools", "abort", "usage"],
          structuredToolsFidelity: runtime.capabilities().structuredToolsFidelity,
        },
      })),
      budget: { maxAttempts: options.maxAttempts ?? candidates.length },
      policy: {
        retryRuntimeFailures: true,
        minimumStructuredToolsFidelity: options.allowPromptedStructuredOutput ? "prompted" : "native",
      },
    },
    ...(options.receiptPath
      ? { onReceipt: (receipt: DispatchReceipt) => persistDispatchReceipt(options.receiptPath!, receipt) }
      : {}),
  });
}
