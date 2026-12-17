import { FakeModelRuntime, type ModelInvocationResult } from '@kontourai/relay';
import { describe, expect, it, vi } from 'vitest';
import { investigateCamp, requestedAction, type Evidence, type InvestigateDeps } from '@/lib/admin/investigate';
import { boundedInvestigation } from '@/lib/admin/investigate-review';
import type { Investigation } from '@/lib/admin/investigate-types';

// Typed action requests in the listing chat. Every dependency is injected:
// no database, network or real model is reached, and nothing is executed.

const NOW = new Date('2026-12-16T18:00:00Z');
const SCREENSHOT_QUESTION = 'So no record of a crawl.. yet the proposal came from a crawl? can we do another crawl?';

/** The reported listing: a March crawl review, no crawl date and no log in the kept window. */
function marchCrawlEvidence(over: Partial<Evidence> = {}, camp: Partial<Evidence['camp']> = {}): Evidence {
  return {
    camp: {
      id: 'camp-1',
      name: 'Sunny Trails Day Camp',
      websiteUrl: 'https://sunny-trails.example/summer',
      requiresRender: false,
      lastCrawledAt: null,
      lastCrawlAttemptAt: null,
      missing: ['zip', 'description'],
      ...camp,
    },
    proposal: {
      id: 'p-march',
      status: 'PENDING',
      createdAt: '2026-03-12T18:00:00Z',
      hasSnapshot: false,
      fields: [
        { field: 'description', cited: true, hasNew: true },
        { field: 'pricing', cited: false, hasNew: true },
      ],
      raw: null,
      origin: 'crawl',
      crawlRun: { at: '2026-03-12T17:00:00Z', trigger: 'SCHEDULED' },
    },
    proposalMismatch: false,
    logs: [],
    ...over,
  };
}

function toolResult(name: string, input: unknown): ModelInvocationResult {
  return {
    provider: 'fake',
    model: 'fake-model',
    modelSource: 'configured',
    outputText: '',
    toolCalls: [{ id: 't1', name, input }],
    usage: {},
    latencyMs: 1,
  };
}

function deps(ev: Evidence, runtime?: FakeModelRuntime) {
  return {
    load: vi.fn<InvestigateDeps['load']>(async () => ev),
    capture: vi.fn<InvestigateDeps['capture']>(async () => ({ error: 'unexpected' })),
    model: vi.fn<InvestigateDeps['model']>(async () => {
      if (!runtime) throw new Error('no model configured');
      return { runtime, model: 'glm-test' };
    }),
    now: () => NOW,
  };
}

const toolNames = (runtime: FakeModelRuntime) => (runtime.requests[0]!.tools ?? []).map((t) => t.name);

describe('requestedAction', () => {
  it.each([
    [SCREENSHOT_QUESTION, 'prepare_recrawl'],
    ['recrawl this', 'prepare_recrawl'],
    ['Can you crawl it again?', 'prepare_recrawl'],
    ['ok, we need a fresh crawl', 'prepare_recrawl'],
    ['show me the proposed changes', 'review_changes'],
    ['Can I see what the review proposes?', 'review_changes'],
    ['can you read the website?', 'read_website'],
    ['check the site', 'read_website'],
    ['paste evidence', 'add_evidence'],
    ['I want to add a screenshot', 'add_evidence'],
    ['use a screenshot instead of recrawling', 'add_evidence'],
    ['No need to recrawl, just show me the changes', 'review_changes'],
  ])('reads %j as %s', (question, name) => {
    expect(requestedAction(question)).toEqual({ request: true, action: { name } });
  });

  it('reads an edit only from the person\'s own words', () => {
    expect(requestedAction('change the zip to 80302')).toEqual({
      request: true,
      action: { name: 'edit_listing', command: 'change the zip to 80302' },
    });
    expect(requestedAction("That's not right, set the city to Boulder").action).toEqual({
      name: 'edit_listing',
      command: 'set the city to Boulder',
    });
    expect(requestedAction('Can you set city to Boulder?').action).toMatchObject({
      name: 'edit_listing', command: 'Can you set city to Boulder',
    });
    // A report of what a crawl did, a question and a negation are not edits.
    expect(requestedAction('the crawl set the city to Denver').action).toBeNull();
    expect(requestedAction('why did it change the city to Denver?').action).toBeNull();
    expect(requestedAction("don't change the city to Denver").action).toBeNull();
    // An edit without a value is a request with no action yet.
    expect(requestedAction('edit the listing')).toEqual({ request: true, action: null });
  });

  it.each([
    "don't recrawl it",
    'please do not read the website',
    'no need to crawl again',
    'never mind the recrawl',
    'Why did the crawl fail?',
    'When was the last crawl?',
    'did we recrawl it?',
    'what does the proposal change?',
    'is the website down?',
    "don't recrawl it, just tell me why it failed",
  ])('asks for nothing in %j', (question) => {
    expect(requestedAction(question)).toEqual({ request: false, action: null });
  });

  it('resolves "yes, do it" only from one action the previous reply offered', () => {
    const offered = { reply: 'No crawl log from the last 120 days mentions this listing. I can prepare a recrawl of Sunny Trails Day Camp; nothing starts until you confirm it.' };
    expect(requestedAction('yes, do it', offered)).toEqual({ request: true, action: { name: 'prepare_recrawl' } });
    expect(requestedAction('go ahead', { reply: 'You could read the saved website now.' }).action).toEqual({ name: 'read_website' });
    // Two offers, or none, leave it to the person.
    expect(requestedAction('do it', { reply: 'Read the website now, or run a crawl to get a current log.' }).action).toBeNull();
    expect(requestedAction('yes please')).toEqual({ request: true, action: null });
    expect(requestedAction('no', offered)).toEqual({ request: false, action: null });
  });
});

describe('ask without a model', () => {
  it('offers a recrawl for the reported question, with honest crawl history', async () => {
    const d = deps(marchCrawlEvidence());
    const out = await investigateCamp({ campId: 'camp-1', action: 'ask', message: SCREENSHOT_QUESTION, isAdmin: true }, d);
    expect(out.action).toEqual({ name: 'prepare_recrawl' });
    expect(out.reply).toContain('The open review from Mar 12, 2026 came from a crawl run');
    expect(out.reply).toContain('no log for this listing in the last 120 days');
    expect(out.reply).toContain('Confirm below to recrawl');
    expect(out.reply).not.toMatch(/No crawl has tried|never been crawled|model is not available/);
    expect(out).toMatchObject({ facts: [], source: 'history' });
    expect(out.model).toBeUndefined();
    expect(out.details).toBeUndefined();
    expect(d.capture).not.toHaveBeenCalled();
  });

  it('offers a recrawl to a moderator too, but not without a website', async () => {
    const moderator = await investigateCamp({ campId: 'camp-1', action: 'ask', message: 'recrawl this' }, deps(marchCrawlEvidence()));
    expect(moderator.action).toEqual({ name: 'prepare_recrawl' });
    const noSite = await investigateCamp(
      { campId: 'camp-1', action: 'ask', message: 'recrawl this', isAdmin: true },
      deps(marchCrawlEvidence({}, { websiteUrl: null })),
    );
    expect(noSite.action).toBeUndefined();
    expect(noSite.reply).toContain('a recrawl would have nothing to read');
  });

  it('keeps site-admin actions from moderators', async () => {
    for (const message of ['read the website', 'paste evidence', 'set the city to Boulder']) {
      const out = await investigateCamp({ campId: 'camp-1', action: 'ask', message }, deps(marchCrawlEvidence()));
      expect(out.action).toBeUndefined();
      expect(out.reply).toMatch(/^Only a site admin can/);
    }
  });

  it('opens the proposed changes only for the review this chat is bound to', async () => {
    const message = 'show me the proposed changes';
    const unbound = await investigateCamp({ campId: 'camp-1', action: 'ask', message, isAdmin: true }, deps(marchCrawlEvidence()));
    expect(unbound.action).toBeUndefined();
    expect(unbound.reply).toContain('The open review from Mar 12, 2026 proposes 2 fields: Description, Pricing. Open it from Survey');

    const bound = await investigateCamp(
      { campId: 'camp-1', proposalId: 'p-march', action: 'ask', message },
      deps(marchCrawlEvidence()),
    );
    expect(bound.action).toEqual({ name: 'review_changes' });
    expect(bound.reply).toContain('review each suggestion below before applying any changes');

    const none = await investigateCamp({ campId: 'camp-1', action: 'ask', message, isAdmin: true }, deps(marchCrawlEvidence({ proposal: null })));
    expect(none.action).toBeUndefined();
    expect(none.reply).toContain('no open review');
  });

  it('prepares a typed edit for a site admin, from their words only', async () => {
    const out = await investigateCamp(
      { campId: 'camp-1', action: 'ask', message: 'The zip is wrong, change the zip to 80302', isAdmin: true },
      deps(marchCrawlEvidence()),
    );
    expect(out.action).toEqual({ name: 'edit_listing', command: 'change the zip to 80302' });
    expect(out.reply).toContain('nothing changes until you confirm it');
    expect(out.facts).toEqual([]);

    const noValue = await investigateCamp({ campId: 'camp-1', action: 'ask', message: 'edit the listing', isAdmin: true }, deps(marchCrawlEvidence()));
    expect(noValue.action).toBeUndefined();
    expect(noValue.reply).toContain('set city to Boulder');
  });

  it('offers a read and the source form to a site admin, and follows up on an offer', async () => {
    const read = await investigateCamp({ campId: 'camp-1', action: 'ask', message: 'can you read the website?', isAdmin: true }, deps(marchCrawlEvidence()));
    expect(read.action).toEqual({ name: 'read_website' });
    const render = await investigateCamp(
      { campId: 'camp-1', action: 'ask', message: 'can you read the website?', isAdmin: true },
      deps(marchCrawlEvidence({}, { requiresRender: true })),
    );
    expect(render.action).toBeUndefined();
    const paste = await investigateCamp({ campId: 'camp-1', action: 'ask', message: 'I want to paste evidence', isAdmin: true }, deps(marchCrawlEvidence()));
    expect(paste.action).toEqual({ name: 'add_evidence' });
    const followUp = await investigateCamp(
      { campId: 'camp-1', action: 'ask', message: 'yes, do it', isAdmin: true, context: { reply: read.reply } },
      deps(marchCrawlEvidence()),
    );
    expect(followUp.action).toEqual({ name: 'read_website' });
  });

  it('answers a negation or a diagnostic question from the evidence, with no action', async () => {
    for (const message of ["don't recrawl it", 'Why did the crawl fail?']) {
      const out = await investigateCamp({ campId: 'camp-1', action: 'ask', message, isAdmin: true }, deps(marchCrawlEvidence()));
      expect(out.action).toBeUndefined();
      expect(out.reply).toContain('model is not available');
      expect(out.reply).toContain('came from a crawl run');
    }
  });
});

describe('ask with a model', () => {
  it('lets the model understand a request without a command phrase or tool keyword', async () => {
    const runtime = new FakeModelRuntime([toolResult('prepare_recrawl', {})]);
    const out = await investigateCamp(
      { campId: 'camp-1', action: 'ask', message: 'Another pass over their program for updates, please.' },
      deps(marchCrawlEvidence(), runtime),
    );
    expect(toolNames(runtime)).toEqual(['answer', 'prepare_recrawl']);
    expect(out.action).toEqual({ name: 'prepare_recrawl' });
    expect(out.reply).toContain('Confirm below');
  });

  it('lets the model pick one offered action tool in one native call', async () => {
    const runtime = new FakeModelRuntime([toolResult('prepare_recrawl', {})]);
    const out = await investigateCamp(
      { campId: 'camp-1', action: 'ask', message: SCREENSHOT_QUESTION, isAdmin: true },
      deps(marchCrawlEvidence(), runtime),
    );
    expect(runtime.requests).toHaveLength(1);
    const request = runtime.requests[0]!;
    expect(request.toolChoice).toEqual({ type: 'required' });
    // A site admin with no review bound: no review_changes.
    expect(toolNames(runtime)).toEqual(['answer', 'prepare_recrawl', 'read_website', 'edit_listing', 'add_evidence']);
    expect(String(request.messages[0]!.content)).toContain('only offers that action');
    expect(String(request.messages[0]!.content)).toContain('Never say no crawl has tried this listing');
    expect(String(request.messages[1]!.content)).toContain('came from a crawl run');
    expect(out).toMatchObject({ action: { name: 'prepare_recrawl' }, model: 'glm-test', facts: [], source: 'history' });
    expect(out.reply).toContain('came from a crawl run');
  });

  it('offers only the tools the role and bound review allow', async () => {
    const runtime = new FakeModelRuntime([toolResult('answer', { answer: 'Here is the review.' })]);
    await investigateCamp(
      { campId: 'camp-1', proposalId: 'p-march', action: 'ask', message: 'can you show me what changed?' },
      deps(marchCrawlEvidence(), runtime),
    );
    expect(toolNames(runtime)).toEqual(['answer', 'prepare_recrawl', 'review_changes']);
  });

  it('offers no action tools for a diagnostic question and repeats no diagnostics under the answer', async () => {
    const runtime = new FakeModelRuntime([toolResult('answer', { answer: 'The last read is older than the kept logs.' })]);
    const out = await investigateCamp(
      { campId: 'camp-1', action: 'ask', message: 'Why is there no crawl log?', isAdmin: true },
      deps(marchCrawlEvidence(), runtime),
    );
    expect(toolNames(runtime)).toEqual(['answer']);
    expect(runtime.requests[0]!.toolChoice).toEqual({ type: 'tool', name: 'answer' });
    expect(String(runtime.requests[0]!.messages[0]!.content)).not.toContain('action tool');
    expect(out).toEqual({ reply: 'The last read is older than the kept logs.', facts: [], source: 'history', model: 'glm-test' });
  });

  it('ignores a tool the person was not offered and falls back to their words', async () => {
    const runtime = new FakeModelRuntime([toolResult('review_changes', {})]);
    const out = await investigateCamp(
      { campId: 'camp-1', action: 'ask', message: 'recrawl this' },
      deps(marchCrawlEvidence(), runtime),
    );
    expect(out.action).toEqual({ name: 'prepare_recrawl' });
    expect(out.model).toBeUndefined();
  });

  it('still offers a direct request when the model only answers, and never shows a wrong history claim', async () => {
    const runtime = new FakeModelRuntime([toolResult('answer', { answer: 'No crawl has tried this listing yet.' })]);
    const out = await investigateCamp(
      { campId: 'camp-1', action: 'ask', message: SCREENSHOT_QUESTION, isAdmin: true },
      deps(marchCrawlEvidence(), runtime),
    );
    expect(out.action).toEqual({ name: 'prepare_recrawl' });
    expect(out.reply).not.toContain('No crawl has tried');
    expect(out.reply).toContain('came from a crawl run');
  });

  it('keeps an explicit field and value out of inference even in a longer question', async () => {
    const runtime = new FakeModelRuntime([toolResult('edit_listing', { command: 'set name to Boulder' })]);
    const out = await investigateCamp(
      { campId: 'camp-1', action: 'ask', message: 'That is outdated. Can you set city to Boulder?', isAdmin: true },
      deps(marchCrawlEvidence(), runtime),
    );
    expect(runtime.requests).toHaveLength(0);
    expect(out.action).toEqual({ name: 'edit_listing', command: 'Can you set city to Boulder' });
  });

  it('keeps a model edit only when its value was typed by the person', async () => {
    const message = 'the city is wrong, it should be Boulder. can you fix the city?';
    const invented = new FakeModelRuntime([toolResult('edit_listing', { command: 'set city to Denver' })]);
    const refused = await investigateCamp({ campId: 'camp-1', action: 'ask', message, isAdmin: true }, deps(marchCrawlEvidence(), invented));
    expect(refused.action).toBeUndefined();
    expect(refused.reply).toContain('Tell me one field and its new value');

    const copied = new FakeModelRuntime([toolResult('edit_listing', { command: 'set city to Boulder' })]);
    const kept = await investigateCamp({ campId: 'camp-1', action: 'ask', message, isAdmin: true }, deps(marchCrawlEvidence(), copied));
    expect(kept).toMatchObject({ action: { name: 'edit_listing', command: 'set city to Boulder' }, model: 'glm-test', facts: [] });

    // Arguments other than the tool's own are refused, and a moderator is never offered an edit.
    const extra = new FakeModelRuntime([toolResult('edit_listing', { command: 'set city to Boulder', campId: 'other' })]);
    expect((await investigateCamp({ campId: 'camp-1', action: 'ask', message, isAdmin: true }, deps(marchCrawlEvidence(), extra))).action).toBeUndefined();
    const moderator = new FakeModelRuntime([toolResult('edit_listing', { command: 'set city to Boulder' })]);
    const out = await investigateCamp({ campId: 'camp-1', action: 'ask', message }, deps(marchCrawlEvidence(), moderator));
    expect(toolNames(moderator)).not.toContain('edit_listing');
    expect(out.action).toBeUndefined();
  });

  it('never offers an action from diagnose, read or extract', async () => {
    const out = await investigateCamp({ campId: 'camp-1', action: 'diagnose', message: 'recrawl this', isAdmin: true }, deps(marchCrawlEvidence()));
    expect(out.action).toBeUndefined();
  });
});

describe('boundedInvestigation', () => {
  const base: Investigation = { reply: 'ok', facts: [], source: 'history' };

  it('keeps only an action that parses again for this person and review', () => {
    const scope = { isAdmin: false, proposal: false };
    expect(boundedInvestigation({ ...base, action: { name: 'prepare_recrawl' } }, [], scope).action).toEqual({ name: 'prepare_recrawl' });
    expect(boundedInvestigation({ ...base, action: { name: 'read_website' } }, [], scope).action).toBeUndefined();
    expect(boundedInvestigation({ ...base, action: { name: 'review_changes' } }, [], scope).action).toBeUndefined();
    expect(boundedInvestigation({ ...base, action: { name: 'review_changes' } }, [], { isAdmin: false, proposal: true }).action).toEqual({
      name: 'review_changes',
    });
    const admin = { isAdmin: true, proposal: false };
    expect(boundedInvestigation({ ...base, action: { name: 'edit_listing', command: 'set city to Boulder' } }, [], admin).action).toEqual({
      name: 'edit_listing',
      command: 'set city to Boulder',
    });
    expect(boundedInvestigation({ ...base, action: { name: 'edit_listing', command: 'delete the listing' } }, [], admin).action).toBeUndefined();
    expect(boundedInvestigation({ ...base, action: { name: 'run_sql' } as never }, [], admin).action).toBeUndefined();
    // No scope means no role: nothing admin-only survives.
    expect(boundedInvestigation({ ...base, action: { name: 'add_evidence' } }, []).action).toBeUndefined();
  });
});
