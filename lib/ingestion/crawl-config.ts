import { validateConfig } from '@kontourai/datum';
import { isProduction } from '@/lib/host';
import registry from '../../.datum/config.json';

// Serverless bundles cannot rely on Datum finding an untraced file in cwd.
// Only the provider registry is bundled. Keys still resolve at runtime.
export function crawlConfig() {
  const hosted = isProduction() || (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NODE_ENV === 'production');
  return hosted ? { config: validateConfig(registry) } : undefined;
}
