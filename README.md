# CampFit

CampFit is a Denver-focused platform that helps parents discover, compare,
save, and get notified about kids' summer and school-break camps. It's a
freemium Next.js app: searching, comparing, calendars, following and a limited
number of saves are free; Premium (Stripe-billed) removes the save limit and,
where those features are switched on, adds household planning across campers
and watching eligible full sessions in one step (see `/premium`). Camp data is ingested from public camp-provider sites via an
LLM-driven extraction pipeline and reviewed by an admin before it reaches the
public directory. The canonical production domain is **https://camp.fit**.

## Tech stack

- **Framework**: Next.js 16 (App Router), React 19, TypeScript
- **Styling**: Tailwind CSS v4
- **Database**: PostgreSQL, accessed with the raw [`pg`](https://www.npmjs.com/package/pg) driver — **not Prisma**. The `prisma/` directory only holds hand-written SQL migration files; schema changes are applied with [`node-pg-migrate`](https://www.npmjs.com/package/node-pg-migrate) (see `npm run db:migrate*` below and `docs/local-dev.md`).
- **Auth**: Supabase Auth (Google OAuth + email)
- **Payments**: Stripe (checkout, portal, webhooks)
- **Email**: Resend
- **Ingestion**: an LLM-driven, schema-directed extraction pipeline built on [`@kontourai/traverse`](https://www.npmjs.com/package/@kontourai/traverse) — there are no per-site CSS-selector scrapers. See `docs/traverse-ingestion.md`.
- **Testing**: Vitest (unit/integration) and Playwright (browser/E2E)
- **Hosting**: a Docker image that runs on any container host, behind Cloudflare. Host-specific settings live in `lib/host.ts`.

## Getting started

1. Install dependencies:

   ```sh
   pnpm install
   ```

   The pnpm version is pinned in `package.json` (`packageManager`). Dependency
   install scripts are blocked by default; the only packages allowed to run one
   are listed under `allowBuilds` in `pnpm-workspace.yaml`, pinned by version.
   Scripts are still run with `npm run …` — that only invokes `package.json`
   scripts and does not depend on which tool installed `node_modules`.

2. Copy `.env.example` to `.env.local` and fill in the values you need. Not
   every variable is required for every workflow — see the comments in
   `.env.example` and the tiered setup below.

3. Follow `docs/local-dev.md` for local database setup. It's split into two
   tiers:
   - **Tier 1 — database-only development**: a local `postgres:16` container
     (via `docker compose`), no Supabase dependency. Covers ingestion, data
     scripts, and DB-backed Vitest suites.
   - **Tier 2 — full admin UI and authentication**: adds Supabase Auth for
     the authenticated admin browser flows. Not needed for data-layer work.

   `docs/local-dev.md` is the source of truth for exact commands, resets, and
   seeding — start there before running any DB or Docker command yourself.

## Key npm scripts

| Script | Command | What it does |
|---|---|---|
| `npm run dev` | `next dev` | Start the local dev server |
| `npm run build` | `next build` | Production build |
| `npm test` | `vitest run` | Run the Vitest unit/integration suite |
| `npm run db:migrate` | `node-pg-migrate up ...` | Apply pending Postgres migrations (raw SQL in `prisma/migrations`) |
| `npm run lint` | typecheck + content-boundary/decision checks + ingestion test suites + `eslint` | Full local verification suite — mirrors most of CI's `validate` job |
| `npm run scrape` | `tsx scripts/scrape.ts` | Run the traverse ingestion pipeline (the same script CI runs weekly) |

See `package.json` for the full list — there are many more targeted
`test:*`, `verify:*`, and `db:*` scripts for specific subsystems.

## Architecture

Start with **`CONTEXT-MAP.md`**, which indexes the bounded contexts and how
they relate:

- [Camp Discovery](./docs/contexts/camp-discovery/CONTEXT.md) — the
  parent-facing directory, saves, calendars, and comparison.
- [Ask CampFit and the staff work board](./docs/admin-launch-audit.md#ask-campfit) covers investigating sparse reviews, reading screenshots and approving changes in Survey.
- [Data Stewardship](./docs/contexts/data-stewardship/CONTEXT.md) — admin
  work for keeping camp/provider data current, reviewed, and actionable.
- [Trust & Review Provenance](./docs/contexts/trust-review-provenance/CONTEXT.md)
  — review decisions, provenance, evidence, and trust-export language.

The `docs/` directory also holds ADRs (`docs/adr/`), content decisions
(`docs/decisions/`), and design/cutover writeups for specific subsystems.

## Data ingestion

CampFit's camp data comes from a **traverse-based LLM ingestion pipeline** —
schema-directed extraction against a shared per-item schema, not per-site
CSS selectors. Every extraction is a provenance-bearing proposal that goes
through human review before it's applied. The current, primary pipeline is
documented in **`docs/traverse-ingestion.md`**; `docs/traverse-pilot.md`
describes an earlier pilot state and is marked superseded — don't use it as
a guide to the current architecture.

## CI & deploy

- **CI** runs validation, crawler and Survey proofs, a production build,
  Vitest, admin verification and browser checks on pull requests and pushes
  to main. Each database job uses a fresh, local PostgreSQL 16 cluster from
  the Ubuntu runner image. The hosted Survey browser proof is manual.
- **Deploy** (`.github/workflows/deploy.yml`): on push to `main`,
  migrates the database, publishes the production image and waits for both
  copies of camp.fit, bmedia and Google, to serve it. Their setup is in the
  private `campfit-infra` repo.
- **Notifications** (`notify.yml`) starts the daily alerts if the server's own timer has not.
  That server also checks both copies every five minutes and emails when one stops.
- **Scrape** (`.github/workflows/scrape.yml`): runs the traverse ingestion
  pipeline weekly (Mondays 6am UTC).

See `SETUP_CHECKLIST.md` for the manual one-time setup (OAuth, Stripe,
Resend, GitHub Actions secrets, etc.).

## Docs map

- **This README** — orientation for newcomers.
- **`PLAN.md`** — the original founding/design document. It's historical:
  useful for the product rationale and data-model thinking behind the
  original build, but several implementation details it describes (ORM
  choice, Next.js version, some phase status) are out of date. For current
  architecture, use this README, `CONTEXT-MAP.md`, and `docs/`.
- **`docs/local-dev.md`** — local environment setup (start here for anything
  DB/Docker-related).
- **`docs/traverse-ingestion.md`** — the current ingestion pipeline.
- **`docs/contexts/*/CONTEXT.md`** — per-context architecture and language.
- **`docs/adr/`**, **`docs/decisions/`** — architecture and content decision
  records.


### Operating scheduled reads

In Admin → Crawls → Refresh queue, open **Needs a current full read** for changed, missing, limited or stale evidence. A read log documents the provider page. Staff decisions remain in Source checks, scoped to the community and the exact reviewed revision. An observation cannot confirm a vacancy.

Start in **Work**. The first action opens the most urgent decision in your communities, then the oldest. Choose **Review catalog findings** to open the evidence and apply fixes in **Source checks**. **Work**, **Insights**, **Refresh queue** and the system health report count full reads of the current provider page separately from partial checks and missing logs. Open a gap to inspect the listing. Availability still requires its own review.

In **Manage schedule**, the optional planned spend is in US cents per scheduled listing batch. Clearing it keeps the existing priority and batch size. The planner rounds historical page costs up to microdollars and defers unpriced or unaffordable reads. Zero allows only zero-cost work. The queue shows the estimated reservation and skipped count. Actual token charges vary. Keep provider limits in force for hard billing limits. Separate date checks, manual reads and weekly sweeps retain their own limits.
