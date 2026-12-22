// Everything CampFit knows about where it runs. No hosting company's own
// variables or headers belong anywhere else, so moving means changing settings.
//
//   CAMPFIT_ENV=production    the live site. Anything else is a preview or dev.
//   CAMPFIT_COUNTRY_HEADER    the trusted visitor country header (Cloudflare's by default).
//   CAMPFIT_CLIENT_IP_HEADER  the trusted visitor address header (Cloudflare's by default).
//
// Name only headers the edge in front of CampFit sets itself, never ones it
// passes through from the visitor.
type Env = Record<string, string | undefined>;

export function isProduction(env: Env = process.env): boolean {
  return env.CAMPFIT_ENV?.trim() === 'production';
}

/** Two-letter country, or null when the edge did not say. */
export function visitorCountry(headers: Headers): string | null {
  return headers.get(process.env.CAMPFIT_COUNTRY_HEADER?.trim() || 'cf-ipcountry');
}

/** Visitor address for in-memory rate limits. Never stored or logged. */
export function visitorAddress(headers: Headers): string {
  return (headers.get(process.env.CAMPFIT_CLIENT_IP_HEADER?.trim() || 'cf-connecting-ip') ?? '').split(',')[0].trim();
}
