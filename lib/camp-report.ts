export const REPORT_TYPES = {
  WRONG_INFO: 'Wrong information',
  MISSING_INFO: 'Missing information',
  CAMP_CLOSED: 'Camp no longer offered',
  OTHER: 'Other',
} as const;

export type ReportType = keyof typeof REPORT_TYPES;
export const REPORT_MIN_LENGTH = 10;
export const REPORT_MAX_LENGTH = 2000;

export function isReportType(value: unknown): value is ReportType {
  return typeof value === 'string' && Object.hasOwn(REPORT_TYPES, value);
}
