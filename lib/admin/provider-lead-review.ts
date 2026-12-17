import notes from '@/data/discovery/denver-review-2026-12-16.json';

// The queue can contain similar names and historical decisions. Never carry
// research across areas, sources, renamed providers or changed URLs.
export function leadReview(lead: {
  communitySlug: string;
  sourceKey: string;
  name: string;
  websiteUrl: string | null;
}) {
  if (lead.communitySlug !== 'denver') return undefined;
  return notes.find(
    (note) =>
      note.sourceKey === lead.sourceKey && note.name === lead.name && note.websiteUrl === lead.websiteUrl,
  );
}
