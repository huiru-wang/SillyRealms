import {createContext, useCallback, useContext, useEffect, useMemo, type ReactNode} from 'react';
import {ComponentFrame} from '../../frame/ComponentFrame';
import {api} from '../../api';
import {worldAssetBaseUrl} from './resources';
import {createPreviewSourceCache} from './preview-cache';

type Binding = {worldId: string; deployment: () => Promise<unknown>};
const Context = createContext<Binding|null>(null);

export function WorldFrameProvider({worldId, children}: {worldId:string; children:ReactNode}) {
  const cache = useMemo(() => createPreviewSourceCache(signal => api('v1/runtime/config',{signal})),[worldId]);
  useEffect(() => () => cache.dispose(),[cache]);
  const value = useMemo(() => ({worldId,deployment:() => cache.read()}),[worldId,cache]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useWorldFrame() {
  const binding = useContext(Context);
  if (!binding) throw Error('WORLD_UNAVAILABLE');
  return binding;
}
export function WorldDocument({content,title}: {content:string; title:string}) {
  const {worldId,deployment} = useWorldFrame();
  const prepare = useCallback(async () => ({
    kind:'document' as const, content, showStyleWarning:false, assetBaseUrl:worldAssetBaseUrl(location.origin,worldId),
  }),[worldId,content]);
  return <ComponentFrame {...{title,worldId,deployment,prepare}}/>;
}
