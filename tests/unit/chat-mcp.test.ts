/**
 * The admin chat action tools: the shared definitions and parser, and the
 * real @modelcontextprotocol/server Streamable HTTP server behind
 * POST /api/admin/chat/mcp. Access and the listing lookup are stubbed at their
 * import boundaries, so no database, session or network is used.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requireAdminAccessMock, queryMock } = vi.hoisted(() => ({
  requireAdminAccessMock: vi.fn(),
  queryMock: vi.fn(),
}));

vi.mock('@/lib/admin/access', () => ({ requireAdminAccess: requireAdminAccessMock }));
vi.mock('@/lib/db', () => ({ getPool: () => ({ query: queryMock }) }));

import { DELETE, GET, POST } from '@/app/api/admin/chat/mcp/route';
import { CHAT_ACTION_NAMES, chatActionTools, parseChatAction } from '@/lib/admin/chat-action-tools';
import { CHAT_MCP_BODY_MAX } from '@/lib/admin/chat-mcp';

const ADMIN = { userId: 'u1', email: 'admin@example.test', isAdmin: true, isModerator: false, communities: [] };
const MODERATOR = { userId: 'u2', email: 'mod@example.test', isAdmin: false, isModerator: true, communities: ['denver'] };
const PROTOCOL = '2025-11-25';

type Listing = { communitySlug: string | null; proposals: string[] } | null;
let listing: Listing;

function call(body: unknown, headers: Record<string, string> = {}) {
  return POST(new Request('https://campfit.test/api/admin/chat/mcp', {
    method: 'POST',
    headers: {
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-campfit-camp': 'camp-1',
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }));
}

const rpc = (id: number, method: string, params: Record<string, unknown> = {}) => ({ jsonrpc: '2.0', id, method, params });

async function initialize(headers: Record<string, string> = {}) {
  const res = await call(rpc(1, 'initialize', {
    protocolVersion: PROTOCOL,
    capabilities: {},
    clientInfo: { name: 'campfit-test', version: '0.0.0' },
  }), headers);
  return { res, json: await res.json() };
}

const after = (headers: Record<string, string> = {}) => ({ 'mcp-protocol-version': PROTOCOL, ...headers });

async function listTools(headers: Record<string, string> = {}) {
  const res = await call(rpc(2, 'tools/list'), after(headers));
  expect(res.status).toBe(200);
  const json = await res.json();
  return (json.result.tools as Array<{ name: string; inputSchema: Record<string, unknown> }>);
}

async function callTool(name: string, args: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  const res = await call(rpc(3, 'tools/call', { name, arguments: args }), after(headers));
  return { res, json: await res.json() };
}

beforeEach(() => {
  requireAdminAccessMock.mockReset().mockResolvedValue({ access: ADMIN });
  listing = { communitySlug: 'denver', proposals: ['prop-1'] };
  queryMock.mockReset().mockImplementation(async (_sql: string, [campId, proposalId]: [string, string | null]) => {
    if (!listing || campId !== 'camp-1') return { rows: [] };
    return { rows: [{ communitySlug: listing.communitySlug, proposal: !!proposalId && listing.proposals.includes(proposalId) }] };
  });
});

describe('chatActionTools', () => {
  it('offers recrawl to everyone, review only with a proposal and the rest to admins', () => {
    expect(chatActionTools(false, false).map(t => t.name)).toEqual(['prepare_recrawl']);
    expect(chatActionTools(false, true).map(t => t.name)).toEqual(['prepare_recrawl', 'review_changes']);
    expect(chatActionTools(true, false).map(t => t.name)).toEqual(['prepare_recrawl', 'read_website', 'edit_listing', 'add_evidence']);
    expect(chatActionTools(true, true).map(t => t.name)).toEqual([...CHAT_ACTION_NAMES]);
  });

  it('takes no arguments except one edit command', () => {
    for (const tool of chatActionTools(true, true)) {
      expect(tool.inputSchema.additionalProperties).toBe(false);
      expect(Object.keys(tool.inputSchema.properties as object)).toEqual(tool.name === 'edit_listing' ? ['command'] : []);
    }
  });
});

describe('parseChatAction', () => {
  it('reads allowed actions without arguments', () => {
    expect(parseChatAction('prepare_recrawl', {}, false, false)).toEqual({ name: 'prepare_recrawl' });
    expect(parseChatAction('prepare_recrawl', undefined, false, false)).toEqual({ name: 'prepare_recrawl' });
    expect(parseChatAction('review_changes', {}, false, true)).toEqual({ name: 'review_changes' });
    expect(parseChatAction('add_evidence', {}, true, false)).toEqual({ name: 'add_evidence' });
  });

  it('reads one valid edit command', () => {
    expect(parseChatAction('edit_listing', { command: ' set city to Boulder ' }, true, false))
      .toEqual({ name: 'edit_listing', command: 'set city to Boulder' });
  });

  it('refuses unknown, unoffered and malformed actions', () => {
    expect(parseChatAction('delete_camp', {}, true, true)).toBeNull();
    expect(parseChatAction(7, {}, true, true)).toBeNull();
    expect(parseChatAction('review_changes', {}, true, false)).toBeNull();
    expect(parseChatAction('read_website', {}, false, true)).toBeNull();
    expect(parseChatAction('edit_listing', { command: 'set city to Boulder' }, false, true)).toBeNull();
    expect(parseChatAction('prepare_recrawl', { campId: 'camp-2' }, true, true)).toBeNull();
    expect(parseChatAction('prepare_recrawl', [], true, true)).toBeNull();
    expect(parseChatAction('edit_listing', {}, true, false)).toBeNull();
    expect(parseChatAction('edit_listing', { command: 'set city to Boulder', campId: 'x' }, true, false)).toBeNull();
    expect(parseChatAction('edit_listing', { command: 'what is the city?' }, true, false)).toBeNull();
    expect(parseChatAction('edit_listing', { command: 'set city to Boulder and set zip to 80301' }, true, false)).toBeNull();
    expect(parseChatAction('edit_listing', { command: 42 }, true, false)).toBeNull();
  });
});

describe('POST /api/admin/chat/mcp protocol', () => {
  it('initializes statelessly, lists the tools and prepares an action', async () => {
    const { res, json } = await initialize({ 'x-campfit-proposal': 'prop-1' });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('mcp-session-id')).toBeNull();
    expect(json.result.serverInfo.name).toBe('campfit-admin-chat');
    expect(json.result.capabilities.tools).toBeDefined();

    const tools = await listTools({ 'x-campfit-proposal': 'prop-1' });
    expect(tools.map(t => t.name)).toEqual([...CHAT_ACTION_NAMES]);
    const edit = tools.find(t => t.name === 'edit_listing')!;
    expect(edit.inputSchema).toMatchObject({ type: 'object', required: ['command'], additionalProperties: false });
    expect(Object.keys(edit.inputSchema.properties as object)).toEqual(['command']);
    expect(tools.find(t => t.name === 'prepare_recrawl')!.inputSchema).toMatchObject({ properties: {}, additionalProperties: false });

    const recrawl = await callTool('prepare_recrawl', {}, { 'x-campfit-proposal': 'prop-1' });
    expect(recrawl.res.status).toBe(200);
    expect(recrawl.json.result.isError).toBeFalsy();
    expect(recrawl.json.result.structuredContent).toEqual({ name: 'prepare_recrawl' });
    expect(recrawl.json.result.content[0].text).toMatch(/Nothing has started/);

    const editCall = await callTool('edit_listing', { command: 'set city to Boulder' });
    expect(editCall.json.result.structuredContent).toEqual({ name: 'edit_listing', command: 'set city to Boulder' });
    expect(JSON.stringify(editCall.json.result.content)).not.toMatch(/Boulder|camp-1|example\.test|https?:/);
  });

  it('binds the proposal from the header and filters review_changes to it', async () => {
    expect((await listTools()).map(t => t.name)).not.toContain('review_changes');
    const review = await callTool('review_changes');
    expect(review.json.result?.structuredContent).toBeUndefined();
    expect(review.json.result?.isError ?? !!review.json.error).toBe(true);

    const ok = await callTool('review_changes', {}, { 'x-campfit-proposal': 'prop-1' });
    expect(ok.json.result.structuredContent).toEqual({ name: 'review_changes' });

    const other = await callTool('review_changes', {}, { 'x-campfit-proposal': 'prop-2' });
    expect(other.res.status).toBe(404);
  });

  it('gives an in-scope moderator only recrawl and review', async () => {
    requireAdminAccessMock.mockResolvedValue({ access: MODERATOR });
    expect((await listTools({ 'x-campfit-proposal': 'prop-1' })).map(t => t.name)).toEqual(['prepare_recrawl', 'review_changes']);
    expect(requireAdminAccessMock).toHaveBeenLastCalledWith({ allowModerator: true });
    for (const name of ['read_website', 'edit_listing', 'add_evidence']) {
      const denied = await callTool(name, name === 'edit_listing' ? { command: 'set city to Boulder' } : {});
      expect(denied.json.result?.structuredContent).toBeUndefined();
      expect(denied.json.result?.isError ?? !!denied.json.error).toBe(true);
    }
  });

  it('refuses a moderator outside the listing community', async () => {
    requireAdminAccessMock.mockResolvedValue({ access: { ...MODERATOR, communities: ['boulder'] } });
    expect((await callTool('prepare_recrawl')).res.status).toBe(404);
    listing = { communitySlug: null, proposals: [] };
    expect((await initialize()).res.status).toBe(404);
  });

  it('refuses model-supplied listing arguments and invalid edits', async () => {
    const extra = await callTool('prepare_recrawl', { campId: 'camp-2' });
    expect(extra.json.result?.structuredContent).toBeUndefined();
    expect(extra.json.result?.isError ?? !!extra.json.error).toBe(true);
    const bad = await callTool('edit_listing', { command: 'tell me the city' });
    expect(bad.json.result?.structuredContent).toBeUndefined();
    expect(bad.json.result?.isError ?? !!bad.json.error).toBe(true);
  });
});

describe('POST /api/admin/chat/mcp guards', () => {
  it('requires a signed-in admin or moderator', async () => {
    requireAdminAccessMock.mockResolvedValue({ error: 'Unauthorized', status: 401 });
    expect((await initialize()).res.status).toBe(401);
    requireAdminAccessMock.mockResolvedValue({ error: 'Forbidden', status: 403 });
    expect((await callTool('prepare_recrawl')).res.status).toBe(403);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('requires a same-origin request', async () => {
    expect((await initialize({ 'sec-fetch-site': 'cross-site' })).res.status).toBe(403);
    expect(requireAdminAccessMock).not.toHaveBeenCalled();
  });

  it('requires strict, small, single JSON-RPC messages', async () => {
    expect((await call(rpc(1, 'tools/list'), { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await call('{"jsonrpc":')).status).toBe(400);
    expect((await call([rpc(1, 'tools/list'), rpc(2, 'tools/list')])).status).toBe(400);
    expect((await call({ id: 1, method: 'tools/list' })).status).toBe(400);
    expect((await call('x'.repeat(CHAT_MCP_BODY_MAX + 1))).status).toBe(413);
    expect(requireAdminAccessMock).not.toHaveBeenCalled();
  });

  it('requires a valid listing header that exists', async () => {
    expect((await initialize({ 'x-campfit-camp': '' })).res.status).toBe(400);
    expect((await initialize({ 'x-campfit-camp': '../camp' })).res.status).toBe(400);
    expect((await initialize({ 'x-campfit-proposal': 'bad id' })).res.status).toBe(400);
    expect((await initialize({ 'x-campfit-camp': 'camp-9' })).res.status).toBe(404);
    const missing = new Request('https://campfit.test/api/admin/chat/mcp', {
      method: 'POST',
      headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: JSON.stringify(rpc(1, 'tools/list')),
    });
    expect((await POST(missing)).status).toBe(400);
  });

  it('keeps no sessions or streams', async () => {
    for (const res of [await GET(), await DELETE()]) {
      expect(res.status).toBe(405);
      expect(res.headers.get('allow')).toBe('POST');
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });
});
