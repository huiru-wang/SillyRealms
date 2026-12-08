import { authHeader, webOrigin } from '../../../../scripts/runtime-origins.ts';

type Bridge = { postMessage(data: string): void; onmessage: ((event: MessageEvent<string>) => void) | null };
function nativeBridge(): Bridge {
  const bridge = (window as Window & { SRAndroid?: Bridge }).SRAndroid;
  if (!bridge || window !== window.top || location.origin !== webOrigin) throw Error('Android host unavailable');
  return bridge;
}
let sequence = 0;
const pending = new Map<number, (result: {value?: string; error?: string}) => void>();
function request(action: string, fields: Record<string,string> = {}): Promise<string | undefined> {
  const bridge = nativeBridge();
  bridge.onmessage = event => {
    const result = JSON.parse(event.data);
    pending.get(result.id)?.(result);
    pending.delete(result.id);
  };
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, result => result.error ? reject(Error(result.error)) : resolve(result.value));
    bridge.postMessage(JSON.stringify({id, action, ...fields}));
  });
}
let token: Promise<string | undefined> | undefined;
export async function hostFetch(path: string, init: RequestInit = {}) {
  if (import.meta.env?.VITE_SR_ANDROID !== 'true') return fetch(path, init);
  const url = new URL(path, location.href);
  if (url.origin !== webOrigin || !url.pathname.startsWith('/api/')) throw Error('Invalid local API address');
  token ??= request('session').catch(error => { token = undefined; throw error; });
  const secret = await token;
  if (!secret) throw Error('Android runtime disconnected');
  const headers = new Headers(init.headers);
  headers.set(authHeader, secret);
  return fetch(url, {...init, headers, redirect: 'error'});
}
export async function saveAndroidWorld(id: string, kind: 'export' | 'original') {
  await request('saveWorld', {world: id, kind});
}

export async function openAndroidLink(url: string) {
  await request('openLink', {url});
}
