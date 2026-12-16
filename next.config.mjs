/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The static import traces the SDK's dependencies under Turbopack's
  // hashed alias. Relay also needs the original package name at runtime.
  // Include the manifest to preserve pnpm's symlink without copying the
  // SDK's full source tree into each function.
  serverExternalPackages: ['@anthropic-ai/sdk'],
  outputFileTracingIncludes: {
    '/api/{admin,cron}/**': ['./node_modules/@anthropic-ai/sdk/package.json'],
  },
  // Keep the browser suite's local auth settings out of the normal build.
  distDir: process.env.CAMPFIT_BROWSER_AUDIT === '1' ? '.next/audit' : '.next',
  // Dev-only: allow serving the dev app across the owner's tailnet
  // (Next.js blocks cross-origin dev-resource requests by default).
  allowedDevOrigins: ['kontour.python-smelt.ts.net', '100.77.142.114'],
  async headers() {
    const revision = process.env.CAMPFIT_RELEASE_SHA;
    return [
      ...(revision && /^[a-f0-9]{40}$/.test(revision) ? [{
        source: '/c/denver',
        headers: [{ key: 'X-CampFit-Revision', value: revision }],
      }] : []),
      ...['/invite', '/auth/:path*', '/dashboard', '/api/invites', '/api/saves', '/api/follows', '/plan', '/admin/inbox', '/contact'].map(source => ({
        source,
        headers: [
          // Native form posts need their same-origin Origin for Next’s CSRF check.
          // Keep referrers off external requests and off all invite/auth requests.
          { key: 'Referrer-Policy', value: ['/admin/inbox', '/plan', '/contact'].includes(source) ? 'same-origin' : 'no-referrer' },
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
  async redirects() {
    return [
      { source: '/camps/:slug', destination: '/c/denver/camps/:slug', permanent: true },
      { source: '/calendar', destination: '/c/denver/calendar', permanent: true },
      { source: '/compare', destination: '/c/denver/compare', permanent: false },
    ];
  },
};

export default nextConfig;
