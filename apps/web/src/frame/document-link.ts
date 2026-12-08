/** Relative links in world documents resolve against the management page which presented them. */
export function documentLink(href: unknown, page: string): string | null {
  if (typeof href !== 'string' || !href.trim() || href.startsWith('#')) return null;
  try {
    const url = new URL(href,page);
    if (url.username || url.password || !['https:','http:','mailto:'].includes(url.protocol)) return null;
    return url.href;
  } catch { return null; }
}
