// A change to a sibling field makes an earlier observation weaker evidence.
// Only an edit to the target itself (or its source) prevents individual use.
export const reviewGroups = [
  [
    'registrationStatus',
    'registrationOpenDate',
    'registrationOpenTime',
    'registrationCloseDate',
    'applicationUrl',
    'schedules',
  ],
  ['address', 'city', 'state', 'zip', 'neighborhood', 'communitySlug', 'region'],
  ['schedules', 'sessionHours', 'pricing', 'ageGroups', 'campType', 'campTypes'],
];

export function relatedEdits(field: string, edited: readonly string[] = []) {
  return edited.filter(
    (key) => key !== field && reviewGroups.some((group) => group.includes(field) && group.includes(key)),
  );
}
