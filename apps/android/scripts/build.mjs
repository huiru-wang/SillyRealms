import { fileURLToPath } from 'node:url';
import {execFileSync} from 'node:child_process';

execFileSync(process.execPath,[fileURLToPath(new URL('../../../tools/release/bundle-runtime.mjs',import.meta.url)),'android'],{stdio:'inherit'});
