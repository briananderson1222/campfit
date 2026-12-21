import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { billingConfig } from "@/lib/billing-config";
import { claimEvent, finishEvent } from "@/lib/billing-repository";
import { handleStripeEvent } from "@/lib/billing-sync";
import { getStripe } from "@/lib/stripe";

// Signed Stripe events (docs/billing.md). Each event ID is processed once;
// a failure, or a delivery that overlaps another of the same event, answers
// with an error status so Stripe retries it.
export async function POST(request: Request) {
  const config = billingConfig();
  if (!config.secretKey || !config.webhookSecret) {
    return NextResponse.json({ error: "Billing is not configured" }, { status: 503 });
  }
  const signature = request.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ error: "No signature" }, { status: 400 });
  }

  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(await request.text(), signature, config.webhookSecret);
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  const claim = await claimEvent(event.id, event.type);
  if (claim === "duplicate") return NextResponse.json({ received: true, duplicate: true });
  if (claim === "busy") {
    // Another delivery of this event is processing it; Stripe retries later.
    return NextResponse.json({ error: "Event is being processed" }, { status: 409 });
  }
  try {
    const result = await handleStripeEvent(event);
    await finishEvent(event.id, result.outcome, result.reason, result.userId);
    if (result.outcome === "quarantined") console.warn("Stripe event quarantined", { type: event.type, reason: result.reason });
    return NextResponse.json({ received: true });
  } catch (error) {
    const reason = error instanceof Error ? `${error.name}${"code" in error && error.code ? `:${error.code}` : ""}` : "error";
    await finishEvent(event.id, "failed", reason, null).catch(() => undefined);
    console.error("Stripe event failed", { type: event.type, reason });
    return NextResponse.json({ error: "Event processing failed" }, { status: 500 });
  }
}
