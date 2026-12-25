import { beforeEach, describe, expect, it, vi } from 'vitest';

const { query, runChatTool } = vi.hoisted(() => ({ query: vi.fn(), runChatTool: vi.fn() }));
vi.mock('@/lib/db', () => ({ getPool: () => ({ query }) }));
vi.mock('@/lib/admin/chat-tools', async (original) => ({ ...await original<typeof import('@/lib/admin/chat-tools')>(), runChatTool }));

import { POST } from '@/app/api/assistant-tools/route';
import { endAgentKey, makeAgentKey } from '@/lib/admin/agent-keys';
import { CHAT_LIMITS, resetChatRateLimits } from '@/lib/admin/chat';
import { TOOL_NAMES } from '@/lib/admin/chat-types';

type Row = { id: string; hash: string; name: string; userId: string; email: string; endedAt: Date | null };
let kept: Row[];
let admins: Set<string>;
let areas: Record<string, string[]>;
const person = (userId: string) => ({ userId, email: `${userId}@campfit.invalid`, isAdmin: true, isModerator: false, communities: [] });

beforeEach(() => {
  kept = [];
  admins = new Set(['ada']);
  areas = { mo: ['denver'] };
  resetChatRateLimits();
  runChatTool.mockReset().mockImplementation(async (_access, tool) => ({
    summary: `${tool}: ask ann@example.com or see https://example.com/a`,
    card: { title: 'Report', rows: [{ title: 'Camp Alpine', detail: 'Call 303-555-0100', href: '/admin/camps/secret-id' }] },
  }));
  query.mockReset().mockImplementation(async (sql: string, values: string[]) => {
    const [a, b, c, d] = values;
    if (sql.startsWith('SELECT count')) return { rows: [{ n: kept.filter((k) => k.userId === a && !k.endedAt).length }] };
    if (sql.startsWith('INSERT INTO "AgentKey"')) { kept.push({ id: `k${kept.length}`, hash: a!, name: b!, userId: c!, email: d!, endedAt: null }); return { rows: [] }; }
    if (sql.includes('SET "lastUsedAt"')) return { rows: kept.filter((k) => k.hash === a && !k.endedAt) };
    if (sql.includes('SET "endedAt"')) { const hit = kept.filter((k) => k.id === a && k.userId === b && !k.endedAt); hit.forEach((k) => { k.endedAt = new Date(); }); return { rowCount: hit.length }; }
    if (sql.includes('"isAdmin"')) return { rows: [{ isAdmin: admins.has(a!), tier: 'FREE' }] };
    if (sql.includes('"CommunityModeratorAssignment"')) return { rows: (areas[a!] ?? []).map((communitySlug) => ({ communitySlug, role: 'MODERATOR' })) };
    throw new Error(`Unexpected query: ${sql}`);
  });
});

async function keyFor(userId: string) {
  const made = await makeAgentKey(person(userId), 'Claude');
  if (!made.ok) throw new Error(made.message);
  return made.key;
}
const ask = (key: string | null, method: string, params: object = {}) => POST(new Request('https://camp.fit/api/assistant-tools', {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(key ? { authorization: `Bearer ${key}` } : {}) },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
}));
const names = async (key: string) => (await (await ask(key, 'tools/list')).json()).result.tools.map((tool: { name: string }) => tool.name);

describe('assistant keys', () => {
  it('keeps a hash, never the key', async () => {
    const key = await keyFor('ada');
    expect(key).toMatch(/^cf_[\w-]{43}$/);
    expect(JSON.stringify(query.mock.calls)).not.toContain(key);
  });
  it('refuses a missing, wrong or ended key before reading anything', async () => {
    const key = await keyFor('ada');
    expect(await endAgentKey('someone-else', 'k0')).toBe(false);
    expect((await ask(key, 'tools/list')).status).toBe(200);
    expect(await endAgentKey('ada', 'k0')).toBe(true);
    for (const bad of [null, 'nope', key]) expect((await ask(bad, 'tools/call', { name: 'health', arguments: {} })).status).toBe(401);
    expect(runChatTool).not.toHaveBeenCalled();
  });
  it('gives each person what they may see now, not when the key was made', async () => {
    const [ada, mo] = [await keyFor('ada'), await keyFor('mo')];
    expect(await names(ada)).toEqual([...TOOL_NAMES]);
    expect(await names(mo)).toEqual(TOOL_NAMES.filter((name) => name !== 'usage'));
    await ask(mo, 'tools/call', { name: 'health', arguments: {} });
    expect(runChatTool).toHaveBeenCalledWith(expect.objectContaining({ userId: 'mo', isAdmin: false, communities: ['denver'] }), 'health', undefined);
    admins.clear();
    areas = {};
    for (const key of [ada, mo]) expect((await ask(key, 'tools/list')).status).toBe(401);
  });
  it('leaves out contact details, links and ids, and offers nothing that changes anything', async () => {
    const key = await keyFor('ada');
    const said = JSON.stringify(await (await ask(key, 'tools/call', { name: 'health', arguments: {} })).json());
    expect(said).toContain('Camp Alpine');
    for (const hidden of ['ann@example.com', 'https://example.com', '303-555-0100', 'secret-id']) expect(said).not.toContain(hidden);
    const { tools } = (await (await ask(key, 'tools/list')).json()).result;
    expect(tools.every((tool: { annotations: { readOnlyHint: boolean } }) => tool.annotations.readOnlyHint)).toBe(true);
    expect(JSON.stringify(tools)).not.toMatch(/only prepares/);
  });
  it('slows down a key that asks too often, without slowing its person', async () => {
    const [one, two] = [await keyFor('ada'), await keyFor('ada')];
    for (let i = 0; i < CHAT_LIMITS.requestsPerMinute; i++) await ask(one, 'tools/list');
    expect((await ask(one, 'tools/list')).status).toBe(429);
    expect((await ask(two, 'tools/list')).status).toBe(200);
  });
});
