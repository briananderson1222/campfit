import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';

const repo = vi.hoisted(() => ({
  getBillingUser: vi.fn(),
  listSubscriptions: vi.fn(),
  activeSeasonPass: vi.fn(),
  withBillingLock: vi.fn(),
}));
const stripe = vi.hoisted(() => ({ getStripe: vi.fn() }));
const saves = vi.hoisted(() => ({ upsertSaveUser: vi.fn() }));

vi.mock('@/lib/billing-repository', () => repo);
vi.mock('@/lib/stripe', () => stripe);
vi.mock('@/lib/save-repository', () => saves);
vi.mock('@/lib/db', () => ({ getPool: () => { throw new Error('no pool in unit tests'); } }));

import { PREVIEW_END, PREVIEW_START, previewActive, previewPhase } from '@/lib/registration-preview';
import { billingConfig, newSalesOpen, planPriceId } from '@/lib/billing-config';
import { clearBillingPriceCache, getBillingStatus, getOffers } from '@/lib/billing';
import { startCheckout } from '@/lib/billing-checkout';
import { getUserTier, savePlan } from '@/lib/tier';

const BEFORE = new Date('2027-01-01T06:59:59.999Z'); // Dec 31 23:59:59.999 MST
const FIRST = new Date('2027-01-01T07:00:00.000Z'); // Jan 1 00:00 MST
const LAST = new Date('2027-03-01T06:59:59.999Z'); // Feb 28 23:59:59.999 MST
const AFTER = new Date('2027-03-01T07:00:00.000Z'); // Mar 1 00:00 MST

/** Clears every switch the preview and billing read, so each test sets only what it means. */
function cleanEnv() {
  for (const name of ['CAMPFIT_REGISTRATION_PREVIEW', 'CAMPFIT_PRIVATE_DEV', 'NEXT_PUBLIC_CAMPFIT_PRIVATE_DEV', 'VERCEL_ENV',
    'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PRICE_ID', 'STRIPE_SEASON_PRICE_ID', 'STRIPE_SEASON_ENDS_AT',
    'CAMPFIT_DEV_BILLING_ORIGIN']) vi.stubEnv(name, '');
  vi.stubEnv('NODE_ENV', 'test');
}

function stripeConfigured() {
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_x');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_x');
  vi.stubEnv('STRIPE_PRICE_ID', 'price_month');
  vi.stubEnv('STRIPE_SEASON_PRICE_ID', 'price_season');
  vi.stubEnv('STRIPE_SEASON_ENDS_AT', '2027-09-01T06:00:00Z');
}

/** A query-only fake: records every statement, answers the premium/connections read. */
function fakeDb(row: { premium: boolean; connections?: number } | null) {
  const statements: string[] = [];
  const query = async (sql: string) => {
    statements.push(sql);
    return { rows: row ? [{ premium: row.premium, connections: row.connections ?? 0 }] : [] };
  };
  return Object.assign({ query } as unknown as Pick<PoolClient, 'query'>, { statements });
}

beforeEach(() => {
  cleanEnv();
  clearBillingPriceCache();
  for (const fn of [...Object.values(repo), stripe.getStripe, saves.upsertSaveUser]) fn.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe('preview window', () => {
  it('runs Jan 1 through Feb 28 2027 in Mountain Time, end exclusive', () => {
    expect(PREVIEW_START).toBe('2027-01-01T07:00:00.000Z');
    expect(PREVIEW_END).toBe('2027-03-01T07:00:00.000Z');
    vi.stubEnv('CAMPFIT_REGISTRATION_PREVIEW', '1');
    expect(previewPhase(new Date('2026-12-21T12:00:00Z'))).toBe('upcoming');
    expect(previewPhase(BEFORE)).toBe('upcoming');
    expect(previewPhase(FIRST)).toBe('active');
    expect(previewPhase(LAST)).toBe('active');
    expect(previewPhase(AFTER)).toBe('off');
    expect(previewPhase(new Date('2028-01-15T12:00:00Z'))).toBe('off');
    expect(previewActive(FIRST)).toBe(true);
    expect(previewActive(AFTER)).toBe(false);
    expect(previewPhase(new Date('nope'))).toBe('off');
  });

  it('turns on in Vercel production and production builds, off elsewhere and in private dev', () => {
    const at = (env: Record<string, string>) => {
      cleanEnv();
      for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
      return previewPhase(FIRST);
    };
    expect(at({})).toBe('off');
    expect(at({ NODE_ENV: 'development' })).toBe('off');
    expect(at({ VERCEL_ENV: 'production', NODE_ENV: 'production' })).toBe('active');
    expect(at({ NODE_ENV: 'production' })).toBe('active');
    expect(at({ VERCEL_ENV: 'preview', NODE_ENV: 'production' })).toBe('off');
    expect(at({ NODE_ENV: 'production', CAMPFIT_PRIVATE_DEV: '1' })).toBe('off');
    expect(at({ NODE_ENV: 'production', NEXT_PUBLIC_CAMPFIT_PRIVATE_DEV: '1' })).toBe('off');
    expect(at({ CAMPFIT_PRIVATE_DEV: '1', CAMPFIT_REGISTRATION_PREVIEW: '1' })).toBe('active');
    expect(at({ VERCEL_ENV: 'production', CAMPFIT_REGISTRATION_PREVIEW: '0' })).toBe('off');
  });

  it('reads the environment on every call, not once', () => {
    expect(previewPhase(FIRST)).toBe('off');
    vi.stubEnv('VERCEL_ENV', 'production');
    expect(previewPhase(FIRST)).toBe('active');
  });
});

describe('preview Premium is computed, never stored', () => {
  beforeEach(() => vi.stubEnv('CAMPFIT_REGISTRATION_PREVIEW', '1'));

  it('grants a signed-in account with no local row yet, and writes nothing', async () => {
    const db = fakeDb(null);
    expect(await savePlan('new-user', db, FIRST)).toEqual({
      isPremium: true, ownPremium: false, preview: true, previewPhase: 'active', freeSaveLimit: 5,
    });
    expect(await getUserTier('new-user', db, FIRST)).toBe('PREMIUM');
    expect(db.statements.every(sql => /^\s*SELECT/i.test(sql))).toBe(true);
  });

  it('ends on Mar 1 with the referral limit untouched', async () => {
    const db = fakeDb({ premium: false, connections: 2 });
    expect(await savePlan('parent', db, LAST)).toMatchObject({ isPremium: true, preview: true, freeSaveLimit: 15 });
    expect(await savePlan('parent', db, AFTER)).toEqual({
      isPremium: false, ownPremium: false, preview: false, previewPhase: 'off', freeSaveLimit: 15,
    });
    expect(await getUserTier('parent', db, AFTER)).toBe('FREE');
    expect(db.statements.every(sql => /^\s*SELECT/i.test(sql))).toBe(true);
  });

  it('keeps own Premium as own, before, during and after', async () => {
    const db = fakeDb({ premium: true });
    for (const now of [BEFORE, FIRST, AFTER]) {
      expect(await savePlan('member', db, now)).toMatchObject({ isPremium: true, ownPremium: true, preview: false });
    }
  });

  it('is off before the window', async () => {
    expect(await savePlan('parent', fakeDb({ premium: false }), BEFORE)).toMatchObject({
      isPremium: false, preview: false, previewPhase: 'upcoming',
    });
  });
});

describe('billing status during the preview', () => {
  beforeEach(() => vi.stubEnv('CAMPFIT_REGISTRATION_PREVIEW', '1'));
  const user = (extra: Record<string, unknown> = {}) =>
    ({ id: 'u', tier: 'FREE', premiumFromBilling: false, stripeCustomerId: null, stripeSubscriptionId: null, ...extra });

  it('tells visitors the phase without granting anything', async () => {
    expect(await getBillingStatus(null, FIRST)).toMatchObject({ premium: false, source: 'free', previewPhase: 'active' });
    expect(await getBillingStatus(null, BEFORE)).toMatchObject({ premium: false, previewPhase: 'upcoming' });
    expect(repo.getBillingUser).not.toHaveBeenCalled();
  });

  it('labels preview-only accounts, with or without a row, and ends with the window', async () => {
    repo.getBillingUser.mockResolvedValue(null);
    expect(await getBillingStatus('new', FIRST)).toMatchObject({
      premium: true, source: 'preview', status: 'none', endsAt: PREVIEW_END, canCheckout: false, canManage: false,
    });
    repo.getBillingUser.mockResolvedValue(user());
    repo.listSubscriptions.mockResolvedValue([]);
    repo.activeSeasonPass.mockResolvedValue(null);
    expect(await getBillingStatus('u', LAST)).toMatchObject({ premium: true, source: 'preview', endsAt: PREVIEW_END });
    expect(await getBillingStatus('u', AFTER)).toMatchObject({ premium: false, source: 'free', endsAt: null, previewPhase: 'off' });
  });

  it('never reports paid members or staff grants as preview', async () => {
    repo.listSubscriptions.mockResolvedValue([]);
    repo.activeSeasonPass.mockResolvedValue(null);
    repo.getBillingUser.mockResolvedValue(user({ tier: 'PREMIUM' }));
    expect(await getBillingStatus('u', FIRST)).toMatchObject({ premium: true, source: 'complimentary' });
    repo.getBillingUser.mockResolvedValue(user({ tier: 'PREMIUM', premiumFromBilling: true }));
    expect(await getBillingStatus('u', FIRST)).toMatchObject({ premium: true, source: 'subscription' });
    const endsAt = new Date('2027-08-01T06:00:00Z');
    repo.getBillingUser.mockResolvedValue(user());
    repo.activeSeasonPass.mockResolvedValue({ endsAt });
    expect(await getBillingStatus('u', FIRST)).toMatchObject({ source: 'season', endsAt: endsAt.toISOString() });
  });

  it('keeps a lapsed subscriber able to manage billing under the preview', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_x');
    repo.getBillingUser.mockResolvedValue(user({ stripeCustomerId: 'cus_x', stripeSubscriptionId: 'sub_x' }));
    repo.listSubscriptions.mockResolvedValue([{
      id: 'sub_x', status: 'unpaid', allowedPrice: true, startedAt: new Date('2026-06-01'), endedAt: null,
      cancelAt: null, currentPeriodEnd: null, cancelAtPeriodEnd: false,
    }]);
    repo.activeSeasonPass.mockResolvedValue(null);
    expect(await getBillingStatus('u', FIRST)).toMatchObject({
      premium: true, source: 'preview', status: 'unpaid', canManage: true, canCheckout: false,
    });
  });
});

describe('new sales in production', () => {
  it('stay closed with live credentials and price IDs, during and long after the preview', async () => {
    stripeConfigured();
    for (const env of [{ VERCEL_ENV: 'production', NODE_ENV: 'production' }, { NODE_ENV: 'production' },
      { VERCEL_ENV: 'preview', NODE_ENV: 'production' }]) {
      for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
      expect(newSalesOpen()).toBe(false);
      for (const now of [BEFORE, FIRST, AFTER, new Date('2028-06-01T00:00:00Z')]) {
        expect(planPriceId('monthly', billingConfig(), now)).toBeNull();
        expect(planPriceId('season', billingConfig(), now)).toBeNull();
        expect(await getOffers(now)).toEqual([]);
      }
      cleanEnv();
      stripeConfigured();
    }
    expect(stripe.getStripe).not.toHaveBeenCalled();
  });

  it('refuses Checkout before touching the account or Stripe', async () => {
    stripeConfigured();
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('NODE_ENV', 'production');
    for (const plan of ['monthly', 'season'] as const) {
      expect(await startCheckout({ id: 'u', email: 'p@example.test', name: '' }, plan, FIRST)).toEqual({
        status: 503, body: { error: 'Upgrades are currently unavailable.' },
      });
    }
    expect(saves.upsertSaveUser).not.toHaveBeenCalled();
    expect(repo.withBillingLock).not.toHaveBeenCalled();
    expect(stripe.getStripe).not.toHaveBeenCalled();
  });

  it('stay open for the private dev sandbox on test keys only, and for local tests', () => {
    stripeConfigured();
    expect(planPriceId('monthly')).toBe('price_month');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('CAMPFIT_PRIVATE_DEV', '1');
    vi.stubEnv('CAMPFIT_DEV_BILLING_ORIGIN', 'https://dev.camp.fit');
    expect(planPriceId('monthly')).toBeNull(); // live key: blocked
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_x');
    expect(planPriceId('monthly')).toBe('price_month');
  });
});
