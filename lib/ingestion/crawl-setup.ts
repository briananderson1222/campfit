import { isProduction } from '@/lib/host';
import { getSchedule } from '@/lib/admin/schedule-repository';
import { resolveExtractionProvider } from './resolve-extraction-provider';
import { createCampfitSnapshotStore } from './traverse-snapshot-store';

export class CrawlSetupError extends Error {
  readonly code: string;

  constructor(readonly reason: 'storage' | 'model' | 'credentials' | 'settings') {
    const messages = {
      storage: 'Private snapshot storage is unavailable. Check the deployment storage settings.',
      model: 'The crawl model could not be loaded. Check the extraction role and model settings.',
      credentials: 'The crawl model is missing its credentials. Check the deployment environment.',
      settings: 'Crawl settings are unavailable. Check the database connection and migrations.',
    };
    super(messages[reason] + ' No listings were attempted.');
    this.code = 'CRAWL_SETUP_' + reason.toUpperCase();
  }
}

export function crawlStore() {
  if (isProduction() && (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL))
    throw new CrawlSetupError('storage');
  try {
    return createCampfitSnapshotStore();
  } catch {
    throw new CrawlSetupError('storage');
  }
}

export function crawlModel(...args: Parameters<typeof resolveExtractionProvider>) {
  try {
    return resolveExtractionProvider(...args);
  } catch (error) {
    throw new CrawlSetupError((error as { code?: string } | null)?.code === 'MISSING_ENV' ? 'credentials' : 'model');
  }
}

export function crawlSettings() {
  return getSchedule().catch(() => { throw new CrawlSetupError('settings'); });
}

// No model request, page fetch or database write. Starting a job repeats
// the same checks so stale previews cannot bypass them.
export async function crawlReadiness() {
  try {
    crawlStore();
    crawlModel();
    await crawlSettings();
    return { ready: true as const };
  } catch (error) {
    if (!(error instanceof CrawlSetupError)) throw error;
    return { ready: false as const, reason: error.reason, message: error.message };
  }
}
