import { describe, expect, it, vi } from 'vitest';
import type { AdminAccess } from '@/lib/admin/access';
import { chatHelper } from '@/lib/admin/chat-helper';
import { CHAT_REPORTS } from '@/lib/admin/chat-reports';
import { TOOL_NAMES, type ToolName } from '@/lib/admin/chat-types';

const admin: AdminAccess = { userId: 'a', email: 'a@campfit.invalid', isAdmin: true, isModerator: false, communities: [] };
const moderator: AdminAccess = { ...admin, userId: 'm', isAdmin: false, isModerator: true, communities: ['denver'] };
const run = () => vi.fn(async (_access: AdminAccess, tool: ToolName) => ({ summary: `${tool} report`, card: { title: tool } }));

describe('reports as shared tools', () => {
  it('offers every report to site admins, and all but usage to moderators', () => {
    const names = (access: AdminAccess) => chatHelper.list({ access, run: run() }).map((tool) => tool.name);
    expect(names(admin)).toEqual([...TOOL_NAMES]);
    expect(names(moderator)).toEqual(TOOL_NAMES.filter((name) => name !== 'usage'));
  });
  it('runs a report with the caller’s own access', async () => {
    const reports = run();
    expect(await chatHelper.call({ access: moderator, run: reports }, 'listing', { query: 'Camp Alpine' })).toMatchObject({ state: 'done', report: { summary: 'listing report' } });
    expect(reports).toHaveBeenCalledWith(moderator, 'listing', 'Camp Alpine');
  });
  it('refuses usage to a moderator, unknown reports and unexpected input without reading anything', async () => {
    const reports = run();
    for (const [name, input] of [['usage', {}], ['constructor', {}], ['health', { query: 'x' }], ['listing', { query: 'x'.repeat(81) }], ['listing', { id: 'x' }]] as const) {
      expect((await chatHelper.call({ access: moderator, run: reports }, name, input)).state, name).toBe('refused');
    }
    expect(reports).not.toHaveBeenCalled();
  });
  it('describes every report once', () => {
    for (const name of TOOL_NAMES) for (const text of [CHAT_REPORTS[name].label, CHAT_REPORTS[name].noun, CHAT_REPORTS[name].covers, CHAT_REPORTS[name].about]) expect(text.trim()).not.toBe('');
    expect(new Set(TOOL_NAMES.map((name) => CHAT_REPORTS[name].label)).size).toBe(TOOL_NAMES.length);
  });
});
