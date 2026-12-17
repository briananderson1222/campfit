import { providerIcon } from '@/lib/provider-icons';

export const dynamic = 'force-dynamic';

// A copied provider icon. Served as an inert image: fixed type, no sniffing,
// no scripts and no embedding as a document.
export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const icon = /^[\w-]{1,64}$/.test(id) ? await providerIcon(id).catch(() => undefined) : undefined;
  if (!icon) return new Response(null, { status: 404, headers: { 'Cache-Control': 'public, max-age=300' } });
  return new Response(new Uint8Array(icon.image), {
    headers: {
      'Content-Type': icon.type,
      'Content-Length': String(icon.image.length),
      'Content-Disposition': 'inline',
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
      ETag: `"${icon.digest.slice(0, 32)}"`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}
