import { directory } from '@/lib/communities';
import { groupFindings, type FindingTiming } from './catalog-priority';

// What only the provider can answer, gathered so one message can settle
// several listings. Pure and safe in client bundles: it builds text for a
// person to edit and send. CampFit never sends it.

export type StaffNote = { id: string; opened: string; text: string };
export type CampQuestions = {
  id: string;
  slug: string;
  name: string;
  area: string;
  /** Ready to send as written. */
  asks: string[];
  /** Open staff flags. Written for staff, so a person decides whether to use one. */
  notes: StaffNote[];
  email: string | null;
  timing?: FindingTiming;
  group?: { key: string; name: string };
};
export type ProviderQuestions = { key: string; name: string; email: string | null; soon: number; camps: CampQuestions[] };

type Place = { address: string | null; city: string | null; state: string | null; zip: string | null };

/**
 * The question behind a venue gap, or undefined when staff can settle it.
 * A missing state or ZIP is a lookup, not something to ask a provider.
 */
export function venueQuestion(gaps: readonly string[], pending: boolean, place: Place, year: number): string | undefined {
  if (pending) return `Has the ${year} location been set? If so, what is the street address?`;
  const asked = gaps.filter((g) => g !== 'State missing' && g !== 'ZIP missing');
  if (!asked.length) return;
  const address = place.address?.trim() ?? '';
  if (asked.includes('Venue name only') && address) return `What is the street address for ${address}?`;
  if (asked.some((g) => /^(?:No address|Address is a note|Mailing address only|Venue name only)/.test(g)))
    return 'What street address should families use for drop-off? If you share it only after enrollment, let us know.';
  const listed = [address, place.city, [place.state, place.zip].filter(Boolean).join(' ')].map((s) => s?.trim()).filter(Boolean).join(', ');
  return `Is this the right address? ${listed}`;
}

const address = /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[a-z]{2,}$/i;
const usable = (email: string | null) => (email && address.test(email.trim()) ? email.trim() : null);

/** One entry per provider in its own community, soonest dates first. A camp with no provider stands alone. */
export function groupQuestions(camps: readonly CampQuestions[]): ProviderQuestions[] {
  return groupFindings([...camps]).map((g) => {
    const uses = new Map<string, number>();
    for (const c of g.findings) {
      const email = usable(c.email);
      if (email) uses.set(email, (uses.get(email) ?? 0) + 1);
    }
    return {
      key: g.key,
      name: g.name ?? g.findings[0].name,
      email: [...uses].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
      soon: g.soon,
      camps: g.findings,
    };
  });
}

export const askKey = (camp: string, index: number) => camp + ':ask:' + index;
export const noteKey = (camp: string, note: string) => camp + ':note:' + note;
/** Written questions start ticked. Staff notes never do. */
export const startingPicks = (group: ProviderQuestions) =>
  new Set(group.camps.flatMap((c) => c.asks.map((_, i) => askKey(c.id, i))));

/** The message for the ticked questions, or an empty string when none is ticked. */
export function draftMessage(group: ProviderQuestions, picked: ReadonlySet<string>): string {
  const camps = group.camps.flatMap((c) => {
    const lines = [
      ...c.asks.filter((_, i) => picked.has(askKey(c.id, i))),
      ...c.notes.filter((n) => picked.has(noteKey(c.id, n.id))).map((n) => n.text),
    ];
    if (!lines.length) return [];
    const url = `${directory.origin}/c/${c.area}/camps/${c.slug}`;
    return [[c.name, ...lines.map((l) => '- ' + l), url].join('\n')];
  });
  if (!camps.length) return '';
  return [
    'Hello,',
    'We’re updating the information families see on CampFit. Could you help us confirm a few details?',
    ...camps,
    'Thank you,\nCampFit',
  ].join('\n\n');
}

export const messageSubject = (group: Pick<ProviderQuestions, 'name'>) => 'Your CampFit listing: ' + group.name;

/** Mail apps cut long links short, so a long draft has to be copied. */
export function mailLink(group: Pick<ProviderQuestions, 'name' | 'email'>, message: string): string | undefined {
  if (!group.email || !message.trim()) return;
  const link = 'mailto:' + encodeURIComponent(group.email).replace('%40', '@') +
    '?subject=' + encodeURIComponent(messageSubject(group)) + '&body=' + encodeURIComponent(message.replace(/\n/g, '\r\n'));
  return link.length <= 1900 ? link : undefined;
}
