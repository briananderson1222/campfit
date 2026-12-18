import { formatCampDate } from '@/lib/date-format';
import { reportedOverallConfidence } from '@/lib/admin/proposal-extraction-status';
import { humanizeFieldName } from '@/lib/admin/survey-presentation';
import type { RecordWorkItem } from './record-sections';

// The rows under "Open work" on a record page. Pure, so the links can be
// checked without a database: a camp change always opens in the camp review
// (/admin/changes) and a provider change in the provider review
// (/admin/provider-changes). The two keep separate ids, so the wrong screen
// answers with "not found".

type Dated = { id: string; createdAt: string | Date };

function count(n: number, word: string) {
  return n + ' ' + word + (n === 1 ? '' : 's');
}

function confidence(value: number | null | undefined) {
  return typeof value === 'number' ? Math.round(value * 100) + '% crawler confidence' : null;
}

function line(parts: (string | null | false | undefined)[]) {
  return parts.filter(Boolean).join(' · ');
}

export type CampChange = Dated & {
  overallConfidence: number | null;
  fieldCount: number | null;
  appliedFields: string[] | null;
};

/** Pending changes to one camp, on that camp's own page. */
export function campChangeItems(campId: string, changes: readonly CampChange[]): RecordWorkItem[] {
  return changes.map((change) => {
    const applied = change.appliedFields?.length ?? 0;
    const pending = Math.max(0, (change.fieldCount ?? 0) - applied);
    return {
      key: 'camp-change-' + change.id,
      title: 'Camp changes',
      why: line([
        count(pending, 'field') + ' to review',
        applied > 0 && applied + ' already applied',
        'Suggested ' + formatCampDate(change.createdAt),
        confidence(change.overallConfidence),
      ]),
      action: {
        label: 'Review camp changes',
        href: '/admin/changes/' + encodeURIComponent(change.id) + '?campId=' + encodeURIComponent(campId),
      },
    };
  });
}

const correctionReasons: Record<string, string> = {
  WRONG_INFO: 'A family reported wrong information',
  MISSING_INFO: 'A family reported missing information',
  CAMP_CLOSED: 'A family reported the camp closed',
};

export type Waiting = {
  flags: number;
  corrections: readonly (Dated & { type: string; provider: boolean })[];
};

/**
 * Corrections and staff flags waiting on one record. A correction opens in the
 * Corrections queue. Flags are resolved in the panel further down the same
 * page, so their notes are not repeated here.
 */
export function waitingItems(kind: 'camp' | 'provider', waiting: Waiting): RecordWorkItem[] {
  return [
    ...waiting.corrections.map((report) => ({
      key: 'correction-' + report.id,
      title: 'Correction',
      why: line([
        report.provider ? 'The provider sent a correction' : (correctionReasons[report.type] ?? 'A family sent a correction'),
        'Sent ' + formatCampDate(report.createdAt),
      ]),
      action: {
        label: 'Review correction',
        href: '/admin/changes?tab=corrections&report=' + encodeURIComponent(report.id),
      },
    })),
    ...(waiting.flags > 0
      ? [
          {
            key: 'flags',
            title: 'Staff flags',
            why: count(waiting.flags, 'open flag') + ' on this ' + kind,
            action: { label: 'See flags', href: '#flags' },
          },
        ]
      : []),
  ];
}

export type ProviderCampChange = Dated & {
  campName: string;
  overallConfidence?: number | null;
  proposedChanges?: Record<string, unknown> | null;
  appliedFields?: string[] | null;
};

export type ProviderChange = Dated & {
  overallConfidence?: number | null;
  proposedChanges?: Record<string, unknown> | null;
};

/**
 * Everything waiting on a provider's page in one list: changes to its camps,
 * then changes to the provider record itself. Each row says which it is.
 */
export function providerWorkItems(
  provider: { id: string; name: string },
  campChanges: readonly ProviderCampChange[],
  providerChanges: readonly ProviderChange[],
): RecordWorkItem[] {
  const from = '?providerId=' + encodeURIComponent(provider.id);
  return [
    ...campChanges.map((change) => {
      const fields = Object.keys(change.proposedChanges ?? {}).length;
      return {
        key: 'camp-change-' + change.id,
        title: change.campName,
        why: line([
          'Camp changes',
          count(fields, 'field'),
          'Suggested ' + formatCampDate(change.createdAt),
          confidence(reportedOverallConfidence(change)),
        ]),
        action: { label: 'Review camp changes', href: '/admin/changes/' + encodeURIComponent(change.id) + from },
      };
    }),
    ...providerChanges.map((change) => {
      const fields = Object.keys(change.proposedChanges ?? {}).map(humanizeFieldName);
      return {
        key: 'provider-change-' + change.id,
        title: provider.name,
        why: line([
          'Provider changes',
          fields.length ? fields.slice(0, 3).join(', ') + (fields.length > 3 ? ' +' + (fields.length - 3) : '') : 'No fields',
          'Suggested ' + formatCampDate(change.createdAt),
          confidence(reportedOverallConfidence(change)),
        ]),
        action: {
          label: 'Review provider changes',
          href: '/admin/provider-changes/' + encodeURIComponent(change.id) + from,
        },
      };
    }),
  ];
}
