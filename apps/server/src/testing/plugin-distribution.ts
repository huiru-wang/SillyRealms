import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadInitialData } from '../infrastructure/initial-data/catalog.js';

export const fixtureOfficialId = 'example/builtin';

export function testPluginDistribution(workspace: string) {
  const root = join(workspace, 'distribution');
  const directory = join(root, fixtureOfficialId, 'ui/components');
  mkdirSync(directory, {recursive:true});
  writeFileSync(join(root, fixtureOfficialId, 'manifest.json'), JSON.stringify({
    specVersion:1, id:fixtureOfficialId, version:'1.0.0', name:'Bundled panel', ui:{components:['Panel.tsx']},
  }));
  writeFileSync(join(directory, 'Panel.tsx'), 'export default function Panel(){return null}');
  return {...loadInitialData(), plugins:{root, entries:[{id:fixtureOfficialId,official:true}]}};
}
