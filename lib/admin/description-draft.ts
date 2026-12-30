import { HelperError, readHelperInput } from '@kontourai/directory';
import { CHAT_EDIT_MAX, checkChatEditValue } from './chat-edit';
import type { FieldDiff } from './types';

export const reasonLimit = 400;

const details = [
  ['ages', /\b(?:ages?|years? old|grades?)\b/i],
  ['dates', /\b(?:january|february|march|april|may(?=\s+\d)|june|july|august|september|october|november|december|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?)\b/i],
  ['hours', /\b(?:morning|afternoon|evening|noon|overnight|full[ -]day|half[ -]day)\b|\d\s*(?:[ap]\.?m\b|:\d\d)/i],
  ['fees', /\$|\b(?:free|dollars?|fees?|prices?)\b/i],
  ['availability', /\b(?:open|available|full(?![ -]day)|waitlist|sold out|spots?)\b/i],
] as const;

export function unknownDetails(quote: string) {
  return details.filter(([, pattern]) => !pattern.test(quote)).map(([label]) => label);
}

// A prompt to check the source, never a claim that matching words prove a fact.
export function descriptionIssue(diff: FieldDiff, current: unknown, text: unknown, reason: unknown) {
  const checked = checkChatEditValue('description', text);
  if ('error' in checked) return checked.error;
  if (typeof text !== 'string' || checked.value !== text) return 'Remove extra spaces at the beginning or end.';
  if (text === diff.new || text === current) return 'Revise the wording or use the original review choices.';
  const quote = diff.excerpt?.trim();
  if (!quote) return 'This suggestion has no quote. Check the provider and use the regular review controls.';
  const numbers = new Set(quote.match(/\d+(?:[.:]\d+)?/g));
  const added = text.match(/\d+(?:[.:]\d+)?/g)?.find(n => !numbers.has(n));
  if (added) return `Remove “${added}” or review it separately. It isn’t in the quote.`;
  for (const [detail, pattern] of details) {
    // A quoted June date doesn't support a July date. Likewise, keep
    // "sold out" from serving as evidence of open spots.
    const supported = new Set(quote.toLowerCase().match(new RegExp(pattern, 'gi')));
    const mentions = text.toLowerCase().match(new RegExp(pattern, 'gi')) ?? [];
    if (mentions.some(term => !supported.has(term))) {
      return `Leave out ${detail} that the quote doesn’t mention.`;
    }
  }
  if (typeof reason !== 'string' || !reason.trim()) return 'Add a reason for the revision.';
  try {
    const input = readHelperInput({ input: {
      wording: { type: 'text', about: 'Family description', max: CHAT_EDIT_MAX.description },
      reason: { type: 'text', about: 'Reason for this revision', max: reasonLimit },
    } }, { wording: text, reason });
    if (input.reason !== reason || input.wording !== text) return 'Check the wording and reason for extra characters.';
  } catch (error) {
    if (error instanceof HelperError) return error.message;
    throw error;
  }
  return null;
}
