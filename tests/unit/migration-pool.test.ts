import { expect, it } from 'vitest';
import { migrationPgConfig, resolvePgConfig } from '@/lib/db-config';

const env = { NODE_ENV: 'test' as const, PGHOST: 'aws-0-us-west-1.pooler.supabase.com', PGUSER: 'test', PGPASSWORD: 'local' };

it('keeps migration advisory locks on one Supabase session without changing app traffic', () => {
  for (const PGPORT of [undefined, '6543', '5432', '5000']) {
    const settings = { ...env, PGPORT };
    const before = resolvePgConfig(settings);
    expect(migrationPgConfig(settings)).toEqual({ ...before, port: PGPORT === '5000' ? 5000 : 5432 });
    expect(resolvePgConfig(settings)).toEqual(before);
  }
  expect(migrationPgConfig({ NODE_ENV: 'test', DATABASE_URL: 'postgres://user:pass@aws-0-us-west-1.pooler.supabase.com:6543/db' }))
    .toMatchObject({ port: 5432, database: 'db' });
});

it('preserves other hosts and local test settings', () => {
  for (const PGHOST of ['127.0.0.1', 'example.com', 'otherpooler.supabase.com', 'db.example.supabase.co']) {
    const settings = { ...env, PGHOST, PGPORT: '6543' };
    expect(migrationPgConfig(settings)).toEqual(resolvePgConfig(settings));
  }
  expect(migrationPgConfig({ NODE_ENV: 'test' })).toBeNull();
});
