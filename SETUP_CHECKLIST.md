# CampFit Setup Checklist

## ✅ Done Automatically
- Supabase DB schema + 158 camps seeded
- Container release to https://camp.fit
- Auth (email signup/login working)
- Saves, dashboard, calendar all live

---

## 🔧 Things You Need To Do Manually

### 1. Google OAuth (optional but recommended)
1. Go to [console.cloud.google.com](https://console.cloud.google.com) → Create project → APIs & Services → Credentials
2. Create OAuth 2.0 Client ID (Web application)
3. Add authorized redirect URI: `https://<your-supabase-project-ref>.supabase.co/auth/v1/callback`
4. Go to Supabase dashboard → Authentication → Providers → Google
5. Paste the Client ID and Client Secret → Save
6. So that Google shows camp.fit and not Supabase, add `https://camp.fit/auth/google/back` as a second redirect URI, and set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in the server settings. It must be the same client.

### 2. Stripe (monetization)
Full behavior and checks: [docs/billing.md](docs/billing.md). Prove every step in a Stripe sandbox with test keys before entering live ones.
1. Create a Product "CampFit Premium" with a monthly recurring price (licensed, every 1 month). Confirm the amount in Stripe; the app reads and shows Stripe's price and never sets one.
2. In Checkout settings, turn on **Limit customers to one subscription**. Configure the customer portal: payment method updates, invoice history and cancellation at period end.
3. Add a webhook endpoint `https://camp.fit/api/stripe/webhook` for: `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`, `invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`, `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`. Copy its signing secret.
4. Add to the server settings (`private/app.env`, see `campfit-infra/production`), then recreate the app:
   - `STRIPE_SECRET_KEY` (`sk_live_...`; a restricted key also works with write access to Customers, Checkout Sessions, Customer portal, and read access to Subscriptions, Prices, Payment Intents and Disputes)
   - `STRIPE_PRICE_ID` = the monthly price ID
   - `STRIPE_WEBHOOK_SECRET` = the signing secret
   - Optional: `STRIPE_ALLOWED_PRICE_IDS` for older monthly prices that should keep granting Premium
   - Optional season-pass experiment, off unless both are set: `STRIPE_SEASON_PRICE_ID` (a one-time price) and `STRIPE_SEASON_ENDS_AT` (an instant with a zone, e.g. `2027-09-01T06:00:00Z`)
5. Deploy migration `067_billing` (run by `scripts/deploy-invitations.ts`) before the code that reads it.

### 3. Resend (email notifications)
1. Create account at [resend.com](https://resend.com)
2. Add and verify your sending domain (or use Resend's free onboarding domain for testing)
3. Create an API key
4. Add to the server settings:
   - `RESEND_API_KEY` = your API key
   - `RESEND_FROM_EMAIL` = `CampFit <notifications@yourdomain.com>`

### 4. Cron security
- Add to the server settings and to the GitHub Actions secrets: `CRON_SECRET` = any long random string (e.g. run `openssl rand -hex 32`)

### 5. After changing server settings
- Recreate the app so it reads them (`campfit-infra/production/README.md`)

---

### 6. GitHub Actions (CI + deploy + scraper)
1. Go to your GitHub repo → Settings → Secrets and variables → Actions
2. Add CI/build secrets:
   - `ADMIN_EMAILS`
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `PGHOST`
   - `PGPORT`
   - `PGDATABASE`
   - `PGUSER`
   - `PGPASSWORD`
   - `CRON_SECRET`
3. Add optional service secrets if those features are enabled:
   - `ANTHROPIC_API_KEY`
   - `GEMINI_API_KEY`
   - `ZAI_API_KEY` (required by `scrape.yml` — resolves the traverse extraction provider via `@kontourai/datum`'s `extraction-default` role)
   - `RESEND_API_KEY`
   - `STRIPE_SECRET_KEY`
   - `STRIPE_WEBHOOK_SECRET`
4. Add Actions variables:
   - `NEXT_PUBLIC_APP_URL`
   - `RESEND_FROM_EMAIL`
   - `STRIPE_PRICE_ID`
5. CI runs validation, crawler and Survey proofs, Vitest, a production build, admin verification and browser checks on pull requests and pushes to main. Each database job uses its own disposable PostgreSQL 16 cluster on the runner, initialized from the SQL migrations. Run the hosted Survey browser proof only when a live decision is intended.
6. `Deploy` runs on pushes to `main`, publishes the production image to GitHub Packages and waits for camp.fit to serve it
7. The scraper runs every Monday at 6am UTC automatically (`scrape.yml`), running the full traverse ingestion pipeline against every registered source
8. To test locally: `npm run scrape:dry` (no DB writes)
9. To add a new camp source, register it in `lib/ingestion/sources.ts` (`INGESTION_SOURCES`) — there are no per-site scraper files anymore; every source is fetched and extracted the same way via the traverse pipeline (see `docs/traverse-ingestion.md`)

---

## 📋 Future Work (in PLAN.md)
- Phase 4 (web ingestion to auto-update camp data) is **done** — the traverse pipeline runs weekly via `scrape.yml`, see `docs/traverse-ingestion.md`
- Phase 5: Map view, camp comparison, SEO, calendar export
- Web Push + SMS notifications (deferred)
- "New camps matching your preferences" digest
