/** Keep deep links inside CampFit across password and OAuth sign-in. */
export function authReturnPath(next: string | null): string {
  if (!next?.startsWith('/') || next.startsWith('//') || next.includes('\\')) return '/dashboard';
  try {
    const url = new URL(next, 'https://camp.fit');
    if (url.origin === 'https://camp.fit' && !url.pathname.startsWith('//')) {
      return url.pathname + url.search + url.hash;
    }
  } catch { /* Fall back to the user's dashboard. */ }
  return '/dashboard';
}
