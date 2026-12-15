import { createWriteStream, lstatSync, renameSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeStream } from 'node:stream/web';
import { ASSET_WRITE_LIMIT, validatePackagePath } from '@sillyrealms/sdk/assets';
import { AppError } from './errors.js';

export type AssetBody = Uint8Array | ReadableStream<Uint8Array>;

export type AssetBatch = {files: readonly {name: string; bytes: Uint8Array}[]};
export type AssetPayload = AssetBody | AssetBatch;

async function ensureDirectory(path: string) {
  try { await mkdir(path, {mode: 0o700}); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const stat = await lstat(path);
  if (!stat.isDirectory()) throw new AppError(stat.isSymbolicLink() ? 'INVALID_REQUEST' : 'RESOURCE_CONFLICT');
}

// Each batch has a private wrapper directory. Only a dead process's wrappers may be reclaimed.
export async function cleanAbandonedAssetBatches(dataRoot: string) {
  const staging = join(dataRoot, 'staging');
  const stat = await lstat(staging).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  });
  if (!stat?.isDirectory()) return;
  for (const entry of await readdir(staging, {withFileTypes:true})) {
    const match = /^asset-batch-([1-9]\d*)-[a-zA-Z0-9]{6}$/.exec(entry.name);
    if (!entry.isDirectory() || !match) continue;
    try { process.kill(Number(match[1]), 0); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH')
        await cleanBatchWrapper(join(staging, entry.name));
    }
  }
}

function cleanBatchWrapper(wrapper: string) {
  return rm(wrapper, {recursive:true, force:true}).catch(error => {
    console.warn('ASSET_BATCH_CLEANUP_FAILED', {wrapper, error});
  });
}

async function stageBatch(staging: string, batch: AssetBatch, signal: AbortSignal | undefined,
  publish: (directory: string) => Promise<boolean>) {
  const wrapper = await mkdtemp(join(staging, 'asset-batch-' + process.pid + '-'));
  const directory = join(wrapper, 'files');
  try {
    await mkdir(directory, {mode:0o700});
    for (const {name, bytes} of batch.files) {
      signal?.throwIfAborted();
      if (validatePackagePath(name).includes('/')) throw new AppError('INVALID_REQUEST');
      await writeFile(join(directory, name), bytes, {flag:'wx', mode:0o600, signal});
    }
    signal?.throwIfAborted();
    return await publish(directory);
  } finally {
    // Cleanup is independent of the rename commit and its outcome.
    await cleanBatchWrapper(wrapper);
  }
}

/** Keep unpublished uploads outside every public tree, on the workspace volume. */
export async function stageAsset(dataRoot: string, body: AssetPayload, signal: AbortSignal | undefined,
  publish: (file: string) => Promise<boolean>) {
  signal?.throwIfAborted();
  if (body instanceof Uint8Array && body.byteLength > ASSET_WRITE_LIMIT) throw new AppError('PAYLOAD_TOO_LARGE');
  const staging = join(await realpath(dataRoot), 'staging');
  await ensureDirectory(staging);
  if ('files' in body) return stageBatch(staging, body, signal, publish);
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
  if (existing && lstatSync(file).isDirectory()) throw new AppError('RESOURCE_CONFLICT');
  if (existing && !existing.isFile()) throw new AppError(existing.isSymbolicLink() ? 'INVALID_REQUEST' : 'RESOURCE_CONFLICT');
  renameSync(file, target);
  return !existing;
}
