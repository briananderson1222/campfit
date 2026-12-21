import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildSnapshotSourceRef, createInMemorySnapshotStore, type Snapshot } from '@kontourai/traverse/fetch';
import { findSnapshotVenue, loadVenueSnapshot, mapsQuery, parsePlace } from '@/lib/admin/venue-snapshot';

const YEAR = 2027;
const denver = { city: 'Denver', state: 'CO' };
const find = (html: string) => findSnapshotVenue(html, denver, YEAR);
const iframe = (q: string) =>
  `<iframe src="https://maps.google.com/maps?q=${encodeURIComponent(q)}&amp;t=m&amp;z=14&amp;output=embed&amp;iwloc=near"></iframe>`;

describe('findSnapshotVenue', () => {
  it('reads an embedded Google map place in the listing city', () => {
    expect(find(`<main><h1>Baseball Camp</h1>${iframe('Cook Park, Denver, CO, USA')}</main>`))
      .toEqual({ status: 'found', venue: 'Cook Park, Denver, CO' });
    expect(find(iframe('Cranmer Park, 4501 E 1st Ave, Denver, CO 80220, USA')))
      .toEqual({ status: 'found', venue: 'Cranmer Park, 4501 E 1st Ave, Denver, CO 80220' });
    expect(find(`<iframe src='https://www.google.com/maps/embed/v1/place?key=k&q=Cook+Park,Denver,CO'></iframe>`))
      .toEqual({ status: 'found', venue: 'Cook Park, Denver, CO' });
  });

  it('reads a labelled location line, inline or on the next line', () => {
    expect(find('<p><strong>Location:</strong> Cook Park, Denver, CO</p>')).toEqual({ status: 'found', venue: 'Cook Park, Denver, CO' });
    expect(find('<h3>Camp Location</h3><p>Cook Park, Denver, Colorado</p>')).toEqual({ status: 'found', venue: 'Cook Park, Denver, CO' });
  });

  it('treats a map and a line naming the same park as one venue, keeping the fuller one', () => {
    const html = '<p>Location: Cranmer Park, Denver, CO</p>' + iframe('Cranmer Park, 4501 E 1st Ave, Denver, CO 80220, USA');
    expect(find(html)).toEqual({ status: 'found', venue: 'Cranmer Park, 4501 E 1st Ave, Denver, CO 80220' });
  });

  it('is ambiguous with several sites or a venue in another city', () => {
    expect(find(iframe('Cook Park, Denver, CO') + iframe('Cranmer Park, Denver, CO'))).toEqual({ status: 'ambiguous' });
    expect(find('<p>Locations: Cook Park, Denver, CO; Cranmer Park</p>')).toEqual({ status: 'ambiguous' });
    expect(find('<p>Location: Multiple locations across Denver</p>')).toEqual({ status: 'ambiguous' });
    expect(find(iframe('Clement Park, Littleton, CO'))).toEqual({ status: 'ambiguous' });
    expect(find(iframe('Cook Park, Denver, NM'))).toEqual({ status: 'ambiguous' });
  });

  it('ignores mailing offices, past seasons, menus, scripts and unverifiable text', () => {
    expect(find('<p>Mailing office location: PO Box 12, Denver, CO 80201</p>')).toEqual({ status: 'none' });
    expect(find('<p>Location: Main Office, 100 Main St, Denver, CO</p>')).toEqual({ status: 'none' });
    expect(find('<p>Location: Cook Park, Denver, CO (summer 2025)</p>')).toEqual({ status: 'none' });
    expect(find('<p>Location: formerly Cook Park, Denver, CO</p>')).toEqual({ status: 'none' });
    expect(find('<nav><ul><li>Locations</li><li>Contact</li></ul></nav>')).toEqual({ status: 'none' });
    expect(find('<script>var x = "Location: Cook Park, Denver, CO"</script>')).toEqual({ status: 'none' });
    expect(find('<p>Location: Cook Park</p>')).toEqual({ status: 'none' });
    expect(find('<p>Where kids grow, Denver, CO</p>')).toEqual({ status: 'none' });
    expect(find('<a href="https://evil.example/maps?q=Cook+Park,Denver,CO">map</a>')).toEqual({ status: 'none' });
    expect(find('<iframe src="https://www.google.com/maps/embed?pb=!1m18"></iframe>')).toEqual({ status: 'none' });
  });
});

describe('helpers', () => {
  it('parses only Google Maps queries', () => {
    expect(mapsQuery('https://maps.google.com/maps?q=Cook%20Park&amp;output=embed')).toBe('Cook Park');
    expect(mapsQuery('https://www.google.com/search?q=Cook+Park')).toBeUndefined();
    expect(mapsQuery('https://google.com.evil.example/maps?q=x')).toBeUndefined();
  });
  it('parses a trailing city and state', () => {
    expect(parsePlace('Cook Park, Denver, CO, USA')).toEqual({ name: ['Cook Park'], city: 'Denver', state: 'CO' });
    expect(parsePlace('Denver, CO')).toEqual({ name: [], city: 'Denver', state: 'CO' });
    expect(parsePlace('Cook Park, Denver')).toBeUndefined();
  });
});

describe('loadVenueSnapshot', () => {
  const now = new Date('2026-12-21T12:00:00Z');
  const url = 'https://dreambigdaycamp.com/programs/baseball-camp/';
  const body = `<main>${iframe('Cook Park, Denver, CO, USA')}</main>`;
  const snapshot: Snapshot = {
    sourceId: 'camp-1', url, body, contentType: 'html', status: 200,
    fetchedAt: '2026-11-02T15:00:00.000Z', bodyHash: createHash('sha256').update(body).digest('hex'),
  };
  const camp = { id: 'camp-1', area: 'denver', websiteUrl: url, city: 'Denver', movedAt: null as string | null };

  function setup(over: {
    camp?: Partial<typeof camp> | null;
    capture?: { ref: string; hash: string } | null;
    snap?: Partial<Snapshot>;
    /** Altered after storage, as a corrupted or swapped record would read. */
    tamper?: Partial<Snapshot>;
  } = {}) {
    const inner = createInMemorySnapshotStore();
    const stored = { ...snapshot, ...over.snap };
    const read = async (s: Snapshot | undefined) => (s && over.tamper ? { ...s, ...over.tamper } : s);
    const store = { ...inner, get: async (id: string, hash: string) => read(await inner.get(id, hash)), list: async (id: string) => Promise.all((await inner.list(id)).map(read)) as Promise<Snapshot[]> };
    const capture = over.capture === undefined ? { ref: buildSnapshotSourceRef(snapshot), hash: snapshot.bodyHash } : over.capture;
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const db = {
      query: async (sql: string, params: unknown[]) => {
        calls.push({ sql, params });
        if (sql.includes('FROM "Camp" c')) return { rows: over.camp === null ? [] : [{ ...camp, ...over.camp }] };
        return { rows: capture ? [capture] : [] };
      },
    };
    return { calls, run: async () => { await store.put(stored); return loadVenueSnapshot('camp-1', 'denver', { db: db as never, store, now }); } };
  }

  it('returns the venue, the program URL and the capture date from the record', async () => {
    const { run, calls } = setup();
    expect(await run()).toEqual({ status: 'found', venue: 'Cook Park, Denver, CO', source: url, checked: '2026-11-02' });
    expect(calls[0].params).toEqual(['camp-1', 'denver']);
    expect(calls[1].sql).toContain(`status IN ('PENDING','APPROVED')`);
    expect(calls[1].params.slice(0, 2)).toEqual(['camp-1', url]);
  });

  it('is unavailable without an exact, intact, recent capture of the current program URL', async () => {
    expect(await setup({ camp: null }).run()).toEqual({ status: 'unavailable' });
    expect(await setup({ capture: null }).run()).toEqual({ status: 'unavailable' });
    expect(await setup({ camp: { websiteUrl: url + '?x=1' } }).run()).toEqual({ status: 'unavailable' });
    expect(await setup({ camp: { websiteUrl: 'javascript:alert(1)' } }).run()).toEqual({ status: 'unavailable' });
    expect(await setup({ capture: { ref: buildSnapshotSourceRef(snapshot), hash: '0'.repeat(64) } }).run()).toEqual({ status: 'unavailable' });
    expect(await setup({ capture: { ref: 'not a ref', hash: snapshot.bodyHash } }).run()).toEqual({ status: 'unavailable' });
    // Body no longer hashes to the reference.
    expect(await setup({ tamper: { body: body + ' ' } }).run()).toEqual({ status: 'unavailable' });
    expect(await setup({ tamper: { status: 206 } }).run()).toEqual({ status: 'unavailable' });
    expect(await setup({ tamper: { url: url + 'other/' } }).run()).toEqual({ status: 'unavailable' });
    expect(await setup({ tamper: { sourceId: 'camp-2' } }).run()).toEqual({ status: 'unavailable' });
    // Captured before the listing moved city or website.
    expect(await setup({ camp: { movedAt: '2026-12-01T00:00:00.000Z' } }).run()).toEqual({ status: 'unavailable' });
  });

  it('refuses stale captures', async () => {
    const old = { ...snapshot, fetchedAt: '2025-01-02T00:00:00.000Z' };
    const { run } = setup({ capture: { ref: buildSnapshotSourceRef(old), hash: old.bodyHash }, snap: old });
    expect(await run()).toEqual({ status: 'unavailable' });
  });

  it('passes through none and ambiguous without page text', async () => {
    expect(await setup({ camp: { city: 'Littleton' } }).run()).toEqual({ status: 'ambiguous' });
    const plain = '<p>Fun summer camp</p>';
    const s = { ...snapshot, body: plain, bodyHash: createHash('sha256').update(plain).digest('hex') };
    expect(await setup({ capture: { ref: buildSnapshotSourceRef(s), hash: s.bodyHash }, snap: s }).run()).toEqual({ status: 'none' });
  });
});

it('ignores hidden and footer maps and refuses conflicting addresses for the same venue name', () => {
  const map = iframe('Park, 123 Park St, Denver, CO 80202');
  expect(find(`<script>${map}</script><footer>${map}</footer><!--${map}-->`)).toEqual({ status: 'none' });
  expect(find(map + iframe('Park, 234 Park St, Denver, CO 80202'))).toEqual({ status: 'ambiguous' });
  expect(find(map + iframe('Park, 123 Park St, Denver, CO 80203'))).toEqual({ status: 'ambiguous' });
});
