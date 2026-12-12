import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';

const server=createRequire(new URL('../../../server/package.json',import.meta.url));
const {unzipBytes}=server('tsx/cjs/api').require('./src/testing/world-archive.ts',server.resolve('./package.json'));

export async function readInnFixture() {
  const base=new URL('../../../../data/initial/',import.meta.url);
  const manifest=JSON.parse(await readFile(new URL('manifest.json',base),'utf8'));
  const {file}=manifest.worlds.find(world=>world.id==='sr-world-xiaofanguan');
  const files=await unzipBytes(await readFile(new URL('worlds/'+file,base)));
  return {world:JSON.parse(files['world.json']).data,files};
}
