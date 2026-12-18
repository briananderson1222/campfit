import { describe, expect, it, vi } from 'vitest';
import { cleanLink, extractLinks, linkKey } from '@/lib/admin/link-text';
import { pageIdentity, siteNameFromTitle } from '@/lib/ingestion/page-identity';
import { campsOnPage, pastSeason, providerNameFor, readPrograms } from '@/lib/admin/discover-programs';
import { scoreIntake } from '@/lib/admin/link-intake-report';
import { intakeSummary } from '@/components/admin/link-intake';
import type { DiscoveredCampStub, DiscoveryResult } from '@/lib/ingestion/llm-discovery';

// Text a browser read from a phone screenshot of a forwarded email.
const SCREENSHOT = `14:19 £1 5: wm @ ov il T CD
More camps EZ3 w
Roaming gnome
https://www.roaminggnometheatre.com/summer-camps-2026
Create cooking camp:
https://createkitchenbar.co/pages/junior-chef-summer-camps-2025
Regis sports camp
https://www.regis.edu/summer-camps/
https://www.ussportscamps.com/welcome/regis-university
Hawks
https://www.hawkskids.com/booking/?state=CO
tome v
https://www.ranchcamp.org
https://denverjewishdaycamp.com
Show quoted text
These are great! Some good ideas. 1 like them all.`;

describe('links in pasted text', () => {
  it('finds every link in text read from a screenshot, in order', () => {
    expect(extractLinks(SCREENSHOT)).toEqual({
      more: 0,
      links: [
        'https://www.roaminggnometheatre.com/summer-camps-2026',
        'https://createkitchenbar.co/pages/junior-chef-summer-camps-2025',
        'https://www.regis.edu/summer-camps/',
        'https://www.ussportscamps.com/welcome/regis-university',
        'https://www.hawkskids.com/booking/?state=CO',
        'https://www.ranchcamp.org/',
        'https://denverjewishdaycamp.com/',
      ],
    });
  });

  it('drops sentence punctuation, adds https and keeps one copy of a page', () => {
    expect(extractLinks('See www.example.org/camps. Also (https://example.org/camps/) and https://example.org/camps?utm_source=mail!').links)
      .toEqual(['https://www.example.org/camps']);
    expect(cleanLink('https://en.wikipedia.org/wiki/Camp_(disambiguation)')).toBe('https://en.wikipedia.org/wiki/Camp_(disambiguation)');
    expect(cleanLink('mailto:someone@example.org')).toBeNull();
    expect(cleanLink('https://user:secret@example.org/')).toBeNull();
    expect(extractLinks('Call 303-555-0100 or write hello@example.org').links).toEqual([]);
  });

  it('caps a batch and says how many were left out', () => {
    const text = Array.from({ length: 30 }, (_, i) => `https://example.org/camp-${i}`).join(' ');
    expect(extractLinks(text)).toMatchObject({ more: 5 });
    expect(extractLinks(text).links).toHaveLength(25);
  });

  it('treats tracking tags, www and a trailing slash as the same page', () => {
    expect(linkKey('https://www.invent.org/programs/camp-invention?fbclid=abc')).toBe(linkKey('https://invent.org/programs/camp-invention/'));
    expect(linkKey('https://www.hawkskids.com/booking/?state=CO')).not.toBe(linkKey('https://www.hawkskids.com/booking/?state=CA'));
  });
});

describe('who a page belongs to', () => {
  it('reads the declared site name, title and heading', () => {
    expect(pageIdentity('<html><head><title> Shwayder   Camp </title><meta property="og:site_name" content="Shwayder Camp"></head><body><h1>Find Your Magic</h1></body></html>'))
      .toEqual({ siteName: 'Shwayder Camp', title: 'Shwayder Camp', heading: 'Find Your Magic' });
    expect(pageIdentity(undefined)).toEqual({});
  });

  it('picks the part of a title that spells the domain', () => {
    expect(siteNameFromTitle('Summer Camps | Regis University in Denver, Colorado', 'regis.edu')).toBe('Regis University');
    expect(siteNameFromTitle('Regis University - NIKE Sports Camps - USSC', 'ussportscamps.com')).toBe('NIKE Sports Camps');
    expect(siteNameFromTitle('Camp Invention® 2027 | National Inventors Hall of Fame®', 'invent.org')).toBe('National Inventors Hall of Fame®');
    expect(siteNameFromTitle('Welcome', 'regis.edu')).toBeUndefined();
  });

  it('prefers the declared name, then the title, then the quoted name, then the domain', () => {
    const quoted = { name: 'WCRJ Center', excerpt: 'WCRJ Center', locator: 'chars:0-11' };
    expect(providerNameFor('denverjewishdaycamp.com', { siteName: 'Denver Jewish Day Camp', providerName: quoted })).toBe('Denver Jewish Day Camp');
    expect(providerNameFor('regis.edu', { title: 'Summer Camps | Regis University in Denver, Colorado', providerName: quoted })).toBe('Regis University');
    expect(providerNameFor('example.org', { title: 'Welcome', providerName: quoted })).toBe('WCRJ Center');
    expect(providerNameFor('dream-big.org')).toBe('Dream Big');
  });
});

const REF = 'traverse-snapshot:x?url=https%3A%2F%2Fexample.org&sha256=' + 'a'.repeat(64) + '&fetchedAt=2026-12-17T00%3A00%3A00.000Z';
function stub(name: string, detailUrl: string | null = null): DiscoveredCampStub {
  return {
    name, detailUrl, snippet: null, excerpt: name, locator: 'chars:0-5', nameExcerpt: name, nameLocator: 'chars:0-5',
    detailUrlExcerpt: detailUrl ? `[${name}](${detailUrl})` : null, detailUrlLocator: detailUrl ? 'chars:0-5' : null,
    sourceUrl: 'https://example.org/camps', sourceRef: REF,
  };
}
const quoted = (name: string) => ({ name, excerpt: name, locator: 'chars:10-20' });
function result(patch: Partial<DiscoveryResult>): DiscoveryResult {
  return { isListingPage: false, stubs: [], model: 'test', sourceRef: REF, ...patch };
}

describe('the camps a page stands for', () => {
  it('reads a page about one camp as that camp, whatever sessions or themes it lists', () => {
    const page = campsOnPage('https://example.org/camp', result({ page: { campName: quoted('Shwayder Camp') } }));
    expect(page.kind).toBe('camp');
    expect(page.stubs).toMatchObject([{ name: 'Shwayder Camp', detailUrl: null, nameLocator: 'chars:10-20', sourceRef: REF }]);
  });

  it('keeps a sibling camp with its own page, and nothing that repeats the camp itself', () => {
    const page = campsOnPage('https://example.org/junior', result({
      page: { campName: quoted('Junior Chef Summer Camps') },
      stubs: [stub('Sous Chef Program', 'https://example.org/sous'), stub('Junior Chef Summer Camp'), stub('Junior Chef', 'https://example.org/junior/')],
    }));
    expect(page.stubs.map(item => item.name)).toEqual(['Junior Chef Summer Camps', 'Sous Chef Program']);
  });

  it('lists each camp once when a menu and the body both name it', () => {
    const page = campsOnPage('https://example.org/', result({
      stubs: [
        stub('Baseball Camp', 'https://example.org/programs/baseball-camp/'), stub('Baseball', 'https://example.org/programs/baseball-camp'),
        stub('Baseball'), stub('Winter Camp'), stub('Winter camp'),
      ],
    }));
    expect(page).toMatchObject({ kind: 'listing' });
    expect(page.stubs.map(item => item.name)).toEqual(['Baseball Camp', 'Winter Camp']);
  });

  it('never crawls a sign-up or meeting link as the camp page', () => {
    const page = campsOnPage('https://example.org/', result({
      stubs: [stub('Ranch Camp', 'https://us06web.zoom.us/meeting/register/abc'), stub('Sports Camp', 'https://example.org/register/'), stub('Art Camp', 'https://example.org/art')],
    }));
    expect(page.stubs.map(item => item.detailUrl)).toEqual([null, null, 'https://example.org/art']);
  });
});

describe('reading a handed-over page', () => {
  it('opens a page in a browser when the plain read shows nothing', async () => {
    const read = vi.fn()
      .mockResolvedValueOnce(result({ needsBrowser: true }))
      .mockResolvedValueOnce(result({ stubs: [stub('Art Camp')] }));
    const found = await readPrograms('https://example.org/', read, true);
    expect(read.mock.calls.map(([call]) => call)).toEqual([{ rendered: false, second: false }, { rendered: true, second: false }]);
    expect(found).toMatchObject({ page: { kind: 'listing' } });
  });

  it('says the page needs a browser when there is none', async () => {
    const shell = await readPrograms('https://example.org/', vi.fn().mockResolvedValue(result({ needsBrowser: true })), false);
    expect(shell).toMatchObject({ status: 422, needsBrowser: true });
    const empty = await readPrograms('https://example.org/', vi.fn().mockResolvedValue(result({})), false);
    expect(empty).toMatchObject({ status: 422, needsBrowser: true, error: expect.stringMatching(/No camps found/) });
    const browserToo = await readPrograms('https://example.org/', vi.fn().mockResolvedValue(result({})), true);
    expect(browserToo).toMatchObject({ status: 422, needsBrowser: false });
  });

  it('says what to do with a PDF that lists no camps, and does not send it to a browser', async () => {
    const read = vi.fn().mockResolvedValue(result({ page: { fromPdf: true, title: 'SUMMER 2027 CAMP ALDER GRID' } }));
    const grid = await readPrograms('https://example.org/grid.pdf', read, true);
    expect(grid).toMatchObject({ status: 422, error: expect.stringMatching(/This PDF was read.*add it to that camp's source pages/) });
    expect(grid).not.toHaveProperty('needsBrowser');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('says why a link the site closes to crawlers was not read, and what to use instead', async () => {
    const refused = vi.fn().mockResolvedValue(result({ error: 'Upstream provider request failed', refused: true }));
    const hosted = await readPrograms('https://camp.wpenginepowered.com/wp-content/uploads/grid.pdf', refused, true);
    expect(hosted).toMatchObject({ status: 422, error: expect.stringMatching(/hosting address \(camp\.wpenginepowered\.com\).*camp's own address/) });
    // A browser is no way round a site's rules.
    expect(refused).toHaveBeenCalledTimes(1);
    const closed = await readPrograms('https://example.org/private', refused, false);
    expect(closed).toMatchObject({ status: 422, error: expect.stringMatching(/tells crawlers not to read this page/) });
    expect(closed).not.toHaveProperty('needsBrowser');
  });

  it('says a link is a file with no text, and does not send it to a browser', async () => {
    const flyer = vi.fn().mockResolvedValue(result({ error: 'Upstream provider request failed', noText: true }));
    const found = await readPrograms('https://example.org/flyer.png', flyer, true);
    expect(found).toMatchObject({ status: 422, error: expect.stringMatching(/file with no text to read, such as an image or a scanned PDF/) });
    expect(flyer).toHaveBeenCalledTimes(1);
  });

  it('looks twice at a listing that came back short and keeps what either look found', async () => {
    const read = vi.fn()
      .mockResolvedValueOnce(result({ stubs: [stub('Soccer Camp', 'https://example.org/soccer')], unverifiedNames: 2 }))
      .mockResolvedValueOnce(result({ stubs: [stub('Soccer', 'https://example.org/soccer/'), stub('Summer Camp', 'https://example.org/summer')] }));
    const found = await readPrograms('https://example.org/', read, false);
    expect(read).toHaveBeenLastCalledWith({ rendered: false, second: true });
    expect(found.page?.stubs.map(item => item.name)).toEqual(['Soccer Camp', 'Summer Camp']);
  });

  it('reads a clean answer once and reports an unreadable page', async () => {
    const read = vi.fn().mockResolvedValue(result({ page: { campName: quoted('Camp Shai') } }));
    expect(await readPrograms('https://example.org/', read, false)).toMatchObject({ page: { kind: 'camp' } });
    expect(read).toHaveBeenCalledOnce();
    expect(await readPrograms('https://example.org/', vi.fn().mockResolvedValue(null), false)).toMatchObject({ status: 422, error: expect.stringMatching(/Could not read/) });
  });
});

describe('a page for a season that is over', () => {
  const december = new Date('2026-12-17T20:00:00Z');

  it('is recognised from its address, title or heading', () => {
    expect(pastSeason('https://example.org/summer-camps-2026', {}, december)).toBe(2026);
    expect(pastSeason('https://example.org/camps', { title: 'Junior Chef Summer Camps 2025' }, december)).toBe(2025);
    expect(pastSeason('https://example.org/summer-camps-2027', {}, december)).toBeNull();
    // A page that also names this season is current, and so is one that names no year.
    expect(pastSeason('https://example.org/2026/camps', { heading: 'Summer 2027 registration' }, december)).toBeNull();
    expect(pastSeason('https://example.org/camps', { title: 'Summer Camps' }, december)).toBeNull();
    // A long number in an address is not a year.
    expect(pastSeason('https://example.org/item/120261', {}, december)).toBeNull();
    // In spring the coming summer is this year's.
    expect(pastSeason('https://example.org/summer-camps-2026', {}, new Date('2026-04-01T12:00:00Z'))).toBeNull();
  });

  it('does not draft last season’s list of camps', async () => {
    const listing = result({ stubs: [stub('Llama Llama'), stub('Wicked'), stub('Pop Star')] });
    const found = await readPrograms('https://example.org/summer-camps-2026', async () => listing, true, december);
    expect(found).toMatchObject({ status: 422, error: expect.stringMatching(/lists the 2026 season, which is over.*page for 2027/) });
    expect('needsBrowser' in found && found.needsBrowser).toBeFalsy();
    // The same listing for this season is drafted, and so is a page about one camp from an older year.
    expect(await readPrograms('https://example.org/summer-camps-2027', async () => listing, true, december)).toMatchObject({ page: { kind: 'listing' } });
    const one = result({ page: { campName: quoted('Junior Chef Summer Camps') } });
    expect(await readPrograms('https://example.org/junior-chef-2025', async () => one, true, december)).toMatchObject({ page: { kind: 'camp' } });
  });
});

describe('how a batch went', () => {
  const camp = (state: 'review' | 'read' | 'failed' | 'waiting', archived = false) => ({ id: state, name: state, state, proposal: null, archived });
  const rows = [
    { status: 'added' as const, camps: [camp('review'), camp('failed'), camp('waiting'), camp('read', true)] },
    { status: 'listed' as const, camps: [] },
    { status: 'queued' as const, camps: [] },
    { status: 'failed' as const, camps: [] },
  ];

  it('counts links and drafted camps, leaving out drafts staff archived', () => {
    expect(scoreIntake(rows)).toEqual({ links: 4, added: 1, listed: 1, queued: 1, failed: 1, camps: 3, review: 1, read: 0, campFailed: 1, waiting: 1 });
  });

  it('says it in one sentence a person can act on', () => {
    const results = [
      { state: 'added' as const, created: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] },
      { state: 'listed' as const, created: [] },
      { state: 'queued' as const, created: [] },
    ];
    expect(intakeSummary(results, rows)).toEqual({
      links: '3 links: 1 link added 2 camps, 1 already listed, 1 saved for the browser crawler.',
      crawl: 'First crawl of the new camps: 1 ready for review, 1 failed their first crawl, 1 still crawling.',
    });
  });
});

describe('Ask CampFit with links in the message', () => {
  const ADMIN = { userId: 'u1', email: 'staff@campfit.test', isAdmin: true, isModerator: false, communities: [] };

  it('offers link intake with the links, without calling a model', async () => {
    const { answerChat } = await import('@/lib/admin/chat');
    const runTool = vi.fn(async () => ({ summary: 'No links yet.', card: { title: 'Added links' } }));
    const resolveModel = vi.fn();
    const response = await answerChat(ADMIN, { message: 'More camps: https://www.regis.edu/summer-camps/ and www.shwayder.com.' }, { runTool, resolveModel });
    expect(response).toMatchObject({
      mode: 'tools', tool: 'links',
      offer: { name: 'add_links', links: ['https://www.regis.edu/summer-camps/', 'https://www.shwayder.com/'] },
    });
    expect(response.reply).toMatch(/those 2 links/);
    expect(runTool).toHaveBeenCalledWith(ADMIN, 'links', undefined);
    expect(resolveModel).not.toHaveBeenCalled();
  });

  it('routes a question about handed-over links to the links report', async () => {
    const { routeMessage } = await import('@/lib/admin/chat');
    expect(routeMessage('How did those links go?')).toEqual({ tool: 'links' });
    expect(routeMessage('How do I add a new provider?')).toEqual({ tool: 'links' });
  });
});
