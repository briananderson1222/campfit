/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // A self-contained server, so any host that runs a container can run CampFit.
  output: 'standalone',
  // Forms may be posted from the site's own address when the host in between
  // reaches the server under another name.
  experimental: { serverActions: { allowedOrigins: ['camp.fit', 'www.camp.fit'] } },
  // Relay's literal lazy import lets Turbopack trace the installed SDK.
  serverExternalPackages: ['@anthropic-ai/sdk'],
  // Keep the browser suite's local auth settings out of the normal build.
  distDir: process.env.CAMPFIT_BROWSER_AUDIT === '1' ? '.next/audit' : '.next',
  // Dev-only: allow serving the dev app across the owner's tailnet
  // (Next.js blocks cross-origin dev-resource requests by default).
  allowedDevOrigins: ['kontour.python-smelt.ts.net', '100.77.142.114'],
  // Whatever is in front says how the visitor arrived. Send http to https here
  // rather than relying on the host to do it.
  async redirects() {
    const site = process.env.NEXT_PUBLIC_APP_URL;
    return process.env.NODE_ENV === 'production' && site?.startsWith('https://') ? [{
      source: '/:path*',
      has: [{ type: 'header', key: 'x-forwarded-proto', value: 'http' }],
      destination: site.replace(/\/+$/, '') + '/:path*',
      permanent: true,
    }] : [];
  },
  async headers() {
    const revision = process.env.CAMPFIT_RELEASE_SHA;
    return [
      // Sent by the app, so it does not depend on the host adding it.
      ...(process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_APP_URL?.startsWith('https://') ? [{
        source: '/:path*',
        headers: [{ key: 'Strict-Transport-Security', value: 'max-age=63072000' }],
      }] : []),
      ...(revision && /^[a-f0-9]{40}$/.test(revision) ? ['/c/denver', '/robots.txt'].map(source => ({
        source,
        headers: [{ key: 'X-CampFit-Revision', value: revision }],
      })) : []),
      ...['/invite', '/auth/:path*', '/dashboard', '/api/invites', '/api/saves', '/api/follows', '/plan', '/admin/requests', '/provider/:path*', '/contact'].map(source => ({
        source,
        headers: [
          // Native form posts need their same-origin Origin for Next’s CSRF check.
          // Keep referrers off external requests and off all invite/auth requests.
          { key: 'Referrer-Policy', value: ['/admin/requests', '/plan', '/provider/:path*', '/contact'].includes(source) ? 'same-origin' : 'no-referrer' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'" },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Cache-Control', value: 'private, no-store' },
        ],
      })),
      {
        source: '/manifest.json',
        headers: [{ key: 'Content-Type', value: 'application/manifest+json' }],
      },
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, must-revalidate' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
    ];
  },
};

export default nextConfig;
