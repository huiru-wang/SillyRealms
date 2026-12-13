import { createWriteStream, lstatSync, renameSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeStream } from 'node:stream/web';
import { ASSET_WRITE_LIMIT } from '@sillyrealms/sdk/assets';
import { AppError } from './errors.js';

export type AssetBody = Uint8Array | ReadableStream<Uint8Array>;

async function ensureDirectory(path: string) {
  try { await mkdir(path, {mode: 0o700}); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const stat = await lstat(path);
  if (!stat.isDirectory()) throw new AppError(stat.isSymbolicLink() ? 'INVALID_REQUEST' : 'RESOURCE_CONFLICT');
}

/** Keep unpublished uploads outside every public tree, on the workspace volume. */
export async function stageAsset(dataRoot: string, body: AssetBody, signal: AbortSignal | undefined,
  publish: (file: string) => Promise<boolean>) {
  signal?.throwIfAborted();
  if (body instanceof Uint8Array && body.byteLength > ASSET_WRITE_LIMIT) throw new AppError('PAYLOAD_TOO_LARGE');
  const staging = join(await realpath(dataRoot), 'staging');
  await ensureDirectory(staging);
  const directory = await mkdtemp(join(staging, 'asset-'));
  const file = join(directory, 'upload');
  try {
    let received = 0;
    const limit = new Transform({transform(chunk: Buffer, _encoding, next) {
      received += chunk.byteLength;
      next(received > ASSET_WRITE_LIMIT ? new AppError('PAYLOAD_TOO_LARGE') : null, chunk);
    }});
    const source = body instanceof Uint8Array ? Readable.from([body]) : Readable.fromWeb(body as NodeStream<Uint8Array>);
    await pipeline(source, limit, createWriteStream(file, {flags:'wx', mode:0o600}), {signal});
    signal?.throwIfAborted();
    return await publish(file);
  } finally {
    await rm(directory, {recursive:true, force:true});
  }
}

export async function publishAsset(file: string, root: string, parts: string[], check: () => void,
  resolveName?: (directory: string, name: string) => Promise<string | undefined>) {
  let directory = await realpath(root);
  check();
  for (const part of parts.slice(0,-1)) {
    const name = await resolveName?.(directory, part) ?? part;
    directory = join(directory, name);
    await ensureDirectory(directory);
  }
  const leaf = parts.at(-1)!;
  const target = join(directory, await resolveName?.(directory, leaf) ?? leaf);
  if (await realpath(dirname(target)) !== directory) throw new AppError('INVALID_REQUEST');
  // Classify and replace within one turn so simultaneous writers report creation only once.
  check();
  const existing = lstatSync(target, {throwIfNoEntry:false});
  if (existing && !existing.isFile()) throw new AppError(existing.isSymbolicLink() ? 'INVALID_REQUEST' : 'RESOURCE_CONFLICT');
  renameSync(file, target);
  return !existing;
}
