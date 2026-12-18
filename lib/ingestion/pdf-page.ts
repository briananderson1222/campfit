/**
 * pdf-page.ts — a PDF read as a page.
 *
 * Providers publish their season as a PDF grid: sessions across the top,
 * programs down the side, a price in each cell. Plain PDF text runs the cells
 * together, so "Tsofim $1,220 $1,220 $1,220" no longer says which three of
 * five sessions it means. The grid's meaning is in where the text sits.
 *
 * This turns a PDF into HTML that keeps that: text on one line is one row,
 * and where lines share column positions, each row is written with every
 * column, empty ones included. Nothing is added to the words. The HTML is
 * what gets stored and quoted, so review checks a quote against the same
 * text the model read, as it does for a web page.
 */

/** The page says of itself that it was a PDF, so nothing treats it as a web page a browser might read better. */
export const PDF_PAGE_MARK = "campfit-source";

/** A PDF larger than this is a brochure, not a schedule. It is not read. */
export const MAX_PDF_BYTES = 8_000_000;
const MAX_PDF_PAGES = 12;

interface Piece { x: number; right: number; y: number; height: number; text: string }

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const center = (piece: Pick<Piece, "x" | "right">) => (piece.x + piece.right) / 2;
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** Text on one line, left to right, with fragments that touch joined. */
function lines(pieces: Piece[]): Piece[][] {
  const tolerance = Math.max(1.5, median(pieces.map((piece) => piece.height)) * 0.45);
  const rows: { y: number; pieces: Piece[] }[] = [];
  for (const piece of [...pieces].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.find((candidate) => Math.abs(candidate.y - piece.y) <= tolerance);
    if (row) row.pieces.push(piece);
    else rows.push({ y: piece.y, pieces: [piece] });
  }
  return rows.map((row) => {
    const joined: Piece[] = [];
    for (const piece of row.pieces.sort((a, b) => a.x - b.x)) {
      const last = joined.at(-1);
      // A gap under a third of the text height is a word break inside one run.
      if (last && piece.x - last.right <= Math.max(1, piece.height * 0.35)) {
        last.text += (piece.x - last.right > 0.5 && !/\s$/.test(last.text) ? " " : "") + piece.text;
        last.right = Math.max(last.right, piece.right);
      } else joined.push({ ...piece });
    }
    return joined;
  });
}

/** Where a cell is anchored in its column: tables set text flush left, centred or flush right. */
const ANCHORS = [center, (piece: Piece) => piece.x, (piece: Piece) => piece.right];

/**
 * The column positions the lines share, left to right, and the anchor they
 * share them by. Empty when the page is not laid out in columns: fewer than
 * three positions that at least three lines agree on. Of the three ways a
 * column can be aligned, the one the most cells agree on is the page's.
 */
function columns(rows: Piece[][], width: number): { positions: number[]; anchor: (piece: Piece) => number } {
  const tolerance = width * 0.025;
  let best = { positions: [] as number[], anchor: center as (piece: Piece) => number, agreed: 0 };
  for (const anchor of ANCHORS) {
    const clusters: { sum: number; rows: Set<number> }[] = [];
    rows.forEach((row, index) => {
      if (row.length < 3) return;
      for (const piece of row) {
        const at = anchor(piece);
        const cluster = clusters.find((candidate) => Math.abs(candidate.sum / candidate.rows.size - at) <= tolerance && !candidate.rows.has(index));
        if (cluster) { cluster.sum += at; cluster.rows.add(index); }
        else clusters.push({ sum: at, rows: new Set([index]) });
      }
    });
    const shared = clusters.filter((cluster) => cluster.rows.size >= 3);
    const agreed = shared.reduce((sum, cluster) => sum + cluster.rows.size, 0);
    if (shared.length >= 3 && agreed > best.agreed) {
      best = { positions: shared.map((cluster) => cluster.sum / cluster.rows.size).sort((a, b) => a - b), anchor, agreed };
    }
  }
  return best;
}

function pageHtml(pieces: Piece[], width: number): string {
  const rows = lines(pieces);
  const { positions: grid, anchor } = columns(rows, width);
  const words = (row: Piece[]) => escape(row.map((piece) => piece.text.trim()).join("  "));
  const plain = (row: Piece[]) => `<p>${words(row)}</p>`;
  if (!grid.length) return rows.map(plain).join("\n");

  const column = (piece: Piece) => {
    const at = anchor(piece);
    let nearest = 0;
    grid.forEach((position, index) => { if (Math.abs(position - at) < Math.abs(grid[nearest]! - at)) nearest = index; });
    return nearest;
  };
  // A line that stands alone is a heading. One printed beside the middle of
  // the rows it labels ("ADD-ONS" spanning two rows) sits below the first of
  // them, whose own label cell is empty. It belongs above that row.
  const heading = (row: Piece[]) => row.length === 1;
  const ordered = [...rows];
  for (let index = 1; index < ordered.length; index++) {
    const [above, line] = [ordered[index - 1]!, ordered[index]!];
    if (heading(line) && column(line[0]!) === 0 && !heading(above) && !above.some((piece) => column(piece) === 0) &&
        above[0]!.y - line[0]!.y <= line[0]!.height * 1.6) {
      [ordered[index - 1], ordered[index]] = [line, above];
    }
  }
  const gridRow = (row: Piece[]) => {
    const cells = grid.map(() => [] as string[]);
    for (const piece of row) cells[column(piece)]!.push(piece.text.trim());
    return escape(cells.map((cell) => cell.join(" ")).join(" | "));
  };
  const line = (row: Piece[]) => (heading(row) ? words(row) : gridRow(row));
  // One block per group of rows, a row to a line. A block is what the reader
  // keeps whole when a long page is read in parts. Preformatted, so the rows
  // stay lines and no element repeats inside a block more often than the
  // blocks themselves do.
  const block = (rowsOfText: string[]) => `<div class="grid-section"><pre>${rowsOfText.join("\n")}</pre></div>`;

  // The rows above the first section heading say what each column is. A grid
  // long enough to be read in parts is read a section at a time, so every
  // section is written under those rows, as a reader holds them in mind.
  const first = ordered.findIndex((row) => !heading(row));
  const section = ordered.findIndex((row, index) => index > first && heading(row));
  if (first < 0 || section < 0) return [...ordered.slice(0, Math.max(first, 0)).map(plain), block(ordered.slice(Math.max(first, 0)).map(line))].join("\n");
  const columnsMean = ordered.slice(first, section).map(gridRow);
  const parts: string[][] = [];
  for (const row of ordered.slice(section)) {
    if (heading(row) || !parts.length) parts.push([]);
    parts.at(-1)!.push(line(row));
  }
  // Headings with nothing under them ("PRICES INCLUDE ALL FEES") close the part above.
  const sections = parts.reduce<string[][]>((kept, part) => {
    if (part.length === 1 && kept.length) kept.at(-1)!.push(...part);
    else kept.push(part);
    return kept;
  }, []);
  return [
    ...ordered.slice(0, first).map(plain),
    ...sections.map((part) => block([...columnsMean, ...part])),
  ].join("\n");
}

/**
 * The PDF as an HTML page, or null when it has no text to read (a scan), is
 * too large, or cannot be parsed. Never throws.
 */
export async function pdfToHtml(bytes: Uint8Array): Promise<string | null> {
  if (bytes.byteLength > MAX_PDF_BYTES) return null;
  let expired: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => { expired = setTimeout(() => resolve(null), PARSE_LIMIT_MS); });
  try {
    return await Promise.race([parse(bytes), limit]);
  } catch {
    return null;
  } finally {
    clearTimeout(expired);
  }
}

/** A provider's file is untrusted input. A page that takes longer than this to parse is not a schedule. */
const PARSE_LIMIT_MS = 15_000;

async function parse(bytes: Uint8Array): Promise<string | null> {
  // The file is only ever read for its text: no forms, nothing drawn, and no
  // fonts looked up on this machine. This build of pdf.js compiles no code
  // from a document. It takes ownership of its buffer, so it gets a copy.
  // Loaded only when a PDF is met: most crawls never see one.
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { enableXfa: false, useSystemFonts: false });
  try {
    const pages: string[] = [];
    let title = "";
    for (let number = 1; number <= Math.min(pdf.numPages, MAX_PDF_PAGES); number++) {
      const page = await pdf.getPage(number);
      const { width } = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const pieces: Piece[] = [];
      for (const item of content.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const [, , , , x, y] = item.transform as number[];
        pieces.push({ x: x!, right: x! + item.width, y: y!, height: item.height || 8, text: item.str });
      }
      if (!pieces.length) continue;
      // The largest text on the first page that has any is the document's title.
      if (!title) title = pieces.reduce((largest, piece) => (piece.height > largest.height ? piece : largest)).text.trim();
      pages.push(`<section>\n${pageHtml(pieces, width)}\n</section>`);
    }
    if (!pages.length) return null;
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="${PDF_PAGE_MARK}" content="pdf"><title>${escape(title.slice(0, 120))}</title></head><body><main>\n${pages.join("\n")}\n</main></body></html>`;
  } finally {
    await pdf.loadingTask.destroy().catch(() => undefined);
  }
}

type PdfAwareResponse = { status: number; headers: { get(name: string): string | null }; url?: string; redirected?: boolean; text(): Promise<string>; arrayBuffer?(): Promise<ArrayBuffer> };

/**
 * What a site answers for a picture, a recording, a download, or a PDF: a
 * file, not a page of words.
 */
const FILE = /^\s*(?:(?:image|audio|video|font)\/|application\/(?:pdf|zip|gzip|x-zip-compressed|octet-stream|msword|vnd\.ms-|vnd\.openxmlformats-))/i;

/** The status a file with no text to read is answered with: "unsupported media type". */
export const NO_TEXT_STATUS = 415;

/**
 * Wraps a fetch so a PDF answers as the HTML page above. A file with no text
 * to read (an image, a scanned PDF, a download) answers as "unsupported media
 * type" with no body, so its bytes are never sent to a model as if they were
 * words. Everything else passes through untouched.
 */
export function readingPdfs<Args extends unknown[], R extends PdfAwareResponse>(fetch: (...args: Args) => Promise<R>): (...args: Args) => Promise<R> {
  return async (...args) => {
    const response = await fetch(...args);
    const sent = response.headers.get("content-type") ?? "";
    if (response.status !== 200 || !FILE.test(sent)) return response;
    const html = /^\s*application\/pdf\b/i.test(sent) && response.arrayBuffer ? await pdfToHtml(new Uint8Array(await response.arrayBuffer())) : null;
    const body = html === null ? new Uint8Array() : new TextEncoder().encode(html);
    const type = html === null ? "text/plain; charset=utf-8" : "text/html; charset=utf-8";
    const headers = { get: (name: string) => (name.toLowerCase() === "content-type" ? type : name.toLowerCase() === "content-length" ? String(body.byteLength) : html === null ? null : response.headers.get(name)) };
    return {
      status: html === null ? NO_TEXT_STATUS : response.status, url: response.url, redirected: response.redirected, headers,
      text: async () => new TextDecoder().decode(body),
      arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
    } as unknown as R;
  };
}

/** The same fetch options, with a PDF answered as a page. Options without a fetch are returned as they are. */
export function withPdfPages<Options extends { fetch?: unknown } | undefined>(options: Options): Options {
  const fetch = options?.fetch as ((...args: unknown[]) => Promise<PdfAwareResponse>) | undefined;
  return fetch ? { ...options, fetch: readingPdfs(fetch) } : options;
}

