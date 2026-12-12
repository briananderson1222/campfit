import { runner } from 'node-pg-migrate';
import { getPool } from '@/lib/db';
import { MIGRATIONS_DIR, MIGRATIONS_SCHEMA, MIGRATIONS_TABLE } from './db-migrations';

// Apply only the two nullable scheduling columns. Never run the rest of
// the migration backlog against a legacy installation from the crawler.
async function migrate() {
  const client = await getPool().connect();
  try {
    await client.query("SET lock_timeout = '5s'");
    await runner({
      dbClient: client,
      dir: MIGRATIONS_DIR,
      migrationsTable: MIGRATIONS_TABLE,
      migrationsSchema: MIGRATIONS_SCHEMA,
      schema: MIGRATIONS_SCHEMA,
      direction: 'up',
      singleTransaction: true,
      checkOrder: false,
      file: '022_camp_crawl_attempt_and_content_digest',
      verbose: false,
    });
    await client.query('SELECT "lastCrawlAttemptAt", "lastExtractedContentDigest" FROM "Camp" LIMIT 0');
    console.log('Crawl state columns are available.');
  } finally {
    client.release();
  }
}

migrate().catch(error => {
  console.error('Crawl state migration failed', error.code ?? 'unknown');
  process.exitCode = 1;
}).finally(() => getPool().end());
