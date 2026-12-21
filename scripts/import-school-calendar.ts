/**
 * Import a reviewed district calendar for household planning
 * (docs/household-planner.md). Checks the file and prints what families
 * would see. Writes only with --write, as a draft unless --publish.
 *
 *   pnpm tsx scripts/import-school-calendar.ts data/school-calendars/<file>.json
 *   pnpm tsx scripts/import-school-calendar.ts <file> --write --reviewed-by "<reviewer>"
 *   pnpm tsx scripts/import-school-calendar.ts <file> --write --publish --reviewed-by "<reviewer>"
 *   pnpm tsx scripts/import-school-calendar.ts --publish-draft <calendar id>
 *
 * Use only dates read from the district's own published calendar. Leave out
 * anything it does not state (an early dismissal time, a zone) and keep
 * "partial": true unless every closure for the year is listed.
 */
import fs from 'node:fs';
import { parseCalendarFile, weekdayIndex } from '@/lib/household-plan';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };

async function main() {
  const { getPool } = await import('@/lib/db');
  const { importSchoolCalendar, publishSchoolCalendar } = await import('@/lib/household-repository');
  const draftId = value('--publish-draft');
  if (draftId) {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const saved = await publishSchoolCalendar(client, draftId);
      await client.query('COMMIT');
      console.log(`Published ${saved.name} ${saved.schoolYear} revision ${saved.revision}.`);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
      await getPool().end();
    }
    return;
  }
  const file = args.find((a) => !a.startsWith('--') && a !== value('--reviewed-by'));
  if (!file) throw new Error('Name a reviewed calendar file.');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const parsed = parseCalendarFile(raw);
  if (typeof parsed === 'string') throw new Error(parsed);
  const weekend = parsed.days.filter((d) => weekdayIndex(d.date) > 4).map((d) => d.date);
  console.log(`${parsed.name} ${parsed.schoolYear}${parsed.zone ? ' · ' + parsed.zone : ''} (${parsed.timeZone}) → summer ${parsed.season}`);
  console.log(`  Summer care: ${parsed.summerStart ? `${parsed.summerStart} to ${parsed.summerEnd}` : 'not published'}`);
  for (const d of parsed.days) console.log(`  ${d.date} ${d.kind}${d.kind === 'EARLY_DISMISSAL' ? ` · ${d.dismissal ?? 'time not published'}` : ''}`);
  console.log(`  ${parsed.partial ? 'Partial list: families are told some days off may be missing.' : 'Complete list.'} Source: ${parsed.sourceUrl} (checked ${parsed.reviewedOn})`);
  if (weekend.length) console.log(`  Ignored (weekend): ${weekend.join(', ')}`);
  if (!flag('--write')) { console.log('Checked only. Add --write to import.'); return; }
  const by = value('--reviewed-by');
  if (!by) throw new Error('--reviewed-by is required with --write.');
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const saved = await importSchoolCalendar(client, raw, { publish: flag('--publish'), by });
    await client.query('COMMIT');
    console.log(`Imported revision ${saved.revision} as ${saved.status} (${saved.id}).`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await getPool().end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
