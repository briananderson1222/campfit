# Registration prep checklists

Package B of the [summer 2027 plan](./campfit-planning-roadmap.md): a short, staff-checked list of what a family can do before a camp's registration opens, such as making an account, finding the waiver or applying for aid. It appears on the camp page and in each saved camp on Saved.

It does not change a listing's registration status, dates, opening emails, digests, calendar files, verification or saved plans. Nothing reads or writes it while its switch is off.

## The switch

Server-side environment variables. Redeploy after changing any of them.

| Variable | Values | Effect |
|---|---|---|
| `CAMPFIT_REGISTRATION_PREP` | unset or `off` (default), `staff`, `on` | Off: no reads, no writes, no admin panel, and the staff API answers 404. Staff: admins and community moderators can write checklists and preview them on public pages. On: families see live checklists, within the scope below. |
| `CAMPFIT_REGISTRATION_PREP_LISTINGS` | camp IDs, comma separated | Limits what families see to these listings (and any listed communities). |
| `CAMPFIT_REGISTRATION_PREP_COMMUNITIES` | community slugs, comma separated | Limits what families see to these communities (and any listed listings). |
| `CAMPFIT_REGISTRATION_PREP_ACCOUNTS` | user IDs, comma separated | In `staff` mode, these signed-in accounts also see live checklists, within the scope. Use account IDs, not email addresses. |

Any unrecognised mode reads as `off`. Staff always see every live checklist, labelled **Staff preview** when families would not see it. The rules are in `lib/rollout.ts`.

Example for a pilot (placeholder values):

```sh
CAMPFIT_REGISTRATION_PREP=staff
CAMPFIT_REGISTRATION_PREP_ACCOUNTS=00000000-0000-0000-0000-000000000001,00000000-0000-0000-0000-000000000002
CAMPFIT_REGISTRATION_PREP_COMMUNITIES=denver
```

## Rollout

1. **Migration `060_registration_prep.sql`** is applied by the release step (`scripts/deploy-invitations.ts` in the deploy workflow), which also refuses to finish unless both new tables have row-level security and no `anon` or `authenticated` access. Locally, use `pnpm db:migrate`. It only adds the `RegistrationPrep` and `RegistrationPrepLog` tables. With the switch off, nothing reads them. If the switch is turned on before the migration, pages lose only the checklist and the admin panel says the migration is missing.
2. **Staff only.** Set `CAMPFIT_REGISTRATION_PREP=staff`. On each pilot camp's admin page, under **Details**, open **Registration prep** and write a checklist (below). Check it on the camp page and in Saved, on a phone too. Families see nothing.
3. **Pilot families.** Add their account IDs to `CAMPFIT_REGISTRATION_PREP_ACCOUNTS` and limit the scope with `_LISTINGS` or `_COMMUNITIES`.
4. **One community.** Set `CAMPFIT_REGISTRATION_PREP=on` with `CAMPFIT_REGISTRATION_PREP_COMMUNITIES` set to that community.
5. **Everyone.** Clear the scope variables.

**Rollback.** Set the switch to `off` (or back to `staff`) and redeploy. Checklists, their history and families' own check marks are kept. To pull one checklist immediately without a deploy, withdraw it on the admin page.

## Writing a checklist

On the camp's admin page, **Registration prep → New checklist**:

- **Season**: last, current or next. One checklist per listing and season.
- **Steps**: up to six short sentences in the order a family does them, each with an optional link and an optional do-by date. Write only what the provider's own page says, and leave a time out if the page gives none. Never ask families for forms or medical details: link to the provider instead.
- **Provider page you checked**: the official page the steps come from.
- **Checked on** and **Hide after**: the review date, and when the checklist hides itself (at most 120 days after the review, 30 by default).
- Tick **I checked every step on the provider's page** and **Publish**, or **Save draft** to finish later. A draft is never shown.

Later actions:

- **Edit → Publish changes.** Changing a step's wording, link or date starts a new revision. Families' check marks clear, and they are told the steps changed. Changing only the dates or the source page keeps the revision.
- **Checked again, no change.** Sets today's review date and a new expiry, and keeps the revision. Use it after the listing's website changes, too, once the steps are confirmed on the new site.
- **Withdraw.** Hides the checklist at once. Edit and publish to show it again.

Each card shows why it is or is not live, and the last five actions with who took them.

## When families see a checklist

Only while all of these hold (`prepState` in `lib/registration-prep.ts`):

- it is published, not a draft or withdrawn;
- the listing is public, and still has the website and community it had at the last review;
- its season is the listing's current registration season (summer programs turn over in September, school-break programs in June, and a later season already on the listing's registration fields wins);
- its **Hide after** date has not passed;
- at least one step has no do-by date or one still ahead. Steps whose date has passed are hidden and counted.

Check marks are kept in the family's browser (`localStorage`), never sent to CampFit, and cleared when the revision changes. A tab still showing an older revision never clears or overwrites marks saved for a newer one: it shows no marks, locks its boxes and asks for a reload. If storage is blocked, the marks last for the visit.

## Verify

Automated:

```sh
pnpm exec vitest run --config vitest.unit.config.ts tests/unit/registration-prep.test.ts
TEST_DATABASE_URL=postgresql://… pnpm exec vitest run tests/integration/registration-prep.test.ts
```

By hand, with a local database (`docs/local-dev.md`):

- **Off** (unset): a camp page and Saved look exactly as before. The admin camp page has no Registration prep panel. `POST /api/admin/camps/<id>/registration-prep` answers 404.
- **Staff**: the admin panel appears. Publish a checklist on a public camp. Signed in as staff, the camp page shows **Get ready to register** with **Staff preview**, and the saved camp shows it folded under its opening date. Signed out, or as a family account not listed, nothing shows.
- **On**: signed out, the checklist shows without the preview label. Tick a step, reload, and it stays ticked. Edit the step's wording and publish: the tick clears and the page says the steps changed. Set **Hide after** to tomorrow and view the page with the date moved forward, or change the listing's website: the checklist hides and the admin card says why.
