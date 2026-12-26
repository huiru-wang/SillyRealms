import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const lock = JSON.parse(await readFile(new URL('../runtime.lock.json', import.meta.url)));
const explicit = process.env.SR_ANDROID_NODE_HOME;
const sdk = explicit ? resolve(explicit) : fileURLToPath(new URL('../build/node-sdk', import.meta.url));
async function hash(path) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest('hex');
}
async function verify(dir) {
  await access(join(dir, 'include/node/node.h'));
  if (await hash(join(dir, 'bin/arm64-v8a/libnode.so')) !== lock.arm64LibSha256) {
    throw Error('Android arm64 libnode.so differs from runtime.lock.json: ' + dir);
  }
}
try {
  await verify(sdk);
} catch (error) {
  if (explicit || error.code !== 'ENOENT') throw error;
  await mkdir(dirname(sdk), {recursive: true});
  const work = await mkdtemp(join(dirname(sdk), 'node-sdk-'));
  try {
    const zip = join(work, 'sdk.zip');
    execFileSync('curl', ['--fail', '--location', '--retry', '3', '--output', zip, lock.url], {stdio: 'inherit'});
    if (await hash(zip) !== lock.sha256) throw Error('Android Node SDK checksum mismatch');
    execFileSync('unzip', ['-q', zip, 'include/*', 'bin/arm64-v8a/*', '-d', join(work, 'sdk')]);
    await verify(join(work, 'sdk'));
    await rename(join(work, 'sdk'), sdk);
  } finally { await rm(work, {recursive: true, force: true}); }
}
