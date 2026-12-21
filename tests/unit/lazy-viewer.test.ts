import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { lazyViewer } from '@/lib/lazy-viewer';

describe('lazyViewer', () => {
  it('looks nothing up until a read needs the viewer', () => {
    const load = vi.fn(async () => ({ staff: false, userId: 'parent' }));
    lazyViewer(load);
    expect(load).not.toHaveBeenCalled();
  });

  it('shares one lookup across concurrent and later callers', async () => {
    const load = vi.fn(async () => ({ staff: true, userId: 'staff' }));
    const viewer = lazyViewer(load);
    const [a, b] = await Promise.all([viewer(), viewer()]);
    expect(await viewer()).toBe(a);
    expect(b).toBe(a);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('never shares a lookup between requests', async () => {
    let n = 0;
    const load = async () => ({ staff: false, userId: `request-${++n}` });
    const first = lazyViewer(load);
    const second = lazyViewer(load);
    expect((await first()).userId).toBe('request-1');
    expect((await second()).userId).toBe('request-2');
    expect((await first()).userId).toBe('request-1');
  });
});

describe('pilot reads on family pages', () => {
  const pages = ['app/c/[community]/camps/[slug]/page.tsx', 'app/c/[community]/compare/page.tsx', 'app/dashboard/page.tsx'];

  it.each(pages)('%s makes one viewer per request, inside the page', (path) => {
    const source = readFileSync(path, 'utf8');
    const page = source.slice(source.indexOf('export default'));
    expect(page.match(/lazyViewer\(/g)).toHaveLength(1);
    expect(source.slice(0, source.indexOf('export default'))).not.toMatch(/lazyViewer\(\(/);
    expect(source).not.toMatch(/\b(careViewer|availabilityViewer|eventViewer)\(/);
    expect(source.match(/\bprepViewer\(/g)).toHaveLength(1);
  });
});
