import { getPool } from '@/lib/db';

// Only bootstrap an untouched installation. Once the owner changes the
// schedule (including turning it off), a replay cannot override that choice.
async function activate() {
  if (process.env.GITHUB_REF !== 'refs/heads/main' || process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch') {
    throw new Error('Main branch dispatch required');
  }
  if (process.env.DRY_RUN !== 'false') return;
  const result = await getPool().query(`
    UPDATE "CrawlSchedule" SET enabled=true,"batchSize"=10,"updatedAt"=now(),"updatedBy"='daily-bootstrap'
    WHERE id='default' AND NOT enabled AND priority='stale' AND "batchSize"=5 AND "updatedBy" IS NULL`);
  console.log(result.rowCount ? 'Activated daily refresh' : 'Settings already managed, no change');
}

activate()
  .catch(() => {
    console.error('Daily activation failed');
    process.exitCode = 1;
  })
  .finally(() => getPool().end());
