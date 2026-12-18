import { describe, expect, it } from 'vitest';
import { CHAT_PAGES, chatPageForPath, isChatPageKey, pageTools, type ChatPageKey } from '@/lib/admin/chat-page';
import { TOOL_NAMES } from '@/lib/admin/chat-types';

const UUID = '7f1c9a1e-1111-4222-8333-444455556666';

describe('chatPageForPath', () => {
  it.each([
    ['/admin/changes', 'camp-changes', 'Camp changes review queue', 'reviews'],
    [`/admin/changes/${UUID}`, 'camp-change', 'Camp change review', 'reviews'],
    ['/admin/provider-changes', 'provider-changes', 'Provider changes review queue', 'reviews'],
    ['/admin/provider-changes/p-42', 'provider-change', 'Provider change review', 'reviews'],
    ['/admin/flags', 'staff-flags', 'Staff flags', 'work'],
    ['/admin/source-checks', 'source-checks', 'Source checks', 'failures'],
    ['/admin/drafts', 'drafts-and-leads', 'Drafts and leads', 'work'],
    ['/admin/camps', 'camps', 'Camps', 'coverage'],
    ['/admin/camps/new', 'new-camp', 'New camp form', 'coverage'],
    [`/admin/camps/${UUID}`, 'camp', 'Camp record', 'coverage'],
    ['/admin/providers', 'providers', 'Providers', 'reviews'],
    ['/admin/providers/new', 'new-provider', 'New provider form', 'reviews'],
    ['/admin/providers/sunrise-adventures', 'provider', 'Provider record', 'reviews'],
    ['/admin/crawls', 'crawl-monitor', 'Crawl monitor', 'health'],
    ['/admin/crawls/refresh', 'refresh-queue', 'Refresh queue (coverage)', 'coverage'],
    ['/admin/crawls/diagnostics', 'crawler-diagnostics', 'Crawler diagnostics', 'failures'],
    ['/admin/discovery', 'discovery-sources', 'Discovery sources', 'health'],
    ['/admin/discovery/agg-9', 'discovery-source', 'Discovery source', 'health'],
    ['/admin/insights', 'insights', 'Insights', 'health'],
  ] as const)('%s → %s', (path, key, label, tool) => {
    expect(chatPageForPath(path)).toEqual({ key, label, tool });
  });

  it('has no context on the Work page, private admin-only pages or unknown paths', () => {
    for (const path of [
      '/admin', '/admin/', '/admin?show=all', '/admin/staff', `/admin/staff/${UUID}`, '/admin/requests', '/admin/users',
      '/admin/changes/survey-fixture', '/admin/unknown', '/admin/camps/x/edit', '/', '', '/camps/abc', '/administrator',
      'admin/changes', '//admin/changes', '/admin//changes', 'https://camp.fit/admin/changes',
    ]) {
      expect(chatPageForPath(path), path).toBeUndefined();
    }
  });

  it('ignores query strings, fragments and a trailing slash, and never echoes the path', () => {
    const page = chatPageForPath(`/admin/camps/${UUID}/?tab=sessions&email=owner@x.example#investigate`);
    expect(page).toEqual({ key: 'camp', label: 'Camp record', tool: 'coverage' });
    expect(chatPageForPath('/admin/crawls/diagnostics?campId=c-1')?.key).toBe('crawler-diagnostics');
    expect(JSON.stringify(page)).not.toMatch(/7f1c9a1e|tab|owner|investigate/);
  });

  it('rejects malformed input without throwing', () => {
    expect(chatPageForPath(undefined as unknown as string)).toBeUndefined();
    expect(chatPageForPath(42 as unknown as string)).toBeUndefined();
    expect(chatPageForPath('/admin/' + 'a'.repeat(600))).toBeUndefined();
    expect(chatPageForPath('/admin/__proto__')).toBeUndefined();
    expect(chatPageForPath('/admin/constructor/x')).toBeUndefined();
  });
});

describe('page keys', () => {
  it('accepts exact keys only', () => {
    expect(isChatPageKey('camp')).toBe(true);
    expect(isChatPageKey('source-checks')).toBe(true);
    for (const value of ['', 'Camp', 'camp ', '/admin/camps', `camp/${UUID}`, 'camp?x=1', '__proto__', 'constructor', 'toString', 'hasOwnProperty', 42, null, {}, ['camp'], 'x'.repeat(100)]) {
      expect(isChatPageKey(value), String(value)).toBe(false);
    }
  });

  it('suggests a report anyone may read, never a lookup that needs a camp name', () => {
    for (const [key, info] of Object.entries(CHAT_PAGES)) {
      expect(TOOL_NAMES, key).toContain(info.tools[0]);
      expect(info.tools[0], key).not.toBe('usage');
      expect(info.tools as readonly string[], key).not.toContain('listing');
      expect(info.label.length, key).toBeLessThanOrEqual(40);
      // Static text only: no links, ids or template placeholders.
      expect(info.about, key).not.toMatch(/https?:|\/admin|\$\{|@/);
    }
  });

  it('drops admin-only reports for people who cannot read them', () => {
    const moderator = TOOL_NAMES.filter(tool => tool !== 'usage');
    expect(pageTools('crawl-monitor' as ChatPageKey, [...TOOL_NAMES])).toEqual(['health', 'failures', 'links', 'usage']);
    expect(pageTools('crawl-monitor', moderator)).toEqual(['health', 'failures', 'links']);
  });
});
