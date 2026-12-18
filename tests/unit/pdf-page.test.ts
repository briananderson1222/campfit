import { describe, expect, it } from 'vitest';
import { prepareAndChunk } from '@kontourai/traverse';
import { MAX_PDF_BYTES, NO_TEXT_STATUS, pdfToHtml, readingPdfs, withPdfPages } from '@/lib/ingestion/pdf-page';
import { pageIdentity } from '@/lib/ingestion/page-identity';

type Text = { x: number; y: number; text: string; size?: number };

/** A one-page PDF with each string at its position, in Helvetica. */
function pdf(items: Text[], width = 612, height = 396): Uint8Array {
  const content = items.map((item) => `BT /F1 ${item.size ?? 8} Tf ${item.x} ${item.y} Td (${item.text.replace(/([()\\])/g, '\\$1')}) Tj ET`).join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => { const at = out.length; out += `${index + 1} 0 obj\n${object}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`
    + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}

// Sessions across the top, programs down the side, a price in each cell it runs.
const COLUMNS = [200, 320, 440];
const row = (y: number, label: string | null, cells: (string | null)[]): Text[] => [
  ...(label ? [{ x: 40, y, text: label }] : []),
  ...cells.flatMap((cell, index) => (cell ? [{ x: COLUMNS[index]!, y, text: cell }] : [])),
];
const GRID: Text[] = [
  { x: 180, y: 370, text: 'SUMMER CAMP GRID', size: 14 },
  ...row(350, null, ['SESSION ONE', 'SESSION TWO', 'SESSION THREE']),
  ...row(338, null, ['JUNE 8 - JUNE 19', 'JUNE 22 - JULY 3', 'JULY 6 - 17']),
  { x: 40, y: 320, text: 'DAY CAMP (8:30 AM - 3:15 PM)' },
  ...row(308, 'Explorers (Rising K)', ['$1,220', '$1,220', '$1,220']),
  ...row(296, 'Trailblazers (Rising 2nd)', ['$1,220', null, '$1,220']),
  ...row(284, 'Pathfinders (Rising 5th)', [null, null, '$1,300']),
  { x: 40, y: 266, text: 'SPORTS (8:30 AM - 3:15 PM)' },
  ...row(254, 'All Sports (Rising 1st)', ['$1,250', '$1,250', null]),
  ...row(236, null, ['Morning Care', 'Evening Care', 'Daily Drop In']),
  { x: 40, y: 230, text: 'ADD-ONS' },
  ...row(224, null, ['$180 per session', '$200 per session', '$40 per day']),
];

const rowsOf = (html: string) => [...html.matchAll(/<pre>([\s\S]*?)<\/pre>/g)].map((match) => match[1]!.split('\n'));

describe('a PDF read as a page', () => {
  it('keeps every column of a grid, empty cells included', async () => {
    const html = (await pdfToHtml(pdf(GRID)))!;
    expect(html).toContain('<title>SUMMER CAMP GRID</title>');
    expect(pageIdentity(html)).toEqual({ title: 'SUMMER CAMP GRID', fromPdf: true });
    expect(pageIdentity('<html><head><title>Camp</title></head></html>')).toEqual({ title: 'Camp' });
    const lines = rowsOf(html).flat();
    expect(lines).toContain('Explorers (Rising K) | $1,220 | $1,220 | $1,220');
    // Which sessions a program runs is only in where its prices sit.
    expect(lines).toContain('Trailblazers (Rising 2nd) | $1,220 |  | $1,220');
    expect(lines).toContain('Pathfinders (Rising 5th) |  |  | $1,300');
    expect(lines).toContain('All Sports (Rising 1st) | $1,250 | $1,250 | ');
  });

  it('writes each section under the rows that say what the columns are', async () => {
    const sections = rowsOf((await pdfToHtml(pdf(GRID)))!);
    expect(sections.map((section) => section[2])).toEqual(['DAY CAMP (8:30 AM - 3:15 PM)', 'SPORTS (8:30 AM - 3:15 PM)', 'ADD-ONS']);
    for (const section of sections) {
      expect(section.slice(0, 2)).toEqual([' | SESSION ONE | SESSION TWO | SESSION THREE', ' | JUNE 8 - JUNE 19 | JUNE 22 - JULY 3 | JULY 6 - 17']);
    }
    // A label printed beside the middle of the rows it spans goes above them.
    expect(sections[2]!.slice(2)).toEqual(['ADD-ONS', ' | Morning Care | Evening Care | Daily Drop In', ' | $180 per session | $200 per session | $40 per day']);
  });

  it('is read a section at a time when it is read in parts, and whole otherwise', async () => {
    const html = (await pdfToHtml(pdf(GRID)))!;
    const whole = prepareAndChunk(html, 'html');
    expect(whole.chunks).toHaveLength(1);
    const parts = prepareAndChunk(html, 'html', { chunkSize: 300 });
    expect(parts.fullText).toBe(whole.fullText);
    expect(parts.chunks).toHaveLength(3);
    for (const part of parts.chunks) expect(part.text).toContain('JUNE 8 - JUNE 19 | JUNE 22 - JULY 3 | JULY 6 - 17');
    expect(parts.chunks[1]!.text).toContain('All Sports (Rising 1st)');
    expect(parts.chunks[1]!.text).not.toContain('Explorers');
  });

  it('reads a table set flush left as well as a centred one', async () => {
    const wide = GRID.map((item) => (item.text === '$1,300' ? { ...item, text: '$1,300 with a field trip every Friday' } : item));
    expect(rowsOf((await pdfToHtml(pdf(wide)))!).flat()).toContain('Pathfinders (Rising 5th) |  |  | $1,300 with a field trip every Friday');
  });

  it('is plain lines when the page is not laid out in columns', async () => {
    const html = (await pdfToHtml(pdf([{ x: 40, y: 300, text: 'Camp runs June 8 to June 19.' }, { x: 40, y: 280, text: 'Tuition is $1,220 <per session>.' }])))!;
    expect(html).toContain('<p>Camp runs June 8 to June 19.</p>\n<p>Tuition is $1,220 &lt;per session&gt;.</p>');
    expect(html).not.toContain('<pre>');
  });

  it('is nothing when there is no text to read, it is not a PDF, or it is too large', async () => {
    expect(await pdfToHtml(pdf([]))).toBeNull();
    expect(await pdfToHtml(new TextEncoder().encode('<html>not a pdf</html>'))).toBeNull();
    expect(await pdfToHtml(new Uint8Array(MAX_PDF_BYTES + 1))).toBeNull();
  });
});

describe('a fetch that reads PDFs', () => {
  const answer = (type: string, body: Uint8Array) => ({
    status: 200, url: 'https://camp.example/grid.pdf', redirected: false,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? type : name.toLowerCase() === 'etag' ? '"v1"' : null) },
    text: async () => new TextDecoder().decode(body),
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
  });

  it('answers a PDF as the page, and says so in its content type', async () => {
    const fetch = readingPdfs(async (_url: string) => answer('application/pdf', pdf(GRID)));
    const response = await fetch('https://camp.example/grid.pdf');
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('etag')).toBe('"v1"');
    const html = await response.text();
    expect(html).toContain('Trailblazers (Rising 2nd) | $1,220 |  | $1,220');
    expect(new TextDecoder().decode(await response.arrayBuffer!())).toBe(html);
    expect(response.headers.get('content-length')).toBe(String(new TextEncoder().encode(html).byteLength));
  });

  it('answers a file with no text as unsupported, with none of its bytes, and leaves pages as they came', async () => {
    const page = answer('text/html', new TextEncoder().encode('<h1>Camp</h1>'));
    expect(await readingPdfs(async () => page)()).toBe(page);
    const json = answer('application/ld+json', new TextEncoder().encode('{}'));
    expect(await readingPdfs(async () => json)()).toBe(json);
    const scan = new TextEncoder().encode('%PDF-1.4 not really');
    for (const [type, bytes] of [['application/pdf', scan], ['image/png', new Uint8Array([137, 80, 78, 71])], ['IMAGE/JPEG; q=1', scan],
      ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', scan], ['application/octet-stream', scan], ['video/mp4', scan]] as const) {
      const unread = await readingPdfs(async () => answer(type, bytes))();
      expect(unread.status, type).toBe(NO_TEXT_STATUS);
      expect(unread.headers.get('content-type')).toBe('text/plain; charset=utf-8');
      expect(await unread.text()).toBe('');
      expect((await unread.arrayBuffer!()).byteLength).toBe(0);
    }
    const missing = { ...answer('application/pdf', pdf(GRID)), status: 404 };
    expect(await readingPdfs(async () => missing)()).toBe(missing);
  });

  it('wraps fetch options that have a fetch, and leaves replay options alone', async () => {
    const replay: { mode: string; fetch?: unknown } = { mode: 'replay' };
    expect(withPdfPages(replay)).toBe(replay);
    const wrapped = withPdfPages({ fetch: async () => answer('application/pdf', pdf(GRID)) });
    expect((await (wrapped.fetch as () => Promise<ReturnType<typeof answer>>)()).headers.get('content-type')).toBe('text/html; charset=utf-8');
  });
});
