import type {Locale,Surface} from '@sillyrealms/contracts/frame';
import type {Deployment} from '@sillyrealms/contracts/deployment';
import {query,segment,type Client} from '../transport/http.js';
export type Prefs={defaultAgentId:string;defaultApiModelConfigId:string|null;
  coverMosaicDensity:number;locale:Locale;proxyUrl:string|null};
export type PageProps={client:Client;deployment:Deployment;surface:Surface};
export {segment,query,type Client};
