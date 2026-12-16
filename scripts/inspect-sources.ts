import { createInMemorySnapshotStore } from '@kontourai/traverse/fetch';
import { refreshPlan } from '@/lib/admin/refresh-plan';
import { exactDateSelection, parseRefreshSlugs } from '@/lib/admin/refresh-slugs';
import { getPool } from '@/lib/db';
import { dateReader, discoveryRoot, type DatePage } from '@/lib/ingestion/date-discovery';
import { monitoredPage } from '@/lib/ingestion/program-moves';
import { dateLeads } from '@/lib/ingestion/date-links';
import { summerYear } from '@/lib/types';

// Reproduce a provider read on the worker, including previously checked
// pages. Never write snapshots, change a cooldown or report provider text.
const log = console.log.bind(console);
async function inspect() {
  const limit = Number(process.env.REFRESH_LIMIT);
  if (!Number.isInteger(limit) || limit < 1 || limit > 30) throw new Error('Invalid limit');
  const requested = parseRefreshSlugs(process.env.REFRESH_CAMP_SLUGS, 'discover-dates', limit)!;
  const selected = (await refreshPlan()).filter(
    (row) => row.watch.slug && requested.includes(row.watch.slug),
  );
  const eligible = selected.filter(
    (row) =>
      row.visible &&
      !row.dates &&
      (!row.watch.hold || row.watch.observeOnly) &&
      !row.watch.requiresRender &&
      discoveryRoot(row.websiteUrl),
  );
  if (!exactDateSelection(requested, selected, new Map(eligible.map((row) => [row.id, row.watch.slug!]))))
    throw new Error('Check selection');
  const read = dateReader(undefined, createInMemorySnapshotStore());
  const year = summerYear(new Date());
  for (const [index, slug] of requested.entries()) {
    const row = eligible.find((r) => r.watch.slug === slug)!;
    const pages: DatePage[] = await read(row.id, discoveryRoot(row.websiteUrl)!, null, {
      area: row.area,
      slug,
      name: row.name,
      city: row.watch.city!,
      address: row.watch.address!,
      provider: row.watch.providerSite,
    });
    const monitor = monitoredPage(pages);
    const status = pages[0].error;
    const reason =
      status &&
      [
        'redirect',
        'temporary',
        'restricted',
        'missing',
        'robots-denied',
        'browser',
        'size',
        'timeout',
        'rate-limit',
        'policy',
        'dns',
      ].includes(status)
        ? status
        : status
          ? 'unreadable'
          : 'readable';
    log(
      'Source inspection',
      JSON.stringify({
        position: index + 1,
        reason,
        links: pages.length - 1,
        monitored: !!monitor,
        monitorFailed: pages.some((page) => page.monitor && page.error),
        ageDifference: !!(
          monitor?.providerAges &&
          row.watch.listedAges &&
          row.watch.listedAges !== monitor.providerAges
        ),
        olderSeason: !!monitor?.scheduleYear && monitor.scheduleYear < year,
        leads: dateLeads(pages, year).length,
      }),
    );
  }
}
if (process.env.GITHUB_ACTIONS === 'true') console.log = console.warn = console.error = () => {};
inspect()
  .catch(() => {
    log('Source inspection unavailable');
    process.exitCode = 1;
  })
  .finally(() => getPool().end());
