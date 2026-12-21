# Premium billing

How a family pays for Premium through Stripe, how CampFit decides who has it,
and what staff can count. New purchases are disabled in production, even with
Stripe configured. The portal and webhook still support existing members.
The January and February 2027 preview adds temporary access for signed-in
families independently of billing. It ends March 1 at midnight in Denver,
preserves saves and never starts a subscription. See [campaign reporting](growth-analytics.md).
No live Stripe setting changes with this code. Price, product and mode stay as
they are in Stripe, and the app reads them.

## Who has Premium

Persistent Premium is `premiumSql(alias)` from `lib/billing-access.ts`:

```sql
(u.tier = 'PREMIUM' OR EXISTS (
  SELECT 1 FROM "BillingSeasonPass" bsp
  WHERE bsp."userId" = u.id AND bsp.status = 'paid' AND bsp."endsAt" > now()))
```

- **Subscription.** The billing sync sets `"User".tier = 'PREMIUM'` while the
  account's current subscription is `active`, `trialing` or `past_due`, at an
  allowed price. `past_due` keeps access while Stripe retries the payment. At
  `unpaid`, `canceled`, `incomplete_expired` or `paused`, tier returns to
  `FREE`. Saves stay readable after a downgrade.
- **Complimentary.** Staff set tier from the admin user table. A grant sets
  `"premiumFromBilling" = false`, so it outlasts any subscription. Removing it
  never demotes a paying member: while a subscription granted the tier, a staff
  "Free" leaves it.
- **Season pass.** A paid one-time pass grants access until its `endsAt`. It
  never changes tier, so it ends on its date with nothing to run. A full refund,
  or a dispute that is open or lost, revokes it. A partial refund keeps it.

`"User".tier` alone therefore means "subscription or complimentary", and
`premiumSql` is the full answer. `lib/tier.ts` should use `premiumSql`.

## Endpoints

All responses are `Cache-Control: no-store`.

| Route | Who | Result |
| --- | --- | --- |
| `GET /api/stripe/status` | Anyone | Membership and offers. No account, customer or Stripe IDs. |
| `POST /api/stripe/checkout` | Signed in | `{plan: 'monthly' \| 'season'}`. An empty body means monthly. 200 `{url}`; 409 `{error}` when the account already has Premium or a payment is being confirmed; 409 `{error, manage: true}` when it should update its payment method in the portal; 503 when the plan is closed. |
| `POST /api/stripe/portal` | Signed in | 200 `{url}` for an account with a Stripe customer, else 404. |
| `POST /api/stripe/webhook` | Stripe | Signed events only. |

Checkout returns to `/dashboard?upgraded=true`, or `/dashboard?checkout=cancelled`
if the family cancels. The portal returns to `/dashboard`.

Status shape:

```ts
{
  premium: boolean;
  source: 'free' | 'subscription' | 'season' | 'complimentary';
  status: string;          // Stripe status while a subscription is current, 'active' for season or complimentary,
                           // 'canceled' after a subscription ended, else 'none'
  canManage: boolean;      // a Stripe customer with subscription history
  canCheckout: boolean;    // signed in, no Premium, nothing to recover, at least one offer
  endsAt: string | null;   // renewal or end date (subscription), pass end (season), else null
  cancelAtPeriodEnd: boolean;
  offers: Array<{ plan: 'monthly' | 'season'; amount: number; currency: string;
                  interval: 'month' | 'season'; endsAt?: string }>;
}
```

Status also carries `testMode: boolean` (see Private dev). Amounts are minor units (cents) and dates are ISO strings. Visitors get the
offers with `canCheckout: false`; they sign in first. An offer appears only
when its Stripe price is active and of the expected kind: monthly must be
recurring, licensed and every one month; the season price must be one-time.
Prices are cached for ten minutes per server instance.

On Saved and Premium, monthly renewal and cancellation dates use the UTC
calendar day shown by the Stripe portal. The time element stores the original
instant. Its tooltip and screen-reader text give the local time and zone.
For example, a renewal at `2027-01-21T02:43:43Z` shows January 21 UTC and
January 20 at 7:43 PM MST in Denver. A season pass shows its local cutoff
directly. These display rules leave the billing schedule and access unchanged.

When the same account has more than one source, status reports a subscription
first, then a season pass, then complimentary access.

## Webhooks

Configure the endpoint in Stripe for:

`customer.subscription.created`, `.updated`, `.deleted`, `.paused`, `.resumed`;
`invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`;
`checkout.session.completed`, `.async_payment_succeeded`, `.async_payment_failed`, `.expired`;
`charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`.

Each delivery:

1. Missing key or secret: 503. A missing or bad signature: 400.
2. The event ID is leased in `"BillingEvent"`. An already processed ID answers
   200 `{duplicate: true}`. A delivery that overlaps another of the same ID gets
   409, and Stripe retries. A crashed delivery's lease lapses after two minutes.
3. A test-mode event against live keys, or the reverse, is quarantined.
4. The event only names what to look at. CampFit finds the account by the
   customer stored on `"User"."stripeCustomerId"` (or by its own Checkout record),
   takes that account's billing lock, and reads the current objects back from
   Stripe:
   - Subscription and invoice events re-read **every** subscription of the
     customer. The newest entitled subscription at an allowed price wins, then
     the newest recoverable one. A stored subscription Stripe no longer lists is
     ended. So a late cancellation of a replaced subscription, or a stale
     "active" payload after a cancellation, cannot change access.
   - Season checkouts re-read the session with its line items, and grant only
     when Stripe reports it complete and paid, for the stored customer and price.
     The end date comes from CampFit's Checkout record, never metadata.
   - Refunds and disputes re-read the payment and its disputes.
5. Unknown customers, unknown checkouts, other prices and mismatched customers
   are recorded as `quarantined` and change nothing. An exception records
   `failed` and answers 500 so Stripe retries.

Metadata such as `userId` is still sent to Stripe for staff reading the Stripe
dashboard, but nothing reads it to grant access.

The lock is a transaction-scoped Postgres advisory lock, held while Stripe is
read. It is safe behind Supabase's transaction pooler. Every write Stripe sees
under the lock carries an idempotency key a retry repeats.

## Checkout

Under the account's lock, `POST /api/stripe/checkout`:

1. Re-reads the account's subscriptions from Stripe. Entitled: 409. Past due,
   unpaid, incomplete or paused: 409 with `manage: true`.
2. Refuses complimentary access and an active season pass.
3. Looks at each open Checkout session the account has. One for the same plan,
   price and season end with more than five minutes left is reused. Every other
   one (either plan) is expired in Stripe first, so two tabs cannot both be paid.
   A session completed meanwhile is settled: a paid season pass is granted on
   the spot (409 "already Premium"), a payment still processing answers 409
   "being confirmed", and a failed delayed payment is closed so a new attempt
   can start.
4. Creates the customer once (`campfit-customer-<account>` idempotency key) and
   the session with a key named by the account's committed attempts and the
   request's inputs, so a retry after a rollback gets the same session.

Turn on **Limit customers to one subscription** in Stripe's Checkout settings as
a second guard.

## Private dev (Stripe test mode)

When `CAMPFIT_PRIVATE_DEV=1` or `NEXT_PUBLIC_CAMPFIT_PRIVATE_DEV=1` (either
read on the server at runtime), billing fails closed unless both hold:

- `STRIPE_SECRET_KEY` is a test key (`sk_test_` or `rk_test_`);
- `CAMPFIT_DEV_BILLING_ORIGIN` is exactly `https://<CAMPFIT_DEV_TAIL_HOST>`
  or `https://dev.camp.fit` (no path or trailing slash). It is server-only, not
  a `NEXT_PUBLIC_` value, so a build never inlines it.

Otherwise the key and webhook secret read as unset: no offers, Checkout 503,
portal 503, webhook 503. `NEXT_PUBLIC_APP_URL` is ignored in private dev.
When both hold, Checkout success and cancel and the portal return go to that
origin, live-mode events are quarantined, live prices are never offered, and
status reports `testMode: true`. The Premium page (above the offers) and every
billing portal button then show a localized notice: test mode, nothing is
charged, use a Stripe test card. With billing off, nothing extra appears.
Production (no private-dev flag) is unchanged and `testMode` is false.

On the dev host, the private Stripe CLI listener forwards signed sandbox events to
`http://127.0.0.1:3216/api/stripe/webhook` inside the dev stack. The infra
repository's `stripe-sandbox.sh enable` obtains the listener's signing secret.
Keep the gateway private. No public webhook route or production secret is needed.

## Season-pass experiment

Off unless `STRIPE_SEASON_PRICE_ID` (a one-time price) and `STRIPE_SEASON_ENDS_AT`
(an instant with a zone, e.g. `2027-09-01T06:00:00Z`) are both set. Sales close
35 minutes before the end. A season session made within 24 hours of the end
expires exactly at the end; Stripe needs at least 30 minutes. A changed end date
never reuses a session made for the old one. Monthly pricing and existing
subscriptions are unaffected.

## Admin counts

`billingMetrics()` in `lib/billing-metrics.ts` runs `BILLING_METRICS_SQL` and
returns aggregates only. Rows are keyed by Stripe object ID, so repeated or
retried events count once.

| Field | Definition |
| --- | --- |
| `active` | Accounts with an `active` or `trialing` subscription at an allowed price. |
| `pastDue` | Accounts with a `past_due` or `unpaid` subscription at an allowed price and no active one. |
| `season` | Accounts with a paid, unexpired season pass. |
| `activated30d` | Accounts that, in the last 30 days, had a subscription first seen `active`, `trialing` or `past_due`, or paid for a season pass not since refunded or disputed. |
| `renewed30d` | Invoices with `billing_reason = 'subscription_cycle'` paid in the last 30 days. |
| `canceled30d` | Subscriptions that had been activated and ended in the last 30 days. |
| `failed30d` | Subscription invoices whose first failed payment was in the last 30 days. |
| `syncFailed30d` | Stripe events received in the last 30 days whose latest attempt failed, or whose handler stopped and whose lease lapsed. One per event ID; a successful retry clears it. |
| `syncQuarantined30d` | Stripe events received in the last 30 days that were quarantined and changed nothing. |

"First seen" is when CampFit first stored the status, so subscriptions that
started before this sync count when their next event arrives.

The admin Insights page shows a line for each sync count only when it is
above zero, apart from failed payments, with counts only. To see which events,
query the table:

```sql
SELECT type, outcome, reason, count(*), max("receivedAt")
FROM "BillingEvent"
WHERE outcome IN ('quarantined','failed') AND "receivedAt" > now() - interval '30 days'
GROUP BY 1, 2, 3 ORDER BY 5 DESC;
```

The reason `season-pass-overlaps-premium` marks a season pass paid by an account
that already had Premium, a candidate for a refund.

## Release

Before a future paid launch, review the production settings and repeat the
sandbox checks. Enabling new purchases requires a code change.

1. `067_billing` ships through `scripts/deploy-invitations.ts`, which also
   checks row level security and the absence of direct `anon`/`authenticated`
   access on every billing table.
2. Existing subscribers keep tier `PREMIUM` (`premiumFromBilling` is backfilled)
   and show as a subscription with status `active` until their next Stripe
   event creates their `"BillingSubscription"` row.
3. Prove the journey in a Stripe sandbox before live keys (activation, abandoned
   checkout, a second tab, required authentication, renewal, failure, recovery,
   cancellation at period end, refund and replay), as listed in the readiness
   report.

## Limits

- Existing subscriptions are reconciled lazily, on their next event or the
  member's next Checkout attempt. There is no bulk backfill job.
- A Stripe outage during a webhook leaves the event `failed` until Stripe's
  retry. During a Checkout attempt it fails that request.
- Price lookups are cached per server instance for ten minutes, one minute
  after a failure.
- The season end applies to new purchases. Changing it later does not move the
  end of passes already sold.
