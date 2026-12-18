/**
 * source-pages.ts — one listing, several pages.
 *
 * A camp's facts are often spread out: what the camp is on one page, its
 * dates and rates on another, its price grid in a PDF. A listing has one main
 * page (`Camp.websiteUrl`) and up to three more (`Camp.morePages`). A crawl
 * reads them as ONE record: each further page is fetched under the same rules
 * as the main one (robots, the egress guard, PDF reading) and placed at the
 * end of the main page, in a section that opens with a line naming it. What
 * a person may enter as a further page is in lib/admin/more-pages-input.ts.
 *
 * Everything after that works as it does for one page. The stored snapshot is
 * exactly the text the model read, so every quote is still checked against
 * it, a reviewer still sees the words around each value, and an unchanged
 * read is still recognised by its text. The section a quote falls in says
 * which page it came from (page-openings.ts).
 */
import { load } from "cheerio";
import { sha256Hex, type Snapshot } from "@kontourai/traverse/fetch";
import { pageIdentity } from "./page-identity";
import { pageOpening } from "./page-openings";

const MARK = "campfit-page";
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** One further page as it sits in a combined record. */
export interface SourcePage {
  url: string;
  title?: string;
  heading?: string;
  fromPdf?: true;
}

/** The inside of a fetched page's body, with nothing that could pass for this module's own markup or a second main landmark. */
function inner(page: Snapshot): string {
  if (page.contentType !== "html") return `<pre>${escape(page.body)}</pre>`;
  const $ = load(page.body);
  $("script, style, noscript, template, link, meta, title, base").remove();
  $(`.${MARK}`).removeClass(MARK);
  // One record has one main landmark: the main page's.
  $("main").each((_, element) => { element.tagName = "div"; });
  $('[role="main"]').removeAttr("role");
  return $("body").html() ?? "";
}

/**
 * The main page with each further page added as a section at its end. The
 * result is a new snapshot of the same listing: its hash is of the combined
 * text, and it carries no HTTP validators, because no single request can say
 * whether all of its pages are unchanged.
 */
export function composePages(main: Snapshot, pages: readonly Snapshot[]): Snapshot {
  if (!pages.length) return main;
  const sections = pages.map((page, index) => {
    const identity = page.contentType === "html" ? pageIdentity(page.body) : {};
    const attributes = [
      `class="${MARK}"`,
      `data-url="${escape(page.url)}"`,
      ...(identity.title ? [`data-title="${escape(identity.title)}"`] : []),
      ...(identity.heading ? [`data-heading="${escape(identity.heading)}"`] : []),
      ...(identity.fromPdf ? ['data-pdf="1"'] : []),
    ];
    return `<section ${attributes.join(" ")}>\n<h2>${pageOpening(index + 2)}</h2>\n${inner(page)}\n</section>`;
  }).join("\n");
  // Only this module may mark a section as a page.
  const own = main.body.replaceAll(MARK, "campfit_page");
  const mains = own.match(/<\/main\s*>/gi) ?? [];
  const close = mains.length === 1 ? own.search(/<\/main\s*>/i) : own.search(/<\/body\s*>/i);
  const body = close < 0 ? `${own}\n${sections}` : `${own.slice(0, close)}\n${sections}\n${own.slice(close)}`;
  const kept: Snapshot = {
    sourceId: main.sourceId,
    url: main.url,
    fetchedAt: main.fetchedAt,
    status: main.status === 304 ? 200 : main.status,
    contentType: main.contentType,
    body,
    bodyHash: sha256Hex(body),
    ...(main.redirects ? { redirects: main.redirects } : {}),
    ...(main.rendered ? { rendered: true } : {}),
  };
  return kept;
}

/** The further pages inside a combined record, in order, and the main page's own markup without them. */
export function readPages(html: string | undefined | null): { main: string; pages: SourcePage[] } {
  if (!html || typeof html !== "string" || !html.includes(MARK)) return { main: html ?? "", pages: [] };
  try {
    const $ = load(html);
    const pages: SourcePage[] = [];
    $(`section.${MARK}[data-url]`).each((_, element) => {
      const section = $(element);
      const url = section.attr("data-url") ?? "";
      if (!/^https?:\/\//i.test(url)) return;
      pages.push({
        url,
        ...(section.attr("data-title") ? { title: section.attr("data-title") } : {}),
        ...(section.attr("data-heading") ? { heading: section.attr("data-heading") } : {}),
        ...(section.attr("data-pdf") ? { fromPdf: true as const } : {}),
      });
    });
    if (!pages.length) return { main: html, pages: [] };
    $(`section.${MARK}`).remove();
    return { main: $.html(), pages };
  } catch {
    return { main: html, pages: [] };
  }
}
