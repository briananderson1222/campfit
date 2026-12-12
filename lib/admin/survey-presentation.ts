import type { ReviewPresentationAdapter } from '@kontourai/survey/review-workbench';
import { formatCampDate } from '@/lib/date-format';

export function createCampSurveyPresentationAdapter(
  fieldLabels: Record<string, string> = {},
  options: { readonly newCamp?: boolean } = {},
): ReviewPresentationAdapter {
  return {
    labelForTarget: (target) => fieldLabels[target] ?? humanizeFieldName(target),
    labelForCandidateRole: (role) => (
      options.newCamp && role === 'current' ? 'No existing value — new camp' : undefined
    ),
    summarizeValue: (value, context) => (
      options.newCamp && context.candidate.role === 'current'
        ? 'no existing value — new camp'
        : summarizeCampValue(context.item.spec.target, value)
    ),
    linkForReviewItem: (item) => {
      const campId = stringLabel(item.metadata.labels?.campId);
      return campId ? { href: `/admin/camps/${campId}`, label: 'Camp record' } : undefined;
    },
    statusLabel: (status) => statusLabel(status),
  };
}

export function fieldNameForSurveyItem(item: { spec: { target: string }; metadata: { labels?: Record<string, string> } }): string {
  return stringLabel(item.metadata.labels?.field) ?? item.spec.target;
}

export function fieldLabelForSurveyItem(
  item: { spec: { target: string }; metadata: { labels?: Record<string, string> } },
  fieldLabels: Record<string, string> = {},
): string {
  const field = fieldNameForSurveyItem(item);
  return fieldLabels[field] ?? humanizeFieldName(field);
}

export function statusLabel(value: string): string {
  return humanizeFieldName(value);
}

export function sourceAuthorityLabel(value: unknown): string {
  if (!value || typeof value !== 'object') return 'not declared';
  const record = value as Record<string, unknown>;
  return String(record.authorityClass ?? record.declaredBy ?? 'declared');
}

export function formatSurveyDate(value: string): string {
  return formatCampDate(value);
}

export function humanizeFieldName(value: string): string {
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function summarizeCampValue(field: string, value: unknown): string | undefined {
  if (value === null || value === undefined || value === '') return 'empty';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string' || typeof value === 'number') return String(value);

  if (Array.isArray(value)) {
    return value.length ? value.map(row => summarizeCampValue(field, row)).join(' • ') : 'None';
  }

  if (typeof value === 'object') {
    return Object.entries(value)
      .filter(([, entry]) => entry != null && entry !== '')
      .map(([key, entry]) => `${humanizeFieldName(key)}: ${summarizeCampValue(key, entry)}`)
      .join(', ') || 'None';
  }

  return undefined;
}

function stringLabel(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}
