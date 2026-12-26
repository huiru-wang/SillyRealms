import {applyUI} from './ui-selection.js';
import {isDeepStrictEqual} from 'node:util';
import {patchSchema,type Sessions,type Patch} from '../sessions/index.js';
import type {Session} from '@sillyrealms/contracts/session';

export const mainThreadId='main';
type Checks={
  requireAvailable(id:string):void;
  requireText(id:string):{thinkingLevels:readonly string[]};
  defaultModel():string|null;
  changed?(session:Session):void;
};

export function patch(sessions:Pick<Sessions,'update'|'updateUI'|'updatePreference'>,checks:Checks,sessionId:string,raw:Patch) {
  const update=patchSchema.parse(raw);
  if('ui' in update)return sessions.updateUI(sessionId,current=>applyUI(current,update.ui));
  if('observationEnabled' in update)return sessions.updatePreference(sessionId,'observationEnabled',update.observationEnabled);
  if('storyAfterExpanded' in update)return sessions.updatePreference(sessionId,'storyAfterExpanded',update.storyAfterExpanded);
  if('storyRunAsideExpanded' in update)return sessions.updatePreference(sessionId,'storyRunAsideExpanded',update.storyRunAsideExpanded);
  const expect=(same:boolean)=>{if(!same) throw Error('CONFIG_CONFLICT');};
  let changed=false;
  const result=sessions.update(sessionId,old=>{
      const c=old.runtimeConfig;
      const next={...c};
      let title=old.title;
      if('agentId' in update) {
        expect(update.expectedAgentId===c.agentId);
        checks.requireAvailable(update.agentId);
        next.agentId=update.agentId;
      } else if('thinkingLevel' in update) {
        expect(c.apiModelConfigId===update.expectedModelConfigId);
        const levels=checks.requireText(update.expectedModelConfigId).thinkingLevels;
        if(update.thinkingLevel!==null && !levels.includes(update.thinkingLevel)) throw Error('MODEL_CAPABILITY_UNSUPPORTED');
        next.thinkingLevel=update.thinkingLevel;
      } else if('onlyIfModelUnset' in update) {
        if(c.apiModelConfigId!==null) return {};
        next.apiModelConfigId=checks.defaultModel();
        if(next.apiModelConfigId!==null) next.thinkingLevel=null;
      } else if('apiModelConfigId' in update) {
        expect(c.apiModelConfigId===update.expectedModelConfigId);
        checks.requireText(update.apiModelConfigId);
        if(c.apiModelConfigId!==update.apiModelConfigId) next.thinkingLevel=null;
        next.apiModelConfigId=update.apiModelConfigId;
      } else if('fontSize' in update) next.fontSize=update.fontSize;
      else title=update.title;
      changed=title!==old.title||!isDeepStrictEqual(c,next);
      const {agentId,apiModelConfigId,thinkingLevel,fontSize}=next;
      return {agentId,apiModelConfigId,thinkingLevel,fontSize,title};
  });
  if(changed) checks.changed?.(result);
  return result;
}
