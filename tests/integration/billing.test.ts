// Premium billing end to end against the throwaway Postgres: real Stripe SDK
// webhook signatures, a fake Stripe network (no request leaves the process).
import Stripe from 'stripe';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { POST as checkout } from '@/app/api/stripe/checkout/route';
import { POST as portal } from '@/app/api/stripe/portal/route';
import { GET as status } from '@/app/api/stripe/status/route';
import { POST as webhook } from '@/app/api/stripe/webhook/route';
import { getAdminUserProfiles, updateAdminUser } from '@/lib/admin/user-repository';
import { premiumSql } from '@/lib/billing-access';
import { billingMetrics } from '@/lib/billing-metrics';
import { clearBillingPriceCache } from '@/lib/billing';

type Obj = Record<string, any>;
const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string },
  prices: new Map<string, Obj>(),
  subs: [] as Obj[],
  sessions: new Map<string, Obj>(),
  intents: new Map<string, Obj>(),
  disputes: [] as Obj[],
  keys: new Map<string, Obj>(),
  // When set, the next subscriptions.list call announces itself and waits for release.
  hold: null as null | { entered: () => void; release: Promise<void> },
  calls: { sessionCreate: 0, customerCreate: 0, expire: 0 },
  n: 0,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: fake.user } }) } }),
}));
vi.mock('@/lib/stripe', async importOriginal => {
  const { default: RealStripe } = await import('stripe');
  const real = new RealStripe('sk_test_signatures_only');
  const missing = (what: string) => Object.assign(new Error(`No such ${what}`), { type: 'StripeInvalidRequestError' });
  const client = {
    webhooks: real.webhooks,
    prices: { retrieve: async (id: string) => { const p = fake.prices.get(id); if (!p) throw missing('price'); return p; } },
    customers: {
      create: async (_: Obj, opts: { idempotencyKey: string }) => {
        if (!fake.keys.has(opts.idempotencyKey)) { fake.calls.customerCreate++; fake.keys.set(opts.idempotencyKey, { id: `cus_${++fake.n}` }); }
        return fake.keys.get(opts.idempotencyKey);
      },
    },
    subscriptions: {
      list: async ({ customer }: Obj) => {
        const hold = fake.hold;
        if (hold) { fake.hold = null; hold.entered(); await hold.release; }
        return { data: fake.subs.filter(s => s.customer === customer), has_more: false };
      },
    },
    checkout: {
      sessions: {
        create: async (params: Obj, opts: { idempotencyKey: string }) => {
          const seen = fake.keys.get(opts.idempotencyKey);
          if (seen) return seen;
          fake.calls.sessionCreate++;
          const id = `cs_test_${++fake.n}`;
          const price = fake.prices.get(params.line_items[0].price)!;
          const session = {
            id, object: 'checkout.session', url: `https://checkout.example.test/${id}`, status: 'open',
            mode: params.mode, customer: params.customer, payment_status: 'unpaid', payment_intent: null,
            expires_at: params.expires_at ?? Math.floor(Date.now() / 1000) + 86_400,
            amount_total: price.unit_amount, currency: price.currency, subscription: null,
            line_items: { data: [{ price: { id: price.id }, quantity: 1 }] }, params,
          };
          fake.sessions.set(id, session);
          fake.keys.set(opts.idempotencyKey, session);
          return session;
        },
        retrieve: async (id: string) => { const s = fake.sessions.get(id); if (!s) throw missing('session'); return s; },
        expire: async (id: string) => {
          const s = fake.sessions.get(id)!;
          if (s.status !== 'open') throw missing('open session');
          fake.calls.expire++;
          s.status = 'expired';
          return s;
        },
      },
    },
    billingPortal: { sessions: { create: async () => ({ url: 'https://billing.example.test/portal' }) } },
    paymentIntents: {
      retrieve: async (id: string) => {
        const pi = fake.intents.get(id)!;
        return { ...pi, latest_charge: pi.charge ?? null };
      },
    },
    disputes: { list: async ({ charge }: Obj) => ({ data: fake.disputes.filter(d => d.charge === charge) }) },
  };
  return { ...await importOriginal<typeof import('@/lib/stripe')>(), getStripe: () => client };
});

const SECRET = 'whsec_billing_fixture';
const SEASON_END = new Date(Date.now() + 90 * 86_400_000);
const signer = new Stripe('sk_test_signatures_only');
const db = () => getTestPool();
const day = 86_400;
const now = () => Math.floor(Date.now() / 1000);

function sub(id: string, customer: string, statusValue: string, extra: Obj = {}) {
  return {
    id, object: 'subscription', customer, status: statusValue, cancel_at_period_end: false, cancel_at: null,
    ended_at: statusValue === 'canceled' ? now() : null, start_date: now() - day, created: now() - day,
    metadata: {}, items: { data: [{ price: { id: extra.price ?? 'price_monthly' }, quantity: 1, current_period_end: now() + 30 * day }] },
    ...extra,
  };
}

let eventCounter = 0;
async function deliver(type: string, object: Obj, opts: { id?: string; livemode?: boolean; secret?: string } = {}) {
  const payload = JSON.stringify({
    id: opts.id ?? `evt_${++eventCounter}${Date.now()}`, object: 'event', type, livemode: opts.livemode ?? false,
    created: now(), api_version: '2026-05-27.dahlia', data: { object },
  });
  const header = signer.webhooks.generateTestHeaderString({ payload, secret: opts.secret ?? SECRET });
  return webhook(new Request('http://localhost/api/stripe/webhook', {
    method: 'POST', body: payload, headers: { 'stripe-signature': header },
  }));
}

const signIn = (id: string) => { fake.user = { id, email: `${id}@campfit.test` }; };
const post = (body?: Obj) => checkout(body
  ? new Request('http://localhost/api/stripe/checkout', { method: 'POST', body: JSON.stringify(body) })
  : undefined);
const readStatus = async () => (await status()).json();
const tier = async (id: string) => (await db().query(`SELECT tier FROM "User" WHERE id=$1`, [id])).rows[0]?.tier;
const premium = async (id: string) =>
  (await db().query(`SELECT ${premiumSql('u')} AS premium FROM "User" u WHERE id=$1`, [id])).rows[0]?.premium;
const outcomes = async () => (await db().query(`SELECT outcome, reason FROM "BillingEvent" ORDER BY "receivedAt"`)).rows;

async function member(id: string, customer: string, extra = '') {
  await db().query(`INSERT INTO "User"(id, email, "stripeCustomerId"${extra ? ', tier' : ''}) VALUES ($1, $2, $3${extra ? `, '${extra}'` : ''})`,
    [id, `${id}@campfit.test`, customer]);
}

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
beforeEach(() => {
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fixture');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('STRIPE_PRICE_ID', 'price_monthly');
  vi.stubEnv('STRIPE_SEASON_PRICE_ID', 'price_season');
  vi.stubEnv('STRIPE_SEASON_ENDS_AT', SEASON_END.toISOString());
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://campfit.test');
  fake.prices.set('price_monthly', { id: 'price_monthly', active: true, type: 'recurring', unit_amount: 800, currency: 'usd',
    recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' } });
  fake.prices.set('price_season', { id: 'price_season', active: true, type: 'one_time', unit_amount: 2900, currency: 'usd', recurring: null });
  clearBillingPriceCache();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  fake.user = null;
  fake.subs = [];
  fake.disputes = [];
  fake.sessions.clear();
  fake.intents.clear();
  fake.keys.clear();
  fake.calls = { sessionCreate: 0, customerCreate: 0, expire: 0 };
  fake.hold = null;
  await db().query(`TRUNCATE "BillingEvent", "BillingInvoice", "BillingSeasonPass", "BillingCheckout", "BillingSubscription"`);
  await db().query(`DELETE FROM "User" WHERE id LIKE 'bill-%'`);
});

describe('webhook', () => {
  it('rejects bad signatures and stays closed without configuration', async () => {
    expect((await deliver('customer.subscription.updated', sub('sub_x', 'cus_x', 'active'), { secret: 'whsec_wrong' })).status).toBe(400);
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', '');
    expect((await deliver('customer.subscription.updated', sub('sub_x', 'cus_x', 'active'))).status).toBe(503);
    expect(await outcomes()).toEqual([]);
  });

  it('binds to the stored customer and allowed price, never to metadata', async () => {
    await member('bill-a', 'cus_a');
    // Metadata names the account, but the customer is not bound to it.
    const stranger = sub('sub_s', 'cus_stranger', 'active', { metadata: { userId: 'bill-a' } });
    fake.subs.push(stranger);
    expect((await deliver('customer.subscription.created', stranger)).status).toBe(200);
    // The bound customer, at a price CampFit does not sell.
    const wrongPrice = sub('sub_w', 'cus_a', 'active', { price: 'price_other' });
    fake.subs.push(wrongPrice);
    await deliver('customer.subscription.created', wrongPrice);
    // A live-mode event against test keys.
    await deliver('customer.subscription.created', sub('sub_l', 'cus_a', 'active'), { livemode: true });
    expect(await tier('bill-a')).toBe('FREE');
    expect(await outcomes()).toEqual([
      { outcome: 'quarantined', reason: 'unknown-customer' },
      { outcome: 'quarantined', reason: 'price-not-allowed' },
      { outcome: 'quarantined', reason: 'mode-mismatch' },
    ]);
  });

  it('activates once, reports duplicates, and survives stale and replaced subscriptions', async () => {
    await member('bill-b', 'cus_b');
    const first = sub('sub_1', 'cus_b', 'active');
    fake.subs.push(first);
    // Overlapping deliveries: the first holds the event mid-sync (after its
    // claim), so the second is told to retry; then the first finishes.
    let entered!: () => void;
    let release!: () => void;
    const inSync = new Promise<void>(resolve => { entered = resolve; });
    fake.hold = { entered, release: new Promise<void>(resolve => { release = resolve; }) };
    const processing = deliver('customer.subscription.created', first, { id: 'evt_dup1' });
    await inSync;
    expect((await deliver('customer.subscription.created', first, { id: 'evt_dup1' })).status).toBe(409);
    release();
    expect((await processing).status).toBe(200);
    expect(await (await deliver('customer.subscription.created', first, { id: 'evt_dup1' })).json()).toEqual({ received: true, duplicate: true });
    expect((await db().query(`SELECT outcome, attempts FROM "BillingEvent" WHERE id='evt_dup1'`)).rows).toEqual([{ outcome: 'applied', attempts: 1 }]);
    expect(await tier('bill-b')).toBe('PREMIUM');

    // Replaced: the first is canceled and a new one is active. The old
    // cancellation arrives last and must not remove Premium.
    first.status = 'canceled'; first.ended_at = now();
    const second = sub('sub_2', 'cus_b', 'active', { start_date: now() });
    fake.subs.push(second);
    await deliver('customer.subscription.created', second);
    await deliver('customer.subscription.deleted', { ...first });
    expect(await tier('bill-b')).toBe('PREMIUM');
    expect((await db().query(`SELECT "stripeSubscriptionId" FROM "User" WHERE id='bill-b'`)).rows[0].stripeSubscriptionId).toBe('sub_2');

    // Stale: an "active" payload arrives after Stripe already canceled it.
    second.status = 'canceled'; second.ended_at = now();
    await deliver('customer.subscription.updated', { ...second, status: 'active', ended_at: null });
    expect(await tier('bill-b')).toBe('FREE');
    expect(await premium('bill-b')).toBe(false);
  });

  it('keeps access while past due, offers recovery, and ends at unpaid', async () => {
    await member('bill-c', 'cus_c');
    const s = sub('sub_c', 'cus_c', 'past_due');
    fake.subs.push(s);
    await deliver('invoice.payment_failed', { id: 'in_c1', object: 'invoice', customer: 'cus_c', billing_reason: 'subscription_cycle',
      parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_c' } } });
    expect(await tier('bill-c')).toBe('PREMIUM');
    signIn('bill-c');
    expect(await readStatus()).toMatchObject({ premium: true, source: 'subscription', status: 'past_due', canManage: true, canCheckout: false });

    s.status = 'unpaid';
    await deliver('customer.subscription.updated', s);
    expect(await tier('bill-c')).toBe('FREE');
    expect(await readStatus()).toMatchObject({ premium: false, source: 'free', status: 'unpaid', canManage: true, canCheckout: false });
    const retry = await post({ plan: 'monthly' });
    expect(retry.status).toBe(409);
    expect(await retry.json()).toMatchObject({ manage: true });
    expect(fake.calls.sessionCreate).toBe(0);
    expect((await portal()).status).toBe(200);
  });

  it('keeps complimentary access apart from subscriptions, and staff cannot demote a payer', async () => {
    await member('bill-d', 'cus_d');
    const s = sub('sub_d', 'cus_d', 'active');
    fake.subs.push(s);
    await deliver('customer.subscription.created', s);
    await updateAdminUser('bill-d', { email: '', tier: 'FREE' }, 'staff@campfit.test');
    expect(await tier('bill-d')).toBe('PREMIUM');

    await db().query(`INSERT INTO "User"(id, email) VALUES ('bill-comp', 'bill-comp@campfit.test')`);
    await updateAdminUser('bill-comp', { email: '', tier: 'PREMIUM' }, 'staff@campfit.test');
    signIn('bill-comp');
    expect(await readStatus()).toMatchObject({ premium: true, source: 'complimentary', canManage: false, canCheckout: false });
    expect((await portal()).status).toBe(404);
    expect((await post()).status).toBe(409);

    // Removing a grant while paid access remains keeps Premium with the payment.
    const access = async () => (await getAdminUserProfiles()).find(p => p.id === 'bill-d')!.premium;
    await updateAdminUser('bill-d', { email: '', tier: 'PREMIUM' }, 'staff@campfit.test');
    expect(await access()).toEqual({ subscription: true, season: false, complimentary: true });
    await updateAdminUser('bill-d', { email: '', tier: 'FREE' }, 'staff@campfit.test');
    expect(await tier('bill-d')).toBe('PREMIUM');
    expect(await access()).toEqual({ subscription: true, season: false, complimentary: false });

    // A grant to a subscriber outlasts the subscription.
    await updateAdminUser('bill-d', { email: '', tier: 'PREMIUM' }, 'staff@campfit.test');
    s.status = 'canceled'; s.ended_at = now();
    await deliver('customer.subscription.deleted', s);
    expect(await tier('bill-d')).toBe('PREMIUM');
    signIn('bill-d');
    expect(await readStatus()).toMatchObject({ source: 'complimentary' });
    expect(await access()).toEqual({ subscription: false, season: false, complimentary: true });
  });
});

describe('checkout', () => {
  it('stays closed without the webhook, and creates a customer before the first save', async () => {
    signIn('bill-e');
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', '');
    expect((await post()).status).toBe(503);
    expect(fake.calls.customerCreate).toBe(0);
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', SECRET);
    const response = await post();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const [session] = fake.sessions.values();
    expect(session.params).toMatchObject({
      mode: 'subscription', customer: 'cus_' + (fake.n - 1), line_items: [{ price: 'price_monthly', quantity: 1 }],
      success_url: 'https://campfit.test/dashboard?upgraded=true', cancel_url: 'https://campfit.test/dashboard?checkout=cancelled',
    });
    expect(await tier('bill-e')).toBe('FREE');
    expect((await post({ plan: 'yearly' })).status).toBe(400);
  });

  it('reuses one open session, serializes tabs, and expires it when the plan changes', async () => {
    signIn('bill-f');
    const [a, b] = await Promise.all([post({ plan: 'monthly' }), post({ plan: 'monthly' })]);
    const urls = [(await a.json()).url, (await b.json()).url];
    expect(urls[0]).toBe(urls[1]);
    expect(fake.calls.sessionCreate).toBe(1);

    const season = await post({ plan: 'season' });
    expect(season.status).toBe(200);
    expect(fake.calls.sessionCreate).toBe(2);
    expect(fake.calls.expire).toBe(1);
    expect([...fake.sessions.values()].map(s => s.status)).toEqual(['expired', 'open']);
    expect((await db().query(`SELECT plan, status FROM "BillingCheckout" ORDER BY "createdAt"`)).rows)
      .toEqual([{ plan: 'monthly', status: 'expired' }, { plan: 'season', status: 'open' }]);

    // A changed season end never reuses the old season session.
    vi.stubEnv('STRIPE_SEASON_ENDS_AT', new Date(SEASON_END.getTime() + day * 1000).toISOString());
    await post({ plan: 'season' });
    expect(fake.calls.sessionCreate).toBe(3);
  });
});

describe('season pass', () => {
  async function paySeason(id: string) {
    signIn(id);
    const { url } = await (await post({ plan: 'season' })).json();
    const session = [...fake.sessions.values()].find(s => s.url === url)!;
    const charge = { id: `ch_${id}`, refunded: false, disputed: false, payment_intent: `pi_${id}` };
    fake.intents.set(`pi_${id}`, { id: `pi_${id}`, status: 'succeeded', charge });
    Object.assign(session, { status: 'complete', payment_status: 'paid', payment_intent: `pi_${id}` });
    return { session, charge };
  }

  it('grants only on paid confirmation, until the end date, and revokes on refund', async () => {
    const { session, charge } = await paySeason('bill-g');
    // An unpaid "completed" payload is not trusted: Stripe is read back.
    Object.assign(session, { payment_status: 'unpaid' });
    fake.intents.get('pi_bill-g')!.status = 'processing';
    await deliver('checkout.session.completed', { ...session, payment_status: 'paid' });
    expect(await premium('bill-g')).toBe(false);

    Object.assign(session, { payment_status: 'paid' });
    fake.intents.get('pi_bill-g')!.status = 'succeeded';
    await deliver('checkout.session.async_payment_succeeded', session);
    expect(await premium('bill-g')).toBe(true);
    expect(await tier('bill-g')).toBe('FREE');
    expect(await readStatus()).toMatchObject({ premium: true, source: 'season', endsAt: SEASON_END.toISOString(), canCheckout: false });
    expect((await post({ plan: 'monthly' })).status).toBe(409);

    charge.refunded = true;
    await deliver('charge.refunded', charge);
    expect(await premium('bill-g')).toBe(false);
  });

  it('expires on its date and lets a failed delayed payment start over', async () => {
    await paySeason('bill-h');
    await deliver('checkout.session.completed', [...fake.sessions.values()][0]);
    expect(await premium('bill-h')).toBe(true);
    await db().query(`UPDATE "BillingSeasonPass" SET "endsAt" = now() - interval '1 second'`);
    expect(await premium('bill-h')).toBe(false);

    const { session } = await paySeason('bill-i');
    Object.assign(session, { payment_status: 'unpaid' });
    fake.intents.get('pi_bill-i')!.status = 'requires_payment_method';
    await deliver('checkout.session.async_payment_failed', session);
    expect(await premium('bill-i')).toBe(false);
    expect((await post({ plan: 'season' })).status).toBe(200);
  });

  it('confirms a season paid in another tab instead of selling another', async () => {
    await paySeason('bill-j');
    expect((await post({ plan: 'monthly' })).status).toBe(409);
    expect(await premium('bill-j')).toBe(true);
    expect(fake.calls.sessionCreate).toBe(1);
  });

  it('closes season sales 35 minutes before the end and expires the session at the end', async () => {
    const soon = new Date(Date.now() + 3 * 3_600_000);
    vi.stubEnv('STRIPE_SEASON_ENDS_AT', soon.toISOString());
    signIn('bill-k');
    await post({ plan: 'season' });
    expect([...fake.sessions.values()][0].params.expires_at).toBe(Math.floor(soon.getTime() / 1000));
    vi.stubEnv('STRIPE_SEASON_ENDS_AT', new Date(Date.now() + 20 * 60_000).toISOString());
    expect((await post({ plan: 'season' })).status).toBe(503);
  });
});

describe('status and metrics', () => {
  it('shows verified offers to visitors without identifiers', async () => {
    const response = await status();
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual({
      premium: false, source: 'free', status: 'none', canManage: false, canCheckout: false, endsAt: null, cancelAtPeriodEnd: false,
      previewPhase: 'off',
      offers: [
        { plan: 'monthly', amount: 800, currency: 'usd', interval: 'month' },
        { plan: 'season', amount: 2900, currency: 'usd', interval: 'season', endsAt: SEASON_END.toISOString() },
      ],
      testMode: false,
    });
    fake.prices.get('price_monthly')!.recurring.interval = 'year';
    clearBillingPriceCache();
    expect((await readStatus()).offers.map((o: Obj) => o.plan)).toEqual(['season']);
  });

  it('counts each subscription and invoice once', async () => {
    await member('bill-m', 'cus_m');
    await member('bill-n', 'cus_n');
    const m = sub('sub_m', 'cus_m', 'active');
    const n = sub('sub_n', 'cus_n', 'past_due');
    fake.subs.push(m, n);
    const renewal = { id: 'in_m1', object: 'invoice', customer: 'cus_m', billing_reason: 'subscription_cycle',
      parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_m' } } };
    await deliver('invoice.paid', renewal);
    await deliver('invoice.paid', renewal);
    const failure = { ...renewal, id: 'in_n1', customer: 'cus_n', parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_n' } } };
    await deliver('invoice.payment_failed', failure);
    await deliver('invoice.payment_failed', failure);
    expect(await billingMetrics()).toEqual({
      active: 1, pastDue: 1, season: 0, activated30d: 2, renewed30d: 1, canceled30d: 0, failed30d: 1,
      syncFailed30d: 0, syncQuarantined30d: 0,
    });
    m.status = 'canceled'; m.ended_at = now();
    await deliver('customer.subscription.deleted', m);
    expect(await billingMetrics()).toMatchObject({ active: 0, canceled30d: 1 });
  });

  it('counts failed and quarantined syncs by latest outcome, apart from failed payments', async () => {
    await member('bill-o', 'cus_o');
    const o = sub('sub_o', 'cus_o', 'active');
    fake.subs.push(o);
    await deliver('customer.subscription.created', sub('sub_x', 'cus_unknown', 'active'));
    // Stripe is down for two deliveries; one is retried successfully below.
    fake.hold = { entered: () => { throw new Error('Stripe unavailable'); }, release: Promise.resolve() };
    expect((await deliver('customer.subscription.created', o, { id: 'evt_retry1' })).status).toBe(500);
    fake.hold = { entered: () => { throw new Error('Stripe unavailable'); }, release: Promise.resolve() };
    await deliver('customer.subscription.updated', o, { id: 'evt_still' });
    // A handler that stopped mid-run, after its lease lapsed.
    await db().query(`INSERT INTO "BillingEvent"(id, type, "leaseUntil") VALUES ('evt_stuck', 'invoice.paid', now() - interval '1 minute')`);
    expect(await billingMetrics()).toMatchObject({ syncFailed30d: 3, syncQuarantined30d: 1, failed30d: 0 });
    expect((await deliver('customer.subscription.created', o, { id: 'evt_retry1' })).status).toBe(200);
    expect(await billingMetrics()).toMatchObject({ syncFailed30d: 2, syncQuarantined30d: 1 });
  });
});
