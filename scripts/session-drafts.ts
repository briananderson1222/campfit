/**
 * Offline overview and validation of the 2027 pilot-area session drafts.
 * No database or network. Exits 1 when any area file has a problem, since such
 * an area offers no drafts to staff.
 *
 *   npx tsx scripts/session-drafts.ts            # summary per area and provider
 *   npx tsx scripts/session-drafts.ts --sessions # every session as well
 */
import { sessionDraftSources } from '@/lib/admin/aftercare-drafts';
import { audience, formatPrice, sessionSummary } from '@/lib/admin/session-drafts';

const verbose = process.argv.includes('--sessions');
let failed = false;
for (const source of sessionDraftSources) {
  const data = Array.isArray(source.data) ? source.data : [];
  console.log(`\n${source.communitySlug} · ${source.file} · ${data.length} listings`);
  if (source.errors.length) {
    failed = true;
    console.log(`  INVALID: no drafts offered (${source.errors.length} problems)`);
    for (const error of source.errors) console.log(`  - ${error}`);
    continue;
  }
  const dated = source.drafts.filter((d) => !d.datesPending);
  const sessions = dated.flatMap((d) => d.sessions);
  const days = sessions.flatMap((s) => [s.startDate, s.endDate]).sort();
  console.log(
    `  ${dated.length} listings with sessions: ${sessions.length} sessions, ${sessions.filter((s) => s.price).length} priced · ${days[0] ?? '–'} to ${days.at(-1) ?? '–'}`,
  );
  console.log(`  ${source.drafts.length - dated.length} listings with 2027 dates pending (no sessions)`);
  const leads = source.leads.filter((l) => source.drafts.some((d) => d.provider === l.name));
  console.log(`  ${leads.length} of ${source.leads.length} discovery leads have drafts`);
  for (const lead of leads) {
    console.log(`  ${lead.name} (${lead.websiteUrl})`);
    for (const d of source.drafts.filter((x) => x.provider === lead.name)) {
      const where = [d.address, d.city, d.zip].filter(Boolean).join(', ');
      console.log(`    ${d.slug} · ${d.name} · ${d.campType}/${d.category} · ${audience(d) || 'no age or grade'} · ${where}`);
      console.log(`      ${sessionSummary(d)} · checked ${d.checkedOn} · ${d.calendar}`);
      if (verbose)
        for (const s of d.sessions)
          console.log(
            `      - ${s.label} · ${s.startDate}–${s.endDate}${s.minGrade !== undefined ? ` · ${audience(s)}` : ''}${s.startTime || s.endTime ? ` · ${[s.startTime, s.endTime].filter(Boolean).join('–')}` : ''}${s.price ? ` · ${formatPrice(s.price)}` : ''}`,
          );
    }
  }
}
process.exit(failed ? 1 : 0);
