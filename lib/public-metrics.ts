/** Exclude private paths, invite tokens, search terms and comparison lists. */
export function publicEvent<T extends { url: string }>(event: T, origin: string) {
  const url = new URL(event.url, origin);
  if (url.origin !== origin || !/^\/(?:about|bot|contact|privacy|terms|c\/[a-z0-9-]+(?:\/(?:calendar|compare|camps\/[a-z0-9-]+))?)?\/?$/.test(url.pathname))
    return null;
  return { ...event, url: url.origin + url.pathname };
}
