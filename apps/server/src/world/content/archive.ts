import { constants, createWriteStream } from 'node:fs';
import { mkdir, open, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { ZipFile } from 'yazl';
import {unpack} from '../../infra/files/zip.js';
import {WorldError} from './error.js';
import { parseCardBytes } from './card.js';
import type { WorldCard } from './validation.js';
import { readableReason, validateAssets } from './assets.js';
import { resolvePackagePath, type ImportFileStage, type PackageFile } from './files.js';

export async function readImportPackage(stage: ImportFileStage,signal?:AbortSignal): Promise<WorldCard> {
  const source = join(stage.root, 'source', 'original.' + stage.format);
  if (stage.format === 'json') {
    const card = parseCardBytes(await readFile(source));
    await validateAssets(card, null);
    return card;
  }
  const root = join(stage.root, 'package');
  try {
    await unpack(source,root,'world.json',(path,dir)=>path==='world.json'||path.startsWith('assets/')||
      path.startsWith('components/')||dir&&['assets','components'].includes(path),signal);
    const manifest = await resolvePackagePath(root, 'world.json');
    const card = parseCardBytes(await readFile(manifest.path));
    await validateAssets(card, path => resolvePackagePath(root, path));
    return card;
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof WorldError) throw error;
    throw new WorldError('INVALID_WORLD_PACKAGE', readableReason(error));
  }
}

/** Shared by runtime exports and offline authoring; all output is staged before delivery. */
export async function writeWorldPackageArchive(
  stage: string, names: readonly string[], card: WorldCard,
  resolveFile: (name: string) => Promise<PackageFile>,
): Promise<string> {
  for(const name of names){
    const file=await resolveFile(name);
    const copy=join(stage,'package',...name.split('/'));
    await mkdir(dirname(copy),{recursive:true,mode:0o700});
    const input=await open(file.path,constants.O_RDONLY|constants.O_NOFOLLOW);
    try {
      const current=await input.stat();
      if(!current.isFile()||current.dev!==file.stat.dev||current.ino!==file.stat.ino)throw new Error('资源文件在导出期间发生变化，请重试');
      await pipeline(input.createReadStream({autoClose:false}),createWriteStream(copy,{flags:'wx',mode:0o600}));
    }finally {await input.close();}
  }
  const path=join(stage,'world.zip'),zip=new ZipFile();
  const manifest=Buffer.from(JSON.stringify(card)+'\n','utf8');
  const mtime=new Date('2000-01-01T00:00:00Z');
  zip.addBuffer(manifest,'world.json',{mtime});
  for(const name of names)zip.addFile(join(stage,'package',...name.split('/')),name,{
    mtime,compress:!/\.(?:webp|avif|png|jpe?g|gif|mp[34]|ogg|webm|woff2?|zip)$/i.test(name),
  });
  const output=createWriteStream(path,{flags:'wx',mode:0o600});
  zip.on('error',(error:Error)=>output.destroy(error));
  const writing=pipeline(zip.outputStream,output);
  zip.end();
  await writing;
  return path;
}
