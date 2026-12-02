export const webPort = 45760;
export const stagePort = 45761;
export const webOrigin = 'http://127.0.0.1:' + webPort;
export const stageOrigin = 'http://127.0.0.1:' + stagePort;
export const authHeader = 'x-sr-desktop-session';

/** These documents alone can host the management UI and issue privileged requests. */
export function managementPage(url: URL) {
  if (url.origin !== webOrigin || /^\/(?:api|assets)(?:\/|$)/.test(url.pathname)) return false;
  // Only URLs served by the SPA fallback count as trusted documents. The React router owns page names.
  return url.pathname === '/index.html' || /^\/(?:[\w-]+\/)*[\w-]*$/.test(url.pathname);
}

export function stagePage(url: URL) {
  return url.origin === stageOrigin && ['/frame.html', '/world-component.html'].includes(url.pathname);
}
