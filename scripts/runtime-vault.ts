import type { CredentialStore } from '../apps/server/src/modules/credentials/service.ts';

export type CredentialCall = { type: 'credential'; id: number; method: keyof CredentialStore; ref: string; secret?: string };
export type CredentialReply = { type: 'result'; id: number; value?: string | null | boolean; failed?: boolean };

export function remoteVault(send: (call: CredentialCall) => void) {
  let sequence = 0;
  const pending = new Map<number, (reply: CredentialReply) => void>();
  function request(method: keyof CredentialStore, ref: string, secret?: string) {
    const id = ++sequence;
    return new Promise<CredentialReply['value']>((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(Error('Credential store timed out'));
      }, 30000);
      pending.set(id, reply => {
        clearTimeout(timeout);
        if (reply.failed) reject(Error('Credential store unavailable'));
        else resolve(reply.value);
      });
      send({ type: 'credential', id, method, ref, secret });
    });
  }
  const store: CredentialStore = {
    async get(ref) { return await request('get', ref) as string | null; },
    async has(ref) { return await request('has', ref) as boolean; },
    async set(ref, secret) { await request('set', ref, secret); },
    async delete(ref) { await request('delete', ref); },
  };
  return { store, receive(reply: CredentialReply) { pending.get(reply.id)?.(reply); pending.delete(reply.id); } };
}
