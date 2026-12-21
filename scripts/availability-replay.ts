/**
 * Replay availability sequences through the same transition engine and
 * delivery check the job uses. No database, network or email.
 *
 *   pnpm exec tsx scripts/availability-replay.ts [fixture.json]
 *
 * Defaults to the synthetic acceptance fixture. Exits 1 on any mismatch.
 */
import { readFileSync } from 'node:fs';
import { replay, type ReplayStep } from '../lib/session-availability';

type Case = { name: string; authoritative?: boolean; steps: ReplayStep[]; expect: { reopenings: number; sent: number } };
const file = process.argv[2] ?? new URL('../tests/fixtures/session-availability/acceptance.json', import.meta.url).pathname;
const { cases } = JSON.parse(readFileSync(file, 'utf8')) as { cases: Case[] };
let failed = 0;
for (const c of cases) {
  const r = replay(c.steps, { authoritative: c.authoritative });
  const ok = r.reopenings === c.expect.reopenings && r.sent === c.expect.sent;
  if (!ok) failed++;
  const trail = r.steps.map((s) => s.delivery ?? `${s.outcome === 'APPLIED' ? s.status : s.outcome}${s.reopening ? '↺' : ''}`).join(' → ');
  console.log(`${ok ? '✓' : '✗'} ${c.name.padEnd(46)} reopen ${r.reopenings} · sent ${r.sent}  ${trail}`);
}
process.exit(failed ? 1 : 0);
