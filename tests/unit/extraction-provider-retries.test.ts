import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The Datum role points the anthropic runtime at a loopback endpoint that is
// always overloaded, so the test counts the provider requests one extraction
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

  beforeAll(async () => {
    server = createServer((request, response) => {
      requests++;
      request.resume();
      response.writeHead(529, {
        "content-type": "application/json",
        // Keeps the SDK's backoff to a millisecond.
        "retry-after-ms": "1",
      });
      response.end(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(() => {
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
    requests = 0;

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
});
