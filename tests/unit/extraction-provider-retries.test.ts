import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The Datum role points the anthropic runtime at a loopback endpoint that is
// controlled by the test, so we can count the provider requests one extraction
// chunk actually makes. No network, no credential.
let baseUrl = "";
vi.mock("@kontourai/datum", () => ({
  resolve: vi.fn(() => ({
    provider: "fixture",
    kind: "anthropic-compatible",
    baseUrl,
    apiKey: ["test", "only", "credential"].join("-"),
    model: "fixture-model",
  })),
}));

import { providerCooldown } from "@kontourai/directory";
import { usage } from "@/lib/ingestion/meter-extraction";
import { extract } from "@kontourai/traverse";
import {
  DEFAULT_EXTRACTION_MAX_RETRIES,
  resolveExtractionProvider,
} from "@/lib/ingestion/resolve-extraction-provider";

// resolveExtractionProvider honours these as final overrides on top of the
// datum role. An inherited value (an agent shell's ANTHROPIC_BASE_URL, a
// developer's TRAVERSE_* settings) would send the synthetic request somewhere
// other than the loopback fixture, or change runtime, model, budget or
// dispatch, so every one is cleared for this test and restored afterwards.
const ISOLATED_ENV = [
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "TRAVERSE_ROLE",
  "TRAVERSE_MODEL",
  "TRAVERSE_MAX_TOKENS",
  "TRAVERSE_RUNTIME_PROFILES",
  "TRAVERSE_ALLOW_PROMPTED_STRUCTURED_OUTPUT",
  "TRAVERSE_OPENCODE_CLI_MODE",
  "TRAVERSE_DISPATCH_RECEIPT_PATH",
  "TRAVERSE_DISPATCH_MAX_ATTEMPTS",
] as const;

describe("extraction provider retries (relay 0.7 defaults Anthropic maxRetries to 0)", () => {
  let server: Server;
  let requests = 0;
  let status = 529;

  beforeAll(async () => {
    server = createServer((request, response) => {
      requests++;
      request.resume();
      response.writeHead(status, {
        "content-type": "application/json",
        // Keeps the SDK's backoff to a millisecond.
        "retry-after-ms": "1",
      });
      if (status === 200) {
        response.end(JSON.stringify({
          type: "message", id: "msg_fixture", role: "assistant", model: "fixture-model",
          content: [{ type: "tool_use", id: "tool_fixture", name: "submit_extraction_proposals", input: { proposals: [] } }],
          stop_reason: "tool_use", usage: { input_tokens: 12, output_tokens: 7 },
        }));
        return;
      }
      const error = status === 429
        ? { type: "rate_limit_error", message: "Too many requests" }
        : { type: "overloaded_error", message: "Overloaded" };
      response.end(JSON.stringify({ type: "error", error }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(() => {
    requests = 0;
    status = 529;
    for (const name of ISOLATED_ENV) vi.stubEnv(name, undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("retries an overloaded response before giving up the chunk", async () => {
    expect(DEFAULT_EXTRACTION_MAX_RETRIES).toBe(2);
    const { provider, baseUrl: resolvedBaseUrl, model } = resolveExtractionProvider();
    // The request can only reach the loopback fixture.
    expect(resolvedBaseUrl).toBe(baseUrl);
    expect(model).toBe("fixture-model");

    const result = await extract({
      content: "Camp Fixture runs June 1 to June 5.",
      sourceRef: "fixture:retries",
      contentType: "text",
      targetSchema: [{ path: "items[].name", type: "string", description: "camp name" }],
      provider,
    });

    // One initial request plus the explicit retries; relay 0.7's default
    // (no retries) would make exactly one.
    expect(requests).toBe(1 + DEFAULT_EXTRACTION_MAX_RETRIES);
    // The run that lost its only chunk must not read as a clean empty result.
    expect(result.proposals).toEqual([]);
    expect(result.error ?? result.partial).toBeDefined();
  });

  it("shares a rate limit across answer sizes without charging for deferred work", async () => {
    let now = 0;
    const gate = providerCooldown({ delayMs: 60_000, clock: () => now });
    const stats = { model: "fixture-model", limit: 4096, focused: false, mode: "auto" as const,
      calls: 0, errors: 0, cutoffs: 0, reported: 0, tokens: 0, peak: 0 };
    const read = async (limit: number, cooldown = gate) => {
      const { provider, baseUrl: endpoint } = resolveExtractionProvider(false, limit, undefined, cooldown);
      expect(endpoint).toBe(baseUrl);
      const result = await usage.run(stats, () => extract({
        content: "Camp Fixture runs June 1 to June 5.",
        sourceRef: "fixture:cooldown",
        contentType: "text",
        targetSchema: [{ path: "items[].name", type: "string", description: "camp name" }],
        provider,
      }));
      expect(result.proposals).toEqual([]);
      return JSON.stringify(result.error ?? result.partial ?? "complete");
    };

    status = 429;
    expect(await read(4096)).toContain("Provider rate limit reached");
    expect(requests).toBe(3);
    now = 59_999;
    expect(await read(8192)).toContain("Provider cooling down");
    expect(requests).toBe(3);
    expect(stats).toMatchObject({ calls: 1, errors: 1, tokens: 0 });

    // Another crawl owns its own gate. A 529 does not open that gate.
    status = 529;
    const independent = providerCooldown({ delayMs: 60_000 });
    await read(4096, independent);
    await read(4096, independent);
    expect(requests).toBe(9);
    status = 200;
    now++;
    const probes = await Promise.all([read(8192), read(4096)]);
    expect(probes.filter(reason => reason.includes("Provider cooling down"))).toHaveLength(1);
    expect(probes).toContain(JSON.stringify("complete"));
    expect(requests).toBe(10);
    expect(await read(4096)).toBe(JSON.stringify("complete"));
    expect(requests).toBe(11);
    expect(stats).toMatchObject({ calls: 5, errors: 3, tokens: 14 });
  });
});
