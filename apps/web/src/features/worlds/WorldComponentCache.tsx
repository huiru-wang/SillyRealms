import {requestWorldDetail} from './api/worlds';
import {ApiError} from '../../api';
import {useWorldFrame} from './WorldDocument';
import {worldInfo} from './stage-world';
import {useCallback,useEffect,useState} from 'react';
import {readComponentCatalog} from './stage-package';
import {WorldComponentView} from './WorldComponentView';
import {loadComponents,readWorldSources} from './compile-world-components';
import {createPreviewSourceCache,previewContentIdentity,retainPreview,type PreviewEntry} from './preview-cache';
import type {WorldDetail} from './api/worlds';


type Props={world:WorldDetail;onSaved:(world:WorldDetail)=>void;active:PreviewEntry|null};

export function WorldComponentCache(props:Props) {
  // Management revisions and freshly decoded arrays do not change author source.
  const identity=previewContentIdentity(props.world);
  return <PreviewPool key={identity} {...props}/>;
}

function PreviewPool({world,active,onSaved}:Props) {
  const [entries,setEntries]=useState<readonly PreviewEntry[]>([]);
  const retained=retainPreview(entries,active);
  if(retained!==entries)setEntries(retained);
  const [source]=useState(()=>createPreviewSourceCache(async signal=>{
    try { return await readWorldSources(world,signal); }
    catch(error) {
      if(error instanceof ApiError && ['WORLD_CONTENT_CHANGED','WORLD_REVISION_CONFLICT'].includes(error.errorCode)) {
        const {item}=await requestWorldDetail('v1/worlds/'+encodeURIComponent(world.id),{signal});
        if (!signal.aborted && item.contentKey!==world.contentKey) onSaved(item);
      }
      throw error;
    }
  }));
  const [catalog]=useState(()=>createPreviewSourceCache(readComponentCatalog));
  const {deployment} = useWorldFrame();
  useEffect(()=>()=>{source.dispose();catalog.dispose();},[source,catalog]);
  return <>{retained.map(item=>{
    const visible=item.id===active?.id;
    return <div className="sr-tab-panel" key={JSON.stringify([item.id,item.entry])} hidden={!visible} inert={!visible} data-world-preview={item.id}>
      <Preview world={world} item={item} active={visible} source={source.read} catalog={catalog.read} deployment={deployment}/>
    </div>;
  })}</>;
}

function Preview({world,item,active,source,deployment,catalog}:{world:WorldDetail;item:PreviewEntry;active:boolean;
  source:(refresh?:boolean)=>ReturnType<typeof readWorldSources>;deployment:()=>Promise<unknown>;catalog:(refresh?:boolean)=>ReturnType<typeof readComponentCatalog>}) {
  const [content] = useState(world);
  const load = useCallback(async(refresh:boolean,signal:AbortSignal)=>loadComponents({kind:'preview',world:content,entries:[item.entry],source:await source(refresh),readCatalog:()=>catalog(refresh)},signal),[content,item.entry,source,catalog]);
  return <WorldComponentView deployment={deployment} worldInfo={worldInfo(world)} worldId={world.id} entry={item.entry} title={item.title} active={active} dialog={item.surface === 'dialog'} load={load}/>;
}
