import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { askAgain, askTarget, closeAsk, decideContact, findContact, followUpsDue, loadOutreach, recordAsk } from '@/lib/admin/provider-outreach';

const db = getTestPool();
const river = { kind: 'provider', id: 'river' } as const;
const solo = { kind: 'camp', id: 'solo' } as const;
const clean = () => db.query('TRUNCATE "Camp","Provider" CASCADE');
const site = (pages: Record<string, string>) => {
  const reads: string[] = [];
  const read = async (url: string) => {
    reads.push(url);
    return url in pages ? { status: 'read' as const, html: pages[url] } : { status: 'unknown' as const };
  };
  return { reads, read };
};
const contact = async (t: typeof river | typeof solo) => (await loadOutreach([t]))[t.kind + ':' + t.id]?.contact;

beforeAll(assertTestDatabase);
beforeEach(async () => {
  await clean();
  await db.query(`
    INSERT INTO "Provider"(id,slug,name,"communitySlug","websiteUrl") VALUES ('river','river','River Arts','denver','https://river.example.net/');
    INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","directoryStatus","campType",category,"providerId") VALUES
      ('clay','clay','Clay','denver','https://river.example.net/clay','PUBLISHED','SUMMER_DAY','ARTS','river'),
      ('solo','solo','Solo','austin','https://www.facebook.com/solo','PUBLISHED','SUMMER_DAY','ARTS',NULL)`);
});
afterAll(async () => { try { await assertTestDatabase(); await clean(); } finally { await closeTestPool(); } });

it('reads at most three of the provider’s own pages and keeps the best inbox with its source', async () => {
  const { reads, read } = site({
    'https://river.example.net/': '<a href="/contact">Contact</a><p>riverarts@gmail.com</p>',
    'https://river.example.net/contact': '<p>info@river.example.net</p><a href="/contact/map">Contact map</a>',
  });
  await findContact(river, 'a@camp.fit', read);
  expect(reads).toEqual(['https://river.example.net/', 'https://river.example.net/contact']);
  expect(await contact(river)).toMatchObject({
    status: 'email', email: 'info@river.example.net', source: 'https://river.example.net/contact', contactPage: 'https://river.example.net/contact', decision: 'pending' });
  // Nothing reaches the provider record until someone approves it.
  expect((await db.query(`SELECT "contactEmail" FROM "Provider"`)).rows).toEqual([{ contactEmail: null }]);
});

it('never reads a social or booking page, and says when a site could not be read', async () => {
  const { reads, read } = site({});
  await findContact(solo, 'a@camp.fit', read);
  expect(reads).toEqual([]);
  expect(await contact(solo)).toMatchObject({ status: 'unreachable', email: null });
  await findContact(river, 'a@camp.fit', read);
  expect(reads.length).toBeLessThanOrEqual(3);
  await findContact(river, 'a@camp.fit', site({ 'https://river.example.net/': '<p>Hello</p>' }).read);
  expect(await contact(river)).toMatchObject({ status: 'none' });
});

it('uses an email once, only as shown and only for a blank contact', async () => {
  const page = (email: string) => site({ 'https://river.example.net/': `<p>${email}</p>` }).read;
  await findContact(river, 'a@camp.fit', page('info@river.example.net'));
  expect(await decideContact(river, 'other@river.example.net', true, 'b@camp.fit')).toBe('stale');
  expect((await Promise.all([1, 2].map(() => decideContact(river, 'info@river.example.net', true, 'b@camp.fit')))).sort()).toEqual(['saved', 'stale']);
  expect((await db.query(`SELECT "contactEmail" FROM "Provider"`)).rows[0].contactEmail).toBe('info@river.example.net');
  expect((await db.query(`SELECT "fieldName","changedBy" FROM "ProviderChangeLog" WHERE "providerId"='river'`)).rows)
    .toEqual([{ fieldName: 'contactEmail', changedBy: 'b@camp.fit' }]);

  // A new address on the site is a new suggestion, but never replaces the saved one.
  await findContact(river, 'a@camp.fit', page('camps@river.example.net'));
  expect(await contact(river)).toMatchObject({ decision: 'pending' });
  expect(await decideContact(river, 'camps@river.example.net', true, 'b@camp.fit')).toBe('stale');
  expect((await db.query(`SELECT "contactEmail" FROM "Provider"`)).rows[0].contactEmail).toBe('info@river.example.net');
  expect(await decideContact(river, 'camps@river.example.net', false, 'b@camp.fit')).toBe('saved');
  await findContact(river, 'a@camp.fit', page('camps@river.example.net'));
  expect(await contact(river)).toMatchObject({ decision: 'dismissed' });
});

it('saves a listing’s own contact through the audited writer', async () => {
  await db.query(`UPDATE "Camp" SET "websiteUrl"='https://solo.example.net/' WHERE id='solo'`);
  await findContact(solo, 'a@camp.fit', site({ 'https://solo.example.net/': '<p>hello@solo.example.net</p>' }).read);
  expect(await decideContact(solo, 'hello@solo.example.net', true, 'b@camp.fit')).toBe('saved');
  expect((await db.query(`SELECT "fieldName","changedBy" FROM "CampChangeLog" WHERE "campId"='solo'`)).rows)
    .toEqual([{ fieldName: 'contactEmail', changedBy: 'b@camp.fit' }]);
});

it('records one open ask per provider, restarts the wait and reminds in scope', async () => {
  expect((await Promise.all([recordAsk(river, 'a@camp.fit'), recordAsk(river, 'b@camp.fit')])).sort()).toEqual(['saved', 'stale']);
  expect(await followUpsDue()).toBe(0);
  await db.query(`UPDATE "ProviderAsk" SET asked=now()-interval '15 days'`);
  expect(await followUpsDue(['denver'])).toBe(1);
  expect(await followUpsDue(['austin'])).toBe(0);
  expect((await loadOutreach([river, solo]))['provider:river'].ask).toMatchObject({ overdue: true });
  expect(await askAgain(river, 'b@camp.fit')).toBe('saved');
  expect((await loadOutreach([river]))['provider:river'].ask).toMatchObject({ by: 'b', overdue: false });
  expect(await closeAsk(river, 'b@camp.fit')).toBe('saved');
  expect(await closeAsk(river, 'b@camp.fit')).toBe('stale');
  expect(await askAgain(river, 'b@camp.fit')).toBe('stale');
  expect(await loadOutreach([river])).toEqual({});
});

it('accepts only a known kind of target and keeps both tables private', async () => {
  for (const bad of [null, 'river', { kind: 'person', id: 'x' }, { kind: 'camp', id: '' }, { kind: 'camp', id: 'x'.repeat(201) }]) expect(askTarget(bad)).toBeNull();
  const { rows } = await db.query(`SELECT relrowsecurity FROM pg_class WHERE relname IN ('ProviderContactCheck','ProviderAsk')`);
  expect(rows).toEqual([{ relrowsecurity: true }, { relrowsecurity: true }]);
});
