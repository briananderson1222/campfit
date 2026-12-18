import { load } from "cheerio";

/** What a page says about itself in its own markup. No model is involved. */
export interface PageIdentity {
  /** The site's declared name (og:site_name), the most reliable provider name. */
  siteName?: string;
  title?: string;
  heading?: string;
  /** The page is a PDF that was turned into a page (pdf-page.ts). */
  fromPdf?: true;
}

function tidy(value: string | undefined): string | undefined {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  return text && text.length <= 120 ? text : undefined;
}

export function pageIdentity(html: string | undefined | null): PageIdentity {
  if (!html || typeof html !== "string") return {};
  try {
    const $ = load(html);
    return {
      siteName: tidy($('meta[property="og:site_name"]').attr("content")),
      title: tidy($("title").first().text()),
      heading: tidy($("h1").first().text()),
      ...($('meta[name="campfit-source"]').attr("content") === "pdf" ? { fromPdf: true as const } : {}),
    };
  } catch {
    return {};
  }
}

const SEPARATOR = /\s+[|–—·•:]\s+|\s+-\s+/;

function letters(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * The part of a page title that names the site, chosen by how much of the
 * domain it spells: "Summer Camps | Regis University" on regis.edu gives
 * "Regis University". Undefined when no part resembles the domain.
 */
export function siteNameFromTitle(title: string | undefined, domain: string): string | undefined {
  const host = letters(domain.split(".")[0] ?? "");
  if (!title || host.length < 3) return undefined;
  let best: { part: string; score: number } | undefined;
  for (const raw of title.split(SEPARATOR)) {
    const part = raw.trim();
    const words = part.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 3);
    // "Inventors" on invent.org counts as much as "Regis" on regis.edu.
    const score = words.filter((word) => host.includes(word) || (host.length >= 5 && word.startsWith(host)))
      .reduce((sum, word) => sum + Math.min(word.length, host.length), 0);
    // A site usually names itself last, so a later part wins a tie.
    if (score >= 4 && (!best || score >= best.score)) best = { part, score };
  }
  return best ? tidy(best.part.replace(/\s+in\s+[A-Z][\w .]+,\s*[A-Z][\w ]+$/, "")) : undefined;
}
