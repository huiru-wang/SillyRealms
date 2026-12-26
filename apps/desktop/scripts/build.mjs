import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import {buildSpeech} from './build-speech.mjs';
import {execFileSync} from 'node:child_process';

const desktop = fileURLToPath(new URL('../', import.meta.url));
const app = join(desktop, 'dist/app');
await rm(app, { recursive: true, force: true });
await mkdir(app, { recursive: true });
execFileSync(process.execPath,[fileURLToPath(new URL('../../../tools/release/bundle-runtime.mjs',import.meta.url)),'desktop'],{stdio:'inherit'});
await build({ bundle: true, platform: 'node', target: 'node24', entryPoints: [join(desktop, 'src/main.ts')],
  format: 'cjs', external: ['electron'], outfile: join(app, 'main.cjs') });
const metadata = JSON.parse(await readFile(join(desktop, 'package.json'), 'utf8'));
await writeFile(join(app, 'package.json'), JSON.stringify({ name: 'sillyrealms-desktop',
  productName: 'SillyRealms', version: metadata.version, license: metadata.license, description: metadata.description, author: 'SillyRealms', main: 'main.cjs' }));

await copyFile(join(desktop,'LICENSE'),join(app,'LICENSE'));
await copyFile(join(desktop,'src/speech-preload.cjs'),join(app,'speech-preload.cjs'));
await buildSpeech(desktop,join(desktop,'dist/content/speech'));
