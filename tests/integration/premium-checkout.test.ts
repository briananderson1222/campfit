import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { POST } from '@/app/api/stripe/checkout/route';
import { getStripeCustomerId, setUserStripeSubscription } from '@/lib/stripe-repository';
import { getUserTier } from '@/lib/tier';

const { customer, checkout } = vi.hoisted(() => ({
  customer: vi.fn(async () => ({ id: 'cus_fixture' })),
  checkout: vi.fn(async () => ({ url: 'https://checkout.example.test/fixture' })),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'first-upgrade', email: 'upgrade@campfit.test' } } }) },
  }),
}));
vi.mock('@/lib/stripe', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/stripe')>(),
  getStripe: () => ({ customers: { create: customer }, checkout: { sessions: { create: checkout } } }),
}));

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  await getTestPool().query(`DELETE FROM "User" WHERE id='first-upgrade'`);
});

it('keeps checkout closed if the subscription webhook is missing', async () => {
  vi.stubEnv('STRIPE_SECRET_KEY', 'fixture');
  vi.stubEnv('STRIPE_PRICE_ID', 'price_fixture');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', '');
  expect((await POST()).status).toBe(503);
  expect(customer).not.toHaveBeenCalled();
  expect(checkout).not.toHaveBeenCalled();
});

it('can receive a subscription before the first save and blocks repeat upgrades', async () => {
  vi.stubEnv('STRIPE_SECRET_KEY', 'fixture');
  vi.stubEnv('STRIPE_PRICE_ID', 'price_fixture');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'fixture');
  expect((await POST()).status).toBe(200);
  expect(await getStripeCustomerId('first-upgrade')).toBe('cus_fixture');
  expect(await getUserTier('first-upgrade')).toBe('FREE');
  expect(checkout).toHaveBeenCalledWith(expect.objectContaining({
    customer: 'cus_fixture',
    subscription_data: { metadata: { userId: 'first-upgrade' } },
    line_items: [{ price: 'price_fixture', quantity: 1 }],
  }));
  await setUserStripeSubscription('first-upgrade', 'sub_fixture', 'PREMIUM');
  expect(await getUserTier('first-upgrade')).toBe('PREMIUM');
  expect((await POST()).status).toBe(409);
  expect(checkout).toHaveBeenCalledTimes(1);
});
