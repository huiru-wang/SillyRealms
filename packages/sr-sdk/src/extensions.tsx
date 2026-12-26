import type {ReactNode} from 'react';
import {useRuntime,useOwner} from './runtime.js';

export function Component({component,props,fallback}:{component:string;props?:Record<string,unknown>;fallback?:ReactNode}){
  const runtime=useRuntime(),owner=useOwner();
  return runtime.mount?.({providerId:owner.providerId,id:component,props,fallback})??fallback;
}
