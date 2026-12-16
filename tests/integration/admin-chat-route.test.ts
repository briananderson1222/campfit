/**
 * GET/POST /api/admin/chat end to end through the real Relay `anthropic`
 * runtime. Datum resolves to a loopback Anthropic-compatible fixture, so no
 * network or credential is used; access, the schedule and the live reports
 * are stubbed at their import boundaries, so no database is touched.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  baseUrl: '',
  keyAvailable: true,
  retryModel: 'glm-5.4' as string | undefined,
}));

const { requireAdminAccessMock, runChatToolMock } = vi.hoisted(() => ({
  requireAdminAccessMock: vi.fn(),
  runChatToolMock: vi.fn(),
}));

vi.mock('@/lib/admin/access', () => ({ requireAdminAccess: requireAdminAccessMock }));
vi.mock('@/lib/admin/chat-tools', () => ({ runChatTool: runChatToolMock }));
vi.mock('@/lib/admin/schedule-repository', () => ({
  getSchedule: vi.fn(async () => ({ retryModel: state.retryModel })),
}));
vi.mock('@kontourai/datum', () => ({
  validateConfig: (value: unknown) => value,
  loadConfig: () => ({ config: { providers: {
    zai: { kind: 'anthropic-compatible', auth: { env: 'ZAI_API_KEY' }, models: ['glm-5.2', 'glm-5.4', 'glm-4.6'] },
  } } }),
  defaultSecretRunner: vi.fn(),
  describeAuth: () => ({ available: state.keyAvailable }),
  resolve: vi.fn((ref: string) => {
    if (!state.keyAvailable) throw Object.assign(new Error('ZAI_API_KEY is not set'), { code: 'MISSING_ENV' });
    return { provider: 'zai', kind: 'anthropic-compatible', baseUrl: state.baseUrl, apiKey: ['route', 'test', 'only'].join('-'),
      model: ref === 'glm-4.6@zai' ? 'glm-4.6' : 'glm-5.2' };
  }),
  resolveRef: vi.fn(() => ({
    provider: 'zai',
    kind: 'anthropic-compatible',
    baseUrl: state.baseUrl,
    model: 'glm-5.2',
    auth: { kind: 'env', ref: 'ZAI_API_KEY', envVar: 'ZAI_API_KEY', available: state.keyAvailable },
  })),
}));

import { GET, POST } from '@/app/api/admin/chat/route';
import { resetChatRateLimits, CHAT_LIMITS } from '@/lib/admin/chat';
import type { ChatReport, ToolName } from '@/lib/admin/chat-types';

const ADMIN = { access: { userId: 'admin-1', email: 'admin@campfit.test', isAdmin: true, isModerator: false, communities: [] } };
const MODERATOR = { access: { userId: 'mod-1', email: 'mod@campfit.test', isAdmin: false, isModerator: true, communities: ['denver'] } };

const ISOLATED_ENV = ['TRAVERSE_ROLE', 'TRAVERSE_MODEL', 'TRAVERSE_RUNTIME_PROFILES', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY'] as const;
const savedEnv: Record<string, string | undefined> = {};

type Reply = { status?: number; body: Record<string, unknown> };
let server: Server;
let replies: Reply[] = [];
let received: Array<Record<string, unknown>> = [];

function toolUse(input: unknown): Reply {
  return {
    body: {
      id: 'msg_1', type: 'message', role: 'assistant', model: 'glm-5.2',
      content: [{ type: 'tool_use', id: 'tu_1', name: 'choose_report', input }],
      stop_reason: 'tool_use', usage: { input_tokens: 10, output_tokens: 5 },
    },
  };
}
function text(value: string): Reply {
  return {
    body: {
      id: 'msg_2', type: 'message', role: 'assistant', model: 'glm-5.2',
      content: [{ type: 'text', text: value }],
      stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 },
    },
  };
}

function report(tool: ToolName): ChatReport {
  return {
    summary: `${tool}: 2 listings need a look.`,
    card: {
      title: `Live ${tool}`,
      metrics: [{ label: 'Failed', value: '2' }],
      rows: [{ title: 'Camp Alpine', detail: 'Blocked at https://alpine.example.com/summer (owner@alpine.example.com)', href: '/admin/camps/c-1', campId: 'c-1' }],
      link: { label: 'Open failures', href: '/admin/crawls' },
    },
  };
}

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(new Request('https://camp.fit/api/admin/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }));
}

beforeAll(async () => {
  server = createServer((request, response) => {
    let raw = '';
    request.on('data', chunk => { raw += chunk; });
    request.on('end', () => {
      received.push(JSON.parse(raw));
      const next = replies.shift() ?? { status: 500, body: { type: 'error', error: { type: 'api_error', message: 'unexpected' } } };
      response.writeHead(next.status ?? 200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(next.body));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  state.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
});

beforeEach(() => {
  for (const key of ISOLATED_ENV) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  replies = [];
  received = [];
  state.keyAvailable = true;
  state.retryModel = 'glm-5.4';
  resetChatRateLimits();
  requireAdminAccessMock.mockReset().mockResolvedValue(ADMIN);
  runChatToolMock.mockReset().mockImplementation(async (_access: unknown, tool: ToolName) => report(tool));
});
afterEach(() => {
  for (const key of ISOLATED_ENV) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

describe('GET /api/admin/chat', () => {
  it('returns model labels only, without a model call', async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ available: true, standard: 'glm-5.2', retry: 'glm-5.4' });
    expect(received).toHaveLength(0);
    expect(requireAdminAccessMock).toHaveBeenCalledWith({ allowModerator: true });
  });

  it('omits an identical retry model and reports a missing credential', async () => {
    state.retryModel = 'default';
    state.keyAvailable = false;
    expect(await (await GET()).json()).toEqual({ available: false, standard: 'glm-5.2' });
  });

  it('requires staff access', async () => {
    requireAdminAccessMock.mockResolvedValue({ error: 'Unauthorized', status: 401 });
    const response = await GET();
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
  });
});

describe('POST /api/admin/chat', () => {
  it('rejects cross-site, unauthenticated, non-JSON, malformed and oversized requests', async () => {
    expect((await post({ message: 'hi' }, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);

    requireAdminAccessMock.mockResolvedValueOnce({ error: 'Forbidden', status: 403 });
    expect((await post({ message: 'hi' })).status).toBe(403);

    expect((await post({ message: 'hi' }, { 'content-type': 'text/plain' })).status).toBe(415);
    const malformed = await post('{"message":');
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: 'Invalid JSON.' });
    expect((await post({ message: 'hi', model: 'claude-opus-5-5' })).status).toBe(400);
    expect((await post({ message: 'hi', tool: 'sql' })).status).toBe(400);
    expect((await post({ message: 'x'.repeat(CHAT_LIMITS.bodyBytes + 1) })).status).toBe(413);
    // A streamed body without Content-Length is still cut off at the limit.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 40; i++) controller.enqueue(new TextEncoder().encode('x'.repeat(1_000)));
        controller.close();
      },
    });
    const streamed = await POST(new Request('https://camp.fit/api/admin/chat', {
      method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: stream, duplex: 'half',
    } as RequestInit));
    expect(streamed.status).toBe(413);
    expect(received).toHaveLength(0);
    expect(runChatToolMock).not.toHaveBeenCalled();
  });

  it('runs an explicit report deterministically without the model', async () => {
    const response = await post({ message: 'Show failures', tool: 'failures', query: 'ignored' });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ reply: 'failures: 2 listings need a look.', mode: 'tools', tool: 'failures', card: report('failures').card });
    expect(runChatToolMock).toHaveBeenCalledWith(ADMIN.access, 'failures', undefined);
    expect(received).toHaveLength(0);
  });

  it('passes only a sanitized camp name to the listing report', async () => {
    await post({ message: '', tool: 'listing', query: 'Camp Alpine"; --' });
    expect(runChatToolMock).toHaveBeenCalledWith(ADMIN.access, 'listing', 'Camp Alpine --');
  });

  it('keeps usage admin only', async () => {
    requireAdminAccessMock.mockResolvedValue(MODERATOR);
    const response = await post({ message: 'usage', tool: 'usage' });
    expect(response.status).toBe(403);
    expect(runChatToolMock).not.toHaveBeenCalled();
  });

  it('answers free text with the crawler model: one forced selection, one grounded answer', async () => {
    replies = [toolUse({ tool: 'failures' }), text('Two listings failed, led by Camp Alpine. The card below has the details.')];
    const response = await post({
      message: 'What failed overnight?',
      history: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello. Ask about health, work or failures.' }],
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      reply: 'Two listings failed, led by Camp Alpine. The card below has the details.',
      mode: 'model',
      model: 'glm-5.2',
      tool: 'failures',
      card: report('failures').card,
    });

    expect(received).toHaveLength(2);
    const [select, answer] = received as [Record<string, any>, Record<string, any>];
    expect(select.model).toBe('glm-5.2');
    expect(select.tool_choice).toEqual({ type: 'tool', name: 'choose_report' });
    expect(select.max_tokens).toBe(CHAT_LIMITS.selectionTokens);
    expect(select.tools).toHaveLength(1);
    expect(answer.tools).toBeUndefined();
    expect(answer.max_tokens).toBe(CHAT_LIMITS.answerTokens);
    const sent = JSON.stringify(received);
    expect(sent).not.toMatch(/alpine\.example|owner@|\/admin\/|"c-1"|campId|href|admin@campfit/);
    expect(sent).toContain('Camp Alpine');
  });

  it('uses the configured retry model when asked', async () => {
    replies = [toolUse({ tool: 'health' }), text('All recent runs finished.')];
    const response = await post({ message: 'Is the crawler healthy?', model: 'retry' });
    expect(await response.json()).toMatchObject({ mode: 'model', model: 'glm-5.4', tool: 'health' });
    expect((received[0] as { model: string }).model).toBe('glm-5.4');
  });

  it('uses a selected model for both calls, refuses stale choices and leaves the next default alone', async () => {
    replies = [toolUse({ tool: 'health' }), text('Daily refresh is ready.'), toolUse({ tool: 'health' }), text('All fine.')];
    const choice = { message: 'Is the crawler running?', model: 'glm-4.6@zai' };
    expect(await (await post(choice)).json()).toMatchObject({ mode: 'model', model: 'glm-4.6' });
    state.keyAvailable = false;
    expect((await post(choice)).status).toBe(400);
    state.keyAvailable = true;
    expect((await post({ ...choice, model: 'other@zai' })).status).toBe(400);
    expect(await (await post({ message: choice.message })).json()).toMatchObject({ model: 'glm-5.2' });
    expect(received.map(call => call.model)).toEqual(['glm-4.6', 'glm-4.6', 'glm-5.2', 'glm-5.2']);
  });

  it('falls back to the live report when no credential is configured', async () => {
    state.keyAvailable = false;
    const body = await (await post({ message: 'Which reviews are pending?' })).json();
    expect(body).toMatchObject({ mode: 'tools', tool: 'reviews', card: report('reviews').card });
    expect(body.model).toBeUndefined();
    expect(body.reply).toMatch(/^Model unavailable \(no credential is configured\)\./);
    expect(received).toHaveLength(0);
  });

  it('falls back when the provider fails, without exposing the failure', async () => {
    replies = [{ status: 500, body: { type: 'error', error: { type: 'api_error', message: 'secret upstream detail' } } }];
    const body = await (await post({ message: 'How is coverage?' })).json();
    expect(body).toMatchObject({ mode: 'tools', tool: 'coverage' });
    expect(JSON.stringify(body)).not.toContain('secret upstream detail');
    expect(received).toHaveLength(1);
  });

  it('falls back when the model picks something outside the allowlist', async () => {
    replies = [toolUse({ tool: 'run_sql', query: 'DELETE FROM "Camp"' })];
    const body = await (await post({ message: 'Where should I start?' })).json();
    expect(body).toMatchObject({ mode: 'tools', tool: 'work' });
    expect(runChatToolMock).toHaveBeenCalledTimes(1);
    expect(runChatToolMock).toHaveBeenCalledWith(ADMIN.access, 'work', undefined);
  });

  it('never lets the model claim a change, and points flags to the card', async () => {
    replies = [toolUse({ tool: 'listing', query: 'Camp Alpine' }), text('I have flagged Camp Alpine for review.')];
    const body = await (await post({ message: 'Flag Camp Alpine because the dates are wrong' })).json();
    expect(body.mode).toBe('tools');
    expect(body.tool).toBe('listing');
    expect(body.reply).not.toMatch(/I have flagged/);
    expect(body.reply).toContain('Staff flag control');
    expect(runChatToolMock).toHaveBeenCalledWith(ADMIN.access, 'listing', 'Camp Alpine');
  });

  it('answers "What can you help with?" without a model call or a report, even offline', async () => {
    state.keyAvailable = false;
    const response = await post({ message: 'What can you help with?' });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await response.json();
    expect(body).toMatchObject({ mode: 'tools', tool: 'work', card: { title: 'What Ask CampFit can do' } });
    expect(body.reply).toMatch(/^I'm Ask CampFit\./);
    expect(body.reply).not.toMatch(/Model unavailable/);
    expect(body.reply).toContain('Model usage');
    expect(received).toHaveLength(0);
    expect(runChatToolMock).not.toHaveBeenCalled();
  });

  it('gives a moderator help for the page they are on, without admin-only actions', async () => {
    requireAdminAccessMock.mockResolvedValue(MODERATOR);
    const body = await (await post({ message: 'hi, what can I do here?', page: 'crawl-monitor' })).json();
    expect(body).toMatchObject({ mode: 'tools', tool: 'health', card: { title: 'Ask CampFit on Crawl monitor' } });
    expect(body.reply).toContain("You're on Crawl monitor");
    expect(body.reply).not.toMatch(/Model usage|use Staff flag|read the saved website/);
    expect(received).toHaveLength(0);
    expect(runChatToolMock).not.toHaveBeenCalled();
  });

  it('rejects a page that is not a known key, such as a raw path', async () => {
    for (const page of ['/admin/camps/c-1', 'camp?tab=1', '__proto__', 7]) {
      const response = await post({ message: 'What is missing here?', page });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: 'Unknown page.' });
    }
    expect(received).toHaveLength(0);
    expect(runChatToolMock).not.toHaveBeenCalled();
  });

  it('sends the model only the fixed page label and its reports, and falls back to the page report', async () => {
    replies = [toolUse({ tool: 'failures' }), text('Two listings failed. The card below has the details.')];
    const body = await (await post({ message: 'Anything wrong here?', page: 'listing-checks' })).json();
    expect(body).toMatchObject({ mode: 'model', tool: 'failures' });
    expect(JSON.stringify(received[0])).toContain('Listing checks');
    expect(JSON.stringify(received[1])).toContain('Listing checks');
    expect(JSON.stringify(received)).not.toMatch(/crawl-failures|\/admin\/|"c-1"|campId|href/);

    received = [];
    state.keyAvailable = false;
    const offline = await (await post({ message: 'Anything I should know?', page: 'listing-checks' })).json();
    expect(offline).toMatchObject({ mode: 'tools', tool: 'failures' });
    expect(received).toHaveLength(0);
  });

  it('hides report failures behind a generic error', async () => {
    runChatToolMock.mockRejectedValue(new Error('connection to db.internal refused'));
    const response = await post({ message: '', tool: 'health' });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'The live report is unavailable right now.' });
  });

  it('rate limits each user', async () => {
    for (let i = 0; i < CHAT_LIMITS.requestsPerMinute; i++) {
      expect((await post({ message: '', tool: 'health' })).status).toBe(200);
    }
    const limited = await post({ message: '', tool: 'health' });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toMatch(/^\d+$/);
    expect(limited.headers.get('cache-control')).toBe('no-store');
    expect(await limited.json()).toEqual({ error: 'Too many chat requests. Try again shortly.' });

    requireAdminAccessMock.mockResolvedValue(MODERATOR);
    expect((await post({ message: '', tool: 'health' })).status).toBe(200);
  });
});
