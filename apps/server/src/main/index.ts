import type {CredentialStore} from '../infra/credentials.js';
import {compose} from './compose.js';
export {MacKeychainStore,type CredentialStore} from '../infra/credentials.js';
export interface Launch {
  dataRoot:string;
  distributionRoot:string;
  credentials:CredentialStore;
  webOrigin:string;
  stageOrigin:string;
  canAccessSession?:(id:string,request:Request)=>Promise<boolean>;
}
export interface Running {ready():void;fetch(request:Request):Promise<Response>;close():Promise<void>}
export function start(options:Launch):Promise<Running>{return compose(options);}
export {startEmbedded} from './embedded.js';
export {remoteVault} from './vault.js';
