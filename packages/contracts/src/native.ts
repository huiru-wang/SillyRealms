export const webPort = 45860;
export const stagePort = 45861;
export const webOrigin = 'http://127.0.0.1:' + webPort;
export const stageOrigin = 'http://127.0.0.1:' + stagePort;
export const authHeader = 'x-sr-desktop-session';

/** These documents alone can host the management UI and issue privileged requests. */
export function managementPage(url: {origin:string;pathname:string}) {
  return url.origin===webOrigin && ['/', '/index.html'].includes(url.pathname);
}

export function stagePage(url: {origin:string;pathname:string}) {
  return url.origin === stageOrigin && url.pathname === '/frame.html';
}
export type CredentialCall = { type: 'credential'; id: number; method: 'get'|'has'|'set'|'delete'; ref: string; secret?: string };
export type CredentialReply = { type: 'result'; id: number; value?: string | null | boolean | undefined; failed?: boolean };


export type Boot={type:'start';resources:string;root:string;token:string};
export type Control=Boot|CredentialReply|{type:'stop'};
export type AndroidRequest={action:'session'}|{action:'saveWorld';world:string;kind:'original'|'export'};
