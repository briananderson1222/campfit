// Use the same schema, hints and runtime as a focused catalog retry. This
// experiment never fetches a URL or creates a review, even on a perfect score.
import { extract } from '@kontourai/traverse';
import { resolveExtractionProvider } from '../lib/ingestion/resolve-extraction-provider';
import { extractionRequest } from '../lib/ingestion/traverse-pipeline';
import catalog from './front-range-2027.json' with { type: 'json' };

const programs = catalog.programs.map((p) => ({ ...p, heading: p.name.replace(/ at Barr Lake$/, '') }));
const src = { key: 'budget-check', name: 'Day camps', url: catalog.source.url, catalog: true };
const day = (date: string) =>
  new Date(date + 'T12:00Z').toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
const blocks = programs.map(
  (p) => `<h3>${p.heading}</h3><p>Ages: ${p.ages.join('-')}<br>
When: ${day(p.first)} to ${day(p.last)}. 9 a.m. to 4 p.m. Daily.<br>
Tuition: $${p.weekly}/week<br>Location: Barr Lake, Brighton, CO</p>`,
);
let responses = 0;
for (const maxTokens of [2048, 4096, 8192]) {
  process.env.TRAVERSE_MAX_TOKENS = String(maxTokens);
  const { provider, model } = resolveExtractionProvider();
  for (const size of [2, 4]) {
    const started = Date.now();
    const result = await extract({
      provider,
      ...extractionRequest(src),
      content: blocks.slice(0, size).join('\n'),
      contentType: 'html',
      sourceRef: 'fixture:brighton-' + size,
      maxProviderCalls: 1,
      chunkSize: 6000,
    });
    const values = result.proposals;
    const names = values.filter((p) => p.fieldPath === 'items[].name');
    let correct = 0;
    for (const program of programs.slice(0, size)) {
      const matches = names.filter((p) => p.candidateValue === program.heading);
      const index = matches[0]?.pathIndices?.[0];
      if (
        matches.length !== 1 ||
        index === undefined ||
        names.filter((p) => p.pathIndices?.[0] === index).length !== 1
      )
        continue;
      const agrees = (path: string, value: string | number) => {
        const rows = values.filter((p) => p.pathIndices?.[0] === index && p.fieldPath === 'items[].' + path);
        return rows.length === 1 && rows[0].candidateValue === value && !!rows[0].provenance?.excerpt;
      };
      if (
        agrees('schedules[].startDate', program.first) &&
        agrees('schedules[].endDate', program.last) &&
        agrees('pricing[].amount', program.weekly) &&
        agrees('pricing[].unit', 'PER_WEEK')
      )
        correct++;
    }
    if (values.length) responses++;
    console.log(
      'Benchmark',
      JSON.stringify({
        model,
        maxTokens,
        size,
        correct,
        names: names.length,
        truncated: result.warnings?.some((w) => w.includes('truncated at maxTokens')) ?? false,
        failed: !!result.error,
        tokens: result.totalTokensUsed,
        ms: Date.now() - started,
      }),
    );
  }
}
if (!responses) throw new Error('No usable proposals for any budget.');
