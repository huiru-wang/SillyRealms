import {worldProviderId} from '@sillyrealms/contracts/session-events';
import {useEffect,useMemo,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {SR,type StoryAfterProps,type StoryRunAsideProps} from '@sillyrealms/sdk';
import type {StoryExpansion} from '@sillyrealms/contracts/session';
import type {FrameRequest,StageUpdate,SidebarLayout} from '@sillyrealms/contracts/frame';
import {applicable,orderedRules,ruleLimit,keyOf,localize,type StageSlot,type BoundRule} from '@sillyrealms/contracts/stage';
import {Composer} from './composer.js';
import {Dynamic,FeedbackContext} from './extensions.js';
import type {State} from './state.js';
import {Body} from './messages.js';
import {MessageMatcher} from './message-matcher.js';
import {Sidebars,type Item} from './sidebars.js';
import {StoryRunAsideScope,StoryRunAside,type StoryRunAsideItem} from './story-run-aside.js';
import {StoryAfterScope,StoryAfter,type StoryAfterItem} from './story-after.js';
import {Locator} from './locator.js';

function useRules(rows:BoundRule[],role:'user'|'assistant',stage:StageUpdate){
  const rules=applicable(rows,role);
  const keys=JSON.stringify(rules.map(r=>[r.providerId,r.id,stage.view.ui[r.providerId]?.version]));
  return useMemo(()=>rules,[keys]);
}
type Props={state:State;stage:StageUpdate;send:(request:FrameRequest)=>void;layouts:SidebarLayout[];storyExpansion:StoryExpansion;storyAfterSelection:string;storyRunAsideSelection:string};
export function Layout({state,stage,send,layouts,storyExpansion,storyAfterSelection,storyRunAsideSelection}:Props){
  const {view}=stage,{ui,runtimeConfig}=view;
  const {t,i18n}=useTranslation('stage');
  const [matcher]=useState(()=>new MessageMatcher());
  useEffect(()=>()=>matcher.close(),[matcher]);
  const rows=orderedRules(ui,runtimeConfig.ui.messageRules);
  const rules={user:useRules(rows,'user',stage),assistant:useRules(rows,'assistant',stage)};
  const enabled=new Set(runtimeConfig.ui.components.filter(r=>r.enabled).map(keyOf));
  const groups=new Map<StageSlot,Item[]>();
  const storyAfter:StoryAfterItem[]=[],storyAside:StoryRunAsideItem[]=[];
  for(const [providerId,d] of Object.entries(ui)){
    if(!d)continue;
    for(const s of d.slots){
      const key=keyOf({providerId,id:s.id});
      if(!enabled.has(key))continue;
      const version=d.version,name=localize(s.name,i18n.language);
      const contribution={kind:'slot' as const,id:s.id,providerId,version};
      const content=(props?:StoryAfterProps|StoryRunAsideProps)=><div key={JSON.stringify([view.sessionId,key,version])} data-sr-contribution={key}>
        <Dynamic id={s.component} providerId={providerId} contribution={contribution} props={props}/>
      </div>;
      if(s.slot==='story.after'||s.slot==='story.run.aside'){
        const list=s.slot==='story.after'?storyAfter:storyAside;
        list.push({key,name,render:content,target:{providerId,id:s.id,version},source:d.name});
        continue;
      }
      const items=groups.get(s.slot)??[];
      items.push({key,name,content:content()});
      groups.set(s.slot,items);
    }
  }
  const group=(slot:StageSlot)=>groups.get(slot)??[];
  const render=(slot:StageSlot)=>group(slot).map(i=>i.content);
  const world=ui[worldProviderId],worldId=world?.kind==='world'?world.viewData?.id:null;
  return <FeedbackContext.Provider value={send}><div className="frame-shell" style={{'--sr-story-font-size':runtimeConfig.fontSize+'px'} as React.CSSProperties}>
    <div className="stage-body"><main className="stage-main">
      <div className="frame-content" data-sr-stage="">
        {world?.kind==='world'&&world.style&&typeof worldId==='string'&&<style>{world.style.replaceAll('sr-asset://assets/',state.runtime.api+'/assets/worlds/'+encodeURIComponent(worldId)+'/assets/')}</style>}
        <div className="stage-regular">
          {render('header')}
          {(['user','assistant'] as const).map(role=>rules[role].length>ruleLimit&&<div key={role} className="sr-error" role="alert">{t('ui.'+role)} · {t('matcher.rulesLimit')}</div>)}
          <Sidebars left={group('sidebar.left')} right={group('sidebar.right')} layouts={layouts}>
            <StoryRunAsideScope items={storyAside} initial={storyRunAsideSelection} initialExpanded={storyExpansion.storyRunAsideExpanded}>
              <StoryAfterScope enabled={storyAfter.length>0} initialExpanded={storyExpansion.storyAfterExpanded}>
                <SR.StoryView after={<StoryAfter items={storyAfter} initial={storyAfterSelection}/>}
                  {...storyAside.length>0&&{renderTurnAside:turn=><StoryRunAside runId={turn.id} status={turn.status}/>}}
                  renderMessage={item=><Body {...item} ui={ui} matcher={matcher} rules={rules[item.message.role]}/>}/>
              </StoryAfterScope>
            </StoryRunAsideScope>
          </Sidebars>
        </div>
        <div className="stage-floating">{render('floating')}</div>
      </div>
      <Composer state={state}>{render('composer.button')}</Composer>
      <Locator view={view}/>
    </main></div>
  </div></FeedbackContext.Provider>;
}
