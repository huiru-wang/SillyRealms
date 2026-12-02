import { fileURLToPath } from 'node:url';
import { bundleRuntime } from '../../../scripts/bundle-runtime.mjs';

await bundleRuntime({
  content: fileURLToPath(new URL('../build/content', import.meta.url)),
  entry: fileURLToPath(new URL('../runtime/service.ts', import.meta.url)),
  target: 'android',
});
