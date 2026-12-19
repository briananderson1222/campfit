/**
 * A part answered without the extraction form is asked once more (ask-again.ts).
 */
import { describe, expect, it } from 'vitest';
import type { ExtractionProvider, ProviderExtractionInput, ProviderExtractionOutput } from '@kontourai/traverse';
import { ASKED_AGAIN, askingAgainWhenUnanswered } from '@/lib/ingestion/ask-again';

const input = { content: 'Chalutzim | $3,450', contentType: 'text', targetSchema: [] } as unknown as ProviderExtractionInput;
const inForm = (tokens: number): ProviderExtractionOutput => ({ proposals: [], raw: { response: '{}', model: 'm', tokensUsed: tokens } });
const inWords = (tokens: number): ProviderExtractionOutput => ({ proposals: [], raw: { response: '', model: 'm', tokensUsed: tokens }, missingToolCall: true, warnings: ['provider returned no extraction tool call'] });

function answering(...answers: ProviderExtractionOutput[]) {
  const asked: ProviderExtractionInput[] = [];
  const provider: ExtractionProvider = {
    name: 'stub',
    async extract(given) { asked.push(given); return answers[asked.length - 1]!; },
    async extractBatch() { throw new Error('batches are not used'); },
  };
  return { provider: askingAgainWhenUnanswered(provider), asked };
}

describe('a part answered without the form', () => {
  it('is asked once more, and the second answer is kept with both answers paid for', async () => {
    const { provider, asked } = answering(inWords(900), inForm(2100));
    const answer = await provider.extract(input);
    expect(asked).toEqual([input, input]);
    expect(answer.missingToolCall).toBeUndefined();
    expect(answer.raw.tokensUsed).toBe(3000);
    expect(answer.warnings).toEqual([ASKED_AGAIN]);
    expect(provider.extractBatch).toBeUndefined();
  });

  it('is asked only once more', async () => {
    const { provider, asked } = answering(inWords(900), inWords(800), inForm(1));
    const answer = await provider.extract(input);
    expect(asked).toHaveLength(2);
    expect(answer.missingToolCall).toBe(true);
    expect(answer.raw.tokensUsed).toBe(1700);
  });

  it('is not asked again once the read has run out of time', async () => {
    const { provider, asked } = answering(inWords(900), inForm(1));
    const controller = new AbortController();
    controller.abort();
    expect((await provider.extract({ ...input, signal: controller.signal })).missingToolCall).toBe(true);
    expect(asked).toHaveLength(1);
  });

  it('leaves an answer in the form alone, even one cut short', async () => {
    const short = { ...inForm(4000), truncated: true };
    const { provider, asked } = answering(short);
    expect(await provider.extract(input)).toBe(short);
    expect(asked).toHaveLength(1);
  });
});
