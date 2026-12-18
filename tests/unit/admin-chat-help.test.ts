import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelInvocationRequest, ModelInvocationResult, ModelRuntime } from '@kontourai/relay';

// No database, network or credential: the report runner and schedule are
// stubbed at their import boundaries, and every model is a recording stub.
vi.mock('@/lib/admin/chat-tools', () => ({ runChatTool: vi.fn(async () => { throw new Error('no database in unit tests'); }) }));
vi.mock('@/lib/admin/schedule-repository', () => ({ getSchedule: vi.fn(async () => ({ retryModel: 'glm-5.4' })) }));

import type { AdminAccess } from '@/lib/admin/access';
import {
  answerChat,
  helpTopic,
  parseChatRequest,
  resetChatRateLimits,
  routeMessage,
  type ChatDeps,
} from '@/lib/admin/chat';
import { chatPageForPath } from '@/lib/admin/chat-page';
import { TOOL_NAMES, type ChatReport, type ToolName } from '@/lib/admin/chat-types';

const ADMIN: AdminAccess = { userId: 'admin-1', email: 'admin@campfit.test', isAdmin: true, isModerator: false, communities: [] };
const MODERATOR: AdminAccess = { userId: 'mod-1', email: 'mod@campfit.test', isAdmin: false, isModerator: true, communities: ['denver'] };
const MODERATOR_TOOLS = TOOL_NAMES.filter(tool => tool !== 'usage');
const UUID = '7f1c9a1e-1111-4222-8333-444455556666';

beforeEach(() => resetChatRateLimits());

function report(tool: ToolName): ChatReport {
  return {
    summary: `${tool} summary: 3 items need attention.`,
    card: {
      title: `${tool} card`,
      rows: [{ title: 'Camp Alpine', detail: 'Failed twice', href: `/admin/camps/${UUID}`, campId: UUID }],
    },
  };
}

function result(partial: Partial<ModelInvocationResult>): ModelInvocationResult {
  return { provider: 'stub', model: 'glm-5.2', outputText: '', toolCalls: [], usage: {}, latencyMs: 1, ...partial };
}
const choose = (input: unknown) => result({ toolCalls: [{ id: 't1', name: 'choose_report', input }] });

function stubRuntime(...answers: ModelInvocationResult[]) {
  const requests: ModelInvocationRequest[] = [];
  const runtime: ModelRuntime = {
    id: 'stub',
    capabilities: () => ({ structuredTools: true, streaming: false, abort: true, usage: true }),
    async invoke(request) {
      requests.push(request);
      const next = answers.shift();
      if (!next) throw new Error('unexpected call');
      return next;
    },
  };
  return { runtime, requests };
}

function deps(runtime: ModelRuntime | null, overrides: Partial<ChatDeps> = {}) {
  const runTool = vi.fn(async (_access: AdminAccess, tool: ToolName) => report(tool));
  const resolveModel = vi.fn(async () => runtime
    ? { ok: true as const, value: { runtime, model: 'glm-5.2' } }
    : { ok: false as const, reason: 'credentials' as const });
  return { runTool, resolveModel, now: () => Date.now(), ...overrides };
}

describe('helpTopic', () => {
  it.each([
    'What can you help with?',
    'what can you help me with',
    'What can you do?',
    'Hi',
    'hello!',
    'Hey there',
    'Good morning, CampFit',
    'help',
    'Help please',
    'How does this work?',
    'how do I use this?',
    'What should I ask?',
    'Who are you?',
    "What's this?",
    'hi, what can you help with today?',
    '👋',
  ])('%s → general', (message) => {
    expect(helpTopic(message)).toBe('general');
  });

  it.each([
    'What is this page for?',
    "what's this page about",
    'What can I do here?',
    'how do I use this page',
    'What can you help with on this page?',
    'Explain this page',
  ])('%s → page', (message) => {
    expect(helpTopic(message)).toBe('page');
  });

  it.each([
    'What needs my attention today?',
    'Where should I start?',
    'hi, what failed overnight?',
    'Help me find the failed crawls',
    'Can you help with Camp Alpine?',
    'What can you tell me about Camp Alpine?',
    'Flag Camp Alpine because the dates are wrong',
    'How is coverage?',
    'what is wrong on this page?',
    'status?',
    'hiking camps missing dates',
    'x'.repeat(200),
  ])('%s → not help', (message) => {
    expect(helpTopic(message)).toBeNull();
  });
});

describe('deterministic help', () => {
  it('answers "What can you help with?" with zero model calls and no report, even when the model is offline', async () => {
    const d = deps(null);
    const response = await answerChat(ADMIN, { message: 'What can you help with?' }, d);
    expect(d.resolveModel).not.toHaveBeenCalled();
    expect(d.runTool).not.toHaveBeenCalled();
    expect(response.mode).toBe('tools');
    expect(response.model).toBeUndefined();
    expect(response.tool).toBe('work');
    expect(response.reply).not.toMatch(/Model unavailable|unavailable|work queue report|summary/i);
    expect(response.reply).toMatch(/^I'm Ask CampFit\./);
    expect(response.reply).toContain('all communities');
    // Every report an admin can read, named as the report buttons name them.
    for (const label of ['Site health', 'Top priorities', 'Recent failures', 'Review queue', 'Coverage', 'Model usage']) {
      expect(response.reply).toContain(label);
    }
    expect(response.reply).toContain('Tell me about Camp Alpine');
    // The camp/proposal investigation panel and its confirmed writes.
    expect(response.reply).toMatch(/Ask CampFit panel/);
    expect(response.reply).toMatch(/read the saved website/);
    expect(response.reply).toMatch(/confirm before it is created/);
    expect(response.reply).toMatch(/applied in Survey/);
    expect(response.reply).toMatch(/Staff flag on its report card and confirm/);
    expect(response.card.title).toBe('What Ask CampFit can do');
    expect(response.card.rows?.map(row => row.title)).toContain('Model usage');
    expect(JSON.stringify(response.card)).not.toMatch(/href|campId|\/admin/);
  });

  it('does not use a model turn, so a greeting never spends the per-minute model budget', async () => {
    const d = deps(null);
    for (let i = 0; i < 20; i++) await answerChat(ADMIN, { message: 'hi' }, d);
    expect(d.resolveModel).not.toHaveBeenCalled();
    await answerChat(ADMIN, { message: 'What failed overnight?' }, d);
    expect(d.resolveModel).toHaveBeenCalledTimes(1);
  });

  it('is role accurate for a moderator', async () => {
    const d = deps(null);
    const response = await answerChat(MODERATOR, { message: 'hello' }, d);
    expect(d.resolveModel).not.toHaveBeenCalled();
    expect(d.runTool).not.toHaveBeenCalled();
    expect(response.reply).toContain('your communities');
    expect(response.reply).not.toMatch(/Model usage|token spend|all communities/);
    expect(response.reply).toMatch(/diagnose what is missing/);
    expect(response.reply).toMatch(/Reading websites, adding evidence and creating reviews are for site admins/);
    expect(response.reply).toMatch(/Staff flags from report cards are created by site admins/);
    expect(response.reply).not.toMatch(/use Staff flag/);
    expect(response.card.rows?.map(row => row.title)).not.toContain('Model usage');
  });

  it('tailors help to the page, leading with its reports', async () => {
    const d = deps(null);
    const response = await answerChat(ADMIN, { message: 'What can I do here?', page: 'listing-checks' }, d);
    expect(d.resolveModel).not.toHaveBeenCalled();
    expect(d.runTool).not.toHaveBeenCalled();
    expect(response.tool).toBe('failures');
    expect(response.card.title).toBe('Ask CampFit on Source checks');
    expect(response.reply).toContain("You're on Source checks: Camps the crawler could not confirm on the provider page, with failed crawls, blocked sources and retries.");
    expect(response.reply).toContain('For this page, try Recent failures, Site health or Coverage, or ask');
    expect(response.card.rows?.[0]?.title).toBe('Recent failures');
  });

  it('points to the investigation panel on a camp or proposal page, by role', async () => {
    const admin = await answerChat(ADMIN, { message: 'what can you help with?', page: 'camp-change' }, deps(null));
    expect(admin.reply).toContain('To investigate this proposal, use the Ask CampFit panel on this page: ask what is missing, read the saved website, or add a screenshot.');
    const moderator = await answerChat(MODERATOR, { message: 'what can you help with?', page: 'camp' }, deps(null));
    expect(moderator.reply).toContain('To investigate this camp, use the Ask CampFit panel on this page to diagnose what is missing');
    expect(moderator.reply).not.toMatch(/read the saved website,/);
  });

  it('drops admin-only page reports for a moderator', async () => {
    const response = await answerChat(MODERATOR, { message: 'what is this page for?', page: 'crawl-monitor' }, deps(null));
    expect(response.reply).toContain('For this page, try Site health, Recent failures or Added links,');
    expect(response.reply).not.toMatch(/Model usage/);
  });

  it('asks for a page when "this page" help comes from the dashboard', async () => {
    const response = await answerChat(ADMIN, { message: 'What is this page for?' }, deps(null));
    expect(response.reply).toMatch(/^Open Ask CampFit from an admin page/);
    expect(response.tool).toBe('work');
  });

  it('still lets an explicit report win over a help-like message', async () => {
    const d = deps(null);
    const response = await answerChat(ADMIN, { message: 'help', tool: 'health' }, d);
    expect(response.card.title).toBe('health card');
    expect(d.runTool).toHaveBeenCalledWith(ADMIN, 'health', undefined);
  });
});

describe('page requests', () => {
  it('accepts a known page key and rejects anything else', () => {
    expect(parseChatRequest({ message: 'x', page: 'camp' })).toEqual({ ok: true, request: { message: 'x', page: 'camp' } });
    expect(parseChatRequest({ message: 'x', page: chatPageForPath(`/admin/review/${UUID}`)!.key }))
      .toEqual({ ok: true, request: { message: 'x', page: 'camp-change' } });
    for (const page of [
      '', 'Camp', '/admin/camps', `/admin/camps/${UUID}`, `camp/${UUID}`, 'camp?tab=1', 'camp#investigate',
      '__proto__', 'constructor', 'toString', 'people', 'inbox', 'users', 'x'.repeat(500), 1, true, null, {}, ['camp'],
    ]) {
      expect(parseChatRequest({ message: 'x', page }), JSON.stringify(page)).toEqual({ ok: false, status: 400, error: 'Unknown page.' });
    }
  });

  it('falls back to the page report without a model, without overriding a clear topic or a follow-up', async () => {
    expect(routeMessage('anything off?', [...TOOL_NAMES], undefined, 'listing-checks')).toEqual({ tool: 'failures' });
    expect(routeMessage('anything off?')).toEqual({ tool: 'work' });
    expect(routeMessage('How is coverage?', [...TOOL_NAMES], undefined, 'listing-checks')).toEqual({ tool: 'coverage' });
    expect(routeMessage('Tell me about Camp Timberline', [...TOOL_NAMES], undefined, 'listing-checks'))
      .toEqual({ tool: 'listing', query: 'Camp Timberline' });
    const history = [{ role: 'user' as const, content: 'Which reviews are pending?' }, { role: 'assistant' as const, content: '3 reviews' }];
    expect(routeMessage('and the oldest?', [...TOOL_NAMES], history, 'listing-checks')).toEqual({ tool: 'reviews' });
    // An explicit "this page" beats the previous topic.
    expect(routeMessage('what about this page?', [...TOOL_NAMES], history, 'listing-checks')).toEqual({ tool: 'failures' });
    // A moderator never falls back to usage; a bad key is ignored.
    expect(routeMessage('anything?', MODERATOR_TOOLS, undefined, 'crawl-monitor')).toEqual({ tool: 'health' });
    expect(routeMessage('anything?', [...TOOL_NAMES], undefined, '__proto__' as never)).toEqual({ tool: 'work' });
  });

  it('uses the page fallback when the model is offline', async () => {
    const d = deps(null);
    const response = await answerChat(ADMIN, { message: 'anything I should know?', page: 'refresh-queue' }, d);
    expect(response).toMatchObject({ mode: 'tools', tool: 'coverage' });
    expect(response.reply).toMatch(/^Model unavailable \(no credential is configured\)\. Showing the live coverage report\./);
    expect(d.runTool).toHaveBeenCalledWith(ADMIN, 'coverage', undefined);
  });

  it('gives the model only the fixed page label, description and allowed reports', async () => {
    const { runtime, requests } = stubRuntime(choose({ tool: 'coverage' }), result({ outputText: 'Three listings are missing dates.' }));
    const response = await answerChat(ADMIN, { message: 'What is missing on this camp?', page: 'camp' }, deps(runtime));
    expect(response).toMatchObject({ mode: 'model', tool: 'coverage', reply: 'Three listings are missing dates.' });
    const [select, answer] = requests as [ModelInvocationRequest, ModelInvocationRequest];
    const selectSystem = String(select.messages[0]!.content);
    expect(selectSystem).toContain('They have the chat open on the "Camp record" admin page: One camp record: its facts, sessions, sources and recent reviews.');
    expect(selectSystem).toContain('choose from: "coverage", "failures", "reviews".');
    expect(selectSystem).toContain('A clear topic in their latest message, or a follow-up to the earlier conversation, wins over the page.');
    expect(selectSystem).toContain('If nothing fits, choose "coverage".');
    const answerSystem = String(answer.messages[0]!.content);
    expect(answerSystem).toContain('"Camp record" admin page');
    expect(answerSystem).toContain('suggest the Ask CampFit panel on this page');
    expect(answerSystem).toContain('after they confirm');
    const sent = JSON.stringify(requests);
    expect(sent).not.toMatch(/7f1c9a1e|\/admin|href|campId|#investigate/);
  });

  it('keeps admin-only reports and admin actions out of a moderator\'s page prompt', async () => {
    const { runtime, requests } = stubRuntime(choose({ tool: 'health' }), result({ outputText: 'Runs look fine.' }));
    await answerChat(MODERATOR, { message: 'Anything wrong here?', page: 'crawl-monitor' }, deps(runtime));
    const select = String(requests[0]!.messages[0]!.content);
    expect(select).toContain('choose from: "health", "failures", "links".');
    expect(select).not.toContain('"usage"');
    expect(JSON.stringify(requests[0]!.tools)).not.toContain('"usage"');

    const camp = stubRuntime(choose({ tool: 'coverage' }), result({ outputText: 'Two facts are missing.' }));
    await answerChat(MODERATOR, { message: 'What is missing?', page: 'camp' }, deps(camp.runtime));
    const answer = String(camp.requests[1]!.messages[0]!.content);
    expect(answer).toContain('can diagnose it and answer questions about it');
    expect(answer).not.toMatch(/saved website|new review|Staff flag control/);
    expect(answer).toContain('a site admin creates staff flags');
  });

  it('adds role-accurate flag guidance', async () => {
    const response = await answerChat(MODERATOR, { message: 'flag it please', page: 'camp' }, deps(null));
    expect(response.tool).toBe('coverage');
    expect(response.reply).toContain('Staff flags from report cards are created by site admins');
    expect(response.reply).not.toContain('Staff flag control');
  });
});
