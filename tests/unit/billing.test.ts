import { afterEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import { pickCurrentSubscription, premiumSql } from '@/lib/billing-access';
import { billingConfig, parseSeasonEnd, planPriceId } from '@/lib/billing-config';
import { toSubscriptionRow } from '@/lib/billing-sync';

afterEach(() => vi.unstubAllEnvs());

const row = (id: string, status: string, startedAt: string, allowedPrice = true) =>
  ({ id, status, allowedPrice, startedAt: new Date(startedAt), endedAt: null });

describe('premiumSql', () => {
  it('reads tier and unexpired paid season passes for the alias', () => {
    const sql = premiumSql('u');
    expect(sql).toContain(`u.tier = 'PREMIUM'`);
    expect(sql).toContain(`bsp."userId" = u.id AND bsp.status = 'paid' AND bsp."endsAt" > now()`);
  });
  it('refuses anything but a plain identifier', () => {
    expect(() => premiumSql('u; DROP TABLE "User"')).toThrow();
    expect(() => premiumSql('"User"')).toThrow();
  });
});

describe('pickCurrentSubscription', () => {
  it('keeps a replacement over an older cancellation and ignores order', () => {
    const subs = [row('sub_new', 'active', '2026-06-01'), row('sub_old', 'canceled', '2026-01-01')];
    expect(pickCurrentSubscription(subs)?.id).toBe('sub_new');
    expect(pickCurrentSubscription([...subs].reverse())?.id).toBe('sub_new');
  });
  it('prefers an entitled subscription, then a recoverable one, and never a disallowed price', () => {
    expect(pickCurrentSubscription([row('sub_a', 'unpaid', '2026-07-01'), row('sub_b', 'past_due', '2026-01-01')])?.id).toBe('sub_b');
    expect(pickCurrentSubscription([row('sub_c', 'unpaid', '2026-01-01')])?.id).toBe('sub_c');
    expect(pickCurrentSubscription([row('sub_d', 'active', '2026-01-01', false)])).toBeNull();
    expect(pickCurrentSubscription([row('sub_e', 'canceled', '2026-01-01')])).toBeNull();
  });
});

describe('billing configuration', () => {
  it('requires an explicit zone for the season end', () => {
    expect(parseSeasonEnd('2027-09-01')).toBeNull();
    expect(parseSeasonEnd('2027-09-01T00:00:00')).toBeNull();
    expect(parseSeasonEnd('2027-09-01T06:00:00Z')?.toISOString()).toBe('2027-09-01T06:00:00.000Z');
    expect(parseSeasonEnd('2027-09-01T00:00:00-06:00')?.toISOString()).toBe('2027-09-01T06:00:00.000Z');
  });
  it('keeps every plan closed without the webhook secret and closes season sales 35 minutes early', () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_x');
    vi.stubEnv('STRIPE_PRICE_ID', 'price_month');
    vi.stubEnv('STRIPE_SEASON_PRICE_ID', 'price_season');
    vi.stubEnv('STRIPE_SEASON_ENDS_AT', '2027-09-01T06:00:00Z');
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', '');
    expect(planPriceId('monthly')).toBeNull();
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_x');
    expect(billingConfig().livemode).toBe(false);
    expect(planPriceId('monthly')).toBe('price_month');
    expect(planPriceId('season', billingConfig(), new Date('2027-09-01T05:00:00Z'))).toBe('price_season');
    expect(planPriceId('season', billingConfig(), new Date('2027-09-01T05:30:00Z'))).toBeNull();
    vi.stubEnv('STRIPE_SEASON_ENDS_AT', 'soon');
    expect(planPriceId('season')).toBeNull();
  });
});

describe('private dev billing', () => {
  const dev = (key: string, origin: string, flag = 'CAMPFIT_PRIVATE_DEV') => {
    vi.stubEnv('CAMPFIT_DEV_TAIL_HOST', 'box.example.ts.net:3217');
    vi.stubEnv(flag, '1');
    vi.stubEnv('STRIPE_SECRET_KEY', key);
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_x');
    vi.stubEnv('STRIPE_PRICE_ID', 'price_month');
    vi.stubEnv('CAMPFIT_DEV_BILLING_ORIGIN', origin);
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://camp.fit');
    return billingConfig();
  };
  it('runs on a test key with an allowed origin, returning only to that origin', () => {
    for (const origin of ['https://box.example.ts.net:3217', 'https://dev.camp.fit']) {
      const config = dev('sk_test_x', origin);
      expect(config).toMatchObject({ secretKey: 'sk_test_x', origin, livemode: false, testMode: true });
      expect(planPriceId('monthly', config)).toBe('price_month');
    }
    expect(dev('rk_test_x', 'https://dev.camp.fit', 'NEXT_PUBLIC_CAMPFIT_PRIVATE_DEV').testMode).toBe(true);
  });
  it('fails closed on a live or unknown key, or an origin off the allowlist', () => {
    for (const [key, origin] of [
      ['sk_live_x', 'https://dev.camp.fit'], ['rk_live_x', 'https://dev.camp.fit'], ['fixture', 'https://dev.camp.fit'],
      ['sk_test_x', ''], ['sk_test_x', 'https://camp.fit'], ['sk_test_x', 'http://dev.camp.fit'],
      ['sk_test_x', 'https://dev.camp.fit/'], ['sk_test_x', 'https://dev.camp.fit.evil.test'],
      ['sk_test_x', 'https://box.example.ts.net'],
    ]) {
      const config = dev(key, origin);
      expect(config, `${key} ${origin}`).toMatchObject({ secretKey: null, webhookSecret: null, testMode: false, livemode: false });
      expect(config.origin).not.toBe('https://camp.fit');
      expect(planPriceId('monthly', config)).toBeNull();
    }
  });
  it('leaves production unchanged', () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_x');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://camp.fit');
    vi.stubEnv('CAMPFIT_DEV_BILLING_ORIGIN', 'https://dev.camp.fit');
    expect(billingConfig()).toMatchObject({ secretKey: 'sk_live_x', origin: 'https://camp.fit', livemode: true, testMode: false });
  });
});

describe('toSubscriptionRow', () => {
  const sub = (items: Array<{ price: string; quantity?: number }>) => ({
    id: 'sub_x', object: 'subscription', customer: 'cus_x', status: 'active', cancel_at_period_end: false,
    cancel_at: null, ended_at: null, start_date: 1_780_000_000, created: 1_780_000_000,
    items: { data: items.map(i => ({ price: { id: i.price }, quantity: i.quantity ?? 1, current_period_end: 1_782_000_000 })) },
  }) as unknown as Stripe.Subscription;
  it('allows only a single configured price at quantity one', () => {
    vi.stubEnv('STRIPE_PRICE_ID', 'price_month');
    vi.stubEnv('STRIPE_ALLOWED_PRICE_IDS', 'price_legacy, bad id');
    const config = billingConfig();
    expect(toSubscriptionRow(sub([{ price: 'price_month' }]), 'u', config)).toMatchObject({
      allowedPrice: true, currentPeriodEnd: new Date(1_782_000_000_000), cancelAtPeriodEnd: false,
    });
    expect(toSubscriptionRow(sub([{ price: 'price_legacy' }]), 'u', config).allowedPrice).toBe(true);
    expect(toSubscriptionRow(sub([{ price: 'price_other' }]), 'u', config).allowedPrice).toBe(false);
    expect(toSubscriptionRow(sub([{ price: 'price_month', quantity: 2 }]), 'u', config).allowedPrice).toBe(false);
    expect(toSubscriptionRow(sub([{ price: 'price_month' }, { price: 'price_month' }]), 'u', config).allowedPrice).toBe(false);
  });
});
