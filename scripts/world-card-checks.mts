import { worldNpmAsset } from '../packages/sr-ui-compiler/src/stage-package.js';
import { build } from 'esbuild';
import { realpath } from 'node:fs/promises';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import type { WorldSourceInspection } from '../apps/server/src/modules/worlds/service.js';
// This pure compiler entry never loads browser WASM or executes author components.
import { inspectModule, moduleGraph, npmSpecifier, externalModules } from '../packages/sr-ui-compiler/src/modules.js';

export class WorldCardToolError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export function checkWorldComponents(inspection: WorldSourceInspection): Set<string> {
  const npm = new Set<string>();
  const ids = new Set(inspection.components.map(component => component.id));
  for (const source of inspection.components) {
    try { inspectModule(source.component, ids, npm); }
    catch (error) {
      throw new WorldCardToolError('INVALID_WORLD_COMPONENT', source.id + ': ' + (error instanceof Error ? error.message : String(error)));
    }
  }
  try { moduleGraph(inspection.components, npm); }
  catch (error) { throw new WorldCardToolError('INVALID_WORLD_COMPONENT', error instanceof Error ? error.message : String(error)); }
  if (npm.size && inspection.format !== 'directory' && !inspection.packageFiles.includes(worldNpmAsset)) {
    throw new WorldCardToolError('INVALID_WORLD_COMPONENT', 'npm 导入需要使用 world:pack 生成的世界 ZIP');
  }
  return npm;
}

export async function buildWorldNpm(source: string, inspection: WorldSourceInspection) {
  const imports = [...checkWorldComponents(inspection)].sort();
  if (!imports.length || inspection.format !== 'directory') return;
  if (inspection.packageFiles.includes(worldNpmAsset)) throw new WorldCardToolError('INVALID_WORLD_COMPONENT', '打包生成的文件路径已被占用：' + worldNpmAsset);
  const declarations = imports.map((name, index) =>
    `import * as module${index} from ${JSON.stringify(npmSpecifier(name))};`
  );
  const entries = imports.map((name, index) => `[${JSON.stringify(name)}, module${index}]`);
  const contents = [...declarations, `export default new Map([${entries.join(', ')}]);`].join('\n');
  try {
    const result = await build({
      stdin: { contents, resolveDir: source },
      platform: 'browser', format: 'cjs', target: 'es2022',
      bundle: true, minify: true, write: false, logLevel: 'silent',
      plugins: [{
        name: 'sr-runtime',
        setup(builder) {
          builder.onResolve({filter: /.*/}, ({path}) =>
            externalModules.has(path) ? {path, external: true} : undefined
          );
        },
      }],
    });
    if (result.outputFiles.length !== 1) throw new Error('依赖需要额外的构建产物');
    return {path: worldNpmAsset, bytes: result.outputFiles[0]!.contents};
  } catch (error) {
    throw new WorldCardToolError('INVALID_WORLD_COMPONENT', '构建浏览器 npm 依赖失败：' + (error instanceof Error ? error.message : String(error)));
  }
}

// Resolve the nearest existing parent so directory aliases cannot write into package roots.
export async function resolvedOutputPath(output: string): Promise<string> {
  let directory = dirname(output);
  const suffix = [basename(output)];
  while (true) {
    try { return resolve(await realpath(directory), ...suffix); }
    catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      const parent = dirname(directory);
      if (parent === directory) throw error;
      suffix.unshift(basename(directory));
      directory = parent;
    }
  }
}

export async function assertOutsidePackage(source: string, output: string): Promise<void> {
  const inside = relative(await realpath(source), await resolvedOutputPath(output));
  if (inside === 'world.json' || ['assets', 'components'].some(root => inside === root || inside.startsWith(root + sep))) {
    throw new WorldCardToolError('INVALID_OUTPUT', '输出不能覆盖 world.json 或放在源码的 assets/、components/ 中');
  }
}
