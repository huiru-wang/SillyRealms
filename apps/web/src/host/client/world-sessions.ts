import {world,type Group} from './world.js';
import {client} from './request.js';
export type WorldSessionGroup=Group;
export const worldSessionsPath='/world-sessions';
export const deleteSession=(id:string)=>world(client).delete(id);
export const renameWorldSession=(id:string,{title}:{title:string})=>world(client).rename(id,title);
