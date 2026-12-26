import {useState} from 'react';
import {PackageView} from '../../stage/index.js';
import {useSurface} from '../../controls/appearance/index.js';
import {retainPreview,type PreviewEntry} from './preview-cache.js';
import type {WorldDetail} from './api/worlds.js';

export function WorldComponentCache({world,active}:{world:WorldDetail;active:PreviewEntry|null}){
  const [entries,set]=useState<readonly PreviewEntry[]>([]);
  const retained=retainPreview(entries,active);
  if(entries!==retained)set(retained);
  const surface=useSurface();
  return retained.map(item=>{
    const hidden=item.id!==active?.id;
    return <div className="sr-tab-panel" key={item.id+item.entry} hidden={hidden} inert={hidden} data-world-preview={item.id}>
      <PackageView {...surface} id={world.id} component={item.entry} {...world.ui?.components&&{catalog:world.ui.components}}/>
    </div>;
  });
}
