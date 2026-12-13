import Stripe from "stripe";

// Initialized lazily so missing key only throws at runtime, not build time
let _stripe: Stripe | null = null;

export function getStripe(): Stripe {
  if (!_stripe) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
    _stripe = new Stripe(key);
  }
  return _stripe;
}

// Checkout needs the webhook to grant Premium after payment.
export function checkoutPriceId() {
  if (!process.env.STRIPE_SECRET_KEY?.trim() || !process.env.STRIPE_WEBHOOK_SECRET?.trim()) return null;
  return process.env.STRIPE_PRICE_ID?.trim() || null;
}
