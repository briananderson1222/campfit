// Lookout can carry an older Forage error type. Check the shared signal
// without treating unrelated network failures as publisher decisions.
export function publisherRulesProblem(error?: { kind: string }): string | null {
  if (error?.kind === 'robots-denied') return 'Blocked by robots.txt';
  if (error && 'robotsUnavailable' in error && error.robotsUnavailable === true) return 'Could not confirm robots.txt rules';
  return null;
}
