// Keep the tag in a separate, short-lived document with no application markup.
export const dynamic = 'force-static';

export function GET() {
  return new Response(
    `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<title>CampFit public activity</title>
<script src="/audience-frame.js"></script>
</head><body></body></html>`,
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex',
        'Content-Security-Policy': [
          "default-src 'none'",
          "base-uri 'none'",
          "frame-ancestors 'self'",
          "script-src 'self' https://www.googletagmanager.com",
          'connect-src https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com',
          'img-src https://*.google-analytics.com https://www.googletagmanager.com',
        ].join('; '),
      },
    },
  );
}
