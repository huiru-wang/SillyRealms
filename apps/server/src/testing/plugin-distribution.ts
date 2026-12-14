import { ZipFile } from 'yazl';
import type { Readable } from 'node:stream';
import { loadInitialData } from '../infrastructure/initial-data/catalog.js';

export const fixtureOfficialId = 'example/builtin';

export async function zipPluginFiles(files: Record<string, string>) {
  const zip = new ZipFile();
  for (const [name, value] of Object.entries(files)) zip.addBuffer(Buffer.from(value), name, {mtime:new Date('2024-01-01T00:00:00Z')});
  zip.end();
  const chunks: Buffer[] = [];
  for await (const chunk of zip.outputStream as Readable) chunks.push(chunk);
  return new Uint8Array(Buffer.concat(chunks));
}

export function testPluginDistribution() {
  const id = fixtureOfficialId, version = '1.0.0';
  return {...loadInitialData(), plugins:[{id, version, file:'builtin.zip', official:true, readBytes:() => zipPluginFiles({
    'manifest.json': JSON.stringify({specVersion:4, id, version, name:'Bundled panel', ui:{components:[{id:'Panel',path:'sr-asset://components/Panel.tsx'}]}}),
    'components/Panel.tsx':'export default function Panel(){return null}',
  })}]};
}
