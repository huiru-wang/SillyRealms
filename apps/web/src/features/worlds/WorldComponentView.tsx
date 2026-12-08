import {useCallback, useRef} from 'react';
import {ComponentFrame} from '../../frame/ComponentFrame';
import type {WorldInfo} from '../../../../../packages/sr-sdk/src/stage/context';
import {worldAssetBaseUrl} from '../../world-assets';
import type {PreviewModules} from './preview-cache';

type Props = {
  worldInfo: WorldInfo; worldId: string; entry: string; title: string; active: boolean; dialog?: boolean;
  deployment: () => Promise<unknown>;
  load: (refresh:boolean,signal:AbortSignal) => Promise<PreviewModules>;
};
export function WorldComponentView({worldInfo,worldId,entry,title,active,dialog,deployment,load}: Props) {
  const info = useRef(worldInfo);
  info.current = worldInfo;
  const prepare = useCallback(async (signal: AbortSignal, refresh: boolean) => ({
    kind:'component' as const, entry, modules:await load(refresh,signal), world:info.current,
    assetBaseUrl:worldAssetBaseUrl(location.origin,worldId),
  }),[entry,load,worldId]);
  return <ComponentFrame {...{deployment,prepare,worldId,entry,title,active,dialog}}/>;
}
