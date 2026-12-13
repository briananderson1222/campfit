import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { upsertSaveUser } from "@/lib/save-repository";
import { getUserTier } from "@/lib/tier";
import { getStripe, checkoutPriceId } from "@/lib/stripe";
import { getStripeCustomerId, setStripeCustomerId } from "@/lib/stripe-repository";

export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const price = checkoutPriceId();
  if (!price) {
    return NextResponse.json({ error: "Upgrades are currently unavailable." }, { status: 503 });
  }
  if (await getUserTier(user.id) === "PREMIUM") {
    return NextResponse.json({ error: "You already have Premium. Refresh to manage it." }, { status: 409 });
  }

  // An account can upgrade before its first save creates the local user row.
  await upsertSaveUser({ id: user.id, email: user.email ?? "", name: user.user_metadata?.name ?? "" });
  const stripe = getStripe();
  // Get or create Stripe customer
  let customerId = await getStripeCustomerId(user.id);

  if (!customerId) {
    const customer = await stripe.customers.create({
      email: user.email,
      metadata: { userId: user.id },
    }, { idempotencyKey: "campfit-customer-" + user.id });
    customerId = customer.id;
    await setStripeCustomerId(user.id, customerId);
  }

  const origin = process.env.NEXT_PUBLIC_APP_URL ?? "https://camp.fit";

  const session = await stripe.checkout.sessions.create({
    customer: customerId,
    mode: "subscription",
    line_items: [{ price, quantity: 1 }],
    success_url: `${origin}/dashboard?upgraded=true`,
    cancel_url: `${origin}/dashboard`,
    allow_promotion_codes: true,
    subscription_data: {
      metadata: { userId: user.id },
    },
  });

  return NextResponse.json({ url: session.url });
}
