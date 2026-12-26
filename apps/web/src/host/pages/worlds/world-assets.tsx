import {client} from '../../client/request.js';
import {useEffect,useState,type ImgHTMLAttributes,type ReactNode} from 'react';
import {SRAssetProvider} from '../../../ui/asset-context.js';
import {safeImage,worldAssetBaseUrl} from './resources.js';
export {worldAssetBaseUrl} from './resources.js';
export function useWorldAssetBaseUrl(worldId:string|null|undefined) {return worldAssetBaseUrl(new URL(client.api).origin,worldId);}
export function WorldAssetsProvider({worldId,children}:{worldId:string;children:ReactNode}) {
 return <SRAssetProvider baseUrl={useWorldAssetBaseUrl(worldId)}>{children}</SRAssetProvider>;
}
export function WorldAssetImage({worldId,source,...props}:{worldId?:string|null|undefined;source?:string|null|undefined}&Omit<ImgHTMLAttributes<HTMLImageElement>,'src'>) {
 const src=safeImage(source,useWorldAssetBaseUrl(worldId)),[failed,setFailed]=useState(false);
 useEffect(()=>setFailed(false),[src]);
 return src&&!failed?<img {...props} src={src} onError={()=>setFailed(true)}/>:null;
}
