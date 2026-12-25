import { expect, test, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);
test.afterEach(() => getTestPool().query('TRUNCATE "AgentKey"'));

async function login(page: Page, role: string, next: string) {
  await page.goto('/auth/login?next=' + next);
  await page.getByPlaceholder('you@example.com').fill(role + '@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL('http://127.0.0.1:3198' + next);
}

test('staff connect an assistant, use it and end it', async ({ page, request }) => {
  await login(page, 'moderator', '/admin/assistants');
  await page.setViewportSize({ width: 375, height: 800 });
  await page.getByLabel('Which assistant is it for?').fill('Claude');
  await page.getByRole('button', { name: 'Make a key' }).click();
  const made = page.getByRole('status', { name: 'New key' });
  await expect(made).toContainText('The key isn’t shown again.');
  const key = await made.getByRole('textbox', { name: 'And the key, as a bearer token' }).inputValue();
  await expect(made.getByRole('textbox', { name: 'For Claude Code, run this' })).toHaveValue(new RegExp(`^claude mcp add --transport http campfit http://127\\.0\\.0\\.1:3198/api/assistant-tools .*${key}`));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

  const list = () => request.post('/api/assistant-tools', {
    headers: { authorization: `Bearer ${key}`, accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
  });
  const names = (await (await list()).json()).result.tools.map((tool: { name: string }) => tool.name);
  expect(names).toContain('health');
  expect(names).not.toContain('usage');

  await page.reload();
  await expect(made).toHaveCount(0);
  await expect(page.getByText(/Last used/)).toBeVisible();
  await page.getByRole('button', { name: 'End this key: Claude' }).click();
  await expect(page.getByRole('heading', { name: 'Your keys' })).toHaveCount(0);
  expect((await list()).status()).toBe(401);
});

test('a parent has no assistants page', async ({ page }) => {
  await login(page, 'parent', '/contact');
  await page.goto('/admin/assistants');
  await expect(page.getByRole('heading', { name: 'Assistants' })).toHaveCount(0);
});
