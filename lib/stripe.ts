import Stripe from "stripe";
import { billingConfig, planPriceId } from "@/lib/billing-config";

// Initialized lazily so a missing key only throws at runtime, not build time.
let _stripe: { key: string; client: Stripe } | null = null;

export function getStripe(): Stripe {
  const key = billingConfig().secretKey;
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
  if (_stripe?.key !== key) {
    // Webhook handlers hold a per-account lock while they read Stripe, so keep
    // requests short and let the SDK retry transient failures with its own
    // idempotency keys.
    _stripe = { key, client: new Stripe(key, { maxNetworkRetries: 2, timeout: 15_000 }) };
  }
  return _stripe.client;
}

// Checkout needs the webhook to grant Premium after payment.
export function checkoutPriceId() {
  return planPriceId("monthly");
}
