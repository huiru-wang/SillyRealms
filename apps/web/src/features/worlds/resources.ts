import {resolveAssetUrl} from '../../../../../packages/sr-sdk/src/resource-url.ts';

export function worldAssetBaseUrl(origin:string|null|undefined,worldId:string|null|undefined):string|null {
 return origin&&worldId?new URL('/api/v1/assets/worlds/'+encodeURIComponent(worldId)+'/',origin).href:null;
}
export function safeImage(value:string|null|undefined,assetBaseUrl?:string|null):string|undefined {
 if(!value)return undefined;
 if(/^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i.test(value))return value;
 try{return resolveAssetUrl(value,assetBaseUrl,globalThis.location?.origin)??undefined;}catch{return undefined;}
}
