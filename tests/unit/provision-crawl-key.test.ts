import { expect, it, vi } from 'vitest';
import { provisionCrawlKey } from '../../scripts/provision-crawl-key.mjs';

const env = {
  GITHUB_REPOSITORY: 'briananderson1222/campfit', GITHUB_REF: 'refs/heads/main',
  VERCEL_PROJECT_ID: 'prj_test', VERCEL_ORG_ID: 'team_test', VERCEL_TOKEN: 'fixture-token',
  ZAI_API_KEY: 'fixture-only',
};
const key = 'ZAI_API_KEY';

it('creates only a missing production secret without replacing preview or existing values', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ envs: [{ key, target: ['preview'] }] }))
    .mockResolvedValueOnce(Response.json({ created: { key, type: 'sensitive' }, failed: [] }));
  await expect(provisionCrawlKey(env, request)).resolves.toMatch(/Created/);
  const [[url, read], [post, write]] = request.mock.calls;
  expect(url).toBe('https://api.vercel.com/v10/projects/prj_test/env?teamId=team_test&decrypt=false');
  expect(read.body).toBeUndefined();
  expect(post).toBe('https://api.vercel.com/v10/projects/prj_test/env?teamId=team_test&upsert=false');
  expect(write).toMatchObject({ method: 'POST', redirect: 'error' });
  expect(JSON.parse(write.body)).toEqual({ key, type: 'sensitive', value: env.ZAI_API_KEY, target: ['production'] });
});

it.each([['production'], [['preview', 'production']]])('leaves existing production values alone', async target => {
  const request = vi.fn().mockResolvedValue(Response.json([{ key, target }]));
  await expect(provisionCrawlKey(env, request)).resolves.toMatch(/unchanged/);
  expect(request).toHaveBeenCalledTimes(1);
});

it('refuses other branches, repositories and missing settings', async () => {
  const request = vi.fn();
  for (const patch of [{ GITHUB_REF: 'refs/heads/staging' }, { GITHUB_REPOSITORY: 'other/repo' }, { VERCEL_TOKEN: '' }]) {
    await expect(provisionCrawlKey({ ...env, ...patch }, request)).rejects.toThrow(/CampFit main/);
  }
  expect(request).not.toHaveBeenCalled();
});

it('stops on hidden production settings, missing keys, and denied access', async () => {
  for (const response of [Response.json({ envs: [], hiddenProductionEnvCount: 1 }), Response.json([]), new Response('fixture-only', { status: 403 })]) {
    const request = vi.fn().mockResolvedValueOnce(response);
    await expect(provisionCrawlKey({ ...env, ZAI_API_KEY: '' }, request)).rejects.toThrow(/metadata|Missing GitHub|could not check/);
    expect(request).toHaveBeenCalledTimes(1);
  }
});

it('never prints a rejected write or retries with overwrite', async () => {
  for (const response of [Response.json({ failed: [{ value: env.ZAI_API_KEY }] }), new Response(env.ZAI_API_KEY, { status: 409 })]) {
    const request = vi.fn().mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(response);
    await expect(provisionCrawlKey(env, request)).rejects.toThrow(/^Vercel (could not create|did not confirm creation of) the production crawl credential\.$/);
    expect(request).toHaveBeenCalledTimes(2);
  }
});
