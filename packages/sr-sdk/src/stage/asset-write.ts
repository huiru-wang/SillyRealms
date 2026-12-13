import {useLayoutEffect, useMemo} from 'react';
import {ASSET_WRITE_LIMIT, validatePackagePath} from '../asset-url.ts';
import type {Command} from '../stage-contract.ts';

export type AssetWriter = { write(relativePath: string, file: Blob): Promise<string> };

/** The frame loader binds this hook to the importing component. */
export function useSRAssets(): AssetWriter {
  throw Error('API_NOT_ALLOWED');
}

export function useBoundAssets(command: Command, scope?: string): AssetWriter {
  const lifetime = useMemo(() => ({current: null as AbortController | null}), [command, scope]);
  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, [lifetime]);
  return useMemo(() => ({
    async write(relativePath: string, file: Blob) {
      if (!scope || !lifetime.current || lifetime.current.signal.aborted) throw Error('API_NOT_ALLOWED');
      validatePackagePath(relativePath);
      if (!(file instanceof Blob)) throw Error('INVALID_REQUEST');
      if (file.size > ASSET_WRITE_LIMIT) throw Error('PAYLOAD_TOO_LARGE');
      return command<string>('assets.write', {scope, relativePath, file}, lifetime.current.signal);
    },
  }), [command, scope, lifetime]);
}
