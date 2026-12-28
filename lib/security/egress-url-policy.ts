import { waitForPublisher } from "./publisher-spacing";
import { pausedHost } from "./source-holds";
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import type { FetchSourceOptions } from "@kontourai/traverse/fetch";

export const EGRESS_POLICY_PROFILES = [
  "operatorDiscovery", "storedCrawlTarget", "discoveredLink", "browserSubresource", "fixedHarvester",
] as const;
export type EgressPolicyProfile = (typeof EGRESS_POLICY_PROFILES)[number];
export type EgressAddress = { address: string; family: 4 | 6 };
export type EgressResolver = (hostname: string) => Promise<Array<{ address: string; family?: number }>>;
type EgressConnector = (request: { request: Request; url: URL; address: EgressAddress; maxBytes?: number }) => Promise<Response>;
export interface EgressResponseOracle {
  responses: Array<{
    status?: number; headers?: HeadersInit; body?: string; error?: true;
    /** Exact response bytes, for a body that is not UTF-8 (e.g. a latin1 page). Wins over `body`. */
    bodyBytes?: number[];
    urlSuffix?: string; whenHeaders?: Record<string, string>; withoutHeaders?: string[]; repeat?: boolean;
  }>;
}

export type EgressPolicyErrorCode =
  | "INVALID_URL" | "INVALID_SCHEME" | "CREDENTIALS" | "INVALID_HOST" | "DENIED_HOST"
  | "INVALID_PORT" | "DNS_FAILURE" | "DENIED_ADDRESS" | "REDIRECT_INVALID"
  | "REDIRECT_LIMIT" | "REDIRECT_LOOP" | "REDIRECT_DOWNGRADE" | "CONNECT_FAILED"
  | "UNTRUSTED_TRANSPORT" | "RESPONSE_TOO_LARGE";

export class EgressUrlPolicyError extends Error {
  readonly name = "EgressUrlPolicyError";
  constructor(
    readonly code: EgressPolicyErrorCode,
    readonly profile: EgressPolicyProfile,
    readonly safeHost?: string,
  ) {
    super(`Server egress rejected (${code})${safeHost ? ` for ${safeHost}` : ""}`);
  }
}

const METADATA_HOSTS = new Set(["metadata.google.internal", "metadata", "instance-data", "metadata.azure.internal"]);

function fail(code: EgressPolicyErrorCode, profile: EgressPolicyProfile, host?: string): never {
  throw new EgressUrlPolicyError(code, profile, host);
}

function ipv4Bytes(address: string): number[] | null {
  if (isIP(address) !== 4) return null;
  const parts = address.split(".").map(Number);
  return parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) ? parts : null;
}

function ipv6Bytes(address: string): number[] | null {
  const unbracketed = address.replace(/^\[|\]$/g, "");
  if (unbracketed.includes("%") || isIP(unbracketed) !== 6) return null;
  let value = unbracketed;
  const dottedAt = value.lastIndexOf(":");
  if (value.includes(".")) {
    const v4 = ipv4Bytes(value.slice(dottedAt + 1));
    if (!v4) return null;
    value = `${value.slice(0, dottedAt)}:${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = value.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves[1] ? halves[1].split(":") : [];
  const zeros = halves.length === 2 ? 8 - left.length - right.length : 0;
  const groups = [...left, ...Array(zeros).fill("0"), ...right];
  if (groups.length !== 8) return null;
  const bytes: number[] = [];
  for (const group of groups) {
    const number = Number.parseInt(group, 16);
    if (!/^[0-9a-f]{1,4}$/i.test(group) || number > 0xffff) return null;
    bytes.push(number >> 8, number & 255);
  }
  return bytes;
}

function prefix(bytes: number[], network: number[], bits: number): boolean {
  const whole = Math.floor(bits / 8);
  const remainder = bits % 8;
  for (let index = 0; index < whole; index++) if (bytes[index] !== network[index]) return false;
  return remainder === 0 || (bytes[whole] & (0xff << (8 - remainder))) === (network[whole] & (0xff << (8 - remainder)));
}

const V4_DENY: Array<[number[], number]> = [
  [[0, 0, 0, 0], 8], [[10, 0, 0, 0], 8], [[100, 64, 0, 0], 10], [[127, 0, 0, 0], 8],
  [[169, 254, 0, 0], 16], [[172, 16, 0, 0], 12], [[192, 0, 0, 0], 24], [[192, 0, 2, 0], 24],
  [[192, 88, 99, 0], 24], [[192, 168, 0, 0], 16], [[198, 18, 0, 0], 15], [[198, 51, 100, 0], 24],
  [[203, 0, 113, 0], 24], [[224, 0, 0, 0], 4], [[240, 0, 0, 0], 4],
];

const V6_DENY: Array<[number[], number]> = [
  [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 128],
  [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1], 128],
  [[0x01, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 64],
  [[0x20, 0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 23],
  [[0x20, 0x01, 0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 48],
  [[0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 32],
  [[0x20, 0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 16],
  [[0xfc, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 7],
  [[0xfe, 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 10],
  [[0xfe, 0xc0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 10],
  [[0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 8],
];

function classifyAddress(address: string, profile: EgressPolicyProfile, safeHost: string): EgressAddress {
  const v4 = ipv4Bytes(address);
  if (v4) {
    if (V4_DENY.some(([network, bits]) => prefix(v4, network, bits))) fail("DENIED_ADDRESS", profile, safeHost);
    return { address: v4.join("."), family: 4 };
  }
  const v6 = ipv6Bytes(address);
  if (!v6) fail("INVALID_HOST", profile, safeHost);
  const mapped = prefix(v6, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 0, 0, 0, 0], 96);
  if (mapped) return classifyAddress(v6.slice(12).join("."), profile, safeHost);
  // IPv4-compatible (::a.b.c.d) and RFC 6052 translated
  // (::ffff:0:a.b.c.d) forms are classified by their embedded IPv4 bytes.
  const compatible = v6.slice(0, 12).every((byte) => byte === 0);
  const translated = prefix(v6, [0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 0, 0, 0, 0, 0, 0], 96);
  if (compatible || translated) return classifyAddress(v6.slice(12).join("."), profile, safeHost);
  const wellKnownTranslation = prefix(v6, [0x00, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 96);
  const localTranslation = prefix(v6, [0x00, 0x64, 0xff, 0x9b, 0x00, 0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 48);
  if (wellKnownTranslation) return classifyAddress(v6.slice(12).join("."), profile, safeHost);
  // Local-use /48 permits multiple RFC 6052 payload placements. Deny the
  // entire translation prefix until each supported layout is unambiguous.
  if (localTranslation) fail("DENIED_ADDRESS", profile, safeHost);
  if (V6_DENY.some(([network, bits]) => prefix(v6, network, bits))) fail("DENIED_ADDRESS", profile, safeHost);
  return { address, family: 6 };
}

const defaultResolver: EgressResolver = async (hostname) => dns.lookup(hostname, { all: true, verbatim: true });

function normalizeTestLoopbackOrigins(origins: readonly string[]): ReadonlySet<string> {
  return new Set(origins.map((rawOrigin) => {
    const url = new URL(rawOrigin);
    const hostname = url.hostname.replace(/^\[|\]$/g, "");
    if (
      url.origin !== rawOrigin
      || url.protocol !== "http:"
      || url.port === ""
      || (hostname !== "127.0.0.1" && hostname !== "::1")
    ) {
      throw new TypeError("testOnlyAllowedLoopbackOrigins entries must be exact loopback URL origins");
    }
    return url.origin;
  }));
}

export async function evaluateEgressUrl(
  raw: string | URL,
  profile: EgressPolicyProfile,
  deps: { resolver?: EgressResolver; testOnlyAllowedLoopbackOrigins?: readonly string[] } = {},
): Promise<{ url: URL; addresses: EgressAddress[] }> {
  const source = String(raw);
  let url: URL;
  try { url = new URL(source); } catch { fail("INVALID_URL", profile); }
  if (url.protocol !== "http:" && url.protocol !== "https:") fail("INVALID_SCHEME", profile, url.hostname);
  if (url.username || url.password) fail("CREDENTIALS", profile, url.hostname);
  const rawAuthority = source.match(/^[a-z][a-z\d+.-]*:\/\/([^/?#]*)/i)?.[1]?.replace(/^[^@]*@/, "") ?? "";
  const rawHost = rawAuthority.startsWith("[") ? rawAuthority.slice(0, rawAuthority.indexOf("]") + 1) : rawAuthority.split(":")[0];
  if (/^(?:0x|0\d|\d+\.\d*$|\d+$)/i.test(rawHost) && isIP(rawHost) !== 4) fail("INVALID_HOST", profile, url.hostname);
  let hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (hostname.endsWith(".")) hostname = hostname.slice(0, -1);
  if (!hostname || hostname.includes("%") || METADATA_HOSTS.has(hostname) || hostname === "localhost" || hostname.endsWith(".localhost")) fail("DENIED_HOST", profile, hostname);
  if (pausedHost(hostname)) fail("DENIED_HOST", profile);
  const testOnlyAllowedLoopbackOrigins = normalizeTestLoopbackOrigins(deps.testOnlyAllowedLoopbackOrigins ?? []);
  const testOnlyLoopbackOriginAllowed = testOnlyAllowedLoopbackOrigins.has(url.origin);
  const explicitPort = url.port;
  if (!testOnlyLoopbackOriginAllowed && ((url.protocol === "http:" && explicitPort && explicitPort !== "80") || (url.protocol === "https:" && explicitPort && explicitPort !== "443"))) fail("INVALID_PORT", profile, hostname);
  url.hostname = hostname;
  url.hash = "";
  let answers: Array<{ address: string; family?: number }>;
  if (isIP(hostname)) answers = [{ address: hostname }];
  else {
    try { answers = await (deps.resolver ?? defaultResolver)(hostname); } catch { fail("DNS_FAILURE", profile, hostname); }
  }
  if (!answers.length) fail("DNS_FAILURE", profile, hostname);
  const addresses = answers.map(({ address }) => testOnlyLoopbackOriginAllowed
    ? { address, family: isIP(address) as 4 | 6 }
    : classifyAddress(address, profile, hostname));
  return { url, addresses };
}

/** Statuses the Fetch standard requires to carry a null body; `new Response(body, ...)` throws for them otherwise. */
const NULL_BODY_STATUSES: ReadonlySet<number> = new Set([101, 103, 204, 205, 304]);

/**
 * Build the `Response` for an upstream reply. A null-body status (a `304` to
 * a conditional GET, a `204`) gets a null body whatever bytes arrived. A
 * status `Response` cannot represent at all (outside 200-599) throws, and the
 * caller turns that into a rejection.
 */
export function buildEgressResponse(status: number, headers: HeadersInit | undefined, body: BodyInit | null): Response {
  return new Response(NULL_BODY_STATUSES.has(status) ? null : body, { status, headers });
}

class ResponseTooLarge extends Error {}

const defaultConnector: EgressConnector = async ({ request, url, address, maxBytes }) => {
  const body = request.body ? Buffer.from(await request.arrayBuffer()) : undefined;
  return new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    const headers = Object.fromEntries(request.headers);
    headers.host = url.host;
    // Settle exactly once. Everything below runs in socket event handlers,
    // where a thrown error becomes an uncaught exception and leaves this
    // promise pending forever, so each handler routes its failure here.
    let settled = false;
    const signal = request.signal;
    const finish = (settle: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      settle();
    };
    const rejectOnce = (error: unknown) => finish(() => reject(error instanceof Error ? error : new Error(String(error))));
    const outgoing = transport.request({
      protocol: url.protocol, hostname: address.address, family: address.family, port: url.port || (url.protocol === "https:" ? 443 : 80),
      path: `${url.pathname}${url.search}`, method: request.method, headers,
      ...(url.protocol === "https:" ? { servername: url.hostname } : {}),
    }, (incoming) => {
      const chunks: Buffer[] = [];
      let received = 0;
      incoming.on("data", (chunk) => {
        received += chunk.length;
        if (maxBytes !== undefined && received > maxBytes) {
          incoming.destroy();
          rejectOnce(new ResponseTooLarge());
          return;
        }
        chunks.push(Buffer.from(chunk));
      });
      incoming.once("error", rejectOnce);
      // A connection closed before the body ended emits "aborted"/"close" and
      // never "end"; without this the caller would wait forever.
      incoming.once("close", () => { if (!incoming.complete) rejectOnce(new Error("upstream closed before the response ended")); });
      incoming.once("end", () => {
        try {
          const response = buildEgressResponse(incoming.statusCode ?? 500, incoming.headers as HeadersInit, Buffer.concat(chunks));
          finish(() => resolve(response));
        } catch (error) {
          rejectOnce(error);
        }
      });
    });
    // The caller's timeout and cancellation arrive as an abort on the request
    // signal. Honouring it is what bounds a stalled socket.
    function onAbort(): void {
      outgoing.destroy();
      rejectOnce(signal.reason ?? new Error("request aborted"));
    }
    if (signal.aborted) { onAbort(); return; }
    signal.addEventListener("abort", onAbort, { once: true });
    outgoing.once("error", rejectOnce);
    if (body) outgoing.write(body);
    outgoing.end();
  });
};

function cloneInert(value: unknown, seen = new Set<object>()): unknown {
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value !== "object" || seen.has(value)) throw new TypeError("Response oracle accepts acyclic inert data only");
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== Array.prototype) throw new TypeError("Response oracle accepts plain data only");
  seen.add(value);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Object.getOwnPropertySymbols(value).length) throw new TypeError("Response oracle rejects symbols");
  const output: unknown[] | Record<string, unknown> = Array.isArray(value) ? [] : {};
  for (const [key, descriptor] of Object.entries(descriptors)) {
    if (key === "length" && Array.isArray(value)) continue;
    if (!("value" in descriptor) || descriptor.get || descriptor.set) throw new TypeError("Response oracle rejects accessors");
    (output as Record<string, unknown>)[key] = cloneInert(descriptor.value, seen);
  }
  seen.delete(value);
  return Object.freeze(output);
}
function validateResponseOracle(oracle: EgressResponseOracle): EgressResponseOracle {
  return cloneInert(oracle) as EgressResponseOracle;
}

export function createGuardedFetch(options: {
  profile?: EgressPolicyProfile; resolver?: EgressResolver; responseOracle?: EgressResponseOracle;
  testOnlyAllowedLoopbackOrigins?: readonly string[];
  maxRedirects?: number;
  maxBytes?: number;
  /** Traverse validates each hop and its robots policy when given the raw 3xx. */
  manualRedirects?: boolean;
} = {}): typeof fetch {
  const profile = options.profile ?? "operatorDiscovery";
  const inertOracle = options.responseOracle ? validateResponseOracle(options.responseOracle) : undefined;
  // An injected fetch is a deterministic test/adapter seam. It remains beneath
  // policy evaluation and manual redirect handling, so caller composition can
  // never replace the guard. Production (no injection) uses the pinned socket
  // connector above.
  const oracleResponses = inertOracle ? [...inertOracle.responses] : undefined;
  const connector: EgressConnector = oracleResponses
    ? async ({ request, url, address }) => {
      const headers = Object.fromEntries(request.headers);
      void address;
      const index = oracleResponses.findIndex((candidate) =>
        (!candidate.urlSuffix || url.href.endsWith(candidate.urlSuffix))
        && (!candidate.whenHeaders || Object.entries(candidate.whenHeaders).every(([name, value]) => request.headers.get(name) === value))
        && (!candidate.withoutHeaders || candidate.withoutHeaders.every((name) => request.headers.get(name) === null)),
      );
      const response = index < 0 ? undefined : oracleResponses[index];
      if (response && !response.repeat) oracleResponses.splice(index, 1);
      if (!response || response.error) throw new Error("fixture oracle failure");
      void headers;
      let sent = false;
      const body = response.body === undefined && response.bodyBytes === undefined ? null : new ReadableStream({
        pull(controller) {
          if (sent) return;
          sent = true;
          controller.enqueue(response.bodyBytes !== undefined ? Uint8Array.from(response.bodyBytes) : new TextEncoder().encode(response.body));
          controller.close();
        },
      });
      return buildEgressResponse(response.status ?? 200, response.headers, body);
    }
    : defaultConnector;
  const maxRedirects = options.maxRedirects ?? 5;
  return async (input: string | URL | Request, init?: RequestInit) => {
    let request = new Request(input, init);
    const seen = new Set<string>();
    for (let hop = 0; ; hop++) {
      const evaluated = await evaluateEgressUrl(request.url, profile, {
        resolver: options.resolver,
        testOnlyAllowedLoopbackOrigins: options.testOnlyAllowedLoopbackOrigins,
      });
      if (seen.has(evaluated.url.href)) fail("REDIRECT_LOOP", profile, evaluated.url.hostname);
      seen.add(evaluated.url.href);
      await waitForPublisher(evaluated.url.hostname, request.signal);
      request.signal.throwIfAborted();
      if (pausedHost(evaluated.url.hostname)) fail("DENIED_HOST", profile);
      let response: Response;
      try { response = await connector({ request, url: evaluated.url, address: evaluated.addresses[0], maxBytes: options.maxBytes }); }
      catch (error) {
        fail(error instanceof ResponseTooLarge ? "RESPONSE_TOO_LARGE" : "CONNECT_FAILED", profile, evaluated.url.hostname);
      }
      if (![301, 302, 303, 307, 308].includes(response.status)) return response;
      if (hop >= maxRedirects) fail("REDIRECT_LIMIT", profile, evaluated.url.hostname);
      const location = response.headers.get("location");
      if (!location) return response;
      let next: URL;
      try { next = new URL(location, evaluated.url); } catch { fail("REDIRECT_INVALID", profile, evaluated.url.hostname); }
      if (evaluated.url.protocol === "https:" && next.protocol === "http:") {
        fail("REDIRECT_DOWNGRADE", profile, next.hostname);
      }
      if (options.manualRedirects) {
        await evaluateEgressUrl(next, profile, {
          resolver: options.resolver,
          testOnlyAllowedLoopbackOrigins: options.testOnlyAllowedLoopbackOrigins,
        });
        return response;
      }
      let headers = new Headers(request.headers);
      if (next.origin !== evaluated.url.origin) {
        const safe = new Headers();
        // Cross-origin redirects carry only ordinary representation metadata.
        for (const name of ["accept", "accept-language", "user-agent"]) {
          const value = headers.get(name);
          if (value !== null) safe.set(name, value);
        }
        headers = safe;
      }
      const rewrite = response.status === 303 || ((response.status === 301 || response.status === 302) && request.method === "POST");
      request = new Request(next, { method: rewrite ? "GET" : request.method, headers, body: rewrite || request.method === "GET" || request.method === "HEAD" ? undefined : await request.clone().arrayBuffer(), redirect: "manual" });
    }
  };
}

/**
 * Compose CampFit's policy over Traverse's fetch seam. Spread ordering is
 * deliberate: every non-network option survives, while `fetch` is always the
 * final guarded value and therefore cannot be bypassed by caller injection.
 */
export function createGuardedTraverseFetchOptions(
  existing: FetchSourceOptions | undefined,
  profile: EgressPolicyProfile,
  deps: {
    resolver?: EgressResolver;
    responseOracle?: EgressResponseOracle;
    testOnlyAllowedLoopbackOrigins?: readonly string[];
  } = {},
): FetchSourceOptions {
  if (existing?.fetch) fail("UNTRUSTED_TRANSPORT", profile);
  const fixture = existing as (FetchSourceOptions & {
    egressResponseOracle?: EgressResponseOracle;
    egressResolver?: EgressResolver;
    testOnlyAllowedLoopbackOrigins?: readonly string[];
  }) | undefined;
  // Executable caller transports were refused above. Deterministic fixtures
  // may supply only declarative response records; the guard still owns URL
  // evaluation, redirect handling, request construction, and observations.
  const guarded = createGuardedFetch({
    // Traverse owns each hop, including robots checks and snapshot provenance.
    // Keep our preflight on Location and pin the next request independently.
    manualRedirects: true,
    profile,
    resolver: deps.resolver ?? fixture?.egressResolver,
    responseOracle: deps.responseOracle ?? fixture?.egressResponseOracle,
    testOnlyAllowedLoopbackOrigins: deps.testOnlyAllowedLoopbackOrigins ?? fixture?.testOnlyAllowedLoopbackOrigins,
  });
  const {
    egressResponseOracle: _oracle,
    egressResolver: _resolver,
    testOnlyAllowedLoopbackOrigins: _testOnlyAllowedLoopbackOrigins,
    ...nonNetwork
  } = fixture ?? {};
  return {
    ...nonNetwork,
    deferOnRobotsFailure: true,
    fetch: (url, init) => guarded(url, init) as ReturnType<NonNullable<FetchSourceOptions["fetch"]>>,
  };
}
