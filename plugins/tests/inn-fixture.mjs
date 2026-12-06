import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../apps/server/package.json', import.meta.url));
const { unzipBytes } = require('tsx/cjs/api').require('./src/modules/worlds/test-fixtures.ts', require.resolve('./package.json'));

export async function readInnFixture() {
  const base = new URL('../../data/initial/', import.meta.url);
  const manifest = JSON.parse(await readFile(new URL('manifest.json', base), 'utf8'));
  const { file } = manifest.worlds.find(entry => entry.id === 'sr-world-xiaofanguan');
  const files = await unzipBytes(await readFile(new URL('worlds/' + file, base)));
  return { world: JSON.parse(files['world.json']).data, files };
}
