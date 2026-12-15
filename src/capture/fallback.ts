/** Body to send when the page has nothing better to save (no article, no main section, no text): the meta description, else the URL. */
export function fallbackBody(meta: { description?: string; url: string }): string {
  const desc = meta.description?.trim();
  return desc !== undefined && desc !== "" ? desc : meta.url;
}
