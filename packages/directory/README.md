# @kontourai/directory

A TypeScript library for independent, curated local directories. CampFit consumes it as a private pnpm workspace package. It has no runtime dependencies. The example in this repository builds an adult workshop site without connecting to CampFit.

## Use in a second project

From the workspace root, run `pnpm run example:directory` and open `artifacts/workshops/index.html`. The sample uses fictional records and an example domain. Replace the configuration, records and eligibility predicate in `examples/workshops.ts`. The standalone renderer lives in `examples/build-workshops.tsx`.

Run `pnpm --filter @kontourai/directory pack --pack-destination "$PWD/artifacts"` from the root to produce an installable tarball. The archive contains ESM JavaScript and TypeScript declarations. Install the local archive in the other project with `pnpm add /absolute/path/to/kontourai-directory-0.1.0.tgz`. No registry release is required.

## Contracts

- `defineDirectory` takes one brand, HTTPS origin, item labels and geographic areas per site. `includes` checks source cities against a curated list. An unknown city needs review. Matching does not infer commuting distance.
- `areaCards` searches published areas and actual venue cities. It puts matching cities first and suppresses empty areas. Only pass public summaries.
- `selectedScope` narrows server-authorized areas. An empty list grants no rows. Only an authenticated global administrator should receive an undefined scope. Resolve ownership again on every mutation.
- `parseSelection` accepts only the configured choices. Each host defines how choices match items. Keep free text, user identity and tracking parameters out of the choices.
- `matchChanges` compares matching, public records by stable identity. Save the initial IDs when following. Acknowledge only IDs the viewer actually received. Keep earlier acknowledgments so a temporary removal or rename cannot generate a second notification.
- `canonical` and `itemList` build public metadata from local routes. Filter and order public rows before calling. Escape less-than characters when embedding JSON in HTML.

## Operating boundaries

Use a separate database, authentication project, storage, email sender and analytics property per independent site. The library runs in memory. It provides no tenant isolation. A geographic filter cannot be used to isolate customers.

Keep each site's evidence requirements, review roles, item schema, matching policy, pricing and regulatory decisions in the host. A date check never implies seat availability. A workshop may need a prerequisite and tool list where CampFit needs grade eligibility and pickup times.

For the next directory, connect existing Kontour products where their contracts fit. Forage retrieves sources, Traverse extracts candidates, Survey records reviewer decisions and Surface projects evidence. Lookout can flag changes to a source. Use stable provider and listing IDs for deduplication. Keep unpublished records out of public search, follows, calendars, sitemaps and structured data.

A separate Kontour release can follow once a second production consumer exercises the API. Maintain the workshop fixture in compatibility tests so camp-specific types do not leak into the library.
