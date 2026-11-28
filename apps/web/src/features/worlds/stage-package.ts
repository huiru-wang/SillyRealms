import { stageExports, stagePackage } from '@sillyrealms/ui-compiler/stage-package';
import type { CompiledComponents, ComponentSource } from '@sillyrealms/ui-compiler';
import { api } from '../../api';
import { createPreviewCompiler } from './preview-compilation-cache';

const compilePackage = createPreviewCompiler(async sources =>
  (await import('@sillyrealms/ui-compiler')).compileComponents(sources));

export async function loadStagePackage(signal?: AbortSignal): Promise<CompiledComponents> {
  const { items } = await api<{ items: ComponentSource[] }>('v1/components/' + stagePackage, { signal });
  if (!Array.isArray(items) || items.length !== stageExports.length ||
      !stageExports.every(id => items.some(item => item?.id === id && typeof item.component === 'string'))) {
    throw Error('INVALID_STAGE_PACKAGE');
  }
  const compiled = await compilePackage(stagePackage, items);
  signal?.throwIfAborted();
  function qualify(entries: Record<string, string>) {
    return Object.fromEntries(Object.entries(entries).map(([id, value]) => [stagePackage + '/' + id, value]));
  }
  return { code: qualify(compiled.code), errors: qualify(compiled.errors) };
}

export function withStagePackage(work: CompiledComponents, library: CompiledComponents): CompiledComponents {
  return { code: { ...work.code, ...library.code }, errors: { ...work.errors, ...library.errors } };
}
