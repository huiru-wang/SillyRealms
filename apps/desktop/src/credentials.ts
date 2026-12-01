import { randomUUID, createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CredentialStore } from '../../server/src/modules/credentials/service.ts';

export type CredentialCall = { type: 'credential'; id: number; method: keyof CredentialStore; ref: string; secret?: string };
export type CredentialReply = { type: 'result'; id: number; value?: string | null | boolean; failed?: boolean };

type Encryption = Pick<Electron.SafeStorage, 'encryptStringAsync' | 'decryptStringAsync' | 'isAsyncEncryptionAvailable'>;

export function windowsVault(root: string, encryption: Encryption) {
  const directory = join(root, 'credentials');
  return async (call: CredentialCall): Promise<CredentialReply> => {
    try {
      if (!/^v2:[0-9a-f]{24}:[\w-]+$/.test(call.ref) || !await encryption.isAsyncEncryptionAvailable()) {
        throw Error('Credential store unavailable');
      }
      const file = join(directory, createHash('sha256').update(call.ref).digest('hex') + '.enc');
      let value: CredentialReply['value'];
      switch (call.method) {
        case 'get':
        case 'has': {
          let encrypted: Buffer;
          try { encrypted = await readFile(file); } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            return { type: 'result', id: call.id, value: call.method === 'has' ? false : null };
          }
          const decrypted = await encryption.decryptStringAsync(encrypted);
          value = call.method === 'has' ? true : decrypted.result;
          break;
        }
        case 'set': {
          if (!call.secret) throw Error('Empty credential');
          const encrypted = await encryption.encryptStringAsync(call.secret);
          await mkdir(directory, { recursive: true });
          const temp = file + '.' + randomUUID();
          try {
            await writeFile(temp, encrypted, { flag: 'wx', mode: 0o600 });
            await rename(temp, file);
          } finally { await rm(temp, { force: true }); }
          break;
        }
        case 'delete': await rm(file, { force: true }); break;
        default: throw Error('Unknown credential operation');
      }
      return { type: 'result', id: call.id, value };
    } catch { return { type: 'result', id: call.id, failed: true }; }
  };
}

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
