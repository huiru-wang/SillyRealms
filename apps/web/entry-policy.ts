/** Management and isolated documents must never be served by the same Vite surface. */
export function allowsEntry(pathname: string, isolated: boolean): boolean {
  const entries = isolated ? ['/frame.html', '/world-component.html'] : ['/index.html'];
  if (isolated && (pathname === '/' || pathname === '/api' || pathname.startsWith('/api/'))) return false;
  return !pathname.endsWith('.html') || entries.includes(pathname);
}

export function stagePolicy(hosts: string[]): string {
  const sources = hosts.join(' ');
  return "default-src 'none'; script-src 'self' 'unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' https: data: blob: " + sources + "; media-src 'self' https: blob: " + sources +
    "; font-src 'self' data: " + sources + "; connect-src 'none'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'";
}
