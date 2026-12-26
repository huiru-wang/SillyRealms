import {Component,useLayoutEffect,useState,type ReactNode} from 'react';
import {OwnerContext} from '@sillyrealms/sdk/runtime';
import type {Loaded} from './loader.js';
export class Boundary extends Component<{children:ReactNode;fallback?:ReactNode;failed?:(error:Error)=>void}>{
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  componentDidCatch(error:Error){console.error('RENDER_FAILED',error);this.props.failed?.(error);}
  render(){return this.state.failed?this.props.fallback??null:this.props.children;}
}
export function Bound({loaded,props}:{loaded:Loaded;props?:Record<string,unknown>}){
  const [controller]=useState(()=>new AbortController());
  const {source,component:View}=loaded;
  const [owner]=useState(()=>Object.freeze({ownerId:source.ownerId,ownerKind:source.ownerKind,
    providerId:source.providerId,scope:source.scope,signal:controller.signal}));
  useLayoutEffect(()=>()=>controller.abort(),[controller]);
  return <OwnerContext.Provider value={owner}><View {...props}/></OwnerContext.Provider>;
}
