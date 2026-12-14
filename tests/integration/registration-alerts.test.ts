import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { GET } from '@/app/api/cron/notify/route';
import { registrationAlertSummary } from '@/lib/notification-repository';

const send = vi.hoisted(() => vi.fn());
vi.mock('resend', () => ({
  Resend: class {
    emails = { send };
  },
}));

beforeAll(async () => {
  await assertTestDatabase();
  vi.stubEnv('RESEND_API_KEY', 'fixture-only');
  vi.stubEnv('RESEND_FROM_EMAIL', 'alerts@campfit.test');
  vi.stubEnv('CRON_SECRET', 'local-notify');
});

beforeEach(async () => {
  send.mockReset().mockResolvedValue({ data: { id: 'accepted' }, error: null });
  await getTestPool().query(`
    TRUNCATE "Camp", "Provider", "User" CASCADE;
    INSERT INTO "User" (id, email, name) VALUES ('parent','parent@campfit.test','Parent');
    INSERT INTO "Provider" (id,slug,name,domain,"websiteUrl","communitySlug")
      VALUES ('arts','arts','Arts','arts.example','https://arts.example','denver');
    INSERT INTO "Camp" (id,slug,name,"providerId","communitySlug","campType",category,"registrationStatus","registrationOpenDate")
      VALUES ('clay','clay','Pottery & Art','arts','denver','SUMMER_DAY','ARTS','COMING_SOON',CURRENT_DATE + 4);
    INSERT INTO "SavedCamp" (id,"userId","campId") VALUES ('save','parent','clay');
  `);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await getTestPool().query('TRUNCATE "Camp", "Provider", "User" CASCADE');
  await closeTestPool();
});

function notify() {
  return GET(
    new Request('http://localhost/api/cron/notify', {
      headers: { authorization: 'Bearer local-notify' },
    }),
  );
}

it('sends once across simultaneous and daily runs, then alerts again for a moved opening date', async () => {
  await getTestPool().query(`UPDATE "Camp" SET "registrationOpenTime" = '6:00 AM'`);
  await Promise.all([notify(), notify()]);
  expect(await (await notify()).json()).toMatchObject({ sent: 0 });
  expect(send).toHaveBeenCalledTimes(1);
  const [email, options] = send.mock.calls[0];
  expect(email.from).toBe('alerts@campfit.test');
  expect(email.html).toContain('https://camp.fit/c/denver/camps/clay');
  expect(email.html).toContain('Pottery &amp; Art');
  expect(email.html).toContain('at 6:00 AM MT');
  const { rows } = await getTestPool().query('SELECT id,status,"sentAt" FROM "Notification"');
  expect(rows).toEqual([{ id: options.idempotencyKey, status: 'SENT', sentAt: expect.any(Date) }]);
  await getTestPool().query('UPDATE "Camp" SET "registrationOpenDate" = CURRENT_DATE + 5');
  expect(await (await notify()).json()).toMatchObject({ sent: 1 });
  expect(send.mock.calls[1][1].idempotencyKey).not.toBe(options.idempotencyKey);
});

it('retries a failed email and recovers abandoned work with the same delivery key', async () => {
  send.mockResolvedValueOnce({ error: { message: 'Simulated outage' } });
  const first = await notify();
  expect(first.status).toBe(502);
  expect(await first.json()).toEqual({ sent: 0, failed: 1, camps: 1 });
  expect(await registrationAlertSummary()).toEqual({ accepted: 0, failed: 1, pending: 0 });
  expect(await (await notify()).json()).toMatchObject({ sent: 1 });
  expect(send.mock.calls[1][1]).toEqual(send.mock.calls[0][1]);
  expect(await registrationAlertSummary()).toEqual({ accepted: 1, failed: 0, pending: 0 });
  await getTestPool().query(`UPDATE "Notification" SET status = 'PENDING', "sentAt" = NULL,
    "scheduledFor" = "scheduledFor" - INTERVAL '1 hour'`);
  expect(await (await notify()).json()).toMatchObject({ sent: 1 });
  expect(send.mock.calls[2][1]).toEqual(send.mock.calls[0][1]);
  await getTestPool().query(`UPDATE "Notification" SET "scheduledFor" = "scheduledFor" - INTERVAL '8 days'`);
  expect(await registrationAlertSummary()).toEqual({ accepted: 0, failed: 0, pending: 0 });
});

it('keeps an alert retryable when acceptance has no message ID', async () => {
  send.mockResolvedValueOnce({ data: {}, error: null });
  expect((await notify()).status).toBe(502);
  expect(await registrationAlertSummary()).toEqual({ accepted: 0, failed: 1, pending: 0 });
  expect(await (await notify()).json()).toMatchObject({ sent: 1 });
  expect(send.mock.calls[1][1]).toEqual(send.mock.calls[0][1]);
});

it('honors both email preferences and excludes archived providers and camps', async () => {
  for (const sql of [
    'UPDATE "User" SET "notifyEmail" = false',
    'UPDATE "User" SET "notifyEmail" = true; UPDATE "SavedCamp" SET "notifyEmail" = false',
    'UPDATE "SavedCamp" SET "notifyEmail" = true; UPDATE "Provider" SET "archivedAt" = now()',
    'UPDATE "Provider" SET "archivedAt" = NULL; UPDATE "Camp" SET "archivedAt" = now()',
  ]) {
    await getTestPool().query(sql);
    expect(await (await notify()).json()).toMatchObject({ sent: 0 });
  }
  expect(send).not.toHaveBeenCalled();
});

it('requires confirmed opt-in, deduplicates follows, limits delivery and honors one-click unsubscribe', async () => {
  const { digestEnabled, setDigest, runDigests } = await import('@/lib/weekly-digest');
  const { POST, GET: view } = await import('@/app/api/digest/unsubscribe/route');
  const db = getTestPool();
  await db.query(`INSERT INTO "DirectoryFollow" ("userId","communitySlug",filters,seen)
    VALUES ('parent','denver','{}','{}'),('parent','denver','{"category":"ARTS"}','{}')`);
  const owner = { id:'parent', email:'parent@campfit.test', email_confirmed_at:new Date().toISOString() };
  expect(await setDigest(owner,true)).toBe(false);
  vi.stubEnv('CAMPFIT_DIGEST_SENDER_VERIFIED','true');
  try {
    expect(await setDigest({...owner, email_confirmed_at:undefined},true)).toBe(false);
    expect(await setDigest({...owner, email:'other@example.test'},true)).toBe(false);
    expect(await setDigest(owner,true)).toBe(true);
    await Promise.all([runDigests(),runDigests()]);
    expect(send).toHaveBeenCalledTimes(1);
    const email = send.mock.calls[0][0];
    expect(email.text).toContain('1 new camp match ');
    expect(email.text).not.toMatch(/Pottery|ARTS|parent@|denver/i);
    const stop = email.headers['List-Unsubscribe'].slice(1,-1);
    expect(email.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(view().status).toBe(200);
    expect(await digestEnabled(owner.id)).toBe(true);
    await db.query(`UPDATE "WeeklyDigest" SET attempt=now()-interval '8 days'`);
    await runDigests();
    expect(send).toHaveBeenCalledTimes(1);
    await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category)
      VALUES ('new','new','New Art','denver','SUMMER_DAY','ARTS');
      UPDATE "User" SET "notifyEmail"=false`);
    await runDigests();
    expect(send).toHaveBeenCalledTimes(1);
    const unsubscribe = () => POST(new Request(stop,{method:'POST',body:new URLSearchParams({'List-Unsubscribe':'One-Click'})}));
    await unsubscribe();
    expect(await digestEnabled(owner.id)).toBe(false);
    await db.query('UPDATE "User" SET "notifyEmail"=true');
    expect(await setDigest(owner,true)).toBe(true);
    await unsubscribe();
    expect(await digestEnabled(owner.id)).toBe(true);
    const { getFollows, unfollow } = await import('@/lib/follow-repository');
    const [one,two] = await getFollows(owner.id);
    await unfollow(owner.id,one.id);
    expect(await digestEnabled(owner.id)).toBe(true);
    await unfollow(owner.id,two.id);
    expect(await digestEnabled(owner.id)).toBe(false);
    expect(await setDigest(owner,true)).toBe(false);
    await runDigests();
    expect(send).toHaveBeenCalledTimes(1);
  } finally { vi.stubEnv('CAMPFIT_DIGEST_SENDER_VERIFIED','false'); }
});
