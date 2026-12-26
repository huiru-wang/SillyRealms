import {worldProviderId} from '@sillyrealms/contracts/session-events';
import {useEffect,useRef,useState} from 'react';
import type {ComponentSource} from '@sillyrealms/contracts/stage';
import {ErrorNotice} from '../../ui/app/ui.js';
import {segment,type PageProps} from '../client/index.js';
import {pluginPath} from '../client/plugins.js';
import {mount} from './channel.js';
type Props=Pick<PageProps,'client'|'deployment'|'surface'>&{id:string;component?:string;catalog?:readonly {id:string;path:string}[]};
export function PackageView({id,component,catalog,client,deployment,surface}:Props){
  const frame=useRef<HTMLIFrameElement>(null);
  const [height,size]=useState(1);
  const [error,fail]=useState('');
  useEffect(()=>{
    const life=new AbortController(),{signal}=life;
    fail('');
    const bridge=mount(frame.current!,deployment,client,life,{fail:e=>fail(e.message),resize:h=>size(Math.max(1,Math.ceil(h)))});
    async function load(){
      const scope=crypto.randomUUID();
      if(component){
        const sources=await client.call<ComponentSource[]>('/worlds/'+segment(id)+'/ui/component-sources?id='+segment(component),'GET',undefined,{signal});
        const binding={scope,ownerId:id,ownerKind:'world' as const,providerId:worldProviderId};
        const first=sources[0]!;
        bridge.init({...surface,kind:'introduction',entry:component,files:[{...binding,...first}],
          catalog:catalog?.map(c=>({id:c.id,path:c.path.replace('sr-asset://','')}))??[first]},[binding]);
      }else{
        const {entry,items}=await client.call<{entry:string;items:{id:string;component:string}[]}>(pluginPath(id)+'/setting','GET',undefined,{signal});
        const binding={scope,ownerId:id,ownerKind:'plugin' as const,providerId:id};
        const files=Object.fromEntries(items.map(item=>[item.id,item.component]));
        bridge.init({...surface,kind:'settings',entry,files:[{...binding,id:entry,path:entry,files,flat:true}]},[binding]);
      }
    }
    void load().catch(e=>{if(!signal.aborted)fail(e.message);});
    return ()=>life.abort();
  },[id,component,catalog,client,deployment,surface]);
  return <>{error&&<ErrorNotice message={error}/>}<iframe ref={frame} key={id+component} className="package-view" style={{height}} sandbox="allow-same-origin allow-scripts"
    title={component?'作品介绍':'插件设置'} referrerPolicy="origin"/></>;
}
